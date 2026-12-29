// Where exports may go: any normal folder, cloud folders and /tmp included; never a secret, hidden or system folder.
// Reading keeps the stricter rules. The rules are pure, so those of every system are checked on every system.
import assert from 'node:assert';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { writeRefusal, checkExportWrite, checkImageRead } = await import('../dist/guards.js');
const yes = (ctx, list) => { for (const p of list) assert.equal(writeRefusal(p, ctx), null, `allowed: ${p}`); };
const no = (ctx, list) => { for (const p of list) assert.ok(writeRefusal(p, ctx), `refused: ${p}`); };

const mac = { platform: 'darwin', home: '/Users/me', temps: ['/private/var/folders/ab/T', '/private/tmp'], allowed: [], env: {}, systemDisk: (r) => r === '/Volumes/Old Mac' };
yes(mac, [
  '/Users/me/a.png', '/Users/me/Desktop/a.png', '/Users/me/Designs/Library/a.png', '/Users/Shared/a.png',
  '/Users/me/Library/CloudStorage/Dropbox/a.png', '/Users/me/Library/CloudStorage/GoogleDrive-x@y.z/My Drive/p/a.png',
  '/Users/me/Library/Mobile Documents/com~apple~CloudDocs/a.png', '/private/tmp/a.png', '/private/tmp/x/a.png', '/private/var/folders/ab/T/grip-exports/a.png',
  '/Volumes/Work/a.png', '/Volumes/Work/Library/a.png', '/Volumes/Work/System/a.png', '/Projects/a.png', '/Volumes/Old Mac/Users/me/Desktop/a.png',
]);
no(mac, [
  '/Users/me/.ssh/a.png', '/Users/me/.zshrc', '/Users/me/Designs/.git/a.png', '/Users/me/Library/a.png', '/Users/me/library/Keychains/a.png',
  '/Users/me/Library/LaunchAgents/a.json', '/Users/me/Library/Application Support/Figma/settings.json', '/Users/me/Library/CloudStorage/a.png',
  '/Users/me/Library/Mobile Documents/a.png', '/Users/me/Library/Mobile Documents/iCloud~com~app/Documents/a.png', '/Users/me/Library/CloudStorage/Dropbox/.dropbox.cache/a.png',
  '/Users/other/Library/a.png', '/etc/a.png', '/private/etc/a.png', '/private/var/db/a.png', '/usr/local/a.png', '/opt/homebrew/a.png', '/Library/a.png', '/System/a.png', '/SYSTEM/a.png',
  '/Applications/X.app/a.png', '/dev/a.png', '/private/tmp/.X/a.png', '/Volumes/Old Mac/System/a.png', '/Volumes/Old Mac/Library/a.png', '/Volumes/Work/.Trashes/a.png', '/Volumes/Work/Users/x/Library/a.png', '/Volumes/a',
]);
yes({ ...mac, allowed: ['/opt/shared', '/Users/me/Library/Mine'] }, ['/opt/shared/a.png', '/Users/me/Library/Mine/a.png']);
no({ ...mac, allowed: ['/opt/shared'] }, ['/opt/shared/.x/a.png', '/opt/shared2/a.png']);

const linux = { platform: 'linux', home: '/home/me', temps: ['/tmp'], allowed: [], env: {} };
yes(linux, ['/home/me/a.png', '/home/me/Dropbox/a.png', '/tmp/a.png', '/mnt/data/a.png', '/media/me/USB/a.png', '/run/media/me/USB/a.png', '/data/a.png', '/srv/a.png']);
no(linux, ['/home/me/.config/a.png', '/etc/a.png', '/usr/share/a.png', '/var/www/a.png', '/root/a.png', '/run/user/1000/a.png', '/boot/a.png', '/proc/a.png', '/run/media/me/USB/.x/a.png']);
yes({ ...linux, home: '/root' }, ['/root/a.png']);

const win = { platform: 'win32', home: 'C:\\Users\\me', temps: ['C:\\Users\\me\\AppData\\Local\\Temp'], allowed: [], env: { SystemRoot: 'C:\\WinNT' } };
yes(win, ['C:\\Users\\me\\a.png', 'C:\\Users\\me\\Dropbox\\a.png', 'C:\\users\\ME\\OneDrive\\a.png', 'C:\\Users\\me\\AppData\\Local\\Temp\\grip-exports\\a.png', 'D:\\Work\\a.png', 'C:\\Projects\\a.png', '\\\\nas\\design\\a.png']);
no(win, ['C:\\Users\\me\\.ssh\\a.png', 'C:\\Users\\me\\AppData\\Roaming\\a.png', 'C:\\Users\\other\\appdata\\a.png', 'C:\\Windows\\a.png', 'c:\\windows\\System32\\a.png', 'C:\\WinNT\\a.png',
  'C:\\Program Files\\x\\a.png', 'C:\\Program Files (x86)\\a.png', 'C:\\ProgramData\\a.png', 'D:\\$Recycle.Bin\\a.png', 'C:\\Users\\me\\Desktop\\notes.txt:a.png']);
no(win, ['D:\\Work\\notes.txt:a.png']);
console.log('ok   folder rules for macOS, Linux and Windows');

// ---- on this system, with real folders and links
const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'grip-folders-')));
try {
  const home = join(root, 'home'), temp = join(root, 'temp');
  for (const d of [join(home, 'Designs'), join(home, '.ssh'), join(home, 'Library', 'CloudStorage', 'Dropbox', 'Team'), join(home, 'Library', 'Keychains'), temp, join(root, 'drive', 'Work')]) mkdirSync(d, { recursive: true });
  process.env.HOME = process.env.USERPROFILE = home;
  process.env.TMPDIR = process.env.TEMP = process.env.TMP = temp;
  delete process.env.GRIP_ALLOW_ANY_PATH; delete process.env.GRIP_ALLOWED_DIRS;
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);
  const link = (to, from) => symlinkSync(to, from, process.platform === 'win32' ? 'junction' : undefined);
  const dropbox = join(home, 'Library', 'CloudStorage', 'Dropbox');
  link(dropbox, join(home, 'Dropbox')); link(join(home, '.ssh'), join(home, 'Designs', 'innocent')); link(join(home, 'Library', 'Keychains'), join(home, 'Designs', 'keys'));
  const w = (p, o) => checkExportWrite(p, 'PNG', !!o);
  const ok = async (p) => { const r = await w(p); assert.ok(r.ok, `${p}: ${r.error}`); return r.path; };
  const refused = async (p, re) => { const r = await w(p); assert.ok(!r.ok, `refused: ${p}`); assert.match(r.error, re, p); };
  assert.equal(await ok(join(home, 'Dropbox', 'Team', 'a.png')), join(dropbox, 'Team', 'a.png'), 'the usual ~/Dropbox link');
  assert.equal(await ok('~/Dropbox/a.png'), join(dropbox, 'a.png'));
  await ok(join(home, 'Designs', 'a.png')); await ok(join(temp, 'a.png'));
  process.env.GRIP_ALLOWED_DIRS = join(root, 'drive');      // the test's own temp folder may be in a system place
  await ok(join(root, 'drive', 'Work', 'a.png'));
  delete process.env.GRIP_ALLOWED_DIRS;
  await refused(join(home, 'Designs', 'innocent', 'a.png'), /hidden/); await refused(join(home, 'Designs', 'keys', 'a.png'), /Library/);
  await refused(join(home, 'Library', 'a.png'), /Library/); await refused(join(home, 'Designs', 'a.svg'), /must end in/); await refused('', /invalid/); await refused('/a\0.png', /invalid/);
  writeFileSync(join(dropbox, 'there.png'), png);
  await refused(join(dropbox, 'there.png'), /already exists/); assert.ok((await w(join(dropbox, 'there.png'), true)).ok);
  if (process.platform !== 'win32') {
    await ok('/tmp/grip-test-never-written.png'); await refused('/etc/a.png', /system folder/); await refused('/net/evil/a.png', /network/);
    symlinkSync(join(dropbox, 'there.png'), join(home, 'Designs', 'l.png'));
    const viaLink = await w(join(home, 'Designs', 'l.png'), true);
    assert.equal(viaLink.path, join(dropbox, 'there.png'), 'a link is resolved first; its target is what the rules see');
  } else await refused('\\\\localhost\\C$\\a.png', /network/);

  // reading is as strict as before
  writeFileSync(join(root, 'drive', 'Work', 'a.png'), png);
  assert.match((await checkImageRead(join(dropbox, 'there.png'))).error, /Library/);
  assert.match((await checkImageRead(join(root, 'drive', 'Work', 'a.png'))).error, /outside the home/);
  if (process.platform !== 'win32') assert.match((await checkImageRead('/tmp/grip-test-never-written.png')).error, /outside the home/, '/tmp stays closed for reading');
  console.log('ok   real folders: cloud links work, links to secret folders do not, reading stays strict');
} finally { rmSync(root, { recursive: true, force: true }); }
console.log('write-folders.mjs OK');
