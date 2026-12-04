# Text and paragraph formatting

[English](formatting-en.md) | [Tiếng Việt](formatting-vi.md)

[Plugin guides](../readme-en.md#plugin-guides)

The [`formatting()`](../../../src/plugins/formatting/src/index.ts) plugin, plugin ID `formatting`, provides character formatting, block types, paragraph attributes, the format painter, and case conversion. It is a standard SDK plugin with no factory options. The SDK creates a new instance for every editor, so format painter state never leaks between editors. Commands only produce document steps; the Rust core validates every transaction against the schema.

Commands that take a value open a labeled dialog with confirm and cancel actions from the toolbar. From code, pass the value to `executeCommand`. Values outside the schema are rejected with `INVALID_ATTRIBUTE` even through direct API calls, without changing the document. Command state reports `enabled`, `active`, `mixed`, and, for valued commands, `value`. Toolbar IDs and their default placement are listed in the [button catalog](../readme-en.md#button-catalog).

```js
const bold = editor.executeCommand('bold');
if (!bold.ok) console.error(bold.error.code);

const size = editor.executeCommand('fontSize', '18px');
if (!size.ok) console.error(size.error.code);

const state = editor.getCommandState('fontSize');
if (state.ok) console.log(state.value.value, state.value.mixed);
```

## Commands

| Command | Behavior or accepted values |
| --- | --- |
| `bold`, `italic`, `underline` | Toggle the mark. Shortcuts: `Mod+b`, `Mod+i`, `Mod+u`, where `Mod` is Ctrl or Command. |
| `strike`, `superscript`, `subscript` | Toggle the mark. Superscript and subscript replace each other. |
| `font` | `sans-serif`, `serif`, `monospace`. |
| `fontSize` | `10px`, `12px`, `14px`, `16px`, `18px`, `24px`, `32px`, `48px`. |
| `textColor`, `backgroundColor`, `highlight` | Colors from the [shared palette](../../../src/browser/src/ui/color-palette.ts) that the schema accepts, compared case-insensitively; background also accepts `transparent`. `backgroundColor` and `highlight` set the same background mark, so the two never conflict. |
| `paragraph`, `heading1` to `heading6` | Change the selected paragraphs and headings, keeping text and supported attributes. |
| `quote` | Wrap the selected blocks in a block quote, or unwrap them. |
| `alignment` | `left`, `center`, `right`, `justify`, `start`, `end`. |
| `lineHeight` | `1`, `1.15`, `1.5`, `2`. |
| `namedStyle` | `body`, `lead`, `small`. |
| `indent`, `outdent` | Change paragraph and heading indentation by 40 px within 0 to 320 px. Disabled inside list items, where the [list plugin](lists-en.md) owns indentation. |
| `horizontalRule` | With a collapsed caret in one paragraph or heading, split the block, insert a horizontal rule, and place the caret in the following paragraph. |
| `clearFormat` | Remove character decoration: bold, italic, underline, strikethrough, superscript, subscript, inline code, font, size, text color, and background. Text, links, language, and block structure and attributes stay. |
| `copyFormat`, `paintFormat`, `paintFormatRepeat`, `cancelFormatPaint` | Copy the decoration at the caret or at the start of the selection; apply it once, or repeatedly until cancelled; cancel. Link targets and IDs are never copied. |
| `upperCase`, `lowerCase`, `titleCase` | Change case of a non-empty selection using the language of the text (a language mark or the nearest inherited `lang`), so locale rules such as Turkish dotted I apply. `titleCase` finds word starts across marks within a block. |

## Selection and typing

Partial and reverse selections split only the text leaves that change and keep the selection direction. Empty paragraphs between the two ends of a selection still belong to a block-formatting command. At a collapsed caret, a mark command changes the stored marks for the next typed text without changing content. The core checks that mark set before applying it, including an empty set that turns formatting off. Steps and the resulting selection commit in one transaction, so Undo restores both. When case conversion changes text length, the selection end is mapped to the new text.

The selection helpers in [`selection.ts`](../../../src/plugins/formatting/src/selection.ts) are internal to the plugin source and are not exported by `@wasm-editor/editor`.

## Behavior evidence

- [Unit tests](../../../src/plugins/formatting/tests/commands.test.ts) run commands against the real Wasm core: reverse, partial, and mixed selections, Undo, stored marks, preserved links and language, the painter, locale-aware case, quotes, headings, and horizontal rules.
- [Browser tests](../../../src/tests/e2e/formatting.spec.ts) cover the toolbar and keyboard flows.

Automated tests do not replace manual checks with a real operating-system IME.
