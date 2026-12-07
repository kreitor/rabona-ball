import { defineConfig } from 'vitest/config';
import { pitchsideApi } from './tools/pitchside-api.ts';

export default defineConfig({
  // Relative asset paths so the build works from any sub-path (GitHub Pages, itch.io, etc.).
  base: './',
  // 127.0.0.1, not "localhost": Node may bind that to IPv6 only, which some browsers can't reach.
  server: { host: '127.0.0.1', port: 5173 },
  build: { target: 'es2022', sourcemap: true, chunkSizeWarningLimit: 1000 },
  test: { include: ['shared/**/*.test.ts'], environment: 'node' },
  // Dev only: Pitchside's save/delete API (tools/pitchside.html).
  plugins: [pitchsideApi(import.meta.dirname)],
});
