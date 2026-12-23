/**
 * A scheduled check in a session of its own (the 2026-12-13 chat review: 16 checks every 5 min in the
 * iPhone photos chat each re-read its ~420k tokens, about 5% of a session in an evening). It runs as
 * runAlone (aloneRun.ts): the chat's tools and safety gate, but only the task and its last results.
 */

/** The prompt of one run: the task, what it said the last times (to compare), and that nobody is there. */
export function ownSessionPrompt(message: string, earlier: string[]): string {
  const before = earlier.length
    ? `\n\nWhat this check said the last ${earlier.length === 1 ? 'time' : `${earlier.length} times`}, oldest first (compare with these):\n${earlier.map((t) => `- ${t.replace(/\s+/g, ' ').slice(0, 600)}`).join('\n')}`
    : '';
  return `[A scheduled check, run in a short session of its own: you don't see the chat it belongs to, only this task. Nobody is at the keyboard. Your answer is posted in that chat as it is: keep it to what the task asks for. When the task says to stay quiet (nothing changed, it worked) and that is the case, answer with the one word QUIET.]${before}\n\n${message}`;
}

/** The run has nothing to say (its prompt asks for the one word QUIET then). */
export const saysQuiet = (text: string): boolean => /^\W*quiet\W*$/i.test(text);

/** The answers earlier runs of the same scheduled task gave in this chat (each run's last reply line). */
export function earlierAnswers(lines: { kind: string; text: string }[], runLine: (text: string) => boolean, keep = 3): string[] {
  const found: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i]!.kind !== 'you' || !runLine(lines[i]!.text)) continue;
    const next = lines.findIndex((l, j) => j > i && l.kind === 'you');
    const answer = lines.slice(i + 1, next < 0 ? undefined : next).findLast((l) => l.kind === 'harv');
    if (answer) found.push(answer.text);
  }
  return found.slice(-keep);
}
