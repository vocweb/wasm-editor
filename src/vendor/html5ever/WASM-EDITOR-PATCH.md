# Nguồn gốc và bản vá tokenizer

- Upstream: `html5ever` phiên bản `0.38.0`, lấy từ Cargo registry đã có trên máy.
- SHA-256 gói registry: `1054432bae2f14e0061e33d23402fbaa67a921d319d56adc6bcf887ddad1cbc2`.
- Git upstream theo `.cargo_vcs_info.json`: `be20a551d52b15f21fca6fa85f76e40d79f2eeb3`, thư mục `html5ever`.
- Giữ nguyên giấy phép kép trong `LICENSE-APACHE` và `LICENSE-MIT` cùng thông báo bản quyền upstream.
- Chỉ vá mã tokenizer tại `src/tokenizer/mod.rs`. Không thêm parser HTML thứ hai.

## Lý do và hợp đồng

Dò trùng thuộc tính bằng cách quét toàn bộ thuộc tính trước đó gây công việc bậc hai trước callback của TreeSink. Bản vá dùng `BTreeSet<LocalName>` để dò trùng, giữ nguyên mảng thuộc tính theo thứ tự xuất hiện và giá trị đầu tiên khi trùng tên.

`TokenizerOpts.max_attributes` mặc định `None`, giữ hành vi không giới hạn của upstream. Core đặt `Some(128)` cho số thuộc tính duy nhất mỗi thẻ. Khi vượt giới hạn, tokenizer không thêm thuộc tính mới và giữ cờ vi phạm xuyên qua ranh giới thẻ. Core kiểm tra sau mỗi mảnh đầu vào 256 byte và sau EOF, trả `QuotaExceeded`, không trả tài liệu bị cắt ngầm.

Các kiểm thử trong module tokenizer và `src/core/tests/parser_security.rs` bao phủ giới hạn 128/129, trùng tên không phân biệt hoa thường, thẻ chưa kết thúc, EOF và ranh giới mảnh đầu vào. Việc cập nhật upstream phải giữ các hợp đồng này và chạy lại kiểm thử parser cùng fuzz corpus.

Phản biện bổ sung: chỉ kiểm tại `finish_attribute()` vẫn đọc giá trị dài của thuộc tính vượt trần. Bản vá kiểm ngay khi tên thuộc tính hoàn tất, trước giá trị, và tái kiểm tên chưa hoàn tất tại EOF. Regression kiểm cờ trước giá trị cùng giới hạn số byte core đã tiêu thụ; không dùng thời gian chạy không ổn định làm oracle.
