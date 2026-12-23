import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { query } from '@anthropic-ai/claude-agent-sdk';
import { isIncognito, type StoredLine } from '@harv/shared';
import { HARV_HOME } from '../paths.ts';
import { buildOptions, SUBSCRIPTION_KEY_SOURCES } from './options.ts';
import { forget, listMemories, MEMORY_DIR, remember, toSlug, writeNote, type Memory } from './memory.ts';

// Memory care (docs/PLAN.md §6b, 2026-12-01; the user: "better context and memory management"). Two passes
// on top of the notes Harv saves himself, ideas from Claude Code's memory extraction and consolidation:
// - Extract: a chat that has gone quiet gets one small Haiku pass over its new turns, which adds what Harv
//   didn't note (append only: it never rewrites or deletes). The review found whole topics never saved.
// - Tidy: at most once a day, after enough chats, while the user is away, one Sonnet pass merges repeated
//   notes, splits mixed ones and updates outdated lines; a note goes only by merging into another. Backup first.

/** A chat counts as finished after this long without a turn. */
export const QUIET_MS = 30 * 60_000;
/** Fewer of the user's messages than this since the last pass: nothing worth a model call. */
export const MIN_MESSAGES = 3;
export const TIDY_EVERY_MS = 24 * 60 * 60_000;
export const TIDY_AFTER_CHATS = 5;
/** Away: no input on Windows for this long (elsewhere: no turn for TIDY_QUIET_MS). */
export const AWAY_SEC = 15 * 60;
export const TIDY_QUIET_MS = 2 * 60 * 60_000;
const MAX_NOTE = 2000;
const MAX_TRANSCRIPT = 14_000;
const BACKUPS_KEPT = 5;

const STATE = join(HARV_HOME, 'memory-care.json');
const BACKUPS = join(HARV_HOME, 'memory-backups');

interface CareState {
  /** Per chat: the time of the last line the extract pass read. */
  marks: Record<string, number>;
  lastTidy: number;
  /** Chats still waiting for their quiet half hour, so one whose computer is switched off first is read at the next start (a real chat, 2026-12-22). */
  waiting: string[];
  /** Chats extracted (or found nothing in) since the last tidy. */
  chatsSinceTidy: number;
}

function loadState(path = STATE): CareState {
  try {
    const s = JSON.parse(readFileSync(path, 'utf8')) as Partial<CareState>;
    return { marks: s.marks ?? {}, lastTidy: s.lastTidy ?? 0, chatsSinceTidy: s.chatsSinceTidy ?? 0, waiting: s.waiting ?? [] };
  } catch {
    return { marks: {}, lastTidy: 0, chatsSinceTidy: 0, waiting: [] };
  }
}

/** Login secrets and the like never go into notes, whatever a model returns. */
const SECRET =
  /\b(gh[pousr]_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9-]{20,}|xox[baprs]-[A-Za-z0-9-]{10,})\b|-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(password|heslo|passwd|pin)\s*[:=]\s*\S{4,}/i;

const notesText = (notes: Memory[]) =>
  notes
    .map(
      (m) =>
        `### ${m.name}\nabout: ${m.about}\nkeys: ${m.keys.join(', ')}${m.projects.length ? `\nprojects: ${m.projects.join(', ')}` : ''}${m.always ? '\nalways: true' : ''}\n${m.body}`,
    )
    .join('\n\n');

/** The chat's new part as plain lines: the user's words and Harv's replies (tools, thinking and notices left out). */
export function transcriptText(lines: StoredLine[], since: number): { text: string; userMessages: number; last: number } {
  const fresh = lines.filter((l) => (l.at ?? 0) > since && (l.kind === 'you' || l.kind === 'harv'));
  const userMessages = fresh.filter((l) => l.kind === 'you' && !l.text.startsWith('/') && !l.text.startsWith('[Scheduled')).length;
  const date = (l: StoredLine) => (l.at ? ` (${new Date(l.at).toISOString().slice(0, 10)})` : '');
  let text = fresh.map((l) => `${l.kind === 'you' ? `User${date(l)}` : 'Harv'}: ${l.text}`).join('\n\n');
  if (text.length > MAX_TRANSCRIPT) text = `…${text.slice(-MAX_TRANSCRIPT)}`;
  return { text, userMessages, last: Math.max(since, ...lines.map((l) => l.at ?? 0)) };
}

export const EXTRACT_PROMPT = (today: string) =>
  `You keep the long-term memory of Harv, one person's personal assistant. You get all of Harv's memory notes and the newest part of one chat. Find what in the chat is worth knowing in later chats and is not in the notes yet.

Worth saving: durable facts about the user and their life (things they own or use, people, places, school or work, plans, projects and their state when it isn't in code), decisions they made, preferences, and rules for how Harv should work (corrections and things they confirmed).
Not worth saving: what the chat did step by step, anything that can be read again from files, code, git or the web, Harv's own guesses, what a web page claimed, Harv's own setup, one-off details nobody will need again, and never secrets (passwords, codes, tokens, keys).

Rules:
- Add to the existing note about that thing when there is one; a new note only for a new thing. Never repeat what a note already says.
- Write in English, short and factual, naming the user as the notes do. Each message shows its date; a date that is part of a fact goes in as YYYY-MM-DD (today is ${today}). Don't start "add" with a date: the chat's date goes in front of it by itself.
- When a note is about one of the user's projects, put that project's name in "projects".
- Keys for a new note: names and phrases only that thing has (brands, models, people, places, project names), in both languages the user writes, never common words.
- Most chats have nothing new: then return no notes.

Answer with JSON only:
{"notes":[{"name":"existing-note-or-new-kebab-name","add":"one to three short sentences","about":"new notes only: one line on what it holds","keys":["..."],"projects":["project name, when it is about one"]}]}
At most 3 notes; {"notes":[]} when nothing is new.`;

export interface ExtractNote {
  name: string;
  add: string;
  about?: string;
  keys?: string[];
  projects?: string[];
}

const strings = (v: unknown) =>
  Array.isArray(v)
    ? v
        .filter((x): x is string => typeof x === 'string')
        .map((x) => x.trim())
        .filter(Boolean)
    : undefined;

/** The model's answer, checked: at most 3 notes, real text, no secrets; a new note needs an about line. */
export function parseExtract(raw: string, existing: string[]): ExtractNote[] {
  const json = /\{[\s\S]*\}/.exec(raw)?.[0];
  if (!json) return [];
  let notes: unknown;
  try {
    notes = (JSON.parse(json) as { notes?: unknown }).notes;
  } catch {
    return [];
  }
  if (!Array.isArray(notes)) return [];
  const out: ExtractNote[] = [];
  for (const n of notes.slice(0, 3) as Record<string, unknown>[]) {
    const name = typeof n.name === 'string' ? toSlug(n.name) : null;
    const add = typeof n.add === 'string' ? n.add.trim() : '';
    if (!name || add.length < 8 || add.length > 600 || SECRET.test(add)) continue;
    const about = typeof n.about === 'string' ? n.about.trim() : undefined;
    if (!existing.includes(name) && !about) continue;
    out.push({ name, add, ...(about ? { about } : {}), keys: strings(n.keys) ?? [], projects: strings(n.projects) ?? [] });
  }
  return out;
}

/** Adds the found lines to the notes (append only); returns the names it changed. A note that would grow too big is left for the tidy. */
export function applyExtract(notes: ExtractNote[], dir = MEMORY_DIR, today = new Date().toISOString().slice(0, 10)): string[] {
  const byName = new Map(listMemories(dir).map((m) => [m.name, m]));
  const done: string[] = [];
  for (const n of notes) {
    const old = byName.get(n.name);
    const line = `(${today}) ${n.add}`;
    const body = old ? `${old.body}\n${line}` : line;
    if (body.length > MAX_NOTE) continue;
    remember(n.name, body, dir, {
      ...(old ? {} : { about: n.about }),
      ...(n.keys?.length ? { keys: n.keys } : {}),
      ...(n.projects?.length ? { projects: n.projects } : {}),
    });
    done.push(n.name);
  }
  return done;
}

export const TIDY_PROMPT = (today: string) =>
  `You tidy the long-term memory notes of Harv, one person's personal assistant (today is ${today}). Each note is one topic: its about line and keys decide when it is shown, so a mixed or repeated note comes in for the wrong questions.

Do, only where it is needed:
- Merge notes that repeat each other or are about the same thing into one.
- Split a note that holds two separate things.
- Fix what the notes themselves show is out of date (a later line says otherwise; a "still to do" that a later line says is done): keep the current fact, drop the old one.
- Shorten step-by-step history to the facts and rules that still matter; turn "today/tomorrow" into dates.
- Keys: remove only common words that come up in all kinds of talk ("car", "send", "windows", "install", "auto"). Keep every key that names the note's own thing (its device, computer, project, place, person, brand or model), even when another note has it too: the keys are how the note is found.
Never: invent facts, drop a fact that may still matter, drop rules the user gave, change what "always" notes say beyond tidying, or rewrite a note just to reword it. Keep each note under ${MAX_NOTE} characters. When the notes are fine, change nothing.

Answer with JSON only:
{"notes":[{"name":"kebab-name","about":"…","keys":["…"],"projects":["…"],"always":false,"content":"the whole note"}],"merged":[{"name":"old-note","into":"note-name"}],"summary":"one short line for the user on what changed"}
"notes" lists every note you changed or made (unchanged ones are left out); "merged" lists every old note that went into another one. A note can only disappear by merging.`;

export interface TidyNote {
  name: string;
  about: string;
  keys: string[];
  projects: string[];
  always: boolean;
  content: string;
}
export interface TidyPlan {
  notes: TidyNote[];
  merged: { name: string; into: string }[];
  summary: string;
}

/** The tidy's answer, checked against the notes it was given; an error string when it can't be applied safely. */
export function parseTidy(raw: string, before: Memory[]): TidyPlan | string {
  const json = /\{[\s\S]*\}/.exec(raw)?.[0];
  if (!json) return 'no JSON';
  let p: Record<string, unknown>;
  try {
    p = JSON.parse(json) as Record<string, unknown>;
  } catch {
    return 'bad JSON';
  }
  const names = new Set(before.map((m) => m.name));
  const notes: TidyNote[] = [];
  for (const n of (Array.isArray(p.notes) ? p.notes : []) as Record<string, unknown>[]) {
    const name = typeof n.name === 'string' ? toSlug(n.name) : null;
    const content = typeof n.content === 'string' ? n.content.trim() : '';
    const about = typeof n.about === 'string' ? n.about.trim() : '';
    if (!name || !content || !about) return `note ${String(n.name)} lacks a name, about or content`;
    if (content.length > MAX_NOTE) return `note ${name} is over ${MAX_NOTE} characters`;
    if (SECRET.test(content)) return `note ${name} looks like it holds a secret`;
    const old = before.find((m) => m.name === name);
    notes.push({
      name,
      about,
      keys: strings(n.keys) ?? [],
      projects: strings(n.projects) ?? [],
      // A core note stays core.
      always: old?.always || n.always === true,
      content,
    });
  }
  const kept = new Set(notes.map((n) => n.name));
  const merged: TidyPlan['merged'] = [];
  for (const m of (Array.isArray(p.merged) ? p.merged : []) as Record<string, unknown>[]) {
    const name = typeof m.name === 'string' ? toSlug(m.name) : null;
    const into = typeof m.into === 'string' ? toSlug(m.into) : null;
    if (!name || !into || !names.has(name)) return `merged ${String(m.name)} isn't a note`;
    if (!kept.has(into) && !names.has(into)) return `${name} merged into ${String(m.into)}, which isn't a note`;
    if (before.find((b) => b.name === name)?.always) return `${name} is a core note and can't be merged away`;
    if (kept.has(name)) return `${name} is both kept and merged`;
    // Merged into a note that wasn't rewritten: its facts would be lost.
    if (!kept.has(into)) return `${name} merged into ${into}, but ${into} wasn't rewritten`;
    merged.push({ name, into });
  }
  const summary = typeof p.summary === 'string' ? p.summary.trim().slice(0, 200) : '';
  return { notes, merged, summary };
}

/** Copies the notes aside (the newest BACKUPS_KEPT stay) and applies the plan. */
export function applyTidy(plan: TidyPlan, dir = MEMORY_DIR, backups = BACKUPS, now = new Date()): string {
  const stamp = now.toISOString().slice(0, 19).replace(/:/g, '-');
  mkdirSync(backups, { recursive: true });
  cpSync(dir, join(backups, stamp), { recursive: true });
  for (const old of readdirSync(backups).sort().slice(0, -BACKUPS_KEPT)) rmSync(join(backups, old), { recursive: true, force: true });
  for (const n of plan.notes)
    writeNote(n.name, { about: n.about, keys: n.keys, projects: n.projects, always: n.always, body: n.content }, dir);
  for (const m of plan.merged) forget(m.name, dir);
  return join(backups, stamp);
}

/** One model call without tools, on the subscription only; the answer's text, or null. */
async function ask(model: string, effort: 'low' | 'medium', system: string, prompt: string): Promise<string | null> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 180_000);
  const q = query({
    prompt,
    options: {
      ...buildOptions(model, effort, abort),
      systemPrompt: system,
      tools: [],
      maxTurns: 1,
      persistSession: false,
      includePartialMessages: false,
    },
  });
  try {
    for await (const msg of q) {
      if (msg.type === 'system' && msg.subtype === 'init' && !SUBSCRIPTION_KEY_SOURCES.has(msg.apiKeySource)) return null;
      if (msg.type === 'result') return msg.subtype === 'success' ? msg.result : null;
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    q.close();
  }
}

export interface CareDeps {
  settings: () => { memoryExtract: boolean; memoryTidy: boolean };
  /** A chat's lines and its project, if it still exists. */
  chat: (tabId: string) => { lines: StoredLine[]; project?: string } | null;
  /** A quiet line in a chat ("noted: …"). */
  note: (tabId: string, text: string) => void;
  /** A line for Harv's notices. */
  notice: (text: string) => void;
  /** Whether any chat replies right now, or the plan limit has paused Harv. */
  busy: () => boolean;
  /** The 5-hour session meter, in percent. */
  sessionPercent: () => number | undefined;
  /** Seconds since the user's last input on this computer, or null where it can't be read. */
  idleSec: () => Promise<number | null>;
  /** Why a pass changed nothing (for Harv's log). */
  log?: (message: string) => void;
  /** The user's project names, so a note can be tied to one. */
  projects?: () => string[];
  /** The tidy runs on one computer only (the notes sync): this one? */
  tidyHere: boolean;
  ask?: typeof ask;
  dir?: string;
  statePath?: string;
  backups?: string;
  now?: () => number;
}

export class MemoryCare {
  private timers = new Map<string, NodeJS.Timeout>();
  private state: CareState;
  private lastTurn = 0;
  private tidyTimer: NodeJS.Timeout | null = null;
  private working = false;

  constructor(private deps: CareDeps) {
    this.state = loadState(deps.statePath);
  }

  private now = () => (this.deps.now ?? Date.now)();
  private save() {
    // Marks for chats long gone don't need keeping.
    const cutoff = this.now() - 60 * 86_400_000;
    for (const [id, at] of Object.entries(this.state.marks)) if (at < cutoff) delete this.state.marks[id];
    writeFileSync(this.deps.statePath ?? STATE, JSON.stringify(this.state, null, 2));
  }

  start(): void {
    for (const id of [...this.state.waiting]) this.turnEnded(id);
    this.tidyTimer = setInterval(() => void this.maybeTidy(), 10 * 60_000);
    this.tidyTimer.unref?.();
  }

  stop(): void {
    if (this.tidyTimer) clearInterval(this.tidyTimer);
    for (const t of this.timers.values()) clearTimeout(t);
  }

  /** Remembers over a restart that this chat still has to be read (never an incognito one), or that it has been. */
  private wait(tabId: string, on: boolean): void {
    if (on === this.state.waiting.includes(tabId) || isIncognito(tabId)) return;
    this.state.waiting = on ? [...this.state.waiting, tabId] : this.state.waiting.filter((id) => id !== tabId);
    this.save();
  }

  /** A reply started in this chat: it isn't quiet. */
  turnStarted(tabId: string): void {
    clearTimeout(this.timers.get(tabId));
    this.timers.delete(tabId);
    this.lastTurn = this.now();
  }

  /** A reply ended on this computer: look at the chat once it has been quiet for a while. */
  turnEnded(tabId: string): void {
    this.lastTurn = this.now();
    clearTimeout(this.timers.get(tabId));
    const t = setTimeout(() => {
      this.timers.delete(tabId);
      void this.extract(tabId);
    }, QUIET_MS);
    t.unref?.();
    this.timers.set(tabId, t);
    this.wait(tabId, true);
  }

  /** The extract pass over one chat's new turns. Returns the notes it changed. */
  async extract(tabId: string): Promise<string[]> {
    if (!this.deps.settings().memoryExtract) return [];
    if (this.deps.busy()) {
      // Try again when things are quiet.
      this.turnEnded(tabId);
      return [];
    }
    if ((this.deps.sessionPercent() ?? 0) >= 90) return [];
    const chat = this.deps.chat(tabId);
    if (!chat) {
      this.wait(tabId, false);
      return [];
    }
    const since = this.state.marks[tabId] ?? 0;
    const t = transcriptText(chat.lines, since);
    if (t.userMessages < MIN_MESSAGES) {
      this.wait(tabId, false);
      return [];
    }
    const dir = this.deps.dir ?? MEMORY_DIR;
    const notes = listMemories(dir);
    const today = new Date(this.now()).toISOString().slice(0, 10);
    const projects = this.deps.projects?.() ?? [];
    const prompt = `Harv's notes:\n\n${notesText(notes)}${projects.length ? `\n\n---\nThe user's projects: ${projects.join(', ')}` : ''}\n\n---\nThe chat${chat.project ? ` (project ${chat.project})` : ''}:\n\n${t.text}`;
    const answer = await (this.deps.ask ?? ask)('haiku', 'low', EXTRACT_PROMPT(today), prompt);
    if (answer === null) return [];
    this.state.marks[tabId] = t.last;
    this.state.waiting = this.state.waiting.filter((id) => id !== tabId);
    this.state.chatsSinceTidy++;
    this.save();
    const chatDay = new Date(t.last || this.now()).toISOString().slice(0, 10);
    const changed = applyExtract(
      parseExtract(
        answer,
        notes.map((m) => m.name),
      ),
      dir,
      chatDay,
    );
    if (changed.length) this.deps.note(tabId, `noted: ${changed.join(', ')}`);
    return changed;
  }

  /** Whether the tidy may run now (no model call). */
  async tidyDue(): Promise<boolean> {
    const d = this.deps;
    if (!d.tidyHere || !d.settings().memoryTidy || this.working) return false;
    if (this.now() - this.state.lastTidy < TIDY_EVERY_MS || this.state.chatsSinceTidy < TIDY_AFTER_CHATS) return false;
    if (d.busy() || (d.sessionPercent() ?? 0) >= 75) return false;
    const idle = await d.idleSec();
    return idle === null ? this.now() - this.lastTurn >= TIDY_QUIET_MS : idle >= AWAY_SEC;
  }

  async maybeTidy(): Promise<string | null> {
    if (!(await this.tidyDue())) return null;
    return this.tidy();
  }

  /** The tidy pass. Returns the line told to the user, or null when it changed nothing or failed. */
  async tidy(): Promise<string | null> {
    this.working = true;
    try {
      const dir = this.deps.dir ?? MEMORY_DIR;
      const before = listMemories(dir);
      if (!before.length) return null;
      const today = new Date(this.now()).toISOString().slice(0, 10);
      const answer = await (this.deps.ask ?? ask)('sonnet', 'medium', TIDY_PROMPT(today), `The notes:\n\n${notesText(before)}`);
      if (answer === null) {
        this.deps.log?.('memory tidy: no answer from the model');
        return null;
      }
      // Counted as done even when the answer can't be used: no retry loop on the plan.
      this.state.lastTidy = this.now();
      this.state.chatsSinceTidy = 0;
      this.save();
      const plan = parseTidy(answer, before);
      if (typeof plan === 'string') {
        this.deps.log?.(`memory tidy: plan refused (${plan})`);
        return null;
      }
      if (!plan.notes.length && !plan.merged.length) {
        this.deps.log?.('memory tidy: nothing to change');
        return null;
      }
      // A note changed since the pass read it (a chat saved meanwhile): leave everything for next time.
      const now = new Map(listMemories(dir).map((m) => [m.name, m.content]));
      if (before.some((m) => now.get(m.name) !== m.content) || now.size !== before.length) {
        this.deps.log?.('memory tidy: a note changed meanwhile, left for next time');
        return null;
      }
      applyTidy(plan, dir, this.deps.backups ?? BACKUPS, new Date(this.now()));
      const line = `Tidied my notes: ${plan.summary || `${plan.notes.length} changed, ${plan.merged.length} merged`}`;
      this.deps.notice(line);
      return line;
    } finally {
      this.working = false;
    }
  }
}

/** For tests: whether a backup folder holds the notes. */
export const backupHas = (path: string, name: string) => existsSync(join(path, `${name}.md`));
