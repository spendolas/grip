// One client's connection to the bridge over its IPC socket, shared by the two shims: the stdio one (proxy.ts,
// launched by the agent) and the direct-connection front (front.ts, at the HTTP address). It passes JSON-RPC
// through, and makes sure every request gets an answer:
//  - the bridge announced a restart: requests are held, then sent to the new bridge;
//  - the connection dropped: a typed error for what was in flight (re-read first if it could change the file);
//  - the bridge never confirmed a request arrived: a typed error instead of a silent hang;
//  - the bridge does not come back: a typed error for what was never sent (safe to retry).
import { connect, Socket } from 'node:net';
import { toolMayChangeDocument } from './methods.js';

const RETRY_DELAYS_MS = [50, 100, 200, 400, 800];
const REPLAY_ID = 'grip-replay-';
// A daemon that announced a restart and then did not restart must not strand the held calls.
const MAX_HOLD_MS = () => Number(process.env.GRIP_MAX_HOLD_MS ?? 30_000);
const ACK_MS = () => Number(process.env.GRIP_ACK_MS ?? 15_000);

interface Tracked { method: string; tool?: string; mayChange: boolean }
interface Held { line: string; id?: string | number; tracked?: Tracked }

async function tryConnect(path: string): Promise<Socket | null> {
  for (const delay of [0, ...RETRY_DELAYS_MS]) {
    if (delay) await new Promise((r) => setTimeout(r, delay));
    try {
      return await new Promise<Socket>((resolve, reject) => {
        const sock = connect(path);
        const onError = (err: Error) => { sock.destroy(); reject(err); };
        sock.once('error', onError);
        sock.once('connect', () => { sock.removeListener('error', onError); resolve(sock); });
      });
    } catch {
      // ignore and retry
    }
  }
  return null;
}

// What another process needs to go on with this client in our place (the front hands its sessions to a newer copy
// of itself, front.ts).
export interface Carried { init: string | null; initialized: string | null; state: unknown }

export interface LinkOptions {
  ipcPath: string;
  emit: (line: string) => void;                              // a line for the client
  launch?: { file?: string; tools?: string };                // binding and tool scope asked for at launch
  label: string;                                             // for the log
  resume?: Carried;                                          // go on where another link stopped
}

export class BridgeLink {
  private sock: Socket | null = null;
  private holding = false;
  private holdTimer: NodeJS.Timeout | null = null;
  private held: Held[] = [];                                 // not sent yet (restart, or not connected)
  private restored: unknown = null;                          // the old daemon's session state
  private initLine: string | null = null;                    // the client's handshake, replayed on reconnect
  private initializedLine: string | null = null;
  private connectedBefore = false;
  private replays = 0;
  private ended = false;
  private stopped = false;                                   // this process is about to exit (stop)
  private confirms = false;                                  // this daemon confirms each request it receives
  private inflight = new Map<string | number, Tracked>();
  private unconfirmed = new Map<string | number, NodeJS.Timeout>();

  private lines = 0;                                         // everything the client ever sent
  private onState: ((state: unknown) => void) | null = null;

  constructor(private readonly o: LinkOptions) {
    if (!o.resume) return;
    this.initLine = o.resume.init;
    this.initializedLine = o.resume.initialized;
    this.restored = o.resume.state;
    this.connectedBefore = true;                             // so the first connect replays the handshake
  }

  // Connected, and nothing is running or waiting.
  get quiet(): boolean { return !!this.sock && !this.holding && !this.inflight.size && !this.held.length; }
  get received(): number { return this.lines; }
  connects = 0;                                              // how often a bridge was reached

  // null: not a moment to move (busy, or the bridge is away).
  async carry(): Promise<Carried | null> {
    if (!this.quiet || !this.initLine || this.onState) return null;
    const answer = await new Promise<{ state: unknown } | null>((resolve) => {
      const timer = setTimeout(() => resolve(null), 1000);
      this.onState = (state) => { clearTimeout(timer); resolve({ state }); };
      this.sock!.write(JSON.stringify({ grip: 'state?' }) + '\n');
    });
    this.onState = null;
    return answer && this.quiet ? { init: this.initLine, initialized: this.initializedLine, state: answer.state } : null;
  }

  get restarting(): boolean { return this.holding; }
  get waiting(): number { return this.held.length; }

  // A line from the client.
  push(line: string): void {
    this.lines++;
    const h = this.parse(line);
    if (!h.isRequest) { this.sock?.write(line + '\n'); return; }   // a reply to the daemon: only that daemon wants it
    if (this.stopped) { this.held.push(h); this.failHeld(); }
    else if (this.holding || !this.sock) this.held.push(h);
    else this.send(h);
  }

  // Connect and serve until the socket drops (true: call run again) or the client is gone (false).
  async run(): Promise<boolean> {
    const sock = await tryConnect(this.o.ipcPath);
    if (this.ended) { sock?.destroy(); return false; }
    if (!sock) return true;
    this.attach(sock);
    return new Promise<boolean>((resolve) => {
      let done = false;
      const settle = (reason: string, code: string) => {
        if (done) return;
        done = true;
        this.dropped(reason, code);
        try { sock.destroy(); } catch {}
        resolve(!this.ended);
      };
      sock.on('close', () => settle('leader socket closed, re-detecting role', 'leader_dropped'));
      sock.on('error', (err) => settle(`socket error: ${err.message}`, 'socket_error'));
    });
  }

  // The client is gone for good.
  end(): void {
    if (this.ended) return;
    this.ended = true;
    for (const t of this.unconfirmed.values()) clearTimeout(t);
    this.unconfirmed.clear();
    if (this.holdTimer) clearTimeout(this.holdTimer);
    try { this.sock?.end(); } catch {}
  }

  // This process is about to exit: answer everything that waits, and everything that still comes in.
  stop(): void {
    if (this.ended) return;
    const sock = this.sock;                                  // still connected to a bridge that takes no new connections
    this.stopped = true;
    this.dropped('grip has not been reachable for a long while and this connection is closing', 'leader_dropped');
    this.failHeld();
    this.end();
    sock?.destroy();
  }

  // No daemon came: what was never sent is safe to retry.
  failHeld(): void {
    for (const h of this.held) {
      if (h.id !== undefined) this.error(h.id, 'daemon_unavailable', 'grip is not running; this call was not sent, so it is safe to retry', false);
    }
    this.held = [];
    this.holding = false;
  }

  private attach(sock: Socket): void {
    this.sock = sock;
    this.connects++;
    this.confirms = false;
    process.stderr.write(`[grip] ${this.o.label} attached to leader at ${this.o.ipcPath}\n`);
    // Tells the daemon it may announce restarts to us. A daemon that does not know the frame ignores it.
    sock.write(JSON.stringify({ grip: 'hold-capable' }) + '\n');
    // Launch-time file binding and tool scope go in BEFORE any MCP traffic, on every (re)connect.
    if (this.o.launch?.file) {
      sock.write(JSON.stringify({ grip: 'bind', target: this.o.launch.file }) + '\n');
      process.stderr.write(`[grip] ${this.o.label} sent launch bind ${this.o.launch.file}\n`);
    }
    if (this.o.launch?.tools) {
      sock.write(JSON.stringify({ grip: 'tools', value: this.o.launch.tools }) + '\n');
      process.stderr.write(`[grip] ${this.o.label} sent launch tool scope ${this.o.launch.tools}\n`);
    }

    let inBuf = '';
    sock.setEncoding('utf8');
    sock.on('data', (chunk: string) => {
      inBuf += chunk;
      let nl: number;
      while ((nl = inBuf.indexOf('\n')) >= 0) {
        const line = inBuf.slice(0, nl);
        inBuf = inBuf.slice(nl + 1);
        if (line.trim()) this.fromDaemon(line);
      }
    });

    const again = this.connectedBefore;
    this.connectedBefore = true;
    if (again) {                                             // a new daemon knows nothing about this client
      if (this.restored) sock.write(JSON.stringify({ grip: 'restore', state: this.restored }) + '\n');
      this.restored = null;
      const queued = (l: string) => this.held.some((h) => h.line === l);
      if (this.initLine && !queued(this.initLine)) {
        sock.write(JSON.stringify({ ...JSON.parse(this.initLine), id: REPLAY_ID + (++this.replays) }) + '\n');
        if (this.initializedLine && !queued(this.initializedLine)) sock.write(this.initializedLine + '\n');
      }
      process.stderr.write(`[grip] ${this.o.label}: the bridge is back, sending ${this.held.length} held message(s)\n`);
    }
    this.release();
    // the new version may offer other tools
    if (again) this.o.emit(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' }));
  }

  private fromDaemon(line: string): void {
    try {
      const msg = JSON.parse(line);
      if (msg && typeof msg.grip === 'string') {             // control frames are never MCP traffic
        if (msg.grip === 'restarting') {
          this.holding = true;
          this.holdTimer = setTimeout(() => { process.stderr.write(`[grip] ${this.o.label}: the announced restart did not happen, sending held calls\n`); this.release(); }, MAX_HOLD_MS());
          this.sock?.write(JSON.stringify({ grip: 'holding' }) + '\n');
        } else if (msg.grip === 'state') {
          if (this.holding) this.restored = msg.state;       // a restart; otherwise only an answer to carry()
          this.onState?.(msg.state);
        } else if (msg.grip === 'confirms') {
          this.confirms = true;
        } else if (msg.grip === 'got') {
          this.confirmed(msg.id);
        }
        return;
      }
      if (msg && typeof msg.id === 'string' && msg.id.startsWith(REPLAY_ID)) return;   // our own replayed initialize
      if (msg && msg.id !== undefined && (msg.result !== undefined || msg.error !== undefined)) {
        this.confirmed(msg.id);
        this.inflight.delete(msg.id);
      }
    } catch {}
    this.o.emit(line);
  }

  private confirmed(id: string | number): void {
    clearTimeout(this.unconfirmed.get(id));
    this.unconfirmed.delete(id);
  }

  private send(h: Held): void {
    if (h.id !== undefined && h.tracked) {
      const { id, tracked } = h;
      this.inflight.set(id, tracked);
      if (this.confirms) {
        this.unconfirmed.set(id, setTimeout(() => {
          this.unconfirmed.delete(id);
          if (!this.inflight.delete(id)) return;
          this.error(id, 'not_received', `grip did not confirm it received '${tracked.tool ?? tracked.method}'; ${advice(tracked)}`, tracked.mayChange);
        }, ACK_MS()));
      }
    }
    this.sock!.write(h.line + '\n');
  }

  private release(): void {
    this.holding = false;
    if (this.holdTimer) clearTimeout(this.holdTimer);
    for (const h of this.held.splice(0)) this.send(h);
  }

  // Tell the client about each request that was in flight, so it can retry cleanly instead of seeing a bare
  // "Connection closed".
  private dropped(reason: string, code: string): void {
    this.sock = null;
    if (this.holdTimer) clearTimeout(this.holdTimer);
    for (const t of this.unconfirmed.values()) clearTimeout(t);
    this.unconfirmed.clear();
    if (this.ended) return;
    process.stderr.write(`[grip] ${this.o.label}: ${reason} (${this.inflight.size} inflight)\n`);
    for (const [id, t] of this.inflight) {
      this.error(id, code, `${reason} (method=${t.method}${t.tool ? `, tool=${t.tool}` : ''}); ${advice(t)}`, t.mayChange, t);
    }
    this.inflight.clear();
  }

  private error(id: string | number, code: string, message: string, maybeApplied: boolean, t?: Tracked): void {
    const error = { code: -32000, message: `${code}: ${message}`, data: { code, method: t?.method, tool: t?.tool, retry: true, maybeApplied } };
    this.o.emit(JSON.stringify({ jsonrpc: '2.0', id, error }));
  }

  // `isRequest` = carries a method (a request or notification from the client, not a reply to the daemon).
  private parse(line: string): Held & { isRequest: boolean } {
    try {
      const msg = JSON.parse(line);
      if (!msg || typeof msg.method !== 'string') return { line, isRequest: false };
      if (msg.method === 'initialize') this.initLine = line;
      if (msg.method === 'notifications/initialized') this.initializedLine = line;
      if (msg.id === undefined) return { line, isRequest: true };
      const tool = msg.method === 'tools/call' && typeof msg.params?.name === 'string' ? msg.params.name : undefined;
      const mayChange = msg.method === 'tools/call' && toolMayChangeDocument(tool, msg.params?.arguments);
      return { line, isRequest: true, id: msg.id, tracked: { method: msg.method, tool, mayChange } };
    } catch {
      return { line, isRequest: true };                      // not JSON: still forwarded
    }
  }
}

// The daemon may have run the call before the connection dropped. Only a call that cannot change the document
// is safe to repeat blindly.
function advice(t: Tracked): string {
  return t.mayChange
    ? `'${t.tool ?? t.method}' may already have been applied: re-read before retrying (a blind retry can apply it twice)`
    : 'it does not change the document, so it is safe to retry';
}
