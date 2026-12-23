import { describe, expect, it } from 'vitest';
import { ReplyDraft } from './replyDraft.ts';

describe('the answer shows once, when it is final', () => {
  it('shows what is said on the way at the next step, and the answer at the end', () => {
    const d = new ReplyDraft();
    expect(d.live).toBe(true);
    expect(d.hold('Let me look.')).toBe('');
    expect(d.step()).toBe('Let me look.');
    expect(d.live).toBe(false);
    expect(d.hold('It is 1.1 s.')).toBe('');
    expect(d.release()).toBe('It is 1.1 s.');
    expect(d.release()).toBe('');
  });

  it('a sent-back answer never shows; the checked one does (a real reply, 2026-12-17)', () => {
    const d = new ReplyDraft();
    d.step();
    d.hold('First version.');
    expect(d.sentBack('First version.')).toBe(false);
    expect(d.hold('Let me open the two sources.')).toBe('');
    expect(d.step()).toBe('Let me open the two sources.');
    d.hold('Checked version.');
    expect(d.release()).toBe('Checked version.');
  });

  it('also when the send-back arrives before the text', () => {
    const d = new ReplyDraft();
    d.step();
    d.sentBack('First version.\n');
    expect(d.hold('First version.')).toBe('');
    expect(d.release()).toBe('');
    // Only once: the same words may be the checked answer.
    d.hold('First version.');
    expect(d.release()).toBe('First version.');
  });

  it('says when a quick answer was on screen already, so it is taken off', () => {
    const d = new ReplyDraft();
    d.hold('From memory, 80 songs.');
    expect(d.sentBack('From memory, 80 songs.')).toBe(true);
    expect(d.live).toBe(false);
    d.newTurn();
    expect(d.live).toBe(true);
  });

  const full = 'Wireless CarPlay adds about 1 to 2 seconds of delay; wired is close to instant. Two reports say so.';

  it('"the answer stands" shows the answer, not that line (the live check, 2026-12-22)', () => {
    const d = new ReplyDraft();
    d.step();
    d.hold(full);
    d.sentBack(full);
    d.hold('That is all I can add here.');
    expect(d.release()).toBe(full);
    // After a look-up too, when it says so.
    d.newTurn();
    d.hold(full);
    d.sentBack(full);
    d.step();
    d.hold('I opened both pages: the answer still stands.');
    expect(d.release()).toBe(full);
  });

  it('a short answer after a look-up is the answer, and the next turn starts clean', () => {
    const d = new ReplyDraft();
    d.step();
    d.hold(full);
    d.sentBack(full);
    d.step();
    d.hold('About 1.1 s, says Apple.');
    expect(d.release()).toBe('About 1.1 s, says Apple.');
    d.hold(full);
    d.sentBack(full);
    d.newTurn();
    d.hold('Hi.');
    expect(d.release()).toBe('Hi.');
  });

  it('two texts in a row: the first one shows', () => {
    const d = new ReplyDraft();
    d.hold('One.');
    expect(d.hold('Two.')).toBe('One.');
    expect(d.release()).toBe('Two.');
  });
});
