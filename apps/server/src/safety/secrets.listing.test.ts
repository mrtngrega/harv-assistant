import { describe, expect, it } from 'vitest';
import { classify } from './classify.ts';

const tier = (command: string) => classify('PowerShell', { command }, {} as never).tier;

// A real chat, 2026-12-24: three harmless commands were refused, because Hamachi's program folder counted as its login.
describe('a program folder of an app with logins holds no login', () => {
  it.each([
    "'C:\\Program Files (x86)\\LogMeIn Hamachi','C:\\Program Files\\InputLeap' | ForEach-Object { Get-ChildItem $_ -Filter *.exe -Recurse -ErrorAction SilentlyContinue | ForEach-Object FullName }",
    '\'C:\\Program Files (x86)\\LogMeIn Hamachi\\x64\\hamachi-2-ui.exe\' | ForEach-Object { "{0} = {1}" -f $_,(Test-Path $_) }',
    "Start-Process 'C:\\Program Files\\Bitwarden\\Bitwarden.exe'",
    '(Get-Item "C:\\Program Files\\KeePassXC\\KeePassXC.exe").VersionInfo',
  ])('runs: %s', (c) => expect(tier(c)).not.toBe('blocked'));

  it.each([
    'Get-Content "$env:LOCALAPPDATA\\LogMeIn Hamachi\\h2-engine.ini"',
    'Get-Content "C:\\Windows\\System32\\config\\systemprofile\\AppData\\Local\\LogMeIn Hamachi\\h2-engine.cfg"',
    'Copy-Item "$env:APPDATA\\Bitwarden\\data.json" D:\\x',
    'Get-Content "C:\\Program Files\\..\\Users\\me\\AppData\\Roaming\\Bitwarden\\data.json"',
  ])('stays blocked: %s', (c) => expect(tier(c)).toBe('blocked'));
});

// A real chat, 2026-12-20: a look at the shader settings was refused as "credentials", because a listing
// filtered on *.json* (Claude's login is a .json too) stood in the same command as a Get-Content of another file.
describe('a listing on its own line hands nothing to a reader elsewhere', () => {
  it.each([
    '$mc="$env:APPDATA\\.minecraft"; Get-Content "$mc\\shaderpacks\\a.zip.txt"; Get-ChildItem "$mc\\config" -Filter *.json* -ErrorAction SilentlyContinue | Select-Object -First 0; Select-String -Path "$mc\\options.txt" -Pattern x | ForEach-Object { $_.Line }',
    'gci C:\\x -Filter *.json; Get-Content C:\\x\\a.txt',
    '(gci C:\\x -Filter *.json).Count; Get-Content C:\\x\\a.txt',
    '(Get-Item "C:\\Program Files (x86)\\a.txt").LastWriteTime; Get-Content (Join-Path C:\\x a.txt)',
    'Get-Content D:\\notes.txt; dir D:\\app -Filter *.key | sort Name | select -First 5',
  ])('runs: %s', (c) => expect(tier(c)).not.toBe('blocked'));

  it.each([
    'Get-ChildItem ~ -Filter *.json* | Get-Content',
    '$f = Get-ChildItem ~/.claude -Filter *.cred*; Get-Content $f',
    'gci ~/.ssh -Filter id_* -OutVariable k; gc $k',
    'gci ~/.ssh -Filter id_* | select -ov k; gc $k',
    '& { cd ~/.ssh; gci -Filter id_*; echo x } | gc',
    '(gci ~/.ssh -Filter id_*) | gc',
    'gc (gci ~/.ssh -Filter id_*)',
    'Get-Content (Get-ChildItem "$env:USERPROFILE\\.ssh" -Filter id_*).FullName',
    '((gci ~/.ssh -Filter id_*)) | cat',
    'gci ~/.ssh -Filter id_* > l.txt; gc l.txt | gc',
    'gci ~/.ssh -Filter id_* |\nGet-Content; gc a.txt',
    'gci ~/.ssh -Filter id_* | % { gc $_.FullName }',
    '& { "`""; gci ~/.ssh -Filter id_*; "`"" } | gc',
    'gci C:\\x -Filter *.json; Get-Content ~/.claude/.credentials.json',
    'dir C:\\x; cat ~/.cl?ude/.cred*',
  ])('stays blocked: %s', (c) => expect(tier(c)).toBe('blocked'));
});
