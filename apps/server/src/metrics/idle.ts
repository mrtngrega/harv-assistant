import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { IS_WINDOWS } from '../platform.ts';

// How long since the user's last keyboard or mouse input (GetLastInputInfo, no admin needed).
const IDLE_PS = `Add-Type @'
using System; using System.Runtime.InteropServices;
public static class HarvIdle {
  [StructLayout(LayoutKind.Sequential)] struct LII { public uint cbSize; public uint dwTime; }
  [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LII p);
  public static uint Ms() { var l = new LII(); l.cbSize = (uint)Marshal.SizeOf(l); GetLastInputInfo(ref l); return unchecked((uint)Environment.TickCount - l.dwTime); }
}
'@
[HarvIdle]::Ms()`;

/** Seconds since the user's last input on this computer; null when it can't be read (or not on Windows). */
export async function idleSeconds(): Promise<number | null> {
  if (!IS_WINDOWS) return null;
  try {
    const { stdout } = await promisify(execFile)('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', IDLE_PS], {
      windowsHide: true,
      timeout: 15_000,
    });
    const ms = Number(stdout.trim());
    return Number.isFinite(ms) ? Math.round(ms / 1000) : null;
  } catch {
    return null;
  }
}
