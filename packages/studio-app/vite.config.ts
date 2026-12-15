import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import { SAKUGRA_WEB_ASSETS, sakugraWebAsset } from './src/brand/sakugraSealIcon.ts';

// The seal icons + manifest are rendered at build time, so no binary icon is committed.
const sakugraWebAssets: Plugin = {
  name: 'sakugra-web-assets',
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      const asset = sakugraWebAsset((req.url ?? '').split('?')[0].replace(/^\//, ''));
      if (!asset) return next();
      res.setHeader('content-type', asset.type);
      res.end(asset.body);
    });
  },
  generateBundle() {
    for (const fileName of SAKUGRA_WEB_ASSETS) this.emitFile({ type: 'asset', fileName, source: sakugraWebAsset(fileName)!.body });
  },
};

const atelierWorkbench: Plugin = {
  name: 'sakugra-atelier-workbench',
  apply: 'build',
  buildStart() {
    this.emitFile({
      type: 'chunk',
      id: fileURLToPath(new URL('./src/atelier/atelierFilmEntry.ts', import.meta.url)),
      fileName: 'assets/film-workbench.js',
    });
  },
};

// The page and its module worker bundle the same recipe code the Node CLI runs.
export default defineConfig({
  root: import.meta.dirname,
  base: './',
  cacheDir: '../../.tools/vite-cache',
  logLevel: 'warn',
  plugins: [sakugraWebAssets, atelierWorkbench],
  build: { outDir: 'dist', emptyOutDir: true, target: 'es2023', minify: true, sourcemap: false },
  worker: { format: 'es' },
  server: { host: '127.0.0.1', port: 5185, strictPort: true },
});
