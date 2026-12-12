import { spawn, execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, readdir, readlink, realpath, stat, lstat, mkdir, writeFile } from 'node:fs/promises';
import { resolve, relative, isAbsolute, dirname, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { platform, arch, release } from 'node:os';
import { promisify, isDeepStrictEqual } from 'node:util';

const exec = promisify(execFile);
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = value => typeof value === 'string' && value.trim().length > 0;
const scopes = ['pr', 'release'];
const baseline = 'src/tests/test-environment.json';
const ignored = new Set(['node_modules', '.git', '.DS_Store']);

function requireValue(condition, code) {
  if (!condition) throw new Error(code);
}

function repoPath(path) {
  return text(path) && !isAbsolute(path) && !path.includes('\\') && !path.includes('\0') &&
    path.split('/').every(part => part !== '..' && part !== '.') && !path.startsWith('/');
}

function inside(root, path) {
  const rel = relative(root, path);
  return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel));
}

async function checkedFile(root, path, sourceOnly = false) {
  requireValue(repoPath(path), 'invalid-file-path');
  const lexical = resolve(root, path);
  const actual = await realpath(lexical);
  requireValue(inside(root, actual), 'file-escapes-root');
  if (sourceOnly) {
    const source = await realpath(resolve(root, 'src'));
    requireValue(source === resolve(root, 'src') && inside(root, source) && inside(source, actual) && path.startsWith('src/'), 'script-outside-src');
  }
  requireValue((await stat(actual)).isFile(), 'not-a-regular-file');
  return actual;
}

function validateContext(context) {
  requireValue(object(context) && text(context.commit) && /^[a-f0-9]{64}$/.test(context.sourceDigest) &&
    /^[a-f0-9]{64}$/.test(context.environmentDigest), 'invalid-context');
}

function validateRegistry(registry) {
  requireValue(object(registry) && registry.version === 1 && object(registry.tools) &&
    Array.isArray(registry.requirements) && registry.requirements.length > 0, 'invalid-registry');
  for (const tool of Object.values(registry.tools)) {
    requireValue(object(tool) && repoPath(tool.entry) && tool.entry.startsWith('src/') &&
      Array.isArray(tool.args) && tool.args.every(arg => typeof arg === 'string'), 'invalid-tool');
  }
  const ids = new Set();
  for (const row of registry.requirements) {
    requireValue(object(row) && text(row.id) && !ids.has(row.id) && text(row.requirement) && text(row.source) &&
      text(row.tool) && text(row.assertion) && Array.isArray(row.scope) &&
      (row.applicability !== 'required' || row.scope.length > 0) &&
      row.scope.every(scope => scopes.includes(scope)) && new Set(row.scope).size === row.scope.length &&
      Array.isArray(row.paths) && (row.applicability !== 'required' || row.paths.length > 0) && row.paths.every(repoPath) &&
      typeof row.always === 'boolean' && Number.isInteger(row.phase) && row.phase > 0 &&
      Array.isArray(row.catalog) &&
      row.catalog.every(text) && ['required', 'deferred', 'excluded'].includes(row.applicability), 'invalid-requirement');
    ids.add(row.id);
    if (row.applicability !== 'required') requireValue(text(row.decision), 'missing-scope-decision');
    if (row.tool === 'security' && row.applicability === 'required') {
      requireValue(row.always && scopes.every(scope => row.scope.includes(scope)), 'security-must-always-run');
    }
  }
}

function broadChange(path) {
  return (!path.includes('/') && !path.endsWith('.md')) || /^src\/[^/]+$/.test(path) ||
    path.startsWith('.github/') || path.startsWith('.cargo/') ||
    path.startsWith('src/tools/') || path.startsWith('src/tests/');
}

function execute(root, entry, args, input, timeoutMs, maxOutputBytes) {
  return new Promise(resolveResult => {
    const child = spawn(process.execPath, [entry, ...args], {
      cwd: root, shell: false, detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, WASM_EDITOR_CHECK_GROUP: '1' },
    });
    let error = null;
    let bytes = 0;
    const output = [];
    const kill = () => {
      try {
        if (process.platform !== 'win32' && child.pid) process.kill(-child.pid, 'SIGKILL');
        else child.kill('SIGKILL');
      } catch (failure) {
        if (failure.code !== 'ESRCH') error ??= 'process-termination-failed';
      }
    };
    const fail = code => {
      error ??= code;
      kill();
    };
    const timer = setTimeout(() => fail('timeout'), timeoutMs);
    const consume = (chunk, stdout) => {
      bytes += chunk.length;
      if (bytes > maxOutputBytes) fail('output-overflow');
      else if (stdout && !error) output.push(chunk);
    };
    child.stdout.on('data', chunk => consume(chunk, true));
    child.stderr.on('data', chunk => consume(chunk, false));
    child.stdout.on('error', () => fail('stdout-error'));
    child.stderr.on('error', () => fail('stderr-error'));
    child.stdin.on('error', () => fail('stdin-error'));
    child.on('error', () => fail('spawn-error'));
    child.on('close', (exitCode, signal) => {
      clearTimeout(timer);
      kill();
      resolveResult({ exitCode, signal, error, output: error ? '' : Buffer.concat(output).toString('utf8') });
    });
    child.stdin.end(JSON.stringify(input));
  });
}

async function validateOutput(root, payload, tool, context, rows) {
  requireValue(object(payload) && payload.version === 1 && payload.tool === tool &&
    isDeepStrictEqual(payload.context, context) && Array.isArray(payload.results), 'invalid-component-report');
  requireValue(payload.results.length === rows.length, 'incomplete-component-results');
  const expected = new Map(rows.map(row => [row.id, row]));
  const seen = new Set();
  for (const result of payload.results) {
    requireValue(object(result) && expected.has(result.id) && !seen.has(result.id), 'unexpected-or-duplicate-result');
    seen.add(result.id);
    requireValue(['OK', 'FAIL'].includes(result.status) && result.assertion === expected.get(result.id).assertion &&
      Object.hasOwn(result, 'expected') && Object.hasOwn(result, 'actual') &&
      Array.isArray(result.evidence) && result.evidence.length > 0, 'invalid-result');
    for (const evidence of result.evidence) {
      requireValue(object(evidence) && repoPath(evidence.path) && /^[a-f0-9]{64}$/.test(evidence.sha256), 'invalid-evidence');
      const file = await checkedFile(root, evidence.path);
      requireValue(digest(await readFile(file)) === evidence.sha256, 'evidence-digest-mismatch');
    }
  }
  const byId = new Map(payload.results.map(result => [result.id, result]));
  return rows.map(row => {
    const { id, status, assertion, expected: wanted, actual, evidence } = byId.get(row.id);
    return { id, status, assertion, expected: wanted, actual,
      evidence: evidence.map(({ path, sha256 }) => ({ path, sha256 })) };
  });
}

// 要件別の偽陽性を防ぐため、引数 {root,registry,context,scope,changedFiles?,timeoutMs?,maxOutputBytes?} を検証し、例 await runChecks(input) は書き込みなしのレポートを返す。
// Để ngăn kết quả đạt giả theo yêu cầu, kiểm tra tham số {root,registry,context,scope,changedFiles?,timeoutMs?,maxOutputBytes?}; ví dụ await runChecks(input) trả báo cáo mà không ghi tệp.
export async function runChecks({ root, registry, context, scope, changedFiles = null, timeoutMs = 30000, maxOutputBytes = 1048576 }) {
  requireValue(scopes.includes(scope), 'invalid-scope');
  validateContext(context);
  validateRegistry(registry);
  requireValue(Number.isSafeInteger(timeoutMs) && timeoutMs > 0 && Number.isSafeInteger(maxOutputBytes) &&
    maxOutputBytes > 0, 'invalid-process-limits');
  requireValue(changedFiles === null || (Array.isArray(changedFiles) && changedFiles.every(repoPath)), 'invalid-changed-files');
  root = await realpath(root);
  const required = registry.requirements.filter(row => row.applicability === 'required' && row.scope.includes(scope));
  if (scope === 'pr') requireValue(required.some(row => row.tool === 'security'), 'missing-required-security');
  const broad = changedFiles === null || changedFiles.some(broadChange);
  const selected = required.filter(row => scope === 'release' || broad || row.always ||
    changedFiles.some(file => row.paths.some(path => path.endsWith('/') ? file.startsWith(path) : file === path)));
  requireValue(selected.length > 0, 'no-required-checks');
  const report = { version: 1, scope, context, status: 'OK', results: [], tools: [],
    decisions: registry.requirements.filter(row => row.applicability !== 'required').map(({ id, applicability, decision }) => ({ id, applicability, decision })),
    errors: [] };
  for (const tool of new Set(selected.map(row => row.tool))) {
    const rows = selected.filter(row => row.tool === tool);
    let exitCode = null;
    let validated;
    let error = null;
    try {
      const definition = Object.hasOwn(registry.tools, tool) ? registry.tools[tool] : null;
      requireValue(definition, 'missing-tool-definition');
      const entry = await checkedFile(root, definition.entry, true);
      const child = await execute(root, entry, definition.args,
        { version: 1, tool, context, requirements: rows, scope }, timeoutMs, maxOutputBytes);
      exitCode = child.exitCode;
      requireValue(!child.error, child.error);
      requireValue(child.exitCode === 0 && child.signal === null, 'component-nonzero-exit');
      let payload;
      try { payload = JSON.parse(child.output); } catch { throw new Error('invalid-component-json'); }
      validated = await validateOutput(root, payload, tool, context, rows);
      if (validated.some(result => result.status === 'FAIL')) error = 'component-requirement-failed';
    } catch (failure) {
      const safeCodes = new Set(['missing-tool-definition', 'invalid-file-path', 'file-escapes-root', 'script-outside-src',
        'not-a-regular-file', 'timeout', 'output-overflow', 'spawn-error', 'stdin-error', 'stdout-error', 'stderr-error',
        'process-termination-failed', 'component-nonzero-exit', 'invalid-component-json', 'invalid-component-report',
        'incomplete-component-results', 'unexpected-or-duplicate-result', 'invalid-result', 'invalid-evidence', 'evidence-digest-mismatch']);
      error = safeCodes.has(failure.message) ? failure.message : 'component-unavailable';
    }
    if (!validated) validated = rows.map(row => ({ id: row.id, status: 'FAIL', assertion: row.assertion,
      expected: 'valid evidence-backed component result', actual: { error }, evidence: [] }));
    report.results.push(...validated);
    report.tools.push({ tool, status: error ? 'FAIL' : 'OK', exitCode, ...(error ? { error } : {}) });
  }
  for (const result of report.results) {
    try {
      for (const evidence of result.evidence) {
        const file = await checkedFile(root, evidence.path);
        requireValue(digest(await readFile(file)) === evidence.sha256, 'evidence-digest-mismatch');
      }
    } catch {
      result.status = 'FAIL';
      result.actual = { error: 'evidence-changed-before-report' };
      const tool = report.tools.find(item => item.tool === selected.find(row => row.id === result.id).tool);
      tool.status = 'FAIL';
      tool.error = 'evidence-changed-before-report';
    }
  }
  const byId = new Map(report.results.map(result => [result.id, result]));
  report.results = selected.map(row => byId.get(row.id));
  if (report.tools.some(tool => tool.status === 'FAIL')) report.status = 'FAIL';
  return report;
}

// 古い証拠の再利用を防ぐため root の Git、ソース、実行環境を結合し、例 await collectContext(root) は {commit,sourceDigest,environmentDigest} を返す。
// Để tránh tái sử dụng bằng chứng cũ, kết hợp Git, nguồn và môi trường tại root; ví dụ await collectContext(root) trả {commit,sourceDigest,environmentDigest}.
export async function collectContext(root) {
  root = await realpath(root);
  const { stdout } = await exec('git', ['-C', root, 'rev-parse', '--verify', 'HEAD'], { timeout: 5000, maxBuffer: 4096 });
  const commit = stdout.trim();
  requireValue(/^[a-f0-9]{40,64}$/.test(commit), 'invalid-git-identity');
  const hash = createHash('sha256');
  async function walk(path) {
    const name = path.split('/').at(-1);
    if (path === 'src/tests/artifacts' || path === 'src/wasm/pkg' || path === 'src/tests/fuzz/target' ||
      /^src\/(?:browser|editor|plugins\/[^/]+|adapters\/[^/]+|examples\/[^/]+)\/dist$/.test(path) ||
      ignored.has(name) || name === '.env' || name.startsWith('.env.')) return;
    const full = resolve(root, path);
    const info = await lstat(full);
    if (info.isSymbolicLink()) {
      const actual = await realpath(full);
      requireValue(inside(root, actual), 'source-symlink-escapes-root');
      requireValue((await stat(actual)).isFile(), 'source-directory-symlink');
      hash.update(JSON.stringify([path, await readlink(full), digest(await readFile(actual))]));
    } else if (info.isDirectory()) {
      const entries = await readdir(full);
      for (const entry of entries.sort()) await walk(`${path}/${entry}`);
    } else {
      requireValue(info.isFile(), 'unsupported-source-file');
      hash.update(JSON.stringify([path, info.mode & 0o111, digest(await readFile(full))]));
    }
  }
  const entries = await readdir(root, { withFileTypes: true });
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name === 'src' || entry.name === '.github' || entry.name === '.cargo' ||
      (!entry.isDirectory() && !entry.name.endsWith('.md') && entry.name !== '.git')) await walk(entry.name);
  }
  const baselineFile = await checkedFile(root, baseline);
  const environmentDigest = digest(JSON.stringify({ node: process.version, platform: platform(), arch: arch(),
    os: release(), baseline: digest(await readFile(baselineFile)) }));
  return { commit, sourceDigest: hash.digest('hex'), environmentDigest };
}

function reportPath(path) {
  return repoPath(path) && path.startsWith('src/tests/artifacts/') && !path.endsWith('/');
}

async function saveReport(root, path, report) {
  requireValue(reportPath(path), 'invalid-report-path');
  const destination = resolve(root, path);
  requireValue(inside(root, destination), 'report-escapes-root');
  let parent = dirname(destination);
  while (true) {
    try {
      requireValue(inside(root, await realpath(parent)), 'report-parent-escapes-root');
      break;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      const next = dirname(parent);
      requireValue(next !== parent, 'invalid-report-parent');
      parent = next;
    }
  }
  await mkdir(dirname(destination), { recursive: true });
  requireValue(inside(resolve(root, 'src/tests/artifacts'), await realpath(dirname(destination))), 'report-parent-escapes-artifacts');
  try {
    requireValue(!(await lstat(destination)).isSymbolicLink(), 'report-is-symlink');
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  await writeFile(destination, `${JSON.stringify(report, null, 2)}\n`, { flag: 'w' });
}

async function main() {
  let scope;
  let output;
  let timeoutMs = 30000;
  let root;
  let context = null;
  let report;
  try {
    root = await realpath(process.cwd());
    const seen = new Set();
    for (const arg of process.argv.slice(2)) {
      const match = /^--(scope|report|timeout-ms)=(.+)$/.exec(arg);
      requireValue(match && !seen.has(match[1]), 'invalid-cli-arguments');
      seen.add(match[1]);
      if (match[1] === 'scope') scope = match[2];
      else if (match[1] === 'report') output = match[2];
      else {
        requireValue(/^\d+$/.test(match[2]), 'invalid-process-limits');
        timeoutMs = Number(match[2]);
        requireValue(Number.isSafeInteger(timeoutMs) && timeoutMs > 0 && timeoutMs <= 600000, 'invalid-process-limits');
      }
    }
    requireValue(scopes.includes(scope), 'invalid-scope');
    output ??= `src/tests/artifacts/dod-${scope}.json`;
    requireValue(reportPath(output), 'invalid-report-path');
    const registryFile = await checkedFile(root, 'src/tests/dod-checks.json', true);
    const registry = JSON.parse(await readFile(registryFile, 'utf8'));
    context = await collectContext(root);
    let changedFiles = null;
    const base = process.env.DOD_BASE_SHA;
    if (scope === 'pr' && typeof base === 'string' && /^[a-f0-9]{40}$/i.test(base)) {
      try {
        const { stdout } = await exec('git', ['-C', root, 'diff', '--name-only', '-z', `${base}...HEAD`, '--'], {
          timeout: 5000, maxBuffer: 16 * 1024 * 1024,
        });
        requireValue(stdout === '' || stdout.endsWith('\0'), 'invalid-git-diff');
        const paths = stdout === '' ? [] : stdout.slice(0, -1).split('\0');
        requireValue(paths.every(repoPath), 'invalid-git-diff-paths');
        changedFiles = paths;
      } catch {
        changedFiles = null;
      }
    }
    report = await runChecks({ root, registry, context, scope, changedFiles, timeoutMs });
    let contextUnchanged = false;
    try {
      contextUnchanged = isDeepStrictEqual(context, await collectContext(root));
    } catch {
      contextUnchanged = false;
    }
    if (!contextUnchanged) {
      report.status = 'FAIL';
      report.errors.push('context-changed-during-checks');
      for (const result of report.results) {
        result.status = 'FAIL';
        result.actual = { error: 'context-changed-during-checks' };
      }
      for (const tool of report.tools) {
        tool.status = 'FAIL';
        tool.error = 'context-changed-during-checks';
      }
    }
  } catch {
    report = { version: 1, scope: scope ?? null, context, status: 'FAIL', results: [], tools: [], decisions: [], errors: ['runner-configuration-error'] };
  }
  if (root && output) {
    try { await saveReport(root, output, report); }
    catch {
      report.status = 'FAIL';
      report.errors.push('report-write-failed');
    }
  }
  process.stdout.write(`${JSON.stringify(report)}\n`);
  process.exitCode = report.status === 'OK' ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main();
}
