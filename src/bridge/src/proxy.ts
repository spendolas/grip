import { BridgeLink } from './link.js';

// Lost the leader-bind race. Run as a proxy: parse JSON-RPC frames from
// stdio so we can emit typed errors when the leader dies mid-request,
// then pipe everything else through to the leader's IPC socket.
//
// runProxy returns a boolean to its caller (index.ts main loop):
//   true  → the leader dropped or never showed up; caller should re-run
//           role detection (this process may now win the WS bind).
//   false → our own stdin EOF'd, the parent MCP client is gone for good;
//           caller should let the process exit.
//
// On socket close mid-request we synthesize a JSON-RPC error response
// for every in-flight id so the client sees an actionable, typed error
// instead of the generic -32000 "Connection closed" and can retry.

// The holding, replay and typed errors live in link.ts, shared with the direct-connection front.
// Single shared stdin reader and one link for the life of the process, so nothing is lost between reconnects.
let link: BridgeLink | null = null;

function theLink(ipcPath: string): BridgeLink {
  if (link) return link;
  const l = new BridgeLink({
    ipcPath,
    label: 'proxy',
    emit: (line) => { try { process.stdout.write(line + '\n'); } catch {} },
    launch: { file: process.env.GRIP_FILE?.trim(), tools: process.env.GRIP_TOOLS?.trim() },
  });
  let buf = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk: string) => {
    buf += chunk;
    let nl: number;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl);
      buf = buf.slice(nl + 1);
      if (line.trim()) l.push(line);
    }
  });
  process.stdin.on('end', () => l.end());
  return (link = l);
}

export function holdPending(): boolean { return link?.restarting ?? false; }
export function failHeld(): void { link?.failHeld(); }

export async function runProxy(ipcPath: string): Promise<boolean> {
  return theLink(ipcPath).run();
}
