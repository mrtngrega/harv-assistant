/* global URL, process, console */
// `npm run serve` (what `npm run harv` runs): builds the dashboard, then serves the build with
// `vite preview` (vite.config.ts). A failed build still serves the last good one, so Harv starts.
// A script, not `build || echo && preview` in package.json: Windows' cmd groups that as
// `build || (echo && preview)`, so a good build never started the preview (2026-12-13).
import { spawnSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const vite = fileURLToPath(new URL('../../node_modules/vite/bin/vite.js', import.meta.url));

const build = spawnSync(process.execPath, [vite, 'build', '--logLevel', 'warn'], { cwd: here, stdio: 'inherit' });
if (build.status !== 0) {
  console.error('The dashboard build failed: serving the last good one.');
  if (!existsSync(fileURLToPath(new URL('./dist/index.html', import.meta.url)))) process.exit(1);
}
const preview = spawn(process.execPath, [vite, 'preview'], { cwd: here, stdio: 'inherit' });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => preview.kill(signal));
preview.on('exit', (code) => process.exit(code ?? 0));
