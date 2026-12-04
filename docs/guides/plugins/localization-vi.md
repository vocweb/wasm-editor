# Ngôn ngữ, hướng nội dung và bản dịch giao diện

[English](localization-en.md) | [Tiếng Việt](localization-vi.md)

[Hướng dẫn plugin](../readme-vi.md#plugin-guides)

`languageTools(options?)` (plugin ID `language-tools`) đặt ngôn ngữ và hướng chữ cho tài liệu và cho phần chữ được chọn. `createEditor()` của SDK đăng ký plugin này mặc định; truyền `languageTools({ ... })` vào `plugins` để thay thế. Bản dịch giao diện là phần riêng, do `localize(messages)` cung cấp. Mã nguồn: [language tools](../../../src/plugins/localization/src/index.ts) và [localize](../../../src/plugins/localize/src/index.ts).

```ts
import { createEditor, languageTools, localize } from '@wasm-editor/editor';

const result = await createEditor({
  element,
  plugins: [languageTools({ uiDirection: 'rtl' }), localize({ undo: 'Hoàn tác' })],
});
if (!result.ok) throw new Error(result.error.code);

const language = result.value.executeCommand('contentLanguage', 'vi');
if (!language.ok) throw new Error(language.error.code);
```

Gọi `result.value.destroy()` khi gỡ vùng gắn editor.

## Command

| Command | Giá trị |
| --- | --- |
| `contentLanguage` | Language tag của toàn tài liệu |
| `contentDirection` | `ltr`, `rtl` hoặc `auto` cho tài liệu |
| `textLanguage` | Language tag cho phần chữ được chọn, hoặc cho chữ gõ tiếp khi vùng chọn thu gọn |
| `textDirection` | `ltr`, `rtl` hoặc `auto` cho phần chữ được chọn, hoặc cho chữ gõ tiếp |

Language tag được kiểm tra và chuẩn hóa bằng `Intl.Locale`; đầu vào không hợp lệ trả `INVALID_LANGUAGE`. Hướng khác ba giá trị trên trả `INVALID_DIRECTION`. Command chỉ đổi metadata, không bao giờ dịch hay viết lại chính nội dung chữ.

## Metadata tài liệu

Ngôn ngữ và hướng của tài liệu là thuộc tính của root. Metadata được giữ trong snapshot và, khi có, HTML bọc fragment trong `<div data-node-type="doc" lang="vi" dir="rtl">...</div>`. Khi nhập, chỉ wrapper ngoài cùng duy nhất được đọc làm metadata. `lang` tối đa 64 byte, `dir` chỉ nhận `ltr`, `rtl` hoặc `auto`; giá trị sai và thuộc tính khác bị loại bỏ. Không có metadata thì HTML xuất ra là fragment trần. Markdown giữ metadata qua raw HTML. Thay đổi là transaction thông thường có Undo và Redo. Xem [hợp đồng template của core](../../../src/core/tests/templates_contract.rs), nơi kiểm tra round-trip metadata của root.

Các plugin khác đọc metadata này. Tìm kiếm dùng `lang` kế thừa của node nội dung khi so khớp không phân biệt hoa thường, còn thống kê của plugin writing dùng nó để tách từ. Xem [tìm và thay thế](search-vi.md) và [hỗ trợ soạn thảo](writing-vi.md).

## Mark cho phần chữ

Ngôn ngữ và hướng của phần chữ được chọn là các mark `language` và `direction`, hiển thị thành phần tử `span` có `lang` và `dir` qua cùng Schema và policy như các mark khác, không bao giờ là HTML tùy ý. Plugin đăng ký các mark này trước khi core kiểm tra và cố định Schema. Việc đăng ký chỉ mở rộng allow-list của text; không bỏ qua kiểm tra domain, HTML, CSS hay URL, và Schema không thể đổi sau khi khởi tạo.

## Hướng toolbar và bản dịch giao diện

- `LanguageOptions.uiDirection` (`ltr` hoặc `rtl`) chỉ đặt hướng toolbar, độc lập với hướng nội dung, và khôi phục hướng cũ khi cleanup.
- `localize(messages)` (plugin ID `localize`) không thuộc bộ mặc định. Khóa là ID command hoặc ID nút của các control toolbar do browser dựng, cùng các khóa của editor như `moreTools`, `cancel`, `apply`. Khóa thiếu giữ nhãn tiếng Anh có sẵn. Tùy chọn `locale` của `createEditor()` làm cùng việc và được ưu tiên khi cả hai cùng cung cấp một khóa. Xem [cấu hình plugin chuẩn](../readme-vi.md#cấu-hình-plugin-chuẩn).
- Control và hộp thoại do plugin tự tạo, như **Search** hoặc **Templates and fields**, giữ nhãn tiếng Anh trong mã nguồn.
- Không gửi gì tới dịch vụ dịch và tài liệu không bao giờ được dịch tự động.

## Nơi tra cứu

[Kiểm thử command của writing](../../../src/plugins/writing/tests/commands.test.ts) bao phủ metadata ngôn ngữ tài liệu và hướng chữ qua các khai báo Schema đã kiểm tra.
