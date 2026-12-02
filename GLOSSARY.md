# Wasm Editor

Ngôn ngữ miền cho trình soạn thảo nội dung HTML trực quan nhúng vào ứng dụng.

## Thuật ngữ

**Tài liệu**:
Nội dung đang được soạn, bao gồm văn bản, định dạng, cấu trúc và các đối tượng được chèn. Tài liệu không đồng nghĩa với chuỗi HTML nguyên gốc hoặc một tệp văn phòng bất kỳ.
_Tránh_: dùng “trang web” để chỉ tài liệu trong editor.

**Nội dung được hỗ trợ**:
Phần nội dung và định dạng nằm trong tập khả năng mà editor cùng các plugin đã đăng ký cho phép. Bảo toàn nội dung được hỗ trợ không có nghĩa giữ mọi định dạng từ nguồn bên ngoài.

**Bản chụp trạng thái**:
Bản ghi tài liệu cùng vị trí soạn thảo tại một thời điểm để ứng dụng lưu và nạp lại. Một bản chụp riêng lẻ không đồng nghĩa với tự lưu, phục hồi sau sự cố hoặc lịch sử phiên bản.
_Tránh_: dùng “tự lưu” để gọi thao tác xuất bản chụp thủ công.

**Tài sản nội dung**:
Ảnh, âm thanh, video hoặc tệp được tài liệu tham chiếu và do ứng dụng nhúng quản lý. Xóa tài sản và xóa tham chiếu trong tài liệu là hai thao tác khác nhau.

**Vùng không chỉnh sửa**:
Phần tài liệu được cấu hình không nhận thao tác sửa trong editor. Đây là hành vi soạn thảo, không phải cơ chế phân quyền hoặc che giấu nội dung.

**Lịch sử phiên bản**:
Tập các mốc tài liệu được lưu để xem lại hoặc khôi phục. Khác với Undo/Redo của phiên soạn thảo và thuộc phạm vi R2.
