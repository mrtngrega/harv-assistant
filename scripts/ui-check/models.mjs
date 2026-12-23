// After an SDK update: each model answers with one tool call, and which real version ran (read from the
// session's transcript). Uses the plan: one short reply per model. Makes its own chats and deletes them.
// Usage: node scripts/ui-check/models.mjs [opus sonnet haiku fable]   (default: opus sonnet haiku)
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join } from 'node:path';

const WebSocket = createRequire(import.meta.url)('ws');
const models = process.argv.slice(2).length ? process.argv.slice(2) : ['opus', 'sonnet', 'haiku'];
const ws = new WebSocket('ws://127.0.0.1:4317/ws', { headers: { Origin: 'http://127.0.0.1:4316' } });
const send = (m) => ws.send(JSON.stringify(m));
const chats = new Map(models.map((model) => [randomUUID(), { model, word: `ok-${randomUUID().slice(0, 8)}`, text: '', from: 0 }]));
const NL = String.fromCharCode(10);
const PROJECTS = join(homedir(), '.claude', 'projects');

/** The model ids in the transcript that holds this chat's own word. */
function ranOn(word) {
  const since = Date.now() - 5 * 60_000;
  for (const dir of readdirSync(PROJECTS)) {
    if (!/harv-workspace$/.test(dir)) continue;
    for (const f of readdirSync(join(PROJECTS, dir))) {
      const path = join(PROJECTS, dir, f);
      if (!f.endsWith('.jsonl') || statSync(path).mtimeMs < since) continue;
      const text = readFileSync(path, 'utf8');
      // Its own word comes back as this chat's command; other chats only list it among the recent ones.
      const lines = text.split(NL).filter((l) => l.includes('"type":"assistant"'));
      if (!lines.some((l) => l.includes('echo ' + word))) continue;
      return [...new Set(lines.flatMap((l) => /"model":"(claude-[a-z0-9-]+)"/.exec(l)?.[1] ?? []))].join(', ');
    }
  }
  return 'no transcript found';
}

let left = chats.size;
let bad = 0;
const end = () => {
  for (const tabId of chats.keys()) send({ type: 'chat.delete', tabId });
  setTimeout(() => process.exit(bad ? 1 : 0), 500);
};
ws.on('open', () => {
  for (const [tabId, c] of chats) {
    c.from = Date.now();
    const text = `This is a test. Run this one command: echo ${c.word}. Then answer with only what it printed.`;
    send({ type: 'chat.send', tabId, model: c.model, effort: 'low', text });
  }
});
ws.on('message', (raw) => {
  const m = JSON.parse(String(raw));
  const c = chats.get(m.tabId);
  if (!c) return;
  if (m.type === 'chat.assistant') c.text = m.text;
  if (m.type !== 'chat.done') return;
  const ran = ranOn(c.word);
  const ok = m.ok && c.text.includes(c.word) && ran.includes(c.model);
  if (!ok) bad += 1;
  console.log(
    `${ok ? 'PASS' : 'FAIL'}  ${c.model}: ${ran}, ${((Date.now() - c.from) / 1000).toFixed(1)} s${ok ? '' : `  (${m.error ?? c.text})`}`,
  );
  left -= 1;
  if (!left) end();
});
setTimeout(() => {
  console.log('timed out');
  bad += 1;
  end();
}, 90_000).unref();
