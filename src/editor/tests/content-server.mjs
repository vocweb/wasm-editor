import { createServer } from 'node:http';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, extname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const pkg = JSON.parse(await readFile(join(root, 'src/editor/package.json'), 'utf8'));
const temporary = await mkdtemp(join(tmpdir(), 'wasme-content-'));
const tarball = join(root, `src/tests/artifacts/package/wasm-editor-editor-${pkg.version}.tgz`);
execFileSync('tar', ['-xzf', tarball, '-C', temporary]);
const distribution = join(temporary, 'package/dist');
const { default: init, CoreHandle } = await import(pathToFileURL(join(distribution, 'wasm/wasm_editor.js')).href);
await init({ module_or_path: await readFile(join(distribution, 'wasm/wasm_editor_bg.wasm')) });
const handle = new CoreHandle('', '');
const schema = JSON.parse(handle.getSchema()); handle.destroy(); handle.free();
const port = 4177, origin = `http://127.0.0.1:${port}`, prefix = '/cms/nested/';
schema.policy = { base_url: `${origin}${prefix}`, image_origins: [], media_origins: [] };
const normalize = html => {
  const core = new CoreHandle(JSON.stringify(schema), '');
  try { return core.normalizePublishedHTML(html); } finally { core.destroy(); core.free(); }
};
const sample = normalize('<div class="wasme-content" data-node-type="doc"><h2 data-node-type="heading2">Bài viết</h2><p data-node-type="paragraph"><span data-mark-type="color" style="color:#ff0000">Nội dung đỏ</span></p><p data-node-type="paragraph"><a data-mark-type="link" href="#note">Ghi chú</a></p><p data-node-type="paragraph" id="note">Đích nội bộ</p><figure class="wasme-media" data-node-type="media" data-media-src="clip.mp4" data-media-type="video" title="Video"><a href="clip.mp4" rel="noopener noreferrer">Video</a><p role="status">Not loaded. Loading connects to the media source.</p><button type="button" disabled>Load media</button></figure></div>');
let sequence = 0;
const fixtures = resolve(fileURLToPath(new URL('./fixtures/', import.meta.url)));
const mime = { '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.html': 'text/html', '.png': 'image/png', '.svg': 'image/svg+xml' };
const csp = (dynamic, params) => `default-src 'self'; script-src ${dynamic ? "'self'" : "'none'"}; style-src-elem ${params.has('block-css') ? "'none'" : "'self'"}; style-src-attr ${params.has('block-style') ? "'none'" : "'unsafe-inline'"}; img-src 'self' data:; media-src 'self'; frame-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'`;
const readBody = async request => {
  const parts = []; let bytes = 0;
  for await (const part of request) { bytes += part.length; if (bytes > 1024 * 1024) throw new Error('QUOTA_EXCEEDED'); parts.push(part); }
  const body = JSON.parse(Buffer.concat(parts).toString('utf8'));
  if (typeof body.html !== 'string') throw new Error('INVALID_CONTENT');
  return body.html;
};
const readContent = async id => {
  if (!id) return sample;
  if (!/^\d+$/.test(id)) throw new Error('INVALID_CONTENT');
  return normalize(await readFile(join(temporary, `${id}.html`), 'utf8'));
};
const server = createServer(async (request, response) => {
  const url = new URL(request.url, origin);
  const send = (status, type, body) => { response.writeHead(status, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store' }); response.end(body); };
  try {
    if (url.pathname === `${prefix}health`) return send(200, 'text/plain', 'ready');
    if (url.pathname === `${prefix}api/content` && request.method === 'POST') {
      const html = normalize(await readBody(request)), id = String(++sequence); await writeFile(join(temporary, `${id}.html`), html); return send(201, 'application/json', JSON.stringify({ id, html }));
    }
    if (url.pathname === `${prefix}compose`) {
      response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src-elem 'self'; style-src-attr 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'");
      return send(200, 'text/html', await readFile(join(fixtures, 'content-compose.html'), 'utf8'));
    }
    // 読取側の境界を検証するため、テスト専用経路だけが DB 改ざんを再現する。
    // Chỉ đường dẫn dành cho test mô phỏng sửa DB để kiểm ranh giới lúc đọc.
    if (url.pathname === `${prefix}api/raw` && request.method === 'POST') {
      const id = String(++sequence); await writeFile(join(temporary, `${id}.html`), await readBody(request)); return send(201, 'application/json', JSON.stringify({ id }));
    }
    if (url.pathname === `${prefix}api/content` && request.method === 'GET') return send(200, 'application/json', JSON.stringify({ html: await readContent(url.searchParams.get('id')) }));
    if (url.pathname === `${prefix}static` || url.pathname === `${prefix}dynamic`) {
      const dynamic = url.pathname.endsWith('dynamic'), content = await readContent(url.searchParams.get('id'));
      const file = dynamic ? 'content-dynamic.html' : 'content-static.html';
      const template = await readFile(join(fixtures, file), 'utf8');
      response.setHeader('Content-Security-Policy', csp(dynamic, url.searchParams));
      const stylesheet = url.searchParams.has('missing-css') ? `${prefix}sdk/missing.css` : `${prefix}sdk/wasme-style.css`;
      return send(200, 'text/html', template.replace(/\{\{(CONTENT|STYLESHEET)\}\}/g, (_, name) => name === 'CONTENT' ? content : stylesheet));
    }
    const base = url.pathname.startsWith(`${prefix}sdk/`) ? distribution : fixtures;
    const relative = url.pathname.startsWith(`${prefix}sdk/`) ? url.pathname.slice(`${prefix}sdk/`.length) : url.pathname.startsWith(`${prefix}fixtures/`) ? url.pathname.slice(`${prefix}fixtures/`.length) : null;
    if (relative === null) return send(404, 'text/plain', 'not found');
    const path = resolve(base, relative); if (!path.startsWith(`${base}/`)) return send(404, 'text/plain', 'not found');
    const bytes = await readFile(path); response.writeHead(200, { 'Content-Type': mime[extname(path)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' }); response.end(bytes);
  } catch (error) { send(error.code === 'ENOENT' ? 404 : 400, 'application/json', JSON.stringify({ error: typeof error === 'string' ? error : error.message })); }
});
server.listen(port, '127.0.0.1', () => console.log(`Content fixture ready at ${origin}${prefix}`));
const close = () => server.close(async () => { await rm(temporary, { recursive: true, force: true }); process.exit(0); });
process.on('SIGTERM', close); process.on('SIGINT', close);
