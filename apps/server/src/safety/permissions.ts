import { hostname } from 'node:os';
import { permissionPlace, type Permission, type PermissionKind } from '@harv/shared';
import { isInside } from './paths.ts';
import { isMyComputer } from './myComputers.ts';

/**
 * The user's own word lifts held steps (the user, 2026-12-01: "when I tell him he has full access to
 * something or I approve something in a message he doesn't have to ask me again; Harv should be able
 * to edit the rules on my command"). A grant lasts the whole chat; with "always" it becomes a lasting
 * rule in Settings › Safety. The three hard stops are never held, so nothing here can lift them.
 */

/** This computer's name, as a rule names it. */
export const THIS_COMPUTER = hostname().toLowerCase();

/** Which kind of held step a gate reason is (every ask reason in classify.ts and coverage.ts has one). */
const KINDS: [RegExp, PermissionKind][] = [
  [/stops running programs/i, 'kill'],
  [/uninstalls software/i, 'uninstall'],
  [/driver/i, 'driver'],
  [/registry/i, 'registry'],
  [/system setting, a service, startup or power|starts at login/i, 'system'],
  [/runs as administrator/i, 'admin'],
  [/firewall|antivirus/i, 'firewall'],
  [/opens this computer to the network/i, 'network'],
  [/git server/i, 'gitServer'],
  [/another author/i, 'author'],
  [/Windows folder|system's own folders|program/i, 'systemFolders'],
  [/read-only list/i, 'readOnly'],
  [/Harv's own data/i, 'harvData'],
  [/session history/i, 'sessions'],
  [/formats or wipes|deletes everything on/i, 'disk'],
  [/back(ed)? up|nothing backs them up/i, 'noBackup'],
  [/hides|can't check|unreadable|built at runtime/i, 'hiddenCode'],
];

/** The kind of a held step: its reason, or the sending / desktop check that held it. */
export function askKind(why: string, from: 'ask' | 'sending' | 'desktop' = 'ask'): PermissionKind | null {
  if (from === 'sending') return 'sending';
  if (from === 'desktop') return 'desktop';
  return KINDS.find(([re]) => re.test(why))?.[1] ?? null;
}

/** Where a held step happens: the computer it runs on and the files it touches. */
export interface Place {
  /** `user@host` when it runs on another computer, else undefined (this one). */
  remote?: string;
  paths: string[];
}

/** Does this rule lift this kind of step here? */
export function covers(p: Permission, kind: PermissionKind, place: Place): boolean {
  if (!p.kinds.includes('all') && !p.kinds.includes(kind)) return false;
  if (p.where === 'everywhere') return true;
  // A folder: every file the step touches is inside it (a step on another computer never is).
  if (/^([a-z]:[\\/]|[\\/])/i.test(p.where))
    return !place.remote && place.paths.length > 0 && place.paths.every((f) => isInside(f, p.where));
  if (!place.remote) return p.where === THIS_COMPUTER;
  return isMyComputer(place.remote, [p.where]);
}

/** Words the user says when a rule is meant for good, not just this chat (English and Slovak). */
export const LASTING =
  /\b(always|from now on|for good|permanent(ly)?|every time|forever|in (the )?future|any ?time|vždy|vzdy|odteraz|odteraz|natrvalo|navždy|navzdy|stále|stale|zakaždým|zakazdym|nabudúce|nabuduce)\b/i;

/** Lower case, one space, no quotes or punctuation at the ends: how the user's words are compared. */
export const plainWords = (s: string) =>
  s
    .toLowerCase()
    .replace(/[‘’“”"'`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[\s.,;:!?-]+|[\s.,;:!?-]+$/g, '');

/**
 * A message that gives access (English and Slovak): the gate puts a note in front of the turn so Harv
 * records it with `allow` at once (2026-12-01: told "full access to this PC", Sonnet didn't, from the prompt alone).
 */
export const GIVES_ACCESS =
  /\b(full|total|complete|admin) (access|control|rights|permission)|\bdon'?t (need to )?ask( me)?\b|\bno need to ask\b|\bwithout asking\b|\byou (can|may) do (anything|everything|whatever)|\bdo (all|everything|whatever) (of it|you need|it takes)|\b(plný|plny|úplný|uplny) (prístup|pristup|kontrol)|\bnepýtaj|\bnepytaj|\bbez (pýtania|pytania|opýtania|opytania)|\bnemusíš sa (pýtať|pytat)|\bnemusis sa pytat|\b(you have|you've got|with|got) (my )?(approval|permission|ok|okay|go-ahead|blessing)\b|\b(i )?approve (it all|everything|all|all of (it|that|them))\b|\bapproved\b|\bgo ahead (with|and do) (all|everything)|\bmáš (môj |moj )?(súhlas|suhlas|povolenie|schválenie|schvalenie)|\bschvaľujem|\bschvalujem|\bsúhlasím so všetkým|\bsuhlasim so vsetkym/i;

/**
 * Whether a message gives access: a sentence with those words that isn't a question ("do you need my
 * approval?" asks, "you have my approval" gives; the user, 2026-12-01: approval in a message counts).
 */
export function givesAccess(text: string): boolean {
  const sentences = text.match(/[^.!?\n]+[.!?\n]*/g) ?? [];
  return sentences.some((s) => GIVES_ACCESS.test(s) && !/\?\s*$/.test(s.trim()));
}

export const sameKinds = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((k) => b.includes(k));

/** A plain line naming what a rule lifts and where, for the chat and Settings. */
export function describePermission(p: Pick<Permission, 'kinds' | 'where' | 'label'>, labels: Record<string, string>): string {
  const what = p.kinds.includes('all') ? 'everything that asks (not the hard stops)' : p.kinds.map((k) => labels[k] ?? k).join(', ');
  return `${what}, ${permissionPlace(p)}`;
}
