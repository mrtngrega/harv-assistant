import type { ActionEntry } from '@harv/shared';
import { describe, expect, it } from 'vitest';
import type { Line } from './chatStore.ts';
import { activityOf, groupLines, HELD_PREFIX, heldSteps, plainTool } from './turns.ts';

let n = 0;
const L = (kind: Line['kind'], text: string, extra: Partial<Line> = {}): Line => ({ id: `l${++n}`, kind, text, at: n * 1000, ...extra });
const none = () => undefined;

describe('heldSteps', () => {
  it("reads the gate's lines: title, why and the exact command", () => {
    const lines = [
      L('notice', `${HELD_PREFIX} #1 Old one · Answered.`),
      L('you', 'go'),
      L(
        'notice',
        `${HELD_PREFIX} #1 Remove a · b · Uninstalls software. Asked first: it can't simply be undone.\nwinget uninstall a\necho x`,
      ),
      L('harv', 'Two steps wait.'),
      L('notice', `${HELD_PREFIX} #2 Send the mail · Sends data.`),
      // Said again: still one row.
      L('notice', `${HELD_PREFIX} #2 Send the mail · Sends data.`),
    ];
    expect(heldSteps(lines)).toEqual([
      { n: 1, title: 'Remove a · b', why: "Uninstalls software. It can't simply be undone.", command: 'winget uninstall a\necho x' },
      { n: 2, title: 'Send the mail', why: 'Sends data.' },
    ]);
    // A line from before the change has no separator.
    expect(heldSteps([L('notice', `${HELD_PREFIX} #3 Uninstall Steam. It can't be undone.`)])[0]).toMatchObject({ n: 3, why: '' });
  });
});

describe('groupLines', () => {
  it('folds a finished turn’s steps into one row and shows one header per reply', () => {
    const lines = [
      L('you', 'fix it'),
      L('thinking', '…', { tag: '6s' }),
      L('harv', 'On it.', { tag: 'sonnet·high' }),
      L('tool', 'Bash · ls'),
      L('thinking', '…', { tag: '1s' }),
      L('harv', 'Done.', { tag: 'sonnet·high' }),
    ];
    const shown = groupLines(lines, false, none);
    expect(shown.map((s) => (s.kind === 'steps' ? `steps:${s.lines.length}` : `${s.line.kind}:${s.head}`))).toEqual([
      'you:true',
      'steps:2',
      'harv:false',
      'harv:true',
    ]);
  });

  it('keeps the running turn as it is, and a new tag (a step-up) gets its header', () => {
    const lines = [L('you', 'go'), L('harv', 'a', { tag: 'sonnet·high' }), L('tool', 'Read · x'), L('harv', 'b', { tag: 'opus·medium' })];
    const shown = groupLines(lines, true, none);
    expect(shown.map((s) => (s.kind === 'line' ? `${s.line.kind}:${s.head}` : 'steps'))).toEqual([
      'you:true',
      'harv:false',
      'tool:true',
      'harv:true',
    ]);
  });

  // The user's report, 2026-12-19: the answer blended with what Harv said while working.
  it('tells the answer from the words on the way', () => {
    const looks = (lines: Line[], busy = false) =>
      groupLines(lines, busy, none).flatMap((s) =>
        s.kind === 'line' && s.line.kind === 'harv' ? [`${s.line.text.slice(0, 8)}:${s.look ?? 'answer'}`] : [],
      );
    const way = [L('you', 'fix it'), L('harv', 'On it.'), L('tool', 'Bash · ls'), L('harv', 'Testing.'), L('tool', 'Bash · t')];
    expect(looks([...way, L('harv', 'Done.')])).toEqual(['On it.:mid', 'Testing.:mid', 'Done.:answer']);
    // Still running: the last short words may be either, so they show as an answer until a step follows.
    expect(looks([...way, L('harv', 'Now the')], true)).toEqual(['On it.:mid', 'Testing.:mid', 'Now the:answer']);
    // Stopped after a step: the last words are all there is.
    expect(looks(way)).toEqual(['On it.:mid', 'Testing.:answer']);
    // A long answer stays one when a check adds to it; an answer with no steps after it too.
    const long = 'The cause '.repeat(60);
    expect(looks([L('you', 'why?'), L('harv', long), L('tool', 'WebFetch · x'), L('harv', 'It holds.')])).toEqual([
      'The caus:answer',
      'It holds:answer',
    ]);
    expect(looks([L('you', 'hi'), L('harv', 'Hello.')])).toEqual(['Hello.:answer']);
  });

  it('leaves held, failed and undoable steps out of the fold, and hides ToolSearch', () => {
    const held = { status: 'blocked', canUndo: false } as ActionEntry;
    const lines = [L('you', 'x'), L('tool', 'ToolSearch'), L('tool', 'Bash · rm a', { ref: 'h' }), L('tool', 'Read · b'), L('harv', 'ok')];
    const shown = groupLines(lines, false, (ref) => (ref === 'h' ? held : undefined));
    expect(shown.map((s) => (s.kind === 'line' ? s.line.text : `steps:${s.lines.length}`))).toEqual(['x', 'Bash · rm a', 'steps:1', 'ok']);
  });
});

describe('plainTool', () => {
  it('uses the description of a command, else plain verbs', () => {
    expect(plainTool('Bash · curl -o a.jpg x', { summary: 'Download the cover image' } as ActionEntry)).toBe('Download the cover image');
    expect(plainTool('Bash · ls -la', { summary: 'ls -la' } as ActionEntry)).toBe('ran a command');
    expect(plainTool('Read · C:\\a\\app.py')).toBe('read app.py');
    expect(plainTool('WebSearch · weather api')).toBe('searched the web for weather api');
    expect(plainTool('desktop · open Calculator')).toBe('desktop · open Calculator');
  });
});

describe('activityOf', () => {
  it('puts tool names in plain words for the status line and the pill', () => {
    expect(activityOf('Bash')).toBe('running a command');
    expect(activityOf('Read')).toBe('reading');
    expect(activityOf('mcp__claude_ai_Gmail__search_threads')).toBe('Gmail: search threads');
    expect(activityOf('mcp__harv__lights_set')).toBe('lights set');
    expect(activityOf('mcp__desktop__Click')).toBe('desktop: Click');
    expect(activityOf('Something')).toBe('Something');
  });
});
