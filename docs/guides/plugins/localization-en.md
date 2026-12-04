# Content language, direction, and UI translation

[English](localization-en.md) | [Tiếng Việt](localization-vi.md)

[Plugin guides](../readme-en.md#plugin-guides)

`languageTools(options?)` (plugin ID `language-tools`) sets the language and writing direction of the document and of selected text. The SDK `createEditor()` registers it by default; pass `languageTools({ ... })` in `plugins` to replace it. UI translation is separate and comes from `localize(messages)`. Source: [language tools](../../../src/plugins/localization/src/index.ts) and [localize](../../../src/plugins/localize/src/index.ts).

```ts
import { createEditor, languageTools, localize } from '@wasm-editor/editor';

const result = await createEditor({
  element,
  plugins: [languageTools({ uiDirection: 'rtl' }), localize({ undo: 'Hoàn tác' })],
});
if (!result.ok) throw new Error(result.error.code);

const language = result.value.executeCommand('contentLanguage', 'vi');
if (!language.ok) throw new Error(language.error.code);
```

Call `result.value.destroy()` when the mount is removed.

## Commands

| Command | Value |
| --- | --- |
| `contentLanguage` | Language tag of the whole document |
| `contentDirection` | `ltr`, `rtl`, or `auto` for the document |
| `textLanguage` | Language tag for the selected text, or for text typed next when the selection is collapsed |
| `textDirection` | `ltr`, `rtl`, or `auto` for the selected text, or for text typed next |

Language tags are checked and canonicalized with `Intl.Locale`; invalid input returns `INVALID_LANGUAGE`. Any other direction returns `INVALID_DIRECTION`. Commands change metadata only: they never translate or rewrite the text itself.

## Document metadata

Document language and direction are attributes of the root. They are kept in snapshots and, when present, HTML wraps the fragment in `<div data-node-type="doc" lang="vi" dir="rtl">...</div>`. On import only the single outermost wrapper is read as metadata. `lang` is limited to 64 bytes and `dir` accepts only `ltr`, `rtl`, or `auto`; invalid values and other attributes are dropped. Without metadata, HTML output is the bare fragment. Markdown keeps the metadata through raw HTML. Changes are ordinary transactions with Undo and Redo. See the [core template contract](../../../src/core/tests/templates_contract.rs), which covers the root metadata round trip.

Other plugins read this metadata. Search uses the inherited `lang` of content nodes for case-insensitive matching, and the writing statistics use it to segment words. See [search](search-en.md) and [writing aids](writing-en.md).

## Text marks

Selected-text language and direction are the marks `language` and `direction`, rendered as `span` elements with `lang` and `dir` through the same schema and policy as other marks, never as arbitrary HTML. The plugin registers these marks before the core validates and freezes the schema. Registration extends the text allow-list only; it does not bypass domain, HTML, CSS, or URL checks, and the schema cannot change after creation.

## Toolbar direction and UI translation

- `LanguageOptions.uiDirection` (`ltr` or `rtl`) sets only the toolbar direction, independent of the content direction, and restores the previous direction on cleanup.
- `localize(messages)` (plugin ID `localize`) is not part of the default set. Its keys are command or button IDs for browser-rendered toolbar controls, plus editor keys such as `moreTools`, `cancel`, and `apply`. Missing keys keep the built-in English labels. The `locale` option of `createEditor()` does the same and wins when both supply a key. See [standard plugin configuration](../readme-en.md#standard-plugin-configuration).
- Controls and dialogs created by plugins, such as **Search** or **Templates and fields**, keep their English labels from source.
- Nothing is sent to a translation service, and the document is never translated automatically.

## Where to look

The [writing command tests](../../../src/plugins/writing/tests/commands.test.ts) cover document language metadata and text direction through checked schema registrations.
