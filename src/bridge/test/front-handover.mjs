// An update replaces the bridge file while the front runs on the old one: the front hands its sessions to a fresh
// copy of itself and exits. Real processes and real MCP clients, with calls running all the while.
import assert from 'node:assert';
import { spawn } from 'node:child_process';
import { appendFileSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Agent, get, request } from 'node:http';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

process.removeAllListeners('warning');      // the SDK client's own listener count
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((res) => { const s = createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
const ws = await freePort(), http = await freePort();
const home = mkdtempSync(join(tmpdir(), 'grip-move-')), g = join(home, 'g');
const env = { ...process.env, HOME: home, GRIP_TEST: '1', GRIP_WS_PORT: String(ws), GRIP_HTTP_PORT: String(http), GRIP_HOME: g,
  GRIP_IPC_PATH: process.platform === 'win32' ? `\\\\.\\pipe\\grip-move-${process.pid}` : join(home, 's.sock'),
  GRIP_STATUS_PATH: join(home, 'status'), GRIP_LOG_PATH: join(home, 'log'), GRIP_PERSISTENT: '1', GRIP_NO_UPDATE_CHECK: '1',
  GRIP_NO_RUNTIME: '1', GRIP_PAIRING: 'off', GRIP_FRONT_SWITCH_MS: '600', GRIP_FRONT_GIVE_UP_MS: '20000' };
mkdirSync(g);
const entry = join(g, 'grip-bridge.mjs');
copyFileSync(fileURLToPath(new URL('../../../bridge/grip-bridge.mjs', import.meta.url)), entry);
const read = (f) => { try { return readFileSync(f, 'utf8'); } catch { return ''; } };
const status = () => { try { return JSON.parse(read(env.GRIP_STATUS_PATH)); } catch { return null; } };
const front = () => Number(read(env.GRIP_STATUS_PATH + '.front'));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const waitFor = async (what, pred, ms = 15_000) => { for (const t = Date.now(); Date.now() - t < ms;) { if (await pred()) return; await sleep(50); } throw new Error('timed out: ' + what); };
// a request on a connection of its own (fetch shares its pool with the MCP clients in this process)
const bare = () => new Promise((resolve, reject) => { get({ host: '127.0.0.1', port: http, path: '/', agent: false }, (r) => { r.resume(); r.on('end', resolve); r.on('error', reject); }).on('error', reject); });
// a call on a kept-alive connection opened before the move: it reaches the old front, which must pass it on
const pool = new Agent({ keepAlive: true, maxSockets: 6 });
const pooled = (sid) => new Promise((resolve, reject) => {
  const body = JSON.stringify({ jsonrpc: '2.0', id: 1e6 + Math.floor(Math.random() * 1e6), method: 'tools/call', params: { name: 'grip_health', arguments: {} } });
  const q = request({ host: '127.0.0.1', port: http, path: '/mcp', method: 'POST', agent: pool, headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-session-id': sid, 'content-length': Buffer.byteLength(body) } },
    (r) => { let t = ''; r.on('data', (d) => (t += d)); r.on('end', () => resolve(`${r.statusCode} ${/"result"/.test(t)}`)); });
  q.on('error', reject); q.end(body);
});
let closing = false;
const plugin = (fileKey, fileName) => { const go = () => { const s = new WebSocket(`ws://127.0.0.1:${ws}`); s.on('error', () => {}); s.on('close', () => { if (!closing) setTimeout(go, 100); });
  s.on('message', (d) => { if (JSON.parse(d).kind === 'welcome') s.send(JSON.stringify({ kind: 'hello', version: '0.16.1', fileKey, fileName, currentPageId: '0:1', currentPageName: 'P' })); }); }; go(); };
const agent = async (query = '') => {
  const client = new Client({ name: 't', version: '0' });
  const transport = new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${http}/mcp${query}`));
  await client.connect(transport);
  let lists = 0;
  client.fallbackNotificationHandler = async () => { lists++; };
  return { client, transport, id: transport.sessionId, notified: () => lists,
    call: async (name, args = {}) => JSON.parse((await client.callTool({ name, arguments: args })).content[0].text) };
};

try {
  spawn(process.execPath, [entry, '--daemon'], { env, stdio: 'ignore' });
  await waitFor('front', () => front() > 0 && status());
  plugin('AAAkey1', 'Alpha'); plugin('BBBkey2', 'Beta');
  const a = await agent(), b = await agent('?file=AAAkey1');
  await waitFor('plugins', async () => (await a.call('list_files')).files?.length === 2 || JSON.stringify(await a.call('list_files')).includes('BBBkey2'));
  await a.call('set_active_file', { target: 'Beta' });
  await a.call('grip_load_tools', { categories: ['motion'] });

  // calls all the time: one agent on its kept-alive connection, and bare requests on new connections
  const bridge = status().pid, was = front(), errors = [], lost = [];
  let calls = 0, fresh = 0, refused = 0, run = true;
  const busy = [
    (async () => { while (run) { try { const r = await a.call('list_files'); assert.equal(r.myBinding.target.key, 'BBBkey2'); calls++; } catch (e) { errors.push(`${e.message} ${e.cause?.code ?? ""} ${e.cause?.message ?? ""}`); } await sleep(120); } })(),
    (async () => { while (run) { try { await bare(); fresh++; } catch (e) { refused++; lost.push(`${Date.now()} ${e.code} ${e.message}`); } await sleep(5); } })(),
  ];
  await sleep(300);
  await Promise.all(Array.from({ length: 6 }, () => pooled(b.id)));      // open the kept-alive connections
  const warm = setInterval(() => { void pooled(b.id).catch(() => {}); }, 400);
  appendFileSync(entry, '\n// a new version\n');
  await waitFor('a new front', () => front() > 0 && front() !== was);
  clearInterval(warm);
  // the first front() read may come a moment before the old one has stopped accepting, so warm sockets are certain
  for (let i = 0; i < 4; i++) {
    const got = await Promise.all(Array.from({ length: 6 }, () => pooled(b.id)));
    assert.deepEqual(got, Array(6).fill('200 true'), `passed on, round ${i + 1}`);
  }
  await waitFor('the old front to exit', () => !alive(was));
  await sleep(1000);
  run = false; await Promise.all(busy);
  assert.deepEqual(errors, [], `no call failed (${calls} answered): ${errors}`);
  assert.equal(status().pid, bridge, 'the bridge was not touched');
  assert.ok(alive(front()), 'the pid file names the new front');
  assert.equal(a.transport.sessionId, a.id);
  assert.match((await a.call('grip_capabilities')).scope, /motion/, 'loaded tools kept');
  assert.equal((await b.call('list_files')).myBinding.target.key, 'AAAkey1', 'a file from the address is kept');
  // events still arrive: the client reopened its stream at the new front
  const n = a.notified();
  await waitFor('an event through the reopened stream', async () => { await a.call('grip_load_tools', { categories: ['figjam'] }); await a.call('grip_load_tools', { unload: ['figjam'] }); return a.notified() > n; });
  console.log(`ok   handed over under load: ${calls} calls, none failed; ${fresh} new connections, ${refused} refused`);
  assert.equal(refused, 0, `the address never stops answering: ${lost}`);

  // a broken new version: the front that works stays
  const good = front();
  writeFileSync(entry, 'process.exit(1)\n');
  await waitFor('the refusal', () => read(env.GRIP_LOG_PATH).includes('staying on this one'));
  assert.equal(front(), good);
  assert.equal((await a.call('list_files')).myBinding.target.key, 'BBBkey2');
  console.log('ok   a new version that does not start: the running front stays and keeps answering');
  await a.client.close(); await b.client.close();
  console.log('front-handover.mjs OK');
} catch (e) {
  console.error(e);
  console.error(read(env.GRIP_LOG_PATH).split('\n').filter((l) => !/list_files/.test(l)).slice(-40).join('\n'));
  process.exitCode = 1;
} finally {
  closing = true;
  for (const p of [front(), status()?.pid].filter(Boolean)) { try { process.kill(p, 'SIGKILL'); } catch {} }
  await sleep(500);
  try { rmSync(home, { recursive: true, force: true }); } catch {}
  process.exit(process.exitCode ?? 0);
}
