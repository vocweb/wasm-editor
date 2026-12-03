# Mentions từ nguồn đối tượng host

`mentions(source)` là plugin tùy chọn với `MentionSource.query({text, limit}, context)`. `src/examples/host-integration/src/mentions.ts` nhận source cấu hình thật và trả editor cùng `picker`. Không có tài khoản, quyền, backend, thông báo hoặc tải danh bạ ngầm.

`picker.query(text, {signal?, onProgress?})` trả `Promise<Result<readonly Mention[]>>`. Callback chỉ chạy khi tìm kiếm được gọi chủ động hoặc người dùng gửi form **Find object**; không chạy khi setup hay mỗi lần gõ. `limit` hiện là 50, query tối đa 4096 UTF-16 units. Kết quả có `{id, label}`; ID bền, duy nhất, tối đa 256 byte, thuộc domain Identifier của core; label có nội dung, tối đa 4096 byte. Không dùng label thay ID. Progress dùng `{loaded, total?}`; host tự thực hiện tìm kiếm/ủy quyền trên nguồn thật.

`picker.select(id)` trả promise và chỉ chọn ID có trong kết quả còn hiệu lực. Plugin escape ID/label, gửi HTML hữu hạn qua command content/core import, không chèn DOM tin cậy từ host. Node core `mention` là inline atom với `object_id` và `label`; HTML dùng `data-mention-id`, `data-mention-label` và fallback `@label` đã escape. NodeView hiển thị nhãn dạng văn bản, không markup hoặc liên kết tùy ý. Một Undo gỡ thao tác chèn.

`cancel()` bỏ kết quả/hủy truy vấn. `destroy()` hủy ngay cả callback bỏ qua AbortSignal và chặn mọi mutation muộn. Kết quả chỉ hợp lệ cho thế hệ document và wire revision lúc query. Sau thay tài liệu hoặc thay selection revision, phải tìm lại. Không chuyển callback cũ sang Selection mới.

Các lỗi plugin có tiền tố `MENTION_`: `NOT_MOUNTED`, `ALREADY_MOUNTED`, `DESTROYED`, `UNAVAILABLE`, `INVALID_QUERY`, `INVALID_OUTPUT`, `INVALID_PROGRESS`, `PROGRESS_FAILED`, `SOURCE_FAILED`, `CANCELLED`, `STALE`, `NOT_READY`, `UNKNOWN_ID`. Lỗi host/core trả trong `Result` theo hợp đồng chung.

Test tổng hợp kiểm ID/label, escaping, chọn, hủy, stale và Undo qua browser/core. Không coi kết quả tổng hợp là bằng chứng nguồn đối tượng thật. Bằng chứng host thật: **đang chờ**.
