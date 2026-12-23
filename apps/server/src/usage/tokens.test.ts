import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { TokenCounter } from './tokens.ts';

const dir = mkdtempSync(join(tmpdir(), 'harv-tokens-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const HOUR = 60 * 60 * 1000;
const now = Date.now();
const call = (id: string, hoursAgo: number, input: number, output: number, read = 0, written = 0) =>
  `${JSON.stringify({
    type: 'assistant',
    timestamp: new Date(now - hoursAgo * HOUR).toISOString(),
    message: {
      id,
      content: [{ type: 'text', text: 'the café is closed' }],
      usage: { input_tokens: input, output_tokens: output, cache_read_input_tokens: read, cache_creation_input_tokens: written },
    },
  })}\n`;

describe('tokens used in a plan window', () => {
  it('counts new tokens once per call, not the context read again, helpers included, inside the window only', async () => {
    mkdirSync(join(dir, 'p', 's1', 'subagents'), { recursive: true });
    const chat = join(dir, 'p', 's1.jsonl');
    writeFileSync(
      chat,
      [
        call('a', 30, 1000, 0),
        // One call on two lines, the second with more output.
        call('b', 2, 1, 5, 100, 10),
        call('b', 2, 1, 9, 100, 10),
        `${JSON.stringify({ type: 'user', message: { content: '"usage" "assistant"' } })}\n`,
        'not json "usage" "assistant"\n',
        call('old', 9 * 24, 5000, 0),
      ].join(''),
    );
    writeFileSync(join(dir, 'p', 's1', 'subagents', 'agent-1.jsonl'), call('c', 1, 7, 0));
    // The same call in a resumed copy.
    writeFileSync(join(dir, 'p', 's2.jsonl'), call('b', 2, 1, 9, 100, 10));
    const counter = new TokenCounter(dir);
    await counter.scan();
    expect(counter.since(now - 5 * HOUR)).toBe(20 + 7);
    expect(counter.since(now - 7 * 24 * HOUR)).toBe(1027);

    // It grows: only the new part is read, and a half-written line waits for its end.
    const next = call('d', 0.5, 40, 2);
    appendFileSync(chat, next.slice(0, 60));
    await counter.scan();
    expect(counter.since(now - 5 * HOUR)).toBe(27);
    appendFileSync(chat, next.slice(60));
    await counter.scan();
    expect(counter.since(now - 5 * HOUR)).toBe(69);
  });

  it('is zero without transcripts', async () => {
    const counter = new TokenCounter(join(dir, 'none'));
    await counter.scan();
    expect(counter.since(0)).toBe(0);
  });
});
