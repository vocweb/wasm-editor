import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { access, cp, mkdir, mkdtemp, readFile, realpath, symlink, writeFile } from 'node:fs/promises';
import { rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { basename, extname, join, relative, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { packagePorts as ports } from './package-ports.ts';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const consumer = process.argv[2];
if (!Object.hasOwn(ports, consumer)) throw new Error('Usage: node src/editor/tests/package-server.mjs html|php|frameworks');
const port = ports[consumer];
const artifacts = join(root, 'src/tests/artifacts');
await mkdir(artifacts, { recursive: true });
const directory = await mkdtemp(join(tmpdir(), `wasme-package-consumer-${consumer}-`));
process.once('exit', () => rmSync(directory, { recursive: true, force: true }));
const manifest = JSON.parse(await readFile(join(root, 'src/editor/package.json'), 'utf8'));
const tarball = join(root, `src/tests/artifacts/package/wasm-editor-editor-${manifest.version}.tgz`);
await access(tarball);
const fixtures = fileURLToPath(new URL('./fixtures/', import.meta.url));
const sourceManifest = join(fixtures, 'consumers', consumer, 'package.json');
const fixtureBytes = await readFile(sourceManifest);
const fixtureManifest = JSON.parse(fixtureBytes);
const dependencyRoot = await realpath(process.env.WASM_EDITOR_CONSUMER_DEPS ?? join(root, 'node_modules'));
if (dependencyRoot === directory || dependencyRoot.startsWith(`${directory}${sep}`)) throw new Error('Consumer dependencies must live outside the disposable consumer directory');
const dependencies = [];
for (const [name, version] of Object.entries(fixtureManifest.dependencies ?? {})) {
  const path = await realpath(join(dependencyRoot, name));
  const bytes = await readFile(join(path, 'package.json'));
  const metadata = JSON.parse(bytes);
  if (metadata.name !== name || metadata.version !== version) throw new Error(`Installed dependency mismatch: ${name}@${version}; set WASM_EDITOR_CONSUMER_DEPS to an existing matching node_modules (no install is performed)`);
  dependencies.push({ name, version, path, manifestSha256: createHash('sha256').update(bytes).digest('hex') });
}
await mkdir(join(directory, 'node_modules/@wasm-editor/editor'), { recursive: true });
if (consumer === 'frameworks') {
  // 検証済みの直接依存だけを公開し、推移依存は実体の pnpm 配置から解決する。
  // Chỉ công khai phụ thuộc trực tiếp đã xác thực, để phụ thuộc bắc cầu phân giải từ vị trí pnpm thực.
  for (const dependency of dependencies) {
    const target = join(directory, 'node_modules', dependency.name);
    await mkdir(resolve(target, '..'), { recursive: true });
    await symlink(dependency.path, target);
  }
}
const sdk = join(directory, 'node_modules/@wasm-editor/editor');
execFileSync('tar', ['-xzf', tarball, '-C', sdk, '--strip-components=1'], { stdio: 'inherit' });
const installed = JSON.parse(await readFile(join(sdk, 'package.json'), 'utf8'));
if (installed.name !== manifest.name || installed.version !== manifest.version) throw new Error(`Packed SDK does not match ${manifest.name}@${manifest.version}`);
const packageFile = join(directory, 'package.json');
fixtureManifest.dependencies = { ...fixtureManifest.dependencies, [manifest.name]: `file:${relative(directory, tarball).split(sep).join('/')}` };
await writeFile(packageFile, `${JSON.stringify(fixtureManifest, null, 2)}\n`);
const provenance = { directory, sourceManifest: relative(root, sourceManifest), sourceManifestSha256: createHash('sha256').update(fixtureBytes).digest('hex'), tarball: relative(root, tarball), tarballSha256: createHash('sha256').update(await readFile(tarball)).digest('hex'), dependencyRoot, dependencies };
const provenanceFile = join(artifacts, `${basename(directory)}.json`);
await writeFile(provenanceFile, `${JSON.stringify(provenance, null, 2)}\n`);
console.log(`Packed consumer provenance: ${relative(root, provenanceFile)}`);

if (consumer === 'frameworks') {
  for (const dependency of dependencies) await access(join(directory, 'node_modules', dependency.name, 'package.json'));
  for (const file of ['react.html', 'vue.html', 'react-main.jsx', 'vue-main.js']) await cp(join(fixtures, 'frameworks', file), join(directory, file));
  await cp(join(root, 'src/examples/react/App.jsx'), join(directory, 'App.jsx'));
  await cp(join(root, 'src/examples/vue/App.vue'), join(directory, 'App.vue'));
  for (const file of ['main.mjs', 'guide-plugin.mts']) await cp(join(root, 'src/examples/plugin', file), join(directory, file));
  await cp(join(root, 'src/examples/plugin/index.html'), join(directory, 'plugin.html'));
  // 既存 dev server の所有権を変えず、配布物だけを独立して build する。
  // Build riêng bản phân phối mà không thay đổi quyền sở hữu dev server đang chạy.
  execFileSync(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), 'build', '--config', join(fixtures, 'frameworks/vite.config.mjs'), '--bypass-lock'], { cwd: root, stdio: 'inherit', env: { ...process.env, WASM_EDITOR_CONSUMER_DIR: directory } });
} else {
  await cp(join(root, 'src/examples', consumer), directory, { recursive: true });
  for (const file of ['viewer.html', 'viewer-main.js', 'sdk-isolation.html', 'sdk-isolation.js', 'sdk-isolation.css']) await cp(join(fixtures, file), join(directory, file));
  await mkdir(join(directory, 'nested/sdk/overrides'), { recursive: true });
  await cp(sdk, join(directory, 'nested/sdk/package'), { recursive: true });
  for (const file of ['wasme-editor.css', 'wasme-style.css']) await cp(join(sdk, 'dist', file), join(directory, 'nested/sdk/overrides', file));
}

if (consumer === 'php') {
  const php = spawn('php', ['-S', `127.0.0.1:${port}`, '-t', directory], { cwd: directory, stdio: 'inherit' });
  php.once('error', error => { console.error(error); process.exit(1); });
  php.once('exit', (code, signal) => process.exit(signal ? 0 : code ?? 1));
  process.on('SIGTERM', () => php.kill('SIGTERM'));
  process.on('SIGINT', () => php.kill('SIGINT'));
} else {
  const base = consumer === 'frameworks' ? join(directory, 'dist') : directory;
  const prefix = consumer === 'frameworks' ? '/editor/' : '/';
  const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };
  const server = createServer(async (request, response) => {
    try {
      const pathname = decodeURIComponent(new URL(request.url, `http://127.0.0.1:${port}`).pathname);
      if (!pathname.startsWith(prefix)) { response.writeHead(404).end(); return; }
      const path = resolve(base, pathname.slice(prefix.length) || 'index.html');
      if (!path.startsWith(`${base}${sep}`)) { response.writeHead(404).end(); return; }
      const bytes = await readFile(path);
      response.writeHead(200, { 'Content-Type': mime[extname(path)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
      response.end(request.method === 'HEAD' ? undefined : bytes);
    } catch (error) {
      response.writeHead(error instanceof URIError ? 400 : error.code === 'ENOENT' || error.code === 'ENOTDIR' ? 404 : 500).end();
    }
  });
  server.listen(port, '127.0.0.1', () => console.log(`Packed ${consumer} ready at http://127.0.0.1:${port}${prefix}`));
  const close = () => server.close(() => process.exit(0));
  process.on('SIGTERM', close);
  process.on('SIGINT', close);
}
