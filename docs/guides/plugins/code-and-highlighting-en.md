# Code and syntax highlighting

[English](code-and-highlighting-en.md) | [Tiếng Việt](code-and-highlighting-vi.md)

[Plugin guides](../readme-en.md#plugin-guides) | [Host integrations](../integrations/integration-en.md#publishing-and-cms)

The [`code()`](../../../src/plugins/code/src/index.ts) plugin, plugin ID `code`, provides inline code, code blocks, code editing keys, and syntax highlighting. It is a standard SDK plugin and has no factory options. `@wasm-editor/editor` exports only the `code` factory; the [highlighting API](../../../src/plugins/code/src/highlight.ts) is reached through the plugin's `highlightCode` field, not through a separate package export.

## Inline code and code blocks

`inlineCode` toggles the `code` mark on the selected text, or on the stored marks at a collapsed caret so the next typed text uses it. It is disabled inside a code block. `clearFormat` from the [formatting plugin](formatting-en.md) also removes inline code.

`codeBlock` turns the selected paragraphs and headings into code blocks with the `plaintext` language, or turns them back into paragraphs when every selected block is already code. A code block holds plain text only: text, whitespace, and line breaks are kept exactly, while inline marks such as bold or links are dropped. A block that contains inline objects, such as an image, cannot be converted without losing data, so the command returns `TEXT_BLOCK_SELECTION_REQUIRED`. Conversion and `codeExit` clear stored marks so new text does not inherit code formatting by accident.

`codeLanguage` sets the language of every selected code block. Accepted values are `plaintext`, `rust`, `javascript`, `typescript`, `html`, `css`, `json`, and `python`; anything else returns `UNKNOWN_CODE_LANGUAGE`.

```js
const block = editor.executeCommand('codeBlock');
if (!block.ok) console.error(block.error.code);
const language = editor.executeCommand('codeLanguage', 'typescript');
if (!language.ok) console.error(language.error.code);
```

## Editing keys

| Key or command | Behavior |
| --- | --- |
| Enter (`codeEnter`) | Replaces the selection with a new line that repeats the leading spaces and tabs of the current line. |
| Tab (`codeIndent`) | Adds two spaces at the start of each selected line, including across several code blocks and in code inside a list. |
| Shift+Tab (`codeOutdent`) | Removes one tab or up to two leading spaces from each selected line. |
| `codeExit` | Inserts an empty paragraph after the code block and moves the caret there without changing the code. |

Inside a code block these keys take precedence over the list plugin's Enter and Tab handling.

## Highlighting

Each language's lexer is a separate module loaded on first use. A lexer only classifies tokens as plain, comment, string, number, keyword, punctuation, or tag. It does not check that code is valid and never executes it; HTML source is shown as text, not interpreted.

The editor renders tokens as text inside `span` elements with known `wasme-code-<kind>` classes and never uses `innerHTML`. Spans are decoration only and are never stored in the document model. After a committed change, only the affected code blocks are highlighted again; the editor skips highlighting during IME composition and discards results that are out of date. A highlighting failure leaves the code unhighlighted and never blocks editing.

`getPublishedHTML()` and content views add the same spans when the plugin is present. In publishing, a highlighter that fails or returns tokens that do not match the text makes the call fail with `PUBLISH_HIGHLIGHT_FAILED`. See [publishing to a CMS](../integrations/integration-en.md#publishing-and-cms).

## Behavior evidence

[Unit tests](../../../src/plugins/code/tests/commands.test.ts) check command output for whitespace, selection direction, indentation, conversion, and token recognition without executing source.
