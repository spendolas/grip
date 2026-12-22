// The front: a small separate process at the direct-connection address. Agents keep connecting to
// http://127.0.0.1:7778/mcp; the front holds their sessions and passes each one to the bridge over the IPC socket
// (link.ts). The bridge can then restart without any agent losing its session: calls wait here meanwhile.
// It is started by the persistent daemon, outlives that daemon's restarts, and exits when no bridge has been
// reachable for a long while (uninstalled).
import { connect } from 'node:net';
import { spawn } from 'node:child_process';
import { existsSync, writeFileSync, unlinkSync } from 'node:fs';
import { HttpServer, type EndpointFactory } from './http-server.js';
import { BridgeLink } from './link.js';

const WAIT_MS = () => Number(process.env.GRIP_FRONT_WAIT_MS ?? 15_000);       // for a bridge, before erroring
const GIVE_UP_MS = () => Number(process.env.GRIP_FRONT_GIVE_UP_MS ?? 5 * 60_000);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function frontSessions(ipcPath: string): EndpointFactory {
  return ({ tools, file }) => {
    let toClient: (line: string) => void = () => {};
    let chose = !!file;
    const link = new BridgeLink({ ipcPath, label: 'front', launch: { tools, file }, emit: (l) => toClient(l) });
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
            const started = Date.now();
            if (!(await link.run())) return;
            if (Date.now() - started > 2000) since = Date.now();       // it was up: the clock starts over
            if (Date.now() - since > WAIT_MS()) { link.failHeld(); since = Date.now(); }
            await sleep(200);
          }
        })();
      },
      destroy: () => link.end(),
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

export function startBridge(entry: string): void {
  const child = spawn(process.execPath, [entry, '--daemon', '--persistent'], {
    detached: true, stdio: 'ignore', windowsHide: true, env: { ...process.env, GRIP_RESTART_WAIT: '1' },
  });
  child.on('error', () => {});
  child.unref();
}

// `pidFile` lets the installer stop us, so a reinstall is not left on an old front.
export async function runFront(port: number, ipcPath: string, pidFile: string): Promise<void> {
  const http = new HttpServer(port, frontSessions(ipcPath));
  if (!(await http.listen())) return;                       // someone has the address: nothing to do
  try { writeFileSync(pidFile, String(process.pid), { mode: 0o600 }); } catch {}
  process.on('exit', () => { try { unlinkSync(pidFile); } catch {} });
  process.on('SIGTERM', () => process.exit(0));
  let seen = Date.now();
  let upSince = Date.now(), downSince: number | null = null, attempts = 0;
  const entry = process.argv[1] ?? '';          // the front runs as `index.js --front`: the same file starts the bridge
  while (Date.now() - seen < GIVE_UP_MS()) {
    await sleep(Math.min(REVIVE() ? 1000 : 5000, GIVE_UP_MS() / 2));
    const now = Date.now();
    if (await reachable(ipcPath)) {
      if (downSince !== null) { downSince = null; upSince = now; }
      if (now - upSince >= UP_RESET_MS) attempts = 0;
      seen = now;
      continue;
    }
    if (downSince === null) downSince = now;
    if (REVIVE() && attempts < REVIVE_MAX() && now - downSince >= REVIVE_AFTER_MS() * 2 ** attempts && entry && existsSync(entry)) {
      attempts++;
      process.stderr.write(`[grip] front: no bridge for ${Math.round((now - downSince) / 1000)}s, starting one (attempt ${attempts})\n`);
      startBridge(entry);
    }
  }
  process.stderr.write('[grip] front: no bridge for a long while, exiting\n');
  http.close();
}
