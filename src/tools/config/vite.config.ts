import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { toolbarLayoutProfile } from '../build/toolbar-layout-profile.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
export default defineConfig(async () => ({
  plugins: [await toolbarLayoutProfile(root)],
  root: fileURLToPath(new URL('../../examples/acceptance', import.meta.url)),
  server: { host: '127.0.0.1', port: 4173, strictPort: true, fs: { allow: [root] } },
  build: { outDir: fileURLToPath(new URL('../../tests/artifacts/acceptance', import.meta.url)), emptyOutDir: true, assetsInlineLimit: 0, target: 'es2022' },
}));
