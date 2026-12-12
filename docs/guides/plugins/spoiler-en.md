# Spoiler

`spoiler()` is a standard plugin with plugin ID `spoiler` and no factory options. It adds a collapsible HTML block built from native `<details>` and `<summary>` elements. The summary is the title; clicking it shows or hides the body in place. The editor opens a spoiler while authoring, and published HTML is closed by default. No JavaScript is required for the show/hide behavior.

## HTML contract

```html
<details>
  <summary>Category content</summary>
  <h3>Category</h3>
  <p>Long content with <strong>formatting</strong>.</p>
</details>
```

The title is the first child summary. The body can contain the same blocks as a document: headings, paragraphs with marks, images, media, lists, tables, quotes, code blocks, and nested spoilers. The exported model HTML does not contain an `open` attribute. `getPublishedHTML()` also omits `open`, so a published page starts collapsed.

The editor forces the native disclosure open while rendering so the body is visible and editable. Closing it with the summary is still a presentation action and is not stored in the document model.

## Commands

| ID | Label | Default profile | Behavior |
| --- | --- | --- | --- |
| `insertSpoiler` | Insert spoiler | Row 3 | Opens the title dialog, then wraps the selected blocks in one spoiler, or wraps the current block when the selection is collapsed. |
| `spoilerTitle` | Spoiler title | No, available in More tools | Renames the summary when the caret is inside a spoiler. Disabled outside a spoiler. |

An empty title is rejected with `SPOILER_TITLE_REQUIRED`. The command returns a single transaction, so Undo restores the previous content or title.

`insertSpoiler` uses the closest common ancestor that accepts block children. A selection across a paragraph and a blockquote wraps both blocks in one spoiler. A selection inside a list item wraps that item's blocks and keeps the list structure. A selection inside a table cell wraps that cell's blocks. A selection in the document title or a cell-range selection is rejected.

## Styling and accessibility

The published content stylesheet gives the summary an accent bar, a tinted background, a chevron, a 6px radius, and a 16px body inset. The colors come from `--wasme-accent` and `--wasme-selected`, so light, dark, and host themes follow the same tokens. RTL uses logical properties and mirrors the accent bar and chevron.

`summary` is a native disclosure control. It receives keyboard focus and toggles with Enter or Space. In the editor the summary is not content-editable, so a click cannot place a caret inside the title; use `spoilerTitle` to rename it. In published output the summary is a normal disclosure button.

The print path keeps the native state: a closed spoiler stays closed when printed. If a host wants all content printed, it must open the spoiler before printing or override the print CSS deliberately.

## Tests

- [Core contract](../../../src/core/tests/spoiler_contract.rs): HTML, snapshot, Markdown, publication normalization, missing and extra summaries.
- [Command tests](../../../src/plugins/spoiler/tests/commands.test.ts): wrapping one block, multiple blocks, list items, table cells, common ancestors, title rename, Undo, empty title and rejected selections.
- [Browser tests](../../../src/tests/e2e/spoiler.spec.ts): insert and toggle, following content movement, keyboard toggle, empty title dialog, `getHTML()` without `open`, canonical `getPublishedHTML()` and reading view.

## Limits

- The editor exchanges HTML. A BBCode-based host maps `<details><summary>` to its own `[spoiler="..."]...[/spoiler]` syntax outside the editor; this package has no BBCode serializer.
- Media playback inside a spoiler depends on the host media provider and schema policy. The spoiler structure does not change media behavior.
