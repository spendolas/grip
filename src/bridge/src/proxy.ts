import { connect, Socket } from 'node:net';
import { toolMayChangeDocument } from './methods.js';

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

const RETRY_DELAYS_MS = [50, 100, 200, 400, 800];

async function tryConnect(path: string): Promise<Socket | null> {
  for (const delay of [0, ...RETRY_DELAYS_MS]) {
    if (delay) await sleep(delay);
    try {
      return await new Promise<Socket>((resolve, reject) => {
        const sock = connect(path);
        const onError = (err: Error) => { sock.destroy(); reject(err); };
        sock.once('error', onError);
        sock.once('connect', () => {
          sock.removeListener('error', onError);
          resolve(sock);
        });
      });
    } catch {
      // ignore and retry
    }
  }
  return null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

// Single shared stdin reader. Bound once, swappable handler so we can
// stop forwarding without losing chunks across reconnect cycles.
let stdinHooked = false;
let onStdinLine: ((line: string) => void) | null = null;
function hookStdin() {
  if (stdinHooked) return;
  stdinHooked = true;
  let buf = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk: string) => {
    buf += chunk;
    let nl: number;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl);
      buf = buf.slice(nl + 1);
      if (line.trim()) onStdinLine?.(line);
    }
  });
}

// ---- holding calls across a planned restart ------------------------------------------------------------------
// The daemon says {grip:'restarting'} before it restarts. From then on requests are kept here instead of sent,
// and sent to the new daemon once it is up, after replaying the MCP handshake and this session's state (file
// binding, tool scope, subscriptions). The agent sees a slow call, not an error.
interface Tracked { method: string; tool?: string; mayChange: boolean }
interface Held { line: string; id?: string | number; tracked?: Tracked }
let holding = false;
let held: Held[] = [];
let restored: unknown = null;                       // the old daemon's session state
let initLine: string | null = null;                 // the client's initialize / initialized, replayed on resume
let initializedLine: string | null = null;
let replays = 0;
const REPLAY_ID = 'grip-replay-';
// A daemon that announced a restart and then did not restart must not strand the held calls.
const MAX_HOLD_MS = Number(process.env.GRIP_MAX_HOLD_MS ?? 30_000);

// `isRequest` = carries a method (a request or notification from the client, not a reply to the daemon).
function parseLine(line: string): Held & { isRequest: boolean } {
  try {
    const msg = JSON.parse(line);
    if (!msg || typeof msg.method !== 'string') return { line, isRequest: false };
    if (msg.method === 'initialize') initLine = line;
    if (msg.method === 'notifications/initialized') initializedLine = line;
    if (msg.id === undefined) return { line, isRequest: true };
    const tool = msg.method === 'tools/call' && typeof msg.params?.name === 'string' ? msg.params.name : undefined;
    const mayChange = msg.method === 'tools/call' && toolMayChangeDocument(tool, msg.params?.arguments);
    return { line, isRequest: true, id: msg.id, tracked: { method: msg.method, tool, mayChange } };
  } catch {
    return { line, isRequest: false };            // not JSON, still forwarded
  }
}

export function holdPending(): boolean { return holding; }

// No daemon came back: the held calls were never sent, so they are safe to retry.
export function failHeld(): void {
  for (const h of held) {
    if (h.id === undefined) continue;
    const error = { code: -32000, message: 'daemon_unavailable: grip did not come back after restarting; this call was not sent, so it is safe to retry', data: { code: 'daemon_unavailable', retry: true, maybeApplied: false } };
    try { process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: h.id, error }) + '\n'); } catch {}
  }
  held = [];
  holding = false;
}

export async function runProxy(ipcPath: string): Promise<boolean> {
  const sock = await tryConnect(ipcPath);
  if (!sock) {
    process.stderr.write(`[grip] proxy: no leader at ${ipcPath}, re-detecting role\n`);
    return true;
  }
  process.stderr.write(`[grip] proxy attached to leader at ${ipcPath}\n`);
  // Tells the daemon it may announce restarts to this shim. A daemon that does not know the frame ignores it.
  sock.write(JSON.stringify({ grip: 'hold-capable' }) + '\n');

  // Launch-time file binding. If this agent was started with GRIP_FILE, hand
  // the daemon its target as a control frame BEFORE any MCP traffic, so the
  // session is bound the moment it attaches. Re-sent on every reconnect
  // (runProxy re-runs), so the bind survives a daemon restart too.
  const gripFile = process.env.GRIP_FILE?.trim();
  if (gripFile) {
    sock.write(JSON.stringify({ grip: 'bind', target: gripFile }) + '\n');
    process.stderr.write(`[grip] proxy sent launch bind GRIP_FILE=${gripFile}\n`);
  }

  // Launch-time tool scoping. If this agent was started with GRIP_TOOLS,
  // hand the daemon its scope spec as a control frame BEFORE any MCP
  // traffic, same channel/framing as the GRIP_FILE bind frame above.
  // Re-sent on every reconnect (runProxy re-runs), same as the bind frame.
  const toolsSpec = process.env.GRIP_TOOLS?.trim();
  if (toolsSpec) {
    sock.write(JSON.stringify({ grip: 'tools', value: toolsSpec }) + '\n');
    process.stderr.write(`[grip] proxy sent launch tool scope GRIP_TOOLS=${toolsSpec}\n`);
  }

  hookStdin();

  // Track in-flight request ids. On close we emit a typed error response
  // for each so the client never gets a silent -32000 hang.
  // id -> { JSON-RPC method, tool name for tools/call, could it change the document }.
  const inflight = new Map<string | number, { method: string; tool?: string; mayChange: boolean }>();

  const send = (h: Held) => { if (h.id !== undefined && h.tracked) inflight.set(h.id, h.tracked); sock.write(h.line + '\n'); };
  onStdinLine = (line: string) => {
    const h = parseLine(line);
    if (holding && h.isRequest) held.push(h);
    else send(h);
  };

  let holdTimer: NodeJS.Timeout | null = null;
  const release = () => {                        // send what was held, in order, to the daemon we are on
    holding = false;
    if (holdTimer) clearTimeout(holdTimer);
    for (const h of held.splice(0)) send(h);
  };
  if (holding) {                                 // we are on the new daemon
    if (restored) sock.write(JSON.stringify({ grip: 'restore', state: restored }) + '\n');
    restored = null;
    if (initLine) {
      const init = JSON.parse(initLine) as { id?: unknown };
      if (held.every((h) => h.line !== initLine)) sock.write(JSON.stringify({ ...init, id: REPLAY_ID + (++replays) }) + '\n');
    }
    if (initializedLine && held.every((h) => h.line !== initializedLine)) sock.write(initializedLine + '\n');
    process.stderr.write(`[grip] proxy: the bridge is back, sending ${held.length} held message(s)\n`);
    release();
    // the new version may offer other tools
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' }) + '\n');
  }

  // Parse responses from leader so we can untrack ids.
  let inBuf = '';
  sock.setEncoding('utf8');
  sock.on('data', (chunk: string) => {
    inBuf += chunk;
    let nl: number;
    while ((nl = inBuf.indexOf('\n')) >= 0) {
      const line = inBuf.slice(0, nl);
      inBuf = inBuf.slice(nl + 1);
      if (!line.trim()) continue;
      try {
        const msg = JSON.parse(line);
        if (msg && typeof msg.grip === 'string') {      // control frames are never MCP traffic
          if (msg.grip === 'restarting') {
            holding = true;
            holdTimer = setTimeout(() => { process.stderr.write('[grip] proxy: the announced restart did not happen, sending held calls\n'); release(); }, MAX_HOLD_MS);
            sock.write(JSON.stringify({ grip: 'holding' }) + '\n');
          } else if (msg.grip === 'state') {
            restored = msg.state;
          }
          continue;
        }
        if (msg && typeof msg.id === 'string' && msg.id.startsWith(REPLAY_ID)) continue;   // our own replayed initialize
        if (msg && msg.id !== undefined && (msg.result !== undefined || msg.error !== undefined)) {
          inflight.delete(msg.id);
        }
      } catch {}
      process.stdout.write(line + '\n');
    }
  });

  return new Promise<boolean>((resolve) => {
    let resolved = false;
    const settle = (retry: boolean, reason: string, code: string) => {
      if (resolved) return;
      resolved = true;
      process.stderr.write(`[grip] proxy: ${reason} (${inflight.size} inflight)\n`);
      // Tell the client about each dropped in-flight request with a typed
      // error so it can retry cleanly. Without this, MCP SDK surfaces a
      // generic -32000 Connection closed and the agent has no signal.
      for (const [id, { method, tool, mayChange }] of inflight) {
        // The daemon may have run the call before the socket dropped. Only a
        // call that cannot change the document is safe to repeat blindly.
        const maybeApplied = mayChange;
        const advice = maybeApplied
          ? `'${tool ?? method}' may already have been applied before the connection dropped: re-read before retrying (a blind retry can apply it twice)`
          : 'it does not change the document, so it is safe to retry';
        const errPayload = {
          jsonrpc: '2.0' as const,
          id,
          error: {
            code: -32000,
            message: `${code}: ${reason} (method=${method}${tool ? `, tool=${tool}` : ''}); ${advice}`,
            data: { code, method, tool, retry: true, maybeApplied },
          },
        };
        try { process.stdout.write(JSON.stringify(errPayload) + '\n'); } catch {}
      }
      inflight.clear();
      if (holdTimer) clearTimeout(holdTimer);
      // While holding, keep reading stdin into the queue until runProxy is called again for the new daemon.
      onStdinLine = !holding ? null : (l: string) => { const h = parseLine(l); if (h.isRequest) held.push(h); };
      try { sock.destroy(); } catch {}
      resolve(retry);
    };

    sock.on('close', () => settle(true, 'leader socket closed, re-detecting role', 'leader_dropped'));
    sock.on('error', (err) => settle(true, `socket error: ${err.message}`, 'socket_error'));
    process.stdin.on('end', () => {
      try { sock.end(); } catch {}
      settle(false, 'stdin closed, exiting', 'stdin_closed');
    });
  });
}
