import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { incognitoId, isIncognito } from '@harv/shared';
import { describe, expect, it } from 'vitest';
import { ChatStore } from './chats.ts';
import { withIncognito } from './incognito.ts';

describe('incognito chats', () => {
  it('work like any chat, but never reach the disk or the history', () => {
    const dir = mkdtempSync(join(tmpdir(), 'harv-incognito-'));
    const store = withIncognito(new ChatStore(join(dir, 'harv.db')));
    const id = incognitoId('b7f0');
    store.ensureChat(id, 'zebra plans');
    store.setOpen(id, true);
    store.addLine(id, { kind: 'you', text: 'the zebra word' });
    expect(store.snapshot(id)?.lines).toHaveLength(1);
    expect(store.openChats().map((c) => c.id)).toEqual([id]);
    expect(store.history()).toEqual([]);
    expect(store.history('zebra')).toEqual([]);
    for (const f of readdirSync(dir)) expect(readFileSync(join(dir, f)).includes('zebra'), f).toBe(false);
    store.ensureChat('a', 'Weather');
    store.addLine('a', { kind: 'you', text: 'rain?' });
    expect(store.history().map((h) => h.id)).toEqual(['a']);
    store.delete(id);
    expect(store.exists(id)).toBe(false);
    store.close();
  });

  it('are told by their id, their terminal too', () => {
    expect(isIncognito(incognitoId('x'))).toBe(true);
    expect(isIncognito(`terminal-${incognitoId('x')}`)).toBe(true);
    expect(isIncognito('3f2a')).toBe(false);
    expect(isIncognito(undefined)).toBe(false);
  });
});
