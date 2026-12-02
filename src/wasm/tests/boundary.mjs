import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import init, { CoreHandle } from '../pkg/wasm_editor.js';

await init({ module_or_path: await readFile(new URL('../pkg/wasm_editor_bg.wasm', import.meta.url)) });
const parse = JSON.parse;
function transaction(handle, insert) {
  const view = parse(handle.getView());
  return JSON.stringify({ version: 1, revision: view.revision, kind: 'typing', timestampMs: 1, selection: null, steps: [{ type: 'replaceText', path: view.selection.anchor.path, from: 0, to: 0, insert }] });
}
function dispose(handle) { handle.destroy(); handle.free(); }

test('actual Wasm rejects lone surrogates before string conversion and preserves committed content', () => {
  assert.throws(() => new CoreHandle('', '\ud800'), (error) => error === 'INVALID_ENCODING');
  assert.throws(() => new CoreHandle('\udfff', '<p>ok</p>'), (error) => error === 'INVALID_ENCODING');
  const handle = new CoreHandle('', '<p>é 🌍</p>');
  try {
    const before = handle.getSnapshot();
    assert.throws(() => handle.setHTML('\udfff'), (error) => error === 'INVALID_ENCODING');
    assert.throws(() => handle.dispatch('\ud800'), (error) => error === 'INVALID_ENCODING');
    assert.throws(() => handle.dispatch(transaction(handle, '\ud800')), (error) => error === 'INVALID_ENCODING');
    assert.equal(handle.getSnapshot(), before);
  } finally { dispose(handle); }
});
test('actual Wasm edits deliver local payload, Unicode, undo, redo and snapshot round-trip', () => {
  const handle = new CoreHandle('', '<p>Hello</p><p>Untouched</p>');
  try {
    const before = handle.getHTML();
    const snapshot = handle.getSnapshot();
    const delta = parse(handle.dispatch(transaction(handle, '👩‍💻')));
    assert.equal(delta.deltas[0].insert, '👩‍💻');
    assert.equal(delta.deltas[0].type, 'text');
    assert.equal(Object.hasOwn(delta, 'document'), false);
    assert.match(parse(handle.getHTML()).content, /👩‍💻Hello/);
    handle.undo();
    assert.equal(handle.getHTML(), before);
    handle.redo();
    assert.match(parse(handle.getHTML()).content, /👩‍💻Hello/);
    handle.setSnapshot(snapshot);
    assert.equal(handle.getHTML(), before);
    assert.throws(() => handle.undo(), (error) => error === 'HISTORY_EMPTY');
  } finally { dispose(handle); }
});
test('actual Wasm runs HTML and Markdown policy without retaining active contents', () => {
  const handle = new CoreHandle('', '<script>secret</script><p><strong>safe</strong></p><svg><script>bad</script></svg>');
  try {
    const html = parse(handle.getHTML()).content;
    assert.match(html, /<strong>safe<\/strong>/);
    assert.doesNotMatch(html, /script|secret|svg|bad/);
    handle.setMarkdown('**new**\n\n<script>secret</script>');
    assert.match(parse(handle.getHTML()).content, /<strong>new<\/strong>/);
    assert.doesNotMatch(parse(handle.getHTML()).content, /script|secret/);
    assert.match(parse(handle.getMarkdown()).content, /new/);
  } finally { dispose(handle); }
});
test('actual Wasm keeps instances independent and destroyed handles reject reads and writes', () => {
  const first = new CoreHandle('', '<p>first</p>');
  const second = new CoreHandle('', '<p>second</p>');
  try {
    first.dispatch(transaction(first, 'X'));
    assert.equal(parse(second.getHTML()).content, '<p>second</p>');
    first.destroy();
    first.destroy();
    assert.throws(() => first.getView(), (error) => error === 'DESTROYED');
    assert.throws(() => first.setHTML('<p>other</p>'), (error) => error === 'DESTROYED');
    assert.equal(parse(second.getHTML()).content, '<p>second</p>');
  } finally { dispose(first); dispose(second); }
});
test('actual Wasm grapheme navigation crosses marks without crossing blocks', () => {
  const handle = new CoreHandle('', '<p>a<strong>́</strong>👩‍💻</p><p>other</p>');
  try {
    assert.equal(handle.graphemeBoundary(JSON.stringify({ paths: [[0,0],[0,1],[0,2]], offset: 0, forward: true })), 2);
    assert.throws(() => handle.graphemeBoundary(JSON.stringify({ paths: [[0,2],[1,0]], offset: 0, forward: true })), (error) => error === 'INVALID_POSITION');
  } finally { dispose(handle); }
});
test('actual Wasm never applies a transaction from a replaced document or restored snapshot', () => {
  const handle = new CoreHandle('', '<p>A</p>');
  try {
    const stale = transaction(handle, 'X');
    const snapshot = handle.getSnapshot();
    handle.setHTML('<p>B</p>');
    assert.throws(() => handle.dispatch(stale), (error) => error === 'STALE_REVISION');
    assert.equal(parse(handle.getHTML()).content, '<p>B</p>');
    const replaced = transaction(handle, 'Y');
    handle.setSnapshot(snapshot);
    assert.throws(() => handle.dispatch(replaced), (error) => error === 'STALE_REVISION');
    assert.equal(parse(handle.getHTML()).content, '<p>A</p>');
    handle.dispatch(transaction(handle, 'Z'));
    assert.equal(parse(handle.getHTML()).content, '<p>ZA</p>');
  } finally { dispose(handle); }
});
