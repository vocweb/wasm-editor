import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';

try {
  let stdin = '';
  for await (const chunk of process.stdin) stdin += chunk;
  const input = JSON.parse(stdin);
  const mode = process.argv[2];
  if (mode === 'timeout') {
    const descendant = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
    await mkdir('src/tests/artifacts', { recursive: true });
    await writeFile('src/tests/artifacts/descendant.pid', String(descendant.pid));
    setInterval(() => {}, 1000);
  } else if (mode === 'overflow' || mode === 'stderroverflow') {
    (mode === 'overflow' ? process.stdout : process.stderr).write('x'.repeat(65536));
  } else if (mode === 'malformed') {
    process.stdout.write('{');
  } else {
    const bytes = await readFile('src/tests/evidence.txt');
    const evidence = [{ path: 'src/tests/evidence.txt', sha256: createHash('sha256').update(bytes).digest('hex') }];
    const report = { version: 1, tool: input.tool, context: { ...input.context }, results: input.requirements.map(row => ({
      id: row.id, status: 'OK', assertion: row.assertion, expected: true, actual: true, evidence,
    })) };
    if (mode === 'fail') report.results[0].status = 'FAIL';
    if (mode === 'skip') report.results[0].status = 'SKIP';
    if (mode === 'unknownstatus') report.results[0].status = 'MAYBE';
    if (mode === 'missing') report.results = [];
    if (mode === 'duplicate') report.results.push(report.results[0]);
    if (mode === 'extra') report.results.push({ ...report.results[0], id: 'UNREQUESTED' });
    if (mode === 'wrongassertion') report.results[0].assertion = 'unrelated';
    if (mode === 'wrongcommit') report.context.commit = 'different';
    if (mode === 'wrongsourcedigest') report.context.sourceDigest = 'c'.repeat(64);
    if (mode === 'wrongenvironmentdigest') report.context.environmentDigest = 'd'.repeat(64);
    if (mode === 'tamperedevidence') await writeFile('src/tests/evidence.txt', Buffer.concat([bytes, Buffer.from('altered after hashing')]));
    if (mode === 'emptyevidence') report.results[0].evidence = [];
    if (mode === 'changesource') await writeFile('src/tests/mutated-source.mjs', 'export const changed = true;\n');
    process.stdout.write(JSON.stringify(report));
    if (mode === 'nonzero') {
      process.stderr.write('private-child-secret');
      process.exitCode = 2;
    }
  }
} catch {
  process.exitCode = 1;
}
