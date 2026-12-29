// The front gives up (no bridge for a long while) while calls are waiting: every one gets an answer before the
// process ends, also one that arrives during the shutdown. The bridge here is a stand-in that takes calls and never
// answers them, then stops being reachable without closing the connections it has.
import assert from 'node:assert';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { request } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((res) => { const s = createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
const waitFor = async (what, pred, ms = 20_000) => { for (const t = Date.now(); Date.now() - t < ms;) { if (await pred()) return; await sleep(50); } throw new Error('timed out: ' + what); };
const http = await freePort();
const home = mkdtempSync(join(tmpdir(), 'grip-stop-'));
const ipc = process.platform === 'win32' ? `\\\\.\\pipe\\grip-stop-${process.pid}` : join(home, 's.sock');
const env = { ...process.env, HOME: home, GRIP_TEST: '1', GRIP_HTTP_PORT: String(http), GRIP_HOME: join(home, 'g'), GRIP_IPC_PATH: ipc,
  GRIP_STATUS_PATH: join(home, 'status'), GRIP_LOG_PATH: join(home, 'log'), GRIP_NO_RUNTIME: '1', GRIP_FRONT_REVIVE: '0',
  GRIP_FRONT_WAIT_MS: '120000', GRIP_FRONT_GIVE_UP_MS: '6000' };       // so nothing is answered before the front gives up

const received = [];
const bridge = createServer((s) => {
  let buf = '';
  s.on('error', () => {});
  s.on('data', (d) => {
    buf += d;
    for (let nl; (nl = buf.indexOf('\n')) >= 0; buf = buf.slice(nl + 1)) {
      const m = JSON.parse(buf.slice(0, nl));
      if (m.method === 'initialize') s.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: '2025-03-26', capabilities: {}, serverInfo: { name: 'stub', version: '0' } } }) + '\n');
      else if (m.method === 'tools/call') received.push(m.params.name);
    }
  });
});

// One POST. `body` is sent when finish() is called, so a request can start before the shutdown and end during it.
function post(message, session) {
  let finish;
  const done = new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: http, path: '/mcp', method: 'POST', agent: false,
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(session ? { 'mcp-session-id': session } : {}) } }, (res) => {
      let text = '';
      res.on('data', (d) => { text += d; });
      res.on('end', () => {
        const data = text.split('\n').filter((l) => l.startsWith('data: ')).map((l) => JSON.parse(l.slice(6)));
        resolve({ status: res.statusCode, session: res.headers['mcp-session-id'], answer: data.find((m) => m.id === message.id) ?? null });
      });
      res.on('error', reject);
    });
    req.on('error', reject);
    req.flushHeaders();
    finish = () => req.end(JSON.stringify(message));
  });
  done.catch(() => {});
  return { done, finish: () => { finish(); return done; } };
}
const send = (message, session) => post(message, session).finish();
const init = (id) => ({ jsonrpc: '2.0', id, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '0' } } });
const call = (id, name, args = {}) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } });
const within = (p, ms, what) => Promise.race([p, sleep(ms).then(() => { throw new Error('no answer: ' + what); })]);

let front;
try {
  await new Promise((r) => bridge.listen(ipc, r));
  front = spawn(process.execPath, [fileURLToPath(new URL('../dist/index.js', import.meta.url)), '--front'], { env, stdio: 'ignore' });
  const exited = new Promise((r) => front.once('exit', r));
  await waitFor('front', () => fetch(`http://127.0.0.1:${http}/`).then((r) => r.ok, () => false));

  const { session } = await within(send(init(1)), 10_000, 'initialize');
  assert.ok(session);
  const write = send(call(2, 'delete_node', { nodeId: '1:2' }), session);
  const read = send(call(3, 'get_node', { nodeId: '1:2' }), session);
  await waitFor('both calls at the bridge', () => received.length === 2);
  const late = post(call(4, 'delete_node', { nodeId: '1:3' }), session);      // started, its body follows
  const lateNew = post(init(5));
  await sleep(200);

  bridge.close();                                          // unreachable from now on; the open connection stays open
  const held = send(init(6));                              // a new agent: its first message is never sent on

  const w = (await within(write, 40_000, 'a change that was sent')).answer;
  assert.match(w.error.message, /may already have been applied: re-read before retrying/);
  assert.equal(w.error.data.maybeApplied, true);
  const r = (await within(read, 5000, 'a read that was sent')).answer;
  assert.match(r.error.message, /safe to retry/);
  assert.equal(r.error.data.maybeApplied, false);
  const h = (await within(held, 5000, 'a call that was never sent')).answer;
  assert.match(h.error.message, /^daemon_unavailable: .*not sent, so it is safe to retry/);
  assert.equal(h.error.data.maybeApplied, false);
  console.log('ok   the front gives up: waiting calls get a clear error, a change that was sent says maybe applied');

  const l = (await within(late.finish(), 5000, 'a call during the shutdown')).answer;
  assert.match(l.error.message, /^daemon_unavailable: .*not sent, so it is safe to retry/);
  assert.equal(l.error.data.maybeApplied, false);
  const n = (await within(lateNew.finish(), 5000, 'a new session during the shutdown')).answer;
  assert.match(n.error.message, /^daemon_unavailable/);
  assert.deepEqual(received, ['delete_node', 'get_node'], 'nothing that arrived late reached a bridge');
  console.log('ok   calls that arrive during the shutdown are answered too');

  await within(exited, 15_000, 'front exit');
  await assert.rejects(send(init(7)), 'the address refuses at once afterwards');
  console.log('ok   then it exits');
  console.log('front-stop.mjs OK');
} catch (e) {
  console.error(e);
  try { console.error(readFileSync(env.GRIP_LOG_PATH, 'utf8').split('\n').slice(-30).join('\n')); } catch {}
  process.exitCode = 1;
} finally {
  front?.kill('SIGKILL');
  setTimeout(() => { rmSync(home, { recursive: true, force: true }); process.exit(process.exitCode ?? 0); }, 500);
}
