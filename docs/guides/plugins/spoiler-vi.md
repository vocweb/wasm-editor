# Spoiler

`spoiler()` là plugin chuẩn có ID `spoiler`, không có tùy chọn factory. Plugin thêm một khối HTML gấp được dựng từ `<details>` và `<summary>` native. Summary là tiêu đề; bấm vào đó để hiện hoặc ẩn nội dung tại chỗ. Editor mở spoiler khi soạn, còn HTML published mặc định đóng. Hành vi hiện/ẩn không cần JavaScript.

## Hợp đồng HTML

```html
<details>
  <summary>Category content</summary>
  <h3>Category</h3>
  <p>Long content with <strong>formatting</strong>.</p>
</details>
```

Tiêu đề là summary đầu tiên. Body nhận cùng các block như tài liệu: heading, paragraph có mark, image, media, list, table, quote, code block và spoiler lồng nhau. HTML model xuất ra không có thuộc tính `open`. `getPublishedHTML()` cũng không có `open`, nên trang published bắt đầu ở trạng thái đóng.

Editor ép disclosure native mở khi render để body hiển thị và sửa được. Đóng bằng summary vẫn là thao tác trình bày và không được lưu vào model tài liệu.

## Command

| ID | Nhãn | Default profile | Hành vi |
| --- | --- | --- | --- |
| `insertSpoiler` | Insert spoiler | Hàng 3 | Mở dialog nhập tiêu đề, sau đó bọc các block được chọn trong một spoiler, hoặc bọc block hiện tại khi selection thu gọn. |
| `spoilerTitle` | Spoiler title | Không, nằm trong More tools | Đổi tên summary khi caret ở trong spoiler. Bị vô hiệu hóa khi caret ở ngoài. |

Tiêu đề rỗng bị từ chối với `SPOILER_TITLE_REQUIRED`. Command trả một transaction duy nhất, nên Undo khôi phục nội dung hoặc tiêu đề trước đó.

`insertSpoiler` dùng tổ tiên chung gần nhất có thể nhận block. Selection từ một paragraph sang một blockquote bọc cả hai block trong một spoiler. Selection trong một list item bọc các block của item đó và giữ cấu trúc list. Selection trong table cell bọc các block của cell. Selection trong document title hoặc selection dạng cell-range bị từ chối.

## Style và accessibility

Stylesheet nội dung published cho summary một vạch accent, nền nhạt, chevron, bo góc 6px và body thụt 16px. Màu lấy từ `--wasme-accent` và `--wasme-selected`, nên theme sáng, tối và theme của host dùng cùng token. RTL dùng thuộc tính logical và đảo phía vạch accent cùng chevron.

`summary` là disclosure native. Nó nhận focus bàn phím và mở/đóng bằng Enter hoặc Space. Trong editor, summary không cho sửa nội dung, nên click không đặt caret vào tiêu đề; dùng `spoilerTitle` để đổi tên. Trong nội dung published, summary là nút disclosure bình thường.

Đường in giữ trạng thái native: spoiler đang đóng vẫn đóng khi in. Nếu host muốn in toàn bộ nội dung, host phải mở spoiler trước khi in hoặc chủ động ghi đè CSS in.

## Test

- [Core contract](../../../src/core/tests/spoiler_contract.rs): HTML, snapshot, Markdown, chuẩn hóa publication, thiếu và thừa summary.
- [Command tests](../../../src/plugins/spoiler/tests/commands.test.ts): bọc một block, nhiều block, list item, table cell, tổ tiên chung, đổi tiêu đề, Undo, tiêu đề rỗng và các selection bị từ chối.
- [Browser tests](../../../src/tests/e2e/spoiler.spec.ts): chèn và đóng/mở, nội dung phía sau dịch chuyển, bàn phím, dialog tiêu đề rỗng, `getHTML()` không có `open`, `getPublishedHTML()` canonical và reading view.

## Giới hạn

- Editor trao đổi HTML. Host dùng BBCode tự map `<details><summary>` sang cú pháp `[spoiler="..."]...[/spoiler]` bên ngoài editor; package này không có serializer BBCode.
- Phát media trong spoiler phụ thuộc provider media và policy schema của host. Cấu trúc spoiler không thay đổi hành vi media.
