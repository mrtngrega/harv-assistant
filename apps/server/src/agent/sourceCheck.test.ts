import { describe, expect, it } from 'vitest';
import { READ, readWorked, sourceGap, toolKey, unreadSites } from './sourceCheck.ts';

const fetched = `${READ}WebFetch`;
const helper = toolKey('Agent', { subagent_type: 'web-fetch' });

// The 2026-12-08 chat review: rule 7 was broken by answers from memory and from search summaries.
describe('checked in sources before answering (persona rule 7)', () => {
  it('sends an unchecked answer back when nothing was read (the real replies)', () => {
    expect(
      sourceGap('YouTube Music is meant to work on CarPlay on the free tier. I’m going from memory and didn’t check this.', []),
    ).toMatch(/from memory or not checked/);
    expect(sourceGap("I believe a Mk4 Micra has a single-DIN slot, but I haven't checked that.", ['Read'])).toMatch(/look it up now/);
    expect(sourceGap('Režiséri sú bratia Russovci, z pamäti.', [])).not.toBeNull();
    expect(sourceGap('Toto som neoveril, ale malo by to sedieť.', [])).not.toBeNull();
  });

  it('lets it end once a source was read, or when nothing unchecked is said', () => {
    expect(sourceGap('The Russo brothers directed it.', ['WebSearch', 'WebFetch', fetched])).toBeNull();
    expect(sourceGap('The page says 50 l.', [helper, `${READ}${helper}`])).toBeNull();
    expect(sourceGap('The MP3 is in your Music folder. I didn’t play it, so I haven’t checked how it sounds.', [])).toBeNull();
    expect(sourceGap('Done: 940 files tagged.', ['PowerShell'])).toBeNull();
  });

  it('sends a search-summary answer with links back to open the pages', () => {
    const doppler =
      'Try Doppler first. The listings say it’s free for up to 80 songs.\n\nSources:\n- [Doppler](https://apps.apple.com/app/id1468459747)';
    expect(sourceGap(doppler, ['ToolSearch', 'WebSearch'])).toMatch(/search results only/);
    expect(sourceGap(doppler, ['WebSearch', 'WebFetch', fetched])).toBeNull();
    expect(sourceGap(doppler, ['WebSearch', 'mcp__harv__browser_snapshot', `${READ}mcp__harv__browser_snapshot`])).toBeNull();
    // A search with no links in the answer (e.g. it found nothing) isn't a recommendation from snippets.
    expect(sourceGap('Nothing current turned up for that.', ['WebSearch'])).toBeNull();
  });

  it('counts a helper by its type and a skill by its name', () => {
    expect(toolKey('Agent', { subagent_type: 'web-fetch' })).toBe('Agent:web-fetch');
    expect(toolKey('Skill', { skill: 'find-docs' })).toBe('Skill:find-docs');
    expect(toolKey('Bash', { command: 'ls' })).toBe('Bash');
  });
});

// The 2026-12-13 chat review: "make him look for the answer until he has it".
describe('keeps looking until it has the answer', () => {
  it('a refused fetch is no source: the Micra wheel nut from snippets goes back', () => {
    // The real helper reports: a 403, and "open it yourself".
    const refused =
      'autopartspro returned HTTP 403 Forbidden with no page content to quote. To get those, open the URL in your own browser and check the listing directly.';
    expect(readWorked('Agent:web-fetch', refused, false, false)).toBe(false);
    expect(readWorked('Agent:web-fetch', 'The manual (page 237) says: "Tighten the wheel nuts to 135 Nm."', false, false)).toBe(true);
    expect(readWorked('WebFetch', 'x'.repeat(500), true, false)).toBe(false);
    expect(readWorked('WebFetch', 'x'.repeat(500), false, false)).toBe(true);
    expect(readWorked('mcp__harv__browser_open', 'Just a moment...', false, true)).toBe(false);
    const nut =
      'For your car you need an M12 x 1.5 open-ended nut with a 60° conical seat and a 19 mm hex. I found no source for a Mk4 torque figure.\n- A [TRS UK listing](https://www.ebay.ca/itm/334747625727) names it. I only saw the search snippet of that listing, not the whole page.';
    expect(sourceGap(nut, ['WebSearch', 'WebSearch'])).toMatch(/search results only/);
    expect(sourceGap(nut, ['WebSearch', helper])).toMatch(/search results only/);
  });

  it('a research reply that leaves the question open goes back (the real replies)', () => {
    const tools = ['WebSearch', 'WebFetch', fetched];
    const dipstick =
      'I couldn’t find the gap between MIN and MAX. Two of the pages refused me. From memory, VW usually quotes about 1 litre between MIN and MAX. That is not checked for your engine, so the manual is the real source.';
    expect(sourceGap(dipstick, tools)).toMatch(/keep looking/);
    const cars =
      'I didn’t check the reliability of any of these cars, and I only saw one page of listings. The Leon FR 1.4 TSI, Civic IX 1.4 TSI and Mazda 3 G165 are the three I’d look into next.';
    expect(sourceGap(cars, tools)).toMatch(/keep looking/);
    expect(sourceGap('Most likely M12 x 1.5. Treat it as very likely, not confirmed.', tools)).toMatch(/keep looking/);
    // The live check after the build (13 Dec): it let this through until "can't" counted too.
    const torque =
      "I can't confirm the torque for a 1998 Micra K11. None of the sources I could open give a figure for that generation, so I won't guess a number.\n- The owners’ club thread blocked my fetch ([thread](https://forum.example/topic/48582-wheel-nut-torque/)).";
    expect(sourceGap(torque, tools)).toMatch(/keep looking/);
    expect(sourceGap('Their removal page has a diagram I cannot read.', tools)).toMatch(/keep looking/);
    expect(sourceGap('Oficiálne číslo som nenašiel, tak píšem z pamäti.', ['WebSearch', fetched])).toMatch(/keep looking/);
  });

  it('a finished research answer may end, honest limits included (the real replies)', () => {
    const tools = ['WebSearch', helper, `${READ}${helper}`];
    const manual =
      'Short answer: about 1 litre from the bottom of the usable range to the top. That comes from the Corolla’s own manual text. Not for your engine specifically: none of these pages names the 1.2 TSI. The dipstick should look the same, but I haven’t seen it confirmed for your engine.';
    expect(sourceGap(manual, tools)).toBeNull();
    const oil =
      'No. 1 litre per 1000 km is double what VW treats as acceptable. Not found: no page I could read says 1 l/1000 km is normal. Do you want me to set up a simple log of top-ups and kilometres?';
    expect(sourceGap(oil, tools)).toBeNull();
    expect(sourceGap('Your VIN is in the car dump from 26 Nov.', ['Grep'])).toBeNull();
  });

  it('an offer to look or do the next step itself goes back to do it (the real replies)', () => {
    const gas =
      'No official Vienna or chain prices: the OMV and Shell websites load their prices only in a browser.\n\nI can open the OMV and Shell station finders in my browser to check today’s pump prices. Want me to?';
    expect(sourceGap(gas, ['WebSearch', fetched])).toMatch(/do it now/);
    const photos =
      'The Photos app is installed, and I’ve just opened it. In it, click Import and choose your iPhone.\n\nI haven’t seen the window myself. Want me to take over from here and do the import clicks?';
    expect(sourceGap(photos, ['PowerShell'])).toMatch(/do it now/);
    const tracks = 'If the video’s description lists the tracks with times, I can cut it up. Want me to check?';
    expect(sourceGap(tracks, ['PowerShell'])).toMatch(/do it now/);
    expect(sourceGap('Hotovo. Chceš, aby som pozrel aj popis videa?', ['PowerShell'])).toMatch(/do it now/);
  });

  it('a question that isn’t an offer to look, or offers a new job, may end', () => {
    expect(sourceGap('Is the missing nut on steel or alloy wheels?', ['WebSearch', fetched])).toBeNull();
    expect(sourceGap('Done. Ak chceš, nastavím upozornenie deň vopred.', ['mcp__claude_ai_Google_Calendar__create_event'])).toBeNull();
    expect(sourceGap('Want me to rip it as MP3 into your YT Rips folder?', ['Read'])).toBeNull();
    expect(sourceGap('Should I keep the backup on D: or move it to F:?', ['PowerShell'])).toBeNull();
  });
});

// The 2026-12-16 chat review: one question to the user came three times; links passed for pages read.
describe('the check does not nag, and spots links nobody opened', () => {
  const uninstall = "After that, I'll check what's left of the `iCloud Photos` folder on the PC and remove it. Shall I uninstall?";
  it("a step that is the user's to allow may be asked (the real replies)", () => {
    expect(sourceGap(uninstall, ['PowerShell'])).toBeNull();
    expect(sourceGap("I'd also close its programs and check the folder. Shall I uninstall iCloud?", ['PowerShell'])).toBeNull();
    expect(sourceGap('It needs your email, so it is your call. Want me to do the registration?', ['Read'])).toBeNull();
    expect(sourceGap('Mám odinštalovať aj ten starý program a pozrieť, čo ostalo?', ['PowerShell'])).toBeNull();
  });
  it('nothing is sent back for its question while a step waits for a yes', () => {
    const q = 'One step is held. Want me to open the page after that?';
    expect(sourceGap(q, ['Read'])).toMatch(/do it now/);
    expect(sourceGap(q, ['Read'], { held: true })).toBeNull();
  });
  it('links to sites it never opened go back; opened or named ones pass', () => {
    const coupons =
      '[Kuponer.sk](https://kuponer.sk/obchody/shopo-sk/) says there is no discount. The offer on [Picodi](https://www.picodi.com/sk/shopo-sk) ended.';
    const tools = ['WebSearch', `${READ}mcp__harv__browser_open`];
    const pages = 'https://www.picodi.com/sk/shopo-sk Shopo zľavy, Black Friday';
    expect(unreadSites(coupons, pages)).toEqual(['kuponer.sk']);
    expect(sourceGap(coupons, tools, { pages })).toMatch(/kuponer\.sk, but you opened no page there/);
    expect(sourceGap(coupons, tools, { pages: `${pages} https://kuponer.sk/obchody/shopo-sk/` })).toBeNull();
    expect(sourceGap('See [the repo](https://github.com/x/y).', ['Bash'], { pages: '' })).toBeNull();
  });
});

// The 2026-12-19 chat review: a finished reply came a second time, whole; and once at 97% of the session.
describe('a sent-back answer was never seen, so it comes whole', () => {
  const links = 'It is about 1.1 s wireless.\n\nSources: [Apple Developer Forums](https://developer.apple.com/forums/thread/845736)';
  it('every send-back asks for the whole answer, as if new', () => {
    const notes = [
      sourceGap('From memory, it is free.', []),
      sourceGap(links, ['WebSearch']),
      sourceGap('I couldn’t find the gap.', ['WebSearch', fetched]),
      sourceGap(links, ['WebSearch', fetched], { pages: 'https://example.org' }),
      sourceGap('The list is there. Want me to check it?', ['Read']),
    ];
    for (const note of notes) {
      expect(note).toMatch(/hasn't seen that answer/);
      expect(note).not.toMatch(/never write/);
    }
  });
  it('nothing goes back once the session is at its stop mark', () => {
    expect(sourceGap(links, ['WebSearch'], { atLimit: true })).toBeNull();
    expect(sourceGap(links, ['WebSearch'], { atLimit: false })).not.toBeNull();
  });
});
