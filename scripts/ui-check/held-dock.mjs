// The Yes / No of each held step, docked on the command line (HeldDock): fake held steps in this headless page only.
// Its answers are caught here and never reach Harv; no plan usage, nothing saved.
//   node scripts/ui-check/held-dock.mjs [width]
import { FAKE_SERVER, launch } from './cdp.mjs';

const width = Number(process.argv[2] ?? 1500);
const page = await launch({ width, height: 900 });
await page.send('Page.addScriptToEvaluateOnNewDocument', {
  source: `window.__sent = []; ${FAKE_SERVER}
  (() => { const send = WebSocket.prototype.send; WebSocket.prototype.send = function (d) {
    if (typeof d === 'string' && d.includes('"chat.send"')) return void window.__sent.push(JSON.parse(d)); return send.call(this, d); }; })();`,
});
await page.goto('http://127.0.0.1:4316/');
for (let i = 0; i < 40 && !(await page.eval('typeof window.__harvSocket?.onmessage === "function"')); i++) await page.sleep(250);
const tabId = await page.eval(`window.__harvLib('chatStore').then((m) => m.chat.ensureTab())`);
await page.eval(`window.__harvLib('chatStore').then((m) => (m.chat.setView(${JSON.stringify(tabId)}, 'chat'), true))`);
const fake = (msg) => page.eval(`(window.__harvSocket.onmessage({ data: ${JSON.stringify(JSON.stringify({ tabId, ...msg }))} }), true)`);
const held = (n, title, why, command) =>
  fake({ type: 'chat.notice', tabId, message: `Held, waiting for your yes: #${n} ${title} · ${why}${command ? `\n${command}` : ''}` });
const press = (label) =>
  page.eval(
    `(() => { const want = ${JSON.stringify(label)}; const b = [...document.querySelectorAll('[data-held-dock] button')].find((x) => (x.getAttribute('aria-label') ?? x.textContent.trim()) === want); b?.click(); return !!b; })()`,
  );
const rows = () => page.eval(`document.querySelectorAll('[data-held-step]').length`);
const sent = async () => (await page.eval('window.__sent')).at(-1);
let bad = 0;
const check = (ok, what, more = '') => (console.log(ok ? 'PASS ' : 'FAIL ', what, more), ok || bad++);

async function turn(steps) {
  await fake({ type: 'chat.started', model: 'Sonnet 5.6', effort: 'high', auto: true, reason: 'test' });
  for (const s of steps) await held(...s);
  await fake({ type: 'chat.delta', text: `Teams and Phone Link are off. ${steps.length} left, and they need your yes.` });
  check((await rows()) === 0, 'nothing docked while he still works');
  await fake({ type: 'chat.done', ok: true, stopped: false, usage: { inputTokens: 1, outputTokens: 1, durationMs: 100 } });
  await page.sleep(500);
}

const uninstall = [1, 'Uninstall Steam', "Uninstalls software. Asked first: it can't simply be undone.", 'winget uninstall Valve.Steam'];
await turn([
  uninstall,
  [2, 'Stop the Hamachi service', 'Changes system settings.', 'Stop-Service Hamachi2Svc'],
  [
    3,
    "Delete Autodesk's downloaded installer folder",
    'Too big to back up: C:\\Autodesk\\WI (over 515 MB, 17+ files).',
    "Remove-Item 'C:\\Autodesk\\WI' -Recurse -Force",
  ],
]);
check((await rows()) === 3, 'three steps docked, each with Yes and No');
check(!(await page.eval(`[...document.querySelectorAll('.border-warn.bg-warn\\\\/10')].length`)), 'not shown a second time in the chat');
await press('show command');
await press('Yes: Uninstall Steam');
await page.sleep(300);
await page.shot(`held-dock-${width}`);
check((await page.eval('window.__sent.length')) === 0, 'waits until each step has its answer');
await press('No: Stop the Hamachi service');
await press("Yes: Delete Autodesk's downloaded installer folder");
await page.sleep(300);
const mixed = await sent();
check(mixed?.answer === 'yes' && String(mixed.answerItems) === '1,3', 'sends a yes to 1 and 3 only', JSON.stringify(mixed?.text));
check((await rows()) === 0, 'and the dock goes');

await turn([uninstall]);
await press('No: Uninstall Steam');
check((await sent())?.answer === 'no', 'one step answers at once');
await turn([uninstall, [2, 'Send the mail', 'Sends data over the network.']]);
await press('yes to all');
const all = await sent();
check(all?.answer === 'yes' && all.answerItems === undefined, 'yes to all');
const errors = page.logs.filter((l) => /error|exception/i.test(l));
check(!errors.length, 'no page errors', errors.join(' | ').slice(0, 300));
await page.close();
process.exit(bad ? 1 : 0);
