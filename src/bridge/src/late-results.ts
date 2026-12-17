// Calls that ran past their budget. Figma cannot abort them, so the bridge keeps a record and, when the
// plugin finally answers, the answer: get_result and wait_idle read it. Memory only, small and short-lived.
import { EventEmitter } from 'node:events';

export type LateState = 'running' | 'done' | 'failed' | 'lost';

export interface LateEntry {
  callId: string;
  id: string;               // the full request id on the wire
  method: string;
  mcpId: string;            // only this agent gets the result
  sessionId: string;        // plugin window the call was sent to
  fileId: string;
  startedAt: number;
  budgetMs: number;
  state: LateState;
  finishedAt?: number;
  result?: unknown;
  error?: string;
  note?: string;
  bytes: number;
  logs: string[];
}

export class LateResults extends EventEmitter {
  private entries = new Map<string, LateEntry>();
  private readonly maxEntries: number;
  private readonly maxBytes: number;
  private readonly ttlMs: number;

  constructor(opts: { maxEntries?: number; maxBytes?: number; ttlMs?: number } = {}) {
    super();
    this.maxEntries = opts.maxEntries ?? Number(process.env.GRIP_LATE_RESULT_MAX ?? 20);
    this.maxBytes = opts.maxBytes ?? Number(process.env.GRIP_LATE_RESULT_BYTES ?? 5 * 1024 * 1024);
    this.ttlMs = opts.ttlMs ?? Number(process.env.GRIP_LATE_RESULT_TTL_MS ?? 10 * 60_000);
    this.setMaxListeners(0);
  }

  add(e: Omit<LateEntry, 'state' | 'bytes' | 'logs'> & { logs?: string[] }): void {
    this.entries.set(e.callId, { ...e, state: 'running', bytes: 0, logs: [...(e.logs ?? [])] });
    this.prune();
  }

  get(callId: string): LateEntry | undefined {
    this.prune();
    return this.entries.get(callId);
  }

  // The late reply for a full request id. Returns the entry it settled.
  settle(id: string, r: { result?: unknown; error?: string; note?: string; bytes?: number }): LateEntry | undefined {
    const e = this.entries.get(id.slice(0, 8));
    if (!e || e.id !== id || e.state !== 'running') return undefined;
    e.state = r.error !== undefined ? 'failed' : 'done';
    e.finishedAt = Date.now();
    const tooBig = (r.bytes ?? 0) > this.maxBytes;
    e.result = tooBig ? undefined : r.result;
    e.error = r.error;
    e.note = tooBig ? 'The call finished, but its result was too large to keep. Re-read the document.' : r.note;
    e.bytes = tooBig ? 0 : r.bytes ?? 0;
    this.prune(e.callId);
    this.emit('change');
    return e;
  }

  log(id: string, line: string): void {
    const e = this.entries.get(id.slice(0, 8));
    if (!e || e.id !== id) return;
    e.logs.push(line);
    if (e.logs.length > 200) e.logs.shift();
  }

  // The plugin window is gone: its running calls will never answer.
  lose(sessionId: string): void {
    let changed = false;
    for (const e of this.entries.values()) {
      if (e.sessionId !== sessionId || e.state !== 'running') continue;
      e.state = 'lost';
      e.finishedAt = Date.now();
      e.note = 'The Figma plugin reconnected or closed before the call answered: the outcome is unknown. Re-read the document.';
      changed = true;
    }
    if (changed) this.emit('change');
  }

  running(match: (e: LateEntry) => boolean): LateEntry[] {
    this.prune();
    return [...this.entries.values()].filter((e) => e.state === 'running' && match(e));
  }

  // Age out, then drop the oldest beyond the count and byte caps (`keep` is never the one dropped).
  private prune(keep?: string): void {
    const now = Date.now();
    for (const [k, e] of this.entries) if (now - (e.finishedAt ?? e.startedAt) > this.ttlMs) this.entries.delete(k);
    let bytes = 0;
    for (const e of this.entries.values()) bytes += e.bytes;
    for (const [k, e] of this.entries) {
      if (this.entries.size <= this.maxEntries && bytes <= this.maxBytes) break;
      if (k === keep) continue;
      bytes -= e.bytes;
      this.entries.delete(k);
    }
  }
}
