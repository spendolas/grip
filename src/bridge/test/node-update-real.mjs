// REAL Node update under a running bridge, on this machine's own OS (CI: Windows; also runs on a Mac): the bundled
// Node is an older one, the bridge downloads the pinned one, swaps it in, restarts onto it, the front moves itself
// over, and the old node(.exe) is deleted. An agent keeps calling throughout. Then the bridge is killed and must
// come back. Needs `npm run build`, the network, and a system Node that is not the pinned version.
import assert from 'node:assert';
import { spawn } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const WIN = process.platform === 'win32';
const root = new URL('../../../', import.meta.url);
const pinned = JSON.parse(readFileSync(new URL('flavour/runtime-pins.json', root), 'utf8')).node.version;
if (process.platform === 'linux') { console.log('node-update-real.mjs: skipped (no bundled Node on Linux)'); process.exit(0); }
assert.notEqual(process.version, pinned, 'run this with another Node than the pinned one');
process.removeAllListeners('warning');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((res) => { const s = createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
const ws = await freePort(), http = await freePort();
const work = mkdtempSync(join(tmpdir(), 'grip-nodeupd-')), home = join(work, 'home'), rt = join(home, 'runtime');
const exe = join(rt, WIN ? 'node.exe' : 'node'), entry = join(home, 'grip-bridge.mjs');
mkdirSync(rt, { recursive: true });
copyFileSync(process.execPath, exe);
writeFileSync(join(rt, 'VERSION'), 'v0.0.1 old\n');
copyFileSync(fileURLToPath(new URL('bridge/grip-bridge.mjs', root)), entry);
const env = { ...process.env, HOME: work, GRIP_TEST: '1', GRIP_WS_PORT: String(ws), GRIP_HTTP_PORT: String(http), GRIP_HOME: home, GRIP_RUNTIME: '1',
  GRIP_IPC_PATH: WIN ? `\\\\.\\pipe\\grip-nodeupd-${process.pid}` : join(work, 's.sock'), GRIP_STATUS_PATH: join(work, 'status'),
  GRIP_LOG_PATH: join(work, 'log'), GRIP_NO_UPDATE_CHECK: '1', GRIP_PAIRING: 'off', GRIP_FRONT_REVIVE: '1' };
const read = (f) => { try { return readFileSync(f, 'utf8'); } catch { return ''; } };
const pid = () => { try { return JSON.parse(read(env.GRIP_STATUS_PATH)).pid; } catch { return 0; } };
const front = () => Number(read(env.GRIP_STATUS_PATH + '.front'));
const waitFor = async (what, pred, ms) => { const t = Date.now(); while (Date.now() - t < ms) { if (await pred()) return Date.now() - t; await sleep(50); } throw new Error('timed out: ' + what); };
let closing = false;
const plugin = (fileKey, fileName) => { const go = () => { const s = new WebSocket(`ws://127.0.0.1:${ws}`); s.on('error', () => {}); s.on('close', () => { if (!closing) setTimeout(go, 100); });
  s.on('message', (d) => { if (JSON.parse(d).kind === 'welcome') s.send(JSON.stringify({ kind: 'hello', version: '0.16.1', fileKey, fileName, currentPageId: '0:1', currentPageName: 'P' })); }); }; go(); };

try {
  spawn(exe, [entry, '--daemon', '--persistent'], { env, stdio: 'ignore', detached: true, windowsHide: true }).unref();
  await waitFor('the bridge and the front', () => pid() && front(), 20_000);
  plugin('AAAkey1', 'Alpha'); plugin('BBBkey2', 'Beta');
  const client = new Client({ name: 't', version: '0' });
  const transport = new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${http}/mcp`));
  await client.connect(transport);
  const id = transport.sessionId, call = async (name, args = {}) => JSON.parse((await client.callTool({ name, arguments: args })).content[0].text);
  await waitFor('Beta', async () => (await call('set_active_file', { target: 'Beta' }).catch(() => ({}))).resolved === true, 10_000);
  const bridge0 = pid(), front0 = front(), errors = [];
  let calls = 0, slowest = 0, run = true;
  const agent = (async () => { while (run) { const t = Date.now(); try { assert.equal((await call('list_files')).myBinding.target.key, 'BBBkey2'); calls++; } catch (e) { errors.push(`${new Date().toISOString()} after ${Date.now() - t} ms: ${e.code ?? ''} ${e.message} ${e.cause?.code ?? ''}`); } slowest = Math.max(slowest, Date.now() - t); await sleep(600); } })();

  await waitFor('the pinned Node to be swapped in', () => read(join(rt, 'VERSION')).startsWith(pinned), 120_000);
  const t0 = Date.now(), listing = () => readdirSync(rt).sort().join(' ');
  console.log('right after the swap: ', listing());
  await waitFor('the bridge to restart onto it', () => pid() && pid() !== bridge0, 30_000);
  console.log(`bridge restarted      ${Date.now() - t0} ms after the swap`);
  await waitFor('the front to move', () => front() && front() !== front0, 25_000);
  console.log(`front moved           ${Date.now() - t0} ms after the swap`);
  const clean = `${WIN ? 'VERSION node.exe' : 'VERSION node'}`;
  await waitFor('the old Node to be deleted', () => listing() === clean, 60_000).catch((e) => { throw new Error(`${e.message}: ${listing()}`); });
  console.log(`old Node deleted      ${Date.now() - t0} ms after the swap; folder: ${listing()}, ${Math.round(statSync(exe).size / 1e6)} MB`);
  assert.deepEqual(readdirSync(home).filter((f) => f.startsWith('runtime') || f.startsWith('.runtime')), ['runtime'], 'nothing else left in the home folder');
  await sleep(1000); run = false; await agent;
  assert.deepEqual(errors, [], `no call failed: ${errors}`);
  assert.equal(transport.sessionId, id);
  console.log(`ok   Node updated under a working agent: ${calls} calls, none failed, slowest ${slowest} ms, same session and file`);

  const old = pid(), t1 = Date.now();
  process.kill(old, 'SIGKILL');
  await waitFor('the bridge to come back after a crash', () => pid() && pid() !== old, 40_000);
  assert.equal((await call('list_files')).myBinding.state, 'unbound');
  assert.equal(transport.sessionId, id);
  console.log(`ok   bridge killed: back and answering after ${Date.now() - t1} ms, same session`);
  console.log('node-update-real.mjs OK');
} catch (e) {
  console.error(e);
  console.error(read(env.GRIP_LOG_PATH).split('\n').filter((l) => !/list_files|ipc client/.test(l)).slice(-60).join('\n'));
  process.exitCode = 1;
} finally {
  closing = true;
  for (const p of [front(), pid()].filter(Boolean)) { try { process.kill(p, 'SIGKILL'); } catch {} }
  await sleep(1000);
  try { rmSync(work, { recursive: true, force: true }); } catch {}
  process.exit(process.exitCode ?? 0);
}
