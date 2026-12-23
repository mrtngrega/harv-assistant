// What every chat's system prompt carries, section by section (no model call, nothing written).
// Usage: npx tsx scripts/ui-check/prompt-size.ts [--project <name>] [--out <file>]
import { writeFileSync } from 'node:fs';
import { HARV_REPO } from '../../apps/server/src/agent/harvSelf.ts';
import { buildOptions, type ChatContext } from '../../apps/server/src/agent/options.ts';

const arg = (name: string) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined);
const project = arg('--project');
const store = { history: () => [], transcript: () => null, title: () => '' };
const chat = {
  store,
  tabId: 'prompt-size',
  gate: {},
  desktop: { type: 'stdio', command: 'x' },
  desktopArea: null,
  ...(project ? { project: { id: 'p', name: project, path: HARV_REPO } } : {}),
} as unknown as ChatContext;
const made = buildOptions('opus', 'medium', new AbortController(), { chat }).systemPrompt;
const text = typeof made === 'string' ? made : made && 'append' in made ? (made.append ?? '') : '';
const out = arg('--out');
if (out) writeFileSync(out, text);
const words = (s: string) => s.split(/\s+/).filter(Boolean).length;
for (const part of text.split(/\n(?=#{1,2} )/)) console.log(String(words(part)).padStart(6), part.split('\n')[0]!.slice(0, 90));
console.log(String(words(text)).padStart(6), `words in all, about ${Math.round(text.length / 3.6 / 100) / 10}k tokens`);
