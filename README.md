# Wasm Editor

[English](README.md) | [Tiếng Việt](README-vi.md)

Wasm Editor is a visual HTML editor with a Rust/WebAssembly core. Embed it in a CMS, a form, or another web application. It runs in the browser without requiring React or Vue.

![Wasm Editor with the default three-row toolbar](docs/guides/images/wasm-editor.png)

## Demo video

[![Wasm Editor intro video](docs/guides/images/wasm-editor-intro-en-poster.jpg)](docs/files/marketing/video/wasm-editor-intro-en.mp4)

## What it does

- Format text with headings, fonts, colors, lists, and alignment.
- Insert links, images, tables, code blocks, and special characters.
- Search content, edit HTML source, and export HTML to your application.
- Arrange toolbar buttons into groups across one to three rows using a build-time JSON profile. The default uses three rows; tools that do not fit remain available in More tools.
- Use the editor in plain HTML, PHP-served pages, React, or Vue.

Your application handles saving, authentication, and server-side validation. Media embeds, asset management, document import, proofing, and mentions need host configuration or optional adapters.

## Get started

Follow the [quickstart](docs/guides/quickstart-en.md) to install the tools, build the package, and embed the editor in a standalone HTML page. You can edit and export HTML with the default configuration.

For more control:

- [Configuration and integration reference](docs/guides/readme-en.md): build requirements, SDK options, plugins, the complete button catalog, framework examples, and deployment.
- [Toolbar profiles](docs/guides/profiles/profile-en.md): choose a profile, arrange rows and groups, and resolve configuration errors.
- [Embedding and host integrations](docs/guides/integrations/integration-en.md): HTML/PHP/React/Vue lifecycle, document import, proofing, mentions, and publishing content to a CMS.
- [Plugin guides](docs/guides/readme-en.md#plugin-guides): configure editing tools, assets, document features, and custom plugins.

## Release status

The current package is an integration candidate. Coverage, full release fuzzing, and complete regression/CI evidence remain pending before an official release.

## Before contributing

Keep credentials, real environment values, private service addresses, browser login state, and diagnostic captures out of commits. Use reserved example domains and portable paths in documentation. Only sanitized `.env.example` and `.env.*.example` templates are shareable; `.env.dev` is local too.

Everything under `docs/guides/`, including supporting assets, is intended for public distribution. Keep internal notes outside that directory.

The repository ignores common local credentials, agent configuration, browser authentication state, logs, and test artifacts. Ignore rules do not protect files already tracked, remove data from Git history, or filter a source archive or package. Review staged files and release contents separately. If a credential was committed, revoke or rotate it before coordinating any history cleanup.

The release Wasm build remaps local workspace and toolchain paths to neutral build paths, including panic locations. Regenerate both Wasm and SDK artifacts with `pnpm build:wasm` and `pnpm build:packages` before distribution; an older binary is not sanitized by changing `.gitignore` or the build script.

## License

Wasm Editor uses [Apache-2.0](LICENSE). When distributing the package, keep its license files, third-party notices, and corresponding MPL sources.
