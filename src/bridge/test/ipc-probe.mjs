// "Is the bridge alive?" is asked every few seconds by connecting to its IPC socket and hanging up. That must not
// open an agent session or write to the log. A connection that sends something is a real client, and its first
// bytes must not be lost. (That a dead bridge is still noticed is tested with real processes in front-revive.mjs.)
import assert from 'node:assert';
import { connect, createServer } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const home = mkdtempSync(join(tmpdir(), 'grip-probe-'));
Object.assign(process.env, { GRIP_TEST: '1', GRIP_HOME: home, GRIP_LOG_PATH: join(home, 'log'), GRIP_NO_UPDATE_CHECK: '1' });
const { PluginBridge } = await import('../dist/ws-server.js');
const { IpcServer } = await import('../dist/ipc-server.js');
const { activeSessionCount } = await import('../dist/mcp-server.js');
setTimeout(() => { console.error('ipc-probe.mjs: timed out'); process.exit(1); }, 20_000).unref();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const port = await new Promise((res) => { const s = createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
const bridge = new PluginBridge(port);
await new Promise((r) => bridge.once('listening', r));
const path = process.platform === 'win32' ? `\\\\.\\pipe\\grip-probe-${process.pid}` : join(home, 's.sock');
const ipc = new IpcServer(path, bridge);
await ipc.listen();

let log = '';
const write = process.stderr.write.bind(process.stderr);
process.stderr.write = (c, ...r) => { log += c; return write(c, ...r); };
const open = () => new Promise((res, rej) => { const s = connect(path); s.once('connect', () => res(s)); s.once('error', rej); });

for (let i = 0; i < 20; i++) (await open()).destroy();     // what the front does
for (let i = 0; i < 5; i++) (await open()).end();           // a polite hang-up
const silent = await open();                                // connected, says nothing
await sleep(300);
assert.strictEqual(activeSessionCount(), 0, 'a probe is not a session');
assert.strictEqual(log, '', `a probe writes nothing to the log, got: ${log}`);
console.log('ok   25 probes: no session, no log line');

// a real client: control frame and handshake in the very first bytes
const answer = (sock) => new Promise((res) => { let b = ''; sock.on('data', (d) => { b += d; const l = b.split('\n').find((x) => x.includes('"id":1,') || x.includes('"id":1}')); if (l && l.includes('serverInfo')) res(JSON.parse(l)); }); });
const init = (id = 1) => JSON.stringify({ jsonrpc: '2.0', id, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '0' } } }) + '\n';
const real = await open();
const got = answer(real);
real.write(JSON.stringify({ grip: 'tools', value: 'core,motion' }) + '\n' + init());
assert.ok((await got).result.serverInfo, 'handshake answered');
assert.strictEqual(activeSessionCount(), 1);
assert.match(log, /ipc client attached/);
assert.match(log, /tool scope -> core,motion/, 'the control frame ahead of the handshake is not lost');
// the silent one wakes up later and is served too
const late = answer(silent);
silent.write(init());
assert.ok((await late).result.serverInfo);
assert.strictEqual(activeSessionCount(), 2);
real.destroy(); silent.destroy();
await sleep(200);
assert.strictEqual(activeSessionCount(), 0, 'sessions end with their connection');
console.log('ok   a client that speaks gets a session, first bytes included');

process.stderr.write = write;
ipc.close(); bridge.close();
rmSync(home, { recursive: true, force: true });
console.log('ipc-probe.mjs OK');
process.exit(0);
