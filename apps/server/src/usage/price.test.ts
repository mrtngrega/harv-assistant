import { describe, expect, it } from 'vitest';
import { callCost, replyCost } from './price.ts';

describe("a reply's cost", () => {
  it('is what the running total grew by', () => {
    expect(replyCost(0.9, 0.5, 0.35, false)).toBeCloseTo(0.4); // a helper's calls are only in the total
    expect(replyCost(0.2, 0.5, 0.2, false)).toBeCloseTo(0.2); // the total started over
  });
  // The weekly backup, 2026-12-20: logged $3.96 (the chat so far), really $0.42.
  it("is its own calls when the session was picked up again: the first total holds the whole chat's past", () => {
    const own = callCost('sonnet', {
      cache_read_input_tokens: 13_622,
      cache_creation_input_tokens: 101_800,
      cache_creation: { ephemeral_1h_input_tokens: 101_800 },
      output_tokens: 128,
    });
    expect(own).toBeCloseTo(0.41, 2);
    expect(replyCost(3.96, 0, own, true)).toBeCloseTo(own);
  });
});
