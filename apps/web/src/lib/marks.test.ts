import { beforeEach, describe, expect, it, vi } from 'vitest';
import { finishedUnseen, markOf, saidSomething, seen, strongest, useUnseen } from './marks.ts';
import { HELD_PREFIX } from './turns.ts';
import type { Line } from './chatStore.ts';

const line = (kind: Line['kind'], text: string) => ({ id: text, kind, text }) as Line;
const tab = (over: object = {}) => ({ id: 'a', busy: false, lines: [line('you', 'hi'), line('harv', 'hello')], ...over });

describe('the mark of a chat', () => {
  beforeEach(() => seen('a'));

  it('puts what needs the user first, then work, then news', () => {
    expect(markOf(tab(), false, [])).toBeNull();
    expect(markOf(tab(), false, ['a'])).toBe('done');
    expect(markOf(tab({ busy: true }), false, ['a'])).toBe('busy');
    expect(markOf(tab({ busy: true }), true, [])).toBe('asks');
    expect(markOf(tab({ lines: [line('you', 'x'), line('notice', `${HELD_PREFIX} #1 Uninstall Steam`)] }), false, ['a'])).toBe('asks');
    expect(strongest([null, 'done', 'busy'])).toBe('busy');
    expect(strongest([null, null])).toBeNull();
  });

  it('marks only a turn in which Harv said something', () => {
    expect(saidSomething(tab().lines)).toBe(true);
    expect(saidSomething([line('harv', 'before'), line('you', '[Scheduled task]'), line('notice', 'ran: nothing to report.')])).toBe(false);
  });

  it('keeps the check until the chat is looked at, over a reload too', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) });
    finishedUnseen('a');
    finishedUnseen('a');
    expect(JSON.parse(store.get('harv.unseen')!)).toEqual(['a']);
    seen('b');
    expect(JSON.parse(store.get('harv.unseen')!)).toEqual(['a']);
    seen('a');
    expect(JSON.parse(store.get('harv.unseen')!)).toEqual([]);
    expect(useUnseen).toBeTypeOf('function');
    vi.unstubAllGlobals();
  });
});
