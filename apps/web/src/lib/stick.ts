/**
 * Does the chat log keep following the newest output after this scroll event?
 *
 * By direction, not only by distance: a touchpad scrolls a few pixels per event, and a reply's next
 * words used to snap the log back to the bottom before the user got 40 px up, so they couldn't scroll
 * up at all (the user's report, 2026-11-27, the notebook). Any move up the user made lets go; reaching
 * the bottom again follows again. A move up nobody made (the content shrank) doesn't let go.
 */
export function followsAfterScroll(s: {
  /** scrollTop now, and at the last scroll event. */
  top: number;
  lastTop: number;
  /** Pixels between the view's bottom and the content's end. */
  fromBottom: number;
  /** The user touched the log (wheel, touch, keys, the scrollbar) in the last moment. */
  byUser: boolean;
}): boolean {
  if (s.byUser && s.top < s.lastTop - 0.5) return false;
  return s.fromBottom < NEAR_BOTTOM;
}

/** Closer than this to the end counts as at the bottom. */
export const NEAR_BOTTOM = 40;

/** How long after the user's input a scroll event counts as theirs (smooth scrolling runs ~100–300 ms). */
export const USER_SCROLL_MS = 600;
