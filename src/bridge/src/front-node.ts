// Which node binary the front runs on.
//
// Windows will not replace or delete a program file that is running. The front is long-lived (it outlives the
// bridge's restarts), so if it ran straight from the bundled Node (<home>/runtime/node.exe) it would block every
// Node update for as long as it lives. It therefore runs from its own copy in <home>/front/node.exe, and the
// runtime folder stays free to be swapped. Elsewhere the front simply uses the daemon's own Node.
//
// The copy is stamped with the Node it was made from. When the daemon runs on a different Node than the copy was
// made from, the copy is replaced: a front still running from it is stopped first (agents reconnect once; this only
// happens when the pinned Node changes).
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export interface FrontNodeOpts {
  home: string;                              // GRIP_HOME
  execPath: string;                          // the daemon's node
  version: string;                           // process.version of that node
  win: boolean;                              // Windows (tests may force it)
  frontRunning(): Promise<boolean>;          // something answers at the front's address
  stopFront(): void | Promise<void>;         // stop the front process (verified by its command line)
  log?: (line: string) => void;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function frontNodePath(o: FrontNodeOpts): Promise<string> {
  if (!o.win) return o.execPath;
  const dir = join(o.home, 'front');
  const exe = join(dir, 'node.exe');
  const stampFile = join(dir, 'VERSION');
  let stamp: string;
  try { stamp = `${o.version} ${statSync(o.execPath).size}`; } catch { return o.execPath; }
  try { if (existsSync(exe) && readFileSync(stampFile, 'utf8').trim() === stamp) return exe; } catch { /* stale */ }
  try {
    mkdirSync(dir, { recursive: true });
    if (await o.frontRunning()) {
      o.log?.('front: the pinned Node changed; stopping the front to replace its copy');
      await o.stopFront();
      for (let i = 0; i < 50 && (await o.frontRunning()); i++) await sleep(100);
    }
    const tmp = `${exe}.new`;
    copyFileSync(o.execPath, tmp);
    let lastErr: unknown = null;
    for (let i = 0; i < 25; i++) {            // the old exe can stay locked for a moment after the process exits
      try { rmSync(exe, { force: true }); renameSync(tmp, exe); lastErr = null; break; } catch (e) { lastErr = e; await sleep(200); }
    }
    if (lastErr) throw lastErr;
    writeFileSync(stampFile, stamp + '\n');
    return exe;
  } catch (e) {
    o.log?.(`front: could not prepare its own copy of Node (${(e as Error).message}); using the daemon's Node`);
    return o.execPath;
  }
}
