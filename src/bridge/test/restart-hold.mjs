// A planned restart under a real stdio shim: calls made during the restart are held and answered by the new
// bridge, the file binding and tool scope survive, and the agent sees no error and no duplicate handshake.
import assert from 'node:assert';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer as tcp } from 'node:net';

process.env.GRIP_NO_UPDATE_CHECK = '1';
const { PluginBridge } = await import('../dist/ws-server.js');
const { IpcServer } = await import('../dist/ipc-server.js');
setTimeout(() => { console.error('restart-hold.mjs: timed out'); process.exit(1); }, 30_000).unref();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const dir = mkdtempSync(join(tmpdir(), 'grip-hold-'));
const ipcPath = process.platform === 'win32' ? `\\\\.\\pipe\\grip-hold-${process.pid}` : join(dir, 's.sock');
const port = await new Promise((res) => { const s = tcp().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
async function daemon() {
  const bridge = new PluginBridge(port);
  await new Promise((r) => bridge.once('listening', r));
  const ipc = new IpcServer(ipcPath, bridge);
  await ipc.listen();
  return { bridge, ipc };
}

let old = await daemon();
const proxyUrl = new URL('../dist/proxy.js', import.meta.url).href;
const env = { ...process.env };
delete env.GRIP_FILE; delete env.GRIP_TOOLS;
const child = spawn(process.execPath, ['--input-type=module', '-e',
  `const { runProxy } = await import(${JSON.stringify(proxyUrl)});
   while (await runProxy(${JSON.stringify(ipcPath)})) await new Promise((r) => setTimeout(r, 100));
   process.exit(0);`], { stdio: ['pipe', 'pipe', 'ignore'], env });
const got = [];
let buf = '';
child.stdout.setEncoding('utf8');
child.stdout.on('data', (d) => { buf += d; let n; while ((n = buf.indexOf('\n')) >= 0) { got.push(JSON.parse(buf.slice(0, n))); buf = buf.slice(n + 1); } });
const write = (m) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
const call = (id, name, args = {}) => write({ id, method: 'tools/call', params: { name, arguments: args } });
const reply = async (id) => { for (let i = 0; i < 500; i++) { const m = got.find((x) => x.id === id); if (m) return m; await sleep(10); } throw new Error('no reply to ' + id); };
const json = (m) => JSON.parse(m.result.content[0].text);

write({ id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } } });
await reply(0);
write({ method: 'notifications/initialized' });
call(1, 'set_active_file', { target: 'Beta' });
await reply(1);
call(2, 'grip_load_tools', { categories: ['motion'] });
await reply(2);

// the restart, as the daemon does it
await old.ipc.announceRestart();
call(3, 'list_files');                               // made while the old bridge is still up: held
await sleep(100);
assert.ok(!got.some((m) => m.id === 3), 'held, not sent to the old bridge');
await old.ipc.sendState();
old.ipc.close(); old.bridge.close();
for (const s of old.ipc.holders) s.socket.destroy(); // what process exit does
call(4, 'grip_capabilities');                        // made while nothing is listening: held
await sleep(600);
const next = await daemon();
const r3 = await reply(3);
const r4 = await reply(4);
assert.ok(!r3.error && !r3.result.isError, JSON.stringify(r3));
assert.equal(json(r3).myBinding.target.name, 'Beta', 'the file binding survived');
assert.match(json(r4).scope, /motion/, 'the loaded tool category survived');
assert.equal(got.filter((m) => m.id === 0).length, 1, 'the replayed initialize is not passed on');
assert.equal(got.filter((m) => m.id === 3).length, 1);
assert.ok(got.some((m) => m.method === 'notifications/tools/list_changed'));
assert.ok(!got.some((m) => m.error || m.grip), 'no errors and no control frames reach the agent');
call(5, 'list_files');
assert.ok((await reply(5)).result, 'normal traffic afterwards');

child.stdin.end();
next.ipc.close(); next.bridge.close();
rmSync(dir, { recursive: true, force: true });
console.log('restart-hold.mjs OK');
process.exit(0);
