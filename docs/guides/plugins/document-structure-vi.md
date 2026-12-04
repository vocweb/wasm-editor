# Cấu trúc tài liệu: tiêu đề, outline, mục lục và chú thích

[English](document-structure-en.md) | [Tiếng Việt](document-structure-vi.md)

[Hướng dẫn plugin](../readme-vi.md#plugin-guides) | [Tích hợp host](../integrations/integration-vi.md)

`documentTools()` (plugin ID `document`) bổ sung tiêu đề tài liệu, outline, mục lục và chú thích. `createEditor()` của SDK đăng ký plugin này mặc định; truyền `documentTools()` vào `plugins` sẽ thay instance mặc định bằng một instance mới. Plugin làm việc trên các node Schema của core, không giữ bản sao nội dung thứ hai và không gọi mạng. Command nằm trong [mã nguồn plugin](../../../src/plugins/document/src/index.ts), hộp thoại và outline nằm trong [UI tài liệu](../../../src/plugins/document/src/ui.ts).

```ts
import { createEditor } from '@wasm-editor/editor';

const result = await createEditor({
  element,
  html: '<h1>Chương một</h1><h2>Chi tiết</h2><p>Nội dung</p>',
});
if (!result.ok) throw new Error(result.error.code);
const editor = result.value;

const titled = editor.executeCommand('documentTitle', 'Tài liệu mẫu');
if (!titled.ok) throw new Error(titled.error.code);
const toc = editor.executeCommand('insertTOC');
if (!toc.ok) throw new Error(toc.error.code);

const html = editor.getHTML();
if (!html.ok) throw new Error(html.error.code);
```

Lưu `html.value.content` trong ứng dụng, và gọi `editor.destroy()` khi gỡ vùng gắn editor.

## Tiêu đề tài liệu

- `documentTitle(value)` đặt hoặc sửa `document_title`, luôn là con đầu tiên của root. Vai trò của node là `title`, không phải `block`, nên các lệnh heading thông thường không đổi nó. Nội dung là text và inline đã qua kiểm tra.
- HTML dùng `<h1 data-node-type="document_title">`; snapshot và state giữ nguyên node, thuộc tính và nội dung. `<h1>` thông thường vẫn là `heading1` và không bao giờ trở thành tiêu đề.

## Outline

- Outline là điều hướng nằm ngoài vùng nội dung, mỗi heading (kể cả tiêu đề) có một nút. Heading rỗng hiển thị là "Untitled heading".
- `navigateHeading(path)` chỉ di chuyển vùng chọn và vẫn hoạt động ở chế độ chỉ đọc. `path` là đường dẫn chỉ số con của heading nối bằng `/`, do [`headings()`](../../../src/plugins/document/src/model.ts) tạo ra. Hàm này là mã nguồn plugin, không phải export của gói.
- Outline được suy ra từ mô hình đã chốt. Plugin áp delta tài liệu tại chỗ và gom việc vẽ lại trong một animation frame thay vì đọc snapshot toàn văn ở mỗi phím gõ. Outline không nằm trong HTML hay snapshot và không tạo history.

## Mục lục

- `insertTOC` chèn một `table_of_contents` sau tiêu đề, hoặc ở đầu root nếu chưa có tiêu đề. Lệnh cần ít nhất một heading nội dung (`NO_HEADINGS`) và trả `TOC_EXISTS` khi đã có mục lục. Tiêu đề tài liệu không được liệt kê.
- `updateTOC` dựng lại mục và liên kết của mục lục hiện có (`NO_TOC` khi chưa có). Gõ vào heading không tự viết lại mục lục.
- HTML là `<nav>` chứa các danh sách có thứ tự lồng nhau, mỗi mục là đoạn văn có link tới heading. Cấp heading quyết định độ lồng; cấp bị bỏ qua không sinh mục giả.
- ID heading có sẵn được giữ nguyên. ID mới tránh mọi ID, tham chiếu và fragment link đang dùng, kể cả link trỏ tới anchor chưa tồn tại.
- Chèn và cập nhật đều chạy trong một transaction có Undo; link và ID được giữ qua HTML và snapshot. Mục lục là nội dung thật, còn outline chỉ là phần hiển thị.

## Chú thích

| Lệnh | Hành vi |
| --- | --- |
| `insertFootnote(value)` | Chèn tham chiếu tại vùng chọn và định nghĩa ở cuối root trong cùng một transaction. Đầu vào là văn bản thuần, không phải HTML. Không dùng được trong code, chú thích hoặc mục lục. |
| `editFootnote(value)` | Thay nội dung định nghĩa khi vùng chọn nằm trên tham chiếu hoặc trong định nghĩa. |
| `removeFootnote` | Xóa cả tham chiếu lẫn định nghĩa, rồi đánh số lại các cặp còn lại. |
| `deleteFootnoteBackward`, `deleteFootnoteForward` | Xử lý xóa qua `beforeinput` khi tham chiếu đang được chọn hoặc nằm sát caret, kể cả khi bị ngăn bởi text rỗng, để thao tác xóa chung không để lại cặp hỏng. |

- Tham chiếu là inline atom `footnote_ref`; định nghĩa là block `footnote_definition` chứa block và bảng. Cả hai bắt buộc có `id`, `reference` và `number`. Hai ID ổn định, khác nhau và trỏ vào nhau theo quan hệ một-một; hai phía có cùng `number`. Thao tác của plugin và clipboard đánh số các cặp theo thứ tự tham chiếu trong tài liệu.
- HTML của tham chiếu là `span[data-footnote-number]` chứa `sup > a[href="#definition-id"]`. Định nghĩa là `section` kết thúc bằng backlink về tham chiếu. Backlink là phần sinh khi xuất, không phải node trong mô hình.
- Core kiểm tra cả hai chiều khi nhập và khi chốt transaction. Xóa riêng một phía hoặc ghép với ID của node thường bị từ chối nguyên khối. Chế độ chỉ đọc và vùng được bảo vệ vẫn áp dụng.
- Clipboard làm việc từ mô hình đã chốt. Copy tham chiếu luôn mang theo định nghĩa đầy đủ; paste đổi ID và tham chiếu khi trùng rồi đánh số lại. Cut, paste thay thế và kéo thả giữ cặp hợp lệ trong một transaction. Copy riêng nội dung định nghĩa mà không có tham chiếu cho ra nội dung thường, nên không sinh định nghĩa mồ côi. Tiêu đề khi copy trở thành heading thông thường. Xem [fragment clipboard](../../../src/browser/src/input/clipboard-fragment.ts).
- Bản xem trước bố cục trang dùng lại phần render tham chiếu trong [view tài liệu](../../../src/plugins/document/src/view.ts).

<a id="shared-primitives"></a>

## Primitive dùng chung

- `page_break`: block atom `<hr data-node-type="page_break" style="break-after:page">`. `break_after` bắt buộc và chỉ nhận `page`. Node này khác `horizontal_rule` và không bao giờ được sinh từ việc đo viewport. Xem [bố cục trang và in](page-layout-and-printing-vi.md).
- `mention`: inline atom `<span data-mention-id="…" data-mention-label="…">@nhãn</span>`. `object_id` là identifier, `label` tối đa 4.096 byte; văn bản fallback được escape. Primitive không tải dữ liệu và không mở UI host; phần đó do [tích hợp mention](../integrations/integration-vi.md#mentions) cung cấp.

Khai báo node nằm trong [Schema của core](../../../src/core/src/schema.rs).

## Nơi tra cứu

- [Hợp đồng tài liệu của core](../../../src/core/tests/document_contract.rs): ghép cặp, ID và round-trip.
- [Kiểm thử plugin](../../../src/plugins/document/tests/structure.test.ts) và [kiểm thử trình duyệt](../../../src/plugins/document/tests/document.spec.ts): từ chối cặp và ID sai, Undo, cập nhật mục lục tường minh, đổi ID khi copy/paste và xóa qua `beforeinput`.

Phân trang, minimap, bản xem trước và in bằng trình duyệt thuộc plugin layout, không phải bộ xuất PDF.
