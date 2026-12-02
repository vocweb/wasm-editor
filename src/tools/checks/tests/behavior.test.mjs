import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { validateUnitRun, validateBrowserRun, behaviorResults } from '../behavior.mjs';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
const execution = report => ({ exitCode: 0, signal: null, error: null, stdout: JSON.stringify(report) });
const passing = { success: true, numFailedTests: 0, numPendingTests: 0, testResults: [{ assertionResults: [{ title: 'real assertion', status: 'passed' }] }] };

test('named unit assertions must execute, not merely exist in a file or report', () => {
  assert.equal(validateUnitRun(execution(passing), ['real assertion']), true);
  assert.equal(validateUnitRun(execution(passing), ['absent assertion']), false);
  assert.equal(validateUnitRun(execution(passing), []), false);
  assert.equal(validateUnitRun({ ...execution(passing), exitCode: 1 }, ['real assertion']), false);
  assert.equal(validateUnitRun({ ...execution(passing), signal: 'SIGTERM' }, ['real assertion']), false);
  assert.equal(validateUnitRun({ ...execution(passing), error: 'timeout' }, ['real assertion']), false);
  assert.equal(validateUnitRun(execution({ ...passing, numPendingTests: 1 }), ['real assertion']), false);
  assert.equal(validateUnitRun(execution({ ...passing, testResults: [{ assertionResults: [] }] }), ['real assertion']), false);
  assert.equal(validateUnitRun({ ...execution(passing), stdout: 'source text real assertion' }, ['real assertion']), false);
});

test('requirements need every mapped library layer without requiring provider certification', () => {
  const ids = ['S27', 'S04', 'C02', 'S37', 'S45', 'S47', 'S50', 'unmapped'];
  const input = { requirements: ids.map(id => ({ id, assertion: `${id}-assertion` })) };
  const results = behaviorResults(input, { S27: [true, true], S04: [true, true] });
  assert.ok(results.slice(0, 2).every(result => result.status === 'OK'));
  assert.ok(results.slice(2).every(result => result.status === 'FAIL' && result.actual.missing.length > 0));
  for (const checks of [{}, { S04: true }, { S04: [true] }, { S04: [true, false] }]) {
    assert.equal(behaviorResults({ requirements: [input.requirements[1]] }, checks).at(0).status, 'FAIL');
  }
  const composition = { requirements: [{ id: 'C02', assertion: 'automated-composition-and-boundaries' }] };
  assert.equal(behaviorResults(composition, { C02: [true] }).at(0).status, 'OK');
  assert.equal(behaviorResults(composition, { C02: [false] }).at(0).status, 'FAIL');
  for (const id of ['S37', 'S45', 'S47', 'S50']) {
    const request = { requirements: [{ id, assertion: 'host-library-contract' }] };
    const absent = behaviorResults(request, {}).at(0);
    assert.equal(absent.status, 'FAIL');
    const layers = absent.actual.tests.map(() => true);
    assert.equal(behaviorResults(request, { [id]: layers }).at(0).status, 'OK');
    layers[0] = false;
    assert.equal(behaviorResults(request, { [id]: layers }).at(0).status, 'FAIL');
  }
});

test('browser JSON requires each named assertion in Chromium with no skip, retry, expected failure or empty run', () => {
  const report = () => ({ stats: { unexpected: 0, skipped: 0, flaky: 0 }, errors: [], suites: [{ specs: [], suites: [{ specs: [{ title: 'actual browser assertion', tests: [{ projectName: 'chromium', expectedStatus: 'passed', status: 'expected', results: [{ status: 'passed' }] }] }] }] }] });
  assert.equal(validateBrowserRun(execution(report()), ['actual browser assertion']), true);
  assert.equal(validateBrowserRun(execution(report()), ['unexecuted assertion']), false);
  assert.equal(validateBrowserRun(execution(report()), []), false);
  for (const stats of [{ unexpected: 1 }, { skipped: 1 }, { flaky: 1 }]) {
    const output = report(); Object.assign(output.stats, stats);
    assert.equal(validateBrowserRun(execution(output), ['actual browser assertion']), false);
  }
  for (const patch of [{ projectName: 'webkit' }, { expectedStatus: 'failed' }, { status: 'unexpected' }, { results: [{ status: 'failed' }, { status: 'passed' }] }, { results: [{ status: 'skipped' }] }]) {
    const output = report(); Object.assign(output.suites[0].suites[0].specs[0].tests[0], patch);
    assert.equal(validateBrowserRun(execution(output), ['actual browser assertion']), false);
  }
  const duplicate = report(); duplicate.suites[0].suites[0].specs.push(duplicate.suites[0].suites[0].specs[0]);
  assert.equal(validateBrowserRun(execution(duplicate), ['actual browser assertion']), false);
  assert.equal(validateBrowserRun(execution({ stats: { unexpected: 0, skipped: 0, flaky: 0 }, suites: [] }), ['actual browser assertion']), false);
  assert.equal(validateBrowserRun({ ...execution(report()), exitCode: 1 }, ['actual browser assertion']), false);
  assert.equal(validateBrowserRun({ ...execution(report()), signal: 'SIGTERM' }, ['actual browser assertion']), false);
});

function invoke(entry, args, cwd, input = '') {
  return new Promise(resolve => {
    const child = execFile(process.execPath, [join(root, entry), ...args], { cwd, timeout: 10000 }, (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stdout, stderr }));
    child.stdin.end(input);
  });
}

test('all new checkers reject unknown selectors, arguments and scopes', async () => {
  for (const [entry, args] of [
    ['behavior', ['--area=unknown']], ['behavior', ['--scope=release']], ['behavior', ['--area=input', '--extra']],
    ['dx', ['--area=unknown']], ['dx', ['--area=requested']], ['tests', ['--scope=unknown']], ['tests', ['--area=release']],
  ]) {
    const result = await invoke(`src/tools/checks/${entry}.mjs`, args, root);
    assert.notEqual(result.code, 0, `${entry} ${args.join(' ')}`);
    assert.match(result.stderr, /invalid-area/);
    assert.equal(result.stdout, '');
  }
});

test('stdin protocol persists missing automated composition execution as hashed FAIL evidence', async t => {
  const cwd = await mkdtemp(join(tmpdir(), 'behavior-protocol-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  await mkdir(join(cwd, 'src/tests'), { recursive: true });
  const context = { commit: 'a'.repeat(40), sourceDigest: 'b'.repeat(64), environmentDigest: 'c'.repeat(64) };
  const input = { version: 1, tool: 'behavior', scope: 'release', context, requirements: [{ id: 'C02', tool: 'behavior', assertion: 'automated-composition-and-boundaries' }] };
  const result = await invoke('src/tools/checks/behavior.mjs', [], cwd, JSON.stringify(input));
  assert.equal(result.code, 1);
  const output = JSON.parse(result.stdout);
  assert.deepEqual(output.context, context);
  assert.equal(output.results[0].status, 'FAIL');
  assert.match(output.results[0].actual.missing.join(' '), /Mapped named assertions did not execute/);
  const reference = output.results[0].evidence[0];
  const bytes = await readFile(join(cwd, reference.path));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), reference.sha256);
  assert.deepEqual(JSON.parse(bytes).results[0].actual, output.results[0].actual);
});

for (const [tool, id, assertion] of [['tests', 'T01', 'required-core-line-coverage'], ['dx', 'X03', 'packed-consumer-integration']]) {
  test(`${tool} stdin protocol fails closed and persists missing measurement evidence`, async t => {
    const cwd = await mkdtemp(join(tmpdir(), `${tool}-protocol-`));
    t.after(() => rm(cwd, { recursive: true, force: true }));
    await mkdir(join(cwd, 'src/tests'), { recursive: true });
    const context = { commit: 'a'.repeat(40), sourceDigest: 'b'.repeat(64), environmentDigest: 'c'.repeat(64) };
    const input = { version: 1, tool, scope: 'release', context, requirements: [{ id, tool, assertion }] };
    const result = await invoke(`src/tools/checks/${tool}.mjs`, [], cwd, JSON.stringify(input));
    assert.equal(result.code, 1);
    const report = JSON.parse(result.stdout);
    assert.equal(report.results[0].id, id);
    assert.equal(report.results[0].assertion, assertion);
    assert.equal(report.results[0].status, 'FAIL');
    assert.match(report.results[0].actual.reason, /^missing-evidence:/);
    const reference = report.results[0].evidence[0];
    const bytes = await readFile(join(cwd, reference.path));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), reference.sha256);
    assert.deepEqual(JSON.parse(bytes).context, context);
  });
}
