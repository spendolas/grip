// The update-restart coordinator, tested as a MATRIX: every event in every state. Run after tsc:
//   node test/update-restart.mjs            (tests)
//   node test/update-restart.mjs --matrix   (print the matrix and every user-visible text)
import assert from 'node:assert/strict';
import { RestartCoordinator, createToastSlots, BackNotifier, TEXT, BUTTON_UPDATE, BUTTON_CONFIRM, DEFAULT_RESTART_CONFIG as D } from '../dist/update-restart.js';

const TICK = 700, CUR = '0.16.1', NEW = '0.17.0';
function world(files = ['A']) {
  const w = { c: new RestartCoordinator(D, CUR), t: 1_000_000, running: 0, files: [...files], log: [], toasts: {}, done: null, marker: null,
    load: () => ({ running: w.running, files: w.files }),
    take(out) { for (const i of out) { w.log.push({ ...i, at: w.t }); if (i.kind === 'toast') w.toasts[i.file] = i; if (i.kind === 'drop-toast') delete w.toasts[i.file];
      if (i.kind === 'clear-toasts') w.toasts = {}; if (i.kind === 'done') w.done = i.how; if (i.kind === 'persist-pending') w.marker = i.marker; if (i.kind === 'drop-pending') w.marker = null; } return out; },
    click() { return w.take(w.c.start(NEW, w.load(), w.t)); },
    run(ms) { const end = w.t + ms; while (w.t < end) { w.t += TICK; w.take(w.c.tick(w.load(), w.t)); } },
    ev(e) { return w.take(w.c.event(e, w.load(), w.t)); },
    gone(f) { w.files = w.files.filter((x) => x !== f); return w.ev({ type: 'window-gone', file: f }); },
    join(f) { if (!w.files.includes(f)) w.files.push(f); return w.ev({ type: 'window-joined', file: f }); },
    text: (f = 'A') => w.toasts[f]?.text ?? '', has: (k) => w.log.some((i) => i.kind === k),
    install() { w.run(D.heraldMs + 2 * TICK); w.ev({ type: 'installed' }); } };
  return w;
}

// ---- states ---------------------------------------------------------------------------------------------------
const STATES = ['before', 'waiting', 'asking', 'updating', 'finished'];
const STATE_NAME = { before: 'Before the click', waiting: 'Waiting', asking: 'Asking to cut', updating: 'Updating', finished: 'Finished' };
function inState(state, files) {
  const w = world(files);
  if (state === 'before') return w;
  w.running = 2; w.click();
  if (state === 'asking') w.ev({ type: 'update-now', file: 'A' });
  if (state === 'updating') { w.running = 0; w.run(D.quietMs + 2 * TICK); assert.equal(w.c.state, 'herald'); }
  if (state === 'finished') { w.ev({ type: 'close', file: 'A' }); assert.equal(w.done, 'cancelled'); }
  w.log.length = 0;
  return w;
}

// ---- the matrix: [sentence for the reader, check] ; null = impossible, with the reason --------------------------
const WAIT = /^Grip will update to 0\.17\.0 when it is idle/, ASK = /^Cut \d+ running calls? and restart\?$/, UPD = /^Grip is updating to 0\.17\.0\.{1,3}$/;
const is = (w, phase, re) => { assert.equal(w.c.state, phase); if (re) assert.match(w.text(), re); };
const nothing = (w) => { assert.deepEqual(w.log.filter((i) => i.kind !== 'toast'), []); };
const no = (why) => ({ impossible: why });
const cell = (says, act) => ({ says, act });

const EVENTS = [
  ['Click update on the strip', {
    before: cell('Calls running: waiting toast. Nothing running: updating toast.', (w) => { w.running = 2; w.click(); is(w, 'waiting', WAIT); const i = world(); i.click(); is(i, 'herald', UPD); }),
    waiting: cell('Shows the waiting toast again. Same wait, same 30 min clock.', (w) => { const t0 = w.marker.startedAt; w.run(5000); w.click(); is(w, 'waiting', WAIT); assert.equal(w.marker.startedAt, t0); }),
    asking: cell('Withdraws the question, back to the waiting toast.', (w) => { w.click(); is(w, 'waiting', WAIT); assert.equal(w.c.confirming, false); }),
    updating: cell('Ignored.', (w) => { assert.deepEqual(w.click(), []); is(w, 'herald', UPD); }),
    finished: cell('A fresh attempt.', (w) => { w.click(); is(w, 'waiting', WAIT); }) }],
  ['A new call starts', {
    before: cell('Nothing.', (w) => { w.running = 1; w.run(TICK); assert.deepEqual(w.log, []); }),
    waiting: cell('Count goes up, the 30 s quiet starts over.', (w) => { w.running = 0; w.run(20_000); w.running = 1; w.run(TICK); assert.match(w.text(), /1 call running/); w.running = 0; w.run(D.quietMs - 2 * TICK); is(w, 'waiting'); w.run(3 * TICK); is(w, 'herald', UPD); }),
    asking: cell('The count in the question goes up.', (w) => { w.running = 3; w.run(TICK); is(w, 'waiting', /^Cut 3 running calls and restart\?$/); }),
    updating: cell('Not confirmed by you: back to waiting. Confirmed by you: carries on, the call is counted as cut.', (w) => { w.running = 1; w.run(TICK); is(w, 'waiting', WAIT); assert.ok(!w.has('install-now')); assert.ok(w.marker, 'still pending');
      const f = inState('asking'); f.ev({ type: 'confirm-yes', file: 'A' }); f.running = 3; f.install(); assert.equal(f.log.find((i) => i.kind === 'restart-now').cut, 3); }),
    finished: cell('Nothing.', (w) => { w.running = 5; w.run(TICK); assert.deepEqual(w.log, []); }) }],
  ['A call ends, others still run', {
    before: cell('Nothing.', (w) => { w.run(TICK); assert.deepEqual(w.log, []); }),
    waiting: cell('Count goes down.', (w) => { w.running = 1; w.run(TICK); assert.match(w.text(), /1 call running/); }),
    asking: cell('The count in the question goes down.', (w) => { w.running = 1; w.run(TICK); is(w, 'waiting', /^Cut 1 running call and restart\?$/); }),
    updating: no('nothing runs here unless you confirmed; then it carries on (row above)'),
    finished: cell('Nothing.', (w) => { w.run(TICK); assert.deepEqual(w.log, []); }) }],
  ['The last call ends', {
    before: cell('Nothing.', (w) => { w.run(TICK); assert.deepEqual(w.log, []); }),
    waiting: cell('The count leaves the sentence; 30 s quiet starts.', (w) => { w.running = 0; w.run(TICK); is(w, 'waiting', /^Grip will update to 0\.17\.0 when it is idle\.{1,3}$/); }),
    asking: cell('Nothing left to cut: updates without an answer.', (w) => { w.running = 0; w.run(TICK); is(w, 'herald', UPD); }),
    updating: no('nothing runs here unless you confirmed; then it carries on'),
    finished: cell('Nothing.', (w) => { w.run(TICK); assert.deepEqual(w.log, []); }) }],
  ['30 s with nothing running', {
    before: cell('Nothing.', (w) => { w.run(D.quietMs); assert.deepEqual(w.log, []); }),
    waiting: cell('Updating.', (w) => { w.running = 0; w.run(D.quietMs + 2 * TICK); is(w, 'herald', UPD); }),
    asking: no('with nothing running the question is skipped at once'),
    updating: cell('Carries on.', (w) => { w.run(D.heraldMs + 2 * TICK); is(w, 'installing'); }),
    finished: cell('Nothing.', (w) => { w.run(D.quietMs); assert.deepEqual(w.log, []); }) }],
  ['You press Update now', {
    before: no('no toast yet'),
    waiting: cell('Asks "Cut N running calls and restart?". With nothing running: updates at once.', (w) => { w.ev({ type: 'update-now', file: 'A' }); is(w, 'waiting', ASK); assert.equal(w.toasts.A.button, BUTTON_CONFIRM);
      const i = inState('waiting'); i.running = 0; i.ev({ type: 'update-now', file: 'A' }); is(i, 'herald', UPD); }),
    asking: no('the button now reads Yes, restart now'),
    updating: no('no button'), finished: no('no button') }],
  ['You press Yes, restart now', {
    before: no('no question'), waiting: no('no question'),
    asking: cell('Updates now; result says how many calls were cut.', (w) => { w.ev({ type: 'confirm-yes', file: 'A' }); is(w, 'herald', UPD); w.install(); assert.equal(w.done, 'forced'); assert.equal(w.log.find((i) => i.kind === 'restart-now').cut, 2); }),
    updating: no('no question'), finished: no('no question') }],
  ['The question is not answered for 10 s', {
    before: no('no question'), waiting: no('no question'),
    asking: cell('Back to the waiting toast.', (w) => { w.run(D.confirmMs + TICK); is(w, 'waiting', WAIT); }),
    updating: no('no question'), finished: no('no question') }],
  ['You close the toast', {
    before: no('no toast'),
    waiting: cell('Cancelled. Result: you closed the notification.', (w) => { w.ev({ type: 'close', file: 'A' }); assert.equal(w.text(), TEXT.closed(CUR)); assert.equal(w.done, 'cancelled'); assert.equal(w.marker, null); w.running = 0; w.run(D.quietMs * 2); assert.ok(!w.has('install-now')); }),
    asking: cell('Means "no": back to the waiting toast.', (w) => { w.ev({ type: 'close', file: 'A' }); is(w, 'waiting', WAIT); }),
    updating: cell('Ignored, the update goes on.', (w) => { assert.deepEqual(w.ev({ type: 'close', file: 'A' }), []); is(w, 'herald'); }),
    finished: cell('Nothing.', (w) => { assert.deepEqual(w.ev({ type: 'close', file: 'A' }), []); }) }],
  ['Figma replaces the plugin window', {
    before: cell('Nothing.', (w) => { w.gone('A'); w.join('A'); assert.deepEqual(w.log.map((i) => i.kind), ['drop-toast']); }),
    waiting: cell('The new window shows the waiting toast. Not a cancel.', (w) => { w.gone('A'); w.run(5000); w.join('A'); is(w, 'waiting', WAIT); w.run(D.graceMs); is(w, 'waiting'); }),
    asking: cell('The new window shows the question.', (w) => { w.gone('A'); w.join('A'); is(w, 'waiting', ASK); }),
    updating: cell('The new window shows the updating toast.', (w) => { w.gone('A'); w.join('A'); is(w, 'herald', UPD); }),
    finished: cell('Nothing: that file already had the result.', (w) => { w.gone('A'); w.join('A'); assert.deepEqual(w.log.filter((i) => i.kind === 'toast'), []); }) }],
  ['One of several file windows closes', {
    before: cell('Nothing.', () => {}, ),
    waiting: cell('Its toast goes; the others keep theirs and the wait goes on.', () => { const w = inState('waiting', ['A', 'B']); w.gone('B'); w.run(D.graceMs * 2); is(w, 'waiting', WAIT); assert.ok(!w.toasts.B); }),
    asking: cell('Same; the question stays in the others.', () => { const w = inState('asking', ['A', 'B']); w.gone('B'); is(w, 'waiting', ASK); }),
    updating: cell('The update goes on.', () => { const w = inState('updating', ['A', 'B']); w.gone('B'); w.install(); assert.equal(w.done, 'installed'); }),
    finished: cell('Nothing.', () => { const w = inState('finished', ['A', 'B']); w.gone('B'); assert.equal(w.done, 'cancelled'); }) }],
  ['No window left for 15 s (Figma quit or frozen)', {
    before: cell('Nothing.', (w) => { w.gone('A'); w.run(D.graceMs * 2); assert.deepEqual(w.log.map((i) => i.kind), ['drop-toast']); }),
    waiting: cell('Cancelled. The next window to open is told why, once.', (w) => { w.gone('A'); w.run(D.graceMs + 2 * TICK); assert.equal(w.done, 'cancelled'); assert.equal(w.marker, null); w.join('A'); assert.equal(w.text(), TEXT.noWindow(CUR)); w.gone('A'); w.log.length = 0; w.join('A'); assert.deepEqual(w.log, []); }),
    asking: cell('Cancelled, same notice later.', (w) => { w.gone('A'); w.run(D.graceMs + 2 * TICK); assert.equal(w.done, 'cancelled'); }),
    updating: cell('Already agreed, so it installs. The next window hears "back on" from the new daemon.', (w) => { w.gone('A'); w.install(); assert.equal(w.done, 'installed'); }),
    finished: cell('A window that missed the result gets it once, within 30 min.', () => { const w = inState('waiting'); w.gone('A'); w.run(D.graceMs + 2 * TICK); w.t += D.giveUpMs + 1; w.join('A'); assert.equal(w.text(), '', 'stale news is not shown'); }) }],
  ['Another file opens the plugin', {
    before: cell('Nothing.', (w) => { w.join('B'); assert.deepEqual(w.log, []); }),
    waiting: cell('It shows the waiting toast too.', (w) => { w.join('B'); assert.match(w.text('B'), WAIT); }),
    asking: cell('It shows the question too.', (w) => { w.join('B'); assert.match(w.text('B'), ASK); }),
    updating: cell('It shows the updating toast too.', (w) => { w.join('B'); assert.match(w.text('B'), UPD); }),
    finished: cell('It gets the result once, within 30 min.', (w) => { w.join('B'); assert.equal(w.text('B'), TEXT.closed(CUR)); w.log.length = 0; w.gone('B'); w.join('B'); assert.ok(!w.log.some((i) => i.kind === 'toast')); }) }],
  ['The daemon restarts or crashes', {
    before: no('nothing is saved'),
    waiting: cell('The wait resumes from disk. 30 s quiet starts over, 30 min clock keeps.', (w) => { const r = world(); r.t = w.t + 60_000; r.take(r.c.resume(w.marker, r.load(), r.t)); is(r, 'waiting', WAIT); r.run(D.quietMs - 2 * TICK); is(r, 'waiting'); r.run(3 * TICK); is(r, 'herald', UPD); }),
    asking: cell('The question is dropped, the wait resumes.', (w) => { const r = world(); r.take(r.c.resume(w.marker, r.load(), w.t)); is(r, 'waiting', WAIT); }),
    updating: cell('Not installed yet: resumes the wait. Installed: the new daemon says "back".', (w) => { assert.ok(w.marker, 'marker is kept until installed'); const r = world(); r.take(r.c.resume(w.marker, r.load(), w.t)); is(r, 'waiting');
      const n = new RestartCoordinator(D, NEW); assert.deepEqual(n.resume(w.marker, { running: 0, files: ['A'] }, w.t).map((i) => i.kind), ['drop-pending', 'done']); }),
    finished: cell('Nothing: nothing is pending.', (w) => { assert.equal(w.marker, null); }) }],
  ['30 minutes pass', {
    before: cell('Nothing.', (w) => { w.run(D.giveUpMs); assert.deepEqual(w.log, []); }),
    waiting: cell('Gives up, says so.', (w) => { w.run(D.giveUpMs + TICK); assert.equal(w.done, 'gave-up'); assert.equal(w.text(), TEXT.gaveUp(30)); assert.equal(w.marker, null); assert.ok(!w.has('restart-now')); }),
    asking: cell('Gives up, says so.', (w) => { w.t += D.giveUpMs; w.run(TICK); assert.equal(w.done, 'gave-up'); }),
    updating: cell('Too late to stop: it installs.', (w) => { w.t += D.giveUpMs; w.install(); assert.equal(w.done, 'installed'); }),
    finished: cell('Nothing.', (w) => { w.run(D.giveUpMs); assert.deepEqual(w.log, []); }) }],
  ['The install fails', {
    before: no('nothing is installing'), waiting: no('nothing is installing'), asking: no('nothing is installing'),
    updating: cell('Says why; no restart; you click update to try again.', (w) => { w.run(D.heraldMs + 2 * TICK); w.ev({ type: 'install-failed', reason: 'disk is full' }); assert.equal(w.text(), TEXT.failed('disk is full')); assert.equal(w.done, 'failed'); assert.ok(!w.has('restart-now')); assert.equal(w.marker, null); }),
    finished: no('nothing is installing') }],
];

const TEXTS = [
  ['Waiting, calls running', TEXT.waiting(NEW, 2, '...')], ['Waiting, nothing running', TEXT.waiting(NEW, 0, '...')], ['Question', TEXT.confirm(2)], ['Updating', TEXT.updating(NEW, '...')],
  ['Done', TEXT.back(NEW)], ['Done, calls cut', TEXT.cut(NEW, 2)], ['You closed it', TEXT.closed(CUR)], ['Window was closed', TEXT.noWindow(CUR)], ['Gave up', TEXT.gaveUp(30)], ['Install failed', TEXT.failed('<reason>')],
  ['Button', BUTTON_UPDATE], ['Button on the question', BUTTON_CONFIRM],
];

if (process.argv.includes('--matrix')) {
  console.log('| Event | ' + STATES.map((s) => STATE_NAME[s]).join(' | ') + ' |'); console.log('|---'.repeat(STATES.length + 1) + '|');
  for (const [name, row] of EVENTS) console.log('| ' + name + ' | ' + STATES.map((s) => row[s].impossible ? 'impossible: ' + row[s].impossible : row[s].says).join(' | ') + ' |');
  console.log(); for (const [k, t] of TEXTS) console.log(`${k}: ${t}`);
  process.exit(0);
}

let cells = 0;
for (const [name, row] of EVENTS) for (const s of STATES) {
  assert.ok(row[s], `${name} / ${s}: cell missing`);
  if (row[s].impossible) continue;
  try { row[s].act(inState(s)); } catch (e) { console.log('FAIL', name, '/', s); throw e; }
  cells++;
}
console.log(`ok   matrix: ${EVENTS.length} events x ${STATES.length} states, ${cells} possible cells checked`);

// ---- texts ----------------------------------------------------------------------------------------------------
for (const [, t] of TEXTS) assert.ok(!/[()\[\]]/.test(t), 'brackets in: ' + t);
assert.equal(new Set(TEXTS.map(([, t]) => t)).size, TEXTS.length, 'two situations share a text');
console.log('ok   texts: no brackets, no two situations share a sentence');

// ---- sequences the matrix does not cover ------------------------------------------------------------------------
{ const w = world(); w.click(); w.run(TICK); assert.equal(w.text(), 'Grip is updating to 0.17.0..'); w.install(); assert.equal(w.done, 'installed');
  assert.ok(w.log.find((i) => i.kind === 'install-now').at - 1_000_000 >= D.heraldMs); assert.equal(w.marker, null); console.log('ok   idle click: announce 3 s, install, restart'); }
{ assert.equal(new BackNotifier(NEW, { version: NEW }).hello('A')[0].text, TEXT.back(NEW)); assert.equal(new BackNotifier(NEW, { version: NEW, cut: 1 }).hello('A')[0].text, TEXT.cut(NEW, 1));
  const b = new BackNotifier(NEW, { version: NEW }); b.hello('A'); assert.deepEqual(b.hello('A'), []); assert.equal(b.hello('B').length, 1);
  assert.deepEqual(new BackNotifier('0.17.1', { version: NEW }).hello('A'), []); assert.deepEqual(new BackNotifier(NEW, null).hello('A'), []); console.log('ok   "back on": once per file, only for the installed version'); }
{ const events = []; const shown = [];
  const slots = createToastSlots((file, text, button, onEnd) => { const r = { onEnd, live: true }; shown.push(r); return { cancel() { if (r.live) { r.live = false; onEnd('dismiss'); } } }; }, (e) => events.push(e));
  const t = (button) => ({ kind: 'toast', file: 'A', text: 'x', button });
  const end = (reason) => shown[shown.length - 1].onEnd(reason);
  for (let i = 0; i < 5; i++) slots.apply(t(BUTTON_UPDATE)); assert.deepEqual(events, [], 'own replacements');
  end('dismiss'); assert.deepEqual(events.splice(0), [{ type: 'close', file: 'A' }]);
  slots.apply(t(BUTTON_UPDATE)); end('action_button_click'); assert.deepEqual(events.splice(0), [{ type: 'update-now', file: 'A' }]);
  slots.apply(t(BUTTON_CONFIRM)); end('action_button_click'); assert.deepEqual(events.splice(0), [{ type: 'confirm-yes', file: 'A' }]);
  slots.apply(t(BUTTON_UPDATE)); end('timeout'); slots.apply(t(null)); end('dismiss'); assert.deepEqual(events, []);
  slots.apply(t(BUTTON_UPDATE)); slots.apply({ kind: 'drop-toast', file: 'A' }); slots.apply(t(BUTTON_UPDATE)); slots.apply({ kind: 'clear-toasts' }); assert.deepEqual(events, []);
  console.log('ok   toasts: our own swaps, timeouts and gone windows never count as a close'); }
console.log('update-restart.mjs OK');
