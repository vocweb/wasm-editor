import { createHash } from 'node:crypto';
import { readFile, readdir, realpath } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { resolve, relative, isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import { request, run, finish } from './component.mjs';
import { validateTestRun } from './security.mjs';
import { validateProductControls, validateControlSources, validateCIObservation, observeCI } from './tests/release-controls.mjs';
import { declarationInventory } from './coverage-declarations.mjs';

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const successful = result => result?.exitCode === 0 && result.signal === null && result.error === null;
const corpusNames = ['html_regressions_round_trip_through_real_policy', 'markdown_regressions_round_trip_through_real_policy', 'transaction_regressions_keep_atomicity_and_exact_history'];

// 別 candidate の測定を流用しないため、report と context の全識別子を比較する。
// Để không tái sử dụng phép đo từ candidate khác, so sánh mọi định danh trong report và context.
export function currentEvidence(report, context) {
  return report?.version === 1 && isDeepStrictEqual(report.context, context);
}

// 分母から難しいファイルを除外させないため、report と sources の全 Rust ファイルと群別行数を検証する。
// Để không loại tệp khó khỏi mẫu số, kiểm tra toàn bộ tệp Rust và số dòng từng nhóm từ report và sources.
export function validateCoverage(report, sources, declarations = []) {
  if (report?.type !== 'llvm.coverage.json.export' || !Array.isArray(report.data) || report.data.length !== 1 || !sources.length ||
    !Array.isArray(declarations) || new Set(declarations).size !== declarations.length || declarations.some(name => !sources.includes(name))) return false;
  const files = report.data[0].files;
  if (!Array.isArray(files)) return false;
  const selected = new Map();
  for (const file of files) {
    const name = file.filename?.replaceAll('\\', '/').match(/(?:^|\/)src\/core\/src\/(.+\.rs)$/)?.[1];
    if (!name) continue;
    if (selected.has(name)) return false;
    const lines = file.summary?.lines;
    if (!Number.isInteger(lines?.count) || !Number.isInteger(lines?.covered) || lines.count < 0 || lines.covered < 0 || lines.covered > lines.count) return false;
    selected.set(name, lines);
  }
  if (selected.size + declarations.length !== sources.length || declarations.some(name => selected.has(name)) || sources.some(name => !selected.has(name) && !declarations.includes(name))) return false;
  const groups = [sources, sources.filter(name => /^(?:transaction|model|position|text)\.rs$/.test(name)), ['history.rs'], sources.filter(name => /^(?:html|markdown|parser_sink|policy|schema|snapshot|interchange|encoding)\.rs$/.test(name))];
  return groups.every(names => {
    const totals = names.reduce((sum, name) => ({ count: sum.count + (selected.get(name)?.count ?? 0), covered: sum.covered + (selected.get(name)?.covered ?? 0) }), { count: 0, covered: 0 });
    return totals.count > 0 && totals.covered * 100 >= totals.count * 90;
  });
}

// corpus 数を実行数に見せかけないため、record と生 log の完走数と oracle 実行を照合する。
// Để không coi số corpus là số lần chạy, đối chiếu record với lượt hoàn tất và oracle thực thi trong log gốc.
export function validateFuzz(record, log, target, toolchain) {
  const maxLength = target === 'transaction' ? 67108864 : 10485760;
  const done = [...log.matchAll(/^#(\d+)\s+DONE\b.*$/gm)];
  const summary = log.match(/^Done (\d+) runs in /m);
  const seed = log.match(/^INFO: Seed: (\d+)\r?$/m)?.[1];
  const oracle = log.match(/^ORACLE_EXECUTIONS=(\d+) REJECTED_EXECUTIONS=(\d+)\r?$/m);
  const executions = Number(done.at(-1)?.[1]);
  return /^nightly-\d{4}-\d{2}-\d{2}$/.test(toolchain ?? '') && record?.target === target &&
    record.toolchain === toolchain && typeof record.compiler === 'string' && /^rustc .*nightly/.test(record.compiler) &&
    typeof record.cargoFuzz === 'string' && /^cargo-fuzz \d+\.\d+\.\d+$/.test(record.cargoFuzz) &&
    record.sanitizer === 'address' && successful(record) && record.maxLength >= maxLength &&
    record.executions === executions && executions >= 1000000 && Number(summary?.[1]) === executions &&
    seed !== undefined && String(record.seed) === seed && oracle !== null && Number(oracle[1]) === executions && Number(oracle[2]) === 0 &&
    Array.isArray(record.command) && record.command.includes(target) && record.command.includes(`-runs=${executions}`) &&
    record.command.includes(`-max_len=${record.maxLength}`) && !/(?:ERROR:|SUMMARY:.*Sanitizer|panicked at|^.*libFuzzer: (?:timeout|run interrupted)|^.*(?:AddressSanitizer:DEADLYSIGNAL|deadly signal))/im.test(log);
}

// skip や空 engine を成功にしないため、Playwright report と requiredEngines の実際の成功だけを受け付ける。
// Để không coi engine rỗng hoặc bỏ qua là đạt, chỉ nhận thành công thực tế từ Playwright report và requiredEngines.
export function validateEngines(report, requiredEngines) {
  if (!requiredEngines.length || !Array.isArray(report?.suites) || report.errors?.length || report.stats?.unexpected !== 0 || report.stats?.skipped !== 0 || report.stats?.flaky !== 0) return false;
  const tests = [];
  const visit = suites => { for (const suite of suites) { for (const spec of suite.specs ?? []) tests.push(...(spec.tests ?? [])); visit(suite.suites ?? []); } };
  visit(report.suites);
  return tests.length > 0 && tests.every(test => test.expectedStatus === 'passed' && test.status === 'expected' && test.results?.length === 1 && test.results[0].status === 'passed') &&
    requiredEngines.every(engine => tests.some(test => test.projectName === engine));
}

async function checkedBytes(root, reference) {
  if (typeof reference?.path !== 'string' || !reference.path.startsWith('src/tests/artifacts/') || isAbsolute(reference.path) || reference.path.split(/[\\/]/).includes('..') || !/^[a-f0-9]{64}$/.test(reference.sha256)) throw new Error('invalid-evidence-reference');
  const path = resolve(root, reference.path);
  if (await realpath(path) !== path) throw new Error('evidence-symlink');
  const bytes = await readFile(path);
  if (sha256(bytes) !== reference.sha256) throw new Error('evidence-digest-mismatch');
  return bytes;
}
async function corpusDigest(root) {
  const hash = createHash('sha256');
  async function visit(path) {
    for (const entry of (await readdir(resolve(root, path), { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      const child = `${path}/${entry.name}`;
      if (entry.isDirectory()) await visit(child);
      else if (entry.isFile()) hash.update(JSON.stringify([child, sha256(await readFile(resolve(root, child)))]));
      else throw new Error('invalid-corpus-entry');
    }
  }
  await visit('src/tests/fuzz/corpus');
  return hash.digest('hex');
}
async function sourceNames(root, directory = 'src/core/src') {
  const names = [];
  for (const entry of await readdir(resolve(root, directory), { withFileTypes: true })) {
    if (entry.isDirectory()) names.push(...await sourceNames(root, `${directory}/${entry.name}`));
    else if (entry.isFile() && entry.name.endsWith('.rs')) names.push(relative(resolve(root, 'src/core/src'), resolve(root, directory, entry.name)));
    else if (entry.isSymbolicLink()) throw new Error('coverage-source-symlink');
  }
  return names.sort();
}
async function main() {
  let input;
  const evidence = { commands: [], checks: {} };
  try {
    input = await request('tests', [], { selector: 'scope', areas: { pr: null, release: null } });
    const ids = new Set(input.requirements.map(row => row.id));
    const checks = evidence.checks;
    for (const [id, action] of [
      ['T01', async () => {
        const metadata = JSON.parse(await readFile(resolve(input.root, 'src/tests/artifacts/core-coverage-evidence.json'), 'utf8'));
        if (!currentEvidence(metadata, input.context) || !successful(metadata) || !isDeepStrictEqual(metadata.command, ['cargo', 'llvm-cov', '-p', 'wasm-editor-core', '--lib', '--tests', '--json', '--output-path', 'src/tests/artifacts/core-coverage.json', '--fail-under-lines', '90'])) throw new Error('missing-current-unrestricted-llvm-cov-execution');
        const report = JSON.parse(await checkedBytes(input.root, metadata.report));
        const sources = await sourceNames(input.root);
        const declarations = await declarationInventory(input.root, sources, report);
        evidence.coverageDeclarations = declarations;
        if (!validateCoverage(report, sources, declarations.map(row => row.file))) throw new Error('incomplete-core-file-or-required-group-coverage-below-90');
      }],
      ['T02', async () => { await fuzz(['parser_html', 'parser_markdown']); }],
      ['T03', async () => { await fuzz(['transaction']); }],
      ['T04', async () => {
        const corpus = await run(process.execPath, ['src/tools/rust.mjs', 'test', '--manifest-path', 'src/tests/fuzz/Cargo.toml', '--locked', '--offline', '-p', 'wasm-editor-fuzz', '--test', 'corpus', '--', '--color', 'never']);
        evidence.commands.push(corpus);
        if (!validateTestRun(corpus, corpusNames)) throw new Error('deterministic-corpus-assertions-did-not-execute');
        const metadata = JSON.parse(await readFile(resolve(input.root, 'src/tests/artifacts/engine-regression-evidence.json'), 'utf8'));
        if (!currentEvidence(metadata, input.context) || !successful(metadata) || metadata.corpusDigest !== await corpusDigest(input.root) || !isDeepStrictEqual(metadata.command, ['pnpm', 'test:e2e', 'src/tests/e2e', '--reporter=json'])) throw new Error('missing-current-pinned-engine-and-corpus-evidence');
        if (!validateEngines(JSON.parse(await checkedBytes(input.root, metadata.report)), ['chromium', 'firefox', 'webkit'])) throw new Error('missing-successful-engine-regressions-or-skipped-tests');
      }],
      ['T05', async () => {
        const registry = JSON.parse(await readFile(resolve(input.root, 'src/tests/dod-checks.json'), 'utf8'));
        const controls = JSON.parse(await readFile(resolve(input.root, 'src/tests/artifacts/checker-controls/product.json'), 'utf8'));
        if (!validateProductControls(controls, input.context, registry)) throw new Error('missing-current-real-product-checker-positive-and-violation-controls');
        await validateControlSources(controls, input.root);
        evidence.productControls = controls;
        const ci = JSON.parse(await readFile(resolve(input.root, 'src/tests/artifacts/checker-controls/ci.json'), 'utf8'));
        if (!currentEvidence(ci, input.context)) throw new Error('missing-current-ci-enforcement-observation');
        const observation = await observeCI(ci.repository, ci.runId, ci.attempt, process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN);
        evidence.ciObservation = observation;
        if (!validateCIObservation(observation, input.context)) throw new Error('missing-observed-current-ci-missing-skip-timeout-enforcement');
      }],
    ]) {
      if (!ids.has(id)) continue;
      try { await action(); checks[id] = { status: 'OK' }; }
      catch (error) { checks[id] = { status: 'FAIL', reason: error.code === 'ENOENT' ? `missing-evidence:${error.path}` : error.message }; }
    }
    async function fuzz(targets) {
      const baseline = JSON.parse(await readFile(resolve(input.root, 'src/tests/test-environment.json'), 'utf8'));
      const report = JSON.parse(await readFile(resolve(input.root, 'src/tests/artifacts/fuzz/release.json'), 'utf8'));
      if (!currentEvidence(report, input.context) || report.releaseCertified !== true || report.corpusDigest !== await corpusDigest(input.root) || report.lockSha256 !== sha256(await readFile(resolve(input.root, 'src/tests/fuzz/Cargo.lock')))) throw new Error('missing-current-release-fuzz-identity');
      for (const target of targets) {
        const rows = report.results?.filter(row => row.target === target);
        if (rows?.length !== 1 || !validateFuzz(rows[0], (await checkedBytes(input.root, rows[0].log)).toString('utf8'), target, baseline.acceptance.fuzzToolchain)) throw new Error(`insufficient-validated-fuzz-executions:${target}`);
      }
    }
    await finish(input, input.requirements.map(row => ({ id: row.id, assertion: row.assertion, status: checks[row.id]?.status ?? 'FAIL', expected: 'Current candidate-bound measured coverage, executions, corpus, engine and CI evidence', actual: checks[row.id] ?? { reason: 'unmapped-test-requirement' } })), evidence);
  } catch (error) {
    if (input) await finish(input, input.requirements.map(row => ({ id: row.id, assertion: row.assertion, status: 'FAIL', expected: 'Validated current test evidence', actual: error.message })), evidence);
    else { process.stderr.write(`Tests checker: ${error.message}\n`); process.exitCode = 1; }
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main();
