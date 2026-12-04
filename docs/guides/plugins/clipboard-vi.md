# Clipboard, dán và kéo thả

[English](clipboard-en.md) | [Tiếng Việt](clipboard-vi.md)

[Hướng dẫn plugin](../readme-vi.md#plugin-guides)

Tầng trình duyệt của editor xử lý Copy, Cut, dán HTML hoặc văn bản thuần và kéo thả trong mọi instance. Plugin [`clipboard()`](../../../src/plugins/clipboard/src/index.ts), ID plugin `clipboard`, bổ sung nhận diện Markdown khi dán văn bản thuần và các lệnh dán tường minh. `createEditor` của `@wasm-editor/editor` đã có plugin này trong nhóm plugin chuẩn với `markdownPaste: true`. Plugin chỉ dùng dữ liệu của sự kiện dán hoặc giá trị truyền cho lệnh. Plugin không xin quyền clipboard, không tự đọc clipboard hệ thống, không gọi mạng và không phụ thuộc dịch vụ host.

## Cấu hình

Truyền factory đã cấu hình trong `plugins` để thay plugin chuẩn cùng ID:

```js
import { createEditor, clipboard } from '@wasm-editor/editor';

const created = await createEditor({
  element,
  plugins: [clipboard({ markdownPaste: false })],
});
if (!created.ok) throw new Error(created.error.code);
const editor = created.value;

const pasted = editor.executeCommand('pasteMarkdown', '## Agenda\n\n- First item');
if (!pasted.ok) console.error(pasted.error.code);
```

`markdownPaste: false` chỉ tắt nhận diện tự động. Copy, Cut, dán HTML và lệnh `pasteMarkdown` vẫn hoạt động. Gọi `editor.destroy()` khi host gỡ editor.

| Lệnh | Giá trị | Hành vi |
| --- | --- | --- |
| `pastePlainText` | Văn bản | Chèn văn bản như khi gõ, không phân tích HTML hoặc Markdown. Thiếu giá trị thì trả `CLIPBOARD_TEXT_REQUIRED`. |
| `pasteMarkdown` | Markdown | Nhập văn bản qua parser Markdown của core và Schema tài liệu. Thiếu giá trị thì trả `CLIPBOARD_TEXT_REQUIRED`. |
| `toggleMarkdownPaste` | Không có | Bật hoặc tắt nhận diện cho instance plugin này. Lệnh không đổi tài liệu hay lịch sử Undo và vẫn dùng được ở chế độ chỉ đọc. |

`getCommandState('toggleMarkdownPaste')` trả `Result`; khi `ok`, `value.active` cho biết nhận diện đang bật hay không.

## Thứ tự xử lý khi dán

1. `Mod+Shift+V` luôn dán văn bản thuần. Trong code block, mọi lần dán đều giữ nguyên chữ dưới dạng văn bản thuần.
2. HTML có cấu trúc thật, như đoạn văn, danh sách, bảng, chữ nhấn mạnh, liên kết hoặc ảnh, đi qua parser HTML dùng chung của core. Nếu sau khi lọc không còn nội dung và clipboard có văn bản thuần, editor dùng văn bản thuần.
3. Vùng chọn ô, bảng HTML được dán, hoặc văn bản có tab hay xuống dòng được dán tại caret trong bảng sẽ chuyển cho plugin bảng. Quy tắc kích thước, ô gộp và quota của bảng được áp dụng; xem [clipboard của bảng](table-vi.md#clipboard).
4. Văn bản thuần còn lại chỉ thành Markdown khi nhận diện đang bật và văn bản có cú pháp rõ ràng: heading ATX, code fence, blockquote, dấu danh sách (`-`, `+`, `*`, `1.`, `1)`), hoặc `**strong**`, `__strong__`, `[label](url)`, `![alt](url)`, `` `code` `` trong dòng. Văn bản có tab không bao giờ bị coi là Markdown nên dữ liệu bảng tính không bị đọc sai, còn văn xuôi thông thường vẫn là văn bản thuần.

Ở chế độ chỉ đọc, dán không làm gì. Mỗi lần dán là một bước Undo. Định dạng ngoài Schema không được giữ: parser dùng chung lọc style không hỗ trợ hoặc báo chẩn đoán. Fixture [văn phòng](../../../src/plugins/clipboard/tests/fixtures/office.html) và [bảng tính](../../../src/plugins/clipboard/tests/fixtures/spreadsheet.html) cho thấy chữ có style, căn đoạn và bảng mà kiểm thử bao phủ.

## Copy và Cut

Copy dựng fragment từ mô hình tài liệu đã chốt, không lấy từ DOM đang hiển thị, và core serialize fragment thành `text/html` kèm `text/plain`. Fragment giữ mark, đối tượng inline, danh sách và cấu trúc bảng cần thiết. Nội dung ngoài vùng chọn, UI của node view, nút chỉnh sửa và thuộc tính nội bộ không bao giờ được xuất. Sao chép tham chiếu chú thích cuối trang cũng sao chép phần định nghĩa của nó.

`lang` và `dir` kế thừa từ tài liệu nguồn được ghi xuống các khối cấp đầu của fragment khi Schema hỗ trợ các thuộc tính đó; thuộc tính tường minh trên khối được giữ nguyên. Fragment không mang thuộc tính gốc để ghi đè ngôn ngữ hoặc hướng của tài liệu đích. Nếu khối không chứa được giá trị kế thừa, editor báo chẩn đoán `CLIPBOARD_METADATA_DROPPED` qua `editor.on('diagnostics', ...)`.

Ảnh block được chọn sẽ được sao chép, cắt hoặc thay thế cùng chú thích, nên không còn lại figure chỉ có chú thích. Nếu chỉ chọn chữ trong chú thích, phần sao chép là một đoạn văn độc lập.

Cut chỉ xóa vùng chọn sau khi đã ghi HTML và văn bản thuần vào sự kiện clipboard. Nếu ghi thất bại, ví dụ với `CLIPBOARD_UNAVAILABLE` hoặc `CLIPBOARD_FAILED`, nội dung nguồn vẫn còn. Ở chế độ chỉ đọc, Cut chỉ sao chép, không xóa.

Khi fragment được dán hoặc thả có ID trùng với ID đã có trong tài liệu, editor đổi tên các ID trùng và cập nhật tham chiếu bên trong fragment. Liên kết sẵn có trong tài liệu giữ nguyên đích.

## Kéo thả

Kéo vùng chọn trong cùng một editor mặc định là di chuyển; giữ Ctrl hoặc Alt để sao chép. Vị trí thả được tính từ tọa độ con trỏ vào mô hình tài liệu. Khi di chuyển, editor ánh xạ vị trí sau khi xóa nguồn và chốt mọi thay đổi trong một giao dịch, nên một lần Undo khôi phục lại.

Editor từ chối lần thả và giữ nguồn khi điểm thả không hợp lệ (`INVALID_DROP_TARGET`), tài liệu đã đổi từ lúc bắt đầu kéo (`STALE_DRAG`), hoặc điểm thả nằm trong vùng đang kéo. Core kiểm tra vùng được bảo vệ và Schema một cách nguyên tử khi chốt. Nội dung kéo từ bên ngoài đi qua cùng parser HTML, hoặc được chèn thành đoạn văn đã escape khi chỉ có văn bản thuần; nếu không có cả hai, lần thả trả `UNSUPPORTED_DROP`. Kết thúc kéo hoặc hủy editor không bao giờ xóa nguồn. Editor chỉ đọc không nhận thả.

## Bằng chứng hành vi

- [Kiểm thử unit](../../../src/plugins/clipboard/tests/commands.test.ts) chạy với core Rust thật: fragment vùng chọn có mark, đối tượng inline, danh sách và bảng; Cut; di chuyển và sao chép có ánh xạ; điểm thả không hợp lệ; vùng được bảo vệ; và nút bật tắt Markdown.
- [Kiểm thử trình duyệt](../../../src/tests/e2e/clipboard.spec.ts) bao phủ sự kiện clipboard, lỗi ghi trước Cut, style văn phòng, dán văn bản thuần, Markdown, kéo thả, chế độ chỉ đọc và Undo.

Các kiểm thử này không chứng minh mọi định dạng từ ứng dụng văn phòng đều được giữ ngoài phạm vi Schema.
