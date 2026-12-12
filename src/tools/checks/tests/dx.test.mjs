import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { validatePackageManifest, validateContentGraph, validateConsumers, validateLicenses, validatePluginGuide, validateDocumentationEvidence, validateReleaseEvidence, validateCompatibility, validateRuntimeModules, typescriptDocs } from '../dx.mjs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const hash = 'a'.repeat(64);
const paths = ['editor.js', 'view.js', 'content.js', 'wasme-editor.css', 'wasme-style.css', 'wasme-layout.css', 'wasme-asset-manager.css', 'wasm/wasm_editor_bg.wasm', 'wasm/wasm_editor.js', 'LICENSE', 'THIRD-PARTY-NOTICES.txt', 'types/editor/src/index.d.ts', 'types/editor/src/view.d.ts', 'types/editor/src/content.d.ts'];
const pkg = { name: '@wasm-editor/editor', version: '0.3.0', type: 'module', exports: { '.': { import: './dist/editor.js', types: './dist/types/editor/src/index.d.ts' }, './view': { import: './dist/view.js', types: './dist/types/editor/src/view.d.ts' }, './content': { import: './dist/content.js', types: './dist/types/editor/src/content.d.ts' }, './wasme-editor.css': './dist/wasme-editor.css', './wasme-style.css': './dist/wasme-style.css', './wasm/wasm_editor_bg.wasm': './dist/wasm/wasm_editor_bg.wasm' } };
const manifest = () => ({ version: 1, package: { name: pkg.name, version: pkg.version }, files: paths.map(path => ({ path: `src/editor/dist/${path}`, sha256: hash })) });

test('package needs distinct editor/view entries, CSS, declarations, exact Wasm/glue and legal files', () => {
  assert.equal(validatePackageManifest(manifest(), pkg), true);
  for (const path of paths) {
    const incomplete = manifest(); incomplete.files = incomplete.files.filter(file => !file.path.endsWith(`/${path}`));
    assert.equal(validatePackageManifest(incomplete, pkg), false, path);
  }
  const duplicate = manifest(); duplicate.files.push(duplicate.files[0]);
  assert.equal(validatePackageManifest(duplicate, pkg), false);
  const escape = manifest(); escape.files[0].path = 'src/editor/dist/../editor.js';
  assert.equal(validatePackageManifest(escape, pkg), false);
  assert.equal(validatePackageManifest(manifest(), { ...pkg, version: '0.2.0' }), false);
  assert.equal(validatePackageManifest(manifest(), { ...pkg, exports: { ...pkg.exports, './view': { import: './dist/editor.js', types: pkg.exports['./view'].types } } }), false);
  assert.equal(validatePackageManifest(manifest(), { ...pkg, exports: { ...pkg.exports, './wasme-style.css': undefined } }), false);
  assert.equal(validatePackageManifest(manifest(), { ...pkg, exports: { ...pkg.exports, './content': undefined } }), false);
  assert.equal(validatePackageManifest(manifest(), { ...pkg, exports: { ...pkg.exports, './wasme-editor.css': undefined } }), false);
  for (const alias of ['./style.css', './editor.css']) {
    assert.equal(validatePackageManifest(manifest(), { ...pkg, exports: { ...pkg.exports, [alias]: './dist/wasme-editor.css' } }), false);
  }
});

test('content graph rejects reachable editor and Wasm without rejecting unrelated editor entry', () => {
  const graph = [{ file: 'content.js', modules: ['src/editor/src/content.ts'], imports: ['shared.js'] }, { file: 'shared.js', modules: ['src/browser/src/content/mount.ts'], imports: [] }, { file: 'editor.js', modules: ['src/browser/src/editor.ts'], imports: ['./wasm/wasm_editor.js'] }];
  assert.equal(validateContentGraph(graph), true);
  for (const module of ['src/browser/src/editor.ts', 'src/browser/src/content-view.ts', 'src/browser/src/view/renderer.ts', 'src/wasm/pkg/wasm_editor.js']) {
    const dirty = structuredClone(graph); dirty[1].modules.push(module); assert.equal(validateContentGraph(dirty), false, module);
  }
  const external = structuredClone(graph); external[0].imports.push('./wasm/wasm_editor.js'); assert.equal(validateContentGraph(external), false);
  assert.equal(validateContentGraph([]), false);
});

const context = { commit: 'a'.repeat(40), sourceDigest: 'b'.repeat(64), environmentDigest: 'c'.repeat(64) };
const assertions = ['mount', 'edit', 'export', 'destroy', 'base-path', 'wasm-mime', 'csp', 'initialization-error', 'multiple-instances'];
const consumers = () => ({ version: 1, context, tarballSha256: hash, buildSha256: hash, results: ['html', 'php', 'react', 'vue'].map(consumer => ({ consumer, command: ['node', 'consumer-check'], exitCode: 0, signal: null, error: null, installedFromTarball: true, assertions: (consumer === 'vue' ? assertions : ['mount', 'edit', 'export']).map(name => ({ name, status: 'OK', expected: { content: 'checked output' }, actual: { content: 'checked output' } })) })) });

test('four consumers need mount/edit/export each and collectively cover package behavior without a Cartesian matrix', () => {
  assert.equal(validateConsumers(consumers(), context, hash, hash), true);
  const missingVue = consumers(); missingVue.results.pop();
  assert.equal(validateConsumers(missingVue, context, hash, hash), false);
  const alias = consumers(); alias.results[0].installedFromTarball = false;
  assert.equal(validateConsumers(alias, context, hash, hash), false);
  const failedRuntime = consumers(); failedRuntime.results[1].assertions[2].actual = { content: 'wrong' };
  assert.equal(validateConsumers(failedRuntime, context, hash, hash), false);
  const missingCsp = consumers(); missingCsp.results[3].assertions = missingCsp.results[3].assertions.filter(row => row.name !== 'csp');
  assert.equal(validateConsumers(missingCsp, context, hash, hash), false);
  const skipped = consumers(); skipped.results[0].signal = 'SIGTERM';
  assert.equal(validateConsumers(skipped, context, hash, hash), false);
  assert.equal(validateConsumers(consumers(), { ...context, sourceDigest: 'dirty' }, hash, hash), false);
  assert.equal(validateConsumers(consumers(), context, 'd'.repeat(64), hash), false);
  assert.equal(validateConsumers(consumers(), context, hash, 'e'.repeat(64)), false);
  const missingMount = consumers(); missingMount.results[0].assertions.shift();
  assert.equal(validateConsumers(missingMount, context, hash, hash), false);
  const duplicate = consumers(); duplicate.results[0].assertions.push(duplicate.results[0].assertions[0]);
  assert.equal(validateConsumers(duplicate, context, hash, hash), false);
});

const graph = { packages: [{ id: 'core', name: 'wasm-editor-wasm', version: '0.1.0', source: null, license: 'Apache-2.0' }, { id: 'dep', name: 'parser', version: '1.0.0', source: 'registry', license: 'MIT' }], resolve: { nodes: [{ id: 'core', deps: [{ pkg: 'dep', dep_kinds: [{ kind: null }] }] }, { id: 'dep', deps: [] }] } };
const bundle = () => ({ dependencies: graph.packages.map(({ id, ...pkg }) => ({ ...pkg, licenseFiles: pkg.source ? [{ file: 'LICENSE', sha256: hash }] : [] })) });
const notices = '## wasm-editor-wasm 0.1.0: workspace LICENSE\nApache text\n## parser 1.0.0: LICENSE\nMIT text\n';

test('legal inventory covers the resolved transitive runtime graph rather than just direct package licenses', () => {
  assert.equal(validateLicenses(bundle(), graph, notices), true);
  const missing = bundle(); missing.dependencies.pop();
  assert.equal(validateLicenses(missing, graph, notices), false);
  const noText = bundle(); noText.dependencies[1].licenseFiles = [];
  assert.equal(validateLicenses(noText, graph, notices), false);
  const wrongLicense = bundle(); wrongLicense.dependencies[1].license = 'BSD-3-Clause';
  assert.equal(validateLicenses(wrongLicense, graph, notices), false);
  assert.equal(validateLicenses(bundle(), graph, notices.replace('## parser 1.0.0:', '## parser 0.9.0:')), false);
  assert.equal(validateLicenses(bundle(), { ...graph, resolve: { nodes: graph.resolve.nodes.slice(0, 1) } }, notices), false);
});

const success = { exitCode: 0, signal: null, error: null };
const reference = path => ({ path, sha256: hash });
const guide = () => ({ version: 1, context, ...success, command: ['node', 'public-guide-example'], publicApiOnly: true,
  guide: reference('docs/guides/plugins/plugin-authoring-en.md'), example: reference('src/examples/plugin/guide-plugin.mts'),
  runtimeReport: reference('src/tests/artifacts/plugin-guide-e2e.json'),
  assertions: ['schema-extension', 'command', 'html-roundtrip', 'destroy'].map(name => ({ name, status: 'OK', expected: true, actual: true })) });

test('a plugin guide needs current executed public API assertions, not just documentation files', () => {
  assert.equal(validatePluginGuide(guide(), context), true);
  assert.equal(validatePluginGuide({ ...guide(), guide: reference('docs/guides/plugins/plugin-authoring-vi.md') }, context), true);
  for (const patch of [{ context: { ...context, sourceDigest: 'old' } }, { publicApiOnly: false }, { command: [] }, { exitCode: 1 }, { guide: reference('docs/plugins/authoring.md') }, { runtimeReport: reference('docs/guides/plugins/output.json') }]) {
    assert.equal(validatePluginGuide({ ...guide(), ...patch }, context), false);
  }
  const failed = guide(); failed.assertions[1].actual = false;
  assert.equal(validatePluginGuide(failed, context), false);
  const missing = guide(); missing.assertions.pop();
  assert.equal(validatePluginGuide(missing, context), false);
  assert.equal(validatePluginGuide({ ...guide(), example: reference('src/examples/../browser/private.ts') }, context), false);
});

test('public documentation can pass only with complete TSDoc, successful Rustdoc and compiled nonempty examples', () => {
  const docs = { inspected: 10, missing: [] };
  const examples = { ...success, stdout: 'test result: ok. 2 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out;' };
  assert.equal(validateDocumentationEvidence(docs, [success, success], examples), true);
  assert.equal(validateDocumentationEvidence({ inspected: 0, missing: [] }, [success], examples), false);
  assert.equal(validateDocumentationEvidence({ inspected: 10, missing: ['publicMethod'] }, [success], examples), false);
  assert.equal(validateDocumentationEvidence(docs, [], examples), false);
  assert.equal(validateDocumentationEvidence(docs, [{ ...success, exitCode: 1 }], examples), false);
  assert.equal(validateDocumentationEvidence(docs, [success], { ...examples, stdout: examples.stdout.replace('2 passed', '0 passed') }), false);
  assert.equal(validateDocumentationEvidence(docs, [success], { ...examples, signal: 'SIGTERM' }), false);
});

const api = (version, exports = [{ name: '.:createEditor', signature: '(options: EditorOptions) => Promise<Result<Editor>>' }]) => ({ version: 1, package: { name: '@wasm-editor/editor', version }, exports });
const release = () => ({ version: 1, context, ...success,
  baseline: reference('src/tests/fixtures/api-baseline.json'), api: reference('src/tests/artifacts/public-api.json'),
  releaseNotes: reference('src/tests/artifacts/release-notes.txt'), generator: reference('src/tools/release/notes.mjs'),
  command: ['node', 'src/tools/release/notes.mjs', 'src/tests/fixtures/api-baseline.json', 'src/tests/artifacts/public-api.json'] });

test('release evidence binds actual generator and hashed API/baseline/note inputs to the candidate', () => {
  assert.equal(validateReleaseEvidence(release(), context), true);
  for (const patch of [{ context: { ...context, commit: 'old' } }, { command: ['sh', '-c', 'echo OK'] }, { exitCode: 1 }, { generator: reference('node_modules/notes.mjs') }, { releaseNotes: { path: 'src/tests/artifacts/release-notes.txt', sha256: 'invalid' } }]) {
    assert.equal(validateReleaseEvidence({ ...release(), ...patch }, context), false);
  }
});

test('compatibility detects removed/changed exports and requires the corresponding SemVer change', () => {
  assert.equal(validateCompatibility(api('1.0.0'), api('1.0.1')), true);
  const changed = [{ name: '.:createEditor', signature: '() => Editor' }];
  assert.equal(validateCompatibility(api('1.0.0'), api('1.0.1', changed)), false);
  assert.equal(validateCompatibility(api('1.0.0'), api('2.0.0', changed)), true);
  const added = [...api('1.0.0').exports, { name: '.:extra', signature: '() => void' }];
  assert.equal(validateCompatibility(api('1.0.0'), api('1.0.1', added)), false);
  assert.equal(validateCompatibility(api('1.0.0'), api('1.1.0', added)), true);
  assert.equal(validateCompatibility(api('0.1.0'), api('0.2.0', changed)), true);
  assert.equal(validateCompatibility(api('1.0.0'), api('1.0.0', changed)), false);
  assert.equal(validateCompatibility(api('1.0.0'), api('1.0.0-beta')), false);
  assert.equal(validateCompatibility(api('1.0.0-beta.2'), api('1.0.0-beta.10')), true);
  assert.equal(validateCompatibility(api('1.0.0-beta.10'), api('1.0.0-beta.2')), false);
  assert.equal(validateCompatibility(api('1.0.0'), api('01.1.0')), false);
  assert.equal(validateCompatibility(api('1.0.0'), api('1.1.0-beta.01')), false);
  assert.equal(validateCompatibility(api('1.0.0'), api('1.1.0', [...added, added[0]])), false);
  assert.equal(validateCompatibility(api('1.0.0'), api('1.1.0', [])), false);
});

test('runtime module inventory cannot omit outside-src dependencies, virtual modules or their license text', () => {
  const modules = ['src/editor/src/index.ts', 'node_modules/runtime/index.js'];
  const licenseText = 'MIT complete license text';
  const licenseFile = { text: licenseText, sha256: createHash('sha256').update(licenseText).digest('hex') };
  const records = () => modules.map((path, index) => ({ path, sha256: hash, workspace: index === 0,
    package: { name: index === 0 ? '@wasm-editor/editor' : 'runtime', version: '1.0.0', license: 'MIT' }, licenseFiles: [licenseFile] }));
  const runtimeNotices = `## runtime 1.0.0: LICENSE\n${licenseText}`;
  assert.equal(validateRuntimeModules(modules, records(), runtimeNotices), true);
  const metadata = { ...records()[0], path: 'package.json', package: { name: 'wasm-editor-workspace', version: '1.0.0', license: 'MIT' } };
  assert.equal(validateRuntimeModules([...modules, metadata.path], [...records(), metadata], runtimeNotices), true);
  assert.equal(validateRuntimeModules(['src/vendor/runtime/index.js'], [{ ...metadata, path: 'src/vendor/runtime/index.js' }], ''), false);
  assert.equal(validateRuntimeModules(['other.json'], [{ ...metadata, path: 'other.json' }], ''), false);
  assert.equal(validateRuntimeModules([], [], runtimeNotices), false);
  assert.equal(validateRuntimeModules(modules, records().slice(0, 1), runtimeNotices), false);
  assert.equal(validateRuntimeModules(modules, records(), ''), false);
  assert.equal(validateRuntimeModules([...modules, '\0virtual-runtime'], records(), runtimeNotices), false);
  const disguised = records(); disguised[1].workspace = true;
  assert.equal(validateRuntimeModules(modules, disguised, runtimeNotices), false);
  const noLicense = records(); noLicense[1].licenseFiles = [];
  assert.equal(validateRuntimeModules(modules, noLicense, runtimeNotices), false);
  const altered = records(); altered[1].licenseFiles = [{ ...licenseFile, sha256: hash }];
  assert.equal(validateRuntimeModules(modules, altered, runtimeNotices), false);
});

test('public contract fields need meaningful docs while callable APIs retain parameter result and example checks', async () => {
  const root = await mkdtemp(join(process.cwd(), 'src/tests/artifacts/dx-docs-'));
  const source = `/**
 * 有限設定を公開し、呼出側が境界を判断できるようにする。
 * Công khai cấu hình hữu hạn để bên gọi hiểu ranh giới.
 * @example const options: Options = { label: 'Text' };
 */
export interface Options {
  /** 表示用の平文を保持し、HTML と混同させない。
   * Giữ nhãn văn bản thuần để không nhầm với HTML. */
  readonly label: string;
}
/**
 * 読取だけを公開し、設定を変更させない。
 * Chỉ công khai thao tác đọc để không thay đổi cấu hình.
 * @param options 読取対象の設定。
 * @param options Cấu hình cần đọc.
 * @returns 平文のラベル。
 * @returns Nhãn văn bản thuần.
 * @example readLabel({ label: 'Text' });
 */
export function readLabel(options: Options): string { return options.label; }
/**
 * 所有権だけを公開し、内部表現を互換性契約にしない。
 * Chỉ công khai quyền sở hữu, không biến biểu diễn nội bộ thành hợp đồng tương thích.
 * @returns 設定の所有者。
 * @returns Đối tượng sở hữu cấu hình.
 * @example new Owner();
 */
export class Owner {
  private internal = 1;
  /** 平文だけを公開し、内部状態の依存を避ける。
   * Chỉ công khai văn bản thuần để tránh phụ thuộc trạng thái nội bộ. */
  readonly label = 'Text';
}
/**
 * 呼出側には列の契約だけを公開し、標準 library の内部 symbol を含めない。
 * Chỉ công khai hợp đồng danh sách, không đưa symbol nội bộ của thư viện chuẩn vào API.
 * @example const values = names;
 */
export const names: readonly string[] = ['Text'];
`;
  try {
    await mkdir(join(root, 'src/tools/config'), { recursive: true });
    await mkdir(join(root, 'src/editor/src'), { recursive: true });
    await writeFile(join(root, 'src/tools/config/tsconfig.json'), JSON.stringify({ compilerOptions: { target: 'ES2022', module: 'ESNext', moduleResolution: 'Bundler', strict: true, noEmit: true, types: [] }, include: ['../../editor/src/**/*.ts'] }));
    await writeFile(join(root, 'src/editor/src/view.ts'), 'export {};');
    await writeFile(join(root, 'src/editor/src/content.ts'), 'export { readLabel } from "./index";');
    const entry = join(root, 'src/editor/src/index.ts');
    await writeFile(entry, source);
    const complete = await typescriptDocs(root);
    assert.deepEqual(complete.missing, []);
    assert.ok(!complete.exports.find(entry => entry.name === '.:Owner').signature.includes('internal'));
    assert.deepEqual(JSON.parse(complete.exports.find(entry => entry.name === '.:names').signature), ['readonly string[]', []]);
    assert.ok(complete.exports.some(entry => entry.name === './content:readLabel'));
    await writeFile(entry, source.replace(/ \* @param options[^\n]*\n/g, ''));
    assert.ok((await typescriptDocs(root)).missing.includes('readLabel'));
  } finally { await rm(root, { recursive: true, force: true }); }
});
