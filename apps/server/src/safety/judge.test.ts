import { describe, expect, it } from 'vitest';
import { laterIsTheirs, readReply } from './judge.ts';

// The user's rules for a yes to held actions (2026-11-11): any clear agreement counts, the rest of the
// message is the next instruction; numbers pick items; a clear no drops them; the unclear rest goes to Haiku.
describe('reading the reply to held actions', () => {
  it.each(['yes', 'Yes, and then restart it', 'ok', 'jo', 'áno', 'Áno, a potom reštartuj', 'pokračuj', 'do it', 'sure thing', 'go ahead'])(
    'yes to all: %s',
    (reply) => {
      expect(readReply(reply)).toEqual({ kind: 'yes', items: 'all' });
    },
  );

  it('picks items by number', () => {
    expect(readReply('yes 1 and 3')).toEqual({ kind: 'yes', items: [1, 3] });
    expect(readReply('ok #2')).toEqual({ kind: 'yes', items: [2] });
    expect(readReply('jo 1, 3')).toEqual({ kind: 'yes', items: [1, 3] });
    expect(readReply('yes but not 2')).toEqual({ kind: 'yes', items: 'all', except: [2] });
    expect(readReply('jo okrem 3')).toEqual({ kind: 'yes', items: 'all', except: [3] });
  });

  it.each(['no', 'nope', 'nie', 'wait', "don't", 'not that one', 'zruš to', 'počkaj'])('no: %s', (reply) => {
    expect(readReply(reply)).toEqual({ kind: 'no' });
  });

  it.each(['yes but leave the logs', 'what is the weather', 'hmm maybe later'])('leaves the unclear to the model: %s', (reply) => {
    expect(readReply(reply)).toBeNull();
  });

  // The full review (S5): only a WHOLE short answer is a quick yes or no; "ok stop" was a yes.
  it.each([
    'OK!',
    'ok please',
    'yes harv',
    'sprav to',
    'go ahead.',
    'ok, and now check the logs',
    'jo a teraz zapni svetlo',
    'ok then restart it',
  ])('whole yes, or a yes and the next instruction: %s', (reply) => {
    expect(readReply(reply)).toEqual({ kind: 'yes', items: 'all' });
  });

  it.each(['stop', 'cancel', 'never mind', 'nechaj tak', 'zrus to', '', 'nope'])('whole no: "%s"', (reply) => {
    expect(readReply(reply)).toEqual({ kind: 'no' });
  });

  it.each(['ok?', 'yes?', 'sure?', 'ok so what did you find?'])(
    'a question is read by Haiku, not refused by its question mark: %s',
    (reply) => {
      expect(readReply(reply)).toBeNull();
    },
  );

  it.each([
    'ok stop',
    'ok no',
    'ok never mind',
    "ok, don't",
    "ok don't do it",
    'ok skip it',
    'ok wait',
    'ok cancel',
    'ok zrus to',
    'fine, leave it',
    'sure, no',
    'dobre nechaj tak',
    'do it later',
    'ok thanks',
    'aha',
    'go back to the old version',
    'ok 2 things first',
    'no problem, go ahead',
    'nie je problem, sprav to',
    'ok and then stop',
    'jo a potom nie',
    'yes, and do it later',
  ])('never a quick yes or no: %s', (reply) => {
    expect(readReply(reply)).toBeNull();
  });
});

// 2026-12-08: a planned step ("delete the backup when everything works") is covered once its moment came,
// but only when the plan is really in the user's messages (Haiku once took it from the prompt's example).
describe('a step the user planned for later', () => {
  const said = 'you can do a backup but when we finish the tags and everything works delete the backup\n---\nits ok, all for now';
  it('counts when its words are the user’s', () => {
    expect(laterIsTheirs({ later: [{ words: 'when everything works delete the backup', came: true }] }, said)).toBe(true);
    expect(laterIsTheirs({ later: [{ words: 'When everything works, delete the backup!', came: true }] }, said)).toBe(true);
  });
  it('a moment that has not come, or no plan at all, needs no words', () => {
    expect(laterIsTheirs({ later: [{ words: 'made up', came: false }] }, said)).toBe(true);
    expect(laterIsTheirs({}, said)).toBe(true);
  });
  it('a plan the user never wrote is refused', () => {
    expect(laterIsTheirs({ later: [{ words: 'delete it once everything works', came: true }] }, 'tag them and make a backup first')).toBe(
      false,
    );
    expect(laterIsTheirs({ later: [{ came: true }] }, said)).toBe(false);
    expect(laterIsTheirs({ later: [{ words: 'ok', came: true }] }, said)).toBe(false);
  });
});
