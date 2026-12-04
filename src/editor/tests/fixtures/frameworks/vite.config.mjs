import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = process.env.WASM_EDITOR_CONSUMER_DIR;
if (!root) throw new Error('WASM_EDITOR_CONSUMER_DIR must name the directory owned by package-server');
const require = createRequire(join(root, 'package.json'));
const { default: vue } = await import(pathToFileURL(require.resolve('@vitejs/plugin-vue')).href);
export default {
  root, base: '/editor/', plugins: [vue()], esbuild: { jsx: 'automatic' },
  build: { outDir: 'dist', emptyOutDir: true, assetsInlineLimit: 0, rollupOptions: { input: { react: join(root, 'react.html'), vue: join(root, 'vue.html'), plugin: join(root, 'plugin.html') } } },
};
