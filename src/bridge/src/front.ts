// The front: a small separate process at the direct-connection address. Agents keep connecting to
// http://127.0.0.1:7778/mcp; the front holds their sessions and passes each one to the bridge over the IPC socket
// (link.ts). The bridge can then restart without any agent losing its session: calls wait here meanwhile.
// It is started by the persistent daemon, outlives that daemon's restarts, and exits when no bridge has been
// reachable for a long while (uninstalled).
import { connect } from 'node:net';
import { writeFileSync, unlinkSync } from 'node:fs';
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

// `pidFile` lets the installer stop us, so a reinstall is not left on an old front.
export async function runFront(port: number, ipcPath: string, pidFile: string): Promise<void> {
  const http = new HttpServer(port, frontSessions(ipcPath));
  if (!(await http.listen())) return;                       // someone has the address: nothing to do
  try { writeFileSync(pidFile, String(process.pid), { mode: 0o600 }); } catch {}
  process.on('exit', () => { try { unlinkSync(pidFile); } catch {} });
  process.on('SIGTERM', () => process.exit(0));
  let seen = Date.now();
  while (Date.now() - seen < GIVE_UP_MS()) {
    await sleep(Math.min(5000, GIVE_UP_MS() / 2));
    if (await reachable(ipcPath)) seen = Date.now();
  }
  process.stderr.write('[grip] front: no bridge for a long while, exiting\n');
  http.close();
}
