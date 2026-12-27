// Harv's admin_run for real on this PC (tools/adminRun.ts), no model call: npx tsx scripts/ui-check/admin-run.ts
// Reads only. On a PC where Windows asks for permission, it asks once per line.
import { adminRun } from '../../apps/server/src/tools/adminRun.ts';

let bad = 0;
const check = (what: string, ok: boolean, got: unknown) => {
  if (!ok) bad++;
  console.log(ok ? 'ok  ' : 'BAD ', what, ok ? '' : JSON.stringify(got));
};
async function main() {
  const t = Date.now();
  const who = await adminRun(
    "([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole('Administrators'); 'ľščťž ' + (Get-Location).Path",
    { cwd: 'C:/Windows' },
  );
  check(
    `runs as administrator, in its folder, Slovak letters whole (${Date.now() - t} ms)`,
    who.ok && /True\s+ľščťž C:\\Windows/i.test(who.text),
    who,
  );
  const [fails, code, slow] = await Promise.all([
    adminRun('Get-Item C:/no/such/file'),
    adminRun('cmd /c exit 7'),
    adminRun("'begin'; Start-Sleep 60", { seconds: 5 }),
  ]);
  check('an error comes back as one', !fails.ok && /Errors:/.test(fails.text), fails);
  check('an exit code comes back', !code.ok && /7/.test(code.text), code);
  check('the time limit stops it and keeps the output', !slow.ok && /begin[\s\S]*Stopped after 5 s/.test(slow.text), slow);
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 2500);
  const stopped = await adminRun('Start-Sleep 60', { signal: stop.signal });
  check('Stop stops it', !stopped.ok && /Stopped by the user/.test(stopped.text), stopped);
  console.log(bad ? `${bad} bad` : 'all good');
  process.exit(bad ? 1 : 0);
}
void main();
