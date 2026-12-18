import { execFileSync } from 'node:child_process';
import { HttpError, fetchWithRetry } from '../util.js';

export interface GitHubClientOptions {
  token?: string | null;
  fetchFn?: typeof fetch;
  apiBase?: string;
  /** Number of retries for transient failures (default 2). */
  maxRetries?: number;
}

export interface GitHubRepoInfo {
  fullName: string;
  owner: string;
  name: string;
  htmlUrl: string;
  description: string | null;
  stars: number;
  forks: number;
  defaultBranch: string;
  archived: boolean;
  pushedAt: string | null;
}

export interface OwnedRepo {
  owner: string;
  name: string;
  fullName: string;
  pushedAt: string | null;
  archived: boolean;
  stars: number;
  forks: number;
}

export interface MergedPrSearchOptions {
  author: string;
  /** Exclude pull requests in repositories owned by this user. */
  excludeUser?: string;
  /** Restrict to repositories in this GitHub organisation. */
  org?: string;
  /** Only count PRs merged on or after this date (YYYY-MM-DD). */
  since?: string;
}

export interface PullAuthorSearchResult {
  /** Lower-cased logins of PR authors (one entry per distinct author). */
  authors: Set<string>;
  /** Total number of merged PRs reported by GitHub search. */
  totalCount: number;
  /** True when not all merged PRs could be inspected. */
  truncated: boolean;
}

/** The subset of GitHub functionality the evaluator depends on. */
export interface GitHubDataSource {
  getRepo(owner: string, name: string): Promise<GitHubRepoInfo | null>;
  countMergedPullRequests(options: MergedPrSearchOptions): Promise<number>;
  listMergedPullRequestAuthors(
    owner: string,
    name: string,
    options?: { since?: string; maxPages?: number },
  ): Promise<PullAuthorSearchResult>;
  listOwnedRepos(user: string, options?: { limit?: number }): Promise<OwnedRepo[]>;
  isPublicOrgMember(org: string, user: string): Promise<boolean>;
}

interface ApiRepo {
  full_name: string;
  name: string;
  owner: { login: string };
  html_url: string;
  description: string | null;
  stargazers_count?: number;
  forks_count?: number;
  default_branch?: string;
  archived?: boolean;
  fork?: boolean;
  pushed_at?: string | null;
}

interface SearchIssuesResponse {
  total_count?: number;
  incomplete_results?: boolean;
  items?: Array<{ user?: { login?: string } | null }>;
}

function mapRepo(repo: ApiRepo): GitHubRepoInfo {
  return {
    fullName: repo.full_name,
    owner: repo.owner.login,
    name: repo.name,
    htmlUrl: repo.html_url,
    description: repo.description,
    stars: repo.stargazers_count ?? 0,
    forks: repo.forks_count ?? 0,
    defaultBranch: repo.default_branch ?? 'main',
    archived: Boolean(repo.archived),
    pushedAt: repo.pushed_at ?? null,
  };
}

function extractApiMessage(text: string): string {
  try {
    const parsed = JSON.parse(text) as { message?: string };
    return parsed.message ?? text.slice(0, 200);
  } catch {
    return text.slice(0, 200);
  }
}

function githubError(response: Response, text: string, url: string, authenticated: boolean): HttpError {
  const remaining = response.headers.get('x-ratelimit-remaining');
  const apiMessage = extractApiMessage(text);
  const isRateLimit =
    (response.status === 403 || response.status === 429) &&
    (remaining === '0' || /rate limit/i.test(apiMessage));
  if (isRateLimit) {
    const hint = authenticated
      ? 'Wait for the rate-limit window to reset and try again.'
      : 'Set GITHUB_TOKEN (or run `gh auth login`) to raise the limit from 60 to 5,000 requests per hour.';
    return new HttpError(
      response.status,
      url,
      text,
      `GitHub API rate limit exceeded. ${hint}`,
    );
  }
  return new HttpError(
    response.status,
    url,
    text,
    `GitHub API error ${response.status}: ${apiMessage}`,
  );
}

export class GitHubClient implements GitHubDataSource {
  private readonly token: string | null;
  private readonly fetchFn: typeof fetch;
  private readonly apiBase: string;
  private readonly maxRetries: number;

  constructor(options: GitHubClientOptions = {}) {
    this.token = options.token ?? null;
    this.fetchFn = options.fetchFn ?? fetch;
    this.apiBase = (options.apiBase ?? 'https://api.github.com').replace(/\/+$/, '');
    this.maxRetries = options.maxRetries ?? 2;
  }

  get authenticated(): boolean {
    return Boolean(this.token);
  }

  private headers(): Record<string, string> {
    const headers: Record<string, string> = {
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
    };
    if (this.token) headers.authorization = `Bearer ${this.token}`;
    return headers;
  }

  private async request<T>(
    path: string,
    query?: Record<string, string | number | undefined>,
  ): Promise<T> {
    const url = new URL(this.apiBase + path);
    if (query) {
      for (const [key, value] of Object.entries(query)) {
        if (value !== undefined) url.searchParams.set(key, String(value));
      }
    }
    const response = await fetchWithRetry(url.toString(), {
      fetchFn: this.fetchFn,
      headers: this.headers(),
      retries: this.maxRetries,
    });
    if (response.status === 204) return undefined as T;
    const text = await response.text();
    if (!response.ok) {
      throw githubError(response, text, url.toString(), Boolean(this.token));
    }
    if (!text) return undefined as T;
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new Error(`Invalid JSON received from ${url.toString()}`);
    }
  }

  /** Login of the user the token belongs to, or null when the token is invalid. */
  async getAuthenticatedUser(): Promise<string | null> {
    try {
      const user = await this.request<{ login?: string }>('/user');
      return user?.login ?? null;
    } catch (error) {
      if (error instanceof HttpError && (error.status === 401 || error.status === 403)) {
        return null;
      }
      throw error;
    }
  }

  async getRepo(owner: string, name: string): Promise<GitHubRepoInfo | null> {
    try {
      const repo = await this.request<ApiRepo>(
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`,
      );
      return mapRepo(repo);
    } catch (error) {
      if (error instanceof HttpError && (error.status === 404 || error.status === 451)) {
        return null;
      }
      throw error;
    }
  }

  async countMergedPullRequests(options: MergedPrSearchOptions): Promise<number> {
    const query = ['is:pr', 'is:merged', `author:${options.author}`];
    if (options.excludeUser) query.push(`-user:${options.excludeUser}`);
    if (options.org) query.push(`org:${options.org}`);
    if (options.since) query.push(`merged:>=${options.since}`);
    const data = await this.request<SearchIssuesResponse>('/search/issues', {
      q: query.join(' '),
      per_page: 1,
    });
    return data.total_count ?? 0;
  }

  async listMergedPullRequestAuthors(
    owner: string,
    name: string,
    options: { since?: string; maxPages?: number } = {},
  ): Promise<PullAuthorSearchResult> {
    const { since, maxPages = 10 } = options;
    const query = [`repo:${owner}/${name}`, 'is:pr', 'is:merged'];
    if (since) query.push(`merged:>=${since}`);
    const authors = new Set<string>();
    let totalCount = 0;
    let fetched = 0;
    let truncated = false;

    for (let page = 1; page <= maxPages; page += 1) {
      const data = await this.request<SearchIssuesResponse>('/search/issues', {
        q: query.join(' '),
        per_page: 100,
        page,
        sort: 'created',
        order: 'desc',
      });
      totalCount = data.total_count ?? 0;
      const items = data.items ?? [];
      for (const item of items) {
        const login = item.user?.login;
        if (login) authors.add(login.toLowerCase());
      }
      fetched += items.length;
      if (items.length < 100) break;
      if (fetched >= 1000) {
        truncated = fetched < totalCount;
        break;
      }
      if (page === maxPages) {
        truncated = fetched < totalCount;
      }
    }

    return { authors, totalCount, truncated };
  }

  async listOwnedRepos(user: string, options: { limit?: number } = {}): Promise<OwnedRepo[]> {
    const { limit = 100 } = options;
    const repos: OwnedRepo[] = [];
    for (let page = 1; page <= 5; page += 1) {
      const batch = await this.request<ApiRepo[]>(
        `/users/${encodeURIComponent(user)}/repos`,
        { type: 'owner', sort: 'pushed', direction: 'desc', per_page: 100, page },
      );
      if (!Array.isArray(batch) || batch.length === 0) break;
      for (const repo of batch) {
        if (repo.fork) continue;
        repos.push({
          owner: repo.owner.login,
          name: repo.name,
          fullName: repo.full_name,
          pushedAt: repo.pushed_at ?? null,
          archived: Boolean(repo.archived),
          stars: repo.stargazers_count ?? 0,
          forks: repo.forks_count ?? 0,
        });
        if (repos.length >= limit) return repos;
      }
      if (batch.length < 100) break;
    }
    return repos;
  }

  async isPublicOrgMember(org: string, user: string): Promise<boolean> {
    const url = `${this.apiBase}/orgs/${encodeURIComponent(org)}/members/${encodeURIComponent(user)}`;
    const response = await fetchWithRetry(url, {
      fetchFn: this.fetchFn,
      headers: this.headers(),
      retries: 1,
    });
    if (response.status === 204) return true;
    if (response.status === 404 || response.status === 302) return false;
    const text = await response.text();
    throw githubError(response, text, url, Boolean(this.token));
  }
}

/** Read a token from GH_TOKEN / GITHUB_TOKEN, falling back to the GitHub CLI. */
export function resolveGitHubToken(env: NodeJS.ProcessEnv = process.env): string | null {
  const fromEnv = env.GH_TOKEN?.trim() || env.GITHUB_TOKEN?.trim();
  if (fromEnv) return fromEnv;
  return ghAuthToken();
}

/** Ask the GitHub CLI for its stored token. Returns null when gh is unavailable. */
export function ghAuthToken(): string | null {
  try {
    const output = execFileSync('gh', ['auth', 'token'], {
      encoding: 'utf8',
      timeout: 5000,
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    });
    const token = output.trim();
    return token.length > 0 ? token : null;
  } catch {
    return null;
  }
}
