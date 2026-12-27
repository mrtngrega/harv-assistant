import { createStore } from './createStore.ts';
import { heldWaiting } from './turns.ts';
import type { Tab } from './chatStore.ts';

// What each chat is doing, at a glance, in the tabs and the history (2026-12-27):
// a turning ring while Harv works, a check when he finished in a chat the user wasn't looking at, "!" when he needs an answer.

export type Mark = 'asks' | 'busy' | 'done';

const KEY = 'harv.unseen';
const saved = (): string[] => {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
};

/** Chats that finished while another one was on the screen; kept over a reload, per window's own storage. */
const store = createStore<string[]>(saved());
export const useUnseen = store.use;

function keep(list: string[]) {
  store.set(list);
  try {
    localStorage.setItem(KEY, JSON.stringify(list.slice(-100)));
  } catch {
    // No storage: the marks last until a reload.
  }
}

/** A reply ended in this chat while the user looked at another. */
export function finishedUnseen(id: string): void {
  if (!store.get().includes(id)) keep([...store.get(), id]);
}

/** The chat is on the screen (or gone, or working again): its check goes. */
export function seen(id: string | null): void {
  if (id && store.get().includes(id)) keep(store.get().filter((x) => x !== id));
}

/** A reply worth a check: Harv said something since the user's last message (a quiet scheduled check says nothing). */
export function saidSomething(lines: Tab['lines']): boolean {
  for (let i = lines.length - 1; i >= 0 && lines[i]!.kind !== 'you'; i--)
    if (lines[i]!.kind === 'harv' && lines[i]!.text.trim()) return true;
  return false;
}

/** The one mark a chat shows: what needs the user first, then work, then news. */
export function markOf(tab: Pick<Tab, 'id' | 'busy' | 'lines'>, asking: boolean, unseen: readonly string[]): Mark | null {
  if (asking || (!tab.busy && heldWaiting(tab.lines) > 0)) return 'asks';
  if (tab.busy) return 'busy';
  return unseen.includes(tab.id) ? 'done' : null;
}

/** The mark of several chats together (a project's row): the most important one. */
export const strongest = (marks: (Mark | null)[]): Mark | null =>
  (['asks', 'busy', 'done'] as const).find((m) => marks.includes(m)) ?? null;
