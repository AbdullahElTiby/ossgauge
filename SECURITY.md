# Security Policy

## Supported versions

Only the latest release of ossgauge receives security fixes.

## Reporting a vulnerability

Please **do not** open a public issue for security problems.

Report vulnerabilities privately through GitHub's [private vulnerability reporting](https://github.com/AbdullahElTiby/ossgauge/security/advisories/new). Include:

- a description of the issue and its impact,
- steps to reproduce it,
- the ossgauge version and Node.js version you used.

You can expect an initial response within a few days. Please give the maintainer a reasonable opportunity to release a fix before disclosing the issue publicly.

## Scope notes

ossgauge runs locally, has no runtime dependencies and only makes read-only HTTPS requests to public APIs:

- `api.github.com`
- `api.npmjs.org`
- `pypistats.org`
- `crates.io`
- `rubygems.org`
- `api.deps.dev`
- `raw.githubusercontent.com` (OpenSSF criticality snapshot)

It never transmits your GitHub token anywhere except `api.github.com`. If you find a behaviour that contradicts any of these statements, please report it.
