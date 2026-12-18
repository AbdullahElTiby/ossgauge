import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  fetchPackageDependents,
  fetchPackageDownloads,
  formatPackageSpec,
  normalizePackageName,
  parsePackageSpec,
} from '../src/sources/registries.js';

type Handler = (url: string) => Response | Promise<Response>;

function fakeFetch(handler: Handler): typeof fetch {
  return (async (input: string | URL | Request) => handler(String(input))) as unknown as typeof fetch;
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

test('parsePackageSpec parses and normalises supported ecosystems', () => {
  assert.deepEqual(parsePackageSpec('npm:express'), { ecosystem: 'npm', name: 'express' });
  assert.deepEqual(parsePackageSpec('npm:@types/node'), { ecosystem: 'npm', name: '@types/node' });
  assert.deepEqual(parsePackageSpec('PyPI:Requests'), { ecosystem: 'pypi', name: 'requests' });
  assert.deepEqual(parsePackageSpec('pip:My.Package_Name'), { ecosystem: 'pypi', name: 'my-package-name' });
  assert.deepEqual(parsePackageSpec('cargo:serde'), { ecosystem: 'crates', name: 'serde' });
  assert.deepEqual(parsePackageSpec('rubygems:rails'), { ecosystem: 'gem', name: 'rails' });
  assert.equal(formatPackageSpec({ ecosystem: 'crates', name: 'serde' }), 'crates:serde');
});

test('parsePackageSpec rejects malformed specs', () => {
  assert.throws(() => parsePackageSpec('express'), /Expected <ecosystem>:<name>/);
  assert.throws(() => parsePackageSpec('maven:foo'), /Unknown ecosystem/);
  assert.throws(() => parsePackageSpec('npm:'), /Expected <ecosystem>:<name>/);
  assert.throws(() => parsePackageSpec('npm:bad name'), /Invalid package name/);
});

test('normalizePackageName applies PEP 503 to PyPI names', () => {
  assert.equal(normalizePackageName('pypi', 'Foo_Bar.Baz--Qux'), 'foo-bar-baz-qux');
  assert.equal(normalizePackageName('npm', 'Keep-Case'), 'Keep-Case');
});

test('fetchPackageDownloads reads npm monthly downloads', async () => {
  const urls: string[] = [];
  const fetchFn = fakeFetch((url) => {
    urls.push(url);
    return json({ downloads: 1234 });
  });
  const stats = await fetchPackageDownloads({ ecosystem: 'npm', name: '@scope/pkg' }, { fetchFn, retries: 0 });
  assert.equal(stats.monthly, 1234);
  assert.equal(stats.estimated, false);
  assert.equal(stats.source, 'api.npmjs.org');
  assert.equal(urls[0], 'https://api.npmjs.org/downloads/point/last-month/%40scope%2Fpkg');
});

test('fetchPackageDownloads reads PyPI last-month downloads', async () => {
  const fetchFn = fakeFetch(() => json({ data: { last_month: 5000 } }));
  const stats = await fetchPackageDownloads({ ecosystem: 'pypi', name: 'requests' }, { fetchFn, retries: 0 });
  assert.equal(stats.monthly, 5000);
  assert.equal(stats.source, 'pypistats.org');
});

test('fetchPackageDownloads estimates crates.io monthly downloads from 90 days', async () => {
  const fetchFn = fakeFetch(() => json({ crate: { recent_downloads: 3000, downloads: 9000 } }));
  const stats = await fetchPackageDownloads({ ecosystem: 'crates', name: 'serde' }, { fetchFn, retries: 0 });
  assert.equal(stats.monthly, 1000);
  assert.equal(stats.estimated, true);
  assert.equal(stats.total, 9000);
});

test('fetchPackageDownloads reports total RubyGems downloads without a monthly figure', async () => {
  const fetchFn = fakeFetch(() => json({ downloads: 777 }));
  const stats = await fetchPackageDownloads({ ecosystem: 'gem', name: 'rails' }, { fetchFn, retries: 0 });
  assert.equal(stats.monthly, null);
  assert.equal(stats.total, 777);
  assert.match(stats.note ?? '', /RubyGems/);
});

test('fetchPackageDownloads throws on unexpected registry responses', async () => {
  const fetchFn = fakeFetch(() => json({ nope: true }));
  await assert.rejects(
    fetchPackageDownloads({ ecosystem: 'npm', name: 'broken' }, { fetchFn, retries: 0 }),
    /Unexpected npm downloads response/,
  );
});

test('fetchPackageDependents reads deps.dev direct and total counts for npm', async () => {
  const urls: string[] = [];
  const fetchFn = fakeFetch((url) => {
    urls.push(url);
    if (url.includes('/versions/')) {
      return json({ dependentCount: 500, directDependentCount: 120, indirectDependentCount: 380 });
    }
    return json({
      versions: [
        { versionKey: { version: '1.0.0' }, isDefault: false },
        { versionKey: { version: '2.0.0' }, isDefault: true },
      ],
    });
  });
  const stats = await fetchPackageDependents({ ecosystem: 'npm', name: 'my-lib' }, { fetchFn, retries: 0 });
  assert.equal(stats.direct, 120);
  assert.equal(stats.total, 500);
  assert.equal(stats.source, 'deps.dev');
  assert.equal(urls[0], 'https://api.deps.dev/v3/systems/npm/packages/my-lib');
  assert.equal(
    urls[1],
    'https://api.deps.dev/v3alpha/systems/npm/packages/my-lib/versions/2.0.0:dependents',
  );
});

test('fetchPackageDependents reads crates.io reverse dependencies', async () => {
  const fetchFn = fakeFetch(() =>
    json({ meta: { total: 155238 } }),
  );
  const stats = await fetchPackageDependents({ ecosystem: 'crates', name: 'serde' }, { fetchFn, retries: 0 });
  assert.equal(stats.direct, 155238);
  assert.equal(stats.total, null);
  assert.equal(stats.source, 'crates.io reverse dependencies');
});

test('fetchPackageDependents returns a note for packages unknown to deps.dev', async () => {
  const fetchFn = fakeFetch(() => json({ message: 'not found' }, 404));
  const stats = await fetchPackageDependents({ ecosystem: 'pypi', name: 'unknown-pkg' }, { fetchFn, retries: 0 });
  assert.equal(stats.direct, null);
  assert.equal(stats.total, null);
  assert.match(stats.note ?? '', /not indexed by deps\.dev/);
});

test('fetchPackageDependents does not call the network for RubyGems', async () => {
  const fetchFn = fakeFetch(() => {
    throw new Error('should not be called');
  });
  const stats = await fetchPackageDependents({ ecosystem: 'gem', name: 'rails' }, { fetchFn, retries: 0 });
  assert.equal(stats.direct, null);
  assert.match(stats.note ?? '', /does not publish a dependents count/);
});
