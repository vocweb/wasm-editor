# Ảnh

[English](image-en.md) | [Tiếng Việt](image-vi.md)

[Hướng dẫn plugin](../readme-vi.md#plugin-guides) | [Tích hợp host](../integrations/integration-vi.md)

Plugin [`image()`](../../../src/plugins/image/src/index.ts), ID plugin `image`, cung cấp ảnh block và ảnh inline với URL, văn bản thay thế, tiêu đề, liên kết, chú thích và chiều rộng. Đây là plugin chuẩn của SDK, không có tùy chọn factory và không cần backend. Tài liệu chỉ lưu tham chiếu; ứng dụng của bạn lưu trữ và phục vụ tệp ảnh.

## Policy URL

Core kiểm tra mọi URL ảnh khi chốt thay đổi, dựa trên `policy` trong [Schema](../readme-vi.md#sdk-configuration) của editor:

- Chỉ chấp nhận URL `http` và `https`. URL tương đối được giải theo `policy.base_url`, hoặc được chấp nhận ở dạng tương đối khi không đặt URL cơ sở.
- URL tuyệt đối phải cùng origin với `policy.base_url` hoặc có trong `policy.image_origins`. Mỗi origin trong danh sách phải là một origin `https` chính xác.
- URL `data:` và `blob:`, URL bắt đầu bằng `//`, URL có thông tin xác thực và URL có ký tự điều khiển đều bị từ chối.

Cấu hình origin bằng cách truyền JSON Schema đầy đủ trong tùy chọn `schema`; xem [`Schema`](../../../src/browser/src/api/types.ts). Không đưa thông tin xác thực vào URL ảnh.

## Chèn và chỉnh sửa

```js
const inserted = editor.executeCommand('insertImage', '/images/illustration.png');
if (!inserted.ok) console.error(inserted.error.code);
```

Sau khi chèn, caret nằm trong đoạn văn sau ảnh. Nhấp vào ảnh vừa chèn để chọn ảnh trước khi chạy lệnh tiếp theo:

```js
const alt = editor.executeCommand('imageAlt', 'Sales by quarter');
if (!alt.ok) console.error(alt.error.code);
```

`insertImage` chèn ảnh block; lệnh tách khối tại vùng chọn và giữ nội dung cùng mark ngoài vùng chọn. `insertInlineImage` thay vùng chọn trong một khối chữ bằng ảnh inline. Core từ chối cấu trúc hoặc URL không hợp lệ trước khi chốt, và mỗi lần chèn là một bước Undo.

Nhấp vào ảnh để chọn, sau đó dùng các lệnh dưới đây từ toolbar hoặc `executeCommand`. Lệnh cần ảnh đang chọn sẽ trả `IMAGE_REQUIRED` nếu chưa chọn ảnh.

| Lệnh | Hành vi |
| --- | --- |
| `imageURL` | Đổi nguồn ảnh. Đổi nguồn sẽ gỡ ID tài sản và các nguồn responsive của ảnh tài sản. |
| `imageAlt` | Đặt văn bản thay thế. Giá trị rỗng giữ `alt=""` cho ảnh trang trí. |
| `imageTitle` | Đặt tiêu đề; giá trị rỗng gỡ tiêu đề. |
| `imageLink`, `imageLinkTarget` | Gắn liên kết cho ảnh; liên kết rỗng gỡ cả liên kết lẫn target. Target nhận `_self` hoặc `_blank`. |
| `imageWidth` | Số nguyên từ 1 đến 10000 pixel, nếu không thì trả `INVALID_IMAGE_SIZE`. Khi đã biết cả chiều rộng lẫn chiều cao, chiều cao được co giãn để giữ tỷ lệ đã khai báo; nếu không, chiều cao bị gỡ và trình duyệt dùng tỷ lệ tự nhiên. Không cần kéo để đổi kích thước. |
| `imageCaption` | Đặt chú thích cho ảnh block; giá trị rỗng gỡ chú thích. Ảnh inline trả `BLOCK_IMAGE_REQUIRED`. |
| `imageInline` | Chuyển ảnh block thành ảnh inline. Chú thích sẵn có trở thành đoạn văn phía sau và kết quả kèm chẩn đoán `IMAGE_CAPTION_MOVED`. Undo khôi phục figure. |
| `imageBlock` | Chuyển ảnh inline thành ảnh block, tách đoạn văn hoặc tiêu đề chứa ảnh. |
| `removeImage` | Xóa ảnh đang chọn. |

Gõ hoặc xóa khi đang chọn ảnh sẽ thay thế ảnh đó.

## Ảnh tài sản

`insertAssetImage` là điểm chèn dành cho plugin tài sản tùy chọn hoặc mã của host. Giá trị là một chuỗi JSON:

```js
const asset = JSON.stringify({
  src: 'https://images.example/chart.png',
  asset_id: 'chart-2026',
  alt: 'Sales chart',
  width: 1600,
  height: 900,
  variants: [{ url: 'https://images.example/chart-800.png', width: 800 }],
});
const result = editor.executeCommand('insertAssetImage', asset);
if (!result.ok) console.error(result.error.code);
```

`src` và `asset_id` là chuỗi bắt buộc; `alt`, `width` và `height` là tùy chọn. `variants` chứa tối đa 16 ứng viên, mỗi ứng viên có URL không chứa dấu cách hay dấu phẩy và chiều rộng nguyên từ 1 đến 10000. Đầu vào sai định dạng trả `INVALID_ASSET`. Mọi ứng viên đều đi qua cùng policy URL ảnh, nên origin trong ví dụ phải được cho phép trong `policy.image_origins`. Lệnh này không bỏ qua bước kiểm tra của core.

## Đầu ra

Ảnh block được ghi thành `<figure>`, chú thích dùng `<figcaption>`. Ảnh có liên kết được ghi thành `<a rel="noopener noreferrer"><img ...></a>`. ID tài sản bền vững được ghi vào `data-asset-id`. Tài liệu không bao giờ lưu tệp nhị phân hay bản xem trước dạng blob.

## Bằng chứng hành vi

- [Kiểm thử unit](../../../src/plugins/image/tests/commands.test.ts) chạy lệnh trên core Wasm thật: chèn block và Undo, đổi kích thước, giữ chú thích, và chèn ảnh tài sản với nguồn responsive đã được kiểm tra.
- [Kiểm thử trình duyệt](../../../src/tests/e2e/assets-media.spec.ts) bao phủ luồng ảnh trong editor.
