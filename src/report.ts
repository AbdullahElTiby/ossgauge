import type { CriterionResult, CriterionStatus, EligibilityReport } from './types.js';
import {
  CLAUDE_FOR_OSS,
  CLAUDE_FOR_OSS_CRITERIA,
} from './programs/claude-for-oss.js';
import { formatPackageSpec } from './sources/registries.js';

export interface RenderOptions {
  /** Emit ANSI colour codes (default false). */
  color?: boolean;
}

type Style = 'bold' | 'dim' | 'red' | 'green' | 'yellow' | 'cyan';

const ANSI: Record<Style | 'reset', string> = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  cyan: '\x1b[36m',
};

/** Wrap plain text into lines no longer than `width` characters. */
export function wrapText(text: string, width: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    if (!current) {
      current = word;
    } else if (current.length + 1 + word.length <= width) {
      current += ` ${word}`;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines.length > 0 ? lines : [''];
}

interface Styler {
  (text: string, style: Style): string;
}

function makeStyler(enabled: boolean): Styler {
  return (text, style) => (enabled ? `${ANSI[style]}${text}${ANSI.reset}` : text);
}

const STATUS_META: Record<CriterionStatus, { symbol: string; label: string; style: Style }> = {
  met: { symbol: '✓', label: 'MET', style: 'green' },
  'not-met': { symbol: '✗', label: 'NOT MET', style: 'red' },
  unknown: { symbol: '?', label: 'UNKNOWN', style: 'yellow' },
};

const INNER_WIDTH = 76;
const DETAIL_WIDTH = 68;

/** Render a complete eligibility report for the terminal. */
export function renderReport(report: EligibilityReport, options: RenderOptions = {}): string {
  const paint = makeStyler(Boolean(options.color));
  const lines: string[] = [];
  const rule = '─'.repeat(INNER_WIDTH);

  lines.push(
    `${paint('ossgauge', 'bold')} v${report.tool.version} ${paint('·', 'dim')} ${report.program.name} eligibility report`,
  );
  lines.push('');
  lines.push(`  ${paint('Repository', 'dim')}   ${report.subject.repo ?? '(not specified)'}`);
  lines.push(`  ${paint('GitHub user', 'dim')}  ${report.subject.user ?? '(not specified)'}`);
  lines.push(
    `  ${paint('Packages', 'dim')}     ${
      report.subject.packages.length > 0
        ? report.subject.packages.map(formatPackageSpec).join(', ')
        : '(none)'
    }`,
  );
  lines.push(`  ${paint('Checked', 'dim')}    ${report.generatedAt.slice(0, 10)}`);
  lines.push('');
  lines.push(`  ${paint(rule, 'dim')}`);
  lines.push('');

  for (const criterion of report.criteria) {
    lines.push(...renderCriterion(criterion, paint));
  }

  lines.push(`  ${paint(rule, 'dim')}`);
  lines.push('');

  const { summary } = report;
  const counts = `${summary.met} met · ${summary.notMet} not met · ${summary.unknown} unknown · ${summary.total} criteria total`;
  if (summary.meetsAtLeastOne) {
    lines.push(
      `  ${paint('Result:', 'bold')} you meet at least one published criterion (${counts}).`,
    );
    lines.push(`  Apply at ${paint(report.program.url, 'cyan')} — Anthropic reviews every application and makes the final decision.`);
  } else {
    lines.push(`  ${paint('Result:', 'bold')} no published criterion met yet (${counts}).`);
    lines.push('  Keep building — or apply anyway if you maintain something the ecosystem quietly depends on.');
    lines.push(`  Program details: ${paint(report.program.url, 'cyan')}`);
  }

  if (report.notes.length > 0) {
    lines.push('');
    lines.push(`  ${paint('Notes', 'dim')}`);
    for (const note of report.notes) {
      for (const wrapped of wrapText(note, DETAIL_WIDTH)) {
        lines.push(`    ${paint(`- ${wrapped}`, 'dim')}`);
      }
    }
  }

  lines.push('');
  return `${lines.join('\n')}`;
}

function renderCriterion(criterion: CriterionResult, paint: Styler): string[] {
  const lines: string[] = [];
  const meta = STATUS_META[criterion.status];
  const tag = criterion.confidence === 'heuristic' ? ' (heuristic)' : '';
  const right = `${meta.label}${tag}`;
  const leftVisible = `${meta.symbol} ${criterion.title}`;
  const padding = Math.max(2, INNER_WIDTH - leftVisible.length - right.length);

  lines.push(
    `  ${paint(meta.symbol, meta.style)} ${paint(criterion.title, 'bold')}${' '.repeat(padding)}${paint(right, meta.style)}`,
  );

  for (const wrapped of wrapText(criterion.summary, DETAIL_WIDTH)) {
    lines.push(`      ${wrapped}`);
  }

  for (const detail of criterion.details) {
    if (detail.includes('http')) {
      lines.push(`      ${paint(detail, 'dim')}`);
      continue;
    }
    const continuation = detail.startsWith('• ') ? '  ' : '      ';
    const wrapped = wrapText(detail, DETAIL_WIDTH);
    wrapped.forEach((line, index) => {
      lines.push(`      ${index === 0 ? '' : continuation}${paint(line, 'dim')}`);
    });
  }

  lines.push('');
  return lines;
}

/** Render the published criteria and how ossgauge measures each one. */
export function renderCriteria(options: RenderOptions = {}): string {
  const paint = makeStyler(Boolean(options.color));
  const lines: string[] = [];
  lines.push(`${paint(CLAUDE_FOR_OSS.name, 'bold')} — eligibility criteria`);
  lines.push(paint(CLAUDE_FOR_OSS.url, 'cyan'));
  lines.push('');
  CLAUDE_FOR_OSS_CRITERIA.forEach((criterion, index) => {
    lines.push(`  ${paint(`${index + 1}. ${criterion.title}`, 'bold')}`);
    lines.push(`     Who qualifies: ${criterion.description}`);
    lines.push(`     How ossgauge measures it: ${criterion.howMeasured}`);
    lines.push(`     Data sources: ${criterion.source}`);
    lines.push('');
  });
  lines.push(
    'You only need to meet ONE of these to have a strong basis to apply. If you do not fit neatly,',
  );
  lines.push(
    'the program says to apply anyway and explain what the ecosystem quietly depends on.',
  );
  lines.push(
    `Anthropic reviews every application. Terms: ${CLAUDE_FOR_OSS.termsUrl}`,
  );
  lines.push('');
  return lines.join('\n');
}
