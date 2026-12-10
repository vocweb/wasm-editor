# Tài liệu kỹ thuật Wasm Editor

[English](readme-en.md) | [Tiếng Việt](readme-vi.md)

[Giới thiệu dự án](../../README-vi.md) | [Bắt đầu nhanh](quickstart-vi.md) | [Profile toolbar](profiles/profile-vi.md) | [Danh mục nút](#button-catalog)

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
export EDITOR_TARBALL="$EDITOR_REPO/src/tests/artifacts/package/wasm-editor-editor-0.3.0.tgz"
```

Giữ các biến này trong cùng terminal để chạy các lệnh tích hợp bên dưới.

- `src/wasm/pkg/` chứa tệp Wasm và binding được sinh tự động.
- `src/editor/dist/` chứa JavaScript, CSS, khai báo kiểu, Wasm và tệp giấy phép.
- `src/tests/artifacts/package/wasm-editor-editor-0.3.0.tgz` là gói để cài vào dự án khác.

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

Ví dụ sau dùng tệp ESM phía trình duyệt và bundler hỗ trợ tài nguyên Wasm/CSS URL. Mỗi wrapper sở hữu refs riêng; có thể nhân wrapper mà không tạo ID trùng:

```html
<section data-editor-example>
  <div data-editor></div>
  <button data-export type="button" disabled>Export HTML</button>
  <label>Exported HTML<textarea data-output rows="8" readonly></textarea></label>
</section>
```

Thêm mã sau vào tệp khởi chạy phía trình duyệt, sau khi các phần tử trên trang đã có:

```js
import { createEditor } from '@wasm-editor/editor';

async function mountExample(wrapper) {
  const element = wrapper.querySelector('[data-editor]');
  const button = wrapper.querySelector('[data-export]');
  const output = wrapper.querySelector('[data-output]');
  const controller = new AbortController();
  let editor;
  const exportHTML = () => {
    const exported = editor?.getHTML();
    if (exported?.ok) output.value = exported.value.content;
  };
  const cleanup = () => {
    controller.abort();
    button.removeEventListener('click', exportHTML);
    window.removeEventListener('pagehide', cleanup);
    editor?.destroy(); button.disabled = true;
  };
  window.addEventListener('pagehide', cleanup, { once: true });
  const result = await createEditor({
    element, html: '<p>Hello</p>', label: 'Document content', signal: controller.signal,
  });
  if (!result.ok) { cleanup(); throw new Error(result.error.code); }
  if (controller.signal.aborted) result.value.destroy();
  else { editor = result.value; button.disabled = false; button.addEventListener('click', exportHTML); }
  return cleanup;
}

const cleanups = await Promise.all([...document.querySelectorAll('[data-editor-example]')].map(mountExample));
```

`createEditor()` và `getHTML()` trả về `Result`; kiểm tra `ok` trước khi dùng `value`, đồng thời xem `diagnostics` để biết tổn thất chuyển đổi ngay cả khi thành công. Ví dụ đưa HTML vào textarea. Ứng dụng của bạn quyết định cách gửi hoặc lưu nội dung.

Mount phải kết nối document **trước** khi gọi factory và giữ kết nối trong khi await; div rời nhận `MOUNT_NOT_CONNECTED`. React/Vue dùng ref trong effect/onMounted. Abort trước khi tháo DOM, kể cả khi CSS/WASM đang chờ; destroy handle khi unmount. Xem [browser factory và vòng đời](../../src/browser/src/editor.ts).

### Chuyển từ 0.2 sang 0.3

- Bỏ import CSS UI global cũ. `./wasme-editor.css` thay export cũ; không có alias. Factory tự nạp UI/content/CSS plugin vào open root SDK và chỉ ready sau CSS; lỗi trả `CSS_LOAD_FAILED`, hủy trả `ABORTED`.
- `editor.element` vẫn là mount app, `editor.ui` là shell và `editor.surface` là vùng nội dung. Plugin append vào `editor.ui`, không mount hoặc body. CSS toàn document không là API tùy biến UI.
- Truyền `stylesheets: { ui: '/cdn/wasme-editor.css', content: '/cdn/wasme-style.css' }` để đổi CDN/CSP/base path. `editor.stylesheets` là URL readonly đã resolve; Print và Templates preview dùng cùng cấu hình. `Plugin.stylesheets` khai báo URL CSS tin cậy, được chờ trước setup; tự cleanup tài nguyên bổ sung.
- Đặt `theme: 'dark'` qua `data-wasme-theme`, chỉnh token `--wasme-*` tường minh trên `editor.ui`; không gắn class theme tùy ý lên mount. UI lấy baseline user-agent medium, không theo `html` rem của host; không khóa zoom/font preference.
- Mount có open root hiện hữu sẽ nhận host con SDK trong root đó, không replace node app; destroy giữ identity và thay đổi của app. Với closed root, truyền ref container nội bộ đang connected, không truyền host closed rồi dựa vào light DOM.
- Đặt `label` khác nhau cho năm editor, không dựa vào label `for` xuyên shadow. Tạo plugin có trạng thái mới trong từng lần gọi; WASM init dùng chung theo module, core/history/document/lifecycle riêng. Native focus/selection chỉ có một đích hiện hành; cập nhật A không được cướp focus B.
- ID semantic và fragment bài viết không đổi. Nút xuất của host dùng ref/wrapper riêng; SDK không tạo textarea và không ghi vào `textarea#output` của ứng dụng.

[Fixture năm instance qua tarball](../../src/editor/tests/fixtures/sdk-isolation.js) minh họa các refs và lifecycle; [hướng dẫn tích hợp](integrations/integration-vi.md) giải thích ranh giới CMS.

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

Với website tĩnh có sẵn, chép toàn bộ `src/editor/dist/` vào thư mục tài nguyên công khai. Tải `editor.js` bằng script module; SDK tự tải `wasme-editor.css` và `wasme-style.css` trong root, không thêm link CSS UI vào document. Giữ nguyên vị trí tương đối của CSS, `wasm/` và mọi JavaScript chunk, hoặc cấu hình URL CSS override. [Ví dụ HTML](../../src/examples/html/) có đường dẫn import trực tiếp.

Xem [vòng đời nhúng và triển khai](integrations/integration-vi.md#embedding) để hiểu ranh giới dữ liệu HTML/PHP, StrictMode React và cleanup Vue, CSP cùng các bước kiểm tra production.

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
- Factory tự tải `wasme-editor.css`, `wasme-style.css` và CSS plugin trong từng shadow root. Export CSS công khai chỉ dùng khi host cần quản lý URL/phân phối; không import global để UI hoạt động. CMS dùng cùng phiên bản `wasme-style.css`, không tải UI.
- Nút toolbar dùng SVG Font Awesome Free đóng gói cục bộ, có nhãn truy cập và tooltip khi rê chuột hoặc focus. More tools và popup của menu nhóm chỉ hiển thị icon trong một lưới gọn (tối đa sáu cột trong More tools, tối đa bốn cột trong nhóm, ít cột hơn khi viewport hẹp); mỗi nút vẫn giữ tên truy cập và hiển thị nhãn qua cùng tooltip khi rê chuột hoặc focus. Panel plugin tùy chọn trong More tools và nút hành động của dialog vẫn giữ chữ hiển thị. Không cần CDN hoặc webfont Font Awesome; giữ ghi nhận Fonticons và thông báo CC BY 4.0/MIT trong `dist/THIRD-PARTY-NOTICES.txt`. [Bước đóng gói](../../src/tools/build/packages.mjs) sở hữu các thông báo này.
- Để tùy chỉnh toolbar mặc định của SDK, sửa JSON trong mã nguồn rồi build lại theo [hướng dẫn profile](profiles/profile-vi.md). Mảng `toolbar` tường minh và `false` không dùng bố trí hàng JSON; browser factory trực tiếp không tải profile SDK.
- Ứng dụng chịu trách nhiệm gửi biểu mẫu, lưu trữ, xác thực và kiểm dữ liệu phía server. Không đưa secret dịch vụ vào mã chạy trên trình duyệt.
- Quản lý tài sản, nhập tài liệu, proofing và mention là plugin tùy chọn. Chỉ cấu hình adapter khi cần. Ứng dụng tích hợp kiểm dịch vụ thật; xem [hướng dẫn tích hợp host](integrations/integration-vi.md).
- `createContentView` từ `@wasm-editor/editor/view` vẫn là viewer có core/WASM. CMS chỉ đọc dùng entry nhẹ `@wasm-editor/editor/content`; xem [ranh giới publish/CMS](integrations/integration-vi.md#publishing-and-cms).
- Giữ tệp giấy phép, thông báo phụ thuộc và mã nguồn tương ứng MPL khi phân phối package. Dự án dùng [Apache-2.0](../../LICENSE).

<a id="sdk-configuration"></a>

## 8. Cấu hình SDK

### EditorOptions

Hợp đồng công khai là [`EditorOptions`](../../src/browser/src/api/types.ts). [SDK factory](../../src/editor/src/index.ts) ghép plugin chuẩn; [browser factory](../../src/browser/src/editor.ts) và [runtime](../../src/browser/src/api/runtime.ts) sở hữu khởi tạo và giá trị mặc định.

| Tùy chọn | Kiểu | Cách dùng và mặc định khi bỏ qua |
| --- | --- | --- |
| `element` | `HTMLElement` | Mount bắt buộc đã connected trước factory; giữ kết nối trong khi await. Node light DOM cũ được khôi phục khi destroy; open root app chỉ được append/remove host SDK, không thay node app. |
| `html` | `string` | HTML ban đầu, được core kiểm tra. Nếu bỏ qua thì bắt đầu từ HTML rỗng, trừ khi truyền `snapshot`. Không dùng cùng `snapshot`. |
| `snapshot` | `string` | Khôi phục snapshot đã xuất. Không dùng cùng `html`. |
| `schema` | `string` | JSON schema đầy đủ, không phải object cấu hình một phần. Nếu bỏ qua thì dùng schema mặc định của core. Sau đó runtime ghép node/mark của plugin. Xem `Schema` trong kiểu công khai. |
| `plugins` | `readonly Plugin[]` | SDK thay plugin chuẩn có cùng `id`, thêm plugin có ID mới. Bỏ qua giữ plugin chuẩn. Browser factory trực tiếp không ghép plugin chuẩn. |
| `toolbar` | `readonly string[]` hoặc `false` | Bỏ qua dùng profile đã build của SDK. Mảng tường minh là danh sách command có thứ tự; `false` ẩn toàn bộ toolbar. Xem quy tắc tương thích bên dưới và hướng dẫn profile. |
| `locale` | `Readonly<Record<string, string>>` | Ghi đè thông điệp UI. Giá trị host được ưu tiên hơn thông điệp plugin; khóa thiếu dùng nội dung dự phòng sẵn có. Không đặt ngôn ngữ tài liệu. |
| `theme` | `string` | Metadata `data-wasme-theme` trong UI/content; không là class trên mount. `dark` dùng palette có sẵn. |
| `stylesheets` | `{ readonly ui?: string; readonly content?: string }` | URL CSS tin cậy cho CDN/CSP/base path; mặc định từ asset module. Không lấy URL từ HTML bài viết. |
| `placeholder` | `string` | Gợi ý khi tài liệu rỗng, không nằm trong nội dung lưu. Dùng `locale.placeholder` nếu không truyền, sau đó là `Start writing…`. |
| `readOnly` | `boolean` | Giới hạn ghi ban đầu; mặc định `false`. Độc lập với việc hiện toolbar. |
| `label` | `string` | Nhãn truy cập của vùng soạn thảo. Dùng `locale.document` nếu không truyền, sau đó là `Document`. |
| `signal` | `AbortSignal` | Hủy khởi tạo hoặc destroy editor đã tạo khi vòng đời host kết thúc. Bỏ qua nghĩa là host tự quản lý cleanup. |
| `wasm` | `URL`, `Response`, `ArrayBuffer` hoặc `WebAssembly.Module` | Đầu vào Wasm tùy chỉnh. Bỏ qua dùng vị trí tài nguyên mặc định của binding sinh tự động. Module dùng chung khởi tạo, nên truyền đầu vào tùy chỉnh trước lần tải đầu. |

Truyền cả hai đầu vào nội dung trả `INVALID_OPTIONS`; signal đã hủy trả `ABORTED`; mount rời trả `MOUNT_NOT_CONNECTED`; mount đang dùng trả `ALREADY_MOUNTED`. Lỗi tải trả `WASM_LOAD_FAILED`/`CSS_LOAD_FAILED`. Ghép/đăng ký plugin có thể trả `INVALID_PLUGIN`. Kiểm `Result` trước dùng handle.

### Cấu hình plugin chuẩn

[`defaultPlugins`](../../src/editor/src/default-plugins.ts) bật các factory chuẩn bên dưới. Truyền factory đã cấu hình mới qua `plugins` để thay bản mặc định có cùng ID; không thêm bản sao với ID khác. [Bộ ghép](../../src/editor/src/compose-plugins.ts) từ chối ID trùng trong danh sách ghi đè. Bản thay thế sở hữu toàn bộ plugin, không gộp từng phần tùy chọn. Tạo instance plugin có trạng thái mới cho từng editor.

| Factory và ID plugin | Cấu hình công khai |
| --- | --- |
| [`formatting()`](../../src/plugins/formatting/src/index.ts), `formatting` | Không có tùy chọn factory. |
| [`lists()`](../../src/plugins/lists/src/index.ts), `lists` | Không có tùy chọn factory. |
| [`links()`](../../src/plugins/links/src/index.ts), `links` | Không có tùy chọn factory. |
| [`code()`](../../src/plugins/code/src/index.ts), `code` | Không có tùy chọn factory. |
| [`spoiler()`](../../src/plugins/spoiler/src/index.ts), `spoiler` | Không có tùy chọn factory. |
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

function mountConfiguredEditor(element, signal) {
  return createEditor({
    element,
    html: '<p>Hello</p>',
    label: 'Document content',
    placeholder: 'Write a document',
    readOnly: false,
    theme: 'dark',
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
| `documentImport(adapter)` | [`DocumentAdapter.convert(input, context)`](../../src/plugins/import/src/contract.ts) chuyển DOCX/DOTX thành `Result<ConvertedDocument>`; xem [nhập tài liệu](integrations/integration-vi.md#document-import). Converter host chịu trách nhiệm an toàn archive và URL ảnh bền vững. |
| `proofing(adapter)` | [`ProofingAdapter.check(input, context)`](../../src/plugins/proofing/src/contract.ts) trả `Result<ProofingReport>`; xem [dịch vụ ngôn ngữ](integrations/integration-vi.md#proofing). |
| `mentions(source)` | [`MentionSource.query(query, context)`](../../src/plugins/mentions/src/contract.ts) trả `Result<readonly Mention[]>` với ID ổn định và nhãn văn bản thuần; xem [mention](integrations/integration-vi.md#mentions). |

Callback adapter chạy bất đồng bộ và trả cấu trúc `Result` công khai. Context cung cấp hủy và tiến độ. [Hướng dẫn tích hợp host](integrations/integration-vi.md) giải thích vòng đời dịch vụ, trách nhiệm bảo mật và nghiệm thu dịch vụ thật. Các plugin này không thêm tài khoản, backend, xuất DOCX/PDF hoặc dịch vụ AI.

Với phần mở rộng tự tạo, [`Plugin`](../../src/browser/src/api/types.ts) có `id` bắt buộc và các trường tùy chọn `commands`, `nodes`, `marks`, `locale`, `highlightCode`, `clipboard`, `nodeViews`, `stylesheets`, `setup`. CSS URL được nạp trong root trước setup; append UI vào `editor.ui` và trả cleanup từ `setup`. Tên command không được trùng command plugin khác hoặc tên dành riêng `undo`, `redo`, `fullViewport`; node/mark không trùng schema. Xem [đăng ký browser](../../src/browser/src/editor.ts) và [ghép schema](../../src/browser/src/api/runtime.ts).

<a id="plugin-guides"></a>

### Hướng dẫn plugin

| Chủ đề | Hướng dẫn |
| --- | --- |
| Plugin tự tạo | [Viết plugin](plugins/plugin-authoring-vi.md) |
| Dịch vụ tài sản | [Quản lý tài sản](plugins/asset-manager-vi.md) |
| Sao chép, dán và kéo thả | [Clipboard](plugins/clipboard-vi.md) |
| Khối mã và tô cú pháp | [Mã và tô cú pháp](plugins/code-and-highlighting-vi.md) |
| Tiêu đề, outline, mục lục và chú thích | [Cấu trúc tài liệu](plugins/document-structure-vi.md) |
| Ngắt trang, xem trước và in | [Bố cục trang và in](plugins/page-layout-and-printing-vi.md) |
| Định dạng chữ và khối | [Định dạng](plugins/formatting-vi.md) |
| Ảnh và chú thích ảnh | [Hình ảnh](plugins/image-vi.md) |
| URL và điểm neo | [Liên kết](plugins/links-vi.md) |
| Danh sách số, dấu đầu dòng và tác vụ | [Danh sách](plugins/lists-vi.md) |
| Ngôn ngữ nội dung, hướng chữ và bản dịch UI | [Ngôn ngữ và bản dịch](plugins/localization-vi.md) |
| Audio, video và embed | [Media](plugins/media-vi.md) |
| Tìm và thay thế | [Tìm kiếm](plugins/search-vi.md) |
| Vùng nội dung gấp | [Spoiler](plugins/spoiler-vi.md) |
| Ô, header, span và clipboard bảng | [Bảng](plugins/table-vi.md) |
| Template và trường trộn | [Template](plugins/templates-vi.md) |
| Tự định dạng và công cụ viết | [Hỗ trợ soạn thảo](plugins/writing-vi.md) |

### JSON nguồn và toolbar lúc chạy

JSON nguồn là cấu hình lúc build: [`editor.json`](../../src/editor/config/editor.json) chọn một profile bố cục, điều khiển hàng/nhóm và bảng điều hướng sau khi build lại. Đây không phải trường `EditorOptions`, thao tác tải lúc chạy hay bộ chọn profile riêng cho từng instance. Xem [chọn profile, ví dụ, kiểm tra và build lại](profiles/profile-vi.md).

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

Cột Default profile cho biết vị trí của ID trong [`default.json`](../../src/editor/config/layout/default.json). `Hàng n` là nút trực tiếp trên hàng đó; `Hàng 2 > List group` và `Hàng 3 > Table group` là control nằm trong menu nhóm của hàng đó. `Không` chỉ có nghĩa ID không được xếp trong JSON mặc định: plugin vẫn có thể cung cấp control và control đó nằm trong More tools. Profile khác có thể xếp lại mọi ID; xem [menu nhóm](profiles/profile-vi.md#toolbar-menu-groups).

### Command của browser

Không cần plugin tính năng. Nguồn sở hữu: [browser editor](../../src/browser/src/editor.ts).

| ID | Nhãn | Default profile |
| --- | --- | --- |
| `undo` | Undo | Hàng 1 |
| `redo` | Redo | Hàng 1 |
| `fullViewport` | Expand editor | Hàng 3 |

### Định dạng

Cần `formatting()` (ID plugin `formatting`). Nguồn sở hữu: [command định dạng](../../src/plugins/formatting/src/index.ts).

| ID | Nhãn | Default profile |
| --- | --- | --- |
| `bold` | Bold | Hàng 1 |
| `italic` | Italic | Hàng 1 |
| `underline` | Underline | Hàng 1 |
| `strike` | Strikethrough | Hàng 1 |
| `superscript` | Superscript | Hàng 2 |
| `subscript` | Subscript | Hàng 2 |
| `font` | Font family | Hàng 1 |
| `fontSize` | Font size | Hàng 1 |
| `textColor` | Text color | Hàng 2 |
| `backgroundColor` | Background color | Hàng 2 |
| `highlight` | Highlight | Hàng 2 |
| `paragraph` | Paragraph | Hàng 1 |
| `heading1` | Heading 1 | Hàng 1 |
| `heading2` | Heading 2 | Hàng 1 |
| `heading3` | Heading 3 | Hàng 1 |
| `heading4` | Heading 4 | Không |
| `heading5` | Heading 5 | Không |
| `heading6` | Heading 6 | Không |
| `quote` | Block quote | Hàng 3 |
| `alignment` | Alignment | Hàng 2 |
| `indent` | Increase paragraph indent | Hàng 2 |
| `outdent` | Decrease paragraph indent | Hàng 2 |
| `lineHeight` | Line height | Hàng 2 |
| `namedStyle` | Named style | Không |
| `horizontalRule` | Horizontal rule | Hàng 3 |
| `clearFormat` | Clear text formatting | Hàng 1 |
| `copyFormat` | Copy text formatting | Không |
| `paintFormat` | Apply copied formatting once | Không |
| `paintFormatRepeat` | Apply formatting repeatedly | Không |
| `cancelFormatPaint` | Cancel format painter | Không |
| `upperCase` | Uppercase | Không |
| `lowerCase` | Lowercase | Không |
| `titleCase` | Title case | Không |

### Danh sách

Cần `lists()` (ID plugin `lists`). Nguồn sở hữu: [command danh sách](../../src/plugins/lists/src/index.ts).

| ID | Nhãn | Default profile |
| --- | --- | --- |
| `bulletList` | Bullet list | Hàng 2 |
| `orderedList` | Numbered list | Hàng 2 |
| `taskList` | Task list | Hàng 2 |
| `multilevelList` | Multilevel numbering | Hàng 2 > List group |
| `listStyle` | List style | Hàng 2 > List group |
| `listStart` | Starting number | Hàng 2 > List group |
| `listReversed` | Reverse numbering | Hàng 2 > List group |
| `listContinue` | Continue numbering | Hàng 2 > List group |
| `listRestart` | Restart numbering | Hàng 2 > List group |
| `toggleTask` | Toggle task | Hàng 2 > List group |
| `listIndent` | Indent list | Hàng 2 > List group |
| `listOutdent` | Outdent list | Hàng 2 > List group |

### Liên kết và anchor

Cần `links()` (ID plugin `links`). Nguồn sở hữu: [command liên kết](../../src/plugins/links/src/index.ts).

| ID | Nhãn | Default profile |
| --- | --- | --- |
| `link` | Link URL | Hàng 3 |
| `unlink` | Remove link | Không |
| `linkTitle` | Link title | Không |
| `linkTarget` | Link target | Không |
| `anchor` | Anchor ID | Không |
| `removeAnchor` | Remove anchor | Không |

### Mã nguồn

Cần `code()` (ID plugin `code`). Nguồn sở hữu: [command mã nguồn](../../src/plugins/code/src/index.ts).

| ID | Nhãn | Default profile |
| --- | --- | --- |
| `inlineCode` | Inline code | Hàng 2 |
| `codeBlock` | Code block | Hàng 3 |
| `codeLanguage` | Code language | Không |
| `codeIndent` | Indent code | Không |
| `codeOutdent` | Outdent code | Không |
| `codeExit` | Exit code block | Không |

### Spoiler

Cần `spoiler()` (ID plugin `spoiler`). Nguồn sở hữu: [command spoiler](../../src/plugins/spoiler/src/index.ts).

| ID | Nhãn | Default profile |
| --- | --- | --- |
| `insertSpoiler` | Insert spoiler | Hàng 3 |
| `spoilerTitle` | Spoiler title | Không |

### Bảng

Cần `table()` (ID plugin `table`). Nguồn sở hữu: [command bảng](../../src/plugins/table/src/commands.ts).

| ID | Nhãn | Default profile |
| --- | --- | --- |
| `insertTable` | Insert table | Hàng 3 |
| `addRowBefore` | Insert row before | Hàng 3 > Table group |
| `addRowAfter` | Insert row after | Hàng 3 > Table group |
| `addColumnBefore` | Insert column before | Hàng 3 > Table group |
| `addColumnAfter` | Insert column after | Hàng 3 > Table group |
| `deleteRow` | Delete rows | Hàng 3 > Table group |
| `deleteColumn` | Delete columns | Hàng 3 > Table group |
| `selectRow` | Select row | Hàng 3 > Table group |
| `selectColumn` | Select column | Hàng 3 > Table group |
| `selectTable` | Select table | Hàng 3 > Table group |
| `mergeCells` | Merge cells | Hàng 3 > Table group |
| `splitCells` | Split cells | Hàng 3 > Table group |
| `headerRow` | Toggle header row | Hàng 3 > Table group |
| `headerColumn` | Toggle header column | Hàng 3 > Table group |
| `headerScope` | Header scope | Hàng 3 > Table group |
| `tableCaption` | Table caption | Hàng 3 > Table group |
| `tableLayout` | Table semantics | Hàng 3 > Table group |
| `tableAlign` | Table alignment | Hàng 3 > Table group |
| `cellAlign` | Cell alignment | Hàng 3 > Table group |
| `cellVerticalAlign` | Cell vertical alignment | Hàng 3 > Table group |
| `tableWidth` | Table width | Hàng 3 > Table group |
| `tableHeight` | Table height | Hàng 3 > Table group |
| `cellWidth` | Cell width | Hàng 3 > Table group |
| `cellHeight` | Cell height | Hàng 3 > Table group |
| `columnWidth` | Column width | Hàng 3 > Table group |
| `tableBorderWidth` | Table border width | Hàng 3 > Table group |
| `cellBorderWidth` | Cell border width | Hàng 3 > Table group |
| `tableBorderStyle` | Table border style | Hàng 3 > Table group |
| `cellBorderStyle` | Cell border style | Hàng 3 > Table group |
| `tableBorderColor` | Table border color | Hàng 3 > Table group |
| `cellBorderColor` | Cell border color | Hàng 3 > Table group |
| `tableBackground` | Table background | Hàng 3 > Table group |
| `cellBackground` | Cell background | Hàng 3 > Table group |

### Hình ảnh

Cần `image()` (ID plugin `image`). URL ảnh phải thỏa chính sách tài liệu của host. Nguồn sở hữu: [command hình ảnh](../../src/plugins/image/src/index.ts).

| ID | Nhãn | Default profile |
| --- | --- | --- |
| `insertImage` | Insert image | Hàng 3 |
| `insertInlineImage` | Insert inline image | Không |
| `imageURL` | Image URL | Không |
| `imageAlt` | Alternative text | Không |
| `imageTitle` | Image title | Không |
| `imageLink` | Image link | Không |
| `imageLinkTarget` | Image link target | Không |
| `imageWidth` | Resize image | Không |
| `imageCaption` | Image caption | Không |
| `imageInline` | Make image inline | Không |
| `imageBlock` | Make image block | Không |
| `removeImage` | Remove image | Không |

### Media

Cần `media()` (ID plugin `media`). URL và nhà cung cấp embed phụ thuộc chính sách cùng cấu hình media của host. `insertEmbed` cần nhà cung cấp đã cấu hình; SDK chuẩn chưa có nhà cung cấp nào nên command này mặc định bị vô hiệu hóa. Nguồn sở hữu: [command media](../../src/plugins/media/src/index.ts).

| ID | Nhãn | Default profile |
| --- | --- | --- |
| `insertAudio` | Insert audio | Không |
| `insertVideo` | Insert video | Không |
| `insertEmbed` | Insert embed | Hàng 3 |

### Hỗ trợ soạn thảo

Cần `writing()` (ID plugin `writing`). Ba mục đầu là nút mở dialog do plugin sở hữu, không phải lệnh gọi trực tiếp command áp dụng nội bộ. Nguồn sở hữu: [UI Writing](../../src/plugins/writing/src/ui.ts) và [command](../../src/plugins/writing/src/index.ts).

| ID | Nhãn | Default profile |
| --- | --- | --- |
| `sourceEdit` | HTML source | Hàng 3 |
| `insertCharacter` | Special characters | Hàng 3 |
| `slashCommand` | Commands | Không |
| `toggleAutoformat` | Automatic formatting | Không |
| `toggleAutolink` | Automatic links | Không |
| `toggleTextReplacement` | Automatic text replacement | Không |

### Clipboard

Cần `clipboard()` (ID plugin `clipboard`). Nguồn sở hữu: [command clipboard](../../src/plugins/clipboard/src/index.ts).

| ID | Nhãn | Default profile |
| --- | --- | --- |
| `toggleMarkdownPaste` | Detect Markdown on paste | Không |

### Ngôn ngữ và hướng nội dung

Cần `languageTools()` (ID plugin `language-tools`). Các control này áp dụng cho nội dung tài liệu; hướng toolbar là tùy chọn riêng của plugin. Nguồn sở hữu: [command ngôn ngữ](../../src/plugins/localization/src/index.ts).

| ID | Nhãn | Default profile |
| --- | --- | --- |
| `contentLanguage` | Document language | Không |
| `contentDirection` | Document direction | Không |
| `textLanguage` | Selected text language | Không |
| `textDirection` | Selected text direction | Không |

### Tìm kiếm

Cần `search()` (ID plugin `search`). Đây là nút mở dialog. Nguồn sở hữu: [UI Search](../../src/plugins/search/src/ui.ts).

| ID | Nhãn | Default profile |
| --- | --- | --- |
| `search` | Search | Hàng 3 |

### Mẫu tài liệu

Cần `templates()` (ID plugin `templates`). Nút mở dialog mẫu tài liệu và trường trộn. Chèn mẫu còn cần danh mục mẫu đã cấu hình; SDK chuẩn dùng danh mục rỗng. Nguồn sở hữu: [UI Templates](../../src/plugins/templates/src/ui.ts) và [cấu hình](../../src/plugins/templates/src/index.ts).

| ID | Nhãn | Default profile |
| --- | --- | --- |
| `templates` | Templates and fields | Không |

### Công cụ tài liệu

Cần `documentTools()` (ID plugin `document`). Đây là các control do plugin sở hữu, gồm dialog tiêu đề và chú thích chân trang. Nguồn sở hữu: [UI Document](../../src/plugins/document/src/ui.ts) và [command](../../src/plugins/document/src/index.ts).

| ID | Nhãn | Default profile |
| --- | --- | --- |
| `documentTitle` | Document title | Không |
| `insertTOC` | Insert table of contents | Không |
| `updateTOC` | Update table of contents | Không |
| `insertFootnote` | Insert footnote | Không |
| `editFootnote` | Edit footnote | Không |
| `removeFootnote` | Remove footnote | Không |

### Bố cục trang

Cần `layout()` (ID plugin `layout`). `pageLayout` mở dialog bố cục và in; `insertPageBreak` là command. Nguồn sở hữu: [UI Layout](../../src/plugins/layout/src/ui.ts) và [command](../../src/plugins/layout/src/index.ts).

| ID | Nhãn | Default profile |
| --- | --- | --- |
| `pageLayout` | Page layout and print | Không |
| `insertPageBreak` | Insert page break | Không |

### Tài sản (tùy chọn)

Cần `assetManager(adapter)` (ID plugin `asset-manager`), do host thêm vào. SDK chuẩn không bật plugin này. Khả năng của adapter quyết định thao tác khả dụng; chèn ảnh còn cần plugin hình ảnh và URL ảnh được phép. Nguồn sở hữu: [UI Assets](../../src/plugins/asset-manager/src/ui.ts), [hợp đồng adapter](../../src/plugins/asset-manager/src/contract.ts) và [hướng dẫn tích hợp host](integrations/integration-vi.md).

| ID | Nhãn | Default profile |
| --- | --- | --- |
| `assets` | Assets | Không |

## 10. Panel tùy chọn chỉ nằm trong More tools

Các tích hợp host này giữ nguyên biểu mẫu trong More tools. Chúng không phải nút độc lập có thể xếp lên hàng, và bộ kiểm tra JSON từ chối ID panel của chúng.

| Panel | ID không được xếp lên hàng | Plugin host cần có |
| --- | --- | --- |
| Nhập tài liệu Office | `importOfficeContent` | `documentImport(adapter)`, ID plugin `document-import` |
| Chính tả và ngữ pháp | `proofing` | `proofing(adapter)`, ID plugin `proofing` |
| Mention | `insertMention` | `mentions(source)`, ID plugin `mentions` |

Ô chọn tệp/tìm kiếm, tiến độ, hủy thao tác và kết quả vẫn thuộc panel khi resize. Nút Cancel và nút kết quả/gợi ý không phải công cụ bố cục riêng. Bấm control trong panel không tự đóng More tools.

Xem [nhập tài liệu](integrations/integration-vi.md#document-import), [dịch vụ ngôn ngữ](integrations/integration-vi.md#proofing) và [mention](integrations/integration-vi.md#mentions) để cấu hình adapter. Các plugin này là tùy chọn và không được bật chỉ bằng cách sửa JSON.

Hành động trong dialog như Apply, Cancel, Find next, Print hoặc Insert template cũng không thuộc danh mục hàng. Icon hay tên command dùng bên trong dialog không biến nó thành ID bố cục được hỗ trợ.
