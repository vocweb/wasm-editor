# Media plugin: audio, video, and embeds

[English](media-en.md) | [Tiếng Việt](media-vi.md)

[Plugin guides](../readme-en.md#plugin-guides) | [Host integrations](../integrations/integration-en.md)

[`media(options?)`](../../../src/plugins/media/src/index.ts) provides the `insertAudio`, `insertVideo`, and `insertEmbed` commands. The SDK includes `media()` in `defaultPlugins` with no providers and `autoLoad: false`, so audio and video work by default and `insertEmbed` stays disabled until you configure a provider. Options and defaults are listed in [standard plugin configuration](../readme-en.md#sdk-configuration).

## Loading only after consent

The document stores `src`, `media_type` (`audio`, `video`, or `embed`), and, when present, `title`, `provider`, and `asset_id` ([schema](../../../src/core/src/schema.rs)). Exported HTML describes the media as `<figure data-node-type="media">` with `data-media-*` attributes and a fallback link to the source; published content adds a status line and a `Load media` button. Neither contains a player, an iframe, or a `src` that the browser would fetch. Whether a player is loaded is View state only; it is never written to a snapshot or to HTML.

The [media controller](../../../src/browser/src/content/media.ts) creates the audio, video, or iframe element only after the user presses `Load media`, both in the editor and on published pages. Before that, the browser requests no metadata, poster, or thumbnail. An origin allow-list only permits a destination; it does not grant permission to load. `autoLoad: true` makes the editor press `Load media` on the user's behalf, so enable it only as an explicit host decision. Published pages have no automatic loading: [`enhanceContentMedia`](../../../src/editor/src/content.ts) from `@wasm-editor/editor/content` always waits for the user.

## URL policy and providers

A media URL loads only when it has no username or password, uses HTTPS or the base URL's origin, and its origin is either the base URL's origin or listed in the schema's `policy.media_origins`. Registering a provider does not grant URL access. Configure the complete schema as described in [standard plugin configuration](../readme-en.md#sdk-configuration); for published pages, pass the trusted base URL and allowed origins to `enhanceContentMedia` as shown in [Publishing to a CMS](../integrations/integration-en.md#publishing-and-cms). Neither reads permissions from the stored HTML.

```ts
import { createEditor, media } from '@wasm-editor/editor';

const result = await createEditor({
  element,
  schema: schemaJSON,
  plugins: [media({
    providers: [{
      id: 'company-video',
      origin: 'https://video.example.org',
      embedURL: source => new URL(`/embed${source.pathname}`, source.origin),
    }],
  })],
});
if (!result.ok) throw new Error(result.error.code);
```

`schemaJSON` is your complete schema, and its `policy.media_origins` includes `https://video.example.org`. Call `result.value.destroy()` when the editor goes away. The `media` plugin you pass replaces the default one because they share the ID `media`. `embedURL` is a trusted host callback; no code comes from the document. The embed command accepts only URLs whose origin matches a configured provider and otherwise returns `MEDIA_PROVIDER_REQUIRED`. The URL that `embedURL` returns must keep the provider's origin and pass the same policy. The iframe gets no `srcdoc`, uses `sandbox="allow-scripts allow-presentation"`, and sends no referrer (`no-referrer`). Without a provider, `insertEmbed` is unavailable, and an existing embed keeps its fallback link.

## Lifecycle and services

`media()` creates no backend, asset store, or upload UI, and it sends no service requests. Asset storage belongs to the optional [asset manager](asset-manager-en.md). Destroying the View, or replacing or removing the node, stops and releases the player. Reloading content returns every card to the not-loaded state.

[`src/tests/e2e/assets-media.spec.ts`](../../../src/tests/e2e/assets-media.spec.ts) uses real local media files to check that nothing is requested before `Load media` and that loading starts afterwards. It does not test any real media service.
