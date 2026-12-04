# Tìm và thay thế

[English](search-en.md) | [Tiếng Việt](search-vi.md)

[Hướng dẫn plugin](../readme-vi.md#plugin-guides)

`search()` (plugin ID `search`) tìm và thay văn bản literal. Mỗi lần gọi tạo một instance độc lập với truy vấn gần nhất của riêng nó. `createEditor()` của SDK đăng ký plugin này mặc định, và plugin không cần dịch vụ host. Gói export `search` cùng kiểu `SearchQuery`. Mã nguồn: [plugin search](../../../src/plugins/search/src/index.ts), [so khớp](../../../src/plugins/search/src/matches.ts) và [UI search](../../../src/plugins/search/src/ui.ts).

## Command

Bốn command đồng bộ nhận chuỗi JSON của `SearchQuery`. Bỏ giá trị để dùng lại truy vấn hợp lệ gần nhất của instance.

```ts
import { createEditor, type SearchQuery } from '@wasm-editor/editor';

const result = await createEditor({ element, html: '<p>tiếng Việt, tiếng Anh</p>' });
if (!result.ok) throw new Error(result.error.code);
const editor = result.value;

const query: SearchQuery = { text: 'tiếng', replacement: 'lời', wholeWord: true };
const found = editor.executeCommand('findNext', JSON.stringify(query));
if (!found.ok) throw new Error(found.error.code);
const replaced = editor.executeCommand('replaceMatch');
if (!replaced.ok) throw new Error(replaced.error.code);
const all = editor.executeCommand('replaceAll');
if (!all.ok) throw new Error(all.error.code);

const state = editor.getCommandState('replaceAll');
if (state.ok) console.log(state.value.value);
```

`replaceMatch` và `replaceAll` ở trên dùng lại truy vấn đã truyền cho `findNext`. `state.value.value` là bộ đếm JSON mô tả bên dưới. Gọi `editor.destroy()` khi gỡ vùng gắn editor.

- `text` là chuỗi literal, không phải biểu thức chính quy. Truy vấn rỗng không tạo kết quả.
- `matchCase` và `wholeWord` mặc định `false`. `replacement` mặc định là chuỗi rỗng, tức là xóa phần khớp.
- `findNext` và `findPrevious` di chuyển từ vùng chọn hiện tại và quay vòng khi hết kết quả. Cả hai được khai báo `readOnly`: chỉ trả vùng chọn, không có Step, nên dùng được khi editor hoặc nội dung chỉ đọc và không thêm mục Undo.
- `replaceMatch` chỉ thay phần khớp đang được chọn trọn vẹn, theo chiều nào cũng được. Lệnh không bao giờ tự tìm rồi thay ở vị trí khác.
- `replaceAll` thay mọi phần khớp không chồng lấn trong một transaction, sửa từ cuối tài liệu ngược lên. Một lần Undo khôi phục toàn bộ.
- Văn bản ngoài phần khớp giữ nguyên node và mark. Chữ thay thế kế thừa mark của text leaf đầu tiên trong phần khớp; phần khớp ở các leaf sau bị xóa, và mark của chúng không chuyển sang phần chữ không được chọn.
- Tìm kiếm bao gồm cả vùng được bảo vệ. `replaceMatch` từ chối phần khớp chạm vùng được bảo vệ. `replaceAll` bỏ qua mọi phần khớp như vậy, vẫn thay các phần sửa được và trả diagnostic `SEARCH_PROTECTED_SKIPPED`. Khi không còn phần khớp nào sửa được, lệnh trả `READ_ONLY`.

Lỗi là `Result` thất bại: `INVALID_SEARCH_QUERY`, `SEARCH_NOT_FOUND`, `SEARCH_MATCH_NOT_SELECTED` và `READ_ONLY`. Core Rust vẫn kiểm tra revision, Schema, giới hạn tài nguyên và bảo vệ khi dispatch, nên command chuẩn bị thành công chưa phải bằng chứng transaction đã chốt.

`getCommandState` trả `enabled` cho thao tác và `value` là JSON `{ total, current, writable }`: số phần khớp, chỉ số phần khớp đang chọn tính từ 1 hoặc 0 khi chưa chọn, và số phần khớp không chạm vùng được bảo vệ. Browser còn khóa các command thay thế ở chế độ chỉ đọc.

## Unicode và ranh giới nội dung

- So khớp chạy trên một bản chiếu NFC có ánh xạ về offset UTF-16 trong văn bản lưu. Tìm kiếm không đổi byte nội dung và không bỏ dấu tiếng Việt.
- Bản chiếu đi qua ranh giới mark giữa các text leaf liên tiếp trong cùng block. Bản chiếu không nối block, ô bảng, inline atom hay ngắt dòng cứng thành một chuỗi giả.
- So khớp không phân biệt hoa thường dùng phép đổi chữ thường theo `lang` kế thừa từ các node chứa nội dung, kể cả ngôn ngữ tài liệu, và dùng locale của runtime khi không có ngôn ngữ hợp lệ. Mark ngôn ngữ của phần chữ được chọn không được dùng. Xem [ngôn ngữ nội dung](localization-vi.md).
- Grapheme và từ lấy từ `Intl.Segmenter`. Khớp nguyên từ yêu cầu hai đầu phần khớp là ranh giới của đoạn có `isWordLike`. Offset không bao giờ lấy từ chuỗi đã chuẩn hóa hay đổi hoa thường để ghi vào mô hình, và phần khớp không bao giờ cắt đôi một grapheme. Host phải cung cấp runtime có `Intl.Segmenter`; không có bộ phân đoạn thay thế âm thầm.
- Mỗi lần tìm hoặc thay đều đọc `CommandContext` tại revision hiện tại. Plugin không giữ mô hình JavaScript có quyền ghi song song với core Rust.

## Hộp thoại

**Search** mở hộp thoại modal **Search and replace** có nhãn cho **Find text**, **Replacement text**, **Match case** và **Whole word**, kết quả trong vùng `status`, lỗi và diagnostics trong `alert`. Các nút gồm **Previous match**, **Next match**, **Replace match**, **Replace all** và **Close search**. Enter ở ô tìm đi tới, Shift+Enter đi lùi. Escape đóng hộp thoại và trả focus về nút mở; Tab theo hành vi modal native.

Ở chế độ chỉ đọc vẫn tìm và điều hướng được, còn ô thay thế và các nút thay bị khóa. Khi plugin bị hủy, hộp thoại, nút mở, listener và subscription được dọn bởi cleanup của `Plugin.setup`.

## Nơi tra cứu

[Kiểm thử command](../../../src/plugins/search/tests/commands.test.ts) chạy với core Wasm thật và bao phủ nội dung, vùng chọn, Undo và Redo, NFC qua mark, dấu tiếng Việt, locale, khớp nguyên từ, vùng được bảo vệ, chế độ chỉ đọc, lỗi transaction và tính độc lập giữa instance. [Kiểm thử UI](../../../src/plugins/search/tests/ui.spec.ts) điều khiển hộp thoại trên editor thật.
