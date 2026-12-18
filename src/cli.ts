import { helpText, parseArgs, UsageError } from './args.js';
import type { CliOptions } from './args.js';
import { detectPackagesFromDir, detectRepoFromGit } from './detect.js';
import { evaluateClaudeForOss } from './programs/claude-for-oss.js';
import type { EvaluateOptions } from './programs/claude-for-oss.js';
import { renderCriteria, renderReport } from './report.js';
import { loadCriticalityIndex } from './sources/criticality.js';
import { GitHubClient, resolveGitHubToken } from './sources/github.js';
import { formatPackageSpec, parsePackageSpec } from './sources/registries.js';
import type { PackageRef } from './types.js';
import { describeError, parseRepoSlug, splitRepoSlug, VERSION } from './util.js';

export interface CliIO {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  cwd: string;
  env: NodeJS.ProcessEnv;
  stdoutTTY: boolean;
  stderrTTY: boolean;
}

function defaultIO(): CliIO {
  return {
    stdout: (text) => {
      process.stdout.write(text);
    },
    stderr: (text) => {
      process.stderr.write(text);
    },
    cwd: process.cwd(),
    env: process.env,
    stdoutTTY: Boolean(process.stdout.isTTY),
    stderrTTY: Boolean(process.stderr.isTTY),
  };
}

function resolveColor(option: boolean | undefined, io: CliIO): boolean {
  if (option !== undefined) return option;
  if (io.env.NO_COLOR) return false;
  if (io.env.FORCE_COLOR && io.env.FORCE_COLOR !== '0') return true;
  return io.stdoutTTY && io.env.TERM !== 'dumb';
}

/**
 * Run the CLI and return the process exit code:
 *   0 check completed, 1 --fail-on-ineligible and nothing met, 2 usage/fatal error.
 */
export async function runCli(argv: string[], io: CliIO = defaultIO()): Promise<number> {
  let options: CliOptions;
  try {
    options = parseArgs(argv);
  } catch (error) {
    if (error instanceof UsageError) {
      io.stderr(`Error: ${error.message}\nRun "ossgauge --help" for usage.\n`);
      return 2;
    }
    throw error;
  }

  if (options.command === 'help') {
    io.stdout(helpText());
    return 0;
  }
  if (options.command === 'version') {
    io.stdout(`ossgauge ${VERSION}\n`);
    return 0;
  }

  const color = resolveColor(options.color, io);
  if (options.command === 'criteria') {
    io.stdout(renderCriteria({ color }));
    return 0;
  }

  const progress = (message: string): void => {
    if (options.verbose || io.stderrTTY) io.stderr(`  · ${message}\n`);
  };

  // ── Packages: explicit --package flags win, otherwise inspect manifests ──
  let packages: PackageRef[] = [];
  try {
    packages = options.packages.map(parsePackageSpec);
  } catch (error) {
    io.stderr(`Error: ${describeError(error)}\n`);
    return 2;
  }
  const notes: string[] = [];
  if (packages.length === 0 && options.detect) {
    const detected = detectPackagesFromDir(io.cwd);
    if (detected.length > 0) {
      packages = detected;
      notes.push(
        `Packages auto-detected from manifests in ${io.cwd}: ${detected.map(formatPackageSpec).join(', ')}`,
      );
    }
  }

  // ── Repository ───────────────────────────────────────────────────────────
  let repo: string | null = null;
  const explicitRepo = Boolean(options.repo);
  if (options.repo) {
    repo = parseRepoSlug(options.repo);
    if (!repo) {
      io.stderr(
        `Error: Invalid repository "${options.repo}". Use owner/name or a GitHub URL.\n`,
      );
      return 2;
    }
  } else {
    repo = detectRepoFromGit(io.cwd);
    if (repo) notes.push(`Repository auto-detected from git remote: ${repo}`);
  }

  // ── GitHub access ────────────────────────────────────────────────────────
  const token = resolveGitHubToken(io.env);
  const github = new GitHubClient({ token });
  if (!token) {
    io.stderr(
      'Warning: no GitHub token found — using the unauthenticated GitHub API (60 requests/hour). Set GITHUB_TOKEN or run `gh auth login` for reliable results.\n',
    );
  }

  let user: string | null = options.user?.trim() || null;
  if (!user) {
    try {
      user = await github.getAuthenticatedUser();
    } catch (error) {
      progress(`could not resolve the authenticated GitHub user: ${describeError(error)}`);
    }
    if (user) notes.push(`GitHub user resolved from token: @${user}`);
  }

  if (repo) {
    try {
      const { owner, name } = splitRepoSlug(repo);
      const info = await github.getRepo(owner, name);
      if (!info) {
        if (explicitRepo) {
          io.stderr(
            `Error: Repository ${repo} was not found (or is private and inaccessible with the current token).\n`,
          );
          return 2;
        }
        notes.push(`Repository ${repo} was not found on GitHub — repository-specific checks were skipped.`);
        repo = null;
      } else if (info.archived) {
        notes.push(`Repository ${repo} is archived on GitHub.`);
      }
    } catch (error) {
      if (explicitRepo) {
        io.stderr(`Error: Could not look up ${repo}: ${describeError(error)}\n`);
        return 2;
      }
      io.stderr(`Warning: Could not look up ${repo}: ${describeError(error)}\n`);
      repo = null;
    }
  }

  // ── OpenSSF criticality snapshot ─────────────────────────────────────────
  let criticality: NonNullable<EvaluateOptions['criticality']> = {
    enabled: options.criticality,
    index: null,
  };
  if (options.criticality && repo) {
    try {
      const index = await loadCriticalityIndex({ onStatus: progress });
      criticality = { enabled: true, index };
    } catch (error) {
      criticality = { enabled: true, index: null, loadError: describeError(error) };
    }
  }

  // ── Evaluate & report ────────────────────────────────────────────────────
  const report = await evaluateClaudeForOss({
    repo,
    user,
    packages,
    github,
    criticality,
    allRepos: options.allRepos,
    onProgress: progress,
    notes,
  });

  if (options.json) {
    io.stdout(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    io.stdout(renderReport(report, { color }));
  }

  if (options.failOnIneligible && !report.summary.meetsAtLeastOne) return 1;
  return 0;
}
