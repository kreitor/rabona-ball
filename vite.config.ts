import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Relative asset paths so the build works from any sub-path (GitHub Pages, itch.io, etc.).
  base: './',
  server: { port: 5173 },
  build: { target: 'es2022', sourcemap: true, chunkSizeWarningLimit: 1000 },
  test: { include: ['shared/**/*.test.ts'], environment: 'node' },
});
