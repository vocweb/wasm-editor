# Writing aids: autoformat, special characters, HTML source, and statistics

[English](writing-en.md) | [Tiếng Việt](writing-vi.md)

[Plugin guides](../readme-en.md#plugin-guides)

`writing(options?)` (plugin ID `writing`) adds typing shortcuts, a special character picker, an HTML source dialog, a command palette, and word and character counts. The SDK `createEditor()` registers it by default. It calls no external service and never runs code taken from content. Source: [writing plugin](../../../src/plugins/writing/src/index.ts), [autoformat rules](../../../src/plugins/writing/src/auto.ts), [writing UI](../../../src/plugins/writing/src/ui.ts), and [statistics](../../../src/plugins/writing/src/statistics.ts).

```ts
import { countText, createEditor, writing } from '@wasm-editor/editor';

const result = await createEditor({
  element,
  plugins: [writing({ autolink: false, rules: [{ from: '->', to: '→' }] })],
});
if (!result.ok) throw new Error(result.error.code);

const statistics = countText('Xin chào thế giới', 'vi');
console.log(statistics.words, statistics.characters);
```

Call `result.value.destroy()` when the mount is removed.

## Options

`WritingOptions` has `autoformat`, `autolink`, and `textReplacement`, each a boolean that defaults to `true`, and `rules`, a list of `TextRule` `{ from, to }` that replaces the default substitutions. The plugin throws `INVALID_WRITING_RULES` when there are more than 100 rules, a `from` is empty or longer than 128 UTF-16 units, or a `to` is longer than 4,096. Rules are fixed strings; regular expressions and code are never accepted.

## Automatic formatting

Rules run after typed input that ends with a space has been committed. IME composition does not trigger them, and they do not run inside code, text-only nodes, protected nodes, or text that already has a code or link mark. The plugin looks back at most 1,024 UTF-16 units in the current text leaf and never scans the whole document per keystroke. Undo right after a conversion restores the characters you typed instead of removing the whole input.

- Text replacement: by default `(c)` becomes ©, `(r)` becomes ®, and `...` becomes … when followed by a space. Host `rules` replace this list.
- Block shortcuts at the start of a paragraph that holds only that marker: `#` to `######` followed by a space make the matching heading, `-`, `*`, or `+` a bullet list, `1.` a numbered list, `>` a quote, and three backticks a plain-text code block.
- Inline shortcuts: text wrapped in `**` or `__`, `*` or `_`, or backticks, then a space, applies bold, italic, or inline code.
- Autolink: an `http` or `https` URL followed by a space becomes a link, still subject to the core link policy.
- `toggleAutoformat`, `toggleAutolink`, and `toggleTextReplacement` switch each behaviour independently for this editor instance. The setting is not stored in the document.

## Dialogs and commands

- **Special characters** opens a picker of characters and emoji. `insertCharacter` accepts a name or value from the exported `specialCharacters` catalog and inserts it through the normal text path, so Undo and Unicode handling are unchanged. Unknown input returns `UNKNOWN_CHARACTER`.
- **HTML source** shows the normalized HTML fragment. **Apply source** sends it through the Rust filter and reports diagnostics. `sourceEdit(html)` replaces the content in one transaction with Undo, unlike `setHTML`, which clears history. If the document changed after the dialog opened, applying is refused. In read-only mode the source can be viewed and copied but not applied.
- **Commands** opens a palette of the exported `slashCommands`: paragraph, heading 1 and 2, bullet and numbered lists, quote, and code block. Typing `/` alone in a paragraph or level 1 or 2 heading opens it; choosing a command removes the trigger and converts the block in one Undo step. The toolbar button is an alternative to typing `/`. The palette does not open from code blocks or during composition.

## Statistics

The status bar shows word and character counts.

- Words are `Intl.Segmenter` word segments with `isWordLike`; characters are extended grapheme clusters. Bytes and UTF-16 units are not counted, and lone spaces or punctuation are not words.
- Paragraphs, headings, code blocks, and captions count as text. UI labels and atom fallbacks such as merge fields or mentions do not. No characters are added for boundaries between blocks.
- Counts are kept per changed block, totals are cached, and updates are deferred to an animation frame; structural changes rebuild the block list.
- The locale comes from the nearest `lang` in the content and defaults to `en`; an invalid locale falls back to `en`. Word segmentation depends on the browser or Node `Intl` data, so different runtimes may split words differently.
- `countText(text, locale?)` returns `{ words, characters }` for plain text. Its locale defaults to `en`, and an invalid locale throws.

## Where to look

[Command tests](../../../src/plugins/writing/tests/commands.test.ts) and the [end-to-end writing tests](../../../src/tests/e2e/writing.spec.ts). Synthetic events in these tests do not replace checks with an operating system IME.
