import { describe, expect, it } from 'vitest';
import { endedByShutdown } from './session.ts';

// 2026-12-13 chat review: two chats showed a red "Claude session ended" when the PC shut down at 22:32.
describe('a session ended by the computer shutting down is no error', () => {
  it('knows the shutdown exits', () => {
    expect(endedByShutdown('Claude Code process exited with code 3221225786')).toBe(true);
    expect(endedByShutdown('Claude Code process terminated by signal SIGTERM')).toBe(true);
    expect(endedByShutdown('Claude Code process exited with code 143')).toBe(true);
  });

  it('still shows real crashes', () => {
    expect(endedByShutdown('Claude Code process exited with code 1')).toBe(false);
    expect(endedByShutdown('Claude Code process exited with code 3221225477')).toBe(false);
    expect(endedByShutdown('Claude Code process terminated by signal SIGKILL')).toBe(false);
  });
});
