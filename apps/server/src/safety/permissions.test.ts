import { describe, expect, it } from 'vitest';
import { askKind, covers, deviceLabel, plainWords, THIS_COMPUTER } from './permissions.ts';

describe('askKind: every held reason has a kind a rule can name', () => {
  it.each([
    ['It stops running programs. Asked first: it can’t simply be undone.', 'kill'],
    ['It uninstalls software. Asked first.', 'uninstall'],
    ['It installs or removes a driver.', 'driver'],
    ['It changes the Windows registry.', 'registry'],
    ['It changes a system setting, a service, startup or power.', 'system'],
    ['It adds or changes something that starts at login (persona rule 22: never by yourself). Asked first.', 'system'],
    ['It runs as administrator.', 'admin'],
    ['It turns off or removes firewall protection.', 'firewall'],
    ['It turns off antivirus protection.', 'firewall'],
    ['It changes the firewall.', 'firewall'],
    ['It opens this computer to the network (Tailscale serve or Funnel).', 'network'],
    ['It rewrites or deletes history or settings on the git server.', 'gitServer'],
    ['It deletes something on the git server.', 'gitServer'],
    ['It signs the work as someone else (another author).', 'author'],
    ['It changes the Windows folder.', 'systemFolders'],
    ["It writes inside the system's own folders.", 'systemFolders'],
    ['C:\\Taxes is on your read-only list.', 'readOnly'],
    ["It changes Harv's own data (backups, the action log, the database): that can delete the Undo history.", 'harvData'],
    ["It changes Claude Code's session history.", 'sessions'],
    ['It deletes everything on D:\\.', 'disk'],
    ['It formats or wipes Disk 2: everything on it is lost (not the system disk).', 'disk'],
    ["Harv can't see what it deletes ($d), so it can't be backed up.", 'noBackup'],
    ['Too big to back up: /x (58 MB, 5001+ files).', 'noBackup'],
    ['The request deletes or moves files outside Resolve, and nothing backs them up.', 'noBackup'],
    ["x.ps1 hides what it runs (encoded or built at runtime), so Harv can't check it.", 'hiddenCode'],
    ['x.ps1 is too big (or unreadable) for Harv to check before it runs.', 'hiddenCode'],
    ['On user@laptop: It stops running programs. Asked first.', 'kill'],
  ])('%s', (why, kind) => {
    expect(askKind(why)).toBe(kind);
  });

  it('sending and desktop steps', () => {
    expect(askKind('whatever', 'sending')).toBe('sending');
    expect(askKind('whatever', 'desktop')).toBe('desktop');
  });
});

describe('covers', () => {
  const rule = (where: string, kinds: ('all' | 'kill')[] = ['all']) => ({ kinds, where, words: 'x', added: '' });
  it('kind and place', () => {
    expect(covers(rule('everywhere', ['kill']), 'kill', { paths: [] })).toBe(true);
    expect(covers(rule('everywhere', ['kill']), 'uninstall', { paths: [] })).toBe(false);
    expect(covers(rule(THIS_COMPUTER), 'uninstall', { paths: [] })).toBe(true);
    expect(covers(rule(THIS_COMPUTER), 'uninstall', { remote: 'u@other', paths: [] })).toBe(false);
  });
  // 2026-12-02: the notebook's rules were saved as "guest-wifi.lan", the name the Wi-Fi gave it that day.
  it('a rule for this computer holds when the network changes its hostname', () => {
    const saved = { ...rule('guest-wifi.lan'), label: deviceLabel() };
    expect(covers(saved, 'kill', { paths: [] })).toBe(true);
    expect(covers(saved, 'kill', { remote: 'u@other', paths: [] })).toBe(false);
    expect(covers({ ...rule('guest-wifi.lan'), label: 'some other device' }, 'kill', { paths: [] })).toBe(false);
  });
  // 2026-12-03: "do whatever with the app" became all, everywhere: there was no way to say one project.
  it('a project rule covers only that project’s chats, on the user’s computers', () => {
    const p = rule('project:photo_app');
    expect(covers(p, 'kill', { project: 'Photo_App', paths: [] })).toBe(true);
    expect(covers(p, 'kill', { project: 'harv', paths: [] })).toBe(false);
    expect(covers(p, 'kill', { paths: [] })).toBe(false);
    expect(covers(p, 'kill', { project: 'photo_app', remote: 'u@someone-else', paths: [] })).toBe(false);
  });
  it('a folder covers only steps whose files are all inside it, on this computer', () => {
    const dir = process.platform === 'win32' ? 'C:\\Work' : '/work';
    const inside = process.platform === 'win32' ? 'C:\\Work\\a.txt' : '/work/a.txt';
    const outside = process.platform === 'win32' ? 'C:\\Other\\a.txt' : '/other/a.txt';
    expect(covers(rule(dir), 'noBackup', { paths: [inside] })).toBe(true);
    expect(covers(rule(dir), 'noBackup', { paths: [inside, outside] })).toBe(false);
    expect(covers(rule(dir), 'noBackup', { paths: [] })).toBe(false);
    expect(covers(rule(dir), 'noBackup', { remote: 'u@h', paths: [inside] })).toBe(false);
  });
});

describe('words', () => {
  it('compares without case, quotes or extra spaces', () => {
    expect(plainWords('  “You have  FULL access.” ')).toBe('you have full access');
  });
});
