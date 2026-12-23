/** The token counts of one API call, as the stream reports them. */
export interface CallTokens {
  input_tokens?: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
  cache_creation?: { ephemeral_1h_input_tokens?: number } | null;
  output_tokens?: number;
}

/**
 * List prices in $ per million tokens (platform.claude.com pricing, 2026-12-03). Nothing is ever billed:
 * the plan meter moves with this notional cost, so it tells how much a running reply has used.
 */
const PRICES: Record<string, { input: number; read: number; output: number }> = {
  fable: { input: 8, read: 0.2, output: 40 },
  opus: { input: 4, read: 0.2, output: 20 },
  sonnet: { input: 2, read: 0.1, output: 10 },
  haiku: { input: 0.1, read: 0.01, output: 0.5 },
};
/** Haiku costs five times as much once a call's prompt passes this many tokens. */
const HAIKU_LONG = 100_000;

/**
 * One reply's notional cost, from the SDK's running total. A session picked up again (a restart, the next
 * day) starts with what it had already cost in that total, so its first reply was logged with the whole
 * chat's cost ($3.96 for a $0.42 backup check, 2026-12-20): there the reply's own calls are summed instead.
 */
export function replyCost(total: number, before: number, ownCalls: number, firstAfterResume: boolean): number {
  if (firstAfterResume) return Math.min(ownCalls, total);
  return total >= before ? total - before : total;
}

/** One API call's notional cost in dollars, by the model's family ("opus"). An unknown model counts as Sonnet. */
export function callCost(family: string, t: CallTokens): number {
  const p = PRICES[family] ?? PRICES.sonnet!;
  const fresh = t.input_tokens ?? 0;
  const read = t.cache_read_input_tokens ?? 0;
  const written = t.cache_creation_input_tokens ?? 0;
  const hour = Math.min(written, t.cache_creation?.ephemeral_1h_input_tokens ?? 0);
  // Writing to the cache costs 1.25× the input price for 5 minutes, 2× for an hour.
  const input = p.input * (fresh + 1.25 * (written - hour) + 2 * hour) + p.read * read;
  const long = family === 'haiku' && fresh + read + written > HAIKU_LONG ? 5 : 1;
  return (long * (input + p.output * (t.output_tokens ?? 0))) / 1e6;
}
