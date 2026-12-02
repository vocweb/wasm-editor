import { readFile, realpath } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { request, run, finish } from './component.mjs';
import { validateBrowserRun } from './behavior.mjs';
import { currentEvidence } from './tests.mjs';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const successful = result => result?.exitCode === 0 && result.signal === null && result.error === null;
const capabilityNames = [
  'actual Wasm rejects lone surrogates before string conversion and preserves committed content',
  'actual Wasm edits deliver local payload, Unicode, undo, redo and snapshot round-trip',
  'actual Wasm runs HTML and Markdown policy without retaining active contents',
  'actual Wasm keeps instances independent and destroyed handles reject reads and writes',
  'actual Wasm grapheme navigation crosses marks without crossing blocks',
  'actual Wasm never applies a transaction from a replaced document or restored snapshot',
];
const bridgeName = 'typing, Unicode deletion and undo keep untouched DOM and export committed content';
const lifecycleName = 'destroyed editor and viewer release owned handles and remain collectible after warmup';
const inputContract = {
  path: 'src/tests/artifacts/performance-input.json',
  identity: 'version 1, exact current context, successful command, packageBuildSha256 matching the current package-build.json',
  hardware: { cpu: 'Apple M1', memoryBytes: 8589934592, refreshHz: 60, powerMode: 'record actual configuration', extensions: [] },
  fixture: { paragraphs: 1000, wordsPerParagraph: 50 },
  browsers: 'chrome, firefox, safari; each stable=true, native=true, version; positions start/middle/end, warmup=100, and 1000 {firstEventMs, domCompleteMs} traces per position; each p95 <16 ms',
};

// 件数だけの TAP を能力証明にしないため、result に全実行名と無欠落の集計を要求する。
// Để số lượng TAP không thay bằng chứng năng lực, yêu cầu result chứa mọi tên đã chạy và tổng kết không thiếu.
export function validateCapabilityRun(result) {
  if (!successful(result)) return false;
  const passed = [...result.stdout.matchAll(/^ok \d+ - (.+)\r?$/gm)].map(match => match[1]);
  return capabilityNames.every(name => passed.filter(value => value === name).length === 1) && passed.length === capabilityNames.length &&
    [`tests ${passed.length}`, `pass ${passed.length}`, 'fail 0', 'cancelled 0', 'skipped 0', 'todo 0'].every(summary => new RegExp(`^# ${summary}\\r?$`, 'm').test(result.stdout));
}

// 別機種や往復時間の代用を拒否するため、report の実機条件と最初の入力から DOM 完了までの各 trace を検証する。
// Để từ chối máy khác hoặc thời gian vòng gọi thay thế, kiểm điều kiện máy thật và từng trace từ input đầu đến DOM hoàn tất.
export function validateInputEvidence(report, context, baseline) {
  if (!currentEvidence(report, context) || !successful(report) || !Array.isArray(report.command) || !report.command.length ||
    !/^[a-f0-9]{64}$/.test(report.packageBuildSha256) ||
    report.hardware?.cpu !== baseline.cpu || report.hardware?.memoryBytes !== baseline.memoryBytes || report.hardware?.refreshHz !== baseline.refreshHz ||
    typeof report.hardware.powerMode !== 'string' || !report.hardware.powerMode.trim() || !Array.isArray(report.hardware.extensions) ||
    report.hardware.extensions.some(value => typeof value !== 'string') || report.fixture?.paragraphs !== 1000 || report.fixture?.wordsPerParagraph !== 50 ||
    report.fixture.paragraphs * report.fixture.wordsPerParagraph !== baseline.words || !Array.isArray(report.browsers) || report.browsers.length !== 3) return false;
  return ['chrome', 'firefox', 'safari'].every(name => {
    const matches = report.browsers.filter(browser => browser.name === name);
    if (matches.length !== 1) return false;
    const browser = matches[0];
    if (browser.stable !== true || browser.native !== true || typeof browser.version !== 'string' || !browser.version.trim() ||
      !Array.isArray(browser.positions) || browser.positions.length !== 3) return false;
    return ['start', 'middle', 'end'].every(position => {
      const rows = browser.positions.filter(row => row.position === position);
      if (rows.length !== 1 || rows[0].warmup !== baseline.warmup || !Array.isArray(rows[0].samples) || rows[0].samples.length !== baseline.samplesPerPosition) return false;
      const durations = [];
      for (const sample of rows[0].samples) {
        if (!Number.isFinite(sample.firstEventMs) || sample.firstEventMs < 0 || !Number.isFinite(sample.domCompleteMs) || sample.domCompleteMs < sample.firstEventMs) return false;
        durations.push(sample.domCompleteMs - sample.firstEventMs);
      }
      durations.sort((left, right) => left - right);
      return durations[Math.ceil(durations.length * 0.95) - 1] < baseline.p95MaxExclusiveMs;
    });
  });
}

async function artifactEvidence(input, evidence) {
  const binary = await readFile(resolve(input.root, 'src/wasm/pkg/wasm_editor_bg.wasm'));
  const report = JSON.parse(await readFile(resolve(input.root, 'src/tests/artifacts/wasm/bundle.json'), 'utf8'));
  const glue = await readFile(resolve(input.root, 'src/wasm/pkg/wasm_editor.js'));
  const lock = await readFile(resolve(input.root, 'Cargo.lock'));
  const featureGraph = await readFile(resolve(input.root, 'src/tests/artifacts/wasm/feature-graph.json'));
  const graph = JSON.parse(featureGraph);
  const exports = WebAssembly.Module.exports(await WebAssembly.compile(binary)).map(item => item.name);
  const required = ['corehandle_new', 'corehandle_dispatch', 'corehandle_undo', 'corehandle_redo', 'corehandle_getHTML', 'corehandle_getMarkdown', 'corehandle_getSnapshot', 'corehandle_setHTML', 'corehandle_setMarkdown', 'corehandle_setSnapshot', 'corehandle_getView', 'corehandle_graphemeBoundary', 'corehandle_destroy'];
  const metadataValid = report.version === 1 && report.status === 'OK' && report.target === 'wasm32-unknown-unknown' &&
    /^wasm-opt version 133(?:\s|$)/.test(report.optimizer) && /^rustc 1\.93\.1(?:\s|$)/.test(report.rust) && report.bindgen === 'wasm-bindgen 0.2.113' &&
    report.sha256 === digest(binary) && report.bytes === binary.length && report.glueSha256 === digest(glue) &&
    report.lockSha256 === digest(lock) && report.featureGraphSha256 === digest(featureGraph) &&
    Array.isArray(graph.packages) && ['wasm-editor-wasm', 'wasm-editor-core'].every(name => graph.packages.some(pkg => pkg.name === name)) &&
    Array.isArray(graph.resolve?.nodes) && graph.resolve.nodes.length > 0 &&
    Array.isArray(report.dependencies) && ['wasm-editor-wasm', 'wasm-editor-core'].every(name => report.dependencies.some(pkg => pkg.name === name)) &&
    report.dependencies.every(pkg => typeof pkg.license === 'string' && pkg.license.length > 0 && Array.isArray(pkg.licenseFiles) && Array.isArray(pkg.features) &&
      (pkg.source === null || pkg.licenseFiles.length > 0) && pkg.licenseFiles.every(file => typeof file.file === 'string' && /^[a-f0-9]{64}$/.test(file.sha256)));
  evidence.bundle = report; evidence.exports = exports; evidence.metadataValid = metadataValid;
  if (!metadataValid || !required.every(name => exports.includes(name))) throw new Error('optimized-full-core-artifact-integrity-or-exports-failed');
  const packageBytes = await readFile(resolve(input.root, 'src/tests/artifacts/package-build.json'));
  const packaged = JSON.parse(packageBytes);
  if (!currentEvidence(packaged, input.context) || packaged.wasmSha256 !== report.sha256 || !Array.isArray(packaged.files) || !packaged.files.length) throw new Error('missing-current-package-build-context');
  const expected = [
    ['src/editor/dist/wasm/wasm_editor_bg.wasm', report.sha256],
    ['src/editor/dist/wasm/wasm_editor.js', report.glueSha256],
    ['src/editor/dist/THIRD-PARTY-NOTICES.txt', null],
  ];
  for (const [path, hash] of expected) {
    const rows = packaged.files.filter(file => file.path === path);
    if (rows.length !== 1 || hash !== null && rows[0].sha256 !== hash) throw new Error(`package-artifact-missing-or-mismatched:${path}`);
  }
  const seen = new Set();
  for (const file of packaged.files) {
    if (typeof file.path !== 'string' || !file.path.startsWith('src/editor/dist/') || file.path.includes('\\') || file.path.split('/').some(part => !part || part === '.' || part === '..') ||
      seen.has(file.path) || !/^[a-f0-9]{64}$/.test(file.sha256)) throw new Error('invalid-package-artifact-reference');
    seen.add(file.path);
    const path = resolve(input.root, file.path);
    if (await realpath(path) !== path || digest(await readFile(path)) !== file.sha256) throw new Error(`package-artifact-integrity:${file.path}`);
  }
  evidence.packageBuildSha256 = digest(packageBytes);
  const boundary = await run(process.execPath, ['--test', '--test-reporter=tap', 'src/wasm/tests/boundary.mjs'], { cwd: input.root });
  evidence.commands.push(boundary);
  evidence.boundaryValid = validateCapabilityRun(boundary);
  if (!evidence.boundaryValid) throw new Error('full-core-runtime-capability-assertions-failed');
}

async function browserEvidence(input, names, file, config, evidence) {
  const pattern = `(?:${names.map(name => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})$`;
  const result = await run(process.execPath, ['node_modules/@playwright/test/cli.js', 'test', '--config', config, file, '--project=chromium', '--grep', pattern, '--reporter=json'], { cwd: input.root });
  evidence.commands.push(result);
  if (!validateBrowserRun(result, names)) throw new Error('named-browser-assertions-did-not-complete');
}

async function main() {
  let input;
  const evidence = { commands: [], checks: {} };
  try {
    const selectors = { bundle: 'foundation', input: 'input', bridge: 'interchange', lifecycle: 'host' };
    if (process.argv[2]?.startsWith('--case=')) {
      const name = process.argv[2].slice(7);
      if (process.argv.length !== 3 || !Object.hasOwn(selectors, name)) throw new Error('invalid-performance-case');
      process.argv.splice(2, 1, `--area=${selectors[name]}`);
    }
    input = await request('performance', ['D03'], { areas: { foundation: ['D03'], input: ['D01'], interchange: ['D02'], host: ['D04'], release: null } });
    const results = [];
    for (const row of input.requirements) {
      let reason = null;
      try {
        if (row.id === 'D03') await artifactEvidence(input, evidence);
        else if (row.id === 'D02') {
          const boundary = await run(process.execPath, ['--test', '--test-reporter=tap', 'src/wasm/tests/boundary.mjs'], { cwd: input.root });
          evidence.commands.push(boundary);
          if (!validateCapabilityRun(boundary)) throw new Error('actual-wasm-incremental-delta-assertion-failed');
          await browserEvidence(input, [bridgeName], 'src/tests/e2e/input.spec.ts', 'src/tools/config/playwright.config.ts', evidence);
        } else if (row.id === 'D04') {
          await browserEvidence(input, [lifecycleName], 'src/tools/checks/tests/performance-browser.spec.ts', 'src/tools/checks/tests/performance-playwright.config.ts', evidence);
        } else if (row.id === 'D01') {
          const report = JSON.parse(await readFile(resolve(input.root, inputContract.path), 'utf8'));
          const environment = JSON.parse(await readFile(resolve(input.root, 'src/tests/test-environment.json'), 'utf8'));
          if (!validateInputEvidence(report, input.context, environment.acceptance.latency)) throw new Error('missing-exact-native-M1-8GB-input-traces-or-p95-failed');
          const bytes = await readFile(resolve(input.root, 'src/tests/artifacts/package-build.json'));
          if (!currentEvidence(JSON.parse(bytes), input.context) || report.packageBuildSha256 !== digest(bytes)) throw new Error('latency-package-candidate-mismatch');
          evidence.input = report;
        } else throw new Error('unmapped-performance-requirement');
      } catch (error) { reason = error.code === 'ENOENT' ? `missing-evidence:${error.path}` : error.message; }
      const actual = { reason, bytes: row.id === 'D03' ? evidence.bundle?.bytes ?? null : undefined };
      if (row.id === 'D01') actual.evidenceContract = inputContract;
      evidence.checks[row.id] = { status: reason ? 'FAIL' : 'OK', reason };
      results.push({ id: row.id, assertion: row.assertion, status: reason ? 'FAIL' : 'OK',
        expected: row.id === 'D01' ? inputContract : row.id === 'D03' ? 'Current candidate package contains the optimized full core with matching bytes, hashes, exports and all six executed runtime capability assertions' :
          row.id === 'D02' ? 'Actual Wasm local deltas and browser untouched-DOM identity, with no full document in typing events' :
            'After warmup and real Chromium collection, destroyed editor/viewer owners, handles, renderers and DOM do not accumulate; handles are freed',
        actual });
    }
    await finish(input, results, evidence);
  } catch (error) {
    if (input) await finish(input, input.requirements.map(row => ({ id: row.id, assertion: row.assertion, status: 'FAIL', expected: 'Complete executed performance evidence', actual: error.message })), evidence);
    else { process.stderr.write(`Performance checker: ${error.message}\n`); process.exitCode = 1; }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main();
