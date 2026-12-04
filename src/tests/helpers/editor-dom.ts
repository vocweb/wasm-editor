import type { Page } from '@playwright/test';

export interface EditorDom {
  selection(surface: HTMLElement): Selection;
  active(root?: Document | ShadowRoot): Element | null;
}

declare global { interface Window { editorDom: EditorDom } }

export async function installEditorDom(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.editorDom = {
      selection(surface) {
        const root = surface.getRootNode() as ShadowRoot & { getSelection?: () => Selection | null };
        const selection = root.getSelection?.() ?? surface.ownerDocument.getSelection();
        if (!selection) throw new Error('Native selection unavailable');
        return selection;
      },
      active(root = document) {
        let active = root.activeElement;
        while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
        return active;
      },
    };
  });
}

export interface UiMeasurement {
  font: string;
  padding: string;
  gap: string;
  width: number;
  height: number;
}

export function fontFailures(before: Record<string, UiMeasurement>, after: Record<string, UiMeasurement>): string[] {
  return Object.keys(before).filter(key => before[key]!.font !== after[key]?.font).map(key => `${key}: ${before[key]!.font} -> ${after[key]?.font}`);
}
