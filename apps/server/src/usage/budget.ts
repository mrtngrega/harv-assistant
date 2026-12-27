import type { PlanMeter, PlanUsage } from '@harv/shared';
import type { CostGuide } from '../store/routes.ts';

/**
 * Near the end of the 5-hour session Harv keeps its models (quality first) but says when a task
 * won't fit, and stops cleanly at SESSION_STOP_AT to wait for the reset (the user's rule, 2026-11-10;
 * 90% until 2026-12-01, then "fully stop at 97–98": work right up to 97, stopped by 98).
 */
export const SESSION_WARN_AT = 75;
export const SESSION_STOP_AT = 97;

const clock = (ms: number) => new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const state = (m: PlanMeter) => `${Math.round(m.percent)}% used${m.resetsAt ? `, resets at ${clock(m.resetsAt)}` : ''}`;

/** The note in front of a turn: nothing below SESSION_WARN_AT. */
export function sessionNote(m: PlanMeter | undefined): string {
  if (!m || m.percent < SESSION_WARN_AT || m.percent >= 100) return '';
  if (m.percent >= SESSION_STOP_AT)
    return `[Plan: the 5-hour session is nearly used up (${state(m)}). A quick answer or a small step is fine. Don't start bigger work (many steps, a build, a long review): say plainly it won't fit before the limit and suggest waiting for the reset, then continuing. If the user says go anyway, do it. Same models and effort as always: quality stays first.]\n\n`;
  return `[Plan: the 5-hour session is at ${state(m)}. If this task looks big (many steps, a long build or review), say in one line up front that it may not fit before the limit, and that you'll stop cleanly at ${SESSION_STOP_AT}% so it can continue after the reset; then go on unless the user says to wait. Small tasks: don't mention it. Never end a reply or stop work for the plan before ${SESSION_STOP_AT}%, however dear the steps feel: work on in small finished steps, and a note tells you when ${SESSION_STOP_AT}% is reached. Same models and effort as always.]\n\n`;
}

/** Marks where a running reply hears the real number and that there's still room (2026-12-05: it stopped at 82, 88 and 91). */
export const ROOM_MARKS = [85, 90, 94] as const;

/** The highest room mark the meter has passed below SESSION_STOP_AT, or null. */
export function roomMark(m: PlanMeter | undefined): number | null {
  if (!m || m.percent >= SESSION_STOP_AT) return null;
  return [...ROOM_MARKS].reverse().find((mark) => m.percent >= mark) ?? null;
}

/** The note between tool calls at a room mark: the real number, and keep going to SESSION_STOP_AT. */
export function roomNote(m: PlanMeter | undefined): string {
  if (roomMark(m) === null) return '';
  return `[Plan: the session is at ${state(m!)}. There is still room up to ${SESSION_STOP_AT}%: keep working in small finished steps and don't end the reply for the plan; you'll get a note at ${SESSION_STOP_AT}%.]`;
}

/** The note between tool calls once the session reaches SESSION_STOP_AT: finish the step, stop cleanly. */
export function stopNote(m: PlanMeter | undefined): string {
  if (!m || m.percent < SESSION_STOP_AT) return '';
  return `[Plan: the 5-hour session just reached ${state(m)}. Stop cleanly now: finish only the step you're on (leave no file half-edited; in a project, commit the work so far if it's sound), start nothing new, then tell the user where you stopped, what's left, and that you'll continue after the reset when they say so.]`;
}

const when = (ms: number) =>
  new Date(ms).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
function inTime(ms: number): string {
  const min = Math.max(0, Math.round(ms / 60000));
  const d = Math.floor(min / 1440);
  const h = Math.floor((min % 1440) / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${min % 60}m` : `${min}m`;
}

const pct = (x: number) => (x < 1 ? `${x.toFixed(1)}%` : `${Math.round(x)}%`);

/** A part of a job Harv is asked to estimate. */
export interface JobPart {
  what: string;
  kind: 'small' | 'piece' | 'live';
  count?: number;
}

/**
 * Steps per part, from the real jobs in the log (8-22 Dec 2026, mostly one app project on Opus medium): requests with
 * three pieces took 75 and 69 steps, two small fixes 8 and 11, a round at the car 9-42 with a middle of ~22, the
 * start of a session and its bye ~15 together. Harv's own count of steps swung between 65 and 100 for one job.
 */
const PART_STEPS: Record<JobPart['kind'], number> = { small: 10, piece: 24, live: 22 };
const WRAP_STEPS = 15;

/** A job's estimate: its parts' steps × what a step costs on that model, as a range. */
export function jobEstimate(g: CostGuide, parts: JobPart[], model = 'opus·medium'): string {
  const n = (p: JobPart) => Math.max(1, Math.round(p.count ?? 1));
  const steps = parts.reduce((sum, p) => sum + PART_STEPS[p.kind] * n(p), WRAP_STEPS);
  const cost = g.perStep.find((s) => s.pick === model) ?? g.perStep.find((s) => s.pick.startsWith(`${model.split('·')[0]}·`));
  if (!cost || g.sessionPerUsd === undefined)
    return `Estimate: about ${steps} steps. Not enough logged on ${model} yet to turn that into % of the session: say so.`;
  const mid = steps * cost.usd * g.sessionPerUsd;
  const row = (p: JobPart) => `${p.what}${n(p) > 1 ? ` ×${n(p)}` : ''} ${PART_STEPS[p.kind] * n(p)}`;
  return [
    `Estimate for this job in a fresh chat on ${cost.pick}: about ${Math.round(mid)}% of the session, range ${Math.round(mid * 0.75)}–${Math.round(mid * 1.35)}%.`,
    `Steps: ${parts.map(row).join(', ')}, start and wrap-up ${WRAP_STEPS} = ${steps}.`,
    ...(mid * 1.35 > SESSION_STOP_AT ? ['The top of the range is more than one session: say so and offer to split it.'] : []),
    'Give the user this range as it is; change it only for a reason you can name (a job in your notes with nearly the same parts, a long chat instead of a fresh one), and say that reason.',
  ].join('\n');
}

/**
 * How to estimate a task's plan usage from what replies cost here (the user's report note, 2026-11-25:
 * "guess the token/plan usage of a task or plan accurately").
 */
export function costGuideText(g: CostGuide): string {
  if (!g.perReply.length) return 'Cost guide: not enough replies logged yet to estimate costs (it fills in as Harv works).';
  const top = g.perReply.slice(0, 6);
  const reply = (r: CostGuide['perReply'][number]) =>
    g.sessionPerUsd !== undefined
      ? `${r.pick} ≈ ${pct(r.median * g.sessionPerUsd)} of the session (dear ones up to ${pct(r.p90 * g.sessionPerUsd)}; ${r.replies} replies)`
      : `${r.pick} ≈ $${r.median.toFixed(2)} (dear ones up to $${r.p90.toFixed(2)}; ${r.replies} replies)`;
  const tenSteps = (s: CostGuide['perStep'][number]) =>
    `${s.pick} ≈ ${g.sessionPerUsd !== undefined ? `${pct(10 * s.usd * g.sessionPerUsd)} of the session` : `$${(10 * s.usd).toFixed(2)}`}`;
  const rate =
    g.sessionPerUsd !== undefined
      ? `1% of the 5-hour session ≈ $${(1 / g.sessionPerUsd).toFixed(2)} of notional cost${g.weeklyPerUsd ? `, 1% of the week ≈ $${(1 / g.weeklyPerUsd).toFixed(2)}` : ''} (from ${g.windows} measured stretches).`
      : 'Not enough meter readings yet to turn dollars into %: give the estimate in replies and say the % is a rough guess.';
  return [
    'Cost guide, measured on the last two weeks of replies against the meter (an estimate; other use of the plan, like Claude Code sessions, adds to the meter too):',
    `- ${rate}`,
    ...(g.weight
      ? [
          `- Anthropic counts usage at ${pct(g.weight.weight * 100)} of its normal weight until ${when(g.weight.until)}; the numbers here include that. After it the same work costs ${(1 / g.weight.weight).toFixed(0)}x as much of the plan: draw no rules of thumb from readings now.`,
        ]
      : []),
    ...(g.perStep.length
      ? [`- Ten steps of work (a step = one round of tool calls): ${g.perStep.slice(0, 6).map(tenSteps).join('; ')}.`]
      : []),
    `- One reply, typical: ${top.map(reply).join('; ')}. Fine for a question; a job is many steps in one reply, so its reply costs far more.`,
    'To estimate a job: call plan_usage with its parts (`job`): it works out the range from what such parts really took here. After big work, read the meter again and say what it really took.',
  ].join('\n');
}

/** The plan_usage tool's answer: every meter with its reset time, the pause and the queue, and the cost guide. */
export function usageText(
  u: PlanUsage,
  now = Date.now(),
  guide?: CostGuide,
  notes = '',
  job?: { parts: JobPart[]; model?: string },
): string {
  if (!u.meters.length) return 'No plan usage reading yet (the meter reads /usage shortly after start). Try again in a minute.';
  const rows = u.meters.map(
    (m) =>
      `- ${m.label}: ${Math.round(m.percent)}% used${m.resetsAt ? `, resets ${when(m.resetsAt)} (in ${inTime(m.resetsAt - now)})` : ''}`,
  );
  const age = u.fetchedAt ? ` (read ${inTime(now - u.fetchedAt)} ago)` : '';
  const extra = [
    u.pausedUntil ? `Paused at a limit until ${when(u.pausedUntil)}.` : '',
    u.queued ? `${u.queued} message(s) queued for after the reset.` : '',
    `Extra usage is ${u.extraUsageOn ? 'ON' : 'off'}.`,
  ].filter(Boolean);
  return [
    `Claude plan usage${age}, times in this computer's local time:`,
    ...rows,
    ...extra,
    ...(guide && job?.parts.length ? ['', jobEstimate(guide, job.parts, job.model)] : []),
    ...(guide ? ['', costGuideText(guide)] : []),
    ...(notes ? ['', 'Your own rules of thumb from jobs done here (your note claude-plan):', notes] : []),
  ].join('\n');
}

/** The session meter's window, so each note is given once per tab per window. */
export const windowOf = (m: PlanMeter) => String(m.resetsAt ?? 'unknown');
