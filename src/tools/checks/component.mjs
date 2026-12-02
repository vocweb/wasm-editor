import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { readFile, realpath, mkdir, lstat, writeFile, rename, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { collectContext } from './dod.mjs';

const exec = promisify(execFile);
const areas = new Set(['foundation', 'interchange', 'input', 'formatting', 'tables', 'assets-media', 'writing', 'layout', 'host', 'pr', 'release', 'requested']);

// 根拠の範囲を混同しないため、tool と foundationIds を受け、例 await request('security', ['B05']) は検証対象を返す。
// Để không nhầm phạm vi bằng chứng, nhận tool và foundationIds; ví dụ await request('security', ['B05']) trả các yêu cầu cần kiểm.
export async function request(tool, foundationIds, options = {}) {
  if (!/^[a-z]+$/.test(tool)) throw new Error('invalid-tool');
  const root = await realpath(process.cwd());
  let raw = '';
  if (!process.stdin.isTTY) {
    process.stdin.setEncoding('utf8');
    let bytes = 0;
    for await (const chunk of process.stdin) {
      bytes += Buffer.byteLength(chunk);
      if (bytes > 2 * 1024 * 1024) throw new Error('request-too-large');
      raw += chunk;
    }
  }
  let input;
  if (raw.trim()) {
    if (process.argv.length !== 2) throw new Error('ambiguous-request');
    input = JSON.parse(raw);
    if (input.version !== 1 || input.tool !== tool || !['pr', 'release'].includes(input.scope)) throw new Error('invalid-request');
    input = { ...input, root, area: 'requested' };
  } else {
    const args = process.argv.slice(2);
    const selector = options.selector ?? 'area';
    const selections = options.areas ?? { foundation: foundationIds, release: null };
    const name = args.length === 0 ? 'release' : args[0].startsWith(`--${selector}=`) ? args[0].slice(selector.length + 3) : '';
    if (args.length > 1 || !Object.hasOwn(selections, name) || name === 'requested' || !areas.has(name)) throw new Error('invalid-area');
    const area = name;
    const scope = area === 'release' ? 'release' : 'pr';
    const registry = JSON.parse(await readFile(resolve(root, 'src/tests/dod-checks.json'), 'utf8'));
    if (registry.version !== 1) throw new Error('invalid-registry');
    const rows = registry.requirements.filter(row => row.tool === tool && row.applicability === 'required');
    const requirements = selections[area] === null ? rows.filter(row => row.scope.includes(scope)) : selections[area].map(id => {
      const row = rows.find(row => row.id === id);
      if (!row) throw new Error('missing-area-requirement');
      return row;
    });
    input = { version: 1, root, tool, area, scope, context: await collectContext(root), requirements };
  }
  const context = input.context;
  if (!context || typeof context.commit !== 'string' || !/^[a-f0-9]{64}$/.test(context.sourceDigest) || !/^[a-f0-9]{64}$/.test(context.environmentDigest)) throw new Error('invalid-context');
  if (!Array.isArray(input.requirements) || input.requirements.length === 0) throw new Error('empty-requirements');
  const ids = new Set();
  for (const row of input.requirements) {
    if (!row || typeof row.id !== 'string' || ids.has(row.id) || row.tool !== tool || typeof row.assertion !== 'string') throw new Error('invalid-requirement');
    ids.add(row.id);
  }
  return input;
}

// 実行失敗を成功に変えないため、command と args を shell なしで実行し、例 await run('node', ['--version']) は終了状態と出力を返す。
// Để không biến lỗi thực thi thành thành công, chạy command và args không qua shell; ví dụ await run('node', ['--version']) trả trạng thái thoát và output.
export async function run(command, args, options = {}) {
  const invocation = [command, ...args];
  try {
    const pending = exec(command, args, {
      cwd: process.cwd(), shell: false, timeout: options.timeout ?? 30000,
      maxBuffer: options.maxBuffer ?? 1024 * 1024,
      env: { ...process.env, ...options.env, RUSTUP_AUTO_INSTALL: '0' },
    });
    pending.child.stdin.end();
    const result = await pending;
    return { command: invocation, exitCode: 0, signal: null, stdout: result.stdout, stderr: result.stderr, error: null };
  } catch (error) {
    return { command: invocation, exitCode: typeof error.code === 'number' ? error.code : null,
      signal: error.signal ?? null, stdout: error.stdout ?? '', stderr: error.stderr ?? '',
      error: typeof error.code === 'string' ? error.code : error.killed ? 'command-terminated' : null };
  }
}

// 証拠を原本へ上書きしないため、input と results と evidence を専用領域に保存し、例 await finish(input, results, evidence) は報告と終了状態を返す。
// Để không ghi bằng chứng đè lên nguồn, lưu input, results và evidence trong vùng riêng; ví dụ await finish(input, results, evidence) trả báo cáo và đặt trạng thái thoát.
export async function finish(input, results, evidence) {
  if (!areas.has(input.area) || !/^[a-z]+$/.test(input.tool)) throw new Error('invalid-report-identity');
  const root = await realpath(input.root);
  const parent = resolve(root, 'src/tests');
  if (await realpath(parent) !== parent) throw new Error('artifact-parent-is-symlink');
  const artifacts = resolve(parent, 'artifacts');
  try {
    const info = await lstat(artifacts);
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('invalid-artifact-directory');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    await mkdir(artifacts);
  }
  if (await realpath(artifacts) !== artifacts) throw new Error('artifact-directory-is-symlink');
  const ids = new Set(input.requirements.map(row => row.id));
  const byId = new Map();
  for (const result of results) {
    if (!ids.has(result.id) || byId.has(result.id) || !['OK', 'FAIL'].includes(result.status)) throw new Error('invalid-result-set');
    byId.set(result.id, result);
  }
  const normalized = input.requirements.map(row => {
    const result = byId.get(row.id);
    return result && result.assertion === row.assertion ? result : {
      id: row.id, assertion: row.assertion, status: 'FAIL', expected: 'implemented assertion', actual: 'missing-assertion',
    };
  });
  const path = `src/tests/artifacts/${input.tool}-${input.area}.json`;
  const bytes = Buffer.from(`${JSON.stringify({ version: 1, tool: input.tool, area: input.area, context: input.context, results: normalized, evidence }, null, 2)}\n`);
  const temporary = resolve(artifacts, `.${process.pid}-${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, bytes, { flag: 'wx', mode: 0o600 });
    await rename(temporary, resolve(root, path));
  } finally {
    await rm(temporary, { force: true });
  }
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const report = { version: 1, tool: input.tool, context: input.context, area: input.area,
    results: normalized.map(result => ({ ...result, evidence: [{ path, sha256 }] })) };
  process.stdout.write(`${JSON.stringify(report)}\n`);
  process.exitCode = normalized.every(result => result.status === 'OK') ? 0 : 1;
  return report;
}
