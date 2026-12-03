# Tài liệu kỹ thuật Wasm Editor

[English](README-en.md) | [Tiếng Việt](README-vi.md)

[Giới thiệu dự án](../../README-vi.md) | [Bắt đầu nhanh](QUICKSTART-vi.md) | [Profile toolbar](profiles/PROFILE-vi.md) | [Danh mục nút](#button-catalog)

Wasm Editor là trình soạn thảo HTML trực quan có lõi Rust/WebAssembly. Gói chạy trên trình duyệt không yêu cầu React hay Vue. Build thành công không chứng nhận bản phát hành; [bản ghi nghiệm thu](../../src/tests/test-environment.json) và biên nhận build sở hữu bằng chứng đó.

## 1. Công cụ cần có để build

| Công cụ | Phiên bản hoặc target bắt buộc |
| --- | --- |
| Node.js | >=24.13.0 (bản stable, gồm Node 26 và các bản mới hơn) |
| pnpm | 10.28.2 |
| Rust qua rustup | 1.93.1, có sẵn dưới toolchain `stable` |
| Rust target | `wasm32-unknown-unknown` |
| wasm-bindgen CLI | 0.2.113 |
| Binaryen (`wasm-opt`) | 133 |

Cài các công cụ này trước khi build. Script build không tự cài chúng. [Launcher Rust](../../src/tools/rust.mjs) kiểm tra compiler của `stable` và từ chối phiên bản khác.

Node 24.13.0 là phiên bản tối thiểu, không phải phiên bản duy nhất được phép dùng. [Workflow CI](../../.github/workflows/quality.yml) kiểm tra tooling trên baseline 24.13.0, bản mới nhất của Node 24 và 26, cùng bản stable mới nhất (`node`) mỗi lần chạy. Cho phép phiên bản mới không có nghĩa đã chứng nhận toàn bộ build hoặc mọi phiên bản tương lai; Node prerelease/nightly không thuộc phạm vi hỗ trợ.

Kiểm tra Node, pnpm và Rust:

```sh
node --version
pnpm --version
rustup run stable rustc --version
```

Script tìm wasm-bindgen trong cache wasm-pack hoặc `$HOME/.cargo/bin`. Nếu công cụ nằm ở nơi khác, đặt `WASM_BINDGEN`. `wasm-opt` phải nằm trên `PATH`, hoặc đặt `WASM_OPT` trỏ tới tệp thực thi. Thay các đường dẫn dưới đây bằng công cụ đã cài trên máy:

```sh
export WASM_BINDGEN=/absolute/path/to/wasm-bindgen
export WASM_OPT=/absolute/path/to/wasm-opt
"$WASM_BINDGEN" --version
"$WASM_OPT" --version
```

Xem [script build](../../src/tools/build/wasm.mjs) và [phiên bản môi trường](../../src/tests/test-environment.json).

## 2. Build và đóng gói

Chạy từ thư mục gốc của repo. Lần đầu tải dependency cần kết nối mạng. Sau đó, bước build Wasm dùng chế độ offline của Cargo.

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

Giữ các biến này trong cùng terminal để chạy các lệnh tích hợp bên dưới.

- `src/wasm/pkg/` chứa tệp Wasm và binding được sinh tự động.
- `src/editor/dist/` chứa JavaScript, CSS, khai báo kiểu, Wasm và tệp giấy phép.
- `src/tests/artifacts/package/wasm-editor-editor-0.2.0.tgz` là gói để cài vào dự án khác.

Sau khi sửa mã nguồn, chạy `build:wasm` trước `build:packages`. [Bước đóng gói](../../src/tools/build/packages.mjs) từ chối artifact Wasm cũ. Giữ nguyên các binding được sinh tự động. [Manifest package](../../src/editor/package.json) sở hữu các export và phiên bản tarball.

Để chỉ biên dịch lõi Rust native sau khi đã tải dependency:

```sh
pnpm rust build --release --locked --offline -p wasm-editor-core
```

Để kiểm tra TypeScript:

```sh
pnpm check:types
```

## 3. Chạy editor để phát triển

Sau `pnpm build:wasm`, chạy:

```sh
pnpm dev
```

Mở `http://127.0.0.1:4173/`. Nhấn `Ctrl+C` để dừng server. Server này chạy ví dụ kiểm thử của repo; dùng tarball khi tích hợp vào dự án khác. [Cấu hình demo](../../src/tools/config/vite.config.ts) sở hữu địa chỉ và profile toolbar được chọn.

## 4. Tích hợp với bundler

Trong dự án web, cài tarball đã build ở mục 2:

```sh
cd /absolute/path/to/your-web-project
npm install "$EDITOR_TARBALL"
```

Ví dụ sau dùng tệp module phía trình duyệt, được xử lý bởi bundler hỗ trợ ESM, import CSS và tài nguyên Wasm. Thêm HTML này vào trang:

```html
<div id="editor"></div>
<button id="export" type="button" disabled>Export HTML</button>
<textarea id="output" rows="8" readonly></textarea>
```

Thêm mã sau vào tệp khởi chạy phía trình duyệt, sau khi các phần tử trên trang đã có:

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

`createEditor()` và `getHTML()` trả về `Result`; kiểm tra `ok` trước khi dùng `value`, đồng thời xem `diagnostics` để biết tổn thất chuyển đổi ngay cả khi thành công. Ví dụ đưa HTML vào textarea. Ứng dụng của bạn quyết định cách gửi hoặc lưu nội dung.

Tạo mỗi editor trên một phần tử riêng. Gọi `destroy()` khi gỡ editor. Với route hoặc component của SPA, cần hủy khởi tạo đang chờ và destroy instance khi unmount. Nếu trình duyệt khôi phục trang từ bộ nhớ điều hướng quay lại/tiến tới, tải lại trang trước khi tạo phiên mới.

Với ứng dụng render từ server, khởi tạo editor trong trình duyệt sau khi mount. Để editor tự quản lý nội dung bên trong phần tử được gắn. Xem [browser factory và vòng đời](../../src/browser/src/editor.ts).

## 5. Chạy không cần bundler

Ví dụ HTML tải trực tiếp JavaScript, CSS và Wasm từ package đã cài. Ví dụ cần Python 3 để chạy HTTP server cục bộ.

Chạy từ thư mục gốc của repo, giữ các biến đã đặt ở mục 2:

```sh
export HTML_DEMO="$(mktemp -d)"
cp -R "$EDITOR_REPO/src/examples/html/." "$HTML_DEMO/"
npm install --prefix "$HTML_DEMO" --no-save --package-lock=false --ignore-scripts "$EDITOR_TARBALL"
python3 -m http.server 4180 --bind 127.0.0.1 --directory "$HTML_DEMO"
```

Mở `http://127.0.0.1:4180/`. Nhấn `Ctrl+C` để dừng server. Dùng HTTP(S), không mở bằng `file://`.

Với website tĩnh có sẵn, chép toàn bộ `src/editor/dist/` vào thư mục tài nguyên công khai. Tải `editor.js` bằng script module, `editor.css` cho UI và `wasme-style.css` cho nội dung bằng hai thẻ stylesheet. Giữ nguyên vị trí tương đối của `wasm/` và mọi JavaScript chunk. [Ví dụ HTML](../../src/examples/html/) có các đường dẫn import trực tiếp.

## 6. PHP, React và Vue

### PHP

PHP phục vụ trang; editor chạy trong trình duyệt. Khi đã có PHP CLI, chạy từ thư mục gốc của repo:

```sh
export PHP_DEMO="$(mktemp -d)"
cp -R "$EDITOR_REPO/src/examples/php/." "$PHP_DEMO/"
npm install --prefix "$PHP_DEMO" --no-save --package-lock=false --ignore-scripts "$EDITOR_TARBALL"
php -S 127.0.0.1:4181 -t "$PHP_DEMO"
```

Mở `http://127.0.0.1:4181/`. Ví dụ escape HTML ban đầu trong PHP và xuất nội dung đã sửa vào textarea. Ví dụ chưa có endpoint lưu nội dung. Xem [mã nguồn PHP](../../src/examples/php/).

### React

Dùng ứng dụng Vite React có sẵn script `build` và `dev`. Các lệnh sẽ ghi đè `src/App.jsx`, vì vậy hãy dùng ứng dụng demo hoặc sao lưu tệp đó trước.

```sh
cd /absolute/path/to/your-react-app
npm install "$EDITOR_TARBALL"
cp "$EDITOR_REPO/src/examples/react/App.jsx" src/App.jsx
npm run build
npm run dev -- --host 127.0.0.1 --port 4182
```

Mở `http://127.0.0.1:4182/`. [Component React](../../src/examples/react/App.jsx) khởi tạo trong `useEffect`, có cleanup và xử lý mount lại của StrictMode.

### Vue

Dùng ứng dụng Vite Vue có sẵn script `build` và `dev`. Các lệnh sẽ ghi đè `src/App.vue`, vì vậy hãy dùng ứng dụng demo hoặc sao lưu tệp đó trước.

```sh
cd /absolute/path/to/your-vue-app
npm install "$EDITOR_TARBALL"
cp "$EDITOR_REPO/src/examples/vue/App.vue" src/App.vue
npm run build
npm run dev -- --host 127.0.0.1 --port 4183
```

Mở `http://127.0.0.1:4183/`. [Component Vue](../../src/examples/vue/App.vue) khởi tạo trong `onMounted` và giải phóng tài nguyên trong `onBeforeUnmount`.

## 7. Triển khai

- Phục vụ `.js` bằng MIME JavaScript, `.css` bằng `text/css` và `.wasm` bằng `application/wasm`. URL tài nguyên bị thiếu không được trả về trang HTML dự phòng của ứng dụng.
- Giữ nguyên đường dẫn tài nguyên tương đối, kể cả khi triển khai dưới thư mục con. Bundler phải xuất tài nguyên Wasm của package.
- Cho phép các origin cần thiết cho script, stylesheet và tài nguyên trong CSP. Biên dịch Wasm có thể cần `'wasm-unsafe-eval'` trong `script-src`. [Ví dụ HTML](../../src/examples/html/index.html) có CSP cùng origin với script và CSS tách riêng.
- Editor dùng cả `@wasm-editor/editor/style.css` và `@wasm-editor/editor/wasme-style.css`; CSS thứ nhất chỉ dành cho UI, không là alias. CMS dùng cùng phiên bản `wasme-style.css` bên trong shadow root, không tải CSS UI.
- Nút toolbar dùng SVG Font Awesome Free đóng gói cục bộ, có nhãn truy cập và tooltip khi rê chuột hoặc focus. More tools hiển thị icon kèm nhãn chữ. Không cần CDN hoặc webfont Font Awesome; giữ ghi nhận Fonticons và thông báo CC BY 4.0/MIT trong `dist/THIRD-PARTY-NOTICES.txt`. [Bước đóng gói](../../src/tools/build/packages.mjs) sở hữu các thông báo này.
- Để tùy chỉnh toolbar mặc định của SDK, sửa JSON trong mã nguồn rồi build lại theo [hướng dẫn profile](profiles/PROFILE-vi.md). Mảng `toolbar` tường minh và `false` không dùng bố trí hàng JSON; browser factory trực tiếp không tải profile SDK.
- Ứng dụng chịu trách nhiệm gửi biểu mẫu, lưu trữ, xác thực và kiểm dữ liệu phía server. Không đưa secret dịch vụ vào mã chạy trên trình duyệt.
- Quản lý tài sản, nhập tài liệu, proofing và mention là plugin tùy chọn. Chỉ cấu hình adapter khi cần. Ứng dụng tích hợp kiểm dịch vụ thật; xem [hướng dẫn tích hợp host](../integrations/host.md).
- `createContentView` từ `@wasm-editor/editor/view` vẫn là viewer có core/WASM. CMS chỉ đọc dùng entry nhẹ `@wasm-editor/editor/content`; xem [ranh giới publish/CMS](../integrations/host.md#xuất-bản-và-cms).
- Giữ tệp giấy phép, thông báo phụ thuộc và mã nguồn tương ứng MPL khi phân phối package. Dự án dùng [Apache-2.0](../../LICENSE).

<a id="sdk-configuration"></a>

## 8. Cấu hình SDK

### EditorOptions

Hợp đồng công khai là [`EditorOptions`](../../src/browser/src/api/types.ts). [SDK factory](../../src/editor/src/index.ts) ghép plugin chuẩn; [browser factory](../../src/browser/src/editor.ts) và [runtime](../../src/browser/src/api/runtime.ts) sở hữu khởi tạo và giá trị mặc định.

| Tùy chọn | Kiểu | Cách dùng và mặc định khi bỏ qua |
| --- | --- | --- |
| `element` | `HTMLElement` | Phần tử gắn trong trình duyệt, bắt buộc. Các node con cũ được khôi phục khi `destroy()`; chúng không được nhập thành nội dung ban đầu. Dùng phần tử riêng cho từng instance. |
| `html` | `string` | HTML ban đầu, được core kiểm tra. Nếu bỏ qua thì bắt đầu từ HTML rỗng, trừ khi truyền `snapshot`. Không dùng cùng `snapshot`. |
| `snapshot` | `string` | Khôi phục snapshot đã xuất. Không dùng cùng `html`. |
| `schema` | `string` | JSON schema đầy đủ, không phải object cấu hình một phần. Nếu bỏ qua thì dùng schema mặc định của core. Sau đó runtime ghép node/mark của plugin. Xem `Schema` trong kiểu công khai. |
| `plugins` | `readonly Plugin[]` | SDK thay plugin chuẩn có cùng `id`, thêm plugin có ID mới. Bỏ qua giữ plugin chuẩn. Browser factory trực tiếp không ghép plugin chuẩn. |
| `toolbar` | `readonly string[]` hoặc `false` | Bỏ qua dùng profile đã build của SDK. Mảng tường minh là danh sách command có thứ tự; `false` ẩn toàn bộ toolbar. Xem quy tắc tương thích bên dưới và hướng dẫn profile. |
| `locale` | `Readonly<Record<string, string>>` | Ghi đè thông điệp UI. Giá trị host được ưu tiên hơn thông điệp plugin; khóa thiếu dùng nội dung dự phòng sẵn có. Không đặt ngôn ngữ tài liệu. |
| `theme` | `string` | Thêm một token class CSS của host vào phần tử gắn editor. Không tải stylesheet. Bỏ qua không thêm class theme của host. |
| `placeholder` | `string` | Gợi ý khi tài liệu rỗng, không nằm trong nội dung lưu. Dùng `locale.placeholder` nếu không truyền, sau đó là `Start writing…`. |
| `readOnly` | `boolean` | Giới hạn ghi ban đầu; mặc định `false`. Độc lập với việc hiện toolbar. |
| `label` | `string` | Nhãn truy cập của vùng soạn thảo. Dùng `locale.document` nếu không truyền, sau đó là `Document`. |
| `signal` | `AbortSignal` | Hủy khởi tạo hoặc destroy editor đã tạo khi vòng đời host kết thúc. Bỏ qua nghĩa là host tự quản lý cleanup. |
| `wasm` | `URL`, `Response`, `ArrayBuffer` hoặc `WebAssembly.Module` | Đầu vào Wasm tùy chỉnh. Bỏ qua dùng vị trí tài nguyên mặc định của binding sinh tự động. Module dùng chung khởi tạo, nên truyền đầu vào tùy chỉnh trước lần tải đầu. |

Truyền cả hai đầu vào nội dung trả `INVALID_OPTIONS`; signal đã hủy trả `ABORTED`; phần tử đang được dùng trả `ALREADY_MOUNTED`. Lỗi tải Wasm trả `WASM_LOAD_FAILED`. Ghép/đăng ký plugin có thể trả `INVALID_PLUGIN`. Xử lý `Result` trả về thay vì mặc định coi khởi tạo thành công.

### Cấu hình plugin chuẩn

[`defaultPlugins`](../../src/editor/src/default-plugins.ts) bật các factory chuẩn bên dưới. Truyền factory đã cấu hình mới qua `plugins` để thay bản mặc định có cùng ID; không thêm bản sao với ID khác. [Bộ ghép](../../src/editor/src/compose-plugins.ts) từ chối ID trùng trong danh sách ghi đè. Bản thay thế sở hữu toàn bộ plugin, không gộp từng phần tùy chọn. Tạo instance plugin có trạng thái mới cho từng editor.

| Factory và ID plugin | Cấu hình công khai |
| --- | --- |
| [`formatting()`](../../src/plugins/formatting/src/index.ts), `formatting` | Không có tùy chọn factory. |
| [`lists()`](../../src/plugins/lists/src/index.ts), `lists` | Không có tùy chọn factory. |
| [`links()`](../../src/plugins/links/src/index.ts), `links` | Không có tùy chọn factory. |
| [`code()`](../../src/plugins/code/src/index.ts), `code` | Không có tùy chọn factory. |
| [`table()`](../../src/plugins/table/src/index.ts), `table` | Không có tùy chọn factory. |
| [`image()`](../../src/plugins/image/src/index.ts), `image` | Không có tùy chọn factory. URL ảnh do policy schema quản lý. |
| [`media(options?)`](../../src/plugins/media/src/index.ts), `media` | `providers?: readonly MediaProvider[]`, mặc định `[]`; `autoLoad?: boolean`, mặc định `false`. Mỗi provider có `id`, `origin` và `embedURL(source: URL): URL`. URL nguồn và URL embed kết quả phải dùng origin đã cấu hình và thỏa policy schema. |
| [`writing(options?)`](../../src/plugins/writing/src/index.ts), `writing` | `autoformat`, `autolink`, `textReplacement`: boolean tùy chọn, đều mặc định `true`. `rules?: readonly TextRule[]` thay các phép đổi ký tự mặc định. Mỗi rule có `from` không rỗng và `to` là văn bản thuần. Giới hạn: tối đa 100 rule, `from` tối đa 128 đơn vị UTF-16, `to` tối đa 4096. Xem [kiểm tra rule](../../src/plugins/writing/src/auto.ts). |
| [`search()`](../../src/plugins/search/src/index.ts), `search` | Không có tùy chọn factory. `SearchQuery` cấu hình từng lần tìm, không cấu hình factory. |
| [`templates(options?)`](../../src/plugins/templates/src/index.ts), `templates` | `templates?: readonly StaticTemplate[]`, mặc định `[]`; mỗi mục có `id`, `title`, `html`. `values?: Readonly<Record<string, string>>` cung cấp giá trị trộn mặc định dạng văn bản thuần. Catalog rỗng vô hiệu hóa chèn mẫu. |
| [`languageTools(options?)`](../../src/plugins/localization/src/index.ts), `language-tools` | `uiDirection?: 'ltr' \| 'rtl'` đặt hướng toolbar. Bỏ qua giữ hướng hiện có. Ngôn ngữ/hướng của tài liệu và vùng chọn dùng command riêng. |
| [`clipboard(options?)`](../../src/plugins/clipboard/src/index.ts), `clipboard` | `markdownPaste?: boolean`, mặc định `true`. |
| [`documentTools()`](../../src/plugins/document/src/index.ts), `document` | Không có tùy chọn factory. |
| [`layout(settings?)`](../../src/plugins/layout/src/index.ts), `layout` | `PageSettings`: `paper: 'A4' \| 'Letter'`, `orientation: 'portrait' \| 'landscape'`, `margin: number` theo mm, hữu hạn và từ 0 đến 50. Mặc định: `A4`, `portrait`, `20`. Khi truyền settings phải có đủ ba trường. Settings sai gây exception `INVALID_PAGE_SETTINGS` lúc tạo plugin. |

Để dịch UI, thêm [`localize(messages)`](../../src/plugins/localize/src/index.ts), ID plugin `localize`, hoặc truyền trực tiếp `locale`. `localize` không nằm trong plugin mặc định chuẩn. `locale` ghi đè khi cả hai cung cấp cùng khóa.

Ví dụ này cấu hình các plugin chuẩn hiện có mà không xóa các plugin còn lại. Việc bỏ `toolbar` giữ bố trí theo profile nguồn. Bên gọi xử lý kết quả và vòng đời như ví dụ bundler.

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

Để cấu hình embed, dùng origin media do host sở hữu và phép ánh xạ provider phù hợp với dịch vụ đó. Origin dưới đây là ví dụ, không phải dịch vụ media đóng gói sẵn:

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

Truyền `mediaPlugin` trong `plugins`. Đăng ký provider không cấp quyền truy cập URL: `schema` đầy đủ còn phải cho phép dịch vụ qua `policy.base_url`/`policy.media_origins`; ảnh dùng `policy.image_origins`. Xem [`Schema`](../../src/browser/src/api/types.ts) và [kiểm tra URL media](../../src/plugins/media/src/index.ts). Không để thông tin xác thực trong các URL này hoặc trong kết quả callback mà trình duyệt nhìn thấy.

### Plugin host tùy chọn và plugin tự tạo

SDK export các factory này nhưng không đưa vào `defaultPlugins`. Cung cấp triển khai host thật, rồi truyền plugin tạo được qua `plugins`.

| Factory | Hợp đồng cấu hình và hướng dẫn sở hữu |
| --- | --- |
| `assetManager(adapter)` | [`AssetAdapter`](../../src/plugins/asset-manager/src/contract.ts): callback tùy chọn `list`, `search`, `select`, `upload`, `rename`, `delete`, `transform`, `variants`. Chỉ có các khả năng đã cung cấp. Không đóng gói dịch vụ tài sản. |
| `documentImport(adapter)` | [`DocumentAdapter.convert(input, context)`](../../src/plugins/import/src/contract.ts) chuyển DOCX/DOTX thành `Result<ConvertedDocument>`; xem [nhập tài liệu](../integrations/documents.md). Converter host chịu trách nhiệm an toàn archive và URL ảnh bền vững. |
| `proofing(adapter)` | [`ProofingAdapter.check(input, context)`](../../src/plugins/proofing/src/contract.ts) trả `Result<ProofingReport>`; xem [dịch vụ ngôn ngữ](../integrations/language.md). |
| `mentions(source)` | [`MentionSource.query(query, context)`](../../src/plugins/mentions/src/contract.ts) trả `Result<readonly Mention[]>` với ID ổn định và nhãn văn bản thuần; xem [mention](../integrations/mentions.md). |

Callback adapter chạy bất đồng bộ và trả cấu trúc `Result` công khai. Context cung cấp hủy và tiến độ. [Hướng dẫn tích hợp host](../integrations/host.md) sở hữu vòng đời dịch vụ, trách nhiệm bảo mật và nghiệm thu dịch vụ thật. Các plugin này không thêm tài khoản, backend, xuất DOCX/PDF hoặc dịch vụ AI.

Với phần mở rộng tự tạo, [`Plugin`](../../src/browser/src/api/types.ts) có `id` bắt buộc và các trường tùy chọn `commands`, `nodes`, `marks`, `locale`, `highlightCode`, `clipboard`, `nodeViews`, `setup`. Trả cleanup từ `setup` cho UI host và đăng ký sự kiện. Tên command không được trùng command của plugin khác hoặc tên browser dành riêng `undo`, `redo`, `fullViewport`; node/mark đăng ký không được trùng mục schema hiện có. Xem [đăng ký browser](../../src/browser/src/editor.ts) và [ghép schema](../../src/browser/src/api/runtime.ts).

### JSON nguồn và toolbar lúc chạy

JSON nguồn là cấu hình lúc build: [`editor.json`](../../src/editor/config/editor.json) chọn một profile bố cục, điều khiển hàng/nhóm và bảng điều hướng sau khi build lại. Đây không phải trường `EditorOptions`, thao tác tải lúc chạy hay bộ chọn profile riêng cho từng instance. Xem [chọn profile, ví dụ, kiểm tra và build lại](profiles/PROFILE-vi.md).

Mảng lúc chạy tường minh chứa tên command và không dùng bố trí hàng JSON:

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

`toolbar: []` bỏ nút command nhưng control do plugin sở hữu vẫn có thể xuất hiện. `toolbar: false` ẩn toàn bộ toolbar, gồm UI plugin. Truyền `defaultToolbar` hoặc bản sao đã lọc cũng là mảng tường minh. Browser factory trực tiếp giữ mặc định browser khi bỏ `toolbar` và không import JSON SDK.

Danh mục bên dưới dành cho ID hàng JSON. Một số ID chỉ nút mở dialog thay vì command. Ví dụ, `sourceEdit` trong JSON mở dialog HTML source của Writing; mảng tường minh `['sourceEdit']` tạo nút command áp dụng trong khi nút mở của plugin vẫn là node riêng. Không dùng `search`, `templates` hoặc ID nút mở khác làm phần tử mảng command trừ khi command đã đăng ký thực sự cung cấp tên đó.

<a id="button-catalog"></a>

## 9. ID nút được hỗ trợ

Tập ID được chấp nhận đến từ [`defaultToolbar`](../../src/editor/src/toolbar.ts) và [`toolbarControls`](../../src/browser/src/ui/toolbar-catalog.ts), không phải bộ icon hay mọi command đã đăng ký. Nhãn bên dưới là nhãn tiếng Anh mặc định trên UI; bản địa hóa hoặc cấu hình thay thế của host có thể đổi nhãn mà không đổi ID. Yêu cầu trong từng mục áp dụng cho mọi ID của mục đó, trừ khi có ghi riêng. Command phụ thuộc ngữ cảnh có thể vẫn bị vô hiệu hóa cho đến khi vùng chọn trong tài liệu cho phép thao tác.

SDK ghép các plugin chuẩn tại [`defaultPlugins`](../../src/editor/src/default-plugins.ts). Khi thay plugin chuẩn, plugin thay thế vẫn phải cung cấp các control bạn muốn dùng.

### Command của browser

Không cần plugin tính năng. Nguồn sở hữu: [browser editor](../../src/browser/src/editor.ts).

| ID | Nhãn |
| --- | --- |
| `undo` | Undo |
| `redo` | Redo |
| `fullViewport` | Expand editor |

### Định dạng

Cần `formatting()` (ID plugin `formatting`). Nguồn sở hữu: [command định dạng](../../src/plugins/formatting/src/index.ts).

| ID | Nhãn |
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

### Danh sách

Cần `lists()` (ID plugin `lists`). Nguồn sở hữu: [command danh sách](../../src/plugins/lists/src/index.ts).

| ID | Nhãn |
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

### Liên kết và anchor

Cần `links()` (ID plugin `links`). Nguồn sở hữu: [command liên kết](../../src/plugins/links/src/index.ts).

| ID | Nhãn |
| --- | --- |
| `link` | Link URL |
| `unlink` | Remove link |
| `linkTitle` | Link title |
| `linkTarget` | Link target |
| `anchor` | Anchor ID |
| `removeAnchor` | Remove anchor |

### Mã nguồn

Cần `code()` (ID plugin `code`). Nguồn sở hữu: [command mã nguồn](../../src/plugins/code/src/index.ts).

| ID | Nhãn |
| --- | --- |
| `inlineCode` | Inline code |
| `codeBlock` | Code block |
| `codeLanguage` | Code language |
| `codeIndent` | Indent code |
| `codeOutdent` | Outdent code |
| `codeExit` | Exit code block |

### Bảng

Cần `table()` (ID plugin `table`). Nguồn sở hữu: [command bảng](../../src/plugins/table/src/commands.ts).

| ID | Nhãn |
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

### Hình ảnh

Cần `image()` (ID plugin `image`). URL ảnh phải thỏa chính sách tài liệu của host. Nguồn sở hữu: [command hình ảnh](../../src/plugins/image/src/index.ts).

| ID | Nhãn |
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

Cần `media()` (ID plugin `media`). URL và nhà cung cấp embed phụ thuộc chính sách cùng cấu hình media của host. `insertEmbed` cần nhà cung cấp đã cấu hình; SDK chuẩn chưa có nhà cung cấp nào nên command này mặc định bị vô hiệu hóa. Nguồn sở hữu: [command media](../../src/plugins/media/src/index.ts).

| ID | Nhãn |
| --- | --- |
| `insertAudio` | Insert audio |
| `insertVideo` | Insert video |
| `insertEmbed` | Insert embed |

### Hỗ trợ soạn thảo

Cần `writing()` (ID plugin `writing`). Ba mục đầu là nút mở dialog do plugin sở hữu, không phải lệnh gọi trực tiếp command áp dụng nội bộ. Nguồn sở hữu: [UI Writing](../../src/plugins/writing/src/ui.ts) và [command](../../src/plugins/writing/src/index.ts).

| ID | Nhãn |
| --- | --- |
| `sourceEdit` | HTML source |
| `insertCharacter` | Special characters |
| `slashCommand` | Commands |
| `toggleAutoformat` | Automatic formatting |
| `toggleAutolink` | Automatic links |
| `toggleTextReplacement` | Automatic text replacement |

### Clipboard

Cần `clipboard()` (ID plugin `clipboard`). Nguồn sở hữu: [command clipboard](../../src/plugins/clipboard/src/index.ts).

| ID | Nhãn |
| --- | --- |
| `toggleMarkdownPaste` | Detect Markdown on paste |

### Ngôn ngữ và hướng nội dung

Cần `languageTools()` (ID plugin `language-tools`). Các control này áp dụng cho nội dung tài liệu; hướng toolbar là tùy chọn riêng của plugin. Nguồn sở hữu: [command ngôn ngữ](../../src/plugins/localization/src/index.ts).

| ID | Nhãn |
| --- | --- |
| `contentLanguage` | Document language |
| `contentDirection` | Document direction |
| `textLanguage` | Selected text language |
| `textDirection` | Selected text direction |

### Tìm kiếm

Cần `search()` (ID plugin `search`). Đây là nút mở dialog. Nguồn sở hữu: [UI Search](../../src/plugins/search/src/ui.ts).

| ID | Nhãn |
| --- | --- |
| `search` | Search |

### Mẫu tài liệu

Cần `templates()` (ID plugin `templates`). Nút mở dialog mẫu tài liệu và trường trộn. Chèn mẫu còn cần danh mục mẫu đã cấu hình; SDK chuẩn dùng danh mục rỗng. Nguồn sở hữu: [UI Templates](../../src/plugins/templates/src/ui.ts) và [cấu hình](../../src/plugins/templates/src/index.ts).

| ID | Nhãn |
| --- | --- |
| `templates` | Templates and fields |

### Công cụ tài liệu

Cần `documentTools()` (ID plugin `document`). Đây là các control do plugin sở hữu, gồm dialog tiêu đề và chú thích chân trang. Nguồn sở hữu: [UI Document](../../src/plugins/document/src/ui.ts) và [command](../../src/plugins/document/src/index.ts).

| ID | Nhãn |
| --- | --- |
| `documentTitle` | Document title |
| `insertTOC` | Insert table of contents |
| `updateTOC` | Update table of contents |
| `insertFootnote` | Insert footnote |
| `editFootnote` | Edit footnote |
| `removeFootnote` | Remove footnote |

### Bố cục trang

Cần `layout()` (ID plugin `layout`). `pageLayout` mở dialog bố cục và in; `insertPageBreak` là command. Nguồn sở hữu: [UI Layout](../../src/plugins/layout/src/ui.ts) và [command](../../src/plugins/layout/src/index.ts).

| ID | Nhãn |
| --- | --- |
| `pageLayout` | Page layout and print |
| `insertPageBreak` | Insert page break |

### Tài sản (tùy chọn)

Cần `assetManager(adapter)` (ID plugin `asset-manager`), do host thêm vào. SDK chuẩn không bật plugin này. Khả năng của adapter quyết định thao tác khả dụng; chèn ảnh còn cần plugin hình ảnh và URL ảnh được phép. Nguồn sở hữu: [UI Assets](../../src/plugins/asset-manager/src/ui.ts), [hợp đồng adapter](../../src/plugins/asset-manager/src/contract.ts) và [hướng dẫn tích hợp host](../integrations/host.md).

| ID | Nhãn |
| --- | --- |
| `assets` | Assets |

## 10. Panel tùy chọn chỉ nằm trong More tools

Các tích hợp host này giữ nguyên biểu mẫu trong More tools. Chúng không phải nút độc lập có thể xếp lên hàng, và bộ kiểm tra JSON từ chối ID panel của chúng.

| Panel | ID không được xếp lên hàng | Plugin host cần có |
| --- | --- | --- |
| Nhập tài liệu Office | `importOfficeContent` | `documentImport(adapter)`, ID plugin `document-import` |
| Chính tả và ngữ pháp | `proofing` | `proofing(adapter)`, ID plugin `proofing` |
| Mention | `insertMention` | `mentions(source)`, ID plugin `mentions` |

Ô chọn tệp/tìm kiếm, tiến độ, hủy thao tác và kết quả vẫn thuộc panel khi resize. Nút Cancel và nút kết quả/gợi ý không phải công cụ bố cục riêng. Bấm control trong panel không tự đóng More tools.

Xem hướng dẫn [nhập tài liệu](../integrations/documents.md), [dịch vụ ngôn ngữ](../integrations/language.md) và [mention](../integrations/mentions.md) để cấu hình adapter. Các plugin này là tùy chọn và không được bật chỉ bằng cách sửa JSON.

Hành động trong dialog như Apply, Cancel, Find next, Print hoặc Insert template cũng không thuộc danh mục hàng. Icon hay tên command dùng bên trong dialog không biến nó thành ID bố cục được hỗ trợ.
