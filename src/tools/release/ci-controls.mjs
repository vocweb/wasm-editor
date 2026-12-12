import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { collectContext, runChecks } from '../checks/dod.mjs';
import { observeCI, validateCIObservation } from '../checks/tests/release-controls.mjs';

export async function probe(root, mode) {
  if (!['missing', 'skip', 'timeout'].includes(mode)) throw new Error('invalid-ci-probe');
  const context = await collectContext(root);
  const baseline = JSON.parse(await readFile(resolve(root, 'src/tests/test-environment.json'), 'utf8'));
  if (process.versions.node !== baseline.expected.node) throw new Error('ci-controls-require-exact-pinned-node');
  const temporary = await mkdtemp(resolve(tmpdir(), 'wasme-ci-control-'));
  try {
    await mkdir(resolve(temporary, 'src/tools/checks'), { recursive: true });
    await mkdir(resolve(temporary, 'src/tests'), { recursive: true });
    await cp(resolve(root, 'src/tools/checks/tests/fixtures/component.mjs'), resolve(temporary, 'src/tools/checks/component.mjs'));
    await writeFile(resolve(temporary, 'src/tests/evidence.txt'), 'CI gate protocol control, not product acceptance\n');
    const requirement = { id: 'CI01', requirement: 'Gate rejects incomplete execution', source: 'CI enforcement control', tool: 'security', assertion: 'ci-enforcement', scope: ['pr', 'release'], paths: ['src/'], always: true, phase: 11, catalog: [], applicability: 'required' };
    const registry = { version: 1, tools: { security: { entry: 'src/tools/checks/component.mjs', args: [mode] } }, requirements: [requirement] };
    const report = await runChecks({ root: temporary, registry, context, scope: 'release', timeoutMs: mode === 'timeout' ? 500 : 5000 });
    return { context, mode, command: 'runChecks', timeoutMs: mode === 'timeout' ? 500 : 5000, exitCode: report.status === 'OK' ? 0 : 1, report };
  } finally { await rm(temporary, { recursive: true, force: true }); }
}

async function main() {
  const root = process.cwd(), [action, ...args] = process.argv.slice(2);
  if (action === 'probe' && args.length === 1) {
    const record = await probe(root, args[0]);
    process.stdout.write(`DOD_CI_CONTROL=${JSON.stringify(record)}\n`);
    process.exitCode = record.exitCode;
  } else if (action === 'assert' && args.length === 3) {
    if (args.some(outcome => outcome !== 'failure')) throw new Error('ci-gate-did-not-reject-every-negative-control');
    process.stdout.write(`DOD_CI_OUTCOMES=${args.join(',')}\n`);
  } else if (action === 'observe' && args.length === 3) {
    const [repository, runId, attempt] = args;
    const context = await collectContext(root);
    const observation = await observeCI(repository, runId, attempt, process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN);
    if (!validateCIObservation(observation, context)) throw new Error('ci-observation-not-current-or-enforcement-failed');
    const directory = resolve(root, 'src/tests/artifacts/checker-controls');
    await mkdir(directory, { recursive: true });
    await writeFile(resolve(directory, 'ci.json'), `${JSON.stringify({ version: 1, context, repository, runId, attempt, observation }, null, 2)}\n`);
    process.stdout.write(`Observed CI run ${observation.run.id}, attempt ${observation.run.run_attempt}, job ${observation.jobs.jobs.find(job => job.name === 'gate-enforcement-controls').id}\n`);
  } else throw new Error('Usage: ci-controls.mjs probe missing|skip|timeout; assert <three outcomes>; observe <owner/repo> <run-id> <attempt>');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => { process.stderr.write(`CI controls: ${error.message}\n`); process.exitCode = 1; });
}
