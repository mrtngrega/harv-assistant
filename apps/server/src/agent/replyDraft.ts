/**
 * The answer waits until it is final (the user, 2026-12-19: "Harv should first verify everything and finish what he
 * needs, then give me a reply"). Claude Code's Stop hook can send a written answer back to check more (sourceCheck.ts),
 * and the first one flashed by before the real one. So a text with no step after it yet is held: shown once a step
 * follows (it was said on the way) or the turn ends, and dropped when it is sent back.
 *
 * A model may answer the send-back with "the answer stands" instead of writing it again, and the user would see only
 * that line (the live check of 2026-12-22). Then the answer it points at is the one that shows.
 */

/** Said instead of the answer itself (English and Slovak). */
const STANDS = /(answer|reply|numbers?|rest|it) (still )?(stands?|holds?)|as (i )?(said|wrote|written|above)|(odpoveď|to) (stále )?platí/i;
/** Shorter than this share of the sent-back answer isn't that answer written again. */
const SHORT = 0.6;

export class ReplyDraft {
  private held = '';
  private back = '';
  private worked = false;
  /** The answer that went back, and whether a step (a look-up) followed it. */
  private original = '';
  private lookedUp = false;

  newTurn(): void {
    this.held = '';
    this.back = '';
    this.worked = false;
    this.original = '';
  }

  /** Text may show as it is written: only in a turn with no steps so far, where an answer is hardly ever sent back. */
  get live(): boolean {
    return !this.worked;
  }

  /** A step starts: returns the text held before it, to show now. */
  step(): string {
    this.worked = true;
    this.lookedUp = true;
    const text = this.held;
    this.held = '';
    return text;
  }

  /** Holds a finished text; returns the one held before it, to show now. */
  hold(text: string): string {
    if (this.back && text.trim() === this.back) {
      // The send-back overtook the text itself.
      this.back = '';
      return '';
    }
    const before = this.held;
    this.held = text;
    return before;
  }

  /** The turn ended: the held text is the answer. */
  release(): string {
    const text = this.held;
    const first = this.original;
    this.held = '';
    this.original = '';
    const instead = text.trim().length < first.length * SHORT && (!this.lookedUp || STANDS.test(text));
    return text && instead ? first : text;
  }

  /** The answer goes back for checking: forget it. True when it was on screen already (written live). */
  sentBack(answer: string): boolean {
    const shown = this.live;
    if (this.held.trim() === answer.trim()) this.held = '';
    else this.back = answer.trim();
    this.worked = true;
    // A second send-back of a mere "it stands" keeps the answer it points at.
    if (answer.trim().length >= this.original.length * SHORT) this.original = answer.trim();
    this.lookedUp = false;
    return shown;
  }
}
