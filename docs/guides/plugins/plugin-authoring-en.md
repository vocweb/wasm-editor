# Write a plugin with the public API

[English](plugin-authoring-en.md) | [Tiếng Việt](plugin-authoring-vi.md)

[Plugin guides](../readme-en.md#plugin-guides) | [Host integrations](../integrations/integration-en.md)

The runnable example lives in [`src/examples/plugin/`](../../../src/examples/plugin/guide-plugin.mts). It imports only `@wasm-editor/editor` and uses no internal browser or core module. The [`Plugin`](../../../src/browser/src/api/types.ts) type is the contract; this guide covers the decisions around it.

A plugin runs with the host page's JavaScript privileges. The editor does not sandbox plugin code, so load only plugins your application trusts. The core validates every change a command proposes against the schema and the editor state before applying it.

## Declare and register

[`guidePlugin()`](../../../src/examples/plugin/guide-plugin.mts) returns a `Plugin` with its own ID (`guide-emphasis`), a `guide_emphasis` mark, and a `guideEmphasis` command. The mark maps to the fixed HTML tag `strong`; it adds no parser and accepts no arbitrary HTML.

When the editor starts, [schema composition](../../../src/browser/src/api/runtime.ts) merges plugin nodes and marks into the schema once and adds each new mark to the allowed marks of every text node. The schema does not change while the editor is running. A node or mark name that already exists is rejected with `INVALID_PLUGIN` instead of being overwritten.

The host registers the plugin when it creates the editor:

```js
import { createEditor } from '@wasm-editor/editor';
import { guidePlugin } from './guide-plugin.mts';

const result = await createEditor({
  element,
  html: '<p>Public plugin text</p>',
  plugins: [guidePlugin()],
  toolbar: ['guideEmphasis', 'undo'],
  label: 'Plugin document',
});
if (!result.ok) throw new Error(result.error.code);
const editor = result.value;
```

Call `editor.destroy()` when the page or component goes away. Create a new plugin instance for each editor when the plugin keeps state. In [`createEditor`](../../../src/editor/src/index.ts), a plugin whose ID matches a standard plugin replaces that standard plugin; this is how you reconfigure `media`, `image`, and the others. Two plugins with the same ID in `plugins` fail with `INVALID_PLUGIN`. Command names must not repeat another plugin's command or the reserved `undo`, `redo`, and `fullViewport`; see [SDK configuration](../readme-en.md#sdk-configuration).

## Commands

A command receives a read-only [`CommandContext`](../../../src/browser/src/api/types.ts) and returns `Result<CommandOperation>`. The example reads the node at the selection head with `nodeAt`, keeps its other marks, and returns one `setMarks` step. It returns `TEXT_REQUIRED` when the selection is not a text selection or the head is not on a text leaf. The example formats the whole text leaf at the head; it does not apply the mark to only part of a range.

The core owns protected-region checks, read-only mode, quotas, and Undo for the operation a command returns. A command describes changes through steps; it never edits the DOM or a snapshot to imitate the model.

Commands that take a value declare `input`. `input.type: 'color'` shows a color picker with swatches, names, and hex values; `input.options` is still a list of strings, and the call is still `execute(context, value)`. For example: `input: { label: 'Brand color', type: 'color', options: ['#000000', '#ff0000'] }`. Without `type`, the regular input or select is used. The UI list does not replace validation: the command and the model's CSS domains must still accept the chosen value.

## Nodes and node views

A new node is declared in `nodes` with the same kind of fixed HTML mapping. `nodeViews` is display only and is accepted only for atom nodes; the [renderer](../../../src/browser/src/view/renderer.ts) rejects a node view for a non-atom node or a duplicate view with `INVALID_PLUGIN`. A node that has a node view also needs a `staticNodeViews` entry from the same plugin before the document can be published; otherwise [publishing](../../../src/browser/src/content/publication.ts) fails with `PUBLISH_UNSUPPORTED_NODE_VIEW`. Never insert unchecked HTML into the DOM. Network services belong in opt-in plugins with a host contract, such as the [asset manager](asset-manager-en.md).

## Run the example

1. Build and pack the editor as described in [Build and package](../readme-en.md#2-build-and-package), then install the tarball into an existing Vite host.
2. Copy the three files from [`src/examples/plugin/`](../../../src/examples/plugin/index.html) into the host root and use `index.html` as the entry. Do not use a workspace alias.
3. Open the page and press `Emphasize current text`. The core adds the mark and the renderer shows the text in bold.
4. Press `Round-trip HTML`. The [host script](../../../src/examples/plugin/main.mjs) exports HTML and loads it back through the parser and core; the mark survives through its fixed HTML mapping. The output box shows the exported HTML.
5. Press `Destroy example`. The host destroys the editor and removes its listeners. `pagehide` runs the same cleanup. The example has no autosave or backend.

[`src/editor/tests/package.spec.ts`](../../../src/editor/tests/package.spec.ts) runs these steps against the packed package in a real browser. The example is a minimal extension; it is not a plugin framework and not a way to run untrusted code.
