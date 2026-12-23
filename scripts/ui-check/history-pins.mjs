// In the Harv app: pins and unpins the newest chat in the history and folds the Projects section, then
// puts both back. Usage: node scripts/ui-check/history-pins.mjs [port]. Exit 1 on a fail.
import { attach } from './cdp.mjs';

const app = await attach({ port: Number(process.argv[2] ?? 9444) });
const click = (label) =>
  app.eval(
    `(() => { const b = [...document.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent).startsWith(${JSON.stringify(label)})); b?.click(); return !!b; })()`,
  );
const groups = () =>
  app.eval(`(() => {
    const nav = document.querySelector('nav[aria-label^="Chat history"]');
    return [...nav.querySelectorAll('.overflow-y-auto > div')].map((g) => ({ head: g.firstElementChild.textContent, rows: g.children.length - 1, first: g.children[1]?.textContent.slice(0, 40) }));
  })()`);

const opened = await click('Expand history');
await app.sleep(600);
const before = await groups();
console.log('before', JSON.stringify(before));
const dated = before.find((g) => !/^(Pinned|Projects|Chats)/.test(g.head));
let ok = true;
const check = (name, pass) => {
  console.log(pass ? 'ok  ' : 'FAIL', name);
  ok &&= pass;
};
await click(`Pin ${dated.first}`);
await app.sleep(600);
const pinned = await groups();
check('the chat is under Pinned', pinned[0].head === 'Pinned' && JSON.stringify(pinned[0]).includes(dated.first));
console.log(await app.shot('history-pinned'));
const wasOpen = before.some((g) => g.head === 'Projects');
await click('Projects');
await app.sleep(600);
const folded = (await groups()).find((g) => g.head.startsWith('Projects'));
check('Projects folds and unfolds', wasOpen ? folded.rows === 0 && /\(\d+\)/.test(folded.head) : folded.rows > 0);
console.log(await app.shot('history-folded'));
await click('Projects');
await click(`Unpin ${dated.first}`);
await app.sleep(600);
check('back as it was', JSON.stringify(await groups()) === JSON.stringify(before));
if (opened) await click('Collapse history');
process.exit(ok ? 0 : 1);
