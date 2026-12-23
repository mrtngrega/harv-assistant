import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { claudeTerminalId } from '@harv/shared';
import xtermHeadless from '@xterm/headless';
import { afterAll, describe, expect, it } from 'vitest';
import { cdCommand, onlyPrompts, promptFolder, restoredLines, TerminalManager, wantsClaude } from './terminal.ts';
import { IS_WINDOWS } from '../platform.ts';

const dir = mkdtempSync(join(tmpdir(), 'harv-terms-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** The shell has shown its prompt: PowerShell's "PS C:\…>", or bash's "…$ ". */
const prompted = (out: string) => (IS_WINDOWS ? out.includes('PS ') : /[$#] /.test(out));
/** A command that prints the shell's folder. */
const PWD = IS_WINDOWS ? '(Get-Location).Path' : 'pwd';
const TMP = tmpdir()
  .replace(/[\\/]$/, '')
  .toLowerCase();

const waitFor = async (check: () => boolean, ms = 15_000) => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 100));
  }
};

describe('terminal restore', () => {
  it('finds the folder of the last PowerShell prompt', () => {
    expect(promptFolder(['PS C:\\Users\\me> cd ..', 'PS C:\\Users> ls', 'output'])).toBe('C:\\Users');
    expect(promptFolder(['PS D:\\> '])).toBe('D:\\');
    expect(promptFolder(['no prompt here'])).toBeUndefined();
  });

  it('ends the old lines with a divider saying when they are from', () => {
    const lines = restoredLines(['PS C:\\> echo hi', 'hi'], new Date(2026, 9, 24, 13, 5).getTime());
    expect(lines.slice(0, 2)).toEqual(['PS C:\\> echo hi', 'hi']);
    expect(lines.at(-1)).toMatch(/^── restored from 24 Oct, 13:05/);
  });

  it('moves a shell to a folder in its own syntax', () => {
    expect(cdCommand('powershell.exe', "C:\\it's")).toBe("Set-Location -LiteralPath 'C:\\it''s'");
    expect(cdCommand('/bin/bash', "/home/me/it's")).toBe("cd -- '/home/me/it'\\''s'");
  });

  it('tells a shell nobody typed in from one with output', () => {
    expect(onlyPrompts(['PS C:\\Users\\me> ', ''])).toBe(true);
    expect(onlyPrompts(['PS C:\\Users\\me> ls', 'file.txt'])).toBe(false);
  });

  it('only accepts terminal ids', () => {
    const terms = new TerminalManager({ data: () => {}, exit: () => {} }, dir);
    expect(terms.attach('../evil')).toBeUndefined();
    expect(TerminalManager.validId('terminal-abc-123')).toBe(true);
    expect(TerminalManager.validId('terminal-../x')).toBe(false);
    terms.closeAll();
  });

  it('comes back after a restart in the same folder with its old output', { timeout: 40_000 }, async () => {
    const id = 'terminal-test1';
    let out = '';
    const first = new TerminalManager({ data: (_, d) => (out += d), exit: () => {} }, dir);
    first.attach(id, tmpdir());
    await waitFor(() => prompted(out));
    first.input(id, 'echo harv-was-here\r');
    await waitFor(() => (out.match(/harv-was-here/g) ?? []).length >= 2);
    // Give the headless screen a moment to parse the last output.
    await new Promise((r) => setTimeout(r, 300));
    first.closeAll();

    let again = '';
    const second = new TerminalManager({ data: (_, d) => (again += d), exit: () => {} }, dir);
    const replay = second.attach(id)!;
    expect(replay.restored.join('\n')).toContain('harv-was-here');
    expect(replay.restored.at(-1)).toContain('restored from');
    await waitFor(() => prompted(again));
    second.input(id, `${PWD}\r`);
    await waitFor(() => again.toLowerCase().split(TMP).length > 2);

    // Closing it for good forgets the saved text.
    second.close(id);
    const third = new TerminalManager({ data: () => {}, exit: () => {} }, dir);
    expect(third.attach(id)!.restored).toEqual([]);
    third.close(id);
    third.closeAll();
    second.closeAll();
  });

  it('"Open in Terminal" moves a running shell, and restarts an exited one, in that folder', { timeout: 40_000 }, async () => {
    const id = 'terminal-cd';
    let out = '';
    const terms = new TerminalManager({ data: (_, d) => (out += d), exit: () => {} }, dir);
    terms.attach(id, tmpdir());
    await waitFor(() => prompted(out));
    const target = mkdtempSync(join(tmpdir(), 'harv-cd-'));
    const name = target.split(/[\\/]/).at(-1)!.toLowerCase();
    terms.attach(id, target);
    terms.input(id, `${PWD}\r`);
    // The name shows once in the typed cd, and again in pwd's answer (or the prompt).
    await waitFor(() => out.toLowerCase().split(name).length > 2);
    terms.input(id, 'exit\r');
    await new Promise((r) => setTimeout(r, 1500));
    out = '';
    terms.attach(id, tmpdir());
    await waitFor(() => prompted(out));
    terms.input(id, `${PWD}\r`);
    await waitFor(() => out.toLowerCase().split(TMP).length > 2);
    expect(out.toLowerCase()).not.toContain(name);
    terms.close(id);
    terms.closeAll();
    rmSync(target, { recursive: true, force: true });
  });

  it("Harv's terminal_run types a command in the visible terminal and gets its output back", { timeout: 40_000 }, async () => {
    const id = 'terminal-run';
    let out = '';
    let exited = false;
    const terms = new TerminalManager({ data: (_, d) => (out += d), exit: () => (exited = true) }, dir);
    // Starts the shell itself, in the folder asked for.
    const first = await terms.run(id, 'echo harv-one', { cwd: tmpdir(), quietMs: 1000 });
    expect(first.output).toContain('harv-one');
    expect(first.running).toBe(false);
    // The dashboard sees it too (the same output stream).
    expect(out).toContain('harv-one');
    // Only what came after the command: not the earlier one.
    const second = await terms.run(id, PWD, { quietMs: 1000 });
    expect(second.output.toLowerCase()).toContain(TMP);
    expect(second.output).not.toContain('harv-one');
    expect(terms.read(id, 50)).toContain('harv-one');
    // A closed shell starts again.
    await terms.run(id, 'exit', { quietMs: 500, waitMs: 3000 });
    // On a busy computer the shell can take longer than that to end: typing into it then is lost.
    await waitFor(() => exited);
    const again = await terms.run(id, 'echo harv-two', { quietMs: 1000 });
    expect(again.output).toContain('harv-two');
    expect(terms.read('terminal-none')).toBeUndefined();
    terms.close(id);
    terms.closeAll();
  });

  it('forgets saved terminals of chats that are gone', async () => {
    const terms = new TerminalManager({ data: () => {}, exit: () => {} }, dir);
    terms.attach('terminal-keep');
    terms.attach('terminal-drop');
    await new Promise((r) => setTimeout(r, 1500));
    terms.closeAll();
    const next = new TerminalManager({ data: () => {}, exit: () => {} }, dir);
    next.prune((id) => id === 'terminal-keep');
    const { readdirSync } = await import('node:fs');
    expect(readdirSync(dir).some((f) => f.startsWith('terminal-drop'))).toBe(false);
    next.close('terminal-keep');
    next.closeAll();
  });
});

/** Draws like Claude Code: the whole screen once, then only what changes. Enter runs /exit; "grow" prints a long session. */
const FAKE = `
const at = (r, c, s) => process.stdout.write('\\x1b[' + r + ';' + c + 'H' + s);
process.stdout.write('\\x1b[?1049h\\x1b[2J\\x1b[?1003h\\x1b[?1006h\\x1b[?2004h');
at(1, 1, 'run ' + process.argv[2]);
at(6, 1, '-'.repeat(40));
at(8, 1, 'Opus 5.6 | context 41%');
at(7, 1, '\\u276f ');
let typed = '';
process.stdin.setRawMode(true);
process.stdin.on('data', (d) => {
  for (const ch of String(d)) {
    if (ch !== '\\r') { typed += ch; process.stdout.write(ch); continue; }
    if (typed === '/exit') { process.stdout.write('\\x1b[?1003l\\x1b[?1006l\\x1b[?2004l\\x1b[?1049l'); process.exit(0); }
    if (typed === 'grow') for (let i = 0; i < 9000; i++) at(3, 1, 'Boogieing ' + i + ' of a long session   ');
    at(7, 3, ' '.repeat(20)); at(7, 3, ''); typed = '';
  }
});
`;

describe("a chat's Claude Code terminal", () => {
  const start = () => {
    const file = join(dir, 'fake.cjs');
    writeFileSync(file, FAKE);
    let runs = 0;
    let out = '';
    let resets = 0;
    const events = { data: (_: string, d: string, reset?: boolean) => ((out += d), (resets += reset ? 1 : 0)), exit: () => {} };
    const program = () => ({
      file: process.execPath,
      args: [file, String(++runs)],
      cwd: tmpdir(),
      env: process.env as Record<string, string>,
    });
    const terms = new TerminalManager(events, dir, () => tmpdir(), undefined, program);
    const id = claudeTerminalId('chat-1');
    return {
      terms,
      id,
      runs: () => runs,
      resets: () => resets,
      out: () => out,
      seen: (text: string) => (terms.read(id, 40) ?? '').includes(text),
    };
  };
  /** What a dashboard that attaches now has on its screen. */
  const shown = async (terms: TerminalManager, id: string) => {
    const screen = new xtermHeadless.Terminal({ cols: 100, rows: 30, allowProposedApi: true });
    const { data } = (await terms.replay(id))!;
    await new Promise<void>((done) => screen.write(data, done));
    const buf = screen.buffer.active;
    const lines = Array.from(
      { length: 30 },
      (_, y) =>
        buf
          .getLine(buf.baseY + y)
          ?.translateToString(true)
          .trimEnd() ?? '',
    );
    return { data, lines, modes: screen.modes, x: buf.cursorX, y: buf.cursorY };
  };

  it('shows the whole screen again after a long session, not only what changed last', { timeout: 40_000 }, async () => {
    const t = start();
    t.terms.attach(t.id);
    await waitFor(() => t.seen('context 41%'));
    t.terms.input(t.id, 'grow');
    await waitFor(() => t.seen('grow'));
    t.terms.input(t.id, '\r');
    await waitFor(() => t.seen('Boogieing 8999'));
    t.terms.input(t.id, 'h');
    await waitFor(() => t.seen('❯ h'));
    const now = await shown(t.terms, t.id);
    expect(now.lines.slice(0, 8)).toEqual([
      'run 1',
      '',
      'Boogieing 8999 of a long session',
      '',
      '',
      '-'.repeat(40),
      '❯ h',
      'Opus 5.6 | context 41%',
    ]);
    expect([now.x, now.y]).toEqual([3, 6]);
    expect(now.modes.bracketedPasteMode).toBe(true);
    if (!IS_WINDOWS) expect(now.data).toContain('\x1b[?1006h');
    t.terms.closeAll();
  });

  it('/restart starts it again, /exit leaves it for a shell, and claude goes back in', { timeout: 40_000 }, async () => {
    const t = start();
    t.terms.attach(t.id);
    await waitFor(() => t.seen('context 41%'));
    t.terms.input(t.id, '/restart');
    await waitFor(() => t.seen('❯ /restart'));
    t.terms.input(t.id, '\r');
    await waitFor(() => t.seen('run 2'));
    expect(t.resets()).toBe(1);
    expect(t.terms.running(t.id)).toBe(true);

    t.terms.input(t.id, '/exit');
    await waitFor(() => t.seen('❯ /exit'));
    t.terms.input(t.id, '\r');
    await waitFor(() => t.seen('Type claude to go back in'));
    await waitFor(() => prompted((t.terms.read(t.id, 5) ?? '') + ' '));
    // A task pasted now would run as a command.
    expect(t.terms.running(t.id)).toBe(false);
    t.terms.input(t.id, 'echo harv-shell\r');
    await waitFor(() => /^harv-shell/m.test(t.terms.read(t.id, 20) ?? ''));
    await new Promise((r) => setTimeout(r, 500));
    t.terms.input(t.id, 'claude');
    await waitFor(() => /claude$/.test(t.terms.read(t.id, 3) ?? ''));
    t.terms.input(t.id, '\r');
    await waitFor(() => t.seen('run 3'));
    expect(t.terms.running(t.id)).toBe(true);
    t.terms.closeAll();
  });

  it('knows which Enter is Harv’s', () => {
    const menu = ['  ❯ /restart                         Restart Claude Code', '    /research                        Investigate'];
    expect(wantsClaude('❯ /restart', [], false)).toBe(true);
    expect(wantsClaude('> /restart ', [], false)).toBe(true);
    // The command menu's pick, half typed.
    expect(wantsClaude('❯ /rest', menu, false)).toBe(true);
    expect(wantsClaude('❯ /res', ['  ❯ /resume       Resume a conversation', '    /restart      Restart'], false)).toBe(false);
    expect(wantsClaude('❯ what does /restart', [], false)).toBe(false);
    expect(wantsClaude('❯ /clear', menu.slice(1), false)).toBe(false);
    // Mid-reply it would cut the work off: Claude Code gets the line itself.
    expect(wantsClaude('❯ /restart', ['* Boogieing… (10m 37s · ↓ 37.5k tokens)'], false)).toBe(false);
    expect(wantsClaude('PS C:\\Users\\me> claude', [], true)).toBe(true);
    expect(wantsClaude('[me@host radio]$ claude --continue', [], true)).toBe(true);
    expect(wantsClaude('$ claude --version', [], true)).toBe(false);
    expect(wantsClaude('$ echo claude', [], true)).toBe(false);
    expect(wantsClaude('❯ claude', [], false)).toBe(false);
  });
});
