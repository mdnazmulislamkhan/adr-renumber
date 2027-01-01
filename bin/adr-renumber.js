#!/usr/bin/env node
import { main } from '../src/cli.js';
import { UserError } from '../src/git.js';

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  if (!(error instanceof UserError)) throw error;
  console.error(`adr-renumber: ${error.message}`);
  process.exitCode = 2;
}
