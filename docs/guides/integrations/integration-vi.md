# Nhúng editor và kết nối dịch vụ host

[English](integration-en.md) | [Tiếng Việt](integration-vi.md)

[Tài liệu kỹ thuật](../readme-vi.md) | [Bắt đầu nhanh](../quickstart-vi.md) | [Giới thiệu dự án](../../../README-vi.md)

Bạn có thể nhúng SDK vào HTML, PHP, React hoặc Vue và kết nối dịch vụ host tùy chọn để nhập DOCX/DOTX, kiểm tra chính tả và ngữ pháp hoặc mention. Với CMS, SDK có API xuất bản và hiển thị nội dung. Ứng dụng chịu trách nhiệm về backend, tài khoản, phân quyền và thông báo; editor không kèm dịch vụ AI.

Kiểu dữ liệu và doc comment trong các file nguồn được liên kết là hợp đồng chính thức; hướng dẫn này giải thích trách nhiệm và ranh giới xung quanh hợp đồng đó.

<a id="embedding"></a>

## HTML, PHP, React và Vue

Dùng package SDK đã build trong ứng dụng, không tạo alias tới source của repository. [Hướng dẫn build và đóng gói](../readme-vi.md#2-build-và-đóng-gói) giải thích cách tạo tarball và đặt `EDITOR_REPO`, `EDITOR_TARBALL`. Chỉ cài vào dự án demo hoặc dự án bạn chủ động muốn thay đổi. Giữ phiên bản framework và lockfile của host; các ví dụ không cần provider hay lớp dependency injection riêng.

Các ví dụ tạo tài liệu có thể chỉnh sửa và xuất HTML khi bấm Xuất HTML. Chúng kiểm tra `Result.ok`, hiển thị lỗi khởi tạo và lỗi SDK dưới dạng văn bản, rồi đưa HTML xuất ra vào giá trị textarea. Ví dụ không có autosave, endpoint lưu, cơ sở dữ liệu hay dịch vụ host. Ứng dụng của bạn tự cung cấp việc lưu trữ. Để hiển thị bài viết đã xuất bản, xem [Xuất bản lên CMS](#publishing-and-cms).

<a id="html"></a>

### HTML thuần

Làm theo [Chạy không cần bundler](../readme-vi.md#5-chạy-không-cần-bundler) để chép [ví dụ HTML](../../../src/examples/html/) ra ngoài repository, cài tarball và phục vụ trang bằng Python 3. Bản chép riêng tránh resolve nhầm package workspace. Mở URL HTTP, không dùng `file://`. Server Python chỉ dành cho phát triển cục bộ.

Ví dụ import trực tiếp `node_modules/@wasm-editor/editor/dist/editor.js`, nên không cần bundler hay import map. Với ứng dụng dùng bundler, dùng entry công khai `@wasm-editor/editor`. SDK tự tải stylesheet UI và nội dung trong shadow root riêng; không cần import CSS UI toàn cục.

Mỗi wrapper giữ ref riêng cho editor, nút, trạng thái và phần tử đầu ra. Khi có `pagehide`, wrapper abort quá trình khởi tạo đang chờ, gỡ listener và hủy editor. Nếu khởi tạo thành công sau khi đã hủy, handle trả về cũng bị hủy. Tải lại trang được khôi phục từ back/forward cache của trình duyệt để bắt đầu phiên soạn thảo mới.

<a id="php"></a>

### PHP

Làm theo [Cài đặt ví dụ PHP](../readme-vi.md#php) với PHP CLI, Node/npm và SDK đã đóng gói. PHP phục vụ trang; editor vẫn chạy trên trình duyệt. Ví dụ không cần package Composer, và server tích hợp của PHP chỉ dùng để phát triển.

Trong [`index.php`](../../../src/examples/php/index.php), `htmlspecialchars(..., ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8')` đưa `$initialHTML` vào `data-initial-html`. JavaScript đọc qua `dataset.initialHtml` rồi truyền cho parser của editor. Giữ bước escape theo ngữ cảnh thuộc tính này: không chèn trực tiếp giá trị vào markup của trang hay script. Escape của PHP bảo vệ trang bao quanh; parser và policy của core vẫn kiểm tra tài liệu. Dữ liệu ngoài hệ thống còn cần kiểm tra kiểu, kích thước và quyền truy cập của ứng dụng.

[Client PHP](../../../src/examples/php/main.js) dùng cùng cơ chế hủy, xuất và cleanup khi `pagehide` như ví dụ HTML. CSP được gửi bằng header HTTP, còn script và CSS của trang nằm trong các file riêng.

<a id="react"></a>

### React

Dùng ứng dụng Vite React phía client đã có hỗ trợ JSX và các script nêu trong [Cài đặt ví dụ React](../readme-vi.md#react). Lệnh chép thay thế `src/App.jsx`; hãy dùng dự án demo hoặc sao lưu component hiện tại. Giữ cấu hình TypeScript và declaration React của dự án nếu chuyển ví dụ JSX sang TypeScript.

[`App.jsx`](../../../src/examples/react/App.jsx) giữ mount và editor trong ref, rồi tạo editor ở `useEffect`. Component tuần tự hóa quá trình khởi tạo giữa các lần mount lại của StrictMode để hai instance không cùng sở hữu một phần tử. Cleanup abort khởi tạo trước khi hủy handle, cả khi unmount lẫn `pagehide`; kết quả thành công đến muộn cũng bị hủy. React quản lý UI bao quanh và textarea đầu ra, còn SDK sở hữu DOM tài liệu.

Giữ HTML xuất ra ở giá trị textarea thay vì render bằng `dangerouslySetInnerHTML`. Sau khi build, kiểm tra bản preview production của ứng dụng bên cạnh dev server. Kiểm tra StrictMode, unmount trong lúc khởi tạo và rời trang.

<a id="vue"></a>

### Vue

Dùng ứng dụng Vue 3 đã có hỗ trợ SFC và các script nêu trong [Cài đặt ví dụ Vue](../readme-vi.md#vue). Lệnh chép thay thế `src/App.vue`; hãy dùng dự án demo hoặc sao lưu trước. Giữ cấu hình compiler và kiểm tra kiểu của host.

[`App.vue`](../../../src/examples/vue/App.vue) dùng `<script setup>` và tạo editor từ ref đã kết nối trong `onMounted`. Handle editor nằm trong biến thường, ngoài reactive proxy của Vue. `onBeforeUnmount` và `pagehide` abort khởi tạo đang chờ trước khi hủy handle; kết quả thành công đến muộn được giải phóng. Vue quản lý vỏ giao diện, trạng thái và giá trị đầu ra, không quản lý DOM bên trong SDK.

Bind HTML xuất ra vào giá trị textarea thay vì dùng `v-html`. Kiểm tra build và preview production, unmount trong lúc khởi tạo, rồi mount component mới. Tải lại trang được khôi phục từ back/forward cache thay vì dùng tiếp phiên đã hủy; quy tắc này cũng áp dụng cho ví dụ React.

### Kiểm tra triển khai

Giữ nguyên cây tài nguyên `dist/`, gồm chunk JavaScript, CSS và `wasm/`. Khi triển khai dưới base path, giữ vị trí tương đối của chúng hoặc cấu hình override URL stylesheet tin cậy. Phục vụ JavaScript, CSS và Wasm bằng MIME đúng, không trả HTML dự phòng cho asset bị thiếu. Không sửa glue Wasm sinh tự động để chữa đường dẫn triển khai.

Ví dụ HTML/PHP dùng script và style của trang ở file riêng, với CSP cùng origin cho phép biên dịch Wasm qua `'wasm-unsafe-eval'` thay cho JavaScript `'unsafe-eval'`. Đây là policy mẫu, không phải chứng nhận CSP production hoặc mọi tính năng editor. Kiểm tra các nguồn asset, font và media mà ứng dụng thực sự cho phép.

Với mỗi tích hợp, kiểm tra nhập chữ và xuất, nhiều instance, hủy trong lúc CSS hoặc Wasm đang tải, cleanup khi điều hướng và lỗi do thiếu asset hay CSP. Kiểm tra bản build cuối dưới base path thực. Kết quả đạt ở một framework không xác nhận hành vi framework khác, hỗ trợ IME native hay hiệu năng thiết bị.

<a id="host-services"></a>

## Dịch vụ host và trách nhiệm

| Tính năng | Factory | Hợp đồng callback | Consumer mẫu |
| --- | --- | --- | --- |
| Nhập DOCX/DOTX | `documentImport(adapter)` | [`DocumentAdapter.convert`](../../../src/plugins/import/src/contract.ts) | [`documents.ts`](../../../src/examples/host-integration/src/documents.ts) |
| Chính tả và ngữ pháp | `proofing(adapter)` | [`ProofingAdapter.check`](../../../src/plugins/proofing/src/contract.ts) | [`language.ts`](../../../src/examples/host-integration/src/language.ts) |
| Mention | `mentions(source)` | [`MentionSource.query`](../../../src/plugins/mentions/src/contract.ts) | [`mentions.ts`](../../../src/examples/host-integration/src/mentions.ts) |

Các factory và kiểu của chúng được export từ `@wasm-editor/editor`. Không plugin nào nằm trong bộ plugin mặc định, và sửa JSON toolbar không bật được chúng. Chỉ thêm plugin khi ứng dụng đã có callback hoạt động thật. Việc tạo plugin và chạy `setup` không gọi dịch vụ của bạn.

Các consumer mẫu truyền plugin vào `createEditor` và trả `{ editor, importer }`, `{ editor, checker }` hoặc `{ editor, picker }` trong một `Result`. Nếu tạo editor thất bại, chúng hủy plugin. Consumer mẫu không chứa endpoint, thông tin xác thực hay dữ liệu mẫu; bên gọi truyền callback đã cấu hình vào.

Callback của bạn chịu trách nhiệm xác thực, vận chuyển, phân quyền, quota và chính sách riêng tư của dịch vụ mà nó gọi. Không đưa secret vào bundle trình duyệt, URL tài sản, snapshot tài liệu, diagnostics hoặc log phía client.

Mọi callback trả `Promise<Result<T>>`. Thất bại mang `{ code, message }`, còn `diagnostics` là mảng `{ code, message }` trong cả trường hợp thành công lẫn thất bại. Plugin từ chối kết quả sai cấu trúc bằng `*_INVALID_OUTPUT`. Exception hoặc promise bị reject trở thành `*_ADAPTER_FAILED` (`MENTION_SOURCE_FAILED` với mention), nên exception gốc không tới được editor. UI của plugin hiển thị mã lỗi và thông điệp diagnostics cho người dùng, vì vậy hãy làm sạch thông điệp trước khi trả về.

Mã lỗi của từng plugin được định nghĩa cạnh phần cài đặt: [import](../../../src/plugins/import/src/index.ts) (tiền tố `IMPORT_`), [proofing](../../../src/plugins/proofing/src/index.ts) (`PROOFING_`) và [mentions](../../../src/plugins/mentions/src/index.ts) (`MENTION_`). Thất bại đúng cấu trúc do callback trả về được chuyển tiếp nguyên vẹn.

<a id="lifecycle"></a>

## Vòng đời, hủy và kết quả cũ

Mỗi phương thức của plugin (`importFile`, `check`, `query`) nhận `signal` và `onProgress` tùy chọn. Callback nhận một context có `signal` riêng và hàm `progress`.

- Giá trị tiến độ có dạng `{ loaded, total? }` (import có thể thêm `phase` chỉ để hiển thị). `loaded` phải hữu hạn và không âm; nếu có `total` thì `total` phải hữu hạn và không nhỏ hơn `loaded`. Giá trị sai kết thúc lời gọi bằng `*_INVALID_PROGRESS`; exception từ `onProgress` kết thúc lời gọi bằng `*_PROGRESS_FAILED`.
- `cancel()` kết thúc promise đang chờ ngay lập tức bằng `*_CANCELLED` và abort signal của context, kể cả khi dịch vụ bỏ qua signal. `destroy()` làm tương tự với `*_DESTROYED` và từ chối mọi lời gọi sau đó. Phản hồi và tiến độ đến muộn bị bỏ qua.
- Lời gọi mới trên cùng plugin thay thế lời gọi trước, lời gọi trước kết thúc bằng `*_STALE`.
- Khi bắt đầu lời gọi, plugin ghi lại thế hệ tài liệu (tăng sau mỗi `documentChange`) và wire revision từ `getSelection()`. Nếu một trong hai thay đổi trước khi có phản hồi, kết quả bị bỏ với `*_STALE`. Revision lưu trong snapshot cũ không bao giờ được dùng.
- Thay đổi tài liệu vẫn đi qua core, nên kiểm tra read-only, vùng bảo vệ và Undo vẫn áp dụng.
- Hủy không thể hoàn tác việc dịch vụ đã làm bên ngoài editor. Nếu converter lưu tài sản tạm, ứng dụng của bạn tự dọn dẹp.

Khi được cấu hình, mỗi plugin thêm một panel trong More tools: Office import có bộ chọn tệp, nút Import, Cancel, tiến độ và trạng thái; Spelling and grammar có ô ngôn ngữ, nút Check, Cancel, tiến độ và các nút gợi ý; Mentions có form tìm kiếm, Cancel, tiến độ và các nút kết quả. Các panel được mô tả tại [Panel tùy chọn chỉ nằm trong More tools](../readme-vi.md#10-panel-tùy-chọn-chỉ-nằm-trong-more-tools). Không có gì chạy nền: không tự tải lên, không kiểm tra nền, không tải trước danh bạ. Hủy editor sẽ gỡ panel, listener và hủy các plugin.

<a id="sdk-mounting"></a>

## Gắn SDK

- Gắn phần tử mount (hoặc ref của framework) vào document trước khi gọi factory và giữ kết nối trong lúc await. Phần tử chưa gắn trả `MOUNT_NOT_CONNECTED`. Abort quá trình tạo đang chờ trước khi gỡ DOM, và hủy handle khi dùng xong.
- `editor.element` là mount của bạn. `editor.ui` và `editor.surface` (cùng `viewer.ui`/`viewer.surface`) thuộc open shadow root do SDK tạo. Plugin gắn UI vào `editor.ui`; không portal vào `body` và không dùng selector trên toàn document.
- Nếu ứng dụng đã sở hữu một open shadow root, SDK chỉ thêm host con của mình và không động vào node của bạn. Với closed root, truyền ref tới một container bên trong đã được gắn.
- Factory tải `wasme-editor.css`, `wasme-style.css` và từng mục `Plugin.stylesheets` bên trong root của SDK trước khi setup và trước khi báo sẵn sàng. Bạn không import CSS UI toàn cục. Khi dùng CDN, CSP chặt hoặc base path, truyền URL tin cậy qua `stylesheets: { ui, content }`. URL đã resolve có sẵn ở dạng chỉ đọc tại `editor.stylesheets`, và preview của Print và Templates dùng lại các URL này. Stylesheet tải lỗi trả `CSS_LOAD_FAILED`, hủy trả `ABORTED`. Không lách CSP bằng retry hoặc style inline.
- Đổi giao diện editor bằng token `--wasme-*` đặt trên `editor.ui` và bằng `theme`, giá trị này trở thành metadata `data-wasme-theme`. Class trên mount và CSS toàn document không phải API tùy biến. UI dùng cỡ chữ medium của user agent thay cho `rem` của trang host, và tôn trọng thiết lập cỡ chữ và zoom của người dùng.
- Tạo plugin có trạng thái mới cho mỗi lần gọi factory. Nhiều editor trên một trang có core, tài liệu, lịch sử và trạng thái abort riêng; chỉ phần khởi tạo module WASM là dùng chung. Đặt nhãn truy cập riêng cho mỗi editor, vì `<label for>` bên ngoài shadow root không liên kết được tới control bên trong.
- SDK không tạo textarea xuất dữ liệu. Giữ ref tới phần tử đầu ra của bạn thay vì query một ID cố định như `#output` trên toàn document.

Ghi chú chuyển đổi nằm tại [Chuyển từ 0.2 sang 0.3](../readme-vi.md#chuyển-từ-02-sang-03). [Fixture nhiều editor qua tarball](../../../src/editor/tests/fixtures/sdk-isolation.js) minh họa ref và cleanup khi có nhiều editor trên một trang.

<a id="document-import"></a>

## Nhập DOCX và DOTX

```ts
import { createEditor, documentImport, type DocumentAdapter } from '@wasm-editor/editor';

export async function mountWithImport(element: HTMLElement, converter: DocumentAdapter, signal: AbortSignal) {
  const importer = documentImport(converter);
  const result = await createEditor({ element, html: '<p></p>', signal, plugins: [importer] });
  if (!result.ok) importer.destroy();
  return result;
}
```

`converter` là phần cài đặt của bạn. Không có endpoint mặc định hay converter dựng sẵn. Nếu tài liệu nhập có ảnh, truyền `schema` có `policy.image_origins` (hoặc `policy.base_url`) cho phép origin nơi pipeline tài sản của bạn lưu ảnh.

`importer.importFile({ file, name, format }, { signal?, onProgress? })` trả `Result<ConvertedDocument>`. Tệp phải là `Blob` có dữ liệu, `format` là `'docx'` hoặc `'dotx'`, và `name` phải kết thúc bằng phần mở rộng tương ứng. Panel chỉ bắt đầu nhập sau khi người dùng chọn tệp và nhấn Import. Phần mở rộng không nói gì về độ an toàn; converter phải kiểm tra chính package thực tế.

### Trách nhiệm của converter

Trình duyệt không thể xác minh độ an toàn của archive, và sanitizer HTML của editor không bảo vệ mã giải nén hay mã XML của bạn. Converter phải:

- từ chối macro, XML entity và DTD, nội dung chủ động, và mọi lần tự động tải tài nguyên ngoài, gồm ảnh liên kết và relationship ngoài;
- áp giới hạn số entry, kích thước nén và giải nén, tỷ lệ nén, kích thước XML, độ sâu lồng nhau, thời gian xử lý và bộ nhớ trước khi xử lý;
- từ chối path traversal và symbolic link trong package;
- trả thất bại hoặc diagnostics rõ ràng, không bao giờ trả fragment thành công, khi một bước kiểm tra an toàn thất bại.

### Kết quả và tài sản

Converter trả `{ html, assets }`, kèm diagnostics mô tả phần định dạng bị mất. `assets` dùng metadata [`Asset`](../../../src/plugins/asset-manager/src/contract.ts) chung với asset manager. Lưu ảnh nhúng qua pipeline tài sản của bạn và trả cho mỗi ảnh: ID bền vững, MIME `image/*` khác SVG, kích thước, tên và URL HTTPS bền vững. [Bộ kiểm tra](../../../src/plugins/import/src/index.ts) từ chối:

- URL có thông tin đăng nhập, query string, fragment hoặc thời hạn (`expiresAt`), và mọi URL không phải HTTPS như `blob:` hoặc `data:`;
- `img` có `data-asset-id` không khớp asset nào, có `src` khác URL của asset đó, hoặc có `srcset`;
- ảnh có origin không được schema cho phép.

Các lỗi này trả `IMPORT_ASSET_POLICY` hoặc `IMPORT_INVALID_OUTPUT`. Plugin không bao giờ lưu `Blob` hay secret vào tài liệu. Pipeline tài sản có thể bổ sung biến thể responsive sau.

HTML đã chuyển đổi được chèn qua `CommandOperation.content`, nên parser và policy của core quyết định phần nào được giữ; HTML không bao giờ được ghi vào editor bằng `innerHTML`. Cả lần nhập là một bước Undo. Lỗi core, nội dung read-only, hủy và kết quả cũ đều được báo là thất bại. Kết quả thành công gộp diagnostics của bạn với diagnostics của core. Không bảo đảm giữ nguyên style và định dạng Office.

<a id="proofing"></a>

## Chính tả và ngữ pháp

`proofing(adapter)` gọi `ProofingAdapter.check(input, context)`. Ví dụ [`language.ts`](../../../src/examples/host-integration/src/language.ts) trả editor cùng `checker`.

`checker.check(language, { signal?, onProgress? })` chỉ chạy khi mã của bạn gọi hoặc người dùng nhấn **Check spelling and grammar**. `language` phải là language tag như `en` hoặc `pt-BR`; nếu không, kết quả là `PROOFING_INVALID_LANGUAGE`. Callback nhận:

- `revision`: wire revision hiện hành;
- `text`: văn bản thuần của mọi text leaf, nối bằng ký tự xuống dòng;
- `ranges`: `{ path, start, end, language }[]`, mỗi text leaf một mục, trong đó `start` và `end` là offset UTF-16 trong `text`, còn `language` kế thừa từ thuộc tính `lang` gần nhất hoặc từ ngôn ngữ được yêu cầu;
- `language`: ngôn ngữ người dùng yêu cầu.

Nhấn Check cho phép gửi văn bản thuần cho đúng lần kiểm tra đó, không cho phép gửi những lần sửa sau. Chỉ gửi văn bản tới dịch vụ mà ứng dụng đã cấu hình, theo chính sách riêng tư của ứng dụng.

Trả `Result<{ revision, annotations }>`. Mỗi annotation là `{ id, range, from, to, text, message, kind, suggestions }`:

- `range` là chỉ số trong `input.ranges`; `from` và `to` là offset UTF-16 trong text leaf đó (không phải byte hay code point), với `from < to`, và không được chia đôi surrogate pair;
- `text` phải đúng bằng các ký tự gốc tại vị trí đó, và `id` phải duy nhất;
- `kind` là `spelling` hoặc `grammar`; chuỗi rỗng trong `suggestions` nghĩa là "xóa";
- `revision` phải khớp yêu cầu. Một annotation không được trải qua nhiều text leaf.

Annotation và gợi ý chỉ tồn tại trong UI. Chúng không thuộc schema, snapshot hay HTML, và mọi thay đổi tài liệu đều xóa chúng.

`checker.apply(annotationId, suggestion)` chỉ nhận gợi ý thuộc báo cáo hiện hành. Hàm này áp một bước `replaceText` trong một transaction, nên một lần Undo khôi phục văn bản gốc. Core kiểm tra lại revision, trạng thái read-only và vùng bảo vệ. Không có gì được sửa tự động khi báo cáo về, và người dùng nên kiểm tra lại sau khi sửa. `cancel()` hủy lần kiểm tra đang chạy và vô hiệu hóa báo cáo hiện hành. Hàm không xóa gợi ý đã hiển thị trong panel tích hợp; các gợi ý đó không còn áp dụng được và sẽ bị xóa khi bắt đầu lần kiểm tra mới hoặc khi tài liệu thay đổi. Xem [triển khai proofing](../../../src/plugins/proofing/src/index.ts).

<a id="mentions"></a>

## Mention

`mentions(source)` gọi `MentionSource.query({ text, limit }, context)`. Ví dụ [`mentions.ts`](../../../src/examples/host-integration/src/mentions.ts) trả editor cùng `picker`.

`picker.query(text, { signal?, onProgress? })` trả `Result<readonly Mention[]>`. Hàm chỉ chạy khi mã của bạn gọi hoặc người dùng gửi form **Find object**, không chạy lúc setup hay mỗi lần gõ phím. Vùng chọn hiện tại phải là vùng chọn văn bản; nếu không, kết quả là `INVALID_SELECTION`. `text` tối đa 4096 code unit UTF-16, và plugin truyền `limit: 50`. Source của bạn thực hiện tìm kiếm và phân quyền trên danh bạ thật.

Mỗi kết quả là `{ id, label }`. ID bền vững và duy nhất, tối đa 256 byte, dùng tập ký tự identifier của core (chữ, số, `_`, `:`, `.`, `-`). Label là văn bản thuần, không rỗng, tối đa 4096 byte. Không dùng label thay cho ID.

`picker.select(id)` trả promise và chỉ nhận ID thuộc kết quả hợp lệ gần nhất. Plugin escape ID và label, rồi chèn một đoạn HTML nhỏ qua command nội dung của core, nên không có markup nào của host tới DOM. Node `mention` trong core là inline atom với thuộc tính `object_id` và `label`; trong HTML, node này thành `data-mention-id`, `data-mention-label` và phần dự phòng `@label` đã escape. Node view hiển thị label dưới dạng văn bản, không có liên kết hay markup. Một lần Undo gỡ thao tác chèn.

Kết quả chỉ hợp lệ với thế hệ tài liệu và wire revision tại thời điểm truy vấn. Sau khi tài liệu hoặc revision vùng chọn thay đổi, hãy tìm lại; kết quả cũ không được chuyển sang vùng chọn mới. `cancel()` bỏ kết quả và hủy truy vấn đang chạy.

<a id="publishing-and-cms"></a>

## Xuất bản lên CMS

`getHTML()` và `exportContent('html')` vẫn là định dạng trao đổi đồng bộ. Để lưu bài viết dùng cho hiển thị, gọi `await editor.getPublishedHTML()`. Hàm trả HTML trình bày và `revision` tại thời điểm gọi:

```js
const published = await editor.getPublishedHTML();
if (!published.ok) throw new Error(published.error.code);
await saveToHost({ html: published.value.content, revision: published.value.revision });
```

[Phần cài đặt editor](../../../src/browser/src/editor.ts) chụp model, schema, theme và node view trước khi chờ tô sáng mã, sau đó kiểm tra kết quả bằng bộ chuẩn hóa xuất bản và nhập lại vào một core tạm. Hàm trả `BUSY` khi đang có IME composition hoặc thao tác native chưa xong, `DESTROYED` nếu editor bị hủy trong lúc chờ, và `PUBLISH_ROUNDTRIP_FAILED` nếu nội dung ngữ nghĩa không còn nguyên. Diagnostics của lần nhập lại được giữ. `PUBLISH_PRESENTATION_REMOVED` chỉ được thêm sau khi các bản ghi ngữ nghĩa khớp, để phân loại phần trang trí bị bỏ; mã này không che `HTML_ATTRIBUTE_REMOVED`, `HTML_CONTROL_REMOVED` hay tổn thất thật. JavaScript của plugin là mã host tin cậy và không được bộ chuẩn hóa sandbox.

### Lưu trữ và kiểm tra phía server

Chỉ lưu fragment canonical, gồm cả root `.wasme-content`, cùng metadata cần thiết để sửa lại. Không lưu phần tử host, vỏ article, Declarative Shadow DOM, liên kết stylesheet hay trạng thái player media.

Coi cả request lẫn cơ sở dữ liệu là không tin cậy. Trên server, chạy [`publication::normalize`](../../../src/core/src/publication.rs) hoặc `CoreHandle.normalizePublishedHTML` với schema, base URL và policy do server sở hữu, rồi lưu và phục vụ chuỗi mà hàm trả về. Không giữ đầu vào gốc sau một bước kiểm tra đạt/không đạt. Tự xác minh `revision` theo quy tắc lưu trữ của bạn; giá trị này không chứng minh ai là tác giả. Backend, xác thực và lưu trữ thuộc về ứng dụng của bạn. [Server test nội dung](../../../src/editor/tests/content-server.mjs) chuẩn hóa cả lúc ghi lẫn lúc đọc lại; route `api/raw` của server này chỉ để test sửa dữ liệu đã lưu và không được chép sang production.

### Bài viết render từ server

Server bọc fragment đã chuẩn hóa trong một phần tử host:

```html
<div class="wasme-host">
  <template shadowrootmode="open">
    <link rel="stylesheet" href="/sdk/wasme-style.css">
    <article aria-label="Bài viết">
      <div class="wasme-content" data-node-type="doc"><p data-node-type="paragraph">Nội dung canonical</p></div>
    </article>
  </template>
</div>
```

Root `.wasme-content` đã nằm sẵn trong fragment; không thêm root này vào article hay host. Nội dung đặt trực tiếp trong shadow tree, không dùng slot hay `part`. [`wasme-style.css`](../../../src/browser/src/ui/wasme-style.css) dùng chung đặt baseline nội dung (16px/1.65), token `--wasme-*`, palette mặc định và palette `data-wasme-theme="dark"`. File này không dùng token UI hay giá trị từ trang host. Muốn thêm theme, phân phối rule root tương ứng cho cả editor và CMS; CSS ở light DOM không đi xuyên qua ranh giới shadow.

### Gắn nội dung động

Declarative Shadow DOM có hiệu lực khi trình duyệt parse trang do server render; gán cùng markup đó bằng `innerHTML` không cho kết quả tương đương. Với nội dung tải sau, parse inert output đã được server chuẩn hóa rồi truyền fragment cho `mountContent`. Content adapter không phải sanitizer.

```js
import { mountContent, enhanceContentLinks, enhanceContentMedia } from '@wasm-editor/editor/content';

const element = document.createElement('div');
document.body.append(element);
const template = document.createElement('template');
template.innerHTML = canonicalHTMLFromTrustedBoundary;
const mounted = mountContent({ element, content: template.content, stylesheetUrl: '/sdk/wasme-style.css', label: 'Bài viết' });
const ready = await mounted.ready;
if (!ready.ok) {
  mounted.destroy();
  throw new Error(ready.error.code);
}
const links = enhanceContentLinks(mounted.host.shadowRoot);
const media = enhanceContentMedia(mounted.host.shadowRoot, { baseURL: trustedBaseURL, allowedOrigins: trustedMediaOrigins });
function cleanup() { media(); links(); mounted.destroy(); }
```

`mountContent` nhận quyền sở hữu `content`. `destroy()` idempotent và chỉ gỡ host do chính lần mount đó tạo ra. `ready` trả `CSS_LOAD_FAILED` khi stylesheet lỗi và `DESTROYED` nếu mount bị hủy trước; promise này không bao giờ reject. Nếu stylesheet không tải được thì không có bảo đảm về định dạng hay việc không bị nháy nội dung chưa có style. Preview của Print cũng chờ CSS, font và ảnh trước khi đo và bật nút Print.

### Liên kết, media và URL

- URL tương đối cần `policy.base_url` tường minh; nếu thiếu, xuất bản thất bại với `PUBLISH_BASE_URL_REQUIRED`. Không suy ra base từ URL của trang quản trị hay CMS.
- Liên kết `href="#..."` giữ ở phạm vi cục bộ. [Link controller](../../../src/browser/src/content/mount.ts) chỉ tìm đích trong shadow root của bài viết và không đổi hash của trang hay router của CMS.
- Media đã xuất bản là một thẻ có liên kết tới nguồn; không có player nào với `src` được tạo trước. [Media controller](../../../src/browser/src/content/media.ts) chỉ tạo player sau khi người dùng nhấn Load media, và chỉ với origin được phép (hoặc provider bạn cấu hình cho embed).

### CSP và hỗ trợ trình duyệt

Trang CMS chỉ cần `@wasm-editor/editor/content`. Trang này không import package gốc hay `./view`, không tải WASM và không cần `'wasm-unsafe-eval'`. Việc kiểm tra vẫn diễn ra trên server bằng core. Style inline mang ngữ nghĩa cần CSP cho phép các thuộc tính `style` đã được kiểm tra, cùng quyền tải CSS, font và tài sản từ đúng origin. Shadow DOM không phải sanitizer và không phải cách lách CSP. Nếu CMS cấm thuộc tính style hoặc không dùng được Declarative Shadow DOM hay Shadow DOM, hãy xem lại thiết kế tích hợp thay vì nới CSP hoặc bỏ ngữ nghĩa.

Khi tắt JavaScript, Declarative Shadow DOM với stylesheet tải thành công vẫn hiển thị văn bản, định dạng và liên kết nguồn của media. Player và việc nhảy tới chú thích trong bài không được bảo đảm. Phạm vi cách ly không bao gồm trường hợp CSS bên ngoài ẩn, zoom hoặc áp filter lên phần tử host.

<a id="verification"></a>

## Kiểm chứng tích hợp

Repository kiểm tra hợp đồng và UI của plugin bằng callback và dữ liệu tổng hợp:

- [`src/plugins/import/tests/ui.spec.ts`](../../../src/plugins/import/tests/ui.spec.ts) (Playwright, [config](../../../src/plugins/import/tests/playwright.config.ts) nằm cùng thư mục) điều khiển cả ba panel với dịch vụ tổng hợp;
- các unit test `contract.test.ts` trong [import](../../../src/plugins/import/tests/contract.test.ts), [proofing](../../../src/plugins/proofing/tests/contract.test.ts) và [mentions](../../../src/plugins/mentions/tests/contract.test.ts) kiểm tra hợp đồng của từng plugin; cùng với UI spec, chúng bao quát kiểm tra output, ánh xạ range UTF-16, escape, hủy, kết quả cũ, lỗi và Undo;
- [`content.spec.ts`](../../../src/editor/tests/content.spec.ts) với [`content.playwright.config.ts`](../../../src/editor/tests/content.playwright.config.ts) bao quát đường xuất bản và gắn nội dung CMS trên SDK đã đóng gói.

Các test này kiểm tra phía thư viện của từng ranh giới. Chúng không kiểm tra converter, dịch vụ ngôn ngữ, danh bạ đối tượng, kho tài sản, sanitizer backend, CSP production, bộ font hay trình duyệt CMS thật, và không chứng minh khả năng chặn macro, XML entity hay bom giải nén.

Trước khi triển khai, ứng dụng của bạn nên kiểm tra dịch vụ thật, dùng callback hoặc fixture cô lập khi cần:

- với converter: package lành tính và package phải bị từ chối hoặc vượt quota, tài sản đã lưu, diagnostics, và log đã loại bỏ secret;
- với mọi dịch vụ: văn bản được chèn, ID, diagnostics và Undo; hủy, kết quả cũ và lỗi; và việc lọc dữ liệu dịch vụ trả về;
- với xuất bản: chuẩn hóa phía server, CSP và font của CMS, và các trình duyệt bạn hỗ trợ.

Test chỉ kiểm tra HTTP 200 hoặc promise thành công không chứng minh được tích hợp. Xuất DOCX/PDF, tính năng AI và cộng tác không thuộc các plugin này.

<a id="consumer-tests"></a>

## Phụ lục: fixture consumer dùng gói đã đóng gói

Test gói đã đóng gói cài tarball hiện tại vào các consumer HTML, PHP và framework dùng một lần. [Manifest consumer](../../../src/editor/tests/fixtures/consumers/) ghim phiên bản framework cụ thể, và [`package-server.mjs`](../../../src/editor/tests/package-server.mjs) chuẩn bị từng consumer; [`playwright.config.ts`](../../../src/editor/tests/playwright.config.ts) khởi động server này một lần cho mỗi consumer.

- Server đọc tarball trong `src/tests/artifacts/package/`, đặt tên theo phiên bản trong `src/editor/package.json`, nên cần đóng gói trước như trong [Build và đóng gói](../readme-vi.md#2-build-và-đóng-gói).
- Mỗi lần chạy có thư mục `mkdtemp` riêng, và tarball được giải nén vào thư mục SDK thuộc riêng lần chạy đó. Server không dùng lại manifest, app, `dist` hay dependency của lần chạy khác, và khi thoát chỉ xóa thư mục tạm của chính nó.
- Dependency lấy từ một `node_modules` có sẵn: `WASM_EDITOR_CONSUMER_DEPS` nếu được đặt (đường dẫn tuyệt đối nằm ngoài thư mục tạm), nếu không thì từ gốc repository. Server không bao giờ cài hay tải package; server dừng với lỗi khi phiên bản đã cài khác manifest. Với consumer framework, chỉ các dependency trực tiếp đã xác minh được liên kết vào thư mục của lần chạy; bản thân SDK được giải nén, không liên kết.
- Một file provenance JSON trong `src/tests/artifacts/` ghi manifest nguồn, tarball, đường dẫn dependency, phiên bản và hash SHA-256. Server in đường dẫn của file, và file vẫn còn sau khi dọn dẹp.

<a id="native-core"></a>

## Phụ lục: ví dụ core native

[`src/core/examples/host.rs`](../../../src/core/examples/host.rs) dùng core Rust mà không cần trình duyệt hay HTTP server: ví dụ gọi `import_html`, tạo `State`, áp một `Transaction` qua `History`, in `export_html` và `export_snapshot`, rồi Undo thay đổi. Chạy ví dụ qua Rust launcher của repository, launcher này kiểm tra toolchain đã ghim:

```sh
pnpm rust run --locked -p wasm-editor-core --example host
```
