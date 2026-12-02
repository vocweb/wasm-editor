import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const root = fileURLToPath(new URL('../../', import.meta.url));
const toolchain = 'nightly-2026-11-29';
const targets = ['parser_html', 'parser_markdown', 'transaction'];
const smoke = process.argv.slice(2);
if (smoke.length !== 1 || smoke[0] !== '--smoke') throw new Error('Usage: node src/tools/fuzz.mjs --smoke. Full release fuzz requires the release verification workflow.');
function inspect(command, args, env = process.env) {
  const result = spawnSync(command, args, { cwd: root, encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1024 * 1024 });
  if (result.error || result.status !== 0) throw new Error(`${command}: ${result.error?.message ?? result.stderr}`);
  return result.stdout.trim();
}
try {
  const env = { ...process.env, RUSTUP_TOOLCHAIN: toolchain, RUSTUP_AUTO_INSTALL: '0', CARGO_NET_OFFLINE: 'true' };
  for (const wrapper of ['RUSTC_WRAPPER', 'RUSTC_WORKSPACE_WRAPPER', 'CARGO_BUILD_RUSTC_WRAPPER', 'CARGO_BUILD_RUSTC_WORKSPACE_WRAPPER']) if (env[wrapper]) throw new Error(`Unsupported compiler wrapper: ${wrapper}`);
  for (const tool of ['rustc', 'rustdoc', 'cargo']) env[tool.toUpperCase()] = inspect('rustup', ['which', '--toolchain', toolchain, tool], env);
  env.PATH = `${dirname(env.RUSTC)}${delimiter}${env.PATH ?? ''}`;
  const compiler = inspect(env.RUSTC, ['--version'], env);
  if (!compiler.startsWith('rustc 1.102.0-nightly ') || !compiler.includes('2026-11-28')) throw new Error(`Unexpected nightly compiler: ${compiler}`);
  if (inspect('cargo-fuzz', ['--version'], env) !== 'cargo-fuzz 0.13.2') throw new Error('Expected existing cargo-fuzz 0.13.2; no installation attempted.');
  const artifacts = join(root, 'src/tests/artifacts/fuzz');
  mkdirSync(artifacts, { recursive: true });
  const results = [];
  for (const target of targets) {
    const corpus = join(artifacts, 'corpus', target);
    cpSync(join(root, 'src/tests/fuzz/corpus', target), corpus, { recursive: true });
    const crash = join(artifacts, target);
    mkdirSync(crash, { recursive: true });
    const args = ['run', '--dev', '--fuzz-dir', 'src/tests/fuzz', '--target-dir', 'target/fuzz', target, corpus, '--', '-runs=100', '-max_len=4096', '-timeout=2', '-rss_limit_mb=512', `-artifact_prefix=${crash}/`];
    const result = spawnSync('cargo-fuzz', args, { cwd: root, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 4 * 1024 * 1024, timeout: 120000 });
    const log = `${result.stdout ?? ''}${result.stderr ?? ''}`;
    writeFileSync(join(artifacts, `${target}.log`), log);
    const executions = Number(log.match(/#(\d+)\s+DONE\b/)?.[1] ?? 0);
    results.push({ target, executions, status: result.status === 0 && executions >= 100 ? 'OK' : 'FAIL', exitCode: result.status, signal: result.signal, error: result.error?.message ?? null });
    console.log(`${target}: ${results.at(-1).status}; ${executions} executions`);
    if (results.at(-1).status !== 'OK') { console.error(log); break; }
  }
  const lock = readFileSync(join(root, 'src/tests/fuzz/Cargo.lock'));
  writeFileSync(join(artifacts, 'smoke.json'), `${JSON.stringify({ version: 1, releaseCertified: false, compiler, toolchain, cargoFuzz: '0.13.2', sanitizer: 'address', maxLength: 4096, runs: 100, lockSha256: createHash('sha256').update(lock).digest('hex'), results }, null, 2)}\n`);
  if (results.length !== targets.length || results.some((result) => result.status !== 'OK')) process.exitCode = 1;
} catch (error) { console.error(error.message); process.exitCode = 1; }
