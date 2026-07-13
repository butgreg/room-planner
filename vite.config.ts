import path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Optional override so e2e/playwright.config.ts's webServer can point the dep-optimizer
  // cache somewhere guaranteed-writable (see that file's comment): this environment's
  // node_modules/.vite/deps was previously polluted by a root-owned process and a plain user
  // can neither delete nor regenerate the files inside it (EACCES), which otherwise breaks
  // every `npm run test:e2e` invocation before a single spec runs. Unset for `npm run dev` /
  // `npm run build`, which keep using Vite's normal `node_modules/.vite` default.
  ...(process.env.SHELVES_VITE_CACHE_DIR ? { cacheDir: process.env.SHELVES_VITE_CACHE_DIR } : {}),
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
  assetsInclude: ['**/*.glb'],
  build: {
    target: 'es2022',
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/three/')) return 'three';
          return undefined;
        },
      },
    },
  },
});
