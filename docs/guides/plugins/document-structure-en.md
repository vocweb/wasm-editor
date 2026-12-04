# Document structure: title, outline, table of contents, and footnotes

[English](document-structure-en.md) | [Tiếng Việt](document-structure-vi.md)

[Plugin guides](../readme-en.md#plugin-guides) | [Host integrations](../integrations/integration-en.md)

`documentTools()` (plugin ID `document`) adds a document title, an outline, a table of contents, and footnotes. The SDK `createEditor()` registers it by default; passing `documentTools()` in `plugins` replaces the default instance with a new one. The plugin works on the core schema nodes, keeps no second copy of the content, and makes no network calls. Commands live in the [plugin source](../../../src/plugins/document/src/index.ts) and the dialogs and outline in the [document UI](../../../src/plugins/document/src/ui.ts).

```ts
import { createEditor } from '@wasm-editor/editor';

const result = await createEditor({
  element,
  html: '<h1>Chapter one</h1><h2>Details</h2><p>Body text</p>',
});
if (!result.ok) throw new Error(result.error.code);
const editor = result.value;

const titled = editor.executeCommand('documentTitle', 'Sample document');
if (!titled.ok) throw new Error(titled.error.code);
const toc = editor.executeCommand('insertTOC');
if (!toc.ok) throw new Error(toc.error.code);

const html = editor.getHTML();
if (!html.ok) throw new Error(html.error.code);
```

Store `html.value.content` in your application, and call `editor.destroy()` when the mount is removed.

## Document title

- `documentTitle(value)` sets or edits `document_title`, which is always the first child of the root. Its role is `title`, not `block`, so ordinary heading commands do not change it. Its content is checked text and inline content.
- HTML uses `<h1 data-node-type="document_title">`, and snapshots and state keep the node, its attributes, and its content. An ordinary `<h1>` stays `heading1` and never becomes the title.

## Outline

- The outline is navigation outside the content area, with one button per heading, including the title. Empty headings show as "Untitled heading".
- `navigateHeading(path)` only moves the selection and also works in read-only mode. `path` is the heading's child-index path joined with `/`, as produced by [`headings()`](../../../src/plugins/document/src/model.ts). That helper is plugin source, not a package export.
- The outline is derived from the committed model. It applies document deltas locally and batches rendering in an animation frame instead of reading a full snapshot on every keystroke. It is not part of HTML or snapshots and creates no history.

## Table of contents

- `insertTOC` inserts one `table_of_contents` after the title, or at the start of the root when there is no title. It needs at least one content heading (`NO_HEADINGS`) and fails with `TOC_EXISTS` when a table of contents already exists. The document title is not listed.
- `updateTOC` rebuilds the entries and links of the existing table of contents (`NO_TOC` when there is none). Typing in a heading never rewrites the table of contents by itself.
- The HTML is a `<nav>` containing nested ordered lists of paragraphs with heading links. Heading levels define nesting; skipped levels do not create placeholder items.
- Existing heading IDs are kept. New IDs avoid every ID, reference, and fragment link already in use, including links to anchors that do not exist yet.
- Insert and update each run as one transaction with Undo, and links and IDs survive HTML and snapshots. The table of contents is real content; the outline is only a view.

## Footnotes

| Command | Behavior |
| --- | --- |
| `insertFootnote(value)` | Inserts a reference at the selection and its definition at the end of the root in one transaction. The input is plain text, not HTML. Not available inside code, footnotes, or a table of contents. |
| `editFootnote(value)` | Replaces the definition content when the selection is on a reference or inside a definition. |
| `removeFootnote` | Removes both the reference and its definition, then renumbers the remaining pairs. |
| `deleteFootnoteBackward`, `deleteFootnoteForward` | Handle `beforeinput` deletion of a selected reference or one next to the caret, including across empty text, so generic deletion cannot leave a broken pair. |

- A reference is the inline atom `footnote_ref`; a definition is the block `footnote_definition`, which holds blocks and tables. Both require `id`, `reference`, and `number`. The two IDs are stable, distinct, and point at each other one-to-one, and both sides carry the same `number`. Plugin operations and the clipboard number pairs in document order of their references.
- HTML for a reference is `span[data-footnote-number]` containing `sup > a[href="#definition-id"]`. A definition is a `section` that ends with a backlink to its reference. The backlink is generated output, not a model node.
- The core checks both directions on import and when a transaction commits. Removing only one side, or pairing with the ID of an ordinary node, is rejected atomically. Read-only mode and protected regions still apply.
- The clipboard works from the committed model. Copying a reference always carries its full definition; pasting renames IDs and references on collision and renumbers. Cut, replacing paste, and drag and drop keep pairs valid within one transaction. Copying only definition content without its reference yields ordinary content, so no orphan definition appears. A copied title becomes an ordinary heading. See [clipboard fragments](../../../src/browser/src/input/clipboard-fragment.ts).
- The page layout preview reuses the reference renderer from the [document view](../../../src/plugins/document/src/view.ts).

<a id="shared-primitives"></a>

## Shared primitives

- `page_break`: block atom `<hr data-node-type="page_break" style="break-after:page">`. `break_after` is required and only accepts `page`. It is distinct from `horizontal_rule` and is never generated from viewport measurement. See [page layout and printing](page-layout-and-printing-en.md).
- `mention`: inline atom `<span data-mention-id="…" data-mention-label="…">@label</span>`. `object_id` is an identifier and `label` is limited to 4,096 bytes; the fallback text is escaped. The primitive loads no data and opens no host UI; the [mentions integration](../integrations/integration-en.md#mentions) supplies that.

Node declarations are in the [core schema](../../../src/core/src/schema.rs).

## Where to look

- [Core document contract](../../../src/core/tests/document_contract.rs): pairing, IDs, and round trips.
- [Plugin tests](../../../src/plugins/document/tests/structure.test.ts) and [browser tests](../../../src/plugins/document/tests/document.spec.ts): rejected pairs and IDs, Undo, explicit table of contents updates, copy and paste remapping, and `beforeinput` deletion.

Pagination, the minimap, preview, and browser printing belong to the layout plugin, which is not a PDF exporter.
