// Prints a Grip run_script body that drives the REAL RestartCoordinator (src/bridge/src/update-restart.ts, compiled
// to src/bridge/dist) inside Figma, with compressed times and a scripted fake agent load. Toasts are real Figma
// toasts; button clicks and closes feed the coordinator. Nothing in the Figma document is touched.
//
//   node scripts/sim/update-restart-sim.mjs --list
//   node scripts/sim/update-restart-sim.mjs --lib          (run_script once: installs globalThis.__RC)
//   node scripts/sim/update-restart-sim.mjs <n>            (run_script with timeoutMs 120000, one ending at a time)
//
// Needs `npm run build` first. Compressed: quiet 5 s, give-up 90 s, confirm 10 s, no-window grace 5 s.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const lib = () => readFileSync(join(here, '../../src/bridge/dist/update-restart.js'), 'utf8')
  .replace(/^export\s+/gm, '').replace(/^\/\/.*$/gm, '');

const FOREVER = 1e9;
// calls: fake agent load, [start, end] ms since the click. script: things that happen without you.
export const ENDINGS = {
  1: { title: 'nothing running', calls: [], do: 'nothing' },
  2: { title: 'busy, then quiet', calls: [[0, 12000]], do: 'nothing' },
  3: { title: 'Update now, then Yes', calls: [[0, FOREVER], [0, FOREVER]], do: 'click "Update now", then "Yes, restart now"' },
  4: { title: 'Update now, then not answering', calls: [[0, 40000]], do: 'click "Update now", then leave the question alone' },
  5: { title: 'you close the toast', calls: [[0, FOREVER]], do: 'close the toast by hand, do not click the button' },
  6: { title: 'never quiet, gives up', calls: [[0, FOREVER]], do: 'nothing for 90 s' },
  7: { title: 'plugin window replaced', calls: [[0, 18000]], do: 'nothing', script: [[6000, 'gone'], [8000, 'join']] },
  8: { title: 'Figma closed, then reopened', calls: [[0, FOREVER]], do: 'nothing', script: [[5000, 'gone'], [15000, 'join']] },
  9: { title: 'install fails', calls: [[0, 8000]], do: 'nothing', fail: 'disk is full' },
};

const arg = process.argv[2];
if (!arg || arg === '--list') { for (const [k, s] of Object.entries(ENDINGS)) console.log(`${k}: ${s.title}. You: ${s.do}`); process.exit(0); }
if (arg === '--lib') { writeFileSync(1, `globalThis.__RC = (function () {\n${lib()}\nreturn { RestartCoordinator, createToastSlots, BackNotifier };\n})();\nreturn Object.keys(globalThis.__RC);\n`); process.exit(0); }
const sc = ENDINGS[arg];
if (!sc) { console.error('unknown ending ' + arg); process.exit(1); }

process.stdout.write(`const { RestartCoordinator, createToastSlots, BackNotifier } = globalThis.__RC;
const SC = ${JSON.stringify(sc)};
const CFG = { quietMs: 5000, giveUpMs: 90000, confirmMs: 10000, dotsMs: 700, heraldMs: 3000, graceMs: 5000 };
const FILE = 'Plugin Dev';
const log = []; const t0 = Date.now(); const el = () => Date.now() - t0;
const L = (e) => log.push({ t: el(), event: e });
const running = () => SC.calls.filter(([a, b]) => el() >= a && el() < b).length;
let present = true;
const load = () => ({ running: running(), files: present ? [FILE] : [] });
const co = new RestartCoordinator(CFG, '0.16.1');
let doneAt = null; let how = null; let cut = 0; let back = null;
const slots = createToastSlots((file, raw, button, onEnd) => {
  const text = raw.replace(/after \\d+ minutes/, 'after 30 minutes');   // compressed run, real wording
  L('toast "' + text + '"' + (button ? ' [' + button + ']' : ''));
  const opts = { timeout: button ? Infinity : (/updating to/.test(text) ? 10000 : 6000), onDequeue: (r) => { onEnd(r); } };
  if (button) opts.button = { text: button, action: () => true };
  return figma.notify(text, opts);
}, (ev) => { L('USER ' + ev.type); handle(co.event(ev, load(), el())); });
function handle(intents) {
  for (const i of intents) {
    if (i.kind === 'toast' || i.kind === 'clear-toasts' || i.kind === 'drop-toast') { slots.apply(i); continue; }
    L(i.kind + (i.kind === 'restart-now' ? ' cut=' + i.cut : i.kind === 'done' ? ' ' + i.how : ''));
    if (i.kind === 'install-now') handle(co.event(SC.fail ? { type: 'install-failed', reason: SC.fail } : { type: 'installed' }, load(), el()));
    if (i.kind === 'restart-now') { cut = i.cut; back = el() + 1000; }
    if (i.kind === 'done') { how = i.how; doneAt = el(); }
  }
}
const script = (SC.script || []).slice();
L('click update; calls running: ' + running());
handle(co.start('0.17.0', load(), el()));
await new Promise((resolve) => {
  const step = () => {
    while (script.length && el() >= script[0][0]) {
      const what = script.shift()[1];
      L('(sim) window ' + (what === 'gone' ? 'gone' : 'back'));
      present = what !== 'gone';
      handle(co.event({ type: what === 'gone' ? 'window-gone' : 'window-joined', file: FILE }, load(), el()));
    }
    if (back !== null && el() >= back) { back = null; L('(sim) new daemon says hello'); for (const t of new BackNotifier('0.17.0', { version: '0.17.0', cut }).hello(FILE)) slots.apply(t); }
    handle(co.tick(load(), el()));
    if ((doneAt !== null && !script.length && el() > doneAt + 7500) || el() > 115000) return resolve();
    setTimeout(step, 700);
  };
  step();
});
slots.apply({ kind: 'clear-toasts' });
const toasts = log.filter((e) => e.event.startsWith('toast '));
const plain = (s) => s.replace(/\\.+"/, '"').replace(/\\.{2,}/g, '');
const seen = []; for (const e of toasts) { const k = plain(e.event); if (!seen.some((x) => x.k === k)) seen.push({ k, t: e.t }); }
return { ending: SC.title, how, firstSeen: seen.map((x) => x.t + ' ' + x.k), events: log.filter((e) => !e.event.startsWith('toast ')).map((e) => e.t + ' ' + e.event) };
`);
