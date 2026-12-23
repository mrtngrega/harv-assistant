import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { incognitoId, type StoredLine } from '@harv/shared';
import { absoluteDates, listMemories, remember } from './memory.ts';
import {
  applyExtract,
  backupHas,
  MemoryCare,
  parseExtract,
  parseTidy,
  QUIET_MS,
  TIDY_EVERY_MS,
  transcriptText,
  type CareDeps,
} from './memoryCare.ts';

const dirs: string[] = [];
const temp = () => {
  const d = mkdtempSync(join(tmpdir(), 'harv-care-'));
  dirs.push(d);
  return d;
};
afterEach(() => {
  vi.useRealTimers();
  dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true }));
});

const T0 = Date.now() - 3_600_000;
const line = (kind: StoredLine['kind'], text: string, at: number): StoredLine => ({ kind, text, at: T0 + at });
const chatLines = [
  line('you', 'my new bike is a Canyon Grizl, size M', 1),
  line('harv', 'Nice, noted the size.', 2),
  line('tool', 'Read · x', 3),
  line('you', 'I ride it to school', 4),
  line('you', '/opus', 5),
  line('you', 'also my brother Tom borrows it', 6),
];

describe('absolute dates', () => {
  const now = Date.parse('2026-12-01T10:00:00Z');
  it('turns today, yesterday and tomorrow into dates, in English and Slovak', () => {
    expect(absoluteDates('Bought it today, ships tomorrow.', now)).toBe('Bought it on 2026-12-01, ships on 2026-12-02.');
    expect(absoluteDates('Kúpil to včera, príde zajtra.', now)).toBe('Kúpil to 2026-11-30, príde 2026-12-02.');
    // Only whole words.
    expect(absoluteDates('todayish yesterdays', now)).toBe('todayish yesterdays');
  });
  it('remember stores dates, not "today"', () => {
    const dir = temp();
    remember('bike', 'Bought today.', dir);
    expect(listMemories(dir)[0]?.body).toMatch(/^Bought on \d{4}-\d\d-\d\d\.$/);
  });
});

describe('extract', () => {
  it("reads only the user's words and Harv's replies since the last pass, and counts real messages", () => {
    const t = transcriptText(chatLines, 0);
    expect(t.userMessages).toBe(3);
    expect(t.text).not.toContain('Read · x');
    expect(t.last).toBe(T0 + 6);
    expect(transcriptText(chatLines, T0 + 4).userMessages).toBe(1);
  });

  it("checks the model's answer: at most 3, a new note needs an about line, no secrets, real text", () => {
    const raw = `Sure: {"notes":[
      {"name":"Bikes","add":"The user's bike is a Canyon Grizl, size M.","about":"the user's bikes","keys":["grizl","canyon"]},
      {"name":"family","add":"Brother Tom borrows the bike."},
      {"name":"pc-setup","add":"short"},
      {"name":"wifi","add":"The router password: hunter22 for the guest net","about":"wifi"},
      {"name":"x","add":"Fourth note that is long enough.","about":"x"}]}`;
    const got = parseExtract(raw, ['pc-setup']);
    expect(got.map((n) => n.name)).toEqual(['bikes']);
    expect(parseExtract('no json here', [])).toEqual([]);
    expect(parseExtract('{"notes":[{"name":"pc-setup","add":"The user added a second SSD."}]}', ['pc-setup'])).toHaveLength(1);
  });

  it('adds lines to existing notes (never rewrites them) and makes new ones; a note that would grow too big is left', () => {
    const dir = temp();
    remember('pc-setup', 'Ryzen PC.', dir, { about: 'the PC', keys: ['ryzen'] });
    remember('big', 'x'.repeat(1990), dir, { about: 'big' });
    const done = applyExtract(
      [
        { name: 'pc-setup', add: 'A second SSD was added.', keys: ['ssd'] },
        { name: 'bikes', add: 'Canyon Grizl, size M.', about: "the user's bikes", keys: ['grizl'], projects: [] },
        { name: 'big', add: 'One more line that does not fit.' },
      ],
      dir,
      '2026-12-01',
    );
    expect(done).toEqual(['pc-setup', 'bikes']);
    const notes = new Map(listMemories(dir).map((m) => [m.name, m]));
    expect(notes.get('pc-setup')).toMatchObject({
      body: 'Ryzen PC.\n(2026-12-01) A second SSD was added.',
      keys: ['ryzen', 'ssd'],
      about: 'the PC',
    });
    expect(notes.get('bikes')).toMatchObject({ body: '(2026-12-01) Canyon Grizl, size M.', about: "the user's bikes" });
    expect(notes.get('big')?.body).toBe('x'.repeat(1990));
  });
});

describe('tidy plan checks', () => {
  const before = () => {
    const dir = temp();
    remember('user-profile', 'Alex.', dir);
    remember('email', 'Mail rule A.', dir, { about: 'mail' });
    remember('google', 'Mail rule A. Docs rule B.', dir, { about: 'google' });
    return { dir, notes: listMemories(dir) };
  };
  const plan = (o: object) => JSON.stringify(o);

  it('accepts a merge into a rewritten note', () => {
    const { notes } = before();
    const p = parseTidy(
      plan({
        notes: [{ name: 'google', about: 'Google and mail', keys: ['gmail'], content: 'Mail rule A. Docs rule B.' }],
        merged: [{ name: 'email', into: 'google' }],
        summary: 'merged email into google',
      }),
      notes,
    );
    expect(p).toMatchObject({ merged: [{ name: 'email', into: 'google' }], summary: 'merged email into google' });
  });

  it('refuses plans that would lose or leak something', () => {
    const { notes } = before();
    const note = { name: 'google', about: 'g', keys: [], content: 'x' };
    // Merged into a note that wasn't rewritten: its facts would be lost.
    expect(parseTidy(plan({ notes: [], merged: [{ name: 'email', into: 'google' }] }), notes)).toMatch(/wasn't rewritten/);
    expect(parseTidy(plan({ notes: [note], merged: [{ name: 'user-profile', into: 'google' }] }), notes)).toMatch(/core note/);
    expect(parseTidy(plan({ notes: [note], merged: [{ name: 'nope', into: 'google' }] }), notes)).toMatch(/isn't a note/);
    expect(parseTidy(plan({ notes: [{ ...note, content: 'y'.repeat(2001) }] }), notes)).toMatch(/over 2000/);
    expect(parseTidy(plan({ notes: [{ ...note, content: 'password: hunter22' }] }), notes)).toMatch(/secret/);
    expect(parseTidy(plan({ notes: [{ name: 'google', content: 'x' }] }), notes)).toMatch(/lacks/);
    expect(parseTidy('nothing', notes)).toBe('no JSON');
  });

  it('a core note stays core', () => {
    const { notes } = before();
    const p = parseTidy(plan({ notes: [{ name: 'user-profile', about: 'who', keys: [], always: false, content: 'Alex, 18.' }] }), notes);
    expect(typeof p !== 'string' && p.notes[0]?.always).toBe(true);
  });
});

function care(over: Partial<CareDeps> & { lines?: StoredLine[] } = {}) {
  const dir = temp();
  const notes: string[] = [];
  const notices: string[] = [];
  const ask = vi.fn(async (_model: string, _effort: string, _system: string, _prompt: string): Promise<string | null> => '{"notes":[]}');
  const deps: CareDeps = {
    settings: () => ({ memoryExtract: true, memoryTidy: true }),
    chat: () => ({ lines: over.lines ?? chatLines }),
    note: (_t, text) => notes.push(text),
    notice: (t) => notices.push(t),
    busy: () => false,
    sessionPercent: () => 10,
    idleSec: async () => 3600,
    tidyHere: true,
    ask,
    dir,
    statePath: join(dir, '..', `${dir.split(/[\\/]/).pop()}-state.json`),
    backups: join(temp(), 'backups'),
    ...over,
  };
  return { c: new MemoryCare(deps), deps, dir, notes, notices, ask };
}

describe('MemoryCare', () => {
  it('waits until a chat has been quiet, then extracts once; a new turn resets the wait', async () => {
    vi.useFakeTimers();
    const { c, ask } = care();
    c.turnEnded('a');
    await vi.advanceTimersByTimeAsync(QUIET_MS - 1000);
    c.turnStarted('a');
    c.turnEnded('a');
    await vi.advanceTimersByTimeAsync(QUIET_MS - 1000);
    expect(ask).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2000);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(ask.mock.calls[0]![0]).toBe('haiku');
    c.stop();
  });

  // A real chat (2026-12-22): the laptop was switched off within the half hour, so it was never read.
  it('a chat still waiting when Harv stops is read after the next start; an incognito one leaves no trace', async () => {
    vi.useFakeTimers();
    const first = care();
    first.c.turnEnded('a');
    first.c.turnEnded(incognitoId('b'));
    first.c.stop();
    expect(readFileSync(first.deps.statePath!, 'utf8')).not.toContain(incognitoId('b'));
    const { c, ask } = care({ statePath: first.deps.statePath! });
    c.start();
    await vi.advanceTimersByTimeAsync(QUIET_MS + 1000);
    expect(ask).toHaveBeenCalledTimes(1);
    c.stop();
    const again = care({ statePath: first.deps.statePath! });
    again.c.start();
    await vi.advanceTimersByTimeAsync(QUIET_MS + 1000);
    expect(again.ask).not.toHaveBeenCalled();
    again.c.stop();
  });

  it('saves what the model found, says so in the chat, and reads only new turns next time', async () => {
    const { c, dir, notes, ask } = care();
    ask.mockResolvedValueOnce(
      '{"notes":[{"name":"bikes","add":"The user rides a Canyon Grizl, size M.","about":"the user\'s bikes","keys":["grizl"]}]}',
    );
    expect(await c.extract('a')).toEqual(['bikes']);
    expect(notes).toEqual(['noted: bikes']);
    expect(listMemories(dir).map((m) => m.name)).toEqual(['bikes']);
    // Nothing new since: no second call.
    expect(await c.extract('a')).toEqual([]);
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it('skips short chats, a switched-off setting, and a nearly spent session', async () => {
    expect(await care({ lines: chatLines.slice(0, 2) }).c.extract('a')).toEqual([]);
    const off = care({ settings: () => ({ memoryExtract: false, memoryTidy: true }) });
    await off.c.extract('a');
    expect(off.ask).not.toHaveBeenCalled();
    const spent = care({ sessionPercent: () => 92 });
    await spent.c.extract('a');
    expect(spent.ask).not.toHaveBeenCalled();
  });

  it('tidies only after a day and 5 chats, while the user is away, on the tidy computer, not near the limit', async () => {
    vi.useFakeTimers({ now: Date.parse('2026-12-01T10:00:00Z') });
    const t = care();
    for (let i = 0; i < 5; i++) await t.c.extract(`chat${i}`);
    expect(await t.c.tidyDue()).toBe(true);
    expect(await care({ idleSec: async () => 30 }).c.tidyDue()).toBe(false);
    expect(await care({ tidyHere: false }).c.tidyDue()).toBe(false);
    // Fresh state: no chats since the last tidy.
    expect(await care().c.tidyDue()).toBe(false);
    const near = care({ sessionPercent: () => 80 });
    for (let i = 0; i < 5; i++) await near.c.extract(`chat${i}`);
    expect(await near.c.tidyDue()).toBe(false);
  });

  it('applies a good tidy with a backup and one notice; then waits a day', async () => {
    vi.useFakeTimers({ now: Date.parse('2026-12-01T10:00:00Z') });
    const t = care();
    remember('email', 'Mail rule A.', t.dir, { about: 'mail' });
    remember('google', 'Mail rule A. Docs rule B.', t.dir, { about: 'google' });
    for (let i = 0; i < 5; i++) await t.c.extract(`chat${i}`);
    t.ask.mockResolvedValueOnce(
      JSON.stringify({
        notes: [{ name: 'google', about: 'Google and mail', keys: ['gmail'], content: 'Mail rule A. Docs rule B.' }],
        merged: [{ name: 'email', into: 'google' }],
        summary: 'merged email into google',
      }),
    );
    expect(await t.c.maybeTidy()).toBe('Tidied my notes: merged email into google');
    expect(t.ask.mock.calls.at(-1)![0]).toBe('sonnet');
    expect(listMemories(t.dir).map((m) => m.name)).toEqual(['google']);
    expect(t.notices).toEqual(['Tidied my notes: merged email into google']);
    const backups = readdirSync(t.deps.backups!);
    expect(backups).toHaveLength(1);
    expect(backupHas(join(t.deps.backups!, backups[0]!), 'email')).toBe(true);
    expect(await t.c.tidyDue()).toBe(false);
    vi.setSystemTime(Date.now() + TIDY_EVERY_MS);
    expect(await t.c.tidyDue()).toBe(false); // no new chats yet
  });

  it("changes nothing when the model's plan is unsafe, or a note changed while it thought", async () => {
    vi.useFakeTimers({ now: Date.parse('2026-12-01T10:00:00Z') });
    const t = care();
    remember('email', 'Mail rule A.', t.dir, { about: 'mail' });
    for (let i = 0; i < 5; i++) await t.c.extract(`chat${i}`);
    t.ask.mockResolvedValueOnce(JSON.stringify({ notes: [], merged: [{ name: 'email', into: 'google' }] }));
    expect(await t.c.tidy()).toBeNull();
    expect(listMemories(t.dir).map((m) => m.name)).toEqual(['email']);

    t.ask.mockImplementationOnce(async () => {
      remember('email', 'Mail rule A, changed meanwhile.', t.dir);
      return JSON.stringify({ notes: [{ name: 'email', about: 'mail', keys: [], content: 'Tidied.' }], merged: [] });
    });
    expect(await t.c.tidy()).toBeNull();
    expect(listMemories(t.dir)[0]?.body).toBe('Mail rule A, changed meanwhile.');
  });
});
