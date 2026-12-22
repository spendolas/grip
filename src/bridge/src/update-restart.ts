// When may an update the user asked for install and restart the daemon, and what do we tell them meanwhile?
//
// PURE: no timers, no I/O, no clock of its own. The caller feeds it the time, the load and what happened, and
// carries out the intents it returns. That makes every case testable with a fake clock (test/update-restart.mjs)
// and lets a simulator drive the same code in Figma (scripts/sim/).
//
// Flow:
//   click update, nothing running -> "Grip is updating" for 3 s -> install -> restart -> "Grip is back" (new daemon)
//   click update, calls running   -> ONE waiting toast with "Update now". It installs at the first moment nothing
//                                    has run for 30 s. "Update now" asks "Cut N running calls and restart?";
//                                    "Yes, restart now" installs at once. Closing the waiting toast cancels.
//   30 minutes of waiting         -> gives up.
// Calls are never held. A call that shows up during the 3 s announcement puts an unforced update back to waiting:
// nothing is cut without a yes.
//
// Windows: Figma replaces plugin windows every few minutes, so one going away means nothing by itself. A new window
// of a file gets the current toast. Only when NO window at all is left for 15 s is the update cancelled; the next
// window to appear is told so, once.

export interface RestartConfig {
  quietMs: number;      // nothing running or queued for this long
  giveUpMs: number;     // from the click
  confirmMs: number;    // the confirm toast waits this long for an answer
  dotsMs: number;       // the trailing dots step this often
  heraldMs: number;     // "Grip is updating" is shown this long before the install
  graceMs: number;      // no window at all for this long = Figma is gone
}
export const DEFAULT_RESTART_CONFIG: RestartConfig = {
  quietMs: 30_000, giveUpMs: 30 * 60_000, confirmMs: 10_000, dotsMs: 700, heraldMs: 3000, graceMs: 15_000,
};

// What the daemon sees right now. `running` = calls in flight + queued in ANY file.
// `files` = ids of the files that have a live plugin window (each gets its own toast).
export interface Load { running: number; files: string[] }

// What happened. Closes caused by our own toast replacement must never be sent (see createToastSlots).
export type RestartEvent =
  | { type: 'update-now'; file: string }      // button on the waiting toast
  | { type: 'confirm-yes'; file: string }     // "Yes, restart now"
  | { type: 'close'; file: string }           // the user closed a toast by hand
  | { type: 'window-joined'; file: string }   // a plugin window (first or replacement) said hello
  | { type: 'window-gone'; file: string }     // closed, crashed or frozen until the heartbeat dropped it
  | { type: 'installed' }                     // the file swap succeeded
  | { type: 'install-failed'; reason: string };

export interface PendingMarker { version: string; startedAt: number }
// update-done.json: what the restarted daemon needs to say "back". `cut` = running calls the restart cut off.
export interface DoneMarker { version: string; cut?: number }

export type How = 'installed' | 'forced' | 'cancelled' | 'gave-up' | 'failed';

export type Intent =
  | { kind: 'toast'; file: string; text: string; button: string | null }   // replaces that file's toast
  | { kind: 'drop-toast'; file: string }        // its window is gone: forget the toast, do not read its end
  | { kind: 'clear-toasts' }
  | { kind: 'persist-pending'; marker: PendingMarker }
  | { kind: 'drop-pending' }
  | { kind: 'install-now' }                     // swap the files; answer with 'installed' or 'install-failed'
  | { kind: 'restart-now'; cut: number }        // restart the daemon; `cut` running calls are lost
  | { kind: 'done'; how: How };

export const BUTTON_UPDATE = 'Update now';
export const BUTTON_CONFIRM = 'Yes, restart now';
export const PENDING_TOOLTIP = 'Update ready, restarts when agents are idle';   // the plugin strip, not a toast
// The emoji that start the RESULT toasts (progress toasts have none). One place to change them.
export const RESULT_EMOJI = { ok: '✅', warn: '⚠️', cancelled: '↩️' } as const;

const calls = (n: number): string => `${n} ${n === 1 ? 'call' : 'calls'}`;

// Every sentence the user can read, in one place.
export const TEXT = {
  updating: (v: string, dots: string) => `Grip is updating to ${v}${dots}`,
  waiting: (v: string, n: number, dots: string) => `Grip will update to ${v} when it is idle${n > 0 ? `. ${calls(n)} running` : ''}${dots}`,
  confirm: (n: number) => `Cut ${n} running ${n === 1 ? 'call' : 'calls'} and restart?`,
  back: (v: string) => `${RESULT_EMOJI.ok} Grip is back on ${v}.`,
  cut: (v: string, n: number) => `${RESULT_EMOJI.warn} Grip updated to ${v}. The restart cut ${calls(n)}, so those agents may need to retry.`,
  closed: (cur: string) => `${RESULT_EMOJI.cancelled} Update cancelled. You closed the notification. Grip stays on ${cur}.`,
  noWindow: (cur: string) => `${RESULT_EMOJI.cancelled} Update cancelled. The Figma window was closed. Grip stays on ${cur}.`,
  gaveUp: (min: number) => `${RESULT_EMOJI.warn} Gave up waiting after ${min} minutes. Click update to try again.`,
  failed: (reason: string) => `${RESULT_EMOJI.warn} Grip could not update: ${reason}. Click update to try again.`,
};

export type Phase = 'new' | 'waiting' | 'herald' | 'installing' | 'restarting' | 'done';

export class RestartCoordinator {
  private phaseNow: Phase = 'new';
  private version = '';
  private t0 = 0;
  private lastBusy = 0;
  private files: string[] = [];
  private noWindowSince: number | null = null;
  private asking = false;                 // the confirm toast is up
  private askedAt = 0;
  private persisted = false;
  private forced = false;
  private heraldAt = 0;
  private shown = new Map<string, string>();
  private result: { text: string; at: number } | null = null;   // the outcome toast, for windows that missed it
  private told = new Set<string>();

  // `current` = the version this daemon runs now.
  constructor(private readonly cfg: RestartConfig = DEFAULT_RESTART_CONFIG, private readonly current = '') {}

  get state(): Phase { return this.phaseNow; }
  get confirming(): boolean { return this.asking; }

  // The user clicked update (the purple strip).
  start(version: string, load: Load, now: number): Intent[] {
    if (this.phaseNow === 'herald' || this.phaseNow === 'installing' || this.phaseNow === 'restarting') return [];
    if (this.phaseNow === 'waiting') { this.asking = false; this.shown.clear(); return this.render(load, now); }   // show it again, same wait
    this.version = version; this.t0 = now; this.files = [...load.files]; this.noWindowSince = null;
    this.result = null; this.told.clear(); this.forced = false; this.asking = false; this.shown.clear();
    this.persisted = true;                       // kept until the install has happened: a crash in between resumes the wait
    const saved: Intent = { kind: 'persist-pending', marker: { version, startedAt: now } };
    if (load.running === 0) return [saved, ...this.herald(false, load, now)];
    this.phaseNow = 'waiting'; this.lastBusy = now;
    return [saved, ...this.render(load, now)];
  }

  // The daemon (re)started with a marker on disk.
  resume(marker: PendingMarker, load: Load, now: number): Intent[] {
    this.version = marker.version; this.t0 = marker.startedAt; this.files = [...load.files]; this.persisted = true;
    this.noWindowSince = load.files.length ? null : now;
    if (marker.version === this.current) {                     // installed by another route meanwhile
      this.phaseNow = 'done'; this.persisted = false;
      return [{ kind: 'drop-pending' }, { kind: 'done', how: 'installed' }];
    }
    this.phaseNow = 'waiting'; this.lastBusy = now;            // the full quiet window starts over
    if (now - this.t0 >= this.cfg.giveUpMs) return this.giveUp(now);
    return this.render(load, now);
  }

  // Call about every 700 ms (the dots) with the current load.
  tick(load: Load, now: number): Intent[] {
    if (this.phaseNow === 'herald') {
      if (!this.forced && load.running > 0) return this.backToWaiting(load, now);
      if (now - this.heraldAt < this.cfg.heraldMs) return this.render(load, now);
      this.phaseNow = 'installing';
      return [{ kind: 'install-now' }];
    }
    if (this.phaseNow === 'installing' || this.phaseNow === 'restarting') return this.render(load, now);
    if (this.phaseNow !== 'waiting') return [];
    if (load.running > 0) this.lastBusy = now;
    if (this.asking && now - this.askedAt >= this.cfg.confirmMs) this.asking = false;   // no answer: back to waiting
    if (this.noWindowSince !== null && now - this.noWindowSince >= this.cfg.graceMs) return this.finish(TEXT.noWindow(this.current), 'cancelled', now);
    if (now - this.t0 >= this.cfg.giveUpMs) return this.giveUp(now);
    if (load.running === 0 && (this.asking || now - this.lastBusy >= this.cfg.quietMs)) return this.herald(false, load, now);
    return this.render(load, now);
  }

  event(ev: RestartEvent, load: Load, now: number): Intent[] {
    switch (ev.type) {
      case 'window-joined': return this.joined(ev.file, load, now);
      case 'window-gone': {
        this.files = this.files.filter((f) => f !== ev.file);
        this.shown.delete(ev.file);
        if (this.files.length === 0 && this.noWindowSince === null) this.noWindowSince = now;
        return [{ kind: 'drop-toast', file: ev.file }];
      }
      case 'update-now':
        if (this.phaseNow !== 'waiting' || this.asking) return [];
        if (load.running === 0) return this.herald(false, load, now);   // nothing to cut: no question
        this.asking = true; this.askedAt = now;
        return this.render(load, now);
      case 'confirm-yes':
        if (this.phaseNow !== 'waiting' || !this.asking) return [];
        return this.herald(true, load, now);
      case 'close':
        if (this.phaseNow !== 'waiting') return [];                     // nothing left to cancel
        if (this.asking) { this.asking = false; this.shown.delete(ev.file); return this.render(load, now); }   // "no"
        return this.finish(TEXT.closed(this.current), 'cancelled', now);
      case 'installed':
        if (this.phaseNow !== 'installing') return [];
        // not 'done' yet: the message keeps animating until this process is gone
        this.phaseNow = 'restarting'; this.persisted = false;
        return [{ kind: 'drop-pending' }, { kind: 'restart-now', cut: load.running }, { kind: 'done', how: this.forced ? 'forced' : 'installed' }];
      case 'install-failed':
        if (this.phaseNow !== 'installing') return [];
        return this.finish(TEXT.failed(ev.reason), 'failed', now);
    }
  }

  private joined(file: string, load: Load, now: number): Intent[] {
    if (!this.files.includes(file)) this.files.push(file);
    this.noWindowSince = null;
    this.shown.delete(file);                       // a new window has no toast, whatever the old one showed
    if (this.phaseNow === 'done') {
      if (!this.result || this.told.has(file) || now - this.result.at > this.cfg.giveUpMs) return [];   // stale news is noise
      this.told.add(file);
      return [{ kind: 'toast', file, text: this.result.text, button: null }];
    }
    if (this.phaseNow === 'new') return [];
    return this.render(load, now);
  }

  private herald(forced: boolean, load: Load, now: number): Intent[] {
    this.phaseNow = 'herald'; this.heraldAt = now; this.forced = forced; this.asking = false; this.shown.clear();
    return [{ kind: 'clear-toasts' }, ...this.render(load, now)];
  }

  private backToWaiting(load: Load, now: number): Intent[] {
    this.phaseNow = 'waiting'; this.lastBusy = now; this.shown.clear();
    return this.render(load, now);
  }

  private render(load: Load, now: number): Intent[] {
    const announcing = this.phaseNow === 'herald' || this.phaseNow === 'installing' || this.phaseNow === 'restarting';
    const dots = '.'.repeat(1 + (Math.floor((now - (announcing ? this.heraldAt : this.t0)) / this.cfg.dotsMs) % 3));
    const text = announcing ? TEXT.updating(this.version, dots) : this.asking ? TEXT.confirm(load.running) : TEXT.waiting(this.version, load.running, dots);
    const button = announcing ? null : this.asking ? BUTTON_CONFIRM : BUTTON_UPDATE;
    const out: Intent[] = [];
    for (const file of this.files) {
      if (this.shown.get(file) === text) continue;
      this.shown.set(file, text);
      out.push({ kind: 'toast', file, text, button });
    }
    return out;
  }

  private giveUp(now: number): Intent[] {
    return this.finish(TEXT.gaveUp(Math.round(this.cfg.giveUpMs / 60_000)), 'gave-up', now);
  }

  // Ends the attempt without installing: one result toast per file, now or when a window shows up.
  private finish(result: string, how: How, now: number): Intent[] {
    const out: Intent[] = [{ kind: 'clear-toasts' }];
    if (this.persisted) out.push({ kind: 'drop-pending' });
    this.phaseNow = 'done'; this.persisted = false; this.asking = false; this.shown.clear();
    this.result = { text: result, at: now }; this.told = new Set(this.files);
    for (const file of this.files) out.push({ kind: 'toast', file, text: result, button: null });
    out.push({ kind: 'done', how });
    return out;
  }
}

// ---- toasts: one visible per file, replaced by cancel + show; our own cancels are not the user's ----------------

export interface ToastHandle { cancel(): void }
export type ToastEnd = 'action_button_click' | 'dismiss' | 'timeout';

export function createToastSlots(
  show: (file: string, text: string, button: string | null, onEnd: (reason: ToastEnd) => void) => ToastHandle,
  send: (ev: RestartEvent) => void,
) {
  const slots = new Map<string, { handle: ToastHandle }>();
  function drop(file: string): void {
    const s = slots.get(file); if (!s) return;
    slots.delete(file);                      // forget it BEFORE cancelling: its onEnd then finds no slot and is ignored
    try { s.handle.cancel(); } catch { /* already gone */ }
  }
  return {
    apply(intent: Intent): void {
      if (intent.kind === 'clear-toasts') { for (const f of [...slots.keys()]) drop(f); return; }
      if (intent.kind === 'drop-toast') { drop(intent.file); return; }
      if (intent.kind !== 'toast') return;
      drop(intent.file);
      const slot = { handle: null as unknown as ToastHandle };
      slot.handle = show(intent.file, intent.text, intent.button, (reason) => {
        if (slots.get(intent.file) !== slot) return;   // replaced or cleared by us: not the user
        slots.delete(intent.file);
        if (reason === 'timeout' || (reason === 'dismiss' && intent.button === null)) return;   // ran out, or closing a plain notice
        if (reason === 'dismiss') { send({ type: 'close', file: intent.file }); return; }
        send({ type: intent.button === BUTTON_CONFIRM ? 'confirm-yes' : 'update-now', file: intent.file });
      });
      slots.set(intent.file, slot);
    },
    open: (): string[] => [...slots.keys()],
  };
}

// ---- after the restart: the NEW daemon says it is back, once per file ---------------------------------------------
// `marker` is update-done.json; `running` is this daemon's own version. Only a daemon that is the version the marker
// names announces it, so a restart for any other reason stays silent.
export class BackNotifier {
  private seen = new Set<string>();
  constructor(private readonly running: string, private readonly marker: DoneMarker | null) {}
  hello(file: string): Intent[] {
    if (!this.marker || this.marker.version !== this.running || this.seen.has(file)) return [];
    this.seen.add(file);
    const cut = this.marker.cut ?? 0;
    return [{ kind: 'toast', file, text: cut > 0 ? TEXT.cut(this.running, cut) : TEXT.back(this.running), button: null }];
  }
}
