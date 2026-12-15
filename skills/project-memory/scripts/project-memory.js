#!/usr/bin/env node
'use strict';

const { run, parseArgs } = require('./runtime/cli');
const { compactResult } = require('./runtime/retrieval');

try {
  const argv = process.argv.slice(2);
  const response = run(argv);
  const result = argv[0] === 'get' ? compactResult(response, parseArgs(argv).options) : response;
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
} catch (error) {
  process.stderr.write(`project-memory: ${error.message}\n`);
  process.exitCode = 1;
}
