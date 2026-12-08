/**
 * Persona rule 7 as a check, not a note (2026-12-08 chat review: the rule was written down and still
 * broken): what the user will act on is checked in sources before Harv answers.
 * - A reply that says part of it is from memory or unchecked, in a turn that read no source, goes back
 *   once to look it up (YouTube Premium downloads before cancelling, a Fiesta's radio slot before buying).
 * - A reply built on search results only, with links, goes back once to open the pages it relies on
 *   (Doppler got Doppi's "free up to 80 songs" from a search summary).
 * Runs as the Stop hook: it can send the reply back once; the second stop always goes through.
 */

/** Tools that read a source: a page, a fetched document, a web-fetch helper, Harv's browser. */
const READS = /^(WebFetch$|mcp__harv__browser_(open|snapshot)$|Agent:web-fetch$|Skill:find-docs$)/;

/** Said in the reply when a fact went unchecked (English and Slovak). */
const UNCHECKED =
  /\b(from memory|not checked against|haven[’']?t (checked|verified) (this|that)|didn[’']?t (check|verify) (this|that)|couldn[’']?t check (this|that))\b|z pamäti|neoveril|neoveren|nekontroloval/i;

/** The name a tool call is counted under (a helper by its type, a skill by its name). */
export function toolKey(tool: string, input: Record<string, unknown>): string {
  if (tool === 'Agent' || tool === 'Task') return `Agent:${String(input.subagent_type ?? '')}`;
  if (tool === 'Skill') return `Skill:${String(input.skill ?? '')}`;
  return tool;
}

/** What to send the reply back with, or null when it may end. `tools`: what this reply called. */
export function sourceGap(reply: string, tools: Iterable<string>): string | null {
  const used = [...tools];
  const read = used.some((t) => READS.test(t));
  const searched = used.includes('WebSearch');
  if (!read && !searched && UNCHECKED.test(reply))
    return [
      'Your reply says part of it is from memory or not checked. Persona rule 7: what the user will act on (prices, plans, specs, what fits their car or device, what a service allows, how to fix something) is checked in sources first.',
      'If that part is such a fact, look it up now (ToolSearch loads WebSearch and WebFetch, and open the page you rely on), then write the whole answer again from what you read: your last message must stand on its own.',
      "If it is something no source can tell (how a file sounds, the user's own device, a guess they asked for), keep your answer and stop without another message.",
    ].join(' ');
  if (searched && !read && /https?:\/\//.test(reply))
    return [
      'You answered from search results only. Persona rule 7: each claim is checked against a page you read, and a list of candidates means reading each one’s own page, not a search summary.',
      'Open the pages you rely on now (WebFetch, or Harv’s browser for a page that refuses it), correct what they contradict, then write the whole answer again: your last message must stand on its own.',
    ].join(' ');
  return null;
}
