# Plugin quản lý tài sản

[English](asset-manager-en.md) | [Tiếng Việt](asset-manager-vi.md)

[Hướng dẫn plugin](../readme-vi.md#plugin-guides) | [Tích hợp host](../integrations/integration-vi.md)

[`assetManager(adapter)`](../../../src/plugins/asset-manager/src/index.ts) kết nối editor với kho tài sản do ứng dụng của bạn sở hữu. [Hợp đồng](../../../src/plugins/asset-manager/src/contract.ts) định nghĩa đầu vào, metadata, tiến độ và kết quả. SDK export `assetManager` cùng các kiểu `Asset`, `AssetAdapter` và `AssetManager`; các kiểu còn lại của hợp đồng truy cập được qua những kiểu này, ví dụ `Parameters<NonNullable<AssetAdapter['list']>>[0]`.

Plugin này không nằm trong `defaultPlugins`. Không có plugin thì không có UI tài sản. Factory không đăng ký endpoint, backend hay secret và không gửi request nào khi được tạo. Dialog gọi `list` khi mở; mọi thao tác khác đều bắt đầu từ hành động của người dùng. Blob, thông tin xác thực và trạng thái tác vụ không bao giờ được serialize vào tài liệu.

## Đăng ký plugin

```ts
import { assetManager, createEditor, type AssetAdapter } from '@wasm-editor/editor';

export async function mountWithAssets(element: HTMLElement, adapter: AssetAdapter) {
  const manager = assetManager(adapter);
  const result = await createEditor({ element, plugins: [manager] });
  if (!result.ok) {
    manager.destroy();
    throw new Error(result.error.code);
  }
  return result.value;
}
```

`setup` thêm nút `Assets` vào toolbar và dialog quản lý. `editor.destroy()` chạy cleanup của plugin, cleanup này cũng hủy manager. Profile toolbar mặc định không đặt `assets`; xem [danh mục nút](../readme-vi.md#button-catalog). Muốn chèn ảnh cần plugin image chuẩn và schema có policy ảnh cho phép origin chứa tài sản của bạn. Mỗi editor dùng một instance manager riêng.

## Capability và phương thức

Mỗi phương thức trên `AssetAdapter` là tùy chọn và khai báo một capability. `manager.capabilities` là bản đồ boolean chỉ đọc, được cố định khi tạo manager, vì vậy hãy giữ nguyên các phương thức của adapter trong suốt vòng đời instance. Gọi capability mà adapter không cung cấp sẽ trả `ASSET_UNAVAILABLE`, không bao giờ trả thành công giả.

| Phương thức | Đầu vào | Giá trị trong `Result` |
| --- | --- | --- |
| `list(query?, options?)` | Cursor, giới hạn, thư mục, MIME type | `AssetPage`: danh sách tài sản và cursor tiếp theo |
| `search(query, options?)` | Như `list`, thêm `text` | `AssetPage` |
| `select(query?, options?)` | Bộ lọc cho picker của host | `Asset` |
| `upload(input, options?)` | `{ file: Blob, name, folderId? }` | `Asset` |
| `rename(id, name, options?)` | ID bền và tên mới | `Asset` |
| `delete(id, options?)` | ID bền | `{ id }` |
| `transform(id, operations, options?)` | Crop, xoay 90/180/270 độ, lật, đổi kích thước, nén | `Asset` |
| `variants(id, requests, options?)` | Tên, chiều rộng, chiều cao, MIME type và quality tùy chọn | Danh sách `AssetVariant` |

Mọi phương thức trả `Promise<Result<T>>` và chuyển nguyên lỗi có kiểu cùng diagnostics do adapter trả về. Adapter throw hoặc reject sẽ tạo `ASSET_ADAPTER_FAILED`; thông điệp exception không được chuyển ra ngoài vì có thể chứa secret. Hãy làm sạch diagnostics trước khi trả về. Nếu callback tiến độ của bên gọi throw, tác vụ kết thúc với `ASSET_PROGRESS_FAILED`.

## Metadata tài sản

`Asset` có `id`, `name`, `mimeType`, `size` tính bằng byte, `url`, `width` và `height` tùy chọn, `expiresAt` tùy chọn và `variants` tùy chọn. Mỗi biến thể có ID bền riêng. Không dùng URL có hạn làm danh tính của tài sản: tài liệu lưu `asset_id`, và URL phải còn hiệu lực chừng nào nội dung đã xuất bản còn tham chiếu tới nó.

Dịch vụ của bạn xác minh MIME type, kích thước và quyền truy cập. Đuôi tệp hoặc MIME type do trình duyệt báo không chứng minh tệp an toàn. `quality` nằm trong khoảng 0 tới 1; crop và đổi kích thước dùng pixel. Từ chối phép biến đổi hoặc giá trị không hỗ trợ bằng `Result` lỗi kèm diagnostics.

## Tiến độ, hủy và kết quả cũ

Mỗi lần gọi adapter nhận `AssetContext` gồm `signal` và `progress({ loaded, total?, phase? })`. Với upload, `loaded` và `total` là số byte; với tác vụ khác, dùng một đơn vị nhất quán cho mỗi phase. Bên gọi truyền `AssetOptions` gồm `signal`, `onProgress` và `key`.

`key` mặc định là tên phương thức và xác định một lane. Lời gọi mới trong cùng lane lập tức kết thúc lời gọi trước bằng `ASSET_STALE` và abort signal của nó. Dùng key riêng cho các upload song song. Dùng chung một key cho `list`, `search` và `select` trong một phiên picker để request mới thay thế request cũ giữa các phương thức.

- `cancel(key)` hủy một lane; `cancel()` hủy mọi tác vụ đang theo dõi. Cả hai không trả giá trị; promise đang chờ của mỗi tác vụ bị hủy sẽ kết thúc với `ASSET_CANCELLED`.
- Signal bên ngoài cũng tạo `ASSET_CANCELLED`. Signal đã abort từ trước sẽ không tới adapter.
- `destroy()` kết thúc mọi tác vụ bằng `ASSET_DESTROYED` và từ chối mọi lời gọi sau đó. Gọi lại nhiều lần vẫn an toàn.
- Promise trả về luôn kết thúc, kể cả khi adapter không hợp tác. Phản hồi, rejection và tiến độ đến muộn bị bỏ qua. Các instance manager không chia sẻ trạng thái.

Abort không hoàn tác được tác dụng phụ mà server đã chấp nhận. Dịch vụ của bạn phải thực sự dừng, hoặc đối soát sau đó, các thao tác upload, transform và delete. Dialog dùng lane và signal riêng: nó hủy lane này khi đóng hoặc khi tài liệu thay đổi, và việc đóng dialog không hủy các lane mà UI riêng của bạn đang dùng. Cleanup do `setup` trả về gọi `destroy()` khi editor bị hủy.

## Ranh giới tài liệu và UI

[Dialog](../../../src/plugins/asset-manager/src/ui.ts) có list và search kèm phân trang, upload, chọn qua picker của bạn, đổi tên, xóa sau khi xác nhận, crop, xoay, lật, đổi kích thước, nén và biến thể responsive. Tiến độ, hủy, lỗi và diagnostics phản ánh kết quả adapter trả về. Control của capability bạn không cung cấp bị vô hiệu hóa. Dialog chỉ hiển thị tên và metadata: không preview ảnh và không request URL ảnh từ kết quả list. Dialog từ chối upload SVG, và nút Insert chỉ bật khi tài sản được chọn có MIME type `image/*` khác SVG.

Khi mở, dialog ghi lại revision của tài liệu và vùng chọn. Mọi sự kiện `documentChange` đánh dấu phiên đã cũ và chặn chèn, kể cả khi `setHTML` hoặc `setState` đưa revision về giá trị cũ. Dialog cũng kiểm tra `getCommandState('insertAssetImage')` trước các tác vụ và trước khi chèn, nên editor ở chế độ chỉ đọc không chèn được.

Khi chèn, dialog kiểm tra revision, khôi phục vùng chọn bằng một transaction không có bước sửa nội dung, rồi gọi `insertAssetImage` với `src`, `asset_id`, alt text, kích thước và `{ url, width }` của từng biến thể. Core áp dụng policy URL, allow-list origin, giới hạn và `srcset`; plugin không có sanitizer thứ hai. Nếu core từ chối, dialog vẫn mở và báo lỗi.

Xóa ảnh khỏi tài liệu không bao giờ gọi `delete`. Xóa khỏi kho là thao tác riêng, yêu cầu người dùng xác nhận, vì tài sản có thể đang được dùng ở nơi khác. Ứng dụng của bạn chịu trách nhiệm về quyền, vòng đời kho và thông tin truy cập.

## Kiểm thử trong repo này

- Hợp đồng adapter: `pnpm exec vitest run --config src/tools/config/vitest.config.ts src/plugins/asset-manager/tests/contract.test.ts` ([`contract.test.ts`](../../../src/plugins/asset-manager/tests/contract.test.ts)).
- Dialog trên trình duyệt: `pnpm exec playwright test --config src/plugins/asset-manager/tests/playwright.config.ts` ([`ui.spec.ts`](../../../src/plugins/asset-manager/tests/ui.spec.ts)).

Cả hai dùng adapter tổng hợp để cô lập ranh giới host. Chúng bao phủ dialog, thao tác tài liệu thật, lỗi, diagnostics, hủy, kết quả muộn, thay tài liệu và cleanup. Chúng không chứng minh backend thật, upload hay transform thật, hoặc tích hợp host của riêng bạn; hãy kiểm thử những phần đó với dịch vụ của bạn.
