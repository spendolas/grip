// The read cap end to end: the bridge sends `readCapBytes` with read requests (and only those),
// and a plugin reply that carries just `oversize` (the plugin saw the result was over the cap and
// kept it) becomes the same read_too_large error a shipped oversized result gets.
import assert from 'node:assert';
import { createServer as createNetServer } from 'node:net';
import { WebSocket } from 'ws';

process.env.GRIP_READ_CAP_BYTES = '1000';
const { toolInputSchema, TOOLS } = await import('../dist/tools.js');
for (const t of ['get_node', 'get_nodes', 'get_selection', 'get_page']) {
  const d = toolInputSchema(t).properties.detail;
  assert.deepStrictEqual(d && d.enum, ['lean', 'standard', 'full'], `${t} advertises detail`);
  assert.match(d.description, /lean/);
  assert.ok(TOOLS.find((x) => x.name === t).schema.safeParse({ ...(t === 'get_node' ? { nodeId: '1:1' } : t === 'get_nodes' ? { nodeIds: ['1:1'] } : {}), detail: 'lean' }).success, `${t} accepts detail`);
  assert.ok(!TOOLS.find((x) => x.name === t).schema.safeParse({ nodeId: '1:1', nodeIds: ['1:1'], detail: 'bogus' }).success, `${t} refuses an unknown detail`);
}
process.env.GRIP_NO_UPDATE_CHECK = '1';
const { PluginBridge } = await import('../dist/ws-server.js');
setTimeout(() => { console.error('read-cap.mjs: timed out'); process.exit(1); }, 30_000).unref();
const settle = (pr) => pr.then((v) => ({ ok: true, v }), (e) => ({ ok: false, e }));

const port = await new Promise((res) => { const s = createNetServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
const bridge = new PluginBridge(port);
await new Promise((r) => bridge.once('listening', r));
const ws = new WebSocket(`ws://127.0.0.1:${port}`);
const frames = [];
let mode = 'oversize';
ws.on('message', (d) => {
  const m = JSON.parse(d.toString());
  if (m.kind === 'welcome') { ws.send(JSON.stringify({ kind: 'hello', version: '0.12.0', fileKey: 'kCap', fileName: 'cap', currentPageId: '0:1', currentPageName: 'P', capabilities: ['nodeBudget'] })); return; }
  if (!m.id || !m.method) return;
  frames.push(m);
  if (m.method === 'get_node' && mode === 'oversize') ws.send(JSON.stringify({ id: m.id, oversize: 5000 }));
  else if (m.method === 'get_node') ws.send(JSON.stringify({ id: m.id, result: { ok: true } }));
  else ws.send(JSON.stringify({ id: m.id, result: { ok: m.method } }));
});
await new Promise((r) => ws.on('open', r));
for (let i = 0; i < 200 && !bridge.snapshot().plugins.some((x) => x.hello); i++) await new Promise((r) => setTimeout(r, 10));
const mcp = { id: 'mcp-1', activeFileId: null, bind: { key: 'kCap' }, subscriptions: { selection: false, document: false, currentPage: false }, rateBucket: { tokens: 1e9, lastRefillMs: Date.now() }, toolScopeSpec: null, updateNoticeSent: true };

let r = await settle(bridge.request('get_node', { nodeId: '1:1' }, mcp));
assert.ok(!r.ok && /^read_too_large: 'get_node' returned 5KB, over the 1KB read cap/.test(r.e.message) && /detail:"lean"/.test(r.e.message), 'an oversize reply is read_too_large: ' + (r.e && r.e.message));
assert.strictEqual(frames[0].readCapBytes, 1000, 'a read request carries the cap');
mode = 'ok';
r = await settle(bridge.request('get_node', { nodeId: '1:1' }, mcp));
assert.ok(r.ok && r.v.ok === true, 'a normal result still passes');
r = await settle(bridge.request('set_node_property', { nodeId: '1:1', property: 'opacity', value: 1 }, mcp));
assert.ok(r.ok);
assert.ok(!('readCapBytes' in frames.at(-1)), 'a write request carries no cap');
ws.close();
await new Promise((r) => setTimeout(r, 50));
console.log('read-cap.mjs OK');
process.exit(0);
