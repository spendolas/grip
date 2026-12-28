// The front's crash recovery with real processes: a killed bridge is started again by the front, a stopped one is not.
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
  GRIP_PERSISTENT: '1', GRIP_NO_UPDATE_CHECK: '1', GRIP_NO_RUNTIME: '1', GRIP_PAIRING: 'off', GRIP_FRONT_REVIVE: '1', GRIP_FRONT_REVIVE_AFTER_MS: '1500', GRIP_FRONT_GIVE_UP_MS: '30000', GRIP_FRONT_WAIT_MS: '3000' };
const entry = fileURLToPath(new URL('../dist/index.js', import.meta.url));
// null also while the bridge is rewriting the file, so read it once per check.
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
  let first; await waitFor('daemon status', () => (first = status()));
  plugin('AAAkey1', 'Alpha'); plugin('BBBkey2', 'Beta');
  const client = new Client({ name: 't', version: '0' });
  const transport = new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${http}/mcp`));
  await client.connect(transport);
  const session = transport.sessionId;
  assert.ok(Number(readFileSync(env.GRIP_STATUS_PATH + '.front', 'utf8')) !== first.pid, 'the front is its own process');
  const call = async (name, args = {}) => JSON.parse((await client.callTool({ name, arguments: args })).content[0].text);
  await sleep(500);

  // a crash with revive on: the front starts a bridge by itself (what Windows needs; nothing else restarts it)
  let before; await waitFor('status file', () => (before = status()));
  const old = before.pid;
  process.kill(old, 'SIGKILL');
  await waitFor('bridge revived by the front', () => { const s = status(); return s && s.pid !== old; }, 20_000);
  await sleep(500);
  assert.equal((await call('list_files')).myBinding.state, 'unbound', 'the session works on the revived bridge');
  console.log('ok   crash: the front started a new bridge by itself');

  // a bridge stopped on purpose is not revived: the front is stopped first (what a reinstall or rollback does)
  const fpid = Number(readFileSync(env.GRIP_STATUS_PATH + '.front', 'utf8'));
  process.kill(fpid, 'SIGTERM');
  await waitFor('front stopped', async () => !(await answers()));
  let last; await waitFor('status file', () => (last = status()));
  process.kill(last.pid, 'SIGTERM');
  await sleep(2500);
  assert.ok(!(await answers()), 'nothing came back after a stop on purpose');
  console.log('ok   stopped on purpose: nothing is revived');
  console.log('front-revive.mjs OK');
} catch (e) {
  console.error(e);
  try { console.error(readFileSync(env.GRIP_LOG_PATH, 'utf8').split('\n').slice(-30).join('\n')); } catch {}
  process.exitCode = 1;
} finally {
  closing = true;
  for (const p of pids()) { try { process.kill(p, 'SIGKILL'); } catch {} }
  setTimeout(() => { rmSync(home, { recursive: true, force: true }); process.exit(process.exitCode ?? 0); }, 500);
}
