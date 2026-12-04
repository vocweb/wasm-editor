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
    <link rel="stylesheet" href="./page.css">
    <script type="module" src="./main.js"></script>
  </head>
  <body>
    <main data-editor-example>
      <h1>Ví dụ PHP</h1>
      <p data-status role="status">Đang tải trình soạn thảo...</p>
      <div data-editor data-initial-html="<?= htmlspecialchars($initialHTML, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?>"></div>
      <button data-export type="button" disabled>Xuất HTML</button>
      <label>HTML đã xuất<textarea data-output rows="8" readonly></textarea></label>
    </main>
  </body>
</html>
