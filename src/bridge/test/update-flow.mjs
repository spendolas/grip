// The update flow in the real daemon's glue (update-flow.ts): the pure coordinator is driven with a fake clock and a
// fake bridge; then a real PluginBridge + fake plugin check the toast frames, the end events and what counts as load.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
process.env.GRIP_REQUEST_TIMEOUT_MS = '300';
process.env.GRIP_NO_UPDATE_CHECK = '1';
delete process.env.GRIP_PAIRING;
const { UpdateFlow } = await import('../dist/update-flow.js');
const { PluginBridge } = await import('../dist/ws-server.js');
setTimeout(() => { console.error('update-flow: timed out'); process.exit(1); }, 40_000).unref();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmp = mkdtempSync(join(tmpdir(), 'grip-flow-'));

// ---- part 1: fake bridge, fake clock ----
function rig(over = {}) {
  const bridge = new EventEmitter();
  const st = { running: 0, files: new Map([['FILE-A', { sessionId: 'w1', toasts: true }]]), t: 1_000_000, extra: 0, installs: [], restarts: [], failInstall: null };
  const frames = []; const shown = []; const cancelled = [];
  bridge.restartLoad = () => ({ running: st.running, files: st.files });
  bridge.toastShow = (sid, toastId, message, button, timeout) => { shown.push({ sid, toastId, message, button, timeout }); return true; };
  bridge.toastCancel = (sid, toastId) => { cancelled.push(toastId); };
  bridge.sendTo = (sid, msg) => { frames.push({ sid, ...msg }); };
  bridge.pushUpdate = (sid) => { frames.push({ sid, pushed: true }); };
  const pendingPath = join(tmp, `pending-${Math.random().toString(36).slice(2)}.json`);
  const flow = new UpdateFlow({
    bridge, current: '0.16.1', pendingPath, tickMs: 0, now: () => st.t, extraRunning: () => st.extra,
    install: async (v) => { st.installs.push(v); return st.failInstall ? { ok: false, reason: st.failInstall } : { ok: true }; },
    restart: (cut) => st.restarts.push(cut), ...over,
  });
  const adv = async (ms) => { st.t += ms; flow.tick(); await sleep(5); };
  return { bridge, st, flow, frames, shown, cancelled, pendingPath, adv };
}
const last = (r) => r.shown[r.shown.length - 1];

{ // nothing running: announce, install, restart
  const r = rig();
  r.flow.start('0.17.0', 'w1');
  assert.ok(r.frames.some((f) => f.type === 'update_result' && f.status === 'pending'), 'the strip is told it is pending');
  assert.match(last(r).message, /^Grip is updating to 0\.17\.0/);
  assert.equal(last(r).button, null);
  assert.ok(existsSync(r.pendingPath), 'the wait is written down');
  await r.adv(2000); assert.deepEqual(r.st.installs, [], 'the announcement is shown first');
  await r.adv(1500); await sleep(20);
  assert.deepEqual(r.st.installs, ['0.17.0']);
  assert.deepEqual(r.st.restarts, [0], 'restarted with no calls cut');
  assert.ok(!existsSync(r.pendingPath), 'the marker is gone once installed');
  assert.ok(r.frames.some((f) => f.status === 'updated' && f.restart === 'scheduled'), 'the strip polls fast');
  r.flow.dispose();
}

{ // busy: one waiting toast with a button; installs at the first quiet moment; timed-out calls count as busy
  const r = rig({ cfg: { quietMs: 1000 } });
  r.st.running = 2;
  r.flow.start('0.17.0', 'w1');
  assert.equal(last(r).button, 'Update now');
  assert.match(last(r).message, /when it is idle\. 2 calls running/);
  assert.equal(last(r).timeout, null, 'a button toast stays until answered');
  await r.adv(5000); assert.deepEqual(r.st.installs, []);
  r.st.running = 0; r.st.extra = 1;               // a bridge-side tool call is still running
  await r.adv(3000); assert.deepEqual(r.st.installs, [], 'extra running calls count too');
  r.st.extra = 0;
  await r.adv(500); await r.adv(1500);            // quiet for 1 s: announce, then install
  await r.adv(3500); await sleep(20);
  assert.deepEqual(r.st.installs, ['0.17.0']);
  assert.deepEqual(r.st.restarts, [0]);
  r.flow.dispose();
}

{ // Update now -> question -> yes: forced restart that says how many calls it cut
  const r = rig();
  r.st.running = 3;
  r.flow.start('0.17.0', 'w1');
  r.bridge.emit('toast-end', { toastId: last(r).toastId, reason: 'action_button_click' });
  assert.match(last(r).message, /^Cut 3 running calls and restart\?/);
  assert.equal(last(r).button, 'Yes, restart now');
  r.bridge.emit('toast-end', { toastId: last(r).toastId, reason: 'action_button_click' });
  await r.adv(3500); await sleep(20);
  assert.deepEqual(r.st.installs, ['0.17.0']);
  assert.deepEqual(r.st.restarts, [3], 'the cut count reaches the restart');
  r.flow.dispose();
}

{ // closing the waiting toast cancels; the strip is released and told to re-offer
  const r = rig();
  r.st.running = 1;
  r.flow.start('0.17.0', 'w1');
  r.bridge.emit('toast-end', { toastId: last(r).toastId, reason: 'dismiss' });
  assert.match(last(r).message, /Update cancelled\. You closed the notification/);
  assert.ok(r.frames.some((f) => f.status === 'ended'), 'the strip leaves "pending"');
  assert.ok(r.frames.some((f) => f.pushed), 'and is offered the update again');
  assert.ok(!existsSync(r.pendingPath));
  assert.deepEqual(r.st.installs, []);
  r.flow.dispose();
}

{ // a failed install says why and releases the strip
  const r = rig();
  r.st.failInstall = 'disk is full';
  r.flow.start('0.17.0', 'w1');
  await r.adv(3500); await sleep(20);
  assert.match(last(r).message, /could not update: disk is full/);
  assert.deepEqual(r.st.restarts, []);
  assert.ok(r.frames.some((f) => f.status === 'ended'));
  r.flow.dispose();
}

{ // a replaced window: the toast moves to the new window of the same file
  const r = rig();
  r.st.running = 1;
  r.flow.start('0.17.0', 'w1');
  const n = r.shown.length;
  r.st.files = new Map([['FILE-A', { sessionId: 'w2', toasts: true }]]);
  r.bridge.emit('session-change');
  assert.ok(r.shown.length > n && last(r).sid === 'w2', 'shown in the new window');
  r.flow.dispose();
}

{ // installed, restart not happened yet: the message keeps animating until the process is gone
  const r = rig();
  r.flow.start('0.17.0', 'w1');
  await r.adv(3500); await sleep(20);
  assert.deepEqual(r.st.restarts.length, 1, 'restart asked for');
  const n = r.shown.length;
  await r.adv(700); await r.adv(700);
  assert.ok(r.shown.length > n && /^Grip is updating to/.test(last(r).message), 'the dots keep moving');
  r.flow.dispose();
}

{ // the window is closed past the grace time: the wait is cancelled, and the window hears so when it comes back
  const r = rig();
  r.st.running = 1;
  r.flow.start('0.17.0', 'w1');
  r.st.files = new Map(); r.bridge.emit('session-change');
  await r.adv(16_000);
  assert.equal(r.flow.phase, 'done', 'cancelled after the grace time');
  const n = r.shown.length;
  r.st.files = new Map([['FILE-A', { sessionId: 'w2', toasts: true }]]); r.bridge.emit('session-change');
  assert.ok(r.shown.length === n + 1 && /The Figma window was closed/.test(last(r).message) && last(r).sid === 'w2', 'the returning window is told');
  r.st.files = new Map(); r.bridge.emit('session-change');
  r.st.files = new Map([['FILE-A', { sessionId: 'w3', toasts: true }]]); r.bridge.emit('session-change');
  assert.equal(r.shown.length, n + 1, 'told once');
  r.flow.dispose();
}

{ // resume: the daemon restarted with a pending marker on disk
  const r0 = rig();
  writeFileSync(r0.pendingPath, JSON.stringify({ version: '0.17.0', startedAt: r0.st.t - 5000 }));
  r0.st.running = 1;
  assert.equal(r0.flow.resume(), true);
  assert.match(last(r0).message, /when it is idle/);
  r0.flow.dispose();
  const r1 = rig();
  assert.equal(r1.flow.resume(), false, 'no marker, nothing to resume');
  r1.flow.dispose();
}

// ---- part 2: a real PluginBridge and a fake plugin ----
const port = await new Promise((res) => { const s = createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
const bridge = new PluginBridge(port);
await new Promise((r) => bridge.once('listening', r));
async function plugin(name, caps) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, { origin: 'null' });
  const c = { ws, frames: [], held: [] };
  ws.on('message', (raw) => { const m = JSON.parse(raw.toString()); c.frames.push(m); if (m.method === 'get_styles') c.held.push(m); });
  ws.on('error', () => {});
  await new Promise((r) => ws.on('open', r));
  while (!c.frames.some((f) => f.kind === 'welcome')) await sleep(10);
  ws.send(JSON.stringify({ kind: 'hello', version: '0.17.0', capabilities: caps, fileKey: 'KEY-' + name, fileName: name, currentPageId: '0:1', currentPageName: 'P' }));
  while (!bridge.snapshot().plugins.some((p) => p.fileName === name && p.hello)) await sleep(10);
  return c;
}
const p = await plugin('A', ['toasts']);
const old = await plugin('B', []);
const ends = [];
bridge.on('toast-end', (e) => ends.push(e));
const sidA = bridge.snapshot().plugins.find((x) => x.fileName === 'A').sessionId;
const sidB = bridge.snapshot().plugins.find((x) => x.fileName === 'B').sessionId;

assert.equal(bridge.toastShow(sidA, 'u1', 'Waiting', 'Update now', null), true);
while (!p.frames.some((x) => x.method === 'toast')) await sleep(10);
let f = p.frames.find((x) => x.method === 'toast');
assert.deepEqual([f.params.toastId, f.params.message, f.params.button, f.params.persistent], ['u1', 'Waiting', 'Update now', true]);
assert.equal(f.params.timeout, undefined, 'no timeout is sent for a persistent toast (Infinity is not JSON)');
bridge.toastShow(sidB, 'u2', 'Plain', 'Update now', null);
while (!old.frames.some((x) => x.method === 'notify')) await sleep(10);
assert.ok(old.frames.some((x) => x.method === 'notify' && x.params.message === 'Plain'), 'a window without the capability gets a plain toast');
p.ws.send(JSON.stringify({ event: 'toast_end', data: { toastId: 'u1', reason: 'action_button_click' } }));
while (!ends.length) await sleep(10);
assert.deepEqual(ends[0], { sessionId: sidA, toastId: 'u1', reason: 'action_button_click' });
bridge.toastCancel(sidA, 'u1');
while (!p.frames.some((x) => x.method === 'toast_cancel')) await sleep(10);
assert.ok(p.frames.some((x) => x.method === 'toast_cancel' && x.params.toastId === 'u1'));

// load: files and sent calls count; so does a call that timed out and may still be running
let l = bridge.restartLoad();
assert.equal(l.running, 0);
assert.deepEqual([...l.files.keys()].sort(), ['KEY-A', 'KEY-B']);
assert.equal(l.files.get('KEY-A').toasts, true);
assert.equal(l.files.get('KEY-B').toasts, false);
const call = bridge.request('get_styles', {}, { id: 'mcp1', bind: { key: 'KEY-A' } }).catch((e) => e);
while (!p.held.length) await sleep(10);
assert.equal(bridge.restartLoad().running, 1, 'a sent call counts');
const err = await call;
assert.match(String(err.message ?? err), /exceeded|timeout/i);
assert.equal(bridge.restartLoad().running, 1, 'a timed-out call that may still be running keeps the restart waiting');
p.ws.send(JSON.stringify({ id: p.held[0].id, result: [] }));
while (bridge.restartLoad().running !== 0) await sleep(10);

p.ws.close(); old.ws.close();
rmSync(tmp, { recursive: true, force: true });
console.log('update-flow.mjs: OK');
process.exit(0);
