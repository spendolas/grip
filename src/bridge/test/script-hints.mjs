// run_script steering: the pattern classifier, the one-line hint (limits, slow-findAll warning, no hint on
// a rejected script), the per-call records, grip_measure, and that the "you want X, call Y" table is
// the same in the run_script description, the session instructions and the Grip skill.
import assert from 'node:assert';
import { createServer as createNetServer } from 'node:net';
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';

const home = mkdtempSync(join(tmpdir(), 'grip-hints-'));
process.env.GRIP_TEST = '1';
process.env.GRIP_HOME = home;
process.env.GRIP_LOG_PATH = join(home, 'bridge.log');
process.env.GRIP_NO_UPDATE_CHECK = '1';
process.env.GRIP_REQUEST_TIMEOUT_MS = '2000';
const H = await import('../dist/script-hints.js');
const { PluginBridge } = await import('../dist/ws-server.js');
const { createSession } = await import('../dist/mcp-server.js');
const { TOOLS, TOOL_CATEGORIES, ON_FILE_REFUSED } = await import('../dist/tools.js');
const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');
setTimeout(() => { console.error('script-hints.mjs: timed out'); process.exit(1); }, 30_000).unref();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- 1. classifier ----------
const has = (code, id) => assert.ok(H.classifyScript(code).includes(id), `${id} expected in: ${code.slice(0, 60)}`);
const hasNot = (code, id) => assert.ok(!H.classifyScript(code).includes(id), `${id} NOT expected in: ${code.slice(0, 60)}`);
has('const n = await figma.getNodeByIdAsync(args.id); return n.name', 'fetch_by_id');
has('const n = getNode("1:2"); return n.fills', 'fetch_by_id');
hasNot('const n = await figma.getNodeByIdAsync(id); n.opacity = 0.5; return 1', 'fetch_by_id');   // a write: the write hint wins
has('const t = figma.currentPage.findAll(n => n.type === "TEXT"); return t.length', 'findall_callback');
has('const t = root.findOne(function (n) { return n.name === "x" })', 'findall_callback');
hasNot('const t = await findNodes({types:["TEXT"]}); return t.length', 'findall_callback');
hasNot('const t = figma.currentPage.findAllWithCriteria({types:["TEXT"]})', 'findall_callback');
has('for (const c of frame.children) { out.push(c.name) }', 'child_loop');
has('frame.children.forEach(c => log(c.id))', 'child_loop');
hasNot('return frame.children.length', 'child_loop');
has('const small = nodes.filter(n => n.fontSize < 12); return small.length', 'filter_rows');
hasNot('return ids.filter(Boolean)', 'filter_rows');
has('for (const n of nodes) { n.opacity = 0.5 }', 'bulk_write');
has('nodes.forEach(n => { n.name = "x" })', 'bulk_write');
hasNot('const a = n.opacity == 1; return a', 'bulk_write');
has('for (let i=0;i<10;i++){ const r = figma.createRectangle(); r.x = i }', 'create_loop');
hasNot('const r = figma.createRectangle(); return r.id', 'create_loop');
has('t.characters = "hi"', 'text_edit');
has('const s = await figma.getLocalPaintStylesAsync(); return s.length', 'styles_vars_read');
has('return n.getPluginData("k")', 'plugin_data_read');
has('return await n.exportAsync({format:"PNG"})', 'export_call');
assert.deepStrictEqual(H.classifyScript('return 1 + 1'), []);
assert.deepStrictEqual(H.classifyScript(''), []);
assert.strictEqual(new Set(H.SCRIPT_PATTERNS.map((p) => p.id)).size, H.SCRIPT_PATTERNS.length, 'unique ids');

// ---------- 2. hint text, limits, slow warning ----------
{
  const shown = {};
  const code = 'const n = await figma.getNodeByIdAsync(args.id); return n.name';
  const texts = [];
  for (let i = 0; i < 5; i++) { const h = H.scriptHint(code, 40, shown); texts.push(h.text); assert.deepStrictEqual(h.patterns, ['fetch_by_id']); }
  assert.ok(texts.slice(0, H.HINT_LIMIT).every(Boolean) && texts.slice(H.HINT_LIMIT).every((t) => t === undefined), `shown ${H.HINT_LIMIT} times then quiet`);
  assert.match(texts[0], /^grip hint: this script fetches nodes by id\./);
  assert.match(texts[0], /get_node \/ get_nodes/);
  assert.match(texts[0], /run_script stays available/);
  assert.ok(texts[0].split('\n').length === 1, 'one line');
  // a different pattern has its own budget
  assert.ok(H.scriptHint('figma.currentPage.findAll(n => n.visible)', 10, shown).text);
  // the slow walk warning always shows, with time and an estimate, even after the budget is used
  const slowShown = { findall_callback: 99 };
  const slow = H.scriptHint('return figma.currentPage.findAll(n => n.type === "TEXT").length', 1200, slowShown);
  assert.ok(slow.text && /took 1200 ms/.test(slow.text) && /about 25 us per layer/.test(slow.text) && /roughly 48,000 layers \(estimate\)/.test(slow.text), slow.text);
  assert.strictEqual(H.scriptHint('return figma.currentPage.findAll(n => n.type === "TEXT").length', 100, { findall_callback: 99 }).text, undefined, 'fast callback past the limit stays quiet');
  assert.strictEqual(H.scriptHint('return 1', 5, {}).text, undefined);
}

// ---------- 3. through the MCP server: hint block, record, rejected script ----------
const port = await new Promise((res) => { const s = createNetServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
const bridge = new PluginBridge(port);
await new Promise((r) => bridge.once('listening', r));
const ws = new WebSocket(`ws://127.0.0.1:${port}`);
ws.on('message', (d) => {
  const m = JSON.parse(d.toString());
  if (m.kind === 'welcome') { ws.send(JSON.stringify({ kind: 'hello', version: '0.15.0', fileKey: 'kH', fileName: 'h', currentPageId: '0:1', currentPageName: 'P', capabilities: ['nodeBudget'] })); return; }
  if (!m.id || !m.method) return;
  if (m.method === 'run_script' && /REJECT/.test(m.params.code)) ws.send(JSON.stringify({ id: m.id, error: 'run_script_rejected: nope' }));
  else ws.send(JSON.stringify({ id: m.id, result: { result: 1, logs: [], ms: 3 } }));
});
await new Promise((r) => ws.on('open', r));
for (let i = 0; i < 200 && !bridge.snapshot().plugins.some((x) => x.hello); i++) await sleep(10);
const live = createSession(bridge);
live.session.bind = { key: 'kH' };
live.session.updateNoticeSent = true;
const [ct, st] = InMemoryTransport.createLinkedPair();
await live.server.connect(st);
const client = new Client({ name: 't', version: '0' }, { capabilities: {} });
await client.connect(ct);
assert.match(client.getInstructions() ?? '', /Prefer the dedicated tools over run_script/, 'session instructions carry the table');
assert.match(client.getInstructions() ?? '', /skill named "grip": invoke it/, 'session instructions name the skill');
const run = (code) => client.callTool({ name: 'run_script', arguments: { code } });

let r = await run('const n = await figma.getNodeByIdAsync(args.id); return n.name');
assert.strictEqual(r.content.length, 2, 'result + hint block');
assert.ok(JSON.parse(r.content[0].text).result === 1, 'content[0] is untouched JSON');
assert.match(r.content[1].text, /^grip hint: this script fetches nodes by id/);
r = await run('return 1 + 1');
assert.strictEqual(r.content.length, 1, 'no hint for a script no tool replaces');
r = await run('/* REJECT */ for (const c of f.children) { c.opacity = 1 }');
assert.ok(r.isError && r.content.length === 1, 'a rejected script gets no hint');
for (let i = 0; i < 4; i++) r = await run('const n = getNode("1:2"); return n.fills');
assert.strictEqual(r.content.length, 1, 'the per-session hint limit holds through the server');
await sleep(200);   // records are written without waiting

// ---------- 4. records and grip_measure ----------
const recPath = join(home, 'script-calls.jsonl');
assert.ok(existsSync(recPath), 'records file written');
const recs = readFileSync(recPath, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
assert.strictEqual(recs.length, 7);
assert.deepStrictEqual(recs[0].p, ['fetch_by_id']);
assert.strictEqual(recs[0].h, true);
assert.strictEqual(recs[1].p.length, 0);
assert.strictEqual(recs[2].ok, false);
assert.strictEqual(recs[6].h, false, 'a pattern past its limit is counted but not hinted');
assert.ok(typeof recs[0].v === 'string' && typeof recs[0].ms === 'number' && recs[0].n > 10);

writeFileSync(process.env.GRIP_LOG_PATH, [
  '[grip] » abcd1234 run_script code="x"',
  '[grip] run_script[abcd1234] code:', 'for (const c of f.children) { log(c.name) }', '[grip] run_script[abcd1234] /code',
  '[grip] « abcd1234 run_script 5ms 20B',
  '[grip] run_script[abcd1234] code:', 'return figma.currentPage.findAll(n => n.visible).length', '[grip] run_script[abcd1234] /code',
  '[grip] run_script[abcd1234] code:', 'return 2', '[grip] run_script[abcd1234] /code', '',
].join('\n'));
assert.deepStrictEqual(H.codeBlocksFromLog(readFileSync(process.env.GRIP_LOG_PATH, 'utf8')).length, 3);
const m = await H.measureScripts({});
assert.strictEqual(m.records.calls, 7);
assert.strictEqual(m.records.hinted, 3);
assert.strictEqual(m.records.errors, 1);
assert.strictEqual(m.records.byVersion[Object.keys(m.records.byVersion)[0]].calls, 7);
const fb = m.records.patterns.find((p) => p.id === 'fetch_by_id');
assert.strictEqual(fb.calls, 5);
assert.strictEqual(fb.sharePct, 71.4);
assert.strictEqual(m.callLog.calls, 3);
assert.strictEqual(m.callLog.matchedAny, 2);
assert.strictEqual(m.callLog.patterns.find((p) => p.id === 'child_loop').sharePct, 33.3);
assert.strictEqual((await H.measureScripts({ since: '1m', source: 'records' })).records.calls, 7);
assert.strictEqual((await H.measureScripts({ since: new Date(Date.now() + 60_000).toISOString(), source: 'records' })).records.calls, 0);
assert.ok(!('records' in (await H.measureScripts({ source: 'log' }))) && !('callLog' in (await H.measureScripts({ source: 'records' }))));
// through the tool
const mt = JSON.parse((await client.callTool({ name: 'grip_measure', arguments: { source: 'records' } })).content[0].text);
assert.strictEqual(mt.records.calls, 7);

// ---------- 4b. skill pointer in hints; heavy page-wide walk warning ----------
{
  const h = H.scriptHint('const n = getNode(args.id); return n.name', 5, {});
  assert.ok(h.text && h.text.includes('skill: "grip"'), 'hint points to the skill');
  assert.ok(H.heavyWalk('const t = figma.root.children.flatMap(p => p.findAll(n => n.type === "TEXT"))'), 'pages loop with callback is heavy');
  assert.ok(H.heavyWalk('await figma.loadAllPagesAsync(); return page.findAll(n => n.name === "x").length'), 'loadAllPages findAll is heavy');
  assert.ok(!H.heavyWalk('return frame.findAll(n => n.visible).length'), 'subtree findAll is not flagged');
  assert.ok(!H.heavyWalk('return figma.currentPage.findAllWithCriteria({types:["TEXT"]})'), 'criteria search is not flagged');
  assert.ok(H.HEAVY_WALK_WARNING.includes('not blocked') && H.HEAVY_WALK_WARNING.includes('skill: "grip"'));
}

// ---------- 5. one table everywhere ----------
{
  const rs = TOOLS.find((t) => t.name === 'run_script');
  assert.ok(rs.description.length <= 1000, 'run_script description stays short');
  assert.ok(rs.description.includes('skill: "grip"'), 'description points to the skill');
  for (const c of ['find_with_criteria', 'get_node', 'map_nodes', 'create_tree', 'snapshot', 'replace_text', 'get_styles']) assert.ok(rs.description.includes(c), `description names ${c}`);
  assert.ok(rs.detail.includes(H.preferParagraph()), 'detail carries the full table');
  const skill = readFileSync(new URL('../../../skills/grip/SKILL.md', import.meta.url), 'utf8');
  assert.match(skill, /^---\nname: grip\ndescription: Use for ANY work in Figma/);
  assert.match(skill, /managed-by: grip-installer/);
  for (const row of H.PREFER_TABLE) {
    for (const tool of row.call.match(/[a-z_]{4,}(?=[ /{(]|$)/g) ?? []) {
      if (TOOLS.some((t) => t.name === tool)) assert.ok(skill.includes('`' + tool), `skill mentions ${tool}`);
    }
  }
  for (const line of H.RUN_SCRIPT_RIGHT) assert.ok(skill.toLowerCase().includes(line.toLowerCase()), `skill lists when run_script is right: ${line}`);
  const gm = TOOLS.find((t) => t.name === 'grip_measure');
  assert.ok(gm && TOOL_CATEGORIES.misc.includes('grip_measure') && ON_FILE_REFUSED.has('grip_measure'));
  assert.ok(gm.schema.safeParse({ since: '7d', source: 'both' }).success && !gm.schema.safeParse({ source: 'x' }).success);
}

ws.close();
await sleep(50);
// ---------- 6. image import steering (0.15.4) ----------
{
  assert.equal(H.imageHint('await fetch("http://localhost/a.png")', 'Failed to fetch'), H.IMAGE_NETWORK_HINT);
  assert.equal(H.imageHint('await figma.createImageAsync("https://x/y.png")', 'Unable to create image'), H.IMAGE_NETWORK_HINT);
  assert.equal(H.imageHint('await fetch("http://x")', ''), undefined, 'no hint without an error');
  assert.equal(H.imageHint('figma.createImage(b64("' + 'A'.repeat(60000) + '"))', ''), H.IMAGE_BIG_HINT);
  assert.equal(H.imageHint('figma.createImage(small)', ''), undefined);
  assert.ok(H.IMAGE_NETWORK_HINT.includes('upload_image_from_path') && H.IMAGE_NETWORK_HINT.includes('assets'));
  const ins = H.preferParagraph();
  assert.ok(ins.includes('grip_capabilities with no arguments') && ins.includes('upload_image_from_path'), 'instructions name the categories and the image path');
  const skill2 = readFileSync(new URL('../../../skills/grip/SKILL.md', import.meta.url), 'utf8');
  assert.ok(skill2.includes('upload_image_from_path') && skill2.includes('grip_capabilities'));
  assert.ok(TOOLS.find((t) => t.name === 'create_node').description.includes('upload_image_from_path'));
}

console.log('script-hints.mjs OK');
process.exit(0);
