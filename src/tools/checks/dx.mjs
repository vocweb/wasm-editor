import { createHash } from 'node:crypto';
import { readFile, readdir, realpath } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { dirname, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { request, run, finish } from './component.mjs';
import { currentEvidence, validateEngines } from './tests.mjs';

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const successful = result => result?.exitCode === 0 && result.signal === null && result.error === null;
const requiredFiles = ['src/editor/dist/editor.js', 'src/editor/dist/view.js', 'src/editor/dist/content.js', 'src/editor/dist/wasme-editor.css', 'src/editor/dist/wasme-style.css', 'src/editor/dist/wasme-layout.css', 'src/editor/dist/wasme-asset-manager.css', 'src/editor/dist/wasm/wasm_editor_bg.wasm', 'src/editor/dist/wasm/wasm_editor.js', 'src/editor/dist/LICENSE', 'src/editor/dist/THIRD-PARTY-NOTICES.txt'];

// 空の manifest や export 欠落を成功にしないため、manifest と pkg の公開配布契約を照合する。
// Để không coi manifest rỗng hoặc thiếu export là đạt, đối chiếu hợp đồng phân phối công khai từ manifest và pkg.
export function validatePackageManifest(manifest, pkg) {
  if (manifest?.version !== 1 || manifest.package?.name !== '@wasm-editor/editor' || manifest.package.version !== pkg?.version || pkg.name !== manifest.package.name || pkg.type !== 'module' || !Array.isArray(manifest.files)) return false;
  const files = new Set();
  for (const file of manifest.files) {
    if (typeof file.path !== 'string' || !/^src\/editor\/dist\/[^\\]+$/.test(file.path) || file.path.split('/').some(part => part === '..' || part === '.' || part === '') || !/^[a-f0-9]{64}$/.test(file.sha256) || files.has(file.path)) return false;
    files.add(file.path);
  }
  const exports = pkg.exports;
  return requiredFiles.every(path => files.has(path)) &&
    exports?.['.']?.import === './dist/editor.js' && exports?.['./view']?.import === './dist/view.js' && exports?.['./content']?.import === './dist/content.js' &&
    exports?.['./wasme-editor.css'] === './dist/wasme-editor.css' && !Object.hasOwn(exports, './style.css') && !Object.hasOwn(exports, './editor.css') &&
    exports?.['./wasme-style.css'] === './dist/wasme-style.css' && exports?.['./wasm/wasm_editor_bg.wasm'] === './dist/wasm/wasm_editor_bg.wasm' &&
    ['.', './view', './content'].every(key => typeof exports[key].types === 'string' && exports[key].types.endsWith('.d.ts') && files.has(`src/editor/${exports[key].types.replace(/^\.\//, '')}`));
}

// entry から到達する chunk だけを辿り、editor の存在を全体 inventory と混同しない。
// Chỉ duyệt chunk reachable từ entry để không nhầm editor trong inventory chung với dependency CMS.
export function validateContentGraph(chunks) {
  if (!Array.isArray(chunks)) return false;
  const visited = new Set();
  const visit = file => {
    if (visited.has(file)) return true;
    visited.add(file);
    const chunk = chunks.find(chunk => chunk.file === file);
    return chunk && Array.isArray(chunk.modules) && Array.isArray(chunk.imports) &&
      !chunk.modules.some(id => /(?:^|\/)wasm\/|browser\/src\/(?:editor|content-view)\.ts|browser\/src\/view\/|editor\/src\/(?:index|view)\.ts/.test(id)) && chunk.imports.every(visit);
  };
  return Boolean(visit('content.js'));
}

// フレームワーク名だけの申告を証明にしないため、report と context に実行・tarball・assertion の一致を要求する。
// Để không coi tên framework tự khai là bằng chứng, yêu cầu report và context khớp lần chạy, tarball và assertion.
export function validateConsumers(report, context, tarballSha256, buildSha256) {
  const required = ['mount', 'edit', 'export', 'destroy', 'base-path', 'wasm-mime', 'csp', 'initialization-error', 'multiple-instances'];
  if (!currentEvidence(report, context) || report.tarballSha256 !== tarballSha256 || report.buildSha256 !== buildSha256 || !Array.isArray(report.results) || report.results.length !== 4) return false;
  const valid = ['html', 'php', 'react', 'vue'].every(name => {
    const rows = report.results.filter(row => row.consumer === name);
    if (rows.length !== 1 || !successful(rows[0]) || !Array.isArray(rows[0].command) || rows[0].command.length === 0 || rows[0].installedFromTarball !== true || !Array.isArray(rows[0].assertions)) return false;
    const assertions = rows[0].assertions;
    return new Set(assertions.map(row => row.name)).size === assertions.length &&
      assertions.every(row => required.includes(row.name) && row.status === 'OK' && row.expected !== undefined && isDeepStrictEqual(row.expected, row.actual)) &&
      ['mount', 'edit', 'export'].every(name => assertions.some(row => row.name === name));
  });
  return valid && required.every(name => report.results.some(result => result.assertions.some(row => row.name === name)));
}

function namedRuntimePassed(report, names) {
  if (!validateEngines(report, ['chromium'])) return false;
  const specs = [];
  const visit = suites => { for (const suite of suites) { specs.push(...(suite.specs ?? [])); visit(suite.suites ?? []); } };
  visit(report.suites);
  return names.every(name => specs.some(spec => spec.title === name && spec.tests?.some(test => test.projectName === 'chromium')));
}

// SPDX 名だけで notices の欠落を隠さないため、bundle と graph の全到達依存を照合する。
// Để tên SPDX không che thiếu notices, đối chiếu mọi phụ thuộc có thể đi tới từ bundle và graph.
export function validateLicenses(bundle, graph, notices) {
  if (!Array.isArray(bundle?.dependencies) || !Array.isArray(graph?.packages) || !Array.isArray(graph?.resolve?.nodes) || !notices?.trim()) return false;
  const entry = graph.packages.find(pkg => pkg.name === 'wasm-editor-wasm');
  if (!entry) return false;
  const reached = new Set(), pending = [entry.id];
  while (pending.length) {
    const id = pending.pop();
    if (reached.has(id)) continue;
    reached.add(id);
    const node = graph.resolve.nodes.find(row => row.id === id);
    if (!node || !Array.isArray(node.deps)) return false;
    for (const dependency of node.deps) if (dependency.dep_kinds?.some(kind => kind.kind === null)) pending.push(dependency.pkg);
  }
  return bundle.dependencies.length === reached.size && [...reached].every(id => {
    const pkg = graph.packages.find(row => row.id === id);
    const rows = bundle.dependencies.filter(row => row.name === pkg?.name && row.version === pkg?.version && row.source === pkg?.source);
    if (rows.length !== 1 || !pkg.license || rows[0].license !== pkg.license || !notices.includes(`## ${pkg.name} ${pkg.version}:`)) return false;
    return pkg.source === null || rows[0].licenseFiles?.length > 0 && rows[0].licenseFiles.every(file => typeof file.file === 'string' && /^[a-f0-9]{64}$/.test(file.sha256));
  });
}

const referenceValid = (reference, prefix) => typeof reference?.path === 'string' && reference.path.startsWith(prefix) &&
  !reference.path.includes('\\') && !reference.path.split('/').some(part => part === '..' || part === '.' || part === '') && /^[a-f0-9]{64}$/.test(reference.sha256);
const assertionsPass = (rows, names) => Array.isArray(rows) && rows.length === names.length && names.every(name => {
  const matches = rows.filter(row => row.name === name);
  return matches.length === 1 && matches[0].status === 'OK' && matches[0].expected !== undefined && isDeepStrictEqual(matches[0].expected, matches[0].actual);
});

// ガイドの存在を実行証明にしないため、report と context を公開 API の実際の oracle に結び付ける。
// Để sự tồn tại của hướng dẫn không thành bằng chứng thực thi, ràng buộc report và context với oracle API công khai thực tế.
export function validatePluginGuide(report, context) {
  return currentEvidence(report, context) && successful(report) && Array.isArray(report.command) && report.command.length > 0 &&
    report.publicApiOnly === true && referenceValid(report.guide, 'docs/guides/plugins/') && referenceValid(report.example, 'src/examples/') &&
    referenceValid(report.runtimeReport, 'src/tests/artifacts/') && assertionsPass(report.assertions, ['schema-extension', 'command', 'html-roundtrip', 'destroy']);
}

// compiler の成功だけで空の例を承認しないため、docs と rustdoc と examples の実行結果を合わせる。
// Để không phê duyệt ví dụ rỗng chỉ từ compiler thành công, kết hợp docs với kết quả thực thi rustdoc và examples.
export function validateDocumentationEvidence(docs, rustdoc, examples) {
  return Number.isInteger(docs?.inspected) && docs.inspected > 0 && Array.isArray(docs.missing) && docs.missing.length === 0 &&
    Array.isArray(rustdoc) && rustdoc.length > 0 && rustdoc.every(successful) && successful(examples) &&
    /^test result: ok\. [1-9]\d* passed; 0 failed; 0 ignored; 0 measured; 0 filtered out;/m.test(examples.stdout);
}

// 生成物だけの申告を拒否するため、report と context と入力参照を一緒に検証する。
// Để từ chối việc chỉ tự khai đầu ra sinh tự động, kiểm tra report cùng context và tham chiếu đầu vào.
export function validateReleaseEvidence(report, context) {
  return currentEvidence(report, context) && successful(report) && referenceValid(report.baseline, 'src/') &&
    referenceValid(report.api, 'src/') && referenceValid(report.releaseNotes, 'src/') && referenceValid(report.generator, 'src/tools/release/') &&
    isDeepStrictEqual(report.command, ['node', report.generator.path, report.baseline.path, report.api.path]);
}

function versionParts(version) {
  const match = typeof version === 'string' && version.match(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/);
  if (!match || match[4]?.split('.').some(part => /^\d+$/.test(part) && part.length > 1 && part.startsWith('0'))) return null;
  const core = match.slice(1, 4).map(Number);
  return core.every(Number.isSafeInteger) ? { core, prerelease: match[4]?.split('.') ?? [] } : null;
}

// バージョン文字列だけを承認しないため、baseline と api の公開署名を SemVer と照合する。
// Để không chỉ phê duyệt chuỗi phiên bản, đối chiếu chữ ký công khai trong baseline và api với SemVer.
export function validateCompatibility(baseline, api) {
  if (baseline?.version !== 1 || api?.version !== 1 || baseline.package?.name !== api.package?.name || !Array.isArray(baseline.exports) || !baseline.exports.length || !Array.isArray(api.exports) || !api.exports.length) return false;
  const before = versionParts(baseline.package.version), after = versionParts(api.package.version);
  if (!before || !after) return false;
  let compare = after.core[0] - before.core[0] || after.core[1] - before.core[1] || after.core[2] - before.core[2];
  if (compare === 0 && (before.prerelease.length || after.prerelease.length)) {
    if (!before.prerelease.length) compare = -1;
    else if (!after.prerelease.length) compare = 1;
    else for (let index = 0; index < Math.max(before.prerelease.length, after.prerelease.length); index++) {
      const left = after.prerelease[index], right = before.prerelease[index];
      if (left === right) continue;
      compare = left === undefined ? -1 : right === undefined ? 1 : /^\d+$/.test(left) && /^\d+$/.test(right)
        ? Number(left) - Number(right) : /^\d+$/.test(left) ? -1 : /^\d+$/.test(right) ? 1 : left < right ? -1 : 1;
      break;
    }
  }
  if (compare < 0) return false;
  const entries = rows => new Map(rows.map(row => [row.name, row.signature]));
  for (const rows of [baseline.exports, api.exports]) if (entries(rows).size !== rows.length || rows.some(row => typeof row.name !== 'string' || !row.name || typeof row.signature !== 'string' || !row.signature)) return false;
  const old = entries(baseline.exports), current = entries(api.exports);
  const breaking = [...old].some(([name, signature]) => current.get(name) !== signature);
  const added = [...current.keys()].some(name => !old.has(name));
  if (breaking && before.core[0] > 0 && !before.prerelease.length && after.core[0] <= before.core[0]) return false;
  if ((breaking || added) && compare === 0) return false;
  return !added || before.core[0] === 0 || before.prerelease.length > 0 || after.core[0] > before.core[0] || after.core[1] > before.core[1];
}

// runtime の外部モジュールを黙って除外しないため、modules と records と notices の全件を検証する。
// Để không âm thầm loại module runtime bên ngoài, kiểm tra đầy đủ modules, records và notices.
export function validateRuntimeModules(modules, records, notices) {
  if (!Array.isArray(modules) || !modules.length || new Set(modules).size !== modules.length || !Array.isArray(records) || records.length !== modules.length) return false;
  return modules.every(path => {
    if (typeof path !== 'string' || path.startsWith('/') || path.includes('\\') || path.split('/').some(part => part === '..' || part === '' || part === '.') || path.includes('\0')) return false;
    const matches = records.filter(row => row.path === path);
    if (matches.length !== 1) return false;
    const record = matches[0];
    const workspace = record.workspace === true && (path === 'package.json' || path.startsWith('src/') && !path.startsWith('src/vendor/'));
    if (record.workspace === true && !workspace) return false;
    return /^[a-f0-9]{64}$/.test(record.sha256) && typeof record.package?.name === 'string' && typeof record.package.version === 'string' &&
      typeof record.package.license === 'string' && record.package.license.length > 0 && Array.isArray(record.licenseFiles) && record.licenseFiles.length > 0 &&
      record.licenseFiles.every(file => typeof file.text === 'string' && file.text.trim() && sha256(file.text) === file.sha256 && (workspace || notices.includes(file.text))) &&
      (workspace || notices.includes(`## ${record.package.name} ${record.package.version}:`));
  });
}

async function referencedBytes(root, reference, prefix) {
  if (!referenceValid(reference, prefix)) throw new Error('invalid-evidence-reference');
  const path = resolve(root, reference.path), bytes = await readFile(path);
  if (await realpath(path) !== path || sha256(bytes) !== reference.sha256) throw new Error(`evidence-integrity:${reference.path}`);
  return bytes;
}

async function runtimeRecords(root, modules) {
  if (!Array.isArray(modules) || !modules.length) throw new Error('missing-runtime-module-inventory');
  const records = [], packages = new Map();
  for (const path of modules) {
    if (typeof path !== 'string' || path.startsWith('/') || path.includes('\0') || path.includes('\\') || path.split('/').some(part => part === '..' || part === '.' || part === '')) throw new Error('invalid-runtime-module-path');
    const full = resolve(root, path);
    if (await realpath(full) !== full) throw new Error('runtime-module-symlink');
    let directory = dirname(full), found;
    while (directory === root || directory.startsWith(`${root}/`)) {
      try { found = { directory, package: JSON.parse(await readFile(resolve(directory, 'package.json'), 'utf8')) }; break; }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      if (directory === root) break;
      directory = dirname(directory);
    }
    if (!found) throw new Error(`runtime-module-without-package:${path}`);
    if (!packages.has(found.directory)) {
      const licenseFiles = [];
      for (const name of await readdir(found.directory)) if (/^(?:licen[cs]e|copying|notice)(?:[._-].*)?$/i.test(name)) {
        const bytes = await readFile(resolve(found.directory, name));
        licenseFiles.push({ path: relative(root, resolve(found.directory, name)), sha256: sha256(bytes), text: bytes.toString('utf8') });
      }
      const workspace = found.directory === root || found.directory.startsWith(`${root}/src/`) && !found.directory.startsWith(`${root}/src/vendor/`);
      if (workspace && !licenseFiles.length) {
        const bytes = await readFile(resolve(root, 'LICENSE'));
        licenseFiles.push({ path: 'LICENSE', sha256: sha256(bytes), text: bytes.toString('utf8') });
      }
      packages.set(found.directory, { ...found, workspace, licenseFiles });
    }
    const pkg = packages.get(found.directory);
    records.push({ path, sha256: sha256(await readFile(full)), package: pkg.package, workspace: pkg.workspace && (path === 'package.json' || path.startsWith('src/') && !path.startsWith('src/vendor/')), licenseFiles: pkg.licenseFiles });
  }
  return { records, packages: [...packages.values()] };
}

async function verifyMplSources(root, packages, manifest) {
  for (const pkg of packages) {
    if (!/MPL/.test(pkg.package.license)) continue;
    const prefix = `src/editor/dist/sources/${pkg.package.name.replaceAll('/', '_')}-${pkg.package.version}`;
    async function visit(directory) {
      for (const entry of await readdir(directory, { withFileTypes: true })) {
        if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'target') continue;
        const path = resolve(directory, entry.name);
        if (entry.isDirectory()) await visit(path);
        else if (entry.isFile()) {
          const packed = `${prefix}/${relative(pkg.directory, path)}`;
          const originalHash = sha256(await readFile(path));
          if (!manifest.files.some(file => file.path === packed && file.sha256 === originalHash)) throw new Error(`missing-mpl-corresponding-source:${packed}`);
        } else throw new Error('mpl-source-symlink');
      }
    }
    await visit(pkg.directory);
  }
}

async function packageEvidence(root) {
  const bytes = await readFile(resolve(root, 'src/tests/artifacts/package-build.json'));
  const manifest = JSON.parse(bytes);
  const pkg = JSON.parse(await readFile(resolve(root, 'src/editor/package.json'), 'utf8'));
  if (!validatePackageManifest(manifest, pkg)) throw new Error('incomplete-package-manifest-or-export-map');
  for (const file of manifest.files) {
    const path = resolve(root, file.path);
    if (await realpath(path) !== path || sha256(await readFile(path)) !== file.sha256) throw new Error(`package-file-integrity:${file.path}`);
  }
  const bundle = JSON.parse(await readFile(resolve(root, 'src/tests/artifacts/wasm/bundle.json'), 'utf8'));
  const wasm = manifest.files.find(file => file.path.endsWith('/wasm_editor_bg.wasm'));
  const glue = manifest.files.find(file => file.path.endsWith('/wasm_editor.js'));
  if (wasm.sha256 !== bundle.sha256 || manifest.wasmSha256 !== bundle.sha256 || glue.sha256 !== bundle.glueSha256 || sha256(await readFile(resolve(root, 'Cargo.lock'))) !== bundle.lockSha256) throw new Error('package-does-not-contain-the-optimized-wasm-and-matching-glue');
  return { manifest, pkg, bundle, buildSha256: sha256(bytes) };
}
// 固定した TS 7 の native API を使い、旧 compiler API のために依存を追加しない。
// Dùng native API của TS 7 đã pin để không thêm dependency chỉ nhằm giữ compiler API cũ.
export async function typescriptDocs(root) {
  const ts = await import('typescript/unstable/sync');
  const { SyntaxKind } = await import('typescript/unstable/ast');
  const api = new ts.API({ cwd: root });
  let snapshot;
  try {
    const config = resolve(root, 'src/tools/config/tsconfig.json');
    snapshot = api.updateSnapshot({ openProjects: [config] });
    const project = snapshot.getProject(config);
    if (!project) throw new Error('typescript-config-error');
    const { program, checker } = project;
    if ([...program.getConfigFileParsingDiagnostics(), ...program.getProgramDiagnostics(), ...program.getGlobalDiagnostics(), ...program.getSyntacticDiagnostics(), ...program.getSemanticDiagnostics()].length) throw new Error('public-api-type-errors');
    const entries = ['src/editor/src/index.ts', 'src/editor/src/view.ts', 'src/editor/src/content.ts'].map(path => resolve(root, path));
    const declarationsOf = symbol => symbol.declarations.map(handle => handle.resolve(project)).filter(Boolean);
    const privateMember = node => node.modifiers?.some(modifier => modifier.kind === SyntaxKind.PrivateKeyword || modifier.kind === SyntaxKind.ProtectedKeyword);
    const seen = new Set(), missing = [], exports = [];
    function inspect(symbol, exampleRequired = false) {
      if (symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
      if (seen.has(symbol)) return;
      seen.add(symbol);
      const declarations = declarationsOf(symbol);
      if (!declarations.some(declaration => declaration.getSourceFile().fileName.startsWith(resolve(root, 'src')))) return;
      const tags = symbol.getJsDocTags(checker), docs = symbol.getDocumentationComment(checker);
      const type = checker.getTypeOfSymbolAtLocation(symbol, declarations[0]);
      const signatures = [...checker.getSignaturesOfType(type, ts.SignatureKind.Call), ...checker.getSignaturesOfType(type, ts.SignatureKind.Construct)];
      const requiresExample = exampleRequired || signatures.length > 0;
      if (!docs || requiresExample && !tags.some(tag => tag.name === 'example') || signatures.some(signature => signature.getParameters().some(parameter => !tags.some(tag => tag.name === 'param' && tag.text?.trim().split(/\s+/, 1)[0] === parameter.name)) || !tags.some(tag => tag.name === 'returns' || tag.name === 'return'))) missing.push(symbol.name);
      for (const declaration of declarations) for (const member of declaration.members ?? []) {
        const child = member.name && checker.getSymbolAtLocation(member.name);
        if (child && !privateMember(member)) inspect(child);
      }
    }
    for (const entry of entries) {
      const file = program.getSourceFile(entry);
      const symbol = file && checker.getSymbolAtLocation(file);
      if (!symbol) throw new Error('public-entry-without-module');
      for (const exported of checker.getExportsOfModule(symbol)) {
        inspect(exported, true);
        const resolved = exported.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exported) : exported;
        const declaration = declarationsOf(resolved)[0];
        if (!declaration) throw new Error('public-export-without-declaration');
        const type = resolved.flags & ts.SymbolFlags.Type ? checker.getDeclaredTypeOfSymbol(resolved) : checker.getTypeOfSymbolAtLocation(resolved, declaration);
        const flags = ts.NodeBuilderFlags.NoTruncation | ts.NodeBuilderFlags.InTypeAlias;
        const properties = checker.getPropertiesOfType(type).filter(property => declarationsOf(property).some(node => node.getSourceFile().fileName.startsWith(resolve(root, 'src')) && !privateMember(node))).map(property => {
          const node = property.valueDeclaration?.resolve(project) ?? declarationsOf(property)[0] ?? declaration;
          return [property.name, checker.typeToString(checker.getTypeOfSymbolAtLocation(property, node), node, flags)];
        }).sort((a, b) => a[0].localeCompare(b[0]));
        exports.push({ name: `${entry.endsWith('/view.ts') ? './view' : entry.endsWith('/content.ts') ? './content' : '.'}:${exported.name}`, signature: JSON.stringify([checker.typeToString(type, declaration, flags), properties]) });
      }
    }
    return { inspected: seen.size, missing, exports: exports.sort((a, b) => a.name.localeCompare(b.name)) };
  } finally { snapshot?.dispose(); api.close(); }
}
async function main() {
  let input;
  const evidence = { commands: [], checks: {} };
  try {
    input = await request('dx', [], { areas: { foundation: ['X01'], interchange: ['X01'], input: ['X01'], formatting: ['X01', 'X02'], tables: ['X01', 'X02'], 'assets-media': ['X01', 'X02'], writing: ['X01', 'X02'], layout: ['X01', 'X02'], host: ['X01', 'X02'], release: null } });
    let built;
    const build = () => built ??= packageEvidence(input.root);
    for (const row of input.requirements) {
      try {
        if (row.id === 'X01') {
          const docs = await typescriptDocs(input.root);
          evidence.api = docs;
          const rustdoc = [];
          for (const pkg of ['wasm-editor-core', 'wasm-editor-wasm']) {
            const execution = await run(process.execPath, ['src/tools/rust.mjs', 'rustdoc', '--locked', '--offline', '-p', pkg, '--lib', '--', '-D', 'missing_docs', '-D', 'rustdoc::broken_intra_doc_links']);
            rustdoc.push(execution); evidence.commands.push(execution);
          }
          const examples = await run(process.execPath, ['src/tools/rust.mjs', 'test', '--locked', '--offline', '--workspace', '--doc']);
          evidence.commands.push(examples);
          if (!validateDocumentationEvidence(docs, rustdoc, examples)) throw new Error('public-api-missing-rustdoc-or-tsdoc-parameters-results-examples');
        } else if (row.id === 'X02') {
          const report = JSON.parse(await readFile(resolve(input.root, 'src/tests/artifacts/plugin-guide.json'), 'utf8'));
          if (!validatePluginGuide(report, input.context)) throw new Error('missing-current-executed-public-plugin-guide');
          await referencedBytes(input.root, report.guide, 'docs/guides/plugins/');
          await referencedBytes(input.root, report.example, 'src/examples/');
          const ts = await import('typescript/unstable/ast');
          const { API } = await import('typescript/unstable/sync');
          const api = new API({ cwd: input.root });
          let snapshot;
          const imports = [];
          try {
            const file = resolve(input.root, report.example.path);
            snapshot = api.updateSnapshot({ openFiles: [file] });
            const source = snapshot.getDefaultProjectForFile(file)?.program.getSourceFile(file);
            if (!source) throw new Error('plugin-example-source-unavailable');
            const visit = node => {
              if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) imports.push(node.moduleSpecifier.text);
              if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) imports.push(ts.isStringLiteral(node.arguments[0]) ? node.arguments[0].text : null);
              node.forEachChild(visit);
            };
            visit(source);
          } finally { snapshot?.dispose(); api.close(); }
          if (!imports.length || imports.some(path => !['@wasm-editor/editor', '@wasm-editor/editor/view'].includes(path))) throw new Error('plugin-example-does-not-use-only-public-package-api');
          const runtime = JSON.parse(await referencedBytes(input.root, report.runtimeReport, 'src/tests/artifacts/'));
          if (!namedRuntimePassed(runtime, ['public plugin guide registers schema executes command roundtrips HTML and destroys'])) throw new Error('plugin-guide-browser-oracle-did-not-execute');
          evidence.pluginGuide = report;
        } else if (row.id === 'X03') {
          const packageBuild = await build();
          const consumers = JSON.parse(await readFile(resolve(input.root, 'src/tests/artifacts/package-consumers.json'), 'utf8'));
          const tarball = resolve(input.root, consumers.tarball?.path ?? '');
          if (!consumers.tarball?.path?.startsWith('src/tests/artifacts/') || consumers.tarball.path.split(/[\\/]/).includes('..') || await realpath(tarball) !== tarball) throw new Error('invalid-packed-tarball-reference');
          if (!validateConsumers(consumers, input.context, sha256(await readFile(tarball)), packageBuild.buildSha256)) throw new Error('missing-current-real-packed-consumer-runtime-assertions');
          for (const result of consumers.results) {
            const reference = result.runtimeReport;
            if (!reference?.path?.startsWith('src/tests/artifacts/') || reference.path.split(/[\\/]/).includes('..') || !/^[a-f0-9]{64}$/.test(reference.sha256)) throw new Error('missing-consumer-runtime-report');
            const path = resolve(input.root, reference.path);
            const bytes = await readFile(path);
            const names = [`${result.consumer} packed consumer mounts edits exports and previews under CSP`];
            if (result.assertions.some(row => row.name === 'initialization-error')) names.push(`${result.consumer} packed consumer reports failed Wasm initialization without an editable surface`);
            if (result.assertions.some(row => row.name === 'multiple-instances' || row.name === 'destroy') && ['react', 'vue'].includes(result.consumer)) names.push(`${result.consumer} packed framework unmount remount and independent instances keep lifecycle ownership`);
            if (await realpath(path) !== path || sha256(bytes) !== reference.sha256 || !namedRuntimePassed(JSON.parse(bytes), names)) throw new Error('invalid-consumer-browser-runtime-evidence');
          }
        } else if (row.id === 'X04' || row.id === 'X05') {
          const { pkg, manifest, bundle } = await build();
          if (row.id === 'X04') {
            const report = JSON.parse(await readFile(resolve(input.root, 'src/tests/artifacts/release-compatibility.json'), 'utf8'));
            if (!validateReleaseEvidence(report, input.context)) throw new Error('missing-current-generated-release-evidence');
            const baseline = JSON.parse(await referencedBytes(input.root, report.baseline, 'src/'));
            const api = JSON.parse(await referencedBytes(input.root, report.api, 'src/'));
            const current = await typescriptDocs(input.root);
            if (!isDeepStrictEqual(api.package, { name: pkg.name, version: pkg.version }) || !isDeepStrictEqual(api.exports, current.exports) || !validateCompatibility(baseline, api)) throw new Error('incompatible-public-api-or-version');
            const notes = await referencedBytes(input.root, report.releaseNotes, 'src/');
            await referencedBytes(input.root, report.generator, 'src/tools/release/');
            const generated = await run(process.execPath, report.command.slice(1));
            evidence.commands.push(generated);
            if (!successful(generated) || !notes.toString('utf8').trim() || generated.stdout !== notes.toString('utf8')) throw new Error('release-notes-do-not-match-actual-generator-output');
          } else {
            const graphBytes = await readFile(resolve(input.root, 'src/tests/artifacts/wasm/feature-graph.json'));
            const graph = JSON.parse(graphBytes);
            const notices = await readFile(resolve(input.root, 'src/editor/dist/THIRD-PARTY-NOTICES.txt'), 'utf8');
            if (sha256(graphBytes) !== bundle.featureGraphSha256 || !validateLicenses(bundle, graph, notices) || !isDeepStrictEqual(await readFile(resolve(input.root, 'LICENSE')), await readFile(resolve(input.root, 'src/editor/dist/LICENSE')))) throw new Error('incomplete-dependency-license-graph-or-notices');
            const runtime = await runtimeRecords(input.root, manifest.modules);
            if (!validateRuntimeModules(manifest.modules, runtime.records, notices)) throw new Error('incomplete-runtime-module-license-and-notices');
            const packages = [...runtime.packages];
            for (const dependency of bundle.dependencies) {
              const original = graph.packages.find(row => row.name === dependency.name && row.version === dependency.version && row.source === dependency.source);
              if (!original?.manifest_path) throw new Error('dependency-without-source-manifest');
              const directory = dirname(original.manifest_path);
              for (const license of dependency.licenseFiles ?? []) {
                if (license.file.includes('/') || license.file.includes('\\') || license.file === '..') throw new Error('invalid-dependency-license-file');
                const text = await readFile(resolve(directory, license.file));
                if (sha256(text) !== license.sha256 || !notices.includes(text.toString('utf8'))) throw new Error('dependency-license-text-or-hash-mismatch');
              }
              packages.push({ directory, package: original });
            }
            await verifyMplSources(input.root, packages, manifest);
            evidence.runtimeModules = runtime.records;
          }
        } else throw new Error('unmapped-dx-requirement');
        evidence.checks[row.id] = { status: 'OK' };
      } catch (error) { evidence.checks[row.id] = { status: 'FAIL', reason: error.code === 'ENOENT' ? `missing-evidence:${error.path}` : error.message }; }
    }
    await finish(input, input.requirements.map(row => ({ id: row.id, assertion: row.assertion, status: evidence.checks[row.id].status, expected: 'Complete current public API, plugin guide, packed consumers, compatibility and legal evidence', actual: evidence.checks[row.id] })), evidence);
  } catch (error) {
    if (input) await finish(input, input.requirements.map(row => ({ id: row.id, assertion: row.assertion, status: 'FAIL', expected: 'Validated DX evidence', actual: error.message })), evidence);
    else { process.stderr.write(`DX checker: ${error.message}\n`); process.exitCode = 1; }
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main();
