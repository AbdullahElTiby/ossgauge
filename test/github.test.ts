import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GitHubClient, resolveGitHubToken } from '../src/sources/github.js';
import { HttpError } from '../src/util.js';

interface Call {
  url: URL;
  init?: RequestInit;
}

function makeClient(
  handler: (url: URL, init?: RequestInit) => Response | Promise<Response>,
  token: string | null = 'test-token',
): { client: GitHubClient; calls: Call[] } {
  const calls: Call[] = [];
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push({ url, init });
    return handler(url, init);
  }) as unknown as typeof fetch;
  const client = new GitHubClient({
    token,
    fetchFn,
    apiBase: 'https://api.test',
    maxRetries: 0,
  });
  return { client, calls };
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function headerValue(init: RequestInit | undefined, name: string): string | undefined {
  const headers = init?.headers as Record<string, string> | undefined;
  return headers?.[name];
}

test('getAuthenticatedUser sends the token and returns the login', async () => {
  const { client, calls } = makeClient(() => json({ login: 'octocat' }));
  assert.equal(await client.getAuthenticatedUser(), 'octocat');
  assert.equal(calls[0]?.url.pathname, '/user');
  assert.equal(headerValue(calls[0]?.init, 'authorization'), 'Bearer test-token');
});

test('getAuthenticatedUser returns null for an invalid token', async () => {
  const { client } = makeClient(() => json({ message: 'Bad credentials' }, 401));
  assert.equal(await client.getAuthenticatedUser(), null);
});

test('getRepo maps repository fields and returns null on 404', async () => {
  const { client, calls } = makeClient((url) => {
    if (url.pathname === '/repos/owner/repo') {
      return json({
        full_name: 'owner/repo',
        name: 'repo',
        owner: { login: 'owner' },
        html_url: 'https://github.com/owner/repo',
        description: 'A repo',
        stargazers_count: 42,
        forks_count: 3,
        default_branch: 'main',
        archived: false,
        pushed_at: '2026-01-01T00:00:00Z',
      });
    }
    return json({ message: 'Not Found' }, 404);
  });
  const info = await client.getRepo('owner', 'repo');
  assert.equal(info?.fullName, 'owner/repo');
  assert.equal(info?.stars, 42);
  assert.equal(info?.forks, 3);
  assert.equal(info?.archived, false);
  assert.equal(calls[0]?.url.pathname, '/repos/owner/repo');
  assert.equal(await client.getRepo('owner', 'missing'), null);
});

test('countMergedPullRequests builds the search query and returns total_count', async () => {
  const { client, calls } = makeClient(() => json({ total_count: 17 }));
  const count = await client.countMergedPullRequests({
    author: 'me',
    excludeUser: 'me',
    org: 'apache',
    since: '2025-12-19',
  });
  assert.equal(count, 17);
  assert.equal(calls[0]?.url.pathname, '/search/issues');
  assert.equal(
    calls[0]?.url.searchParams.get('q'),
    'is:pr is:merged author:me -user:me org:apache merged:>=2025-12-19',
  );
  assert.equal(calls[0]?.url.searchParams.get('per_page'), '1');
});

test('countMergedPullRequests omits optional qualifiers', async () => {
  const { client, calls } = makeClient(() => json({ total_count: 0 }));
  await client.countMergedPullRequests({ author: 'me' });
  assert.equal(calls[0]?.url.searchParams.get('q'), 'is:pr is:merged author:me');
});

test('listMergedPullRequestAuthors paginates, dedupes and lower-cases logins', async () => {
  const pageOne = Array.from({ length: 100 }, (_, index) => ({
    user: { login: `User${index}` },
  }));
  const pageTwo = Array.from({ length: 50 }, (_, index) => ({
    user: { login: `user${index}` },
  }));
  const { client, calls } = makeClient((url) => {
    const page = url.searchParams.get('page');
    if (page === '1') return json({ total_count: 150, items: pageOne });
    return json({ total_count: 150, items: pageTwo });
  });
  const result = await client.listMergedPullRequestAuthors('owner', 'repo', {
    since: '2025-12-19',
  });
  assert.equal(result.authors.size, 100);
  assert.equal(result.totalCount, 150);
  assert.equal(result.truncated, false);
  assert.equal(calls.length, 2);
  assert.equal(
    calls[0]?.url.searchParams.get('q'),
    'repo:owner/repo is:pr is:merged merged:>=2025-12-19',
  );
});

test('listMergedPullRequestAuthors marks results truncated at maxPages', async () => {
  const pageOne = Array.from({ length: 100 }, (_, index) => ({
    user: { login: `user${index}` },
  }));
  const { client, calls } = makeClient(() => json({ total_count: 250, items: pageOne }));
  const result = await client.listMergedPullRequestAuthors('owner', 'repo', { maxPages: 1 });
  assert.equal(result.authors.size, 100);
  assert.equal(result.totalCount, 250);
  assert.equal(result.truncated, true);
  assert.equal(calls.length, 1);
});

test('listMergedPullRequestAuthors ignores items without a user', async () => {
  const { client } = makeClient(() => json({ total_count: 2, items: [{ user: null }, {}] }));
  const result = await client.listMergedPullRequestAuthors('owner', 'repo');
  assert.equal(result.authors.size, 0);
  assert.equal(result.truncated, false);
});

test('listOwnedRepos filters forks and respects the limit', async () => {
  const { client, calls } = makeClient(() =>
    json([
      { full_name: 'me/a', name: 'a', owner: { login: 'me' }, html_url: '', description: null, fork: false, stargazers_count: 5 },
      { full_name: 'me/fork', name: 'fork', owner: { login: 'me' }, html_url: '', description: null, fork: true },
      { full_name: 'me/b', name: 'b', owner: { login: 'me' }, html_url: '', description: null, fork: false },
      { full_name: 'me/c', name: 'c', owner: { login: 'me' }, html_url: '', description: null, fork: false },
    ]),
  );
  const repos = await client.listOwnedRepos('me', { limit: 2 });
  assert.deepEqual(repos.map((r) => r.fullName), ['me/a', 'me/b']);
  assert.equal(repos[0]?.stars, 5);
  const params = calls[0]?.url.searchParams;
  assert.equal(params?.get('type'), 'owner');
  assert.equal(params?.get('sort'), 'pushed');
});

test('isPublicOrgMember distinguishes 204, 404 and errors', async () => {
  const member = makeClient(() => new Response(null, { status: 204 }));
  assert.equal(await member.client.isPublicOrgMember('python', 'me'), true);

  const notMember = makeClient(() => json({ message: 'Not Found' }, 404));
  assert.equal(await notMember.client.isPublicOrgMember('python', 'me'), false);

  const forbidden = makeClient(() =>
    new Response(JSON.stringify({ message: 'Forbidden' }), {
      status: 403,
      headers: { 'x-ratelimit-remaining': '4999', 'content-type': 'application/json' },
    }),
  );
  await assert.rejects(
    forbidden.client.isPublicOrgMember('python', 'me'),
    (error: unknown) => error instanceof HttpError && error.status === 403,
  );
});

test('rate limit responses produce a helpful error', async () => {
  const { client } = makeClient(
    () =>
      new Response(JSON.stringify({ message: 'API rate limit exceeded for user' }), {
        status: 403,
        headers: { 'x-ratelimit-remaining': '0', 'content-type': 'application/json' },
      }),
  );
  await assert.rejects(
    client.countMergedPullRequests({ author: 'me' }),
    (error: unknown) =>
      error instanceof HttpError &&
      error.status === 403 &&
      /rate limit exceeded/i.test(error.message) &&
      /Wait for the rate-limit window/.test(error.message),
  );
});

test('unauthenticated rate limit errors mention GITHUB_TOKEN', async () => {
  const { client } = makeClient(
    () =>
      new Response(JSON.stringify({ message: 'API rate limit exceeded' }), {
        status: 403,
        headers: { 'x-ratelimit-remaining': '0', 'content-type': 'application/json' },
      }),
    null,
  );
  await assert.rejects(
    client.countMergedPullRequests({ author: 'me' }),
    /Set GITHUB_TOKEN/,
  );
});

test('resolveGitHubToken prefers GH_TOKEN then GITHUB_TOKEN', () => {
  assert.equal(resolveGitHubToken({ GH_TOKEN: 'a', GITHUB_TOKEN: 'b' }), 'a');
  assert.equal(resolveGitHubToken({ GITHUB_TOKEN: 'b' }), 'b');
  const fallback = resolveGitHubToken({});
  assert.ok(fallback === null || typeof fallback === 'string');
});
