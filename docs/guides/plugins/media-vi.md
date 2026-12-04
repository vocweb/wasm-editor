# Plugin media: audio, video và nội dung nhúng

[English](media-en.md) | [Tiếng Việt](media-vi.md)

[Hướng dẫn plugin](../readme-vi.md#plugin-guides) | [Tích hợp host](../integrations/integration-vi.md)

[`media(options?)`](../../../src/plugins/media/src/index.ts) cung cấp các command `insertAudio`, `insertVideo` và `insertEmbed`. SDK đưa `media()` vào `defaultPlugins` mà không có provider và với `autoLoad: false`, nên audio và video dùng được ngay còn `insertEmbed` bị vô hiệu hóa cho tới khi bạn cấu hình provider. Tùy chọn và giá trị mặc định nằm trong [cấu hình plugin chuẩn](../readme-vi.md#sdk-configuration).

## Chỉ tải sau khi người dùng đồng ý

Tài liệu lưu `src`, `media_type` (`audio`, `video` hoặc `embed`) và, khi có, `title`, `provider` và `asset_id` ([schema](../../../src/core/src/schema.rs)). HTML xuất mô tả media bằng `<figure data-node-type="media">` với các thuộc tính `data-media-*` và một liên kết dự phòng tới nguồn; nội dung xuất bản thêm dòng trạng thái và nút `Load media`. Cả hai đều không chứa player, iframe hay `src` mà trình duyệt sẽ tải. Việc player đã được tải hay chưa chỉ là trạng thái của View; nó không bao giờ được ghi vào snapshot hoặc HTML.

[Bộ điều khiển media](../../../src/browser/src/content/media.ts) chỉ tạo phần tử audio, video hoặc iframe sau khi người dùng bấm `Load media`, cả trong editor lẫn trên trang đã xuất bản. Trước đó, trình duyệt không request metadata, poster hay thumbnail. Allow-list origin chỉ cho phép một đích đến; nó không cấp quyền tải. `autoLoad: true` khiến editor tự bấm `Load media` thay người dùng, vì vậy chỉ bật khi đó là quyết định tường minh của host. Trang đã xuất bản không có chế độ tự tải: [`enhanceContentMedia`](../../../src/editor/src/content.ts) từ `@wasm-editor/editor/content` luôn chờ người dùng.

## Policy URL và provider

URL media chỉ được tải khi không chứa username hoặc password, dùng HTTPS hoặc cùng origin với base URL, và origin của nó trùng origin của base URL hoặc nằm trong `policy.media_origins` của schema. Đăng ký provider không cấp quyền truy cập URL. Cấu hình schema đầy đủ theo [cấu hình plugin chuẩn](../readme-vi.md#sdk-configuration); với trang đã xuất bản, truyền base URL tin cậy và các origin được phép cho `enhanceContentMedia` như trong [Xuất bản lên CMS](../integrations/integration-vi.md#publishing-and-cms). Cả hai đều không đọc quyền từ HTML đã lưu.

```ts
import { createEditor, media } from '@wasm-editor/editor';

const result = await createEditor({
  element,
  schema: schemaJSON,
  plugins: [media({
    providers: [{
      id: 'company-video',
      origin: 'https://video.example.org',
      embedURL: source => new URL(`/embed${source.pathname}`, source.origin),
    }],
  })],
});
if (!result.ok) throw new Error(result.error.code);
```

`schemaJSON` là schema đầy đủ của bạn, và `policy.media_origins` của nó có `https://video.example.org`. Gọi `result.value.destroy()` khi editor bị gỡ. Plugin `media` bạn truyền vào thay thế plugin mặc định vì cả hai dùng chung ID `media`. `embedURL` là callback tin cậy của host; không có mã nào lấy từ tài liệu. Command embed chỉ nhận URL có origin trùng một provider đã cấu hình, nếu không sẽ trả `MEDIA_PROVIDER_REQUIRED`. URL do `embedURL` trả về phải giữ origin của provider và qua cùng policy đó. Iframe không có `srcdoc`, dùng `sandbox="allow-scripts allow-presentation"` và không gửi referrer (`no-referrer`). Không có provider thì `insertEmbed` không khả dụng, còn nội dung nhúng sẵn có vẫn giữ liên kết dự phòng.

## Vòng đời và dịch vụ

`media()` không tạo backend, kho tài sản hay UI upload, và không gửi request dịch vụ nào. Lưu trữ tài sản thuộc về [plugin quản lý tài sản](asset-manager-vi.md) tùy chọn. Hủy View, hoặc thay hay xóa node, sẽ dừng và giải phóng player. Nạp lại nội dung đưa mọi card về trạng thái chưa tải.

[`src/tests/e2e/assets-media.spec.ts`](../../../src/tests/e2e/assets-media.spec.ts) dùng các file media cục bộ thật để kiểm tra rằng không có request nào trước khi bấm `Load media` và việc tải bắt đầu sau đó. Kiểm thử này không kiểm tra dịch vụ media thật nào.
