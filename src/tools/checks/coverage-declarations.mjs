import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, realpath, mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const builtinDerives = new Set(['Clone', 'Copy', 'Debug', 'Default', 'Eq', 'PartialEq', 'Ord', 'PartialOrd', 'Hash']);

function nodes(lines, name) {
  const result = [];
  const opener = new RegExp(`^( *)(?:[A-Za-z_][A-Za-z_0-9]*: )?${name} \\{$`);
  for (let start = 0; start < lines.length; start++) {
    const match = opener.exec(lines[start]);
    if (!match) continue;
    const closing = `${match[1]}},`;
    const end = lines.indexOf(closing, start + 1);
    if (end === -1) throw new Error('incomplete-compiler-ast');
    result.push({ indent: match[1], lines: lines.slice(start, end + 1) });
  }
  return result;
}

export function declarationOnlyAst(ast) {
  if (typeof ast !== 'string' || !ast.startsWith('Crate {\n') || !/^    items: \[/m.test(ast) ||
      /^\s+(?:kind: )?MacCall(?:\s*\{|\()/m.test(ast)) return false;
  const lines = ast.split('\n');
  try {
    for (const item of nodes(lines, 'Item')) {
      const kinds = item.lines.filter(line => line.startsWith(`${item.indent}    kind: `));
      if (kinds.length !== 1) return false;
      const kind = kinds[0].match(/kind: (\w+)\(/)?.[1];
      if (!['Mod', 'Use', 'Struct', 'Enum'].includes(kind)) return false;
      if (kind === 'Mod' && !item.lines.includes(`${item.indent}        Unloaded,`)) return false;
    }
    for (const attribute of nodes(lines, 'AttrItem')) {
      const text = attribute.lines.join('\n');
      const name = text.match(/^\s+ident: (\w+)#\d+,$/m)?.[1];
      if (['allow', 'warn', 'deny', 'forbid'].includes(name)) continue;
      if (name !== 'derive') return false;
      const derives = [...text.matchAll(/kind: Ident\(\n\s+"(\w+)",/g)].map(match => match[1]);
      if (!derives.length || derives.some(name => !builtinDerives.has(name))) return false;
    }
    for (const expression of nodes(lines, 'Expr')) {
      const kind = expression.lines.find(line => line.startsWith(`${expression.indent}    kind: `));
      if (kind !== `${expression.indent}    kind: Lit(` ||
          !expression.lines.includes(`${expression.indent}            kind: Integer,`)) return false;
    }
    return true;
  } catch {
    return false;
  }
}

export async function declarationInventory(root, sources, report) {
  const measured = new Set((report?.data?.[0]?.files ?? []).map(file =>
    file.filename?.replaceAll('\\', '/').match(/(?:^|\/)src\/core\/src\/(.+\.rs)$/)?.[1]).filter(Boolean));
  const missing = sources.filter(source => !measured.has(source));
  if (!missing.length) return [];
  const baseline = JSON.parse(await readFile(resolve(root, 'src/tests/test-environment.json'), 'utf8'));
  const toolchain = baseline.acceptance.fuzzToolchain;
  if (!/^nightly-\d{4}-\d{2}-\d{2}$/.test(toolchain ?? '')) throw new Error('missing-declaration-parser-toolchain');
  const options = { cwd: root, timeout: 10000, maxBuffer: 4 * 1024 * 1024, env: { ...process.env, RUSTUP_AUTO_INSTALL: '0' } };
  const compiler = (await execute('rustup', ['run', toolchain, 'rustc', '--version'], options)).stdout.trim();
  if (!/^rustc .*nightly/.test(compiler)) throw new Error('unexpected-declaration-parser-compiler');
  const records = [];
  for (const file of missing) {
    if (!/^[\w/-]+\.rs$/.test(file) || file.split('/').includes('..')) throw new Error('invalid-coverage-source');
    const path = `src/core/src/${file}`;
    if (await realpath(resolve(root, path)) !== resolve(root, path)) throw new Error('coverage-source-symlink');
    const sourceHash = sha256(await readFile(resolve(root, path)));
    const command = ['rustup', 'run', toolchain, 'rustc', '-Z', 'unpretty=ast-tree', '--edition=2024', '--crate-type', 'lib', path];
    const execution = await execute(command[0], command.slice(1), options);
    if (!declarationOnlyAst(execution.stdout)) throw new Error(`missing-executable-source-coverage:${file}`);
    if (sourceHash !== sha256(await readFile(resolve(root, path)))) throw new Error('coverage-source-changed');
    const artifact = `src/tests/artifacts/coverage-declarations/${file}.ast.txt`;
    await mkdir(dirname(resolve(root, artifact)), { recursive: true });
    await writeFile(resolve(root, artifact), execution.stdout);
    records.push({ file, sha256: sourceHash, kind: 'declaration-only', compiler, command, ast: { path: artifact, sha256: sha256(execution.stdout) } });
  }
  return records;
}
