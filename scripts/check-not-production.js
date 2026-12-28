#!/usr/bin/env node

/**
 * Safety script to prevent destructive commands from running in production.
 * Used as a pre-script hook for dangerous commands like schema:drop.
 */

const env = process.env.NODE_ENV || 'development';

const BLOCKED_ENVIRONMENTS = ['production', 'prod'];

if (BLOCKED_ENVIRONMENTS.includes(env.toLowerCase())) {
  console.error('\x1b[31m%s\x1b[0m', '╔════════════════════════════════════════════════════════════╗');
  console.error('\x1b[31m%s\x1b[0m', '║  ERROR: This command is blocked in production environment! ║');
  console.error('\x1b[31m%s\x1b[0m', '╚════════════════════════════════════════════════════════════╝');
  console.error('');
  console.error(`  Current NODE_ENV: "${env}"`);
  console.error('  This command can cause irreversible data loss.');
  console.error('  If you really need to run this, set NODE_ENV to "development" or "test".');
  console.error('');
  process.exit(1);
}

console.log(`\x1b[33m[Safety Check]\x1b[0m NODE_ENV="${env}" - proceeding with destructive command...`);
