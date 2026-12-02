import { readFileSync } from 'node:fs';
import { beforeAll, expect, it } from 'vitest';
import { initSync } from '../../../wasm/pkg/wasm_editor.js';
import { createCore } from '../../../browser/src/api/runtime';
import type { CommandContext, NodeRecord, Schema, View } from '../../../browser/src/api/types';
import { writing, countText } from '../src/index';
import { languageTools } from '../../localization/src/index';

beforeAll(() => { initSync({ module: readFileSync(new URL('../../../wasm/pkg/wasm_editor_bg.wasm', import.meta.url)) }); });
function harness(html: string, plugins = [writing()]) {
  const core = createCore({ html, plugins }); let time = 0;
  const context = (): CommandContext => {
    const view = JSON.parse(core.getView()) as View; const records = new Map<string, { record: NodeRecord; from: number; to: number }>(); let index = 0;
    const visit = (path: number[]) => { const from = index, record = view.document[index++]!; for (let child = 0; child < record.children; child++) visit([...path, child]); records.set(path.join('/'), { record, from, to: index }); };
    visit([]);
    return { revision: view.revision, selection: view.selection, schema: JSON.parse(core.getSchema()) as Schema, nodeAt: path => records.get(path.join('/'))!.record, childrenAt: path => Array.from({ length: records.get(path.join('/'))!.record.children }, (_, child) => records.get([...path, child].join('/'))!.record), subtree: path => { const range = records.get(path.join('/'))!; return view.document.slice(range.from, range.to); } };
  };
  return { core, context, caret(path: number[], offset: number) { core.dispatch(JSON.stringify({ version: 1, revision: context().revision, kind: 'command', timestampMs: 0, steps: [], selection: { type: 'text', anchor: { path, offset }, head: { path, offset } } })); },
    run(name: string, value?: string) { const command = plugins.flatMap(plugin => Object.entries(plugin.commands ?? {})).find(([key]) => key === name)?.[1]; if (!command) throw new Error('UNKNOWN_COMMAND'); const result = command.execute(context(), value); if (!result.ok) throw new Error(result.error.code); return core.dispatch(JSON.stringify({ version: 1, revision: context().revision, kind: 'command', timestampMs: ++time, selection: result.value.selection ?? null, steps: result.value.steps })); },
    html: (): string => JSON.parse(core.getHTML()).content, close: () => { core.destroy(); core.free(); } };
}
it('autoformat creates semantic heading and immediate Undo keeps the typed marker', () => {
  const h = harness('<p>## </p>');
  try { h.caret([0, 0], 3); h.run('writingAutoformat'); expect(h.html()).toBe('<h2></h2>'); h.core.undo(); expect(h.html()).toBe('<p>## </p>'); } finally { h.close(); }
});
it('automatic list wraps the paragraph and keeps a valid caret', () => {
  const h = harness('<p>- </p>');
  try { h.caret([0, 0], 2); h.run('writingAutoformat'); expect(h.html()).toBe('<ul><li><p></p></li></ul>'); expect(h.context().selection).toEqual({ type: 'text', anchor: { path: [0, 0, 0, 0], offset: 0 }, head: { path: [0, 0, 0, 0], offset: 0 } }); } finally { h.close(); }
});
it('automatic inline formatting and links preserve the following space', () => {
  for (const [input, output] of [['**bold** ', '<p><strong>bold</strong> </p>'], ['https://example.org ', '<p><a href="https://example.org" rel="noopener noreferrer">https://example.org</a> </p>']]) {
    const h = harness(`<p>${input}</p>`); try { h.caret([0, 0], input!.length); h.run('writingAutoformat'); expect(h.html()).toBe(output); } finally { h.close(); }
  }
});
it('bounded replacement can be disabled and never rewrites code or protected text', () => {
  const h = harness('<p>(c) </p>');
  try { h.caret([0, 0], 4); h.run('toggleTextReplacement'); h.run('writingAutoformat'); expect(h.html()).toBe('<p>(c) </p>'); h.run('toggleTextReplacement'); h.run('writingAutoformat'); expect(h.html()).toBe('<p>© </p>'); } finally { h.close(); }
  for (const html of ['<pre><code>(c) </code></pre>', '<p data-protected="true">(c) </p>']) {
    const sample = harness(html); try { sample.caret([0, 0], 4); const before = sample.html(); sample.run('writingAutoformat'); expect(sample.html()).toBe(before); } finally { sample.close(); }
  }
});
it('slash heading conversion removes only the trigger and is reversible', () => {
  const h = harness('<p>/</p>');
  try { h.caret([0, 0], 1); h.run('slashCommand', 'heading1'); expect(h.html()).toBe('<h1></h1>'); h.core.undo(); expect(h.html()).toBe('<p>/</p>'); } finally { h.close(); }
});
it('document language metadata and text direction use checked schema registrations', () => {
  const h = harness('<p>Hello</p>', [writing(), languageTools()]);
  try {
    h.run('contentLanguage', 'vi'); h.run('contentDirection', 'rtl');
    expect(h.html()).toContain('lang="vi"'); expect(h.html()).toContain('dir="rtl"');
    const ctx = h.context(); h.core.dispatch(JSON.stringify({ version: 1, revision: ctx.revision, kind: 'command', timestampMs: 2, steps: [], selection: { type: 'text', anchor: { path: [0, 0], offset: 0 }, head: { path: [0, 0], offset: 5 } } }));
    h.run('textLanguage', 'ja'); h.run('textDirection', 'ltr');
    expect(h.html()).toContain('lang="ja"'); expect(h.html()).toContain('dir="ltr"');
    expect(() => h.run('contentLanguage', 'not a tag')).toThrow('INVALID_LANGUAGE');
  } finally { h.close(); }
});
it('statistics count extended graphemes and wordlike Unicode segments', () => {
  expect(countText('a\u0301👩‍💻')).toEqual({ words: 1, characters: 2 });
  expect(countText('Xin chào!', 'vi')).toEqual({ words: 2, characters: 9 });
});
