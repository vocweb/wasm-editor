# Templates and merge fields

[English](templates-en.md) | [Tiếng Việt](templates-vi.md)

[Plugin guides](../readme-en.md#plugin-guides) | [Host integrations](../integrations/integration-en.md)

`templates(options?)` (plugin ID `templates`) inserts static template fragments and merge fields and fills fields with plain-text values. It needs no host service. The SDK `createEditor()` registers it by default with an empty catalog, so pass your own `templates({ ... })` to configure it. Source: [templates plugin](../../../src/plugins/templates/src/index.ts) and [templates UI](../../../src/plugins/templates/src/ui.ts).

## Configuration

- `options.templates` is a list of `StaticTemplate` entries `{ id, title, html }`. Without a catalog, template insertion is unavailable, but inserting and filling fields still work.
- `options.values` maps keys to default plain-text values used by `fillMergeFields` when it gets no argument, and to prefill the dialog.
- Template HTML is a static fragment. On insertion it passes through the same parser, schema, policy, and limits as any other HTML; filtered parts are reported as diagnostics. Templates never run expressions, scripts, or queries.

```ts
import { createEditor, exportResolved, previewMergeFields, templates } from '@wasm-editor/editor';

const result = await createEditor({
  element,
  html: '<p></p>',
  plugins: [templates({
    templates: [{
      id: 'letter',
      title: 'Letter',
      html: '<p>Hello <span data-node-type="merge_field" data-merge-key="person.name" data-fillable="true"></span></p>',
    }],
    values: { 'person.name': 'An & Bình' },
  })],
});
if (!result.ok) throw new Error(result.error.code);
const editor = result.value;

const inserted = editor.executeCommand('insertTemplate', 'letter');
if (!inserted.ok) throw new Error(inserted.error.code);
const filled = editor.executeCommand('fillMergeFields', JSON.stringify({ 'person.name': 'An & Bình' }));
if (!filled.ok) throw new Error(filled.error.code);

const preview = previewMergeFields(editor, { 'person.name': '<An>' });
if (!preview.ok) throw new Error(preview.error.code);
const output = exportResolved(editor, { 'person.name': '<An>' });
if (!output.ok) throw new Error(output.error.code);
```

`output.value.content` is the resolved HTML. Every command and helper returns a `Result`: check `ok`, and keep `error` and `diagnostics`, including `preview.diagnostics` and `output.diagnostics`, when you save, display, or report a result. Call `editor.destroy()` when the mount is removed.

## Commands and helpers

| API or command | Input | Result |
| --- | --- | --- |
| `insertTemplate` | A catalog ID | The parsed and filtered fragment is inserted at the selection in one transaction with Undo. `TEMPLATE_NOT_FOUND` for an unknown ID. |
| `insertMergeField` | A stable key: Unicode letters or digits, `_`, `-`, `:`, `.`, at most 256 UTF-8 bytes | A fillable merge field atom is inserted through the parser and core. `INVALID_MERGE_KEY` otherwise. |
| `fillMergeFields` | A JSON object of key to string; without an argument, `options.values` | Sets only the `value` attribute of matching fields in one transaction with Undo. `MERGE_FIELDS_MISSING` when the document has no fields. |
| `previewMergeFields(editor, values?)` | The editor and optional sample values | HTML with values projected in, without changing the document. Missing values keep `{{key}}` and report `MERGE_VALUE_MISSING`. |
| `exportResolved(editor, values?)` | The editor and optional values | Plain HTML with atoms replaced by escaped text. Any missing value returns `MERGE_VALUES_MISSING`, never a partial success. |

- Template and field insertion are refused (`INVALID_SELECTION`) without a text selection, inside a code block, or inside a protected region.
- `fillMergeFields` fails with `READ_ONLY` and changes nothing when the input supplies a value for a field that is not fillable or is itself protected. Fields whose key is absent from the input are left alone; when such a field has no stored value, the successful result carries a `MERGE_VALUE_MISSING` diagnostic.
- Values are plain strings without NUL, at most 1 MiB of UTF-8 each. Objects, arrays, numbers, or invalid JSON in place of values return `INVALID_MERGE_VALUES`. Filling still obeys the core HTML, snapshot, and transaction quotas, including growth from escaping. The projected HTML is limited to 10 MiB; beyond that the helpers return `QUOTA_EXCEEDED` instead of truncating.
- Only own properties are read, so a `__proto__` key counts only when it is an own property; inherited data is ignored.
- Passing `values` to the preview or export helpers is an explicit sample set: absent keys are reported missing and no other value is used. Omitting `values` uses the `value` stored in each atom. An empty string is a valid value. A key may appear several times and is filled consistently. `{{...}}` inside a value is plain text, never code.
- The helpers read the canonical HTML from the core and replace the bounded merge field atoms with escaped text. They do not parse untrusted HTML in JavaScript, create a second editable model, or activate media. The output is safe for the supported HTML fragment context; a host that places it into JavaScript, CSS, or another template engine must encode it for that context. See [publishing to a CMS](../integrations/integration-en.md#publishing-and-cms).

## Schema and round trips

The core declares `merge_field` as an inline `span` atom. `key` is required and uses the identifier domain, `value` is optional text, and `fillable` is an optional boolean. Like every node, it may carry the common `protected` boolean. HTML mapping:

| Attribute | HTML |
| --- | --- |
| `key` | `data-merge-key` |
| `value` | `data-merge-value` |
| `fillable` | `data-fillable` |
| `protected` | `data-protected` |

Canonical HTML keeps these attributes and adds escaped fallback text, either the value or `{{key}}`, so readers need no runtime to show it. Arbitrary child content in imported HTML never replaces the declared value. HTML, Markdown through raw HTML, and snapshots keep the key, value, and flags. Declarations are in the [core schema](../../../src/core/src/schema.rs).

## Protected regions and fillable fields

`data-protected="true"` on an ancestor locks content and structure in the core, for commands and for `dispatch` alike. The only exception is a `SetAttributes` step on an existing merge field atom with `fillable=true` that replaces or removes `value` and keeps every other attribute unchanged. It cannot change the key or flags, delete the protected ancestor, add fields to the locked region, or edit fixed text. A field that is itself `protected=true` cannot be filled. Editor-wide read-only mode blocks all writes, including fills. A transaction with one violating step is rejected as a whole. These are editing rules, not accounts, permissions, or access control. The exception is enforced in the [core transaction](../../../src/core/src/transaction.rs).

## Dialog

**Templates and fields** opens the native **Templates and merge fields** dialog with a template select, a merge field key input, a **Merge values JSON** textarea, the actions **Insert template**, **Insert merge field**, **Apply field values**, **Preview values**, and **Export resolved HTML**, and `status` and `alert` regions for results.

- **Preview values** renders a separate content view through the public API, with the same schema and safe renderer, and shows the HTML in the read-only **Resolved HTML preview** field. The preview never edits the document or starts media players; images still follow schema policy. Custom node views do not run there, and documents with custom atoms report `PREVIEW_CUSTOM_RENDERER_UNAVAILABLE` rather than claiming a full render.
- **Export resolved HTML** produces output only when every value is present, then focuses and selects the output for copying. Neither preview nor export edits the document. **Insert template**, **Insert merge field**, and **Apply field values** do edit it; see the [dialog actions](../../../src/plugins/templates/src/ui.ts).
- Insertion is tied to the selection and revision captured when the dialog opened. If the document changed elsewhere, insertion is refused with `STALE_REVISION`.
- Escape or **Close** returns focus to the opener. Closing the dialog or destroying the editor releases the content view, handles, subscriptions, and listeners; late preview results are discarded.

This plugin has no slash menu, mentions, or host service.

## Where to look

[Core template contract](../../../src/core/tests/templates_contract.rs), [command tests](../../../src/plugins/templates/tests/commands.test.ts), and [UI tests](../../../src/plugins/templates/tests/ui.spec.ts) cover escaping and missing values, round trips, Undo and Redo, refusal to change keys, flags, or structure, read-only mode, atomicity, and the dialog flow.
