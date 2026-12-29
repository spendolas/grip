// export_node {nodeIds} and {originals:true}: many files from one call, through the real tool and a stand-in plugin.
import assert from 'node:assert';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createNetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { WebSocket } from 'ws';

const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'grip-many-')));
process.on('exit', () => rmSync(root, { recursive: true, force: true }));
const user = join(root, 'user'), tmp = join(root, 'tmp'); for (const d of [user, tmp]) mkdirSync(d);
process.env.HOME = process.env.USERPROFILE = user;
process.env.TMPDIR = process.env.TEMP = process.env.TMP = tmp;
process.env.GRIP_HOME = join(root, 'grip');
process.env.GRIP_NO_UPDATE_CHECK = '1';
setTimeout(() => { console.error('export-files.mjs: timed out'); process.exit(1); }, 60_000).unref();

const { fileNameFor, BATCH_MAX } = await import('../dist/export-files.js');
const { PluginBridge } = await import('../dist/ws-server.js');
const { createSession } = await import('../dist/mcp-server.js');
const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');

// ---- 1. file names that work on every system
for (const [name, want] of [['Icon / Home', 'Icon _ Home'], ['../../etc/passwd', '_.._etc_passwd'], ['...', 'layer'], ['', 'layer'], ['CON', '_CON'], ['nul.txt', '_nul.txt'], ['Console', 'Console'], ['End. ', 'End'], ['.hidden', 'hidden'], ['Über 图标', 'Über 图标'], ['a\u0000b\nc', 'a_b_c'], ['a:b*c?"<>|\\d', 'a_b_c______d']]) assert.equal(fileNameFor(name), want, JSON.stringify(name));
assert.ok(fileNameFor('x'.repeat(500)).length <= 80);
console.log('ok   file names');

// ---- the stand-in plugin
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
const names = { '1:1': 'Icon', '1:2': 'icon', '1:3': 'Icon/Big', '1:4': 'Logo' };
let calls = [], running = 0, together = 0, tree = null, broken = new Map();
const answer = (m) => {
  const p = m.params;
  if (m.method === 'get_nodes') {
    if (p.properties.includes('fills')) return { result: tree(p.nodeIds) };
    return { result: p.nodeIds.map((id) => (names[id] || id.startsWith('5:') ? { id, name: names[id] ?? 'Row' } : { id, error: `Node not found: ${id}` })) };
  }
  if (m.method === 'export_node') return broken.has(p.nodeId) ? { error: broken.get(p.nodeId) } : { result: { format: p.format, data: p.format === 'SVG' ? `<svg id="${p.nodeId}"/>` : PNG.toString('base64') } };
  if (m.method === 'get_image_by_hash') return broken.has(p.imageHash) ? { error: broken.get(p.imageHash) } : { result: { imageHash: p.imageHash, base64: (p.imageHash === 'gif' ? GIF : p.imageHash === 'odd' ? Buffer.from('nope') : PNG).toString('base64') } };
  return { result: {} };
};
const port = await new Promise((res) => { const s = createNetServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
const bridge = new PluginBridge(port); await new Promise((r) => bridge.once('listening', r));
const ws = new WebSocket(`ws://127.0.0.1:${port}`);
await new Promise((ready) => ws.on('message', (d) => {
  const m = JSON.parse(d.toString());
  if (m.kind === 'welcome') { ws.send(JSON.stringify({ kind: 'hello', version: '0.19.0', fileKey: 'K1', fileName: 'F', currentPageId: '0:1', currentPageName: 'P' })); setTimeout(ready, 200); return; }
  if (!m.id || !m.method) return;
  calls.push(m); together = Math.max(together, ++running);
  setTimeout(() => { running--; ws.send(JSON.stringify({ id: m.id, ...answer(m) })); }, 3);
}));
const live = createSession(bridge); live.session.updateNoticeSent = true;
const [ct, st] = InMemoryTransport.createLinkedPair(); await live.server.connect(st);
const client = new Client({ name: 't', version: '0' }); await client.connect(ct);
const raw = async (args) => { calls = []; together = 0; return client.callTool({ name: 'export_node', arguments: args }); };
const call = async (args) => { const r = await raw(args); return r.isError ? { error: r.content[0].text } : JSON.parse(r.content[0].text); };
const listed = async () => JSON.parse((await client.callTool({ name: 'grip_update', arguments: { action: 'files' } })).content[0].text).files;

// ---- 2. several layers into one new folder
{
  const out = join(user, 'Icons');
  const r = await call({ nodeIds: ['1:1', '1:2', '1:3', '9:9', '1:4', '1:1'], format: 'PNG', path: out, constraint: { type: 'SCALE', value: 3 } });
  assert.equal(r.done, 4); assert.equal(r.failed, 1); assert.equal(r.notStarted, undefined);
  assert.deepEqual(r.files.map((f) => f.nodeId), ['1:1', '1:2', '1:3', '9:9', '1:4'], 'one row per layer, a repeated id once');
  assert.deepEqual(readdirSync(out).sort(), ['Icon.png', 'Icon_Big.png', 'Logo.png', 'icon 2.png'].sort(), 'names differ also where case does not count');
  assert.match(r.files[3].error, /not found/i, 'the missing layer says so and the others still come');
  assert.ok(readFileSync(r.files[0].path).equals(PNG)); assert.equal(r.files[0].bytes, PNG.length);
  const sent = calls.filter((c) => c.method === 'export_node');
  assert.equal(sent.length, 4); assert.equal(together, 1, 'one by one');
  assert.deepEqual(sent[0].params.constraint, { type: 'SCALE', value: 3 }); assert.equal(sent[0].params.path, undefined); assert.equal(sent[0].params.nodeIds, undefined);
  const l = await listed();
  for (const f of r.files.filter((x) => x.path)) assert.ok(l.find((x) => x.path === f.path && !x.temporary), 'on the list of written files');

  // nothing is replaced unless asked
  writeFileSync(join(out, 'Logo.png'), 'mine');
  const again = await raw({ nodeIds: ['1:4'], format: 'PNG', path: out });
  assert.equal(again.isError, true, 'all failed: an error'); assert.match(again.content[0].text, /exists/);
  assert.equal(readFileSync(join(out, 'Logo.png'), 'utf8'), 'mine');
  assert.equal((await call({ nodeIds: ['1:4'], format: 'PNG', path: out, overwrite: true })).done, 1);
  const svg = await call({ nodeIds: ['1:1', '1:4'], format: 'SVG', path: out });
  assert.equal(readFileSync(svg.files[1].path, 'utf8'), '<svg id="1:4"/>');
  console.log('ok   several layers into a folder');
}

// ---- 3. no folder: temporary files, listed as such
{
  const r = await call({ nodeIds: ['1:1', '1:4'], format: 'SVG' });
  assert.equal(r.done, 2);
  const l = await listed();
  for (const f of r.files) assert.equal(l.find((x) => x.path === f.path).temporary, true);
  console.log('ok   temporary files');
}

// ---- 4. the folder rules are the ones for a single export
{
  for (const path of [join(user, '.ssh'), join(user, 'a', '.hidden'), join(user, 'Library', 'Keychains')]) {
    if (process.platform !== 'darwin' && path.includes('Library')) continue;
    assert.match((await call({ nodeIds: ['1:1'], format: 'PNG', path })).error, /Refusing/, path);
    assert.ok(!existsSync(path)); assert.equal(calls.length, 0, 'refused before Figma is asked');
  }
  assert.match((await call({ nodeIds: ['1:1'], format: 'PNG', path: join(user, 'no', 'such') })).error, /does not exist/);
  assert.ok(!existsSync(join(user, 'no')));
  writeFileSync(join(user, 'a-file'), 'x');
  const r = await raw({ nodeIds: ['1:1'], format: 'PNG', path: join(user, 'a-file') });
  assert.equal(r.isError, true); assert.equal(readFileSync(join(user, 'a-file'), 'utf8'), 'x');
  console.log('ok   folder rules');
}

// ---- 5. what does not go together
for (const [args, why] of [
  [{ nodeIds: ['1:1'], nodeId: '1:1', format: 'PNG' }, /not both/], [{ nodeIds: ['1:1'], format: 'PNG', inline: true }, /inline/], [{ nodeIds: ['1:1'], format: 'MP4' }, /video/],
  [{ format: 'PNG' }, /nodeId/], [{ nodeIds: [], format: 'PNG' }, /nodeIds/], [{ nodeIds: Array.from({ length: BATCH_MAX + 1 }, (_, i) => `5:${i}`), format: 'PNG' }, /nodeIds/],
]) { const r = await raw(args).catch((e) => ({ isError: true, content: [{ text: e.message }] })); assert.equal(r.isError, true); assert.match(r.content[0].text, why); assert.equal(calls.length, 0); }
console.log('ok   refusals');

// ---- 6. Figma stops answering: the rest is not tried
{
  broken.set('5:2', 'plugin_busy: stuck');
  const r = await call({ nodeIds: ['5:1', '5:2', '5:3', '5:4'], format: 'PNG' });
  assert.equal(r.done, 1); assert.equal(r.failed, 1); assert.equal(r.notStarted, 2); assert.match(r.note, /not answering/);
  assert.equal(calls.filter((c) => c.method === 'export_node').length, 2);
  broken.set('5:2', 'Failed to export node.');
  assert.equal((await call({ nodeIds: ['5:1', '5:2', '5:3'], format: 'PNG' })).done, 2, 'an ordinary failure stops nothing');
  broken.clear();
  // 40 seconds have passed
  const now = Date.now; let t = 0; Date.now = () => now() + t;
  const send = ws.send.bind(ws); let n = 0;
  ws.send = (x) => { if (JSON.parse(x).result?.data && ++n === 2) t = 41_000; send(x); };
  const slow = await call({ nodeIds: ['5:1', '5:2', '5:3', '5:4'], format: 'PNG' });
  Date.now = now; ws.send = send;
  assert.equal(slow.done, 2); assert.equal(slow.notStarted, 2); assert.match(slow.note, /long enough/);
  console.log('ok   stops in time');
}

// ---- 7. the original images in the layers
{
  const img = (h) => ({ type: 'IMAGE', imageHash: h });
  tree = () => [{ id: '1:1', name: 'Card', fills: [{ type: 'SOLID', hex: '#fff' }], children: [
    { id: '1:2', name: 'Photo', fills: [img('png')] }, { id: '1:3', name: 'Same photo', fills: [img('png')] },
    { id: '1:4', name: 'Deep', fills: 'mixed', children: [{ id: '1:5', name: 'Loop', fills: [img('gif'), img('odd')] }] }] }, { id: '9:9', error: 'Node not found: 9:9' }];
  const out = join(user, 'Pictures');
  const r = await call({ nodeIds: ['1:1', '9:9'], originals: true, format: 'PNG', path: out });
  assert.equal(r.done, 2); assert.equal(r.failed, 2);
  assert.deepEqual(readdirSync(out).sort(), ['Loop.gif', 'Photo.png'], 'each image once, in its own format');
  assert.ok(readFileSync(join(out, 'Loop.gif')).equals(GIF), 'the very bytes');
  assert.match(r.files.find((f) => f.imageHash === 'odd').error, /did not return an image/);
  assert.ok(calls[0].readCapBytes > 1024 * 1024, 'a large frame is not cut at the limit for agents');
  assert.ok(!JSON.stringify(r).includes(PNG.toString('base64')), 'no image data in the answer');
  assert.equal((await call({ nodeId: '1:1', originals: true, format: 'PNG' })).done, 2, 'also with one layer');
  tree = () => [{ id: '1:1', name: 'Wall', fills: [], children: Array.from({ length: 25 }, (_, i) => ({ id: `2:${i}`, name: 'P', fills: [img(`h${i}`)] })).concat({ id: '3:1', truncated: true }) }];
  const many = await call({ nodeId: '1:1', originals: true, format: 'PNG' });
  assert.equal(many.done, BATCH_MAX); assert.equal(many.notStarted, 5); assert.match(many.incomplete, /looked through/);
  tree = () => [{ id: '1:1', name: 'Plain', fills: [] }];
  const none = await raw({ nodeId: '1:1', originals: true, format: 'PNG' });
  assert.ok(!none.isError); assert.match(none.content[0].text, /no images/);
  console.log('ok   original images');
}

// ---- 8. one layer works as before
assert.equal(basename((await call({ nodeId: '1:4', format: 'PNG', path: join(user, 'one.png') })).path), 'one.png');
await client.close(); ws.close(); bridge.close();
console.log('export-files.mjs: all passed'); process.exit(0);
