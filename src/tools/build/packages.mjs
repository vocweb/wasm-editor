import { build } from 'vite';
import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { basename, dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectContext } from '../checks/dod.mjs';
import { isDeepStrictEqual } from 'node:util';
import { toolbarLayoutProfile } from './toolbar-layout-profile.mjs';
import { validateContentGraph } from '../checks/dx.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const destination = join(root, 'src/editor/dist');
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const wasm = join(root, 'src/wasm/pkg');
const stylesheetAssets = {
  name: 'wasme-stylesheet-urls',
  enforce: 'pre',
  async load(id) {
    if (!id.endsWith('.css?url')) return;
    const source = await readFile(id.slice(0, -4), 'utf8');
    const fileName = basename(id.slice(0, -4));
    const externalUrl = [...source.matchAll(/url\s*\(([^)]*)\)/gi)].some(([, value]) => !/^['"]?data:/i.test(value.trim()));
    if (!fileName.startsWith('wasme-') || /@import\b/i.test(source) || externalUrl) throw new Error(`Stylesheet must be self-contained and namespaced: ${id}`);
    const reference = this.emitFile({ type: 'asset', fileName, source });
    return `export default import.meta.ROLLUP_FILE_URL_${reference};`;
  },
};
const modulePath = id => {
  // URL module の query ではなく実ファイルを記録し、license/hash 検証で CSS を追跡できるようにする。
  // Ghi file thật thay query của module URL để inventory giấy phép/hash theo dõi được CSS.
  const source = id.endsWith('.css?url') ? id.slice(0, -4) : id;
  return source.startsWith(root) ? relative(root, source) : source;
};
try {
  if (process.argv.length !== 2) throw new Error('build:packages does not accept arguments');
  const layoutProfile = await toolbarLayoutProfile(root);
  const context = await collectContext(root);
  const report = JSON.parse(await readFile(join(root, 'src/tests/artifacts/wasm/bundle.json'), 'utf8'));
  if (!isDeepStrictEqual(report.context, context)) throw new Error('Wasm source or environment changed. Run build:wasm first.');
  for (const [file, expected] of [['wasm_editor_bg.wasm', report.sha256], ['wasm_editor.js', report.glueSha256]]) {
    if (typeof expected !== 'string' || sha256(await readFile(join(wasm, file))) !== expected) throw new Error(`Optimized artifact mismatch: ${file}. Run build:wasm first.`);
  }
  const bundled = await build({ configFile: false, root, base: './', logLevel: 'warn', plugins: [layoutProfile, stylesheetAssets, { name: 'external-wasm-glue', enforce: 'pre', resolveId(id) { if (id.endsWith('/wasm_editor.js')) return { id: './wasm/wasm_editor.js', external: true }; } }], build: {
    outDir: destination, emptyOutDir: true, target: 'es2022', sourcemap: true, assetsInlineLimit: 0,
    lib: { entry: { editor: join(root, 'src/editor/src/index.ts'), view: join(root, 'src/editor/src/view.ts'), content: join(root, 'src/editor/src/content.ts') }, formats: ['es'], fileName: (_format, entry) => `${entry}.js`, cssFileName: 'wasme-editor' },
  } });
  const outputs = Array.isArray(bundled) ? bundled : [bundled];
  const modules = [...new Set(outputs.flatMap(output => output.output.filter(chunk => chunk.type === 'chunk').flatMap(chunk => Object.keys(chunk.modules).map(modulePath))))].sort();
  const chunks = outputs.flatMap(output => output.output.filter(chunk => chunk.type === 'chunk')).map(chunk => ({ file: chunk.fileName, entry: chunk.isEntry, imports: [...chunk.imports, ...chunk.dynamicImports], modules: [...new Set(Object.keys(chunk.modules).map(modulePath))] }));
  const reachable = new Set();
  const visitChunk = file => { if (reachable.has(file)) return; reachable.add(file); const chunk = chunks.find(chunk => chunk.file === file); if (!chunk) throw new Error(`Unresolved content import: ${file}`); for (const dependency of chunk.imports) visitChunk(dependency); };
  visitChunk('content.js');
  const contentModules = chunks.filter(chunk => reachable.has(chunk.file)).flatMap(chunk => chunk.modules);
  if (!validateContentGraph(chunks)) throw new Error('Content entry imports editor or Wasm');
  const declarations = spawnSync('pnpm', ['exec', 'tsc', '-p', 'src/tools/config/declarations.json'], { cwd: root, stdio: 'inherit' });
  if (declarations.error || declarations.status !== 0) throw new Error('Declaration emit failed');
  const copy = async (source, target) => { await mkdir(dirname(target), { recursive: true }); await copyFile(source, target); };
  for (const file of ['wasm_editor.js', 'wasm_editor.d.ts', 'wasm_editor_bg.wasm', 'wasm_editor_bg.wasm.d.ts']) await copy(join(wasm, file), join(destination, 'wasm', file));
  await copy(join(wasm, 'wasm_editor.d.ts'), join(destination, 'types/wasm/pkg/wasm_editor.d.ts'));
  await copy(join(root, 'src/browser/src/css.d.ts'), join(destination, 'types/browser/src/css.d.ts'));
  await copy(join(root, 'LICENSE'), join(destination, 'LICENSE'));
  const iconPackage = join(root, 'node_modules/@fortawesome/free-solid-svg-icons');
  const iconMetadata = JSON.parse(await readFile(join(iconPackage, 'package.json'), 'utf8'));
  const iconNotice = `\n## ${iconMetadata.name} ${iconMetadata.version}: Font Awesome Free, unmodified SVG icons by Fonticons, Inc.\nhttps://fontawesome.com - Icons: CC BY 4.0; code: MIT.\n\n${await readFile(join(iconPackage, 'LICENSE.txt'), 'utf8')}\n`;
  await writeFile(join(destination, 'THIRD-PARTY-NOTICES.txt'), `${await readFile(join(wasm, 'THIRD-PARTY-NOTICES.txt'), 'utf8')}${iconNotice}`);
  const graphBytes = await readFile(join(root, 'src/tests/artifacts/wasm/feature-graph.json'));
  if (sha256(graphBytes) !== report.featureGraphSha256) throw new Error('Wasm dependency graph mismatch');
  const graph = JSON.parse(graphBytes);
  const copySources = async (source, target) => {
    for (const item of await readdir(source, { withFileTypes: true })) {
      if (['node_modules', '.git', 'target'].includes(item.name)) continue;
      const from = join(source, item.name), to = join(target, item.name);
      if (item.isDirectory()) await copySources(from, to);
      else if (item.isFile()) await copy(from, to);
      else throw new Error(`Unsupported source entry: ${from}`);
    }
  };
  const sourceNotices = [];
  for (const dependency of report.dependencies.filter(item => /MPL/.test(item.license))) {
    const original = graph.packages.find(item => item.name === dependency.name && item.version === dependency.version && item.source === dependency.source);
    if (!original?.manifest_path) throw new Error(`Missing corresponding source: ${dependency.name}`);
    const name = `${dependency.name.replaceAll('/', '_')}-${dependency.version}`;
    await copySources(dirname(original.manifest_path), join(destination, 'sources', name));
    sourceNotices.push(`Nguồn tương ứng MPL được cung cấp trong gói tại dist/sources/${name}/.`);
  }
  if (sourceNotices.length) await writeFile(join(destination, 'THIRD-PARTY-NOTICES.txt'), `${await readFile(join(destination, 'THIRD-PARTY-NOTICES.txt'), 'utf8')}\n${sourceNotices.join('\n')}\n`);
  const files = [];
  const visit = async directory => {
    for (const item of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, item.name);
      if (item.isDirectory()) await visit(path);
      else if (item.isFile()) {
        if (path.startsWith(join(destination, 'types')) && path.endsWith('.d.ts')) {
          let content = await readFile(path, 'utf8');
          content = content.replace(/((?:from\s*|import\s*\(\s*|import\s*)['"])(\.[^'"]+)(['"])/g, (whole, before, specifier, after) => /\.[a-z0-9]+$/i.test(specifier) ? whole : `${before}${specifier}.js${after}`);
          if (['types/editor/src/index.d.ts', 'types/editor/src/view.d.ts'].includes(relative(destination, path))) content = `/// <reference path="../../browser/src/css.d.ts" />\n${content}`;
          await writeFile(path, content);
        }
        files.push({ path: relative(root, path), sha256: sha256(await readFile(path)) });
      }
    }
  };
  await visit(destination);
  const manifest = JSON.parse(await readFile(join(root, 'src/editor/package.json'), 'utf8'));
  await writeFile(join(root, 'src/tests/artifacts/package-build.json'), `${JSON.stringify({ version: 1, context, releaseCertified: false, wasmSha256: report.sha256, package: { name: manifest.name, version: manifest.version }, modules, chunks, contentGraph: { chunks: [...reachable].sort(), modules: [...new Set(contentModules)].sort() }, files }, null, 2)}\n`);
  console.log(`Built ${manifest.name}@${manifest.version}: ${files.length} files; Wasm copied without re-optimization; release acceptance remains pending.`);
} catch (error) {
  console.error(`Package build failed: ${error.message}`); process.exitCode = 1;
}
