#!/usr/bin/env node
import { runCli } from './cli.js';
import { describeError } from './util.js';

runCli(process.argv.slice(2))
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    process.stderr.write(`Error: ${describeError(error)}\n`);
    process.exitCode = 2;
  });
