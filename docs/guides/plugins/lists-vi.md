# Danh sách và việc cần làm

[English](lists-en.md) | [Tiếng Việt](lists-vi.md)

[Hướng dẫn plugin](../readme-vi.md#plugin-guides)

Plugin [`lists()`](../../../src/plugins/lists/src/index.ts), ID plugin `lists`, cung cấp danh sách dấu chấm, danh sách số, danh sách việc cần làm và danh sách nhiều cấp. Đây là plugin chuẩn của SDK và không có tùy chọn factory; SDK tạo registry lệnh mới cho mỗi editor. Mọi thay đổi nội dung là tập bước sửa được core Rust kiểm tra. Plugin không bao giờ sửa DOM thay cho mô hình tài liệu.

```js
const list = editor.executeCommand('orderedList');
if (!list.ok) console.error(list.error.code);

const start = editor.executeCommand('listStart', '5');
if (!start.ok) console.error(start.error.code);
```

## Lệnh

| Lệnh | Hành vi |
| --- | --- |
| `bulletList`, `orderedList`, `taskList`, `multilevelList` | Tạo danh sách hoặc đổi loại danh sách, giữ các khối và mark trong từng mục. Danh sách việc cần làm là danh sách dấu chấm có trạng thái đánh dấu ở mỗi mục; danh sách nhiều cấp là danh sách số có đánh số phân cấp. |
| `listStyle` | Danh sách dấu chấm: `disc`, `circle`, `square`. Danh sách số: `decimal`, `lower-alpha`, `upper-alpha`, `lower-roman`, `upper-roman`. |
| `listStart` | Số nguyên từ 1 đến 1000000 trên danh sách số. Giá trị khác trả `INVALID_ATTRIBUTE`. |
| `listReversed` | Bật hoặc tắt đánh số đảo ngược trên danh sách số. |
| `listContinue`, `listRestart` | Tiếp tục đánh số của danh sách trước đó cùng cha, hoặc bắt đầu lại từ 1. |
| `toggleTask` | Đảo trạng thái các mục việc cần làm được chọn. Khi có mục đã đánh dấu và mục chưa đánh dấu, tất cả chuyển thành đã đánh dấu. Chỉ bật khi mọi mục được chọn đều là việc cần làm. |
| `listIndent`, `listOutdent` | Lồng mục sâu thêm một cấp hoặc đưa ra ngoài một cấp. Tab và Shift+Tab, ngoài code block. |
| `listEnter` | Enter: thay vùng chọn rồi tách mục. Ở mục rỗng, đưa mục ra ngoài một cấp. |
| `listBackspace` | Backspace ở đầu mục đầu tiên đưa mục đó ra ngoài một cấp. |

Enter giữ các khối trước và sau caret, và mục việc cần làm mới luôn chưa được đánh dấu. Shift+Enter chèn ngắt dòng. Trong code block nằm trong danh sách, Enter, Tab và Shift+Tab của [plugin mã](code-and-highlighting-vi.md#phím-sửa-mã) được ưu tiên. Thụt lề không bao giờ âm, và mục đầu tiên không thể lồng vào vì chưa có mục đứng trước.

Lệnh cấu trúc chỉ thay dải mục cùng cấp hoặc cây danh sách liên quan, giữ chiều vùng chọn và không chạm vào nội dung ngoài vùng chọn. Mỗi lệnh là một bước Undo. Khi gỡ một wrapper có ID, ID được giữ trên khối còn lại, hoặc trên wrapper trích dẫn khi cần, để không tạo ID trùng.

## Schema và hiển thị

- Trên `bullet_list` và `ordered_list`, `style` ánh xạ sang CSS `list-style-type` và `multilevel` ánh xạ sang `data-multilevel`.
- Danh sách số có `start` và `reversed`. Việc cần làm dùng `checked` trên `list_item`: `false` nghĩa là việc chưa xong, không phải thiếu checkbox.
- Checkbox có nhãn hỗ trợ tiếp cận, dùng được bằng bàn phím, bị vô hiệu hóa ở chế độ chỉ đọc và cập nhật mô hình qua `toggleTask`. Không có ký hiệu nào được chèn vào chữ của tài liệu.
- Đánh số phân cấp là CSS counter ở tầng hiển thị, dùng cho cả editor và content view. Không có số nào được ghi vào mô hình.

## Bằng chứng hành vi

- [Kiểm thử unit](../../../src/plugins/lists/tests/commands.test.ts) chạy với core Wasm thật: tạo và đổi loại danh sách, vùng chọn ngược, đánh số, việc cần làm, lồng nhiều khối, tách và thoát mục, tiếp tục đánh số và Undo.
- [Kiểm thử trình duyệt](../../../src/tests/e2e/formatting.spec.ts) bao phủ luồng danh sách cơ bản.
