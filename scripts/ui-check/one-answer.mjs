// A reply the source check sends back reaches the chat once, checked: no draft before it. Uses the plan: one Haiku
// reply with a web search. Makes its own chat and deletes it. Usage: node scripts/ui-check/one-answer.mjs
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';

const WebSocket = createRequire(import.meta.url)('ws');
const tabId = randomUUID();
const ws = new WebSocket('ws://127.0.0.1:4317/ws', { headers: { Origin: 'http://127.0.0.1:4316' } });
const send = (m) => ws.send(JSON.stringify(m));
const events = [];
let answer = '';
let worked = false;
let lateDeltas = 0;
const end = (code) => {
  send({ type: 'chat.delete', tabId });
  setTimeout(() => process.exit(code), 500);
};
ws.on('open', () =>
  send({
    type: 'chat.send',
    tabId,
    model: 'haiku',
    effort: 'low',
    text: 'Search the web once for how long wireless CarPlay delays audio, and answer right from the search results with two links. Do not open the pages first.',
  }),
);
ws.on('message', (raw) => {
  const m = JSON.parse(String(raw));
  if (m.tabId !== tabId) return;
  if (m.type === 'chat.tool') {
    worked = true;
    events.push(`step  ${m.name} ${m.detail}`.slice(0, 110));
  }
  if (m.type === 'chat.delta' && worked) lateDeltas += 1;
  if (m.type === 'chat.retract') events.push('taken off the screen');
  if (m.type === 'chat.assistant') answer = m.text;
  if (m.type === 'chat.assistant') events.push(`SAID  (${m.text.length} chars) ${m.text.replace(/\s+/g, ' ').slice(0, 110)}`);
  if (m.type === 'chat.done') {
    console.log(events.join('\n'));
    const long = events.filter((e) => e.startsWith('SAID') && Number(/\((\d+)/.exec(e)[1]) > 300).length;
    const last = events.at(-1)?.startsWith('SAID');
    // The answer itself, not a line about it ("the answer stands", 2026-12-22): it has the two links asked for.
    const whole = (answer.match(/https?:[/][/]/g) ?? []).length >= 2;
    if (!whole) console.log('The last reply is not the answer: ' + answer.slice(0, 200));
    const ok = m.ok && long <= 1 && last && whole && lateDeltas === 0;
    console.log(`${ok ? 'PASS' : 'FAIL'}  one answer, at the end (${long} long texts, ${lateDeltas} words shown early)`);
    end(ok ? 0 : 1);
  }
});
setTimeout(() => end(1), 240_000).unref();
