# Tích hợp dịch vụ host

Các plugin phase 10 là tùy chọn, không được gắn vào editor mặc định. Chỉ tạo plugin khi host đã cấu hình callback thật. Việc tạo plugin và `setup(editor)` không gọi dịch vụ. Mỗi instance chỉ gắn vào một editor; hủy editor cũng hủy plugin.

| Capability | Factory | Consumer nhận callback cấu hình từ host |
| --- | --- | --- |
| DOCX/DOTX | `documentImport(adapter)` | `src/examples/host-integration/src/documents.ts` |
| Chính tả/ngữ pháp không AI | `proofing(adapter)` | `src/examples/host-integration/src/language.ts` |
| Nguồn đối tượng mention | `mentions(source)` | `src/examples/host-integration/src/mentions.ts` |

Các consumer gọi `createEditor` với callback được bên sử dụng truyền vào và trả `{editor, importer}`, `{editor, checker}` hoặc `{editor, picker}` trong `Result`. Chúng không cung cấp endpoint, backend, thông tin xác thực hay dữ liệu giả. Host tự thực hiện xác thực và vận chuyển trong callback; không nhúng secret vào bundle, URL tài sản, snapshot, diagnostics hoặc log phía client.

## Hợp đồng chung

Callback trả `Promise<Result<T>>` với `diagnostics: {code, message}[]`; lỗi có `{code, message}`. Lỗi đồng bộ/rejection được đổi thành mã lỗi plugin, không phát tán exception gốc. Host chịu trách nhiệm làm sạch thông báo và diagnostics trước khi trả. Kết quả sai cấu trúc bị từ chối.

Mỗi lời gọi hỗ trợ `signal` và `onProgress`. Context callback chứa `signal` và `progress`. `loaded`/`total` phải hữu hạn, không âm và `total >= loaded`. Lỗi callback progress chấm dứt tác vụ. `cancel()` và `destroy()` chốt promise ngay cả khi host bỏ qua abort; phản hồi/progress muộn bị bỏ qua. Lời gọi mới thay thế lời gọi cũ cùng plugin. Hủy không thể hoàn tác tác vụ ngoài editor đã được host thực hiện; host cần tự quản lý tài sản tạm.

Plugin ghi nhận cả thế hệ `documentChange` và wire revision từ `getSelection()`, không dùng revision trong snapshot cũ. Thay tài liệu hoặc thay revision khiến kết quả không còn được áp dụng. Việc sửa nội dung cuối cùng vẫn đi qua core với kiểm read-only, vùng bảo vệ và Undo.

## UI và vòng đời

Plugin được cấu hình mới tạo UI trong toolbar. Nhập Office có bộ chọn tệp, tiến độ, nhập và hủy. Proofing có ngôn ngữ, nút kiểm chủ động, tiến độ và danh sách sửa để người dùng chọn. Mentions có tìm kiếm chủ động, tiến độ, kết quả chọn và hủy. Không có auto-upload, kiểm nền, tài khoản hay thông báo mention. Cleanup gỡ UI, listener và hủy công việc.

## Native core

`src/core/examples/host.rs` minh họa `import_html`, `State`, `History.apply(Transaction)`, `export_html`, `export_snapshot` và Undo với đầu vào hữu hạn. Không có DOM hoặc HTTP server. Lệnh kiểm riêng: `cargo run --locked -p wasm-editor-core --example host`.

## Bằng chứng và giới hạn nghiệm thu

Các test dưới `src/plugins/{import,proofing,mentions}/tests` dùng callback và dữ liệu **tổng hợp**, chỉ kiểm ranh giới và luồng UI. Không phải bằng chứng converter hoặc dịch vụ host thật, không chứng minh khả năng chặn macro, XML entity hoặc bom giải nén. Browser tests chung nằm trong `src/plugins/import/tests/ui.spec.ts` với config cùng thư mục.

Theo spec §10.6, repo nghiệm thu **hợp đồng adapter và UI của thư viện**. Dự án CMS/form tích hợp chịu trách nhiệm kiểm converter, kho tài sản, dịch vụ ngôn ngữ và nguồn đối tượng thật, gồm macro/XML entity/trần giải nén, quyền truy cập và chất lượng kết quả. Các gate S37/S45/S47/S50/B08 kiểm hành vi thư viện, không chứng nhận nhà cung cấp. Callback/fixture cô lập phải vẫn kiểm text/ID/diagnostics/Undo, hủy/stale/lỗi và lọc đầu ra; không chấp nhận chỉ status 200 hoặc thành công giả.

Không có DOCX/PDF export, AI hay cộng tác trong các plugin này. Xem [nhập tài liệu](documents.md), [ngôn ngữ](language.md) và [mentions](mentions.md).

## Xuất bản và CMS

`getHTML()`/`exportContent('html')` vẫn là interchange đồng bộ. Dùng `await editor.getPublishedHTML()` để lấy HTML trình bày và `revision` tại thời điểm gọi. [Façade](../../src/browser/src/editor.ts) chụp model/schema/theme/capability trước khi chờ highlight, rồi kiểm normalizer và semantic/quota bằng core tạm. `BUSY` khi IME/native pending; destroy trả `DESTROYED`; lỗi highlight hoặc thiếu hook tĩnh của NodeView không được coi là publish thành công. Plugin JavaScript vẫn là mã host tin cậy, không được sandbox bởi normalizer.

DB chỉ lưu fragment canonical, gồm root semantic `.wasme-content` và metadata để sửa lại. Không lưu host/article/DSD, stylesheet hoặc trạng thái player. Request và DB vẫn không tin cậy: backend dùng [publication::normalize](../../src/core/src/publication.rs) hoặc `CoreHandle.normalizePublishedHTML` với schema, base URL và policy do server sở hữu, rồi lưu/serve **chuỗi được trả về**, không chuỗi đầu vào sau kiểm boolean. Backend thật, xác thực và storage thuộc ứng dụng host. [Server fixture](../../src/editor/tests/content-server.mjs) minh họa kiểm cả lúc nhận và đọc lại; đường `api/raw` chỉ dành cho test sửa DB, không phải endpoint production.

```js
const published = await editor.getPublishedHTML();
if (!published.ok) throw new Error(published.error.code);
await saveToHost({ html: published.value.content, revision: published.value.revision });
```

Backend phải tự xác minh `revision` theo quy tắc lưu của ứng dụng, không nhận quyền nguồn từ request. Publication giữ diagnostics gốc; `PUBLISH_PRESENTATION_REMOVED` chỉ phân loại bỏ decoration sau khi semantic records khớp, không che `HTML_ATTRIBUTE_REMOVED`, `HTML_CONTROL_REMOVED` hoặc tổn thất thật.

Server tạo vỏ sau khi đã normalize:

```html
<div class="wasme-host">
  <template shadowrootmode="open">
    <link rel="stylesheet" href="/sdk/wasme-style.css">
    <article aria-label="Bài viết">
      <div class="wasme-content" data-node-type="doc"><p data-node-type="paragraph">Nội dung canonical</p></div>
    </article>
  </template>
</div>
```

Root `.wasme-content` đã nằm trong fragment, không đặt thêm trên article/host. Nội dung đặt trực tiếp trong shadow tree, không dùng slot/part. [CSS chung](../../src/browser/src/ui/wasme-style.css) khởi tạo baseline 16px/1.65 và biến `--wasme-*`, không kế thừa biến UI `--we-*` hoặc giá trị host. Palette mặc định và `data-wasme-theme="dark"` nằm trong cùng stylesheet. Muốn thêm theme, phân phối rule root tương ứng cho cả editor/CMS, không trông chờ CSS light DOM xuyên vào shadow tree.

DSD cần được parser server-page xử lý; gán DSD bằng `innerHTML` thông thường không tương đương. Với nội dung động, parse inert từ **output server đã normalize** rồi chuyển fragment cho adapter. Adapter không là sanitizer:

```js
import { mountContent, enhanceContentLinks, enhanceContentMedia } from '@wasm-editor/editor/content';

const template = document.createElement('template');
template.innerHTML = canonicalHTMLFromTrustedBoundary;
const mounted = mountContent({ element, content: template.content, stylesheetUrl: '/sdk/wasme-style.css', label: 'Bài viết' });
const ready = await mounted.ready;
if (!ready.ok) {
  mounted.destroy();
  throw new Error(ready.error.code);
}
const links = enhanceContentLinks(mounted.host.shadowRoot);
const media = enhanceContentMedia(mounted.host.shadowRoot, { baseURL: trustedBaseURL, allowedOrigins: trustedMediaOrigins });
function cleanup() { media(); links(); mounted.destroy(); }
```

`content` chuyển quyền sở hữu; destroy idempotent chỉ gỡ host của lần mount đó. `ready` báo `CSS_LOAD_FAILED` khi CSS lỗi, `DESTROYED` nếu hủy khi chờ, không reject bị bỏ quên. Print preview cũng chờ CSS/font/ảnh trước khi đo và bật Print. Stylesheet không tải được thì không có bảo đảm định dạng hoặc zero-FOUC.

URL tương đối cần `policy.base_url` tường minh, nếu thiếu trả `PUBLISH_BASE_URL_REQUIRED`; không dùng URL admin/CMS để đoán. `href="#..."` giữ cục bộ. Link controller chỉ tìm target trong shadow root của bài, không đổi hash/router CMS. Media giữ card/link nguồn, không tự tạo player có `src`; controller chỉ kết nối sau consent với policy/provider host cấu hình.

CMS browser chỉ cần `./content`, không import root barrel, `./view`, WASM hoặc `wasm-unsafe-eval`. Server/publisher vẫn dùng core validation. Inline style semantic cần CSP cho phép style attributes đã kiểm, cùng quyền tải CSS/font/tài sản đúng nguồn; Shadow DOM không là sanitizer hay cách vượt CSP. Nếu CMS cấm style attributes hoặc không hỗ trợ DSD/Shadow DOM, phải chốt lại tích hợp, không tự nới CSP hoặc bỏ semantic.

Khi tắt JavaScript, DSD với CSS tải thành công vẫn đọc được văn bản, định dạng và link nguồn media; không bảo đảm player hoặc nhảy footnote nội bộ. Host bị ẩn/zoom/filter bên ngoài không nằm trong bảo đảm cách ly. Fixture không chứng nhận CSP, backend sanitizer, font hoặc browser/version của CMS production; phải xác minh các điều kiện đó trước deployment.
