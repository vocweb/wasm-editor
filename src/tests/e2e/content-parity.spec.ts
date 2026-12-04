import { expect, test } from '@playwright/test';
import { installEditorDom } from '../helpers/editor-dom';
import { fileURLToPath } from 'node:url';
import type { ContentMount } from '../../browser/src/content/mount';

test.beforeEach(async ({ page }) => { await installEditorDom(page); });

declare global { interface Window { parityMount: ContentMount } }

const mountUrl = `/@fs${fileURLToPath(new URL('../../browser/src/content/mount.ts', import.meta.url))}`;
const stylesheetUrl = `/@fs${fileURLToPath(new URL('../../browser/src/ui/wasme-style.css', import.meta.url))}`;
const payload = '<h2>Tiếng Việt 日本語 😀</h2><p id="parity-text"><strong>Đậm</strong> <em>nghiêng</em> <span style="color:#ff0000;background-color:yellow;font-size:24px">Màu</span><a href="#note"> ghi chú</a></p><p></p><ul><li data-checked="true"><p>Đã xong</p></li><li data-checked="false"><p>Chưa xong</p></li></ul><blockquote><p>Trích dẫn</p></blockquote><table><tbody><tr><td colspan="2" style="background-color:yellow"><p>Ô gộp</p></td></tr><tr><td><p>A</p></td><td><p>B</p></td></tr></tbody></table><pre data-language="javascript"><code>const text = "&lt;tag&gt;😀";\n</code></pre><p id="note"><span data-mention-id="user-1" data-mention-label="An">@An</span> <span data-merge-key="name" data-merge-value="&lt;script&gt;">&lt;script&gt;</span></p>';

for (const width of [1440, 375]) for (const direction of ['ltr', 'rtl']) test(`content parity at ${width}px ${direction} resists inherited host styles`, async ({ page }, info) => {
  await page.setViewportSize({ width, height: 900 });
  await page.goto(`/?html=${encodeURIComponent(`<div data-node-type="doc" lang="vi" dir="${direction}">${payload}</div>`)}`);
  const editorRoot = page.locator('#editor .wasme-content');
  await expect(editorRoot.locator('.wasme-code-keyword')).toHaveText('const');
  if (direction === 'rtl') await page.evaluate(async () => {
    const editor = window.acceptance.editor, html = editor.getHTML(); if (!html.ok) throw new Error(html.error.code);
    const element = editor.element; editor.destroy();
    const created = await window.acceptance.createEditor({ element, html: html.value.content, theme: 'dark' });
    if (!created.ok) throw new Error(created.error.code); window.acceptance.editor = created.value;
  });
  // native の綴り装飾を比較から外し、内容の pixel oracle は一切緩めない。
  // Loại trang trí chính tả native khỏi phép so sánh, không nới oracle pixel của nội dung.
  await page.evaluate(async () => { window.acceptance.editor.surface.spellcheck = false; window.editorDom.selection(window.acceptance.editor.surface)?.removeAllRanges(); (window.editorDom.active() as HTMLElement)?.blur(); await document.fonts.ready; });
  const before = await editorRoot.locator('#parity-text').screenshot({ path: info.outputPath('editor-text.png') });
  const data = await page.evaluate(async ({ mountUrl, stylesheetUrl }) => {
    const { mountContent } = await import(mountUrl) as typeof import('../../browser/src/content/mount');
    const editor = window.acceptance.editor, published = await editor.getPublishedHTML();
    if (!published.ok) throw new Error(JSON.stringify(published));
    const root = editor.surface.querySelector<HTMLElement>('.wasme-content')!, box = root.getBoundingClientRect();
    const container = document.createElement('div'); container.id = 'cms-parity';
    // screenshot の scroll 後も配置座標を文書基準に揃え、underline の pixel 位相を変えない。
    // Dùng tọa độ tài liệu sau scroll của screenshot để không làm đổi pha pixel của underline.
    container.style.cssText = `position:absolute;left:${box.x + scrollX}px;top:${box.y + scrollY}px;width:${box.width}px;font:italic 900 10px/3 serif;color:magenta;text-transform:uppercase;letter-spacing:5px;word-spacing:9px;text-shadow:2px 2px red;-webkit-text-fill-color:lime;direction:rtl;--wasme-ink:magenta;--wasme-paper:lime;--wasme-background:cyan;--wasme-muted:yellow;--wasme-border:red;--wasme-accent:green`;
    document.body.append(container);
    const template = document.createElement('template'); template.innerHTML = published.value.content;
    window.parityMount = mountContent({ element: container, content: template.content, stylesheetUrl });
    const ready = await window.parityMount.ready; if (!ready.ok) throw new Error(ready.error.code); await document.fonts.ready;
    const staticRoot = window.parityMount.host.shadowRoot!.querySelector<HTMLElement>('.wasme-content')!;
    const inspect = (element: HTMLElement) => {
      const rootBox = element.getBoundingClientRect();
      return [element, ...element.querySelectorAll<HTMLElement>('h2,p,table,td,pre,li')].map(node => {
        const style = getComputedStyle(node), box = node.getBoundingClientRect();
        return { tag: node.tagName, color: style.color, family: style.fontFamily, size: style.fontSize, weight: style.fontWeight, fontStyle: style.fontStyle, lineHeight: style.lineHeight, direction: style.direction, transform: style.textTransform, spacing: style.letterSpacing, fill: style.getPropertyValue('-webkit-text-fill-color'), x: box.x - rootBox.x, y: box.y - rootBox.y, width: box.width, height: box.height };
      });
    };
    return { editor: inspect(root), cms: inspect(staticRoot), published, outerOverflow: document.documentElement.scrollWidth > innerWidth };
  }, { mountUrl, stylesheetUrl });
  expect(data.cms).toHaveLength(data.editor.length);
  for (let index = 0; index < data.editor.length; index++) {
    const original = data.editor[index]!, actual = data.cms[index]!;
    for (const key of ['tag', 'color', 'family', 'size', 'weight', 'fontStyle', 'lineHeight', 'direction', 'transform', 'spacing', 'fill'] as const) expect(actual[key], `${index}:${key}`).toBe(original[key]);
    for (const key of ['x', 'y', 'width', 'height'] as const) expect(Math.abs(actual[key] - original[key]), `${index}:${key}`).toBeLessThanOrEqual(1);
  }
  const cms = page.locator('#cms-parity .wasme-content');
  await expect(cms.locator('.wasme-code-keyword')).toHaveCSS('color', direction === 'rtl' ? 'rgb(199, 146, 234)' : 'rgb(118, 52, 161)');
  const after = await cms.locator('#parity-text').screenshot({ path: info.outputPath('cms-text.png') });
  expect(after.equals(before), 'Stable text pixels must match within the same engine').toBe(true);
  await expect(cms).toHaveCSS('font-size', '16px');
  await expect(cms).toHaveCSS('text-shadow', 'none');
  await expect(cms).toHaveCSS('color', direction === 'rtl' ? 'rgb(230, 234, 240)' : 'rgb(32, 38, 46)');
  expect(data.outerOverflow).toBe(false);
  await page.screenshot({ path: info.outputPath(`parity-${width}-${direction}.png`), fullPage: true });
  await page.evaluate(() => { window.parityMount.destroy(); document.querySelector('#cms-parity')!.remove(); });
});

test('negative oracle detects semantic color and font loss', async ({ page }) => {
  await page.goto('/?html=' + encodeURIComponent('<p><span style="color:#ff0000">Màu</span></p>'));
  await expect(page.locator('#editor .wasme-content')).toBeVisible();
  const result = await page.evaluate(async ({ mountUrl, stylesheetUrl }) => {
    const { mountContent } = await import(mountUrl) as typeof import('../../browser/src/content/mount');
    const output = await window.acceptance.editor.getPublishedHTML(); if (!output.ok) throw new Error(output.error.code);
    const template = document.createElement('template'); template.innerHTML = output.value.content;
    template.content.querySelector('[data-mark-type="color"]')!.removeAttribute('style');
    const container = document.createElement('div'); document.body.append(container);
    const mounted = mountContent({ element: container, content: template.content, stylesheetUrl }); await mounted.ready;
    const root = mounted.host.shadowRoot!.querySelector<HTMLElement>('.wasme-content')!, text = root.querySelector<HTMLElement>('[data-mark-type="color"]')!;
    const wrongColor = getComputedStyle(text).color;
    root.style.fontFamily = 'monospace';
    const wrongFont = getComputedStyle(text).fontFamily;
    mounted.destroy(); container.remove(); return { wrongColor, wrongFont };
  }, { mountUrl, stylesheetUrl });
  expect(result.wrongColor).toBe('rgb(32, 38, 46)'); expect(result.wrongColor).not.toBe('rgb(255, 0, 0)');
  expect(result.wrongFont).toBe('monospace');
});
