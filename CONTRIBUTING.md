# Contributing to ossgauge

Thanks for your interest in improving ossgauge! Contributions of every size are welcome — bug reports, documentation fixes, new data sources and tests.

## Development setup

Requirements: Node.js 20 or newer and npm.

```bash
git clone https://github.com/AbdullahElTiby/ossgauge.git
cd ossgauge
npm install
npm run build
npm test
```

Try the CLI against a real repository (a GitHub token is optional but recommended):

```bash
node dist/src/bin.js check --repo expressjs/express --user expressjs --package npm:express --no-color
```

Useful scripts:

| Command | What it does |
| --- | --- |
| `npm run build` | Compile TypeScript into `dist/` |
| `npm run typecheck` | Type-check without emitting files |
| `npm test` | Build and run the test suite (`node --test`) |
| `npm run test:coverage` | Run tests with Node's built-in coverage report |
| `npm start -- --help` | Run the built CLI |

## Project layout

```
src/
  bin.ts                    CLI entry point (shebang)
  cli.ts                    argument handling and orchestration
  args.ts                   command-line parser
  detect.ts                 git remote and manifest auto-detection
  report.ts                 terminal report and criteria rendering
  types.ts                  shared report types
  programs/claude-for-oss.ts  criteria evaluation
  sources/github.ts         GitHub REST and Search API client
  sources/registries.ts     npm, PyPI, crates.io, RubyGems and deps.dev
  sources/criticality.ts    OpenSSF criticality dataset loader and cache
test/                       unit tests (node:test)
```

## Guidelines

- **Keep it dependency-free at runtime.** ossgauge ships with zero production dependencies; please discuss any proposal to add one in an issue first.
- **Add tests** for bug fixes and new behaviour. Tests use `node:test` and inject fake `fetch` implementations, so they must never hit the network.
- **Keep reports honest.** Metrics should say what they measure and flag estimates or lower bounds explicitly. Do not add data that cannot be verified from a public source.
- **Do not game program criteria.** ossgauge reports genuine public metrics; pull requests that fake, inflate or scrape around rate limits will be declined.
- **Match the existing style**: TypeScript strict mode, ESM imports ending in `.js`, two-space indentation, single quotes.

## Commit messages and pull requests

Conventional prefixes (`feat:`, `fix:`, `docs:`, `test:`, `chore:`) are appreciated but not required. Describe the user-visible effect in the PR summary and mention the issue it closes.

## Reporting bugs and security issues

- Open an issue using the bug report template for functional problems.
- Report security vulnerabilities privately as described in [SECURITY.md](SECURITY.md).

## Code of conduct

By participating you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## License

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).
