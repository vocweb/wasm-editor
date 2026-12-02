import { expect, test } from '@playwright/test';
import { revealTool } from '../../../tests/helpers/toolbar';

test('print control invokes real frame printing without changing document content', async ({ page }) => {
  await page.goto('/?html=%3Cp%3EPrintable%20document%3C%2Fp%3E');
  await expect(page.getByRole('textbox', { name: 'Document editor', exact: true })).toBeVisible();
  const before = await page.evaluate(() => window.acceptance.editor.getHTML());
  const layout = page.getByRole('button', { name: 'Page layout and print', exact: true, includeHidden: true });
  await revealTool(layout); await layout.click();
  const print = page.getByRole('dialog', { name: 'Page layout and print' }).getByRole('button', { name: 'Print document', exact: true });
  await expect(print).toBeEnabled();
  await page.evaluate(() => {
    const frame = document.querySelector<HTMLIFrameElement>('iframe[title="Print preview"]')!;
    frame.contentWindow!.addEventListener('beforeprint', () => console.debug('wasm-editor:beforeprint'), { once: true });
  });
  const printing = page.waitForEvent('console', { predicate: message => message.type() === 'debug' && message.text() === 'wasm-editor:beforeprint' });
  await print.click(); expect((await printing).text()).toBe('wasm-editor:beforeprint');
  expect(await page.evaluate(() => window.acceptance.editor.getHTML())).toEqual(before);
});
