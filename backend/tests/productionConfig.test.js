import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function productionConfig(overrides = {}) {
  const env = {
    ...process.env,
    NODE_ENV: 'production',
    SESSION_SECRET: 'test-only-stable-session-secret-0123456789abcdef',
    TOKEN_STORE_DIR: '',
    ...overrides,
  };
  return spawnSync(process.execPath, ['--input-type=module', '-e',
    "import('./src/config/env.js').then(({env}) => console.log(env.isProduction, env.TOKEN_STORE_DIR === '')).catch(error => { console.error(error.message); process.exitCode = 1; })",
  ], { cwd: backendRoot, env, encoding: 'utf8' });
}

test('production starts on a diskless host with a stable session secret', () => {
  const result = productionConfig();
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /true true/);
});

test('production still rejects a missing session secret', () => {
  const result = productionConfig({ SESSION_SECRET: '' });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /SESSION_SECRET must be set in production/);
});
