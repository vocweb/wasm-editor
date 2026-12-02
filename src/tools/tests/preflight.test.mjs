import assert from 'node:assert/strict';
import test from 'node:test';
import { validateEnvironment, validateRustIdentity } from '../preflight.mjs';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { runChecks } from '../checks/dod.mjs';

const expected = {
  node: '24.13.0', pnpm: '10.28.2', rust: '1.93.1', rustToolchain: 'stable',
  target: 'wasm32-unknown-unknown', wasmPack: '0.14.0', wasmOpt: '133',
};

function observation() {
  return {
    node: '24.13.0', pnpm: '10.28.2',
    rust: 'rustc 1.93.1 (example 2026-02-01)\nbinary: rustc\nhost: aarch64-apple-darwin\nrelease: 1.93.1\nLLVM version: 21.1.8',
    cargo: 'cargo 1.93.1 (example 2026-02-01)',
    sysroot: '/local/toolchains/stable-aarch64-apple-darwin',
    targets: 'aarch64-apple-darwin\nwasm32-unknown-unknown\n',
    components: 'cargo-aarch64-apple-darwin\nclippy-aarch64-apple-darwin\nrust-std-aarch64-apple-darwin\nrust-std-wasm32-unknown-unknown\nrustc-aarch64-apple-darwin\nrustfmt-aarch64-apple-darwin\n',
    wasmPack: 'wasm-pack 0.14.0', wasmOpt: 'wasm-opt version 133 (version_133)',
    fuzz: null, coverage: null, nightly: null,
  };
}

function failures(report) {
  return report.checks.filter((check) => check.required && check.status === 'FAIL').map((check) => check.id);
}

test('accepts observed foundational tools without treating optional tools as required', () => {
  const report = validateEnvironment(expected, observation());
  assert.equal(report.ok, true);
  assert.deepEqual(failures(report), []);
  assert.equal(report.checks.find((check) => check.id === 'fuzz').status, 'unavailable');
});

test('does not require a compression executable for runnable Wasm artifacts', () => {
  for (const brotli of [undefined, null, '', 'brotli 1.1.0']) {
    const report = validateEnvironment(expected, { ...observation(), brotli });
    assert.equal(report.ok, true);
    assert.equal(report.checks.some((check) => check.id === 'brotli'), false);
  }
});

test('rejects a different Rust release behind the stable alias', () => {
  const observed = observation();
  observed.rust = observed.rust.replaceAll('1.93.1', '1.99.1');
  assert.equal(validateRustIdentity(expected, observed).ok, false);
  assert.deepEqual(failures(validateEnvironment(expected, observed)), ['rust']);
});

test('rejects matching release metadata with a conflicting rustc headline', () => {
  const observed = observation();
  observed.rust = observed.rust.replace('rustc 1.93.1', 'rustc 1.99.1');
  assert.equal(validateRustIdentity(expected, observed).ok, false);
});

test('rejects missing cargo and mismatched cargo versions', () => {
  for (const cargo of [null, 'cargo 1.99.1 (example)', 'not cargo']) {
    assert.deepEqual(failures(validateEnvironment(expected, { ...observation(), cargo })), ['cargo']);
  }
});

test('rejects absent targets and similarly named target prefixes', () => {
  for (const targets of [null, 'wasm32-unknown-unknown-extra', 'aarch64-apple-darwin']) {
    assert.deepEqual(failures(validateEnvironment(expected, { ...observation(), targets })), ['target']);
  }
});

test('rejects missing foundational components independently', () => {
  for (const component of ['cargo', 'rustc', 'rust-std', 'clippy', 'rustfmt']) {
    const observed = observation();
    observed.components = observed.components.split('\n').filter((line) => !line.startsWith(`${component}-`)).join('\n');
    assert.equal(validateEnvironment(expected, observed).checks.find((check) => check.id === `component:${component}`).status, 'FAIL');
  }
});

test('rejects absent sysroot and required executable observations', () => {
  for (const id of ['node', 'pnpm', 'sysroot', 'wasmPack', 'wasmOpt']) {
    assert.deepEqual(failures(validateEnvironment(expected, { ...observation(), [id]: null })), [id]);
  }
});

test('accepts the minimum Node version and newer stable releases', () => {
  for (const node of ['24.13.0', '24.13.1', '24.14.0', '24.100.0', '25.0.0', '26.13.0', '30.0.0']) {
    const report = validateEnvironment(expected, { ...observation(), node });
    assert.equal(report.ok, true, node);
    assert.equal(report.checks.find((check) => check.id === 'node').expected, '>=24.13.0');
  }
});

test('rejects older, missing, malformed and prerelease Node versions', () => {
  for (const node of ['22.99.0', '24.12.99', '24.9.0', '24.13.0-rc.1', '26.0.0-nightly', '26', 'v26.13.0', '', null, undefined]) {
    assert.deepEqual(failures(validateEnvironment(expected, { ...observation(), node })), ['node'], String(node));
  }
});

test('rejects unpinned pnpm and Wasm tool versions', () => {
  for (const [id, value] of [['pnpm', '10.29.0'], ['wasmPack', 'wasm-pack 0.15.0'], ['wasmOpt', 'wasm-opt version 134']]) {
    assert.deepEqual(failures(validateEnvironment(expected, { ...observation(), [id]: value })), [id]);
  }
});

test('rejects malformed baseline identities instead of guessing defaults', () => {
  for (const baseline of [null, {}, { ...expected, rustToolchain: 'nightly' }, { ...expected, rust: '' }]) {
    assert.throws(() => validateEnvironment(baseline, observation()), /baseline/);
  }
});

test('does not infer available optional tools from missing observations', () => {
  const report = validateEnvironment(expected, { ...observation(), fuzz: 'cargo-fuzz 0.13.1', coverage: 'cargo-llvm-cov 0.6.0', nightly: 'nightly-aarch64-apple-darwin' });
  for (const id of ['fuzz', 'coverage', 'nightly']) {
    assert.equal(report.checks.find((check) => check.id === id).status, 'available');
  }
});

test('rejects prerelease Rust even if the numeric version matches', () => {
  const observed = observation();
  observed.rust = observed.rust.replaceAll('1.93.1', '1.93.1-nightly');
  assert.equal(validateRustIdentity(expected, observed).ok, false);
});

test('does not count a component installed for another host as usable', () => {
  const observed = observation();
  observed.components = observed.components.replace('clippy-aarch64-apple-darwin', 'clippy-x86_64-unknown-linux-gnu');
  assert.deepEqual(failures(validateEnvironment(expected, observed)), ['component:clippy']);
});

function launcherFixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'wasm-editor-rust-launcher-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'src/tools'), { recursive: true });
  mkdirSync(join(root, 'src/tests'), { recursive: true });
  mkdirSync(join(root, 'bin'));
  for (const name of ['rust.mjs', 'preflight.mjs']) {
    copyFileSync(new URL(`../${name}`, import.meta.url), join(root, 'src/tools', name));
  }
  writeFileSync(join(root, 'src/tests/test-environment.json'), JSON.stringify({ version: 1, expected }));
  const script = (name, content) => writeFileSync(join(root, 'bin', name), `#!${process.execPath}\n${content}\n`, { mode: 0o755 });
  script('rustc', "process.stdout.write('rustc 1.93.1 (fixture)\\nhost: aarch64-apple-darwin\\nrelease: 1.93.1\\n');");
  script('rustdoc', "process.stdout.write('rustdoc 1.93.1 (fixture)\\n');");
  script('cargo', `
    const fs = require('node:fs');
    if (process.argv[2] === '--version') process.stdout.write('cargo 1.93.1 (fixture)\\n');
    else if (process.argv[2] === 'clippy') {
      const { spawnSync } = require('node:child_process');
      const child = spawnSync('cargo-clippy', process.argv.slice(3), { stdio: 'inherit', env: process.env });
      process.exitCode = child.status ?? 1;
    }
    else if (process.argv[2] === 'sleepgroup') {
      const { spawn } = require('node:child_process');
      const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
      fs.writeFileSync(process.env.CAPTURE, JSON.stringify([process.pid, child.pid]));
      setInterval(() => {}, 1000);
    }
    else {
      fs.writeFileSync(process.env.CAPTURE, JSON.stringify({ env: process.env, args: process.argv.slice(2) }));
      process.stderr.write('fixture cargo failure\\n');
      process.exitCode = 7;
    }
  `);
  script('cargo-clippy', "process.stdout.write('managed clippy\\n');");
  script('rustup', `
    const { spawnSync } = require('node:child_process');
    const path = require('node:path');
    const args = process.argv.slice(2);
    const bin = path.dirname(process.argv[1]);
    if (args[0] === 'which' && args[1] === '--toolchain' && args[2] === 'stable') {
      process.stdout.write(path.join(bin, args[3]) + '\\n');
    } else if (args[0] === 'run' && args[1] === 'stable') {
      const child = spawnSync(path.join(bin, args[2]), args.slice(3), { stdio: 'inherit', env: process.env });
      process.exitCode = child.status ?? 1;
    } else process.exitCode = 91;
  `);
  const env = {
    ...process.env, PATH: join(root, 'bin'), CAPTURE: join(root, 'capture.json'),
    RUSTC_WRAPPER: '', RUSTC_WORKSPACE_WRAPPER: '',
    CARGO_BUILD_RUSTC_WRAPPER: '', CARGO_BUILD_RUSTC_WORKSPACE_WRAPPER: '',
  };
  return {
    root,
    run(overrides = {}, args = ['build', '--locked']) {
      return spawnSync(process.execPath, [join(root, 'src/tools/rust.mjs'), ...args], {
        cwd: root, env: { ...env, ...overrides }, encoding: 'utf8', timeout: 10000,
      });
    },
  };
}

test('launcher overrides external compiler paths and preserves Cargo stderr and exit', { skip: process.platform === 'win32' }, (t) => {
  const fixture = launcherFixture(t);
  const result = fixture.run({
    RUSTC: '/unverified/rustc', CARGO_BUILD_RUSTC: '/unverified/other-rustc',
    RUSTDOC: '/unverified/rustdoc', CARGO_BUILD_RUSTDOC: '/unverified/other-rustdoc',
    RUSTUP_TOOLCHAIN: 'nightly',
  });
  assert.equal(result.error, undefined);
  assert.equal(result.status, 7);
  assert.match(result.stderr, /fixture cargo failure/);
  const captured = JSON.parse(readFileSync(join(fixture.root, 'capture.json'), 'utf8'));
  assert.deepEqual(captured.args, ['build', '--locked']);
  assert.equal(captured.env.RUSTUP_TOOLCHAIN, 'stable');
  for (const name of ['RUSTC', 'CARGO_BUILD_RUSTC']) assert.equal(captured.env[name], join(fixture.root, 'bin/rustc'));
  for (const name of ['RUSTDOC', 'CARGO_BUILD_RUSTDOC']) assert.equal(captured.env[name], join(fixture.root, 'bin/rustdoc'));
  for (const name of ['RUSTC_WRAPPER', 'RUSTC_WORKSPACE_WRAPPER', 'CARGO_BUILD_RUSTC_WRAPPER', 'CARGO_BUILD_RUSTC_WORKSPACE_WRAPPER']) {
    assert.equal(captured.env[name], '');
  }
});

test('launcher rejects explicit compiler wrappers before running Cargo', { skip: process.platform === 'win32' }, (t) => {
  const fixture = launcherFixture(t);
  for (const name of ['RUSTC_WRAPPER', 'RUSTC_WORKSPACE_WRAPPER', 'CARGO_BUILD_RUSTC_WRAPPER', 'CARGO_BUILD_RUSTC_WORKSPACE_WRAPPER']) {
    const result = fixture.run({ [name]: '/unverified/wrapper' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Unsupported compiler wrapper/);
    assert.throws(() => readFileSync(join(fixture.root, 'capture.json')), { code: 'ENOENT' });
  }
});

test('launcher refuses mismatched resolved compiler tools without invoking Cargo commands', { skip: process.platform === 'win32' }, (t) => {
  const fixture = launcherFixture(t);
  writeFileSync(join(fixture.root, 'bin/rustdoc'), `#!${process.execPath}\nprocess.stdout.write('rustdoc 1.99.1 (fixture)\\n');\n`, { mode: 0o755 });
  const result = fixture.run();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /rustdoc identity does not match/);
  assert.throws(() => readFileSync(join(fixture.root, 'capture.json')), { code: 'ENOENT' });
});

test('launcher keeps Cargo extensions on the verified toolchain when a foreign Clippy leads PATH', { skip: process.platform === 'win32' }, (t) => {
  const fixture = launcherFixture(t);
  const foreign = join(fixture.root, 'foreign');
  mkdirSync(foreign);
  writeFileSync(join(foreign, 'cargo-clippy'), `#!${process.execPath}\nprocess.stdout.write('foreign clippy\\n');\n`, { mode: 0o755 });
  const result = fixture.run({ PATH: `${foreign}${delimiter}${join(fixture.root, 'bin')}`, CARGO: '/unverified/cargo' }, ['clippy', '--version']);
  assert.equal(result.status, 0);
  assert.equal(result.stdout, 'managed clippy\n');
});

test('DoD timeout terminates nested Cargo and compiler processes instead of leaving a detached group', { skip: process.platform === 'win32' }, async (t) => {
  const fixture = launcherFixture(t);
  const directory = join(fixture.root, 'src/tools/checks');
  mkdirSync(directory);
  const capture = join(fixture.root, 'nested-pids.json');
  const env = { PATH: join(fixture.root, 'bin'), CAPTURE: capture,
    RUSTC_WRAPPER: '', RUSTC_WORKSPACE_WRAPPER: '', CARGO_BUILD_RUSTC_WRAPPER: '', CARGO_BUILD_RUSTC_WORKSPACE_WRAPPER: '' };
  writeFileSync(join(directory, 'nested.mjs'), `
    import { spawn } from 'node:child_process';
    spawn(process.execPath, ['src/tools/rust.mjs', 'sleepgroup'], {
      env: { ...process.env, ...${JSON.stringify(env)} }, stdio: 'ignore',
    });
    setInterval(() => {}, 1000);
  `);
  let pids = [];
  t.after(() => {
    for (const pid of pids) {
      try { process.kill(pid, 'SIGKILL'); } catch (error) { if (error.code !== 'ESRCH') throw error; }
    }
  });
  const report = await runChecks({
    root: fixture.root, scope: 'release', timeoutMs: 2000,
    context: { commit: 'fixture', sourceDigest: 'a'.repeat(64), environmentDigest: 'b'.repeat(64) },
    registry: { version: 1, tools: { security: { entry: 'src/tools/checks/nested.mjs', args: [] } },
      requirements: [{ id: 'SEC', requirement: 'nested process termination', source: 'runner fixture',
        tool: 'security', assertion: 'no-running-descendants', scope: ['pr', 'release'], paths: ['src/'],
        always: true, phase: 1, catalog: [], applicability: 'required' }] },
  });
  pids = JSON.parse(readFileSync(capture, 'utf8'));
  assert.equal(report.status, 'FAIL');
  assert.equal(report.tools[0].error, 'timeout');
  await new Promise(resolve => setTimeout(resolve, 40));
  for (const pid of pids) {
    const observed = spawnSync('ps', ['-p', String(pid), '-o', 'stat='], { encoding: 'utf8' });
    assert.ok(observed.status === 1 || /^\s*Z/.test(observed.stdout), `descendant ${pid} still running`);
  }
});
