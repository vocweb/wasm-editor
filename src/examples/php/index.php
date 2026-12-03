<?php
$initialHTML = '<p>Xin chào từ PHP. Văn bản &amp; dấu nháy "được giữ nguyên".</p>';
header('Content-Type: text/html; charset=utf-8');
header("Content-Security-Policy: default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; connect-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'");
?>
<!doctype html>
<html lang="vi">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Ví dụ PHP - Wasm Editor</title>
    <link rel="stylesheet" href="./node_modules/@wasm-editor/editor/dist/editor.css">
    <link rel="stylesheet" href="./node_modules/@wasm-editor/editor/dist/wasme-style.css">
    <link rel="stylesheet" href="./page.css">
    <script type="module" src="./main.js"></script>
  </head>
  <body>
    <main>
      <h1>Ví dụ PHP</h1>
      <p id="status" role="status">Đang tải trình soạn thảo...</p>
      <div id="editor" data-initial-html="<?= htmlspecialchars($initialHTML, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?>"></div>
      <button id="export" type="button" disabled>Xuất HTML</button>
      <label for="output">HTML đã xuất</label>
      <textarea id="output" rows="8" readonly></textarea>
    </main>
  </body>
</html>
