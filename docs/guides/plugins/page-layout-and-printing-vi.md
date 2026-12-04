# Bố cục trang và in

[English](page-layout-and-printing-en.md) | [Tiếng Việt](page-layout-and-printing-vi.md)

[Hướng dẫn plugin](../readme-vi.md#plugin-guides)

`layout(settings?)` (plugin ID `layout`) bổ sung ngắt trang tường minh, bản xem trước theo trang, in bằng trình duyệt và minimap tài liệu. `createEditor()` của SDK đăng ký plugin này mặc định; browser engine thuần chỉ có các tính năng này khi host đăng ký plugin. Mã nguồn: [plugin layout](../../../src/plugins/layout/src/index.ts) và [UI layout](../../../src/plugins/layout/src/ui.ts).

```ts
import { createEditor, defaultPageSettings, layout, pageDimensions, type PageSettings } from '@wasm-editor/editor';

const settings: PageSettings = { ...defaultPageSettings, paper: 'Letter', margin: 15 };
const checked = pageDimensions(settings);
if (!checked.ok) throw new Error(checked.error.code);

const result = await createEditor({ element, plugins: [layout(settings)] });
if (!result.ok) throw new Error(result.error.code);
const inserted = result.value.executeCommand('insertPageBreak');
if (!inserted.ok) throw new Error(inserted.error.code);
```

Gọi `result.value.destroy()` khi gỡ vùng gắn editor.

## Cấu hình trang

- `PageSettings` gồm `paper` (`A4` hoặc `Letter`), `orientation` (`portrait` hoặc `landscape`) và `margin` tính bằng milimét, là số hữu hạn từ 0 đến 50 áp cho cả bốn cạnh. `defaultPageSettings` là A4, dọc, 20 mm. Khi truyền cấu hình phải có đủ ba trường.
- `layout()` ném `INVALID_PAGE_SETTINGS` khi cấu hình sai. `pageDimensions(settings)` thực hiện cùng phép kiểm tra nhưng trả `Result` kèm kích thước trang và vùng nội dung theo milimét, để host kiểm tra trước.
- Cấu hình chỉ là giá trị khởi đầu cho hộp thoại. Cấu hình thuộc phần hiển thị, không bao giờ được ghi vào nội dung tài liệu hay history.

## Ngắt trang

`insertPageBreak` chèn node `page_break` tường minh tại vùng chọn, giữ văn bản ở hai phía và hỗ trợ Undo. HTML giữ `break-after:page`. Hợp đồng của node nằm ở [primitive dùng chung](document-structure-vi.md#shared-primitives).

## Xem trước và in

- **Page layout and print** mở một bản xem trước riêng, dựng bằng cùng parser, policy Schema và renderer với editor. CSS columns tự phân trang, ngắt trang tường minh bắt đầu trang mới, còn **Previous page** và **Next page** chuyển giữa các trang. Ảnh và font tải xong sẽ lên lịch đo lại ngoài luồng gõ phím.
- Bản xem trước chỉ serialize nội dung khi mở hoặc khi bấm **Refresh preview**, không serialize theo từng phím. Sau khi tài liệu thay đổi, **Print document** bị khóa cho tới khi làm mới. Đổi khổ giấy hoặc lề không xóa cảnh báo bản cũ.
- **Print document** bị khóa cho tới khi stylesheet của bản xem trước tải xong (nếu không sẽ báo `CSS_LOAD_FAILED`), font sẵn sàng và ảnh đã giải mã. Tài liệu chỉ đọc vẫn in được.
- **Print document** gọi hộp thoại in gốc của trình duyệt trên frame chứa bản xem trước. CSS `@page` đặt khổ giấy và lề. Đây không phải bộ xuất PDF: tùy chọn máy in, header/footer của trình duyệt và giới hạn phân trang của trình duyệt vẫn áp dụng.
- Bản xem trước không khởi động trình phát media và không gọi dịch vụ host. Bên trong chỉ chạy phần render tham chiếu chú thích từ [view tài liệu](../../../src/plugins/document/src/view.ts); node view của plugin khác hoặc của host không chạy, và cả `layout()` lẫn `PageSettings` đều không nhận renderer. Vì vậy node tùy biến được in bằng biểu diễn hữu hạn của engine. Host cần giao diện in riêng cho các node đó phải tự xây luồng render và in của mình.

## Minimap

**Document minimap** là danh sách thu gọn được của các block cấp cao nhất để điều hướng nhanh. Minimap chỉ cập nhật khi đang mở; sửa văn bản chỉ làm mới các block bị ảnh hưởng trong một animation frame. Minimap không sao chép media và không bao giờ ghi vào mô hình.

## Giới hạn

Khổ trang là kích thước vật lý theo milimét. Không cam kết kết quả giống nhau từng pixel trên mọi trình duyệt. Trên màn hình nhỏ, hộp thoại cho trang cuộn ngang thay vì thu nhỏ chữ tới mức khó đọc. Chú thích giữ quan hệ và thứ tự nội dung nhưng không được dàn xuống chân của từng trang in.

## Nơi tra cứu

[Kiểm thử cấu hình](../../../src/plugins/layout/tests/settings.test.ts), [kiểm thử in](../../../src/plugins/layout/tests/print.spec.ts) và [kiểm thử end-to-end layout](../../../src/tests/e2e/layout.spec.ts). Kiểm thử tự động không đi qua hộp thoại in của hệ điều hành hay máy in thật.
