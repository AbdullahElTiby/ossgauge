import type {
  CriterionConfidence,
  CriterionResult,
  CriterionStatus,
  EligibilityReport,
  PackageRef,
  ProgramSummary,
} from '../types.js';
import type { CriticalityIndex } from '../sources/criticality.js';
import { lookupCriticality } from '../sources/criticality.js';
import type { GitHubDataSource, OwnedRepo } from '../sources/github.js';
import type {
  DependentStats,
  DownloadStats,
  PackageDataSources,
} from '../sources/registries.js';
import {
  defaultPackageDataSources,
  formatPackageSpec,
} from '../sources/registries.js';
import {
  describeError,
  formatDate,
  formatNumber,
  subtractMonths,
  VERSION,
} from '../util.js';

export const CLAUDE_FOR_OSS = {
  id: 'claude-for-oss',
  name: 'Claude for Open Source',
  url: 'https://claude.com/contact-sales/claude-for-oss',
  termsUrl: 'https://www.anthropic.com/claude-for-oss-terms',
} as const;

/** Numeric thresholds published on the Claude for Open Source page. */
export const THRESHOLDS = {
  dependentRepos: 500,
  dependentPackages: 100,
  monthlyDownloads: 200_000,
  mergedExternalPrs: 100,
  externalContributors: 20,
  criticalityScore: 0.4,
  /** Heuristic used by ossgauge for the manual "core contributor" criterion. */
  coreContributorOrgPrs: 5,
} as const;

export interface CriterionDefinition {
  id: string;
  title: string;
  description: string;
  howMeasured: string;
  source: string;
}

export const CLAUDE_FOR_OSS_CRITERIA: CriterionDefinition[] = [
  {
    id: 'maintainers',
    title: 'Maintainers and library authors',
    description:
      'You maintain packages others build on: 500+ dependent repos, 100+ dependent packages, or 200,000+ combined monthly downloads across npm, PyPI, crates.io, RubyGems or similar.',
    howMeasured:
      'Monthly downloads from each registry and direct dependent-package counts from deps.dev (npm, PyPI) and crates.io reverse dependencies. The 500 dependent-repository threshold is not measured automatically; GitHub shows it on your repository’s "Used by" page.',
    source: 'api.npmjs.org, pypistats.org, crates.io, rubygems.org, deps.dev',
  },
  {
    id: 'core-contributor',
    title: 'Core contributors',
    description:
      'You are a listed committer or maintainer on a recognized foundation or language project: CPython, Rust team, Node.js TSC, Apache PMC, CNCF, Kubernetes, Linux kernel, Django, Rails, or similar.',
    howMeasured:
      'Heuristic: public membership in a recognized GitHub foundation organization, or 5+ merged PRs in one foundation’s repositories in the last 12 months. Anthropic confirms the actual committer/maintainer role.',
    source: 'GitHub API and GitHub Search API',
  },
  {
    id: 'active-contributor',
    title: 'Active contributors',
    description:
      'You authored 100+ pull requests merged into repositories you do not own in the last 12 months.',
    howMeasured:
      'GitHub search for merged pull requests authored by your account, excluding repositories owned by your own account.',
    source: 'GitHub Search API',
  },
  {
    id: 'community-builder',
    title: 'Community builders',
    description:
      'One of your repositories had 20+ unique external contributors with merged pull requests in the last 12 months.',
    howMeasured:
      'Distinct merged-PR authors other than the repository owner and known bots, from up to the 1,000 most recent merged PRs per repository. Only repositories owned by your user account are scanned.',
    source: 'GitHub Search API',
  },
  {
    id: 'critical-infrastructure',
    title: 'Critical infrastructure',
    description:
      'A repository you maintain has an OpenSSF criticality score of 0.4 or above.',
    howMeasured:
      'Lookup in the OpenSSF Criticality Score dataset snapshot (2025-07-25), cached locally after the first run.',
    source: 'github.com/ossf/criticality_score',
  },
];

/**
 * GitHub organisations that represent the foundations and language projects
 * named (or closely related to those named) in the program criteria.
 */
export const RECOGNIZED_FOUNDATIONS: string[] = [
  'python',
  'psf',
  'pypa',
  'rust-lang',
  'nodejs',
  'apache',
  'cncf',
  'kubernetes',
  'torvalds',
  'django',
  'rails',
  'ruby',
  'golang',
  'php',
  'openssf',
  'numfocus',
  'eclipse',
  'llvm',
  'dotnet',
  'mozilla',
  'w3c',
  'whatwg',
];

/**
 * Foundations searched for merged PRs when the user is not a public member.
 * Kept to 12 so worst-case search usage stays inside GitHub's 30 requests/minute
 * search limit together with the other criteria.
 */
export const CORE_SEARCH_ORGS: string[] = [
  'python',
  'rust-lang',
  'nodejs',
  'apache',
  'cncf',
  'kubernetes',
  'torvalds',
  'django',
  'rails',
  'ruby',
  'golang',
  'php',
];

const BOT_LOGINS = new Set([
  'dependabot',
  'dependabot-preview',
  'renovate',
  'renovate-bot',
  'github-actions',
  'codecov',
  'greenkeeper',
  'snyk-bot',
  'allcontributors',
  'pre-commit-ci',
  'imgbot',
  'deepsource-autofix',
]);

export function isBotLogin(login: string): boolean {
  const lower = login.toLowerCase();
  return lower.endsWith('[bot]') || BOT_LOGINS.has(lower);
}

export interface EvaluateOptions {
  repo: string | null;
  user: string | null;
  packages: PackageRef[];
  github: GitHubDataSource | null;
  packageData?: PackageDataSources;
  criticality?: {
    enabled: boolean;
    index?: CriticalityIndex | null;
    loadError?: string | null;
  };
  /** Scan all repositories owned by `user` for the community-builder criterion. */
  allRepos?: boolean;
  /** Maximum owned repositories scanned for community-builder (default 15). */
  maxOwnedRepos?: number;
  now?: Date;
  onProgress?: (message: string) => void;
  notes?: string[];
}

interface ResultInput {
  status: CriterionStatus;
  confidence?: CriterionConfidence;
  summary: string;
  details?: string[];
  metrics?: Record<string, number | string | boolean | null>;
  source?: string;
  error?: string;
}

function makeResult(id: string, input: ResultInput): CriterionResult {
  const definition = CLAUDE_FOR_OSS_CRITERIA.find((c) => c.id === id);
  const result: CriterionResult = {
    id,
    title: definition?.title ?? id,
    status: input.status,
    confidence: input.confidence ?? 'verified',
    summary: input.summary,
    details: input.details ?? [],
  };
  if (input.metrics) result.metrics = input.metrics;
  if (input.source) result.source = input.source;
  if (input.error) result.error = input.error;
  return result;
}

function titleOf(id: string): string {
  const definition = CLAUDE_FOR_OSS_CRITERIA.find((c) => c.id === id);
  return definition?.title ?? id;
}

/**
 * Evaluate a GitHub account / repository / package set against the Claude for
 * Open Source criteria. Never throws for individual criterion failures: a
 * failing criterion is reported with status "unknown" and an error message.
 */
export async function evaluateClaudeForOss(options: EvaluateOptions): Promise<EligibilityReport> {
  const {
    repo,
    user,
    packages,
    github,
    packageData = defaultPackageDataSources,
    criticality = { enabled: false },
    allRepos = false,
    maxOwnedRepos = 15,
    notes = [],
  } = options;
  const now = options.now ?? new Date();
  const lookback = formatDate(subtractMonths(now, 12));
  const progress = options.onProgress ?? (() => {});

  async function run(id: string, fn: () => Promise<CriterionResult>): Promise<CriterionResult> {
    try {
      return await fn();
    } catch (error) {
      const message = describeError(error);
      return makeResult(id, {
        status: 'unknown',
        summary: `Could not evaluate: ${message}`,
        details: [],
        error: message,
      });
    }
  }

  // ── 1. Maintainers and library authors ──────────────────────────────────
  const maintainers = await run('maintainers', async () => {
    if (packages.length === 0) {
      return makeResult('maintainers', {
        status: 'unknown',
        summary:
          'No packages supplied or detected — pass --package <npm|pypi|crates|gem:name> to evaluate registry data.',
        source: CLAUDE_FOR_OSS_CRITERIA[0]?.source,
      });
    }

    const rows = await Promise.all(
      packages.map(async (ref) => {
        const [downloads, dependents] = await Promise.allSettled([
          packageData.downloads(ref),
          packageData.dependents(ref),
        ]);
        return { ref, downloads, dependents };
      }),
    );

    const details: string[] = [];
    let monthly = 0;
    let monthlyKnown = 0;
    let monthlyUnavailable = 0;
    let monthlyEstimated = false;
    let direct = 0;
    let directKnown = 0;
    let directUnavailable = 0;
    let totalDependents = 0;
    let totalKnown = 0;
    let evaluated = 0;

    for (const row of rows) {
      const parts: string[] = [`• ${formatPackageSpec(row.ref)}`];
      let any = false;

      if (row.downloads.status === 'fulfilled') {
        any = true;
        const stats: DownloadStats = row.downloads.value;
        if (stats.monthly !== null) {
          monthly += stats.monthly;
          monthlyKnown += 1;
          if (stats.estimated) monthlyEstimated = true;
          parts.push(
            `${formatNumber(stats.monthly)} downloads/month${stats.estimated ? ' (est. from last 90 days)' : ''}`,
          );
        } else {
          monthlyUnavailable += 1;
          parts.push('monthly downloads n/a');
        }
        if (stats.total !== null) parts.push(`${formatNumber(stats.total)} total downloads`);
      } else {
        parts.push(`downloads unavailable (${describeError(row.downloads.reason)})`);
      }

      if (row.dependents.status === 'fulfilled') {
        any = true;
        const stats: DependentStats = row.dependents.value;
        if (stats.direct !== null) {
          direct += stats.direct;
          directKnown += 1;
          parts.push(`${formatNumber(stats.direct)} direct dependents`);
        } else {
          directUnavailable += 1;
          parts.push(`dependents n/a${stats.note ? ` (${stats.note})` : ''}`);
        }
        if (stats.total !== null) {
          totalDependents += stats.total;
          totalKnown += 1;
        }
      } else {
        parts.push(`dependents unavailable (${describeError(row.dependents.reason)})`);
      }

      if (any) evaluated += 1;
      details.push(parts.join(' · '));
    }

    if (evaluated === 0) {
      return makeResult('maintainers', {
        status: 'unknown',
        summary: `No package data could be retrieved for ${packages.length} package${packages.length === 1 ? '' : 's'}.`,
        details,
        error: 'all package lookups failed',
      });
    }

    const downloadsMet = monthlyKnown > 0 && monthly >= THRESHOLDS.monthlyDownloads;
    const packagesMet = directKnown > 0 && direct >= THRESHOLDS.dependentPackages;
    const met = downloadsMet || packagesMet;

    const headline: string[] = [];
    headline.push(
      `${formatNumber(monthly)} monthly downloads${monthlyUnavailable > 0 ? ' (lower bound)' : ''}${monthlyEstimated ? ' (crates.io estimated)' : ''} (needs ${formatNumber(THRESHOLDS.monthlyDownloads)})`,
    );
    headline.push(
      `${formatNumber(direct)} direct dependent packages${directUnavailable > 0 ? ' (lower bound)' : ''} (needs ${THRESHOLDS.dependentPackages})`,
    );

    details.push(
      `• Dependent repositories (needs ${THRESHOLDS.dependentRepos}): not measured automatically${repo ? ` — check https://github.com/${repo}/network/dependents` : ''}.`,
    );
    if (monthlyUnavailable > 0) {
      details.push('• Some packages do not publish a monthly download count; the monthly total is a lower bound.');
    }
    if (monthlyEstimated) {
      details.push('• crates.io monthly downloads are estimated as recent_downloads (last 90 days) ÷ 3.');
    }
    if (directUnavailable > 0) {
      details.push('• Some packages have no dependents count; the dependent-package total is a lower bound.');
    }

    return makeResult('maintainers', {
      status: met ? 'met' : 'not-met',
      summary: `${headline.join('; ')}.`,
      details,
      metrics: {
        monthlyDownloads: monthlyKnown > 0 ? monthly : null,
        monthlyDownloadsLowerBound: monthlyUnavailable > 0,
        monthlyDownloadsEstimated: monthlyEstimated,
        directDependentPackages: directKnown > 0 ? direct : null,
        directDependentPackagesLowerBound: directUnavailable > 0,
        totalDependentPackages: totalKnown > 0 ? totalDependents : null,
        packagesEvaluated: evaluated,
        packagesFailed: packages.length - evaluated,
        thresholdMonthlyDownloads: THRESHOLDS.monthlyDownloads,
        thresholdDependentPackages: THRESHOLDS.dependentPackages,
        thresholdDependentRepos: THRESHOLDS.dependentRepos,
      },
      source: CLAUDE_FOR_OSS_CRITERIA[0]?.source,
    });
  });

  // ── 2. Core contributors (heuristic) ────────────────────────────────────
  const coreContributor = await run('core-contributor', async () => {
    if (!user || !github) {
      return makeResult('core-contributor', {
        status: 'unknown',
        confidence: 'heuristic',
        summary: 'Requires a GitHub user and API access — pass --user <login>.',
      });
    }

    const membership = await Promise.allSettled(
      RECOGNIZED_FOUNDATIONS.map(async (org) => ({
        org,
        member: await github.isPublicOrgMember(org, user),
      })),
    );
    const memberOrgs: string[] = [];
    for (const entry of membership) {
      if (entry.status === 'fulfilled' && entry.value.member) memberOrgs.push(entry.value.org);
    }
    if (memberOrgs.length > 0) {
      return makeResult('core-contributor', {
        status: 'met',
        confidence: 'heuristic',
        summary: `Public member of ${memberOrgs.map((o) => `@${o}`).join(', ')} on GitHub — likely qualifies as a core contributor (heuristic; Anthropic confirms the role).`,
        details: [
          `Public GitHub organization membership found in: ${memberOrgs.map((o) => `@${o}`).join(', ')}.`,
          'Anthropic confirms listed committer/maintainer roles when reviewing an application.',
        ],
        metrics: {
          memberOrgs: memberOrgs.join(', '),
          orgsChecked: RECOGNIZED_FOUNDATIONS.length,
          thresholdOrgPrs: THRESHOLDS.coreContributorOrgPrs,
        },
        source: 'GitHub API + GitHub Search API',
      });
    }

    let bestOrg: { org: string; count: number } | null = null;
    for (const org of CORE_SEARCH_ORGS) {
      const count = await github.countMergedPullRequests({ author: user, org, since: lookback });
      if (count > 0 && (!bestOrg || count > bestOrg.count)) bestOrg = { org, count };
      if (count >= THRESHOLDS.coreContributorOrgPrs) {
        return makeResult('core-contributor', {
          status: 'met',
          confidence: 'heuristic',
          summary: `${formatNumber(count)} merged PRs in @${org} repositories since ${lookback} — possible core contributor (heuristic; Anthropic confirms the role).`,
          details: [
            `No public foundation organization membership was found, but @${user} authored ${formatNumber(count)} merged PR(s) in @${org} repositories since ${lookback}.`,
            'Anthropic confirms listed committer/maintainer roles when reviewing an application.',
          ],
          metrics: {
            bestOrg: org,
            bestOrgMergedPrs: count,
            orgsSearched: CORE_SEARCH_ORGS.length,
            thresholdOrgPrs: THRESHOLDS.coreContributorOrgPrs,
          },
          source: 'GitHub API + GitHub Search API',
        });
      }
    }

    const detailLines = [
      `Checked public membership in: ${RECOGNIZED_FOUNDATIONS.map((o) => `@${o}`).join(', ')}.`,
      `Checked merged PRs since ${lookback} in ${CORE_SEARCH_ORGS.length} foundation organizations.`,
    ];
    if (bestOrg) {
      detailLines.push(`Best match: ${formatNumber(bestOrg.count)} merged PR(s) in @${bestOrg.org} (heuristic needs ${THRESHOLDS.coreContributorOrgPrs}+).`);
    }
    detailLines.push('If you are a listed committer or maintainer, this criterion may still apply — Anthropic confirms the role manually.');

    return makeResult('core-contributor', {
      status: 'unknown',
      confidence: 'heuristic',
      summary: `No public foundation membership or ${THRESHOLDS.coreContributorOrgPrs}+ recent merged PRs in recognized foundation repos found. If you are a listed maintainer or committer, you may still qualify.`,
      details: detailLines,
      metrics: {
        orgsChecked: RECOGNIZED_FOUNDATIONS.length,
        bestOrg: bestOrg?.org ?? null,
        bestOrgMergedPrs: bestOrg?.count ?? 0,
        thresholdOrgPrs: THRESHOLDS.coreContributorOrgPrs,
      },
      source: 'GitHub API + GitHub Search API',
    });
  });

  // ── 3. Active contributors ──────────────────────────────────────────────
  const activeContributor = await run('active-contributor', async () => {
    if (!user || !github) {
      return makeResult('active-contributor', {
        status: 'unknown',
        summary: 'Requires a GitHub user and API access — pass --user <login>.',
      });
    }
    progress(`active-contributor: counting merged PRs by @${user} outside their own repos…`);
    const count = await github.countMergedPullRequests({
      author: user,
      excludeUser: user,
      since: lookback,
    });
    const met = count >= THRESHOLDS.mergedExternalPrs;
    const searchUrl = `https://github.com/pulls?q=${encodeURIComponent(
      `is:pr is:merged author:${user} -user:${user} merged:>=${lookback}`,
    )}`;
    return makeResult('active-contributor', {
      status: met ? 'met' : 'not-met',
      summary: `${formatNumber(count)} merged PRs in repositories you don't own since ${lookback} (needs ${THRESHOLDS.mergedExternalPrs}).`,
      details: [
        `Counts pull requests authored by @${user} and merged into repositories outside @${user}'s own account.`,
        `Verify on GitHub: ${searchUrl}`,
      ],
      metrics: {
        mergedExternalPullRequests: count,
        since: lookback,
        threshold: THRESHOLDS.mergedExternalPrs,
      },
      source: 'GitHub Search API',
    });
  });

  // ── 4. Community builders ───────────────────────────────────────────────
  const communityBuilder = await run('community-builder', async () => {
    if (!user || !github) {
      return makeResult('community-builder', {
        status: 'unknown',
        summary: 'Requires a GitHub user and API access — pass --user <login>.',
      });
    }

    const candidates: OwnedRepo[] = [];
    const seen = new Set<string>();
    if (repo) {
      const [owner = '', name = ''] = repo.split('/');
      if (owner.toLowerCase() === user.toLowerCase()) {
        candidates.push({
          owner,
          name,
          fullName: `${owner}/${name}`,
          pushedAt: null,
          archived: false,
          stars: 0,
          forks: 0,
        });
        seen.add(repo.toLowerCase());
      }
    }
    if (allRepos) {
      progress(`community-builder: listing repositories owned by @${user}…`);
      const owned = await github.listOwnedRepos(user, { limit: 100 });
      // Repositories with more forks are far more likely to have external
      // contributors, and each repository costs at least one search request.
      const ranked = [...owned].sort(
        (a, b) =>
          b.forks - a.forks || (b.pushedAt ?? '').localeCompare(a.pushedAt ?? ''),
      );
      for (const item of ranked) {
        if (candidates.length >= maxOwnedRepos) break;
        const key = item.fullName.toLowerCase();
        if (seen.has(key)) continue;
        candidates.push(item);
        seen.add(key);
      }
    }
    if (candidates.length === 0) {
      return makeResult('community-builder', {
        status: 'unknown',
        summary: repo
          ? `@${user} does not own ${repo}; pass --all-repos to scan repositories owned by @${user}.`
          : `No owned repositories to scan — pass --repo <owner/name> or --all-repos.`,
        details: ['Only repositories owned by your user account count for "one of your repos".'],
      });
    }

    interface BestRepo {
      fullName: string;
      count: number;
      truncated: boolean;
    }
    let best: BestRepo | null = null;
    const repoLines: string[] = [];
    let checked = 0;
    let failed = 0;

    for (const candidate of candidates) {
      progress(`community-builder: scanning merged PR authors in ${candidate.fullName}…`);
      try {
        const result = await github.listMergedPullRequestAuthors(candidate.owner, candidate.name, {
          since: lookback,
          maxPages: 10,
        });
        const ownerLower = candidate.owner.toLowerCase();
        const external = [...result.authors].filter(
          (login) => login !== ownerLower && !isBotLogin(login),
        );
        checked += 1;
        const count = external.length;
        const suffix = result.truncated
          ? ` (from the most recent 1,000 of ${formatNumber(result.totalCount)} merged PRs)`
          : '';
        repoLines.push(`• ${candidate.fullName}: ${formatNumber(count)} external contributor${count === 1 ? '' : 's'}${suffix}`);
        if (!best || count > best.count) {
          best = { fullName: candidate.fullName, count, truncated: result.truncated };
        }
        if (count >= THRESHOLDS.externalContributors) break;
      } catch (error) {
        failed += 1;
        repoLines.push(`• ${candidate.fullName}: could not evaluate (${describeError(error)})`);
      }
    }

    if (checked === 0) {
      return makeResult('community-builder', {
        status: 'unknown',
        summary: 'Could not evaluate any repository (GitHub API errors).',
        details: repoLines,
        error: 'all repository lookups failed',
      });
    }

    const bestRepo = best as BestRepo | null;
    const met = bestRepo !== null && bestRepo.count >= THRESHOLDS.externalContributors;
    const shown = repoLines.slice(0, 6);
    const hidden = repoLines.length - shown.length;
    const details = [
      ...shown,
      ...(hidden > 0 ? [`…and ${hidden} more repositor${hidden === 1 ? 'y' : 'ies'} checked.`] : []),
      'External contributors are distinct merged-PR authors other than the repository owner and known bots.',
      ...(allRepos
        ? [`Owned repositories are ranked by forks first; at most ${maxOwnedRepos} are scanned.`]
        : []),
    ];

    const summary =
      met && bestRepo
        ? `${formatNumber(bestRepo.count)} external contributors with merged PRs in ${bestRepo.fullName} since ${lookback} (needs ${THRESHOLDS.externalContributors}).`
        : bestRepo
          ? `Most external contributors in one repository: ${formatNumber(bestRepo.count)} in ${bestRepo.fullName} since ${lookback} (needs ${THRESHOLDS.externalContributors}).`
          : 'No repository could be evaluated.';

    return makeResult('community-builder', {
      status: met ? 'met' : 'not-met',
      summary,
      details,
      metrics: {
        reposChecked: checked,
        reposFailed: failed,
        bestRepo: bestRepo?.fullName ?? null,
        bestExternalContributors: bestRepo?.count ?? 0,
        threshold: THRESHOLDS.externalContributors,
      },
      source: 'GitHub Search API',
    });
  });

  // ── 5. Critical infrastructure ──────────────────────────────────────────
  const criticalInfrastructure = await run('critical-infrastructure', async () => {
    if (!criticality.enabled) {
      return makeResult('critical-infrastructure', {
        status: 'unknown',
        summary: 'Skipped: criticality lookup is disabled (--no-criticality).',
      });
    }
    if (!repo) {
      return makeResult('critical-infrastructure', {
        status: 'unknown',
        summary: 'Requires a GitHub repository — pass --repo <owner/name>.',
      });
    }
    if (criticality.loadError) {
      return makeResult('critical-infrastructure', {
        status: 'unknown',
        summary: `OpenSSF criticality snapshot unavailable: ${criticality.loadError}`,
        details: ['The snapshot is downloaded on first use; rerun when you have network access, or pass --no-criticality to skip.'],
        error: criticality.loadError,
      });
    }
    const index = criticality.index ?? null;
    if (!index) {
      return makeResult('critical-infrastructure', {
        status: 'unknown',
        summary: 'OpenSSF criticality snapshot was not loaded.',
      });
    }

    const entry = lookupCriticality(index, repo);
    const threshold = THRESHOLDS.criticalityScore;
    const source = `OpenSSF Criticality Score dataset (snapshot ${index.snapshot})`;

    if (!entry) {
      return makeResult('critical-infrastructure', {
        status: 'not-met',
        summary: `Not found in the OpenSSF snapshot with a score ≥ ${index.minScore} (snapshot ${index.snapshot}; needs ${threshold.toFixed(2)}).`,
        details: [
          'Repositories missing from the snapshot either score below the indexed cutoff or are newer/renamed relative to the snapshot.',
        ],
        metrics: {
          criticalityScore: null,
          threshold,
          snapshot: index.snapshot,
          indexedCutoff: index.minScore,
        },
        source,
      });
    }

    const met = entry.score >= threshold;
    const details = [`Snapshot date: ${index.snapshot}.`];
    if (entry.dependents !== null) {
      details.push(`Dependent packages recorded in the snapshot: ${formatNumber(entry.dependents)}.`);
    }
    details.push(`How the score is computed: https://github.com/ossf/criticality_score`);
    return makeResult('critical-infrastructure', {
      status: met ? 'met' : 'not-met',
      summary: `OpenSSF criticality score ${entry.score.toFixed(2)} (needs ${threshold.toFixed(2)}).`,
      details,
      metrics: {
        criticalityScore: entry.score,
        dependentPackages: entry.dependents,
        threshold,
        snapshot: index.snapshot,
      },
      source,
    });
  });

  const criteria = [
    maintainers,
    coreContributor,
    activeContributor,
    communityBuilder,
    criticalInfrastructure,
  ];

  const summary: ProgramSummary = {
    met: criteria.filter((c) => c.status === 'met').length,
    notMet: criteria.filter((c) => c.status === 'not-met').length,
    unknown: criteria.filter((c) => c.status === 'unknown').length,
    total: criteria.length,
    meetsAtLeastOne: criteria.some((c) => c.status === 'met'),
  };

  const reportNotes = [
    'Meeting a published criterion gives you a strong basis to apply; Anthropic reviews every application and makes the final decision.',
    'Heuristic criteria (core contributors) are estimated from public GitHub data.',
    ...notes,
  ];

  return {
    tool: { name: 'ossgauge', version: VERSION },
    generatedAt: now.toISOString(),
    program: { id: CLAUDE_FOR_OSS.id, name: CLAUDE_FOR_OSS.name, url: CLAUDE_FOR_OSS.url },
    subject: { repo, user, packages },
    summary,
    criteria,
    notes: reportNotes,
  };
}
