import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { access, cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { packagePorts as ports } from './package-ports.ts';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const consumer = process.argv[2];
if (!Object.hasOwn(ports, consumer)) throw new Error('Usage: node src/editor/tests/package-server.mjs html|php|frameworks');
const port = ports[consumer];
const directory = join(root, `src/tests/artifacts/package-consumer-${consumer}`);
const manifest = JSON.parse(await readFile(join(root, 'src/editor/package.json'), 'utf8'));
const tarball = join(root, `src/tests/artifacts/package/wasm-editor-editor-${manifest.version}.tgz`);
await access(tarball);
const sdk = join(directory, 'node_modules/@wasm-editor/editor');
await rm(sdk, { recursive: true, force: true });
await mkdir(sdk, { recursive: true });
execFileSync('tar', ['-xzf', tarball, '-C', sdk, '--strip-components=1'], { stdio: 'inherit' });
const installed = JSON.parse(await readFile(join(sdk, 'package.json'), 'utf8'));
if (installed.name !== manifest.name || installed.version !== manifest.version) throw new Error(`Packed SDK does not match ${manifest.name}@${manifest.version}`);
const packageFile = join(directory, 'package.json');
const fixtureManifest = JSON.parse(await readFile(packageFile, 'utf8'));
fixtureManifest.dependencies = { ...fixtureManifest.dependencies, [manifest.name]: `file:${relative(directory, tarball).split(sep).join('/')}` };
await writeFile(packageFile, `${JSON.stringify(fixtureManifest, null, 2)}\n`);
const fixtures = fileURLToPath(new URL('./fixtures/', import.meta.url));

if (consumer === 'frameworks') {
  const require = createRequire(packageFile);
  for (const dependency of ['react', 'react-dom/client', 'vue', '@vitejs/plugin-vue']) require.resolve(dependency);
  for (const file of ['react.html', 'vue.html', 'react-main.jsx', 'vue-main.js']) await cp(join(fixtures, 'frameworks', file), join(directory, file));
  await cp(join(root, 'src/examples/react/App.jsx'), join(directory, 'App.jsx'));
  await cp(join(root, 'src/examples/vue/App.vue'), join(directory, 'App.vue'));
  for (const file of ['main.mjs', 'guide-plugin.mts']) await cp(join(root, 'src/examples/plugin', file), join(directory, file));
  await cp(join(root, 'src/examples/plugin/index.html'), join(directory, 'plugin.html'));
  // 既存 dev server の所有権を変えず、配布物だけを独立して build する。
  // Build riêng bản phân phối mà không thay đổi quyền sở hữu dev server đang chạy.
  execFileSync(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), 'build', '--config', join(fixtures, 'frameworks/vite.config.mjs'), '--bypass-lock'], { cwd: root, stdio: 'inherit' });
} else {
  await cp(join(root, 'src/examples', consumer), directory, { recursive: true });
  for (const file of ['viewer.html', 'viewer-main.js']) await cp(join(fixtures, file), join(directory, file));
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
