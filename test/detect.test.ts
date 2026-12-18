import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  detectPackagesFromDir,
  parseRepoFromGitUrl,
} from '../src/detect.js';

function tempDir(t: { after: (fn: () => void) => void }): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'ossgauge-detect-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('parseRepoFromGitUrl handles common GitHub remote formats', () => {
  assert.equal(parseRepoFromGitUrl('https://github.com/owner/repo.git\n'), 'owner/repo');
  assert.equal(parseRepoFromGitUrl('https://github.com/owner/repo'), 'owner/repo');
  assert.equal(parseRepoFromGitUrl('git@github.com:owner/repo.git'), 'owner/repo');
  assert.equal(parseRepoFromGitUrl('ssh://git@github.com/owner/repo.git'), 'owner/repo');
  assert.equal(parseRepoFromGitUrl('ssh://git@github.com:22/owner/repo.git'), 'owner/repo');
  assert.equal(parseRepoFromGitUrl('git+https://github.com/owner/repo.git'), 'owner/repo');
  assert.equal(parseRepoFromGitUrl('https://gitlab.com/owner/repo.git'), null);
  assert.equal(parseRepoFromGitUrl('git@gitlab.com:owner/repo.git'), null);
  assert.equal(parseRepoFromGitUrl(''), null);
});

test('detects an npm package from package.json and skips private packages', (t) => {
  const dir = tempDir(t);
  writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'my-lib', version: '1.0.0' }));
  assert.deepEqual(detectPackagesFromDir(dir), [{ ecosystem: 'npm', name: 'my-lib' }]);

  writeFileSync(
    path.join(dir, 'package.json'),
    JSON.stringify({ name: 'my-app', private: true }),
  );
  assert.deepEqual(detectPackagesFromDir(dir), []);
});

test('ignores malformed package.json', (t) => {
  const dir = tempDir(t);
  writeFileSync(path.join(dir, 'package.json'), '{ not json');
  assert.deepEqual(detectPackagesFromDir(dir), []);
});

test('detects a PyPI package from pyproject.toml [project] and [tool.poetry]', (t) => {
  const dir = tempDir(t);
  writeFileSync(
    path.join(dir, 'pyproject.toml'),
    [
      '[build-system]',
      'requires = ["setuptools"]',
      '',
      '[project]',
      'name = "My.Cool_Package"',
      'version = "0.1.0"',
      '',
      '[tool.other]',
      'name = "wrong"',
    ].join('\n'),
  );
  assert.deepEqual(detectPackagesFromDir(dir), [{ ecosystem: 'pypi', name: 'my-cool-package' }]);

  writeFileSync(
    path.join(dir, 'pyproject.toml'),
    ['[tool.poetry]', 'name = "poetry-lib"', 'version = "1.0"'].join('\n'),
  );
  assert.deepEqual(detectPackagesFromDir(dir), [{ ecosystem: 'pypi', name: 'poetry-lib' }]);
});

test('falls back to setup.cfg and setup.py for PyPI names', (t) => {
  const dir = tempDir(t);
  writeFileSync(
    path.join(dir, 'setup.cfg'),
    ['[metadata]', 'name = cfg_package', 'version = 1.0', '', '[options]', 'name = ignored'].join('\n'),
  );
  assert.deepEqual(detectPackagesFromDir(dir), [{ ecosystem: 'pypi', name: 'cfg-package' }]);

  rmSync(path.join(dir, 'setup.cfg'));
  writeFileSync(path.join(dir, 'setup.py'), "setup(\n    name='legacy_pkg',\n    version='1.0',\n)\n");
  assert.deepEqual(detectPackagesFromDir(dir), [{ ecosystem: 'pypi', name: 'legacy-pkg' }]);
});

test('detects Cargo crates and Ruby gems', (t) => {
  const dir = tempDir(t);
  writeFileSync(
    path.join(dir, 'Cargo.toml'),
    ['[package]', 'name = "fast-crate"', 'version = "0.2.0"', '', '[dependencies]', 'serde = "1"'].join('\n'),
  );
  writeFileSync(
    path.join(dir, 'thing.gemspec'),
    'Gem::Specification.new do |spec|\n  spec.name = "shiny-gem"\n  spec.version = "0.1"\nend\n',
  );
  assert.deepEqual(detectPackagesFromDir(dir), [
    { ecosystem: 'crates', name: 'fast-crate' },
    { ecosystem: 'gem', name: 'shiny-gem' },
  ]);
});

test('ignores Cargo workspace manifests without a [package] section', (t) => {
  const dir = tempDir(t);
  writeFileSync(path.join(dir, 'Cargo.toml'), ['[workspace]', 'members = ["a", "b"]'].join('\n'));
  assert.deepEqual(detectPackagesFromDir(dir), []);
});

test('returns an empty list for a directory without manifests', (t) => {
  const dir = tempDir(t);
  assert.deepEqual(detectPackagesFromDir(dir), []);
});
