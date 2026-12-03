const input = process.env.WASM_EDITOR_PACKAGE_BASE_PORT ?? '4174';
if (!/^[0-9]+$/.test(input) || Number(input) < 1 || Number(input) > 65533) throw new Error('Invalid WASM_EDITOR_PACKAGE_BASE_PORT');
const base = Number(input);
export const packagePorts = { html: base, php: base + 1, frameworks: base + 2 };
export const packageURLs = {
  html: `http://127.0.0.1:${packagePorts.html}/`,
  php: `http://127.0.0.1:${packagePorts.php}/`,
  frameworks: `http://127.0.0.1:${packagePorts.frameworks}/editor/`,
};
