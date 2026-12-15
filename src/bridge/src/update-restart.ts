// When may an update the user asked for install and restart the daemon, and what do we tell them meanwhile?
//
// PURE: no timers, no I/O, no clock of its own. The caller feeds it the time, the load and the user's clicks and
// carries out the intents it returns. That makes every path testable with a fake clock (test/update-restart.mjs)
// and lets a simulator drive the same code in Figma (scripts/sim/).
//
// Flow (times are the defaults, see DEFAULT_RESTART_CONFIG):
//   click on the purple strip
//     -> nothing running: install and restart at once
//     -> running: COUNTDOWN (2 min). New calls are held, so the running ones can drain. If they all finish,
//        install and restart at once.
//     -> countdown over and still running: PENDING. Held calls are released, the marker is persisted. Install
//        and restart at the first moment nothing has been running or queued for 30 s ("quiet"). Any call
//        resets that. After 30 min: give up.
//   The toast has ONE button, "Update now". It opens a confirm toast ("Cut N running calls and restart?",
//   button "Yes, restart now"). Yes: install and restart, cutting the calls. Closing the confirm toast, or
//   10 s without an answer, goes back to where it was. Closing the normal toast cancels the whole attempt:
//   nothing stays pending, the user starts again from the strip.
//
// Not here (separate follow-ups): holding and replaying calls in the shim, the HTTP error for held calls, and the
// actual toast, install and restart plumbing. This module only says WHAT should happen.

export interface RestartConfig {
  countdownMs: number;   // how long running calls get to finish before the update goes pending
  quietMs: number;       // pending: nothing running or queued for this long
  giveUpMs: number;      // from the click: stop waiting
  confirmMs: number;     // the confirm toast waits this long for an answer
  dotsMs: number;        // the trailing dots step this often
  heraldMs: number;      // "Grip is updating" is shown this long before install + restart
}
export const DEFAULT_RESTART_CONFIG: RestartConfig = {
  countdownMs: 120_000, quietMs: 30_000, giveUpMs: 30 * 60_000, confirmMs: 10_000, dotsMs: 700, heraldMs: 3000,
};

// What the daemon sees right now. `running` = calls in flight + queued in ANY file, held calls excluded.
// `files` = ids of the open files that have a plugin window (each gets its own toast).
export interface Load { running: number; files: string[] }

// What the user did. Closes caused by our own toast replacement must never be sent (see createToastSlots).
export type RestartEvent =
  | { type: 'click'; file: string }          // "Update now"
  | { type: 'confirm-yes'; file: string }    // "Yes, restart now"
  | { type: 'close'; file: string }          // closed a toast by hand
  | { type: 'window-gone'; file: string };   // the plugin window of that file went away

export interface PendingMarker { version: string; startedAt: number }
// update-done.json: what the restarted daemon needs to say "back". `cut` = running calls the restart cut off.
export interface DoneMarker { version: string; cut?: number }

export type Intent =
  | { kind: 'toast'; file: string; text: string; button: string | null; confirm: boolean; animate: 'dots' | null }   // replaces that file's toast; null = no button
  | { kind: 'clear-toasts' }
  | { kind: 'notice'; text: string }          // a last one-off message in every file (a normal short toast)
  | { kind: 'hold-calls' }
  | { kind: 'release-calls' }
  | { kind: 'install-now' }                   // swap the files in (this is what reloads a dev plugin)
  | { kind: 'restart-now'; cut: number }      // restart the daemon; `cut` running calls are lost
  | { kind: 'persist-pending'; marker: PendingMarker }
  | { kind: 'drop-pending' }
  | { kind: 'done'; how: 'installed' | 'forced' | 'cancelled' | 'gave-up' | 'no-window' };

// The emoji that start the RESULT toasts (progress toasts, the dots and the countdown, have none). One place to change them.
export const RESULT_EMOJI = { ok: '\u2705', warn: '\u26A0\uFE0F', cancelled: '\u21A9\uFE0F' } as const;

type Phase = 'new' | 'countdown' | 'pending' | 'herald' | 'done';
type How = 'installed' | 'forced' | 'cancelled' | 'gave-up' | 'no-window';

const calls = (n: number): string => `${n} ${n === 1 ? 'call' : 'calls'}`;
const clock = (ms: number): string => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

export class RestartCoordinator {
  private phase: Phase = 'new';
  private version = '';
  private t0 = 0;
  private lastBusy = 0;
  private files: string[] = [];
  private asking = false;          // the confirm toast is up
  private askedAt = 0;
  private held = false;
  private heraldAt = 0;
  private heraldCut = 0;
  private heraldHow: How = 'installed';
  private persisted = false;
  private shown = new Map<string, string>();

  // `current` = the version this daemon runs now (for "stays on X").
  constructor(private readonly cfg: RestartConfig = DEFAULT_RESTART_CONFIG, private readonly current = '') {}

  get state(): Phase { return this.phase; }
  get confirming(): boolean { return this.asking; }

  // The user clicked the purple strip.
  start(version: string, load: Load, now: number): Intent[] {
    this.version = version; this.t0 = now; this.files = [...load.files];
    if (load.running === 0) return this.herald(0, 'installed', now);
    this.phase = 'countdown'; this.held = true; this.lastBusy = now;
    return [{ kind: 'hold-calls' }, ...this.render(load, now)];
  }

  // The daemon came back with a marker on disk: the wait continues as PENDING (the full quiet window starts over).
  resume(marker: PendingMarker, load: Load, now: number): Intent[] {
    this.version = marker.version; this.t0 = marker.startedAt; this.files = [...load.files];
    this.phase = 'pending'; this.persisted = true; this.lastBusy = now;
    if (now - this.t0 >= this.cfg.giveUpMs) return this.giveUp();
    return this.render(load, now);
  }

  // Call about every 700 ms (the dots) with the current load.
  tick(load: Load, now: number): Intent[] {
    if (this.phase === 'new' || this.phase === 'done') return [];
    if (this.phase === 'herald') {
      if (now - this.heraldAt < this.cfg.heraldMs) return this.heraldToasts(now);
      this.phase = 'done';
      return [{ kind: 'install-now' }, { kind: 'restart-now', cut: this.heraldCut }, { kind: 'done', how: this.heraldHow }];
    }
    if (load.running > 0) this.lastBusy = now;
    if (this.asking && now - this.askedAt >= this.cfg.confirmMs) this.asking = false;   // no answer: back to the normal toast
    const out: Intent[] = [];
    if (this.phase === 'countdown') {
      if (load.running === 0) return this.herald(0, 'installed', now);
      if (now - this.t0 >= this.cfg.countdownMs) {
        this.phase = 'pending'; this.held = false; this.persisted = true; this.lastBusy = now;
        out.push({ kind: 'release-calls' }, { kind: 'persist-pending', marker: { version: this.version, startedAt: this.t0 } });
      }
    } else {
      if (load.running === 0 && now - this.lastBusy >= this.cfg.quietMs) return this.herald(0, 'installed', now);
      if (now - this.t0 >= this.cfg.giveUpMs) return this.giveUp();
    }
    return [...out, ...this.render(load, now)];
  }

  event(ev: RestartEvent, load: Load, now: number): Intent[] {
    if (this.phase === 'new' || this.phase === 'done' || this.phase === 'herald') return [];
    switch (ev.type) {
      case 'click':
        if (this.asking) return [];
        if (load.running === 0) return this.herald(0, 'installed', now);
        this.asking = true; this.askedAt = now;
        return this.render(load, now);
      case 'confirm-yes':
        if (!this.asking) return [];
        return this.herald(load.running, 'forced', now);
      case 'close':
        if (this.asking) { this.asking = false; return this.render(load, now); }   // declined: back to the countdown
        return this.finish([{ kind: 'notice', text: `${RESULT_EMOJI.cancelled} Update cancelled.${this.current ? ` Grip stays on ${this.current}.` : ''}` }], 'cancelled');
      case 'window-gone':
        this.files = this.files.filter((f) => f !== ev.file);
        this.shown.delete(ev.file);
        if (this.files.length === 0) return this.finish([], 'no-window');
        return [];
    }
  }

  private render(load: Load, now: number): Intent[] {
    const dots = this.dots(now - this.t0);
    const text = this.asking
      ? `Cut ${calls(load.running)} and restart?`
      : this.phase === 'countdown'
        ? `Grip is updating to ${this.version}. Waiting for ${calls(load.running)} to finish (${clock(this.cfg.countdownMs - (now - this.t0))})`
        : load.running > 0
          ? `Grip will update to ${this.version} when it is idle (${calls(load.running)} running)${dots}`
          : `Grip will update to ${this.version} as soon as it is quiet${dots}`;   // nothing runs now: only the quiet wait is left
    const out: Intent[] = [];
    for (const file of this.files) {
      if (this.shown.get(file) === text) continue;
      this.shown.set(file, text);
      out.push({ kind: 'toast', file, text, button: this.asking ? 'Yes, restart now' : 'Update now', confirm: this.asking, animate: this.asking || this.phase === 'countdown' ? null : 'dots' });
    }
    return out;
  }

  // Install + restart, announced first: a plain toast without button, its dots stepping, shown for heraldMs
  // BEFORE the install is requested, so the user sees why Grip is about to blink. Nothing can cancel it any more.
  private herald(cut: number, how: How, now: number): Intent[] {
    const out: Intent[] = [{ kind: 'clear-toasts' }];
    if (this.persisted) out.push({ kind: 'drop-pending' });          // before any restart, or the new daemon would resume the wait
    this.phase = 'herald'; this.heraldAt = now; this.heraldCut = cut; this.heraldHow = how;
    this.held = false; this.persisted = false; this.asking = false; this.shown.clear();
    return [...out, ...this.heraldToasts(now)];
  }

  private heraldToasts(now: number): Intent[] {
    const text = `Grip is updating to ${this.version}${this.dots(now - this.heraldAt)}`;
    const out: Intent[] = [];
    for (const file of this.files) {
      if (this.shown.get(file) === text) continue;
      this.shown.set(file, text);
      out.push({ kind: 'toast', file, text, button: null, confirm: false, animate: 'dots' });
    }
    return out;
  }

  private dots(ms: number): string { return '.'.repeat(1 + (Math.floor(ms / this.cfg.dotsMs) % 3)); }

  private giveUp(): Intent[] {
    return this.finish([{ kind: 'notice', text: `${RESULT_EMOJI.warn} Grip gave up waiting for a quiet moment. Click update to try again.` }], 'gave-up');
  }

  // Ends the attempt and lets go of everything it holds, in one place.
  private finish(core: Intent[], how: How): Intent[] {
    const out: Intent[] = [{ kind: 'clear-toasts' }];
    if (this.held) out.push({ kind: 'release-calls' }); 
    if (this.persisted) out.push({ kind: 'drop-pending' });          // before any restart, or the new daemon would resume the wait
    out.push(...core, { kind: 'done', how });
    this.phase = 'done'; this.held = false; this.persisted = false; this.asking = false; this.shown.clear();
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
  const slots = new Map<string, { handle: ToastHandle; confirm: boolean }>();
  function drop(file: string): void {
    const s = slots.get(file); if (!s) return;
    slots.delete(file);                      // forget it BEFORE cancelling: its onEnd then finds no slot and is ignored
    try { s.handle.cancel(); } catch { /* already gone */ }
  }
  return {
    apply(intent: Intent): void {
      if (intent.kind === 'clear-toasts') { for (const f of [...slots.keys()]) drop(f); return; }
      if (intent.kind !== 'toast') return;
      drop(intent.file);
      const slot = { handle: null as unknown as ToastHandle, confirm: intent.confirm };
      slot.handle = show(intent.file, intent.text, intent.button, (reason) => {
        if (slots.get(intent.file) !== slot) return;   // replaced or cleared by us: not the user
        slots.delete(intent.file);
        if (reason === 'timeout') return;                  // a toast that ran out by itself is not the user
        send(reason === 'action_button_click' ? { type: intent.confirm ? 'confirm-yes' : 'click', file: intent.file } : { type: 'close', file: intent.file });
      });
      slots.set(intent.file, slot);
    },
    open: (): string[] => [...slots.keys()],
  };
}

// ---- after the restart: the NEW daemon says it is back, once per file ---------------------------------------------
// `marker` is update-done.json (version it installed); `running` is this daemon's own version. Only a daemon that is
// the version the marker names announces it, so a restart for any other reason stays silent.
export class BackNotifier {
  private seen = new Set<string>();
  constructor(private readonly running: string, private readonly marker: DoneMarker | null) {}
  hello(file: string): Intent[] {
    if (!this.marker || this.marker.version !== this.running || this.seen.has(file)) return [];
    this.seen.add(file);
    const cut = this.marker.cut ?? 0;
    const text = cut > 0
      ? `${RESULT_EMOJI.warn} Grip restarted now and cut ${calls(cut)}. Those agents may need to retry.`
      : `${RESULT_EMOJI.ok} Grip is back on ${this.running}.`;
    return [{ kind: 'toast', file, text, button: null, confirm: false, animate: null }];
  }
}
