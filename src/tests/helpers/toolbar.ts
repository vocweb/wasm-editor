import type { Locator } from '@playwright/test';

export async function revealTool(control: Locator): Promise<void> {
  await control.waitFor({ state: 'attached' });
  if (!await control.isVisible()) {
    await control.locator('xpath=ancestor::*[@role="toolbar"][1]').locator('.we-more-tools > summary').click();
  }
}
