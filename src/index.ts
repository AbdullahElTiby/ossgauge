export { VERSION, GITHUB_REPO } from './util.js';
export type {
  CriterionConfidence,
  CriterionResult,
  CriterionStatus,
  Ecosystem,
  EligibilityReport,
  PackageRef,
  ProgramSummary,
} from './types.js';
export { parseArgs, helpText, UsageError } from './args.js';
export type { CliOptions, Command } from './args.js';
export { runCli } from './cli.js';
export type { CliIO } from './cli.js';
export {
  CLAUDE_FOR_OSS,
  CLAUDE_FOR_OSS_CRITERIA,
  CORE_SEARCH_ORGS,
  RECOGNIZED_FOUNDATIONS,
  THRESHOLDS,
  evaluateClaudeForOss,
  isBotLogin,
} from './programs/claude-for-oss.js';
export type {
  CriterionDefinition,
  EvaluateOptions,
} from './programs/claude-for-oss.js';
export { renderCriteria, renderReport, wrapText } from './report.js';
export type { RenderOptions } from './report.js';
export {
  detectPackagesFromDir,
  detectRepoFromGit,
  parseRepoFromGitUrl,
} from './detect.js';
export {
  GitHubClient,
  ghAuthToken,
  resolveGitHubToken,
} from './sources/github.js';
export type {
  GitHubClientOptions,
  GitHubDataSource,
  GitHubRepoInfo,
  MergedPrSearchOptions,
  OwnedRepo,
  PullAuthorSearchResult,
} from './sources/github.js';
export {
  ECOSYSTEM_LABELS,
  defaultPackageDataSources,
  fetchPackageDependents,
  fetchPackageDownloads,
  formatPackageSpec,
  normalizePackageName,
  parsePackageSpec,
} from './sources/registries.js';
export type {
  DependentStats,
  DownloadStats,
  PackageDataSources,
} from './sources/registries.js';
export {
  CRITICALITY_DATASET_URL,
  CRITICALITY_SNAPSHOT,
  CRITICALITY_THRESHOLD,
  DEFAULT_MIN_INDEXED_SCORE,
  defaultCacheDir,
  loadCriticalityIndex,
  lookupCriticality,
  normalizeRepoUrl,
} from './sources/criticality.js';
export type {
  CriticalityEntry,
  CriticalityIndex,
  LoadCriticalityOptions,
} from './sources/criticality.js';
