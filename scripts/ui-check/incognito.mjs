// In the Harv app: an incognito chat with one /haiku /low message holding a made-up word, then a search for
// that word in ~/.harv and ~/.claude while it's open and after it's closed (uses the plan a little).
// Usage: node scripts/ui-check/incognito.mjs [port]. Exit 1 when a trace is left after closing.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { attach } from './cdp.mjs';

const word = `zorbl${Math.random().toString(36).slice(2, 10)}`;
const started = Date.now() - 1000;
/** Files changed since the test began that hold the word (a name or path with it counts too). */
function traces(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    try {
      if (e.isDirectory()) {
        if (!/^(node_modules|tools|kasa|windows-mcp|piper|models|plugins|cache|\.git)$/.test(e.name)) traces(p, out);
      } else if (p.includes(word) || (statSync(p).mtimeMs >= started && readFileSync(p).includes(word))) out.push(p);
    } catch {
      // Locked or gone meanwhile.
    }
  }
  return out;
}
const look = () => [join(homedir(), '.harv'), join(homedir(), '.claude')].flatMap((d) => traces(d));

const app = await attach({ port: Number(process.argv[2] ?? 9444) });
const click = (label) =>
  app.eval(
    `(() => { const b = [...document.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === ${JSON.stringify(label)}); b?.click(); return !!b; })()`,
  );
console.log('button', await click('New incognito chat'));
await app.sleep(700);
console.log(
  'empty chat says:',
  await app.eval(`[...document.querySelectorAll('.harv-log p')].map((p) => p.textContent.slice(0, 90)).join(' | ')`),
);
console.log(await app.shot('incognito-empty'));
await app.eval(`(() => { const t = document.querySelector('form textarea, form input[type=text]'); t.focus(); })()`);
await app.send('Input.insertText', { text: `/haiku /low Run this with Bash: echo ${word}. Then say in one line what it printed.` });
await app.sleep(300);
await app.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
await app.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
await app.sleep(4000);
for (let i = 0; i < 60 && (await app.eval(`/esc to stop/.test(document.body.innerText)`)); i++) await app.sleep(1000);
await app.sleep(6000);
console.log('log:', await app.eval(`document.querySelector('.harv-log').innerText.slice(-500)`));
console.log(await app.shot('incognito-reply'));
console.log(
  'in history while open:',
  await app.eval(`(document.querySelector('nav[aria-label^="Chat history"]')?.innerText ?? '').includes(${JSON.stringify(word)})`),
);
console.log('traces while open:', look());
const closed = await app.eval(
  `(() => { const tab = document.querySelector('[role=tab][aria-selected="true"]'); const b = tab?.parentElement.querySelector('button[aria-label^="Close"]'); b?.click(); return b?.getAttribute('aria-label') ?? null; })()`,
);
console.log('closed', closed);
await app.sleep(3000);
const left = look();
console.log('traces after closing:', left);
process.exit(left.length ? 1 : 0);
