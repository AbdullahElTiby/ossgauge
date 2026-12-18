import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

function readPackageVersion(): string {
  try {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const pkgPath = path.resolve(here, '../../package.json');
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as { version?: string };
    return pkg.version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}

export const VERSION: string = readPackageVersion();
export const GITHUB_REPO = 'AbdullahElTiby/ossgauge';
export const USER_AGENT = `ossgauge/${VERSION} (+https://github.com/${GITHUB_REPO})`;

/** Error thrown for non-2xx HTTP responses. */
export class HttpError extends Error {
  readonly status: number;
  readonly url: string;
  readonly body: string;

  constructor(status: number, url: string, body = '', message?: string) {
    super(message ?? `HTTP ${status} for ${url}`);
    this.name = 'HttpError';
    this.status = status;
    this.url = url;
    this.body = body;
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface FetchOptions {
  fetchFn?: typeof fetch;
  headers?: Record<string, string>;
  timeoutMs?: number;
  /** Number of retries after the first attempt (default 2). */
  retries?: number;
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
}

/**
 * Fetch a URL, retrying transient failures (network errors, 429, 5xx) with
 * exponential backoff. The returned Response may still be a non-2xx status
 * such as 404; callers decide how to treat it.
 */
export async function fetchWithRetry(url: string, options: FetchOptions = {}): Promise<Response> {
  const { fetchFn = fetch, headers = {}, timeoutMs = 20_000, retries = 2 } = options;
  const attempts = Math.max(1, retries + 1);
  let lastError: unknown;

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      const response = await fetchFn(url, {
        headers: { 'user-agent': USER_AGENT, accept: 'application/json', ...headers },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (isRetryableStatus(response.status) && attempt < attempts - 1) {
        const retryAfter = Number(response.headers.get('retry-after'));
        const waitMs =
          Number.isFinite(retryAfter) && retryAfter > 0
            ? Math.min(retryAfter * 1000, 5000)
            : 300 * 2 ** attempt;
        await sleep(waitMs);
        continue;
      }
      return response;
    } catch (error) {
      lastError = error;
      if (attempt < attempts - 1) {
        await sleep(300 * 2 ** attempt);
        continue;
      }
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error(`Request failed: ${url}`);
}

/** Fetch and parse a JSON document. Throws HttpError for non-2xx responses. */
export async function fetchJson<T>(url: string, options: FetchOptions = {}): Promise<T> {
  const response = await fetchWithRetry(url, options);
  if (response.status === 204) return undefined as T;
  const text = await response.text();
  if (!response.ok) {
    throw new HttpError(response.status, url, text.slice(0, 300));
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(`Invalid JSON received from ${url}`);
  }
}

export function describeError(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

const numberFormatter = new Intl.NumberFormat('en-US');

export function formatNumber(value: number): string {
  return numberFormatter.format(value);
}

/** Return the UTC date `months` before `date`. */
export function subtractMonths(date: Date, months: number): Date {
  const copy = new Date(date.getTime());
  copy.setUTCMonth(copy.getUTCMonth() - months);
  return copy;
}

/** Format a date as YYYY-MM-DD (UTC). */
export function formatDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Normalise "owner/name" or a GitHub URL to "owner/name", or null if invalid. */
export function parseRepoSlug(input: string): string | null {
  const cleaned = input
    .trim()
    .replace(/^git\+/, '')
    .replace(/\.git$/i, '')
    .replace(/\/+$/, '');
  // GitHub logins contain alphanumerics and hyphens only; repository names may
  // also contain dots and underscores.
  const ownerPattern = '[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?';
  const match =
    cleaned.match(
      new RegExp(
        `^(?:https?:\\/\\/)?(?:www\\.)?github\\.com[/:](${ownerPattern})\\/([A-Za-z0-9_.-]+)$`,
        'i',
      ),
    ) ?? cleaned.match(new RegExp(`^(${ownerPattern})\\/([A-Za-z0-9_.-]+)$`));
  if (!match) return null;
  const owner = match[1];
  const name = match[2];
  if (!owner || !name || name === '.' || name === '..') {
    return null;
  }
  return `${owner}/${name}`;
}

export function splitRepoSlug(slug: string): { owner: string; name: string } {
  const [owner = '', name = ''] = slug.split('/');
  return { owner, name };
}
