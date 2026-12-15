// Prints a Grip run_script body that drives the REAL RestartCoordinator (src/bridge/src/update-restart.ts, compiled
// to src/bridge/dist) inside Figma, with compressed times and a scripted fake agent load. Toasts are real Figma
// toasts; the button action and onDequeue reasons feed the coordinator; our own replacements are never a user close
// (createToastSlots). Nothing in the Figma document is touched.
//
//   node scripts/sim/update-restart-sim.mjs <scenario> > body.js     (then pass body.js's text to Grip run_script)
//   node scripts/sim/update-restart-sim.mjs --list
//
// Needs `npm run build` first (reads src/bridge/dist/update-restart.js). Compressed: cap 30 s, quiet 5 s,
// give-up 90 s, confirm 10 s; the countdown text still counts m:ss. Run each scenario with run_script timeoutMs 120000.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const lib = readFileSync(join(here, '../../src/bridge/dist/update-restart.js'), 'utf8')
  .replace(/^export\s+/gm, '').replace(/^\/\/# sourceMappingURL.*$/gm, '');

const FOREVER = 1e9;
// `calls`: scripted agent load, ms since the click. `do`: what the person at the screen is asked to do.
export const SCENARIOS = {
  A: { title: 'idle at the click', calls: [], do: 'nothing: the update should go through at once' },
  B: { title: 'busy 20 s, ends inside the countdown', calls: [[0, 20000]], do: 'nothing: leave the toast alone' },
  C: { title: 'busy past the cap, then quiet', calls: [[0, 40000]], do: 'nothing: toast turns into "when it is idle", then installs ~5 s after the call ends' },
  D: { title: 'busy forever (give up)', calls: [[0, FOREVER]], do: 'nothing: leave the toast alone for 90 s' },
  E: { title: 'Update now, then Yes', calls: [[0, FOREVER], [0, FOREVER]], do: 'click "Update now", then click "Yes, restart now"' },
  F: { title: 'Update now, then ignore the confirm', calls: [[0, FOREVER]], do: 'click "Update now", then do nothing for 10 s; then close the toast by hand (X)' },
  G: { title: 'close the toast in the countdown', calls: [[0, FOREVER]], do: 'close the toast by hand (X), do not click the button' },
  H: { title: 'a new call arrives in the quiet window', calls: [[0, 36000], [38000, 42000]], do: 'nothing: install should come ~5 s after the SECOND call ends' },
  I: { title: 'Update now, then close the confirm', calls: [[0, FOREVER]], do: 'click "Update now", then close the confirm toast (X): countdown should come back; then close that too' },
  J: { title: 'Update now while pending', calls: [[0, FOREVER]], do: 'wait until the toast says "when it is idle" (~30 s), click "Update now", then "Yes, restart now"' },
};

const name = process.argv[2];
if (!name || name === '--list') { for (const [k, s] of Object.entries(SCENARIOS)) console.log(`${k}: ${s.title}. You: ${s.do}`); process.exit(0); }
const sc = SCENARIOS[name];
if (!sc) { console.error('unknown scenario ' + name); process.exit(1); }

process.stdout.write(`${lib}
const SCEN = ${JSON.stringify({ name, ...sc })};
const CFG = { countdownMs: 30000, quietMs: 5000, giveUpMs: 90000, confirmMs: 10000, dotsMs: 700 };
const FILE = 'Plugin Dev';
const log = []; const t0 = Date.now(); const el = () => Date.now() - t0;
const L = (e) => log.push({ t: el(), event: e });
const running = () => SCEN.calls.filter(([a, b]) => el() >= a && el() < b).length;
const load = () => ({ running: running(), files: [FILE] });
const co = new RestartCoordinator(CFG);
let over = false; let result = null; let tickTimer = null;
const slots = createToastSlots((file, text, button, onEnd) => {
  L('toast "' + text + '" [' + button + ']');
  return figma.notify(text, { timeout: Infinity, button: { text: button, action: () => true }, onDequeue: (r) => { L('toast ended: ' + r); onEnd(r); } });
}, (ev) => { L('USER ' + ev.type); handle(co.event(ev, load(), el())); });
function handle(intents) {
  for (const i of intents) {
    if (i.kind === 'toast') { slots.apply(i); continue; }
    if (i.kind === 'clear-toasts') { slots.apply(i); continue; }
    L('intent ' + i.kind + (i.kind === 'restart-now' ? ' cut=' + i.cut : i.kind === 'done' ? ' ' + i.how : i.kind === 'notice' ? ' "' + i.text + '"' : ''));
    if (i.kind === 'notice') figma.notify(i.text, { timeout: 4000 });
    if (i.kind === 'done') { over = true; result = i.how; }
  }
}
L('click on the strip; load=' + running());
handle(co.start('0.17.0', load(), el()));
await new Promise((resolve) => {
  const step = () => {
    if (over || el() > 112000) return resolve();
    handle(co.tick(load(), el()));
    tickTimer = setTimeout(step, 700);
  };
  step();
});
slots.apply({ kind: 'clear-toasts' });
if (!over) L('sim stopped at its own time limit (' + co.state + ')');
await new Promise((r) => setTimeout(r, 300));
return { scenario: SCEN.name + ': ' + SCEN.title, result, state: co.state, log };
`);
