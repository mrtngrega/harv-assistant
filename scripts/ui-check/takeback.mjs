// A queued message already with Claude is taken back before he reads it, and the one after it still arrives.
// Uses the plan: one Haiku reply. Makes its own chat and deletes it again. Usage: node scripts/ui-check/takeback.mjs
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';

const require = createRequire(import.meta.url);
const WebSocket = require('ws');
const tabId = randomUUID();
const ws = new WebSocket('ws://127.0.0.1:4317/ws', { headers: { Origin: 'http://127.0.0.1:4316' } });
const send = (m) => ws.send(JSON.stringify(m));
const say = (text) => send({ type: 'chat.send', tabId, text, model: 'haiku', effort: 'low' });
const results = [];
const check = (name, ok, extra = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? `  (${extra})` : ''}`);
};
let queued = false;
let asked = false;
let removed;
const replies = [];
const you = [];

const end = (code) => {
  send({ type: 'chat.delete', tabId });
  setTimeout(() => process.exit(code), 500);
};
ws.on('open', () =>
  say(
    'This is a test. Run this one command and nothing else, in the foreground: node -e "setTimeout(() => console.log(1), 12000)". Then answer in one short line.',
  ),
);
ws.on('message', (raw) => {
  const msg = JSON.parse(String(raw));
  if ((msg.tabId ?? msg.chat?.id) !== tabId) return;
  if (msg.type === 'chat.tool' && !queued) {
    queued = true;
    say('End your answer with the word BANANA.');
    say('End your answer with the word CHERRY.');
  }
  if (msg.type === 'chat.queued' && !asked && msg.items.length === 2 && msg.items.every((q) => q.handed)) {
    asked = true;
    removed = msg.items[0].id;
    send({ type: 'chat.unqueue', tabId, id: removed });
  }
  if (msg.type === 'chat.tookBack') check('the message came back', msg.ok && msg.id === removed);
  if (msg.type === 'chat.queued' && asked) console.log('queue:', msg.items.map((q) => q.text.slice(-7)).join(' | ') || '(empty)');
  if (msg.type === 'chat.line' && msg.line.kind === 'you') you.push(msg.line.text);
  if (msg.type === 'chat.assistant') replies.push(msg.text);
  if (msg.type === 'chat.done') {
    const all = replies.join('\n');
    console.log('harv:', all);
    check('both were with Claude first', asked);
    check('Claude never read the one taken back', !/BANANA/i.test(all) && !you.some((t) => /BANANA/.test(t)));
    check('the other one arrived', /CHERRY/i.test(all) && you.some((t) => /CHERRY/.test(t)));
    end(results.every(Boolean) && results.length === 4 ? 0 : 1);
  }
});
setTimeout(() => {
  console.log('timed out');
  end(1);
}, 120_000).unref();
