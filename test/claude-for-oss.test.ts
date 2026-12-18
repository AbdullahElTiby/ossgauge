import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  THRESHOLDS,
  evaluateClaudeForOss,
  isBotLogin,
} from '../src/programs/claude-for-oss.js';
import type { EvaluateOptions } from '../src/programs/claude-for-oss.js';
import type {
  CriticalityEntry,
  CriticalityIndex,
} from '../src/sources/criticality.js';
import { normalizeRepoUrl } from '../src/sources/criticality.js';
import type {
  GitHubDataSource,
  GitHubRepoInfo,
  MergedPrSearchOptions,
  OwnedRepo,
  PullAuthorSearchResult,
} from '../src/sources/github.js';
import type {
  DependentStats,
  DownloadStats,
  PackageDataSources,
} from '../src/sources/registries.js';
import type { CriterionResult, EligibilityReport } from '../src/types.js';

const NOW = new Date('2026-12-19T00:00:00Z');

class FakeGitHub implements GitHubDataSource {
  memberOrgs = new Set<string>();
  orgPrCounts: Record<string, number> = {};
  externalPrCount = 0;
  repoAuthors: Record<string, { authors: string[]; totalCount?: number; truncated?: boolean }> = {};
  ownedRepos: OwnedRepo[] = [];
  repoInfo: GitHubRepoInfo | null = {
    fullName: 'me/project',
    owner: 'me',
    name: 'project',
    htmlUrl: 'https://github.com/me/project',
    description: null,
    stars: 1,
    forks: 0,
    defaultBranch: 'main',
    archived: false,
    pushedAt: null,
  };
  authorCalls: string[] = [];
  countCalls: MergedPrSearchOptions[] = [];
  throwOn = new Set<string>();

  async getRepo(): Promise<GitHubRepoInfo | null> {
    return this.repoInfo;
  }

  async countMergedPullRequests(options: MergedPrSearchOptions): Promise<number> {
    if (this.throwOn.has('count')) throw new Error('search exploded');
    this.countCalls.push(options);
    if (options.org) return this.orgPrCounts[options.org] ?? 0;
    if (options.excludeUser) return this.externalPrCount;
    return 0;
  }

  async listMergedPullRequestAuthors(
    owner: string,
    name: string,
  ): Promise<PullAuthorSearchResult> {
    if (this.throwOn.has('authors')) throw new Error('authors exploded');
    const key = `${owner}/${name}`;
    this.authorCalls.push(key);
    const entry = this.repoAuthors[key];
    if (!entry) throw new Error(`no authors fixture for ${key}`);
    return {
      authors: new Set(entry.authors.map((author) => author.toLowerCase())),
      totalCount: entry.totalCount ?? entry.authors.length,
      truncated: entry.truncated ?? false,
    };
  }

  async listOwnedRepos(): Promise<OwnedRepo[]> {
    return this.ownedRepos;
  }

  async isPublicOrgMember(org: string): Promise<boolean> {
    return this.memberOrgs.has(org);
  }
}

function fakePackages(options: {
  downloads?: Partial<DownloadStats> | Error;
  dependents?: Partial<DependentStats> | Error;
} = {}): PackageDataSources {
  return {
    downloads: async () => {
      if (options.downloads instanceof Error) throw options.downloads;
      return {
        monthly: 0,
        estimated: false,
        total: null,
        note: null,
        source: 'test',
        ...options.downloads,
      };
    },
    dependents: async () => {
      if (options.dependents instanceof Error) throw options.dependents;
      return {
        direct: 0,
        total: null,
        note: null,
        source: 'test',
        ...options.dependents,
      };
    },
  };
}

function fakeIndex(entries: Record<string, CriticalityEntry> = {}): CriticalityIndex {
  const map = new Map<string, CriticalityEntry>();
  for (const [key, value] of Object.entries(entries)) {
    map.set(normalizeRepoUrl(key), value);
  }
  return {
    snapshot: '2025-07-25',
    datasetUrl: 'https://example.test/criticality.csv.gz',
    entries: map,
    minScore: 0.2,
    fromCache: true,
  };
}

function ownedRepo(fullName: string, forks = 0): OwnedRepo {
  const [owner = '', name = ''] = fullName.split('/');
  return { owner, name, fullName, pushedAt: null, archived: false, stars: 0, forks };
}

interface Harness {
  github: FakeGitHub;
  report: EligibilityReport;
}

async function evaluate(
  overrides: Partial<EvaluateOptions> = {},
  github: FakeGitHub = new FakeGitHub(),
): Promise<Harness> {
  const { github: overrideGithub, ...rest } = overrides;
  const activeGithub = overrideGithub ?? github;
  const report = await evaluateClaudeForOss({
    repo: 'me/project',
    user: 'me',
    packages: [{ ecosystem: 'npm', name: 'my-lib' }],
    packageData: fakePackages(),
    criticality: { enabled: true, index: fakeIndex() },
    now: NOW,
    ...rest,
    github: activeGithub,
  });
  return { github: overrideGithub instanceof FakeGitHub ? overrideGithub : github, report };
}

function criterion(report: EligibilityReport, id: string): CriterionResult {
  const found = report.criteria.find((item) => item.id === id);
  assert.ok(found, `missing criterion ${id}`);
  return found;
}

test('isBotLogin recognises bot suffixes and well-known bots', () => {
  assert.equal(isBotLogin('dependabot[bot]'), true);
  assert.equal(isBotLogin('renovate'), true);
  assert.equal(isBotLogin('alice'), false);
});

test('reports nothing met for a small project', async () => {
  const github = new FakeGitHub();
  github.repoAuthors['me/project'] = { authors: ['me', 'alice', 'dependabot[bot]', 'renovate'] };
  const { report } = await evaluate({}, github);

  assert.equal(criterion(report, 'maintainers').status, 'not-met');
  assert.equal(criterion(report, 'core-contributor').status, 'unknown');
  assert.equal(criterion(report, 'active-contributor').status, 'not-met');
  assert.equal(criterion(report, 'community-builder').status, 'not-met');
  assert.equal(criterion(report, 'critical-infrastructure').status, 'not-met');

  assert.deepEqual(report.summary, {
    met: 0,
    notMet: 4,
    unknown: 1,
    total: 5,
    meetsAtLeastOne: false,
  });
  assert.match(criterion(report, 'community-builder').summary, /1 in me\/project/);
  assert.match(criterion(report, 'active-contributor').summary, /2025-12-19/);
});

test('maintainers criterion is met through monthly downloads', async () => {
  const { report } = await evaluate({
    packageData: fakePackages({ downloads: { monthly: 250_000 } }),
  });
  const result = criterion(report, 'maintainers');
  assert.equal(result.status, 'met');
  assert.match(result.summary, /250,000 monthly downloads/);
  assert.equal(result.metrics?.monthlyDownloads, 250_000);
  assert.equal(result.metrics?.thresholdMonthlyDownloads, THRESHOLDS.monthlyDownloads);
});

test('maintainers criterion is met through dependent packages', async () => {
  const { report } = await evaluate({
    packageData: fakePackages({ dependents: { direct: 120, total: 5000 } }),
  });
  const result = criterion(report, 'maintainers');
  assert.equal(result.status, 'met');
  assert.match(result.summary, /120 direct dependent packages/);
  assert.equal(result.metrics?.directDependentPackages, 120);
  assert.equal(result.metrics?.totalDependentPackages, 5000);
});

test('maintainers criterion flags lower bounds when monthly downloads are unavailable', async () => {
  const { report } = await evaluate({
    packageData: fakePackages({
      downloads: { monthly: null, total: 12_345, note: 'no monthly figure' },
      dependents: { direct: 150, total: null },
    }),
  });
  const result = criterion(report, 'maintainers');
  assert.equal(result.status, 'met');
  assert.equal(result.metrics?.monthlyDownloadsLowerBound, true);
  assert.equal(result.metrics?.directDependentPackagesLowerBound, false);
  assert.match(result.summary, /lower bound/);
  assert.ok(result.details.some((line) => /do not publish a monthly download count/.test(line)));
  assert.ok(result.details.some((line) => /network\/dependents/.test(line)));
});

test('maintainers criterion is unknown without packages or when every lookup fails', async () => {
  const noPackages = await evaluate({ packages: [] });
  assert.equal(criterion(noPackages.report, 'maintainers').status, 'unknown');
  assert.match(criterion(noPackages.report, 'maintainers').summary, /No packages/);

  const failed = await evaluate({
    packageData: fakePackages({
      downloads: new Error('npm down'),
      dependents: new Error('deps.dev down'),
    }),
  });
  const result = criterion(failed.report, 'maintainers');
  assert.equal(result.status, 'unknown');
  assert.equal(result.error, 'all package lookups failed');
  assert.ok(result.details.some((line) => /npm down/.test(line)));
});

test('core contributor is met as a heuristic through public foundation membership', async () => {
  const github = new FakeGitHub();
  github.memberOrgs.add('python');
  const { report } = await evaluate({}, github);
  const result = criterion(report, 'core-contributor');
  assert.equal(result.status, 'met');
  assert.equal(result.confidence, 'heuristic');
  assert.match(result.summary, /@python/);
});

test('core contributor is met as a heuristic through foundation PRs', async () => {
  const github = new FakeGitHub();
  github.orgPrCounts = { apache: 7 };
  const { report } = await evaluate({}, github);
  const result = criterion(report, 'core-contributor');
  assert.equal(result.status, 'met');
  assert.equal(result.confidence, 'heuristic');
  assert.match(result.summary, /7 merged PRs in @apache/);
  assert.equal(result.metrics?.bestOrg, 'apache');
});

test('core contributor stays unknown below the heuristic threshold', async () => {
  const github = new FakeGitHub();
  github.orgPrCounts = { apache: 4 };
  github.externalPrCount = 250; // external PRs do not imply foundation membership
  const { report } = await evaluate({}, github);
  const result = criterion(report, 'core-contributor');
  assert.equal(result.status, 'unknown');
  assert.equal(result.confidence, 'heuristic');
  assert.equal(result.metrics?.bestOrgMergedPrs, 4);
  assert.match(result.summary, /you may still qualify/);
});

test('active contributor threshold is 100 merged PRs outside your own repos', async () => {
  const at100 = new FakeGitHub();
  at100.externalPrCount = 100;
  const met = await evaluate({}, at100);
  assert.equal(criterion(met.report, 'active-contributor').status, 'met');
  assert.match(criterion(met.report, 'active-contributor').summary, /100 merged PRs/);

  const at99 = new FakeGitHub();
  at99.externalPrCount = 99;
  const missed = await evaluate({}, at99);
  assert.equal(criterion(missed.report, 'active-contributor').status, 'not-met');
});

test('active contributor query excludes the user own account for the last 12 months', async () => {
  const github = new FakeGitHub();
  await evaluate({}, github);
  const externalQuery = github.countCalls.find((call) => call.excludeUser === 'me');
  assert.deepEqual(externalQuery, {
    author: 'me',
    excludeUser: 'me',
    since: '2025-12-19',
  });
});

test('community builder counts distinct external contributors and ignores bots', async () => {
  const humans = Array.from({ length: 20 }, (_, index) => `dev${index}`);
  const github = new FakeGitHub();
  github.repoAuthors['me/project'] = {
    authors: ['me', 'dependabot[bot]', 'renovate', ...humans],
  };
  const { report } = await evaluate({}, github);
  const result = criterion(report, 'community-builder');
  assert.equal(result.status, 'met');
  assert.match(result.summary, /20 external contributors/);
  assert.equal(result.metrics?.bestExternalContributors, 20);
  assert.deepEqual(github.authorCalls, ['me/project']);
});

test('community builder is not met with 19 external contributors', async () => {
  const github = new FakeGitHub();
  github.repoAuthors['me/project'] = {
    authors: ['me', 'renovate', ...Array.from({ length: 19 }, (_, index) => `dev${index}`)],
  };
  const { report } = await evaluate({}, github);
  const result = criterion(report, 'community-builder');
  assert.equal(result.status, 'not-met');
  assert.match(result.summary, /19 in me\/project/);
});

test('community builder reports truncation of merged PR history', async () => {
  const github = new FakeGitHub();
  github.repoAuthors['me/project'] = {
    authors: Array.from({ length: 20 }, (_, index) => `dev${index}`),
    totalCount: 5000,
    truncated: true,
  };
  const { report } = await evaluate({}, github);
  const result = criterion(report, 'community-builder');
  assert.equal(result.status, 'met');
  assert.ok(result.details.some((line) => /most recent 1,000 of 5,000 merged PRs/.test(line)));
});

test('community builder scans owned repos by forks with allRepos and stops at the threshold', async () => {
  const github = new FakeGitHub();
  github.ownedRepos = [ownedRepo('me/a', 5), ownedRepo('me/b', 1), ownedRepo('me/c', 3)];
  github.repoAuthors['me/a'] = { authors: Array.from({ length: 20 }, (_, i) => `dev${i}`) };
  github.repoAuthors['me/b'] = { authors: ['someone'] };
  const { report } = await evaluate(
    { repo: 'other/project', user: 'me', allRepos: true, maxOwnedRepos: 10 },
    github,
  );
  const result = criterion(report, 'community-builder');
  assert.equal(result.status, 'met');
  assert.equal(result.metrics?.bestRepo, 'me/a');
  assert.deepEqual(github.authorCalls, ['me/a']);
});

test('community builder picks the best repository across owned repos', async () => {
  const github = new FakeGitHub();
  github.ownedRepos = [ownedRepo('me/c', 1), ownedRepo('me/a', 5), ownedRepo('me/b', 4)];
  github.repoAuthors['me/a'] = { authors: Array.from({ length: 5 }, (_, i) => `dev${i}`) };
  github.repoAuthors['me/b'] = { authors: Array.from({ length: 22 }, (_, i) => `dev${i}`) };
  github.repoAuthors['me/c'] = { authors: Array.from({ length: 20 }, (_, i) => `dev${i}`) };
  const { report } = await evaluate(
    { repo: 'other/project', user: 'me', allRepos: true },
    github,
  );
  const result = criterion(report, 'community-builder');
  assert.equal(result.status, 'met');
  assert.equal(result.metrics?.bestRepo, 'me/b');
  assert.deepEqual(github.authorCalls, ['me/a', 'me/b']);
});

test('community builder limits how many owned repos are scanned', async () => {
  const github = new FakeGitHub();
  github.ownedRepos = [ownedRepo('me/a', 9), ownedRepo('me/b', 8), ownedRepo('me/c', 7)];
  for (const name of ['me/a', 'me/b', 'me/c']) {
    github.repoAuthors[name] = { authors: ['only-one'] };
  }
  const { report } = await evaluate(
    { repo: 'other/project', user: 'me', allRepos: true, maxOwnedRepos: 2 },
    github,
  );
  const result = criterion(report, 'community-builder');
  assert.equal(result.status, 'not-met');
  assert.deepEqual(github.authorCalls, ['me/a', 'me/b']);
  assert.equal(result.metrics?.reposChecked, 2);
});

test('community builder is unknown when the repo is not owned and allRepos is off', async () => {
  const github = new FakeGitHub();
  const { report } = await evaluate({ repo: 'other/project', user: 'me' }, github);
  const result = criterion(report, 'community-builder');
  assert.equal(result.status, 'unknown');
  assert.match(result.summary, /--all-repos/);
});

test('critical infrastructure uses the 0.40 OpenSSF threshold', async () => {
  const met = await evaluate({
    criticality: { enabled: true, index: fakeIndex({ 'me/project': { score: 0.4, dependents: 9 } }) },
  });
  const metResult = criterion(met.report, 'critical-infrastructure');
  assert.equal(metResult.status, 'met');
  assert.match(metResult.summary, /0\.40/);
  assert.equal(metResult.metrics?.criticalityScore, 0.4);

  const below = await evaluate({
    criticality: { enabled: true, index: fakeIndex({ 'me/project': { score: 0.39, dependents: 9 } }) },
  });
  assert.equal(criterion(below.report, 'critical-infrastructure').status, 'not-met');

  const absent = await evaluate({ criticality: { enabled: true, index: fakeIndex() } });
  const absentResult = criterion(absent.report, 'critical-infrastructure');
  assert.equal(absentResult.status, 'not-met');
  assert.match(absentResult.summary, /Not found in the OpenSSF snapshot/);
});

test('critical infrastructure is unknown when disabled, unloaded or without a repo', async () => {
  const disabled = await evaluate({ criticality: { enabled: false } });
  assert.match(criterion(disabled.report, 'critical-infrastructure').summary, /disabled/);

  const failedLoad = await evaluate({
    criticality: { enabled: true, index: null, loadError: 'offline' },
  });
  const failedResult = criterion(failedLoad.report, 'critical-infrastructure');
  assert.equal(failedResult.status, 'unknown');
  assert.match(failedResult.summary, /unavailable: offline/);

  const noRepo = await evaluate({
    repo: null,
    criticality: { enabled: true, index: fakeIndex() },
  });
  assert.match(criterion(noRepo.report, 'critical-infrastructure').summary, /Requires a GitHub repository/);
});

test('a failing data source turns only that criterion unknown', async () => {
  const github = new FakeGitHub();
  github.throwOn.add('count');
  github.repoAuthors['me/project'] = { authors: ['me', 'alice'] };
  const { report } = await evaluate({}, github);

  const active = criterion(report, 'active-contributor');
  assert.equal(active.status, 'unknown');
  assert.match(active.summary, /Could not evaluate: search exploded/);
  assert.equal(active.error, 'search exploded');
  assert.equal(criterion(report, 'core-contributor').status, 'unknown');
  assert.equal(criterion(report, 'community-builder').status, 'not-met');
  assert.equal(report.criteria.length, 5);
});

test('community builder degrades gracefully when every repository fails', async () => {
  const github = new FakeGitHub();
  github.throwOn.add('authors');
  const { report } = await evaluate({}, github);
  const result = criterion(report, 'community-builder');
  assert.equal(result.status, 'unknown');
  assert.equal(result.error, 'all repository lookups failed');
});

test('criteria needing a user are unknown without one', async () => {
  const { report } = await evaluate({ user: null, github: null });
  for (const id of ['core-contributor', 'active-contributor', 'community-builder']) {
    assert.equal(criterion(report, id).status, 'unknown');
  }
  assert.equal(report.criteria.length, 5);
});

test('report carries program metadata, metrics and notes', async () => {
  const github = new FakeGitHub();
  github.externalPrCount = 150;
  const { report } = await evaluate(
    {
      notes: ['custom note'],
      criticality: { enabled: true, index: fakeIndex({ 'me/project': { score: 0.75, dependents: 3 } }) },
    },
    github,
  );
  assert.equal(report.program.id, 'claude-for-oss');
  assert.equal(report.program.url, 'https://claude.com/contact-sales/claude-for-oss');
  assert.equal(report.tool.name, 'ossgauge');
  assert.equal(report.generatedAt, NOW.toISOString());
  assert.deepEqual(report.subject, {
    repo: 'me/project',
    user: 'me',
    packages: [{ ecosystem: 'npm', name: 'my-lib' }],
  });
  assert.equal(report.summary.met, 2);
  assert.equal(report.summary.meetsAtLeastOne, true);
  assert.ok(report.notes.some((note) => note === 'custom note'));
  assert.ok(report.notes.some((note) => /Anthropic reviews every application/.test(note)));
});
