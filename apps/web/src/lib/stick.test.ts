import { describe, expect, it } from 'vitest';
import { followsAfterScroll } from './stick.ts';

describe('followsAfterScroll', () => {
  it('lets go on a small move up by the user (a touchpad step), even near the bottom', () => {
    expect(followsAfterScroll({ top: 992, lastTop: 1000, fromBottom: 8, byUser: true })).toBe(false);
    expect(followsAfterScroll({ top: 999, lastTop: 1000, fromBottom: 1, byUser: true })).toBe(false);
  });

  it('lets go on a big move up (a mouse wheel notch)', () => {
    expect(followsAfterScroll({ top: 880, lastTop: 1000, fromBottom: 120, byUser: true })).toBe(false);
  });

  it('follows again once the user is back at the bottom', () => {
    expect(followsAfterScroll({ top: 1000, lastTop: 990, fromBottom: 0, byUser: true })).toBe(true);
    expect(followsAfterScroll({ top: 975, lastTop: 900, fromBottom: 25, byUser: true })).toBe(true);
  });

  it('stays let go while the user reads further up', () => {
    expect(followsAfterScroll({ top: 500, lastTop: 480, fromBottom: 500, byUser: true })).toBe(false);
  });

  it('keeps following when the content shrank under the view (nobody scrolled)', () => {
    expect(followsAfterScroll({ top: 960, lastTop: 1000, fromBottom: 0, byUser: false })).toBe(true);
  });

  it('a jump to the bottom by code follows', () => {
    expect(followsAfterScroll({ top: 2000, lastTop: 1000, fromBottom: 0, byUser: false })).toBe(true);
  });
});
