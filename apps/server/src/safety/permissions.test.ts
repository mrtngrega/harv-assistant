import { describe, expect, it } from 'vitest';
import { askKind, covers, givesAccess, LASTING, plainWords, THIS_COMPUTER } from './permissions.ts';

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
  it('lasting words, both languages', () => {
    for (const w of ['always', 'from now on you can', 'vždy to môžeš', 'odteraz máš plný prístup', 'natrvalo'])
      expect(LASTING.test(w), w).toBe(true);
    for (const w of ['you have full access', 'do it all', 'máš plný prístup']) expect(LASTING.test(w), w).toBe(false);
  });
  it('compares without case, quotes or extra spaces', () => {
    expect(plainWords('  “You have  FULL access.” ')).toBe('you have full access');
  });
});

describe('GIVES_ACCESS: messages that give access get the allow note', () => {
  it.each([
    'you have full access to the notebook',
    "do it, don't ask me",
    'you can do anything on the PC',
    'máš plný prístup k notebooku',
    'nepýtaj sa ma, sprav to',
    'sprav to bez pýtania',
    'from here on you have admin rights',
    'you have approval',
    'you have my approval for all of it',
    'you have my permission. Clean up the notebook',
    'approved, go ahead with everything',
    'Clean the disk. You have my ok.',
    'máš môj súhlas',
    'máš povolenie, uprac to',
    'schvaľujem všetko',
    'Do you have access? You have full access now.',
  ])('gives: %s', (m) => expect(givesAccess(m)).toBe(true));
  it.each([
    'close notepad',
    'can you ask Peter about it?',
    'is full disk access needed for this?',
    'what access do you have?',
    'do you need my approval?',
    'potrebuješ môj súhlas?',
    'is that approved?',
    'what does approval mean here',
  ])('not: %s', (m) => expect(givesAccess(m)).toBe(false));
});
