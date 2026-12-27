import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PlanMeter } from '@harv/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RouteStore } from './routes.ts';

const dirs: string[] = [];
const open: RouteStore[] = [];
function store() {
  const dir = mkdtempSync(join(tmpdir(), 'harv-routes-'));
  dirs.push(dir);
  const s = new RouteStore(join(dir, 'harv.db'));
  open.push(s);
  return s;
}
afterEach(() => {
  vi.useRealTimers();
  for (const s of open.splice(0)) s.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const H = 60 * 60 * 1000;
const T0 = Date.parse('2026-11-20T08:00:00Z');
const session = (percent: number, resetsAt: number): PlanMeter => ({
  kind: 'session',
  label: 'Session',
  percent,
  resetsAt,
  severity: 'normal',
});

/** One reply at `at` on model·effort costing `usd`. */
function reply(s: RouteStore, at: number, usd: number, model = 'sonnet', effort: 'medium' | 'high' = 'medium', steps?: number) {
  vi.setSystemTime(at);
  s.add({ chatId: `c${at}`, model, effort, source: 'classifier', reason: 'test' });
  s.finishLast(`c${at}`, { inputTokens: 1000, outputTokens: 100, durationMs: 1000, costUsd: usd, ...(steps ? { steps } : {}) });
}

// The user's report note (2026-11-25): "i want harv to guess the token/plan usage of a task or plan accurately".
describe('the cost guide', () => {
  it('logs a meter reading only when it changed or every 30 minutes', () => {
    const s = store();
    s.logMeter([session(10, T0 + 5 * H)], T0);
    // Claude's reset time wobbles by a few ms from reading to reading: still the same window.
    s.logMeter([session(10, T0 + 5 * H - 37)], T0 + 10 * 60_000);
    s.logMeter([session(11, T0 + 5 * H)], T0 + 11 * 60_000);
    s.logMeter([session(11, T0 + 5 * H)], T0 + 45 * 60_000);
    const rows = (s as unknown as { db: { prepare: (q: string) => { all: () => unknown[] } } }).db.prepare('SELECT * FROM meter_log').all();
    expect(rows).toHaveLength(3);
  });

  it('turns meter movement and logged costs into % per dollar, and costs per reply by model', () => {
    vi.useFakeTimers();
    const s = store();
    // Two session windows: $2 moved the meter 10%, then $1 moved it 6%.
    for (const [start, moved, usd] of [
      [T0, 10, 2],
      [T0 + 6 * H, 6, 1],
    ] as const) {
      const resets = start + 5 * H;
      s.logMeter([session(20, resets)], start);
      for (let i = 0; i < 4; i++) reply(s, start + (i + 1) * 10 * 60_000, usd / 4);
      s.logMeter([session(20 + moved, resets)], start + H);
    }
    for (let i = 0; i < 3; i++) reply(s, T0 + 20 * H + i * 60_000, 0.6, 'opus');
    const g = s.costGuide(T0 + 24 * H);
    expect(g.windows).toBe(2);
    // $2 at 5 %/$ and $1 at 6 %/$: the middle by spend.
    expect(g.sessionPerUsd).toBeCloseTo(5);
    expect(g.perReply[0]).toMatchObject({ pick: 'sonnet·medium', replies: 8 });
    expect(g.perReply.find((r) => r.pick === 'opus·medium')?.median).toBeCloseTo(0.6);
  });

  it('gives what a step costs on each model, once enough steps are logged', () => {
    vi.useFakeTimers();
    const s = store();
    reply(s, T0, 1.2, 'opus', 'medium', 20);
    reply(s, T0 + 60_000, 0.6, 'opus', 'medium', 10);
    reply(s, T0 + 120_000, 0.5, 'sonnet', 'medium', 5); // too few to say
    reply(s, T0 + 180_000, 9, 'opus'); // an older row without steps
    expect(s.costGuide(T0 + H).perStep).toEqual([{ pick: 'opus·medium', steps: 30, usd: expect.closeTo(0.06) }]);
  });

  it('gives no rate until there are enough windows with real spend', () => {
    vi.useFakeTimers();
    const s = store();
    s.logMeter([session(20, T0 + 5 * H)], T0);
    reply(s, T0 + 60_000, 0.1);
    s.logMeter([session(25, T0 + 5 * H)], T0 + H);
    const g = s.costGuide(T0 + 2 * H);
    expect(g.sessionPerUsd).toBeUndefined();
    expect(g.perReply).toEqual([]);
  });

  it('leaves the holiday readings (usage at half weight) out of the rate, and halves it while they last', () => {
    vi.useFakeTimers();
    const s = store();
    const window = (start: number, moved: number, usd: number) => {
      s.logMeter([session(20, start + 5 * H)], start);
      for (let i = 0; i < 4; i++) reply(s, start + (i + 1) * 10 * 60_000, usd / 4);
      s.logMeter([session(20 + moved, start + 5 * H)], start + H);
    };
    const at = (t: string) => Date.parse(t);
    window(at('2026-12-19T10:00:00Z'), 10, 2);
    window(at('2026-12-20T10:00:00Z'), 10, 2);
    for (const day of ['24', '26', '28', '30']) window(at(`2026-12-${day}T10:00:00Z`), 5, 2);
    const during = s.costGuide(at('2026-12-30T20:00:00Z'));
    expect(during.sessionPerUsd).toBeCloseTo(2.5);
    expect(during.weight).toEqual({ weight: 0.5, until: at('2027-01-04T00:00:00Z') });
    // Two weeks on, the normal readings from before the holidays still give the rate.
    const after = s.costGuide(at('2027-01-04T10:00:00Z'));
    expect(after.sessionPerUsd).toBeCloseTo(5);
    expect(after.weight).toBeUndefined();
  });
});
