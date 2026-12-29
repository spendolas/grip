// The direct-connection front, with real processes: a persistent daemon starts it, a real MCP client connects to
// the HTTP address, and the daemon is restarted underneath. The client must never see a lost session.
import assert from 'node:assert';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((res) => { const s = createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
const ws = await freePort(), http = await freePort();
const home = mkdtempSync(join(tmpdir(), 'grip-front-'));
const env = { ...process.env, HOME: home, GRIP_TEST: '1', GRIP_WS_PORT: String(ws), GRIP_HTTP_PORT: String(http), GRIP_HOME: join(home, 'g'),
  GRIP_IPC_PATH: process.platform === 'win32' ? `\\\\.\\pipe\\grip-front-${process.pid}` : join(home, 's.sock'), GRIP_STATUS_PATH: join(home, 'status'), GRIP_LOG_PATH: join(home, 'log'),
  GRIP_PERSISTENT: '1', GRIP_NO_UPDATE_CHECK: '1', GRIP_NO_RUNTIME: '1', GRIP_PAIRING: 'off', GRIP_FRONT_REVIVE: '0', GRIP_FRONT_WAIT_MS: '3000', GRIP_FRONT_GIVE_UP_MS: '30000' };
const entry = fileURLToPath(new URL('../dist/index.js', import.meta.url));
const status = () => { try { return JSON.parse(readFileSync(env.GRIP_STATUS_PATH, 'utf8')); } catch { return null; } };
const waitFor = async (what, pred, ms = 10_000) => { for (const t = Date.now(); Date.now() - t < ms;) { if (await pred()) return; await sleep(50); } throw new Error('timed out: ' + what); };
const answers = () => fetch(`http://127.0.0.1:${http}/`).then((r) => r.ok, () => false);
let closing = false;
const plugin = (fileKey, fileName) => { const go = () => { const s = new WebSocket(`ws://127.0.0.1:${ws}`); s.on('error', () => {}); s.on('close', () => { if (!closing) setTimeout(go, 100); });
  s.on('message', (d) => { if (JSON.parse(d).kind === 'welcome') s.send(JSON.stringify({ kind: 'hello', version: '0.16.1', fileKey, fileName, currentPageId: '0:1', currentPageName: 'P' })); }); }; go(); };
const daemon = () => spawn(process.execPath, [entry, '--daemon'], { env, stdio: 'ignore' });
const pids = () => { let f; try { f = Number(readFileSync(env.GRIP_STATUS_PATH + '.front', 'utf8')); } catch {} return [status()?.pid, f].filter(Boolean); };

try {
  daemon();
  await waitFor('front', answers);
  await waitFor('daemon status', () => !!status());
  plugin('AAAkey1', 'Alpha'); plugin('BBBkey2', 'Beta');
  const client = new Client({ name: 't', version: '0' });
  const transport = new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${http}/mcp`));
  await client.connect(transport);
  const session = transport.sessionId;
  assert.ok(Number(readFileSync(env.GRIP_STATUS_PATH + '.front', 'utf8')) !== status().pid, 'the front is its own process');
  const call = async (name, args = {}) => JSON.parse((await client.callTool({ name, arguments: args })).content[0].text);
  await call('set_active_file', { target: 'Beta' });
  await call('grip_load_tools', { categories: ['motion'] });
  await sleep(500);

  // the restart an update does
  let old = status().pid;
  // planned restart: the test hook (a file; Windows has no SIGUSR2)
  mkdirSync(env.GRIP_HOME, { recursive: true });
  writeFileSync(join(env.GRIP_HOME, 'restart-now'), '');
  await sleep(50);
  const during = await Promise.all([call('list_files'), call('grip_capabilities')]);
  assert.equal(during[0].myBinding.target.key, 'BBBkey2', 'binding kept across a restart');
  assert.match(during[1].scope, /motion/, 'loaded tools kept');
  await waitFor('new daemon', () => status() && status().pid !== old);
  assert.equal(transport.sessionId, session, 'the client kept its session');
  console.log('ok   planned restart: calls made during it are answered, file and tools kept, same session');

  await waitFor('the front and the plugin back on the new bridge', async () => (await call('list_files')).myBinding.state === 'live');

  // a crash: nothing is announced, state is lost, the session is not
  old = status().pid;
  process.kill(old, 'SIGKILL');
  await sleep(200);
  daemon();
  await waitFor('daemon after crash', () => status() && status().pid !== old);
  assert.equal((await call('list_files')).myBinding.state, 'unbound');
  console.log('ok   crash: the session still works on the new bridge');

  // no bridge at all: a clear error, not a hang
  process.kill(status().pid, 'SIGTERM');
  await sleep(300);
  const t0 = Date.now();
  await assert.rejects(call('list_files'), /daemon_unavailable/);
  assert.ok(Date.now() - t0 < 25_000);
  console.log('ok   bridge gone: daemon_unavailable after', Math.round((Date.now() - t0) / 1000), 's');

  await client.close().catch(() => {});
  await waitFor('front exit', async () => !(await answers()), 60_000);
  console.log('ok   the front exits once no bridge comes back');
  console.log('front.mjs OK');
} catch (e) {
  console.error(e);
  try { console.error(readFileSync(env.GRIP_LOG_PATH, 'utf8').split('\n').slice(-30).join('\n')); } catch {}
  process.exitCode = 1;
} finally {
  closing = true;
  for (const p of pids()) { try { process.kill(p, 'SIGKILL'); } catch {} }
  setTimeout(() => { rmSync(home, { recursive: true, force: true }); process.exit(process.exitCode ?? 0); }, 500);
}
