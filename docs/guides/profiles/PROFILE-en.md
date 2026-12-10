# Configure toolbar profiles

[English](profile-en.md) | [Tiếng Việt](profile-vi.md)

Select one profile in [`src/editor/config/editor.json`](../../../src/editor/config/editor.json), for example `{"layoutProfile":"default.json"}`. Edit the selected file in [`src/editor/config/layout/`](../../../src/editor/config/layout/default.json), then rebuild the SDK. To add a profile, create another JSON file directly in that directory and set `layoutProfile` to its filename. Only the selected profile is read and bundled; profiles are not merged. Do not edit `src/editor/dist/` or an installed package's generated files. The layout is shared by SDK instances that omit `toolbar`; there is no runtime JSON loading or profile switching.

[Project introduction](../../../README-en.md) | [Technical reference](../readme-en.md) | [Quick start](../quickstart-en.md). The configuration owner is the [layout validator](../../../src/tools/checks/toolbar-layout.mjs); placement belongs to the [browser toolbar layout](../../../src/browser/src/ui/toolbar-layout.ts).

Build and dev use the same profile validation. Restart the dev server after changing `layoutProfile`; editing the selected profile's contents uses Vite's normal file tracking. The default has three rows: text formatting, colors/lists/alignment, and insertion/document tools; row 2 has List group right after Task list, and row 3 has Table group right after Insert table. Omitted tools remain in More tools; narrow containers move overflowing buttons there. See the [button catalog and plugin requirements](../readme-en.md#button-catalog) before adding IDs; its Default profile column shows where each ID sits in the default profile.

### Show or hide navigation panels

`showOutline` and `showDocumentMinimap` are independent boolean options at the root of each profile. Both default to `false`; omitting a key also hides its panel. Set the corresponding key to `true` to show Outline or Document minimap, then rebuild the SDK. These options also apply to instances with an explicit `toolbar`, including `toolbar: false`; they do not disable document or print commands.

```json
{
  "showOutline": false,
  "showDocumentMinimap": false,
  "rows": [[["undo", "redo"]]]
}
```

## 1. Rows, clusters, and entries

The JSON has three nested array levels under `rows`:

- A row is an array of clusters. Configure one, two, or three rows.
- A cluster is a non-empty array of entries. Visible clusters are separated by vertical rules.
- An entry is a button ID string or a [menu group](#toolbar-menu-groups) object. An ID is a case-sensitive string from the [supported catalog](../readme-en.md#button-catalog). Use each ID once across the whole layout, counting both direct IDs and IDs inside every menu group.

For example, `[["undo", "redo"], ["bold", "italic"]]` describes one row with two clusters. Its visual grouping is `Undo Redo | Bold Italic`. The `|` represents a displayed separator, not a button ID; do not put it in JSON. JSON does not allow comments or trailing commas.

<a id="toolbar-menu-groups"></a>

### Menu groups

A menu group is one representative button in a row; pressing it opens a menu containing the original controls in `items` order. Place a menu group in any cluster of row 1, 2, or 3, mixed with string IDs:

```json
["bulletList", "orderedList", "taskList", {
  "id": "listTools",
  "label": "List group",
  "icon": "bulletList",
  "items": ["multilevelList", "listStyle", "listStart"]
}]
```

A group object has exactly four keys; missing or unknown keys are rejected so typos are not ignored:

| Key | Contract |
| --- | --- |
| `id` | Non-empty string without leading or trailing whitespace. Unique among groups and different from every supported control or panel ID. It is only a layout ID: it registers no command and cannot be used in a `toolbar` array. |
| `label` | Non-empty plain text used as the accessible name and tooltip of the representative button and as the accessible name of its menu. It is not shown as visible text. Markup is not interpreted. |
| `icon` | A control ID from the supported catalog; the representative button reuses that control's existing icon. It is only a visual reference and does not count as a use of the control. Icon package names, URLs, and SVG are not accepted. |
| `items` | Non-empty array of control ID strings only. No nested group objects, panel IDs, or internal dialog/panel actions. |

Groups do not nest in JSON. Child IDs in a group count as configured, so they do not also appear as unlisted tools in More tools.

## 2. Complete layouts

Replace the selected profile's entire JSON with one of these objects. The three-row example matches the repository default, including List group and Table group. Leaving a supported tool out of an example moves that tool to More tools when its plugin provides it; it does not disable the feature.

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
      ["bulletList", "orderedList", "taskList", {
        "id": "listTools",
        "label": "List group",
        "icon": "bulletList",
        "items": [
          "multilevelList", "listStyle", "listStart", "listReversed", "listContinue",
          "listRestart", "toggleTask", "listIndent", "listOutdent"
        ]
      }],
      ["outdent", "indent"]
    ],
    [
      ["link", "insertImage", "insertTable", {
        "id": "tableTools",
        "label": "Table group",
        "icon": "insertTable",
        "items": [
          "addRowBefore", "addRowAfter", "addColumnBefore", "addColumnAfter", "deleteRow", "deleteColumn",
          "selectRow", "selectColumn", "selectTable", "mergeCells", "splitCells", "headerRow", "headerColumn",
          "headerScope", "tableCaption", "tableLayout", "tableAlign", "cellAlign", "cellVerticalAlign",
          "tableWidth", "tableHeight", "cellWidth", "cellHeight", "columnWidth", "tableBorderWidth",
          "cellBorderWidth", "tableBorderStyle", "cellBorderStyle", "tableBorderColor", "cellBorderColor",
          "tableBackground", "cellBackground"
        ]
      }, "insertEmbed"],
      ["quote", "insertSpoiler", "codeBlock", "horizontalRule", "insertCharacter"],
      ["search", "sourceEdit"],
      ["fullViewport"]
    ]
  ]
}
```

## 3. Responsive layout and More tools

The configured rows do not wrap or move buttons into another row. When a row is too narrow, its trailing buttons move into one More tools menu at the end of the last configured row. The last row reserves room for that menu. Widening the editor restores buttons to their original row, cluster, and order; empty visible clusters do not leave separators behind.

More tools lists overflow buttons in configuration order, followed by available tools not listed in JSON. It disappears when neither category nor a menu-only panel needs it. The menu stays within the viewport, opens upward when appropriate, and scrolls internally when needed. Buttons inside it show only their icons in a compact grid of up to six columns, fewer when the viewport is narrow, and the menu is only as wide as that grid. Each button keeps its accessible name and shows its label as a hover/focus tooltip. Menu-only panels keep their complete forms and visible text.

Toolbar placement moves the existing controls, so the plugins remain responsible for their actions and state. Select text before opening More tools to format that selection. Editing dialogs return focus to the editing surface. Search, Templates, Page layout, and Assets return to their opener when visible, otherwise to the representative button of the menu group containing it, then More tools, or to the surface if none of these is visible.

### Menu group behavior

- A menu group holds the plugin's original controls, not copies: active/disabled state, the current selection, and dialogs stay owned by the plugin. The menu uses native HTML controls, scrolls internally when long, and stays within the viewport like More tools. Its controls show only their icons in a compact grid of up to four columns, keep their accessible names, and show hover/focus tooltips, including disabled controls on hover.
- Controls not provided by a plugin are skipped. A group with no remaining control hides its representative button and leaves no separator. A group whose controls are all disabled, such as Table group outside a table or in a read-only editor, stays visible.
- When space runs out, the representative button moves into More tools as one unit in configuration order; child controls are never spread out as separate buttons. Inside More tools the group still opens as a submenu. Widening the editor restores it to its original row, cluster, and position.
- Opening another group closes the open one without closing the More tools that contains it. Clicking outside an open group closes that group; clicking outside More tools also closes More tools and its nested groups. The clicked target still receives its action and focus is not pulled back to the toolbar. Clicking inside a trigger/menu is not an outside click for that disclosure; activating a child action closes its group and, when nested there, More tools under the existing command policy.
- Enter or Space opens a group, and Tab moves into its controls. Escape closes the innermost layer: for a group in a row, Escape closes the group and focuses its representative button; for a group inside More tools, the first Escape closes only the group and focuses its representative button, and the second Escape closes More tools and focuses the More tools button. ArrowLeft, ArrowRight, Home, and End skip controls inside closed menus and keep RTL direction.
- If the control just used is no longer visible, focus returns to the group's representative button when visible, otherwise to More tools, and finally to the editing surface.

Removing an ID only changes placement. To change the command set, use the existing `toolbar` array and [plugin composition](../readme-en.md#sdk-configuration). Optional plugins are not enabled by mentioning their IDs; an otherwise valid ID with no provided control is skipped.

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

Run from the repository root after preparing the tools, dependencies, and Rust target in the [build requirements and package instructions](../readme-en.md#1-build-requirements). Python/PHP/React/Vue are not needed for the acceptance demo.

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

Do not skip `build:wasm` after source changes: `build:packages` rejects a stale source/environment fingerprint or mismatched Wasm artifacts. Rebuild both after correcting the configuration. To update another application, pack and install the rebuilt package using the [full build and integration instructions](../readme-en.md#2-build-and-package).

## 6. Configuration errors

Both package build and dev validate the config and selected profile without a fallback. Package validation runs before output is replaced. Errors include the source path and, for invalid entries, an array location such as `rows[0][1][0]`. Menu group errors name the exact field, for example `rows[1][3][3].icon` or `rows[1][3][3].items[0]`; duplicate ID errors also report the first use.

| Problem | Correction |
| --- | --- |
| Missing, malformed, or non-object `editor.json` | Provide an object with a string `layoutProfile`. |
| Missing/wrong-type `layoutProfile`, absolute path, directory traversal, or URL delimiters | Use a direct `.json` filename such as `"default.json"`, without directory separators, `?`, or `#`. |
| Missing profile or a symlink outside the layout directory | Create the selected JSON file directly in `src/editor/config/layout/`. |
| Invalid JSON syntax, comments, or trailing commas | Use valid JSON with a top-level object and a `rows` array. |
| Non-boolean `showOutline` or `showDocumentMinimap` | Use `true` or `false`, not a string or number. |
| Zero rows or more than three rows | Keep one to three rows. |
| An empty row or cluster, or the wrong array nesting | Keep every row and cluster non-empty, with IDs or group objects only at the innermost level. |
| An empty or non-string ID | Use a non-empty string from the supported catalog. |
| An unknown ID, different capitalization, or `"|"` | Use the exact supported ID; separators come from cluster boundaries. |
| A repeated ID, even in another row, between a direct button and `items`, or between two groups | Keep only one occurrence in the whole layout. `icon` does not count as a use. |
| A panel ID or an internal dialog/panel action, including inside `items` | Leave that UI in its plugin-owned menu or dialog. |
| A group object with a missing key, a key other than `id`, `label`, `icon`, `items`, or a wrong-type field | Use exactly the four keys with non-empty strings and a non-empty string array for `items`. |
| A group `id` with leading/trailing whitespace, matching another group, or matching a control/panel ID | Use a distinct layout ID such as `listTools`. |
| An `icon` that is not a supported control ID | Use a catalog control ID such as `bulletList` or `insertTable`; not an icon name, URL, or SVG. |
| A group object inside `items` | Do not nest groups; place the second group directly in a cluster. |

For example, `{"rows":[]}` fails the row limit and `{"rows":[[["bold","bold"]]]}` fails uniqueness. Fix the reported location, run the validation command again, then rebuild Wasm and the package. A valid but unavailable optional control is skipped at runtime; it does not require a fake button or a replacement ID.
