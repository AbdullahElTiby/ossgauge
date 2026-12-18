import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderCriteria, renderReport, wrapText } from '../src/report.js';
import type { EligibilityReport } from '../src/types.js';

const ESC = '\u001b';
const stripAnsi = (text: string): string => text.replace(/\u001b\[[0-9;]*m/g, '');

function sampleReport(overrides: Partial<EligibilityReport> = {}): EligibilityReport {
  return {
    tool: { name: 'ossgauge', version: '9.9.9' },
    generatedAt: '2026-12-19T10:00:00.000Z',
    program: {
      id: 'claude-for-oss',
      name: 'Claude for Open Source',
      url: 'https://claude.com/contact-sales/claude-for-oss',
    },
    subject: {
      repo: 'me/project',
      user: 'me',
      packages: [{ ecosystem: 'npm', name: 'my-lib' }],
    },
    summary: { met: 1, notMet: 2, unknown: 2, total: 5, meetsAtLeastOne: true },
    criteria: [
      {
        id: 'maintainers',
        title: 'Maintainers and library authors',
        status: 'met',
        confidence: 'verified',
        summary: '250,000 monthly downloads (needs 200,000).',
        details: ['• npm:my-lib · 250,000 downloads/month'],
      },
      {
        id: 'core-contributor',
        title: 'Core contributors',
        status: 'unknown',
        confidence: 'heuristic',
        summary: 'No public foundation membership found.',
        details: [],
      },
      {
        id: 'active-contributor',
        title: 'Active contributors',
        status: 'not-met',
        confidence: 'verified',
        summary: '3 merged PRs outside your own repos (needs 100).',
        details: ['Verify on GitHub: https://github.com/pulls?q=example'],
      },
      {
        id: 'community-builder',
        title: 'Community builders',
        status: 'not-met',
        confidence: 'verified',
        summary: 'Most external contributors in one repository: 2 (needs 20).',
        details: [],
      },
      {
        id: 'critical-infrastructure',
        title: 'Critical infrastructure',
        status: 'unknown',
        confidence: 'verified',
        summary: 'Skipped: criticality lookup is disabled.',
        details: [],
      },
    ],
    notes: [
      'A note that is deliberately long so that the renderer has to wrap it across multiple lines for the terminal output.',
    ],
    ...overrides,
  };
}

test('wrapText wraps on word boundaries and handles empty input', () => {
  assert.deepEqual(wrapText('one two three four', 9), ['one two', 'three', 'four']);
  assert.deepEqual(wrapText('short', 20), ['short']);
  assert.deepEqual(wrapText('', 20), ['']);
  assert.deepEqual(wrapText('supercalifragilistic', 5), ['supercalifragilistic']);
});

test('renderReport renders a readable plain-text report', () => {
  const output = renderReport(sampleReport(), { color: false });
  assert.ok(!output.includes(ESC), 'plain output must not contain ANSI escapes');
  assert.ok(output.includes('ossgauge v9.9.9'));
  assert.ok(output.includes('Claude for Open Source eligibility report'));
  assert.ok(output.includes('Repository   me/project'));
  assert.ok(output.includes('GitHub user  me'));
  assert.ok(output.includes('Packages     npm:my-lib'));
  assert.ok(output.includes('Checked    2026-12-19'));
  for (const title of [
    'Maintainers and library authors',
    'Core contributors',
    'Active contributors',
    'Community builders',
    'Critical infrastructure',
  ]) {
    assert.ok(output.includes(title), `missing criterion title ${title}`);
  }
  assert.ok(output.includes('MET'));
  assert.ok(output.includes('NOT MET'));
  assert.ok(output.includes('UNKNOWN (heuristic)'));
  assert.ok(output.includes('✓'));
  assert.ok(output.includes('✗'));
  assert.ok(output.includes('?'));
  assert.ok(output.includes('1 met · 2 not met · 2 unknown · 5 criteria total'));
  assert.ok(output.includes('you meet at least one published criterion'));
  assert.ok(output.includes('Apply at'));
  assert.ok(output.includes('https://claude.com/contact-sales/claude-for-oss'));
  assert.ok(output.includes('deliberately long'));
  assert.ok(output.includes('https://github.com/pulls?q=example'));
  assert.ok(output.endsWith('\n'));
});

test('renderReport adds colour codes when requested without changing the text', () => {
  const report = sampleReport();
  const plain = renderReport(report, { color: false });
  const colored = renderReport(report, { color: true });
  assert.ok(colored.includes(`${ESC}[32m`), 'green for met');
  assert.ok(colored.includes(`${ESC}[31m`), 'red for not met');
  assert.ok(colored.includes(`${ESC}[33m`), 'yellow for unknown');
  assert.ok(colored.includes(`${ESC}[0m`));
  assert.equal(stripAnsi(colored), plain);
});

test('renderReport changes the footer when no criterion is met', () => {
  const report = sampleReport({
    summary: { met: 0, notMet: 3, unknown: 2, total: 5, meetsAtLeastOne: false },
  });
  const output = renderReport(report, { color: false });
  assert.ok(output.includes('no published criterion met yet'));
  assert.ok(output.includes('apply anyway'));
  assert.ok(!output.includes('you meet at least one published criterion'));
});

test('renderReport shows placeholders for missing subject fields', () => {
  const report = sampleReport({
    subject: { repo: null, user: null, packages: [] },
  });
  const output = renderReport(report, { color: false });
  assert.ok(output.includes('Repository   (not specified)'));
  assert.ok(output.includes('GitHub user  (not specified)'));
  assert.ok(output.includes('Packages     (none)'));
});

test('renderCriteria lists every criterion with its data sources', () => {
  const output = renderCriteria({ color: false });
  assert.ok(!output.includes(ESC));
  for (const title of [
    'Maintainers and library authors',
    'Core contributors',
    'Active contributors',
    'Community builders',
    'Critical infrastructure',
  ]) {
    assert.ok(output.includes(title), `missing criterion title ${title}`);
  }
  assert.ok(output.includes('Who qualifies:'));
  assert.ok(output.includes('How ossgauge measures it:'));
  assert.ok(output.includes('Data sources:'));
  assert.ok(output.includes('https://www.anthropic.com/claude-for-oss-terms'));
});

test('renderCriteria adds colour when requested', () => {
  const plain = renderCriteria({ color: false });
  const colored = renderCriteria({ color: true });
  assert.ok(colored.includes(`${ESC}[1m`));
  assert.equal(stripAnsi(colored), plain);
});
