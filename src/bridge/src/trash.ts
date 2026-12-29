// Move files to the system's Trash. Never deletes: where there is no Trash for a file, it stays and the reason is
// returned. Callers have checked the paths (absolute, real, regular files). Paths go to the helpers as data
// (arguments, environment), never as part of a script.
import { execFile } from 'node:child_process';
import { lstat, mkdir, open, rename, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join, relative } from 'node:path';

// For each path: null = it is in the Trash now, otherwise why it was left where it is.
export type Trasher = (paths: string[]) => Promise<Array<string | null>>;

const NO_TRASH = 'there is no Trash for this location, so the file was left where it is';
const there = (p: string) => lstat(p).then(() => true, () => false);

function run(cmd: string, args: string[], env?: NodeJS.ProcessEnv): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: 60_000, windowsHide: true, maxBuffer: 4 << 20, env: { ...process.env, ...env } }, (e, out) => (e ? reject(e) : resolve(out)));
  });
}

// One "ok" or "no" per path, in order. What counts is whether the file is really gone from its place.
async function judge(paths: string[], helper: () => Promise<string>): Promise<Array<string | null>> {
  let said: string[] = [], failed = '';
  try { said = JSON.parse(await helper()) as string[]; } catch (e) { failed = `the Trash could not be reached (${(e as NodeJS.ErrnoException).code ?? 'error'}), so the file was left where it is`; }
  return Promise.all(paths.map(async (p, i) => ((await there(p)) ? failed || (said[i] === 'none' ? NO_TRASH : 'the system refused to move it to the Trash') : null)));
}

// macOS: the system call itself. It needs no permission to control the Finder, and handles other drives and equal names.
const JXA = `ObjC.import('Foundation');
function run(argv) {
  return JSON.stringify(argv.map(function (p) {
    return $.NSFileManager.defaultManager.trashItemAtURLResultingItemURLError($.NSURL.fileURLWithPath(p), null, null) ? 'ok' : 'no';
  }));
}`;

// Windows: the Recycle Bin. The shell deletes for good, without asking, where a drive has no bin, where the bin is
// switched off, or where the file is bigger than the bin, so all of that is checked first.
const PS = `$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName Microsoft.VisualBasic
$paths = ConvertFrom-Json $env:GRIP_TRASH_PATHS
$out = @(foreach ($p in $paths) {
  try {
    $root = [IO.Path]::GetPathRoot($p)
    if ($root -notmatch '^[A-Za-z]:\\\\$') { 'none'; continue }
    if (([IO.DriveInfo]::new($root)).DriveType -ne 'Fixed') { 'none'; continue }
    $off = $false
    foreach ($h in 'HKCU:', 'HKLM:') {
      $pol = Get-ItemProperty "$h\\Software\\Microsoft\\Windows\\CurrentVersion\\Policies\\Explorer" -ErrorAction SilentlyContinue
      if ($pol -and $pol.PSObject.Properties['NoRecycleFiles'] -and $pol.NoRecycleFiles) { $off = $true }
    }
    $vol = (& mountvol $root /L | Out-String).Trim()
    if ($vol -match '\\{[0-9A-Fa-f-]+\\}') {
      $bin = Get-ItemProperty "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\BitBucket\\Volume\\$($Matches[0])" -ErrorAction SilentlyContinue
      if ($bin -and $bin.PSObject.Properties['NukeOnDelete'] -and $bin.NukeOnDelete) { $off = $true }
      if ($bin -and $bin.PSObject.Properties['MaxCapacity'] -and ((Get-Item -LiteralPath $p).Length / 1MB) -ge $bin.MaxCapacity) { $off = $true }
    } else { $off = $true }
    if ($off) { 'none'; continue }
    [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($p, 'OnlyErrorDialogs', 'SendToRecycleBin', 'DoNothing')
    'ok'
  } catch { 'no' }
})
ConvertTo-Json -Compress -InputObject $out`;

// Linux: the freedesktop.org Trash specification. A file on the home drive goes to the home trash; on another drive to
// that drive's own trash, if it has one. Always a rename on the same drive, so nothing is copied or half done.
async function linuxTrash(p: string, home: string, env: NodeJS.ProcessEnv): Promise<string | null> {
  const dev = (await lstat(p)).dev;
  const uid = process.getuid?.() ?? 0;
  const homeTrash = join(env.XDG_DATA_HOME || join(home, '.local', 'share'), 'Trash');
  let trash = '', stored = p;
  let up = dirname(homeTrash);
  while (!(await there(up))) up = dirname(up);
  if ((await lstat(up)).dev === dev) trash = homeTrash;
  else {
    let top = dirname(p);
    while (dirname(top) !== top && (await lstat(dirname(top))).dev === dev) top = dirname(top);
    const shared = await lstat(join(top, '.Trash')).catch(() => null);
    if (shared?.isDirectory() && (shared.mode & 0o1000)) trash = join(top, '.Trash', String(uid));
    else {
      const own = await lstat(join(top, `.Trash-${uid}`)).catch(() => null);
      if (own?.isDirectory() && own.uid === uid) trash = join(top, `.Trash-${uid}`);
    }
    stored = relative(top, p);                                     // other drives: relative to their top folder
  }
  if (!trash) return NO_TRASH;
  await mkdir(join(trash, 'files'), { recursive: true, mode: 0o700 });
  await mkdir(join(trash, 'info'), { recursive: true, mode: 0o700 });
  if ((await lstat(join(trash, 'files'))).dev !== dev) return NO_TRASH;
  const date = new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 19);
  for (let n = 1; n < 1000; n++) {
    const name = n === 1 ? basename(p) : `${basename(p)}.${n}`;
    if (await there(join(trash, 'files', name))) continue;
    const info = join(trash, 'info', `${name}.trashinfo`);
    let fh;
    try { fh = await open(info, 'wx', 0o600); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'EEXIST') continue; throw e; }
    try {
      await fh.writeFile(`[Trash Info]\nPath=${stored.split('/').map(encodeURIComponent).join('/')}\nDeletionDate=${date}\n`);
      await fh.close();
      await rename(p, join(trash, 'files', name));
      return null;
    } catch (e) { await fh.close().catch(() => {}); await rm(info, { force: true }); throw e; }
  }
  return 'the Trash has too many files with this name';
}

export function trasherFor(platform: NodeJS.Platform, home = homedir(), env: NodeJS.ProcessEnv = process.env): Trasher {
  if (platform === 'darwin') return (paths) => judge(paths, () => run('/usr/bin/osascript', ['-l', 'JavaScript', '-e', JXA, ...paths]));
  if (platform === 'win32') {
    const ps = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    return (paths) => judge(paths, () => run(ps, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(PS, 'utf16le').toString('base64')], { GRIP_TRASH_PATHS: JSON.stringify(paths) }));
  }
  if (platform === 'linux') {
    return async (paths) => {
      const out: Array<string | null> = [];
      for (const p of paths) out.push(await linuxTrash(p, home, env).catch((e: NodeJS.ErrnoException) => `it could not be moved to the Trash (${e.code ?? 'error'}), so it was left where it is`));
      return out;
    };
  }
  return async (paths) => paths.map(() => NO_TRASH);
}

export const moveToTrash: Trasher = (paths) => trasherFor(process.platform)(paths);
