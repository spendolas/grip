#!/usr/bin/env node
// Live benchmark for Grip against a RUNNING daemon + a real Figma file.
//   node scripts/bench/live-bench.mjs --file "Plugin Dev" --out result.json [--only rtt,read,write]
// Reads are free; the write cases create ONE scratch frame ("__grip_bench__") on
// the current page and delete it at the end. Point it at a scratch/dev file only.
// Read targets (--read-node, --big-node) default to node ids of the author's dev file;
// pass your own for another file.
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const sdkRoot = join(here, '../../src/bridge/node_modules/@modelcontextprotocol/sdk');
const args = Object.fromEntries(process.argv.slice(2).reduce((a, v, i, all) => (v.startsWith('--') ? [...a, [v.slice(2), all[i + 1] && !all[i + 1].startsWith('--') ? all[i + 1] : true]] : a), []));
const FILE = args.file || 'Plugin Dev';
const ONLY = args.only ? String(args.only).split(',') : null;
const MID = args['read-node'] || '526:17160';   // ~380 nodes
const BIG = args['big-node'] || '173:292';      // ~17k nodes (only read with a lean `properties`)
const URL_ = args.url || 'http://127.0.0.1:7778/mcp';

import { setMaxListeners } from 'node:events';
setMaxListeners(0);
const { Client } = await import(join(sdkRoot, 'dist/esm/client/index.js'));
const { StreamableHTTPClientTransport } = await import(join(sdkRoot, 'dist/esm/client/streamableHttp.js'));
// The daemon meters each MCP session with a token bucket (cap 100, refill 30/s), so the
// bench opens a fresh session per section and every 80 calls: it measures Grip, not the limiter.
let c = null; let used = 0;
async function fresh() {
  if (c) { try { await c.close(); } catch {} }
  c = new Client({ name: 'grip-bench', version: '1' }, { capabilities: {} });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${URL_}?file=${encodeURIComponent(FILE)}&tools=all`)));
  used = 0;
}
await fresh();

const now = () => performance.now();
async function call(name, a = {}) {
  if (++used > 80) await fresh();
  const t = now();
  const r = await c.callTool({ name, arguments: a });
  const txt = (r.content || []).map((x) => x.text || '').join('');
  return { ms: now() - t, bytes: txt.length, err: !!r.isError, txt };
}
const pct = (arr, p) => { const s = [...arr].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(s.length * p))]; };
const stat = (arr) => ({ n: arr.length, p50: +pct(arr, 0.5).toFixed(1), p95: +pct(arr, 0.95).toFixed(1), max: +Math.max(...arr).toFixed(1), mean: +(arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(1) });
const out = { file: FILE, at: new Date().toISOString(), cases: {} };
const want = (k) => !ONLY || ONLY.includes(k);
const rec = (k, v) => { out.cases[k] = v; console.log(k, JSON.stringify(v)); };
const parse = (r) => { try { return JSON.parse(r.txt); } catch { return null; } };

// 1. transport round trip (daemon + WS + plugin dispatch, no Figma work)
if (want('rtt')) {
  await fresh();
  await call('get_page_context');
  const seq = []; for (let i = 0; i < 100; i++) seq.push((await call('get_page_context')).ms);
  rec('rtt.sequential', stat(seq));
  await fresh(); const t = now(); await Promise.all(Array.from({ length: 64 }, () => call('get_page_context')));
  rec('rtt.parallel64.totalMs', +(now() - t).toFixed(1));
}

// 2. payload transfer (plugin -> iframe -> WS -> daemon -> HTTP -> client)
if (want('payload')) {
  await fresh();
  for (const kb of [10, 100, 1000, 4000]) {
    const ms = []; let bytes = 0; let e;
    for (let i = 0; i < 3; i++) { const r = await call('run_script', { code: `return 'x'.repeat(${kb * 1024});`, timeoutMs: 60000 }); ms.push(r.ms); bytes = r.bytes; if (r.err || r.bytes < 1000) e = r.txt.slice(0, 120); }
    rec(`payload.${kb}KB`, { ...stat(ms), bytes, err: e });
  }
}

// 2b. a result that is a nested object graph (what real reads return), not one flat string
if (want('payload')) {
  await fresh();
  const mk = (n) => `const a=[];for(let i=0;i<${n};i++)a.push({id:'1:'+i,name:'Layer '+i,type:'FRAME',x:i,y:i*2,width:100,height:50,visible:true,fills:[{type:'SOLID',color:{r:1,g:0.5,b:0.2},opacity:1}],children:[]});`;
  for (const n of [2000, 8000]) {
    const ms = []; let bytes = 0;
    for (let i = 0; i < 5; i++) { const r = await call('run_script', { code: mk(n) + 'return a;', timeoutMs: 60000 }); ms.push(r.ms); bytes = r.bytes; }
    rec(`payload.objects.${n}`, { ...stat(ms), bytes });
  }
}

// 3. reads
if (want('read')) {
  await fresh();
  for (const [label, a] of [
    ['get_node.default', { nodeId: MID }],
    ['get_node.lean(name,type)', { nodeId: MID, properties: ['name', 'type'] }],
    ['get_node.depth2', { nodeId: MID, depth: 2 }],
  ]) {
    const ms = []; let r; for (let i = 0; i < 5; i++) { r = await call('get_node', a); ms.push(r.ms); }
    rec(label, { ...stat(ms), bytes: r.bytes, err: r.err ? r.txt.slice(0, 80) : undefined });
  }
  for (const lvl of ['lean', 'standard', 'full']) {
    const ms = []; let r; for (let i = 0; i < 5; i++) { r = await call('get_node', { nodeId: MID, detail: lvl, maxNodes: 0, depth: -1 }); ms.push(r.ms); }
    rec(`get_node.detail.${lvl}`, { ...stat(ms), bytes: r.bytes, err: r.err ? r.txt.slice(0, 80) : undefined });
  }
  { const ms = []; let r; for (let i = 0; i < 3; i++) { r = await call('search_nodes', { allPages: true, type: 'TEXT', textContains: 'zzzqq' }); ms.push(r.ms); }
    const j = parse(r) || {}; rec('search_nodes.allPages', { ...stat(ms), complete: j.pages && j.pages.complete, pages: j.pages && j.pages.total }); }
  const bigMs = []; let br; for (let i = 0; i < 2; i++) { br = await call('get_node', { nodeId: BIG, properties: ['name', 'type'], depth: -1, maxNodes: 0 }); bigMs.push(br.ms); }
  rec('get_node.big.lean', { ...stat(bigMs), bytes: br.bytes, err: br.err ? br.txt.slice(0, 80) : undefined });
  const ids = (parse(await call('find_with_criteria', { scope: MID, types: ['TEXT'], maxResults: 20 })) || {}).results || [];
  const idList = (Array.isArray(ids) ? ids : []).map((x) => x.id || x).slice(0, 20);
  if (idList.length > 3) {
    const sq = now(); for (const id of idList) await call('get_node', { nodeId: id, depth: 1 });
    rec('get_node.x20.sequential', { n: idList.length, ms: +(now() - sq).toFixed(1) });
    const ba = await call('get_nodes', { nodeIds: idList, depth: 1 });
    rec('get_nodes.x20.batch', { n: idList.length, ms: +ba.ms.toFixed(1) });
  }
  const f = []; for (let i = 0; i < 3; i++) f.push((await call('find_with_criteria', { scope: MID, types: ['TEXT'] })).ms);
  rec('find_with_criteria.TEXT', stat(f));
  const s = []; let sr; for (let i = 0; i < 3; i++) { sr = await call('search_nodes', { scope: MID, type: 'TEXT' }); s.push(sr.ms); }
  rec('search_nodes.TEXT', { ...stat(s), bytes: sr.bytes, err: sr.err ? sr.txt.slice(0, 80) : undefined });
  const a = []; let ar; for (let i = 0; i < 3; i++) { ar = await call('get_audit', { scope: MID }); a.push(ar.ms); }
  rec('get_audit.scope', { ...stat(a), scanned: (parse(ar) || {}).scanned, err: ar.err ? ar.txt.slice(0, 80) : undefined });
}

// 4. export
if (want('export')) {
  await fresh();
  const dir = join(tmpdir(), 'grip-bench-' + process.pid);
  (await import('node:fs')).mkdirSync(dir, { recursive: true });
  for (const [label, a] of [
    ['export.png@0.5', { format: 'PNG', scale: 0.5 }], ['export.png@1', { format: 'PNG', scale: 1 }],
    ['export.png@2', { format: 'PNG', scale: 2 }], ['export.svg', { format: 'SVG' }],
  ]) {
    const ms = []; let r;
    for (let i = 0; i < 3; i++) { r = await call('export_node', { nodeId: MID, ...a, ...(a.format === 'SVG' ? {} : { path: join(dir, `b${i}.png`), overwrite: true }) }); ms.push(r.ms); }
    rec(label, { ...stat(ms), bytes: r.bytes, err: r.err ? r.txt.slice(0, 80) : undefined });
  }
  (await import('node:fs')).rmSync(dir, { recursive: true, force: true });
}

// 4b. snapshot cache (0.14.0+): one fill, then questions from memory; compare with re-reading each time
if (want('snapshot')) {
  for (const [label, nodeId] of [['mid', MID], ['big', BIG]]) {
    await fresh();
    await call('snapshot', { nodeId, drop: true });
    const fill = await call('snapshot', { nodeId });
    const f = parse(fill);
    if (fill.err || !f) { rec(`snapshot.${label}.fill`, { err: fill.txt.slice(0, 160) }); continue; }
    rec(`snapshot.${label}.fill`, { ms: +fill.ms.toFixed(1), nodes: f.snapshot.nodes, readMs: f.snapshot.readMs, cutSubtrees: f.snapshot.cutSubtrees ?? 0, bytes: fill.bytes });
    const qs = [
      { where: { type: 'TEXT', fontSize: { max: 11.9 } }, select: ['id', 'path', 'fontSize'], limit: 50 },
      { where: { type: 'TEXT' }, groupBy: 'fontFamily' },
      { where: { hasStyle: false, type: ['FRAME', 'RECTANGLE'] }, select: ['id', 'path', 'fill'], limit: 50 },
      { where: { type: 'INSTANCE' }, groupBy: 'componentName' },
      { where: { type: 'TEXT' }, stat: 'fontSize' },
    ];
    const ms = []; let bytes = 0;
    for (let rep = 0; rep < 6; rep++) for (const q of qs) { const r = await call('snapshot', { nodeId, ...q }); ms.push(r.ms); bytes += r.bytes; if (r.err) console.error('snapshot query error', r.txt.slice(0, 200)); }
    rec(`snapshot.${label}.query.x${ms.length}`, { ...stat(ms), avgBytes: Math.round(bytes / ms.length) });
    // what the agent pays today to ask one question: read the frame again (standard detail), or search_nodes
    const reread = []; for (let i = 0; i < 4; i++) reread.push((await call('get_node', { nodeId, detail: 'standard' })).ms);
    rec(`snapshot.${label}.baseline.get_node_standard`, stat(reread));
    const srch = []; for (let i = 0; i < 4; i++) srch.push((await call('search_nodes', { scope: nodeId, type: 'TEXT' })).ms);
    rec(`snapshot.${label}.baseline.search_nodes_TEXT`, stat(srch));
    // change the file (a scratch frame created and deleted outside the snapshot), then ask again: stale -> one refill
    const scratch = parse(await call('create_node', { type: 'FRAME', name: '__grip_snap_bench__', width: 10, height: 10, x: -99999, y: -99999 }));
    const sid = scratch && (scratch.id || (scratch.node && scratch.node.id));
    if (sid) await call('delete_node', { nodeId: sid });
    const stale = parse(await call('snapshot', { nodeId, allowStale: true, count: true }));
    const again = await call('snapshot', { nodeId, where: { type: 'TEXT' }, count: true });
    const ag = parse(again);
    rec(`snapshot.${label}.afterEdit`, { staleReported: !!(stale && stale.snapshot && stale.snapshot.stale), refreshed: !!(ag && ag.snapshot && ag.snapshot.refreshed), ms: +again.ms.toFixed(1) });
    const hit = await call('snapshot', { nodeId, where: { type: 'TEXT' }, count: true });
    rec(`snapshot.${label}.afterRefill.query`, { ms: +hit.ms.toFixed(1) });
    await call('snapshot', { nodeId, drop: true });
  }
  const st = parse(await call('grip_health'));
  rec('snapshot.health', st && st.snapshotCache);
}

// 5. writes (scratch frame, deleted at the end)
if (want('write')) {
  await fresh();
  const root = parse(await call('create_node', { type: 'FRAME', name: '__grip_bench__', width: 2000, height: 2000, x: -99999, y: -99999 }));
  const rid = root && (root.id || (root.node && root.node.id));
  if (!rid) { console.error('could not create scratch frame', JSON.stringify(root)); }
  else try {
    const N = 40;
    let t = now(); const ids = [];
    for (let i = 0; i < N; i++) { const r = parse(await call('create_node', { type: 'RECTANGLE', parentId: rid, x: i * 12, y: 0, width: 10, height: 10 })); ids.push(r.id || (r.node && r.node.id)); }
    rec('write.create_node.x40.sequential', { ms: +(now() - t).toFixed(1), perCall: +((now() - t) / N).toFixed(1) });
    t = now(); for (const id of ids) await call('set_node_property', { nodeId: id, property: 'opacity', value: 0.5 });
    rec('write.set_node_property.x40.sequential', { ms: +(now() - t).toFixed(1), perCall: +((now() - t) / N).toFixed(1) });
    t = now(); const r1 = await call('map_nodes', { query: { scope: rid, types: ['RECTANGLE'] }, set: { opacity: 0.25 } });
    rec('write.map_nodes.x40', { ms: +(now() - t).toFixed(1), err: r1.err ? r1.txt.slice(0, 80) : undefined });
    t = now(); const r2 = await call('create_tree', { parentId: rid, spec: { type: 'FRAME', props: { name: 'tree', width: 600, height: 20 }, children: Array.from({ length: N }, (_, i) => ({ type: 'RECTANGLE', props: { x: i * 12, y: 0, width: 10, height: 10 } })) } });
    rec('write.create_tree.x40', { ms: +(now() - t).toFixed(1), err: r2.err ? r2.txt.slice(0, 80) : undefined });
    t = now(); const r3 = await call('run_script', { code: `const p=await figma.getNodeByIdAsync('${rid}');for(let i=0;i<${N};i++){const r=figma.createRectangle();r.resize(10,10);r.x=i*12;p.appendChild(r);}return 1;`, timeoutMs: 30000 });
    rec('write.run_script.create.x40', { ms: +(now() - t).toFixed(1), err: r3.err ? r3.txt.slice(0, 80) : undefined });
    t = now(); for (let i = 0; i < 20; i++) await call('run_script', { code: 'return 1;' });
    rec('run_script.noop.x20', { perCall: +((now() - t) / 20).toFixed(1) });
  } finally { await call('delete_node', { nodeId: rid }); }
}
if (args.out) writeFileSync(args.out, JSON.stringify(out, null, 2));
await c.close();
