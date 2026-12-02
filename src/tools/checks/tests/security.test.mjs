import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { securityResults, securityTargets, validateTestRun, validateUnsafeControls } from '../security.mjs';
import { validateBrowserRun, validateUnitRun } from '../behavior.mjs';

const exec = promisify(execFile);
const root = fileURLToPath(new URL('../../../../', import.meta.url));
const result = (exitCode, stdout = '', stderr = '') => ({ exitCode, signal: null, error: null, stdout, stderr });
const unsafeDiagnostic = JSON.stringify({ $message_type: 'diagnostic', level: 'error',
  code: { code: 'unsafe_code', explanation: null }, message: 'usage of an `unsafe` block' });
const requirements = ['B01', 'B02', 'B03', 'B04', 'B05', 'B06', 'B07', 'B08', 'B09']
  .map(id => ({ id, assertion: `${id}:security` }));

test('requires named executed assertions and a complete nonempty successful test summary', () => {
  const output = 'running 1 test\ntest atomic_test ... ok\n\ntest result: ok. 1 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s\n';
  assert.equal(validateTestRun(result(0, output), ['atomic_test']), true);
  assert.equal(validateTestRun(result(0, output), ['removed_assertion']), false);
  assert.equal(validateTestRun(result(1, output), ['atomic_test']), false);
  assert.equal(validateTestRun({ ...result(0, output), signal: 'SIGTERM' }, ['atomic_test']), false);
  assert.equal(validateTestRun({ ...result(0, output), error: 'timeout' }, ['atomic_test']), false);
  assert.equal(validateTestRun(result(0, output.replace('0 ignored', '1 ignored')), ['atomic_test']), false);
  assert.equal(validateTestRun(result(0, output.replace('0 filtered out', '1 filtered out')), ['atomic_test']), false);
  assert.equal(validateTestRun(result(0, 'test result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out;'), ['atomic_test']), false);
  assert.equal(validateTestRun(result(0, output), []), false);
});

test('accepts only an unsafe-specific compiler rejection paired with a successful safe control', () => {
  assert.equal(validateUnsafeControls(result(0), result(1, '', unsafeDiagnostic)), true);
  assert.equal(validateUnsafeControls(result(1), result(1, '', unsafeDiagnostic)), false);
  assert.equal(validateUnsafeControls(result(0), result(0, '', unsafeDiagnostic)), false);
  assert.equal(validateUnsafeControls(result(0), result(null, '', unsafeDiagnostic)), false);
  assert.equal(validateUnsafeControls(result(0), result(1, '', 'compiler not found')), false);
  const wrongError = JSON.stringify({ $message_type: 'diagnostic', level: 'error',
    code: { code: 'E0425' }, message: 'cannot find value' });
  assert.equal(validateUnsafeControls(result(0), result(1, '', wrongError)), false);
  assert.equal(validateUnsafeControls(result(0), result(1, '', unsafeDiagnostic.replace('"error"', '"warning"'))), false);
  assert.equal(validateUnsafeControls(result(0), { ...result(1, '', unsafeDiagnostic), error: 'spawn-error' }), false);
  assert.equal(validateUnsafeControls(result(0), { ...result(1, '', unsafeDiagnostic), signal: 'SIGKILL' }), false);
});

test('foundation successes identify the checked layer and only complete Rust enforcement has release evidence', () => {
  const rows = securityResults({ area: 'foundation', requirements }, { B01: true, B05: true, B06: true });
  assert.deepEqual(rows.filter(row => row.status === 'OK').map(row => row.id), ['B01', 'B05', 'B06']);
  for (const row of rows) {
    assert.equal(row.actual.releaseEvidence, row.id === 'B05');
    assert.equal(row.actual.layer, 'native-core');
    if (!['B01', 'B05', 'B06'].includes(row.id)) assert.ok(row.actual.missingRequiredAssertions.length > 0);
  }
  assert.equal(securityResults({ area: 'foundation', requirements: [requirements[0]] }, { B01: false })[0].status, 'FAIL');
});

for (const area of ['requested', 'full', undefined]) {
  test(`does not promote partial product evidence for area ${area}`, () => {
    const rows = securityResults({ area, requirements }, { B01: true, B05: true, B06: true });
    assert.equal(rows.length, requirements.length);
    assert.ok(rows.every(row => row.id === 'B05' ? row.status === 'OK' && row.actual.releaseEvidence : row.status === 'FAIL' && row.actual.missingRequiredAssertions.length > 0));
    assert.equal(rows[0].actual.coreEvidence, 'OK');
    assert.equal(rows[0].assertion, requirements[0].assertion);
  });
}

const productChecks = () => ({
  ...Object.fromEntries(requirements.map(row => [row.id, true])),
  product: Object.fromEntries(requirements.map(row => [row.id, securityTargets([row.id]).map(() => true)])),
});

test('complete library host boundaries pass without claiming provider certification', () => {
  for (const area of ['requested', 'release']) {
    const rows = securityResults({ area, requirements }, productChecks());
    assert.ok(rows.every(row => row.status === 'OK' && row.actual.releaseEvidence));
    const host = rows.find(row => row.id === 'B08');
    assert.equal(host.actual.productEvidence, 'OK');
    assert.deepEqual(host.actual.missingRequiredAssertions, []);
  }
});

test('each missing failed extra or nonboolean layer fails only its mapped requirement', () => {
  for (const id of ['B01', 'B02', 'B03', 'B04', 'B06', 'B07', 'B08', 'B09']) {
    for (const change of [layers => layers.slice(1), layers => [false, ...layers.slice(1)],
      layers => [...layers, true], layers => ['passed', ...layers.slice(1)]]) {
      const checks = productChecks();
      checks.product[id] = change(checks.product[id]);
      const rows = securityResults({ area: 'release', requirements }, checks);
      assert.equal(rows.find(row => row.id === id).status, 'FAIL', id);
      assert.equal(rows.find(row => row.id === id).actual.releaseEvidence, false, id);
      assert.equal(rows.find(row => row.id === 'B05').status, 'OK');
    }
  }
  for (const id of ['B01', 'B02', 'B03', 'B04', 'B05', 'B06', 'B08']) {
    const checks = productChecks(); checks[id] = false;
    assert.equal(securityResults({ area: 'release', requirements }, checks).find(row => row.id === id).status, 'FAIL', id);
  }
  const unknown = securityResults({ area: 'release', requirements: [{ id: 'B99', assertion: 'unknown' }] }, { B99: true, product: { B99: [] } });
  assert.equal(unknown[0].status, 'FAIL');
});

test('security plan deduplicates shared commands and keeps exact named boundary assertions', () => {
  const targets = securityTargets(requirements.map(row => row.id));
  const keys = targets.map(target => JSON.stringify([target.kind, target.config ?? null, target.file]));
  assert.equal(new Set(keys).size, keys.length);
  assert.ok(targets.every(target => target.names.length > 0 && new Set(target.names).size === target.names.length));
  assert.ok(targets.some(target => target.kind === 'node' && target.file === 'src/wasm/tests/boundary.mjs'));
  assert.ok(targets.some(target => target.file === 'src/tests/e2e/clipboard.spec.ts'));
  assert.ok(targets.some(target => target.file === 'src/plugins/import/tests/ui.spec.ts'));
  assert.ok(targets.some(target => target.file === 'src/tools/checks/tests/security-browser.spec.ts'));
  assert.deepEqual(securityTargets(['B05']), []);
  assert.deepEqual(securityTargets(['B99']), []);
  const media = securityTargets(['B07']);
  assert.equal(media.length, 1);
  assert.equal(media[0].names.length, 3);
});

test('product proof rejects zero execution missing names skips and failed process controls', () => {
  const target = securityTargets(['B07'])[0];
  const report = { errors: [], stats: { unexpected: 0, skipped: 0, flaky: 0 }, suites: [{
    specs: target.names.map(title => ({ title, tests: [{ projectName: 'chromium', expectedStatus: 'passed',
      status: 'expected', results: [{ status: 'passed' }] }] })),
  }] };
  assert.equal(validateBrowserRun(result(0, JSON.stringify(report)), target.names), true);
  assert.equal(validateBrowserRun(result(0, JSON.stringify(report)), [...target.names, 'missing assertion']), false);
  assert.equal(validateBrowserRun(result(1, JSON.stringify(report)), target.names), false);
  assert.equal(validateBrowserRun(result(0, JSON.stringify({ ...report, suites: [] })), target.names), false);
  report.suites[0].specs[0].tests[0].results[0].status = 'skipped';
  assert.equal(validateBrowserRun(result(0, JSON.stringify(report)), target.names), false);
  const unitName = 'requires stable embedded asset identifiers and URLs rather than blobs or credential URLs';
  const unitReport = { success: true, numFailedTests: 0, numPendingTests: 0,
    testResults: [{ assertionResults: [{ title: unitName, status: 'passed' }] }] };
  assert.equal(validateUnitRun(result(0, JSON.stringify(unitReport)), [unitName]), true);
  assert.equal(validateUnitRun(result(0, JSON.stringify(unitReport)), ['missing assertion']), false);
  unitReport.testResults[0].assertionResults[0].status = 'pending';
  assert.equal(validateUnitRun(result(0, JSON.stringify(unitReport)), [unitName]), false);
});

async function invoke(args) {
  try {
    const pending = exec(process.execPath, ['src/tools/checks/security.mjs', ...args], {
      cwd: root, timeout: 30000, maxBuffer: 1024 * 1024,
    });
    pending.child.stdin.end();
    return { ...await pending, exitCode: 0 };
  } catch (error) {
    if (!Number.isInteger(error.code)) throw error;
    return { stdout: error.stdout, stderr: error.stderr, exitCode: error.code };
  }
}

test('real foundation CLI preserves native-only evidence and actual unsafe compiler controls', async () => {
  const foundation = await invoke(['--area=foundation']);
  assert.equal(foundation.exitCode, 0, foundation.stderr || foundation.stdout);
  const payload = JSON.parse(foundation.stdout);
  assert.equal(payload.tool, 'security');
  assert.deepEqual(payload.results.map(row => [row.id, row.status]), [['B01', 'OK'], ['B02', 'OK'], ['B03', 'OK'], ['B05', 'OK'], ['B06', 'OK']]);
  const proof = payload.results[0].evidence[0];
  const bytes = await readFile(new URL(proof.path, pathToRoot()));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), proof.sha256);
  const evidence = JSON.parse(bytes);
  assert.ok(JSON.stringify(evidence).includes('unsafe_code'));
  assert.equal(evidence.evidence.parserBoundedness.boundedAttributes, true);
});

test('CLI rejects unknown duplicate and ambiguous area arguments before running checks', async () => {
  for (const args of [['--area=unknown'], ['--area=release', '--area=foundation'], ['--unknown']]) {
    const output = await invoke(args);
    assert.equal(output.exitCode, 1);
    assert.equal(output.stdout, '');
    assert.match(output.stderr, /input is invalid/);
  }
});

function pathToRoot() {
  return new URL('../../../../', import.meta.url);
}
