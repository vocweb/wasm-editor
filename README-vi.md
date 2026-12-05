# Wasm Editor

[English](README.md) | [Tiếng Việt](README-vi.md)

Wasm Editor là trình soạn thảo HTML trực quan có lõi Rust/WebAssembly. Bạn có thể nhúng vào CMS, biểu mẫu hoặc ứng dụng web khác. Editor chạy trong trình duyệt, không yêu cầu React hay Vue.

![Wasm Editor với toolbar ba hàng mặc định](docs/guides/images/wasm-editor.png)

## Video giới thiệu

[![Video giới thiệu Wasm Editor](docs/guides/images/wasm-editor-intro-vi-poster.jpg)](docs/files/marketing/video/wasm-editor-intro-vi.mp4)

## Chức năng

- Định dạng văn bản với tiêu đề, phông chữ, màu, danh sách và căn chỉnh.
- Chèn liên kết, hình ảnh, bảng, khối mã và ký tự đặc biệt.
- Tìm kiếm nội dung, sửa mã HTML và xuất HTML cho ứng dụng.
- Xếp nút toolbar thành nhóm trong một đến ba hàng bằng profile JSON khi build. Mặc định có ba hàng; công cụ không đủ chỗ vẫn nằm trong More tools.
- Dùng editor trong HTML thuần, trang do PHP phục vụ, React hoặc Vue.

Ứng dụng của bạn xử lý lưu trữ, xác thực và kiểm tra dữ liệu phía server. Nhúng media, quản lý tài sản, nhập tài liệu, kiểm tra chính tả và ngữ pháp, cùng mention cần cấu hình từ host hoặc adapter tùy chọn.

## Bắt đầu

Làm theo [hướng dẫn bắt đầu nhanh](docs/guides/quickstart-vi.md) để cài công cụ, build package và nhúng editor vào một trang HTML độc lập. Bạn có thể soạn thảo và xuất HTML với cấu hình mặc định.

Khi cần tùy chỉnh:

- [Tài liệu cấu hình và tích hợp](docs/guides/readme-vi.md): yêu cầu build, tùy chọn SDK, plugin, danh mục nút đầy đủ, ví dụ framework và triển khai.
- [Profile toolbar](docs/guides/profiles/profile-vi.md): chọn profile, xếp hàng và nhóm, xử lý lỗi cấu hình.
- [Nhúng editor và tích hợp dịch vụ host](docs/guides/integrations/integration-vi.md): vòng đời HTML/PHP/React/Vue, nhập tài liệu, kiểm tra chính tả và ngữ pháp, mention và xuất bản nội dung lên CMS.
- [Hướng dẫn plugin](docs/guides/readme-vi.md#plugin-guides): cấu hình công cụ soạn thảo, tài sản, tính năng tài liệu và plugin tự tạo.

## Trạng thái phát hành

Gói hiện tại là bản ứng viên để tích hợp. Coverage, fuzz đầy đủ cho bản phát hành và bằng chứng regression/CI đầy đủ vẫn còn chờ trước khi phát hành chính thức.

## Trước khi đóng góp

Không commit thông tin xác thực, giá trị môi trường thật, địa chỉ dịch vụ riêng, trạng thái đăng nhập trình duyệt hoặc bản ghi chẩn đoán. Dùng tên miền dành riêng cho ví dụ và đường dẫn có thể dùng trên nhiều máy trong tài liệu. Chỉ chia sẻ mẫu `.env.example` và `.env.*.example` đã bỏ dữ liệu nhạy cảm; `.env.dev` cũng là cấu hình cục bộ.

Toàn bộ nội dung trong `docs/guides/`, kể cả các tài nguyên đi kèm, được dùng để phân phối công khai. Đặt ghi chú nội bộ ngoài thư mục này.

Repository bỏ qua các dạng credential cục bộ phổ biến, cấu hình agent, trạng thái xác thực trình duyệt, log và artifact kiểm thử. Gitignore không bảo vệ file đã được theo dõi, không xóa dữ liệu khỏi lịch sử Git và không lọc nội dung archive source hoặc package. Cần kiểm tra riêng file staged và nội dung bản phát hành. Nếu đã commit credential, thu hồi hoặc thay mới trước khi phối hợp dọn lịch sử.

Bước build Wasm release ánh xạ đường dẫn workspace và toolchain cục bộ sang đường dẫn build trung tính, kể cả vị trí panic. Chạy `pnpm build:wasm` và `pnpm build:packages` để tạo lại cả Wasm lẫn SDK trước khi phân phối; sửa `.gitignore` hoặc script build không làm sạch binary cũ.

## Giấy phép

Wasm Editor dùng [Apache-2.0](LICENSE). Khi phân phối package, giữ các tệp giấy phép, thông báo phụ thuộc và mã nguồn tương ứng MPL.
