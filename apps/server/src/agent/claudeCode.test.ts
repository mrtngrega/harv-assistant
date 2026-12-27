import { execSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const home = mkdtempSync(join(tmpdir(), 'harv-cc-'));
vi.stubEnv('HARV_HOME', join(home, '.harv'));
// The theme file goes into the user's ~/.claude: a made-up home here.
vi.mock('node:os', async (actual) => ({ ...(await actual<typeof import('node:os')>()), homedir: () => home }));
const { asksOnScreen, ClaudeCode, claudeEnv, claudeProgram, talkIn, talkText } = await import('./claudeCode.ts');
afterAll(() => rmSync(home, { recursive: true, force: true }));

const line = (type: string, at: string, content: unknown, more = {}) =>
  JSON.stringify({ type, timestamp: at, message: { content }, ...more });
const T = (m: number) => `2026-12-19T14:${String(m).padStart(2, '0')}:00Z`;
const transcript = [
  line('user', T(1), 'fix the battery icon'),
  line('assistant', T(2), [
    { type: 'text', text: 'Looking.' },
    { type: 'tool_use', name: 'Read' },
  ]),
  line('user', T(2), [{ type: 'tool_result', content: 'x' }]),
  line('assistant', T(3), [{ type: 'text', text: 'Fixed and tested.' }]),
  line('user', T(4), '<command-name>/model</command-name>'),
  line('user', T(4), 'a reminder', { isMeta: true }),
  line('assistant', T(5), [{ type: 'text', text: 'helper talk' }], { isSidechain: true }),
  'not json',
].join('\n');

describe('what was said in Claude Code', () => {
  it('keeps the typed messages and the answers, and leaves out tools, commands, notes and helpers', () => {
    expect(talkIn(transcript).map((t) => t.text)).toEqual(['fix the battery icon', 'Looking.', 'Fixed and tested.']);
    expect(talkText(talkIn(transcript))).toBe('User: fix the battery icon\nClaude Code: Fixed and tested.');
    expect(talkIn(transcript, Date.parse(T(2))).map((t) => t.text)).toEqual(['Fixed and tested.']);
  });
  it('keeps the newest of a long talk', () => {
    const long = talkText([
      { at: 1, who: 'user', text: 'old' },
      ...Array.from({ length: 9 }, (_, i) => ({ at: i, who: 'user' as const, text: `${i}`.repeat(900) })),
    ]);
    expect(long).toMatch(/^\(…earlier left out\)/);
    expect(long).toMatch(/8$/);
  });
});

describe("the chat's Claude Code", () => {
  const projects = join(home, 'projects');
  let folder = join(home, 'radio');
  const make = () =>
    new ClaudeCode(
      { folder: () => folder, brief: () => 'about the user', accent: () => '#a8c8e8' },
      join(home, 'cc'),
      projects,
      () => 'claude.exe',
    );
  beforeEach(() => {
    rmSync(join(home, 'cc'), { recursive: true, force: true });
    rmSync(projects, { recursive: true, force: true });
    folder = join(home, 'radio');
  });
  const written = (session: string, text: string) => {
    mkdirSync(join(projects, 'p'), { recursive: true });
    writeFileSync(join(projects, 'p', `${session}.jsonl`), text);
  };

  it('starts a session, comes back to it later, and starts over when the chat moves to another folder', () => {
    const first = make().launch('a');
    expect(first.args[0]).toBe('--session-id');
    const session = first.args[1]!;
    expect(readFileSync(first.args[first.args.indexOf('--append-system-prompt-file') + 1]!, 'utf8')).toBe('about the user');
    expect(existsSync(join(home, '.claude', 'themes', 'harv.json'))).toBe(true);
    // Nothing was said: no transcript to resume.
    expect(make().launch('a').args[0]).toBe('--session-id');
    const again = make();
    const second = again.launch('a').args[1]!;
    expect(second).not.toBe(session);
    written(second, transcript);
    expect(make().launch('a').args.slice(0, 2)).toEqual(['--resume', second]);
    folder = join(home, 'watch');
    expect(make().launch('a').args[0]).toBe('--session-id');
  });

  it("passes the user's task along once, as plain words even when it starts with a dash", () => {
    const cc = make();
    cc.startWith('a', '--help me with the icon');
    expect(cc.launch('a').args.slice(-2)).toEqual(['--', '--help me with the icon']);
    expect(cc.launch('a').args).not.toContain('--');
  });

  it('tells Harv once what was said there', () => {
    const cc = make();
    const session = cc.launch('a').args[1]!;
    expect(cc.news('a')).toBe('');
    const soon = (s: number) => new Date(Date.now() + s * 1000).toISOString();
    written(
      session,
      [line('user', soon(5), 'make it blue'), line('assistant', soon(9), [{ type: 'text', text: 'It is blue.' }])].join('\n'),
    );
    expect(cc.news('a')).toMatch(/User: make it blue\nClaude Code: It is blue\./);
    expect(cc.news('a')).toBe('');
    expect(cc.read('a')).toMatch(/It is blue/);
    expect(cc.news('other chat')).toBe('');
  });
});

describe('another conversation on its screen (/clear, /resume)', () => {
  it('goes back to that one, and Harv still hears the end of the one before', () => {
    const folder = join(home, 'corolla');
    const dir = join(home, 'cc2');
    const projects = join(home, 'projects2');
    const make = () => new ClaudeCode({ folder: () => folder, brief: () => '', accent: () => '#a8c8e8' }, dir, projects, () => 'claude');
    const soon = (s: number) => new Date(Date.now() + s * 1000).toISOString();
    mkdirSync(join(projects, 'p'), { recursive: true });
    const cc = make();
    const { args } = cc.launch('a');
    const first = args[1]!;
    writeFileSync(join(projects, 'p', `${first}.jsonl`), line('user', soon(5), 'before the clear'));
    // The hook as Claude Code runs it.
    const settings = JSON.parse(args[args.indexOf('--settings') + 1]!) as { hooks: { SessionStart: { hooks: { command: string }[] }[] } };
    const command = settings.hooks.SessionStart[0]!.hooks[0]!.command;
    execSync(command, { input: JSON.stringify({ session_id: 'second-1', source: 'clear' }) });
    writeFileSync(join(projects, 'p', 'second-1.jsonl'), line('user', soon(9), 'after the clear'));
    expect(cc.read('a')).toBe('User: after the clear');
    expect(cc.news('a')).toMatch(/before the clear\nUser: after the clear/);
    expect(cc.news('a')).toBe('');
    expect(make().launch('a').args.slice(0, 2)).toEqual(['--resume', 'second-1']);
    // Not a session's name: nothing changes.
    execSync(command, { input: JSON.stringify({ session_id: '../../x' }) });
    expect(make().launch('a').args.slice(0, 2)).toEqual(['--resume', 'second-1']);
  });
});

describe('what it adds to the plan meter and gets from Harv', () => {
  it("says when a chat last worked there, and starts with Harv's tools", () => {
    const dir = join(home, 'cc3');
    const projects = join(home, 'projects3');
    const tools = () => ({ config: { mcpServers: { harv: { type: 'http' } } }, allow: ['mcp__harv__plan_usage'] });
    const cc = new ClaudeCode({ folder: () => home, brief: () => '', accent: () => '#a8c8e8', tools }, dir, projects, () => 'claude');
    expect(cc.wroteAt('a')).toBe(0);
    const { args } = cc.launch('a');
    expect(cc.wroteAt('a')).toBe(0);
    const file = join(projects, 'p', `${args[1]}.jsonl`);
    mkdirSync(join(projects, 'p'), { recursive: true });
    writeFileSync(file, '{}\n');
    utimesSync(file, 1_000, 1_000);
    expect(cc.wroteAt('a')).toBe(1_000_000);
    utimesSync(file, 2_000, 2_000);
    expect(cc.wroteAt('a')).toBe(2_000_000);
    expect(JSON.parse(readFileSync(args[args.indexOf('--mcp-config') + 1]!, 'utf8'))).toEqual(tools().config);
    expect(JSON.parse(args[args.indexOf('--settings') + 1]!).permissions).toEqual({ allow: ['mcp__harv__plan_usage'] });
  });
});

describe('a deleted chat', () => {
  it('leaves none of its files, and other chats keep theirs', () => {
    const dir = join(home, 'cc4');
    const [gone, kept, older] = ['a', 'b', 'c'].map((x) => `${x.repeat(8)}-0000-4000-8000-${'0'.repeat(12)}`) as [string, string, string];
    const tools = () => ({ config: {}, allow: [] });
    const make = () =>
      new ClaudeCode(
        { folder: () => home, brief: () => 'the chat so far', accent: () => '#fff', tools },
        dir,
        join(home, 'p4'),
        () => 'claude',
      );
    const cc = make();
    for (const id of [gone, kept, older]) cc.launch(id);
    writeFileSync(join(dir, `${gone}.session`), 'x');
    cc.forget(gone);
    expect(readdirSync(dir).filter((f) => f.startsWith(gone))).toEqual([]);
    // Deleted while Harv was off: gone at the next start.
    make().sweep((id) => id === kept);
    expect(readdirSync(dir).sort()).toEqual([`${kept}.mcp.json`, `${kept}.md`, 'sessions.json'].sort());
    expect(Object.keys(JSON.parse(readFileSync(join(dir, 'sessions.json'), 'utf8')))).toEqual([kept]);
  });
});

describe('how it starts', () => {
  it("drops billing names and the session names of the shell Harv came from, and keeps the user's own", () => {
    const env = claudeEnv({
      PATH: 'p',
      ANTHROPIC_API_KEY: 'k',
      CLAUDECODE: '1',
      CLAUDE_CODE_ENTRYPOINT: 'cli',
      CLAUDE_AGENT_SDK_CLIENT_APP: 'harv/0',
      CLAUDE_CONFIG_DIR: 'c',
    });
    expect(Object.keys(env).sort()).toEqual(['CLAUDE_CODE_NO_FLICKER', 'CLAUDE_CONFIG_DIR', 'COLORTERM', 'PATH']);
  });
  it('finds the real program behind npm’s shim, or says there is none', () => {
    expect(claudeProgram('', () => false)).toBeNull();
    const seen: string[] = [];
    claudeProgram(join(home, 'npm'), (p) => (seen.push(String(p)), false));
    expect(seen[0]).toContain(join(home, 'npm'));
  });
  it('sees a question on the screen, which typed words would answer', () => {
    expect(asksOnScreen('Bash command\n rm x\nDo you want to proceed?\n❯ 1. Yes\n  2. No')).toBe(true);
    expect(asksOnScreen(' Is this a project you trust?\n Enter to confirm · Esc to cancel')).toBe(true);
    // As 2.1.353 draws them on Windows (the live check, 2026-12-19).
    expect(asksOnScreen(' Trust this folder?\n > No, exit\n   Yes, I trust this folder\n enter to confirm · esc to cancel')).toBe(true);
    expect(asksOnScreen('Which one?\n > 1. Blue\n   2. Red')).toBe(true);
    expect(asksOnScreen('● Done.\n────\n>  \n────\n  Opus 5.5 · context 0%\n  ⏵⏵ auto mode on (shift+tab to cycle)')).toBe(false);
    expect(asksOnScreen('✻ Done\n\n❯ \n  ? for shortcuts')).toBe(false);
  });
});
