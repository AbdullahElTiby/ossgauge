import { test } from 'node:test';
import assert from 'node:assert/strict';
import { helpText, parseArgs, UsageError } from '../src/args.js';

test('defaults to the check command', () => {
  const options = parseArgs([]);
  assert.equal(options.command, 'check');
  assert.deepEqual(options.packages, []);
  assert.equal(options.json, false);
  assert.equal(options.criticality, true);
  assert.equal(options.detect, true);
  assert.equal(options.allRepos, false);
  assert.equal(options.failOnIneligible, false);
  assert.equal(options.color, undefined);
});

test('parses commands and all check options', () => {
  const options = parseArgs([
    'check',
    '--repo',
    'expressjs/express',
    '--user',
    'expressjs',
    '--package',
    'npm:express',
    '-p',
    'pypi:requests',
    '--json',
    '--no-color',
    '--no-criticality',
    '--no-detect',
    '--all-repos',
    '--fail-on-ineligible',
    '--verbose',
  ]);
  assert.equal(options.command, 'check');
  assert.equal(options.repo, 'expressjs/express');
  assert.equal(options.user, 'expressjs');
  assert.deepEqual(options.packages, ['npm:express', 'pypi:requests']);
  assert.equal(options.json, true);
  assert.equal(options.color, false);
  assert.equal(options.criticality, false);
  assert.equal(options.detect, false);
  assert.equal(options.allRepos, true);
  assert.equal(options.failOnIneligible, true);
  assert.equal(options.verbose, true);
});

test('supports --flag=value and comma-separated packages', () => {
  const options = parseArgs([
    '--repo=owner/repo',
    '--user=me',
    '--package=npm:a,pypi:b,gem:c',
    '--color',
  ]);
  assert.equal(options.repo, 'owner/repo');
  assert.equal(options.user, 'me');
  assert.deepEqual(options.packages, ['npm:a', 'pypi:b', 'gem:c']);
  assert.equal(options.color, true);
});

test('recognises the criteria, help and version commands', () => {
  assert.equal(parseArgs(['criteria']).command, 'criteria');
  assert.equal(parseArgs(['help']).command, 'help');
  assert.equal(parseArgs(['version']).command, 'version');
  assert.equal(parseArgs(['--help']).command, 'help');
  assert.equal(parseArgs(['-h']).command, 'help');
  assert.equal(parseArgs(['-v']).command, 'version');
  assert.equal(parseArgs(['--version']).command, 'version');
});

test('rejects unknown options', () => {
  assert.throws(() => parseArgs(['--bogus']), UsageError);
});

test('rejects options that are missing a value', () => {
  assert.throws(() => parseArgs(['--repo']), UsageError);
  assert.throws(() => parseArgs(['--repo', '--json']), UsageError);
  assert.throws(() => parseArgs(['--package=']), UsageError);
});

test('rejects unknown commands and stray arguments', () => {
  assert.throws(() => parseArgs(['frobnicate']), UsageError);
  assert.throws(() => parseArgs(['check', 'extra']), UsageError);
});

test('help text documents the main options', () => {
  const help = helpText();
  for (const flag of ['--repo', '--user', '--package', '--json', '--all-repos', '--fail-on-ineligible']) {
    assert.ok(help.includes(flag), `help text should mention ${flag}`);
  }
});
