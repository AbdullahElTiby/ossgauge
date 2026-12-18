/** Package ecosystems supported by ossgauge. */
export type Ecosystem = 'npm' | 'pypi' | 'crates' | 'gem';

/** A package reference in a specific registry ecosystem. */
export interface PackageRef {
  ecosystem: Ecosystem;
  name: string;
}

export type CriterionStatus = 'met' | 'not-met' | 'unknown';

export type CriterionConfidence = 'verified' | 'heuristic';

/** Result of evaluating one eligibility criterion. */
export interface CriterionResult {
  id: string;
  title: string;
  status: CriterionStatus;
  confidence: CriterionConfidence;
  /** One-line headline, e.g. "142 direct dependent packages (needs 100)". */
  summary: string;
  /** Supporting bullet points shown beneath the headline. */
  details: string[];
  metrics?: Record<string, number | string | boolean | null>;
  source?: string;
  error?: string;
}

export interface ProgramSummary {
  met: number;
  notMet: number;
  unknown: number;
  total: number;
  meetsAtLeastOne: boolean;
}

/** Complete, JSON-serialisable eligibility report. */
export interface EligibilityReport {
  tool: { name: string; version: string };
  generatedAt: string;
  program: { id: string; name: string; url: string };
  subject: {
    repo: string | null;
    user: string | null;
    packages: PackageRef[];
  };
  summary: ProgramSummary;
  criteria: CriterionResult[];
  notes: string[];
}
