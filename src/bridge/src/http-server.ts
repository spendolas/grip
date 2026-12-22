import { createServer, type Server as HttpNetServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { randomUUID as uuid } from 'node:crypto';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createSession, destroySession, type LiveSession } from './mcp-server.js';
import { clip, type PluginBridge } from './ws-server.js';

// Direct HTTP MCP transport for the daemon. Clients (Claude Code, desktop
// agent apps, any MCP client) connect to http://127.0.0.1:<port>/mcp by URL — NO per-process shim,
// NO IPC hop. This removes the class of stall where a shim died mid-call and
// the agent hung with no counterparty to emit an error: over HTTP the client
// talks to the long-lived daemon directly, and a dead daemon is an instant
// connection error, not a silent 142s hang.
//
// Each MCP session gets its own StreamableHTTPServerTransport (stateful mode)
// wired to a transport-agnostic createSession() — the identical LiveSession
// the IPC and stdio paths use, so routing/binding/rate-limits are shared and
// HTTP sessions are counted by activeSessionCount() (keeps the daemon warm).

const SESSION_IDLE_MS = Number(process.env.GRIP_HTTP_IDLE_MS ?? 5 * 60_000);   // reap a session with no activity this long
const PENDING_GRACE_MS = Number(process.env.GRIP_HTTP_PENDING_MS ?? 60_000);   // reap a session that never finished initialize
// A session that holds a file binding is kept much longer: the binding lives only in memory, so reaping an
// idle-but-bound session made the agent's next call 404, re-initialize, and then fail with ambiguous_active_file.
const BOUND_IDLE_MS = Number(process.env.GRIP_HTTP_BOUND_IDLE_MS ?? 4 * 3600_000);
const SWEEP_MS = Number(process.env.GRIP_HTTP_SWEEP_MS ?? 60_000);             // how often the reaper runs

// What sits behind one HTTP session: a session in this process (the daemon), or a link to the bridge (the
// front, front.ts).
export interface Endpoint {
  bound(): boolean;                                   // has a file binding worth keeping while idle
  connect(transport: StreamableHTTPServerTransport): Promise<void>;
  destroy(): void;
}
export interface Launch { tools?: string; file?: string }
export type EndpointFactory = (launch: Launch) => Endpoint;

function localSessions(bridge: PluginBridge): EndpointFactory {
  return ({ tools, file }) => {
    // createSession is transport-agnostic — identical to the IPC/stdio path.
    const live: LiveSession = createSession(bridge);
    if (tools) live.session.toolScopeSpec = tools;
    // Launch-time file binding over HTTP (the GRIP_FILE equivalent), through the same bindFromLaunch path.
    if (file) bridge.bindFromLaunch(file, live.session);
    return { bound: () => !!live.session.bind, connect: (t) => live.server.connect(t), destroy: () => destroySession(live) };
  };
}

interface HttpSession {
  transport: StreamableHTTPServerTransport;
  live: Endpoint;
  lastActivity: number;
}

// A session created for a new POST but not yet initialized. If initialize
// never completes (health probe, malformed body, aborted/retried handshake),
// onsessioninitialized never fires and the LiveSession would otherwise leak —
// createSession already pushed it to liveSessions, pinning the daemon warm.
// We hold it here so onclose, the sweep, and shutdown can all reap it.
interface PendingSession {
  transport: StreamableHTTPServerTransport;
  live: Endpoint;
  createdAt: number;
}

// The MCP endpoint is loopback-only, but a web page can still reach it: DNS rebinding makes
// an attacker's hostname resolve to 127.0.0.1 (the request then carries THEIR Host), and a
// page on any site can send cross-origin requests. Both give full tool access, including
// run_script, so refuse any request whose Host is not a loopback name or whose Origin is a
// web origin. Native MCP clients send no Origin.
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

// Env overrides exist for tests.
const MAX_HTTP_SESSIONS = Number(process.env.GRIP_MAX_HTTP_SESSIONS ?? 64);
const MAX_HTTP_PENDING = Number(process.env.GRIP_MAX_HTTP_PENDING ?? 16);

export function hostAllowed(host: string | undefined): boolean {
  if (typeof host !== 'string' || host === '') return false;
  try { return LOOPBACK_HOSTS.has(new URL(`http://${host}`).hostname); } catch { return false; }
}

export function originAllowed(origin: string | undefined): boolean {
  if (origin === undefined) return true;
  try {
    const u = new URL(origin);
    return (u.protocol === 'http:' || u.protocol === 'https:') && LOOPBACK_HOSTS.has(u.hostname);
  } catch { return false; }
}

export class HttpServer {
  private server: HttpNetServer;
  private sessions = new Map<string, HttpSession>();
  private pending = new Set<PendingSession>();
  private sweepTimer?: NodeJS.Timeout;
  private refusedAt = 0;

  private endpoint: EndpointFactory;

  constructor(private port: number, source: PluginBridge | EndpointFactory) {
    this.endpoint = typeof source === 'function' ? source : localSessions(source);
    this.server = createServer((req, res) => this.onRequest(req, res));
    this.server.on('error', (err: Error & { code?: string }) => {
      process.stderr.write(`[grip] http server error: ${err.code ?? err.message}\n`);
    });
  }

  private onRequest(req: IncomingMessage, res: ServerResponse) {
    if (!hostAllowed(req.headers.host) || !originAllowed(req.headers.origin)) {
      const now = Date.now();
      if (now - this.refusedAt >= 1000) {
        this.refusedAt = now;
        process.stderr.write(`[grip] http request refused (host ${clip(req.headers.host, 80)}, origin ${clip(req.headers.origin, 100)})\n`);
      }
      res.writeHead(403, { 'content-type': 'text/plain' }).end('forbidden\n');
      return;
    }
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (url.pathname !== '/mcp') {
      // Cheap liveness probe; everything else 404s.
      if (req.method === 'GET' && url.pathname === '/') {
        res.writeHead(200, { 'content-type': 'text/plain' }).end('grip ok\n');
      } else {
        res.writeHead(404).end();
      }
      return;
    }
    const handler =
      req.method === 'POST' ? this.handlePost(req, res)
      : req.method === 'GET' || req.method === 'DELETE' ? this.handleSession(req, res)
      : Promise.resolve(res.writeHead(405).end());
    handler.catch((err: Error) => {
      process.stderr.write(`[grip] http request error: ${err.message}\n`);
      if (!res.headersSent) res.writeHead(500).end();
    });
  }

  // POST /mcp — an existing session (mcp-session-id header) or a new one
  // (no header → an initialize request; the transport mints the sessionId).
  private async handlePost(req: IncomingMessage, res: ServerResponse) {
    const sid = req.headers['mcp-session-id'];
    if (typeof sid === 'string') {
      const entry = this.sessions.get(sid);
      if (!entry) { res.writeHead(404).end('unknown mcp-session-id'); return; }
      entry.lastActivity = Date.now();
      return entry.transport.handleRequest(req, res);
    }
    // Bound what an unauthenticated client can make the daemon hold: every initialize
    // creates a LiveSession, and nothing here can tell a real agent from a loop.
    if (this.sessions.size >= MAX_HTTP_SESSIONS || this.pending.size >= MAX_HTTP_PENDING) {
      process.stderr.write(`[grip] http session refused: ${this.sessions.size} sessions, ${this.pending.size} pending\n`);
      res.writeHead(503, { 'content-type': 'text/plain', 'retry-after': '10' }).end('too many sessions\n');
      return;
    }
    // New session. The transport clobbers Transport.onclose in connect(), so teardown is driven off
    // onsessionclosed (DELETE) + a chained onclose + the idle sweep, mirroring ipc-server's pattern.
    // Tool scoping and launch binding come from the query of the initialize request (?tools=, ?file=). Read only
    // here, never on a reused mcp-session-id, so a later POST can't clobber them.
    const params = new URL(req.url ?? '/', 'http://localhost').searchParams;
    const live = this.endpoint({ tools: params.get('tools') ?? undefined, file: params.get('file') ?? undefined });
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => uuid(),
      onsessioninitialized: (id) => {
        this.pending.delete(pend);                       // graduated → tracked by id
        this.sessions.set(id, { transport, live, lastActivity: Date.now() });
        process.stderr.write(`[grip] http session ${id.slice(0, 8)} initialized (${this.sessions.size} http)\n`);
      },
      onsessionclosed: (id) => this.cleanup(id, 'client DELETE'),
    });
    // Register as pending BEFORE any await, so a connection that dies during
    // connect()/handleRequest() is still reapable by onclose or the sweep.
    const pend: PendingSession = { transport, live, createdAt: Date.now() };
    this.pending.add(pend);
    const serverOnClose = transport.onclose;
    transport.onclose = () => {
      serverOnClose?.();
      if (transport.sessionId) this.cleanup(transport.sessionId, 'transport close');
      else this.reapPending(pend, 'transport close before init');
    };
    try {
      await live.connect(transport);
      return await transport.handleRequest(req, res);
    } catch (err) {
      // connect/handshake threw before onclose could wire up — reap now.
      this.reapPending(pend, 'init error');
      throw err;
    }
  }

  // Destroy a never-initialized session's LiveSession (idempotent).
  private reapPending(pend: PendingSession, reason: string) {
    if (!this.pending.delete(pend)) return;
    try { pend.live.destroy(); } catch {}
    try { void pend.transport.close(); } catch {}
    process.stderr.write(`[grip] http pending session reaped (${reason})\n`);
  }

  // GET (SSE stream) / DELETE (teardown) — must carry a known session id.
  private async handleSession(req: IncomingMessage, res: ServerResponse) {
    const sid = req.headers['mcp-session-id'];
    const entry = typeof sid === 'string' ? this.sessions.get(sid) : undefined;
    if (!entry) { res.writeHead(400).end('missing or unknown mcp-session-id'); return; }
    entry.lastActivity = Date.now();
    return entry.transport.handleRequest(req, res);
  }

  private cleanup(sessionId: string, reason: string) {
    const entry = this.sessions.get(sessionId);
    if (!entry) return;
    this.sessions.delete(sessionId);
    try { entry.live.destroy(); } catch {}
    try { void entry.transport.close(); } catch {}
    process.stderr.write(`[grip] http session ${sessionId.slice(0, 8)} gone (${reason}), ${this.sessions.size} left\n`);
  }

  sessionCount(): number {
    return this.sessions.size;
  }

  // Resolves true if listening, false if the port was taken (daemon keeps
  // running WS+IPC without HTTP rather than dying — the WS port is the real
  // single-instance lock). Rejects only on unexpected errors.
  listen(): Promise<boolean> {
    return new Promise((resolve, reject) => {
      const onErr = (err: Error & { code?: string }) => {
        this.server.removeListener('error', onErr);
        if (err.code === 'EADDRINUSE') {
          process.stderr.write(`[grip] http port ${this.port} in use; skipping HTTP transport\n`);
          resolve(false);
        } else {
          reject(err);
        }
      };
      this.server.once('error', onErr);
      this.server.listen(this.port, '127.0.0.1', () => {
        this.server.removeListener('error', onErr);
        process.stderr.write(`[grip] http server listening on 127.0.0.1:${this.port}/mcp\n`);
        // Reap sessions whose client vanished without a DELETE, so a leaked
        // LiveSession can't pin the daemon alive (activeSessionCount) forever.
        this.sweepTimer = setInterval(() => {
          const now = Date.now();
          for (const [id, e] of this.sessions) {
            if (now - e.lastActivity > (e.live.bound() ? BOUND_IDLE_MS : SESSION_IDLE_MS)) this.cleanup(id, e.live.bound() ? 'idle (bound)' : 'idle');
          }
          // Backstop for the leak: any session still un-initialized past the
          // grace never will be — reap it even if onclose never fired.
          for (const p of this.pending) {
            if (now - p.createdAt > PENDING_GRACE_MS) this.reapPending(p, 'pending timeout');
          }
        }, SWEEP_MS);
        this.sweepTimer.unref();
        resolve(true);
      });
    });
  }

  close() {
    if (this.sweepTimer) clearInterval(this.sweepTimer);
    for (const [id] of this.sessions) this.cleanup(id, 'daemon shutdown');
    for (const p of [...this.pending]) this.reapPending(p, 'daemon shutdown');
    try { this.server.close(); } catch {}
  }
}
