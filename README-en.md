# Wasm Editor

[English](README-en.md) | [Tiếng Việt](README-vi.md)

Wasm Editor is a visual HTML editor with a Rust/WebAssembly core. Embed it in a CMS, a form, or another web application. It runs in the browser without requiring React or Vue.

![Wasm Editor with the default three-row toolbar](docs/guides/images/wasm-editor.png)

## What it does

- Format text with headings, fonts, colors, lists, and alignment.
- Insert links, images, tables, code blocks, and special characters.
- Search content, edit HTML source, and export HTML to your application.
- Arrange toolbar buttons into groups across one to three rows using a build-time JSON profile. The default uses three rows; tools that do not fit remain available in More tools.
- Use the editor in plain HTML, PHP-served pages, React, or Vue.

Your application handles saving, authentication, and server-side validation. Media embeds, asset management, document import, proofing, and mentions need host configuration or optional adapters.

## Get started

Follow the [quickstart](docs/guides/QUICKSTART-en.md) to install the tools, build the package, and embed the editor in a standalone HTML page. You can edit and export HTML with the default configuration.

For more control:

- [Configuration and integration reference](docs/guides/README-en.md): build requirements, SDK options, plugins, the complete button catalog, framework examples, and deployment.
- [Toolbar profiles](docs/guides/profiles/PROFILE-en.md): choose a profile, arrange rows and groups, and resolve configuration errors.

## Release status

The current package is an integration candidate. Coverage, full release fuzzing, and complete regression/CI evidence remain pending before an official release.

## License

Wasm Editor uses [Apache-2.0](LICENSE). When distributing the package, keep its license files, third-party notices, and corresponding MPL sources.
