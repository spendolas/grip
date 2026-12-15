// Prints a Grip run_script body (install the library once as globalThis.__RC, see below) that drives the REAL RestartCoordinator (src/bridge/src/update-restart.ts, compiled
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
  A: { path: 1, title: 'idle at the click', calls: [], do: 'nothing: the update should go through at once' },
  B: { path: 2, title: 'busy 20 s, ends inside the countdown', calls: [[0, 20000]], do: 'nothing: leave the toast alone' },
  C: { path: 3, title: 'busy past the cap, then quiet', calls: [[0, 40000]], do: 'nothing: toast turns into "when it is idle", then installs ~5 s after the call ends' },
  D: { path: 5, title: 'busy forever (give up)', calls: [[0, FOREVER]], do: 'nothing: leave the toast alone for 90 s' },
  E: { path: 7, title: 'Update now, then Yes', calls: [[0, FOREVER], [0, FOREVER]], do: 'click "Update now", then click "Yes, restart now"' },
  F: { path: '8b', title: 'Update now, then ignore the confirm', calls: [[0, FOREVER]], do: 'click "Update now", then do nothing for 10 s; then close the toast by hand (X)' },
  G: { path: '6a', title: 'close the toast in the countdown', calls: [[0, FOREVER]], do: 'close the toast by hand (X), do not click the button' },
  H: { path: 4, title: 'a new call arrives in the quiet window', calls: [[0, 36000], [38000, 42000]], do: 'nothing: install should come ~5 s after the SECOND call ends' },
  I: { path: '8a', title: 'Update now, then close the confirm', calls: [[0, FOREVER]], do: 'click "Update now", then close the confirm toast (X): countdown should come back; then close that too' },
  J: { path: '7 (while pending)', title: 'Update now while pending', calls: [[0, FOREVER]], do: 'wait until the toast says "when it is idle" (~30 s), click "Update now", then "Yes, restart now"' },
};

const thin = process.argv.includes('--thin');   // runner only: expects globalThis.__RC (the library) to be installed already
const name = process.argv[2];
if (!name || name === '--list') { for (const [k, s] of Object.entries(SCENARIOS)) console.log(`${k}: ${s.title}. You: ${s.do}`); process.exit(0); }
const sc = SCENARIOS[name];
if (!sc) { console.error('unknown scenario ' + name); process.exit(1); }

process.stdout.write(`${thin ? 'const { RestartCoordinator, createToastSlots, BackNotifier } = globalThis.__RC;' : lib}
const SCEN = ${JSON.stringify({ name, ...sc })};
const CFG = { countdownMs: 30000, quietMs: 5000, giveUpMs: 90000, confirmMs: 10000, dotsMs: 700, heraldMs: 3000 };
const FILE = 'Plugin Dev';
const log = []; const t0 = Date.now(); const el = () => Date.now() - t0;
const L = (e) => log.push({ t: el(), event: e });
const running = () => SCEN.calls.filter(([a, b]) => el() >= a && el() < b).length;
const load = () => ({ running: running(), files: [FILE] });
const co = new RestartCoordinator(CFG);
let over = false; let result = null; let tickTimer = null; let settle = 300; let herald = 0;
const slots = createToastSlots((file, text, button, onEnd) => {
  text = '[Path ' + SCEN.path + ': ' + SCEN.title + '] ' + text;
  L('toast "' + text + '" [' + button + ']');
  return figma.notify(text, Object.assign({ timeout: button ? Infinity : (/back on/.test(text) ? 5000 : 10000), onDequeue: (r) => { L('toast ended: ' + r); onEnd(r); } }, button ? { button: { text: button, action: () => true } } : {}));
}, (ev) => { L('USER ' + ev.type); handle(co.event(ev, load(), el())); });
function handle(intents) {
  for (const i of intents) {
    if (i.kind === 'toast') { slots.apply(i); continue; }
    if (i.kind === 'clear-toasts') { slots.apply(i); continue; }
    L('intent ' + i.kind + (i.kind === 'restart-now' ? ' cut=' + i.cut : i.kind === 'done' ? ' ' + i.how : i.kind === 'notice' ? ' "' + i.text + '"' : ''));
    if (i.kind === 'notice') figma.notify('[Path ' + SCEN.path + '] ' + i.text, { timeout: 5000 });
    if (i.kind === 'install-now') herald = i.afterMs;
    if (i.kind === 'restart-now') {
      // Stands in for the real restart: the NEW daemon would greet each file once, here after a fake 1 s restart.
      settle = herald + 1000 + 5500;
      setTimeout(() => { L('(sim) daemon restarted; new daemon says hello'); for (const t of new BackNotifier('0.17.0', { version: '0.17.0' }).hello(FILE)) slots.apply(t); }, herald + 1000);
    }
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
if (!over) slots.apply({ kind: 'clear-toasts' });
if (!over) L('sim stopped at its own time limit (' + co.state + ')');
await new Promise((r) => setTimeout(r, settle));
return { scenario: SCEN.name + ': ' + SCEN.title, result, state: co.state, log };
`);
