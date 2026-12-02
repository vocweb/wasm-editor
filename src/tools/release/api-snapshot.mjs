import { readFile, realpath } from 'node:fs/promises';
import { resolve } from 'node:path';
import { typescriptDocs } from '../checks/dx.mjs';

try {
  if (process.argv.length !== 2) throw new Error('Usage: node src/tools/release/api-snapshot.mjs');
  const root = await realpath(process.cwd());
  const pkg = JSON.parse(await readFile(resolve(root, 'src/editor/package.json'), 'utf8'));
  const { exports } = await typescriptDocs(root);
  process.stdout.write(`${JSON.stringify({ version: 1, package: { name: pkg.name, version: pkg.version }, exports }, null, 2)}\n`);
} catch (error) { console.error(`API snapshot failed: ${error.message}`); process.exitCode = 1; }
