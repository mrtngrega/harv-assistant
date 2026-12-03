import { describe, expect, it } from 'vitest';
import { callCost } from './price.ts';

describe('callCost', () => {
  it('a long chat read again by another model costs far more than staying warm', () => {
    const cold = callCost('opus', { cache_creation_input_tokens: 245_000, cache_creation: { ephemeral_1h_input_tokens: 245_000 } });
    const warm = callCost('opus', { cache_read_input_tokens: 245_000 });
    expect(cold).toBeCloseTo(1.96);
    expect(warm).toBeCloseTo(0.049);
  });
  it('counts output, five-minute cache writes and Haiku’s long prompts', () => {
    expect(callCost('sonnet', { input_tokens: 1e6, output_tokens: 1e6 })).toBeCloseTo(12);
    expect(callCost('sonnet', { cache_creation_input_tokens: 1e6 })).toBeCloseTo(2.5);
    expect(callCost('haiku', { input_tokens: 200_000 })).toBeCloseTo(0.1);
  });
});
