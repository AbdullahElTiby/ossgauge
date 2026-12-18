import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  HttpError,
  fetchJson,
  fetchWithRetry,
  formatDate,
  formatNumber,
  parseRepoSlug,
  splitRepoSlug,
  subtractMonths,
  VERSION,
} from '../src/util.js';

test('parseRepoSlug accepts slugs and GitHub URLs', () => {
  assert.equal(parseRepoSlug('expressjs/express'), 'expressjs/express');
  assert.equal(parseRepoSlug('https://github.com/expressjs/express'), 'expressjs/express');
  assert.equal(parseRepoSlug('https://github.com/expressjs/express.git'), 'expressjs/express');
  assert.equal(parseRepoSlug('git+https://github.com/expressjs/express.git'), 'expressjs/express');
  assert.equal(parseRepoSlug('https://github.com/expressjs/express/'), 'expressjs/express');
  assert.equal(parseRepoSlug('not a repo'), null);
  assert.equal(parseRepoSlug('github.com/only-owner'), null);
  assert.equal(parseRepoSlug('../etc/passwd'), null);
  assert.equal(parseRepoSlug('https://gitlab.com/foo/bar'), null);
});

test('splitRepoSlug splits owner and name', () => {
  assert.deepEqual(splitRepoSlug('AbdullahElTiby/ossgauge'), {
    owner: 'AbdullahElTiby',
    name: 'ossgauge',
  });
});

test('date helpers work in UTC', () => {
  const now = new Date('2026-12-19T12:00:00Z');
  assert.equal(formatDate(subtractMonths(now, 12)), '2025-12-19');
  assert.equal(formatDate(subtractMonths(new Date('2026-01-31T00:00:00Z'), 1)), '2025-12-31');
  assert.equal(formatDate(now), '2026-12-19');
});

test('formatNumber adds thousands separators', () => {
  assert.equal(formatNumber(200000), '200,000');
  assert.equal(formatNumber(0), '0');
});

test('VERSION matches a semver-looking value', () => {
  assert.match(VERSION, /^\d+\.\d+\.\d+/);
});

test('fetchJson returns parsed JSON', async () => {
  const fetchFn = (async () =>
    new Response(JSON.stringify({ hello: 'world' }), { status: 200 })) as unknown as typeof fetch;
  const data = await fetchJson<{ hello: string }>('https://example.test/data', { fetchFn, retries: 0 });
  assert.deepEqual(data, { hello: 'world' });
});

test('fetchJson handles 204 responses', async () => {
  const fetchFn = (async () => new Response(null, { status: 204 })) as unknown as typeof fetch;
  const data = await fetchJson<undefined>('https://example.test/none', { fetchFn, retries: 0 });
  assert.equal(data, undefined);
});

test('fetchJson throws HttpError for non-2xx responses', async () => {
  const fetchFn = (async () => new Response('missing', { status: 404 })) as unknown as typeof fetch;
  await assert.rejects(
    fetchJson('https://example.test/missing', { fetchFn, retries: 0 }),
    (error: unknown) => error instanceof HttpError && error.status === 404,
  );
});

test('fetchWithRetry retries retryable statuses and network errors', async () => {
  let calls = 0;
  const fetchFn = (async () => {
    calls += 1;
    if (calls === 1) return new Response('busy', { status: 503, headers: { 'retry-after': '0' } });
    return new Response('ok', { status: 200 });
  }) as unknown as typeof fetch;
  const response = await fetchWithRetry('https://example.test/flaky', { fetchFn, retries: 2 });
  assert.equal(response.status, 200);
  assert.equal(calls, 2);

  let networkCalls = 0;
  const flakyNetwork = (async () => {
    networkCalls += 1;
    if (networkCalls === 1) throw new TypeError('fetch failed');
    return new Response('ok', { status: 200 });
  }) as unknown as typeof fetch;
  const second = await fetchWithRetry('https://example.test/net', { fetchFn: flakyNetwork, retries: 1 });
  assert.equal(second.status, 200);
  assert.equal(networkCalls, 2);
});

test('fetchJson rejects invalid JSON', async () => {
  const fetchFn = (async () => new Response('not json', { status: 200 })) as unknown as typeof fetch;
  await assert.rejects(fetchJson('https://example.test/bad', { fetchFn, retries: 0 }), /Invalid JSON/);
});
