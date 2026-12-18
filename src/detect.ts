import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import type { PackageRef } from './types.js';
import { parseRepoSlug } from './util.js';
import { normalizePackageName } from './sources/registries.js';

/**
 * Extract "owner/name" from common GitHub remote URLs:
 *   https://github.com/owner/name(.git)
 *   git@github.com:owner/name.git
 *   ssh://git@github.com/owner/name.git
 * Returns null for non-GitHub remotes.
 */
export function parseRepoFromGitUrl(url: string): string | null {
  const trimmed = url.trim();
  const sshMatch = trimmed.match(
    /^(?:ssh:\/\/)?(?:[^@/]+@)?github\.com(?::\d+)?[:/]([^/]+)\/([^/]+?)(?:\.git)?\/?$/i,
  );
  if (sshMatch) {
    return parseRepoSlug(`${sshMatch[1]}/${sshMatch[2]}`);
  }
  return parseRepoSlug(trimmed);
}

/** Detect the GitHub "owner/name" from the origin remote of a local git repo. */
export function detectRepoFromGit(dir: string): string | null {
  try {
    const output = execFileSync('git', ['-C', dir, 'remote', 'get-url', 'origin'], {
      encoding: 'utf8',
      timeout: 5000,
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    });
    return parseRepoFromGitUrl(output);
  } catch {
    return null;
  }
}

function readIfExists(filePath: string): string | null {
  try {
    return existsSync(filePath) ? readFileSync(filePath, 'utf8') : null;
  } catch {
    return null;
  }
}

/** Return the body of an INI/TOML section such as [project], or null. */
function sectionBody(text: string, sectionName: string): string | null {
  const lines = text.split(/\r?\n/);
  const escaped = sectionName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const header = new RegExp(`^\\s*\\[${escaped}\\]\\s*$`);
  let collecting = false;
  const body: string[] = [];
  for (const line of lines) {
    if (header.test(line)) {
      collecting = true;
      continue;
    }
    if (collecting && /^\s*\[/.test(line)) break;
    if (collecting) body.push(line);
  }
  return collecting ? body.join('\n') : null;
}

function firstKeyValue(body: string | null, key: string, allowUnquoted = false): string | null {
  if (!body) return null;
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const quoted = body.match(new RegExp(`^\\s*${escaped}\\s*=\\s*["']([^"']+)["']`, 'm'));
  if (quoted?.[1]) return quoted[1].trim();
  if (!allowUnquoted) return null;
  // INI files (setup.cfg) usually store values without quotes.
  const bare = body.match(new RegExp(`^\\s*${escaped}\\s*=\\s*([^\\r\\n#;]+)`, 'm'));
  return bare?.[1]?.trim() ?? null;
}

function detectNpm(dir: string): PackageRef[] {
  const raw = readIfExists(path.join(dir, 'package.json'));
  if (!raw) return [];
  try {
    const pkg = JSON.parse(raw) as { name?: unknown; private?: unknown };
    if (typeof pkg.name !== 'string' || !pkg.name.trim()) return [];
    if (pkg.private === true) return []; // private packages are not published to npm
    return [{ ecosystem: 'npm', name: pkg.name.trim() }];
  } catch {
    return [];
  }
}

function detectPypi(dir: string): PackageRef[] {
  let name: string | null = null;
  const pyproject = readIfExists(path.join(dir, 'pyproject.toml'));
  if (pyproject) {
    name =
      firstKeyValue(sectionBody(pyproject, 'project'), 'name') ??
      firstKeyValue(sectionBody(pyproject, 'tool.poetry'), 'name');
  }
  if (!name) {
    const setupCfg = readIfExists(path.join(dir, 'setup.cfg'));
    if (setupCfg) name = firstKeyValue(sectionBody(setupCfg, 'metadata'), 'name', true);
  }
  if (!name) {
    const setupPy = readIfExists(path.join(dir, 'setup.py'));
    if (setupPy) {
      const match = setupPy.match(/\bname\s*=\s*["']([^"']+)["']/);
      name = match?.[1] ?? null;
    }
  }
  if (!name) return [];
  return [{ ecosystem: 'pypi', name: normalizePackageName('pypi', name) }];
}

function detectCrates(dir: string): PackageRef[] {
  const raw = readIfExists(path.join(dir, 'Cargo.toml'));
  if (!raw) return [];
  const name = firstKeyValue(sectionBody(raw, 'package'), 'name');
  if (!name) return [];
  return [{ ecosystem: 'crates', name }];
}

function detectGems(dir: string): PackageRef[] {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return [];
  }
  for (const entry of entries) {
    if (!entry.endsWith('.gemspec')) continue;
    const raw = readIfExists(path.join(dir, entry));
    if (!raw) continue;
    const match = raw.match(/\.name\s*=\s*["']([^"']+)["']/);
    if (match?.[1]) return [{ ecosystem: 'gem', name: match[1].trim() }];
  }
  return [];
}

/**
 * Best-effort detection of published packages from manifests in `dir`
 * (package.json, pyproject.toml, setup.cfg, setup.py, Cargo.toml, *.gemspec).
 */
export function detectPackagesFromDir(dir: string): PackageRef[] {
  const found: PackageRef[] = [
    ...detectNpm(dir),
    ...detectPypi(dir),
    ...detectCrates(dir),
    ...detectGems(dir),
  ];
  const seen = new Set<string>();
  return found.filter((ref) => {
    const key = `${ref.ecosystem}:${ref.name.toLowerCase()}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
