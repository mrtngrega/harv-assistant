/**
 * Persona rule 7 as a check, not a note (2026-12-08 chat review: the rule was written down and still
 * broken): what the user will act on is checked in sources before Harv answers, and Harv keeps looking
 * until he has the answer (the 2026-12-13 review: "make him look for the answer until he has it").
 * - A reply that says part of it is from memory or unchecked, in a turn that read no source, goes back
 *   to look it up (YouTube Premium downloads before cancelling, a Micra's radio slot before buying).
 * - A reply built on search results only, with links, goes back to open the pages it relies on (Doppler
 *   got Doppi's "free up to 80 songs" from a search summary).
 * - A research reply that leaves part of the question open (not found, not confirmed, snippets only)
 *   goes back to keep looking (the Corolla dipstick: "about 1 l, from memory" twice before the manual's text).
 * - A reply that ends by offering to look, check or do the next step itself goes back to do it, unless it
 *   is a new job or needs the user (the Photos import steps, the gas station prices, a video's tracklist).
 * A read counts only when it brought the page back: a fetch that was refused is no source (the Micra's
 * wheel nut came from snippets after three refused fetches). Runs as the Stop hook, at most `MAX_SENDS`
 * times per turn.
 */

/** Tools that read a source: a page, a fetched document, a web-fetch helper, Harv's browser. */
const READS = /^(WebFetch$|mcp__harv__browser_(open|snapshot|click|switch|back)$|Agent:web-fetch$|Skill:find-docs$)/;

/** How often one turn may be sent back. */
export const MAX_SENDS = 2;

/** The key a read is counted under once it brought the page back (see `readWorked`). */
export const READ = 'read:';

/** Said in the reply when a fact went unchecked (English and Slovak). */
const UNCHECKED =
  /\b(from memory|not checked against|haven[’']?t (checked|verified) (this|that)|didn[’']?t (check|verify) (this|that)|couldn[’']?t check (this|that))\b|z pamäti|neoveril|neoveren|nekontroloval/i;

/** Said in a research reply that leaves part of the question open (English and Slovak). */
const OPEN_PART =
  /\b(couldn[’']?t|could not|can[’']?t|cannot|was unable to|wasn[’']?t able to) (find|confirm|verify|get|reach|open|read)\b|\b(blocked|refused) (my|the) (fetch|request)|\bwon[’']?t guess\b|\bnone of the (sources|pages)\b|\bfound no (source|page|figure|number|official|listing|spec)|\bno (source|page) (says|confirms|gives|lists|for)\b|\bnot (yet )?(confirmed|verified)\b|\b(only|just) (saw|read|had|have) (the )?search (snippet|summar|result)|\bsearch (snippet|summar)|\bfrom memory\b|\bhaven[’']?t (checked|verified|looked)\b|\bdidn[’']?t (check|verify|look)\b|\bpage 1 only\b|\bonly (the )?first page\b|\btreat (it|this|that|them) as (very )?likely\b|nenašiel som|nepodarilo sa mi (nájsť|overiť|otvoriť)|neoveril|z pamäti/i;

/** A question that offers more work ("Want me to?", "Shall I …?", "Chceš, aby som …?"). */
const OFFER =
  /\b(want me to|shall i|should i|would you like me to|do you want me to|want me)\b|\bchceš,? (aby som|ja)\b|\bmám (sa |ti )?\p{L}+ť\b/iu;

/** What the offer is: looking, checking or doing the user's steps, i.e. the job itself. */
const DO_IT =
  /\b(look|check|search|find|open|read|dig|verify|confirm|try|fetch|drive|take over|do the|go through)\b|pozr|over|nájd|hľad|otvor|skús/i;

/** The name a tool call is counted under (a helper by its type, a skill by its name). */
export function toolKey(tool: string, input: Record<string, unknown>): string {
  if (tool === 'Agent' || tool === 'Task') return `Agent:${String(input.subagent_type ?? '')}`;
  if (tool === 'Skill') return `Skill:${String(input.skill ?? '')}`;
  return tool;
}

/** A tool that reads a source (counted as read only once `readWorked` says so). */
export const isRead = (key: string): boolean => READS.test(key);

/** A web-fetch helper's report saying it got nothing (a refused page, a bot check, "open it yourself"). */
const HELPER_FAILED =
  /\bHTTP (403|429|503)\b|\b(refused|blocked)\b|\b(could not|couldn[’']?t|unable to) (fetch|open|read|access|load)\b|\bno page (content|body)\b|\bopen (it|the url|this|them|the page) (in )?your(self| own browser)/i;

/**
 * The read brought the page back. `blocked`: WebFetch's own refused-page check (blockedPages.ts).
 * A helper counts unless its report says it got nothing; a browser page unless it shows a human check.
 */
export function readWorked(key: string, result: string, blocked: boolean, humanCheck: boolean): boolean {
  if (key === 'WebFetch') return !blocked && result.trim().length > 200;
  if (key === 'Agent:web-fetch') return !HELPER_FAILED.test(result);
  if (key.startsWith('mcp__harv__browser_')) return !humanCheck && !/^\s*(error|failed)\b/i.test(result);
  return true;
}

/**
 * A step that is the user's to allow, so asking is right: removing, buying, signing up, sending, a restart
 * (the photos chat, 2026-12-13: "Shall I uninstall iCloud?" went back twice and showed up three times).
 */
const THEIRS =
  /\b(un-?install|delete|remove|erase|wipe|format|buy|order|pay|purchase|regist(er|ration)|sign(ing)? ?(you )?up|subscribe|send|post|publish|restart|reboot|shut ?down|log ?in|account|start over|replace|overwrite)\b|odinštal|zmaz|vymaz|odstrán|kúp|objedna|zaplat|registr|prihlás|pošl|odosl|reštart/i;

/** Only the offer itself, so it points at the sentence before it ("Want me to?", "Shall I?"). */
const BARE = /^(and |so |or )?(do you )?(want me to|shall i|should i|would you like me to)( do (it|that|this|so))?\s*\?$/i;

/** The reply's last few sentences: where an offer sits. */
function offersToDoIt(reply: string): boolean {
  const sentences = reply
    .trim()
    .slice(-500)
    .split(/(?<=[.?!])\s+|\n+/)
    .filter(Boolean);
  return sentences.slice(-3).some((s, i, last) => {
    if (!/\?\s*$/.test(s) || !OFFER.test(s)) return false;
    // "I can open the station finders. Want me to?": a short question offers the sentence before it.
    const about = BARE.test(s.trim()) && i > 0 ? `${last[i - 1]} ${s}` : s;
    return DO_IT.test(about) && !THEIRS.test(about);
  });
}

/** The sent-back answer never reached the user (replyDraft.ts): he gets one reply, when everything is checked (the user, 2026-12-19). */
const WHOLE =
  "The user hasn't seen that answer and won't: when you're done, write the whole answer as if for the first time, with no word about a correction or an earlier version.";

/** Said with every send-back: the live check on 13 Dec opened with "The hook is right: I stopped too early." */
const QUIET =
  "This note is Harv's own check, not the user: never mention it, a hook or a check to them; just carry on, with at most one natural line on what you'll look at next.";

/** The site an address is on, without `www.` ("https://www.picodi.com/sk/x" → "picodi.com"). */
const siteOf = (url: string) =>
  /^https?:\/\/([^/?#\s:]+)/i
    .exec(url)?.[1]
    ?.toLowerCase()
    .replace(/^(www|m|sk|en|de|cs|cz)\./, '') ?? '';

/**
 * The sites a reply links as its sources that no page it read is on, or names: a link out of a search
 * summary passes for a page Harv checked (a real chat, 2026-12-15: "four other coupon sites", one opened).
 */
export function unreadSites(reply: string, pages: string): string[] {
  const read = pages.toLowerCase();
  const sites = [...reply.matchAll(/\]\((https?:\/\/[^)\s]+)\)/g)].map((m) => siteOf(m[1]!)).filter(Boolean);
  return [...new Set(sites)].filter((s) => !read.includes(s));
}

/** What else the check knows about this reply. */
export interface ReplyFacts {
  /** The addresses and text of every page it read. */
  pages?: string;
  /** A step waits for the user's yes: the question at the end is the gate's, and right. */
  held?: boolean;
  /** The session is at its stop mark (97%): no more work, so nothing goes back (a real chat, 2026-12-17). */
  atLimit?: boolean;
}

/** What to send the reply back with, or null when it may end. `tools`: what this reply called. */
export function sourceGap(reply: string, tools: Iterable<string>, facts: ReplyFacts = {}): string | null {
  if (facts.atLimit) return null;
  const gap = gapNote(reply, tools, facts);
  return gap && `${gap} ${QUIET}`;
}

function gapNote(reply: string, tools: Iterable<string>, { pages, held }: ReplyFacts): string | null {
  const used = [...tools];
  const read = used.some((t) => t.startsWith(READ));
  const searched = used.includes('WebSearch');
  const research = searched || used.some(isRead);
  if (!read && !searched && UNCHECKED.test(reply))
    return [
      'Your reply says part of it is from memory or not checked. Persona rule 7: what the user will act on (prices, plans, specs, what fits their car or device, what a service allows, how to fix something) is checked in sources first.',
      'If that part is such a fact, look it up now (ToolSearch loads WebSearch and WebFetch, and open the page you rely on).',
      WHOLE,
      "If it is something no source can tell (how a file sounds, the user's own device, a guess they asked for), your answer stands: write it again as it was.",
    ].join(' ');
  if (searched && !read && /https?:\/\//.test(reply))
    return [
      'You answered from search results only: no page you tried came back (a refused fetch is no source). Persona rule 7: each claim is checked against a page you read, and a list of candidates means reading each one’s own page, not a search summary.',
      'Open the pages you rely on now (WebFetch, or browser_open in your own browser for every page that refused it).',
      WHOLE,
    ].join(' ');
  if (research && OPEN_PART.test(reply))
    return [
      'Your reply leaves part of the question open (not found, not confirmed, from snippets or memory). Persona rule 7: keep looking until you have the answer.',
      "Open every page that refused a fetch in your own browser (browser_open), try other wordings, the sources of the other languages (Czech, Slovak, German forums), the maker's own manual or a PDF, and a different kind of source.",
      'Stop only when you have it or three truly different ways failed; then say in one line what you tried.',
      WHOLE,
      'If the open part is something no source can tell (the user’s own car or device, a guess they asked for), your answer stands: write it again as it was.',
    ].join(' ');
  const unread = searched && pages !== undefined ? unreadSites(reply, pages) : [];
  if (unread.length)
    return [
      `Your reply links ${unread.slice(0, 5).join(', ')}, but you opened no page there: those claims come from a search summary. Persona rule 7: a claim and its link come from a page you read.`,
      'Open the ones the answer needs now and correct what they contradict; drop the others, with what they were there for. Say you checked or searched a site only when you opened it.',
      WHOLE,
    ].join(' ');
  if (!held && offersToDoIt(reply))
    return [
      'Your reply ends by offering to look, check or do the next step yourself. Persona rules 1 and 7: if that step is part of what the user asked and needs nothing from them (no password, money, other people, their taste or a decision between options), do it now.',
      WHOLE,
      'If it is a new job, a big cost, or needs their hands or decision, your answer stands: write it again as it was, with that question at the end.',
    ].join(' ');
  return null;
}
