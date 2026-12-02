import { spawn, spawnSync } from 'node:child_process';
import { accessSync, constants, readFileSync, realpathSync, statSync } from 'node:fs';
import { delimiter, dirname, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateRustIdentity } from './preflight.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));

function main() {
  try {
    const args = process.argv.slice(2);
    if (args.length === 0) throw new Error('Usage: node src/tools/rust.mjs <cargo-args>');
    const baseline = JSON.parse(readFileSync(new URL('../tests/test-environment.json', import.meta.url), 'utf8'));
    if (baseline.version !== 1) throw new Error('Unsupported environment baseline version');
    const expected = baseline.expected;
    validateRustIdentity(expected, {});
    const wrappers = ['RUSTC_WRAPPER', 'RUSTC_WORKSPACE_WRAPPER', 'CARGO_BUILD_RUSTC_WRAPPER', 'CARGO_BUILD_RUSTC_WORKSPACE_WRAPPER'];
    for (const name of wrappers) {
      if (process.env[name]) throw new Error(`Unsupported compiler wrapper: ${name}; verified Rust execution requires no wrappers`);
    }
    const env = {
      ...process.env, RUSTUP_TOOLCHAIN: expected.rustToolchain, RUSTUP_AUTO_INSTALL: '0',
      ...Object.fromEntries(wrappers.map((name) => [name, ''])),
    };
    const inspect = (command, args) => {
      const result = spawnSync(command, args, {
        cwd: root, env, shell: false, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'],
        timeout: 10000, maxBuffer: 1024 * 1024,
      });
      if (result.error) throw result.error;
      if (result.signal) throw new Error(`Rust identity inspection terminated by ${result.signal}`);
      if (result.status !== 0) throw new Error(`Rust identity inspection failed with exit ${result.status}`);
      return result.stdout.trim();
    };
    const run = (args) => inspect('rustup', ['run', expected.rustToolchain, ...args]);
    const compilerPaths = {};
    for (const name of ['cargo', 'rustc', 'rustdoc']) {
      const path = inspect('rustup', ['which', '--toolchain', expected.rustToolchain, name]);
      if (!isAbsolute(path)) throw new Error(`Invalid installed ${name} path`);
      const resolved = realpathSync(path);
      if (!statSync(resolved).isFile()) throw new Error(`Installed ${name} is not a regular file`);
      accessSync(resolved, constants.X_OK);
      compilerPaths[name] = resolved;
    }
    // Cargo の拡張コマンドも同じ配布物に揃えるため、検証済み bin を PATH の先頭に置く。
    // Để cả lệnh mở rộng của Cargo dùng cùng bộ công cụ, đặt bin đã xác minh lên đầu PATH.
    env.PATH = `${dirname(compilerPaths.rustc)}${delimiter}${env.PATH ?? ''}`;
    env.CARGO = compilerPaths.cargo;
    const cargo = run(['cargo', '--version']);
    const identity = validateRustIdentity(expected, {
      rust: run(['rustc', '-vV']), cargo,
    });
    if (!identity.ok) throw new Error(`Rust identity mismatch: ${JSON.stringify(identity.checks.filter((check) => check.status !== 'OK'))}`);
    const directIdentity = validateRustIdentity(expected, {
      rust: inspect(compilerPaths.rustc, ['-vV']), cargo,
    });
    if (!directIdentity.ok) throw new Error('Resolved Rust compiler identity does not match the baseline');
    if (inspect(compilerPaths.rustdoc, ['--version']).match(/^rustdoc (\S+)(?:\s|$)/)?.[1] !== expected.rust) {
      throw new Error('Resolved rustdoc identity does not match the baseline');
    }
    Object.assign(env, {
      RUSTC: compilerPaths.rustc, CARGO_BUILD_RUSTC: compilerPaths.rustc,
      RUSTDOC: compilerPaths.rustdoc, CARGO_BUILD_RUSTDOC: compilerPaths.rustdoc,
    });
    // 親の検証器が全子孫を停止できるよう、管理中のプロセス群から離脱しない。
    // Để checker cha dừng được mọi tiến trình con, không tách khỏi nhóm đang được quản lý.
    const ownGroup = process.platform !== 'win32' && process.env.WASM_EDITOR_CHECK_GROUP !== '1';
    const child = spawn('rustup', ['run', expected.rustToolchain, 'cargo', ...args], {
      cwd: process.cwd(), env, shell: false, stdio: 'inherit', detached: ownGroup,
    });
    const handlers = new Map();
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
      const handler = () => {
        if (!child.pid) return;
        try {
          if (ownGroup) process.kill(-child.pid, signal);
          else child.kill(signal);
        } catch (error) {
          if (error.code !== 'ESRCH') process.stderr.write(`Cannot forward ${signal}: ${error.message}\n`);
        }
      };
      handlers.set(signal, handler);
      process.on(signal, handler);
    }
    child.once('error', (error) => {
      process.stderr.write(`Cannot launch verified Cargo: ${error.message}\n`);
      process.exitCode = 1;
    });
    child.once('close', (code, signal) => {
      for (const [name, handler] of handlers) process.removeListener(name, handler);
      if (signal) process.kill(process.pid, signal);
      else process.exitCode = code ?? 1;
    });
  } catch (error) {
    process.stderr.write(`Rust launcher: ${error.message}\n`);
    process.exitCode = 1;
  }
}

main();
