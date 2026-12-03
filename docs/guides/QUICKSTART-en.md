# Quickstart

[English](QUICKSTART-en.md) | [Tiếng Việt](QUICKSTART-vi.md)

Build the package and open the existing [HTML example](../../src/examples/html/) in a browser. You do not need to edit JSON or pass a `toolbar` array to get the default editor.

The commands need internet access and disk space for Rust, dependencies, and build output. Install only missing tools. Use an existing stable Node.js >=24.13.0 if available. The other required versions are pnpm 10.28.2, Rust 1.93.1 under the `stable` name, the `wasm32-unknown-unknown` target, wasm-bindgen CLI 0.2.113, and Binaryen 133. See the [workspace manifest](../../package.json), [environment contract](../../src/tests/test-environment.json), and [Wasm build](../../src/tools/build/wasm.mjs).

## 1. Prepare your operating system

Choose one branch. The Windows route uses WSL2 Ubuntu, not native Windows tooling.

### macOS

In Terminal, install Apple's Command Line Tools if they are missing:

```sh
xcode-select --install
```

Wait for the installer to finish before continuing. The tools supply the native compiler and Git. If Homebrew is missing, download its official installer:

```sh
BREW_INSTALLER="$(mktemp)"
curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh -o "$BREW_INSTALLER"
less "$BREW_INSTALLER"
```

Read the script before running it. Press `q` to leave `less`, then execute it only if you trust its contents:

```sh
/bin/bash "$BREW_INSTALLER"
```

Load Homebrew and install Python 3 for the local HTTP server:

```sh
case "$(uname -m)" in
  arm64) eval "$(/opt/homebrew/bin/brew shellenv)" ;;
  x86_64) eval "$(/usr/local/bin/brew shellenv)" ;;
esac
brew install python
```

Follow Homebrew's printed shell setup instructions if you want it available in future terminals. See [Homebrew installation requirements](https://docs.brew.sh/Installation), including its current macOS and Intel support limits.

### Linux: Ubuntu or Debian

This install branch uses `apt` on Ubuntu/Debian, with x86_64 or ARM64 and glibc. Other distributions need equivalent prerequisites and are not covered by these commands.

```sh
sudo apt-get update
sudo apt-get install -y build-essential ca-certificates curl git less python3 pkg-config libssl-dev
```

### Windows: WSL2 Ubuntu

Use Windows 11, or Windows 10 version 2004/build 19041 or newer. Open PowerShell as administrator:

```powershell
wsl --install -d Ubuntu
```

Restart Windows if prompted. Open Ubuntu and create its Linux username and password. Back in PowerShell, ensure Ubuntu uses WSL2, then open it:

```powershell
wsl --set-version Ubuntu 2
wsl --distribution Ubuntu
```

Run the Ubuntu/Debian commands above inside Ubuntu. Run every remaining command in that Linux terminal, with Linux tools and a checkout under your Linux home directory. See [Microsoft's WSL installation guide](https://learn.microsoft.com/en-us/windows/wsl/install).

## 2. Install the build tools

Start Bash on macOS, Linux, or WSL Ubuntu. Keep this terminal open through the demo and optional rebuild. The exports below apply to this shell; they do not change your shell profile. Bash stops on command errors, so resolve an error before continuing.

```sh
bash
set -euo pipefail
export EDITOR_TOOLS="$HOME/.local/share/wasm-editor-tools"
export TOOL_DOWNLOADS="$(mktemp -d)"
mkdir -p "$EDITOR_TOOLS"
```

### Node.js and pnpm

Detect the platform for the official archives. The commands cover Apple Silicon, Intel Macs, Linux x86_64, and Linux ARM64, including WSL2.

```sh
case "$(uname -s):$(uname -m)" in
  Darwin:arm64) NODE_PLATFORM=darwin-arm64; BINARYEN_PLATFORM=arm64-macos ;;
  Darwin:x86_64) NODE_PLATFORM=darwin-x64; BINARYEN_PLATFORM=x86_64-macos ;;
  Linux:x86_64) NODE_PLATFORM=linux-x64; BINARYEN_PLATFORM=x86_64-linux ;;
  Linux:aarch64|Linux:arm64) NODE_PLATFORM=linux-arm64; BINARYEN_PLATFORM=aarch64-linux ;;
  *) printf '%s\n' 'Unsupported OS/architecture for this recipe'; exit 1 ;;
esac
```

If Node.js is missing or below the minimum, install the baseline from the [official Node.js archive](https://nodejs.org/download/release/v24.13.0/). Skip this block if your existing Node is a supported stable release; 24.13.0 is a minimum, not an exact Node requirement.

```sh
NODE_ARCHIVE="node-v24.13.0-$NODE_PLATFORM.tar.gz"
curl -fL "https://nodejs.org/download/release/v24.13.0/$NODE_ARCHIVE" -o "$TOOL_DOWNLOADS/$NODE_ARCHIVE"
tar -xzf "$TOOL_DOWNLOADS/$NODE_ARCHIVE" -C "$EDITOR_TOOLS"
export PATH="$EDITOR_TOOLS/node-v24.13.0-$NODE_PLATFORM/bin:$PATH"
```

Install the required pnpm into a user-owned prefix if that version is missing. Keep the `PATH` export even when reusing an earlier installation in this prefix.

```sh
npm install --global --prefix "$EDITOR_TOOLS/npm" --ignore-scripts pnpm@10.28.2
export PATH="$EDITOR_TOOLS/npm/bin:$PATH"
```

### Rust and wasm-bindgen

If `rustup run stable rustc --version` already reports 1.93.1, reuse it and skip the isolated Rust installation below. Otherwise, use a separate Rust home. The repository's [Rust launcher](../../src/tools/rust.mjs) requires the literal `stable` name and checks its compiler version. A normal update of today's stable channel can install a different version.

This block installs the official numbered release, then creates a local directory alias named `stable` in the isolated Rust home. It refuses to replace an existing alias or directory. It does not update your global stable toolchain. Keep `RUSTUP_HOME`, `CARGO_HOME`, and `PATH` in this shell for all subsequent commands. Do not run `rustup update stable` in this isolated home.

```sh
export RUSTUP_HOME="$EDITOR_TOOLS/rustup"
export CARGO_HOME="$EDITOR_TOOLS/cargo"
export PATH="$CARGO_HOME/bin:$PATH"
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs -o "$TOOL_DOWNLOADS/rustup-init.sh"
less "$TOOL_DOWNLOADS/rustup-init.sh"
```

Read the downloaded installer and press `q` to leave `less`. Run the next block only if you trust its contents:

```sh
sh "$TOOL_DOWNLOADS/rustup-init.sh" -y --profile minimal --default-toolchain none --no-modify-path
rustup toolchain install 1.93.1 --profile minimal --component clippy,rustfmt --target wasm32-unknown-unknown
RUST_HOST="$(rustup run 1.93.1 rustc -vV | awk '$1 == "host:" { print $2 }')"
test -n "$RUST_HOST"
RUST_PINNED="$RUSTUP_HOME/toolchains/1.93.1-$RUST_HOST"
RUST_STABLE="$RUSTUP_HOME/toolchains/stable-$RUST_HOST"
test -x "$RUST_PINNED/bin/rustc"
if [ -e "$RUST_STABLE" ] || [ -L "$RUST_STABLE" ]; then
  printf '%s\n' 'Refusing to replace existing isolated stable toolchain'
  exit 1
fi
ln -s "$RUST_PINNED" "$RUST_STABLE"
```

For both reused and isolated Rust installations, add the target and install the pinned binding CLI. If wasm-bindgen 0.2.113 is already installed, reuse it and set `WASM_BINDGEN` to its absolute executable path instead of installing it again.

```sh
rustup target add wasm32-unknown-unknown --toolchain stable
rustup run stable cargo install wasm-bindgen-cli --version 0.2.113 --locked --root "$EDITOR_TOOLS/wasm-bindgen-0.2.113"
export WASM_BINDGEN="$EDITOR_TOOLS/wasm-bindgen-0.2.113/bin/wasm-bindgen"
```

See the [rustup installer](https://rust-lang.github.io/rustup/installation/index.html), [toolchain naming](https://rust-lang.github.io/rustup/concepts/toolchains.html), and [wasm-bindgen CLI](https://wasm-bindgen.github.io/wasm-bindgen/reference/cli.html).

### Binaryen 133

Use the fixed upstream release because package managers may supply another version. The platform variable above selects the exact [Binaryen 133 archive](https://github.com/WebAssembly/binaryen/releases/tag/version_133). If you already have `wasm-opt` 133, skip the download and set `WASM_OPT` to that executable's absolute path.

```sh
BINARYEN_ARCHIVE="binaryen-version_133-$BINARYEN_PLATFORM.tar.gz"
curl -fL "https://github.com/WebAssembly/binaryen/releases/download/version_133/$BINARYEN_ARCHIVE" -o "$TOOL_DOWNLOADS/$BINARYEN_ARCHIVE"
mkdir -p "$EDITOR_TOOLS/binaryen-133"
tar -xzf "$TOOL_DOWNLOADS/$BINARYEN_ARCHIVE" --strip-components=1 -C "$EDITOR_TOOLS/binaryen-133"
export WASM_OPT="$EDITOR_TOOLS/binaryen-133/bin/wasm-opt"
```

Before building, inspect the selected versions:

```sh
node --version
pnpm --version
rustup run stable rustc --version
"$WASM_BINDGEN" --version
"$WASM_OPT" --version
python3 --version
```

## 3. Open the repository and build

Use the supplied source checkout matching this guide. It must contain `package.json`, `pnpm-lock.yaml`, `Cargo.lock`, and `src/editor/`. The source location is the [upstream repository](https://github.com/vocweb/wasm-editor). If a downloaded or cloned checkout lacks these files, obtain the matching source revision from the maintainer. Do not scaffold replacement manifests.

In the same shell holding the tool exports above, replace `/absolute/path/to/wasm-editor` with your checkout's absolute path and check that the required source is present:

```sh
cd /absolute/path/to/wasm-editor
test -f package.json
test -f pnpm-lock.yaml
test -f Cargo.lock
test -d src/editor
```

Record the repository path, then build:

```sh
export EDITOR_REPO="$PWD"
pnpm install --frozen-lockfile --ignore-scripts
pnpm rust fetch --locked
pnpm build:wasm
pnpm build:packages
mkdir -p src/tests/artifacts/package
pnpm --dir src/editor pack --pack-destination ../tests/artifacts/package
export EDITOR_TARBALL="$EDITOR_REPO/src/tests/artifacts/package/wasm-editor-editor-0.2.0.tgz"
```

The dependency fetch needs the network. The Wasm build uses Cargo offline after that fetch. Build Wasm before packages; the [package builder](../../src/tools/build/packages.mjs) rejects stale Wasm evidence. The tarball name follows the [editor package manifest](../../src/editor/package.json).

## 4. Run the HTML example

Copy the existing example into a temporary directory outside the workspace, install the tarball there, and serve that directory:

```sh
export HTML_DEMO="$(mktemp -d)"
cp -R "$EDITOR_REPO/src/examples/html/." "$HTML_DEMO/"
npm install --prefix "$HTML_DEMO" --no-save --package-lock=false --ignore-scripts "$EDITOR_TARBALL"
python3 -m http.server 4180 --bind 127.0.0.1 --directory "$HTML_DEMO"
```

Open <http://127.0.0.1:4180/> in your browser, including from Windows when using WSL2. Use HTTP, not `file://`. Keep the terminal running. Press `Ctrl+C` to stop the server.

Click the document and type. The default editor is editable and uses its default toolbar without JSON changes. Click **Xuất HTML** (Export HTML) to put `getHTML()` output into the textarea. The [example entry](../../src/examples/html/main.js) does not save it to a server; reloading does not restore your edits. Your application must supply persistence.

The example loads separate UI (`editor.css`) and content (`wasme-style.css`) stylesheets. For CMS publication, use `await editor.getPublishedHTML()` rather than interchange `getHTML()`; the backend validates and stores the canonical fragment, not the Shadow DOM shell or CSS. Read the [publication/CMS boundary](../integrations/host.md#xuất-bản-và-cms) before integrating. The `./view` viewer still needs WASM; the `./content` reader adapter does not.

Python's [HTTP server](https://docs.python.org/3/library/http.server.html#command-line-interface) is for local development, not production hosting.

## 5. Optional: change the default toolbar

You can keep the defaults without editing anything. To customize them, edit `src/editor/config/layout/default.json`, selected by [editor.json](../../src/editor/config/editor.json). Its complete default configuration is:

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

The first row holds editing history and text formatting. The second holds colors, alignment, lists, and indentation. The third holds insertion and document tools. The owning source is [default.json](../../src/editor/config/layout/default.json).

`rows` is the array of rows. Each row is an array of groups, and each group is an array of button IDs. Group boundaries add visual separators automatically; do not add a separator ID.

For example, add Heading 4 by extending the first row's paragraph/heading group:

```json
["paragraph", "heading1", "heading2", "heading3", "heading4"]
```

To move a whole group, cut `["search", "sourceEdit"]` from the third row and insert it as a group in the first row. To move one button, cut its ID from its original group and insert it in the destination group. Keep commas valid and remove any group left empty. To create a group, place its button IDs inside a new array within the destination row.

Keep one to three non-empty rows, non-empty groups, and unique IDs across the layout. IDs such as `bold` are code identifiers, not translated labels. Removing an ID from the rows sends its available control to **More tools**; it does not disable the command. Controls that do not fit also move into More tools. See the [placement owner](../../src/browser/src/ui/toolbar-layout.ts), [full options and button catalog](README-en.md), and [layout profiles](profiles/PROFILE-en.md) for supported IDs, constraints, and advanced layouts.

Stop the HTTP server with `Ctrl+C`. From the same terminal, validate the source configuration, rebuild, repack, and replace the demo's installed package:

```sh
cd "$EDITOR_REPO"
node --input-type=module -e "import { checkToolbarLayout } from './src/tools/checks/toolbar-layout.mjs'; await checkToolbarLayout(process.cwd());"
pnpm build:wasm
pnpm build:packages
pnpm --dir src/editor pack --pack-destination ../tests/artifacts/package
npm install --prefix "$HTML_DEMO" --no-save --package-lock=false --ignore-scripts --force "$EDITOR_TARBALL"
python3 -m http.server 4180 --bind 127.0.0.1 --directory "$HTML_DEMO"
```

Reload the browser without its cache to see the changed order. JSON changes affect newly built packages, not a tarball or demo already installed. Keep the HTML example's `createEditor()` call without a `toolbar` array so it uses the selected source layout.

## Verification limits

These instructions follow the repository's executable owners and upstream installation references. They do not claim that fresh-machine installation or the macOS, Linux, and WSL2 recipes were runtime-tested on every operating system. A successful local demo also does not establish release certification; see the [full guide](README-en.md).
