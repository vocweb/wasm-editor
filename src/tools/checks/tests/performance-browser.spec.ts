import { expect, test } from '@playwright/test';

type Owned = { core: { __wbg_ptr: number }; renderer: object; surface: HTMLElement; abort: AbortController };
declare global {
  interface Window {
    performanceOwnership: { refs: WeakRef<object>[]; signals: AbortController[] };
  }
}

test('destroyed editor and viewer release owned handles and remain collectible after warmup', async ({ page, context }) => {
  await page.goto('/?case=empty');
  await expect(page.getByRole('textbox', { name: 'Document editor' })).toBeVisible();
  await page.evaluate(() => { window.performanceOwnership = { refs: [], signals: [] }; });
  const cdp = await context.newCDPSession(page);
  await cdp.send('HeapProfiler.enable');
  try {
    for (const cycles of [4, 8, 8]) {
      const result = await page.evaluate(async cycles => {
        let freed = 0, restored = 0, aborted = 0;
        for (let cycle = 0; cycle < cycles; cycle++) {
          const signal = new AbortController();
          window.performanceOwnership.signals.push(signal);
          for (const kind of ['editor', 'viewer'] as const) {
            const element = document.createElement('div');
            element.textContent = 'Host content'; document.body.append(element);
            const options = { element, html: '<p>Collectible</p><pre><code>const value = 1;</code></pre>', signal: signal.signal };
            const created = kind === 'editor' ? await window.acceptance.createEditor(options) : await window.acceptance.createContentView(options);
            if (!created.ok) throw new Error(created.error.code);
            const owner = created.value as unknown as Owned;
            const owned = [created.value, owner.core, owner.renderer, owner.surface, element];
            for (const resource of owned) window.performanceOwnership.refs.push(new WeakRef(resource));
            await Promise.resolve();
            created.value.destroy(); created.value.destroy();
            if (owner.core.__wbg_ptr === 0) freed++;
            if (owner.abort.signal.aborted) aborted++;
            if (element.textContent === 'Host content') restored++;
            element.remove();
          }
        }
        return { freed, restored, aborted };
      }, cycles);
      expect(result).toEqual({ freed: cycles * 2, restored: cycles * 2, aborted: cycles * 2 });
      // 実際の GC を使い、Wasm の予約メモリ量を生存資源の代わりにしない。
      // Dùng GC thật để không lấy dung lượng bộ nhớ Wasm đã giữ chỗ thay cho tài nguyên còn sống.
      await expect.poll(async () => {
        await cdp.send('HeapProfiler.collectGarbage');
        return page.evaluate(() => window.performanceOwnership.refs.filter(reference => reference.deref() !== undefined).length);
      }, { timeout: 5000, intervals: [100, 200, 300] }).toBe(0);
      await page.evaluate(() => { window.performanceOwnership.refs.length = 0; });
    }
    await page.evaluate(() => { for (const controller of window.performanceOwnership.signals) controller.abort(); window.performanceOwnership.signals.length = 0; });
  } finally { await cdp.detach(); }
});
