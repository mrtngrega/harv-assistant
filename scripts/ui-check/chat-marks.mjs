// The mark on each chat (lib/marks.ts): working, finished while elsewhere, needs an answer; in the tabs and the history.
// Made-up server messages in a hidden browser: nothing is sent, no chat changes. Needs three chats open in Harv.
// Usage: node scripts/ui-check/chat-marks.mjs
import { FAKE_SERVER, launch } from './cdp.mjs';

const page = await launch({ width: 1600, height: 800 });
await page.send('Page.addScriptToEvaluateOnNewDocument', { source: FAKE_SERVER });
await page.goto('http://127.0.0.1:4316/');
await page.sleep(4000);
const say = (msg) =>
  page.eval(`window.__harvSocket.dispatchEvent(new MessageEvent('message', { data: ${JSON.stringify(JSON.stringify(msg))} }))`);
const tabs = JSON.parse(await page.eval(`JSON.stringify([...document.querySelectorAll('[data-tab]')].map((t) => t.dataset.tab))`));
if (tabs.length < 4) {
  console.log('Open at least four tabs first.');
  await page.close();
  process.exit(2);
}
const [a, b, c] = tabs;
await page.eval(`document.querySelector('[data-tab="${tabs.at(-1)}"] [role=tab]').click()`);
const marks = async () =>
  JSON.parse(
    await page.eval(`JSON.stringify({
      tabs: Object.fromEntries([...document.querySelectorAll('[data-tab]')].map((t) => [t.dataset.tab, t.querySelector('[role=img]')?.getAttribute('aria-label') ?? null])),
      history: [...document.querySelectorAll('[role=img][aria-label]')].filter((e) => !e.closest('[data-tab]')).map((e) => (e.closest('button')?.textContent ?? '').trim().slice(0, 20) + ' = ' + e.getAttribute('aria-label')).filter((s) => /working|Finished|Needs/.test(s)),
    })`),
  );
let bad = 0;
const check = (what, ok, got) => {
  if (!ok) bad++;
  console.log(ok ? 'ok  ' : 'BAD ', what, ok ? '' : JSON.stringify(got));
};
const start = (tabId) => say({ type: 'chat.started', tabId, model: 'Opus 5.6', effort: 'medium', auto: true, reason: 'check' });
await start(a);
await start(b);
await say({ type: 'chat.assistant', tabId: b, text: 'Done.' });
await say({ type: 'chat.done', tabId: b, ok: true, stopped: false });
await say({ type: 'chat.notice', tabId: c, message: 'Held, waiting for your yes: #1 Check · made up' });
await page.sleep(500);
let m = await marks();
check('a chat Harv works in turns a ring', m.tabs[a] === 'Harv is working', m);
check('one that finished while elsewhere has a check', m.tabs[b] === 'Finished', m);
check('one that waits for a yes has a "!"', m.tabs[c] === 'Needs your answer', m);
check(`the history shows them too (${m.history.join(', ')})`, m.history.length >= 2, m);
console.log(await page.shot('chat-marks'));
await page.eval(`document.querySelector('[data-tab="${b}"] [role=tab]').click()`);
await page.sleep(300);
m = await marks();
check('opening the finished one takes its check away', m.tabs[b] !== 'Finished', m);
await say({ type: 'chat.done', tabId: a, ok: true, stopped: true });
await page.sleep(300);
m = await marks();
check('a stopped one gets no check', m.tabs[a] === null || !/Finished|working/.test(m.tabs[a]), m);
await page.eval(`localStorage.removeItem('harv.unseen')`);
await page.close();
console.log(bad ? `${bad} bad` : 'all good');
process.exit(bad ? 1 : 0);
