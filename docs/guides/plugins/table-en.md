# Tables

[English](table-en.md) | [Tiếng Việt](table-vi.md)

[Plugin guides](../readme-en.md#plugin-guides)

The [`table()`](../../../src/plugins/table/src/index.ts) plugin, plugin ID `table`, provides table commands and the clipboard handling for cell selections. It is a standard SDK plugin with no factory options. The core registers and validates the table schema: captions, header cells, row and column spans, and the allowed style values. The plugin adds no second schema or renderer. Every change returns steps and a selection that the browser commits atomically in the core; a snapshot is never used as the authoritative source.

```js
const inserted = editor.executeCommand('insertTable', '3x4');
if (!inserted.ok) console.error(inserted.error.code);

const header = editor.executeCommand('headerRow');
if (!header.ok) console.error(header.error.code);
```

## Commands and selection

| Command | Behavior |
| --- | --- |
| `insertTable` | Value `ROWSxCOLUMNS`, for example `2x3` (`×` is also accepted). Needs a collapsed caret and inserts after the block that contains it, including inside a cell or a list item. At most 1000 rows, 100 columns, and 100000 cells; otherwise `INVALID_TABLE_SIZE` or `QUOTA_EXCEEDED`. |
| `addRowBefore`, `addRowAfter` | Add a row before or after the cell range; spans crossing the insertion line grow. |
| `addColumnBefore`, `addColumnAfter` | Add a column before or after the cell range. |
| `deleteRow`, `deleteColumn` | Delete the selected rows or columns. Spanning cells that survive shrink or move and keep their content. Deleting the last range replaces the table with a paragraph and places the caret in it. |
| `selectRow`, `selectColumn`, `selectTable` | Return a cell selection, expanded to a closed rectangle around merged cells. |
| `mergeCells` | Merge a closed rectangle, keeping every block in row then column order. Enabled when more than one cell is selected. |
| `splitCells` | Split spans. Content stays in the first cell; new cells are empty. Enabled when a selected cell spans. |
| `headerRow`, `headerColumn` | Toggle header cells on the selected rows or columns, with scope `col` or `row`. |
| `headerScope` | Set the scope of selected header cells: `row`, `col`, `rowgroup`, `colgroup`. Data cells return `HEADER_CELL_REQUIRED`. |
| `tableCaption` | Plain-text caption; an empty value removes it. |
| `tableLayout` | `table` or `presentation`. Changing to a layout table turns header cells into data cells, moves the caption to a paragraph after the table, and returns the `TABLE_CAPTION_MOVED` diagnostic. |
| `nextCell`, `previousCell` | Tab and Shift+Tab move through the origin cells in row and column order. Tab in the last cell adds a row; Shift+Tab in the first cell leaves the key to the browser. |
| `cellEnter` | Enter with a cell selection moves the caret into the first cell. It does not take Enter while editing a paragraph inside a cell. |
| `tableReplace` | With a cell selection, typing or deleting clears the selected cells, puts the new text in the first cell, and collapses the selection to a caret. |

Structural commands always return a valid selection, and Undo and Redo follow the core's transactions. Commands are disabled outside a table. Header and caption commands are disabled on a layout table. Attribute commands report `active`, `mixed`, and `value` from the selected cells; header and table-type commands reflect the current state. In the browser, users select cell ranges with Shift+click, the keyboard, or the select row, column, and table commands.

## Size and appearance

- `tableAlign`: `left`, `center`, `right`.
- `cellAlign`: `left`, `center`, `right`, `justify`, `start`, `end`.
- `cellVerticalAlign`: `top`, `middle`, `bottom`, `baseline`.
- `tableWidth`, `tableHeight`, `cellWidth`, `cellHeight`, `columnWidth`: `40px`, `80px`, `120px`, `160px`, `240px`, `320px`, `480px`, `640px`, `800px`, `1000px`.
- `tableBorderWidth`, `cellBorderWidth`: `0px`, `1px`, `2px`, `4px`, `8px`.
- `tableBorderStyle`, `cellBorderStyle`: `none`, `solid`, `dashed`, `dotted`, `double`.
- `tableBorderColor`, `cellBorderColor`, `tableBackground`, `cellBackground`: colors from the [shared palette](../../../src/browser/src/ui/color-palette.ts) that the schema accepts, compared case-insensitively; backgrounds also accept `transparent`.

Every value is chosen from an input menu; no dragging is needed. `columnWidth` sets the width of every cell that crosses the selected columns, including merged cells; there is no separate column width array. A value outside the domain returns an error before any step is created.

## Clipboard

The plugin's clipboard handler applies to a caret inside a table or to a cell selection. The implementation lives in [`clipboard.ts`](../../../src/plugins/table/src/clipboard.ts); its `tableClipboard` and `parseTSV` helpers are plugin source, not exports of `@wasm-editor/editor`.

- Copy needs a cell selection. It produces a table fragment that keeps spans and block content, which the core serializes to HTML, plus TSV text. IDs are removed from the copy so pasting does not duplicate them.
- Paste accepts a document already parsed and filtered by the core. A single source table keeps its content and spans; non-table data uses the TSV text. Several blocks alongside a table are rejected with `TABLE_DIMENSION_MISMATCH` instead of silently dropping the extra content.
- Cut clears the content of the selected cells, keeps the structure, and places the caret in the first cell. The browser clears only after the clipboard write succeeds.

Pasting at one cell can grow the table up to 1000 rows, 100 columns, and 100000 cell positions; the core still checks its own quota and depth limits. Pasting into a range of several cells requires the same size. When the target rectangle cuts through a span or the size does not match, the paste returns `TABLE_DIMENSION_MISMATCH` without partial changes or truncation. A source caption is not part of the cell matrix, and the target's caption is kept. Pasting into a layout table turns incoming header cells into data cells.

TSV uses the real text of each cell, joins blocks with line breaks, and leaves positions covered by a span empty. A cell with a tab, line break, or double quote is wrapped in double quotes, and quotes inside are doubled. The reader accepts LF, CRLF, and CR, keeps line breaks inside quoted cells, ignores a final line ending, and rejects rows with a different number of columns (`TABLE_DIMENSION_MISMATCH`) or an unclosed quote (`INVALID_TSV`). Input is limited to 10 Mi UTF-16 code units and to the matrix quota above. Rich content still goes through the core; the plugin never uses `DOMParser` or builds HTML itself.

## Behavior evidence

- [Unit tests](../../../src/plugins/table/tests/grid.test.ts) use the real Wasm core for adding and deleting rows and columns, merge and split, the clipboard, layout tables and captions, tables nested in lists, selection, and Undo.
- [Browser tests](../../../src/tests/e2e/tables.spec.ts) cover table flows in the editor.

These tests do not replace manual checks with a real operating-system IME.
