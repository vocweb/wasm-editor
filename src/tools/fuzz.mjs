import { spawn, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, writeFileSync, appendFileSync, readdirSync, existsSync, renameSync } from 'node:fs';
import { dirname, delimiter, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { collectContext } from './checks/dod.mjs';
import { validateFuzz } from './checks/tests.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const targets = ['parser_html', 'parser_markdown', 'transaction'];
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
function inspect(command, args, env = process.env) {
  const result = spawnSync(command, args, { cwd: root, encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1024 * 1024, timeout: 30_000, killSignal: 'SIGKILL' });
  if (result.error || result.status !== 0) throw new Error(`${command}: ${result.error?.message ?? result.stderr}`);
  return result.stdout.trim();
}
function treeDigest(directory) {
  const hash = createHash('sha256');
  function visit(path) {
    for (const entry of readdirSync(join(root, path), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const child = `${path}/${entry.name}`;
      if (entry.isDirectory()) visit(child);
      else if (entry.isFile()) hash.update(JSON.stringify([child, sha256(readFileSync(join(root, child)))]));
      else throw new Error(`Unsupported corpus entry: ${child}`);
    }
  }
  visit(directory);
  return hash.digest('hex');
}
function save(path, report) {
  writeFileSync(`${path}.tmp`, `${JSON.stringify(report, null, 2)}\n`);
  renameSync(`${path}.tmp`, path);
}

export function measured(log) {
  const executions = Number([...log.matchAll(/^#(\d+)\s+DONE\b.*$/gm)].at(-1)?.[1] ?? 0);
  const summary = Number(log.match(/^Done (\d+) runs in /m)?.[1] ?? 0);
  const oracle = log.match(/^ORACLE_EXECUTIONS=(\d+) REJECTED_EXECUTIONS=(\d+)\r?$/m);
  return { executions, summary, oracleExecutions: Number(oracle?.[1] ?? 0), rejectedExecutions: oracle ? Number(oracle[2]) : null, expectedErrorExecutions: Number(log.match(/^EXPECTED_ERROR_EXECUTIONS=(\d+)\r?$/m)?.[1] ?? 0), seed: log.match(/^INFO: Seed: (\d+)\r?$/m)?.[1] ?? null };
}
export function completed(record, log, runs) {
  const counts = measured(log);
  return record.exitCode === 0 && record.signal === null && record.error === null && counts.seed !== null &&
    counts.executions === runs && counts.summary === runs && counts.oracleExecutions === runs && counts.rejectedExecutions === 0 && counts.expectedErrorExecutions <= runs &&
    !/(?:ERROR:|SUMMARY:.*Sanitizer|panicked at|^.*libFuzzer: (?:timeout|run interrupted)|^.*(?:AddressSanitizer:DEADLYSIGNAL|deadly signal))/im.test(log);
}

export async function execute(command, env, logPath, deadlineMs, target) {
  writeFileSync(logPath, '');
  const started = Date.now();
  return new Promise(resolveResult => {
    const child = spawn(command[0], command.slice(1), { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
    let error = null;
    let escalation;
    let stopping = false;
    const kill = signal => {
      try {
        if (process.platform === 'win32') child.kill(signal);
        else if (child.pid) process.kill(-child.pid, signal);
      } catch (failure) { if (failure.code !== 'ESRCH') error ??= failure.message; }
    };
    const stop = reason => {
      if (stopping) return;
      stopping = true;
      error ??= reason;
      kill('SIGTERM');
      escalation = setTimeout(() => kill('SIGKILL'), 5000);
    };
    const handlers = new Map(['SIGINT', 'SIGTERM', 'SIGHUP'].map(signal => [signal, () => stop(`Received ${signal}`)]));
    for (const [signal, handler] of handlers) process.on(signal, handler);
    const deadline = setTimeout(() => stop(`Native fuzz deadline exceeded (${deadlineMs} ms)`), deadlineMs);
    let progress = '';
    const output = bytes => {
      try { appendFileSync(logPath, bytes); }
      catch (failure) { stop(`Cannot preserve raw fuzz log: ${failure.message}`); }
      progress += bytes.toString('utf8');
      const lines = progress.split('\n');
      progress = lines.pop();
      for (const line of lines) {
        if (/^(?:ORACLE_PROGRESS |ORACLE_EXECUTIONS=|EXPECTED_ERROR_EXECUTIONS=|#\d+\s+DONE\b|Done \d+ runs in |INFO: Seed: )/.test(line)) console.log(`${target}: ${line}`);
      }
      if (progress.length > 64 * 1024) progress = progress.slice(-64 * 1024);
    };
    child.stdout.on('error', failure => stop(`Cannot read child stdout: ${failure.message}`));
    child.stderr.on('error', failure => stop(`Cannot read child stderr: ${failure.message}`));
    child.stdout.on('data', output);
    child.stderr.on('data', output);
    child.once('error', failure => { error ??= failure.message; });
    child.once('close', (exitCode, signal) => {
      if (stopping) kill('SIGKILL');
      clearTimeout(deadline);
      clearTimeout(escalation);
      for (const [name, handler] of handlers) process.off(name, handler);
      resolveResult({ exitCode, signal, error, elapsedMs: Date.now() - started });
    });
  });
}

async function main() {
  const args = process.argv.slice(2);
  const smoke = args.length === 1 && args[0] === '--smoke';
  const release = args.length === 1 && args[0] === '--release';
  if (!smoke && !release) throw new Error('Usage: node src/tools/fuzz.mjs --smoke|--release');
  const baseline = JSON.parse(readFileSync(join(root, 'src/tests/test-environment.json'), 'utf8'));
  const toolchain = release ? baseline.acceptance.fuzzToolchain : (baseline.acceptance.fuzzToolchain ?? 'nightly-2026-11-29');
  if (!/^nightly-\d{4}-\d{2}-\d{2}$/.test(toolchain ?? '')) throw new Error('Pin acceptance.fuzzToolchain before release fuzzing; no installation attempted.');
  const deadlineMs = Number(process.env.WASM_EDITOR_FUZZ_DEADLINE_MS ?? 43_200_000);
  if (!Number.isSafeInteger(deadlineMs) || deadlineMs <= 0 || deadlineMs > 2_147_483_647) throw new Error('WASM_EDITOR_FUZZ_DEADLINE_MS must be a positive bounded integer.');
  const runs = release ? 1_000_000 : 100;
  const env = { ...process.env, RUSTUP_TOOLCHAIN: toolchain, RUSTUP_AUTO_INSTALL: '0', CARGO_NET_OFFLINE: 'true', WASM_EDITOR_FUZZ_RUNS: String(runs) };
  for (const wrapper of ['RUSTC_WRAPPER', 'RUSTC_WORKSPACE_WRAPPER', 'CARGO_BUILD_RUSTC_WRAPPER', 'CARGO_BUILD_RUSTC_WORKSPACE_WRAPPER']) if (env[wrapper]) throw new Error(`Unsupported compiler wrapper: ${wrapper}`);
  for (const tool of ['rustc', 'rustdoc', 'cargo']) env[tool.toUpperCase()] = inspect('rustup', ['which', '--toolchain', toolchain, tool], env);
  env.PATH = `${dirname(env.RUSTC)}${delimiter}${env.PATH ?? ''}`;
  const compiler = inspect(env.RUSTC, ['--version'], env);
  if (!/^rustc .*nightly/.test(compiler)) throw new Error(`Unexpected nightly compiler: ${compiler}`);
  const cargoFuzz = inspect('cargo-fuzz', ['--version'], env);
  if (cargoFuzz !== 'cargo-fuzz 0.13.2') throw new Error('Expected existing cargo-fuzz 0.13.2; no installation attempted.');
  const context = await collectContext(root);
  const corpusDigest = treeDigest('src/tests/fuzz/corpus');
  const lockSha256 = sha256(readFileSync(join(root, 'src/tests/fuzz/Cargo.lock')));
  const identity = { context, corpusDigest, lockSha256, compiler, toolchain, cargoFuzz, runs, sanitizer: 'address' };
  const artifacts = join(root, 'src/tests/artifacts/fuzz');
  const workspace = join(artifacts, 'runs', sha256(JSON.stringify(identity)));
  mkdirSync(workspace, { recursive: true });
  const reportPath = join(artifacts, release ? 'release.json' : 'smoke.json');
  const previous = existsSync(reportPath) ? JSON.parse(readFileSync(reportPath, 'utf8')) : null;
  const reusable = previous && isDeepStrictEqual(previous.identity, identity);
  const report = { version: 1, releaseCertified: false, ...identity, identity, results: reusable ? previous.results : [], attempts: reusable ? (previous.attempts ?? []) : [] };
  save(reportPath, report);
  for (const target of targets) {
    const maxLength = smoke ? 4096 : target === 'transaction' ? 67108864 : 10485760;
    const prior = report.results.find(row => row.target === target);
    if (release && prior && prior.log?.path?.startsWith('src/tests/artifacts/fuzz/') && !prior.log.path.split(/[\\/]/).includes('..')) {
      const bytes = readFileSync(join(root, prior.log.path));
      if (sha256(bytes) === prior.log.sha256 && validateFuzz(prior, bytes.toString('utf8'), target, toolchain)) {
        console.log(`${target}: reusing ${prior.executions} verified executions for identical candidate`);
        continue;
      }
    }
    const corpus = join(workspace, 'corpus', target);
    if (!existsSync(corpus)) cpSync(join(root, 'src/tests/fuzz/corpus', target), corpus, { recursive: true });
    const crash = join(workspace, 'crashes', target);
    mkdirSync(crash, { recursive: true });
    const logPath = join(workspace, `${target}-${Date.now()}.log`);
    const command = ['cargo-fuzz', 'run', '--release', '--debug-assertions', '--sanitizer', 'address', '--fuzz-dir', 'src/tests/fuzz', '--target-dir', 'target/fuzz', target, corpus, '--', `-runs=${runs}`, `-max_len=${maxLength}`, '-rss_limit_mb=2048', `-artifact_prefix=${crash}/`];
    const corpusBefore = treeDigest(relative(root, corpus));
    console.log(`${target}: starting ${runs} actual oracle executions; max_len=${maxLength}`);
    const result = await execute(command, env, logPath, deadlineMs, target);
    const bytes = readFileSync(logPath);
    const log = bytes.toString('utf8');
    const counts = measured(log);
    const row = { target, toolchain, compiler, cargoFuzz, sanitizer: 'address', command, maxLength, ...result, ...counts,
      corpusBefore, corpusAfter: treeDigest(relative(root, corpus)), log: { path: relative(root, logPath), sha256: sha256(bytes) } };
    row.status = completed(row, log, runs) && (!release || validateFuzz(row, log, target, toolchain)) ? 'OK' : 'FAIL';
    report.attempts.push(row);
    report.results = report.results.filter(row => row.target !== target).concat(row);
    save(reportPath, report);
    console.log(`${target}: ${row.status}; ${row.oracleExecutions} checked oracle executions in ${(row.elapsedMs / 1000).toFixed(3)}s`);
    if (row.status !== 'OK') { process.exitCode = 1; return; }
    if (!isDeepStrictEqual(await collectContext(root), context) || treeDigest('src/tests/fuzz/corpus') !== corpusDigest || sha256(readFileSync(join(root, 'src/tests/fuzz/Cargo.lock'))) !== lockSha256) throw new Error('Candidate changed during fuzz execution; release evidence is invalid.');
  }
  if (!isDeepStrictEqual(await collectContext(root), context)) throw new Error('Candidate changed before fuzz certification.');
  report.releaseCertified = release && report.results.length === targets.length && report.results.every(row => row.status === 'OK');
  save(reportPath, report);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { await main(); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
