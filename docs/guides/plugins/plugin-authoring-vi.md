# Viết plugin bằng API công khai

[English](plugin-authoring-en.md) | [Tiếng Việt](plugin-authoring-vi.md)

[Hướng dẫn plugin](../readme-vi.md#plugin-guides) | [Tích hợp host](../integrations/integration-vi.md)

Ví dụ chạy được nằm trong [`src/examples/plugin/`](../../../src/examples/plugin/guide-plugin.mts). Ví dụ chỉ import `@wasm-editor/editor` và không dùng module nội bộ nào của browser hay core. Kiểu [`Plugin`](../../../src/browser/src/api/types.ts) là hợp đồng chính thức; hướng dẫn này giải thích các quyết định xung quanh hợp đồng đó.

Plugin chạy với quyền JavaScript của trang host. Editor không cô lập mã plugin, vì vậy chỉ nạp plugin mà ứng dụng của bạn tin cậy. Core kiểm tra mọi thay đổi do command đề xuất theo schema và trạng thái editor trước khi áp dụng.

## Khai báo và đăng ký

[`guidePlugin()`](../../../src/examples/plugin/guide-plugin.mts) trả về một `Plugin` có ID riêng (`guide-emphasis`), Mark `guide_emphasis` và command `guideEmphasis`. Mark này ánh xạ tới thẻ HTML cố định `strong`; nó không thêm parser và không nhận HTML tùy ý.

Khi editor khởi động, bước [ghép schema](../../../src/browser/src/api/runtime.ts) gộp node và Mark của plugin vào schema một lần, rồi thêm mỗi Mark mới vào danh sách Mark được phép của mọi node văn bản. Schema không đổi khi editor đang chạy. Tên node hoặc Mark đã tồn tại bị từ chối bằng `INVALID_PLUGIN` thay vì bị ghi đè.

Host đăng ký plugin khi tạo editor:

```js
import { createEditor } from '@wasm-editor/editor';
import { guidePlugin } from './guide-plugin.mts';

const result = await createEditor({
  element,
  html: '<p>Public plugin text</p>',
  plugins: [guidePlugin()],
  toolbar: ['guideEmphasis', 'undo'],
  label: 'Plugin document',
});
if (!result.ok) throw new Error(result.error.code);
const editor = result.value;
```

Gọi `editor.destroy()` khi trang hoặc component bị gỡ. Tạo instance plugin mới cho mỗi editor nếu plugin giữ trạng thái riêng. Trong [`createEditor`](../../../src/editor/src/index.ts), plugin có ID trùng với một plugin chuẩn sẽ thay thế plugin chuẩn đó; đây là cách cấu hình lại `media`, `image` và các plugin khác. Hai plugin cùng ID trong `plugins` sẽ thất bại với `INVALID_PLUGIN`. Tên command không được trùng command của plugin khác hoặc các tên dành riêng `undo`, `redo` và `fullViewport`; xem [Cấu hình SDK](../readme-vi.md#sdk-configuration).

## Command

Command nhận [`CommandContext`](../../../src/browser/src/api/types.ts) chỉ đọc và trả về `Result<CommandOperation>`. Ví dụ đọc node tại đầu mút `head` của vùng chọn bằng `nodeAt`, giữ các Mark khác của node và trả về một Step `setMarks`. Ví dụ trả `TEXT_REQUIRED` khi vùng chọn không phải vùng chọn văn bản hoặc `head` không nằm trên một Text leaf. Ví dụ định dạng toàn bộ Text leaf tại `head`; nó không áp Mark cho riêng một phần của range.

Core chịu trách nhiệm kiểm tra vùng được bảo vệ, chế độ chỉ đọc, quota và Undo cho thao tác mà command trả về. Command mô tả thay đổi bằng Step; không sửa DOM hoặc snapshot để giả lập Model.

Command cần giá trị thì khai báo `input`. `input.type: 'color'` hiển thị bộ chọn màu có swatch, tên và mã hex; `input.options` vẫn là danh sách chuỗi và lời gọi vẫn là `execute(context, value)`. Ví dụ: `input: { label: 'Brand color', type: 'color', options: ['#000000', '#ff0000'] }`. Không có `type` thì dùng input hoặc select thông thường. Danh sách trên UI không thay cho bước kiểm tra: command và miền CSS của Model vẫn phải chấp nhận giá trị được chọn.

## Node và node view

Node mới được khai báo trong `nodes` với ánh xạ HTML cố định tương tự. `nodeViews` chỉ dùng để hiển thị và chỉ được chấp nhận cho node atom; [renderer](../../../src/browser/src/view/renderer.ts) từ chối node view cho node không phải atom hoặc node view trùng bằng `INVALID_PLUGIN`. Node có node view còn cần một mục `staticNodeViews` từ chính plugin đó thì tài liệu mới xuất bản được; nếu thiếu, bước [xuất bản](../../../src/browser/src/content/publication.ts) thất bại với `PUBLISH_UNSUPPORTED_NODE_VIEW`. Không bao giờ chèn HTML chưa kiểm tra vào DOM. Dịch vụ mạng thuộc về plugin opt-in có hợp đồng host, chẳng hạn [plugin quản lý tài sản](asset-manager-vi.md).

## Chạy ví dụ

1. Build và đóng gói editor theo [Build và đóng gói](../readme-vi.md#2-build-và-đóng-gói), rồi cài tarball vào một host Vite có sẵn.
2. Sao chép ba file trong [`src/examples/plugin/`](../../../src/examples/plugin/index.html) vào thư mục gốc của host và dùng `index.html` làm entry. Không dùng alias workspace.
3. Mở trang và bấm `Emphasize current text`. Core thêm Mark và renderer hiển thị chữ đậm.
4. Bấm `Round-trip HTML`. [Script của host](../../../src/examples/plugin/main.mjs) xuất HTML rồi nạp lại qua parser và core; Mark được giữ nhờ ánh xạ HTML cố định. Ô output hiển thị HTML đã xuất.
5. Bấm `Destroy example`. Host hủy editor và gỡ các listener. `pagehide` chạy cùng bước cleanup đó. Ví dụ không có autosave hay backend.

[`src/editor/tests/package.spec.ts`](../../../src/editor/tests/package.spec.ts) chạy các bước này với gói đã đóng gói trên trình duyệt thật. Đây là ví dụ extension tối thiểu, không phải plugin framework và không phải cách chạy mã không tin cậy.
