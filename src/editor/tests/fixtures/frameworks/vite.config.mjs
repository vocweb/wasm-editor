import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../../../../tests/artifacts/package-consumer-frameworks/', import.meta.url));
const require = createRequire(join(root, 'package.json'));
const { default: vue } = await import(pathToFileURL(require.resolve('@vitejs/plugin-vue')).href);
export default {
  root, base: '/editor/', plugins: [vue()], esbuild: { jsx: 'automatic' },
  build: { outDir: 'dist', emptyOutDir: true, assetsInlineLimit: 0, rollupOptions: { input: { react: join(root, 'react.html'), vue: join(root, 'vue.html'), plugin: join(root, 'plugin.html') } } },
};
