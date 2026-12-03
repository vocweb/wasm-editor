# Wasm Editor technical reference

[English](README-en.md) | [Tiếng Việt](README-vi.md)

[Project introduction](../../README-en.md) | [Quick start](QUICKSTART-en.md) | [Toolbar profiles](profiles/PROFILE-en.md) | [Button catalog](#button-catalog)

Wasm Editor is a visual HTML editor with a Rust/WebAssembly core. The browser package does not require React or Vue. A successful build is not release certification; the [acceptance record](../../src/tests/test-environment.json) and build receipts own that evidence.

## 1. Build requirements

| Tool | Required version or target |
| --- | --- |
| Node.js | >=24.13.0 (stable releases, including Node 26 and newer) |
| pnpm | 10.28.2 |
| Rust via rustup | 1.93.1, available as the `stable` toolchain |
| Rust target | `wasm32-unknown-unknown` |
| wasm-bindgen CLI | 0.2.113 |
| Binaryen (`wasm-opt`) | 133 |

Install these tools before building. The build scripts do not install them. The [Rust launcher](../../src/tools/rust.mjs) checks the compiler behind `stable` and rejects a different version.

Node 24.13.0 is the minimum, not the only allowed version. The [CI workflow](../../.github/workflows/quality.yml) checks tooling on baseline 24.13.0, the latest Node 24 and 26, and the latest stable release (`node`) whenever it runs. Allowing newer versions does not certify the full build or every future release; Node prerelease/nightly versions are outside the support policy.

Check Node, pnpm, and Rust:

```sh
node --version
pnpm --version
rustup run stable rustc --version
```

The build finds wasm-bindgen in its wasm-pack cache or `$HOME/.cargo/bin`. For another location, set `WASM_BINDGEN`. `wasm-opt` must be on `PATH`, or set `WASM_OPT` to its executable. Replace the paths below with your installed binaries:

```sh
export WASM_BINDGEN=/absolute/path/to/wasm-bindgen
export WASM_OPT=/absolute/path/to/wasm-opt
"$WASM_BINDGEN" --version
"$WASM_OPT" --version
```

See the [build script](../../src/tools/build/wasm.mjs) and [environment versions](../../src/tests/test-environment.json).

## 2. Build and package

Run from the repository root. The dependency fetch needs network access on the first run. The Wasm build then uses Cargo's offline mode.

```sh
pnpm install --frozen-lockfile --ignore-scripts
rustup target add wasm32-unknown-unknown --toolchain stable
pnpm rust fetch --locked
pnpm build:wasm
pnpm build:packages
mkdir -p src/tests/artifacts/package
pnpm --dir src/editor pack --pack-destination ../tests/artifacts/package

export EDITOR_REPO="$PWD"
export EDITOR_TARBALL="$EDITOR_REPO/src/tests/artifacts/package/wasm-editor-editor-0.2.0.tgz"
```

Keep these variables in the same terminal for the integration commands below.

- `src/wasm/pkg/` contains the Wasm binary and generated bindings.
- `src/editor/dist/` contains JavaScript, CSS, type declarations, Wasm, and license files.
- `src/tests/artifacts/package/wasm-editor-editor-0.2.0.tgz` is the package to install in another project.

After changing source files, run `build:wasm` before `build:packages`. The [package build](../../src/tools/build/packages.mjs) rejects stale Wasm artifacts. Keep the generated bindings unchanged. The [package manifest](../../src/editor/package.json) owns package exports and the tarball version.

To compile only the native Rust core after fetching dependencies:

```sh
pnpm rust build --release --locked --offline -p wasm-editor-core
```

To check TypeScript:

```sh
pnpm check:types
```

## 3. Run the development editor

After `pnpm build:wasm`, run:

```sh
pnpm dev
```

Open `http://127.0.0.1:4173/`. Press `Ctrl+C` to stop the server. This server runs the repository's acceptance example; use the tarball for integration into another project. The [demo config](../../src/tools/config/vite.config.ts) owns the address and selected toolbar profile.

## 4. Integrate with a bundler

In your web project, install the tarball built in section 2:

```sh
cd /absolute/path/to/your-web-project
npm install "$EDITOR_TARBALL"
```

The following example assumes a client-side module entry processed by a bundler that supports ESM, CSS imports, and Wasm assets. Add this markup to your page:

```html
<div id="editor"></div>
<button id="export" type="button" disabled>Export HTML</button>
<textarea id="output" rows="8" readonly></textarea>
```

Add this code to the client entry, after the page elements are available:

```js
import { createEditor } from '@wasm-editor/editor';
import '@wasm-editor/editor/style.css';
import '@wasm-editor/editor/wasme-style.css';

const button = document.querySelector('#export');
const output = document.querySelector('#output');
const controller = new AbortController();
let editor;

window.addEventListener('pagehide', () => {
  controller.abort();
  editor?.destroy();
  editor = undefined;
  button.disabled = true;
}, { once: true });

const result = await createEditor({
  element: document.querySelector('#editor'),
  html: '<p>Hello</p>',
  label: 'Document content',
  signal: controller.signal,
});

if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}`);
if (controller.signal.aborted) {
  result.value.destroy();
} else {
  editor = result.value;
  button.disabled = false;
}

button.addEventListener('click', () => {
  if (!editor) return;
  const exported = editor.getHTML();
  if (!exported.ok) throw new Error(`${exported.error.code}: ${exported.error.message}`);
  output.value = exported.value.content;
});
```

`createEditor()` and `getHTML()` return a `Result`; check `ok` before using `value`, and inspect `diagnostics` for conversion losses even on success. The example puts HTML in the textarea. Your application decides how to submit or store it.

Create each editor on its own element. Call `destroy()` when removing it. For SPA routes or components, also abort pending initialization and destroy the instance during unmount. Reload a page restored from the browser's back/forward cache before creating a new session.

For server-rendered applications, initialize the editor in the browser after mounting. Let the editor own the contents of its mount element. See the [browser factory and lifecycle](../../src/browser/src/editor.ts).

## 5. Run without a bundler

The HTML example loads JavaScript, CSS, and Wasm directly from the installed package. It needs Python 3 for the local HTTP server.

Run from the repository root with the variables from section 2 still set:

```sh
export HTML_DEMO="$(mktemp -d)"
cp -R "$EDITOR_REPO/src/examples/html/." "$HTML_DEMO/"
npm install --prefix "$HTML_DEMO" --no-save --package-lock=false --ignore-scripts "$EDITOR_TARBALL"
python3 -m http.server 4180 --bind 127.0.0.1 --directory "$HTML_DEMO"
```

Open `http://127.0.0.1:4180/`. Press `Ctrl+C` to stop the server. Use HTTP(S), not `file://`.

For an existing static site, copy the complete `src/editor/dist/` directory into its public assets. Load `editor.js` with a module script, `editor.css` for UI and `wasme-style.css` for content with separate stylesheet links. Keep `wasm/` and all JavaScript chunks in their original relative locations. The [HTML example](../../src/examples/html/) shows the direct import paths.

## 6. PHP, React, and Vue

### PHP

PHP serves the page; the editor runs in the browser. With PHP CLI installed, run from the repository root:

```sh
export PHP_DEMO="$(mktemp -d)"
cp -R "$EDITOR_REPO/src/examples/php/." "$PHP_DEMO/"
npm install --prefix "$PHP_DEMO" --no-save --package-lock=false --ignore-scripts "$EDITOR_TARBALL"
php -S 127.0.0.1:4181 -t "$PHP_DEMO"
```

Open `http://127.0.0.1:4181/`. The example escapes initial HTML in PHP and exports edited HTML to a textarea. It has no save endpoint. See the [PHP source](../../src/examples/php/).

### React

Use an existing Vite React application with `build` and `dev` scripts. The commands replace `src/App.jsx`, so use a demo application or back up that file first.

```sh
cd /absolute/path/to/your-react-app
npm install "$EDITOR_TARBALL"
cp "$EDITOR_REPO/src/examples/react/App.jsx" src/App.jsx
npm run build
npm run dev -- --host 127.0.0.1 --port 4182
```

Open `http://127.0.0.1:4182/`. The [React component](../../src/examples/react/App.jsx) initializes in `useEffect` and handles cleanup and StrictMode remounts.

### Vue

Use an existing Vite Vue application with `build` and `dev` scripts. The commands replace `src/App.vue`, so use a demo application or back up that file first.

```sh
cd /absolute/path/to/your-vue-app
npm install "$EDITOR_TARBALL"
cp "$EDITOR_REPO/src/examples/vue/App.vue" src/App.vue
npm run build
npm run dev -- --host 127.0.0.1 --port 4183
```

Open `http://127.0.0.1:4183/`. The [Vue component](../../src/examples/vue/App.vue) initializes in `onMounted` and releases resources in `onBeforeUnmount`.

## 7. Deployment

- Serve `.js` as JavaScript, `.css` as `text/css`, and `.wasm` as `application/wasm`. Missing asset URLs must not return the application's HTML fallback.
- Preserve relative asset paths, including when deploying under a subdirectory. A bundler must emit the package's Wasm asset.
- Allow the required script, stylesheet, and asset origins in your CSP. Wasm compilation may require `'wasm-unsafe-eval'` in `script-src`. The [HTML example](../../src/examples/html/index.html) has a same-origin CSP with separate script and CSS files.
- Editors load both `@wasm-editor/editor/style.css` and `@wasm-editor/editor/wasme-style.css`; the first contains UI styles, not an alias. CMS readers load the same version of `wasme-style.css` inside each shadow root, without editor UI CSS.
- Toolbar buttons use locally bundled Font Awesome Free SVG icons, accessible labels, and hover/focus tooltips. More tools shows icons with text labels. No Font Awesome CDN or webfont is required; retain the Fonticons attribution and CC BY 4.0/MIT notices in `dist/THIRD-PARTY-NOTICES.txt`. The [package build](../../src/tools/build/packages.mjs) owns these notices.
- To customize the SDK's default toolbar, edit the source JSON and rebuild using the [profile guide](profiles/PROFILE-en.md). Explicit `toolbar` arrays and `false` opt out of JSON row placement; direct browser factories do not load the SDK profile.
- The application owns form submission, storage, authentication, and server-side validation. Keep service secrets out of browser code.
- Asset management, document import, proofing, and mentions are optional plugins. Configure their adapters only when needed. Your application tests the real services; see the [host integration guide](../integrations/host.md).
- `createContentView` from `@wasm-editor/editor/view` remains a core/WASM viewer. CMS readers use the independent `@wasm-editor/editor/content` entry; see the [publication/CMS trust boundary](../integrations/host.md#xuất-bản-và-cms).
- Keep the package's license files, dependency notices, and corresponding MPL sources when distributing it. The project uses [Apache-2.0](../../LICENSE).

<a id="sdk-configuration"></a>

## 8. SDK configuration

### EditorOptions

The public contract is [`EditorOptions`](../../src/browser/src/api/types.ts). The [SDK factory](../../src/editor/src/index.ts) composes standard plugins; the [browser factory](../../src/browser/src/editor.ts) and [runtime](../../src/browser/src/api/runtime.ts) own initialization and defaults.

| Option | Type | Use and default when omitted |
| --- | --- | --- |
| `element` | `HTMLElement` | Required browser mount element. Its existing children are restored on `destroy()`; they are not imported as initial content. Use a separate element per instance. |
| `html` | `string` | Initial HTML, validated through the core. Omission starts from empty HTML unless `snapshot` is supplied. Cannot be combined with `snapshot`. |
| `snapshot` | `string` | Restore an exported snapshot. Cannot be combined with `html`. |
| `schema` | `string` | Complete schema JSON, not a partial object. Omission uses the core's default schema. Plugin nodes/marks are then composed by the runtime. See `Schema` in the public types. |
| `plugins` | `readonly Plugin[]` | SDK overrides standard plugins by matching `id`, and appends new IDs. Omission keeps standard plugins. The direct browser factory has no standard composition. |
| `toolbar` | `readonly string[]` or `false` | Omission uses the SDK's built profile. An explicit array is an ordered command list; `false` hides the whole toolbar. See the compatibility rules below and the profile guide. |
| `locale` | `Readonly<Record<string, string>>` | UI message overrides. Host entries take precedence over plugin messages; missing messages retain stock fallbacks. This does not set document language. |
| `theme` | `string` | Adds one host CSS class token to the editor mount. Does not load a stylesheet. Omission adds no host theme class. |
| `placeholder` | `string` | Empty-document hint, excluded from saved content. Falls back to `locale.placeholder`, then `Start writing…`. |
| `readOnly` | `boolean` | Initial write restriction; default `false`. Independent of toolbar visibility. |
| `label` | `string` | Accessible label of the editing surface. Falls back to `locale.document`, then `Document`. |
| `signal` | `AbortSignal` | Abort initialization or destroy the created editor when the host lifetime ends. Omission leaves cleanup to the host. |
| `wasm` | `URL`, `Response`, `ArrayBuffer`, or `WebAssembly.Module` | Custom Wasm input. Omission uses the generated binding's default asset location. Initialization is shared by the module, so supply custom input before its first load. |

Providing both content inputs returns `INVALID_OPTIONS`; an already-aborted signal returns `ABORTED`; an occupied mount returns `ALREADY_MOUNTED`. Wasm loading failures return `WASM_LOAD_FAILED`. Plugin composition/registration can return `INVALID_PLUGIN`. Handle the returned `Result` rather than assuming initialization succeeded.

### Standard plugin configuration

[`defaultPlugins`](../../src/editor/src/default-plugins.ts) enables the standard factories below. Pass a newly configured factory through `plugins` to replace its same-ID default; do not append a second copy with a different ID. Duplicate override IDs are rejected by [composition](../../src/editor/src/compose-plugins.ts). A replacement owns the entire plugin, not a partial option merge. Create fresh stateful plugin instances for each editor.

| Factory and plugin ID | Public configuration |
| --- | --- |
| [`formatting()`](../../src/plugins/formatting/src/index.ts), `formatting` | No factory options. |
| [`lists()`](../../src/plugins/lists/src/index.ts), `lists` | No factory options. |
| [`links()`](../../src/plugins/links/src/index.ts), `links` | No factory options. |
| [`code()`](../../src/plugins/code/src/index.ts), `code` | No factory options. |
| [`table()`](../../src/plugins/table/src/index.ts), `table` | No factory options. |
| [`image()`](../../src/plugins/image/src/index.ts), `image` | No factory options. Image URLs are governed by schema policy. |
| [`media(options?)`](../../src/plugins/media/src/index.ts), `media` | `providers?: readonly MediaProvider[]`, default `[]`; `autoLoad?: boolean`, default `false`. Each provider has `id`, `origin`, and `embedURL(source: URL): URL`. Source and resulting embed URL must use the configured origin and satisfy schema policy. |
| [`writing(options?)`](../../src/plugins/writing/src/index.ts), `writing` | `autoformat`, `autolink`, `textReplacement`: optional booleans, each default `true`. `rules?: readonly TextRule[]` replaces default substitutions. Each rule has non-empty `from` and plain-text `to`. Limits: at most 100 rules, `from` at most 128 UTF-16 units, `to` at most 4096. See [rule validation](../../src/plugins/writing/src/auto.ts). |
| [`search()`](../../src/plugins/search/src/index.ts), `search` | No factory options. `SearchQuery` configures individual searches, not the factory. |
| [`templates(options?)`](../../src/plugins/templates/src/index.ts), `templates` | `templates?: readonly StaticTemplate[]`, default `[]`; entries have `id`, `title`, `html`. `values?: Readonly<Record<string, string>>` supplies default plain-text merge values. An empty catalog disables template insertion. |
| [`languageTools(options?)`](../../src/plugins/localization/src/index.ts), `language-tools` | `uiDirection?: 'ltr' \| 'rtl'` sets toolbar direction. Omission leaves its existing direction. Document and selected-text language/direction use separate commands. |
| [`clipboard(options?)`](../../src/plugins/clipboard/src/index.ts), `clipboard` | `markdownPaste?: boolean`, default `true`. |
| [`documentTools()`](../../src/plugins/document/src/index.ts), `document` | No factory options. |
| [`layout(settings?)`](../../src/plugins/layout/src/index.ts), `layout` | `PageSettings`: `paper: 'A4' \| 'Letter'`, `orientation: 'portrait' \| 'landscape'`, `margin: number` in mm, finite and between 0 and 50. Defaults: `A4`, `portrait`, `20`. Passing settings requires all three fields. Invalid settings throw `INVALID_PAGE_SETTINGS` while creating the plugin. |

For UI translation, add [`localize(messages)`](../../src/plugins/localize/src/index.ts), plugin ID `localize`, or pass `locale` directly. `localize` is not a standard default plugin. `locale` overrides it when both supply the same key.

This example configures existing standard plugins without removing the others. It keeps source-profile placement by omitting `toolbar`. The caller handles the result and lifecycle as in the bundler example.

```js
import {
  createEditor, writing, clipboard, templates, languageTools, layout, media, localize,
} from '@wasm-editor/editor';
import '@wasm-editor/editor/style.css';
import '@wasm-editor/editor/wasme-style.css';

function mountConfiguredEditor(element, signal) {
  return createEditor({
    element,
    html: '<p>Hello</p>',
    label: 'Document content',
    placeholder: 'Write a document',
    readOnly: false,
    theme: 'host-editor',
    signal,
    locale: { undo: 'Undo change' },
    plugins: [
      writing({ autoformat: true, autolink: false, textReplacement: true,
        rules: [{ from: '(c)', to: '©' }] }),
      clipboard({ markdownPaste: false }),
      templates({ templates: [{ id: 'letter', title: 'Letter', html: '<p>Hello</p>' }],
        values: { name: 'An' } }),
      languageTools({ uiDirection: 'ltr' }),
      layout({ paper: 'A4', orientation: 'portrait', margin: 15 }),
      media({ providers: [], autoLoad: false }),
      localize({ redo: 'Redo change' }),
    ],
  });
}
```

To configure embeds, use the host-owned media origin and a provider mapping that matches that service. The origin below is an example, not a bundled media service:

```js
import { media } from '@wasm-editor/editor';

const mediaPlugin = media({
  providers: [{
    id: 'host',
    origin: 'https://media.example',
    embedURL: source => new URL('/embed' + source.pathname, source.origin),
  }],
  autoLoad: false,
});
```

Pass `mediaPlugin` in `plugins`. Provider registration does not grant URL access: the complete `schema` must also allow the service through `policy.base_url`/`policy.media_origins`; images use `policy.image_origins`. See [`Schema`](../../src/browser/src/api/types.ts) and [media URL enforcement](../../src/plugins/media/src/index.ts). Keep credentials out of these URLs and callbacks' browser-visible results.

### Optional host plugins and custom plugins

These factories are exported by the SDK but absent from `defaultPlugins`. Supply real host implementations, then pass the resulting plugins through `plugins`.

| Factory | Configuration contract and owning guide |
| --- | --- |
| `assetManager(adapter)` | [`AssetAdapter`](../../src/plugins/asset-manager/src/contract.ts): optional `list`, `search`, `select`, `upload`, `rename`, `delete`, `transform`, `variants` callbacks. Only supplied capabilities are available. No asset service is bundled. |
| `documentImport(adapter)` | [`DocumentAdapter.convert(input, context)`](../../src/plugins/import/src/contract.ts) converts DOCX/DOTX to `Result<ConvertedDocument>`; see [document import](../integrations/documents.md). The host converter owns archive safety and durable image URLs. |
| `proofing(adapter)` | [`ProofingAdapter.check(input, context)`](../../src/plugins/proofing/src/contract.ts) returns `Result<ProofingReport>`; see [language services](../integrations/language.md). |
| `mentions(source)` | [`MentionSource.query(query, context)`](../../src/plugins/mentions/src/contract.ts) returns `Result<readonly Mention[]>` with stable IDs and plain-text labels; see [mentions](../integrations/mentions.md). |

Adapter callbacks are asynchronous and return the public `Result` shape. Context provides cancellation and progress. The [host integration guide](../integrations/host.md) owns service lifecycle, security responsibilities, and real-service acceptance. These plugins do not add accounts, a backend, DOCX/PDF export, or AI services.

For custom extensions, [`Plugin`](../../src/browser/src/api/types.ts) exposes required `id` and optional `commands`, `nodes`, `marks`, `locale`, `highlightCode`, `clipboard`, `nodeViews`, and `setup`. Return cleanup from `setup` for host UI and subscriptions. Command names cannot duplicate another plugin's commands or the browser's reserved `undo`, `redo`, and `fullViewport`; node/mark registrations cannot duplicate existing schema entries. See the [browser registration](../../src/browser/src/editor.ts) and [schema composition](../../src/browser/src/api/runtime.ts).

### Source JSON versus runtime toolbar

Source JSON is build-time configuration: [`editor.json`](../../src/editor/config/editor.json) selects a single layout profile, which controls rows/groups and navigation panels after rebuilding. It is not an `EditorOptions` field, runtime fetch, or per-instance profile selector. See [profile selection, examples, validation, and rebuilding](profiles/PROFILE-en.md).

An explicit runtime array contains command names and bypasses JSON row placement:

```js
import { createEditor } from '@wasm-editor/editor';

function mountCommandToolbar(element) {
  return createEditor({
    element,
    html: '<p>Hello</p>',
    toolbar: ['undo', 'redo', 'bold', 'italic', 'fullViewport'],
  });
}
```

`toolbar: []` removes command buttons, but plugin-owned controls can still appear. `toolbar: false` hides the entire toolbar, including plugin UI. Passing `defaultToolbar` or a filtered copy is also an explicit array. The direct browser factory keeps its browser defaults when `toolbar` is omitted and does not import SDK JSON.

The catalog below is for JSON row IDs. Some IDs identify dialog openers rather than commands. For example, `sourceEdit` in JSON opens Writing's HTML source dialog; an explicit `['sourceEdit']` array creates the apply command button while the plugin's opener remains separate. Do not use `search`, `templates`, or other opener IDs as command-array entries unless a registered command actually supplies that name.

<a id="button-catalog"></a>

## 9. Supported button IDs

The accepted set comes from [`defaultToolbar`](../../src/editor/src/toolbar.ts) and [`toolbarControls`](../../src/browser/src/ui/toolbar-catalog.ts), not from the icon set or every registered command. Labels below are the stock English UI labels; localization or a host override can change them without changing an ID. Requirements apply to every ID in its subsection unless stated otherwise. Context-sensitive commands can remain disabled until the document selection permits them.

The SDK composes its standard plugins in [`defaultPlugins`](../../src/editor/src/default-plugins.ts). Replacing a standard plugin must still provide the controls you intend to use.

### Browser commands

No feature plugin is required. Owner: [browser editor](../../src/browser/src/editor.ts).

| ID | Label |
| --- | --- |
| `undo` | Undo |
| `redo` | Redo |
| `fullViewport` | Expand editor |

### Formatting

Requires `formatting()` (plugin ID `formatting`). Owner: [formatting commands](../../src/plugins/formatting/src/index.ts).

| ID | Label |
| --- | --- |
| `bold` | Bold |
| `italic` | Italic |
| `underline` | Underline |
| `strike` | Strikethrough |
| `superscript` | Superscript |
| `subscript` | Subscript |
| `font` | Font family |
| `fontSize` | Font size |
| `textColor` | Text color |
| `backgroundColor` | Background color |
| `highlight` | Highlight |
| `paragraph` | Paragraph |
| `heading1` | Heading 1 |
| `heading2` | Heading 2 |
| `heading3` | Heading 3 |
| `heading4` | Heading 4 |
| `heading5` | Heading 5 |
| `heading6` | Heading 6 |
| `quote` | Block quote |
| `alignment` | Alignment |
| `indent` | Increase paragraph indent |
| `outdent` | Decrease paragraph indent |
| `lineHeight` | Line height |
| `namedStyle` | Named style |
| `horizontalRule` | Horizontal rule |
| `clearFormat` | Clear text formatting |
| `copyFormat` | Copy text formatting |
| `paintFormat` | Apply copied formatting once |
| `paintFormatRepeat` | Apply formatting repeatedly |
| `cancelFormatPaint` | Cancel format painter |
| `upperCase` | Uppercase |
| `lowerCase` | Lowercase |
| `titleCase` | Title case |

### Lists

Requires `lists()` (plugin ID `lists`). Owner: [list commands](../../src/plugins/lists/src/index.ts).

| ID | Label |
| --- | --- |
| `bulletList` | Bullet list |
| `orderedList` | Numbered list |
| `taskList` | Task list |
| `multilevelList` | Multilevel numbering |
| `listStyle` | List style |
| `listStart` | Starting number |
| `listReversed` | Reverse numbering |
| `listContinue` | Continue numbering |
| `listRestart` | Restart numbering |
| `toggleTask` | Toggle task |
| `listIndent` | Indent list |
| `listOutdent` | Outdent list |

### Links and anchors

Requires `links()` (plugin ID `links`). Owner: [link commands](../../src/plugins/links/src/index.ts).

| ID | Label |
| --- | --- |
| `link` | Link URL |
| `unlink` | Remove link |
| `linkTitle` | Link title |
| `linkTarget` | Link target |
| `anchor` | Anchor ID |
| `removeAnchor` | Remove anchor |

### Code

Requires `code()` (plugin ID `code`). Owner: [code commands](../../src/plugins/code/src/index.ts).

| ID | Label |
| --- | --- |
| `inlineCode` | Inline code |
| `codeBlock` | Code block |
| `codeLanguage` | Code language |
| `codeIndent` | Indent code |
| `codeOutdent` | Outdent code |
| `codeExit` | Exit code block |

### Tables

Requires `table()` (plugin ID `table`). Owner: [table commands](../../src/plugins/table/src/commands.ts).

| ID | Label |
| --- | --- |
| `insertTable` | Insert table |
| `addRowBefore` | Insert row before |
| `addRowAfter` | Insert row after |
| `addColumnBefore` | Insert column before |
| `addColumnAfter` | Insert column after |
| `deleteRow` | Delete rows |
| `deleteColumn` | Delete columns |
| `selectRow` | Select row |
| `selectColumn` | Select column |
| `selectTable` | Select table |
| `mergeCells` | Merge cells |
| `splitCells` | Split cells |
| `headerRow` | Toggle header row |
| `headerColumn` | Toggle header column |
| `headerScope` | Header scope |
| `tableCaption` | Table caption |
| `tableLayout` | Table semantics |
| `tableAlign` | Table alignment |
| `cellAlign` | Cell alignment |
| `cellVerticalAlign` | Cell vertical alignment |
| `tableWidth` | Table width |
| `tableHeight` | Table height |
| `cellWidth` | Cell width |
| `cellHeight` | Cell height |
| `columnWidth` | Column width |
| `tableBorderWidth` | Table border width |
| `cellBorderWidth` | Cell border width |
| `tableBorderStyle` | Table border style |
| `cellBorderStyle` | Cell border style |
| `tableBorderColor` | Table border color |
| `cellBorderColor` | Cell border color |
| `tableBackground` | Table background |
| `cellBackground` | Cell background |

### Images

Requires `image()` (plugin ID `image`). Image URLs must satisfy the host's document policy. Owner: [image commands](../../src/plugins/image/src/index.ts).

| ID | Label |
| --- | --- |
| `insertImage` | Insert image |
| `insertInlineImage` | Insert inline image |
| `imageURL` | Image URL |
| `imageAlt` | Alternative text |
| `imageTitle` | Image title |
| `imageLink` | Image link |
| `imageLinkTarget` | Image link target |
| `imageWidth` | Resize image |
| `imageCaption` | Image caption |
| `imageInline` | Make image inline |
| `imageBlock` | Make image block |
| `removeImage` | Remove image |

### Media

Requires `media()` (plugin ID `media`). URLs and embed providers depend on the host's policy and media configuration. `insertEmbed` needs a configured provider; the standard SDK has none, so this command is disabled by default. Owner: [media commands](../../src/plugins/media/src/index.ts).

| ID | Label |
| --- | --- |
| `insertAudio` | Insert audio |
| `insertVideo` | Insert video |
| `insertEmbed` | Insert embed |

### Writing

Requires `writing()` (plugin ID `writing`). The first three entries are plugin-owned dialog openers, not direct calls to the internal apply commands. Owners: [Writing UI](../../src/plugins/writing/src/ui.ts) and [commands](../../src/plugins/writing/src/index.ts).

| ID | Label |
| --- | --- |
| `sourceEdit` | HTML source |
| `insertCharacter` | Special characters |
| `slashCommand` | Commands |
| `toggleAutoformat` | Automatic formatting |
| `toggleAutolink` | Automatic links |
| `toggleTextReplacement` | Automatic text replacement |

### Clipboard

Requires `clipboard()` (plugin ID `clipboard`). Owner: [clipboard commands](../../src/plugins/clipboard/src/index.ts).

| ID | Label |
| --- | --- |
| `toggleMarkdownPaste` | Detect Markdown on paste |

### Document language and direction

Requires `languageTools()` (plugin ID `language-tools`). These controls concern document content; toolbar direction is a separate plugin option. Owner: [language commands](../../src/plugins/localization/src/index.ts).

| ID | Label |
| --- | --- |
| `contentLanguage` | Document language |
| `contentDirection` | Document direction |
| `textLanguage` | Selected text language |
| `textDirection` | Selected text direction |

### Search

Requires `search()` (plugin ID `search`). This is a dialog opener. Owner: [Search UI](../../src/plugins/search/src/ui.ts).

| ID | Label |
| --- | --- |
| `search` | Search |

### Templates

Requires `templates()` (plugin ID `templates`). This opens the templates and merge-field dialog. Template insertion also needs a configured template catalog; the standard SDK uses an empty catalog. Owners: [Templates UI](../../src/plugins/templates/src/ui.ts) and [configuration](../../src/plugins/templates/src/index.ts).

| ID | Label |
| --- | --- |
| `templates` | Templates and fields |

### Document tools

Requires `documentTools()` (plugin ID `document`). These are the plugin-owned controls, including its title and footnote dialogs. Owners: [Document UI](../../src/plugins/document/src/ui.ts) and [commands](../../src/plugins/document/src/index.ts).

| ID | Label |
| --- | --- |
| `documentTitle` | Document title |
| `insertTOC` | Insert table of contents |
| `updateTOC` | Update table of contents |
| `insertFootnote` | Insert footnote |
| `editFootnote` | Edit footnote |
| `removeFootnote` | Remove footnote |

### Page layout

Requires `layout()` (plugin ID `layout`). `pageLayout` opens the layout and print dialog; `insertPageBreak` is a command. Owners: [Layout UI](../../src/plugins/layout/src/ui.ts) and [commands](../../src/plugins/layout/src/index.ts).

| ID | Label |
| --- | --- |
| `pageLayout` | Page layout and print |
| `insertPageBreak` | Insert page break |

### Assets (optional)

Requires `assetManager(adapter)` (plugin ID `asset-manager`), added by the host. The standard SDK does not enable it. Adapter capabilities determine available operations; inserting an image also needs the image plugin and an allowed image URL. Owners: [Assets UI](../../src/plugins/asset-manager/src/ui.ts), [adapter contract](../../src/plugins/asset-manager/src/contract.ts), and [host integration guide](../integrations/host.md).

| ID | Label |
| --- | --- |
| `assets` | Assets |

## 10. Optional panels that stay in More tools

These host integrations retain their complete forms in More tools. They are not standalone buttons that can be placed in rows, and their panel IDs are rejected by the JSON validator.

| Panel | Rejected row ID | Required host plugin |
| --- | --- | --- |
| Office import | `importOfficeContent` | `documentImport(adapter)`, plugin ID `document-import` |
| Spelling and grammar | `proofing` | `proofing(adapter)`, plugin ID `proofing` |
| Mentions | `insertMention` | `mentions(source)`, plugin ID `mentions` |

Their file/search inputs, progress, cancellation, and results remain part of the panel during resize. Cancel buttons and result/suggestion buttons are not separate layout tools. Clicking panel controls does not automatically close More tools.

See the [document import](../integrations/documents.md), [language services](../integrations/language.md), and [mentions](../integrations/mentions.md) guides for adapter setup. These plugins are optional and are not enabled merely by editing JSON.

Dialog actions such as Apply, Cancel, Find next, Print, or Insert template are also outside the row catalog. An icon or command name used inside a dialog does not make it a supported layout ID.
