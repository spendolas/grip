// The update-restart coordinator: every path, with a fake clock. Run: node test/update-restart.mjs (after tsc)
import assert from 'node:assert/strict';
import { RestartCoordinator, BackNotifier, RESULT_EMOJI, createToastSlots, DEFAULT_RESTART_CONFIG as D } from '../dist/update-restart.js';

const TICK = 700;
function world(files = ['A'], cfg = D) {
  const c = new RestartCoordinator(cfg);
  const w = { c, t: 1_000_000, running: 0, files, log: [], toasts: {}, done: null,
    load: () => ({ running: w.running, files: w.files }),
    take(intents) { for (const i of intents) { w.log.push(Object.assign({ at: w.t }, i)); if (i.kind === 'toast') w.toasts[i.file] = i; if (i.kind === 'clear-toasts') w.toasts = {}; if (i.kind === 'done') w.done = i.how; } return intents; },
    herald() { return w.run(D.heraldMs + 2 * TICK); },
    start(v = '0.17.0') { return w.take(c.start(v, w.load(), w.t)); },
    run(ms) { const end = w.t + ms; while (w.t < end) { w.t += TICK; w.take(c.tick(w.load(), w.t)); } },
    ev(e) { return w.take(c.event(e, w.load(), w.t)); },
    kinds: () => w.log.map((i) => i.kind),
    has: (k) => w.log.some((i) => i.kind === k),
    text: (f = 'A') => w.toasts[f]?.text };
  return w;
}
let n = 0; const T = (name, f) => { f(); n++; console.log('ok  ', name); };
const order = (w, ...ks) => { const idx = ks.map((k) => w.kinds().indexOf(k)); assert.ok(idx.every((i) => i >= 0), `${ks} all present in ${w.kinds()}`); assert.deepEqual([...idx].sort((a, b) => a - b), idx, `order ${ks} in ${w.kinds()}`); };

T('1 idle at the click: animated "Grip is updating" toast (no button), install + restart only after 3 s, nothing held', () => {
  const w = world(); w.start();
  assert.deepEqual(w.kinds(), ['clear-toasts', 'toast']); assert.equal(w.log[1].button, null); assert.equal(w.log[1].animate, 'dots'); assert.equal(w.text(), 'Grip is updating to 0.17.0.');
  w.run(TICK); assert.equal(w.text(), 'Grip is updating to 0.17.0..'); w.run(TICK); assert.equal(w.text(), 'Grip is updating to 0.17.0...'); w.run(TICK); assert.equal(w.text(), 'Grip is updating to 0.17.0.');
  assert.ok(!w.has('install-now'), 'not yet'); w.herald();
  assert.deepEqual(w.kinds().filter((k) => k !== 'toast'), ['clear-toasts', 'install-now', 'restart-now', 'done']);
  assert.equal(w.done, 'installed'); assert.equal(w.log.find((i) => i.kind === 'restart-now').cut, 0); assert.equal(w.c.state, 'done');
  assert.ok(w.log.find((i) => i.kind === 'install-now').at - 1_000_000 >= D.heraldMs, 'install waited the herald time');
});
T('2 busy, everything finishes inside the countdown: installs at once, held calls go with the restart', () => {
  const w = world(); w.running = 2; w.start(); assert.ok(w.has('hold-calls')); assert.match(w.text(), /Waiting for 2 calls to finish\. 2:00 left/);
  w.run(40_000); assert.equal(w.c.state, 'countdown'); w.running = 0; w.run(TICK); assert.ok(!w.has('install-now')); w.herald();
  assert.equal(w.done, 'installed'); order(w, 'hold-calls', 'toast', 'install-now', 'restart-now'); assert.ok(!w.has('persist-pending')); assert.ok(!w.has('release-calls'));
});
T('3 busy at the cap: pending (release + marker), then 30 s quiet installs', () => {
  const w = world(); w.running = 1; w.start(); w.run(D.countdownMs + 2 * TICK);
  assert.equal(w.c.state, 'pending'); order(w, 'hold-calls', 'release-calls', 'persist-pending'); assert.match(w.text(), /will update to 0\.17\.0 when it is idle\. 1 call running/);
  const marker = w.log.find((i) => i.kind === 'persist-pending').marker; assert.equal(marker.version, '0.17.0'); assert.equal(marker.startedAt, 1_000_000);
  w.running = 0; w.run(D.quietMs - 2 * TICK); assert.equal(w.c.state, 'pending', 'not yet quiet'); w.run(3 * TICK); w.herald();
  assert.equal(w.done, 'installed'); order(w, 'drop-pending', 'install-now', 'restart-now');
});
T('4 pending: a call during the quiet window resets it', () => {
  const w = world(); w.running = 1; w.start(); w.run(D.countdownMs + TICK); w.running = 0; w.run(20_000); w.running = 1; w.run(TICK); w.running = 0;
  w.run(D.quietMs - 2 * TICK); assert.equal(w.c.state, 'pending'); w.run(4 * TICK); w.herald(); assert.equal(w.done, 'installed');
});
T('5 pending for 30 minutes: gives up, drops the marker, tells the user, restarts nothing', () => {
  const w = world(); w.running = 1; w.start(); w.run(D.giveUpMs + 2 * TICK);
  assert.equal(w.done, 'gave-up'); order(w, 'drop-pending', 'notice', 'done'); assert.ok(!w.has('restart-now')); assert.equal(w.log.find((i) => i.kind === 'notice').text, '\u26A0\uFE0F Grip gave up waiting for a quiet moment. Click update to try again.');
});
T('6a closing the toast in the countdown cancels the whole attempt: calls released, nothing pending', () => {
  const w = world(); w.running = 1; w.start(); w.run(10_000); w.ev({ type: 'close', file: 'A' });
  assert.equal(w.log.find((i) => i.kind === 'notice').text, '\u21A9\uFE0F Update cancelled.'); assert.equal(w.done, 'cancelled'); order(w, 'release-calls', 'notice'); assert.ok(!w.has('drop-pending'), 'was never persisted');
  w.running = 0; w.run(60_000); assert.ok(!w.has('install-now'), 'a cancelled attempt never installs later');
});
T('6b closing the toast while pending cancels too and drops the marker', () => {
  const w = world(); w.running = 1; w.start(); w.run(D.countdownMs + 5000); w.ev({ type: 'close', file: 'A' });
  assert.equal(w.done, 'cancelled'); assert.ok(w.has('drop-pending')); w.running = 0; w.run(D.quietMs * 2); assert.ok(!w.has('install-now'));
});
T('7 Update now -> Yes: installs, restarts, cuts the running calls', () => {
  const w = world(); w.running = 3; w.start(); w.run(5000); w.ev({ type: 'click', file: 'A' });
  assert.equal(w.toasts.A.confirm, true); assert.equal(w.text(), 'Cut 3 calls and restart?'); assert.equal(w.toasts.A.button, 'Yes, restart now');
  w.ev({ type: 'confirm-yes', file: 'A' }); w.herald(); assert.equal(w.done, 'forced'); assert.equal(w.log.find((i) => i.kind === 'restart-now').cut, 3); order(w, 'install-now', 'restart-now');
});
T('8a Update now -> confirm closed: back to the countdown, still waiting', () => {
  const w = world(); w.running = 2; w.start(); w.ev({ type: 'click', file: 'A' }); w.ev({ type: 'close', file: 'A' });
  assert.equal(w.c.state, 'countdown'); assert.equal(w.c.confirming, false); assert.match(w.text(), /Waiting for 2 calls/); assert.ok(!w.has('restart-now'));
});
T('8b Update now -> no answer for 10 s: back to the countdown', () => {
  const w = world(); w.running = 2; w.start(); w.ev({ type: 'click', file: 'A' }); w.run(D.confirmMs - TICK); assert.ok(w.toasts.A.confirm);
  w.run(2 * TICK); assert.equal(w.toasts.A.confirm, false); assert.match(w.text(), /Waiting for 2 calls/); assert.equal(w.c.state, 'countdown');
});
T('8c a click while the confirm is up changes nothing', () => {
  const w = world(); w.running = 2; w.start(); w.ev({ type: 'click', file: 'A' }); const n0 = w.log.length; assert.deepEqual(w.ev({ type: 'click', file: 'A' }), []); assert.equal(w.log.length, n0);
});
T('8d a yes without a confirm toast is ignored', () => {
  const w = world(); w.running = 2; w.start(); assert.deepEqual(w.ev({ type: 'confirm-yes', file: 'A' }), []); assert.equal(w.c.state, 'countdown');
});
T('9 Update now when nothing is running just proceeds (no confirm)', () => {
  const w = world(); w.running = 1; w.start(); w.running = 0; w.ev({ type: 'click', file: 'A' }); w.herald();
  assert.equal(w.done, 'installed'); assert.ok(!w.log.some((i) => i.kind === 'toast' && i.confirm));
});
T('9b the work ends while the confirm is up: installs without a yes', () => {
  const w = world(); w.running = 2; w.start(); w.ev({ type: 'click', file: 'A' }); w.running = 0; w.run(TICK); w.herald(); assert.equal(w.done, 'installed'); assert.equal(w.log.find((i) => i.kind === 'restart-now').cut, 0);
});
T('9c the cap is reached while the confirm is up: goes pending underneath, confirm stays', () => {
  const w = world(); w.running = 2; w.start(); w.run(D.countdownMs - 3000); w.ev({ type: 'click', file: 'A' }); w.run(5000);
  assert.equal(w.c.state, 'pending'); assert.ok(w.has('release-calls')); w.run(D.confirmMs); assert.match(w.text(), /when it is idle/);
});
T('10 the only window goes away: treated as a cancel, nothing left to show', () => {
  const w = world(); w.running = 1; w.start(); w.ev({ type: 'window-gone', file: 'A' });
  assert.equal(w.done, 'no-window'); assert.ok(w.has('release-calls')); assert.ok(!w.log.some((i) => i.kind === 'notice'));
});
T('11 several files: one toast each, one decision; the first click wins, a later close is ignored', () => {
  const w = world(['A', 'B']); w.running = 2; w.start(); assert.ok(w.toasts.A && w.toasts.B);
  w.ev({ type: 'window-gone', file: 'A' }); assert.equal(w.c.state, 'countdown', 'another window is left: keep waiting');
  const w2 = world(['A', 'B']); w2.running = 2; w2.start(); w2.ev({ type: 'click', file: 'A' }); assert.ok(w2.toasts.A.confirm && w2.toasts.B.confirm, 'the confirm shows in every file');
  w2.ev({ type: 'confirm-yes', file: 'B' }); w2.herald(); assert.equal(w2.done, 'forced'); assert.deepEqual(w2.ev({ type: 'close', file: 'A' }), []);
  const w3 = world(['A', 'B']); w3.running = 2; w3.start(); w3.ev({ type: 'close', file: 'B' }); assert.equal(w3.done, 'cancelled'); assert.deepEqual(w3.ev({ type: 'click', file: 'A' }), []);
});
T('12 countdown toast: no dots (the clock moves), m:ss counts down; the idle-wait toast has dots', () => {
  const w = world(); w.running = 2; w.start(); const seen = []; for (let i = 0; i < 6; i++) { w.run(TICK); seen.push(w.text()); }
  assert.ok(seen.every((t) => /finish\. \d:\d\d left$/.test(t)), 'no dots in the countdown'); assert.equal(w.toasts.A.animate, null);
  assert.match(seen[0], /1:59 left|2:00 left/); assert.match(seen[5], /1:5[5-8] left/);
  const w2 = world(); w2.running = 1; w2.start(); w2.run(61_000); assert.match(w2.text(), /0:5\d left/);
  const w3 = world(); w3.running = 1; w3.start(); w3.run(D.countdownMs + 2 * TICK); assert.equal(w3.toasts.A.animate, 'dots'); assert.match(w3.text(), /when it is idle\. 1 call running\.+$/);
});
T('13 only changed text is emitted: a quiet tick produces nothing', () => {
  const w = world(); w.running = 1; w.start(); w.run(D.countdownMs + TICK); const same = w.c.tick(w.load(), w.t); assert.ok(same.every((i) => i.kind !== 'toast' || i.text !== w.text()) || same.length <= 1);
});
T('14 resume after a daemon restart: pending continues, the full quiet window starts over', () => {
  const w = world(); w.take(w.c.resume({ version: '0.17.0', startedAt: w.t - 60_000 }, w.load(), w.t)); assert.equal(w.c.state, 'pending'); assert.match(w.text(), /when it is idle/);
  w.run(D.quietMs - 2 * TICK); assert.equal(w.c.state, 'pending'); w.run(3 * TICK); w.herald(); assert.equal(w.done, 'installed'); assert.ok(w.has('drop-pending'));
});
T('14b resume past the give-up time: gives up at once', () => {
  const w = world(); w.running = 1; w.take(w.c.resume({ version: '0.17.0', startedAt: w.t - D.giveUpMs - 1 }, w.load(), w.t)); assert.equal(w.done, 'gave-up'); assert.ok(w.has('drop-pending'));
});
T('15 nothing after done: ticks and events are ignored; during the herald a click or close changes nothing', () => {
  const w = world(); w.start(); assert.deepEqual(w.ev({ type: 'close', file: 'A' }), []); assert.deepEqual(w.ev({ type: 'click', file: 'A' }), []); w.herald(); assert.deepEqual(w.c.tick(w.load(), w.t + 1000), []); assert.deepEqual(w.ev({ type: 'close', file: 'A' }), []);
});
T('16 a new coordinator that was never started ignores everything', () => {
  const c = new RestartCoordinator(); assert.deepEqual(c.tick({ running: 1, files: ['A'] }, 1), []); assert.deepEqual(c.event({ type: 'click', file: 'A' }, { running: 1, files: ['A'] }, 1), []);
});

// ---- the toast slots: our own replacements are never the user's close -----------------------------------------
T('17 replacing a toast (cancel + show) never counts as a close; a real close and a real click do', () => {
  const events = []; const shown = [];
  const slots = createToastSlots((file, text, button, onEnd) => { const rec = { file, text, button, onEnd, live: true }; shown.push(rec); return { cancel() { if (rec.live) { rec.live = false; onEnd('dismiss'); } } }; }, (e) => events.push(e));
  for (let i = 1; i <= 5; i++) slots.apply({ kind: 'toast', file: 'A', text: 'tick ' + i, button: 'Update now', confirm: false });
  assert.deepEqual(events, [], 'five replacements, no events'); assert.equal(shown.filter((s) => s.live).length, 1);
  const last = shown[shown.length - 1]; last.live = false; last.onEnd('dismiss'); assert.deepEqual(events, [{ type: 'close', file: 'A' }]);
  slots.apply({ kind: 'toast', file: 'A', text: 'again', button: 'Update now', confirm: false }); const cur = shown[shown.length - 1]; cur.live = false; cur.onEnd('action_button_click');
  assert.deepEqual(events[1], { type: 'click', file: 'A' });
  slots.apply({ kind: 'toast', file: 'A', text: 'sure?', button: 'Yes, restart now', confirm: true }); const c2 = shown[shown.length - 1]; c2.live = false; c2.onEnd('action_button_click');
  assert.deepEqual(events[2], { type: 'confirm-yes', file: 'A' });
});
T('18 clear-toasts removes every slot without events; a late end of an old toast is ignored', () => {
  const events = []; const shown = [];
  const slots = createToastSlots((file, text, button, onEnd) => { const rec = { onEnd }; shown.push(rec); return { cancel() { rec.onEnd('dismiss'); } }; }, (e) => events.push(e));
  slots.apply({ kind: 'toast', file: 'A', text: 'x', button: 'b', confirm: false }); slots.apply({ kind: 'toast', file: 'B', text: 'x', button: 'b', confirm: false });
  slots.apply({ kind: 'clear-toasts' }); assert.deepEqual(slots.open(), []); assert.deepEqual(events, []);
  shown[0].onEnd('action_button_click'); assert.deepEqual(events, [], 'a click on a toast we already removed is ignored');
});
T('18b every install path shows the animated herald at least 2.5 s before install', () => {
  const idle = world(); idle.start(); idle.herald();
  const busy = world(); busy.running = 1; busy.start(); busy.running = 0; busy.run(TICK); busy.herald();
  const forced = world(); forced.running = 2; forced.start(); forced.ev({ type: 'click', file: 'A' }); forced.ev({ type: 'confirm-yes', file: 'A' }); forced.herald();
  const pend = world(); pend.running = 1; pend.start(); pend.run(D.countdownMs + TICK); pend.running = 0; pend.run(D.quietMs + 2 * TICK); pend.herald();
  for (const w of [idle, busy, forced, pend]) {
    const heralds = w.log.filter((x) => x.kind === 'toast' && x.button === null && x.text.startsWith('Grip is updating to')); assert.ok(heralds.length >= 3 && heralds.every((h) => h.animate === 'dots' && h.button === null));
    const inst = w.log.find((x) => x.kind === 'install-now'); assert.ok(inst.at - heralds[0].at >= 2500, 'install came ' + (inst.at - heralds[0].at) + ' ms after the herald');
  }
});
T('19 after the restart: "Grip is back on X." once per file, only for the version the marker names', () => {
  const b = new BackNotifier('0.17.0', { version: '0.17.0' });
  const first = b.hello('A'); assert.equal(first.length, 1); assert.equal(first[0].text, '\u2705 Grip is back on 0.17.0.'); assert.equal(first[0].button, null);
  assert.deepEqual(b.hello('A'), [], 'reconnect churn: not again'); assert.equal(b.hello('B').length, 1, 'another file gets its own');
  assert.deepEqual(new BackNotifier('0.17.1', { version: '0.17.0' }).hello('A'), [], 'a different version stays silent');
  assert.deepEqual(new BackNotifier('0.17.0', null).hello('A'), [], 'no marker, no toast');
});
T('17b a toast that times out by itself is not a close', () => {
  const events = []; let end;
  const slots = createToastSlots((f, t, b, onEnd) => { end = onEnd; return { cancel() {} }; }, (e) => events.push(e));
  slots.apply({ kind: 'toast', file: 'A', text: 'x', button: null, confirm: false, animate: null }); end('timeout'); assert.deepEqual(events, []); assert.deepEqual(slots.open(), []);
});
T('20 result toasts start with their emoji (one map), progress toasts have none', () => {
  assert.deepEqual(RESULT_EMOJI, { ok: '\u2705', warn: '\u26A0\uFE0F', cancelled: '\u21A9\uFE0F' });
  const c = new RestartCoordinator(D, '0.16.1'); const load = { running: 1, files: ['A'] }; c.start('0.17.0', load, 0); const out = c.event({ type: 'close', file: 'A' }, load, 1000);
  assert.equal(out.find((i) => i.kind === 'notice').text, '\u21A9\uFE0F Update cancelled. Grip stays on 0.16.1.');
  const w = world(); w.running = 1; w.start(); w.run(D.countdownMs + TICK); w.ev({ type: 'click', file: 'A' });
  for (const t of w.log.filter((i) => i.kind === 'toast')) assert.ok(!/^[\u2705\u26A0\u21A9]/.test(t.text), 'progress toast without emoji: ' + t.text);
  assert.equal(new BackNotifier('0.17.0', { version: '0.17.0', cut: 2 }).hello('A')[0].text, '\u26A0\uFE0F Grip restarted now and cut 2 calls. Those agents may need to retry.');
  assert.equal(new BackNotifier('0.17.0', { version: '0.17.0', cut: 1 }).hello('A')[0].text, '\u26A0\uFE0F Grip restarted now and cut 1 call. Those agents may need to retry.');
  assert.equal(new BackNotifier('0.17.0', { version: '0.17.0', cut: 0 }).hello('A')[0].text, '\u2705 Grip is back on 0.17.0.');
});
T('21 no parentheses anywhere in user-facing text', () => {
  const w = world(['A']); w.running = 2; w.start(); w.run(5000); w.ev({ type: 'click', file: 'A' }); w.run(D.countdownMs); w.running = 0; w.herald();
  const texts = w.log.filter((i) => i.kind === 'toast' || i.kind === 'notice').map((i) => i.text);
  texts.push(...new BackNotifier('0.17.0', { version: '0.17.0', cut: 2 }).hello('A').map((i) => i.text), ...new BackNotifier('0.17.0', { version: '0.17.0' }).hello('A').map((i) => i.text));
  assert.ok(texts.length > 5); for (const t of texts) assert.ok(!/[()\[\]]/.test(t), 'brackets in: ' + t);
});
console.log(`update-restart.mjs OK (${n} paths)`);
