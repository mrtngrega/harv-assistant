import { describe, expect, it } from 'vitest';
import { sourceGap, toolKey } from './sourceCheck.ts';

// The 2026-12-08 chat review: rule 7 was broken by answers from memory and from search summaries.
describe('checked in sources before answering (persona rule 7)', () => {
  it('sends an unchecked answer back when nothing was read (the real replies)', () => {
    expect(
      sourceGap('YouTube Music is meant to work on CarPlay on the free tier. I’m going from memory and didn’t check this.', []),
    ).toMatch(/from memory or not checked/);
    expect(sourceGap("I believe a Mk4 Fiesta has a single-DIN slot, but I haven't checked that.", ['Read'])).toMatch(/look it up now/);
    expect(sourceGap('Režiséri sú bratia Russovci, z pamäti.', [])).not.toBeNull();
    expect(sourceGap('Toto som neoveril, ale malo by to sedieť.', [])).not.toBeNull();
  });

  it('lets it end once a source was read, or when nothing unchecked is said', () => {
    expect(sourceGap('From memory: the Russo brothers.', ['WebSearch', 'WebFetch'])).toBeNull();
    expect(sourceGap("I didn't check this before, but the page says 50 l.", [toolKey('Agent', { subagent_type: 'web-fetch' })])).toBeNull();
    expect(sourceGap('The MP3 is in your Music folder. I didn’t play it, so I haven’t checked how it sounds.', [])).toBeNull();
    expect(sourceGap('Done: 940 files tagged.', ['PowerShell'])).toBeNull();
  });

  it('sends a search-summary answer with links back to open the pages', () => {
    const doppler =
      'Try Doppler first. The listings say it’s free for up to 80 songs.\n\nSources:\n- [Doppler](https://apps.apple.com/app/id1468459747)';
    expect(sourceGap(doppler, ['ToolSearch', 'WebSearch'])).toMatch(/search results only/);
    expect(sourceGap(doppler, ['WebSearch', 'WebFetch'])).toBeNull();
    expect(sourceGap(doppler, ['WebSearch', 'mcp__harv__browser_snapshot'])).toBeNull();
    // A search with no links in the answer (e.g. it found nothing) isn't a recommendation from snippets.
    expect(sourceGap('Nothing current turned up for that.', ['WebSearch'])).toBeNull();
  });

  it('counts a helper by its type and a skill by its name', () => {
    expect(toolKey('Agent', { subagent_type: 'web-fetch' })).toBe('Agent:web-fetch');
    expect(toolKey('Skill', { skill: 'find-docs' })).toBe('Skill:find-docs');
    expect(toolKey('Bash', { command: 'ls' })).toBe('Bash');
  });
});
