import { expect, test } from '@playwright/test';
import { installEditorDom } from '../helpers/editor-dom';
import type { Page } from '@playwright/test';

test.beforeEach(async ({ page }) => { await installEditorDom(page); });

async function html(page: Page): Promise<string> {
  return page.evaluate(() => { const result = window.acceptance.editor.getHTML(); if (!result.ok) throw new Error(result.error.code); return result.value.content; });
}
async function select(page: Page, anchor: number[], anchorOffset: number, head = anchor, headOffset = anchorOffset): Promise<void> {
  await page.evaluate(({ anchor, anchorOffset, head, headOffset }) => {
    const element = window.acceptance.editor.surface;
    element.focus();
    const leaf = (path: number[]) => { let node = element.firstElementChild!; for (const index of path) node = node.children[index]!; const walk = document.createTreeWalker(node, NodeFilter.SHOW_TEXT); return walk.nextNode()!; };
    window.editorDom.selection(window.acceptance.editor.surface)!.setBaseAndExtent(leaf(anchor), anchorOffset, leaf(head), headOffset);
  }, { anchor, anchorOffset, head, headOffset });
}

test.beforeEach(async ({ page }) => {
  await page.goto('/?case=empty');
  await expect(page.getByRole('textbox', { name: 'Document editor' })).toHaveAttribute('contenteditable', 'true');
});

test('typing, Unicode deletion and undo keep untouched DOM and export committed content', async ({ page }) => {
  await page.evaluate(() => window.acceptance.editor.setHTML('<p>Hello</p><p>Untouched</p>'));
  await select(page, [0, 0], 0);
  const untouched = await page.locator('[data-we-node=paragraph]').nth(1).elementHandle();
  await page.keyboard.insertText('👩‍💻');
  expect(await html(page)).toBe('<p>👩‍💻Hello</p><p>Untouched</p>');
  expect(await untouched!.evaluate(node => node === window.acceptance.editor.surface.querySelectorAll('[data-we-node=paragraph]')[1])).toBe(true);
  await page.keyboard.press('Backspace');
  expect(await html(page)).toBe('<p>Hello</p><p>Untouched</p>');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  expect(await html(page)).toBe('<p>👩‍💻Hello</p><p>Untouched</p>');
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  expect(await html(page)).toBe('<p>Hello</p><p>Untouched</p>');
  const events = await page.evaluate(() => window.acceptance.events);
  expect(events.some(event => event.deltas.some(delta => delta.type === 'text' && delta.insert === '👩‍💻'))).toBe(true);
  expect(events.every(event => !Object.hasOwn(event, 'document'))).toBe(true);
});

test('Enter, hard break and block-boundary deletion preserve HTML semantics and undo', async ({ page }) => {
  const surface = page.getByRole('textbox', { name: 'Document editor' });
  await surface.focus();
  await page.keyboard.insertText('First');
  await page.keyboard.press('Enter');
  await page.keyboard.insertText('Second');
  expect(await html(page)).toBe('<p>First</p><p>Second</p>');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.insertText('Third');
  expect(await html(page)).toBe('<p>First</p><p>Second<br>Third</p>');
  await select(page, [1, 0], 0);
  await page.keyboard.press('Backspace');
  expect(await html(page)).toBe('<p>FirstSecond<br>Third</p>');
  await page.evaluate(() => window.acceptance.editor.undo());
  expect(await html(page)).toBe('<p>First</p><p>Second<br>Third</p>');
});

test('reverse selection replacement and inline rich import remain one undoable mutation', async ({ page }) => {
  await page.evaluate(() => window.acceptance.editor.setHTML('<p>hello world</p>'));
  await select(page, [0, 0], 11, [0, 0], 6);
  await page.keyboard.insertText('Việt Nam');
  expect(await html(page)).toBe('<p>hello Việt Nam</p>');
  await page.evaluate(() => window.acceptance.editor.undo());
  expect(await html(page)).toBe('<p>hello world</p>');
  await select(page, [0, 0], 6, [0, 0], 11);
  const result = await page.evaluate(() => window.acceptance.editor.importContent('<p><strong>safe</strong><script>bad</script></p>', 'html'));
  expect(result.ok).toBe(true);
  expect(await html(page)).toBe('<p>hello <strong>safe</strong></p>');
  await page.evaluate(() => window.acceptance.editor.undo());
  expect(await html(page)).toBe('<p>hello world</p>');
});

test('synthetic composition commits once, rejects busy host writes and restores failed input', async ({ page }) => {
  await page.evaluate(() => window.acceptance.editor.setHTML('<p>a</p>'));
  await select(page, [0, 0], 1);
  const result = await page.evaluate(() => {
    const surface = window.acceptance.editor.surface;
    surface.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' }));
    const busy = window.acceptance.editor.setHTML('<p>wrong</p>');
    const text = surface.querySelector('[data-we-node=text]')!.firstChild!;
    text.textContent = 'a漢字';
    surface.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertCompositionText', isComposing: true, data: '漢字' }));
    const committed = window.acceptance.editor.getHTML();
    surface.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '漢字' }));
    surface.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertCompositionText', data: '漢字' }));
    return { busy, committed, events: window.acceptance.events.length };
  });
  expect(result.busy.ok).toBe(false);
  if (!result.busy.ok) expect(result.busy.error.code).toBe('BUSY');
  expect(result.committed.ok && result.committed.value.content).toBe('<p>a</p>');
  expect(await html(page)).toBe('<p>a漢字</p>');
  await page.evaluate(() => window.acceptance.editor.undo());
  expect(await html(page)).toBe('<p>a</p>');
  await page.evaluate(() => window.acceptance.editor.setHTML('<p data-protected="true">locked</p>'));
  await select(page, [0, 0], 1);
  await page.evaluate(() => {
    const surface = window.acceptance.editor.surface;
    surface.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    surface.querySelector('[data-we-node=text]')!.firstChild!.textContent = 'tampered';
    surface.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: 'tampered' }));
    surface.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertCompositionText' }));
  });
  expect(await html(page)).toBe('<p data-protected="true">locked</p>');
  await expect(page.getByRole('textbox')).toHaveText('locked');
});

test('readonly, reentrancy, stale transactions and destroy cannot silently mutate content', async ({ page }) => {
  const result = await page.evaluate(() => {
    const editor = window.acceptance.editor;
    editor.setHTML('<p>A</p>');
    const state = editor.getState();
    editor.setReadOnly(true);
    const denied = editor.setHTML('<p>B</p>');
    editor.setReadOnly(false);
    let nested = '';
    const off = editor.on('documentChange', () => { const value = editor.setHTML('<p>nested</p>'); if (!value.ok) nested = value.error.code; });
    editor.setHTML('<p>C</p>'); off();
    const content = editor.getHTML();
    editor.destroy(); editor.destroy();
    return { state, denied, nested, content, destroyed: editor.getHTML() };
  });
  expect(result.denied.ok).toBe(false);
  expect(result.nested).toBe('BUSY');
  expect(result.content.ok && result.content.value.content).toBe('<p>C</p>');
  expect(result.destroyed.ok).toBe(false);
  if (!result.destroyed.ok) expect(result.destroyed.error.code).toBe('DESTROYED');
  await expect(page.locator('#editor')).toBeEmpty();
});

test('a stale transaction after replacement is rejected and select-all maps surface boundaries', async ({ page }) => {
  await page.evaluate(() => window.acceptance.editor.setHTML('<p>First</p><p>Second</p>'));
  const stale = await page.evaluate(() => {
    const selection = window.acceptance.editor.getSelection();
    if (!selection.ok) throw new Error(selection.error.code);
    window.acceptance.editor.setHTML('<p>New</p>');
    return window.acceptance.editor.dispatch({ version: 1, revision: selection.value.revision, kind: 'command', timestampMs: 0, selection: null, steps: [{ type: 'replaceText', path: [0, 0], from: 0, to: 0, insert: 'WRONG' }] });
  });
  expect(stale.ok).toBe(false);
  if (!stale.ok) expect(stale.error.code).toBe('STALE_REVISION');
  await page.getByRole('textbox', { name: 'Document editor' }).focus();
  await page.keyboard.press('Meta+a');
  await page.keyboard.insertText('Replaced');
  expect(await html(page)).toBe('<p>Replaced</p>');
});

test('post-commit render failure recovers from core, and unrecoverable views stop further edits', async ({ page }) => {
  await page.evaluate(() => window.acceptance.editor.setHTML('<p>a</p>'));
  await select(page, [0, 0], 1);
  const recovered = await page.evaluate(() => {
    const text = window.acceptance.editor.surface.querySelector('[data-we-node=text]')!.firstChild as Text;
    text.replaceData = () => { throw new Error('injected-render-failure'); };
    const state = window.acceptance.editor.getSelection();
    if (!state.ok) throw new Error(state.error.code);
    return window.acceptance.editor.dispatch({ version: 1, revision: state.value.revision, kind: 'command', timestampMs: 0, selection: null, steps: [{ type: 'replaceText', path: [0, 0], from: 1, to: 1, insert: 'b' }] });
  });
  expect(recovered.ok).toBe(true);
  expect(await html(page)).toBe('<p>ab</p>');
  await expect(page.getByRole('textbox')).toHaveText('ab');
  const failed = await page.evaluate(() => {
    const surface = window.acceptance.editor.surface;
    const text = surface.querySelector('[data-we-node=text]')!.firstChild as Text;
    text.replaceData = () => { throw new Error('injected-render-failure'); };
    surface.replaceChildren = () => { throw new Error('injected-recovery-failure'); };
    const state = window.acceptance.editor.getSelection();
    if (!state.ok) throw new Error(state.error.code);
    const commit = window.acceptance.editor.dispatch({ version: 1, revision: state.value.revision, kind: 'command', timestampMs: 0, selection: null, steps: [{ type: 'replaceText', path: [0, 0], from: 2, to: 2, insert: 'c' }] });
    const denied = window.acceptance.editor.setHTML('<p>wrong</p>');
    return { commit, denied, content: window.acceptance.editor.getHTML() };
  });
  expect(failed.commit.ok).toBe(false);
  if (!failed.commit.ok) expect(failed.commit.error.code).toBe('RENDER_FAILED');
  expect(failed.denied.ok).toBe(false);
  if (!failed.denied.ok) expect(failed.denied.error.code).toBe('FAILED');
  expect(failed.content.ok && failed.content.value.content).toBe('<p>abc</p>');
  await expect(page.getByRole('textbox')).toHaveAttribute('contenteditable', 'false');
});

test('pending native input blocks host writes and applies only to its captured revision', async ({ page }) => {
  const result = await page.evaluate(() => {
    const editor = window.acceptance.editor;
    editor.setHTML('<p>old</p>');
    const surface = window.acceptance.editor.surface;
    const text = surface.querySelector('[data-we-node=text]')!.firstChild!;
    window.editorDom.selection(window.acceptance.editor.surface)!.setBaseAndExtent(text, 3, text, 3);
    surface.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, inputType: 'insertText', data: 'X' }));
    text.textContent = 'oldX';
    const busy = editor.setHTML('<p>new</p>');
    surface.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: 'X' }));
    const committed = editor.getHTML();
    editor.setHTML('<p>new</p>');
    surface.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: 'X' }));
    return { busy, committed, latest: editor.getHTML() };
  });
  expect(result.busy.ok).toBe(false);
  if (!result.busy.ok) expect(result.busy.error.code).toBe('BUSY');
  expect(result.committed.ok && result.committed.value.content).toBe('<p>oldX</p>');
  expect(result.latest.ok && result.latest.value.content).toBe('<p>new</p>');
});

test('composition keeps the original side of atom and mark boundaries', async ({ page }) => {
  for (const [initial, expected] of [
    ['<p>a<br>b</p>', '<p>a<br>Xb</p>'],
    ['<p><strong>a</strong>b</p>', '<p><strong>a</strong>Xb</p>'],
  ]) {
    const output = await page.evaluate(({ initial }) => {
      const editor = window.acceptance.editor;
      editor.setHTML(initial!);
      const surface = window.acceptance.editor.surface;
      surface.focus();
      const text = surface.querySelectorAll('[data-we-node=text]')[1]!.firstChild!;
      window.editorDom.selection(window.acceptance.editor.surface)!.setBaseAndExtent(text, 0, text, 0);
      surface.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
      text.textContent = 'Xb';
      surface.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: 'X' }));
      return editor.getHTML();
    }, { initial });
    expect(output.ok && output.value.content).toBe(expected);
    await page.evaluate(() => window.acceptance.editor.undo());
    expect(await html(page)).toBe(initial);
  }
});

test('composition replacement across paragraphs does not duplicate the removed suffix', async ({ page }) => {
  const output = await page.evaluate(() => {
    const editor = window.acceptance.editor;
    editor.setHTML('<p>ab</p><p>cd</p>');
    const surface = window.acceptance.editor.surface;
    surface.focus();
    const leaves = surface.querySelectorAll('[data-we-node=text]');
    window.editorDom.selection(window.acceptance.editor.surface)!.setBaseAndExtent(leaves[0]!.firstChild!, 1, leaves[1]!.firstChild!, 1);
    surface.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    const paragraphs = surface.querySelectorAll('p');
    paragraphs[0]!.textContent = 'aXd'; paragraphs[1]!.remove();
    surface.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: 'X' }));
    return editor.getHTML();
  });
  expect(output.ok && output.value.content).toBe('<p>aXd</p>');
  await page.evaluate(() => window.acceptance.editor.undo());
  expect(await html(page)).toBe('<p>ab</p><p>cd</p>');
});

test('undo restores a caret moved in the same event turn and replacement uses the browser target range', async ({ page }) => {
  const result = await page.evaluate(() => {
    const editor = window.acceptance.editor;
    editor.setHTML('<p>abc</p>');
    const surface = window.acceptance.editor.surface;
    surface.focus();
    let text = surface.querySelector('[data-we-node=text]')!.firstChild!;
    window.editorDom.selection(window.acceptance.editor.surface)!.setBaseAndExtent(text, 3, text, 3);
    surface.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'insertText', data: 'X' }));
    editor.undo();
    const restored = editor.getSelection();
    editor.setHTML('<p>teh </p>');
    text = surface.querySelector('[data-we-node=text]')!.firstChild!;
    window.editorDom.selection(window.acceptance.editor.surface)!.setBaseAndExtent(text, 4, text, 4);
    const event = new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'insertReplacementText', data: 'the' });
    Object.defineProperty(event, 'getTargetRanges', { value: () => [new StaticRange({ startContainer: text, startOffset: 0, endContainer: text, endOffset: 3 })] });
    surface.dispatchEvent(event);
    const corrected = editor.getHTML();
    editor.undo();
    return { restored, corrected, original: editor.getHTML(), caret: editor.getSelection() };
  });
  expect(result.restored.ok && result.restored.value.selection).toEqual({ type: 'text', anchor: { path: [0, 0], offset: 3 }, head: { path: [0, 0], offset: 3 } });
  expect(result.corrected.ok && result.corrected.value.content).toBe('<p>the </p>');
  expect(result.original.ok && result.original.value.content).toBe('<p>teh </p>');
  expect(result.caret.ok && result.caret.value.selection).toEqual({ type: 'text', anchor: { path: [0, 0], offset: 4 }, head: { path: [0, 0], offset: 4 } });
});

test('surface-end selection skips empty table rows covered by rowspan', async ({ page }) => {
  await page.evaluate(() => {
    window.acceptance.editor.setHTML('<table><tr><td rowspan=\"2\"><p>A</p></td></tr><tr></tr></table>');
    const surface = window.acceptance.editor.surface;
    surface.focus();
    window.editorDom.selection(window.acceptance.editor.surface)!.setBaseAndExtent(surface, 0, surface, 1);
  });
  await expect.poll(() => page.evaluate(() => {
    const result = window.acceptance.editor.getSelection();
    return result.ok ? result.value.selection : null;
  })).toEqual({ type: 'text', anchor: { path: [0, 0, 0, 0, 0], offset: 0 }, head: { path: [0, 0, 0, 0, 0], offset: 1 } });
});
