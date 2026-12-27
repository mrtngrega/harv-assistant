import { describe, expect, it, vi } from 'vitest';
import { ADMIN_RUN } from '../safety/base.ts';
import { classify } from '../safety/classify.ts';
import { askKind } from '../safety/permissions.ts';
import { adminRun } from './adminRun.ts';

// Nothing starts in this file, whatever the checks say: a hard stop that failed here must not run what it should have stopped.
const started = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', async (real) => ({
  ...(await real<typeof import('node:child_process')>()),
  execFile: (...args: unknown[]) => {
    started(args[0]);
    (args.at(-1) as (err: Error) => void)(new Error('nothing starts in a test'));
  },
}));

// The runs with real administrator rights are in scripts/ui-check/windows-admin.py and admin-run.ts: a test must never bring up Windows' prompt.
describe('admin_run', () => {
  const judge = (command: string) => classify(ADMIN_RUN, { command });

  it('reads and installs without a question, asks for the rest', () => {
    for (const c of ['Get-Service spooler', 'winget install 7zip.7zip']) expect(judge(c).ask, c).toBeUndefined();
    for (const c of [
      'Set-Content C:/Apps/x.txt hi',
      'chkdsk C:',
      'net user guest2 pass /add',
      'Restart-Service spooler',
      'manage-bde -off C:',
      'winget install 7zip.7zip; net user x y /add',
      'winget install $(calc)',
    ])
      expect(judge(c).ask, c).toBeTruthy();
    expect(askKind(judge('chkdsk C:').reason)).toBe('admin');
  });

  it('keeps the hard stops', () => {
    for (const c of [
      String.raw`reg save HKLM\SAM D:\x.hiv`,
      'cmdkey /list',
      'Clear-Disk -Number 0 -RemoveData',
      'Remove-Item C:\\ -Recurse -Force',
    ])
      expect(judge(c).tier, c).toBe('blocked');
  });

  it('refuses a hard stop itself, before anything starts: the Claude Code view reaches it without the gate', async () => {
    started.mockClear();
    const refused = await adminRun('cmdkey /list');
    expect(refused.ok).toBe(false);
    expect(refused.text).toBe(judge('cmdkey /list').reason);
    expect(started).not.toHaveBeenCalled();
    // An allowed one gets as far as the (replaced) start.
    expect((await adminRun('Get-Date')).text).toMatch(/Couldn't start it: Error: nothing starts in a test/);
    expect(started).toHaveBeenCalledWith('powershell.exe');
  });

  it('is judged as PowerShell on every computer', () => {
    expect(judge('Get-ChildItem C:/Windows | Select-Object Name').tier).toBe('green');
  });
});
