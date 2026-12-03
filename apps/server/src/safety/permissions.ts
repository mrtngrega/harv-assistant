import { hostname } from 'node:os';
import { permissionPlace, type Permission, type PermissionKind } from '@harv/shared';
import { isMyComputer } from './myComputers.ts';
import { isInside, loadSettings } from './paths.ts';

/**
 * The user's own word lifts held steps (the user, 2026-12-01: "when I tell him he has full access to
 * something or I approve something in a message he doesn't have to ask me again; Harv should be able
 * to edit the rules on my command"). A grant lasts the whole chat; with "always" it becomes a lasting
 * rule in Settings › Safety. What the user means is Harv's to understand, never a list of words (the user, 2026-12-03:
 * "just when I tell him he understands, don't base it on keywords"; "allways" had been refused as not
 * "always"). The three hard stops are never held, so nothing here can lift them.
 */

/** This computer's name, as a rule names it. */
export const THIS_COMPUTER = hostname().toLowerCase();

/** This computer's name as the user sees it (Settings › This computer), else the hostname. */
export const deviceLabel = () => loadSettings().deviceName.trim() || hostname();

/**
 * Is this rule for this computer? By hostname or by the name the user gave it: a notebook takes its
 * hostname from the network it's on ("guest-wifi.lan"), so the hostname alone lost its rules on another one.
 */
const isHere = (p: Permission) => p.where === THIS_COMPUTER || (!!p.label && p.label === deviceLabel());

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
  /** The chat's project name, when it has one. */
  project?: string;
  paths: string[];
}

/** Does this rule lift this kind of step here? */
export function covers(p: Permission, kind: PermissionKind, place: Place): boolean {
  if (!p.kinds.includes('all') && !p.kinds.includes(kind)) return false;
  if (p.where === 'everywhere') return true;
  // A project: what its own chats do, on the user's computers.
  if (p.where.startsWith('project:'))
    return place.project?.toLowerCase() === p.where.slice('project:'.length) && (!place.remote || isMyComputer(place.remote));
  // A folder: every file the step touches is inside it (a step on another computer never is).
  if (/^([a-z]:[\\/]|[\\/])/i.test(p.where))
    return !place.remote && place.paths.length > 0 && place.paths.every((f) => isInside(f, p.where));
  if (!place.remote) return isHere(p);
  return isMyComputer(place.remote, [p.where]);
}

/** Lower case, one space, no quotes or punctuation at the ends: how the user's words are compared. */
export const plainWords = (s: string) =>
  s
    .toLowerCase()
    .replace(/[‘’“”"'`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[\s.,;:!?-]+|[\s.,;:!?-]+$/g, '');

export const sameKinds = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((k) => b.includes(k));

/** A plain line naming what a rule lifts and where, for the chat and Settings. */
export function describePermission(p: Pick<Permission, 'kinds' | 'where' | 'label'>, labels: Record<string, string>): string {
  const what = p.kinds.includes('all') ? 'everything that asks (not the hard stops)' : p.kinds.map((k) => labels[k] ?? k).join(', ');
  return `${what}, ${permissionPlace(p)}`;
}
