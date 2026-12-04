# Bảng

[English](table-en.md) | [Tiếng Việt](table-vi.md)

[Hướng dẫn plugin](../readme-vi.md#plugin-guides)

Plugin [`table()`](../../../src/plugins/table/src/index.ts), ID plugin `table`, cung cấp lệnh bảng và xử lý clipboard cho vùng chọn ô. Đây là plugin chuẩn của SDK và không có tùy chọn factory. Core đăng ký và kiểm tra Schema bảng: chú thích, ô tiêu đề, gộp hàng và cột, và miền giá trị style được phép. Plugin không thêm Schema hay renderer thứ hai. Mọi thay đổi trả về các bước sửa và vùng chọn để trình duyệt chốt nguyên tử trong core; snapshot không bao giờ được dùng làm nguồn dữ liệu có thẩm quyền.

```js
const inserted = editor.executeCommand('insertTable', '3x4');
if (!inserted.ok) console.error(inserted.error.code);

const header = editor.executeCommand('headerRow');
if (!header.ok) console.error(header.error.code);
```

## Lệnh và vùng chọn

| Lệnh | Hành vi |
| --- | --- |
| `insertTable` | Giá trị `HÀNGxCỘT`, ví dụ `2x3` (cũng chấp nhận `×`). Cần caret thu gọn và chèn sau khối chứa caret, kể cả trong ô hoặc mục danh sách. Tối đa 1000 hàng, 100 cột và 100000 ô; nếu vượt thì trả `INVALID_TABLE_SIZE` hoặc `QUOTA_EXCEEDED`. |
| `addRowBefore`, `addRowAfter` | Thêm hàng trước hoặc sau vùng ô; ô gộp đi qua đường chèn được kéo dài. |
| `addColumnBefore`, `addColumnAfter` | Thêm cột trước hoặc sau vùng ô. |
| `deleteRow`, `deleteColumn` | Xóa các hàng hoặc cột được chọn. Ô gộp còn lại được thu nhỏ hoặc dời đi và giữ nội dung. Xóa dải cuối cùng sẽ thay bảng bằng một đoạn văn và đặt caret vào đó. |
| `selectRow`, `selectColumn`, `selectTable` | Trả vùng chọn ô, mở rộng thành hình chữ nhật khép kín quanh ô gộp. |
| `mergeCells` | Gộp hình chữ nhật khép kín, giữ mọi khối theo thứ tự hàng rồi cột. Chỉ bật khi chọn nhiều hơn một ô. |
| `splitCells` | Tách ô gộp. Nội dung ở lại ô đầu tiên; các ô mới rỗng. Chỉ bật khi có ô được chọn đang gộp. |
| `headerRow`, `headerColumn` | Bật hoặc tắt ô tiêu đề trên các hàng hoặc cột được chọn, với scope `col` hoặc `row`. |
| `headerScope` | Đặt scope cho ô tiêu đề được chọn: `row`, `col`, `rowgroup`, `colgroup`. Ô dữ liệu trả `HEADER_CELL_REQUIRED`. |
| `tableCaption` | Chú thích dạng văn bản thuần; giá trị rỗng gỡ chú thích. |
| `tableLayout` | `table` hoặc `presentation`. Chuyển sang bảng bố cục sẽ đổi ô tiêu đề thành ô dữ liệu, chuyển chú thích thành đoạn văn sau bảng và trả chẩn đoán `TABLE_CAPTION_MOVED`. |
| `nextCell`, `previousCell` | Tab và Shift+Tab đi qua các ô gốc theo thứ tự hàng và cột. Tab ở ô cuối thêm một hàng; Shift+Tab ở ô đầu để trình duyệt xử lý phím. |
| `cellEnter` | Enter khi đang chọn vùng ô đưa caret vào ô đầu tiên. Lệnh không chiếm Enter khi đang sửa đoạn văn trong ô. |
| `tableReplace` | Khi đang chọn vùng ô, gõ hoặc xóa sẽ xóa nội dung các ô được chọn, đặt chữ mới vào ô đầu tiên và thu vùng chọn về caret. |

Lệnh cấu trúc luôn trả vùng chọn hợp lệ, và Undo, Redo đi theo giao dịch của core. Lệnh bị vô hiệu hóa ngoài bảng. Lệnh tiêu đề và chú thích bị vô hiệu hóa trên bảng bố cục. Lệnh thuộc tính trả `active`, `mixed` và `value` từ các ô được chọn; lệnh tiêu đề và loại bảng phản ánh trạng thái hiện tại. Trên trình duyệt, người dùng chọn vùng ô bằng Shift+click, bàn phím hoặc các lệnh chọn hàng, cột và bảng.

## Kích thước và trình bày

- `tableAlign`: `left`, `center`, `right`.
- `cellAlign`: `left`, `center`, `right`, `justify`, `start`, `end`.
- `cellVerticalAlign`: `top`, `middle`, `bottom`, `baseline`.
- `tableWidth`, `tableHeight`, `cellWidth`, `cellHeight`, `columnWidth`: `40px`, `80px`, `120px`, `160px`, `240px`, `320px`, `480px`, `640px`, `800px`, `1000px`.
- `tableBorderWidth`, `cellBorderWidth`: `0px`, `1px`, `2px`, `4px`, `8px`.
- `tableBorderStyle`, `cellBorderStyle`: `none`, `solid`, `dashed`, `dotted`, `double`.
- `tableBorderColor`, `cellBorderColor`, `tableBackground`, `cellBackground`: màu trong [bảng màu dùng chung](../../../src/browser/src/ui/color-palette.ts) mà Schema chấp nhận, so sánh không phân biệt hoa thường; màu nền còn nhận `transparent`.

Mọi giá trị được chọn từ menu nhập, không cần thao tác kéo. `columnWidth` đặt chiều rộng cho mọi ô giao với các cột được chọn, kể cả ô gộp; không có mảng độ rộng cột riêng. Giá trị ngoài miền trả lỗi trước khi tạo bất kỳ bước sửa nào.

## Clipboard

Bộ xử lý clipboard của plugin áp dụng cho caret trong bảng hoặc vùng chọn ô. Phần triển khai nằm trong [`clipboard.ts`](../../../src/plugins/table/src/clipboard.ts); các hàm `tableClipboard` và `parseTSV` là mã nguồn của plugin, không phải export của `@wasm-editor/editor`.

- Copy cần vùng chọn ô. Kết quả là fragment bảng giữ ô gộp và nội dung khối, được core serialize thành HTML, kèm văn bản TSV. ID bị loại khỏi bản sao để khi dán không tạo ID trùng.
- Dán nhận tài liệu đã được core phân tích và lọc. Một bảng nguồn duy nhất giữ nội dung và ô gộp; dữ liệu không phải bảng dùng văn bản TSV. Nhiều khối đi kèm bảng bị từ chối với `TABLE_DIMENSION_MISMATCH` thay vì âm thầm bỏ phần dư.
- Cut xóa nội dung các ô được chọn, giữ cấu trúc và đặt caret vào ô đầu tiên. Trình duyệt chỉ xóa sau khi ghi clipboard thành công.

Dán tại một ô có thể mở rộng bảng tới 1000 hàng, 100 cột và 100000 vị trí ô; core vẫn kiểm tra quota và giới hạn độ sâu của riêng nó. Dán vào vùng nhiều ô yêu cầu kích thước bằng nhau. Khi hình chữ nhật đích cắt ngang ô gộp hoặc kích thước không khớp, lần dán trả `TABLE_DIMENSION_MISMATCH` mà không sửa một phần hay cắt bớt dữ liệu. Chú thích nguồn không thuộc ma trận ô, và chú thích của bảng đích được giữ. Dán vào bảng bố cục sẽ đổi ô tiêu đề đến thành ô dữ liệu.

TSV dùng chữ thật của từng ô, nối các khối bằng xuống dòng và để trống các vị trí bị ô gộp che. Ô chứa tab, xuống dòng hoặc dấu nháy kép được bọc trong dấu nháy kép, và dấu nháy bên trong được nhân đôi. Bộ đọc chấp nhận LF, CRLF và CR, giữ xuống dòng trong ô có nháy, bỏ qua ký tự kết thúc dòng cuối cùng, và từ chối hàng có số cột khác (`TABLE_DIMENSION_MISMATCH`) hoặc dấu nháy chưa đóng (`INVALID_TSV`). Đầu vào giới hạn 10 Mi đơn vị mã UTF-16 và quota ma trận nêu trên. Nội dung rich text vẫn đi qua core; plugin không bao giờ dùng `DOMParser` hay tự dựng HTML.

## Bằng chứng hành vi

- [Kiểm thử unit](../../../src/plugins/table/tests/grid.test.ts) dùng core Wasm thật cho thêm và xóa hàng, cột, gộp và tách ô, clipboard, bảng bố cục và chú thích, bảng lồng trong danh sách, vùng chọn và Undo.
- [Kiểm thử trình duyệt](../../../src/tests/e2e/tables.spec.ts) bao phủ luồng bảng trong editor.

Các kiểm thử này không thay thế việc kiểm tra thủ công với IME thật của hệ điều hành.
