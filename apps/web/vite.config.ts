import { createHash } from 'node:crypto';
import { existsSync, readFileSync, watchFile } from 'node:fs';
import type { ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { SERVER_PORT } from '@harv/shared';

const server = `http://127.0.0.1:${SERVER_PORT}`;
const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));

/** Where the open dashboards hear that a new build is there (src/lib/liveBuild.ts has the same path). */
const BUILD_EVENTS = '/__harv/build';

/**
 * Harv runs the built dashboard (`vite preview`; the speed round, 2026-12-13: the dev server ran React's
 * development build every day, ~6x the script at rest). A new build (`npm run build -w @harv/web`)
 * reloads every open dashboard by itself, like Vite's dev server did: this sends each one the build's
 * id when it connects and whenever dist/index.html changes; a dashboard that sees another id reloads.
 * The id is the page's hash, so an identical build reloads nothing.
 */
function liveBuild(): Plugin {
  const index = at('dist/index.html');
  const idOf = () => (existsSync(index) ? createHash('sha1').update(readFileSync(index)).digest('hex').slice(0, 12) : '');
  return {
    name: 'harv-live-build',
    configurePreviewServer(preview) {
      const clients = new Set<ServerResponse>();
      let id = idOf();
      watchFile(index, { interval: 1000 }, () => {
        const next = idOf();
        if (!next || next === id) return;
        id = next;
        for (const res of clients) res.write(`data: ${id}\n\n`);
      });
      preview.middlewares.use((req, res, next) => {
        if (req.url?.split('?')[0] === '/' || req.url?.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache');
        if (req.url !== BUILD_EVENTS) return next();
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
        res.write(`retry: 2000\ndata: ${id}\n\n`);
        clients.add(res);
        req.on('close', () => clients.delete(res));
      });
    },
  };
}

// The same address and proxy for the dev server (`npm run dev`) and the built one (`npm run harv`).
const shared = {
  host: '127.0.0.1',
  // Harv's own port, not Vite's default 5173.
  // Strict: if it's taken, fail loudly instead of wandering to another port the app doesn't know.
  port: 4316,
  strictPort: true,
  // changeOrigin stays false: the server checks the real Host.
  proxy: {
    '/api': { target: server, changeOrigin: false },
    '/ws': { target: server, ws: true, changeOrigin: false },
  },
};

export default defineConfig({
  plugins: [react(), tailwindcss(), liveBuild()],
  server: {
    ...shared,
    // Only the dashboard's own code may be served, never the rest of the repo
    // (harv_report.md, .env…): the dashboard, the shared package and the installed packages.
    fs: { allow: [at('.'), at('../../packages/shared'), at('../../node_modules')] },
  },
  // The built dashboard serves only dist/, nothing else of the repo.
  preview: shared,
});
