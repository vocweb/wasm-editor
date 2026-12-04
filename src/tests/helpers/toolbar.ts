import type { Locator } from '@playwright/test';

export async function revealTool(control: Locator): Promise<void> {
  await control.waitFor({ state: 'attached' });
  for (const disclosure of await control.locator('xpath=ancestor::details').all()) {
    if (!await disclosure.evaluate(element => (element as HTMLDetailsElement).open)) await disclosure.locator(':scope > summary').click();
  }
}
