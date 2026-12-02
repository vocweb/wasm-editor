# Wasm Editor

[English](README-en.md) | [Tiếng Việt](README-vi.md)

Wasm Editor là trình soạn thảo HTML trực quan có lõi Rust/WebAssembly. Bạn có thể nhúng vào CMS, biểu mẫu hoặc ứng dụng web khác. Editor chạy trong trình duyệt, không yêu cầu React hay Vue.

![Wasm Editor với toolbar ba hàng mặc định](docs/guides/images/wasm-editor.png)

## Chức năng

- Định dạng văn bản với tiêu đề, phông chữ, màu, danh sách và căn chỉnh.
- Chèn liên kết, hình ảnh, bảng, khối mã và ký tự đặc biệt.
- Tìm kiếm nội dung, sửa mã HTML và xuất HTML cho ứng dụng.
- Xếp nút toolbar thành nhóm trong một đến ba hàng bằng profile JSON khi build. Mặc định có ba hàng; công cụ không đủ chỗ vẫn nằm trong More tools.
- Dùng editor trong HTML thuần, trang do PHP phục vụ, React hoặc Vue.

Ứng dụng của bạn xử lý lưu trữ, xác thực và kiểm tra dữ liệu phía server. Nhúng media, quản lý tài sản, nhập tài liệu, kiểm tra chính tả và ngữ pháp, cùng mention cần cấu hình từ host hoặc adapter tùy chọn.

## Bắt đầu

Làm theo [hướng dẫn bắt đầu nhanh](docs/guides/QUICKSTART-vi.md) để cài công cụ, build package và nhúng editor vào một trang HTML độc lập. Bạn có thể soạn thảo và xuất HTML với cấu hình mặc định.

Khi cần tùy chỉnh:

- [Tài liệu cấu hình và tích hợp](docs/guides/README-vi.md): yêu cầu build, tùy chọn SDK, plugin, danh mục nút đầy đủ, ví dụ framework và triển khai.
- [Profile toolbar](docs/guides/profiles/PROFILE-vi.md): chọn profile, xếp hàng và nhóm, xử lý lỗi cấu hình.

## Trạng thái phát hành

Gói hiện tại là bản ứng viên để tích hợp. Coverage, fuzz đầy đủ cho bản phát hành và bằng chứng regression/CI đầy đủ vẫn còn chờ trước khi phát hành chính thức.

## Giấy phép

Wasm Editor dùng [Apache-2.0](LICENSE). Khi phân phối package, giữ các tệp giấy phép, thông báo phụ thuộc và mã nguồn tương ứng MPL.
