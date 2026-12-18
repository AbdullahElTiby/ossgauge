import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import {
  loadCriticalityIndex,
  lookupCriticality,
  normalizeRepoUrl,
} from '../src/sources/criticality.js';
import { HttpError } from '../src/util.js';

function tempDir(t: { after: (fn: () => void) => void }): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'ossgauge-criticality-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const FIXTURE_CSV = [
  'repo.url,repo.language,repo.license,repo.star_count,repo.created_at,repo.updated_at,legacy.created_since,legacy.updated_since,legacy.contributor_count,legacy.org_count,legacy.commit_frequency,legacy.recent_release_count,legacy.updated_issues_count,legacy.closed_issues_count,legacy.issue_comment_frequency,legacy.github_mention_count,depsdev.dependent_count,default_score,collection_date,worker_commit_id',
  'https://github.com/Acme/High,Rust,MIT License,"license, with comma",10,2020-01-01T00:00:00Z,2025-01-01T00:00:00Z,50,10,5,2,0.4,3,2,1,2,1,100,0.85,2025-07-25T01:03:55Z,abc123',
  'https://github.com/acme/low,JavaScript,,1,2024-01-01T00:00:00Z,2025-01-01T00:00:00Z,1,1,1,1,0,0,0,0,0,0,1,0.05,2025-07-25T01:03:55Z,abc123',
  'https://github.com/acme/edge,Go,MIT License,5,2021-01-01T00:00:00Z,2025-01-01T00:00:00Z,4,3,2,1,0.1,1,0,0,0,0,,0.4,2025-07-25T01:03:55Z,abc123',
  '',
].join('\n');

function gzipFetch(csv: string): { fetchFn: typeof fetch; calls: () => number } {
  let count = 0;
  const body = gzipSync(Buffer.from(csv, 'utf8'));
  const fetchFn = (async () => {
    count += 1;
    return new Response(body, { status: 200, headers: { 'content-type': 'application/gzip' } });
  }) as unknown as typeof fetch;
  return { fetchFn, calls: () => count };
}

test('normalizeRepoUrl handles slugs, URLs and git suffixes', () => {
  assert.equal(normalizeRepoUrl('Acme/High'), 'https://github.com/acme/high');
  assert.equal(normalizeRepoUrl('https://github.com/Acme/High.git'), 'https://github.com/acme/high');
  assert.equal(normalizeRepoUrl('git+https://github.com/Acme/High.git'), 'https://github.com/acme/high');
  assert.equal(normalizeRepoUrl('http://github.com/acme/high/'), 'https://github.com/acme/high');
  assert.equal(normalizeRepoUrl('github.com/acme/high'), 'https://github.com/acme/high');
});

test('first load streams the gzip dataset, filters low scores and writes a cache', async (t) => {
  const cacheDir = tempDir(t);
  const { fetchFn, calls } = gzipFetch(FIXTURE_CSV);
  const messages: string[] = [];
  const index = await loadCriticalityIndex({
    cacheDir,
    datasetUrl: 'https://example.test/criticality.csv.gz',
    fetchFn,
    onStatus: (message) => messages.push(message),
  });

  assert.equal(index.fromCache, false);
  assert.equal(calls(), 1);
  assert.equal(index.entries.size, 2);
  assert.deepEqual(lookupCriticality(index, 'acme/high'), { score: 0.85, dependents: 100 });
  assert.deepEqual(lookupCriticality(index, 'ACME/HIGH'), { score: 0.85, dependents: 100 });
  assert.deepEqual(lookupCriticality(index, 'acme/edge'), { score: 0.4, dependents: null });
  assert.equal(lookupCriticality(index, 'acme/low'), null);
  assert.equal(lookupCriticality(index, 'acme/missing'), null);

  const cachePath = path.join(cacheDir, 'criticality-2025-07-25.tsv');
  const cached = readFileSync(cachePath, 'utf8').split('\n').filter((line) => line.length > 0);
  assert.deepEqual(cached, [
    'https://github.com/acme/high\t0.85\t100',
    'https://github.com/acme/edge\t0.4\t',
  ]);
  assert.ok(messages.some((m) => /downloading/i.test(m)));
  assert.ok(messages.some((m) => /cached 2 repositories/.test(m)));
});

test('second load uses the local cache without any network request', async (t) => {
  const cacheDir = tempDir(t);
  const first = gzipFetch(FIXTURE_CSV);
  await loadCriticalityIndex({ cacheDir, fetchFn: first.fetchFn });
  assert.equal(first.calls(), 1);

  const failingFetch = (async () => {
    throw new Error('network should not be used');
  }) as unknown as typeof fetch;
  const index = await loadCriticalityIndex({ cacheDir, fetchFn: failingFetch });
  assert.equal(index.fromCache, true);
  assert.equal(index.entries.size, 2);
  assert.deepEqual(lookupCriticality(index, 'acme/high'), { score: 0.85, dependents: 100 });
});

test('minScore option keeps lower-scoring repositories out of the index', async (t) => {
  const cacheDir = tempDir(t);
  const { fetchFn } = gzipFetch(FIXTURE_CSV);
  const index = await loadCriticalityIndex({ cacheDir, fetchFn, minScore: 0.8 });
  assert.equal(index.entries.size, 1);
  assert.ok(index.entries.has('https://github.com/acme/high'));
  assert.equal(lookupCriticality(index, 'acme/edge'), null);
});

test('snapshot name controls the cache file name', async (t) => {
  const cacheDir = tempDir(t);
  const { fetchFn } = gzipFetch(FIXTURE_CSV);
  const index = await loadCriticalityIndex({
    cacheDir,
    fetchFn,
    snapshot: '2030-01-01',
    minScore: 0.2,
  });
  assert.equal(index.snapshot, '2030-01-01');
  const cachePath = path.join(cacheDir, 'criticality-2030-01-01.tsv');
  assert.ok(readFileSync(cachePath, 'utf8').includes('https://github.com/acme/high'));
});

test('HTTP failures throw HttpError and do not write a cache file', async (t) => {
  const cacheDir = tempDir(t);
  const fetchFn = (async () =>
    new Response('nope', { status: 500 })) as unknown as typeof fetch;
  await assert.rejects(
    loadCriticalityIndex({ cacheDir, fetchFn }),
    (error: unknown) => error instanceof HttpError && error.status === 500,
  );
  assert.throws(() => readFileSync(path.join(cacheDir, 'criticality-2025-07-25.tsv')));
});
