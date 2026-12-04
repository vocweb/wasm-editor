# Page layout and printing

[English](page-layout-and-printing-en.md) | [Tiếng Việt](page-layout-and-printing-vi.md)

[Plugin guides](../readme-en.md#plugin-guides)

`layout(settings?)` (plugin ID `layout`) adds explicit page breaks, a paged print preview, browser printing, and a document minimap. The SDK `createEditor()` registers it by default; the browser engine alone has these features only when the host registers the plugin. Source: [layout plugin](../../../src/plugins/layout/src/index.ts) and [layout UI](../../../src/plugins/layout/src/ui.ts).

```ts
import { createEditor, defaultPageSettings, layout, pageDimensions, type PageSettings } from '@wasm-editor/editor';

const settings: PageSettings = { ...defaultPageSettings, paper: 'Letter', margin: 15 };
const checked = pageDimensions(settings);
if (!checked.ok) throw new Error(checked.error.code);

const result = await createEditor({ element, plugins: [layout(settings)] });
if (!result.ok) throw new Error(result.error.code);
const inserted = result.value.executeCommand('insertPageBreak');
if (!inserted.ok) throw new Error(inserted.error.code);
```

Call `result.value.destroy()` when the mount is removed.

## Page settings

- `PageSettings` has `paper` (`A4` or `Letter`), `orientation` (`portrait` or `landscape`), and `margin` in millimetres, a finite number from 0 to 50 applied to all four sides. `defaultPageSettings` is A4, portrait, 20 mm. Passing settings requires all three fields.
- `layout()` throws `INVALID_PAGE_SETTINGS` for invalid settings. `pageDimensions(settings)` returns the same check as a `Result` with page and content sizes in millimetres, so the host can validate first.
- Settings only seed the dialog. They belong to the view and are never written to the document content or history.

## Page breaks

`insertPageBreak` inserts an explicit `page_break` node at the selection, keeps the text on both sides, and supports Undo. HTML keeps `break-after:page`. See [shared primitives](document-structure-en.md#shared-primitives) for the node contract.

## Preview and printing

- **Page layout and print** opens a separate preview built with the same parser, schema policy, and renderer as the editor. CSS columns paginate automatically, explicit page breaks start a new page, and **Previous page** and **Next page** move through pages. Loaded images and fonts schedule a new measurement outside the typing path.
- The preview serializes content only when it opens or when you press **Refresh preview**, never per keystroke. After the document changes, **Print document** stays disabled until you refresh. Changing paper or margin does not clear the stale warning.
- **Print document** stays disabled until the preview stylesheets load (`CSS_LOAD_FAILED` otherwise), fonts are ready, and images are decoded. A read-only document can still be printed.
- **Print document** calls the browser's native print dialog on the frame that holds the preview. CSS `@page` sets the paper size and margins. This is not a PDF exporter: printer options, browser headers and footers, and browser pagination limits still apply.
- The preview does not start media players or call host services. Only the footnote reference renderer from the [document view](../../../src/plugins/document/src/view.ts) runs inside it; node views from other plugins or the host do not, and neither `layout()` nor `PageSettings` accepts a renderer. Custom nodes therefore print with the engine's bounded fallback. A host that needs a specialised printed look for such nodes must build its own render and print flow.

## Minimap

**Document minimap** is a collapsible list of top-level blocks for quick navigation. It updates only while open; text edits refresh only the affected blocks in an animation frame. It copies no media and never writes to the model.

## Limitations

Page sizes are physical millimetres. Pixel-identical output across browsers is not promised. On small screens the dialog lets the page scroll horizontally instead of shrinking text until it is hard to read. Footnotes keep their content relation and order, but they are not laid out at the foot of each printed page.

## Where to look

[Settings tests](../../../src/plugins/layout/tests/settings.test.ts), [print tests](../../../src/plugins/layout/tests/print.spec.ts), and [end-to-end layout tests](../../../src/tests/e2e/layout.spec.ts). Automated tests do not exercise the operating system print dialog or a real printer.
