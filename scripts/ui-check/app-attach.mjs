// ATTACH in the Harv app opens the system's file window at once, no menu first (the user, 2026-12-24).
// Clicks it, looks for the window, and closes that window again; nothing is attached. Windows only.
//   node scripts/ui-check/app-attach.mjs [port]
import { execFileSync } from 'node:child_process';
import { attach } from './cdp.mjs';

const app = await attach({ port: Number(process.argv[2] ?? 9444) });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// The app's own dialog windows (class #32770), by handle; `close` sends them WM_CLOSE.
const dialogs = (close = false) =>
  execFileSync(
    'powershell',
    [
      '-NoProfile',
      '-Command',
      `Add-Type 'using System;using System.Text;using System.Runtime.InteropServices;public class W{public delegate bool P(IntPtr h,IntPtr l);[DllImport("user32.dll")]public static extern bool EnumWindows(P p,IntPtr l);[DllImport("user32.dll")]public static extern int GetClassName(IntPtr h,StringBuilder s,int n);[DllImport("user32.dll",CharSet=CharSet.Unicode)]public static extern int GetWindowText(IntPtr h,StringBuilder s,int n);[DllImport("user32.dll")]public static extern uint GetWindowThreadProcessId(IntPtr h,out uint p);[DllImport("user32.dll")]public static extern bool IsWindowVisible(IntPtr h);[DllImport("user32.dll")]public static extern bool PostMessage(IntPtr h,uint m,IntPtr w,IntPtr l);}';
$ids=@((Get-Process harv).Id);[void][W]::EnumWindows({param($h,$l) $p=[uint32]0;[void][W]::GetWindowThreadProcessId($h,[ref]$p);$c=New-Object Text.StringBuilder 99;[void][W]::GetClassName($h,$c,99);if($ids -contains $p -and "$c" -eq '#32770' -and [W]::IsWindowVisible($h)){$t=New-Object Text.StringBuilder 200;[void][W]::GetWindowText($h,$t,200);[Console]::WriteLine("dialog: $t");${close ? '[void][W]::PostMessage($h,0x10,[IntPtr]::Zero,[IntPtr]::Zero)' : ''}};$true},[IntPtr]::Zero)`,
    ],
    { encoding: 'utf8' },
  ).trim();

const press = (event) =>
  app.eval(
    `(() => { const b = document.querySelector('button[aria-label="Attach"]'); if (!b) return 'no button'; b.dispatchEvent(new MouseEvent('${event}', { bubbles: true, cancelable: true })); return b.title; })()`,
  );
let ok = true;
for (const event of ['click', 'contextmenu']) {
  console.log(event, '→', await press(event));
  await sleep(1500);
  const menu = await app.eval(`!!document.querySelector('[role=menu][aria-label="Attach"]')`);
  const open = dialogs(true);
  console.log(open && !menu ? 'PASS ' : 'FAIL ', open || 'no window', menu ? '(a menu opened)' : '');
  ok &&= !!open && !menu;
  await sleep(700);
}
console.log(dialogs() ? 'FAIL  a window stayed open' : 'PASS  closed again');
process.exit(ok ? 0 : 1);
