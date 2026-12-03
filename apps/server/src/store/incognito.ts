import { isIncognito } from '@harv/shared';
import { ChatStore } from './chats.ts';

/**
 * The chat store with incognito chats kept apart: a call about one (its first argument is the chat's id)
 * goes to a second store that lives in memory only. So none of it reaches harv.db, the history, the
 * search, the sync or another chat, and closing it or Harv leaves nothing behind.
 */
export function withIncognito(saved: ChatStore): ChatStore {
  const memory = new ChatStore(':memory:');
  return new Proxy(saved, {
    get(target, key) {
      const value = Reflect.get(target, key, target) as unknown;
      if (typeof value !== 'function') return value;
      if (key === 'openChats') return () => [...target.openChats(), ...memory.openChats()];
      return (...args: unknown[]) => {
        const store = isIncognito(args[0]) ? memory : target;
        return (Reflect.get(store, key, store) as (...a: unknown[]) => unknown).apply(store, args);
      };
    },
    set: (target, key, value) => Reflect.set(target, key, value, target),
  });
}
