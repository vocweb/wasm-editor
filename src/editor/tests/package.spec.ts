import { expect, test } from '@playwright/test';
import { revealTool } from '../../tests/helpers/toolbar';
import { packageURLs } from './package-ports';

const consumers = [
  { name: 'html', url: packageURLs.html },
  { name: 'php', url: packageURLs.php },
  { name: 'react', url: `${packageURLs.frameworks}react.html` },
  { name: 'vue', url: `${packageURLs.frameworks}vue.html` },
] as const;
for (const consumer of consumers) {
  test(`${consumer.name} packed consumer mounts edits exports and previews under CSP`, async ({ page }) => {
    const violations: string[] = [];
    page.on('console', message => { if (/violates.*Content Security Policy/i.test(message.text())) violations.push(message.text()); });
    const response = page.waitForResponse(response => response.url().endsWith('.wasm') && response.status() === 200);
    const contentCss = consumer.name === 'html' || consumer.name === 'php'
      ? page.waitForResponse(response => response.url().endsWith('/dist/wasme-style.css'))
      : undefined;
    await page.goto(consumer.url);
    const wasm = await response; expect(wasm.headers()['content-type']).toContain('application/wasm');
    const surface = page.getByRole('textbox', { name: 'Nội dung tài liệu', exact: true });
    await expect(surface).toContainText('Xin chào');
    expect(await surface.evaluate(element => {
      const root = element.getRootNode();
      return root instanceof ShadowRoot && root.mode === 'open' && ['wasme-editor', 'wasme-style'].every(name => [...root.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')].some(link => new RegExp(`/${name}(?:-[a-zA-Z0-9_-]+)?\\.css$`).test(new URL(link.href).pathname) && link.sheet !== null));
    })).toBe(true);
    if (contentCss) {
      const stylesheet = await contentCss;
      expect(stylesheet.status()).toBe(200);
      expect(stylesheet.headers()['content-type']).toContain('text/css');
    }
    const content = surface.locator('.wasme-content');
    await expect(content).toHaveCSS('font-size', '16px');
    await expect(content).toHaveCSS('line-height', '26.4px');
    await expect(content).toHaveCSS('color', 'rgb(32, 38, 46)');
    await surface.click(); await surface.press('ControlOrMeta+A'); await surface.pressSequentially(`Checked ${consumer.name}`);
    await page.getByRole('button', { name: 'Xuất HTML', exact: true }).click();
    await expect(page.getByRole('textbox', { name: 'HTML đã xuất', exact: true })).toHaveValue(`<p>Checked ${consumer.name}</p>`);
    const layout = page.getByRole('button', { name: 'Page layout and print', exact: true, includeHidden: true });
    await revealTool(layout); await layout.click();
    const dialog = page.getByRole('dialog', { name: 'Page layout and print' });
    await expect(dialog.getByRole('status')).toHaveText('Page 1 of 1');
    const preview = page.frameLocator('iframe[title="Print preview"]').getByRole('article');
    await expect(preview).toHaveText(`Checked ${consumer.name}`);
    expect(await preview.locator('[data-we-node="doc"]').evaluate(element => getComputedStyle(element).columnFill)).toBe('auto');
    await expect(preview.locator('.wasme-content')).toHaveCSS('font-size', '16px');
    await expect(preview.locator('.wasme-content')).toHaveCSS('line-height', '26.4px');
    expect(violations).toEqual([]);
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    if (consumer.name === 'html' || consumer.name === 'php') {
      await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide')));
      await expect(surface).toHaveCount(0);
    }
  });
  test(`${consumer.name} packed consumer reports failed Wasm initialization without an editable surface`, async ({ page }) => {
    await page.route('**/*.wasm', route => route.abort());
    await page.goto(consumer.url);
    await expect(page.getByRole('status').first()).toContainText('WASM_LOAD_FAILED');
    await expect(page.getByRole('button', { name: 'Xuất HTML', exact: true })).toBeDisabled();
    await expect(page.getByRole('textbox', { name: 'Nội dung tài liệu', exact: true })).toHaveCount(0);
  });
}
for (const consumer of consumers.filter(item => item.name === 'react' || item.name === 'vue')) {
  test(`${consumer.name} packed framework unmount remount and independent instances keep lifecycle ownership`, async ({ page }) => {
    await page.goto(consumer.url);
    const surfaces = page.getByRole('textbox', { name: 'Nội dung tài liệu', exact: true });
    await expect(surfaces).toHaveCount(1);
    await page.getByRole('button', { name: 'Mount second editor', exact: true }).click(); await expect(surfaces).toHaveCount(2);
    await surfaces.first().click(); await surfaces.first().press('ControlOrMeta+A'); await surfaces.first().pressSequentially('First only');
    await expect(surfaces.last()).toContainText('Xin chào');
    await page.getByRole('button', { name: 'Unmount examples', exact: true }).click(); await expect(surfaces).toHaveCount(0);
    await page.getByRole('button', { name: 'Mount example', exact: true }).click(); await expect(surfaces).toHaveCount(1);
    await expect(surfaces).toContainText('Xin chào');
  });
}

test('standalone viewer entry initializes checked content without editing UI', async ({ page }) => {
  await page.goto(`${packageURLs.html}viewer.html`);
  await expect(page.getByRole('status')).toHaveText('Ready');
  const article = page.getByRole('article', { name: 'Standalone reading view' });
  await expect(article).toHaveText('Chào bạn. @An');
  await expect(article.locator('[lang="vi"]')).toHaveText('Chào bạn.');
  await expect(article.locator('.wasme-content')).toHaveCSS('font-size', '16px');
  await expect(article.locator('.wasme-content')).toHaveCSS('line-height', '26.4px');
  await expect(article.locator('.wasme-content')).toHaveCSS('color', 'rgb(32, 38, 46)');
  await expect(page.getByRole('toolbar')).toHaveCount(0);
  await expect(page.locator('[contenteditable="true"]')).toHaveCount(0);
});

test('public plugin guide registers schema executes command roundtrips HTML and destroys', async ({ page }) => {
  await page.goto(`${packageURLs.frameworks}plugin.html`);
  const surface = page.getByRole('textbox', { name: 'Plugin document', exact: true });
  await expect(surface).toHaveText('Public plugin text');
  await expect(surface.locator('.wasme-content')).toHaveCSS('font-size', '16px');
  await expect(surface.locator('.wasme-content')).toHaveCSS('line-height', '26.4px');
  await page.getByRole('button', { name: 'Emphasize current text', exact: true }).click();
  await expect(surface.locator('strong')).toHaveText('Public plugin text');
  await page.getByRole('button', { name: 'Round-trip HTML', exact: true }).click();
  await expect(page.locator('#status')).toHaveText('Round-trip complete');
  await expect(surface.locator('strong')).toHaveText('Public plugin text');
  await expect(page.getByRole('textbox', { name: 'Exported plugin HTML' })).toHaveValue(/data-mark-type="guide_emphasis"/);
  await page.getByRole('button', { name: 'Destroy example', exact: true }).click();
  await expect(surface).toHaveCount(0); await expect(page.locator('#status')).toHaveText('Destroyed');
});
