// A call that runs past its budget: honest error text with a call id, the late reply kept, and
// wait_idle / get_result to fetch it, through a real PluginBridge, a fake plugin and the MCP layer.
import assert from 'node:assert';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer as createNetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';

// run_script calls are recorded in the Grip home: never the real one.
const home = process.env.GRIP_HOME = mkdtempSync(join(tmpdir(), 'grip-test-'));
process.on('exit', () => rmSync(home, { recursive: true, force: true }));
process.env.GRIP_REQUEST_TIMEOUT_MS = '300';
process.env.GRIP_BUSY_THRESHOLD_MS = '200';
process.env.GRIP_NO_UPDATE_CHECK = '1';
process.env.GRIP_READ_CAP_BYTES = '2000';

const { PluginBridge } = await import('../dist/ws-server.js');
const { createSession } = await import('../dist/mcp-server.js');
const { LateResults } = await import('../dist/late-results.js');
const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');

setTimeout(() => { console.error('late-results.mjs: timed out'); process.exit(1); }, 30_000).unref();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// store caps
{
  const s = new LateResults({ maxEntries: 2, maxBytes: 100, ttlMs: 60_000 });
  const add = (c) => s.add({ callId: c, id: c, method: 'm', mcpId: 'a', sessionId: 's', fileId: 'f', startedAt: Date.now(), budgetMs: 1 });
  add('c1'); add('c2'); add('c3');
  assert.ok(!s.get('c1') && s.get('c3'), 'oldest dropped');
  s.settle('c2', { result: 1, bytes: 60 });
  s.settle('c3', { result: 1, bytes: 60 });
  assert.ok(!s.get('c2') && s.get('c3'), 'byte cap drops the older result');
  add('c4'); s.lose('s');
  assert.strictEqual(s.get('c4').state, 'lost');
}

const port = await new Promise((res) => { const s = createNetServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
const bridge = new PluginBridge(port);
await new Promise((r) => bridge.once('listening', r));

const held = [];
const ws = new WebSocket(`ws://127.0.0.1:${port}`);
ws.on('message', (d) => {
  const m = JSON.parse(d.toString());
  if (m.kind === 'welcome') ws.send(JSON.stringify({ kind: 'hello', version: '0.8.0', fileKey: 'kA', fileName: 'A', currentPageId: '0:1', currentPageName: 'P' }));
  else if (m.method) held.push(m);
});
await new Promise((r) => ws.on('open', r));
await sleep(150);
const answer = (result) => { const m = held.shift(); ws.send(JSON.stringify({ id: m.id, result })); };

async function agent() {
  const client = new Client({ name: 't', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const { server } = createSession(bridge, {});
  await server.connect(b); await client.connect(a);
  const call = async (name, args = {}) => {
    const r = await client.callTool({ name, arguments: args });
    const text = r.content[0].text;
    let data; try { data = JSON.parse(text); } catch { data = null; }
    return { text, data, meta: r._meta, isError: r.isError };
  };
  return { call };
}
const A = await agent(); const B = await agent();

const timedOut = await A.call('run_script', { code: 'const c = figma.currentPage.clone(); log(c.id)', timeoutMs: 1000 });
assert.ok(timedOut.isError);
assert.match(timedOut.text, /request_timeout:.*STILL RUNNING.*Do NOT retry/s);
assert.match(timedOut.text, /\.clone\(\)/);
const callId = /callId=([0-9a-f-]{8})/.exec(timedOut.text)[1];
assert.strictEqual(timedOut.meta['grip/callId'], callId);

const busy = await B.call('get_node', { nodeId: '1:1' });
assert.match(busy.text, /plugin_busy:/);
assert.ok(busy.text.includes(callId) && !/must be reloaded/.test(busy.text));

assert.strictEqual((await A.call('get_result', { callId })).data.state, 'running');
assert.strictEqual((await A.call('wait_idle', { timeoutMs: 50 })).data.idle, false);

const waiting = A.call('wait_idle', { callId, timeoutMs: 5000 });
setTimeout(() => answer({ result: 'done-late' }), 100);
const w = (await waiting).data;
assert.strictEqual(w.idle, true);
assert.deepStrictEqual(w.finished.map((f) => [f.callId, f.state]), [[callId, 'done']]);
assert.deepStrictEqual((await A.call('get_result', { callId })).data.result, { result: 'done-late' });
const other = (await B.call('get_result', { callId })).data;
assert.ok(other.state === 'done' && !('result' in other), "another agent sees status only");
assert.strictEqual((await A.call('get_result', { callId: 'nope' })).data.state, 'unknown');

// a read over the cap: a size note, not the payload
const big = await A.call('get_styles');
assert.match(big.text, /callId=/);
const bigId = /callId=([0-9a-f-]{8})/.exec(big.text)[1];
answer({ blob: 'x'.repeat(5000) });
await sleep(100);
const bigRes = (await A.call('get_result', { callId: bigId })).data;
assert.ok(!('result' in bigRes) && /over the read cap/.test(bigRes.note));

// the plugin goes away: lost, and wait_idle returns
const gone = await A.call('set_node_property', { nodeId: '1:1', property: 'name', value: 'x' });
const goneId = /callId=([0-9a-f-]{8})/.exec(gone.text)[1];
const w2 = A.call('wait_idle', { callId: goneId, timeoutMs: 5000 });
setTimeout(() => ws.close(), 100);
assert.strictEqual((await w2).data.idle, true);
assert.strictEqual((await A.call('get_result', { callId: goneId })).data.state, 'lost');

console.log('late-results.mjs: OK');
process.exit(0);
