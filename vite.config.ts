import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { defineConfig } from 'vitest/config';
import { pitchsideApi } from './tools/pitchside-api.ts';

/** Shown on the main menu: package version and the commit it was built from (e.g. "v0.1.0 · 3d178b6"). */
function appVersion(): string {
  const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as {
    version: string;
  };
  let commit = 'dev';
  try {
    commit = execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim();
  } catch {
    // not a git checkout: just the version
  }
  return `v${version} · ${commit}`;
}

export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify(appVersion()) },
  // Relative asset paths so the build works from any sub-path (GitHub Pages, itch.io, etc.).
  base: './',
  // 127.0.0.1, not "localhost": Node may bind that to IPv6 only, which some browsers can't reach.
  server: { host: '127.0.0.1', port: 5173 },
  build: { target: 'es2022', sourcemap: true, chunkSizeWarningLimit: 1000 },
  test: { include: ['shared/**/*.test.ts', 'client/net/**/*.test.ts'], environment: 'node' },
  // Dev only: Pitchside's save/delete API (tools/pitchside.html).
  plugins: [pitchsideApi(import.meta.dirname)],
});
