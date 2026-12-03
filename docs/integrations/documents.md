# Nhập DOCX và DOTX

`documentImport(adapter)` là plugin tùy chọn. Import từ `src/plugins/import/src/index.ts`; các kiểu công khai nằm ở `contract.ts`. `DocumentAdapter.convert(input, context)` nhận chính `Blob`/`File` do người dùng chọn, tên và `format: 'docx' | 'dotx'`. Không diễn giải extension là bằng chứng định dạng an toàn: converter phải xác minh package thực.

## Callback thật và cấu hình

```ts
import { createDocumentsEditor } from '../../src/examples/host-integration/src/documents';
import type { DocumentAdapter } from '../../src/plugins/import/src/index';

export async function mountDocuments(element: HTMLElement, configuredConverter: DocumentAdapter) {
  return createDocumentsEditor({ element, html: '<p></p>' }, configuredConverter);
}
```

`configuredConverter` là implementation của host, không phải endpoint mặc định hoặc converter giả. Nếu cần ảnh, host truyền schema có `policy.image_origins` hoặc `base_url` phù hợp vào consumer trước khi tạo editor.

API: `importer.importFile({file, name, format}, {signal?, onProgress?})` trả `Promise<Result<ConvertedDocument>>`; `cancel()` hủy lời gọi hiện tại; `destroy()` chặn mọi lời gọi sau. UI chỉ bắt đầu khi người dùng chọn tệp và nhấn nhập. Format phải khớp `.docx`/`.dotx`, Blob phải có dữ liệu.

## Kết quả và tài sản

Converter trả `{html, assets}` trong `Result`, kèm diagnostics về mất mát định dạng. `assets` dùng metadata `Asset` chung với asset manager. Host phải lưu ảnh nhúng qua pipeline tài sản của host và trả ID bền vững, MIME, kích thước, tên và URL HTTPS bền. Mỗi `img` phải có `data-asset-id` và `src` khớp metadata. URL không được có credentials, query token, fragment hoặc thời hạn; không dùng `blob:`/`data:` hoặc SVG. Plugin không lưu Blob/secret trong tài liệu. Converter không trả `srcset`; host có thể bổ sung variants bằng asset pipeline sau.

Plugin kiểm metadata, origin theo schema và đưa HTML nguyên bản qua `CommandOperation.content` với parser/policy core. Không gắn HTML converter vào vùng editor bằng `innerHTML`. Tất cả nội dung được nhập trong một thao tác Undo; lỗi core, read-only, hủy hoặc stale không được báo thành công. Kết quả gồm diagnostics của host và core. Không bảo đảm bảo toàn mọi style hoặc định dạng Office.

## Trách nhiệm an toàn bắt buộc của converter

Hợp đồng `convert` bắt buộc chặn macro, XML entity/DTD, nội dung chủ động, bom nén/giải nén và mọi external fetch tự động. Áp trần số entry, kích thước nén/giải nén, tỷ lệ nén, kích thước XML, độ sâu, thời gian và tài nguyên trước khi xử lý; từ chối đường dẫn traversal/symlink và liên kết ngoài. Không chạy macro, tải liên kết ảnh/relationship ngoài hoặc dùng parser XML cho phép entity expansion. Host quy định quota và trả lỗi/diagnostics rõ ràng, không trả fragment thành công khi kiểm an toàn thất bại.

Callback phía browser không chứng minh các bảo đảm này; sanitizer HTML không bảo vệ bộ giải nén/XML của converter. Fixture tổng hợp không thay cho kiểm converter thật. Cần host cung cấp package lành tính và package bị cấm/vượt quota, asset output, diagnostics và log đã loại secret trước khi nghiệm thu.

Các mã lỗi plugin có tiền tố `IMPORT_`: `NOT_MOUNTED`, `ALREADY_MOUNTED`, `DESTROYED`, `UNAVAILABLE`, `INVALID_INPUT`, `INVALID_OUTPUT`, `INVALID_PROGRESS`, `PROGRESS_FAILED`, `ADAPTER_FAILED`, `CANCELLED`, `STALE`, `ASSET_POLICY`, `NOT_READY`. Lỗi của host/core được trả trong `Result` nếu đúng cấu trúc. Bằng chứng tích hợp thật: **đang chờ**.
