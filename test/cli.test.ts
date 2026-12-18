import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runCli } from '../src/cli.js';
import type { CliIO } from '../src/cli.js';
import { VERSION } from '../src/util.js';

interface Capture {
  io: CliIO;
  out: () => string;
  err: () => string;
}

function makeIO(cwd: string): Capture {
  const stdout: string[] = [];
  const stderr: string[] = [];
  return {
    io: {
      stdout: (text) => stdout.push(text),
      stderr: (text) => stderr.push(text),
      cwd,
      env: {},
      stdoutTTY: false,
      stderrTTY: false,
    },
    out: () => stdout.join(''),
    err: () => stderr.join(''),
  };
}

function tempDir(t: { after: (fn: () => void) => void }): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'ossgauge-cli-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('--version prints the package version', async (t) => {
  const capture = makeIO(tempDir(t));
  const code = await runCli(['--version'], capture.io);
  assert.equal(code, 0);
  assert.equal(capture.out(), `ossgauge ${VERSION}\n`);
  assert.equal(capture.err(), '');
});

test('--help prints usage without touching the network', async (t) => {
  const capture = makeIO(tempDir(t));
  const code = await runCli(['--help'], capture.io);
  assert.equal(code, 0);
  assert.match(capture.out(), /Usage:/);
  assert.match(capture.out(), /--repo <owner\/name>/);
});

test('criteria prints the published criteria', async (t) => {
  const capture = makeIO(tempDir(t));
  const code = await runCli(['criteria', '--no-color'], capture.io);
  assert.equal(code, 0);
  assert.match(capture.out(), /Maintainers and library authors/);
  assert.match(capture.out(), /Data sources:/);
});

test('unknown options exit with code 2 and a usage hint', async (t) => {
  const capture = makeIO(tempDir(t));
  const code = await runCli(['--bogus'], capture.io);
  assert.equal(code, 2);
  assert.match(capture.err(), /Unknown option: --bogus/);
  assert.match(capture.err(), /--help/);
  assert.equal(capture.out(), '');
});

test('an option without a value exits with code 2', async (t) => {
  const capture = makeIO(tempDir(t));
  const code = await runCli(['--repo'], capture.io);
  assert.equal(code, 2);
  assert.match(capture.err(), /requires a value/);
});

test('an invalid repository exits with code 2 before any network call', async (t) => {
  const capture = makeIO(tempDir(t));
  const code = await runCli(['check', '--repo', 'not a repo'], capture.io);
  assert.equal(code, 2);
  assert.match(capture.err(), /Invalid repository/);
});

test('an invalid package spec exits with code 2 before any network call', async (t) => {
  const capture = makeIO(tempDir(t));
  const code = await runCli(['check', '--package', 'maven:foo'], capture.io);
  assert.equal(code, 2);
  assert.match(capture.err(), /Unknown ecosystem/);
});
