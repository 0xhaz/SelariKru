import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';
import { cspMeta } from './src/build/csp.ts';
import { hostedEnvGuard } from './src/build/hosted.ts';

// The test harness page (tests/harness) is served by the dev server only. It is not a build input, so fakes never reach the production bundle. The one input is
// index.html.

/**
 * H9: `vite build --mode hosted` (pnpm build:hosted) is the hosted demo tour: demo data with Run locally and no model calls, into dist-hosted/. The flag is a
 * build-time constant, so the hosted root is not in the real build and the live root is not in the hosted one. The real build fails without the Firebase config
 * it needs for Auth; the hosted demo has no sign-in and needs none (build/hosted.ts).
 */
export default defineConfig(({ mode }) => {
  const hosted = mode === 'hosted';
  const env = { ...loadEnv(mode, fileURLToPath(new URL('.', import.meta.url)), 'VITE_'), ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k.startsWith('VITE_'))) };
  return {
    // The CSP meta tag goes into the built page only (H11 fix round 2): the dev server's React refresh preamble is inline.
    plugins: [react(), tailwindcss(), cspMeta(), hostedEnvGuard(env, { hosted })],
    define: { 'import.meta.env.VITE_HOSTED_DEMO': JSON.stringify(hosted ? '1' : '') },
    server: { host: '127.0.0.1', port: 5173, strictPort: true },
    build: { outDir: hosted ? 'dist-hosted' : 'dist', rollupOptions: { input: { main: fileURLToPath(new URL('./index.html', import.meta.url)) } } },
  };
});
