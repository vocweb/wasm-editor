# Images

[English](image-en.md) | [Tiếng Việt](image-vi.md)

[Plugin guides](../readme-en.md#plugin-guides) | [Host integrations](../integrations/integration-en.md)

The [`image()`](../../../src/plugins/image/src/index.ts) plugin, plugin ID `image`, provides block and inline images with URL, alternative text, title, link, caption, and width. It is a standard SDK plugin with no factory options and needs no backend. The document stores only references; your application hosts and stores the image files.

## URL policy

The core checks every image URL when a change commits, using the `policy` of the editor's [schema](../readme-en.md#sdk-configuration):

- Only `http` and `https` URLs are accepted. Relative URLs resolve against `policy.base_url`, or are accepted as relative when no base URL is set.
- An absolute URL must have the same origin as `policy.base_url` or be listed in `policy.image_origins`. Each listed origin must be an exact `https` origin.
- `data:` and `blob:` URLs, protocol-relative `//` URLs, URLs with credentials, and URLs with control characters are rejected.

Configure origins by passing a complete schema JSON in the `schema` option; see [`Schema`](../../../src/browser/src/api/types.ts). Keep credentials out of image URLs.

## Insert and edit

```js
const inserted = editor.executeCommand('insertImage', '/images/illustration.png');
if (!inserted.ok) console.error(inserted.error.code);
```

After insertion, the caret is in the paragraph after the image. Click the inserted image to select it before running the next command:

```js
const alt = editor.executeCommand('imageAlt', 'Sales by quarter');
if (!alt.ok) console.error(alt.error.code);
```

`insertImage` inserts a block image; it splits the block at the selection and keeps content and marks outside the selection. `insertInlineImage` replaces a selection inside one text block with an inline image. The core rejects an invalid structure or URL before commit, and each insertion is one Undo step.

Click an image to select it, then use these commands from the toolbar or `executeCommand`. Commands that need a selected image return `IMAGE_REQUIRED` otherwise.

| Command | Behavior |
| --- | --- |
| `imageURL` | Change the source. Changing it removes the asset ID and responsive sources of an asset image. |
| `imageAlt` | Set alternative text. An empty value keeps `alt=""` for a decorative image. |
| `imageTitle` | Set the title; an empty value removes it. |
| `imageLink`, `imageLinkTarget` | Link the image; an empty link removes the link and its target. The target accepts `_self` or `_blank`. |
| `imageWidth` | Integer from 1 to 10000 pixels, otherwise `INVALID_IMAGE_SIZE`. When width and height are both known, the height is scaled to keep the declared ratio; otherwise the height is removed and the browser uses the natural ratio. No dragging is needed. |
| `imageCaption` | Set the caption of a block image; an empty value removes it. Inline images return `BLOCK_IMAGE_REQUIRED`. |
| `imageInline` | Turn a block image into an inline image. An existing caption becomes the following paragraph and the result carries the `IMAGE_CAPTION_MOVED` diagnostic. Undo restores the figure. |
| `imageBlock` | Turn an inline image into a block image, splitting the surrounding paragraph or heading. |
| `removeImage` | Remove the selected image. |

Typing or deleting while an image is selected replaces the image.

## Asset images

`insertAssetImage` is the insertion point for an optional asset plugin or host code. Its value is a JSON string:

```js
const asset = JSON.stringify({
  src: 'https://images.example/chart.png',
  asset_id: 'chart-2026',
  alt: 'Sales chart',
  width: 1600,
  height: 900,
  variants: [{ url: 'https://images.example/chart-800.png', width: 800 }],
});
const result = editor.executeCommand('insertAssetImage', asset);
if (!result.ok) console.error(result.error.code);
```

`src` and `asset_id` are required strings; `alt`, `width`, and `height` are optional. `variants` holds at most 16 candidates, each with a URL without spaces or commas and an integer width from 1 to 10000. Malformed input returns `INVALID_ASSET`. Every candidate goes through the same image URL policy, so the example origin must be allowed in `policy.image_origins`. This command does not bypass core validation.

## Output

Block images are written as `<figure>` with `<figcaption>` for the caption. A linked image is written as `<a rel="noopener noreferrer"><img ...></a>`. A durable asset ID is written as `data-asset-id`. The document never stores binary files or blob previews.

## Behavior evidence

- [Unit tests](../../../src/plugins/image/tests/commands.test.ts) run commands against the real Wasm core: block insertion and Undo, resizing, caption preservation, and asset insertion with validated responsive sources.
- [Browser tests](../../../src/tests/e2e/assets-media.spec.ts) cover image flows in the editor.
