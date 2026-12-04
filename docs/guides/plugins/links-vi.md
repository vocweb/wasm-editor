# Liên kết và điểm neo

[English](links-en.md) | [Tiếng Việt](links-vi.md)

[Hướng dẫn plugin](../readme-vi.md#plugin-guides)

Plugin [`links()`](../../../src/plugins/links/src/index.ts), ID plugin `links`, cung cấp lệnh liên kết và điểm neo. Đây là plugin chuẩn của SDK và không có tùy chọn factory. Mỗi lệnh nhận một giá trị riêng, nên toolbar có thể dùng hộp thoại một trường có nhãn và host không phải tự đặt ra định dạng nhiều trường. Kết quả của lệnh là thay đổi đã chuẩn bị; core Rust vẫn kiểm tra URL và thuộc tính trước khi chốt giao dịch.

```js
const linked = editor.executeCommand('link', 'https://example.com/guide');
if (!linked.ok) console.error(linked.error.code);

const target = editor.executeCommand('linkTarget', '_blank');
if (!target.ok) console.error(target.error.code);
```

## Liên kết

| Lệnh | Hành vi |
| --- | --- |
| `link` | Đặt URL cho chữ đang chọn, hoặc cho stored marks tại caret thu gọn để chữ gõ tiếp có liên kết. Cập nhật liên kết sẵn có vẫn giữ tiêu đề và target. Giá trị rỗng trả `LINK_URL_REQUIRED`. |
| `linkTitle` | Đặt tiêu đề cho liên kết sẵn có; giá trị rỗng gỡ tiêu đề. Nếu không có liên kết, trả `LINK_REQUIRED`. |
| `linkTarget` | `_self` hoặc `_blank` trên liên kết sẵn có; giá trị khác trả `INVALID_LINK_TARGET`. |
| `unlink` | Gỡ liên kết, giữ chữ và các mark khác. |

Core chấp nhận URL `http`, `https`, `mailto`, `tel`, URL tương đối và liên kết `#fragment`. Core từ chối scheme khác, URL có thông tin xác thực và URL có ký tự điều khiển. Phần tử `<a>` được xuất luôn có `rel="noopener noreferrer"`.

## Điểm neo

`anchor` đặt `id` cho khối chứa caret. Giá trị rỗng tạo `anchor-1`, `anchor-2` và tiếp tục như vậy, bỏ qua các ID đã có và mọi đích `#` của liên kết, kể cả liên kết có điểm neo đích đã bị xóa. ID tường minh mà khối khác đang dùng trả `DUPLICATE_ANCHOR_ID`. `removeAnchor` gỡ ID mà không sửa hay đoán lại đích của các liên kết từng trỏ tới nó.

Khi nội dung được dán hoặc thả mang theo ID đã tồn tại, editor đổi tên ID trong fragment đến và cập nhật tham chiếu bên trong fragment đó. Liên kết sẵn có trong tài liệu giữ nguyên đích. Xem [clipboard](clipboard-vi.md#copy-và-cut).

## Trong editor

Nhấp vào liên kết trong vùng soạn thảo không bao giờ điều hướng, nên có thể sửa liên kết an toàn. Bản thân plugin không điều hướng và không sửa DOM.

## Bằng chứng hành vi

[Kiểm thử unit](../../../src/plugins/links/tests/commands.test.ts) kiểm tra mark liên kết đã chuẩn bị, cập nhật tiêu đề và target, gỡ liên kết và tạo ID điểm neo với context lệnh giả lập. Việc kiểm tra URL thuộc về core và được áp dụng khi chốt.
