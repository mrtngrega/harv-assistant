// /clear, /restart and /exit in a chat's Claude Code view, and the screen after switching views, with the real
// Claude Code. Only its own commands are typed, so it uses no plan. Makes its own chat and deletes it.
// Usage: node scripts/ui-check/claude-commands.mjs [--app [port]]
import { createRequire } from 'node:module';
import { attach, launch } from './cdp.mjs';

const WebSocket = createRequire(import.meta.url)('ws');
const inApp = process.argv.includes('--app');
const ui = inApp ? await attach({ port: Number(process.argv[process.argv.indexOf('--app') + 1]) || 9444 }) : await launch({});
if (!inApp) await ui.goto('http://127.0.0.1:4316/');
let failed = 0;
const check = (name, ok, extra = '') => {
  if (!ok) failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? `  (${extra})` : ''}`);
};
const SCREEN = "(document.querySelector('.xterm-rows')?.innerText ?? '')";
const screen = () => ui.eval(SCREEN);
const until = async (test, ms = 20_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const s = await screen().catch(() => '');
    if (test(s)) return s;
    await ui.sleep(200);
  }
  return null;
};
const ready = (s) => /^[❯>]/m.test(s) && /context \d+%/.test(s);
const enter = async (text) => {
  await ui.eval("document.querySelector('.xterm-helper-textarea').focus()");
  await ui.type(text);
  await until((s) => s.includes(text), 5000);
  await ui.sleep(300);
  await ui.key('Enter', 'Enter', 13);
};
const view = (id, name) =>
  ui.eval(`window.__harvLib('chatStore').then((m) => (m.chat.setView(${JSON.stringify(id)}, ${JSON.stringify(name)}), true))`);

const before = await ui.eval("window.__harvLib('chatStore').then((m) => m.getChatState().activeId)");
const id = await ui.eval("window.__harvLib('chatStore').then((m) => m.chat.newTab())");
const ws = new WebSocket('ws://127.0.0.1:4317/ws', { headers: { Origin: 'http://127.0.0.1:4316' } });
let hello;
ws.on('message', (raw) => {
  const m = JSON.parse(String(raw));
  if (m.type === 'hello') hello = m;
});
await new Promise((r) => ws.once('open', r));
for (let i = 0; i < 30 && !hello; i++) await ui.sleep(100);
try {
  const meters = hello.usage.meters.map((m) => `${m.kind} ${Math.round(m.percent)}% ${m.tokens ?? 'no tokens'}`);
  check('the plan meters carry the tokens used', hello.usage.meters.filter((m) => m.tokens > 0).length >= 2, meters.join(', '));
  // The Harv project: a folder the user trusts already.
  const harv = JSON.stringify(hello).match(/"id":"([\w-]+)","name":"Harv"/)?.[1];
  if (!harv) throw new Error('No Harv project here.');
  ws.send(JSON.stringify({ type: 'chat.setProject', tabId: id, projectId: harv }));
  await ui.sleep(500);
  await view(id, 'claude');
  check('Claude Code is up', !!(await until(ready, 30_000)));

  await view(id, 'chat');
  await ui.sleep(500);
  await view(id, 'claude');
  const back = await until(ready, 5000);
  check('its input box and status line are there after switching views', !!back && (back.match(/─{20,}/g) ?? []).length >= 2);
  console.log(await ui.shot('claude-commands-back'));

  await enter('/clear');
  await ui.sleep(2500);
  check('/clear leaves it ready', !!(await until(ready)));

  await enter('/restart');
  const gone = await until((s) => !ready(s), 5000);
  check('/restart closes it and starts it again', gone !== null && !!(await until(ready, 30_000)));
  check('without a refusal', !/Can't switch|restrictions/i.test(await screen()));
  console.log(await ui.shot('claude-commands-restarted'));

  await enter('/exit');
  const shell = await until((s) => /Type claude to go back/.test(s) && /^(PS .*>|.*[$#])\s*$/m.test(s), 20_000);
  check('/exit leaves it for the shell', !!shell);
  await enter('echo shell-works');
  check('a command runs there', !!(await until((s) => /^shell-works/m.test(s), 8000)));
  console.log(await ui.shot('claude-commands-shell'));
  await enter('claude');
  check('claude goes back in', !!(await until(ready, 30_000)));

  // The X on an open view, as it shows on hover.
  // A browser started over SSH has no mouse, so nothing there opens on hover.
  if (!(await ui.eval("matchMedia('(hover: hover)').matches"))) console.log('SKIP  the X: this browser has no mouse');
  else {
    const at = await ui.eval(
      '(() => { const r = document.querySelector(\'[aria-label="Show in this chat"]\').getBoundingClientRect(); return { x: r.right - 20, y: r.y + r.height / 2 }; })()',
    );
    for (const dx of [6, 3, 0]) await ui.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x - dx, y: at.y });
    await ui.sleep(700);
    const x = await ui.eval(
      '(() => { const b = document.querySelector(\'[role=radiogroup] [aria-label="Close Claude Code"]\'); const v = b?.previousElementSibling.getBoundingClientRect(); return v ? { x: v.x + 12, y: v.y + v.height / 2 } : null; })()',
    );
    await ui.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x.x, y: x.y });
    await ui.sleep(300);
    // Really there for the mouse, right up to its top edge (the menu's clip cut it off once).
    const seen = await ui.eval(
      '(() => { const b = document.querySelector(\'[role=radiogroup] [aria-label="Close Claude Code"]\'); const r = b.getBoundingClientRect(); return { w: r.width, whole: r.width > 0 && [2, r.height / 2, r.height - 2].every((y) => b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + y))) }; })()',
    );
    check('the X shows on hover, whole', seen.whole, JSON.stringify(seen));
    console.log(await ui.shot('claude-commands-x'));
  }
} catch (err) {
  failed += 1;
  console.log(String(err));
  console.log(await ui.shot('claude-commands-error'));
} finally {
  console.log('page errors:', ui.logs.filter((l) => /^(EXCEPTION|error)/.test(l)).slice(0, 5));
  ws.send(JSON.stringify({ type: 'chat.delete', tabId: id }));
  if (before) await ui.eval(`window.__harvLib('chatStore').then((m) => (m.chat.setActive(${JSON.stringify(before)}), true))`);
  await ui.sleep(500);
  ws.close();
  await ui.close();
}
process.exit(failed ? 1 : 0);
