import test from 'node:test';
import assert from 'node:assert/strict';
import { currentEvidence, validateCoverage, validateFuzz, validateEngines } from '../tests.mjs';
import { productCases, digest, mutateControl, validateProductControls, validateControlSources, validateCIObservation, observeCI } from './release-controls.mjs';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { probe } from '../../release/ci-controls.mjs';
import { productControls } from '../../release/product-controls.mjs';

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

test('coverage accepts explicit declaration inventory without inventing executable lines or excluding measured files', () => {
  const inventory = [...sources, 'lib.rs', 'position.rs'];
  assert.equal(validateCoverage(coverage(), inventory), false);
  assert.equal(validateCoverage(coverage(), inventory, ['lib.rs', 'position.rs']), true);
  assert.equal(validateCoverage(coverage(), inventory, ['lib.rs']), false);
  assert.equal(validateCoverage(coverage(), inventory, ['lib.rs', 'position.rs', 'position.rs']), false);
  assert.equal(validateCoverage(coverage(), inventory, ['lib.rs', 'position.rs', 'unknown.rs']), false);
  assert.equal(validateCoverage(coverage(), inventory, ['lib.rs', 'position.rs', 'history.rs']), false);
  const noUndo = coverage(); noUndo.data[0].files.splice(1, 1);
  assert.equal(validateCoverage(noUndo, inventory, ['lib.rs', 'position.rs', 'history.rs']), false);
  assert.equal(validateCoverage(coverage(), [...inventory, 'executable.rs'], ['lib.rs', 'position.rs']), false);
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

function controlFixture() {
  const registry = { requirements: productCases.map(spec => ({ id: spec.id, tool: spec.tool, assertion: `${spec.id}-semantic` })) };
  const results = productCases.map(spec => {
    const before = spec.corrupt ? Buffer.from([0, 97, 115, 109, 1, 0, 0, 0]) : spec.coverage ? Buffer.from(JSON.stringify(coverage())) : Buffer.from(spec.before ?? 'public source\n');
    const mutation = { path: spec.path, before: before.toString('base64'), beforeSha256: digest(before), afterSha256: digest(mutateControl(spec, before)) };
    const requirement = registry.requirements.find(row => row.id === spec.id);
    const run = status => {
      const runContext = status === 'FAIL' && spec.source ? { ...context, sourceDigest: 'd'.repeat(64) } : context;
      const actual = status === 'OK' ? {} : spec.tool === 'architecture' ? [`Implementation outside src: ${spec.path}`] :
        { reason: spec.tool === 'performance' ? 'WebAssembly.compile(): invalid magic word' : spec.tool === 'tests' ? 'evidence-digest-mismatch' : 'failed-real-oracle' };
      const evidence = { commands: status === 'OK' ? [] : [{ command: spec.tool === 'security' ? ['node', 'src/tools/rust.mjs', 'clippy'] : ['node', 'product-oracle'], exitCode: 1, signal: null, error: null, stderr: 'error: usage of an `unsafe` block in release_control_unsafe', stdout: 'statistics count extended graphemes and wordlike Unicode segments' }],
        api: { missing: status === 'FAIL' ? ['releaseControlUndocumented'] : [] } };
      const result = { id: spec.id, status, assertion: requirement.assertion, expected: true, actual };
      const bytes = JSON.stringify({ version: 1, tool: spec.tool, context: runContext, results: [result], evidence });
      const reference = { path: `src/tests/artifacts/${spec.tool}-requested.json`, sha256: digest(bytes) };
      const stdout = JSON.stringify({ version: 1, tool: spec.tool, context: runContext, results: [{ ...result, evidence: [reference] }] });
      return { context: runContext, requirement, execution: { command: [process.execPath, `src/tools/checks/${spec.tool}.mjs`], exitCode: status === 'OK' ? 0 : 1, signal: null, error: null, stdout, stderr: '' }, evidence: [{ ...reference, bytes }] };
    };
    return { tool: spec.tool, id: spec.id, positive: run('OK'), negative: run('FAIL'), mutation };
  });
  return { report: { version: 1, context, results }, registry };
}

test('product controls require all six actual checker protocols, unchanged positive identity and exact violating mutations', () => {
  const { report, registry } = controlFixture();
  assert.equal(validateProductControls(report, context, registry), true);
  const alter = change => { const copy = structuredClone(report); change(copy); assert.equal(validateProductControls(copy, context, registry), false); };
  alter(copy => copy.results.pop());
  alter(copy => copy.results[0] = copy.results[1]);
  alter(copy => copy.context.sourceDigest = 'stale');
  alter(copy => copy.results[0].positive.execution.command = ['node', 'fixture.mjs']);
  alter(copy => copy.results[0].positive.execution.exitCode = 1);
  alter(copy => copy.results[0].negative.execution.signal = 'SIGTERM');
  alter(copy => copy.results[0].negative.context.environmentDigest = 'e'.repeat(64));
  alter(copy => copy.results[0].negative.context.sourceDigest = context.sourceDigest);
  alter(copy => copy.results[3].negative.context.sourceDigest = 'e'.repeat(64));
  alter(copy => copy.results[0].mutation.afterSha256 = copy.results[0].mutation.beforeSha256);
  alter(copy => copy.results[0].negative.evidence[0].bytes += 'tampering');
  alter(copy => copy.results[0].negative.execution.stdout = '{}');
  alter(copy => copy.results[0].positive.requirement.assertion = 'unregistered');
  assert.equal(validateProductControls({ ...report, results: { length: 6 } }, context, registry), false);
  assert.equal(validateProductControls({}, context, registry), false);
});

test('negative controls cannot substitute unrelated execution failures for the intended violation', () => {
  const { report, registry } = controlFixture();
  for (const row of report.results) {
    const copy = structuredClone(report), changed = copy.results.find(value => value.tool === row.tool).negative;
    const payload = JSON.parse(changed.execution.stdout), document = JSON.parse(changed.evidence[0].bytes);
    document.results[0].actual = { reason: 'tool-not-found' };
    document.evidence = { commands: [{ exitCode: 1, stderr: 'tool-not-found', stdout: '' }] };
    if (row.tool === 'security') document.evidence.commands.push({ command: ['rustc'], exitCode: 1, stderr: 'error: usage of an `unsafe` block in release_control_unsafe', stdout: '' });
    changed.evidence[0].bytes = JSON.stringify(document);
    changed.evidence[0].sha256 = digest(changed.evidence[0].bytes);
    payload.results[0].actual = document.results[0].actual;
    payload.results[0].evidence[0].sha256 = changed.evidence[0].sha256;
    changed.execution.stdout = JSON.stringify(payload);
    assert.equal(validateProductControls(copy, context, registry), false, row.tool);
  }
});

test('control original inputs must still be the current source and artifact bytes', async t => {
  const root = await mkdtemp(join(tmpdir(), 'control-original-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const { report } = controlFixture();
  for (const row of report.results) {
    if (row.tool === 'architecture') continue;
    const path = join(root, row.mutation.path);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, Buffer.from(row.mutation.before, 'base64'));
  }
  await validateControlSources(report, root);
  await writeFile(join(root, 'src/editor/src/index.ts'), 'changed candidate');
  await assert.rejects(validateControlSources(report, root), /control-original-input-changed:dx/);
});

function ciFixture() {
  const run = { id: 123, run_attempt: 2, head_sha: context.commit, path: '.github/workflows/quality.yml', repository: { full_name: 'example/editor' } };
  const job = { id: 456, run_id: run.id, name: 'gate-enforcement-controls', status: 'completed', conclusion: 'success', html_url: 'https://github.com/example/editor/actions/runs/123/job/456',
    steps: ['missing', 'skip', 'timeout'].map((mode, index) => ({ name: `Reject ${mode}`, number: index + 3, status: 'completed', conclusion: 'success' })).concat([{ name: 'Assert rejected gate outcomes', number: 6, status: 'completed', conclusion: 'success' }]) };
  const logs = ['missing', 'skip', 'timeout'].map(mode => {
    const remoteContext = { ...context, environmentDigest: 'f'.repeat(64) };
    return `DOD_CI_CONTROL=${JSON.stringify({ mode, context: remoteContext, command: 'runChecks', timeoutMs: mode === 'timeout' ? 500 : 5000, exitCode: 1,
      report: { context: remoteContext, status: 'FAIL', results: [{ id: 'CI01', status: 'FAIL' }], tools: [{ error: ({ missing: 'incomplete-component-results', skip: 'invalid-result', timeout: 'timeout' })[mode] }] } })}`;
  }).join('\n') + '\nDOD_CI_OUTCOMES=failure,failure,failure\n';
  return { run, jobs: { total_count: 1, jobs: [job] }, logs };
}

test('CI identity requires observed candidate, completed prerequisite and every actual rejection, independent of final aggregate status', () => {
  const observed = ciFixture();
  assert.equal(validateCIObservation(observed, context), true);
  const alter = change => { const copy = structuredClone(observed); change(copy); assert.equal(validateCIObservation(copy, context), false); };
  alter(copy => copy.run.head_sha = 'b'.repeat(40));
  alter(copy => copy.run.path = '.github/workflows/other.yml');
  alter(copy => copy.jobs.jobs[0].status = 'in_progress');
  alter(copy => copy.jobs.jobs[0].conclusion = 'skipped');
  alter(copy => copy.jobs.jobs[0].steps.splice(1, 1));
  alter(copy => copy.jobs.jobs[0].steps[3].conclusion = 'failure');
  alter(copy => copy.jobs.jobs[0].run_id = 789);
  alter(copy => copy.jobs.total_count = 2);
  alter(copy => copy.logs = copy.logs.replace('\"exitCode\":1', '\"exitCode\":0'));
  alter(copy => copy.logs = copy.logs.replace(context.sourceDigest, 'e'.repeat(64)));
  alter(copy => copy.logs += copy.logs.split('\n')[0] + '\n');
  alter(copy => copy.logs = copy.logs.replace('DOD_CI_OUTCOMES=failure,failure,failure', 'DOD_CI_OUTCOMES=failure,success,failure'));
  assert.equal(validateCIObservation({ localEnvironmentSaysCI: true }, context), false);
});

test('CI observation never treats absent credentials or malformed remote identity as proof', async () => {
  await assert.rejects(observeCI('example/editor', '123', '1', undefined), /missing-authenticated-ci-identity/);
  await assert.rejects(observeCI('../escape', '123', '1', 'not-used'), /missing-authenticated-ci-identity/);
});

test('CI probes exercise actual gate missing, skip and timeout rejection without certifying local execution as CI', async () => {
  for (const mode of ['missing', 'skip', 'timeout']) {
    const record = await probe(process.cwd(), mode);
    assert.equal(record.exitCode, 1);
    assert.equal(record.report.status, 'FAIL');
    assert.equal(record.report.tools[0].error, ({ missing: 'incomplete-component-results', skip: 'invalid-result', timeout: 'timeout' })[mode]);
    assert.equal(validateCIObservation(record, record.context), false);
  }
});

test('product control runner refuses unknown or duplicate checker selections before copying a candidate', async () => {
  await assert.rejects(productControls(process.cwd(), ['fixture']), /invalid-control-selection/);
  await assert.rejects(productControls(process.cwd(), ['architecture', 'architecture']), /invalid-control-selection/);
});

test('fuzz timeout command flags are not confused with actual libFuzzer timeout diagnostics', () => {
  const record = fuzzRecord('parser_html');
  assert.equal(validateFuzz(record, `Running: parser_html -timeout=120\n${fuzzLog}`, 'parser_html', 'nightly-2026-11-29'), true);
  for (const diagnostic of ['SUMMARY: libFuzzer: timeout', 'libFuzzer: run interrupted', 'AddressSanitizer:DEADLYSIGNAL', 'ERROR: libFuzzer: timeout after 120 seconds']) {
    assert.equal(validateFuzz(record, `${fuzzLog}${diagnostic}\n`, 'parser_html', 'nightly-2026-11-29'), false);
  }
});
