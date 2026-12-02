import { readFile } from 'node:fs/promises';
import { beforeAll, describe, expect, it } from 'vitest';
import init, { CoreHandle } from '../../../wasm/pkg/wasm_editor.js';
import type { CommandContext, CommandOperation, NodeRecord, Selection, View } from '../../../browser/src/api/types';
import { clearClipboard, dropClipboard, pasteClipboard, selectClipboard } from '../../../browser/src/input/clipboard-fragment';
import { clipboard, detectsMarkdown } from '../src/index';

beforeAll(async () => { await init({ module_or_path: await readFile(new URL('../../../wasm/pkg/wasm_editor_bg.wasm', import.meta.url)) }); });
const range = (from: number, to: number, path: readonly number[] = [0, 0]): Selection => ({ type: 'text', anchor: { path, offset: from }, head: { path, offset: to } });
function fixture(html: string) {
  const handle = new CoreHandle('', html);
  function context(selection?: Selection): CommandContext {
    const view: View = JSON.parse(handle.getView()), records = new Map<string, readonly NodeRecord[]>(); let cursor = 0;
    function visit(path: readonly number[]) { const start = cursor++, record = view.document[start]!; for (let index = 0; index < record.children; index++) visit([...path, index]); records.set(path.join('/'), view.document.slice(start, cursor)); }
    visit([]);
    return { revision: view.revision, selection: selection ?? view.selection, schema: JSON.parse(handle.getSchema()), nodeAt: path => records.get(path.join('/'))![0]!, subtree: path => records.get(path.join('/'))!, childrenAt: path => Array.from({ length: records.get(path.join('/'))![0]!.children }, (_, index) => records.get([...path, index].join('/'))![0]!) };
  }
  function apply(operation: CommandOperation) { handle.dispatch(JSON.stringify({ version: 1, revision: context().revision, kind: 'paste', timestampMs: 1, steps: operation.steps, selection: operation.selection ?? null })); }
  return { handle, context, apply, html: () => JSON.parse(handle.getHTML()).content as string, close: () => { handle.destroy(); handle.free(); } };
}

describe('clipboard fragments through real Rust transactions', () => {
  it('copies only selected marked text and inline atoms, not adjacent text', () => {
    const f = fixture('<p>before<strong>bold</strong><br><em>after</em>end</p>');
    try {
      const context = f.context({ type: 'text', anchor: { path: [0, 1], offset: 1 }, head: { path: [0, 3], offset: 2 } });
      const copied = selectClipboard(context); if (!copied.ok) throw new Error(copied.error.code);
      expect(copied.value.text).toBe('old\naf');
      expect(copied.value.document.filter(record => record.text !== null).map(record => record.text)).toEqual(['old', 'af']);
      expect(copied.value.document.some(record => record.kind === 'hard_break')).toBe(true);
      expect(copied.value.document.find(record => record.text === 'old')!.marks).toContainEqual({ kind: 'strong', attributes: {} });
      expect(f.html()).toContain('before'); expect(JSON.parse(f.handle.getView()).undo).toBe(0);
    } finally { f.close(); }
  });

  it('keeps nested list wrappers and excludes unselected list items', () => {
    const f = fixture('<ul><li><p>hidden</p></li><li><p>selected</p></li></ul>');
    try {
      const copied = selectClipboard(f.context(range(0, 8, [0, 1, 0, 0]))); if (!copied.ok) throw new Error(copied.error.code);
      expect(copied.value.text).toBe('selected');
      expect(copied.value.document.map(record => record.kind)).toEqual(['doc', 'bullet_list', 'list_item', 'paragraph', 'text']);
    } finally { f.close(); }
  });

  it('cuts across marks without changing protected unselected paragraphs and undoes once', () => {
    const f = fixture('<p><strong>ab</strong><em>cd</em>ef</p><p data-protected="true">keep</p>');
    try {
      const result = clearClipboard(f.context({ type: 'text', anchor: { path: [0, 0], offset: 1 }, head: { path: [0, 2], offset: 1 } })); if (!result.ok) throw new Error(result.error.code);
      f.apply(result.value); expect(f.context().childrenAt([0]).map(record => record.text).join('')).toBe('af'); expect(f.html()).toContain('keep');
      f.handle.undo(); expect(f.context().childrenAt([0]).map(record => record.text).join('')).toBe('abcdef');
    } finally { f.close(); }
  });

  it('joins sibling paragraph boundaries after Cut without retaining the selected middle block', () => {
    const f = fixture('<p>ab</p><p>middle</p><p>ef</p>');
    try {
      const result = clearClipboard(f.context({ type: 'text', anchor: { path: [0, 0], offset: 1 }, head: { path: [2, 0], offset: 1 } })); if (!result.ok) throw new Error(result.error.code);
      f.apply(result.value); expect(f.html()).toBe('<p>af</p>');
      f.handle.undo(); expect(f.html()).toBe('<p>ab</p><p>middle</p><p>ef</p>');
    } finally { f.close(); }
  });

  it('preserves selected anchor identifiers and link marks through core serialization', () => {
    const f = fixture('<p id="marker"><a href="#marker"><strong>selected</strong></a></p><p>outside</p>');
    const destination = fixture('<p></p>');
    try {
      const copied = selectClipboard(f.context(range(0, 8))); if (!copied.ok) throw new Error(copied.error.code);
      destination.apply({ steps: [{ type: 'replaceChildren', path: [], from: 0, to: 1, insert: copied.value.document.slice(1) }], selection: range(0, 0) });
      expect(destination.html()).toContain('id="marker"'); expect(destination.html()).toContain('href="#marker"'); expect(destination.html()).not.toContain('outside');
    } finally { destination.close(); f.close(); }
  });

  it('normalizes inherited document language and direction without overriding explicit blocks or target document', () => {
    const f = fixture('<p lang="vi">A</p><p>B</p>'), destination = fixture('<p></p>');
    try {
      f.apply({ steps: [{ type: 'setAttributes', path: [], attributes: { lang: 'ja', dir: 'rtl' } }] });
      const copied = selectClipboard(f.context({ type: 'text', anchor: { path: [0, 0], offset: 0 }, head: { path: [1, 0], offset: 1 } })); if (!copied.ok) throw new Error(copied.error.code);
      expect(copied.value.document[0]!.attributes).toEqual({});
      expect(copied.value.document.filter(record => record.kind === 'paragraph').map(record => record.attributes)).toEqual([{ lang: 'vi', dir: 'rtl' }, { lang: 'ja', dir: 'rtl' }]);
      destination.apply({ steps: [{ type: 'setAttributes', path: [], attributes: { lang: 'en', dir: 'ltr' } }] });
      const pasted = pasteClipboard(destination.context(range(0, 0)), copied.value.document); if (!pasted.ok) throw new Error(pasted.error.code);
      destination.apply(pasted.value); expect(destination.context().nodeAt([]).attributes).toEqual({ lang: 'en', dir: 'ltr' }); expect(destination.html()).toContain('lang="ja"');
    } finally { destination.close(); f.close(); }
  });

  it('replaces an inline atom through the generic rich paste callback and inserts at a block atom boundary', () => {
    const f = fixture('<p>A<br>B</p>'), source = fixture('<p><strong>X</strong></p>'), block = fixture('<p>A</p><hr><p>B</p>');
    try {
      const copied = selectClipboard(source.context(range(0, 1))); if (!copied.ok) throw new Error(copied.error.code);
      const replaced = clipboard().clipboard!.paste(f.context(range(0, 1, [0, 1])), copied.value.document, 'X'); if (!replaced.ok) throw new Error(replaced.error.code);
      f.apply(replaced.value); expect(f.html()).toBe('<p>A<strong>X</strong>B</p>');
      const dropped = dropClipboard(block.context(), copied.value.document, { path: [1], offset: 1 }); if (!dropped.ok) throw new Error(dropped.error.code);
      block.apply(dropped.value); expect(block.html()).toContain('<hr><p><strong>X</strong></p><p>B</p>');
    } finally { block.close(); source.close(); f.close(); }
  });

  it('copies and replaces a selected image widget together with its caption, never leaving a caption-only figure', () => {
    const source = fixture('<p><strong>X</strong></p>');
    try {
      const incoming = selectClipboard(source.context(range(0, 1))); if (!incoming.ok) throw new Error(incoming.error.code);
      for (const caption of [true, false]) {
        const f = fixture(`<figure data-node-type="image_block"><img src="/picture.png">${caption ? '<figcaption>Caption</figcaption>' : ''}</figure><p>Tail</p>`);
        try {
          const selection: Selection = { type: 'text', anchor: { path: [0, 0], offset: 0 }, head: caption ? { path: [0, 1, 0], offset: 0 } : { path: [0, 0], offset: 1 } };
          const copied = selectClipboard(f.context(selection)); if (!copied.ok) throw new Error(copied.error.code);
          if (caption) {
            expect(copied.value.text).toContain('Caption');
            const copiedCaption = selectClipboard(f.context(range(0, 7, [0, 1, 0]))); if (!copiedCaption.ok) throw new Error(copiedCaption.error.code);
            expect(copiedCaption.value.document.map(record => record.kind)).toEqual(['doc', 'paragraph', 'text']);
          }
          const result = pasteClipboard(f.context(selection), incoming.value.document); if (!result.ok) throw new Error(result.error.code);
          f.apply(result.value); expect(f.html()).not.toContain('<figure'); expect(f.html()).not.toContain('Caption'); expect(f.html()).toContain('<strong>X</strong>Tail');
          f.handle.undo(); expect(f.html()).toContain('<figure');
        } finally { f.close(); }
      }
    } finally { source.close(); }
  });

  it('maps a same-leaf move past its removed source and restores it with one Undo', () => {
    const f = fixture('<p>abcdef</p>');
    try {
      const context = f.context(range(1, 3)), copied = selectClipboard(context); if (!copied.ok) throw new Error(copied.error.code);
      const moved = dropClipboard(context, copied.value.document, { path: [0, 0], offset: 5 }, context.selection); if (!moved.ok) throw new Error(moved.error.code);
      f.apply(moved.value); expect(f.context().childrenAt([0]).map(record => record.text).join('')).toBe('adebcf');
      expect(JSON.parse(f.handle.getView()).undo).toBe(1);
      f.handle.undo(); expect(f.html()).toBe('<p>abcdef</p>');
    } finally { f.close(); }
  });

  it('copies without deleting source, rejects an internal target or invalid target before writes', () => {
    const f = fixture('<p>abcdef</p>');
    try {
      const context = f.context(range(1, 3)), copied = selectClipboard(context); if (!copied.ok) throw new Error(copied.error.code);
      expect(dropClipboard(context, copied.value.document, { path: [0, 0], offset: 2 }, context.selection).ok).toBe(false);
      expect(dropClipboard(context, copied.value.document, { path: [999, 0], offset: 0 }, context.selection).ok).toBe(false);
      expect(f.html()).toBe('<p>abcdef</p>');
      const copiedDrop = dropClipboard(context, copied.value.document, { path: [0, 0], offset: 6 }); if (!copiedDrop.ok) throw new Error(copiedDrop.error.code);
      f.apply(copiedDrop.value); expect(f.context().childrenAt([0]).map(record => record.text).join('')).toBe('abcdefbc');
    } finally { f.close(); }
  });

  it('retains table shape while excluding text in unselected cells from a text fragment', () => {
    const f = fixture('<table><tr><td><p>A</p></td><td><p>secret</p></td></tr></table>');
    try {
      const copied = selectClipboard(f.context(range(0, 1, [0, 0, 0, 0, 0]))); if (!copied.ok) throw new Error(copied.error.code);
      expect(copied.value.document.filter(record => record.kind === 'cell')).toHaveLength(2);
      expect(copied.value.document.some(record => record.text === 'secret')).toBe(false);
      const destination = fixture('<p>x</p>');
      try {
        destination.apply({ steps: [{ type: 'replaceChildren', path: [], from: 0, to: 1, insert: copied.value.document.slice(1) }], selection: range(0, 0, [0, 0, 0, 0, 0]) });
        expect(destination.html()).toContain('<table>'); expect(destination.html()).not.toContain('secret');
      } finally { destination.close(); }
    } finally { f.close(); }
  });

  it('rejects a protected target atomically without deleting the moving source', () => {
    const f = fixture('<p>source</p><p data-protected="true">target</p>');
    try {
      const context = f.context(range(0, 6)), copied = selectClipboard(context); if (!copied.ok) throw new Error(copied.error.code);
      const moved = dropClipboard(context, copied.value.document, { path: [1, 0], offset: 3 }, context.selection); if (!moved.ok) throw new Error(moved.error.code);
      const before = f.html(); expect(() => f.apply(moved.value)).toThrow(); expect(f.html()).toBe(before);
    } finally { f.close(); }
  });
});

describe('optional Markdown detection', () => {
  it('has a separate toggle and never needs clipboard permissions for explicit text commands', () => {
    const f = fixture('<p>x</p>');
    try {
      const plugin = clipboard(), context = f.context(range(1, 1));
      expect(plugin.clipboard!.paste(context, null, '# Heading')).toMatchObject({ ok: true, value: { content: { format: 'markdown' } } });
      plugin.commands!.toggleMarkdownPaste!.execute(context);
      expect(plugin.clipboard!.paste(context, null, '# Heading')).toMatchObject({ ok: true, value: { content: { format: 'text' } } });
      expect(plugin.commands!.pastePlainText!.execute(context, '**plain**')).toMatchObject({ ok: true, value: { content: { text: '**plain**', format: 'text' } } });
      expect(clipboard({ markdownPaste: false }).clipboard!.paste(context, null, '# Heading')).toMatchObject({ ok: true, value: { content: { format: 'text' } } });
      expect(detectsMarkdown('A\tB\nC\tD')).toBe(false); expect(detectsMarkdown('ordinary prose')).toBe(false);
      expect(plugin.commands!.pastePlainText!.execute(context).ok).toBe(false);
    } finally { f.close(); }
  });
});
