import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, cp, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { runChecks, collectContext } from '../dod.mjs';

const exec = promisify(execFile);
const context = { commit: 'abc123', sourceDigest: 'a'.repeat(64), environmentDigest: 'b'.repeat(64) };
const fixture = fileURLToPath(new URL('./fixtures/component.mjs', import.meta.url));
const runner = fileURLToPath(new URL('../dod.mjs', import.meta.url));

async function project(t, mode = 'valid') {
  const root = await mkdtemp(join(tmpdir(), 'dod-runner-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'src/tools/checks'), { recursive: true });
  await mkdir(join(root, 'src/tests'), { recursive: true });
  await cp(fixture, join(root, 'src/tools/checks/component.mjs'));
  await writeFile(join(root, 'src/tests/evidence.txt'), 'runner-only evidence');
  await writeFile(join(root, 'src/tests/test-environment.json'), '{"node":24}');
  const row = (id, tool, paths, always = false) => ({ id, requirement: id, source: 'runner fixture', tool,
    assertion: `${id}:verified`, scope: ['pr', 'release'], paths, always, phase: 1, catalog: ['S01'], applicability: 'required' });
  const registry = { version: 1, tools: {
    security: { entry: 'src/tools/checks/component.mjs', args: [mode] },
    behavior: { entry: 'src/tools/checks/component.mjs', args: [mode] },
  }, requirements: [row('SEC-01', 'security', ['src/'], true), row('BEH-01', 'behavior', ['src/core/'])] };
  return { root, registry, context, scope: 'release' };
}

function failed(report, ids = ['SEC-01', 'BEH-01']) {
  assert.equal(report.status, 'FAIL');
  assert.deepEqual(report.results.map(({ id, status }) => [id, status]), ids.map(id => [id, 'FAIL']));
  assert.ok(report.tools.some(tool => tool.status === 'FAIL' && tool.error));
}

test('accepts complete evidence-backed results instead of discarding valid component reports', async t => {
  const input = await project(t);
  const report = await runChecks(input);
  assert.equal(report.status, 'OK');
  assert.deepEqual(report.results.map(({ id, status }) => [id, status]), [['SEC-01', 'OK'], ['BEH-01', 'OK']]);
  assert.equal(report.results[0].evidence[0].path, 'src/tests/evidence.txt');
});

for (const mode of ['fail', 'nonzero', 'skip', 'missing', 'duplicate', 'extra', 'wrongcommit', 'wrongsourcedigest',
  'wrongenvironmentdigest', 'wrongassertion', 'tamperedevidence', 'emptyevidence', 'unknownstatus', 'malformed']) {
  test(`rejects ${mode} instead of allowing a false green requirement`, async t => {
    failed(await runChecks(await project(t, mode)));
  });
}

test('invalidates earlier evidence changed by a later checker instead of retaining stale OK results', async t => {
  const input = await project(t);
  input.registry.tools.behavior.args = ['tamperedevidence'];
  failed(await runChecks(input));
});

test('treats root README changes as documentation rather than global source changes', async t => {
  const report = await runChecks({ ...await project(t), scope: 'pr', changedFiles: ['README.md'] });
  assert.equal(report.status, 'OK');
  assert.deepEqual(report.results.map(row => row.id), ['SEC-01']);
});

test('runs all required rows when a shared source entry point changes', async t => {
  const report = await runChecks({ ...await project(t), scope: 'pr', changedFiles: ['src/index.mjs'] });
  assert.deepEqual(report.results.map(row => row.id), ['SEC-01', 'BEH-01']);
});

test('kills timed-out subprocess trees before returning failure', async t => {
  const input = await project(t, 'timeout');
  failed(await runChecks({ ...input, timeoutMs: 500 }));
  const pid = Number(await readFile(join(input.root, 'src/tests/artifacts/descendant.pid'), 'utf8'));
  await new Promise(resolve => setTimeout(resolve, 40));
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
});

for (const mode of ['overflow', 'stderroverflow']) {
  test(`bounds ${mode} instead of retaining unlimited child output`, async t => {
    failed(await runChecks({ ...await project(t, mode), maxOutputBytes: 1024 }));
  });
}

test('keeps security on doc-only PR changes without running unrelated requirements', async t => {
  const report = await runChecks({ ...await project(t), scope: 'pr', changedFiles: ['docs/guide.md'] });
  assert.equal(report.status, 'OK');
  assert.deepEqual(report.results.map(row => row.id), ['SEC-01']);
});

test('selects every required PR row when changed files are unknown', async t => {
  const report = await runChecks({ ...await project(t), scope: 'pr' });
  assert.deepEqual(report.results.map(row => row.id), ['SEC-01', 'BEH-01']);
});

test('selects broad requirements after shared configuration changes', async t => {
  const report = await runChecks({ ...await project(t), scope: 'pr', changedFiles: ['package.json'] });
  assert.deepEqual(report.results.map(row => row.id), ['SEC-01', 'BEH-01']);
});

test('does not count deferred and excluded requirements as OK', async t => {
  const input = await project(t);
  input.registry.requirements.push({ ...input.registry.requirements[1], id: 'R2', applicability: 'deferred', decision: 'R2' });
  const report = await runChecks(input);
  assert.equal(report.results.length, 2);
  assert.deepEqual(report.decisions.map(row => row.id), ['R2']);
});

test('fails each ID when its future checker has no executable script', async t => {
  const input = await project(t);
  await rm(join(input.root, 'src/tools/checks/component.mjs'));
  failed(await runChecks(input));
});

for (const escape of ['script', 'evidence']) {
  test(`rejects ${escape} symlink escape instead of trusting files outside the root`, async t => {
    const input = await project(t);
    const outside = await mkdtemp(join(tmpdir(), 'dod-outside-'));
    t.after(() => rm(outside, { recursive: true, force: true }));
    const relative = escape === 'script' ? 'src/tools/checks/component.mjs' : 'src/tests/evidence.txt';
    const target = join(outside, 'file');
    await cp(join(input.root, relative), target);
    await rm(join(input.root, relative));
    await symlink(target, join(input.root, relative));
    failed(await runChecks(input));
  });
}

test('rejects unknown scopes and PR registries without required security', async t => {
  const input = await project(t);
  await assert.rejects(runChecks({ ...input, scope: 'nightly' }));
  input.registry.requirements = input.registry.requirements.filter(row => row.tool !== 'security');
  await assert.rejects(runChecks({ ...input, scope: 'pr' }));
});

async function cliProject(t) {
  const input = await project(t);
  await cp(runner, join(input.root, 'src/tools/checks/dod.mjs'));
  await writeFile(join(input.root, 'src/tests/dod-checks.json'), JSON.stringify(input.registry));
  await exec('git', ['init', '--quiet', input.root]);
  await exec('git', ['-C', input.root, '-c', 'user.name=Runner', '-c', 'user.email=runner@example.invalid', 'commit', '--quiet', '--allow-empty', '-m', 'fixture']);
  return input;
}

async function cli(root, args, env = {}) {
  try {
    const result = await exec(process.execPath, ['src/tools/checks/dod.mjs', ...args], {
      cwd: root, env: { ...process.env, DOD_BASE_SHA: '', ...env },
    });
    return { code: 0, report: JSON.parse(result.stdout) };
  } catch (error) {
    return { code: error.code, report: JSON.parse(error.stdout) };
  }
}

test('CLI exits zero and persists its successful structured report', async t => {
  const input = await cliProject(t);
  const result = await cli(input.root, ['--scope=release']);
  assert.equal(result.code, 0);
  assert.equal(result.report.status, 'OK');
  assert.deepEqual(JSON.parse(await readFile(join(input.root, 'src/tests/artifacts/dod-release.json'), 'utf8')), result.report);
});

test('CLI accepts bounded component deadlines and still fails a timed-out checker', async t => {
  const input = await cliProject(t);
  const positive = await cli(input.root, ['--scope=release', '--timeout-ms=300000']);
  assert.equal(positive.code, 0);
  input.registry.tools.security.args = ['timeout'];
  await writeFile(join(input.root, 'src/tests/dod-checks.json'), JSON.stringify(input.registry));
  const negative = await cli(input.root, ['--scope=release', '--timeout-ms=250']);
  assert.equal(negative.code, 1);
  assert.equal(negative.report.tools[0].error, 'timeout');
});

test('CLI exits nonzero and still persists FAIL reports without exposing child stderr', async t => {
  const input = await cliProject(t);
  input.registry.tools.security.args = ['nonzero'];
  await writeFile(join(input.root, 'src/tests/dod-checks.json'), JSON.stringify(input.registry));
  const result = await cli(input.root, ['--scope=release']);
  assert.equal(result.code, 1);
  assert.equal(result.report.status, 'FAIL');
  assert.equal(result.report.results[0].status, 'FAIL');
  assert.ok(!JSON.stringify(result.report).includes('private-child-secret'));
  assert.equal(JSON.parse(await readFile(join(input.root, 'src/tests/artifacts/dod-release.json'), 'utf8')).status, 'FAIL');
});

for (const args of [[], ['--scope=unknown'], ['--scope=pr', '--report=../escape.json'],
  ...['0', '-1', 'NaN', '600001'].map(value => ['--scope=release', `--timeout-ms=${value}`]),
  ['--scope=release', '--timeout-ms=1000', '--timeout-ms=2000']]) {
  test(`CLI rejects invalid invocation ${JSON.stringify(args)} with structured failure`, async t => {
    const input = await cliProject(t);
    const result = await cli(input.root, args);
    assert.equal(result.code, 1);
    assert.equal(result.report.status, 'FAIL');
    assert.ok(result.report.errors.length > 0);
  });
}

test('context detects dirty source and environment baseline changes but excludes report artifacts', async t => {
  const input = await cliProject(t);
  const before = await collectContext(input.root);
  await mkdir(join(input.root, 'src/core'), { recursive: true });
  await writeFile(join(input.root, 'src/core/model.rs'), 'pub struct Model;');
  const source = await collectContext(input.root);
  assert.notEqual(source.sourceDigest, before.sourceDigest);
  assert.equal(source.environmentDigest, before.environmentDigest);
  await writeFile(join(input.root, 'src/tests/test-environment.json'), '{"node":25}');
  const environment = await collectContext(input.root);
  assert.notEqual(environment.environmentDigest, source.environmentDigest);
  await mkdir(join(input.root, 'src/tests/artifacts'), { recursive: true });
  await writeFile(join(input.root, 'src/tests/artifacts/report.json'), '{}');
  assert.deepEqual(await collectContext(input.root), environment);
  await writeFile(join(input.root, 'package.json'), '{"private":true}');
  assert.notEqual((await collectContext(input.root)).sourceDigest, environment.sourceDigest);
});

test('accepts foundation catalog and inapplicable decision rows without disguising missing checkers as configuration failures', async t => {
  const input = await project(t);
  input.registry.requirements[0].catalog = [];
  input.registry.requirements[0].phase = 3;
  for (const applicability of ['deferred', 'excluded']) {
    input.registry.requirements.push({ ...input.registry.requirements[1], id: applicability,
      applicability, catalog: [], scope: [], paths: [], decision: 'Not applicable in R1' });
  }
  await rm(join(input.root, 'src/tools/checks/component.mjs'));
  const report = await runChecks(input);
  failed(report);
  assert.deepEqual(report.decisions.map(row => row.applicability), ['deferred', 'excluded']);
  assert.equal(report.errors.length, 0);
});

test('rejects required requirements with empty scope or paths', async t => {
  for (const field of ['scope', 'paths']) {
    const input = await project(t);
    input.registry.requirements[0][field] = [];
    await assert.rejects(runChecks(input));
  }
});

test('CLI maps committed documentation changes from DOD_BASE_SHA while retaining security', async t => {
  const input = await cliProject(t);
  const { stdout } = await exec('git', ['-C', input.root, 'rev-parse', 'HEAD']);
  await writeFile(join(input.root, 'README.md'), 'Documentation only');
  await exec('git', ['-C', input.root, 'add', '--', 'README.md']);
  await exec('git', ['-C', input.root, '-c', 'user.name=Runner', '-c', 'user.email=runner@example.invalid',
    'commit', '--quiet', '-m', 'docs']);
  const result = await cli(input.root, ['--scope=pr'], { DOD_BASE_SHA: stdout.trim() });
  assert.equal(result.code, 0);
  assert.deepEqual(result.report.results.map(row => row.id), ['SEC-01']);
});

for (const base of ['invalid-base', '0'.repeat(40)]) {
  test(`CLI uses broad PR checks for unavailable base ${base}`, async t => {
    const input = await cliProject(t);
    const result = await cli(input.root, ['--scope=pr'], { DOD_BASE_SHA: base });
    assert.equal(result.code, 0);
    assert.deepEqual(result.report.results.map(row => row.id), ['SEC-01', 'BEH-01']);
  });
}

for (const output of ['src/tools/checks/dod.mjs', 'src/tests/test-environment.json', 'package.json', '.git/config']) {
  test(`CLI refuses to overwrite non-artifact file ${output}`, async t => {
    const input = await cliProject(t);
    const before = await readFile(join(input.root, output)).catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    });
    const result = await cli(input.root, ['--scope=release', `--report=${output}`]);
    assert.equal(result.code, 1);
    assert.equal(result.report.status, 'FAIL');
    const after = await readFile(join(input.root, output)).catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    });
    assert.deepEqual(after, before);
  });
}

test('context excludes generated dist/pkg and local environment payloads', async t => {
  const input = await cliProject(t);
  const before = await collectContext(input.root);
  for (const directory of ['src/browser/dist', 'src/wasm/pkg']) {
    await mkdir(join(input.root, directory), { recursive: true });
    await writeFile(join(input.root, directory, 'generated.js'), 'generated output');
  }
  await writeFile(join(input.root, '.env'), 'LOCAL_SECRET=not-source');
  await writeFile(join(input.root, 'src/.env.local'), 'LOCAL_SECRET=not-source');
  assert.deepEqual(await collectContext(input.root), before);
  for (const name of ['pkg', 'dist', 'target']) {
    await mkdir(join(input.root, `src/plugins/${name}/src`), { recursive: true });
    await writeFile(join(input.root, `src/plugins/${name}/src/index.ts`), 'export const content = 1;');
    assert.notEqual((await collectContext(input.root)).sourceDigest, before.sourceDigest);
  }
});

test('CLI invalidates previously OK evidence when a checker modifies source after context collection', async t => {
  const input = await cliProject(t);
  input.registry.tools.behavior.args = ['changesource'];
  await writeFile(join(input.root, 'src/tests/dod-checks.json'), JSON.stringify(input.registry));
  const result = await cli(input.root, ['--scope=release']);
  assert.equal(result.code, 1);
  assert.equal(result.report.status, 'FAIL');
  assert.deepEqual(result.report.results.map(row => row.status), ['FAIL', 'FAIL']);
  assert.ok(result.report.errors.includes('context-changed-during-checks'));
  const persisted = JSON.parse(await readFile(join(input.root, 'src/tests/artifacts/dod-release.json'), 'utf8'));
  assert.deepEqual(persisted.results.map(row => row.status), ['FAIL', 'FAIL']);
});
