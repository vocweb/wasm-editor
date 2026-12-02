# Configure toolbar profiles

[English](PROFILE-en.md) | [Tiếng Việt](PROFILE-vi.md)

Select one profile in [`src/editor/config/editor.json`](../../../src/editor/config/editor.json), for example `{"layoutProfile":"default.json"}`. Edit the selected file in [`src/editor/config/layout/`](../../../src/editor/config/layout/default.json), then rebuild the SDK. To add a profile, create another JSON file directly in that directory and set `layoutProfile` to its filename. Only the selected profile is read and bundled; profiles are not merged. Do not edit `src/editor/dist/` or an installed package's generated files. The layout is shared by SDK instances that omit `toolbar`; there is no runtime JSON loading or profile switching.

[Project introduction](../../../README-en.md) | [Technical reference](../README-en.md) | [Quick start](../QUICKSTART-en.md). The configuration owner is the [layout validator](../../../src/tools/checks/toolbar-layout.mjs); placement belongs to the [browser toolbar layout](../../../src/browser/src/ui/toolbar-layout.ts).

Build and dev use the same profile validation. Restart the dev server after changing `layoutProfile`; editing the selected profile's contents uses Vite's normal file tracking. The default has three rows: text formatting, colors/lists/alignment, and insertion/document tools. Omitted tools remain in More tools; narrow containers move overflowing buttons there. See the [button catalog and plugin requirements](../README-en.md#button-catalog) before adding IDs.

### Show or hide navigation panels

`showOutline` and `showDocumentMinimap` are independent boolean options at the root of each profile. Both default to `false`; omitting a key also hides its panel. Set the corresponding key to `true` to show Outline or Document minimap, then rebuild the SDK. These options also apply to instances with an explicit `toolbar`, including `toolbar: false`; they do not disable document or print commands.

```json
{
  "showOutline": false,
  "showDocumentMinimap": false,
  "rows": [[["undo", "redo"]]]
}
```

## 1. Rows, groups, and IDs

The JSON has three nested array levels under `rows`:

- A row is an array of groups. Configure one, two, or three rows.
- A group is a non-empty array of button IDs. Visible groups are separated by vertical rules.
- An ID is a case-sensitive string from the [supported catalog](../README-en.md#button-catalog). Use each ID once across the whole layout.

For example, `[["undo", "redo"], ["bold", "italic"]]` describes one row with two groups. Its visual grouping is `Undo Redo | Bold Italic`. The `|` represents a displayed separator, not a button ID; do not put it in JSON. JSON does not allow comments or trailing commas.

## 2. Complete layouts

Replace the selected profile's entire JSON with one of these objects. The three-row example matches the repository default. Leaving a supported tool out of an example moves that tool to More tools when its plugin provides it; it does not disable the feature.

### One row

```json
{
  "rows": [
    [
      ["undo", "redo"],
      ["bold", "italic", "underline"],
      ["search", "sourceEdit"],
      ["fullViewport"]
    ]
  ]
}
```

### Two rows

```json
{
  "showOutline": false,
  "showDocumentMinimap": false,
  "rows": [
    [
      ["undo", "redo"],
      ["bold", "italic", "underline", "strike"],
      ["paragraph", "heading2"],
      ["bulletList", "orderedList"]
    ],
    [
      ["link", "insertImage", "insertTable", "codeBlock"],
      ["search", "sourceEdit"],
      ["fullViewport"]
    ]
  ]
}
```

### Three rows (default)

```json
{
  "showOutline": false,
  "showDocumentMinimap": false,
  "rows": [
    [
      ["undo", "redo"],
      ["paragraph", "heading1", "heading2", "heading3"],
      ["font", "fontSize"],
      ["bold", "italic", "underline", "strike"],
      ["clearFormat"]
    ],
    [
      ["textColor", "backgroundColor", "highlight"],
      ["superscript", "subscript", "inlineCode"],
      ["alignment", "lineHeight"],
      ["bulletList", "orderedList", "taskList"],
      ["outdent", "indent"]
    ],
    [
      ["link", "insertImage", "insertTable", "insertEmbed"],
      ["quote", "codeBlock", "horizontalRule", "insertCharacter"],
      ["search", "sourceEdit"],
      ["fullViewport"]
    ]
  ]
}
```

## 3. Responsive layout and More tools

The configured rows do not wrap or move buttons into another row. When a row is too narrow, its trailing buttons move into one More tools menu at the end of the last configured row. The last row reserves room for that menu. Widening the editor restores buttons to their original row, group, and order; empty visible groups do not leave separators behind.

More tools lists overflow buttons in configuration order, followed by available tools not listed in JSON. It disappears when neither category nor a menu-only panel needs it. The menu stays within the viewport, opens upward when appropriate, and scrolls internally when needed.

Toolbar placement moves the existing controls, so the plugins remain responsible for their actions and state. Select text before opening More tools to format that selection. Editing dialogs return focus to the editing surface. Search, Templates, Page layout, and Assets return to their opener when visible, otherwise to More tools, or to the surface if neither is available.

Removing an ID only changes placement. To change the command set, use the existing `toolbar` array and [plugin composition](../README-en.md#sdk-configuration). Optional plugins are not enabled by mentioning their IDs; an otherwise valid ID with no provided control is skipped.

## 4. SDK and browser compatibility

The selection point is [`createEditor`](../../../src/editor/src/index.ts). The existing `toolbar` option remains `readonly string[] | false`; there is no public layout option.

| Initialization | Placement contract |
| --- | --- |
| SDK `createEditor`, `toolbar` omitted | Uses the built JSON layout. Unlisted controls and host UI without standard IDs go into More tools. |
| Direct browser factory, `toolbar` omitted | Keeps browser defaults (`undo`, `redo`, `fullViewport`) and plugin controls, without importing the SDK JSON. |
| SDK or browser with an explicit array, including `[]` | Keeps the array's command order and semantics, plus plugin-owned controls. Does not use JSON or its row limit. The existing fallback puts command buttons after the first twelve into More tools. |
| SDK or browser with `toolbar: false` | Hides the entire toolbar, including plugin controls and panels. Registration does not make it visible. |

An explicit array controls command buttons, not every plugin-owned UI control. Thus `toolbar: []` does not disable plugin UI. Passing `defaultToolbar` or `defaultToolbar.filter(...)` is also an explicit array and opts out of JSON placement. The SDK exports [`defaultToolbar`](../../../src/editor/src/toolbar.ts) unchanged; it is not the JSON ID catalog.

A JSON ID may identify a dialog opener even when a command has the same name. In the JSON layout, `sourceEdit` means the Writing plugin's HTML source opener. In an explicit `['sourceEdit']` array, the command button retains its original command semantics and the plugin's separate opener remains separate. Do not use opener IDs such as `search` as command-array entries unless a registered command actually provides that name.

Existing host plugins can still call `editor.toolbar.append(...)`. In JSON mode, their unregistered root nodes go into More tools as complete UI, in adoption order after standard tools. Labels and icons do not become supported JSON IDs. In the non-JSON branches, host append behavior is retained.


## 5. Validate, rebuild, and run

Run from the repository root after preparing the tools, dependencies, and Rust target in the [build requirements and package instructions](../README-en.md#1-build-requirements). Python/PHP/React/Vue are not needed for the acceptance demo.

After editing JSON, validate it without rebuilding Wasm:

```sh
node --input-type=module -e "import { checkToolbarLayout } from './src/tools/checks/toolbar-layout.mjs'; await checkToolbarLayout(process.cwd());"
```

A successful validation exits without output. Rebuild in this order, then start the acceptance demo:

```sh
pnpm build:wasm
pnpm build:packages
pnpm dev
```

Open `http://127.0.0.1:4173/`. Resize the editor, open More tools, and check your chosen controls. Press `Ctrl+C` to stop the server. Commands are owned by the [workspace manifest](../../../package.json), [Wasm build](../../../src/tools/build/wasm.mjs), [package build](../../../src/tools/build/packages.mjs), and [demo config](../../../src/tools/config/vite.config.ts).

Do not skip `build:wasm` after source changes: `build:packages` rejects a stale source/environment fingerprint or mismatched Wasm artifacts. Rebuild both after correcting the configuration. To update another application, pack and install the rebuilt package using the [full build and integration instructions](../README-en.md#2-build-and-package).

## 6. Configuration errors

Both package build and dev validate the config and selected profile without a fallback. Package validation runs before output is replaced. Errors include the source path and, for invalid entries, an array location such as `rows[0][1][0]`.

| Problem | Correction |
| --- | --- |
| Missing, malformed, or non-object `editor.json` | Provide an object with a string `layoutProfile`. |
| Missing/wrong-type `layoutProfile`, absolute path, directory traversal, or URL delimiters | Use a direct `.json` filename such as `"default.json"`, without directory separators, `?`, or `#`. |
| Missing profile or a symlink outside the layout directory | Create the selected JSON file directly in `src/editor/config/layout/`. |
| Invalid JSON syntax, comments, or trailing commas | Use valid JSON with a top-level object and a `rows` array. |
| Non-boolean `showOutline` or `showDocumentMinimap` | Use `true` or `false`, not a string or number. |
| Zero rows or more than three rows | Keep one to three rows. |
| An empty row or group, or the wrong array nesting | Keep every row and group non-empty, with IDs only at the innermost level. |
| An empty or non-string ID | Use a non-empty string from the supported catalog. |
| An unknown ID, different capitalization, or `"|"` | Use the exact supported ID; separators come from group boundaries. |
| A repeated ID, even in another row | Keep only one occurrence in the whole layout. |
| A panel ID or an internal dialog/panel action | Leave that UI in its plugin-owned menu or dialog. |

For example, `{"rows":[]}` fails the row limit and `{"rows":[[["bold","bold"]]]}` fails uniqueness. Fix the reported location, run the validation command again, then rebuild Wasm and the package. A valid but unavailable optional control is skipped at runtime; it does not require a fake button or a replacement ID.
