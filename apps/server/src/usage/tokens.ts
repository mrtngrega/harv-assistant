import { createReadStream, existsSync } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { PlanMeter } from '@harv/shared';

const PROJECTS = join(homedir(), '.claude', 'projects');
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * The new tokens Claude read or wrote on this computer, from the transcripts Claude Code keeps (Harv's chats and
 * helpers are in them too). Context read again
 * from the cache doesn't count: it was 98% of the total and said nothing (the user, 2026-12-23). Not in them:
 * claude.ai, and Harv's own small calls (the router), which keep no transcript.
 */
export class TokenCounter {
  private files = new Map<string, { size: number; rest: string }>();
  /** One API call is written on several lines, and again in a resumed copy: counted once by its message id. */
  private calls = new Map<string, { at: number; n: number }>();
  private scanning: Promise<void> | null = null;

  constructor(private dir = PROJECTS) {}

  /** Reads what the transcripts gained since the last look. */
  scan(now = Date.now()): Promise<void> {
    this.scanning ??= this.read(now - WEEK_MS).finally(() => (this.scanning = null));
    return this.scanning;
  }

  since(at: number): number {
    let sum = 0;
    for (const c of this.calls.values()) if (c.at >= at) sum += c.n;
    return sum;
  }

  private async read(oldest: number): Promise<void> {
    for (const [id, c] of this.calls) if (c.at < oldest) this.calls.delete(id);
    if (!existsSync(this.dir)) return;
    for (const name of await readdir(this.dir, { recursive: true })) {
      if (!name.endsWith('.jsonl')) continue;
      const path = join(this.dir, name);
      try {
        const { size, mtimeMs } = await stat(path);
        const known = this.files.get(path);
        if (mtimeMs < oldest || known?.size === size) continue;
        await this.file(path, size, known && known.size < size ? known : { size: 0, rest: '' }, oldest);
      } catch {
        // Gone or locked: the next look tries again.
      }
    }
  }

  private async file(path: string, size: number, from: { size: number; rest: string }, oldest: number): Promise<void> {
    let rest = from.rest;
    for await (const chunk of createReadStream(path, { start: from.size, end: size - 1, encoding: 'latin1' })) {
      const lines = (rest + String(chunk)).split('\n');
      // A line still being written waits for its end.
      rest = lines.pop()!;
      for (const line of lines) this.line(line, oldest);
    }
    this.files.set(path, { size, rest });
  }

  private line(line: string, oldest: number): void {
    if (!line.includes('"usage"') || !line.includes('"assistant"')) return;
    try {
      const e = JSON.parse(line) as { type?: string; timestamp?: string; message?: { id?: string; usage?: Record<string, unknown> } };
      const u = e.message?.usage;
      const at = Date.parse(e.timestamp ?? '');
      if (e.type !== 'assistant' || !e.message?.id || !u || !(at >= oldest)) return;
      const n = ['input_tokens', 'output_tokens', 'cache_creation_input_tokens'].reduce(
        (sum, key) => sum + (typeof u[key] === 'number' ? u[key] : 0),
        0,
      );
      const known = this.calls.get(e.message.id);
      this.calls.set(e.message.id, { at: known?.at ?? at, n: Math.max(known?.n ?? 0, n) });
    } catch {
      // A damaged line.
    }
  }
}

/** When the window a plan meter is about began; undefined for the per-model ones. */
export function windowOf(m: PlanMeter): number | undefined {
  if (!m.resetsAt) return undefined;
  if (m.kind === 'session') return m.resetsAt - 5 * 60 * 60 * 1000;
  return m.kind === 'weekly_all' ? m.resetsAt - WEEK_MS : undefined;
}
