import { spawnSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const components = ['cargo', 'rustc', 'rust-std', 'clippy', 'rustfmt'];

function validateBaseline(expected) {
  if (!expected || typeof expected !== 'object' || expected.rustToolchain !== 'stable'
    || !['node', 'pnpm', 'rust', 'wasmPack'].every((key) => /^\d+\.\d+\.\d+$/.test(expected[key]))
    || !/^\d+$/.test(expected.wasmOpt) || expected.target !== 'wasm32-unknown-unknown') {
    throw new Error('Invalid environment baseline; explicit stable Rust and pinned versions are required');
  }
}

function check(id, expected, actual, ok, required = true) {
  return { id, required, status: required ? (ok ? 'OK' : 'FAIL') : (ok ? 'available' : 'unavailable'), expected, actual: actual ?? null };
}

function supportsNode(minimum, actual) {
  if (typeof actual !== 'string' || !/^\d+\.\d+\.\d+$/.test(actual)) return false;
  const baseline = minimum.split('.').map(Number);
  const version = actual.split('.').map(Number);
  for (let index = 0; index < baseline.length; index += 1) {
    if (version[index] !== baseline[index]) return version[index] > baseline[index];
  }
  return true;
}

// @param {object} expected 固定値 @param {object} observed 実測値 @returns {object} 別の Rust を防ぐ判定。例: validateRustIdentity(expected, observed)
// @param {object} expected Giá trị cố định @param {object} observed Giá trị thực đo @returns {object} Kết quả ngăn Rust sai phiên bản. Ví dụ: validateRustIdentity(expected, observed)
export function validateRustIdentity(expected, observed) {
  validateBaseline(expected);
  const release = observed.rust?.match(/^release: (\S+)$/m)?.[1];
  const headline = observed.rust?.match(/^rustc (\S+)(?:\s|$)/)?.[1];
  const host = observed.rust?.match(/^host: (\S+)$/m)?.[1];
  const cargo = observed.cargo?.match(/^cargo (\S+)(?:\s|$)/)?.[1];
  const checks = [
    check('rust', expected.rust, release ?? observed.rust, release === expected.rust && headline === expected.rust && Boolean(host)),
    check('cargo', expected.rust, cargo ?? observed.cargo, cargo === expected.rust),
  ];
  return { ok: checks.every((item) => item.status === 'OK'), checks };
}

// @param {object} expected 固定値 @param {object} observed 実測値 @returns {object} 未導入を成功としない判定。例: validateEnvironment(expected, observed)
// @param {object} expected Giá trị cố định @param {object} observed Giá trị thực đo @returns {object} Kết quả không coi công cụ thiếu là đạt. Ví dụ: validateEnvironment(expected, observed)
export function validateEnvironment(expected, observed) {
  const identity = validateRustIdentity(expected, observed);
  const host = observed.rust?.match(/^host: (\S+)$/m)?.[1];
  const installed = new Set((observed.components ?? '').split(/\r?\n/).map((line) => line.trim()));
  const targets = new Set((observed.targets ?? '').split(/\r?\n/).map((line) => line.trim()));
  const checks = [
    check('node', `>=${expected.node}`, observed.node, supportsNode(expected.node, observed.node)),
    check('pnpm', expected.pnpm, observed.pnpm, observed.pnpm === expected.pnpm),
    ...identity.checks,
    check('sysroot', 'existing absolute directory', observed.sysroot, typeof observed.sysroot === 'string' && isAbsolute(observed.sysroot)),
    check('target', expected.target, observed.targets, targets.has(expected.target)),
    ...components.map((name) => check(`component:${name}`, `${name}-${host ?? 'unknown-host'}`, observed.components, Boolean(host) && installed.has(`${name}-${host}`))),
    check('wasmPack', expected.wasmPack, observed.wasmPack, observed.wasmPack?.match(/^wasm-pack (\S+)(?:\s|$)/)?.[1] === expected.wasmPack),
    check('wasmOpt', expected.wasmOpt, observed.wasmOpt, observed.wasmOpt?.match(/^wasm-opt version (\d+)(?:\s|$)/)?.[1] === expected.wasmOpt),
    ...['fuzz', 'coverage', 'nightly'].map((name) => check(name, 'optional; never installed by preflight', observed[name], Boolean(observed[name]), false)),
  ];
  return { version: 1, ok: checks.every((item) => !item.required || item.status === 'OK'), checks };
}

function observe(command, args, env) {
  const result = spawnSync(command, args, { cwd: root, env, encoding: 'utf8', shell: false, timeout: 10000, maxBuffer: 1024 * 1024 });
  return result.error || result.status !== 0 ? null : result.stdout.trim();
}

function main() {
  try {
    if (process.argv.length !== 2) throw new Error('Usage: node src/tools/preflight.mjs');
    const baseline = JSON.parse(readFileSync(new URL('../tests/test-environment.json', import.meta.url), 'utf8'));
    if (baseline.version !== 1) throw new Error('Unsupported environment baseline version');
    validateBaseline(baseline.expected);
    const expected = baseline.expected;
    const env = { ...process.env, RUSTUP_TOOLCHAIN: expected.rustToolchain, RUSTUP_AUTO_INSTALL: '0' };
    const rustup = (args) => observe('rustup', ['run', expected.rustToolchain, ...args], env);
    const sysroot = rustup(['rustc', '--print', 'sysroot']);
    let verifiedSysroot = null;
    if (sysroot && isAbsolute(sysroot)) {
      try {
        if (statSync(sysroot).isDirectory()) verifiedSysroot = sysroot;
      } catch {
        verifiedSysroot = null;
      }
    }
    const toolchains = observe('rustup', ['toolchain', 'list'], env);
    const observed = {
      node: process.versions.node,
      pnpm: observe('pnpm', ['--version'], env),
      rust: rustup(['rustc', '-vV']),
      cargo: rustup(['cargo', '--version']),
      sysroot: verifiedSysroot,
      targets: observe('rustup', ['target', 'list', '--installed', '--toolchain', expected.rustToolchain], env),
      components: observe('rustup', ['component', 'list', '--installed', '--toolchain', expected.rustToolchain], env),
      wasmPack: observe('wasm-pack', ['--version'], env),
      wasmOpt: observe('wasm-opt', ['--version'], env),
      fuzz: rustup(['cargo', 'fuzz', '--version']),
      coverage: rustup(['cargo', 'llvm-cov', '--version']),
      nightly: toolchains?.split(/\r?\n/).find((line) => /^nightly(?:-|\s|$)/.test(line)) ?? null,
    };
    const report = validateEnvironment(expected, observed);
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    process.exitCode = report.ok ? 0 : 1;
  } catch (error) {
    process.stderr.write(`${JSON.stringify({ version: 1, ok: false, error: error.message })}\n`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) main();
