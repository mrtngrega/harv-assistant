// What the plan meter charges for the real Claude Code in a pseudo-terminal (Harv's Claude Code view), on one
// read-only job. Uses the plan (~$1–3 of notional cost). Nothing else may use the plan meanwhile.
// Usage: npx tsx scripts/ui-check/claude-rate.ts <out folder> "<prompt>" [model]
import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { query } from '@anthropic-ai/claude-agent-sdk';
import { callCost, type CallTokens } from '../../apps/server/src/usage/price.ts';

const need = createRequire(new URL('../../apps/server/package.json', import.meta.url));
const { spawn } = need('@lydell/node-pty') as typeof import('@lydell/node-pty');
const [out, prompt, model = 'opus'] = process.argv.slice(2) as [string, string, string?];

interface Entry {
  type?: string;
  entrypoint?: string;
  message?: { id: string; model: string; stop_reason?: string; usage?: CallTokens; content?: { text?: string }[] };
}

/** No Claude Code or billing names from this shell: the terminal's claude is a session of its own. */
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE|ANTHROPIC|AI_AGENT$)/i.test(k))) as Record<
  string,
  string
>;

async function meter(): Promise<Record<string, number>> {
  const q = query({ prompt: '/usage', options: { env, maxTurns: 1, persistSession: false, settingSources: [] } });
  for await (const msg of q) {
    const report = (msg as { usage_report?: unknown }).usage_report;
    if (msg.type === 'assistant' && report) {
      writeFileSync(join(out, 'usage-report.json'), JSON.stringify(report, null, 2));
      const text = JSON.stringify(report);
      return Object.fromEntries([...text.matchAll(/"kind":"(\w+)"[^{}]*?"percent":([\d.]+)/g)].map((m) => [m[1]!, Number(m[2])]));
    }
  }
  return {};
}

const program =
  process.platform === 'win32'
    ? join(process.env.APPDATA!, 'npm/node_modules/@anthropic-ai/claude-code/bin/claude.exe')
    : join(homedir(), '.local/bin/claude');
const session = randomUUID();
const transcript = () => {
  const root = join(homedir(), '.claude/projects');
  const dir = readdirSync(root).find((d) => existsSync(join(root, d, `${session}.jsonl`)));
  if (!dir) return [];
  return readFileSync(join(root, dir, `${session}.jsonl`), 'utf8')
    .split('\n')
    .flatMap((l) => {
      try {
        return [JSON.parse(l) as Entry];
      } catch {
        return [];
      }
    });
};

const before = await meter();
console.log('before', JSON.stringify(before));
const started = Date.now();
const pty = spawn(
  program,
  [
    '--session-id',
    session,
    '--model',
    model,
    '--effort',
    'medium',
    '--allowedTools',
    'Read,Grep,Glob,Bash(git show:*),Bash(git log:*)',
    '--disallowedTools',
    'Edit,Write,Agent',
    '--',
    prompt,
  ],
  { name: 'xterm-256color', cols: 120, rows: 40, cwd: process.cwd(), env },
);
let raw = '';
pty.onData((d) => (raw += d));
let exited = false;
pty.onExit(() => (exited = true));
const done = () => {
  const last = transcript().findLast((e) => e.type === 'assistant' || e.type === 'user');
  return last?.type === 'assistant' && last.message?.stop_reason === 'end_turn';
};
while (!exited && !done() && Date.now() - started < 9 * 60_000) await new Promise((r) => setTimeout(r, 1500));
const finished = done();
pty.write('\x03');
setTimeout(() => pty.write('\x03'), 400);
await new Promise((r) => setTimeout(r, 2500));
if (!exited) pty.kill();
writeFileSync(join(out, 'screen.raw'), raw);

const calls = new Map<string, NonNullable<Entry['message']>>();
const eps = new Set<string>();
for (const e of transcript()) {
  if (e.entrypoint) eps.add(e.entrypoint);
  if (e.type === 'assistant' && e.message?.usage) calls.set(e.message.id, e.message);
}
let cost = 0;
for (const m of calls.values()) cost += callCost(['opus', 'sonnet', 'haiku'].find((f) => m.model.includes(f)) ?? 'opus', m.usage);
// The meter follows a little later than the last call: read it until it stands still.
let after = await meter();
for (let i = 0; i < 4; i++) {
  await new Promise((r) => setTimeout(r, 60_000));
  const next = await meter();
  const still = JSON.stringify(next) === JSON.stringify(after);
  after = next;
  if (still && i > 0) break;
}
console.log('after', JSON.stringify(after));
console.log(
  `finished ${finished}; entrypoint ${[...eps].join(',')}; ${calls.size} requests; $${cost.toFixed(2)}; ${Math.round((Date.now() - started) / 1000)} s`,
);
for (const k of Object.keys(after))
  console.log(`${k}: ${(after[k]! - (before[k] ?? 0)).toFixed(0)} points, ${((after[k]! - (before[k] ?? 0)) / cost).toFixed(2)} per $`);
console.log(
  '\n--- its answer\n' +
    (transcript().findLast((e) => e.type === 'assistant')?.message.content ?? []).map((c: { text?: string }) => c.text ?? '').join(''),
);
process.exit(0);
