// How long a switch to each chat tab takes in the app: click → the next frame painted. Puts the tab that was active back.
// Usage: node scripts/ui-check/tab-switch.mjs [port]   (the app started with --remote-debugging-port, CLAUDE.md)
import { attach } from './cdp.mjs';

const app = await attach({ port: Number(process.argv[2] ?? 9444) });
const result = await app.eval(`(async () => {
  const tabs = () => [...document.querySelectorAll('[data-tab]')];
  const was = tabs().find((t) => t.classList.contains('bg-white/10'))?.dataset.tab; // the active tab's look (ChatPanel)
  const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const out = [];
  for (const id of tabs().map((t) => t.dataset.tab)) {
    if (id === 'settings' || id === was) continue;
    const t0 = performance.now();
    document.querySelector('[data-tab="' + id + '"] button').click();
    await frame();
    const ms = performance.now() - t0;
    await new Promise((r) => setTimeout(r, 400));
    out.push({ tab: document.querySelector('[data-tab="' + id + '"]').textContent.trim().replace('×', '').slice(0, 24), ms: Math.round(ms), rows: document.querySelector('.harv-log')?.children.length ?? 0, fromBottom: (() => { const l = document.querySelector('.harv-log'); return l ? Math.round(l.scrollHeight - l.scrollTop - l.clientHeight) : 0; })() });
  }
  if (was) document.querySelector('[data-tab="' + was + '"] button')?.click();
  return JSON.stringify(out);
})()`);
for (const r of JSON.parse(result))
  console.log(
    String(r.ms).padStart(5),
    'ms',
    String(r.rows).padStart(5),
    'rows',
    String(r.fromBottom).padStart(5),
    'px from the bottom ',
    r.tab,
  );
await app.close();
