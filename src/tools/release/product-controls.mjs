import { spawn } from 'node:child_process';
import { constants } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { collectContext } from '../checks/dod.mjs';
import { artifactBytes, digest, mutateControl, productCases, validateProductControl, validateProductControls } from '../checks/tests/release-controls.mjs';
async function isolatedCopy(root, destination) {
  const modules = [];
  const excluded = new Set(['.git', '.omp', '.lavish', '.scratch', '.cache', '.turbo', '.gstack', '.vitest', '.pnpm-store', 'target', 'plans', 'docs']);
  const artifacts = ['core-coverage.json', 'core-coverage-evidence.json', 'package-build.json', 'wasm', 'wasm/bundle.json', 'wasm/feature-graph.json'];
  await cp(root, destination, { recursive: true, verbatimSymlinks: true, preserveTimestamps: true, mode: constants.COPYFILE_FICLONE,
    filter: path => {
      const name = relative(root, path);
      if (name.split('/').includes('node_modules')) { modules.push(name); return false; }
      if (excluded.has(name.split('/')[0])) return false;
      if (name.startsWith('src/tests/artifacts/')) return artifacts.includes(name.slice('src/tests/artifacts/'.length));
      return true;
    } });
  await symlink(await realpath(resolve(root, '.git')), resolve(destination, '.git'));
  for (const name of modules) await symlink(resolve(root, name), resolve(destination, name));
}

async function execute(root, spec, requirement, context) {
  const command = [process.execPath, `src/tools/checks/${spec.tool}.mjs`];
  const execution = await new Promise((resolveResult, reject) => {
    const child = spawn(command[0], command.slice(1), { cwd: root, env: { ...process.env, RUSTUP_AUTO_INSTALL: '0' }, stdio: ['pipe', 'pipe', 'pipe'], detached: true });
    let stdout = '', stderr = '', error = null;
    const stop = reason => { error = reason; try { process.kill(-child.pid, 'SIGKILL'); } catch (failure) { if (failure.code !== 'ESRCH') reject(failure); } };
    const timer = setTimeout(() => stop('timeout'), 15 * 60 * 1000);
    child.stdout.on('data', bytes => { stdout += bytes; if (Buffer.byteLength(stdout) > 32 * 1024 * 1024) stop('output-overflow'); });
    child.stderr.on('data', bytes => { stderr += bytes; if (Buffer.byteLength(stderr) > 32 * 1024 * 1024) stop('output-overflow'); });
    child.on('error', failure => { error = failure.code ?? failure.message; });
    child.stdin.on('error', failure => { error = failure.code ?? failure.message; });
    child.on('close', (exitCode, signal) => { clearTimeout(timer); resolveResult({ command, exitCode, signal, error, stdout, stderr }); });
    child.stdin.end(JSON.stringify({ version: 1, tool: spec.tool, context, requirements: [requirement], scope: 'release' }));
  });
  const evidence = [];
  try {
    const report = JSON.parse(execution.stdout);
    for (const reference of report.results?.[0]?.evidence ?? []) evidence.push({ ...reference, bytes: (await artifactBytes(root, reference)).toString('utf8') });
  } catch (error) {
    return { context, requirement, execution, evidence, evidenceError: error.message };
  }
  if (!isDeepStrictEqual(await collectContext(root), context)) throw new Error('control-changed-source-during-execution');
  return { context, requirement, execution, evidence };
}

export async function productControls(root, selected = productCases.map(spec => spec.tool)) {
  root = await realpath(root);
  if (!selected.length || new Set(selected).size !== selected.length || selected.some(tool => !productCases.some(spec => spec.tool === tool))) throw new Error('invalid-control-selection');
  const context = await collectContext(root);
  const registry = JSON.parse(await readFile(resolve(root, 'src/tests/dod-checks.json'), 'utf8'));
  const output = resolve(root, 'src/tests/artifacts/checker-controls');
  await mkdir(output, { recursive: true });
  const results = [];
  const failures = [];
  for (const spec of productCases.filter(spec => selected.includes(spec.tool))) {
    process.stdout.write(`${spec.tool}: checking isolated positive and real violation\n`);
    const temporary = await realpath(await mkdtemp(resolve(tmpdir(), 'wasme-product-control-')));
    const copy = resolve(temporary, 'candidate');
    try {
      await isolatedCopy(root, copy);
      if (!isDeepStrictEqual(await collectContext(copy), context)) throw new Error('isolated-candidate-context-mismatch');
      const requirement = registry.requirements.find(row => row.id === spec.id && row.tool === spec.tool && row.applicability === 'required');
      if (!requirement) throw new Error('control-requirement-not-required');
      const positive = await execute(copy, spec, requirement, context);
      await writeFile(resolve(output, `${spec.tool}.json`), `${JSON.stringify({ version: 1, context, positive }, null, 2)}\n`);
      const path = resolve(copy, spec.path);
      let before;
      try { before = await readFile(path); } catch (error) { if (error.code !== 'ENOENT' || spec.before !== '') throw error; before = Buffer.alloc(0); }
      const after = mutateControl(spec, before);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, after);
      const negative = await execute(copy, spec, requirement, await collectContext(copy));
      const result = { tool: spec.tool, id: spec.id, positive, negative, mutation: { path: spec.path, beforeSha256: digest(before), afterSha256: digest(after), before: before.toString('base64') } };
      await writeFile(resolve(output, `${spec.tool}.json`), `${JSON.stringify({ version: 1, context, result }, null, 2)}\n`);
      results.push(result);
      if (!validateProductControl(result, spec, context, registry)) failures.push(`product-checker-control-failed:${spec.tool}`);
    } catch (error) {
      failures.push(`${spec.tool}:${error.message}`);
    } finally { await rm(temporary, { recursive: true, force: true }); }
  }
  if (!isDeepStrictEqual(await collectContext(root), context)) throw new Error('parent-candidate-changed-during-controls');
  const report = { version: 1, context, results, failures };
  if (selected.length === productCases.length) {
    await writeFile(resolve(output, 'product.json'), `${JSON.stringify(report, null, 2)}\n`);
    if (!validateProductControls(report, context, registry)) throw new Error('product-checker-controls-failed-see-raw-outcomes');
  } else {
    const stored = [];
    for (const spec of productCases) {
      try {
        const row = JSON.parse(await readFile(resolve(output, `${spec.tool}.json`), 'utf8'));
        if (!isDeepStrictEqual(row.context, context)) continue;
        stored.push(row.result);
      } catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    if (stored.length === productCases.length) {
      const combined = { version: 1, context, results: stored };
      await writeFile(resolve(output, 'product.json'), `${JSON.stringify(combined, null, 2)}\n`);
      if (!validateProductControls(combined, context, registry)) throw new Error('product-checker-controls-failed-see-raw-outcomes');
    }
  }
  if (failures.length) throw new Error(failures.join(';'));
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const selection = process.argv.slice(2);
    const report = await productControls(process.cwd(), selection.length ? selection : undefined);
    for (const row of report.results) process.stdout.write(`${row.tool}: positive exit ${row.positive.execution.exitCode}, negative exit ${row.negative.execution.exitCode}\n`);
  } catch (error) { process.stderr.write(`Product controls: ${error.message}\n`); process.exitCode = 1; }
}
