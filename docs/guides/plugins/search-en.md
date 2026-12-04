# Search and replace

[English](search-en.md) | [Tiếng Việt](search-vi.md)

[Plugin guides](../readme-en.md#plugin-guides)

`search()` (plugin ID `search`) finds and replaces literal text. Each call creates an independent instance with its own last query. The SDK `createEditor()` registers it by default, and it needs no host service. The package exports `search` and the `SearchQuery` type. Source: [search plugin](../../../src/plugins/search/src/index.ts), [matching](../../../src/plugins/search/src/matches.ts), and [search UI](../../../src/plugins/search/src/ui.ts).

## Commands

The four synchronous commands take a JSON string of `SearchQuery`. Omit the value to reuse the last valid query of the instance.

```ts
import { createEditor, type SearchQuery } from '@wasm-editor/editor';

const result = await createEditor({ element, html: '<p>tiếng Việt, tiếng Anh</p>' });
if (!result.ok) throw new Error(result.error.code);
const editor = result.value;

const query: SearchQuery = { text: 'tiếng', replacement: 'lời', wholeWord: true };
const found = editor.executeCommand('findNext', JSON.stringify(query));
if (!found.ok) throw new Error(found.error.code);
const replaced = editor.executeCommand('replaceMatch');
if (!replaced.ok) throw new Error(replaced.error.code);
const all = editor.executeCommand('replaceAll');
if (!all.ok) throw new Error(all.error.code);

const state = editor.getCommandState('replaceAll');
if (state.ok) console.log(state.value.value);
```

`replaceMatch` and `replaceAll` above reuse the query passed to `findNext`. `state.value.value` is the JSON counter described below. Call `editor.destroy()` when the mount is removed.

- `text` is a literal string, not a regular expression. An empty query produces no match.
- `matchCase` and `wholeWord` default to `false`. `replacement` defaults to the empty string, which deletes the match.
- `findNext` and `findPrevious` move from the current selection and wrap around at the end. Both are declared `readOnly`: they return only a selection with no steps, so they work in read-only editors and content and add no Undo entry.
- `replaceMatch` replaces only a match that is selected exactly, in either direction. It never searches and then replaces somewhere else.
- `replaceAll` replaces all non-overlapping matches in one transaction, editing from the end of the document backwards. One Undo restores the whole replacement.
- Text outside a match keeps its nodes and marks. The replacement inherits the marks of the first text leaf of the match; the parts of the match in later leaves are deleted, and their marks are not moved onto unselected text.
- Search includes protected regions. `replaceMatch` refuses a match that touches one. `replaceAll` skips every such match, replaces the editable ones, and returns the diagnostic `SEARCH_PROTECTED_SKIPPED`. When no editable match is left, it returns `READ_ONLY`.

Errors are `Result` failures: `INVALID_SEARCH_QUERY`, `SEARCH_NOT_FOUND`, `SEARCH_MATCH_NOT_SELECTED`, and `READ_ONLY`. The Rust core still checks revision, schema, resource limits, and protection on dispatch, so a prepared command is not proof that a transaction committed.

`getCommandState` returns `enabled` for the operation and a `value` JSON `{ total, current, writable }`: the number of matches, the 1-based index of the selected match or 0 when none is selected, and the number of matches that touch no protected region. The browser also disables the replace commands in read-only mode.

## Unicode and content boundaries

- Matching runs on an NFC projection mapped back to UTF-16 offsets in the stored text. Search never changes content bytes and never strips Vietnamese diacritics.
- The projection crosses mark boundaries between consecutive text leaves in the same block. It does not join blocks, table cells, inline atoms, or hard line breaks into one artificial string.
- Case-insensitive matching lowercases with the `lang` inherited from the containing nodes, including the document language, and falls back to the runtime locale when there is no valid language. Selected-text language marks are not used. See [content language](localization-en.md).
- Graphemes and words come from `Intl.Segmenter`. Whole-word matching requires both ends of the match to be boundaries of word-like segments. Offsets are never taken from the normalized or case-folded text to write into the model, and a match never splits a grapheme. The host must provide a runtime with `Intl.Segmenter`; there is no silent fallback segmenter.
- Each search or replacement reads the `CommandContext` at the current revision. The plugin keeps no writable JavaScript model alongside the Rust core.

## Dialog

**Search** opens the modal **Search and replace** dialog with labelled **Find text**, **Replacement text**, **Match case**, and **Whole word** fields, results in a `status` region, and errors and diagnostics in an `alert`. Its buttons are **Previous match**, **Next match**, **Replace match**, **Replace all**, and **Close search**. Enter in the find field moves forward and Shift+Enter moves back. Escape closes the dialog and returns focus to the opener; Tab follows native modal behaviour.

In read-only mode, finding and navigation still work while the replacement field and replace buttons are disabled. When the plugin is destroyed, the dialog, opener, listeners, and subscriptions are removed by the `Plugin.setup` cleanup.

## Where to look

The [command tests](../../../src/plugins/search/tests/commands.test.ts) run against the real Wasm core and cover content, selection, Undo and Redo, NFC across marks, Vietnamese diacritics, locale, whole words, protected ranges, read-only mode, transaction errors, and instance independence. The [UI tests](../../../src/plugins/search/tests/ui.spec.ts) drive the dialog on a real editor.
