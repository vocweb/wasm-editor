# Hỗ trợ soạn thảo: tự định dạng, ký tự đặc biệt, mã HTML và thống kê

[English](writing-en.md) | [Tiếng Việt](writing-vi.md)

[Hướng dẫn plugin](../readme-vi.md#plugin-guides)

`writing(options?)` (plugin ID `writing`) bổ sung phím tắt khi gõ, bộ chọn ký tự đặc biệt, hộp thoại mã HTML, bảng lệnh và bộ đếm từ, ký tự. `createEditor()` của SDK đăng ký plugin này mặc định. Plugin không gọi dịch vụ ngoài và không bao giờ chạy mã lấy từ nội dung. Mã nguồn: [plugin writing](../../../src/plugins/writing/src/index.ts), [quy tắc tự định dạng](../../../src/plugins/writing/src/auto.ts), [UI writing](../../../src/plugins/writing/src/ui.ts) và [thống kê](../../../src/plugins/writing/src/statistics.ts).

```ts
import { countText, createEditor, writing } from '@wasm-editor/editor';

const result = await createEditor({
  element,
  plugins: [writing({ autolink: false, rules: [{ from: '->', to: '→' }] })],
});
if (!result.ok) throw new Error(result.error.code);

const statistics = countText('Xin chào thế giới', 'vi');
console.log(statistics.words, statistics.characters);
```

Gọi `result.value.destroy()` khi gỡ vùng gắn editor.

## Tùy chọn

`WritingOptions` có `autoformat`, `autolink` và `textReplacement`, mỗi trường là boolean mặc định `true`, cùng `rules` là danh sách `TextRule` `{ from, to }` thay cho các phép thay mặc định. Plugin ném `INVALID_WRITING_RULES` khi có hơn 100 quy tắc, khi `from` rỗng hoặc dài hơn 128 đơn vị UTF-16, hoặc khi `to` dài hơn 4.096. Quy tắc là chuỗi cố định; không bao giờ nhận biểu thức chính quy hay mã.

## Tự định dạng

Quy tắc chạy sau khi phần gõ kết thúc bằng dấu cách đã được chốt. Composition của IME không kích hoạt quy tắc, và quy tắc không chạy trong code, node chỉ chứa text, node được bảo vệ hoặc chữ đã có mark code hay link. Plugin nhìn lại tối đa 1.024 đơn vị UTF-16 trong text leaf hiện tại, không quét toàn tài liệu ở mỗi phím. Undo ngay sau khi chuyển đổi sẽ khôi phục đúng các ký tự đã gõ thay vì xóa cả lần nhập.

- Thay chữ: mặc định `(c)` thành ©, `(r)` thành ®, `...` thành … khi theo sau là dấu cách. `rules` của host thay thế danh sách này.
- Phím tắt block ở đầu đoạn chỉ chứa ký hiệu đó: từ `#` tới `######` kèm dấu cách tạo heading cấp tương ứng, `-`, `*` hoặc `+` tạo danh sách gạch đầu dòng, `1.` tạo danh sách đánh số, `>` tạo trích dẫn, ba backtick tạo code block văn bản thuần.
- Phím tắt inline: chữ bọc trong `**` hoặc `__`, `*` hoặc `_`, hoặc backtick, rồi gõ dấu cách, sẽ áp in đậm, in nghiêng hoặc code inline.
- Tự tạo link: URL `http` hoặc `https` theo sau là dấu cách trở thành link, vẫn chịu policy link của core.
- `toggleAutoformat`, `toggleAutolink` và `toggleTextReplacement` bật tắt từng hành vi một cách độc lập cho instance editor này. Trạng thái không được lưu trong tài liệu.

## Hộp thoại và command

- **Special characters** mở bộ chọn ký tự và emoji. `insertCharacter` nhận tên hoặc giá trị trong catalog `specialCharacters` được export và chèn qua đường text thông thường, nên Undo và xử lý Unicode không đổi. Đầu vào không có trong catalog trả `UNKNOWN_CHARACTER`.
- **HTML source** hiển thị fragment HTML đã chuẩn hóa. **Apply source** đưa nội dung qua bộ lọc Rust và báo diagnostics. `sourceEdit(html)` thay nội dung trong một transaction có Undo, khác với `setHTML` vốn xóa history. Nếu tài liệu đã đổi sau khi mở hộp thoại, thao tác áp dụng bị từ chối. Ở chế độ chỉ đọc có thể xem và sao chép mã nguồn nhưng không áp dụng được.
- **Commands** mở bảng lệnh gồm các `slashCommands` được export: đoạn văn, heading cấp 1 và 2, danh sách gạch đầu dòng và đánh số, trích dẫn, code block. Gõ riêng `/` trong đoạn văn hoặc heading cấp 1, 2 sẽ mở bảng; chọn lệnh sẽ bỏ ký tự kích hoạt và chuyển block trong một bước Undo. Nút trên toolbar là cách thay cho gõ `/`. Bảng lệnh không mở trong code block hoặc khi đang composition.

## Thống kê

Thanh trạng thái hiển thị số từ và số ký tự.

- Từ là các đoạn `Intl.Segmenter` theo từ có `isWordLike`; ký tự là extended grapheme cluster. Không đếm byte hay đơn vị UTF-16, và dấu cách hay dấu câu đứng riêng không được tính là từ.
- Đoạn văn, heading, code block và chú thích ảnh, bảng được tính là chữ. Nhãn UI và fallback của atom như trường trộn hay mention thì không. Không cộng thêm ký tự cho ranh giới giữa các block.
- Số đếm được giữ theo từng block đã đổi, tổng được cache và cập nhật được hoãn tới animation frame; thay đổi cấu trúc sẽ dựng lại danh sách block.
- Locale lấy từ `lang` gần nhất trong nội dung, mặc định `en`; locale không hợp lệ dùng `en`. Cách tách từ phụ thuộc dữ liệu `Intl` của trình duyệt hoặc Node, nên runtime khác nhau có thể tách từ khác nhau.
- `countText(text, locale?)` trả `{ words, characters }` cho văn bản thuần. Locale mặc định là `en`, và locale không hợp lệ sẽ gây exception.

## Nơi tra cứu

[Kiểm thử command](../../../src/plugins/writing/tests/commands.test.ts) và [kiểm thử end-to-end writing](../../../src/tests/e2e/writing.spec.ts). Sự kiện giả lập trong các kiểm thử này không thay cho việc kiểm tra bằng IME của hệ điều hành.
