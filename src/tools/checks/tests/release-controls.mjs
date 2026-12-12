import { createHash } from 'node:crypto';
import { readFile, realpath } from 'node:fs/promises';
import { resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

export const productCases = [
  { tool: 'architecture', id: 'A04', path: 'release-control-violation.mjs', before: '', after: 'export const misplacedImplementation = true;\n', source: true },
  { tool: 'security', id: 'B05', path: 'src/core/src/lib.rs', append: '\npub fn release_control_unsafe() -> u8 { let value = 7_u8; unsafe { core::ptr::read(&value) } }\n', source: true },
  { tool: 'behavior', id: 'S33', path: 'src/plugins/writing/src/statistics.ts', before: 'return { words, characters };', after: 'return { words, characters: text.length };', source: true },
  { tool: 'performance', id: 'D03', path: 'src/wasm/pkg/wasm_editor_bg.wasm', corrupt: true, source: false },
  { tool: 'tests', id: 'T01', path: 'src/tests/artifacts/core-coverage.json', coverage: true, source: false },
  { tool: 'dx', id: 'X01', path: 'src/editor/src/index.ts', append: '\nexport function releaseControlUndocumented(value: string): string { return value; }\n', source: true },
];
export const digest = bytes => createHash('sha256').update(bytes).digest('hex');
export const successful = execution => execution?.exitCode === 0 && execution.signal === null && execution.error === null;
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const contextValid = value => /^[a-f0-9]{40,64}$/.test(value?.commit ?? '') && hash(value?.sourceDigest) && hash(value?.environmentDigest);

export function mutateControl(spec, bytes) {
  if (spec.corrupt) {
    if (bytes.length < 8 || !bytes.subarray(0, 4).equals(Buffer.from([0, 97, 115, 109]))) throw new Error('control-requires-real-wasm');
    const changed = Buffer.from(bytes); changed[0] = 1; return changed;
  }
  if (spec.coverage) {
    const report = JSON.parse(bytes);
    if (!report.data?.[0]?.files?.length) throw new Error('control-requires-real-coverage');
    for (const file of report.data[0].files) file.summary.lines.covered = 0;
    return Buffer.from(`${JSON.stringify(report)}\n`);
  }
  const text = bytes.toString('utf8');
  if (spec.append) return Buffer.from(text + spec.append);
  if (spec.before === '') {
    if (bytes.length) throw new Error('control-path-already-exists');
    return Buffer.from(spec.after);
  }
  if (text.split(spec.before).length !== 2) throw new Error('control-source-anchor-not-unique');
  return Buffer.from(text.replace(spec.before, spec.after));
}

function component(run, spec, status) {
  if (!run || run.execution?.signal !== null || run.execution.error !== null || run.execution.exitCode !== (status === 'OK' ? 0 : 1) ||
    !isDeepStrictEqual(run.execution.command, [process.execPath, `src/tools/checks/${spec.tool}.mjs`])) return null;
  let report;
  try { report = JSON.parse(run.execution.stdout); } catch { return null; }
  if (report?.version !== 1 || report.tool !== spec.tool || !isDeepStrictEqual(report.context, run.context) || !Array.isArray(report.results) || report.results.length !== 1) return null;
  const result = report.results[0];
  if (result.id !== spec.id || result.status !== status || result.assertion !== run.requirement?.assertion || run.requirement.id !== spec.id || run.requirement.tool !== spec.tool || !result.evidence?.length) return null;
  if (!Array.isArray(run.evidence) || run.evidence.length !== result.evidence.length) return null;
  for (const reference of result.evidence) {
    const rows = run.evidence.filter(row => typeof row?.bytes === 'string' && row.path === reference.path && row.sha256 === reference.sha256 && digest(row.bytes) === reference.sha256);
    if (rows.length !== 1) return null;
  }
  try {
    const evidence = JSON.parse(run.evidence[0].bytes);
    if (!isDeepStrictEqual(evidence.context, run.context) || evidence.tool !== spec.tool || !isDeepStrictEqual(evidence.results, report.results.map(({ evidence: ignored, ...row }) => row))) return null;
    return { result, evidence: evidence.evidence };
  } catch { return null; }
}

export function validateProductControls(report, context, registry) {
  if (report?.version !== 1 || !contextValid(context) || !isDeepStrictEqual(report.context, context) || !Array.isArray(report.results) || report.results.length !== productCases.length) return false;
  return productCases.every(spec => {
    const rows = report.results.filter(row => row?.tool === spec.tool && row.id === spec.id);
    return rows.length === 1 && validateProductControl(rows[0], spec, context, registry);
  });
}

export function validateProductControl(row, spec, context, registry) {
  try {
    const positive = component(row.positive, spec, 'OK'), negative = component(row.negative, spec, 'FAIL');
    if (!positive || !negative || !isDeepStrictEqual(row.positive.context, context) || !contextValid(row.negative.context) ||
      row.negative.context.commit !== context.commit || row.negative.context.environmentDigest !== context.environmentDigest ||
      (row.negative.context.sourceDigest !== context.sourceDigest) !== spec.source ||
      !isDeepStrictEqual(row.positive.requirement, registry.requirements.find(item => item.id === spec.id)) ||
      !isDeepStrictEqual(row.positive.requirement, row.negative.requirement)) return false;
    try {
      if (row.mutation?.path !== spec.path || !hash(row.mutation.beforeSha256) || !hash(row.mutation.afterSha256) || row.mutation.beforeSha256 === row.mutation.afterSha256 ||
        digest(Buffer.from(row.mutation.before, 'base64')) !== row.mutation.beforeSha256 ||
        digest(mutateControl(spec, Buffer.from(row.mutation.before, 'base64'))) !== row.mutation.afterSha256) return false;
    } catch { return false; }
    if (spec.tool === 'architecture') return negative.result.actual?.some(value => value.includes(spec.path));
    if (spec.tool === 'security') return negative.evidence.commands?.some(command => command.command?.includes('clippy') && command.exitCode > 0 && /usage of an `unsafe` block/i.test(command.stderr) && command.stderr.includes('release_control_unsafe'));
    if (spec.tool === 'behavior') return negative.evidence.commands?.some(command => command.exitCode > 0 && command.stdout.includes('statistics count extended graphemes and wordlike Unicode segments'));
    if (spec.tool === 'performance') return negative.result.actual?.reason?.includes('WebAssembly') === true;
    if (spec.tool === 'tests') return negative.result.actual?.reason === 'evidence-digest-mismatch';
    return negative.evidence.api?.missing?.includes('releaseControlUndocumented') === true;
  } catch { return false; }
}

export async function validateControlSources(report, root) {
  for (const spec of productCases) {
    const row = report.results.find(row => row.tool === spec.tool);
    let bytes;
    try { bytes = await readFile(resolve(root, spec.path)); }
    catch (error) { if (error.code !== 'ENOENT' || spec.before !== '') throw error; bytes = Buffer.alloc(0); }
    if (digest(bytes) !== row?.mutation?.beforeSha256) throw new Error(`control-original-input-changed:${spec.tool}`);
  }
}

export async function artifactBytes(root, reference) {
  if (typeof reference?.path !== 'string' || !reference.path.startsWith('src/tests/artifacts/') || reference.path.includes('\\') || reference.path.split('/').some(part => !part || part === '..' || part === '.') || !hash(reference.sha256)) throw new Error('invalid-control-evidence-reference');
  const path = resolve(root, reference.path);
  if (await realpath(path) !== path) throw new Error('control-evidence-symlink');
  const bytes = await readFile(path);
  if (digest(bytes) !== reference.sha256) throw new Error('control-evidence-digest-mismatch');
  return bytes;
}

export function validateCIObservation(observed, context) {
  const { run, jobs, logs } = observed ?? {};
  if (!contextValid(context) || run?.head_sha !== context.commit || run.path !== '.github/workflows/quality.yml' || !Number.isSafeInteger(run.id) || run.id <= 0 ||
    !Number.isSafeInteger(run.run_attempt) || run.run_attempt < 1 || !/^[A-Za-z0-9][A-Za-z0-9-]*\/(?!\.{1,2}$)[\w.-]+$/.test(run.repository?.full_name ?? '') ||
    !Array.isArray(jobs?.jobs) || jobs.total_count !== jobs.jobs.length) return false;
  const controls = jobs.jobs.filter(job => job.name === 'gate-enforcement-controls');
  if (controls.length !== 1) return false;
  const job = controls[0];
  if (!Number.isSafeInteger(job.id) || job.run_id !== run.id || job.status !== 'completed' || job.conclusion !== 'success' ||
    !job.html_url?.startsWith(`https://github.com/${run.repository.full_name}/actions/runs/${run.id}/`) || typeof logs !== 'string' || !Array.isArray(job.steps)) return false;
  for (const mode of ['missing', 'skip', 'timeout']) {
    const steps = job.steps?.filter(step => step.name === `Reject ${mode}`);
    if (steps?.length !== 1 || steps[0].status !== 'completed' || !['success', 'failure'].includes(steps[0].conclusion) || !Number.isInteger(steps[0].number)) return false;
    const markers = [...logs.matchAll(/DOD_CI_CONTROL=(\{[^\r\n]+\})/g)].flatMap(match => { try { return [JSON.parse(match[1])]; } catch { return []; } }).filter(row => row.mode === mode);
    if (markers.length !== 1) return false;
    const marker = markers[0];
    if (marker.context?.commit !== context.commit || marker.context.sourceDigest !== context.sourceDigest || !contextValid(marker.context) || marker.exitCode !== 1 ||
      marker.command !== 'runChecks' || marker.timeoutMs !== (mode === 'timeout' ? 500 : 5000) || !isDeepStrictEqual(marker.report?.context, marker.context) ||
      marker.report?.status !== 'FAIL' || marker.report.results?.length !== 1 || marker.report.results[0].status !== 'FAIL' || marker.report.results[0].id !== 'CI01' ||
      marker.report.tools?.length !== 1 || marker.report.tools[0].error !== ({ missing: 'incomplete-component-results', skip: 'invalid-result', timeout: 'timeout' })[mode]) return false;
  }
  const assertions = job.steps.filter(step => step.name === 'Assert rejected gate outcomes');
  return assertions.length === 1 && assertions[0].conclusion === 'success' && assertions[0].status === 'completed' &&
    /DOD_CI_OUTCOMES=failure,failure,failure(?:\r?\n|$)/.test(logs);
}

export async function observeCI(repository, runId, attempt, token) {
  if (!/^[A-Za-z0-9][A-Za-z0-9-]*\/(?!\.{1,2}$)[\w.-]+$/.test(repository) || !/^\d+$/.test(String(runId)) || Number(runId) < 1 || !/^\d+$/.test(String(attempt)) || Number(attempt) < 1 || !token) throw new Error('missing-authenticated-ci-identity');
  const get = async (path, json = true) => {
    const response = await fetch(`https://api.github.com/repos/${repository}/actions/${path}`, {
      headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': '2022-11-28' }, signal: AbortSignal.timeout(30000),
    });
    if (!response.ok) throw new Error(`ci-observation-http-${response.status}`);
    return json ? response.json() : response.text();
  };
  const run = await get(`runs/${runId}/attempts/${attempt}`);
  const jobs = await get(`runs/${runId}/attempts/${attempt}/jobs?per_page=100`);
  if (run.repository?.full_name !== repository || run.id !== Number(runId) || run.run_attempt !== Number(attempt)) throw new Error('ci-run-identity-mismatch');
  const control = jobs.jobs?.filter(job => job.name === 'gate-enforcement-controls');
  if (control?.length !== 1) throw new Error('missing-ci-prerequisite-job');
  const logs = await get(`jobs/${control[0].id}/logs`, false);
  return { run, jobs, logs };
}
