// The glue between the pure RestartCoordinator (update-restart.ts) and the real daemon: it reads the load, shows the
// toasts in Figma, writes the pending marker, installs and restarts. All the decisions are the coordinator's.
//
// Everything outside it is injected (the bridge, the install step, the restart, the clock), so test/update-flow.mjs
// drives a whole update with a fake plugin and a fake clock.
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  RestartCoordinator, DEFAULT_RESTART_CONFIG, createToastSlots,
  type Intent, type Load, type PendingMarker, type RestartConfig, type RestartEvent, type ToastEnd,
} from './update-restart.js';

export interface FlowBridge {
  restartLoad(): { running: number; files: Map<string, { sessionId: string; toasts: boolean }> };
  toastShow(sessionId: string, toastId: string, message: string, button: string | null, timeoutMs: number | null): boolean;
  toastCancel(sessionId: string, toastId: string): void;
  sendTo(sessionId: string, msg: Record<string, unknown>): void;
  pushUpdate(sessionId: string, force?: boolean): void;
  on(ev: string, fn: (...a: any[]) => void): unknown;
  off(ev: string, fn: (...a: any[]) => void): unknown;
}

export type InstallOutcome = { ok: true } | { ok: false; reason: string };

export interface FlowDeps {
  bridge: FlowBridge;
  current: string;                                 // the version this daemon runs
  pendingPath: string;                             // update-pending.json
  install(version: string): Promise<InstallOutcome>;
  restart(cut: number): void;                      // write the "back" marker's cut count and restart the daemon
  extraRunning?: () => number;                     // bridge-side tool calls in flight (not in the plugin queues)
  cfg?: Partial<RestartConfig>;
  now?: () => number;
  tickMs?: number;                                 // 0 = no timer, the test calls tick()
  log?: (line: string) => void;
}

// Toast lifetimes: a button toast stays until answered; the herald and results are brief.
const HERALD_MS = 10_000;
const RESULT_MS = 6_000;

export class UpdateFlow {
  private co: RestartCoordinator;
  private timer: ReturnType<typeof setInterval> | null = null;
  private fileSession = new Map<string, string>();     // file -> window its toast goes to
  private ends = new Map<string, (r: ToastEnd) => void>();
  private toastSeq = 0;
  private slots;
  private now: () => number;
  private seenFiles = new Map<string, string>();       // file -> newest window, to tell joined from gone
  private version = '';

  constructor(private readonly d: FlowDeps) {
    this.now = d.now ?? Date.now;
    this.co = new RestartCoordinator({ ...DEFAULT_RESTART_CONFIG, ...d.cfg }, d.current);
    this.slots = createToastSlots(
      (file, text, button, onEnd) => this.show(file, text, button, onEnd),
      (ev) => this.event(ev),
    );
    d.bridge.on('toast-end', this.onToastEnd);
    d.bridge.on('session-change', this.onSessions);
    this.seenFiles = this.filesNow();
  }

  get phase() { return this.co.state; }

  dispose(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.d.bridge.off('toast-end', this.onToastEnd);
    this.d.bridge.off('session-change', this.onSessions);
  }

  // The click on the purple strip. Returns what to tell that strip.
  start(version: string, sessionId: string): 'pending' {
    this.version = version;
    this.apply(this.co.start(version, this.load(), this.now()));
    this.arm();
    this.d.bridge.sendTo(sessionId, { type: 'update_result', status: 'pending' });
    return 'pending';
  }

  // The daemon came up with update-pending.json on disk: the wait resumes.
  resume(): boolean {
    const m = this.readPending();
    if (!m) return false;
    this.version = m.version;
    this.apply(this.co.resume(m, this.load(), this.now()));
    this.arm();
    return true;
  }

  tick(): void {
    this.apply(this.co.tick(this.load(), this.now()));
    if (this.co.state === 'done' || this.co.state === 'new') this.disarm();
  }

  // ---- internals ----

  private load(): Load {
    const l = this.d.bridge.restartLoad();
    this.fileSession = new Map([...l.files].map(([f, v]) => [f, v.sessionId]));
    return { running: l.running + (this.d.extraRunning?.() ?? 0), files: [...l.files.keys()] };
  }

  private filesNow(): Map<string, string> {
    return new Map([...this.d.bridge.restartLoad().files].map(([f, v]) => [f, v.sessionId]));
  }

  private arm(): void {
    if (this.timer || !(this.d.tickMs ?? 700)) return;
    this.timer = setInterval(() => { try { this.tick(); } catch (e) { this.d.log?.(`update flow tick: ${(e as Error).message}`); } }, this.d.tickMs ?? 700);
    (this.timer as { unref?: () => void }).unref?.();
  }
  private disarm(): void { if (this.timer) clearInterval(this.timer); this.timer = null; }

  private event(ev: RestartEvent): void { this.apply(this.co.event(ev, this.load(), this.now())); }

  // A window came, went or was replaced. Replacement = same file, new window: the toast moves with it.
  private onSessions = (): void => {
    // 'done' still matters: a window that was closed while the wait ended is told the outcome when it comes back
    if (this.co.state === 'new') { this.seenFiles = this.filesNow(); return; }
    const now = this.filesNow();
    const intents: Intent[] = [];
    const load = this.load();
    for (const [file, sid] of now) if (this.seenFiles.get(file) !== sid) intents.push(...this.co.event({ type: 'window-joined', file }, load, this.now()));
    for (const file of this.seenFiles.keys()) if (!now.has(file)) intents.push(...this.co.event({ type: 'window-gone', file }, load, this.now()));
    this.seenFiles = now;
    this.apply(intents);
  };

  private onToastEnd = (e: { toastId: string; reason: string }): void => {
    const fn = this.ends.get(e.toastId);
    if (!fn) return;
    this.ends.delete(e.toastId);
    fn(e.reason as ToastEnd);
  };

  private show(file: string, text: string, button: string | null, onEnd: (r: ToastEnd) => void) {
    const sid = this.fileSession.get(file);
    const toastId = `upd-${++this.toastSeq}`;
    if (!sid) return { cancel() {} };
    const timeout = button ? null : /^.{0,3}Grip is updating/.test(text) ? HERALD_MS : RESULT_MS;
    this.d.bridge.toastShow(sid, toastId, text, button, timeout);
    this.ends.set(toastId, onEnd);
    return { cancel: () => { this.ends.delete(toastId); this.d.bridge.toastCancel(sid, toastId); } };
  }

  private apply(intents: Intent[]): void {
    for (const i of intents) {
      switch (i.kind) {
        case 'toast': case 'clear-toasts': case 'drop-toast': this.slots.apply(i); break;
        case 'persist-pending': this.writePending(i.marker); break;
        case 'drop-pending': this.dropPending(); break;
        case 'install-now':
          void this.d.install(this.version).then(
            (r) => this.event(r.ok ? { type: 'installed' } : { type: 'install-failed', reason: r.reason }),
            (e: Error) => this.event({ type: 'install-failed', reason: e.message }),
          );
          break;
        case 'restart-now':
          // Strips that sent the click poll for the bridge fast once told it is going away.
          for (const sid of new Set(this.fileSession.values())) this.d.bridge.sendTo(sid, { type: 'update_result', status: 'updated', restart: 'scheduled' });
          this.d.restart(i.cut);
          break;
        case 'done': this.finished(i.how); break;
      }
    }
  }

  private finished(how: string): void {
    // The restart follows and can take a few seconds: keep ticking so the dots keep moving until this process goes.
    if (how === 'installed' || how === 'forced') return;
    this.disarm();
    // The wait ended without an update: every strip goes back to the offer.
    for (const sid of new Set(this.fileSession.values())) {
      this.d.bridge.sendTo(sid, { type: 'update_result', status: 'ended' });
      this.d.bridge.pushUpdate(sid, true);
    }
  }

  private readPending(): PendingMarker | null {
    try {
      const j = JSON.parse(readFileSync(this.d.pendingPath, 'utf8'));
      if (typeof j?.version === 'string' && Number.isFinite(j.startedAt)) return { version: j.version, startedAt: Number(j.startedAt) };
    } catch { /* none */ }
    return null;
  }
  private writePending(m: PendingMarker): void {
    try {
      mkdirSync(dirname(this.d.pendingPath), { recursive: true });
      const tmp = `${this.d.pendingPath}.tmp`;
      writeFileSync(tmp, JSON.stringify(m) + '\n', { mode: 0o600 });
      renameSync(tmp, this.d.pendingPath);
    } catch { /* advisory: a crash then forgets the wait */ }
  }
  private dropPending(): void { try { rmSync(this.d.pendingPath, { force: true }); } catch { /* ignore */ } }
}
