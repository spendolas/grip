import { createServer, type Server as NetServer } from 'node:net';
import { existsSync, unlinkSync } from 'node:fs';
import { createSession, destroySession } from './mcp-server.js';
import { SocketTransport } from './socket-transport.js';
import type { PluginBridge } from './ws-server.js';
import type { McpSession } from './types.js';

// What a restart would lose, taken back from the shim that carried it across. Only well-formed fields.
function restoreSession(session: McpSession, state: unknown): void {
  const s = (state ?? {}) as { bind?: Record<string, unknown> | null; tools?: unknown; subscriptions?: Record<string, unknown> };
  if (s.bind && typeof s.bind === 'object') {
    const bind = Object.fromEntries(['key', 'uid', 'name', 'sessionId'].filter((k) => typeof s.bind![k] === 'string').map((k) => [k, s.bind![k]]));
    if (Object.keys(bind).length) { session.bind = bind; session.activeFileId = null; }
  }
  if (typeof s.tools === 'string') session.toolScopeSpec = s.tools;
  for (const k of ['selection', 'document', 'currentPage'] as const) if (s.subscriptions?.[k] === true) session.subscriptions[k] = true;
  process.stderr.write(`[grip] mcp ${session.id.slice(0, 8)} restored after restart\n`);
}

// Leader-side IPC server. Each accepted connection is a separate MCP
// session — the proxy on the other end forwards stdio JSON-RPC bytes
// straight through.

const PARSE_ERROR_THRESHOLD = 5;

interface Holder { socket: import('node:net').Socket; live: ReturnType<typeof createSession>; acked: () => void }

export class IpcServer {
  private server: NetServer;
  private holders = new Set<Holder>();          // shims that can keep calls back while we restart

  // Before a planned restart: ask each capable shim to stop sending, and wait until it says it has (what it
  // sent before that is answered as usual).
  async announceRestart(timeoutMs = 1000): Promise<void> {
    await Promise.all([...this.holders].map((h) => new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, timeoutMs);
      h.acked = () => { clearTimeout(timer); resolve(); };
      h.socket.write(JSON.stringify({ grip: 'restarting' }) + '\n');
    })));
  }

  // Last thing before exit: what each held session needs restored by the new daemon.
  async sendState(): Promise<void> {
    await Promise.all([...this.holders].map((h) => new Promise<void>((resolve) => {
      const { bind, toolScopeSpec, subscriptions } = h.live.session;
      const timer = setTimeout(resolve, 500);
      h.socket.write(JSON.stringify({ grip: 'state', state: { bind, tools: toolScopeSpec, subscriptions } }) + '\n', () => { clearTimeout(timer); resolve(); });
    })));
  }

  constructor(private path: string, private bridge: PluginBridge) {
    this.server = createServer((socket) => {
      // The front and the shims ask "is a bridge there?" by connecting and hanging up, every few seconds. Accepting
      // the connection is the whole answer; a session starts only when the other side says something.
      const early = () => { socket.destroy(); };              // a probe that is reset: nothing to clean up
      socket.on('error', early);
      const first = () => {
        if (!socket.readableLength) { socket.resume(); return; }   // hung up without a word
        socket.off('error', early);
        socket.off('readable', first);
        this.serve(socket);
        socket.resume();
      };
      socket.on('readable', first);
    });

    // Every shim is one connection; a same-user process opening hundreds must not be able to
    // make the daemon hold hundreds of sessions. Excess connections are dropped by the kernel.
    this.server.maxConnections = Number(process.env.GRIP_MAX_IPC ?? 128);
    this.server.on('error', (err: Error & { code?: string }) => {
      process.stderr.write(`[grip] ipc server error: ${err.code ?? err.message}\n`);
    });
  }

  private serve(socket: import('node:net').Socket): void {
    const live = createSession(this.bridge);
    const transport = new SocketTransport(socket);
    // Launch-time file binding: the shim forwards GRIP_FILE as a control
    // frame ahead of MCP traffic. Applied to this session so the agent is
    // routed to its file without ever calling a tool. Set before connect()
    // so it's ready when the transport starts reading.
    const holder: Holder = { socket, live, acked: () => {} };
    transport.onControl = (msg) => {
      if (msg.grip === 'hold-capable') {
        this.holders.add(holder);
        live.session.holdsOnRestart = true;
        // From here on, confirm each request as it arrives, so the shim never waits on one we did not get.
        socket.write(JSON.stringify({ grip: 'confirms' }) + '\n');
      } else if (msg.grip === 'holding') {
        holder.acked();
      } else if (msg.grip === 'state?') {                  // the front is about to hand this session over
        const { bind, toolScopeSpec, subscriptions } = live.session;
        socket.write(JSON.stringify({ grip: 'state', state: { bind, tools: toolScopeSpec, subscriptions } }) + '\n');
      } else if (msg.grip === 'restore') {
        restoreSession(live.session, msg.state);
      } else if (msg.grip === 'bind' && typeof msg.target === 'string') {
        this.bridge.bindFromLaunch(msg.target, live.session);
      } else if (msg.grip === 'tools' && typeof msg.value === 'string') {
        live.session.toolScopeSpec = msg.value;
        process.stderr.write(`[grip] mcp ${live.session.id.slice(0, 8)} tool scope -> ${msg.value}\n`);
      }
    };
    let cleaned = false;
    const cleanup = (reason: string) => {
      if (cleaned) return;
      cleaned = true;
      this.holders.delete(holder);
      destroySession(live);
      process.stderr.write(`[grip] ipc client gone (${live.session.id.slice(0, 8)}) ${reason}\n`);
    };

    // Hook the underlying socket — MCP SDK's server.connect() overrides
    // transport.onclose with its own handler, so we can't rely on that
    // path to fire destroySession. Direct socket events always fire.
    socket.on('close', () => cleanup('socket close'));
    socket.on('error', (err) => {
      process.stderr.write(`[grip] ipc socket error (${live.session.id.slice(0, 8)}): ${err.message}\n`);
    });

    // Watch parse errors. A flapping proxy that streams garbage frames
    // can otherwise peg V8 building stack traces. Drop the noisy peer.
    let parseErrors = 0;
    transport.onerror = (err) => {
      parseErrors++;
      process.stderr.write(`[grip] ipc parse error #${parseErrors} (${live.session.id.slice(0, 8)}): ${err.message}\n`);
      if (parseErrors >= PARSE_ERROR_THRESHOLD) {
        process.stderr.write(`[grip] dropping noisy ipc client (${live.session.id.slice(0, 8)})\n`);
        try { socket.destroy(); } catch {}
        cleanup('parse-error threshold');
      }
    };

    live.server.connect(transport).then(
      () => {
        const deliver = transport.onmessage;
        transport.onmessage = (m) => {
          if (live.session.holdsOnRestart && 'id' in m && 'method' in m) socket.write(JSON.stringify({ grip: 'got', id: m.id }) + '\n');
          deliver?.(m);
        };
        process.stderr.write(`[grip] ipc client attached (${live.session.id.slice(0, 8)})\n`);
      },
      (err: Error) => {
        process.stderr.write(`[grip] ipc connect failed: ${err.message}\n`);
        cleanup('connect-failed');
        socket.destroy();
      },
    );
  }

  async listen(): Promise<void> {
    return new Promise((resolve, reject) => {
      const start = (retried = false) => {
        const onErr = (err: Error & { code?: string }) => {
          if (err.code === 'EADDRINUSE' && !retried && existsSync(this.path)) {
            // Stale socket from a crashed leader. Remove and retry once.
            try { unlinkSync(this.path); } catch {}
            this.server.removeListener('error', onErr);
            start(true);
            return;
          }
          reject(err);
        };
        this.server.once('error', onErr);
        this.server.listen(this.path, () => {
          this.server.removeListener('error', onErr);
          process.stderr.write(`[grip] ipc server listening on ${this.path}\n`);
          resolve();
        });
      };
      start();
    });
  }

  close() {
    this.server.close();
    if (existsSync(this.path)) {
      try { unlinkSync(this.path); } catch {}
    }
  }
}
