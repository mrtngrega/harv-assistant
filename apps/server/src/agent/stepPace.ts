/**
 * Persona rule 11 ("fewer, fuller steps") as a check, not only a note. Every step re-reads the whole chat,
 * and the rule alone changed nothing in real Opus chats: 1.10 tool calls per step before it (2026-12-16),
 * 1.08–1.22 after it (17–18 Dec, long project chats). So a run of single small steps gets a short note
 * between tool calls.
 */

/** Looking and running commands: steps that can go together. A click, an edit or a helper has its own order and ends the run (edit, test, edit…). */
const JOINABLE = new Set(['Bash', 'PowerShell', 'Read', 'Grep', 'Glob']);

/** Single steps in a row before the first note, and between the ones after it. */
export const PACE_FIRST = 5;
export const PACE_AGAIN = 10;

export class StepPace {
  private message = '';
  private calls = 0;
  private joinable = true;
  /** Finished single steps in a row. */
  private run = 0;
  private toldAt = 0;

  /** A tool call of the assistant message `id` (calls side by side share it). */
  tool(id: string, name: string): void {
    if (id !== this.message) {
      this.close();
      this.message = id;
      this.calls = 0;
      this.joinable = true;
    }
    this.calls += 1;
    if (!JOINABLE.has(name)) this.joinable = false;
  }

  private close(): void {
    if (!this.message) return;
    if (this.calls > 1 || !this.joinable) {
      this.run = 0;
      this.toldAt = 0;
    } else this.run += 1;
  }

  /** The note for after this tool call, or ''. */
  note(): string {
    if (this.calls !== 1 || !this.joinable) return '';
    const run = this.run + 1;
    if (run < (this.toldAt ? this.toldAt + PACE_AGAIN : PACE_FIRST)) return '';
    this.toldAt = run;
    return `[Pace: your last ${run} steps made one call each, and every step reads this whole chat again. Before the next one, list what you still need to know or do, and send everything that doesn't wait for another result together: several calls in one message, or several commands in one. An edit goes with its build and test. Skip no check for this, and don't mention this note.]`;
  }
}
