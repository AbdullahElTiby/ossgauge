import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import { createGunzip } from 'node:zlib';
import { HttpError, fetchWithRetry } from '../util.js';

/** Snapshot date of the dataset bundled by default. */
export const CRITICALITY_SNAPSHOT = '2025-07-25';
export const CRITICALITY_DATASET_URL =
  'https://raw.githubusercontent.com/ossf/criticality_score/main/data/20250725_all.csv.gz';
/** Scores below this value are not kept in the local index to keep it small. */
export const DEFAULT_MIN_INDEXED_SCORE = 0.2;
/** OpenSSF criticality score required by the Claude for Open Source program. */
export const CRITICALITY_THRESHOLD = 0.4;

export interface CriticalityEntry {
  score: number;
  dependents: number | null;
}

export interface CriticalityIndex {
  snapshot: string;
  datasetUrl: string;
  entries: Map<string, CriticalityEntry>;
  minScore: number;
  fromCache: boolean;
}

export interface LoadCriticalityOptions {
  cacheDir?: string;
  datasetUrl?: string;
  snapshot?: string;
  fetchFn?: typeof fetch;
  minScore?: number;
  onStatus?: (message: string) => void;
}

/** Directory used for the local criticality index cache. */
export function defaultCacheDir(env: NodeJS.ProcessEnv = process.env): string {
  if (env.OSSGAUGE_CACHE_DIR) return env.OSSGAUGE_CACHE_DIR;
  if (process.platform === 'win32') {
    const base = env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    return path.join(base, 'ossgauge', 'cache');
  }
  const base = env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache');
  return path.join(base, 'ossgauge');
}

/** Normalise a repo slug or URL to the "https://github.com/owner/name" key used by the dataset. */
export function normalizeRepoUrl(slugOrUrl: string): string {
  let value = slugOrUrl
    .trim()
    .toLowerCase()
    .replace(/^git\+/, '')
    .replace(/\.git$/, '')
    .replace(/\/+$/, '');
  value = value.replace(/^http:\/\//, 'https://');
  if (value.startsWith('https://github.com/')) return value;
  if (value.startsWith('github.com/')) return `https://${value}`;
  return `https://github.com/${value.replace(/^\/+/, '')}`;
}

/** Look up a repository ("owner/name") in a loaded criticality index. */
export function lookupCriticality(index: CriticalityIndex, repo: string): CriticalityEntry | null {
  return index.entries.get(normalizeRepoUrl(repo)) ?? null;
}

function parseNumberOrNull(value: string | undefined): number | null {
  if (value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Load the OpenSSF criticality dataset, using a compact local cache when
 * available. The first run downloads the gzip-compressed CSV (about 30 MB)
 * from the ossf/criticality_score repository.
 */
export async function loadCriticalityIndex(
  options: LoadCriticalityOptions = {},
): Promise<CriticalityIndex> {
  const snapshot = options.snapshot ?? CRITICALITY_SNAPSHOT;
  const datasetUrl = options.datasetUrl ?? CRITICALITY_DATASET_URL;
  const cacheDir = options.cacheDir ?? defaultCacheDir();
  const minScore = options.minScore ?? DEFAULT_MIN_INDEXED_SCORE;
  const cachePath = path.join(cacheDir, `criticality-${snapshot}.tsv`);

  // 1. Try the local cache first.
  try {
    const cached = await readFile(cachePath, 'utf8');
    const entries = new Map<string, CriticalityEntry>();
    for (const line of cached.split('\n')) {
      if (!line) continue;
      const [url, scoreText, depsText] = line.split('\t');
      const score = Number(scoreText);
      if (!url || !Number.isFinite(score)) continue;
      entries.set(url, { score, dependents: parseNumberOrNull(depsText) });
    }
    return { snapshot, datasetUrl, entries, minScore, fromCache: true };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }

  // 2. Download and stream-parse the dataset.
  options.onStatus?.(
    'downloading the OpenSSF criticality snapshot (about 30 MB; cached locally after the first run)',
  );
  const response = await fetchWithRetry(datasetUrl, {
    fetchFn: options.fetchFn,
    headers: { accept: 'application/gzip, */*' },
    timeoutMs: 180_000,
    retries: 1,
  });
  if (!response.ok || !response.body) {
    throw new HttpError(
      response.status,
      datasetUrl,
      '',
      `Could not download the OpenSSF criticality snapshot (HTTP ${response.status})`,
    );
  }

  const nodeStream = Readable.fromWeb(response.body as unknown as WebReadableStream<Uint8Array>);
  const lines = createInterface({ input: nodeStream.pipe(createGunzip()), crlfDelay: Infinity });
  const entries = new Map<string, CriticalityEntry>();
  const cacheLines: string[] = [];
  let isHeader = true;
  let processed = 0;

  for await (const line of lines) {
    if (isHeader) {
      isHeader = false;
      continue;
    }
    if (!line) continue;
    // Column 0 is repo.url and never contains a comma. Score and dependent
    // count are read from the end so quoted commas elsewhere cannot confuse us.
    const comma = line.indexOf(',');
    if (comma <= 0) continue;
    processed += 1;
    const url = normalizeRepoUrl(line.slice(0, comma));
    const parts = line.slice(comma + 1).split(',');
    const score = Number(parts[parts.length - 3]);
    if (!Number.isFinite(score) || score < minScore) continue;
    const dependents = parseNumberOrNull(parts[parts.length - 4]);
    entries.set(url, { score, dependents });
    cacheLines.push(`${url}\t${score}\t${dependents ?? ''}`);
  }

  // 3. Persist the compact cache (url, score, dependents per line).
  await mkdir(cacheDir, { recursive: true });
  const tempPath = `${cachePath}.${process.pid}.tmp`;
  await writeFile(tempPath, `${cacheLines.join('\n')}\n`, 'utf8');
  await rename(tempPath, cachePath);

  options.onStatus?.(
    `cached ${entries.size} repositories with a criticality score ≥ ${minScore} (from ${processed} rows)`,
  );
  return { snapshot, datasetUrl, entries, minScore, fromCache: false };
}
