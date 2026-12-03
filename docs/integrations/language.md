# Chính tả và ngữ pháp không AI

`proofing(adapter)` nhận `ProofingAdapter.check(input, context)` do host cấu hình. Không có AI, endpoint mặc định, kiểm nền hoặc tự gửi tài liệu. `src/examples/host-integration/src/language.ts` nhận adapter thật và trả editor cùng `checker`.

`checker.check(language, {signal?, onProgress?})` chỉ chạy khi host gọi chủ động hoặc người dùng nhấn **Check spelling and grammar**. Callback nhận:

- `revision`: wire revision hiện hành.
- `text`: plaintext của các text leaf, ngăn bằng newline.
- `ranges`: `{path, start, end, language}[]`, với `start/end` tính theo UTF-16 trong `text`; mỗi range tương ứng một text leaf. `language` kế thừa thuộc tính `lang` gần nhất hoặc ngôn ngữ yêu cầu.
- `language`: mã ngôn ngữ người dùng yêu cầu.

Host chỉ được gửi dữ liệu tới dịch vụ đã cấu hình và phải tuân thủ chính sách riêng tư của ứng dụng. Nhấn kiểm cho phép gửi plaintext tài liệu của lần kiểm đó, không cấp quyền gửi ngầm ở những lần sửa tiếp theo.

## Annotation

Trả `Result<{revision, annotations}>`, mỗi annotation có `{id, range, from, to, text, message, kind, suggestions}`. `range` là chỉ số vào `input.ranges`; `from/to` là UTF-16 tương đối trong text leaf, không phải byte hoặc code point. `kind` chỉ là `spelling` hoặc `grammar`. `text` phải khớp chính xác đoạn gốc. ID phải duy nhất; endpoint nằm trong text và không chia đôi surrogate pair; revision phải khớp yêu cầu. Không hỗ trợ sửa vượt nhiều leaf trong một annotation.

Annotation và danh sách gợi ý chỉ tồn tại ở View/UI, không đưa vào schema, snapshot hoặc HTML. Mọi cập nhật tài liệu làm chúng mất hiệu lực. Thay wire revision cũng khiến `apply` từ chối.

`checker.apply(annotationId, suggestion)` chỉ nhận gợi ý thuộc báo cáo hiện hành; thực hiện một `replaceText` trong một Transaction nên một Undo khôi phục nội dung. Core kiểm lại revision, read-only và vùng bảo vệ. Không tự sửa khi nhận báo cáo. Sau thay đổi cần người dùng kiểm lại.

`cancel()` xóa gợi ý và hủy kiểm; `destroy()` chặn callback muộn và hủy ngay cả dịch vụ không hợp tác. Progress dùng `{loaded, total?}`; lỗi/hủy/stale không áp sửa. Các lỗi plugin có tiền tố `PROOFING_`: `NOT_MOUNTED`, `ALREADY_MOUNTED`, `DESTROYED`, `UNAVAILABLE`, `INVALID_LANGUAGE`, `INVALID_STATE`, `INVALID_OUTPUT`, `INVALID_PROGRESS`, `PROGRESS_FAILED`, `ADAPTER_FAILED`, `CANCELLED`, `STALE`, `NOT_READY`, `INVALID_SUGGESTION`.

Test tổng hợp kiểm mapping range/UTF-16, lựa chọn gợi ý, transaction, lỗi và stale. Bằng chứng dịch vụ không AI thật, dữ liệu ngôn ngữ và chính sách riêng tư: **đang chờ host**.
