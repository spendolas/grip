// The front: a small separate process at the direct-connection address. Agents keep connecting to
// http://127.0.0.1:7778/mcp; the front holds their sessions and passes each one to the bridge over the IPC socket
// (link.ts). The bridge can then restart without any agent losing its session: calls wait here meanwhile.
// It is started by the persistent daemon, outlives that daemon's restarts, and exits when no bridge has been
// reachable for a long while (uninstalled).
import { connect } from 'node:net';
import { spawn, type ChildProcess, type SendHandle } from 'node:child_process';
import { existsSync, statSync, writeFileSync, unlinkSync } from 'node:fs';
import { HttpServer, type CarriedSession, type EndpointFactory } from './http-server.js';
import { BridgeLink } from './link.js';
import { runtimeNodePath, trampolineTarget } from './runtime.js';

const WAIT_MS = () => Number(process.env.GRIP_FRONT_WAIT_MS ?? 15_000);       // for a bridge, before erroring
const GIVE_UP_MS = () => Number(process.env.GRIP_FRONT_GIVE_UP_MS ?? 5 * 60_000);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function frontSessions(ipcPath: string): EndpointFactory {
  return ({ tools, file, resume, bound }) => {
    let toClient: (line: string) => void = () => {};
    let chose = !!file || !!bound;
    const link = new BridgeLink({ ipcPath, label: 'front', launch: { tools, file }, resume, emit: (l) => toClient(l) });
    return {
      // As in the daemon: a session that chose a file is kept much longer than one that did not.
      bound: () => chose,
      async connect(transport) {
        toClient = (line) => { void transport.send(JSON.parse(line)).catch(() => {}); };
        transport.onmessage = (m) => {
          if ('method' in m && m.method === 'tools/call' && (m.params as { name?: string } | undefined)?.name === 'set_active_file') chose = true;
          link.push(JSON.stringify(m));
        };
        await transport.start();
        void (async () => {
          let since = Date.now();
          for (;;) {
            const before = link.connects;
            if (!(await link.run())) return;
            if (link.connects !== before) since = Date.now();          // it was up: the clock starts over
            if (Date.now() - since > WAIT_MS()) { link.failHeld(); since = Date.now(); }
            await sleep(200);
          }
        })();
      },
      destroy: () => link.end(),
      stop: () => link.stop(),
      received: () => link.received,
      carry: async () => { const l = await link.carry(); return l && { launch: { tools, file }, bound: chose, link: l }; },
    };
  };
}

// Is something accepting on the bridge's socket?
function reachable(path: string): Promise<boolean> {
  return new Promise((resolve) => {
    const s = connect(path);
    const done = (ok: boolean) => { s.destroy(); resolve(ok); };
    s.once('connect', () => done(true));
    s.once('error', () => done(false));
    setTimeout(() => done(false), 1000);
  });
}

// Crash recovery. Nothing restarts a bridge that died on Windows (the Startup entry runs once at sign-in), so the
// front does: when no bridge answers for a while it starts one, with growing pauses, a few times in a row (the :7777
// bind keeps a second bridge from running; a bridge that stays up for a minute resets the count). Elsewhere the
// supervisor does this, so it is off by default there (tests turn it on with GRIP_FRONT_REVIVE=1).
// It never brings back a bridge somebody removed on purpose: a reinstall or rollback stops the front first
// (stopRunningDaemon), and with the entry file gone (uninstall, remove-foreign) there is nothing to start.
const REVIVE = () => {
  const t = process.env.GRIP_TEST === '1' ? process.env.GRIP_FRONT_REVIVE : undefined;   // tests force it on or off
  return t === '1' ? true : t === '0' ? false : process.platform === 'win32';
};
const REVIVE_AFTER_MS = () => Number(process.env.GRIP_FRONT_REVIVE_AFTER_MS ?? 10_000);   // doubles each attempt
const REVIVE_MAX = () => Number(process.env.GRIP_FRONT_REVIVE_MAX ?? 5);
const UP_RESET_MS = 60_000;
const START_MS = 60_000;                        // a bridge that is not up by then is not coming

export function startBridge(entry: string): ChildProcess {
  // Never GRIP_RESTART_WAIT (we may have inherited it): with a slow first attempt a second one would wait for the
  // port, and take over when somebody stops the first on purpose. Without it, it exits when a bridge is there.
  const { GRIP_RESTART_WAIT: _, ...env } = process.env;
  const child = spawn(process.execPath, [entry, '--daemon', '--persistent'], { detached: true, stdio: 'ignore', windowsHide: true, env });
  child.on('error', () => {});
  child.unref();
  return child;
}

// Moving to a new version. An update replaces the bridge file or the bundled Node while we run on the old ones; on
// Windows the old node.exe (94 MB) cannot even be deleted until we let go of it. So when either file on disk is no
// longer the one we started from, start a fresh front from it, give it our sessions at a moment when no call is
// running, and exit. Agents keep their session and notice nothing.
const SWITCH_MS = () => Number(process.env.GRIP_FRONT_SWITCH_MS ?? 5000);      // the files must have settled this long
const RETRY_FAILED_MS = 10 * 60_000;

function onDisk(entry: string): string {
  return [entry, process.execPath, runtimeNodePath()].map((f) => {
    try { const s = statSync(f); return `${s.ino}:${s.size}:${s.mtimeMs}`; } catch { return '-'; }
  }).join(' ');
}

const heard = (child: ChildProcess, word: string, ms: number) => new Promise<boolean>((resolve) => {
  const done = (ok: boolean) => { clearTimeout(timer); child.off('message', on); child.off('exit', gone); child.off('error', gone); resolve(ok); };
  const on = (m: unknown) => { if (m === word) done(true); };
  const gone = () => done(false);
  const timer = setTimeout(gone, ms);
  child.on('message', on); child.once('exit', gone); child.once('error', gone);
});

// 'moved': the new front serves the address. 'busy': calls were running all the time, ask again. 'failed': still us.
async function moveTo(entry: string, http: HttpServer): Promise<'moved' | 'busy' | 'failed'> {
  // Already the right Node: without GRIP_TRAMPOLINED a home behind a symlink would look like another one, and the
  // extra hand-over in index.ts would lose the channel between us.
  const child = spawn(trampolineTarget() ?? process.execPath, [entry, '--front', '--takeover'], {
    detached: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true, env: { ...process.env, GRIP_TRAMPOLINED: '1' },
  });
  child.on('error', () => {});
  if (!(await heard(child, 'ready', 15_000))) { child.kill('SIGKILL'); return 'failed'; }
  let sessions: CarriedSession[] | null = null;
  for (const t = Date.now(); !sessions && Date.now() - t < 30_000;) if (!(sessions = await http.carry())) await sleep(100);
  if (!sessions || !child.connected) { child.kill('SIGKILL'); return sessions ? 'failed' : 'busy'; }
  // No await between the snapshot above and here: nothing can slip in between.
  const serving = heard(child, 'serving', 10_000).then((ok) => { if (!ok) child.kill('SIGKILL'); return ok; });
  http.handOver(serving);
  child.send({ v: 1, sessions }, http.socket as SendHandle);
  if (!(await serving)) return 'failed';
  process.stderr.write(`[grip] front: moved to pid ${child.pid} with ${sessions.length} session(s)\n`);
  child.unref();
  await http.finishHandOver();
  return 'moved';
}

// The other side: say we are up, take the sessions, then the address. false = there is nothing to take.
async function takeOver(http: HttpServer): Promise<boolean> {
  const [msg, socket] = await new Promise<[{ v?: number; sessions?: CarriedSession[] } | null, unknown?]>((resolve) => {
    process.once('message', (m, s) => resolve([m as { sessions?: CarriedSession[] }, s]));
    process.once('disconnect', () => resolve([null]));
    process.send?.('ready');
  });
  if (msg?.v !== 1 || !Array.isArray(msg.sessions) || !socket) return false;
  for (const s of msg.sessions) await http.adopt(s);
  if (!(await http.listen(socket))) return false;
  process.send?.('serving');
  process.disconnect?.();
  return true;
}

// `pidFile` lets the installer stop us, so a reinstall is not left on an old front.
export async function runFront(port: number, ipcPath: string, pidFile: string, takeover = false): Promise<void> {
  const http = new HttpServer(port, frontSessions(ipcPath));
  if (!(await (takeover ? takeOver(http) : http.listen()))) return;             // someone has the address: nothing to do
  try { writeFileSync(pidFile, String(process.pid), { mode: 0o600 }); } catch {}
  let moved = false;                                        // then the file names our successor
  process.on('exit', () => { if (!moved) { try { unlinkSync(pidFile); } catch {} } });
  process.on('SIGTERM', () => process.exit(0));
  let seen = Date.now();
  let upSince = Date.now(), downSince: number | null = null, attempts = 0;
  let started: { child: ChildProcess; at: number } | null = null;
  const entry = process.argv[1] ?? '';          // the front runs as `index.js --front`: the same file starts the bridge
  const mine = onDisk(entry);
  let last = mine, lastChange = 0, notBefore = 0;
  while (Date.now() - seen < GIVE_UP_MS()) {
    await sleep(Math.min(REVIVE() ? 1000 : 5000, SWITCH_MS(), GIVE_UP_MS() / 2));
    const now = Date.now();
    if (await reachable(ipcPath)) {
      if (downSince !== null) { downSince = null; upSince = now; }
      if (now - upSince >= UP_RESET_MS) attempts = 0;
      seen = now;
      const disk = onDisk(entry);
      if (disk !== last) { last = disk; lastChange = now; notBefore = 0; }
      if (disk !== mine && existsSync(entry) && now - lastChange >= SWITCH_MS() && now >= notBefore) {
        const r = await moveTo(entry, http);
        if (r === 'moved') { moved = true; return; }
        if (r === 'failed') { notBefore = Date.now() + RETRY_FAILED_MS; process.stderr.write('[grip] front: could not move to the new version, staying on this one\n'); }
      }
      continue;
    }
    if (downSince === null) downSince = now;
    // One at a time: on a slow machine the last one may still be on its way up, and a second one that boots late
    // would come up after somebody stopped the first on purpose.
    if (started && started.child.exitCode === null && started.child.signalCode === null && started.child.pid && now - started.at < START_MS) continue;
    if (REVIVE() && attempts < REVIVE_MAX() && now - downSince >= REVIVE_AFTER_MS() * 2 ** attempts && entry && existsSync(entry)) {
      attempts++;
      process.stderr.write(`[grip] front: no bridge for ${Math.round((now - downSince) / 1000)}s, starting one (attempt ${attempts})\n`);
      started = { child: startBridge(entry), at: now };
    }
  }
  process.stderr.write('[grip] front: no bridge for a long while, exiting\n');
  await http.stop();
  http.close();
}
