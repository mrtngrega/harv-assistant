// Scrolling up in a chat while Harv streams a reply, with touchpad-sized steps (a few px each) and with
// mouse-wheel notches. The log must stay where the user scrolled, not snap back to the newest output
// (the user's report, 2026-11-27: "I couldn't scroll up" on the notebook's touchpad). Made-up server
// messages handed to this headless page's WebSocket: no plan usage, nothing saved.
// Usage: node scripts/ui-check/scroll-up.mjs [width]
import { launch } from './cdp.mjs';

const width = Number(process.argv[2] ?? 1500);
const page = await launch({ width, height: 900 });
await page.send('Page.addScriptToEvaluateOnNewDocument', {
  source: `(() => {
    const Real = window.WebSocket;
    window.WebSocket = function (...args) { const ws = new Real(...args); if (String(args[0]).endsWith("/ws")) window.__harvSocket = ws; return ws; };
    window.WebSocket.prototype = Real.prototype;
    Object.assign(window.WebSocket, { OPEN: 1, CLOSED: 3, CONNECTING: 0, CLOSING: 2 });
  })();`,
});
await page.goto('http://127.0.0.1:4316/');
for (let i = 0; i < 40 && !(await page.eval('typeof window.__harvSocket?.onmessage === "function"')); i++) await page.sleep(250);
const tabId = await page.eval(`(() => {
  const url = performance.getEntriesByType('resource').map((e) => e.name).find((n) => n.includes('/src/lib/chatStore.ts'));
  return import(url).then((m) => m.getChatState().activeId);
})()`);
if (!(await page.eval(`!!document.querySelector('.harv-log')`))) {
  console.log(`No chat log: the active tab (${tabId}) isn't a chat. Open a chat in Harv and run this again.`);
  await page.close();
  process.exit(1);
}
const fake = (msg) => page.eval(`(window.__harvSocket.onmessage({ data: ${JSON.stringify(JSON.stringify({ tabId, ...msg }))} }), true)`);
const fromBottom = () =>
  page.eval(
    `(() => { const el = document.querySelector('.harv-log'); return Math.round(el.scrollHeight - el.scrollTop - el.clientHeight); })()`,
  );
const box = await page.eval(
  `(() => { const r = document.querySelector('.harv-log').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`,
);

await fake({ type: 'chat.started', model: 'Sonnet 5.5', effort: 'medium', auto: true, reason: 'test' });
await fake({ type: 'chat.delta', text: Array.from({ length: 120 }, (_, i) => `Line ${i} of a long reply.`).join('\n\n') });
await page.sleep(400);

/** Streams a word every 50 ms while the wheel scrolls `steps` times by `dy` px, `every` ms apart. */
async function scrollWhileStreaming(label, dy, steps, every) {
  let streaming = true;
  const stream = (async () => {
    for (let i = 0; streaming; i++) {
      await fake({ type: 'chat.delta', text: ` word${i}` });
      await page.sleep(50);
    }
  })();
  for (let i = 0; i < steps; i++) {
    await page.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: box[0], y: box[1], deltaX: 0, deltaY: dy });
    await page.sleep(every);
  }
  await page.sleep(300);
  const after = await fromBottom();
  streaming = false;
  await stream;
  await page.sleep(200);
  const later = await fromBottom();
  const ok = after > 100 && later > 100;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}: ${after} px from the bottom after scrolling, ${later} px after more output`);
  return ok;
}

const results = [];
results.push(await scrollWhileStreaming('touchpad (8 px steps)', -8, 40, 16));
// Back to the newest output, as the ↓ button does.
await page.eval(`(document.querySelector('button[title="Back to the newest output"]')?.click(), true)`);
await page.sleep(300);
console.log(`     back down: ${await fromBottom()} px from the bottom`);
results.push(await scrollWhileStreaming('mouse wheel (120 px notches)', -120, 4, 80));
// Scrolling back down to the bottom by hand follows the output again.
await page.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: box[0], y: box[1], deltaX: 0, deltaY: 100000 });
await page.sleep(300);
await fake({ type: 'chat.delta', text: '\n\nMore output after scrolling back down.' });
await page.sleep(300);
const follows = (await fromBottom()) < 5;
console.log(`${follows ? 'ok  ' : 'FAIL'} scrolled back to the bottom: follows new output (${await fromBottom()} px)`);
results.push(follows);

await fake({ type: 'chat.done', ok: true, stopped: false, usage: { inputTokens: 9000, outputTokens: 1302, durationMs: 4200 } });
console.log(page.logs.filter((l) => /error|exception/i.test(l)).join('\n'));
await page.close();
process.exit(results.every(Boolean) ? 0 : 1);
