// export_node {preview:true}: a small picture in the answer, the full one on disk. Through the real tool, with a
// stand-in plugin that draws real PNG files of the asked size.
import assert from 'node:assert';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { createServer as createNetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { WebSocket } from 'ws';

const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'grip-preview-')));
process.on('exit', () => rmSync(root, { recursive: true, force: true }));
const user = join(root, 'user'), tmp = join(root, 'tmp'); for (const d of [user, tmp]) mkdirSync(d);
process.env.HOME = process.env.USERPROFILE = user;
process.env.TMPDIR = process.env.TEMP = process.env.TMP = tmp;
process.env.GRIP_HOME = join(root, 'grip');
process.env.GRIP_NO_UPDATE_CHECK = '1';
setTimeout(() => { console.error('preview.mjs: timed out'); process.exit(1); }, 60_000).unref();

const crcOf = (b) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; } return ~c >>> 0; };
const chunk = (t, d) => { const h = Buffer.alloc(4), c = Buffer.alloc(4), b = Buffer.concat([Buffer.from(t), d]); h.writeUInt32BE(d.length); c.writeUInt32BE(crcOf(b)); return Buffer.concat([h, b, c]); };
// Extra bytes in a text chunk stand in for a heavy picture.
function png(w, h, look, weight = 0) {
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('tEXt', Buffer.concat([Buffer.from(`look\0${look}`), randomSame(weight)])), chunk('IDAT', deflateSync(Buffer.alloc((w + 1) * h))), chunk('IEND', Buffer.alloc(0))]);
}
const noise = randomBytes(2_000_000).map((b) => b || 1); const randomSame = (n) => noise.subarray(0, n);
const JPG = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAA//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AN//Z', 'base64');

const { PluginBridge } = await import('../dist/ws-server.js');
const { createSession } = await import('../dist/mcp-server.js');
const { PICTURES_MAX } = await import('../dist/preview.js');
const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');

// ---- two files; each layer: size at 1x, how it looks, how heavy its small picture is
const layers = { K1: { '1:1': { w: 1200, h: 800, look: 'a' }, '1:2': { w: 100, h: 900, look: 'tall' }, '1:3': { w: 40, h: 40, look: 'icon' }, '1:4': { w: 1200, h: 800, look: 'photo', heavy: 400_000 }, '1:5': { w: 1200, h: 800, look: 'huge', heavy: 1_500_000, jpgFails: true } }, K2: { '1:1': { w: 1200, h: 800, look: 'other file' } } };
let sent = [], failSmall = false;
const port = await new Promise((res) => { const s = createNetServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
const bridge = new PluginBridge(port); await new Promise((r) => bridge.once('listening', r));
const sockets = [];
for (const key of ['K1', 'K2']) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`); sockets.push(ws);
  await new Promise((ready) => ws.on('message', (d) => {
    const m = JSON.parse(d.toString());
    if (m.kind === 'welcome') { ws.send(JSON.stringify({ kind: 'hello', version: '0.19.0', fileKey: key, fileName: key, currentPageId: '0:1', currentPageName: 'P' })); setTimeout(ready, 150); return; }
    if (m.method !== 'export_node') return;
    sent.push(m.params);
    const l = layers[key][m.params.nodeId], c = m.params.constraint ?? { type: 'SCALE', value: m.params.scale ?? 2 };
    const k = c.type === 'SCALE' ? c.value : c.value / (c.type === 'WIDTH' ? l.w : l.h), small = c.type !== 'SCALE';
    if (small && failSmall) return ws.send(JSON.stringify({ id: m.id, error: 'Failed to export node.' }));
    if (m.params.format === 'JPG' && l.jpgFails) return ws.send(JSON.stringify({ id: m.id, result: { format: 'JPG', data: Buffer.concat([JPG, noise]).toString('base64') } }));
    ws.send(JSON.stringify({ id: m.id, result: { format: m.params.format, data: (m.params.format === 'JPG' ? JPG : png(Math.round(l.w * k), Math.round(l.h * k), l.look, small ? l.heavy ?? 0 : 0)).toString('base64') } }));
  }));
}
const agent = async () => {
  const live = createSession(bridge); live.session.updateNoticeSent = true;
  const [ct, st] = InMemoryTransport.createLinkedPair(); await live.server.connect(st);
  const client = new Client({ name: 't', version: '0' }); await client.connect(ct);
  await client.callTool({ name: 'set_active_file', arguments: { target: 'K1' } });
  return async (args, tool = 'export_node') => {
    sent = [];
    const r = await client.callTool({ name: tool, arguments: args });
    if (r.isError) return { error: r.content[0].text };
    return { ...JSON.parse(r.content[0].text), image: r.content.find((c) => c.type === 'image'), images: r.content.filter((c) => c.type === 'image').length };
  };
};
const dims = (img) => { const b = Buffer.from(img.data, 'base64'); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };
const look = { nodeId: '1:1', format: 'PNG', preview: true };

// ---- 1. a picture of 500 px, and the full image on disk
const a = await agent();
{
  const r = await a(look);
  assert.equal(r.images, 1); assert.equal(r.image.mimeType, 'image/png'); assert.deepEqual(dims(r.image), [500, 333]);
  assert.deepEqual(r.preview, { picture: 1, width: 500, height: 333 });
  assert.equal(r.width, 2400); assert.equal(readFileSync(r.path).length, r.bytes); assert.equal(readFileSync(r.path).readUInt32BE(16), 2400, 'the full image is on disk');
  assert.deepEqual(dims((await a({ ...look, previewSize: 1200 })).image), [1200, 800], 'larger on request');
  assert.deepEqual(dims((await a({ ...look, nodeId: '1:2' })).image), [56, 500], 'the longest side counts');
  assert.deepEqual(dims((await a({ ...look, nodeId: '1:3' })).image), [80, 80], 'a small layer is not blown up'); assert.equal(sent.length, 1);
  console.log('ok   a small picture, the full one on disk');
}

// ---- 2. unchanged: said only when it is true
{
  const again = await a(look);
  assert.equal(again.images, 0); assert.match(again.preview, /unchanged since picture 1/); assert.ok(existsSync(again.path), 'the path still comes');
  assert.ok(sent.length >= 2, 'Figma drew it again: nothing is remembered instead of looked at');
  // someone else changes the layer: no call of this agent, no event
  layers.K1['1:1'].look = 'changed by another agent';
  const after = await a(look);
  assert.equal(after.images, 1); assert.equal(after.preview.picture, 5);
  layers.K1['1:1'].look = 'a';
  assert.equal((await a(look)).images, 1, 'changed back: the last picture is not this one');
  // the same id in another file
  const other = await a({ file: 'K2', tool: 'export_node', args: look }, 'on_file');
  assert.equal(other.images, 1, 'another file is another layer');
  assert.match((await a(look)).preview, /unchanged/);
  // another agent was never shown anything
  const b = await agent();
  assert.equal((await b(look)).preview.picture, 1);
  console.log('ok   unchanged is only said when it is');
}

// ---- 3. after the last picture: only the path
{
  const c = await agent();
  for (let i = 1; i <= PICTURES_MAX; i++) assert.equal((await c({ ...look, previewSize: 100 + i })).preview.picture, i);
  const r = await c({ ...look, previewSize: 700 });
  assert.equal(r.images, 0); assert.match(r.preview, /no picture: 8 were sent/); assert.ok(existsSync(r.path)); assert.equal(sent.length, 1, 'no second drawing for nothing');
  assert.match((await c({ ...look, previewSize: 101 })).preview, /unchanged since picture 1/);
  console.log('ok   after 8 pictures only the path');
}

// ---- 4. heavy pictures, failures and refusals
{
  const d = await agent();
  const photo = await d({ ...look, nodeId: '1:4' });
  assert.equal(photo.image.mimeType, 'image/jpeg', 'a heavy PNG comes as JPG'); assert.match(photo.path, /\.png$/);
  const huge = await d({ ...look, nodeId: '1:5' });
  assert.equal(huge.images, 0); assert.match(huge.preview, /too large/); assert.ok(existsSync(huge.path));
  failSmall = true;
  const half = await d(look); failSmall = false;
  assert.equal(half.images, 0); assert.match(half.preview, /Failed to export/); assert.ok(existsSync(half.path), 'the full image is not lost');
  assert.equal((await d({ nodeId: '1:1', format: 'JPG', preview: true })).image.mimeType, 'image/jpeg');
  const named = join(user, 'kept.png');
  assert.equal((await d({ ...look, path: named })).path, named); assert.match((await d({ ...look, path: named })).error, /exists/);
  for (const [args, why] of [[{ ...look, format: 'SVG' }, /PNG and JPG/], [{ ...look, inline: true }, /inline/], [{ nodeIds: ['1:1'], format: 'PNG', preview: true }, /one layer/], [{ ...look, previewSize: 5000 }, /previewSize/], [{ ...look, path: join(user, '.ssh', 'a.png') }, /Refusing/]]) {
    assert.match((await d(args)).error, why); assert.equal(sent.length, 0);
  }
  assert.equal((await d({ nodeId: '1:1', format: 'PNG' })).images, 0, 'without preview nothing changes');
  console.log('ok   heavy pictures, failures, refusals');
}
for (const ws of sockets) ws.close(); bridge.close();
console.log('preview.mjs: all passed'); process.exit(0);
