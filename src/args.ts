export type Command = 'check' | 'criteria' | 'help' | 'version';

export interface CliOptions {
  command: Command;
  repo?: string;
  user?: string;
  packages: string[];
  json: boolean;
  /** undefined means "auto-detect from TTY / NO_COLOR / FORCE_COLOR". */
  color?: boolean;
  criticality: boolean;
  detect: boolean;
  allRepos: boolean;
  failOnIneligible: boolean;
  verbose: boolean;
}

export class UsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UsageError';
  }
}

const COMMANDS = new Set<Command>(['check', 'criteria', 'help', 'version']);

/** Parse command line arguments (without node/script prefix). Throws UsageError. */
export function parseArgs(argv: string[]): CliOptions {
  const options: CliOptions = {
    command: 'check',
    packages: [],
    json: false,
    criticality: true,
    detect: true,
    allRepos: false,
    failOnIneligible: false,
    verbose: false,
  };
  let commandSeen = false;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] as string;
    if (arg === '--') continue;

    if (!arg.startsWith('-')) {
      if (!commandSeen && COMMANDS.has(arg as Command)) {
        options.command = arg as Command;
        commandSeen = true;
        continue;
      }
      throw new UsageError(`Unknown command or argument: ${arg}`);
    }

    const equals = arg.indexOf('=');
    const flag = equals >= 0 ? arg.slice(0, equals) : arg;
    const inlineValue = equals >= 0 ? arg.slice(equals + 1) : undefined;

    const takeValue = (): string => {
      let value: string;
      if (inlineValue !== undefined) {
        value = inlineValue;
      } else {
        const next = argv[index + 1];
        if (next === undefined || next.startsWith('--')) {
          throw new UsageError(`Option ${flag} requires a value.`);
        }
        index += 1;
        value = next;
      }
      if (value.trim() === '') {
        throw new UsageError(`Option ${flag} requires a value.`);
      }
      return value;
    };

    switch (flag) {
      case '-h':
      case '--help':
        options.command = 'help';
        commandSeen = true;
        break;
      case '-v':
      case '--version':
        options.command = 'version';
        commandSeen = true;
        break;
      case '--repo':
        options.repo = takeValue();
        break;
      case '--user':
        options.user = takeValue();
        break;
      case '-p':
      case '--package': {
        const value = takeValue();
        for (const part of value.split(',')) {
          const trimmed = part.trim();
          if (trimmed) options.packages.push(trimmed);
        }
        break;
      }
      case '--json':
        options.json = true;
        break;
      case '--color':
        options.color = true;
        break;
      case '--no-color':
        options.color = false;
        break;
      case '--criticality':
        options.criticality = true;
        break;
      case '--no-criticality':
        options.criticality = false;
        break;
      case '--detect':
        options.detect = true;
        break;
      case '--no-detect':
        options.detect = false;
        break;
      case '--all-repos':
        options.allRepos = true;
        break;
      case '--fail-on-ineligible':
        options.failOnIneligible = true;
        break;
      case '--verbose':
        options.verbose = true;
        break;
      default:
        throw new UsageError(`Unknown option: ${flag}`);
    }
  }

  return options;
}

export function helpText(): string {
  return `ossgauge — check your project against the Claude for Open Source criteria

Usage:
  ossgauge [check] [options]      Evaluate eligibility criteria (default command)
  ossgauge criteria               Show the program criteria and how they are measured
  ossgauge --version              Print the version
  ossgauge --help                 Show this help

Options:
  --repo <owner/name>       Repository to evaluate (default: origin remote of cwd)
  --user <login>            GitHub login (default: user of GITHUB_TOKEN / \`gh auth token\`)
  -p, --package <spec>      Package to include; repeatable or comma-separated:
                            npm:<name>, pypi:<name>, crates:<name>, gem:<name>
                            (default: auto-detect from manifests in cwd)
  --all-repos               Scan every repository you own for the community-builder criterion
  --json                    Print a machine-readable JSON report
  --no-color                Disable ANSI colours (also respects NO_COLOR)
  --no-criticality          Skip the OpenSSF criticality snapshot lookup and download
  --no-detect               Disable manifest auto-detection for packages
  --fail-on-ineligible      Exit with code 1 when no published criterion is met (for CI)
  --verbose                 Print progress details to stderr
  -h, --help                Show help
  -v, --version             Show version

Environment:
  GITHUB_TOKEN / GH_TOKEN   GitHub token (falls back to \`gh auth token\`)
  OSSGAUGE_CACHE_DIR        Directory for the criticality snapshot cache
  NO_COLOR                  Disable colours (FORCE_COLOR=1 forces them in pipes)

Exit codes:
  0  Check completed
  1  --fail-on-ineligible was set and no published criterion was met
  2  Invalid usage or fatal error

Examples:
  ossgauge
  ossgauge check --repo expressjs/express --user expressjs --package npm:express
  ossgauge check --user AbdullahElTiby --all-repos --json
  npx ossgauge check --repo owner/repo --fail-on-ineligible
`;
}
