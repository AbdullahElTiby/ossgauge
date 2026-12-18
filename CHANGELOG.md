# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.0.0] - 2026-12-19

### Added

- `ossgauge check` command evaluating all five published Claude for Open Source criteria:
  - **Maintainers and library authors** — monthly downloads and direct dependent-package counts from npm, PyPI, crates.io, RubyGems and deps.dev, with lower-bound and estimate flags.
  - **Core contributors** — heuristic based on public foundation organisation membership or 5+ merged PRs in a recognised foundation in the last 12 months.
  - **Active contributors** — merged PRs authored outside your own repositories in the last 12 months (threshold 100).
  - **Community builders** — distinct external contributors with merged PRs in a repository you own (threshold 20), with optional `--all-repos` scanning of owned repositories ranked by forks.
  - **Critical infrastructure** — OpenSSF criticality score lookup (threshold 0.40) from the published 2025-07-25 snapshot, downloaded once and cached locally.
- Automatic detection of the repository from the git `origin` remote and of packages from `package.json`, `pyproject.toml`, `setup.cfg`, `setup.py`, `Cargo.toml` and `*.gemspec`.
- Terminal report with colour, status symbols and per-criterion details; `--json` output for automation; `--fail-on-ineligible` exit code for CI.
- `ossgauge criteria` command documenting each criterion, how it is measured and its data sources.
- Zero-runtime-dependency TypeScript library API (`evaluateClaudeForOss`, `GitHubClient`, registry and criticality sources) with injectable `fetch`.
- GitHub Action (`action.yml`) that runs the check and publishes the report to the job summary.
- Repository automation: CI on Linux, Windows and macOS with Node.js 20/22/24; npm release workflow with provenance; CodeQL analysis; OpenSSF Scorecard; Dependabot; weekly Eligibility dashboard workflow that keeps an issue updated with the live report.
- Documentation: README, CONTRIBUTING, CODE_OF_CONDUCT (Contributor Covenant 2.1), SECURITY, issue forms and pull request template.

[Unreleased]: https://github.com/AbdullahElTiby/ossgauge/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/AbdullahElTiby/ossgauge/releases/tag/v1.0.0
