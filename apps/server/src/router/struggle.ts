/**
 * Notices when a reply is going badly, so AUTO can step up mid-reply (docs/PLAN.md §5, "quality
 * nets"; built 2026-10-29, the user's pick: quality over saving usage). Signals, in one reply:
 * - the same tests, build or script failing a third time (a test runner's "3 failed", a traceback, a type
 *   error); edits in between don't reset it, a clean run of it does;
 * - three failed tool calls in a row (a command that errors, an edit that can't apply);
 * - Harv saying it isn't sure or that its fix didn't work, after failing twice.
 * A tool call that works clears the row. Searches that find nothing (grep's exit code 1) aren't failures.
 */
import { SAY_FIRST_TAG } from '../safety/sayFirst.ts';

/** Test runners, builds and scripts saying something broke. */
const BROKE =
  /\b[1-9]\d* (failed|failing|errors?)\b|\bTests?:?\s+[1-9]\d* failed|^# fail [1-9]|^\s*(FAIL|FAILED)\b|AssertionError|Traceback \(most recent call last\)|\berror (TS|CS)\d+|BUILD FAILED|npm ERR!|\bpanicked at\b|error\[E\d+\]|SyntaxError:|ReferenceError:|TypeError:/m;

/**
 * Commands whose "error" only means they found nothing (or that two things differ), and readers: a log
 * or a commit list that mentions failures isn't a failing build (the full review, S20).
 */
const SEARCH =
  /^\s*(grep|egrep|fgrep|rg|ag|findstr|select-string|sls|find|where|which|get-command|gcm|test-path|test|\[|diff|cmp|git\s+(diff|grep|log|show|blame)|pgrep|tasklist|cat|type|head|tail|less|more|get-content|gc|journalctl|curl|wget|sqlite3)\b/i;

/** Harv saying it's stuck. Only counts right after a failure (plain caution isn't struggling). */
const STUCK =
  /\b(i'?m not sure (why|what|how)|i am not sure (why|what|how)|not certain (why|what)|i can'?t (figure out|tell why|see why)|unclear why|(still|keeps?) (fail(s|ing)?|broken|erroring)|(that|this) didn'?t (work|fix it|help)|doesn'?t seem to (work|help))\b/i;

/**
 * How many failures make a step up (the user, 2026-12-13: "step up on the third failure"; one failing
 * test run that the next edit fixed stepped opus·medium up to high in the car radio chat).
 */
const STEP_AT = 3;

export class StruggleWatch {
  private commands = new Map<string, string>();
  private fails = 0;
  /** Runs of the same test, build or script that broke; edits in between don't reset it, a clean run does. */
  private broken = 0;
  private brokenWhat = '';
  private lastFailed = false;
  private lastBad = false;

  /** The reply's last tool result was a failure (an error, failing tests): the task doesn't work yet. */
  get troubled(): boolean {
    return this.lastBad;
  }

  /** A new reply starts: nothing counts yet. */
  reset(): void {
    this.commands.clear();
    this.fails = 0;
    this.broken = 0;
    this.brokenWhat = '';
    this.lastFailed = false;
    this.lastBad = false;
  }

  /** Harv called a tool (`command` for shell tools). */
  toolUse(id: string, command?: string): void {
    if (command) this.commands.set(id, command);
  }

  /** A tool's result. Returns why to step up, or null. */
  toolResult(id: string, isError: boolean, output: string): string | null {
    // Sent back by the gate to say first what Harv will do: not a failure.
    if (output.includes(SAY_FIRST_TAG)) return null;
    const command = this.commands.get(id);
    this.commands.delete(id);
    const broke = BROKE.test(output.slice(-20_000));
    const search = !!command && SEARCH.test(command);
    this.lastBad = (broke && !!command && !search) || (isError && !search);
    if (broke && command && !search) {
      this.lastFailed = true;
      if (what(command) !== this.brokenWhat) {
        this.brokenWhat = what(command);
        this.broken = 0;
      }
      this.broken += 1;
      return this.broken >= STEP_AT ? this.step(`${this.brokenWhat} failed ${this.broken} times`) : null;
    }
    if (!isError || search) {
      if (command && !search && what(command) === this.brokenWhat) this.broken = 0;
      this.fails = 0;
      this.lastFailed = false;
      return null;
    }
    this.fails += 1;
    this.lastFailed = true;
    if (this.fails >= STEP_AT) return this.step(`${this.fails} tool calls failed in a row`);
    return null;
  }

  /** Something Harv wrote mid-reply. Returns why to step up, or null. */
  said(text: string): string | null {
    // Saying it's stuck counts once it has failed twice: one failure and a "that didn't work" is a normal step.
    if (!this.lastFailed || Math.max(this.fails, this.broken) < STEP_AT - 1 || !STUCK.test(text)) return null;
    return this.step('it got stuck after failing twice');
  }

  private step(why: string): string {
    this.fails = 0;
    this.broken = 0;
    this.brokenWhat = '';
    this.lastFailed = false;
    return why;
  }
}

/** "the tests" for a test command, else the command's first word. */
function what(command: string): string {
  if (/\b(test|vitest|jest|pytest|mocha|cargo test|go test|dotnet test)\b/i.test(command)) return 'the tests';
  if (/\b(build|tsc|cargo build|make|gradle|mvn|javac)\b/i.test(command)) return 'the build';
  return `\`${command.trim().split(/\s+/)[0]}\``;
}
