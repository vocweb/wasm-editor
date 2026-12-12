import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { completed, execute, measured } from '../../../tools/fuzz.mjs';

const result = { exitCode: 0, signal: null, error: null };
const log = 'INFO: Seed: 42\n#100 DONE cov: 12 corp: 9/30b\nDone 100 runs in 1 second(s)\nEXPECTED_ERROR_EXECUTIONS=17\nORACLE_EXECUTIONS=100 REJECTED_EXECUTIONS=0\n';

test('completion uses actual DONE, summary, seed and checked oracles, not corpus size', () => {
  assert.equal(completed(result, log, 100), true);
  assert.equal(completed(result, `Running target -timeout=2\n${log}`, 100), true);
  assert.deepEqual(measured(log), { executions: 100, summary: 100, oracleExecutions: 100, rejectedExecutions: 0, expectedErrorExecutions: 17, seed: '42' });
  for (const invalid of [
    log.replace('ORACLE_EXECUTIONS=100', 'ORACLE_EXECUTIONS=99'),
    log.replace('REJECTED_EXECUTIONS=0', 'REJECTED_EXECUTIONS=1'),
    log.replace('Done 100', 'Done 99'),
    log.replace('#100 DONE', '#99 DONE'),
    log.replace('INFO: Seed: 42\n', ''),
    log.replace('ORACLE_EXECUTIONS=100 REJECTED_EXECUTIONS=0\n', ''),
    log.replace('corp: 9/30b', 'corp: 1000000/30b').replace('#100 DONE', '#99 DONE'),
    `${log}SUMMARY: AddressSanitizer: heap-use-after-free\n`,
    `${log}ERROR: libFuzzer: timeout after 2 seconds\n`,
  ]) assert.equal(completed(result, invalid, 100), false);
});

test('native failure, signal and deadline errors cannot certify a completed log', () => {
  for (const failure of [{ exitCode: 1 }, { signal: 'SIGTERM' }, { error: 'Native fuzz deadline exceeded' }]) {
    assert.equal(completed({ ...result, ...failure }, log, 100), false);
  }
});

test('native deadline terminates the real process and preserves its raw output', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'wasme-fuzz-lifecycle-'));
  try {
    const path = join(directory, 'child.log');
    const actual = await execute([process.execPath, '-e', 'console.log(\"native-started\"); setInterval(() => {}, 1000)'], process.env, path, 500, 'deadline-control');
    assert.match(actual.error, /Native fuzz deadline exceeded/);
    assert.equal(actual.exitCode, null);
    assert.ok(['SIGTERM', 'SIGKILL'].includes(actual.signal));
    assert.ok(actual.elapsedMs < 6500);
    assert.match(readFileSync(path, 'utf8'), /^native-started\n$/);
    assert.equal(completed(actual, log, 100), false);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
