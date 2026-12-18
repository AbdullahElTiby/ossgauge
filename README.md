# ossgauge

**Find out — with real numbers — whether your repositories and GitHub account meet the published criteria for Anthropic's [Claude for Open Source](https://claude.com/contact-sales/claude-for-oss) program.**

[![CI](https://github.com/AbdullahElTiby/ossgauge/actions/workflows/ci.yml/badge.svg)](https://github.com/AbdullahElTiby/ossgauge/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/ossgauge)](https://www.npmjs.com/package/ossgauge)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node.js >= 20](https://img.shields.io/badge/node-%3E%3D20-brightgreen.svg)](package.json)
[![OpenSSF Scorecard](https://api.securityscorecards.dev/projects/github.com/AbdullahElTiby/ossgauge/badge)](https://scorecard.dev/viewer/?uri=github.com/AbdullahElTiby/ossgauge)

![ossgauge terminal demo](docs/demo.svg)

## Why ossgauge?

Claude for Open Source gives qualifying open source maintainers and contributors **six months of free Claude Ultra**. The [program page](https://claude.com/contact-sales/claude-for-oss) lists five criteria — but checking them by hand means juggling GitHub search, four package registries, deps.dev and an OpenSSF dataset that is only published as a 30 MB gzip file.

`ossgauge` does all of that in one command:

- evaluates your GitHub account, repository and packages against **all five published criteria**;
- shows the **numbers behind every verdict** — what you meet, what you don't, and why;
- flags **estimates, lower bounds and heuristic checks** instead of pretending everything is exact;
- works as a **CLI, a library and a GitHub Action**, with JSON output for dashboards and CI;
- ships with **zero runtime dependencies**.

> **You only need to meet one published criterion** to have a strong basis to apply. Anthropic reviews every application and makes the final decision. If you don't fit neatly, the program says to apply anyway and explain what the ecosystem quietly depends on.

## Quick start

Requirements: Node.js 20 or newer and, ideally, the [GitHub CLI](https://cli.github.com/) logged in (`gh auth login`).

```bash
# Run it inside any git repository: repo, user and packages are auto-detected
npx ossgauge

# Or install it globally and point it at any project
npm install -g ossgauge
ossgauge check --repo expressjs/express --user expressjs --package npm:express
```

`ossgauge` uses a GitHub token from `GH_TOKEN` / `GITHUB_TOKEN`, falling back to `gh auth token`. Without a token GitHub only allows 60 requests per hour, which is rarely enough for a complete report.

### Example output

```text
ossgauge v1.0.0 · Claude for Open Source eligibility report

  Repository   expressjs/express
  GitHub user  expressjs
  Packages     npm:express
  Checked    2026-12-18

  ────────────────────────────────────────────────────────────────────────────

  ✓ Maintainers and library authors                                        MET
      938,189,362 monthly downloads (needs 200,000); 22,650 direct
      dependent packages (needs 100).
      • npm:express · 938,189,362 downloads/month · 22,650 direct dependents
      • Dependent repositories (needs 500): not measured automatically — check
        https://github.com/expressjs/express/network/dependents.

  ? Core contributors                                      UNKNOWN (heuristic)
      No public foundation membership or 5+ recent merged PRs in recognized
      foundation repos found. If you are a listed maintainer or committer, you
      may still qualify.
      ...

  ✗ Active contributors                                                NOT MET
      0 merged PRs in repositories you don't own since 2025-12-18 (needs 100).
      ...

  ✓ Community builders                                                     MET
      45 external contributors with merged PRs in expressjs/express since
      2025-12-18 (needs 20).
      ...

  ✓ Critical infrastructure                                                MET
      OpenSSF criticality score 0.71 (needs 0.40).
      Snapshot date: 2025-07-25.
      Dependent packages recorded in the snapshot: 292,912.

  ────────────────────────────────────────────────────────────────────────────

  Result: you meet at least one published criterion (3 met · 1 not met · 1 unknown · 5 criteria total).
  Apply at https://claude.com/contact-sales/claude-for-oss — Anthropic reviews every application and makes the final decision.
```

## The criteria and how ossgauge measures them

Run `ossgauge criteria` to print this information from the CLI.

| Criterion | What the program asks for | How ossgauge checks it |
| --- | --- | --- |
| **Maintainers and library authors** | 500+ dependent repos, **100+ dependent packages**, or **200,000+ combined monthly downloads** across npm, PyPI, crates.io, RubyGems or similar | npm last-month downloads via `api.npmjs.org`; PyPI last-month downloads via `pypistats.org`; crates.io recent downloads (90 days ÷ 3, flagged as an estimate); RubyGems total downloads (RubyGems publishes no monthly figure, so monthly totals become a lower bound). Direct dependent-package counts come from `deps.dev` (npm, PyPI) and the crates.io reverse-dependencies API. The 500 dependent-repository rule is **not** measured automatically — the report links to GitHub's "Used by" page instead. |
| **Core contributors** | Listed committer or maintainer on a recognized foundation or language project (CPython, Rust team, Node.js TSC, Apache PMC, CNCF, Kubernetes, Linux kernel, Django, Rails, or similar) | **Heuristic:** public membership in 22 recognized GitHub foundation organisations, or 5+ merged PRs in one of 12 foundation organisations in the last 12 months. Always labelled `(heuristic)`; Anthropic confirms the actual role. |
| **Active contributors** | **100+ pull requests merged into repositories you don't own** in the last 12 months | GitHub Search API: merged PRs authored by your account, excluding repositories owned by your own account. |
| **Community builders** | **One of your repositories had 20+ unique external contributors** with merged PRs in the last 12 months | Distinct merged-PR authors in a repository owned by your user account, excluding the owner and known bots, from up to the 1,000 most recent merged PRs. Checks the target repository, or your top 15 owned repositories ranked by forks with `--all-repos`. |
| **Critical infrastructure** | A repository you maintain has an **OpenSSF criticality score of 0.4 or above** | Lookup in the [OpenSSF Criticality Score](https://github.com/ossf/criticality_score) dataset snapshot (2025-07-25). The 30 MB gzip file is downloaded once and cached locally as a compact index. |

Thresholds and criteria come from the [official program page](https://claude.com/contact-sales/claude-for-oss) and its [terms](https://www.anthropic.com/claude-for-oss-terms). They can change — always check the official page before applying.

## Usage

```text
Usage:
  ossgauge [check] [options]      Evaluate eligibility criteria (default command)
  ossgauge criteria               Show the program criteria and how they are measured
  ossgauge --version              Print the version
  ossgauge --help                 Show this help

Options:
  --repo <owner/name>       Repository to evaluate (default: origin remote of cwd)
  --user <login>            GitHub login (default: user of GITHUB_TOKEN / `gh auth token`)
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
```

**Exit codes:** `0` check completed, `1` `--fail-on-ineligible` was set and no published criterion was met, `2` invalid usage or fatal error.

### Examples

```bash
# Check your own account and every repository you own (personal repos, most forks first)
ossgauge check --user AbdullahElTiby --all-repos

# Check a Python or Rust project
ossgauge check --repo pallets/flask --package pypi:flask
ossgauge check --repo serde-rs/serde --package crates:serde

# Machine-readable report for a dashboard or workflow
ossgauge check --repo owner/repo --json > eligibility.json

# Gate a CI job on meeting at least one criterion
ossgauge check --repo owner/repo --fail-on-ineligible
```

### Package auto-detection

When no `--package` flag is given, `ossgauge` reads manifests in the current directory:

| File | Ecosystem | Notes |
| --- | --- | --- |
| `package.json` | npm | Skipped when `"private": true` |
| `pyproject.toml` | PyPI | `[project]` or `[tool.poetry]` name, normalised per PEP 503 |
| `setup.cfg` / `setup.py` | PyPI | Fallback `name = ...` |
| `Cargo.toml` | crates.io | `[package]` name |
| `*.gemspec` | RubyGems | First `*.name = "..."` |

Explicit `--package` flags override auto-detection. A monorepo with several manifests can pass `--package` multiple times.

### JSON output

```jsonc
{
  "tool": { "name": "ossgauge", "version": "1.0.0" },
  "generatedAt": "2026-12-19T08:00:00.000Z",
  "program": {
    "id": "claude-for-oss",
    "name": "Claude for Open Source",
    "url": "https://claude.com/contact-sales/claude-for-oss"
  },
  "subject": {
    "repo": "me/my-lib",
    "user": "me",
    "packages": [{ "ecosystem": "npm", "name": "my-lib" }]
  },
  "summary": { "met": 1, "notMet": 3, "unknown": 1, "total": 5, "meetsAtLeastOne": true },
  "criteria": [
    {
      "id": "maintainers",
      "title": "Maintainers and library authors",
      "status": "met",                 // "met" | "not-met" | "unknown"
      "confidence": "verified",        // "verified" | "heuristic"
      "summary": "250,000 monthly downloads (needs 200,000); 120 direct dependent packages (needs 100).",
      "details": ["• npm:my-lib · 250,000 downloads/month · 120 direct dependents"],
      "metrics": { "monthlyDownloads": 250000, "directDependentPackages": 120 },
      "source": "api.npmjs.org, pypistats.org, crates.io, rubygems.org, deps.dev"
    }
    // … four more criteria
  ],
  "notes": ["Meeting a published criterion gives you a strong basis to apply; …"]
}
```

### GitHub Action

```yaml
name: Eligibility

on:
  schedule:
    - cron: "0 8 * * 1"
  workflow_dispatch:

permissions:
  contents: read

jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: AbdullahElTiby/ossgauge@v1
        with:
          user: ${{ github.repository_owner }}
          packages: npm:my-lib
          args: --all-repos
```

The action runs `ossgauge check` using the npm package and writes the report to the job summary. This repository runs the same check every week in [`eligibility.yml`](.github/workflows/eligibility.yml) and keeps the result in its pinned **Eligibility dashboard** issue.

### Library

```ts
import { evaluateClaudeForOss, GitHubClient } from 'ossgauge';

const github = new GitHubClient({ token: process.env.GITHUB_TOKEN });
const report = await evaluateClaudeForOss({
  repo: 'expressjs/express',
  user: 'expressjs',
  packages: [{ ecosystem: 'npm', name: 'express' }],
  github,
  criticality: { enabled: false },
});

console.log(report.summary); // { met: 2, notMet: 2, unknown: 1, total: 5, meetsAtLeastOne: true }
for (const criterion of report.criteria) {
  console.log(criterion.status.padEnd(8), criterion.title, '—', criterion.summary);
}
```

All data providers accept an injected `fetch` function, and the GitHub source is an interface (`GitHubDataSource`), so the evaluator is easy to test and embed. See [`src/index.ts`](src/index.ts) for every export.

## How it works

```
src/
  bin.ts                      CLI entry point (shebang)
  cli.ts                      orchestration and exit codes
  args.ts                     command-line parser
  detect.ts                   git remote + manifest auto-detection
  report.ts                   terminal and criteria rendering
  types.ts                    shared report types
  programs/claude-for-oss.ts  criteria definitions and evaluation
  sources/github.ts           GitHub REST + Search client
  sources/registries.ts       npm, PyPI, crates.io, RubyGems and deps.dev
  sources/criticality.ts      OpenSSF criticality snapshot loader + cache
```

- **GitHub API** — a token from `GH_TOKEN`, then `GITHUB_TOKEN`, then `gh auth token`. Authenticated requests get 5,000 core requests/hour; GitHub Search allows 30 requests/minute. Criteria are isolated, so a rate-limited or failing source turns only that criterion into `unknown` with the error message instead of crashing the report.
- **Criticality snapshot** — the first run downloads `20250725_all.csv.gz` (about 30 MB) from `ossf/criticality_score`, streams it and stores only repositories scoring ≥ 0.2 (about 24 MB, JSON-free TSV) in `%LOCALAPPDATA%\ossgauge\cache` on Windows or `~/.cache/ossgauge` elsewhere. Set `OSSGAUGE_CACHE_DIR` to relocate it, or pass `--no-criticality` to skip it entirely. The snapshot is a point-in-time dataset, so newer or renamed repositories may not appear.
- **Politeness** — requests retry transient 429/5xx failures with backoff and respect `Retry-After`. `--all-repos` ranks owned repositories by forks and stops at the first one that meets the threshold or after 15 repositories, keeping the scan inside GitHub's search quota.

## Honest limitations

- **ossgauge is not Anthropic.** It is an independent community tool, not affiliated with or endorsed by Anthropic. Only Anthropic can decide on an application.
- **Criteria change.** The definitions live in [`src/programs/claude-for-oss.ts`](src/programs/claude-for-oss.ts); update them if the [program page](https://claude.com/contact-sales/claude-for-oss) changes.
- **Some numbers are estimates or lower bounds.** crates.io monthly downloads are estimated from the last 90 days. RubyGems does not publish monthly downloads or a dependents count, so those packages make the totals lower bounds. deps.dev reports dependents for a package's default version.
- **Dependent repositories (500+) are not measured automatically.** GitHub does not expose that count through its API; the report links to the repository's "Used by" page.
- **Core contributor is a heuristic.** Public org membership and merged-PR counts are hints; Anthropic verifies listed committer/maintainer roles.
- **Community builders only counts personal repositories** (repositories owned by your user account, not organisations you belong to) and inspects up to the 1,000 most recent merged PRs per repository. Bots are excluded by a login heuristic.
- **Anonymous GitHub access is very limited** (60 requests/hour). Use a token.

## Development

```bash
git clone https://github.com/AbdullahElTiby/ossgauge.git
cd ossgauge
npm install
npm run build
npm test
```

The test suite uses Node's built-in test runner and injected fake `fetch` implementations, so it never touches the network. See [CONTRIBUTING.md](CONTRIBUTING.md) for the project layout, guidelines and release process.

## Community

- [Contributing guide](CONTRIBUTING.md)
- [Code of Conduct](CODE_OF_CONDUCT.md)
- [Security policy](SECURITY.md)
- [Changelog](CHANGELOG.md)

## License

[MIT](LICENSE) © Abdullah El Tiby
