# Mẫu tài liệu và trường trộn

[English](templates-en.md) | [Tiếng Việt](templates-vi.md)

[Hướng dẫn plugin](../readme-vi.md#plugin-guides) | [Tích hợp host](../integrations/integration-vi.md)

`templates(options?)` (plugin ID `templates`) chèn fragment mẫu tĩnh và trường trộn, rồi điền trường bằng giá trị văn bản thuần. Plugin không cần dịch vụ host. `createEditor()` của SDK đăng ký plugin này mặc định với catalog rỗng, nên hãy truyền `templates({ ... })` của bạn để cấu hình. Mã nguồn: [plugin templates](../../../src/plugins/templates/src/index.ts) và [UI templates](../../../src/plugins/templates/src/ui.ts).

## Cấu hình

- `options.templates` là danh sách `StaticTemplate` dạng `{ id, title, html }`. Không có catalog thì không chèn được mẫu, nhưng chèn và điền trường vẫn hoạt động.
- `options.values` ánh xạ khóa sang giá trị văn bản thuần mặc định, dùng khi `fillMergeFields` không có đối số và để điền sẵn hộp thoại.
- HTML mẫu là fragment tĩnh. Khi chèn, fragment đi qua cùng parser, Schema, policy và giới hạn như mọi HTML khác; phần bị lọc được báo trong diagnostics. Mẫu không bao giờ chạy biểu thức, script hay truy vấn.

```ts
import { createEditor, exportResolved, previewMergeFields, templates } from '@wasm-editor/editor';

const result = await createEditor({
  element,
  html: '<p></p>',
  plugins: [templates({
    templates: [{
      id: 'letter',
      title: 'Letter',
      html: '<p>Hello <span data-node-type="merge_field" data-merge-key="person.name" data-fillable="true"></span></p>',
    }],
    values: { 'person.name': 'An & Bình' },
  })],
});
if (!result.ok) throw new Error(result.error.code);
const editor = result.value;

const inserted = editor.executeCommand('insertTemplate', 'letter');
if (!inserted.ok) throw new Error(inserted.error.code);
const filled = editor.executeCommand('fillMergeFields', JSON.stringify({ 'person.name': 'An & Bình' }));
if (!filled.ok) throw new Error(filled.error.code);

const preview = previewMergeFields(editor, { 'person.name': '<An>' });
if (!preview.ok) throw new Error(preview.error.code);
const output = exportResolved(editor, { 'person.name': '<An>' });
if (!output.ok) throw new Error(output.error.code);
```

`output.value.content` là HTML đã điền. Mọi command và helper đều trả `Result`: hãy kiểm tra `ok`, và giữ `error` cùng `diagnostics`, kể cả `preview.diagnostics` và `output.diagnostics`, khi lưu, hiển thị hoặc báo kết quả. Gọi `editor.destroy()` khi gỡ vùng gắn editor.

## Command và helper

| API hoặc command | Đầu vào | Kết quả |
| --- | --- | --- |
| `insertTemplate` | ID trong catalog | Fragment đã parse và lọc được chèn tại vùng chọn trong một transaction có Undo. ID không tồn tại trả `TEMPLATE_NOT_FOUND`. |
| `insertMergeField` | Khóa ổn định: chữ hoặc số Unicode, `_`, `-`, `:`, `.`, tối đa 256 byte UTF-8 | Atom trường trộn điền được chèn qua parser và core. Khóa sai trả `INVALID_MERGE_KEY`. |
| `fillMergeFields` | JSON object ánh xạ khóa sang chuỗi; không có đối số thì dùng `options.values` | Chỉ đổi thuộc tính `value` của các trường khớp trong một transaction có Undo. Tài liệu không có trường nào trả `MERGE_FIELDS_MISSING`. |
| `previewMergeFields(editor, values?)` | Editor và bộ giá trị mẫu tùy chọn | HTML đã chiếu giá trị, không đổi tài liệu. Giá trị thiếu giữ `{{key}}` và báo `MERGE_VALUE_MISSING`. |
| `exportResolved(editor, values?)` | Editor và bộ giá trị tùy chọn | HTML thuần với atom được thay bằng văn bản đã escape. Thiếu bất kỳ giá trị nào sẽ trả `MERGE_VALUES_MISSING`, không bao giờ thành công một phần. |

- Chèn mẫu và chèn trường bị từ chối (`INVALID_SELECTION`) khi không có vùng chọn văn bản, khi ở trong code block hoặc trong vùng được bảo vệ.
- `fillMergeFields` trả `READ_ONLY` và không đổi gì khi đầu vào có giá trị cho một trường không điền được hoặc tự mang cờ bảo vệ. Trường có khóa vắng trong đầu vào được giữ nguyên; nếu trường đó chưa có giá trị lưu, kết quả thành công kèm diagnostic `MERGE_VALUE_MISSING`.
- Giá trị là chuỗi thuần không chứa NUL, tối đa 1 MiB UTF-8 mỗi giá trị. Object, mảng, số ở vị trí giá trị hoặc JSON sai trả `INVALID_MERGE_VALUES`. Việc điền vẫn chịu quota HTML, snapshot và transaction của core, kể cả phần nở ra do escape. HTML chiếu ra giới hạn 10 MiB; vượt mức thì helper trả `QUOTA_EXCEEDED` thay vì cắt bớt.
- Chỉ đọc own property, nên khóa `__proto__` chỉ được tính khi là own property; dữ liệu kế thừa bị bỏ qua.
- Truyền `values` cho helper xem trước hoặc xuất nghĩa là dùng một bộ mẫu tường minh: khóa vắng được báo thiếu và không lấy giá trị nào khác. Không truyền `values` thì dùng `value` đã lưu trong từng atom. Chuỗi rỗng là giá trị hợp lệ. Một khóa có thể xuất hiện nhiều lần và được điền nhất quán. `{{...}}` trong giá trị chỉ là văn bản, không bao giờ là mã.
- Helper đọc HTML chuẩn từ core và thay các atom trường trộn hữu hạn bằng văn bản đã escape. Helper không parse HTML không tin cậy trong JavaScript, không tạo mô hình chỉnh sửa thứ hai và không kích hoạt media. Kết quả an toàn cho ngữ cảnh HTML fragment được hỗ trợ; host đặt nó vào JavaScript, CSS hoặc template engine khác phải tự encode theo ngữ cảnh đó. Xem [xuất bản lên CMS](../integrations/integration-vi.md#publishing-and-cms).

## Schema và round-trip

Core khai báo `merge_field` là inline atom `span`. `key` bắt buộc và dùng miền identifier, `value` là text tùy chọn, `fillable` là boolean tùy chọn. Như mọi node, trường có thể mang boolean chung `protected`. Ánh xạ HTML:

| Thuộc tính | HTML |
| --- | --- |
| `key` | `data-merge-key` |
| `value` | `data-merge-value` |
| `fillable` | `data-fillable` |
| `protected` | `data-protected` |

HTML chuẩn giữ các thuộc tính này và thêm văn bản fallback đã escape, là giá trị hoặc `{{key}}`, nên nơi đọc không cần runtime để hiển thị. Nội dung con tùy ý trong HTML nhập không bao giờ thay thế giá trị đã khai báo. HTML, Markdown qua raw HTML và snapshot giữ khóa, giá trị và cờ. Khai báo nằm trong [Schema của core](../../../src/core/src/schema.rs).

## Vùng được bảo vệ và trường điền được

`data-protected="true"` trên node cha khóa nội dung và cấu trúc ở core, áp dụng cho cả command lẫn `dispatch`. Ngoại lệ duy nhất là Step `SetAttributes` trên một atom trường trộn đã có `fillable=true`, chỉ thay hoặc xóa `value` và giữ nguyên mọi thuộc tính còn lại. Ngoại lệ này không cho đổi khóa hay cờ, xóa node cha được bảo vệ, thêm trường vào vùng bị khóa hay sửa chữ cố định. Trường tự mang `protected=true` không điền được. Chế độ chỉ đọc toàn editor chặn mọi thao tác ghi, kể cả điền trường. Transaction có một Step vi phạm bị từ chối toàn bộ. Đây là quy tắc biên tập, không phải tài khoản, quyền hay kiểm soát truy cập. Ngoại lệ được thực thi trong [transaction của core](../../../src/core/src/transaction.rs).

## Hộp thoại

**Templates and fields** mở hộp thoại native **Templates and merge fields** gồm ô chọn mẫu, ô nhập khóa trường, textarea **Merge values JSON**, các nút **Insert template**, **Insert merge field**, **Apply field values**, **Preview values**, **Export resolved HTML**, cùng vùng `status` và `alert` cho kết quả.

- **Preview values** dựng một content view riêng qua API công khai, cùng Schema và renderer an toàn, đồng thời hiện HTML trong ô chỉ đọc **Resolved HTML preview**. Bản xem trước không sửa tài liệu và không khởi động trình phát media; ảnh vẫn tuân theo policy của Schema. Node view tùy biến không chạy ở đây; tài liệu có atom tùy biến sẽ báo `PREVIEW_CUSTOM_RENDERER_UNAVAILABLE` thay vì coi như đã render đầy đủ.
- **Export resolved HTML** chỉ tạo kết quả khi có đủ mọi giá trị, sau đó focus và chọn sẵn kết quả để sao chép. Xem trước và xuất HTML không sửa tài liệu. **Insert template**, **Insert merge field** và **Apply field values** đều sửa tài liệu; xem [các thao tác của hộp thoại](../../../src/plugins/templates/src/ui.ts).
- Thao tác chèn gắn với vùng chọn và revision lúc mở hộp thoại. Nếu tài liệu đã đổi từ nơi khác, thao tác chèn bị từ chối với `STALE_REVISION`.
- Escape hoặc **Close** trả focus về nút mở. Đóng hộp thoại hoặc hủy editor sẽ giải phóng content view, handle, subscription và listener; kết quả xem trước đến muộn bị bỏ qua.

Plugin này không có slash menu, mention hay dịch vụ host.

## Nơi tra cứu

[Hợp đồng template của core](../../../src/core/tests/templates_contract.rs), [kiểm thử command](../../../src/plugins/templates/tests/commands.test.ts) và [kiểm thử UI](../../../src/plugins/templates/tests/ui.spec.ts) bao phủ escape và giá trị thiếu, round-trip, Undo và Redo, việc cấm đổi khóa, cờ hoặc cấu trúc, chế độ chỉ đọc, tính nguyên khối và luồng hộp thoại.
