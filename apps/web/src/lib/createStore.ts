import { useRef, useSyncExternalStore } from 'react';

/** Same arrays (item by item) or the same plain value. */
export function sameItems<T>(a: T, b: T): boolean {
  if (Object.is(a, b)) return true;
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  return a.every((x, i) => Object.is(x, b[i]));
}

/** A tiny external store: components read it with `use()` and re-render only when it changes. */
export function createStore<T>(initial: T) {
  let state = initial;
  const listeners = new Set<() => void>();
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };
  const get = () => state;
  return {
    get,
    set(next: T | ((prev: T) => T)) {
      state = typeof next === 'function' ? (next as (prev: T) => T)(state) : next;
      listeners.forEach((l) => l());
    },
    use: () => useSyncExternalStore(subscribe, get),
    /**
     * Only the part a component shows: it re-renders when that part changes, not on every change of the
     * store (the speed round, 2026-12-13: each streamed word of a reply re-rendered the header, the
     * history and the model switcher). `same` compares the old and new part (default: items of an array,
     * else Object.is), so a selector may build a fresh array of plain values.
     */
    useSelect<S>(select: (s: T) => S, same: (a: S, b: S) => boolean = sameItems): S {
      const last = useRef<{ from: T; part: S } | null>(null);
      const read = () => {
        const s = state;
        if (last.current && last.current.from === s) return last.current.part;
        const part = select(s);
        if (last.current && same(last.current.part, part)) {
          last.current = { from: s, part: last.current.part };
          return last.current.part;
        }
        last.current = { from: s, part };
        return part;
      };
      return useSyncExternalStore(subscribe, read);
    },
    /** Listens outside React (e.g. to save state); returns the unsubscribe. */
    subscribe: (listener: () => void) => {
      subscribe(listener);
      return () => void listeners.delete(listener);
    },
  };
}
