import { spawnSync } from 'node:child_process';
import { accessSync, constants, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { collectContext } from '../checks/dod.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const target = 'wasm32-unknown-unknown';
const output = join(root, 'src/wasm/pkg');
const evidence = join(root, 'src/tests/artifacts/wasm');
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
function run(command, args, capture = false, environment = {}) {
  const result = spawnSync(command, args, { cwd: root, encoding: 'utf8', stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit', maxBuffer: 16 * 1024 * 1024, env: { ...process.env, ...environment, RUSTUP_AUTO_INSTALL: '0' } });
  if (result.error || result.status !== 0) throw new Error(`${command} failed: ${result.error?.message ?? result.stderr ?? result.status}`);
  return result.stdout?.trim() ?? '';
}
function bindingTool() {
  const cache = process.platform === 'darwin' ? join(homedir(), 'Library/Caches/.wasm-pack') : join(process.env.XDG_CACHE_HOME ?? join(homedir(), '.cache'), '.wasm-pack');
  const candidates = [process.env.WASM_BINDGEN, join(cache, 'wasm-bindgen-cargo-install-0.2.113/wasm-bindgen'), join(homedir(), '.cargo/bin/wasm-bindgen')].filter(Boolean);
  for (const candidate of candidates) {
    try { accessSync(candidate, constants.X_OK); } catch { continue; }
    if (run(candidate, ['--version'], true) === 'wasm-bindgen 0.2.113') return candidate;
  }
  throw new Error('Missing existing wasm-bindgen 0.2.113; set WASM_BINDGEN to a compatible executable. No installation attempted.');
}
try {
  const context = await collectContext(root);
  const bindgen = bindingTool();
  const optimizer = process.env.WASM_OPT ?? 'wasm-opt';
  const optimizerVersion = run(optimizer, ['--version'], true);
  if (optimizerVersion.match(/^wasm-opt version (\d+)(?:\s|$)/)?.[1] !== '133') throw new Error(`Unexpected optimizer: ${optimizerVersion}`);
  mkdirSync(output, { recursive: true });
  mkdirSync(evidence, { recursive: true });
  // panic の位置情報にも個人のパスが残るため、debug 情報の削除だけでは公開用バイナリーを保護できない。
  // Đường dẫn cá nhân còn nằm trong vị trí panic, nên chỉ bỏ thông tin debug chưa đủ bảo vệ binary công khai.
  const rustFlags = (process.env.CARGO_ENCODED_RUSTFLAGS?.split('\x1f') ?? process.env.RUSTFLAGS?.match(/\S+/g) ?? []).filter(Boolean);
  for (const [source, destination] of [
    [homedir(), '/build/home'],
    [resolve(root, process.env.CARGO_HOME ?? join(homedir(), '.cargo')), '/build/cargo'],
    [resolve(root, process.env.RUSTUP_HOME ?? join(homedir(), '.rustup')), '/build/rustup'],
    [resolve(root), '/build/wasm-editor'],
  ]) rustFlags.push(`--remap-path-prefix=${source}=${destination}`);
  run(process.execPath, ['src/tools/rust.mjs', 'build', '--release', '--locked', '--offline', '--target', target, '-p', 'wasm-editor-wasm'], false, { CARGO_ENCODED_RUSTFLAGS: rustFlags.join('\x1f') });
  const original = join(root, 'target', target, 'release/wasm_editor_wasm.wasm');
  run(bindgen, [original, '--target', 'web', '--out-dir', output, '--out-name', 'wasm_editor', '--typescript']);
  const binary = join(output, 'wasm_editor_bg.wasm');
  run(optimizer, [binary, '-Oz', '--enable-bulk-memory', '--enable-sign-ext', '--enable-nontrapping-float-to-int', '-o', binary]);
  const bytes = readFileSync(binary);
  rmSync(`${binary}.br`, { force: true });
  const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  writeFileSync(join(output, 'package.json'), `${JSON.stringify({ name: '@wasm-editor/wasm', version, type: 'module', license: 'Apache-2.0', files: ['wasm_editor.js', 'wasm_editor.d.ts', 'wasm_editor_bg.wasm', 'wasm_editor_bg.wasm.d.ts', 'LICENSE', 'THIRD-PARTY-NOTICES.txt'], module: 'wasm_editor.js', types: 'wasm_editor.d.ts', sideEffects: false }, null, 2)}\n`);
  writeFileSync(join(output, 'LICENSE'), readFileSync(join(root, 'LICENSE')));
  const metadata = JSON.parse(run(process.execPath, ['src/tools/rust.mjs', 'metadata', '--locked', '--offline', '--format-version', '1', '--filter-platform', target], true));
  const entry = metadata.packages.find((pkg) => pkg.name === 'wasm-editor-wasm');
  if (!entry || !metadata.resolve) throw new Error('Missing resolved Wasm feature graph');
  const graph = new Map(metadata.resolve.nodes.map((node) => [node.id, node]));
  const retained = new Set();
  const visit = (id) => { if (retained.has(id)) return; retained.add(id); const node = graph.get(id); if (!node) throw new Error(`Unresolved package ${id}`); for (const dependency of node.deps) if (dependency.dep_kinds.some((kind) => kind.kind === null)) visit(dependency.pkg); };
  visit(entry.id);
  const packages = metadata.packages.filter((pkg) => retained.has(pkg.id));
  const notices = [];
  const dependencies = packages.map((pkg) => {
    const directory = dirname(pkg.manifest_path);
    const files = readdirSync(directory).filter((name) => /^(?:licen[cs]e|copying|notice)(?:[._-].*)?$/i.test(name));
    if (pkg.source === null && files.length === 0) {
      const content = readFileSync(join(root, 'LICENSE'), 'utf8');
      notices.push(`## ${pkg.name} ${pkg.version}: workspace LICENSE\n\n${content}\n`);
    }
    const texts = files.map((name) => { const content = readFileSync(join(directory, name), 'utf8'); notices.push(`## ${pkg.name} ${pkg.version}: ${name}\n\n${content}\n`); return { file: name, sha256: sha256(content) }; });
    if (!pkg.license || pkg.source !== null && texts.length === 0) throw new Error(`Missing license metadata/text: ${pkg.name} ${pkg.version}`);
    return { name: pkg.name, version: pkg.version, source: pkg.source, license: pkg.license, licenseFiles: texts, features: graph.get(pkg.id).features };
  });
  const featureGraph = `${JSON.stringify(metadata, null, 2)}\n`;
  const report = { version: 1, context, representative: true, releaseCertified: false, target, rust: run('rustup', ['run', 'stable', 'rustc', '--version'], true), bindgen: run(bindgen, ['--version'], true), optimizer: optimizerVersion, bytes: bytes.length, status: 'OK', sha256: sha256(bytes), glueSha256: sha256(readFileSync(join(output, 'wasm_editor.js'))), lockSha256: sha256(readFileSync(join(root, 'Cargo.lock'))), featureGraphSha256: sha256(featureGraph), dependencies };
  writeFileSync(join(evidence, 'feature-graph.json'), featureGraph);
  writeFileSync(join(evidence, 'THIRD-PARTY-NOTICES.txt'), notices.join('\n'));
  writeFileSync(join(output, 'THIRD-PARTY-NOTICES.txt'), notices.join('\n'));
  writeFileSync(join(evidence, 'bundle.json'), `${JSON.stringify(report, null, 2)}\n`);
  console.log(`Representative Wasm: ${bytes.length} bytes raw; optimized artifact SHA-256 ${report.sha256}; final R1 acceptance remains required`);
} catch (error) {
  console.error(`Wasm build failed: ${error.message}`);
  process.exitCode = 1;
}
