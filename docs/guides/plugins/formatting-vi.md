# Định dạng chữ và đoạn văn

[English](formatting-en.md) | [Tiếng Việt](formatting-vi.md)

[Hướng dẫn plugin](../readme-vi.md#plugin-guides)

Plugin [`formatting()`](../../../src/plugins/formatting/src/index.ts), ID plugin `formatting`, cung cấp định dạng ký tự, loại khối, thuộc tính đoạn, chổi định dạng và đổi hoa thường. Đây là plugin chuẩn của SDK và không có tùy chọn factory. SDK tạo instance mới cho mỗi editor nên trạng thái chổi định dạng không lan sang editor khác. Lệnh chỉ tạo các bước sửa tài liệu; core Rust kiểm tra mọi giao dịch theo Schema.

Lệnh nhận giá trị sẽ mở hộp thoại có nhãn, có nút xác nhận và hủy khi dùng từ toolbar. Trong mã, truyền giá trị cho `executeCommand`. Giá trị ngoài Schema bị từ chối với `INVALID_ATTRIBUTE` cả khi gọi API trực tiếp và tài liệu không thay đổi. Trạng thái lệnh có `enabled`, `active`, `mixed` và, với lệnh nhận giá trị, `value`. ID toolbar và vị trí mặc định nằm trong [danh mục nút](../readme-vi.md#button-catalog).

```js
const bold = editor.executeCommand('bold');
if (!bold.ok) console.error(bold.error.code);

const size = editor.executeCommand('fontSize', '18px');
if (!size.ok) console.error(size.error.code);

const state = editor.getCommandState('fontSize');
if (state.ok) console.log(state.value.value, state.value.mixed);
```

## Lệnh

| Lệnh | Hành vi hoặc giá trị hợp lệ |
| --- | --- |
| `bold`, `italic`, `underline` | Bật hoặc tắt mark. Phím tắt: `Mod+b`, `Mod+i`, `Mod+u`, trong đó `Mod` là Ctrl hoặc Command. |
| `strike`, `superscript`, `subscript` | Bật hoặc tắt mark. Chỉ số trên và chỉ số dưới thay thế nhau. |
| `font` | `sans-serif`, `serif`, `monospace`. |
| `fontSize` | `10px`, `12px`, `14px`, `16px`, `18px`, `24px`, `32px`, `48px`. |
| `textColor`, `backgroundColor`, `highlight` | Màu trong [bảng màu dùng chung](../../../src/browser/src/ui/color-palette.ts) mà Schema chấp nhận, so sánh không phân biệt hoa thường; màu nền còn nhận `transparent`. `backgroundColor` và `highlight` đặt cùng một mark nền nên hai lệnh không xung đột. |
| `paragraph`, `heading1` đến `heading6` | Đổi các đoạn văn và tiêu đề được chọn, giữ chữ và thuộc tính được hỗ trợ. |
| `quote` | Bọc các khối được chọn trong trích dẫn, hoặc gỡ trích dẫn. |
| `alignment` | `left`, `center`, `right`, `justify`, `start`, `end`. |
| `lineHeight` | `1`, `1.15`, `1.5`, `2`. |
| `namedStyle` | `body`, `lead`, `small`. |
| `indent`, `outdent` | Đổi thụt lề đoạn văn và tiêu đề mỗi lần 40 px, trong khoảng 0 đến 320 px. Bị vô hiệu hóa trong mục danh sách, nơi [plugin danh sách](lists-vi.md) quản lý thụt lề. |
| `horizontalRule` | Khi caret thu gọn trong một đoạn văn hoặc tiêu đề: tách khối, chèn đường kẻ ngang và đặt caret vào đoạn tiếp theo. |
| `clearFormat` | Gỡ trang trí ký tự: đậm, nghiêng, gạch chân, gạch ngang, chỉ số trên, chỉ số dưới, mã trong dòng, phông, cỡ chữ, màu chữ và màu nền. Chữ, liên kết, ngôn ngữ, cấu trúc và thuộc tính khối được giữ. |
| `copyFormat`, `paintFormat`, `paintFormatRepeat`, `cancelFormatPaint` | Sao chép trang trí tại caret hoặc tại đầu vùng chọn; áp một lần, hoặc áp lặp lại cho tới khi hủy; hủy. Đích liên kết và ID không bao giờ được sao chép. |
| `upperCase`, `lowerCase`, `titleCase` | Đổi hoa thường cho vùng chọn không rỗng theo ngôn ngữ của chữ (mark ngôn ngữ hoặc `lang` kế thừa gần nhất), nên quy tắc theo locale như chữ I có chấm của tiếng Thổ Nhĩ Kỳ được áp dụng. `titleCase` tìm đầu từ xuyên qua các mark trong cùng một khối. |

## Vùng chọn và gõ tiếp

Vùng chọn một phần và vùng chọn ngược chỉ tách các nút chữ có thay đổi và giữ chiều vùng chọn. Đoạn văn rỗng nằm giữa hai đầu vùng chọn vẫn thuộc phạm vi của lệnh định dạng khối. Tại caret thu gọn, lệnh mark đổi stored marks cho chữ gõ tiếp mà không sửa nội dung. Core kiểm tra tập mark đó trước khi áp dụng, kể cả tập rỗng để tắt định dạng. Các bước sửa và vùng chọn kết quả được chốt trong một giao dịch nên Undo khôi phục cả hai. Khi đổi hoa thường làm thay đổi độ dài chữ, điểm cuối vùng chọn được ánh xạ theo chữ mới.

Các hàm hỗ trợ vùng chọn trong [`selection.ts`](../../../src/plugins/formatting/src/selection.ts) là phần nội bộ của mã nguồn plugin và không được `@wasm-editor/editor` xuất ra.

## Bằng chứng hành vi

- [Kiểm thử unit](../../../src/plugins/formatting/tests/commands.test.ts) chạy lệnh trên core Wasm thật: vùng chọn ngược, một phần và hỗn hợp, Undo, stored marks, giữ liên kết và ngôn ngữ, chổi định dạng, đổi hoa thường theo locale, trích dẫn, tiêu đề và đường kẻ ngang.
- [Kiểm thử trình duyệt](../../../src/tests/e2e/formatting.spec.ts) bao phủ luồng toolbar và bàn phím.

Kiểm thử tự động không thay thế việc kiểm tra thủ công với IME thật của hệ điều hành.
