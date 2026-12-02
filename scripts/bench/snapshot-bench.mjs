// Bridge-side cost of the snapshot cache, no Figma needed: builds a synthetic frame shaped like a
// `standard`-detail read, then times the build, the queries and the memory it holds.
// Usage: node --expose-gc scripts/bench/snapshot-bench.mjs [nodes=17000]
import { performance } from 'node:perf_hooks';
const { buildSnap, runQuery, HEAP_FACTOR } = await import(new URL('../../src/bridge/dist/snapshot.js', import.meta.url));
const N = Number(process.argv[2]) || 17000;
const fams = ['Inter', 'Roboto', 'SF Pro', 'Georgia'];
const hex = (i) => '#' + ((i * 2654435761) >>> 8 & 0xffffff).toString(16).padStart(6, '0');
function node(i, type) {
  const o = { id: `${i >> 8}:${i & 255}`, name: `${type === 'TEXT' ? 'Label' : 'Layer'} ${i}`, type, visible: true, locked: false, x: i % 400, y: (i * 7) % 900, width: 20 + (i % 300), height: 10 + (i % 80), rotation: 0, opacity: 1, blendMode: 'PASS_THROUGH', clipsContent: false, isMask: false,
    fills: [{ type: 'SOLID', visible: true, opacity: 1, blendMode: 'NORMAL', hex: hex(i) }], strokes: [], strokeWeight: 1, strokeAlign: 'INSIDE', cornerRadius: i % 12, layoutMode: i % 3 ? 'NONE' : 'VERTICAL', paddingTop: 8, paddingRight: 8, paddingBottom: 8, paddingLeft: 8, itemSpacing: 4,
    primaryAxisSizingMode: 'AUTO', counterAxisSizingMode: 'AUTO', layoutAlign: 'INHERIT', layoutGrow: 0, layoutSizingHorizontal: 'FIXED', layoutSizingVertical: 'FIXED', fillStyleId: i % 5 ? '' : 'S:abc,1', strokeStyleId: '', effectStyleId: '', textStyleId: type === 'TEXT' && i % 4 ? 'S:def,2' : '' };
  if (type === 'TEXT') Object.assign(o, { characters: 'Sample text ' + i, fontSize: 9 + (i % 20), fontFamily: fams[i % 4], fontWeight: 'Regular', fontName: { family: fams[i % 4], style: 'Regular' }, textAlignHorizontal: 'LEFT', textAutoResize: 'WIDTH_AND_HEIGHT', lineHeight: { unit: 'AUTO' }, letterSpacing: { unit: 'PERCENT', value: 0 } });
  if (type === 'INSTANCE') Object.assign(o, { componentId: `C:${i % 40}`, componentName: `Button/${i % 40}`, variantProperties: { State: 'Default' } });
  return o;
}
const root = { ...node(0, 'FRAME'), children: [] };
let made = 1;
const frames = [root];
while (made < N) {
  const parent = frames[Math.floor(Math.random() * frames.length)];
  const t = ['TEXT', 'TEXT', 'RECTANGLE', 'FRAME', 'INSTANCE'][made % 5];
  const n = node(made++, t);
  if (t === 'FRAME') { n.children = []; frames.push(n); }
  parent.children.push(n);
}
const json = JSON.stringify(root);
const settle = async () => { globalThis.gc?.(); await new Promise((r) => setTimeout(r, 50)); globalThis.gc?.(); };
frames.length = 0;
await settle();
const h0 = process.memoryUsage().heapUsed;
const wire = JSON.parse(json);   // what arrives from the plugin: the parsed tree is what the cache holds on to
let t = performance.now();
const snap = buildSnap('f', '0:0', 'standard', wire, 1);
const buildMs = performance.now() - t;
await settle();
const heap = process.memoryUsage().heapUsed - h0;
console.log(`${snap.nodes} nodes, ${(json.length / 1048576).toFixed(1)} MB JSON, ${(json.length / snap.nodes).toFixed(0)} B/node`);
console.log(`held heap: ${(heap / 1048576).toFixed(1)} MB = ${(heap / json.length).toFixed(2)} x JSON (estimator uses ${HEAP_FACTOR} x; heap measured only with --expose-gc)`);
console.log(`buildSnap (index + stringify for sizing): ${buildMs.toFixed(0)} ms`);
const q = (label, a) => { const s = performance.now(); let r; for (let i = 0; i < 20; i++) r = runQuery(snap, a); console.log(`${label.padEnd(44)} ${((performance.now() - s) / 20).toFixed(1).padStart(6)} ms  (${r.body.matches ?? r.body.count ?? r.body.groups ?? '-'} hits, ${JSON.stringify(r.body).length} B answer)`); };
q('text under 12px', { where: { type: 'TEXT', fontSize: { max: 11.9 } }, select: ['id', 'path', 'fontSize'], limit: 50 });
q('count TEXT', { where: { type: 'TEXT' }, count: true });
q('group TEXT by fontFamily', { where: { type: 'TEXT' }, groupBy: 'fontFamily' });
q('unstyled fills with path', { where: { hasStyle: false }, select: ['id', 'path', 'fill'], limit: 50 });
q('name glob "label 1*"', { where: { name: 'label 1*' }, limit: 50 });
q('instances grouped by component', { where: { type: 'INSTANCE' }, groupBy: 'componentName' });
q('fontSize stats', { where: { type: 'TEXT' }, stat: 'fontSize' });
