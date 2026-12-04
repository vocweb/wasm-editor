# Links and anchors

[English](links-en.md) | [Tiếng Việt](links-vi.md)

[Plugin guides](../readme-en.md#plugin-guides)

The [`links()`](../../../src/plugins/links/src/index.ts) plugin, plugin ID `links`, provides link and anchor commands. It is a standard SDK plugin with no factory options. Each command takes a single value, so the toolbar can use a one-field labeled dialog and hosts do not need their own multi-field format. A command result is a prepared change; the Rust core still validates URLs and attributes before the transaction commits.

```js
const linked = editor.executeCommand('link', 'https://example.com/guide');
if (!linked.ok) console.error(linked.error.code);

const target = editor.executeCommand('linkTarget', '_blank');
if (!target.ok) console.error(target.error.code);
```

## Links

| Command | Behavior |
| --- | --- |
| `link` | Set the URL on the selected text, or on the stored marks at a collapsed caret so the next typed text is linked. Updating an existing link keeps its title and target. An empty value returns `LINK_URL_REQUIRED`. |
| `linkTitle` | Set the title of an existing link; an empty value removes it. Without a link, returns `LINK_REQUIRED`. |
| `linkTarget` | `_self` or `_blank` on an existing link; other values return `INVALID_LINK_TARGET`. |
| `unlink` | Remove the link and keep the text and other marks. |

The core accepts `http`, `https`, `mailto`, and `tel` URLs, relative URLs, and `#fragment` links. It rejects other schemes, URLs with credentials, and URLs with control characters. Exported `<a>` elements always carry `rel="noopener noreferrer"`.

## Anchors

`anchor` sets the `id` of the block that contains the caret. An empty value generates `anchor-1`, `anchor-2`, and so on, skipping IDs that exist and every `#` destination of a link, including links whose target anchor was deleted. An explicit ID that another block already uses returns `DUPLICATE_ANCHOR_ID`. `removeAnchor` removes the ID without changing or guessing the destination of links that pointed to it.

When pasted or dropped content brings an ID that already exists, the editor renames the ID in the incoming fragment and updates references inside that fragment. Existing links in the document keep their destinations. See [clipboard](clipboard-en.md#copy-and-cut).

## In the editor

Clicking a link inside the editing surface never navigates, so links can be edited safely. The plugin itself never navigates or changes the DOM.

## Behavior evidence

[Unit tests](../../../src/plugins/links/tests/commands.test.ts) check the prepared link marks, title and target updates, link removal, and anchor ID generation with a stubbed command context. URL validation belongs to the core and is applied at commit.
