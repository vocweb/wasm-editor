# Clipboard, paste, and drag and drop

[English](clipboard-en.md) | [Tiếng Việt](clipboard-vi.md)

[Plugin guides](../readme-en.md#plugin-guides)

The editor's browser layer handles Copy, Cut, HTML and plain-text paste, and drag and drop in every instance. The [`clipboard()`](../../../src/plugins/clipboard/src/index.ts) plugin, plugin ID `clipboard`, adds Markdown detection for plain-text paste and explicit paste commands. `createEditor` from `@wasm-editor/editor` includes it among the standard plugins with `markdownPaste: true`. The plugin works only with the data of the paste event or the value passed to a command. It never requests clipboard permission, reads the system clipboard on its own, calls the network, or depends on a host service.

## Configure

Pass a configured factory in `plugins` to replace the standard plugin with the same ID:

```js
import { createEditor, clipboard } from '@wasm-editor/editor';

const created = await createEditor({
  element,
  plugins: [clipboard({ markdownPaste: false })],
});
if (!created.ok) throw new Error(created.error.code);
const editor = created.value;

const pasted = editor.executeCommand('pasteMarkdown', '## Agenda\n\n- First item');
if (!pasted.ok) console.error(pasted.error.code);
```

`markdownPaste: false` turns off automatic detection only. Copy, Cut, HTML paste, and the `pasteMarkdown` command keep working. Call `editor.destroy()` when the host removes the editor.

| Command | Value | Behavior |
| --- | --- | --- |
| `pastePlainText` | Text | Inserts the text as typed text without parsing HTML or Markdown. A missing value returns `CLIPBOARD_TEXT_REQUIRED`. |
| `pasteMarkdown` | Markdown | Imports the text through the core's Markdown parser and the document schema. A missing value returns `CLIPBOARD_TEXT_REQUIRED`. |
| `toggleMarkdownPaste` | None | Switches detection for this plugin instance. It does not change the document or Undo history and stays available in read-only mode. |

`getCommandState('toggleMarkdownPaste')` returns a `Result`; when `ok`, `value.active` reports whether detection is on.

## Paste order

1. `Mod+Shift+V` always pastes plain text. Inside a code block, every paste keeps the text exactly as plain text.
2. HTML that contains real structure, such as paragraphs, lists, tables, emphasis, links, or images, goes through the core's shared HTML parser. If filtering leaves no content and the clipboard also has plain text, the plain text is used instead.
3. A cell selection, a pasted HTML table, or text with tabs or line breaks pasted at a caret inside a table goes to the table plugin. Its size, merged-cell, and quota rules apply; see [table clipboard](table-en.md#clipboard).
4. Other plain text becomes Markdown only when detection is on and the text has explicit syntax: an ATX heading, a code fence, a blockquote, a list marker (`-`, `+`, `*`, `1.`, `1)`), or inline `**strong**`, `__strong__`, `[label](url)`, `![alt](url)`, or `` `code` ``. Text that contains a tab is never treated as Markdown, so spreadsheet data is not misread, and ordinary prose stays plain text.

Paste does nothing in read-only mode. Each paste is one Undo step. Formatting outside the schema is not kept: the shared parser filters unsupported styles or reports them as diagnostics. The [office](../../../src/plugins/clipboard/tests/fixtures/office.html) and [spreadsheet](../../../src/plugins/clipboard/tests/fixtures/spreadsheet.html) fixtures show the styled text, paragraph alignment, and tables that the tests cover.

## Copy and Cut

Copy builds the fragment from the committed document model, not from the rendered DOM, and the core serializes it as `text/html` together with `text/plain`. The fragment keeps marks, inline objects, lists, and the table structure it needs. Content outside the selection, node view UI, editing buttons, and internal attributes are never exported. Copying a footnote reference also copies its definition.

The source document's inherited `lang` and `dir` are written onto the fragment's top-level blocks when the schema supports those attributes; explicit attributes on a block are kept. A fragment never carries root attributes that would override the target document's language or direction. If a block cannot hold the inherited value, the editor reports the `CLIPBOARD_METADATA_DROPPED` diagnostic through `editor.on('diagnostics', ...)`.

A selected block image is copied, cut, or replaced together with its caption, so no caption-only figure remains. Selecting only caption text copies it as a standalone paragraph.

Cut deletes the selection only after the HTML and plain text have been written to the clipboard event. If writing fails, for example with `CLIPBOARD_UNAVAILABLE` or `CLIPBOARD_FAILED`, the source stays. In read-only mode, Cut copies without deleting.

When a pasted or dropped fragment contains IDs that already exist in the document, the editor renames the colliding IDs and updates references inside the fragment. Links already in the document keep their destinations.

## Drag and drop

Dragging a selection within the same editor moves it by default; hold Ctrl or Alt to copy. The drop position is resolved from the pointer coordinates into the document model. A move maps positions after removing the source and commits everything in one transaction, so one Undo restores it.

The editor rejects the drop and keeps the source when the drop point is invalid (`INVALID_DROP_TARGET`), the document changed since the drag started (`STALE_DRAG`), or the drop point lies inside the dragged range. The core checks protected regions and the schema atomically at commit. Content dragged from outside goes through the same HTML parser, or is inserted as an escaped paragraph when only plain text is available; with neither, the drop returns `UNSUPPORTED_DROP`. Ending a drag or destroying the editor never deletes the source. Read-only editors accept no drops.

## Behavior evidence

- [Unit tests](../../../src/plugins/clipboard/tests/commands.test.ts) run against the real Rust core: selected fragments with marks, inline objects, lists, and tables; Cut; mapped moves and copies; invalid drop targets; protected regions; and the Markdown toggle.
- [Browser tests](../../../src/tests/e2e/clipboard.spec.ts) cover clipboard events, a failed write before Cut, office styles, plain-text paste, Markdown, drag and drop, read-only mode, and Undo.

These tests do not show that every format from office applications survives outside the schema.
