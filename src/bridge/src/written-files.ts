// Every file the bridge writes for an agent goes through writeForAgent(), which also notes it in a list: where, when,
// how big, and a hash that tells later whether it is still the file Grip wrote. grip_update {action:'files'} shows the
// list, {action:'clean_files'} moves files to the Trash (trash.ts).
//
// Rules the cleanup keeps:
//  - only files Grip created, and only while their content is exactly what Grip wrote. A file that existed before and
//    was replaced (overwrite:true) is listed, but never cleaned up: it was somebody else's;
//  - no link is followed: not the file itself, and not a folder on the way to it;
//  - no Trash, no cleanup: the file stays and the answer says so.
// Temporary exports are the ones an agent gave no path for. Grip put them in its own folder in the system's temp
// directory, and deletes them after TEMP_DAYS if they are unchanged. A file with a path is never temporary, wherever
// it is.
import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { appendFile, lstat, mkdir, open, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { liveIdentity } from './identity.js';
import { moveToTrash, type Trasher } from './trash.js';

export const TEMP_DAYS = 5;
const DAY_MS = 24 * 3600_000;
const LIST_MAX = 100;

export interface WrittenFile {
  path: string;          // real path, links resolved
  at: number;
  bytes: number;
  sha256: string;
  mtimeMs?: number;
  temp?: true;           // no path was given
  replaced?: true;       // a file that was not Grip's was there before
}
type State = 'unchanged' | 'changed' | 'missing';

const listPath = () => join(liveIdentity().home, 'written-files.jsonl');

// One at a time: adding is a one-line append, taking entries out rewrites the file.
let queue: Promise<unknown> = Promise.resolve();
function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  const next = queue.then(fn, fn);
  queue = next.catch(() => {});
  return next;
}

async function readList(): Promise<Map<string, WrittenFile>> {
  let text = '';
  try { text = await readFile(listPath(), 'utf8'); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
  const files = new Map<string, WrittenFile>();
  for (const line of text.split('\n')) {
    if (!line) continue;
    try {
      const f = JSON.parse(line) as WrittenFile;
      if (typeof f.path === 'string' && typeof f.sha256 === 'string') { files.delete(f.path); files.set(f.path, f); }   // the last one wins
    } catch { /* a line cut off by a crash */ }
  }
  return files;
}

async function drop(entries: WrittenFile[]): Promise<void> {
  if (!entries.length) return;
  await exclusive(async () => {
    const files = await readList();
    for (const f of entries) if (files.get(f.path)?.at === f.at) files.delete(f.path);       // not one written meanwhile
    const tmp = `${listPath()}.${randomUUID().slice(0, 8)}.tmp`;
    await writeFile(tmp, [...files.values()].map((f) => JSON.stringify(f) + '\n').join(''), { mode: 0o600 });
    await rename(tmp, listPath());
  });
}

async function hashOf(path: string): Promise<string> {
  const h = createHash('sha256');
  // O_NOFOLLOW: if a link took the file's place since the check, this fails instead of reading its target.
  const fh = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try { for await (const chunk of fh.createReadStream({ autoClose: false })) h.update(chunk as Buffer); } finally { await fh.close(); }
  return h.digest('hex');
}

// Is this still the file Grip wrote? Anything unexpected counts as changed, so it is left alone.
// `quick` trusts an unchanged size and date instead of reading the file (which can make a cloud folder download it);
// good enough to show the list, never to clean up.
async function stateOf(f: WrittenFile, quick = false): Promise<State> {
  try {
    const st = await lstat(f.path);
    if (!st.isFile() || st.size !== f.bytes) return 'changed';
    if ((await realpath(f.path)) !== f.path) return 'changed';                    // a folder on the way became a link
    if (quick && f.mtimeMs !== undefined && st.mtimeMs === f.mtimeMs) return 'unchanged';
    return (await hashOf(f.path)) === f.sha256 ? 'unchanged' : 'changed';
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    return code === 'ENOENT' || code === 'ENOTDIR' ? 'missing' : 'changed';
  }
}

async function put(path: string, data: Buffer, flags: string | number): Promise<void> {
  const fh = await open(path, flags);
  try { await fh.truncate(0); await fh.writeFile(data); } finally { await fh.close(); }
}

// Write `data` to `path` and note it. `overwrite` allows an existing file to be replaced; a link never is.
export async function writeForAgent(path: string, data: Buffer, o: { overwrite?: boolean; temp?: boolean } = {}): Promise<{ path: string; listed: boolean }> {
  let created = true;
  let before: WrittenFile | undefined;
  try {
    await put(path, data, 'wx');                                                  // creates, or fails: never through a link
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') { throw e; }
    if (!o.overwrite) throw new Error('a file with that name exists. Pass overwrite:true to replace it, or choose another path.');
    if (!(await lstat(path)).isFile()) throw new Error('something that is not a regular file is in the way.');
    created = false;
    const real = await realpath(path);
    before = await exclusive(readList).then((l) => l.get(real), () => undefined);
    // Still Grip's own file if Grip created it and nobody touched it since.
    if (before && !before.replaced && (await stateOf(before)) === 'unchanged') created = true;
    await put(path, data, constants.O_RDWR | (constants.O_NOFOLLOW ?? 0));
  }
  const real = await realpath(path).catch(() => path);
  const mtimeMs = await lstat(real).then((s) => s.mtimeMs, () => undefined);
  const entry: WrittenFile = {
    path: real, at: Date.now(), bytes: data.length, sha256: createHash('sha256').update(data).digest('hex'), mtimeMs,
    ...(o.temp ? { temp: true as const } : {}), ...(created ? {} : { replaced: true as const }),
  };
  try {
    await exclusive(async () => {
      await mkdir(dirname(listPath()), { recursive: true });
      await appendFile(listPath(), '\n' + JSON.stringify(entry) + '\n', { mode: 0o600 });   // first \n: after a line cut off by a crash
    });
    return { path: real, listed: true };
  } catch (e) {
    process.stderr.write(`[grip] could not note a written file: ${(e as Error).message}\n`);
    return { path: real, listed: false };
  }
}

// A name in Grip's own temp folder, for an export without a path.
export async function tempExportPath(nodeId: string, ext: string): Promise<string> {
  const dir = liveIdentity().exportsDir;
  await mkdir(dir, { recursive: true });
  return join(dir, `${nodeId.replace(/[^\w.-]/g, '_')}-${Date.now()}-${randomUUID().slice(0, 4)}.${ext}`);
}

const expires = (f: WrittenFile) => f.at + TEMP_DAYS * DAY_MS;
const inBatches = async <T, R>(xs: T[], fn: (x: T) => Promise<R>): Promise<R[]> => {
  const out: R[] = [];
  for (let i = 0; i < xs.length; i += 8) out.push(...await Promise.all(xs.slice(i, i + 8).map(fn)));
  return out;
};

export async function listWritten(): Promise<Record<string, unknown>> {
  const all = [...(await exclusive(readList)).values()].reverse();                 // newest first
  const states = await inBatches(all, (f) => stateOf(f, true));
  const files = all.map((f, i) => ({
    path: f.path, written: new Date(f.at).toISOString(), bytes: f.bytes, state: states[i]!,
    ...(f.temp ? { temporary: true, deletedAfter: new Date(expires(f)).toISOString() } : {}),
    ...(f.replaced ? { replacedAnotherFile: true } : {}),
  }));
  const there = files.filter((f) => f.state !== 'missing');
  return {
    count: there.length,
    totalBytes: there.reduce((n, f) => n + f.bytes, 0),
    canBeCleaned: there.filter((f) => f.state === 'unchanged' && !f.replacedAnotherFile).length,
    files: files.slice(0, LIST_MAX),
    ...(files.length > LIST_MAX ? { more: files.length - LIST_MAX } : {}),
    note: `Files Grip wrote since version 0.19.0, newest first. Clean up only when the user asks: grip_update {action:'clean_files', paths:[...]} or {action:'clean_files', all:true} moves unchanged files that Grip created to the Trash. Files that changed, or that replaced another file, stay. Temporary ones (no path was given) are deleted after ${TEMP_DAYS} days.`,
  };
}

export async function cleanWritten(a: { paths?: string[]; all?: boolean }, trash: Trasher = moveToTrash): Promise<Record<string, unknown>> {
  if (!a.all && !a.paths?.length) throw new Error("clean_files needs `paths` (from action 'files') or all:true, for what the user asked to clean up. Nothing was touched.");
  const list = await exclusive(readList);
  const left: Array<{ path: string; reason: string }> = [];
  const chosen: WrittenFile[] = [];
  const seen = new Set<string>();
  for (const p of a.all ? [...list.keys()] : a.paths!) {
    const f = list.get(p) ?? list.get(await realpath(p).catch(() => p));
    if (!f) left.push({ path: p, reason: 'not in the list of files Grip wrote' });
    else if (!seen.has(f.path)) { seen.add(f.path); chosen.push(f); }
  }
  const moved: WrittenFile[] = [];
  const gone: WrittenFile[] = [];
  for (let i = 0; i < chosen.length; i += 25) {
    const go: WrittenFile[] = [];
    for (const f of chosen.slice(i, i + 25)) {
      const state = await stateOf(f);
      if (state === 'missing') { gone.push(f); if (!a.all) left.push({ path: f.path, reason: 'no longer there' }); }
      else if (state === 'changed') left.push({ path: f.path, reason: 'changed since Grip wrote it' });
      else if (f.replaced) left.push({ path: f.path, reason: 'it replaced a file that was not made by Grip' });
      else go.push(f);
    }
    if (!go.length) continue;
    const why = await trash(go.map((f) => f.path));
    for (const [k, f] of go.entries()) {
      if (why[k]) left.push({ path: f.path, reason: why[k]! });
      else moved.push(f);
    }
  }
  await drop([...moved, ...await reallyGone(gone)]);
  return {
    movedToTrash: moved.length, freedOnceEmptied: moved.reduce((n, f) => n + f.bytes, 0), moved: moved.map((f) => f.path).slice(0, LIST_MAX),
    ...(left.length ? { left: left.slice(0, LIST_MAX), leftCount: left.length } : {}),
  };
}

// A file on a drive that is not connected is not gone.
async function reallyGone(files: WrittenFile[]): Promise<WrittenFile[]> {
  const out: WrittenFile[] = [];
  for (const f of files) if (await lstat(dirname(f.path)).then(() => true, () => false)) out.push(f);
  return out;
}

// Delete the temporary exports whose time is up, and forget files that no longer exist.
export async function sweepTemp(now = Date.now()): Promise<number> {
  const forget: WrittenFile[] = [];
  let deleted = 0;
  for (const f of (await exclusive(readList)).values()) {
    const due = f.temp && now >= expires(f);
    const state = due ? await stateOf(f) : await lstat(f.path).then(() => 'unchanged' as const, (e) => (e.code === 'ENOENT' ? 'missing' as const : 'changed' as const));
    if (state === 'missing') forget.push(...(f.temp ? [f] : await reallyGone([f])));
    else if (due && state === 'unchanged' && !f.replaced) {
      try { await rm(f.path); deleted++; forget.push(f); } catch { /* next time */ }
    }
  }
  await drop(forget);
  if (deleted) process.stderr.write(`[grip] deleted ${deleted} temporary export(s) older than ${TEMP_DAYS} days\n`);
  return deleted;
}

export function startTempSweep(): void {
  const go = () => { sweepTemp().catch((e: Error) => process.stderr.write(`[grip] temporary exports: ${e.message}\n`)); };
  setTimeout(go, 30_000).unref();
  setInterval(go, 6 * 3600_000).unref();
}
