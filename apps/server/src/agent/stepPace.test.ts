import { describe, expect, it } from 'vitest';
import { PACE_AGAIN, PACE_FIRST, StepPace } from './stepPace.ts';

describe('the pace note (persona rule 11 as a check)', () => {
  const singles = (pace: StepPace, n: number, from = 0, tool = 'Bash') => {
    const notes: string[] = [];
    for (let i = 0; i < n; i++) {
      pace.tool(`m${from + i}`, tool);
      notes.push(pace.note());
    }
    return notes;
  };

  it('comes after a run of single steps, then only now and then', () => {
    const notes = singles(new StepPace(), PACE_FIRST + PACE_AGAIN);
    expect(notes.map((n, i) => (n ? i + 1 : 0)).filter(Boolean)).toEqual([PACE_FIRST, PACE_FIRST + PACE_AGAIN]);
    expect(notes[PACE_FIRST - 1]).toMatch(/last 5 steps made one call each/);
  });

  it('starts over once several calls went together', () => {
    const pace = new StepPace();
    singles(pace, PACE_FIRST - 1);
    pace.tool('both', 'Read');
    pace.tool('both', 'Grep');
    expect(pace.note()).toBe('');
    expect(singles(pace, PACE_FIRST - 1, 100).join('')).toBe('');
    expect(singles(pace, 1, 200)[0]).not.toBe('');
  });

  it('leaves clicks and edits alone: they wait for each other', () => {
    expect(singles(new StepPace(), 30, 0, 'mcp__harv__browser_click').join('')).toBe('');
    expect(singles(new StepPace(), 30, 0, 'Edit').join('')).toBe('');
    // Edit, test, edit, test: each waits for the last.
    const pace = new StepPace();
    for (let i = 0; i < 10; i++) expect([...singles(pace, 1, 10 * i, 'Edit'), ...singles(pace, 1, 10 * i + 1)]).toEqual(['', '']);
  });
});
