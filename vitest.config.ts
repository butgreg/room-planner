import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
  test: {
    environment: 'node',
    passWithNoTests: true,
    setupFiles: ['./src/test/setupIndexedDB.ts'],
    // Playwright owns e2e/*.spec.ts (its own test() global, run via `npm run test:e2e`) -
    // vitest's default include glob would otherwise pick them up too and crash on the
    // mismatched test() call.
    exclude: ['**/node_modules/**', '**/dist/**', 'e2e/**'],
  },
});
