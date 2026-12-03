# Bắt đầu nhanh

[English](QUICKSTART-en.md) | [Tiếng Việt](QUICKSTART-vi.md)

Build gói rồi mở [ví dụ HTML](../../src/examples/html/) có sẵn trong trình duyệt. Bạn không cần sửa JSON hoặc truyền mảng `toolbar` để dùng editor mặc định.

Các lệnh cần kết nối internet và dung lượng đĩa cho Rust, dependency và kết quả build. Chỉ cài công cụ còn thiếu. Dùng Node.js stable >=24.13.0 đã có nếu phù hợp. Các phiên bản bắt buộc khác là pnpm 10.28.2, Rust 1.93.1 dưới tên `stable`, target `wasm32-unknown-unknown`, wasm-bindgen CLI 0.2.113 và Binaryen 133. Xem [manifest workspace](../../package.json), [hợp đồng môi trường](../../src/tests/test-environment.json) và [script build Wasm](../../src/tools/build/wasm.mjs).

## 1. Chuẩn bị hệ điều hành

Chọn một nhánh. Nhánh Windows dùng WSL2 Ubuntu, không dùng bộ công cụ Windows native.

### macOS

Trong Terminal, cài Command Line Tools của Apple nếu chưa có:

```sh
xcode-select --install
```

Chờ trình cài đặt hoàn tất rồi mới tiếp tục. Bộ công cụ này cung cấp trình biên dịch native và Git. Nếu chưa có Homebrew, tải trình cài đặt chính thức:

```sh
BREW_INSTALLER="$(mktemp)"
curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh -o "$BREW_INSTALLER"
less "$BREW_INSTALLER"
```

Đọc script trước khi chạy. Nhấn `q` để thoát `less`, rồi chỉ thực thi nếu bạn tin cậy nội dung:

```sh
/bin/bash "$BREW_INSTALLER"
```

Nạp Homebrew và cài Python 3 để chạy HTTP server cục bộ:

```sh
case "$(uname -m)" in
  arm64) eval "$(/opt/homebrew/bin/brew shellenv)" ;;
  x86_64) eval "$(/usr/local/bin/brew shellenv)" ;;
esac
brew install python
```

Làm theo hướng dẫn thiết lập shell mà Homebrew in ra nếu muốn dùng trong các terminal sau. Xem [yêu cầu cài đặt Homebrew](https://docs.brew.sh/Installation), gồm giới hạn hỗ trợ macOS và Intel hiện tại.

### Linux: Ubuntu hoặc Debian

Nhánh cài đặt này dùng `apt` trên Ubuntu/Debian, kiến trúc x86_64 hoặc ARM64 và glibc. Các bản phân phối khác cần công cụ tương đương và không thuộc phạm vi các lệnh này.

```sh
sudo apt-get update
sudo apt-get install -y build-essential ca-certificates curl git less python3 pkg-config libssl-dev
```

### Windows: WSL2 Ubuntu

Dùng Windows 11 hoặc Windows 10 phiên bản 2004/build 19041 trở lên. Mở PowerShell với quyền quản trị:

```powershell
wsl --install -d Ubuntu
```

Khởi động lại Windows nếu được yêu cầu. Mở Ubuntu rồi tạo tên người dùng và mật khẩu Linux. Quay lại PowerShell, bảo đảm Ubuntu dùng WSL2 rồi mở Ubuntu:

```powershell
wsl --set-version Ubuntu 2
wsl --distribution Ubuntu
```

Chạy các lệnh Ubuntu/Debian ở trên bên trong Ubuntu. Chạy toàn bộ lệnh còn lại trong terminal Linux đó, dùng công cụ Linux và đặt bản checkout dưới thư mục home Linux. Xem [hướng dẫn cài WSL của Microsoft](https://learn.microsoft.com/en-us/windows/wsl/install).

## 2. Cài công cụ build

Mở Bash trên macOS, Linux hoặc WSL Ubuntu. Giữ terminal này mở trong suốt quá trình chạy demo và build lại tùy chọn. Các biến export dưới đây chỉ áp dụng cho shell này, không thay đổi hồ sơ shell. Bash dừng khi lệnh gặp lỗi, nên hãy xử lý lỗi trước khi tiếp tục.

```sh
bash
set -euo pipefail
export EDITOR_TOOLS="$HOME/.local/share/wasm-editor-tools"
export TOOL_DOWNLOADS="$(mktemp -d)"
mkdir -p "$EDITOR_TOOLS"
```

### Node.js và pnpm

Xác định nền tảng để chọn archive chính thức. Các lệnh hỗ trợ Apple Silicon, Mac Intel, Linux x86_64 và Linux ARM64, gồm WSL2.

```sh
case "$(uname -s):$(uname -m)" in
  Darwin:arm64) NODE_PLATFORM=darwin-arm64; BINARYEN_PLATFORM=arm64-macos ;;
  Darwin:x86_64) NODE_PLATFORM=darwin-x64; BINARYEN_PLATFORM=x86_64-macos ;;
  Linux:x86_64) NODE_PLATFORM=linux-x64; BINARYEN_PLATFORM=x86_64-linux ;;
  Linux:aarch64|Linux:arm64) NODE_PLATFORM=linux-arm64; BINARYEN_PLATFORM=aarch64-linux ;;
  *) printf '%s\n' 'Unsupported OS/architecture for this recipe'; exit 1 ;;
esac
```

Nếu chưa có Node.js hoặc phiên bản thấp hơn mức tối thiểu, cài bản baseline từ [archive Node.js chính thức](https://nodejs.org/download/release/v24.13.0/). Bỏ qua khối lệnh này nếu Node đã có là bản stable được hỗ trợ; 24.13.0 là mức tối thiểu, không phải yêu cầu Node đúng một phiên bản.

```sh
NODE_ARCHIVE="node-v24.13.0-$NODE_PLATFORM.tar.gz"
curl -fL "https://nodejs.org/download/release/v24.13.0/$NODE_ARCHIVE" -o "$TOOL_DOWNLOADS/$NODE_ARCHIVE"
tar -xzf "$TOOL_DOWNLOADS/$NODE_ARCHIVE" -C "$EDITOR_TOOLS"
export PATH="$EDITOR_TOOLS/node-v24.13.0-$NODE_PLATFORM/bin:$PATH"
```

Cài pnpm đúng phiên bản vào prefix thuộc người dùng nếu chưa có phiên bản đó. Giữ lệnh export `PATH` kể cả khi dùng lại bản đã cài trong prefix này.

```sh
npm install --global --prefix "$EDITOR_TOOLS/npm" --ignore-scripts pnpm@10.28.2
export PATH="$EDITOR_TOOLS/npm/bin:$PATH"
```

### Rust và wasm-bindgen

Nếu `rustup run stable rustc --version` đã trả về 1.93.1, dùng lại và bỏ qua phần cài Rust tách biệt dưới đây. Nếu không, dùng một Rust home riêng. [Rust launcher](../../src/tools/rust.mjs) của repo bắt buộc tên `stable` và kiểm tra phiên bản trình biên dịch. Cập nhật channel stable hiện tại theo cách thông thường có thể cài phiên bản khác.

Khối lệnh này cài bản phát hành chính thức theo số phiên bản, rồi tạo alias thư mục cục bộ tên `stable` trong Rust home riêng. Lệnh từ chối thay thế alias hoặc thư mục đã có. Cách này không cập nhật toolchain stable toàn máy. Giữ `RUSTUP_HOME`, `CARGO_HOME` và `PATH` trong shell này cho toàn bộ lệnh tiếp theo. Không chạy `rustup update stable` trong home riêng này.

```sh
export RUSTUP_HOME="$EDITOR_TOOLS/rustup"
export CARGO_HOME="$EDITOR_TOOLS/cargo"
export PATH="$CARGO_HOME/bin:$PATH"
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs -o "$TOOL_DOWNLOADS/rustup-init.sh"
less "$TOOL_DOWNLOADS/rustup-init.sh"
```

Đọc trình cài đặt đã tải và nhấn `q` để thoát `less`. Chỉ chạy khối lệnh tiếp theo nếu bạn tin cậy nội dung:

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

Với cả Rust dùng lại và Rust tách biệt, thêm target rồi cài CLI tạo binding đúng phiên bản. Nếu đã có wasm-bindgen 0.2.113, dùng lại và đặt `WASM_BINDGEN` thành đường dẫn tuyệt đối tới executable đó thay vì cài lại.

```sh
rustup target add wasm32-unknown-unknown --toolchain stable
rustup run stable cargo install wasm-bindgen-cli --version 0.2.113 --locked --root "$EDITOR_TOOLS/wasm-bindgen-0.2.113"
export WASM_BINDGEN="$EDITOR_TOOLS/wasm-bindgen-0.2.113/bin/wasm-bindgen"
```

Xem [trình cài rustup](https://rust-lang.github.io/rustup/installation/index.html), [cách đặt tên toolchain](https://rust-lang.github.io/rustup/concepts/toolchains.html) và [wasm-bindgen CLI](https://wasm-bindgen.github.io/wasm-bindgen/reference/cli.html).

### Binaryen 133

Dùng bản phát hành upstream cố định vì trình quản lý gói có thể cung cấp phiên bản khác. Biến nền tảng ở trên chọn đúng [archive Binaryen 133](https://github.com/WebAssembly/binaryen/releases/tag/version_133). Nếu đã có `wasm-opt` 133, bỏ qua bước tải và đặt `WASM_OPT` thành đường dẫn tuyệt đối tới executable đó.

```sh
BINARYEN_ARCHIVE="binaryen-version_133-$BINARYEN_PLATFORM.tar.gz"
curl -fL "https://github.com/WebAssembly/binaryen/releases/download/version_133/$BINARYEN_ARCHIVE" -o "$TOOL_DOWNLOADS/$BINARYEN_ARCHIVE"
mkdir -p "$EDITOR_TOOLS/binaryen-133"
tar -xzf "$TOOL_DOWNLOADS/$BINARYEN_ARCHIVE" --strip-components=1 -C "$EDITOR_TOOLS/binaryen-133"
export WASM_OPT="$EDITOR_TOOLS/binaryen-133/bin/wasm-opt"
```

Trước khi build, xem các phiên bản đang được chọn:

```sh
node --version
pnpm --version
rustup run stable rustc --version
"$WASM_BINDGEN" --version
"$WASM_OPT" --version
python3 --version
```

## 3. Mở repo và build

Dùng bản checkout mã nguồn được cung cấp tương ứng với hướng dẫn này. Bản checkout phải có `package.json`, `pnpm-lock.yaml`, `Cargo.lock` và `src/editor/`. Mã nguồn nằm tại [repo upstream](https://github.com/vocweb/wasm-editor). Nếu bản tải về hoặc clone thiếu các file này, lấy revision mã nguồn tương ứng từ người bảo trì. Không tạo manifest thay thế.

Trong cùng shell đang giữ các biến công cụ ở trên, thay `/absolute/path/to/wasm-editor` bằng đường dẫn tuyệt đối tới bản checkout rồi kiểm tra có đủ mã nguồn:

```sh
cd /absolute/path/to/wasm-editor
test -f package.json
test -f pnpm-lock.yaml
test -f Cargo.lock
test -d src/editor
```

Ghi lại đường dẫn repo rồi build:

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

Bước tải dependency cần mạng. Sau đó bước build Wasm chạy Cargo offline. Build Wasm trước packages; [script build package](../../src/tools/build/packages.mjs) từ chối bằng chứng Wasm đã cũ. Tên tarball theo [manifest gói editor](../../src/editor/package.json).

## 4. Chạy ví dụ HTML

Sao chép ví dụ có sẵn vào thư mục tạm ngoài workspace, cài tarball tại đó rồi phục vụ thư mục này:

```sh
export HTML_DEMO="$(mktemp -d)"
cp -R "$EDITOR_REPO/src/examples/html/." "$HTML_DEMO/"
npm install --prefix "$HTML_DEMO" --no-save --package-lock=false --ignore-scripts "$EDITOR_TARBALL"
python3 -m http.server 4180 --bind 127.0.0.1 --directory "$HTML_DEMO"
```

Mở <http://127.0.0.1:4180/> trong trình duyệt, kể cả từ Windows khi dùng WSL2. Dùng HTTP, không dùng `file://`. Giữ terminal chạy. Nhấn `Ctrl+C` để dừng server.

Bấm vào tài liệu rồi nhập nội dung. Editor mặc định cho phép chỉnh sửa và dùng toolbar mặc định mà không cần đổi JSON. Bấm **Xuất HTML** để đưa kết quả `getHTML()` vào textarea. [Entrypoint ví dụ](../../src/examples/html/main.js) không lưu lên server; tải lại trang không khôi phục nội dung đã sửa. Ứng dụng của bạn phải cung cấp chức năng lưu trữ.

Ví dụ đã tải riêng CSS UI `editor.css` và CSS nội dung `wasme-style.css`. Khi lưu để hiển thị CMS, dùng `await editor.getPublishedHTML()` thay cho interchange `getHTML()`; backend kiểm và lưu fragment canonical, không lưu vỏ Shadow DOM hoặc CSS. Xem [luồng publish/CMS](../integrations/host.md#xuất-bản-và-cms) trước khi tích hợp. Viewer `./view` vẫn cần WASM; adapter đọc `./content` không cần.

[HTTP server của Python](https://docs.python.org/3/library/http.server.html#command-line-interface) dùng để phát triển cục bộ, không dùng làm hosting production.

## 5. Tùy chọn: đổi toolbar mặc định

Bạn có thể giữ mặc định mà không sửa gì. Để tùy chỉnh, sửa `src/editor/config/layout/default.json`, được chọn bởi [editor.json](../../src/editor/config/editor.json). Cấu hình mặc định đầy đủ là:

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

Dòng đầu chứa lịch sử chỉnh sửa và định dạng chữ. Dòng thứ hai chứa màu sắc, căn chỉnh, danh sách và thụt lề. Dòng thứ ba chứa công cụ chèn và tài liệu. Nguồn sở hữu cấu hình là [default.json](../../src/editor/config/layout/default.json).

`rows` là mảng các dòng. Mỗi dòng là mảng các nhóm, và mỗi nhóm là mảng ID nút. Ranh giới nhóm tự tạo đường phân cách trực quan; không thêm ID phân cách.

Ví dụ, thêm Heading 4 bằng cách mở rộng nhóm đoạn văn/heading ở dòng đầu:

```json
["paragraph", "heading1", "heading2", "heading3", "heading4"]
```

Để chuyển cả nhóm, cắt `["search", "sourceEdit"]` khỏi dòng thứ ba rồi chèn thành một nhóm ở dòng đầu. Để chuyển một nút, cắt ID khỏi nhóm cũ rồi chèn vào nhóm đích. Giữ dấu phẩy hợp lệ và xóa nhóm nào trở thành rỗng. Để tạo nhóm, đặt các ID nút trong một mảng mới bên trong dòng đích.

Giữ từ một đến ba dòng không rỗng, các nhóm không rỗng và mỗi ID chỉ xuất hiện một lần trong toàn bộ bố cục. Các ID như `bold` là định danh trong mã, không phải nhãn đã dịch. Bỏ một ID khỏi các dòng sẽ đưa control đang có của ID đó vào **More tools**; thao tác này không vô hiệu hóa command. Control không đủ chỗ cũng chuyển vào More tools. Xem [nguồn sắp xếp control](../../src/browser/src/ui/toolbar-layout.ts), [toàn bộ tùy chọn và danh mục nút](README-vi.md) và [layout profile](profiles/PROFILE-vi.md) để biết ID được hỗ trợ, ràng buộc và bố cục nâng cao.

Dừng HTTP server bằng `Ctrl+C`. Trong cùng terminal, kiểm tra cấu hình nguồn, build lại, đóng gói lại và thay gói đã cài trong demo:

```sh
cd "$EDITOR_REPO"
node --input-type=module -e "import { checkToolbarLayout } from './src/tools/checks/toolbar-layout.mjs'; await checkToolbarLayout(process.cwd());"
pnpm build:wasm
pnpm build:packages
pnpm --dir src/editor pack --pack-destination ../tests/artifacts/package
npm install --prefix "$HTML_DEMO" --no-save --package-lock=false --ignore-scripts --force "$EDITOR_TARBALL"
python3 -m http.server 4180 --bind 127.0.0.1 --directory "$HTML_DEMO"
```

Tải lại trình duyệt và bỏ qua cache để thấy thứ tự mới. Thay đổi JSON tác động đến gói được build mới, không thay đổi tarball hoặc demo đã cài. Giữ lời gọi `createEditor()` trong ví dụ HTML không có mảng `toolbar` để dùng bố cục nguồn đã chọn.

## Giới hạn xác minh

Các hướng dẫn này theo nguồn thực thi của repo và tài liệu cài đặt upstream. Tài liệu không tuyên bố đã kiểm thử cài từ máy sạch hoặc chạy các công thức macOS, Linux và WSL2 trên mọi hệ điều hành. Demo cục bộ chạy được cũng không chứng nhận đủ điều kiện phát hành; xem [hướng dẫn đầy đủ](README-vi.md).
