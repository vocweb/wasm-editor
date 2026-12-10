# Cấu hình profile toolbar

[English](profile-en.md) | [Tiếng Việt](profile-vi.md)

Chọn một profile trong [`src/editor/config/editor.json`](../../../src/editor/config/editor.json), ví dụ `{"layoutProfile":"default.json"}`. Sửa tệp được chọn trong [`src/editor/config/layout/`](../../../src/editor/config/layout/default.json), rồi build lại SDK. Để thêm profile, tạo một tệp JSON trực tiếp trong thư mục đó và đặt `layoutProfile` thành tên tệp. Chỉ profile được chọn được đọc và đóng gói; các profile không được gộp. Không sửa `src/editor/dist/` hoặc các tệp sinh trong package đã cài. Bố cục dùng chung cho các instance SDK không truyền `toolbar`; không tải JSON hay chuyển profile lúc chạy.

[Giới thiệu dự án](../../../README-vi.md) | [Tài liệu kỹ thuật](../readme-vi.md) | [Bắt đầu nhanh](../quickstart-vi.md). [Bộ kiểm tra bố cục](../../../src/tools/checks/toolbar-layout.mjs) sở hữu quy tắc cấu hình; [bộ bố trí toolbar phía trình duyệt](../../../src/browser/src/ui/toolbar-layout.ts) sở hữu vị trí control.

Build và dev dùng chung bộ kiểm tra profile. Khởi động lại dev server sau khi đổi `layoutProfile`; sửa nội dung profile đang chọn dùng cơ chế theo dõi tệp thông thường của Vite. Mặc định có ba hàng: định dạng văn bản, màu/danh sách/căn chỉnh và công cụ chèn/tài liệu; hàng 2 có List group ngay sau Task list, hàng 3 có Table group ngay sau Insert table. Công cụ không được chọn vẫn nằm trong More tools; container hẹp chuyển nút thiếu chỗ vào đó. Xem [danh mục nút và yêu cầu plugin](../readme-vi.md#button-catalog) trước khi thêm ID; cột Default profile của danh mục cho biết vị trí từng ID trong profile mặc định.

### Ẩn hoặc hiện các bảng điều hướng

`showOutline` và `showDocumentMinimap` là hai tùy chọn boolean độc lập ở cấp gốc của mỗi profile. Mặc định cả hai là `false`; bỏ khóa cũng có nghĩa là ẩn. Đặt khóa tương ứng thành `true` để hiện Outline hoặc Document minimap, rồi build lại SDK. Hai tùy chọn này vẫn áp dụng khi instance truyền `toolbar` riêng, kể cả `toolbar: false`; chúng không tắt các lệnh tài liệu hoặc in.

```json
{
  "showOutline": false,
  "showDocumentMinimap": false,
  "rows": [[["undo", "redo"]]]
}
```

## 1. Hàng, cụm và phần tử

JSON có ba tầng mảng lồng nhau bên dưới `rows`:

- Một hàng là mảng các cụm. Cấu hình một, hai hoặc ba hàng.
- Một cụm là mảng phần tử không rỗng. Các cụm hiển thị được ngăn bằng vạch dọc.
- Một phần tử là ID nút dạng chuỗi hoặc một object [menu nhóm](#toolbar-menu-groups). ID là chuỗi phân biệt chữ hoa và chữ thường trong [danh mục hỗ trợ](../readme-vi.md#button-catalog). Mỗi ID chỉ được dùng một lần trên toàn bộ bố cục, tính cả ID đặt trực tiếp và ID trong mọi menu nhóm.

Ví dụ, `[["undo", "redo"], ["bold", "italic"]]` mô tả một hàng có hai cụm. Cách chia cụm hiển thị là `Undo Redo | Bold Italic`. Dấu `|` biểu thị vạch phân cách trên giao diện, không phải ID nút; không đưa dấu này vào JSON. JSON không cho phép comment hoặc dấu phẩy ở cuối.

<a id="toolbar-menu-groups"></a>

### Menu nhóm

Menu nhóm là một nút đại diện trên hàng; bấm nút này mở menu chứa các control gốc theo thứ tự `items`. Đặt menu nhóm ở bất kỳ cụm nào của hàng 1, 2 hoặc 3, xen với ID chuỗi:

```json
["bulletList", "orderedList", "taskList", {
  "id": "listTools",
  "label": "List group",
  "icon": "bulletList",
  "items": ["multilevelList", "listStyle", "listStart"]
}]
```

Object nhóm có đúng bốn khóa; khóa thiếu hoặc khóa lạ đều bị từ chối để lỗi chính tả không bị bỏ qua:

| Khóa | Hợp đồng |
| --- | --- |
| `id` | Chuỗi không rỗng, không có khoảng trắng đầu/cuối. Duy nhất giữa các nhóm và không trùng ID control hoặc ID panel được hỗ trợ. Đây chỉ là ID bố trí: không đăng ký command và không dùng được trong mảng `toolbar`. |
| `label` | Văn bản thuần không rỗng, dùng làm tên truy cập và tooltip của nút đại diện, đồng thời là tên truy cập của menu. Nhãn không hiển thị thành chữ. Markup không được diễn giải. |
| `icon` | ID control trong danh mục hỗ trợ; nút đại diện dùng icon có sẵn của control đó. Đây chỉ là tham chiếu hình ảnh, không tính là một lần dùng control. Không nhận tên icon của package, URL hoặc SVG. |
| `items` | Mảng ID control không rỗng, chỉ chứa chuỗi. Không chứa object nhóm lồng nhau, ID panel hoặc hành động nội bộ của dialog/panel. |

Nhóm không lồng nhau trong JSON. ID con đã thuộc nhóm được coi là đã cấu hình, nên không xuất hiện thêm như công cụ chưa xếp trong More tools.

## 2. Ví dụ bố cục đầy đủ

Thay toàn bộ JSON của profile được chọn bằng một trong các object sau. Ví dụ ba hàng khớp cấu hình mặc định của repo, gồm List group và Table group. Công cụ hợp lệ bị bỏ khỏi ví dụ sẽ nằm trong More tools khi plugin cung cấp nó; việc bỏ ID không tắt tính năng.

### Một hàng

```json
{
  "rows": [
    [
      ["undo", "redo"],
      ["bold", "italic", "underline"],
      ["search", "sourceEdit"],
      ["fullViewport"]
    ]
  ]
}
```

### Hai hàng

```json
{
  "showOutline": false,
  "showDocumentMinimap": false,
  "rows": [
    [
      ["undo", "redo"],
      ["bold", "italic", "underline", "strike"],
      ["paragraph", "heading2"],
      ["bulletList", "orderedList"]
    ],
    [
      ["link", "insertImage", "insertTable", "codeBlock"],
      ["search", "sourceEdit"],
      ["fullViewport"]
    ]
  ]
}
```

### Ba hàng (mặc định)

```json
{
  "showOutline": false,
  "showDocumentMinimap": false,
  "rows": [
    [
      ["undo", "redo"],
      ["paragraph", "heading1", "heading2", "heading3"],
      ["font", "fontSize"],
      ["bold", "italic", "underline", "strike"],
      ["clearFormat"]
    ],
    [
      ["textColor", "backgroundColor", "highlight"],
      ["superscript", "subscript", "inlineCode"],
      ["alignment", "lineHeight"],
      ["bulletList", "orderedList", "taskList", {
        "id": "listTools",
        "label": "List group",
        "icon": "bulletList",
        "items": [
          "multilevelList", "listStyle", "listStart", "listReversed", "listContinue",
          "listRestart", "toggleTask", "listIndent", "listOutdent"
        ]
      }],
      ["outdent", "indent"]
    ],
    [
      ["link", "insertImage", "insertTable", {
        "id": "tableTools",
        "label": "Table group",
        "icon": "insertTable",
        "items": [
          "addRowBefore", "addRowAfter", "addColumnBefore", "addColumnAfter", "deleteRow", "deleteColumn",
          "selectRow", "selectColumn", "selectTable", "mergeCells", "splitCells", "headerRow", "headerColumn",
          "headerScope", "tableCaption", "tableLayout", "tableAlign", "cellAlign", "cellVerticalAlign",
          "tableWidth", "tableHeight", "cellWidth", "cellHeight", "columnWidth", "tableBorderWidth",
          "cellBorderWidth", "tableBorderStyle", "cellBorderStyle", "tableBorderColor", "cellBorderColor",
          "tableBackground", "cellBackground"
        ]
      }, "insertEmbed"],
      ["quote", "insertSpoiler", "codeBlock", "horizontalRule", "insertCharacter"],
      ["search", "sourceEdit"],
      ["fullViewport"]
    ]
  ]
}
```

## 3. Bố cục responsive và More tools

Các hàng đã cấu hình không tự xuống dòng hoặc chuyển nút sang hàng khác. Khi một hàng quá hẹp, các nút cuối hàng chuyển vào một menu More tools ở cuối hàng cấu hình cuối cùng. Hàng cuối chừa chỗ cho menu này. Khi editor rộng lại, nút trở về đúng hàng, cụm và thứ tự ban đầu; cụm không còn nút hiển thị không để lại vạch phân cách.

More tools liệt kê nút overflow theo thứ tự cấu hình, sau đó là công cụ hiện có nhưng không được ghi trong JSON. Menu biến mất khi không còn nút thuộc hai loại này hoặc panel chỉ dành cho menu. Menu nằm trong viewport, mở lên trên khi phù hợp và cho phép cuộn bên trong khi cần. Nút bên trong chỉ hiển thị icon trong một lưới gọn tối đa sáu cột, ít cột hơn khi viewport hẹp, và menu chỉ rộng bằng lưới đó. Mỗi nút vẫn giữ tên truy cập và hiển thị nhãn qua tooltip khi rê chuột hoặc focus. Panel chỉ dành cho menu vẫn giữ nguyên biểu mẫu và chữ hiển thị.

Bộ bố trí di chuyển control hiện có, nên plugin vẫn chịu trách nhiệm về hành động và trạng thái. Chọn văn bản trước khi mở More tools để định dạng vùng chọn đó. Dialog chỉnh sửa trả focus về vùng soạn thảo. Search, Templates, Page layout và Assets trả về nút mở nếu nút còn hiển thị, nếu không thì về nút đại diện của menu nhóm chứa nó, rồi More tools, hoặc về vùng soạn thảo nếu không có đích nào hiển thị.

### Hành vi menu nhóm

- Menu nhóm chứa chính control gốc của plugin, không phải bản sao: trạng thái active/disabled, vùng chọn đang có và dialog vẫn do plugin sở hữu. Menu dùng control HTML gốc, cuộn bên trong khi dài và nằm trong viewport như More tools. Control trong menu chỉ hiển thị icon trong một lưới gọn tối đa bốn cột, vẫn giữ tên truy cập và hiển thị tooltip khi rê chuột hoặc focus, kể cả control bị disabled khi rê chuột.
- Control mà plugin không cung cấp bị bỏ qua. Nhóm không còn control nào thì ẩn cả nút đại diện và không để lại vạch phân cách. Nhóm chỉ có control đang disabled, ví dụ Table group khi con trỏ ở ngoài bảng hoặc editor read-only, vẫn hiển thị.
- Khi thiếu chỗ, nút đại diện chuyển nguyên khối vào More tools theo thứ tự cấu hình; control con không bị rải thành nút riêng. Trong More tools, nhóm vẫn mở được như một menu con. Khi rộng lại, nhóm trở về đúng hàng, cụm và vị trí.
- Mở một nhóm khác sẽ đóng nhóm đang mở mà không đóng More tools chứa nó. Nhấp ngoài nhóm đang mở sẽ đóng nhóm đó; nhấp ngoài More tools cũng đóng More tools và các nhóm con. Thao tác tại đích nhấp vẫn diễn ra và focus không bị kéo về toolbar. Nhấp bên trong trigger/menu không bị coi là nhấp ngoài disclosure đó; kích hoạt hành động con sẽ đóng nhóm và cả More tools nếu nhóm nằm trong đó, theo chính sách command hiện hữu.
- Enter hoặc Space mở nhóm, Tab đi vào control bên trong. Escape đóng lớp sâu nhất: với nhóm trên hàng, Escape đóng nhóm và focus nút đại diện; với nhóm trong More tools, Escape thứ nhất chỉ đóng nhóm và focus nút đại diện, Escape thứ hai đóng More tools và focus nút More tools. ArrowLeft, ArrowRight, Home và End bỏ qua control nằm trong menu đang đóng và giữ hướng RTL.
- Nếu control vừa dùng không còn hiển thị, focus quay về nút đại diện của nhóm nếu nhìn thấy, nếu không thì về More tools, cuối cùng về vùng soạn thảo.

Xóa ID chỉ thay đổi vị trí. Để thay tập command, dùng mảng `toolbar` hiện có và [cách ghép plugin](../readme-vi.md#sdk-configuration). Việc ghi ID không bật plugin tùy chọn; ID hợp lệ nhưng không có control do plugin cung cấp sẽ được bỏ qua.

## 4. Tương thích SDK và browser

Điểm lựa chọn là [`createEditor`](../../../src/editor/src/index.ts). Tùy chọn `toolbar` hiện có vẫn là `readonly string[] | false`; không có tùy chọn bố cục công khai.

| Cách khởi tạo | Hợp đồng bố trí |
| --- | --- |
| SDK `createEditor`, không truyền `toolbar` | Dùng bố cục JSON đã build. Control không được xếp và UI host không có ID chuẩn nằm trong More tools. |
| Gọi browser factory trực tiếp, không truyền `toolbar` | Giữ mặc định browser (`undo`, `redo`, `fullViewport`) và control plugin, không import JSON của SDK. |
| SDK hoặc browser với mảng tường minh, kể cả `[]` | Giữ thứ tự và ngữ nghĩa command trong mảng, cùng control do plugin sở hữu. Không dùng JSON hay giới hạn hàng của JSON. Cơ chế fallback hiện có đưa các nút command sau mười hai nút đầu vào More tools. |
| SDK hoặc browser với `toolbar: false` | Ẩn toàn bộ toolbar, gồm control plugin và panel. Đăng ký control không làm toolbar hiện lại. |

Mảng tường minh điều khiển nút command, không điều khiển mọi control UI do plugin sở hữu. Vì vậy, `toolbar: []` không tắt UI plugin. Truyền `defaultToolbar` hoặc `defaultToolbar.filter(...)` cũng là truyền mảng tường minh và không dùng bố cục JSON. SDK vẫn export [`defaultToolbar`](../../../src/editor/src/toolbar.ts) như cũ; đây không phải danh mục ID của JSON.

ID trong JSON có thể chỉ nút mở dialog dù command có cùng tên. Trong bố cục JSON, `sourceEdit` là nút mở HTML source của plugin Writing. Với mảng tường minh `['sourceEdit']`, nút command giữ ngữ nghĩa command ban đầu và nút mở riêng của plugin vẫn là node riêng. Không dùng ID nút mở như `search` làm phần tử mảng command, trừ khi thực sự có command đã đăng ký cung cấp tên đó.

Plugin host hiện có vẫn có thể gọi `editor.toolbar.append(...)`. Trong chế độ JSON, các node gốc chưa đăng ký của chúng được giữ nguyên khối trong More tools, theo thứ tự tiếp nhận sau công cụ chuẩn. Nhãn và icon không trở thành ID JSON được hỗ trợ. Các nhánh không dùng JSON giữ hành vi append của host.


## 5. Kiểm tra, build lại và chạy

Chạy từ thư mục gốc của repo sau khi chuẩn bị công cụ, dependency và Rust target theo [yêu cầu build và hướng dẫn đóng gói](../readme-vi.md#1-công-cụ-cần-có-để-build). Demo kiểm thử không cần Python/PHP/React/Vue.

Sau khi sửa JSON, kiểm tra cấu hình mà không build lại Wasm:

```sh
node --input-type=module -e "import { checkToolbarLayout } from './src/tools/checks/toolbar-layout.mjs'; await checkToolbarLayout(process.cwd());"
```

Kiểm tra thành công kết thúc mà không in output. Build lại theo thứ tự này, rồi khởi động demo kiểm thử:

```sh
pnpm build:wasm
pnpm build:packages
pnpm dev
```

Mở `http://127.0.0.1:4173/`. Thay đổi chiều rộng editor, mở More tools và kiểm tra các control đã chọn. Nhấn `Ctrl+C` để dừng server. Các lệnh do [manifest workspace](../../../package.json), [script build Wasm](../../../src/tools/build/wasm.mjs), [script build package](../../../src/tools/build/packages.mjs) và [cấu hình demo](../../../src/tools/config/vite.config.ts) sở hữu.

Không bỏ qua `build:wasm` sau khi sửa nguồn: `build:packages` từ chối fingerprint nguồn/môi trường cũ hoặc artifact Wasm không khớp. Build lại cả hai sau khi sửa cấu hình. Để cập nhật ứng dụng khác, đóng gói và cài package đã build lại theo [hướng dẫn build và tích hợp đầy đủ](../readme-vi.md#2-build-và-đóng-gói).

## 6. Lỗi cấu hình

Cả build package và dev kiểm tra config cùng profile được chọn, không có fallback. Build kiểm tra trước khi thay output package. Lỗi gồm đường dẫn nguồn và, với phần tử không hợp lệ, vị trí mảng như `rows[0][1][0]`. Lỗi trong menu nhóm chỉ ra trường cụ thể, ví dụ `rows[1][3][3].icon` hoặc `rows[1][3][3].items[0]`; lỗi ID lặp còn báo vị trí dùng đầu tiên.

| Vấn đề | Cách sửa |
| --- | --- |
| `editor.json` bị thiếu, hỏng JSON hoặc không phải object | Cung cấp object có chuỗi `layoutProfile`. |
| `layoutProfile` thiếu/sai kiểu, đường dẫn tuyệt đối, thoát thư mục hoặc ký tự phân cách URL | Dùng tên tệp `.json` trực tiếp như `"default.json"`, không có dấu phân cách thư mục, `?` hoặc `#`. |
| Profile không tồn tại hoặc symlink ra ngoài thư mục layout | Tạo tệp JSON được chọn trực tiếp trong `src/editor/config/layout/`. |
| Sai cú pháp JSON, có comment hoặc dấu phẩy ở cuối | Dùng JSON hợp lệ với object cấp cao nhất và mảng `rows`. |
| `showOutline` hoặc `showDocumentMinimap` không phải boolean | Dùng `true` hoặc `false`, không dùng chuỗi hay số. |
| Không có hàng hoặc có hơn ba hàng | Giữ từ một đến ba hàng. |
| Hàng hoặc cụm rỗng, hoặc sai tầng mảng | Giữ mọi hàng và cụm không rỗng, chỉ đặt ID hoặc object nhóm ở tầng trong cùng. |
| ID rỗng hoặc không phải chuỗi | Dùng chuỗi không rỗng trong danh mục hỗ trợ. |
| ID không tồn tại, sai chữ hoa/chữ thường hoặc `"|"` | Dùng đúng ID được hỗ trợ; vạch phân cách đến từ ranh giới cụm. |
| ID lặp lại, kể cả ở hàng khác, giữa nút trực tiếp và `items` hoặc giữa hai nhóm | Chỉ giữ một lần xuất hiện trên toàn bộ bố cục. `icon` không tính là một lần dùng. |
| ID panel hoặc hành động nội bộ của dialog/panel, kể cả trong `items` | Giữ UI đó trong menu hoặc dialog do plugin sở hữu. |
| Object nhóm thiếu khóa, có khóa ngoài `id`, `label`, `icon`, `items` hoặc trường sai kiểu | Dùng đúng bốn khóa với chuỗi không rỗng và `items` là mảng chuỗi không rỗng. |
| `id` nhóm có khoảng trắng đầu/cuối, trùng nhóm khác hoặc trùng ID control/panel | Đặt ID bố trí riêng như `listTools`. |
| `icon` không phải ID control được hỗ trợ | Dùng ID control trong danh mục, như `bulletList` hoặc `insertTable`; không dùng tên icon, URL hoặc SVG. |
| Object nhóm nằm trong `items` | Không lồng nhóm; đặt nhóm thứ hai trực tiếp trong một cụm. |

Ví dụ, `{"rows":[]}` vi phạm giới hạn hàng và `{"rows":[[["bold","bold"]]]}` vi phạm quy tắc ID duy nhất. Sửa vị trí được báo, chạy lại lệnh kiểm tra, rồi build lại Wasm và package. Control tùy chọn hợp lệ nhưng chưa được cung cấp sẽ được bỏ qua lúc chạy; không cần tạo nút giả hoặc ID thay thế.
