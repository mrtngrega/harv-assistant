import { describe, expect, it } from 'vitest';
import { StruggleWatch } from './struggle.ts';

describe('noticing a reply going badly', () => {
  // The user, 2026-12-13: "step up on the third failure".
  it("the same tests failing a third time step up; edits in between don't reset it", () => {
    const w = new StruggleWatch();
    const red = ' Test Files  1 failed | 35 passed\n      Tests  2 failed | 600 passed';
    w.toolUse('1', 'npm test');
    expect(w.toolResult('1', true, red)).toBeNull();
    w.toolUse('2', 'node fix.js');
    expect(w.toolResult('2', false, 'ok')).toBeNull();
    w.toolUse('3', 'npm test');
    expect(w.toolResult('3', true, red)).toBeNull();
    w.toolUse('4', 'npm test');
    expect(w.toolResult('4', true, red)).toBe('the tests failed 3 times');
  });

  it('one failing test run that the next edit fixes never steps up (the car radio chat, 9 Dec)', () => {
    const w = new StruggleWatch();
    w.toolUse('1', 'launcher/test/run.sh > /tmp/t.txt 2>&1; echo "tests exit $?"');
    expect(w.toolResult('1', false, 'tests exit 1\nKeyMapTest.java:12: error: cannot find symbol\n1 error')).toBeNull();
    w.toolUse('2', 'launcher/test/run.sh > /tmp/t.txt 2>&1; echo "tests exit $?"');
    expect(w.toolResult('2', false, 'tests exit 0')).toBeNull();
    for (const id of ['3', '4']) {
      w.toolUse(id, 'launcher/test/run.sh');
      expect(w.toolResult(id, true, '1 error')).toBeNull();
    }
  });

  it('Node\'s own test runner failing counts; "0 failed" doesn\'t', () => {
    const w = new StruggleWatch();
    w.toolUse('1', 'node --test t.mjs');
    expect(w.toolResult('1', false, '# tests 1\n# pass 1\n# fail 0\n 0 failed')).toBeNull();
    for (const id of ['2', '3']) {
      w.toolUse(id, 'node --test t.mjs');
      expect(w.toolResult(id, true, '# tests 1\n# pass 0\n# fail 1')).toBeNull();
    }
    w.toolUse('4', 'node --test t.mjs');
    expect(w.toolResult('4', true, '# tests 1\n# pass 0\n# fail 1')).toBe('the tests failed 3 times');
  });

  // The full review, S20: reading a log or the history that mentions failures is no failing build.
  it.each([
    ['tail -n 50 ~/.harv/logs/harv.log', 'TypeError: x is undefined\n3 errors logged'],
    ['Get-Content build.log', 'Tests: 2 failed'],
    ['git log --oneline', 'abc123 fix: 3 failed uploads retried'],
  ])('reading %s is not a failure', (command, output) => {
    const w = new StruggleWatch();
    w.toolUse('1', command);
    expect(w.toolResult('1', false, output)).toBeNull();
  });

  it('a build error a third time steps up', () => {
    const w = new StruggleWatch();
    const error = "src/a.ts(3,1): error TS2304: Cannot find name 'x'.";
    for (const id of ['1', '2']) {
      w.toolUse(id, 'npx tsc --noEmit');
      expect(w.toolResult(id, true, error)).toBeNull();
    }
    w.toolUse('3', 'npx tsc --noEmit');
    expect(w.toolResult('3', true, error)).toBe('the build failed 3 times');
  });

  it('a different broken command starts its own count', () => {
    const w = new StruggleWatch();
    w.toolUse('1', 'npm test');
    w.toolResult('1', true, 'Tests: 2 failed');
    w.toolUse('2', 'npm test');
    w.toolResult('2', true, 'Tests: 2 failed');
    w.toolUse('3', 'python x.py');
    expect(w.toolResult('3', true, 'Traceback (most recent call last):')).toBeNull();
  });

  it('three failed calls in a row step up; a success in between resets', () => {
    const w = new StruggleWatch();
    w.toolUse('1', 'node run.js');
    expect(w.toolResult('1', true, 'Exit code 1')).toBeNull();
    expect(w.toolResult('2', true, 'Exit code 1')).toBeNull();
    w.toolUse('3', 'node fix.js');
    expect(w.toolResult('3', false, 'ok')).toBeNull();
    w.toolUse('4', 'node run.js');
    expect(w.toolResult('4', true, 'Exit code 1')).toBeNull();
    expect(w.toolResult('5', true, 'Exit code 1')).toBeNull();
    expect(w.toolResult('6', true, 'String to replace not found in file.')).toBe('3 tool calls failed in a row');
  });

  it('a search that finds nothing is not a failure', () => {
    const w = new StruggleWatch();
    for (const [id, cmd] of [
      ['1', 'grep -r foo src'],
      ['2', 'rg bar'],
      ['3', 'Select-String -Path x -Pattern y'],
    ]) {
      w.toolUse(id!, cmd);
      expect(w.toolResult(id!, true, 'Exit code 1')).toBeNull();
    }
  });

  it('a search printing a word like "failed" is not a failure either', () => {
    const w = new StruggleWatch();
    w.toolUse('1', 'grep -rn "3 failed" logs');
    expect(w.toolResult('1', false, 'logs/a.log:12: 3 failed')).toBeNull();
  });

  it('saying it is stuck counts only right after failing twice', () => {
    const w = new StruggleWatch();
    const stuck = "That didn't work. I'm not sure why the port is still taken.";
    expect(w.said("I'm not sure why this happens, let me look.")).toBeNull();
    w.toolUse('1', 'node run.js');
    w.toolResult('1', true, 'Exit code 1');
    expect(w.said(stuck)).toBeNull();
    w.toolUse('2', 'node run.js');
    w.toolResult('2', true, 'Exit code 1');
    expect(w.said(stuck)).toBe('it got stuck after failing twice');
  });

  it('a new reply starts from zero', () => {
    const w = new StruggleWatch();
    w.toolResult('1', true, 'x');
    w.reset();
    expect(w.toolResult('2', true, 'x')).toBeNull();
  });
});
