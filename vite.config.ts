import { defineConfig } from 'vitest/config';
import { teamAdminApi } from './tools/team-admin-api.ts';

export default defineConfig({
  // Relative asset paths so the build works from any sub-path (GitHub Pages, itch.io, etc.).
  base: './',
  server: { port: 5173 },
  build: { target: 'es2022', sourcemap: true, chunkSizeWarningLimit: 1000 },
  test: { include: ['shared/**/*.test.ts'], environment: 'node' },
  // Dev only: the team manager's save/delete API (tools/team-manager.html).
  plugins: [teamAdminApi(import.meta.dirname)],
});
