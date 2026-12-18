import type { Ecosystem, PackageRef } from '../types.js';
import { HttpError, fetchJson } from '../util.js';

export interface DownloadStats {
  /** Monthly downloads, or null when the registry does not publish one. */
  monthly: number | null;
  /** True when `monthly` is an estimate rather than a published monthly figure. */
  estimated: boolean;
  /** All-time downloads when the registry reports them. */
  total: number | null;
  note: string | null;
  source: string;
}

export interface DependentStats {
  /** Direct dependent packages, or null when unavailable. */
  direct: number | null;
  /** Total (direct + indirect) dependent packages, or null when unavailable. */
  total: number | null;
  note: string | null;
  source: string;
}

export interface RegistryFetchOptions {
  fetchFn?: typeof fetch;
  /** Retries for transient HTTP failures (default 2). */
  retries?: number;
}

/** Data providers the evaluator uses to inspect packages. */
export interface PackageDataSources {
  downloads(ref: PackageRef): Promise<DownloadStats>;
  dependents(ref: PackageRef): Promise<DependentStats>;
}

const ECOSYSTEM_ALIASES: Record<string, Ecosystem> = {
  npm: 'npm',
  pypi: 'pypi',
  pip: 'pypi',
  crates: 'crates',
  crate: 'crates',
  cargo: 'crates',
  'crates.io': 'crates',
  gem: 'gem',
  gems: 'gem',
  rubygems: 'gem',
  ruby: 'gem',
};

export const ECOSYSTEM_LABELS: Record<Ecosystem, string> = {
  npm: 'npm',
  pypi: 'PyPI',
  crates: 'crates.io',
  gem: 'RubyGems',
};

/**
 * Parse a package spec such as "npm:express", "pypi:requests",
 * "crates:serde" or "gem:rails".
 */
export function parsePackageSpec(spec: string): PackageRef {
  const trimmed = spec.trim();
  const colon = trimmed.indexOf(':');
  if (colon <= 0 || colon === trimmed.length - 1) {
    throw new Error(
      `Invalid package spec "${spec}". Expected <ecosystem>:<name>, for example npm:express, pypi:requests, crates:serde or gem:rails.`,
    );
  }
  const rawEcosystem = trimmed.slice(0, colon).trim().toLowerCase();
  const rawName = trimmed.slice(colon + 1).trim();
  const ecosystem = ECOSYSTEM_ALIASES[rawEcosystem];
  if (!ecosystem) {
    throw new Error(
      `Unknown ecosystem "${rawEcosystem}" in "${spec}". Use npm, pypi, crates or gem.`,
    );
  }
  if (!/^[A-Za-z0-9@][A-Za-z0-9@._/-]*$/.test(rawName)) {
    throw new Error(`Invalid package name "${rawName}" in "${spec}".`);
  }
  return { ecosystem, name: normalizePackageName(ecosystem, rawName) };
}

/** Normalise a package name for its registry (PyPI PEP 503 normalisation etc.). */
export function normalizePackageName(ecosystem: Ecosystem, name: string): string {
  const trimmed = name.trim();
  if (ecosystem === 'pypi') {
    return trimmed.toLowerCase().replace(/[-_.]+/g, '-');
  }
  return trimmed;
}

export function formatPackageSpec(ref: PackageRef): string {
  return `${ref.ecosystem}:${ref.name}`;
}

const DEPSDEV_SYSTEMS: Record<Ecosystem, string> = {
  npm: 'npm',
  pypi: 'pypi',
  crates: 'cargo',
  gem: 'rubygems',
};

function asNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** Fetch download statistics for a package from its registry. */
export async function fetchPackageDownloads(
  ref: PackageRef,
  options: RegistryFetchOptions = {},
): Promise<DownloadStats> {
  const { fetchFn, retries } = options;
  const fetchOpts = { fetchFn, retries };
  const encoded = encodeURIComponent(ref.name);

  switch (ref.ecosystem) {
    case 'npm': {
      const url = `https://api.npmjs.org/downloads/point/last-month/${encoded}`;
      const data = await fetchJson<{ downloads?: number }>(url, fetchOpts);
      const monthly = asNumber(data.downloads);
      if (monthly === null) throw new Error(`Unexpected npm downloads response for ${ref.name}`);
      return { monthly, estimated: false, total: null, note: null, source: 'api.npmjs.org' };
    }
    case 'pypi': {
      const url = `https://pypistats.org/api/packages/${encoded}/recent`;
      const data = await fetchJson<{ data?: { last_month?: number } }>(url, fetchOpts);
      const monthly = asNumber(data.data?.last_month);
      if (monthly === null) throw new Error(`Unexpected pypistats response for ${ref.name}`);
      return { monthly, estimated: false, total: null, note: null, source: 'pypistats.org' };
    }
    case 'crates': {
      const url = `https://crates.io/api/v1/crates/${encoded}`;
      const data = await fetchJson<{
        crate?: { recent_downloads?: number | null; downloads?: number | null };
      }>(url, fetchOpts);
      const recent = asNumber(data.crate?.recent_downloads);
      const total = asNumber(data.crate?.downloads);
      if (recent === null) {
        return {
          monthly: null,
          estimated: false,
          total,
          note: 'crates.io did not report recent downloads',
          source: 'crates.io',
        };
      }
      return {
        monthly: Math.round(recent / 3),
        estimated: true,
        total,
        note: 'monthly figure is estimated from recent_downloads (last 90 days) ÷ 3',
        source: 'crates.io',
      };
    }
    case 'gem': {
      const url = `https://rubygems.org/api/v1/gems/${encoded}.json`;
      const data = await fetchJson<{ downloads?: number }>(url, fetchOpts);
      const total = asNumber(data.downloads);
      return {
        monthly: null,
        estimated: false,
        total,
        note: 'RubyGems does not publish a monthly download count',
        source: 'rubygems.org',
      };
    }
  }
}

const emptyDependents = (note: string, source = 'n/a'): DependentStats => ({
  direct: null,
  total: null,
  note,
  source,
});

/** Fetch dependent-package counts for a package from deps.dev / crates.io. */
export async function fetchPackageDependents(
  ref: PackageRef,
  options: RegistryFetchOptions = {},
): Promise<DependentStats> {
  const { fetchFn, retries } = options;
  const fetchOpts = { fetchFn, retries };

  if (ref.ecosystem === 'gem') {
    return emptyDependents('RubyGems does not publish a dependents count');
  }

  if (ref.ecosystem === 'crates') {
    const url = `https://crates.io/api/v1/crates/${encodeURIComponent(ref.name)}/reverse_dependencies?per_page=1`;
    try {
      const data = await fetchJson<{ meta?: { total?: number } }>(url, fetchOpts);
      const total = asNumber(data.meta?.total);
      if (total === null) return emptyDependents('crates.io did not report reverse dependencies', 'crates.io');
      return {
        direct: total,
        total: null,
        note: 'reverse dependencies reported by crates.io',
        source: 'crates.io reverse dependencies',
      };
    } catch (error) {
      if (error instanceof HttpError && error.status === 404) {
        return emptyDependents('package not found on crates.io', 'crates.io');
      }
      throw error;
    }
  }

  // npm and PyPI: deps.dev knows the dependency graph and default version.
  const system = DEPSDEV_SYSTEMS[ref.ecosystem];
  const encoded = encodeURIComponent(ref.name);
  try {
    const pkgUrl = `https://api.deps.dev/v3/systems/${system}/packages/${encoded}`;
    const pkg = await fetchJson<{
      versions?: Array<{ versionKey?: { version?: string }; isDefault?: boolean }>;
    }>(pkgUrl, fetchOpts);
    const versions = pkg.versions ?? [];
    if (versions.length === 0) {
      return emptyDependents('no versions indexed by deps.dev', 'deps.dev');
    }
    const defaultVersion =
      [...versions].reverse().find((v) => v.isDefault && v.versionKey?.version) ??
      versions[versions.length - 1];
    const version = defaultVersion?.versionKey?.version;
    if (!version) return emptyDependents('no default version indexed by deps.dev', 'deps.dev');

    const dependentsUrl = `https://api.deps.dev/v3alpha/systems/${system}/packages/${encoded}/versions/${encodeURIComponent(version)}:dependents`;
    const data = await fetchJson<{
      directDependentCount?: number;
      dependentCount?: number;
    }>(dependentsUrl, fetchOpts);
    return {
      direct: asNumber(data.directDependentCount),
      total: asNumber(data.dependentCount),
      note: `deps.dev, default version ${version}`,
      source: 'deps.dev',
    };
  } catch (error) {
    if (error instanceof HttpError && error.status === 404) {
      return emptyDependents('package not indexed by deps.dev', 'deps.dev');
    }
    throw error;
  }
}

/** Default data sources backed by the public registries. */
export const defaultPackageDataSources: PackageDataSources = {
  downloads: (ref) => fetchPackageDownloads(ref),
  dependents: (ref) => fetchPackageDependents(ref),
};
