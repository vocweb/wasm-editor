# Lists and tasks

[English](lists-en.md) | [Tiếng Việt](lists-vi.md)

[Plugin guides](../readme-en.md#plugin-guides)

The [`lists()`](../../../src/plugins/lists/src/index.ts) plugin, plugin ID `lists`, provides bullet, numbered, task, and multilevel lists. It is a standard SDK plugin with no factory options; the SDK creates a new command registry for each editor. Every content change is a set of steps that the Rust core validates. The plugin never edits the DOM as the document model.

```js
const list = editor.executeCommand('orderedList');
if (!list.ok) console.error(list.error.code);

const start = editor.executeCommand('listStart', '5');
if (!start.ok) console.error(start.error.code);
```

## Commands

| Command | Behavior |
| --- | --- |
| `bulletList`, `orderedList`, `taskList`, `multilevelList` | Create a list or change its type, keeping the blocks and marks inside each item. A task list is a bullet list whose items have a checked state; a multilevel list is a numbered list with hierarchical numbers. |
| `listStyle` | Bullet lists: `disc`, `circle`, `square`. Numbered lists: `decimal`, `lower-alpha`, `upper-alpha`, `lower-roman`, `upper-roman`. |
| `listStart` | Integer from 1 to 1000000 on a numbered list. Other values return `INVALID_ATTRIBUTE`. |
| `listReversed` | Toggle reversed numbering on a numbered list. |
| `listContinue`, `listRestart` | Continue the numbering of the previous list under the same parent, or restart at 1. |
| `toggleTask` | Toggle the selected task items. When some are checked and others are not, all become checked. Enabled only when every selected item is a task. |
| `listIndent`, `listOutdent` | Nest items one level deeper or move them out one level. Tab and Shift+Tab, outside code blocks. |
| `listEnter` | Enter: replace the selection, then split the item. In an empty item, move out one level. |
| `listBackspace` | Backspace at the start of the first item moves it out one level. |

Enter keeps the blocks before and after the caret, and a new task item starts unchecked. Shift+Enter inserts a hard break. Inside a code block in a list, the [code plugin's](code-and-highlighting-en.md#editing-keys) Enter, Tab, and Shift+Tab take over. Indentation never goes below zero, and the first item cannot be nested because it has no previous item.

Structural commands change only the affected sibling range or list subtree, keep the selection direction, and leave content outside the selection untouched. Each command is one Undo step. When a wrapper that has an ID is removed, the ID is kept on the remaining block, or on a quote wrapper when needed, so no duplicate is created.

## Schema and rendering

- On `bullet_list` and `ordered_list`, `style` maps to CSS `list-style-type` and `multilevel` maps to `data-multilevel`.
- Numbered lists have `start` and `reversed`. Tasks use `checked` on `list_item`: `false` means an unfinished task, not a missing checkbox.
- The checkbox has an accessible label, works from the keyboard, is disabled in read-only mode, and updates the model through `toggleTask`. No symbol is inserted into the document text.
- Hierarchical numbering is a CSS counter in the view, in both the editor and content views. No numbers are written into the model.

## Behavior evidence

- [Unit tests](../../../src/plugins/lists/tests/commands.test.ts) run against the real Wasm core: creating and changing list types, reverse selections, numbering, tasks, nesting with several blocks, splitting and leaving items, continued numbering, and Undo.
- [Browser tests](../../../src/tests/e2e/formatting.spec.ts) cover basic list flows.
