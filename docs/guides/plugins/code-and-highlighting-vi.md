# Mã nguồn và tô cú pháp

[English](code-and-highlighting-en.md) | [Tiếng Việt](code-and-highlighting-vi.md)

[Hướng dẫn plugin](../readme-vi.md#plugin-guides) | [Tích hợp host](../integrations/integration-vi.md#publishing-and-cms)

Plugin [`code()`](../../../src/plugins/code/src/index.ts), ID plugin `code`, cung cấp mã trong dòng, code block, phím sửa mã và tô cú pháp. Đây là plugin chuẩn của SDK và không có tùy chọn factory. `@wasm-editor/editor` chỉ xuất factory `code`; [API tô cú pháp](../../../src/plugins/code/src/highlight.ts) được dùng qua trường `highlightCode` của plugin, không phải một export riêng của package.

## Mã trong dòng và code block

`inlineCode` bật hoặc tắt mark `code` trên chữ đang chọn, hoặc trên stored marks tại caret thu gọn để chữ gõ tiếp dùng mark này. Lệnh bị vô hiệu hóa trong code block. `clearFormat` của [plugin định dạng](formatting-vi.md) cũng gỡ mã trong dòng.

`codeBlock` chuyển các đoạn văn và tiêu đề được chọn thành code block với ngôn ngữ `plaintext`, hoặc chuyển ngược về đoạn văn khi mọi khối được chọn đều đã là code. Code block chỉ chứa văn bản thuần: chữ, khoảng trắng và xuống dòng được giữ nguyên, còn mark trong dòng như đậm hoặc liên kết bị bỏ. Khối có đối tượng inline, như ảnh, không thể chuyển mà không mất dữ liệu nên lệnh trả `TEXT_BLOCK_SELECTION_REQUIRED`. Chuyển đổi và `codeExit` xóa stored marks để chữ mới không vô tình kế thừa định dạng code.

`codeLanguage` đặt ngôn ngữ cho mọi code block được chọn. Giá trị hợp lệ là `plaintext`, `rust`, `javascript`, `typescript`, `html`, `css`, `json` và `python`; giá trị khác trả `UNKNOWN_CODE_LANGUAGE`.

```js
const block = editor.executeCommand('codeBlock');
if (!block.ok) console.error(block.error.code);
const language = editor.executeCommand('codeLanguage', 'typescript');
if (!language.ok) console.error(language.error.code);
```

## Phím sửa mã

| Phím hoặc lệnh | Hành vi |
| --- | --- |
| Enter (`codeEnter`) | Thay vùng chọn bằng dòng mới, lặp lại khoảng trắng và tab đầu dòng hiện tại. |
| Tab (`codeIndent`) | Thêm hai dấu cách vào đầu mỗi dòng được chọn, kể cả khi chọn qua nhiều code block và với code nằm trong danh sách. |
| Shift+Tab (`codeOutdent`) | Bỏ một tab hoặc tối đa hai dấu cách ở đầu mỗi dòng được chọn. |
| `codeExit` | Chèn một đoạn văn rỗng sau code block và đưa caret tới đó, không đổi nội dung code. |

Trong code block, các phím này được ưu tiên hơn xử lý Enter và Tab của plugin danh sách.

## Tô cú pháp

Lexer của mỗi ngôn ngữ là một module riêng, chỉ tải khi dùng lần đầu. Lexer chỉ phân loại token thành plain, comment, string, number, keyword, punctuation hoặc tag. Lexer không kiểm tra mã có hợp lệ hay không và không bao giờ thực thi mã; mã HTML được hiển thị như văn bản, không được diễn giải.

Editor hiển thị token dưới dạng chữ trong phần tử `span` có class đã biết `wasme-code-<kind>` và không dùng `innerHTML`. Span chỉ là phần trang trí, không bao giờ được lưu vào mô hình tài liệu. Sau mỗi thay đổi đã chốt, editor chỉ tô lại các code block bị ảnh hưởng; editor bỏ qua việc tô trong lúc nhập IME và bỏ kết quả đã cũ. Lỗi tô cú pháp chỉ khiến code không được tô, không bao giờ chặn việc sửa.

`getPublishedHTML()` và content view thêm cùng các span khi có plugin này. Khi xuất bản, nếu bộ tô cú pháp lỗi hoặc trả token không khớp với chữ, lệnh gọi thất bại với `PUBLISH_HIGHLIGHT_FAILED`. Xem [xuất bản sang CMS](../integrations/integration-vi.md#publishing-and-cms).

## Bằng chứng hành vi

[Kiểm thử unit](../../../src/plugins/code/tests/commands.test.ts) kiểm tra kết quả lệnh về khoảng trắng, chiều vùng chọn, thụt dòng, chuyển đổi và nhận diện token mà không thực thi mã nguồn.
