import test from 'node:test';
import assert from 'node:assert/strict';
import { currentEvidence, validateCoverage, validateFuzz, validateEngines } from '../tests.mjs';

const context = { commit: 'a'.repeat(40), sourceDigest: 'b'.repeat(64), environmentDigest: 'c'.repeat(64) };
const sources = ['transaction.rs', 'history.rs', 'html.rs'];
const coverage = () => ({ type: 'llvm.coverage.json.export', data: [{ files: sources.map(name => ({ filename: `/checkout/src/core/src/${name}`, summary: { lines: { count: 100, covered: 90 } } })) }] });

test('coverage requires every source file, each required group and measured counts at least 90 percent', () => {
  assert.equal(validateCoverage(coverage(), sources), true);
  const missing = coverage(); missing.data[0].files.pop();
  assert.equal(validateCoverage(missing, sources), false);
  const weakUndo = coverage(); weakUndo.data[0].files[1].summary.lines.covered = 89;
  weakUndo.data[0].files[0].summary.lines.covered = 100;
  assert.equal(validateCoverage(weakUndo, sources), false);
  const duplicated = coverage(); duplicated.data[0].files.push(duplicated.data[0].files[0]);
  assert.equal(validateCoverage(duplicated, sources), false);
  const impossible = coverage(); impossible.data[0].files[0].summary.lines.covered = 101;
  assert.equal(validateCoverage(impossible, sources), false);
  assert.equal(validateCoverage(coverage(), [...sources, 'snapshot.rs']), false);
  assert.equal(validateCoverage({ percent: 100 }, sources), false);
  assert.equal(validateCoverage(coverage(), []), false);
});

test('measurement context must match commit, dirty source and environment together', () => {
  assert.equal(currentEvidence({ version: 1, context }, context), true);
  for (const key of ['commit', 'sourceDigest', 'environmentDigest']) assert.equal(currentEvidence({ version: 1, context: { ...context, [key]: 'different' } }, context), false);
  assert.equal(currentEvidence({ version: 2, context }, context), false);
  assert.equal(currentEvidence({}, context), false);
});

const fuzzLog = 'INFO: Seed: 42\n#1000000 DONE cov: 100 ft: 200 corp: 25/1Kb\nDone 1000000 runs in 5 second(s)\nORACLE_EXECUTIONS=1000000 REJECTED_EXECUTIONS=0\n';
const fuzzRecord = target => ({ target, toolchain: 'nightly-2026-11-29', compiler: 'rustc 1.102.0-nightly (hash 2026-11-28)', cargoFuzz: 'cargo-fuzz 0.13.2', sanitizer: 'address', exitCode: 0, signal: null, error: null, maxLength: target === 'transaction' ? 67108864 : 10485760, executions: 1000000, seed: 42, command: ['cargo', 'fuzz', 'run', target, '--', '-runs=1000000', `-max_len=${target === 'transaction' ? 67108864 : 10485760}`] });

test('fuzz counts come from finished executions and oracle activity, never corpus size or smoke claims', () => {
  for (const target of ['parser_html', 'parser_markdown', 'transaction']) assert.equal(validateFuzz(fuzzRecord(target), fuzzLog, target, 'nightly-2026-11-29'), true);
  const record = fuzzRecord('parser_html');
  for (const patch of [{ executions: 100 }, { signal: 'SIGTERM' }, { exitCode: 1 }, { maxLength: 4096 }, { toolchain: 'nightly' }, { seed: 7 }, { error: 'timeout' }, { command: [] }]) assert.equal(validateFuzz({ ...record, ...patch }, fuzzLog, 'parser_html', 'nightly-2026-11-29'), false);
  assert.equal(validateFuzz(record, fuzzLog.replace('ORACLE_EXECUTIONS=1000000 REJECTED_EXECUTIONS=0', ''), 'parser_html', 'nightly-2026-11-29'), false);
  assert.equal(validateFuzz(record, fuzzLog.replace('REJECTED_EXECUTIONS=0', 'REJECTED_EXECUTIONS=999999'), 'parser_html', 'nightly-2026-11-29'), false);
  assert.equal(validateFuzz(record, fuzzLog.replace('Done 1000000', 'Done 100'), 'parser_html', 'nightly-2026-11-29'), false);
  assert.equal(validateFuzz(record, `${fuzzLog}ERROR: AddressSanitizer failure`, 'parser_html', 'nightly-2026-11-29'), false);
  assert.equal(validateFuzz(record, 'corpus files: 1000000', 'parser_html', 'nightly-2026-11-29'), false);
  assert.equal(validateFuzz(record, fuzzLog, 'parser_html', null), false);
});

const engines = ['chromium', 'firefox', 'webkit'];
const engineReport = () => ({ stats: { unexpected: 0, skipped: 0, flaky: 0 }, errors: [], suites: [{ specs: [], suites: [{ specs: engines.map(projectName => ({ tests: [{ projectName, expectedStatus: 'passed', status: 'expected', results: [{ status: 'passed' }] }] })) }] }] });

test('every pinned engine has real successful tests and cannot be skipped or retried into green', () => {
  assert.equal(validateEngines(engineReport(), engines), true);
  const skipped = engineReport(); skipped.stats.skipped = 1;
  assert.equal(validateEngines(skipped, engines), false);
  const noFirefox = engineReport(); noFirefox.suites[0].suites[0].specs.splice(1, 1);
  assert.equal(validateEngines(noFirefox, engines), false);
  const retried = engineReport(); retried.suites[0].suites[0].specs[0].tests[0].results.unshift({ status: 'failed' });
  assert.equal(validateEngines(retried, engines), false);
  const expectedFailure = engineReport(); expectedFailure.suites[0].suites[0].specs[0].tests[0].expectedStatus = 'failed';
  assert.equal(validateEngines(expectedFailure, engines), false);
  assert.equal(validateEngines({ suites: [], stats: { unexpected: 0, skipped: 0, flaky: 0 } }, engines), false);
  assert.equal(validateEngines(engineReport(), []), false);
});
