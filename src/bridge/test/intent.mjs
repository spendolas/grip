// Intent-to-tools: category keyword index, grip_capabilities {need}, auto-load, and importImage in run_script.
import assert from 'node:assert';
import { createServer as createNetServer } from 'node:net';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';

const home = mkdtempSync(join(tmpdir(), 'grip-intent-'));
process.env.GRIP_TEST = '1';
process.env.GRIP_HOME = home;
process.env.GRIP_LOG_PATH = join(home, 'bridge.log');
process.env.GRIP_NO_UPDATE_CHECK = '1';
process.env.GRIP_REQUEST_TIMEOUT_MS = '2000';
const I = await import('../dist/intent.js');
const { PluginBridge } = await import('../dist/ws-server.js');
const { createSession } = await import('../dist/mcp-server.js');
const { TOOLS, TOOL_CATEGORIES, resolveToolScope } = await import('../dist/tools.js');
const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');
setTimeout(() => { console.error('intent.mjs: timed out'); process.exit(1); }, 30_000).unref();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- 1. tables stay in step with the tool surface ----------
for (const c of Object.keys(TOOL_CATEGORIES)) if (c !== 'meta') assert.ok(I.CATEGORY_KEYWORDS[c]?.length >= 1, `category ${c} has keywords`);
for (const r of I.RECIPES) for (const t of r.tools) assert.ok(TOOLS.some((x) => x.name === t), `recipe ${r.id} names a real tool: ${t}`);
assert.strictEqual(new Set(I.RECIPES.map((r) => r.id)).size, I.RECIPES.length);

// ---------- 2. index line ----------
const core = resolveToolScope(null);
const line = I.categoryIndexLine(core);
assert.match(line, /^Not loaded in this session: /);
assert.ok(line.includes('assets (images, files from disk, upload)'), line);
assert.ok(line.length < 700, `index line stays small (${line.length})`);
assert.ok(!I.categoryIndexLine(resolveToolScope('all')), 'nothing unloaded, no line');
assert.ok(!I.categoryIndexLine(resolveToolScope('core,assets')).includes('assets ('), 'a loaded category drops out');

// ---------- 3. need matching ----------
{
  const r = I.matchNeed('upload a local image, fix auto-layout and export it as png', core);
  assert.strictEqual(r.matches.length, 3, JSON.stringify(r.matches.map((m) => m.need)));
  assert.strictEqual(r.matches[0].recipe, 'image');
  assert.ok(r.matches[0].tools.some((t) => t.name === 'upload_image_from_path' && t.category === 'assets' && !t.loaded));
  assert.strictEqual(r.matches[1].recipe, 'autolayout');
  assert.strictEqual(r.matches[2].recipe, 'export');
  assert.deepStrictEqual(r.load, ['assets'], 'only the unloaded category is loaded');
  const v = I.matchNeed('make a boolean union of two shapes', core);
  assert.ok(v.matches[0].tools.some((t) => t.name === 'boolean_operation') && v.load.includes('vector'));
  const none = I.matchNeed('frobnicate the quux', core);
  assert.strictEqual(none.matches[0].matched, false);
  assert.deepStrictEqual(none.load, []);
  // no recipe, but a category keyword
  const f = I.matchNeed('thumbnail slices', core);
  assert.ok(f.matches[0].matched === false || f.matches[0].tools.length > 0);
}

// everyday requests that used to match nothing, or the wrong tools
{
  const one = (need) => { const r = I.matchNeed(need, core).matches; assert.strictEqual(r.length, 1, need); return r[0]; };
  const names = (m) => m.tools.map((t) => t.name);
  for (const [need, recipe, tools] of [
    ['design a login screen', 'build', ['create_tree', 'get_components']],
    ['build a settings page mockup', 'build', ['create_tree']],
    ['check my work', 'check', ['snapshot', 'export_node']],
    ['rename layers', 'rename', ['map_nodes', 'set_node_property']],
    ['add icons', 'icons', ['get_components', 'create_node_from_svg']],
    ['read annotations', 'read_annotations', ['get_annotations', 'measurement']],
    ['read the annotations', 'read_annotations', ['get_annotations']],
    // and the neighbours keep their answer
    ['add an annotation', 'devmode', ['set_annotation']],
    ['design tokens', 'variables', ['variable']],
    ['upload an icon', 'image', ['upload_image_from_path']],
    ['take a screenshot', 'export', ['export_node']],
    ['save the original images', 'export', ['export_node']],
    ['export several layers', 'export', ['export_node']],
    ['connector in figjam', 'figjam', ['create_connector']],
    ['make a slide deck', 'slides', ['create_slide', 'slides_canvas']],
    ['reorder the slides', 'slides', ['slides_canvas']],
  ]) {
    const m = one(need);
    assert.strictEqual(m.recipe, recipe, need);
    for (const t of tools) assert.ok(names(m).includes(t), `${need} -> ${t}`);
  }
  assert.ok(!names(one('read annotations')).includes('set_annotation'), 'a read does not offer the writing tool');
}

// ---------- 4. through the MCP server ----------
const port = await new Promise((res) => { const s = createNetServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
const bridge = new PluginBridge(port);
await new Promise((r) => bridge.once('listening', r));
const ws = new WebSocket(`ws://127.0.0.1:${port}`);
const seen = [];
ws.on('message', (d) => {
  const m = JSON.parse(d.toString());
  if (m.kind === 'welcome') { ws.send(JSON.stringify({ kind: 'hello', version: '0.15.4', fileKey: 'kI', fileName: 'i', currentPageId: '0:1', currentPageName: 'P', capabilities: ['nodeBudget'] })); return; }
  if (!m.id || !m.method) return;
  seen.push(m);
  if (m.method === 'upload_image') ws.send(JSON.stringify({ id: m.id, result: { imageHash: 'HASH123', bytesLength: 4 } }));
  else ws.send(JSON.stringify({ id: m.id, result: { result: 1, logs: [], ms: 3 } }));
});
await new Promise((r) => ws.on('open', r));
for (let i = 0; i < 200 && !bridge.snapshot().plugins.some((x) => x.hello); i++) await sleep(10);
const live = createSession(bridge);
live.session.bind = { key: 'kI' };
live.session.updateNoticeSent = true;
const [ct, st] = InMemoryTransport.createLinkedPair();
await live.server.connect(st);
const client = new Client({ name: 't', version: '0' }, { capabilities: {} });
await client.connect(ct);
const ins = client.getInstructions() ?? '';
assert.ok(ins.includes('Not loaded in this session: ') && ins.includes('grip_capabilities {need:'), 'instructions carry the index and the need call');

const cap = await client.callTool({ name: 'grip_capabilities', arguments: { need: 'upload a local image' } });
const body = JSON.parse(cap.content[0].text);
assert.strictEqual(body.needs[0].recipe, 'image');
assert.match(body.load, /Loaded assets/);
assert.ok(live.session.toolScopeSpec.includes('assets'), 'category loaded into the session');
const again = JSON.parse((await client.callTool({ name: 'grip_capabilities', arguments: { need: 'upload a local image' } })).content[0].text);
assert.match(again.load, /already loaded/);

// importImage: replaced by the hash before the script reaches the plugin
const img = join(home, 'a.png');
writeFileSync(img, Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'));
seen.length = 0;
const ok = await client.callTool({ name: 'run_script', arguments: { code: `const h = importImage(${JSON.stringify(img)}); return h` } });   // escaped, as a Windows path must be
assert.ok(!ok.isError, ok.content[0].text);
const sent = seen.find((m) => m.method === 'run_script');
assert.ok(sent && sent.params.code.includes('const h = "HASH123"; return h') && !/importImage/.test(sent.params.code), sent?.params.code);
assert.ok(seen.some((m) => m.method === 'upload_image'));
// an escaped quote in the literal is part of the file name
const quoted = join(home, "it's.png");
writeFileSync(quoted, Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'));
const esc = await client.callTool({ name: 'run_script', arguments: { code: `return importImage('${quoted.replace(/[\\']/g, '\\$&')}')` } });
assert.ok(!esc.isError, esc.content[0].text);
const dyn = await client.callTool({ name: 'run_script', arguments: { code: 'return importImage(p)' } });
assert.ok(dyn.isError && /string-literal absolute path/.test(dyn.content[0].text));
const bad = await client.callTool({ name: 'run_script', arguments: { code: "return importImage('/etc/passwd')" } });
assert.ok(bad.isError && /importImage\('\/etc\/passwd'\)/.test(bad.content[0].text));

// ---------- 5. guessed names and types agents use ----------
const listed = (await client.listTools()).tools.find((t) => t.name === 'set_active_file');
assert.deepStrictEqual(Object.keys(listed.inputSchema.properties), ['target'], 'the guessed names are accepted, not listed');
for (const args of [{ file: 'kI' }, { fileKey: 'kI' }, { target: 'kI', file: 'other' }]) {
  const r = await client.callTool({ name: 'set_active_file', arguments: args });
  assert.ok(!r.isError && /"bound":\s*true/.test(r.content[0].text), JSON.stringify(args) + ' ' + r.content[0].text);
}
const noTarget = await client.callTool({ name: 'set_active_file', arguments: {} });
assert.ok(noTarget.isError && /target/.test(noTarget.content[0].text), 'no name at all still fails and names target');
for (const [name, args, sentAs] of [
  ['search_nodes', { type: 'SECTION' }, (p) => p.type],
  ['search_nodes', { type: ['SECTION', 'FRAME'] }, (p) => p.type[0]],
  ['find_with_criteria', { types: ['SECTION'] }, (p) => p.types[0]],
]) {
  seen.length = 0;
  const r = await client.callTool({ name, arguments: args });
  assert.ok(!r.isError, r.content[0].text);
  assert.strictEqual(sentAs(seen.find((m) => m.method === name).params), 'SECTION');
}

console.log('intent.mjs OK');
process.exit(0);
