import { describe, expect, it } from 'vitest';
import type { CommandContext, NodeRecord } from '../../../browser/src/api/types';
import { code, highlightCode } from '../src/index';

const leaf = (text: string): NodeRecord => ({ kind: 'text', attributes: {}, marks: [], text, children: 0 });
function context(text: string, from = 0, to = from, kind = 'code_block'): CommandContext {
  const root: NodeRecord = { kind: 'doc', attributes: {}, marks: [], text: null, children: 1 };
  const block: NodeRecord = { kind, attributes: {}, marks: [], text: null, children: 1 };
  return { revision: 0, schema: { version: 1, root: 'doc', nodes: {}, marks: {}, policy: { base_url: null, image_origins: [], media_origins: [] } },
    selection: { type: 'text', anchor: { path: [0, 0], offset: from }, head: { path: [0, 0], offset: to } },
    nodeAt: path => path.length === 0 ? root : path.length === 1 ? block : leaf(text), childrenAt: path => path.length === 0 ? [block] : [leaf(text)],
    subtree: path => path.length === 0 ? [root, block, leaf(text)] : path.length === 1 ? [block, leaf(text)] : [leaf(text)] };
}

describe('code commands', () => {
  it('preserves leading whitespace on Enter and places the caret after it', () => {
    const result = code().commands!.codeEnter!.execute(context('  let x = 1;', 12));
    expect(result.ok && result.value.steps).toEqual([{ type: 'replaceChildren', path: [0], from: 0, to: 1, insert: [leaf('  let x = 1;\n  ')] }]);
    expect(result.ok && result.value.selection).toEqual({ type: 'text', anchor: { path: [0, 0], offset: 15 }, head: { path: [0, 0], offset: 15 } });
  });
  it('indents selected lines without including a line whose start is the selection end', () => {
    const result = code().commands!.codeIndent!.execute(context('one\ntwo\nthree', 0, 8));
    expect(result.ok && result.value.steps).toEqual([{ type: 'replaceChildren', path: [0], from: 0, to: 1, insert: [leaf('  one\n  two\nthree')] }]);
    expect(result.ok && result.value.selection).toEqual({ type: 'text', anchor: { path: [0, 0], offset: 2 }, head: { path: [0, 0], offset: 12 } });
  });
  it('outdents tabs and spaces and preserves reverse selection direction', () => {
    const result = code().commands!.codeOutdent!.execute(context('\tone\n  two', 10, 0));
    expect(result.ok && result.value.steps).toEqual([{ type: 'replaceChildren', path: [0], from: 0, to: 1, insert: [leaf('one\ntwo')] }]);
    expect(result.ok && result.value.selection).toEqual({ type: 'text', anchor: { path: [0, 0], offset: 7 }, head: { path: [0, 0], offset: 0 } });
  });
  it('converts text blocks without trimming whitespace and exits into a paragraph', () => {
    const plugin = code();
    const converted = plugin.commands!.codeBlock!.execute(context('  a\n b  ', 2, 2, 'paragraph'));
    expect(converted.ok && converted.value.steps).toEqual([{ type: 'replaceChildren', path: [], from: 0, to: 1, insert: [{ kind: 'code_block', attributes: { language: 'plaintext' }, marks: [], text: null, children: 1 }, leaf('  a\n b  ')] }]);
    const exited = plugin.commands!.codeExit!.execute(context('x', 1));
    expect(exited.ok && exited.value.selection).toEqual({ type: 'text', anchor: { path: [1, 0], offset: 0 }, head: { path: [1, 0], offset: 0 } });
    expect(plugin.commands!.codeEnter!.state!(context('x', 0, 0, 'paragraph')).enabled).toBe(false);
    expect(plugin.commands!.codeLanguage!.execute(context('x'), 'shell').ok).toBe(false);
  });
  it('uses stored inline marks and rejects content that cannot become plaintext without loss', () => {
    const plugin = code();
    const inline = plugin.commands!.inlineCode!.execute({ ...context('text', 0, 0, 'paragraph'), storedMarks: [{ kind: 'strong', attributes: {} }] });
    expect(inline.ok && inline.value.storedMarks).toEqual([{ kind: 'strong', attributes: {} }, { kind: 'code', attributes: {} }]);
    const base = context('text', 0, 0, 'paragraph');
    expect(plugin.commands!.codeBlock!.execute({ ...base, childrenAt: () => [{ kind: 'image', attributes: { src: 'https://example.test/a.png' }, marks: [], text: null, children: 0 }] }).ok).toBe(false);
  });
  it('keeps a leading empty code line when pressing Enter at offset zero', () => {
    const result = code().commands!.codeEnter!.execute(context('\ntext', 0));
    expect(result.ok && result.value.steps).toEqual([{ type: 'replaceChildren', path: [0], from: 0, to: 1, insert: [leaf('\n\ntext')] }]);
  });
  it('indents multiple selected code blocks and retains a reverse selection', () => {
    const block: NodeRecord = { kind: 'code_block', attributes: {}, marks: [], text: null, children: 1 };
    const root: NodeRecord = { kind: 'doc', attributes: {}, marks: [], text: null, children: 2 };
    const base = context('one');
    const selection = { type: 'text', anchor: { path: [1, 0], offset: 3 }, head: { path: [0, 0], offset: 0 } } as const;
    const multiple: CommandContext = { ...base, selection,
      nodeAt: path => path.length === 0 ? root : path.length === 1 ? block : leaf(path[0] === 0 ? 'one' : 'two'),
      childrenAt: path => path.length === 0 ? [block, block] : [leaf(path[0] === 0 ? 'one' : 'two')],
      subtree: () => [root, block, leaf('one'), block, leaf('two')] };
    const plugin = code();
    const result = plugin.commands!.codeIndent!.execute(multiple);
    expect(result.ok && result.value.steps).toEqual([
      { type: 'replaceChildren', path: [0], from: 0, to: 1, insert: [leaf('  one')] },
      { type: 'replaceChildren', path: [1], from: 0, to: 1, insert: [leaf('  two')] },
    ]);
    expect(result.ok && result.value.selection).toEqual({ type: 'text', anchor: { path: [1, 0], offset: 5 }, head: { path: [0, 0], offset: 2 } });
    expect(plugin.commands!.codeEnter!.state!(multiple).enabled).toBe(false);
  });
});

describe('view-only highlighting', () => {
  it.each(['plaintext', 'rust', 'javascript', 'typescript', 'html', 'css', 'json', 'python'])('preserves exact source for %s', async language => {
    const source = '  <script>\nconst x = "<&>"; // text\n\t</script>\n';
    const result = await highlightCode(source, language);
    expect(result.ok && result.value.map(span => span.text).join('')).toBe(source);
  });
  it('recognizes tokens without interpreting markup or executing source', async () => {
    const result = await highlightCode('const x = "<img>"; // hi', 'javascript');
    expect(result.ok && result.value).toContainEqual({ kind: 'keyword', text: 'const' });
    expect(result.ok && result.value).toContainEqual({ kind: 'string', text: '"<img>"' });
    expect((await highlightCode('x', 'shell')).ok).toBe(false);
  });
});
