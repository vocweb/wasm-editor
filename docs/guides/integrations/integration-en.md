# Embedding the editor and connecting host services

[English](integration-en.md) | [Tiếng Việt](integration-vi.md)

[Technical reference](../readme-en.md) | [Quick start](../quickstart-en.md) | [Project introduction](../../../README-en.md)

Embed the SDK in HTML, PHP, React, or Vue, and connect optional host services for DOCX/DOTX import, spelling and grammar, or mentions. For a CMS, the SDK provides publication and content-rendering APIs. Your application supplies the backend, accounts, permissions, and notifications; the editor includes no AI service.

Type definitions and doc comments in the linked source files are the authoritative contract; this guide explains the responsibilities and boundaries around them.

<a id="embedding"></a>

## HTML, PHP, React, and Vue

Use the built SDK package in your application, not an alias to the repository's source. The [build and packaging instructions](../readme-en.md#2-build-and-package) explain how to create a tarball and set `EDITOR_REPO` and `EDITOR_TARBALL`. Install only into a demo application or a project you intend to change. Keep the host's framework versions and lockfile; these examples do not require a provider or dependency-injection wrapper.

The examples initialize an editable document and export HTML when you press Export HTML. They check `Result.ok`, display initialization and SDK errors as text, and put exported HTML into a textarea value. They do not provide autosave, a save endpoint, a database, or a host service. Your application supplies persistence. To display published articles, follow [Publishing to a CMS](#publishing-and-cms).

<a id="html"></a>

### Plain HTML

Follow [Run without a bundler](../readme-en.md#5-run-without-a-bundler) to copy the [HTML example](../../../src/examples/html/) outside the repository, install the tarball, and serve it with Python 3. Copying the example avoids resolving a workspace package by accident. Open the HTTP URL, not a `file://` URL. The Python server is for local development.

The example imports `node_modules/@wasm-editor/editor/dist/editor.js` directly, so it needs neither a bundler nor an import map. In a bundler application, use the public `@wasm-editor/editor` entry. The SDK loads its UI and content stylesheets inside its shadow root; no global UI CSS import is needed.

Each wrapper keeps its own editor, button, status, and output refs. On `pagehide`, it aborts pending initialization, removes its listeners, and destroys its editor. If creation completes after cancellation, the returned handle is destroyed too. Reload a page restored from the browser's back/forward cache to start a new editing session.

<a id="php"></a>

### PHP

Follow the [PHP setup](../readme-en.md#php) using PHP CLI, Node/npm, and the packed SDK. PHP serves the page; the editor still runs in the browser. The example needs no Composer package, and PHP's built-in server is for development.

In [`index.php`](../../../src/examples/php/index.php), `htmlspecialchars(..., ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8')` places `$initialHTML` into `data-initial-html`. JavaScript reads it through `dataset.initialHtml` and passes it to the editor's parser. Keep this attribute-context escaping: do not insert the value directly into page markup or a script. The PHP escape protects the surrounding page; the core's parser and policy still validate the document. External input also needs your application's type, size, and authorization checks.

The [PHP client](../../../src/examples/php/main.js) uses the same cancellation, export, and `pagehide` cleanup as the HTML example. Its CSP is an HTTP response header, and its page script and CSS are separate files.

<a id="react"></a>

### React

Use an existing client-side Vite React application with JSX support and the scripts described in [React setup](../readme-en.md#react). The copy command replaces `src/App.jsx`; use a demo project or back up the existing component. Keep your project's TypeScript and React declaration settings if you adapt the JSX example to TypeScript.

[`App.jsx`](../../../src/examples/react/App.jsx) holds the mount and editor in refs and creates the editor in `useEffect`. It serializes initialization across StrictMode remounts so two instances do not own the same element. Cleanup aborts creation before destroying the handle, both on unmount and on `pagehide`; a late successful result is destroyed. React manages the surrounding UI and output textarea, while the SDK owns the document DOM.

Keep exported HTML as a textarea value rather than rendering it with `dangerouslySetInnerHTML`. After building, check your application's production preview as well as the dev server. Exercise StrictMode, unmount during initialization, and navigation away from the page.

<a id="vue"></a>

### Vue

Use an existing Vue 3 application with SFC support and the scripts described in [Vue setup](../readme-en.md#vue). The copy command replaces `src/App.vue`; use a demo project or back it up first. Keep the host's compiler and type-check settings.

[`App.vue`](../../../src/examples/vue/App.vue) uses `<script setup>` and creates the editor from a connected ref in `onMounted`. The editor handle stays in an ordinary variable, outside Vue's reactive proxy. `onBeforeUnmount` and `pagehide` abort pending creation before destroying the handle, and late successful results are released. Vue manages the shell, status, and output values, not the SDK's internal DOM.

Bind exported HTML to the textarea value instead of using `v-html`. Check the production build and preview, unmount during initialization, and mounting a fresh component afterwards. Reload a page restored from the back/forward cache rather than reusing a destroyed session; the same rule applies to the React example.

### Deployment checks

Keep the complete `dist/` asset tree, including JavaScript chunks, CSS, and `wasm/`. When deploying under a base path, preserve their relative locations or configure the trusted stylesheet URL overrides. Serve JavaScript, CSS, and Wasm with their proper MIME types, and do not return an HTML fallback for a missing asset. Do not edit generated Wasm glue to repair a deployment path.

The HTML/PHP examples use separate page scripts and styles, with a same-origin CSP that allows Wasm compilation through `'wasm-unsafe-eval'` rather than JavaScript `'unsafe-eval'`. This is a sample policy, not certification of your production CSP or every editor feature. Check the actual asset, font, and media sources your application permits.

For each integration, verify typing and export, multiple instances, cancellation while CSS or Wasm is loading, navigation cleanup, and failures caused by missing assets or CSP. Check the final build under its real base path. Passing one framework's checks does not establish another framework's behavior, native IME support, or device performance.

<a id="host-services"></a>

## Host services and responsibilities

| Feature | Factory | Callback contract | Example consumer |
| --- | --- | --- | --- |
| DOCX/DOTX import | `documentImport(adapter)` | [`DocumentAdapter.convert`](../../../src/plugins/import/src/contract.ts) | [`documents.ts`](../../../src/examples/host-integration/src/documents.ts) |
| Spelling and grammar | `proofing(adapter)` | [`ProofingAdapter.check`](../../../src/plugins/proofing/src/contract.ts) | [`language.ts`](../../../src/examples/host-integration/src/language.ts) |
| Mentions | `mentions(source)` | [`MentionSource.query`](../../../src/plugins/mentions/src/contract.ts) | [`mentions.ts`](../../../src/examples/host-integration/src/mentions.ts) |

The factories and their types are exported from `@wasm-editor/editor`. None of them is part of the default plugin set, and editing the toolbar JSON does not enable them. Add a plugin only when your application has a working callback for it. Creating the plugin and running its `setup` does not call your service.

The example consumers pass the plugin to `createEditor` and return `{ editor, importer }`, `{ editor, checker }`, or `{ editor, picker }` inside a `Result`. If editor creation fails, they destroy the plugin. They contain no endpoint, credentials, or sample data; the caller provides the configured callback.

Your callback owns authentication, transport, authorization, quotas, and the privacy policy of the service it calls. Keep secrets out of the browser bundle, asset URLs, document snapshots, diagnostics, and client logs.

Every callback returns `Promise<Result<T>>`. A failure carries `{ code, message }`, and `diagnostics` is an array of `{ code, message }` on both success and failure. The plugin rejects a result with the wrong shape as `*_INVALID_OUTPUT`. A thrown exception or rejected promise becomes `*_ADAPTER_FAILED` (`MENTION_SOURCE_FAILED` for mentions), so the original exception never reaches the editor. The plugin UI shows error codes and diagnostic messages to the user, so clean up messages before returning them.

The error codes for each plugin are defined next to its implementation: [import](../../../src/plugins/import/src/index.ts) (`IMPORT_` prefix), [proofing](../../../src/plugins/proofing/src/index.ts) (`PROOFING_`), and [mentions](../../../src/plugins/mentions/src/index.ts) (`MENTION_`). A well-formed failure returned by your callback is passed through unchanged.

<a id="lifecycle"></a>

## Lifecycle, cancellation, and stale results

Each plugin method (`importFile`, `check`, `query`) accepts optional `signal` and `onProgress`. The callback receives a context with its own `signal` and a `progress` function.

- Progress values are `{ loaded, total? }` (import may add a display-only `phase`). `loaded` must be finite and non-negative, and `total`, when present, must be finite and at least `loaded`. An invalid value ends the call with `*_INVALID_PROGRESS`; an exception thrown by `onProgress` ends it with `*_PROGRESS_FAILED`.
- `cancel()` settles the pending promise immediately with `*_CANCELLED` and aborts the context signal, even if your service ignores the signal. `destroy()` does the same with `*_DESTROYED` and rejects every later call. Responses and progress that arrive afterwards are ignored.
- A new call on the same plugin supersedes the previous one, which settles with `*_STALE`.
- Each plugin records the document generation (incremented on every `documentChange`) and the wire revision from `getSelection()` when the call starts. If either changes before the response arrives, the result is discarded as `*_STALE`. Revisions stored in an older snapshot are never used.
- Changes to the document still go through the core, so read-only checks, protected regions, and Undo apply.
- Cancellation cannot undo work your service has already done outside the editor. If your converter stores temporary assets, your application cleans them up.

When configured, each plugin adds a panel under More tools: Office import has a file picker, Import, Cancel, progress, and status; Spelling and grammar has a language field, a Check button, Cancel, progress, and suggestion buttons; Mentions has a search form, Cancel, progress, and result buttons. The panels are described in [Optional panels that stay in More tools](../readme-en.md#10-optional-panels-that-stay-in-more-tools). Nothing runs in the background: there is no automatic upload, background checking, or contact preloading. Destroying the editor removes the panels and listeners and destroys the plugins.

<a id="sdk-mounting"></a>

## Mounting the SDK

- Connect the mount element (or the framework ref) to the document before calling a factory, and keep it connected while awaiting. A detached element returns `MOUNT_NOT_CONNECTED`. Abort pending creation before removing the DOM and destroy the handle when you are done.
- `editor.element` is your mount. `editor.ui` and `editor.surface` (and `viewer.ui`/`viewer.surface`) belong to the open shadow root that the SDK creates. Plugins append their UI to `editor.ui`; they do not portal into `body` or use document-wide selectors.
- If your application already owns an open shadow root, the SDK adds only its own child host and leaves your nodes untouched. For a closed root, pass a connected container ref from inside it.
- Factories load `wasme-editor.css`, `wasme-style.css`, and each `Plugin.stylesheets` entry inside the SDK root before setup and before reporting ready. You do not import UI CSS globally. For a CDN, a strict CSP, or a base path, pass trusted URLs with `stylesheets: { ui, content }`. The resolved URLs are available read-only as `editor.stylesheets`, and the Print and Templates previews reuse them. A stylesheet that fails to load returns `CSS_LOAD_FAILED`, and cancellation returns `ABORTED`. Do not work around a CSP with retries or inline styles.
- Theme the editor with `--wasme-*` tokens set on `editor.ui` and with `theme`, which becomes `data-wasme-theme` metadata. Classes on the mount and document-global CSS are not a customization API. The UI uses the user agent's medium font size instead of the host page's `rem` and respects the user's font size and zoom preferences.
- Create a new stateful plugin for every factory call. Several editors on one page have separate core, document, history, and abort state; only the WASM module initialization is shared. Give each editor its own accessible label, because a `<label for>` outside the shadow root does not reach controls inside it.
- The SDK creates no export textarea. Keep a ref to your own output element instead of querying a fixed ID such as `#output` across the document.

The migration notes are in [Migrating from 0.2 to 0.3](../readme-en.md#migrating-from-02-to-03). The [packed multi-editor fixture](../../../src/editor/tests/fixtures/sdk-isolation.js) shows refs and cleanup for several editors on one page.

<a id="document-import"></a>

## DOCX and DOTX import

```ts
import { createEditor, documentImport, type DocumentAdapter } from '@wasm-editor/editor';

export async function mountWithImport(element: HTMLElement, converter: DocumentAdapter, signal: AbortSignal) {
  const importer = documentImport(converter);
  const result = await createEditor({ element, html: '<p></p>', signal, plugins: [importer] });
  if (!result.ok) importer.destroy();
  return result;
}
```

`converter` is your implementation. There is no default endpoint or built-in converter. If imported documents contain images, pass a `schema` whose `policy.image_origins` (or `policy.base_url`) allows the origin where your asset pipeline stores them.

`importer.importFile({ file, name, format }, { signal?, onProgress? })` resolves to `Result<ConvertedDocument>`. The file must be a non-empty `Blob`, `format` is `'docx'` or `'dotx'`, and `name` must end with the matching extension. The panel starts an import only after the user picks a file and presses Import. The extension says nothing about safety; your converter must inspect the actual package.

### Converter responsibilities

The browser cannot verify archive safety, and the editor's HTML sanitizer does not protect your unzip or XML code. Your converter must:

- refuse macros, XML entities and DTDs, active content, and any automatic external fetch, including linked images and external relationships;
- enforce limits on entry count, compressed and uncompressed size, compression ratio, XML size, nesting depth, processing time, and memory before processing;
- reject path traversal and symbolic links inside the package;
- return a failure or clear diagnostics, never a successful fragment, when a safety check fails.

### Output and assets

The converter returns `{ html, assets }`, with diagnostics describing formatting that was lost. `assets` uses the shared [`Asset`](../../../src/plugins/asset-manager/src/contract.ts) metadata from the asset manager. Store embedded images through your own asset pipeline and return, for each image, a durable ID, an `image/*` MIME type other than SVG, its size, its name, and a durable HTTPS URL. The [validator](../../../src/plugins/import/src/index.ts) rejects:

- URLs with credentials, a query string, a fragment, or an expiry (`expiresAt`), and any non-HTTPS URL such as `blob:` or `data:`;
- an `img` whose `data-asset-id` has no matching asset, whose `src` differs from that asset's URL, or that carries `srcset`;
- an image origin that is not allowed by the schema.

These failures return `IMPORT_ASSET_POLICY` or `IMPORT_INVALID_OUTPUT`. The plugin never stores a `Blob` or secret in the document. Responsive variants can be added later by your asset pipeline.

The converted HTML is inserted through `CommandOperation.content`, so the core parser and policy decide what survives; the HTML is never written into the editor with `innerHTML`. The whole import is one Undo step. Core errors, read-only content, cancellation, and stale results are reported as failures. The success result combines your diagnostics with the core's. Office styles and formatting are not guaranteed to survive.

<a id="proofing"></a>

## Spelling and grammar

`proofing(adapter)` calls `ProofingAdapter.check(input, context)`. The [`language.ts`](../../../src/examples/host-integration/src/language.ts) example returns the editor together with `checker`.

`checker.check(language, { signal?, onProgress? })` runs only when your code calls it or the user presses **Check spelling and grammar**. `language` must be a language tag such as `en` or `pt-BR`; otherwise the result is `PROOFING_INVALID_LANGUAGE`. Your callback receives:

- `revision`: the current wire revision;
- `text`: the plain text of every text leaf, joined with newlines;
- `ranges`: `{ path, start, end, language }[]`, one entry per text leaf, where `start` and `end` are UTF-16 offsets into `text` and `language` is inherited from the nearest `lang` attribute or the requested language;
- `language`: the language the user requested.

Pressing Check authorizes sending the plain text for that one check. It does not authorize sending later edits. Send the text only to the service your application configured, under your application's privacy policy.

Return `Result<{ revision, annotations }>`. Each annotation is `{ id, range, from, to, text, message, kind, suggestions }`:

- `range` is an index into `input.ranges`; `from` and `to` are UTF-16 offsets within that text leaf (not bytes or code points), with `from < to`, and must not split a surrogate pair;
- `text` must equal the original characters at that position, and `id` must be unique;
- `kind` is `spelling` or `grammar`; an empty string in `suggestions` means "delete";
- `revision` must match the request. An annotation cannot span several text leaves.

Annotations and suggestions exist only in the UI. They are not part of the schema, snapshots, or HTML, and any document change discards them.

`checker.apply(annotationId, suggestion)` accepts only a suggestion from the current report. It applies a single `replaceText` step in one transaction, so one Undo restores the original text. The core checks the revision, read-only state, and protected regions again. Nothing is corrected automatically when a report arrives, and the user should run the check again after editing. `cancel()` cancels a running check and invalidates the current report. It does not remove suggestions already displayed in the built-in panel; those suggestions can no longer be applied and are cleared when a new check starts or the document changes. See the [proofing implementation](../../../src/plugins/proofing/src/index.ts).

<a id="mentions"></a>

## Mentions

`mentions(source)` calls `MentionSource.query({ text, limit }, context)`. The [`mentions.ts`](../../../src/examples/host-integration/src/mentions.ts) example returns the editor together with `picker`.

`picker.query(text, { signal?, onProgress? })` resolves to `Result<readonly Mention[]>`. It runs only when your code calls it or the user submits **Find object**, never during setup or on each keystroke. The current selection must be a text selection; otherwise the result is `INVALID_SELECTION`. `text` is limited to 4096 UTF-16 code units, and the plugin passes `limit: 50`. Your source performs the search and authorization against the real directory.

Each result is `{ id, label }`. The ID is durable and unique, at most 256 bytes, and uses the core's identifier characters (letters, digits, `_`, `:`, `.`, `-`). The label is non-empty plain text of at most 4096 bytes. Never use the label as the ID.

`picker.select(id)` returns a promise and accepts only an ID from the latest valid results. The plugin escapes the ID and label, then inserts a small HTML fragment through the core content command, so no host markup reaches the DOM. The core `mention` node is an inline atom with `object_id` and `label` attributes; in HTML it becomes `data-mention-id`, `data-mention-label`, and an escaped `@label` fallback. The node view renders the label as text, without links or markup. One Undo removes the insertion.

Results are valid only for the document generation and wire revision at the time of the query. After the document or selection revision changes, search again; old results are not moved to the new selection. `cancel()` discards the results and cancels a running query.

<a id="publishing-and-cms"></a>

## Publishing to a CMS

`getHTML()` and `exportContent('html')` remain the synchronous interchange format. To save an article for display, call `await editor.getPublishedHTML()`. It returns the presentation HTML and the `revision` at the time of the call:

```js
const published = await editor.getPublishedHTML();
if (!published.ok) throw new Error(published.error.code);
await saveToHost({ html: published.value.content, revision: published.value.revision });
```

The [editor implementation](../../../src/browser/src/editor.ts) captures the model, schema, theme, and node views before waiting for code highlighting, then checks the result with the publication normalizer and re-imports it into a temporary core. It returns `BUSY` while IME composition or a native edit is pending, `DESTROYED` if the editor is destroyed meanwhile, and `PUBLISH_ROUNDTRIP_FAILED` if the semantic content does not survive. Diagnostics from the re-import are kept. `PUBLISH_PRESENTATION_REMOVED` is added only after the semantic records match, to classify removed decoration; it does not hide `HTML_ATTRIBUTE_REMOVED`, `HTML_CONTROL_REMOVED`, or real loss. Plugin JavaScript is trusted host code and is not sandboxed by the normalizer.

### Storage and server-side checks

Store only the canonical fragment, including its `.wasme-content` root, plus whatever metadata you need to edit again. Do not store the host element, article wrapper, Declarative Shadow DOM, stylesheet links, or media player state.

Treat both the request and the database as untrusted. On the server, run [`publication::normalize`](../../../src/core/src/publication.rs) or `CoreHandle.normalizePublishedHTML` with a schema, base URL, and policy that the server owns, then store and serve the string it returns. Do not keep the original input after a pass/fail check. Verify `revision` against your own storage rules; it is not proof of authorship. Your backend, authentication, and storage are part of your application. The [content test server](../../../src/editor/tests/content-server.mjs) normalizes on write and again on read; its `api/raw` route exists only so tests can tamper with stored data and must not be copied into production.

### Server-rendered articles

The server wraps the normalized fragment in a host element:

```html
<div class="wasme-host">
  <template shadowrootmode="open">
    <link rel="stylesheet" href="/sdk/wasme-style.css">
    <article aria-label="Article">
      <div class="wasme-content" data-node-type="doc"><p data-node-type="paragraph">Canonical content</p></div>
    </article>
  </template>
</div>
```

The `.wasme-content` root is already inside the fragment; do not add it to the article or host. Content goes directly into the shadow tree, without slots or `part`. The shared [`wasme-style.css`](../../../src/browser/src/ui/wasme-style.css) sets the content baseline (16px/1.65), the `--wasme-*` tokens, and the default and `data-wasme-theme="dark"` palettes. It does not use UI tokens or values from the host page. To add a theme, ship the matching root rules to both the editor and the CMS; light-DOM CSS does not cross the shadow boundary.

### Dynamic mounting

Declarative Shadow DOM takes effect when the browser parses the server-rendered page; assigning the same markup through `innerHTML` does not have the same effect. For content loaded later, parse the server-normalized output inertly and pass the fragment to `mountContent`. The content adapter is not a sanitizer.

```js
import { mountContent, enhanceContentLinks, enhanceContentMedia } from '@wasm-editor/editor/content';

const element = document.createElement('div');
document.body.append(element);
const template = document.createElement('template');
template.innerHTML = canonicalHTMLFromTrustedBoundary;
const mounted = mountContent({ element, content: template.content, stylesheetUrl: '/sdk/wasme-style.css', label: 'Article' });
const ready = await mounted.ready;
if (!ready.ok) {
  mounted.destroy();
  throw new Error(ready.error.code);
}
const links = enhanceContentLinks(mounted.host.shadowRoot);
const media = enhanceContentMedia(mounted.host.shadowRoot, { baseURL: trustedBaseURL, allowedOrigins: trustedMediaOrigins });
function cleanup() { media(); links(); mounted.destroy(); }
```

`mountContent` takes ownership of `content`. `destroy()` is idempotent and removes only the host it created. `ready` resolves to `CSS_LOAD_FAILED` when the stylesheet fails and to `DESTROYED` if the mount is destroyed first; it never rejects. If the stylesheet does not load, formatting and the absence of a flash of unstyled content are not guaranteed. The Print preview likewise waits for CSS, fonts, and images before measuring and enabling Print.

### Links, media, and URLs

- Relative URLs need an explicit `policy.base_url`; without it publishing fails with `PUBLISH_BASE_URL_REQUIRED`. Never derive the base from the admin or CMS page URL.
- `href="#..."` links stay local. The [link controller](../../../src/browser/src/content/mount.ts) looks up targets only inside the article's shadow root and does not change the page hash or the CMS router.
- Published media is a card with a link to the source; no player with `src` is created in advance. The [media controller](../../../src/browser/src/content/media.ts) creates the player only after the user presses Load media, and only for an allowed origin (or a provider you configure for embeds).

### CSP and browser support

The CMS page needs only `@wasm-editor/editor/content`. It does not import the root package or `./view`, load WASM, or need `'wasm-unsafe-eval'`. Validation still happens on the server with the core. Semantic inline styles require a CSP that allows the validated `style` attributes, along with permission to load the CSS, fonts, and assets from the right origins. Shadow DOM is neither a sanitizer nor a way around CSP. If your CMS forbids style attributes or cannot use Declarative Shadow DOM or Shadow DOM, revisit the integration design instead of loosening the CSP or removing semantics.

Without JavaScript, Declarative Shadow DOM with a loaded stylesheet still shows the text, formatting, and media source links. Players and in-article footnote jumps are not guaranteed. Isolation does not cover a host element that outside CSS hides, zooms, or filters.

<a id="verification"></a>

## Verifying your integration

The repository tests the plugin contracts and UI with synthetic callbacks and data:

- [`src/plugins/import/tests/ui.spec.ts`](../../../src/plugins/import/tests/ui.spec.ts) (Playwright, with the [config](../../../src/plugins/import/tests/playwright.config.ts) in the same folder) drives all three panels against synthetic services;
- the `contract.test.ts` unit tests in [import](../../../src/plugins/import/tests/contract.test.ts), [proofing](../../../src/plugins/proofing/tests/contract.test.ts), and [mentions](../../../src/plugins/mentions/tests/contract.test.ts) check each plugin's contract; together with the UI spec they cover output validation, UTF-16 range mapping, escaping, cancellation, stale results, errors, and Undo;
- [`content.spec.ts`](../../../src/editor/tests/content.spec.ts) with [`content.playwright.config.ts`](../../../src/editor/tests/content.playwright.config.ts) covers the publication and CMS mounting path against the packed SDK.

These tests check the library side of each boundary. They do not test a real converter, language service, object directory, asset store, backend sanitizer, production CSP, font set, or CMS browser, and they do not prove protection against macros, XML entities, or decompression bombs.

Before deploying, your application should test its real services, using isolated callbacks or fixtures where needed:

- for the converter: benign packages and packages that must be refused or exceed quotas, the stored assets, the diagnostics, and logs with secrets removed;
- for every service: the inserted text, IDs, diagnostics, and Undo; cancellation, stale results, and errors; and filtering of what the service returns;
- for publishing: server-side normalization, the CSP and fonts of your CMS, and the browsers you support.

A test that only checks for an HTTP 200 or a successful promise does not prove the integration. DOCX/PDF export, AI features, and collaboration are not part of these plugins.

<a id="consumer-tests"></a>

## Appendix: packed consumer fixtures

The packed-package tests install the current tarball into throwaway HTML, PHP, and framework consumers. The [consumer manifests](../../../src/editor/tests/fixtures/consumers/) pin exact framework versions, and [`package-server.mjs`](../../../src/editor/tests/package-server.mjs) prepares each consumer, which [`playwright.config.ts`](../../../src/editor/tests/playwright.config.ts) starts once per consumer.

- The server reads the tarball from `src/tests/artifacts/package/`, named after the version in `src/editor/package.json`, so pack it first as shown in [Build and package](../readme-en.md#2-build-and-package).
- Each run gets its own `mkdtemp` directory, and the tarball is extracted into an SDK directory owned by that run. The server does not reuse another run's manifest, app, `dist`, or dependencies, and deletes only its own temporary directory on exit.
- Dependencies come from an existing `node_modules`: `WASM_EDITOR_CONSUMER_DEPS` if set (an absolute path outside the temporary directory), otherwise the repository root. The server never installs or downloads packages; it stops with an error when an installed version differs from the manifest. For the framework consumer, only the verified direct dependencies are linked into the run directory; the SDK itself is extracted, not linked.
- A provenance JSON file in `src/tests/artifacts/` records the source manifest, tarball, dependency paths, versions, and SHA-256 hashes. The server prints its path, and the file remains after cleanup.

<a id="native-core"></a>

## Appendix: native core example

[`src/core/examples/host.rs`](../../../src/core/examples/host.rs) uses the Rust core without a browser or HTTP server: it calls `import_html`, builds a `State`, applies a `Transaction` through `History`, prints `export_html` and `export_snapshot`, and undoes the change. Run it through the repository's Rust launcher, which checks the pinned toolchain:

```sh
pnpm rust run --locked -p wasm-editor-core --example host
```
