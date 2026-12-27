import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { ADMIN_RUN } from '../safety/base.ts';
import { classify } from '../safety/classify.ts';

// Harv's admin_run tool (the user, 2026-12-27: "give harv access to admin rights"): one PowerShell command with
// administrator rights, its output back in the chat. Windows only, behind Settings › Administrator rights. Nothing
// stays running: each call gets its own elevated PowerShell that ends with the command. Windows' own admin prompt is
// left alone; on a PC set to ask, the user sees it. The gate judges the command like any other (safety/classify.ts):
// reading runs, the rest of what needs an administrator is held unless the user asked for it.

const run = promisify(execFile);
const MAX_OUTPUT = 30_000;

/**
 * The elevated side: runs command.ps1 in a PowerShell of its own, stops it at the time limit or when a `stop` file
 * shows (a normal program can't stop an elevated one), and writes how it ended last, when the output is complete.
 */
const WRAPPER = `param([string]$Dir, [string]$Cwd, [int]$Seconds)
$end = 'failed'
try {
  $p = Start-Process powershell.exe -PassThru -NoNewWindow -WorkingDirectory $Cwd -RedirectStandardOutput "$Dir\\out.txt" -RedirectStandardError "$Dir\\err.txt" -ArgumentList '-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',('"' + $Dir + '\\command.ps1"')
  $null = $p.Handle
  $until = (Get-Date).AddSeconds($Seconds)
  while (-not $p.WaitForExit(200)) {
    $why = if (Test-Path -LiteralPath "$Dir\\stop") { 'stopped' } elseif ((Get-Date) -gt $until) { 'timeout' } else { '' }
    if ($why) { taskkill.exe /PID $p.Id /T /F | Out-Null; $end = $why; break }
  }
  if ($end -eq 'failed') { $end = [string]$p.ExitCode }
} catch { $_.Exception.Message | Set-Content -LiteralPath "$Dir\\err.txt" -Encoding UTF8 }
$end | Set-Content -LiteralPath "$Dir\\end.tmp"
Rename-Item -LiteralPath "$Dir\\end.tmp" 'end.txt'
`;

const quote = (s: string) => `'${s.replace(/'/g, "''")}'`;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface AdminResult {
  ok: boolean;
  text: string;
}

export async function adminRun(
  command: string,
  { seconds = 120, cwd, signal }: { seconds?: number; cwd?: string; signal?: AbortSignal } = {},
): Promise<AdminResult> {
  // The chat's Claude Code view reaches this tool without Harv's gate: the hard stops hold there too.
  const verdict = classify(ADMIN_RUN, { command });
  if (verdict.tier === 'blocked') return { ok: false, text: verdict.reason };
  const folder = cwd && existsSync(cwd) ? cwd : homedir();
  const dir = mkdtempSync(join(tmpdir(), 'harv-admin-'));
  const read = (name: string) => {
    try {
      return readFileSync(join(dir, name), 'utf8')
        .replace(/^\uFEFF/, '')
        .trim();
    } catch {
      return '';
    }
  };
  try {
    // With a BOM, or Windows PowerShell reads Slovak letters as something else.
    writeFileSync(
      join(dir, 'command.ps1'),
      `\uFEFF[Console]::OutputEncoding = [Text.Encoding]::UTF8; $ProgressPreference = 'SilentlyContinue'\n${command}\nif ($LASTEXITCODE) { exit $LASTEXITCODE }\n`,
    );
    writeFileSync(join(dir, 'run.ps1'), `\uFEFF${WRAPPER}`);
    const args = [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      `"${join(dir, 'run.ps1')}"`,
      `"${dir}"`,
      `"${folder}"`,
      String(seconds),
    ];
    try {
      await run(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          `Start-Process powershell.exe -Verb RunAs -WindowStyle Hidden -ArgumentList ${args.map(quote).join(',')}`,
        ],
        { windowsHide: true, timeout: 120_000 },
      );
    } catch (err) {
      const why = String((err as { stderr?: string }).stderr ?? err);
      return {
        ok: false,
        text: /cancel/i.test(why)
          ? 'The Windows admin prompt was declined: nothing ran.'
          : `Couldn't start it: ${why.trim().split('\n')[0]}`,
      };
    }
    const until = Date.now() + (seconds + 20) * 1000;
    let stopped = 0;
    while (!existsSync(join(dir, 'end.txt'))) {
      if (signal?.aborted && !stopped) {
        stopped = Date.now();
        writeFileSync(join(dir, 'stop'), '');
      }
      if (Date.now() > until || (stopped && Date.now() - stopped > 5000))
        return { ok: false, text: 'It never reported back: check whether it ran before you try again.' };
      await wait(100);
    }
    const end = read('end.txt');
    const out = read('out.txt');
    const err = read('err.txt');
    const cut = (s: string) => (s.length > MAX_OUTPUT ? `${s.slice(0, MAX_OUTPUT)}\n[cut: ${s.length} characters in all]` : s);
    const how =
      end === 'timeout'
        ? `Stopped after ${seconds} s, the time limit; what it did until then stays.`
        : end === 'stopped'
          ? 'Stopped by the user; what it did until then stays.'
          : `Exit code ${end}.`;
    return {
      ok: end === '0' && !err,
      text: [cut(out), err ? `Errors:\n${cut(err)}` : '', end === '0' && (out || err) ? '' : how].filter(Boolean).join('\n\n'),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
}
