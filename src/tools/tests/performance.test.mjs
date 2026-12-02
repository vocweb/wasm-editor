import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { validateCapabilityRun, validateInputEvidence } from '../checks/performance.mjs';

const exports = ['corehandle_new', 'corehandle_dispatch', 'corehandle_undo', 'corehandle_redo', 'corehandle_getHTML', 'corehandle_getMarkdown', 'corehandle_getSnapshot', 'corehandle_setHTML', 'corehandle_setMarkdown', 'corehandle_setSnapshot', 'corehandle_getView', 'corehandle_graphemeBoundary', 'corehandle_destroy'];
const names = [
  'actual Wasm rejects lone surrogates before string conversion and preserves committed content',
  'actual Wasm edits deliver local payload, Unicode, undo, redo and snapshot round-trip',
  'actual Wasm runs HTML and Markdown policy without retaining active contents',
  'actual Wasm keeps instances independent and destroyed handles reject reads and writes',
  'actual Wasm grapheme navigation crosses marks without crossing blocks',
  'actual Wasm never applies a transaction from a replaced document or restored snapshot',
];
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const summary = `${names.map((name, index) => `ok ${index + 1} - ${name}`).join('\n')}\n# tests 6\n# pass 6\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n`;
const success = { exitCode: 0, signal: null, error: null, stdout: '', stderr: '' };
const context = { commit: 'candidate', sourceDigest: 'a'.repeat(64), environmentDigest: 'b'.repeat(64) };
const requirement = id => ({ id, tool: 'performance', assertion: id === 'D03' ? 'runnable-standard-core-artifact' : `fixture-${id}` });
const browser = title => ({ ...success, stdout: JSON.stringify({ stats: { unexpected: 0, skipped: 0, flaky: 0 }, errors: [], suites: [{ specs: [{ title, tests: [{ projectName: 'chromium', expectedStatus: 'passed', status: 'expected', results: [{ status: 'passed' }] }] }] }] }) });
const bridge = browser('typing, Unicode deletion and undo keep untouched DOM and export committed content');
const lifecycle = browser('destroyed editor and viewer release owned handles and remain collectible after warmup');

function unsigned(value) {
  const bytes = [];
  do { const byte = value & 127; value >>>= 7; bytes.push(byte | (value ? 128 : 0)); } while (value);
  return bytes;
}

function binary(names, padding) {
  const section = (id, body) => Buffer.concat([Buffer.from([id, ...unsigned(body.length)]), Buffer.from(body)]);
  const definitions = names.flatMap(name => [...unsigned(Buffer.byteLength(name)), ...Buffer.from(name), 0, 0]);
  return Buffer.concat([
    Buffer.from([0, 97, 115, 109, 1, 0, 0, 0]),
    section(1, [1, 96, 0, 0]), section(3, [1, 0]),
    section(7, [names.length, ...definitions]), section(10, [1, 2, 0, 11]),
    section(0, Buffer.concat([Buffer.from([0]), Buffer.alloc(padding)])),
  ]);
}

function fixture(t, options = {}) {
  const root = mkdtempSync(join(tmpdir(), 'wasm-artifact-check-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const put = (path, content) => { const file = join(root, path); mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, content); };
  mkdirSync(join(root, 'src/tools/checks'), { recursive: true });
  copyFileSync(new URL('../checks/performance.mjs', import.meta.url), join(root, 'src/tools/checks/performance.mjs'));
  put('src/tools/checks/behavior.mjs', `export { validateBrowserRun } from ${JSON.stringify(new URL('../checks/behavior.mjs', import.meta.url).href)};\n`);
  put('src/tools/checks/tests.mjs', `export { currentEvidence } from ${JSON.stringify(new URL('../checks/tests.mjs', import.meta.url).href)};\n`);
  put('src/tools/checks/component.mjs', `
import { readFile } from 'node:fs/promises';
const config = JSON.parse(await readFile(new URL('../../../fixture.json', import.meta.url), 'utf8'));
const calls = [];
export async function request(tool, ids, options) {
  const args = process.argv.slice(2); let raw = ''; for await (const chunk of process.stdin) raw += chunk;
  if (raw && args.length) throw new Error('ambiguous-request');
  const area = args.length === 0 ? 'release' : args.length === 1 && args[0].startsWith('--area=') ? args[0].slice(7) : '';
  if (!raw && !Object.hasOwn(options.areas, area)) throw new Error('invalid-area');
  calls.push({ tool, ids, args });
  const input = raw ? JSON.parse(raw) : { context: config.context, requirements: (config.requirements ?? options.areas[area]?.map(id => ({ id, tool, assertion: id === 'D03' ? 'runnable-standard-core-artifact' : 'fixture-' + id })) ?? ['D01', 'D02', 'D03', 'D04'].map(id => ({ id, tool, assertion: 'fixture-' + id }))) };
  return { ...input, root: process.cwd() };
}
export async function run(command, args) { calls.push({ command, args }); return args.includes('src/wasm/tests/boundary.mjs') ? config.boundary : args.includes('src/tests/e2e/input.spec.ts') ? config.bridge : config.lifecycle; }
export async function finish(input, results, evidence) { console.log(JSON.stringify({ results, evidence, calls })); process.exitCode = results.every(row => row.status === 'OK') ? 0 : 1; }
`);
  const bytes = binary(options.exports ?? exports, options.padding ?? 0);
  const glue = 'export const fixture = true;\n', lock = 'fixture lock\n';
  const graph = JSON.stringify({ packages: [{ name: 'wasm-editor-wasm' }, { name: 'wasm-editor-core' }], resolve: { nodes: [{ id: 'core' }] } });
  const report = {
    version: 1, representative: true, releaseCertified: false, target: 'wasm32-unknown-unknown',
    rust: 'rustc 1.93.1 (fixture)', bindgen: 'wasm-bindgen 0.2.113', optimizer: 'wasm-opt version 133 (fixture)',
    status: 'OK', bytes: bytes.length, sha256: digest(bytes), glueSha256: digest(glue), lockSha256: digest(lock), featureGraphSha256: digest(graph),
    dependencies: ['wasm-editor-wasm', 'wasm-editor-core'].map(name => ({ name, source: null, license: 'Apache-2.0', licenseFiles: [], features: [] })),
  };
  options.report?.(report);
  put('src/wasm/pkg/wasm_editor_bg.wasm', options.binary ?? bytes);
  put('src/wasm/pkg/wasm_editor.js', options.glue ?? glue);
  put('Cargo.lock', options.lock ?? lock);
  put('src/tests/artifacts/wasm/feature-graph.json', options.graph ?? graph);
  put('src/tests/artifacts/wasm/bundle.json', JSON.stringify(report));
  const files = [
    ['src/editor/dist/wasm/wasm_editor_bg.wasm', bytes],
    ['src/editor/dist/wasm/wasm_editor.js', glue],
    ['src/editor/dist/THIRD-PARTY-NOTICES.txt', 'fixture notice'],
  ];
  for (const [path, content] of files) put(path, path.endsWith('.wasm') ? options.packagedBinary ?? content : content);
  const packaged = { version: 1, context, wasmSha256: digest(bytes), files: files.map(([path, content]) => ({ path, sha256: digest(content) })) };
  options.packaged?.(packaged);
  put('src/tests/artifacts/package-build.json', JSON.stringify(packaged));
  put('fixture.json', JSON.stringify({ context, requirements: options.requirements, boundary: { ...success, stdout: summary, ...options.boundary }, bridge: { ...bridge, ...options.bridge }, lifecycle: { ...lifecycle, ...options.lifecycle } }));
  const result = spawnSync(process.execPath, ['src/tools/checks/performance.mjs', ...(options.args ?? ['--case=bundle'])], { cwd: root, input: options.input ?? '', encoding: 'utf8', timeout: 10000 });
  assert.equal(result.error, undefined); assert.equal(result.signal, null);
  return { status: result.status, stderr: result.stderr, ...(result.stdout ? JSON.parse(result.stdout) : {}) };
}

test('bundle accepts current optimized full-core package beyond the old byte threshold without rebuild or compression', t => {
  const result = fixture(t, { padding: 200000 });
  assert.equal(result.status, 0); assert.equal(result.stderr, '');
  assert.equal(result.results[0].assertion, requirement('D03').assertion);
  assert.ok(result.results[0].actual.bytes > 150000);
  assert.deepEqual(result.calls[0], { tool: 'performance', ids: ['D03'], args: ['--area=foundation'] });
  assert.deepEqual(result.calls.slice(1).map(call => call.args), [['--test', '--test-reporter=tap', 'src/wasm/tests/boundary.mjs']]);
});

test('bundle rejects corrupt artifacts, incomplete full core, stale candidate and failed or unnamed runtime execution', async t => {
  for (const [name, options] of [
    ['binary hash', { report: report => { report.sha256 = '0'.repeat(64); } }],
    ['byte count', { report: report => { report.bytes++; } }],
    ['glue hash', { glue: 'changed' }], ['lock hash', { lock: 'changed' }], ['graph hash', { graph: '{}' }],
    ['missing export', { exports: exports.filter(name => name !== 'corehandle_dispatch') }],
    ['invalid Wasm', { binary: Buffer.from('not wasm') }],
    ['missing optimizer', { report: report => { report.optimizer = ''; } }],
    ['missing full core', { report: report => { report.dependencies.pop(); } }],
    ['missing license', { report: report => { report.dependencies[0].license = ''; } }],
    ['wrong compiler', { report: report => { report.rust = 'rustc 1.92.0'; } }],
    ['stale package', { packaged: report => { report.context = { ...context, sourceDigest: 'c'.repeat(64) }; } }],
    ['tampered copied Wasm', { packagedBinary: Buffer.from('changed') }],
    ['missing copied glue', { packaged: report => { report.files.splice(1, 1); } }],
    ['unsafe artifact path', { packaged: report => { report.files.push({ path: 'src/editor/dist/../escape', sha256: 'a'.repeat(64) }); } }],
    ['failed capability run', { boundary: { exitCode: 1 } }],
    ['terminated capability run', { boundary: { signal: 'SIGTERM' } }],
    ['capability execution error', { boundary: { error: 'ENOENT' } }],
    ['summary without named assertions', { boundary: { stdout: summary.replace(/^ok .+\n/gm, '') } }],
    ['skipped capability', { boundary: { stdout: summary.replace('skipped 0', 'skipped 1') } }],
  ]) await t.test(name, t => { const result = fixture(t, options); assert.equal(result.status, 1); assert.equal(result.results[0].status, 'FAIL'); });
});

test('capability validator rejects aggregate-only, wrong-name and missing runtime oracles', () => {
  assert.equal(validateCapabilityRun({ ...success, stdout: summary }), true);
  for (const stdout of [summary.replace(names[0], 'different'), summary.replace('pass 6', 'pass 5'), summary.replace('cancelled 0', 'cancelled 1'), summary.replace('todo 0', 'todo 1')]) assert.equal(validateCapabilityRun({ ...success, stdout }), false);
});

test('bridge and lifecycle selectors execute only their exact required browser proof and reject missing execution', async t => {
  for (const name of ['bridge', 'lifecycle']) await t.test(name, t => {
    const result = fixture(t, { args: [`--case=${name}`] });
    assert.equal(result.status, 0);
    assert.deepEqual(result.results.map(row => row.id), [name === 'bridge' ? 'D02' : 'D04']);
    const browserCall = result.calls.at(-1);
    assert.ok(browserCall.args.includes('--project=chromium'));
    assert.ok(browserCall.args.includes('--grep'));
    const failed = fixture(t, { args: [`--case=${name}`], [name]: { stdout: JSON.stringify({ stats: { unexpected: 0, skipped: 0, flaky: 0 }, suites: [] }) } });
    assert.equal(failed.status, 1);
  });
});

test('input selector records exact missing external baseline contract without running another machine', t => {
  const result = fixture(t, { args: ['--case=input'] });
  assert.equal(result.status, 1); assert.deepEqual(result.results.map(row => row.id), ['D01']);
  assert.match(result.results[0].actual.reason, /missing-evidence/);
  assert.equal(result.results[0].actual.evidenceContract.hardware.cpu, 'Apple M1');
  assert.equal(result.calls.length, 1);
});

test('stdin protocol honors only requested IDs while full release retains external latency failure', t => {
  const requested = fixture(t, { args: [], input: JSON.stringify({ version: 1, tool: 'performance', scope: 'release', context, requirements: [requirement('D03')] }) });
  assert.equal(requested.status, 0); assert.deepEqual(requested.results.map(row => row.id), ['D03']);
  const release = fixture(t, { args: [] });
  assert.equal(release.status, 1);
  assert.deepEqual(release.results.map(row => [row.id, row.status]), [['D01', 'FAIL'], ['D02', 'OK'], ['D03', 'OK'], ['D04', 'OK']]);
});

test('unknown selectors, extra arguments and mixing stdin with a selector fail closed', t => {
  for (const args of [['--case=unknown'], ['--case=bundle', '--case=input'], ['--wat'], ['--area=unknown']]) {
    const result = fixture(t, { args }); assert.equal(result.status, 1); assert.match(result.stderr, /Performance checker:/);
  }
  const mixed = fixture(t, { args: ['--case=bundle'], input: '{}' });
  assert.equal(mixed.status, 1); assert.match(mixed.stderr, /ambiguous-request/);
});

test('latency evidence requires each native browser and position on exact M1 baseline with first-event timing', () => {
  const baseline = { cpu: 'Apple M1', memoryBytes: 8589934592, refreshHz: 60, words: 50000, warmup: 100, samplesPerPosition: 1000, p95MaxExclusiveMs: 16 };
  const report = { version: 1, context, ...success, command: ['native-input-measurement'], packageBuildSha256: 'd'.repeat(64),
    hardware: { cpu: baseline.cpu, memoryBytes: baseline.memoryBytes, refreshHz: 60, powerMode: 'AC power', extensions: [] },
    fixture: { paragraphs: 1000, wordsPerParagraph: 50 },
    browsers: ['chrome', 'firefox', 'safari'].map(name => ({ name, stable: true, native: true, version: 'actual-browser-version',
      positions: ['start', 'middle', 'end'].map(position => ({ position, warmup: 100, samples: Array.from({ length: 1000 }, (_, index) => ({ firstEventMs: index * 20, domCompleteMs: index * 20 + 8 })) })) })) };
  assert.equal(validateInputEvidence(report, context, baseline), true);
  for (const mutate of [
    value => { value.hardware.cpu = 'another CPU'; },
    value => { value.context = { ...context, sourceDigest: 'e'.repeat(64) }; },
    value => { value.browsers[0].native = false; },
    value => { value.browsers.pop(); },
    value => { value.browsers[0].positions[0].warmup = 0; },
    value => { value.browsers[0].positions[0].samples.pop(); },
    value => { for (const sample of value.browsers[0].positions[0].samples) sample.domCompleteMs = sample.firstEventMs + 16; },
    value => { value.browsers[0].positions[0].samples[0].firstEventMs = null; },
  ]) { const changed = structuredClone(report); mutate(changed); assert.equal(validateInputEvidence(changed, context, baseline), false); }
});
