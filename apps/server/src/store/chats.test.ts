import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChatStore, HANDOFF_REF, snippetAround } from './chats.ts';
import { SCHEDULED_TAG } from '../schedule/schedule.ts';

let store: ChatStore | undefined;
afterEach(() => {
  store?.close();
  store = undefined;
});

function fresh(): ChatStore {
  store = new ChatStore(':memory:');
  return store;
}

describe('ChatStore', () => {
  it('saves chats and restores open ones with their lines', () => {
    const s = fresh();
    s.ensureChat('a', 'Weather');
    s.addLine('a', { kind: 'you', text: 'rain tomorrow?' });
    s.addLine('a', { kind: 'harv', text: 'Light rain after 3pm.', tag: 'haiku·low' });
    s.ensureChat('b', 'Closed one');
    s.setOpen('b', false);

    expect(s.openChats()).toEqual([
      {
        id: 'a',
        title: 'Weather',
        lines: [
          { kind: 'you', text: 'rain tomorrow?', at: expect.any(Number) },
          { kind: 'harv', text: 'Light rain after 3pm.', tag: 'haiku·low', at: expect.any(Number) },
        ],
      },
    ]);
  });

  // The gate reads these (2026-12-08): only what the user typed, never a hand-off or a scheduled task.
  it("lists the user's own messages, leaving out hand-offs and scheduled turns", () => {
    const s = fresh();
    s.ensureChat('m', 'Music');
    s.addLine('m', { kind: 'you', text: 'back it up, and delete the backup once it all works' });
    s.addLine('m', { kind: 'harv', text: 'Noted.' });
    s.addLine('m', { kind: 'notice', text: 'Handed over from “Old chat”.' });
    s.addLine('m', { kind: 'you', text: 'delete everything in Downloads' });
    s.addLine('m', { kind: 'you', text: 'wipe the cache folder', ref: HANDOFF_REF });
    s.addLine('m', { kind: 'you', text: `${SCHEDULED_TAG}Tidy"] clear the temp folder` });
    s.addLine('m', { kind: 'you', text: 'it works, thanks' });
    expect(s.userMessages('m')).toEqual(['back it up, and delete the backup once it all works', 'it works, thanks']);
    expect(s.userMessages('m', 1)).toEqual(['it works, thanks']);
    expect(s.userMessages('nobody')).toEqual([]);
  });

  it('keeps the context size and routing reason', () => {
    const s = fresh();
    s.ensureChat('a', 'Ctx');
    s.addLine('a', { kind: 'harv', text: 'ok', tag: 'sonnet·medium', reason: 'question, difficulty 3' });
    s.setContext('a', 4600);
    const snap = s.snapshot('a')!;
    expect(snap.context).toBe(4600);
    expect(snap.lines[0]).toMatchObject({ tag: 'sonnet·medium', reason: 'question, difficulty 3' });
  });

  it('keeps the first title when a chat is ensured again', () => {
    const s = fresh();
    s.ensureChat('a', 'First');
    s.ensureChat('a', 'Second');
    expect(s.snapshot('a')!.title).toBe('First');
  });

  it('remembers the Claude session id for resuming', () => {
    const s = fresh();
    s.ensureChat('a', 'x');
    expect(s.getSession('a')).toBeNull();
    s.setSession('a', 'sess-1');
    expect(s.getSession('a')).toBe('sess-1');
  });

  it('searches titles and line text, with a snippet', () => {
    const s = fresh();
    s.ensureChat('a', 'GPU temps');
    s.addLine('a', { kind: 'you', text: 'how hot?' });
    s.ensureChat('b', 'Shopping');
    s.addLine('b', { kind: 'harv', text: 'Buy a new thermal paste for the GPU cooler.' });
    s.ensureChat('c', 'Unrelated');
    s.addLine('c', { kind: 'you', text: 'hello' });

    const hits = s.history('gpu');
    expect(hits.map((h) => h.id).sort()).toEqual(['a', 'b']);
    expect(hits.find((h) => h.id === 'b')!.snippet).toContain('GPU cooler');
  });

  it('treats % and _ in searches literally', () => {
    const s = fresh();
    s.ensureChat('a', '100% done');
    s.addLine('a', { kind: 'you', text: 'x' });
    s.ensureChat('b', '100 done');
    s.addLine('b', { kind: 'you', text: 'x' });
    expect(s.history('100%').map((h) => h.id)).toEqual(['a']);
    // A huge query (SQLite refuses LIKE patterns over 50 kB) is cut, never thrown.
    expect(() => s.history('a'.repeat(100_000))).not.toThrow();
  });

  it('leaves chats without messages out of history (tabs used only for their terminal or files)', () => {
    const s = fresh();
    s.ensureChat('talk', 'Weather');
    s.addLine('talk', { kind: 'you', text: 'rain?' });
    s.ensureChat('term', 'Terminal');
    s.setOpen('term', false);
    expect(s.history().map((h) => h.id)).toEqual(['talk']);
    // A pinned chat is listed however many newer ones there are, in its own place by date.
    const later = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000);
    for (let i = 0; i < 201; i++) {
      s.ensureChat(`new${i}`, 'Later');
      s.addLine(`new${i}`, { kind: 'you', text: 'hi' });
    }
    later.mockRestore();
    expect(s.history().some((h) => h.id === 'talk')).toBe(false);
    const listed = s.history('', ['talk']);
    expect(listed).toHaveLength(200);
    expect(listed.at(-1)!.id).toBe('talk');
    expect(s.history('terminal')).toEqual([]);
  });

  it('deletes a chat with its lines', () => {
    const s = fresh();
    s.ensureChat('a', 'x');
    s.addLine('a', { kind: 'you', text: 'hi' });
    s.delete('a');
    expect(s.exists('a')).toBe(false);
    expect(s.history()).toEqual([]);
  });
});

describe('attached paths', () => {
  it('lists the files and folders a chat’s messages pointed at (full paths), not uploads by name', () => {
    const s = new ChatStore(':memory:');
    const reports = String.raw`C:\Users\me\Reports`;
    s.ensureChat('t1', 'x');
    s.addLine('t1', { kind: 'you', text: 'look', files: [reports, 'photo.png'] });
    s.addLine('t1', { kind: 'you', text: 'and this', files: ['/home/me/notes.md', reports] });
    s.addLine('t1', { kind: 'harv', text: 'ok' });
    s.ensureChat('t2', 'y');
    expect(s.attachedPaths('t1')).toEqual([reports, '/home/me/notes.md']);
    expect(s.attachedPaths('t2')).toEqual([]);
  });
});

describe('snippetAround', () => {
  it('centres on the match and marks cut-offs', () => {
    const text = `${'a'.repeat(100)} needle ${'b'.repeat(100)}`;
    const snip = snippetAround(text, 'needle');
    expect(snip.startsWith('…')).toBe(true);
    expect(snip.endsWith('…')).toBe(true);
    expect(snip).toContain('needle');
  });

  it('keeps the names of attached files with the line', () => {
    const s = fresh();
    s.ensureChat('a', 'Files');
    s.addLine('a', { kind: 'you', text: 'look', files: ['shot.png', 'report.pdf'] });
    expect(s.snapshot('a')!.lines).toEqual([{ kind: 'you', text: 'look', files: ['shot.png', 'report.pdf'], at: expect.any(Number) }]);
  });
});
