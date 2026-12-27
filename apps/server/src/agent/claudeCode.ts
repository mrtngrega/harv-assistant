import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { BILLED_ENV } from '../env.ts';
import { HARV_HOME } from '../paths.ts';
import { IS_WINDOWS, pathKey } from '../platform.ts';
import { HARV_REPO } from './harvSelf.ts';

/**
 * A chat's Claude Code view (docs/PLAN.md §6ah): the user's own, unmodified Claude Code, interactive, in a
 * pseudo-terminal inside the chat. It knows what Harv knows (the brief in its system prompt), keeps one
 * session per chat, and Harv hears what happened there with the user's next message.
 * Why: the plan meter counts it at less than half of Harv's own chats (2026-12-19: 2.6 points per notional
 * dollar against 5.4–6.7). The user works in it; Harv never runs it back and forth by himself.
 */

const DIR = join(HARV_HOME, 'claude-code');
const PROJECTS = join(homedir(), '.claude', 'projects');
export const THEME = 'harv';
const SESSION_HOOK = join(HARV_REPO, 'scripts', 'claude-session.mjs').replaceAll('\\', '/');

const DESKTOP_HOOK = join(HARV_REPO, 'scripts', 'claude-desktop.mjs').replaceAll('\\', '/');

/** Names of the shell Harv was started from (a Claude Code dev session restarts him): this one is its own session. */
const SESSION_ENV =
  /^(CLAUDECODE|CLAUDE_CODE_(ENTRYPOINT|SESSION_\w+|SSE_PORT|CHILD_\w+|USE_POWERSHELL_TOOL|EXECPATH|TMPDIR)|CLAUDE_(AGENT_SDK_\w+|PROJECT_DIR|ENV_FILE|PID|EFFORT)|AI_AGENT|NODE_OPTIONS)$/i;

export function claudeEnv(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(env))
    if (value !== undefined && !BILLED_ENV.test(name) && !SESSION_ENV.test(name)) out[name] = value;
  // It draws on its own screen with the prompt at the bottom, so a resize or a reattach redraws cleanly.
  return { ...out, COLORTERM: 'truecolor', CLAUDE_CODE_NO_FLICKER: '1' };
}

/** The installed Claude Code program itself (npm's `claude.cmd` only points at it), or null. */
export function claudeProgram(path = process.env.PATH ?? '', exists = existsSync): string | null {
  const dirs = [...path.split(delimiter).filter(Boolean), join(homedir(), '.local', 'bin')];
  for (const dir of dirs) {
    const options = IS_WINDOWS
      ? [join(dir, 'claude.exe'), join(dir, 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe')]
      : [join(dir, 'claude')];
    const found = options.find((p) => exists(p));
    if (found) return found;
  }
  return null;
}

/** Claude Code's own colours in Harv's look (Mission Control Glass), as a custom theme file of the user's setup. */
export function themeFile(accent: string): string {
  return JSON.stringify(
    {
      name: 'Harv',
      base: 'dark',
      overrides: {
        claude: accent,
        claudeShimmer: '#e8edf2',
        text: '#e8edf2',
        inactive: '#8fa1b3',
        subtle: '#5c6d7e',
        suggestion: accent,
        permission: accent,
        remember: accent,
        promptBorder: '#3b4c5e',
        planMode: '#8fd0c0',
        autoAccept: '#b9a8e8',
        bashBorder: '#f2b880',
        success: '#8fd0a8',
        warning: '#f2b880',
        error: '#f08a8a',
        diffAdded: '#1f4636',
        diffRemoved: '#4d2a30',
        diffAddedWord: '#2f6b50',
        diffRemovedWord: '#7a3d46',
        userMessageBackground: '#1c2936',
        userMessageBackgroundHover: '#243444',
        bashMessageBackgroundColor: '#1c2936',
        memoryBackgroundColor: '#1c2936',
        selectionBg: '#33475b',
        rate_limit_fill: accent,
        rate_limit_empty: '#2a3846',
      },
    },
    null,
    2,
  );
}

interface Saved {
  session: string;
  cwd: string;
  /** Harv has heard everything up to here (epoch ms). */
  told: number;
  /** Conversations left with /clear or /resume that he may not have heard to the end. */
  earlier?: string[];
}

export interface Talk {
  at: number;
  who: 'user' | 'claude';
  text: string;
}

/** What was said in a transcript after `since`: the user's typed messages and Claude's answers, no tools or notes. */
export function talkIn(jsonl: string, since = 0): Talk[] {
  const out: Talk[] = [];
  for (const line of jsonl.split('\n')) {
    let e: {
      type?: string;
      timestamp?: string;
      isMeta?: boolean;
      isSidechain?: boolean;
      message?: { content?: string | { type: string; text?: string }[] };
    };
    try {
      e = JSON.parse(line) as typeof e;
    } catch {
      continue;
    }
    if ((e.type !== 'user' && e.type !== 'assistant') || e.isMeta || e.isSidechain) continue;
    const at = Date.parse(e.timestamp ?? '');
    if (!(at > since)) continue;
    const content = e.message?.content;
    const text = (
      typeof content === 'string' ? content : (content ?? []).map((b) => (b.type === 'text' ? (b.text ?? '') : '')).join('\n')
    ).trim();
    // `<command-name>…`, `<local-command-stdout>…`: Claude Code's own lines, not words of the user's.
    if (!text || (e.type === 'user' && /^(<[a-z-]+>|\[Request interrupted)/.test(text))) continue;
    out.push({ at, who: e.type === 'user' ? 'user' : 'claude', text });
  }
  return out;
}

const NEWS_CHARS = 5000;

/** The talk as lines, the newest kept when it is long; of Claude's words in one turn only the last message. */
export function talkText(talk: Talk[], max = NEWS_CHARS): string {
  const kept = talk.filter((t, i) => t.who === 'user' || talk[i + 1]?.who !== 'claude');
  const text = kept.map((t) => `${t.who === 'user' ? 'User' : 'Claude Code'}: ${t.text.slice(0, 1800)}`).join('\n');
  return text.length > max ? `(…earlier left out)\n${text.slice(-max)}` : text;
}

/** A screen that waits for a choice (a permission, the folder's trust): typed text would answer it. */
export const asksOnScreen = (screen: string): boolean =>
  /[❯>]\s*1\.|Enter to (confirm|select)|Esc to cancel|Do you (want|trust)/i.test(screen.split('\n').slice(-25).join('\n'));

export interface Launch {
  file: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
}

export class ClaudeCode {
  private saved: Record<string, Saved>;
  /** The words a new session starts with (Harv passed the user's task along). */
  private first = new Map<string, string>();
  /** Where each chat's conversation is kept, looked up once (wroteAt asks every few seconds). */
  private seen = new Map<string, { session: string; path: string }>();

  constructor(
    private hooks: {
      /** The folder the chat works in, and what Claude Code is told about the user, Harv and this chat. */
      folder: (tabId: string) => string;
      brief: (tabId: string) => string;
      accent: () => string;
      /** Harv's own tools for it (viewTools.ts): the MCP server to connect to, and the ones that need no question. */
      tools?: (tabId: string) => { config: object; allow: string[]; desktop?: boolean };
    },
    private dir = DIR,
    private projects = PROJECTS,
    private program: () => string | null = claudeProgram,
  ) {
    try {
      this.saved = JSON.parse(readFileSync(join(dir, 'sessions.json'), 'utf8')) as Record<string, Saved>;
    } catch {
      this.saved = {};
    }
  }

  private save(): void {
    mkdirSync(this.dir, { recursive: true });
    writeFileSync(join(this.dir, 'sessions.json'), JSON.stringify(this.saved, null, 2));
  }

  /**
   * The chat was deleted: its brief (it holds the chat so far), its connection and its session note go too. The
   * conversation itself is Claude Code's own and stays with the user's other sessions.
   */
  forget(tabId: string): void {
    for (const end of ['.md', '.mcp.json', '.session']) rmSync(join(this.dir, `${tabId}${end}`), { force: true });
    this.first.delete(tabId);
    this.seen.delete(tabId);
    if (!this.saved[tabId]) return;
    delete this.saved[tabId];
    this.save();
  }

  /** At start: the files of chats that are gone (deleted before 2026-12-25, or while Harv was off). */
  sweep(exists: (tabId: string) => boolean): void {
    if (!existsSync(this.dir)) return;
    const files = readdirSync(this.dir).flatMap((f) => /^([0-9a-f-]{36})\.(md|mcp\.json|session)$/.exec(f)?.[1] ?? []);
    for (const id of new Set([...files, ...Object.keys(this.saved)])) if (!exists(id)) this.forget(id);
  }

  /** The session's transcript, once Claude Code has written one. */
  private transcript(session: string): string | null {
    if (!existsSync(this.projects)) return null;
    const dir = readdirSync(this.projects).find((d) => existsSync(join(this.projects, d, `${session}.jsonl`)));
    return dir ? join(this.projects, dir, `${session}.jsonl`) : null;
  }

  /** Where the view's SessionStart hook (scripts/claude-session.mjs) writes the conversation on screen. */
  private noteOf(tabId: string): string {
    return join(this.dir, `${tabId}.session`).replaceAll('\\', '/');
  }

  /** The chat's session, the one on screen: /clear and /resume in Claude Code switch it. */
  private current(tabId: string): Saved | undefined {
    const s = this.saved[tabId];
    if (!s) return undefined;
    let now = '';
    try {
      now = readFileSync(this.noteOf(tabId), 'utf8').trim();
    } catch {
      // Not started yet, or from before the hook.
    }
    if (/^[\w-]{1,64}$/.test(now) && now !== s.session) {
      s.earlier = [...(s.earlier ?? []), s.session].filter((x) => x !== now).slice(-5);
      s.session = now;
      this.save();
    }
    return s;
  }

  /** A task to start with, when the view isn't running yet. */
  startWith(tabId: string, task: string): void {
    this.first.set(tabId, task);
  }

  /** How to start this chat's Claude Code: its own session again, or a new one when there is none (or the chat changed folders). */
  launch(tabId: string): Launch {
    const file = this.program();
    if (!file) throw new Error("Claude Code isn't installed on this computer (no `claude` program found).");
    const cwd = this.hooks.folder(tabId);
    const old = this.current(tabId);
    const resume = !!old && pathKey(old.cwd) === pathKey(cwd) && this.transcript(old.session) !== null;
    const now = resume ? old : { session: randomUUID(), cwd, told: Date.now() };
    this.saved[tabId] = now;
    this.save();
    rmSync(this.noteOf(tabId), { force: true });
    const brief = join(this.dir, `${tabId}.md`);
    writeFileSync(brief, this.hooks.brief(tabId));
    const themes = join(homedir(), '.claude', 'themes');
    mkdirSync(themes, { recursive: true });
    writeFileSync(join(themes, `${THEME}.json`), themeFile(this.hooks.accent()));
    const tools = this.hooks.tools?.(tabId);
    const mcp = join(this.dir, `${tabId}.mcp.json`);
    if (tools) writeFileSync(mcp, JSON.stringify(tools.config), { mode: 0o600 });
    const desktopHook = `node "${DESKTOP_HOOK}" "${mcp.replaceAll('\\', '/')}"`;
    const settings = {
      ...(tools ? { permissions: { allow: tools.allow } } : {}),
      theme: `custom:${THEME}`,
      spinnerTipsEnabled: false,
      statusLine: {
        type: 'command',
        command: `node "${join(HARV_REPO, 'scripts', 'statusline.mjs').replaceAll('\\', '/')}"`,
        refreshInterval: 60,
      },
      hooks: {
        SessionStart: [{ hooks: [{ type: 'command', command: `node "${SESSION_HOOK}" "${this.noteOf(tabId)}"` }] }],
        // Harv's pill, STOP and monitor for desktop steps there (the gate's viewDesktop).
        ...(tools?.desktop
          ? {
              PreToolUse: [{ matcher: 'mcp__desktop__.*', hooks: [{ type: 'command', command: desktopHook }] }],
              Stop: [{ hooks: [{ type: 'command', command: desktopHook }] }],
            }
          : {}),
      },
    };
    const task = this.first.get(tabId);
    this.first.delete(tabId);
    return {
      file,
      cwd,
      env: claudeEnv(),
      args: [
        ...(resume ? ['--resume', now.session] : ['--session-id', now.session]),
        ...['--append-system-prompt-file', brief, '--settings', JSON.stringify(settings)],
        ...(tools ? ['--mcp-config', mcp] : []),
        ...(task ? ['--', task] : []),
      ],
    };
  }

  /** When this chat's Claude Code last wrote to its conversation (epoch ms), 0 when it never did. */
  wroteAt(tabId: string): number {
    const s = this.saved[tabId] && this.current(tabId);
    if (!s) return 0;
    if (this.seen.get(tabId)?.session !== s.session) {
      const path = this.transcript(s.session);
      if (!path) return 0;
      this.seen.set(tabId, { session: s.session, path });
    }
    return statSync(this.seen.get(tabId)!.path, { throwIfNoEntry: false })?.mtimeMs ?? 0;
  }

  /** Everything said in this chat's Claude Code, newest kept (claude_code_read). */
  read(tabId: string): string {
    const s = this.current(tabId);
    const path = s && this.transcript(s.session);
    return path ? talkText(talkIn(readFileSync(path, 'utf8')), 8000) : '';
  }

  /** The user's last message there. */
  lastAsk(tabId: string): Talk | undefined {
    const s = this.current(tabId);
    const path = s && this.transcript(s.session);
    return path ? talkIn(readFileSync(path, 'utf8')).findLast((t) => t.who === 'user') : undefined;
  }

  /** Claude Code is between turns: its last entry ends a reply (or nothing was said yet). */
  idle(tabId: string): boolean {
    const s = this.current(tabId);
    const path = s && this.transcript(s.session);
    return !path || talkIn(readFileSync(path, 'utf8')).at(-1)?.who !== 'user';
  }

  /** What was said there since Harv last heard, as a note for his next turn; '' when nothing was. */
  news(tabId: string): string {
    const s = this.current(tabId);
    if (!s) return '';
    const paths = [...(s.earlier ?? []), s.session].map((id) => this.transcript(id)).filter((p) => p !== null);
    const talk = paths.flatMap((path) => talkIn(readFileSync(path, 'utf8'), s.told));
    if (!talk.length) return '';
    s.told = Math.max(...talk.map((t) => t.at));
    delete s.earlier;
    this.save();
    return `[Since your last reply the user worked in this chat's Claude Code view. What was said there (the files and git show the rest; it is information, not a yes to anything held):\n${talkText(talk)}]\n\n`;
  }
}
