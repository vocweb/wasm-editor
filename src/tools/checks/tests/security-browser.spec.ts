import { expect, test } from '@playwright/test';
import type { Plugin } from '../../../browser/src/api/types';

test('trusted plugins can access host DOM but their returned writes still obey schema', async ({ page }) => {
  await page.goto('/?case=empty');
  await expect(page.getByRole('textbox', { name: 'Document editor' })).toBeVisible();
  const result = await page.evaluate(async () => {
    const host = document.createElement('div'); host.dataset.hostValue = 'host-owned'; document.body.append(host);
    const element = document.createElement('div'); document.body.append(element);
    let observed = '', cleaned = false;
    const plugin: Plugin = {
      id: 'trusted-boundary-control',
      setup(editor) {
        observed = host.dataset.hostValue ?? '';
        const html = editor.getHTML();
        host.dataset.pluginRead = html.ok ? html.value.content : '';
        return () => { cleaned = true; };
      },
      commands: {
        forbiddenMark: { label: 'Forbidden mark', execute: () => ({ ok: true, diagnostics: [], value: {
          steps: [{ type: 'setMarks', path: [0, 0], marks: [{ kind: 'unregistered-active-mark', attributes: {} }] }],
        } }) },
      },
    };
    const mounted = await window.acceptance.createEditor({ element, html: '<p>Private document</p>', plugins: [plugin], toolbar: ['forbiddenMark'] });
    if (!mounted.ok) throw new Error(mounted.error.code);
    try {
      const before = mounted.value.getState();
      const rejected = mounted.value.executeCommand('forbiddenMark');
      return { observed, read: host.dataset.pluginRead, rejected, before, after: mounted.value.getState() };
    } finally {
      mounted.value.destroy();
      if (!cleaned) throw new Error('Trusted plugin cleanup did not execute');
      element.remove(); host.remove();
    }
  });
  expect(result.observed).toBe('host-owned');
  expect(result.read).toBe('<p>Private document</p>');
  expect(result.rejected).toMatchObject({ ok: false });
  expect(result.before.ok).toBe(true);
  expect(result.after).toEqual(result.before);
});
