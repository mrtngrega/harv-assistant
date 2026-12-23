import { claudeChatOf, isIncognito } from '@harv/shared';
import { existsSync, mkdirSync, readdirSync, readFileSync, readlinkSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { spawn, type IPty } from '@lydell/node-pty';
import xtermSerialize from '@xterm/addon-serialize';
import xtermHeadless from '@xterm/headless';
import { IS_WINDOWS } from '../platform.ts';

/** PowerShell on Windows; the user's own shell (bash on Fedora) elsewhere. */
const DEFAULT_SHELL = IS_WINDOWS ? 'powershell.exe' : process.env.SHELL || '/bin/bash';

// CommonJS packages: their classes come off the default export.
const { Terminal: Screen } = xtermHeadless;
type Screen = InstanceType<typeof Screen>;
const { SerializeAddon } = xtermSerialize;

/** Lines of text kept per terminal, for a dashboard that attaches and for after a restart. */
const SAVED_LINES = 2000;
/** How often changed terminals are saved, so even a power cut loses little. */
const SAVE_EVERY_MS = 10_000;

interface Terminal {
  pty: IPty;
  /** What it printed, rendered as a screen: shown to a dashboard that attaches, read by Harv, saved as text. */
  screen: Screen;
  serial: InstanceType<typeof SerializeAddon>;
  /** Output the screen hasn't drawn yet. */
  pending: number;
  /** Cursor and mouse modes the serializer leaves out, as the program last set them. */
  modes: Map<number, boolean>;
  /** Claude Code's terminal after /exit: the user's plain shell, in the same folder. */
  shell: boolean;
  /** Lines restored from before a restart (with their divider), shown above the shell and kept in the next save. */
  restored: string[];
  /** When the restored lines were saved; kept if the new shell gets nothing worth saving. */
  restoredAt: number;
  exited: boolean;
  dirty: boolean;
}

/** What a dashboard shows when it attaches. */
export interface TerminalReplay {
  /** Plain lines from before a restart (ending with a divider), shown in grey above the shell. */
  restored: string[];
  /** The screen as it is now, with its scrollback. */
  data: string;
}

/** What Harv's terminal_run gets back. */
export interface TerminalRun {
  /** What the terminal printed after the command was typed (the command line itself first). */
  output: string;
  /** It was still printing when the wait ended (a long or interactive program). */
  running: boolean;
  exited: boolean;
}

/** Keeps what goes back to the model small: it counts against the user's plan. */
const MAX_RUN_CHARS = 8000;
const tail = (lines: string[]) => {
  const text = lines.join('\n').trimEnd();
  return text.length > MAX_RUN_CHARS ? `(…earlier output left out)\n${text.slice(-MAX_RUN_CHARS)}` : text;
};
const CTRL_C = '\x03';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Saved {
  cwd?: string;
  at: number;
}

export interface TerminalEvents {
  /** `reset`: a new program starts here, on an empty screen. */
  data: (id: string, data: string, reset?: boolean) => void;
  exit: (id: string, code: number) => void;
}

/** The folder of the last PowerShell prompt ("PS C:\Users\me> ") in some screen lines. */
export function promptFolder(lines: string[]): string | undefined {
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = /^PS ([A-Za-z]:\\[^>]*)>/.exec(lines[i]!);
    if (m) return m[1]!.trimEnd();
  }
  return undefined;
}

/** The old lines plus a divider saying when they're from: what a restored terminal shows above the new shell. */
export function restoredLines(lines: string[], at: number, shell = DEFAULT_SHELL): string[] {
  const when = new Date(at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const name = /powershell|pwsh/i.test(shell) ? 'PowerShell' : basename(shell);
  return [...lines, `── restored from ${when} · new ${name} below ──`].slice(-SAVED_LINES);
}

/** True when the shell printed nothing but prompts (nothing was typed), so there's nothing new to keep. */
export function onlyPrompts(lines: string[]): boolean {
  // PowerShell's "PS C:\…> ", or a bash/zsh prompt ending in $, # or % ("[me@host ~]$ ").
  return lines.every((l) => !l.trim() || /^PS [A-Za-z]:\\[^>]*>\s*$/.test(l) || (!IS_WINDOWS && /^\S.*[$#%]\s*$/.test(l)));
}

/** Modes the serializer leaves out: the cursor's visibility and how the mouse is reported. */
const KEPT_MODES = new Set([25, 1005, 1006, 1015, 1016]);

/**
 * What Enter would run on a Claude Code terminal's screen, when that is Harv's to do. `/restart` (Claude Code
 * itself refuses: "restrictions a restart can't carry over", and has none on Windows) starts the newest installed
 * version in the same conversation; the user wants it for the updates (2026-12-23). In the shell after /exit,
 * `claude` goes back in. `above`: the screen's other lines, where the command menu marks what Enter picks.
 */
export function wantsClaude(typed: string, above: string[], shell: boolean): boolean {
  if (shell) return /(^|[>$#%❯] ?)claude(\.exe)?( (-c|--continue|-r|--resume))?\s*$/.test(typed);
  const command = /^[❯>]\s*(\/[\w-]+)\s*$/.exec(typed)?.[1];
  if (!command || WORKING.test(above.join('\n'))) return false;
  const picked = above.map((l) => /^\s+❯ (\/[\w-]+)/.exec(l)?.[1]).find(Boolean) ?? command;
  return picked === '/restart' || command === '/restart';
}
/** Claude Code's line while it works: "* Boogieing… (10m 37s · ↓ 37.5k tokens)". */
const WORKING = /^\S \S+… \(\d/m;

/** A shell command that moves to `folder`, in the shell's own syntax. */
export function cdCommand(shell: string, folder: string): string {
  if (/powershell|pwsh/i.test(shell)) return `Set-Location -LiteralPath '${folder.replace(/'/g, "''")}'`;
  return `cd -- '${folder.replace(/'/g, `'\\''`)}'`;
}

/**
 * The user's own terminals, one per chat that opens one: PowerShell in a real
 * pseudo-terminal (ConPTY). What the user types here is theirs, so it doesn't
 * pass Harv's safety gate. Harv types into one only with its terminal_run tool
 * (when the user wants to watch something run), which the gate checks like Bash.
 * Each one's text and folder are saved to ~/.harv/terminals, so after a
 * restart it comes back as a fresh PowerShell in the same folder with the old
 * output above it.
 */
export class TerminalManager {
  private terms = new Map<string, Terminal>();
  private timer: NodeJS.Timeout;

  constructor(
    private events: TerminalEvents,
    private dir: string,
    /** Where a new terminal opens when nothing else says (its chat's project, or the user's default folder). */
    private defaultCwd: (id: string) => string | undefined = () => undefined,
    private shell = DEFAULT_SHELL,
    /** What runs in a terminal that is no shell (a chat's Claude Code view); it keeps its own history, so none is saved here. */
    private program?: (chatId: string) => { file: string; args: string[]; cwd: string; env: Record<string, string> },
  ) {
    mkdirSync(dir, { recursive: true });
    this.timer = setInterval(() => this.saveAll(), SAVE_EVERY_MS);
    this.timer.unref();
  }

  static validId(id: string): boolean {
    return /^terminal-[\w-]{1,64}$/.test(id);
  }

  private files(id: string) {
    return { log: join(this.dir, `${id}.log`), meta: join(this.dir, `${id}.json`) };
  }

  /** Starts the terminal if it isn't running (in `cwd`, else where it was last time). `replay` gives what to show. */
  attach(id: string, cwd?: string, cols?: number, rows?: number): Pick<TerminalReplay, 'restored'> | undefined {
    if (!TerminalManager.validId(id)) return undefined;
    const running = this.terms.get(id);
    const claude = claudeChatOf(id);
    if (running && running.exited && (cwd || claude)) {
      // "Open in Terminal" on a shell that has exited: start a fresh one there.
      this.terms.delete(id);
      this.kill(running);
    } else if (running) {
      // "Open in Terminal" on a running shell: move it to that folder.
      if (cwd && !claude && existsSync(cwd)) running.pty.write(`${cdCommand(this.shell, cwd)}\r`);
      if (cols && rows) this.resize(id, cols, rows);
      return { restored: running.restored };
    }

    const { log, meta } = this.files(id);
    let restored: string[] = [];
    let restoredAt = Date.now();
    let start = cwd && existsSync(cwd) ? cwd : undefined;
    try {
      if (existsSync(meta) && existsSync(log)) {
        const saved = JSON.parse(readFileSync(meta, 'utf8')) as Saved;
        const lines = readFileSync(log, 'utf8').split('\n');
        if (lines.some((l) => l.trim())) {
          restored = restoredLines(lines, saved.at, this.shell);
          restoredAt = saved.at;
        }
        if (!start && saved.cwd && existsSync(saved.cwd)) start = saved.cwd;
      }
    } catch {
      // A damaged save just means a fresh terminal.
    }

    if (claude && !this.program) return undefined;
    const screen = new Screen({ cols: cols ?? 100, rows: rows ?? 30, scrollback: SAVED_LINES, allowProposedApi: true });
    const pty = claude ? this.startClaude(claude, screen) : this.startShell(screen, start ?? this.defaultCwd(id) ?? homedir());
    const serial = new SerializeAddon();
    screen.loadAddon(serial);
    const modes = new Map<number, boolean>();
    for (const [final, on] of [
      ['h', true],
      ['l', false],
    ] as const)
      screen.parser.registerCsiHandler({ prefix: '?', final }, (params) => {
        for (const p of params.flat()) if (KEPT_MODES.has(p)) modes.set(p, on);
        return false;
      });
    const term: Terminal = { pty, screen, serial, pending: 0, modes, shell: false, restored, restoredAt, exited: false, dirty: false };
    this.terms.set(id, term);
    this.listen(id, term);
    return { restored };
  }

  private startClaude(chatId: string, { cols, rows }: { cols: number; rows: number }): IPty {
    const { file, args, cwd, env } = this.program!(chatId);
    return spawn(file, args, { name: 'xterm-256color', cols, rows, cwd, env });
  }

  private startShell({ cols, rows }: { cols: number; rows: number }, cwd: string, args?: string[]): IPty {
    // Harv's environment already has the API credentials stripped (env.ts).
    const env = process.env as Record<string, string>;
    const noLogo = /powershell|pwsh/i.test(this.shell) ? ['-NoLogo'] : [];
    return spawn(this.shell, args ?? noLogo, { name: 'xterm-256color', cols, rows, cwd, env });
  }

  private print(id: string, term: Terminal, data: string): void {
    term.pending += 1;
    term.screen.write(data, () => (term.pending -= 1));
    term.dirty = true;
    this.events.data(id, data);
  }

  private listen(id: string, term: Terminal): void {
    const { pty } = term;
    // A program that was replaced may still print or report its end.
    pty.onData((data) => {
      if (term.pty === pty && this.terms.get(id) === term) this.print(id, term, data);
    });
    pty.onExit(({ exitCode }) => {
      if (term.pty !== pty) return;
      const claude = claudeChatOf(id);
      if (claude && !term.shell && this.terms.get(id) === term) {
        try {
          return this.toShell(id, term, claude);
        } catch {
          // No shell: the view says it has closed.
        }
      }
      term.exited = true;
      this.events.exit(id, exitCode);
    });
  }

  /** /exit leaves Claude Code for the user's own shell, like in any terminal (the user, 2026-12-23). */
  private toShell(id: string, term: Terminal, chatId: string): void {
    const cwd = this.defaultCwd(`terminal-${chatId}`) ?? homedir();
    const note = 'Claude Code closed. Type claude to go back in where you left off.';
    const powershell = /powershell|pwsh/i.test(this.shell);
    // PowerShell clears the screen as it starts, so there the note comes from the shell itself.
    const args = powershell ? ['-NoLogo', '-NoExit', '-Command', `Write-Host '${note}' -ForegroundColor Gray`] : undefined;
    term.pty = this.startShell(term.screen, cwd, args);
    term.shell = true;
    this.listen(id, term);
    if (!powershell) this.print(id, term, `\x1b[37m${note}\x1b[0m\r\n`);
  }

  /** Claude Code again in its terminal, in the same conversation: the newest installed version (/restart), or from the shell after /exit. */
  restartClaude(id: string): void {
    const term = this.terms.get(id);
    const claude = claudeChatOf(id);
    if (!term || !claude || !this.program) return;
    const old = term.pty;
    const alive = !term.exited;
    // From here on nothing of the old one counts, its exit included.
    term.pty = this.startClaude(claude, term.screen);
    if (alive) {
      try {
        old.kill();
      } catch {
        // Already gone.
      }
    }
    Object.assign(term, { shell: false, exited: false });
    term.pending += 1;
    term.screen.write('\x1bc', () => (term.pending -= 1));
    term.modes.clear();
    this.events.data(id, '', true);
    this.listen(id, term);
  }

  /**
   * What a dashboard that attaches shows: the screen itself. The last 200,000 characters of output used to be sent
   * again, but Claude Code only writes what changes: in a long session its input box and status line were
   * drawn before those, and only single letters and digits came back (the user's screenshot, 2026-12-23).
   */
  async replay(id: string): Promise<TerminalReplay | undefined> {
    const term = this.terms.get(id);
    if (!term) return undefined;
    // All of it drawn first; nothing can arrive between the last look and the answer.
    while (term.pending > 0) await new Promise<void>((done) => term.screen.write('', done));
    if (this.terms.get(id) !== term) return undefined;
    const modes = [...term.modes].map(([mode, on]) => `\x1b[?${mode}${on ? 'h' : 'l'}`).join('');
    return { restored: term.restored, data: term.serial.serialize({ scrollback: SAVED_LINES }) + modes };
  }

  /**
   * Harv's terminal_run: types `command` (and Enter) into the terminal, starting it if needed, then
   * waits until the output has been quiet for `quietMs` (or `waitMs` passed) and returns what it printed.
   */
  async run(
    id: string,
    command: string,
    opts: { cwd?: string; interrupt?: boolean; waitMs?: number; quietMs?: number } = {},
  ): Promise<TerminalRun> {
    const old = this.terms.get(id);
    if (old?.exited) {
      // The shell was closed (exit): a fresh one, like the dashboard's Restart.
      this.terms.delete(id);
      this.kill(old);
    }
    const fresh = !this.terms.has(id);
    if (fresh || opts.cwd) this.attach(id, opts.cwd);
    const term = this.terms.get(id);
    if (!term) throw new Error('Could not start the terminal.');
    // A shell that just started: wait for its prompt to settle before typing. On a busy computer
    // PowerShell can go quiet for over a second mid-start, so the command's output came after the
    // quiet wait and was missed (terminal.test.ts terminal_run failed ~1 in 4 full runs).
    if (fresh) await this.settled(term, 15_000, 700);
    if (opts.interrupt) term.pty.write(CTRL_C);
    // Where the new output starts: a marker on the cursor's line follows it as the screen scrolls.
    await new Promise<void>((done) => term.screen.write('', done));
    const marker = term.screen.registerMarker(0);
    // The command's own echo always comes back, so quiet only counts once something has (a new shell takes a moment).
    let last = 0;
    const off = term.pty.onData(() => (last = Date.now()));
    if (command) term.pty.write(`${command}\r`);
    const waitMs = opts.waitMs ?? 15_000;
    const quietMs = opts.quietMs ?? 1500;
    const start = Date.now();
    while (Date.now() - start < waitMs && !term.exited && (!last || Date.now() - last < quietMs)) await sleep(100);
    off.dispose();
    await new Promise<void>((done) => term.screen.write('', done));
    const from = marker && marker.line >= 0 ? marker.line : 0;
    marker?.dispose();
    const lines = this.lines(term).slice(from);
    return { output: tail(lines), running: !term.exited && Date.now() - last < quietMs, exited: term.exited };
  }

  /** Waits until the shell has printed something and then been quiet for `quietMs` (or `maxMs` passed, or it exited). */
  private async settled(term: Terminal, maxMs: number, quietMs: number): Promise<void> {
    let last = 0;
    const off = term.pty.onData(() => (last = Date.now()));
    const start = Date.now();
    while (Date.now() - start < maxMs && !term.exited && (!last || Date.now() - last < quietMs)) await sleep(50);
    off.dispose();
  }

  /** The last `count` lines on the terminal's screen and scrollback (Harv's terminal_read). */
  read(id: string, count = 60): string | undefined {
    const term = this.terms.get(id);
    return term ? tail(this.lines(term).slice(-count)) : undefined;
  }

  /** Runs right now. A Claude Code terminal left for the shell doesn't: a task pasted there would run as a command. */
  running(id: string): boolean {
    const term = this.terms.get(id);
    return !!term && !term.exited && !term.shell;
  }

  /** Types `text` as one paste and presses Enter (a program's own input line). */
  async paste(id: string, text: string): Promise<void> {
    this.input(id, `\x1b[200~${text.replaceAll('\x1b', '')}\x1b[201~`);
    await sleep(300);
    this.input(id, '\r');
  }

  input(id: string, data: string): void {
    const term = this.terms.get(id);
    if (!term || term.exited) return;
    if (data === '\r' && claudeChatOf(id) && this.program && this.runsClaude(term)) return this.restartClaude(id);
    term.pty.write(data);
  }

  private runsClaude(term: Terminal): boolean {
    const buf = term.screen.buffer.active;
    const line = (y: number, end?: number) => buf.getLine(buf.baseY + y)?.translateToString(true, 0, end) ?? '';
    const above = Array.from({ length: buf.cursorY }, (_, y) => line(y));
    return wantsClaude(line(buf.cursorY, buf.cursorX), above, term.shell);
  }

  resize(id: string, cols: number, rows: number): void {
    const term = this.terms.get(id);
    if (!term || term.exited || cols < 2 || rows < 2) return;
    try {
      term.pty.resize(Math.floor(cols), Math.floor(rows));
      term.screen.resize(Math.floor(cols), Math.floor(rows));
    } catch {
      // The process may be exiting.
    }
  }

  /** The terminal's screen and scrollback as plain lines, without the blank ones at the end. */
  private lines(term: Terminal): string[] {
    const buf = term.screen.buffer.active;
    const lines: string[] = [];
    for (let i = 0; i < buf.length; i++) lines.push(buf.getLine(i)?.translateToString(true) ?? '');
    while (lines.length && !lines.at(-1)!.trim()) lines.pop();
    return lines;
  }

  private save(id: string, term: Terminal): void {
    if (!term.dirty || isIncognito(id) || claudeChatOf(id)) return;
    term.dirty = false;
    const lines = this.lines(term);
    // A restored shell nobody typed in keeps the old save as it was (no extra divider each restart).
    const unused = term.restored.length > 0 && onlyPrompts(lines);
    const text = unused ? term.restored.slice(0, -1) : [...term.restored, ...lines].slice(-SAVED_LINES);
    const { log, meta } = this.files(id);
    try {
      writeFileSync(log, text.join('\n'));
      writeFileSync(meta, JSON.stringify({ cwd: this.folder(term, lines), at: unused ? term.restoredAt : Date.now() } satisfies Saved));
    } catch {
      // Try again next round.
    }
  }

  /** The shell's folder: from its last prompt on Windows, from /proc on Linux (exact, whatever the prompt looks like). */
  private folder(term: Terminal, lines: string[]): string | undefined {
    if (IS_WINDOWS) return promptFolder(lines);
    if (term.exited) return undefined;
    try {
      return readlinkSync(`/proc/${term.pty.pid}/cwd`);
    } catch {
      return undefined;
    }
  }

  saveAll(): void {
    for (const [id, term] of this.terms) this.save(id, term);
  }

  /** The user closed the terminal (or its chat): end it and forget its saved text. */
  close(id: string): void {
    if (!TerminalManager.validId(id)) return;
    const term = this.terms.get(id);
    this.terms.delete(id);
    if (term) this.kill(term);
    const { log, meta } = this.files(id);
    rmSync(log, { force: true });
    rmSync(meta, { force: true });
  }

  /** Forgets every saved terminal `keep` says no to (chats closed while Harv was off). */
  prune(keep: (id: string) => boolean): void {
    let names: string[];
    try {
      names = readdirSync(this.dir);
    } catch {
      return;
    }
    const ids = new Set(names.map((f) => f.replace(/\.(log|json)$/, '')).filter(TerminalManager.validId));
    for (const id of ids) if (!keep(id)) this.close(id);
  }

  private kill(term: Terminal): void {
    term.screen.dispose();
    if (term.exited) return;
    try {
      term.pty.kill();
    } catch {
      // Already gone.
    }
  }

  /** Server shutdown: save everything (so it comes back), then end the shells. */
  closeAll(): void {
    clearInterval(this.timer);
    this.saveAll();
    for (const term of this.terms.values()) this.kill(term);
    this.terms.clear();
  }
}
