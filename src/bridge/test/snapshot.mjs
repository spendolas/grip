// Snapshot cache: store + query engine (pure), then the whole path against a real bridge and a fake
// plugin: fill once, answer from memory, invalidate on every kind of change, never answer silently stale.
import assert from 'node:assert';
import { createServer as createNetServer } from 'node:net';
import { WebSocket } from 'ws';

process.env.GRIP_NO_UPDATE_CHECK = '1';
const { SnapshotStore, buildSnap, runQuery, snapshotTool, QueryError } = await import('../dist/snapshot.js');
const { PluginBridge } = await import('../dist/ws-server.js');
const { toolInputSchema, TOOLS, TOOL_CATEGORIES, FILE_ARG_TOOLS } = await import('../dist/tools.js');
setTimeout(() => { console.error('snapshot.mjs: timed out'); process.exit(1); }, 40_000).unref();

// ---------- a frame to ask questions of ----------
const text = (id, name, chars, size, hex, family = 'Inter', extra = {}) => ({
  id, name, type: 'TEXT', characters: chars, fontSize: size, fontFamily: family, fontName: { family, style: 'Regular' },
  fills: [{ type: 'SOLID', visible: true, opacity: 1, hex }], ...extra,
});
const tree = () => ({
  id: '1:1', name: 'Card', type: 'FRAME', layoutMode: 'VERTICAL', width: 320, height: 200, fills: [{ type: 'SOLID', visible: true, hex: '#ffffff' }], fillStyleId: '',
  children: [
    text('1:2', 'Title', 'Hello world', 24, '#111111', 'Inter', { textStyleId: 'S:1' }),
    text('1:3', 'Caption', 'tiny print', 10, '#999999'),
    text('1:4', 'Label', 'small', 11, '#999999', 'Roboto'),
    { id: '1:5', name: 'Row', type: 'FRAME', layoutMode: 'HORIZONTAL', width: 300, height: 40, fills: [], children: [
      { id: '1:6', name: 'Button/Primary', type: 'INSTANCE', componentName: 'Button/Primary', width: 100, height: 32, fills: [{ type: 'SOLID', visible: true, hex: '#0055ff' }], children: [] },
      text('1:7', 'Button text', 'Go', 14, '#ffffff'),
      { id: '1:8', name: 'Hidden', type: 'RECTANGLE', visible: false, width: 10, height: 10, fills: [] },
      { id: '1:9', name: 'Deep', type: 'FRAME', truncated: true, truncatedReason: 'size', childCount: 40, children: [] },
    ] },
  ],
});

// ---------- 1. query engine ----------
{
  const s = buildSnap('f', '1:1', 'standard', tree(), 5);
  assert.strictEqual(s.nodes, 9);
  assert.strictEqual(s.cutSubtrees, 1);
  let r = runQuery(s, { where: { type: 'TEXT', fontSize: { max: 11.9 } }, select: ['id', 'path', 'fontSize'] });
  assert.strictEqual(r.body.matches, 2);
  assert.deepStrictEqual(r.body.rows.map((x) => x.id).sort(), ['1:3', '1:4']);
  assert.strictEqual(r.body.rows.find((x) => x.id === '1:3').path, 'Card / Caption');
  assert.ok(r.notes.some((n) => /cut by the size cap/.test(n)), 'cut subtrees are reported');
  r = runQuery(s, { where: { name: 'button*' } });
  assert.deepStrictEqual(r.body.rows.map((x) => x.id).sort(), ['1:6', '1:7'], 'glob name');
  r = runQuery(s, { where: { name: 'tle' } });
  assert.deepStrictEqual(r.body.rows.map((x) => x.id), ['1:2'], 'substring name, case-insensitive');
  r = runQuery(s, { where: { text: '*print' } });
  assert.deepStrictEqual(r.body.rows.map((x) => x.id), ['1:3'], 'text suffix glob');
  r = runQuery(s, { where: { type: 'TEXT' }, groupBy: 'fontFamily' });
  assert.deepStrictEqual(r.body.rows.map((x) => [x.key, x.count]), [['Inter', 3], ['Roboto', 1]]);
  r = runQuery(s, { where: { type: 'TEXT' }, stat: 'fontSize' });
  assert.deepStrictEqual([r.body.stat.min, r.body.stat.max, r.body.stat.count, r.body.stat.sum], [10, 24, 4, 59]);
  r = runQuery(s, { where: { type: 'TEXT' }, groupBy: 'fill', stat: 'fontSize' });
  assert.strictEqual(r.body.rows.find((x) => x.key === '#999999').stat.max, 11);
  r = runQuery(s, { where: { fill: '#0055FF' }, select: ['id'] });
  assert.deepStrictEqual(r.body.rows.map((x) => x.id), ['1:6'], 'fill hex, case-insensitive');
  r = runQuery(s, { where: { within: '1:5', type: 'TEXT' }, count: true });
  assert.strictEqual(r.body.count, 1);
  r = runQuery(s, { where: { hasStyle: true }, select: ['id'] });
  assert.deepStrictEqual(r.body.rows.map((x) => x.id), ['1:2'], 'hasStyle');
  r = runQuery(s, { where: { visible: false }, select: ['id'] });
  assert.deepStrictEqual(r.body.rows.map((x) => x.id), ['1:8']);
  r = runQuery(s, { where: { depth: { min: 2 } }, select: ['id'] });
  assert.deepStrictEqual(r.body.rows.map((x) => x.id).sort(), ['1:6', '1:7', '1:8', '1:9']);
  r = runQuery(s, { where: { eq: { layoutMode: 'HORIZONTAL' } }, select: ['id', 'parentId', 'childCount'] });
  assert.deepStrictEqual(r.body.rows, [{ id: '1:5', parentId: '1:1', childCount: 4 }]);
  r = runQuery(s, { where: { type: 'TEXT' }, sort: { by: 'fontSize', desc: true }, limit: 2, select: ['id'] });
  assert.deepStrictEqual(r.body.rows.map((x) => x.id), ['1:2', '1:7']);
  assert.strictEqual(r.body.matches, 4);
  assert.throws(() => runQuery(s, { where: { bogus: 1 } }), (e) => e instanceof QueryError && /unknown where key 'bogus'/.test(e.message));
  assert.throws(() => runQuery(s, { where: { within: '9:9' } }), /not in this snapshot/);
  // a lean snapshot says what it cannot answer instead of silently matching nothing
  const lean = buildSnap('f', '1:1', 'lean', { id: '1:1', name: 'A', type: 'FRAME', visible: true, children: [{ id: '1:2', name: 'B', type: 'TEXT', visible: true }] }, 1);
  r = runQuery(lean, { where: { type: 'TEXT', fontSize: { max: 12 } } });
  assert.strictEqual(r.body.matches, 0);
  assert.ok(r.notes.some((n) => /fontSize/.test(n) && /detail:'standard'/.test(n)));
  // a wildcard pattern never runs a regular expression: a pathological one is just a glob
  const evil = buildSnap('f', 'e', 'standard', { id: 'e', name: 'a'.repeat(5000) + 'b', type: 'FRAME', children: [] }, 1);
  const t0 = Date.now();
  runQuery(evil, { where: { name: '(a+)+$*(a+)+c' } });
  assert.ok(Date.now() - t0 < 200, 'no regex backtracking');
  // answers are size-bounded
  const big = { id: 'b', name: 'big', type: 'FRAME', children: Array.from({ length: 900 }, (_, i) => text('b:' + i, 'n' + i, 'x'.repeat(190), 12, '#000000')) };
  r = runQuery(buildSnap('f', 'b', 'standard', big, 1), { where: { type: 'TEXT' }, select: ['id', 'text', 'fills'], limit: 1000 });
  assert.ok(JSON.stringify(r.body).length <= 110 * 1024 && r.notes.some((n) => /rows cut/.test(n)), 'answer under the size cap');
}

// ---------- 2. store ----------
{
  const store = new SnapshotStore(10_000);
  const mk = (id, bytes) => { const s = buildSnap('f', id, 'standard', { id, name: id, type: 'FRAME', children: [] }, 1); s.bytes = bytes; return s; };
  assert.ok(store.put(mk('a', 3000), store.gen('f')));
  assert.ok(store.put(mk('b', 3000), store.gen('f')));
  store.get('f', 'a', 'standard');                                   // a is now the most recently used
  assert.ok(store.put(mk('c', 3000), store.gen('f')));
  assert.ok(store.put(mk('d', 3000), store.gen('f')), 'fits after evicting the least recently used');
  assert.ok(!store.get('f', 'b', 'standard'), 'b (least recently used) was evicted');
  assert.ok(store.get('f', 'a', 'standard'));
  assert.ok(!store.put(mk('huge', 6000), store.gen('f')), 'a snapshot over half the budget is refused');
  const g = store.gen('f');
  store.touch('f', { cause: 'documentchange', ids: ['1:2', '1:3'], count: 2 });
  assert.strictEqual(store.gen('f'), g + 1);
  const e = store.get('f', 'a', 'standard');
  assert.ok(e.stale && e.staleReason === 'documentchange' && e.changedCount === 2 && e.changedIds.has('1:3'));
  store.touch('other', { cause: 'write' });
  assert.ok(store.get('f', 'c', 'standard').stale, 'only the touched file is affected is checked below');
  const s2 = new SnapshotStore(10_000);
  s2.put(mk('x', 100), 0);
  s2.touch('elsewhere', { cause: 'write' });
  assert.ok(!s2.get('f', 'x', 'standard').stale, 'another file leaves it alone');
  // a change that lands while the read is running marks the copy
  const s3 = new SnapshotStore(10_000);
  const startGen = s3.gen('f');
  s3.touch('f', { cause: 'write' });
  s3.put(mk('y', 100), startGen);
  assert.ok(s3.get('f', 'y', 'standard').stale && s3.get('f', 'y', 'standard').staleReason === 'changed during read');
  assert.strictEqual(store.drop('f', 'a'), 1);
  assert.strictEqual(store.drop('f'), 2);
}

// ---------- 3. tool surface ----------
{
  const t = TOOLS.find((x) => x.name === 'snapshot');
  assert.ok(t && TOOL_CATEGORIES.meta.includes('snapshot') && FILE_ARG_TOOLS.has('snapshot'));
  assert.ok(t.description.includes('grip_capabilities') && t.detail.includes('allowStale'));
  const props = toolInputSchema('snapshot').properties;
  for (const k of ['nodeId', 'detail', 'where', 'select', 'groupBy', 'stat', 'count', 'sort', 'limit', 'refresh', 'allowStale', 'drop', 'status', 'file']) assert.ok(props[k], `schema has ${k}`);
  assert.ok(!t.schema.safeParse({ limit: 5000 }).success && !t.schema.safeParse({ detail: 'full' }).success);
}

// ---------- 4. the whole path: bridge + fake plugin ----------
const port = await new Promise((res) => { const s = createNetServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
const bridge = new PluginBridge(port);
await new Promise((r) => bridge.once('listening', r));
const store = new SnapshotStore(50 * 1024 * 1024);
bridge.on('file-touch', (t) => store.touch(t.fileId, { cause: t.cause, ids: t.ids, count: t.count, overflow: t.overflow }));

function connect(fileKey, caps) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  const p = { ws, frames: [], reads: 0, tree: tree() };
  ws.on('message', (d) => {
    const m = JSON.parse(d.toString());
    if (m.kind === 'welcome') { ws.send(JSON.stringify({ kind: 'hello', version: '0.14.0', fileKey, fileName: fileKey, currentPageId: '0:1', currentPageName: 'P', capabilities: caps })); return; }
    if (!m.id || !m.method) return;
    p.frames.push(m);
    if (m.method === 'get_node') { p.reads++; ws.send(JSON.stringify({ id: m.id, result: JSON.parse(JSON.stringify(p.tree)) })); }
    else ws.send(JSON.stringify({ id: m.id, result: { ok: m.method } }));
  });
  p.event = (event, data) => ws.send(JSON.stringify({ event, data }));
  return p;
}
const wait = async (cond, what) => { for (let i = 0; i < 300; i++) { if (cond()) return; await new Promise((r) => setTimeout(r, 10)); } throw new Error('timed out: ' + what); };
// all visible fills, and what is not shown at all
{
  const f = (type, extra = {}) => ({ type, visible: true, opacity: 1, ...extra });
  const box = (id, fills, extra = {}) => ({ id, name: id, type: 'RECTANGLE', visible: true, opacity: 1, fills, ...extra });
  const tree = { id: 'r', name: 'r', type: 'FRAME', visible: true, opacity: 1, fills: [], children: [
    box('one', [f('SOLID', { hex: '#AA0000' })]),
    box('zero', [f('SOLID', { hex: '#AA0000', opacity: 0 })]),
    box('off', [f('SOLID', { hex: '#AA0000', visible: false })]),
    box('stack', [f('SOLID', { hex: '#aa0000' }), f('IMAGE'), f('GRADIENT_LINEAR', { stops: [{ opacity: 0 }, { opacity: 1 }] })]),
    box('clear', [f('GRADIENT_RADIAL', { stops: [{ opacity: 0 }, { opacity: 0 }] })]),
    box('mix', 'mixed'),
    { id: 'gone', name: 'gone', type: 'FRAME', visible: true, opacity: 0, fills: [], children: [box('inside', [f('IMAGE')])] },
  ] };
  const s = buildSnap('f', 'r', 'standard', tree, 1);
  const ids = (where) => runQuery(s, { where, select: ['id'] }).body.rows.map((x) => x.id);
  const fills = Object.fromEntries(runQuery(s, { select: ['id', 'fill'] }).body.rows.map((x) => [x.id, x.fill]));
  assert.deepStrictEqual([fills.one, fills.zero, fills.off, fills.stack, fills.clear, fills.mix], ['#aa0000', undefined, undefined, ['#aa0000', 'IMAGE', 'GRADIENT_LINEAR'], undefined, 'mixed']);
  assert.deepStrictEqual(ids({ fill: '#AA0000' }), ['one', 'stack'], 'a 0% fill does not match');
  assert.deepStrictEqual(ids({ fill: 'image' }), ['stack', 'inside']);
  assert.deepStrictEqual(ids({ fill: 'GRADIENT' }), ['stack']);
  assert.deepStrictEqual(ids({ fill: 'mixed' }), ['mix']);
  assert.deepStrictEqual(ids({ shown: false }), ['gone', 'inside'], 'an ancestor counts');
  assert.deepStrictEqual(ids({ fill: 'IMAGE', shown: true }), ['stack']);
  const g = runQuery(s, { where: { type: 'RECTANGLE' }, groupBy: 'fill' });
  assert.deepStrictEqual(Object.fromEntries(g.body.rows.map((x) => [x.key, x.count])), { '#aa0000': 2, '(none)': 3, IMAGE: 2, GRADIENT_LINEAR: 1, mixed: 1 });
  assert.ok(g.notes.some((n) => /several fills/.test(n)), JSON.stringify(g.notes));
  const e = runQuery(s, { where: { eq: { shown: true } }, count: true });
  assert.deepStrictEqual([e.body.count, e.notes], [7, []], 'a derived field is not reported as missing');
  // the plugin's own mark reaches layers above the snapshot
  const below = buildSnap('f', 'x', 'lean', { id: 'x', name: 'x', type: 'FRAME', visible: true, notShown: { why: 'hidden', by: '9:9' }, children: [{ id: 'y', name: 'y', type: 'TEXT', visible: true }] }, 1);
  assert.strictEqual(runQuery(below, { where: { shown: false }, count: true }).body.count, 2);
}

const mkMcp = (key) => ({ id: 'mcp-' + key, activeFileId: null, bind: { key }, subscriptions: { selection: false, document: false, currentPage: false }, rateBucket: { tokens: 1e9, lastRefillMs: Date.now() }, toolScopeSpec: null, updateNoticeSent: true });

const A = connect('kA', ['nodeBudget', 'serialMutations', 'docDelta']);
const OLD = connect('kOld', ['nodeBudget']);
await wait(() => bridge.snapshot().plugins.filter((x) => x.hello).length === 2, 'both plugins hello');
const mcp = mkMcp('kA');
const ask = (args, m = mcp) => snapshotTool(bridge, store, m, args);

// fill, then answer from memory
let r = await ask({ nodeId: '1:1' });
assert.strictEqual(A.reads, 1);
assert.strictEqual(r.snapshot.nodes, 9);
assert.ok(r.snapshot.refreshed && r.snapshot.cutSubtrees === 1);
const fill = A.frames[0];
assert.deepStrictEqual([fill.params.nodeId, fill.params.depth, fill.params.detail, fill.params.maxNodes > 1000], ['1:1', -1, 'standard', true], 'fill asks for the whole subtree at the chosen detail');
assert.ok(fill.readCapBytes > 1024 * 1024, 'a fill lifts the agent-facing read cap: ' + fill.readCapBytes);
r = await ask({ nodeId: '1:1', where: { type: 'TEXT', fontSize: { max: 11.9 } }, select: ['id', 'path'] });
assert.strictEqual(A.reads, 1, 'a question is answered from the copy');
assert.deepStrictEqual(r.rows.map((x) => x.id).sort(), ['1:3', '1:4']);
assert.ok(!r.snapshot.stale && !r.snapshot.refreshed && r.snapshot.ageMs >= 0);
r = await ask({ nodeId: '1:1', where: { type: 'TEXT' }, count: true });
assert.strictEqual(r.count, 4);
assert.strictEqual(A.reads, 1);
// an ordinary read keeps the normal cap
await bridge.request('get_node', { nodeId: '1:1' }, mcp);
assert.ok(A.frames.at(-1).readCapBytes < 1024 * 1024, 'a normal get_node keeps the 120KB cap');
A.reads--;   // that read was not a snapshot fill

// the change feed marks it stale; the next question refreshes first
A.event('docdelta', { changes: [{ id: '1:3', type: 'PROPERTY_CHANGE', props: ['fontSize'] }], count: 1, overflow: false, origins: { LOCAL: 1, REMOTE: 0 } });
await wait(() => store.get('kA', '1:1', 'standard')?.stale, 'docdelta invalidates');
A.tree.children[1].fontSize = 12;
r = await ask({ nodeId: '1:1', allowStale: true, where: { type: 'TEXT', fontSize: { max: 11.9 } }, select: ['id'] });
assert.ok(r.snapshot.stale && r.snapshot.staleReason === 'documentchange' && r.snapshot.changed === 1 && r.snapshot.changedIds[0] === '1:3', 'allowStale says it is stale and what changed');
assert.strictEqual(r.rows.length, 2, 'the old copy answers with the old data');
assert.strictEqual(A.reads, 1);
r = await ask({ nodeId: '1:1', where: { type: 'TEXT', fontSize: { max: 11.9 } }, select: ['id'] });
assert.strictEqual(A.reads, 2, 'default: a stale copy is re-read before it answers');
assert.ok(r.snapshot.refreshed && !r.snapshot.stale);
assert.deepStrictEqual(r.rows.map((x) => x.id), ['1:4'], 'and the answer reflects the edit');

// a write through this bridge marks it at once (no waiting for the feed), including run_script
await bridge.request('set_node_property', { nodeId: '1:3', property: 'opacity', value: 1 }, mcp);
assert.ok(store.get('kA', '1:1', 'standard').stale && store.get('kA', '1:1', 'standard').staleReason === 'write');
await ask({ nodeId: '1:1', count: true });
assert.strictEqual(A.reads, 3);
// reads and selection changes do not
await bridge.request('get_page_context', {}, mcp);
await bridge.request('set_selection', { nodeIds: ['1:2'] }, mcp);
assert.ok(!store.get('kA', '1:1', 'standard').stale, 'reads and selection do not invalidate');
// a window that has just started listening may have missed edits
A.event('docdelta', { ready: true, changes: [], count: 0, overflow: false });
await wait(() => store.get('kA', '1:1', 'standard').stale, 'ready invalidates');
assert.strictEqual(store.get('kA', '1:1', 'standard').staleReason, 'window-ready');
// the count-only event of an old plugin is ignored when the change feed exists (no double invalidation)
await ask({ nodeId: '1:1', count: true });
const reads = A.reads;
A.event('documentchange', { changes: 3, origins: { LOCAL: 3, REMOTE: 0 } });
await new Promise((r) => setTimeout(r, 80));
assert.ok(!store.get('kA', '1:1', 'standard').stale, 'the 500 ms count event does not re-stale a docDelta window');
assert.strictEqual(A.reads, reads);

// detail is part of the key
r = await ask({ nodeId: '1:1', detail: 'lean', count: true });
assert.strictEqual(A.frames.at(-1).params.detail, 'lean');
assert.strictEqual(store.list('kA').length, 2);

// concurrent first questions share one read
const before = A.reads;
await Promise.all([ask({ nodeId: '1:5', count: true }), ask({ nodeId: '1:5', where: { type: 'TEXT' }, count: true })]);
assert.strictEqual(A.reads, before + 1, 'two simultaneous fills are one read');

// status and drop
r = await ask({ status: true });
assert.ok(r.snapshots.length >= 3 && r.budgetMB === 50 && r.estHeapMB > 0 && r.fills >= 3);
r = await ask({ nodeId: '1:5', drop: true });
assert.strictEqual(r.dropped, 1);
r = await ask({ drop: true });
assert.ok(r.dropped >= 2);
assert.strictEqual(store.list('kA').length, 0);

// errors
await assert.rejects(ask({}), /nodeId is required/);
await assert.rejects(ask({ nodeId: '1:1', where: { nope: 1 } }), /unknown where key/);
await assert.rejects(ask({ nodeId: '1:1' }, mkMcp('kOld')), /snapshot_unsupported.*0\.14\.0/);
await assert.rejects(ask({ nodeId: '1:1', count: true }, mkMcp('kOld')), /snapshot_unsupported/);

// closing the only window makes the copy stale; a second window listening keeps it
await ask({ nodeId: '1:1', count: true });
const B = connect('kA', ['nodeBudget', 'serialMutations', 'docDelta']);
await wait(() => bridge.snapshot().plugins.filter((x) => x.hello && x.fileKey === 'kA').length === 2, 'second kA window');
A.ws.close();
await wait(() => bridge.snapshot().plugins.filter((x) => x.fileKey === 'kA').length === 1, 'A closed');
assert.ok(!store.get('kA', '1:1', 'standard').stale, 'another live window was listening all along');
B.ws.close();
await wait(() => bridge.snapshot().plugins.filter((x) => x.fileKey === 'kA').length === 0, 'B closed');
assert.ok(store.get('kA', '1:1', 'standard').stale && store.get('kA', '1:1', 'standard').staleReason === 'disconnect', 'no window left: edits are unknowable');

OLD.ws.close();
await new Promise((r) => setTimeout(r, 50));
console.log('snapshot.mjs OK');
process.exit(0);
