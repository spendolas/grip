// No call walks the whole file in one go: the plugin's scanner and the per-tool limits, run from the
// built figma-plugin/code.js in node:vm against a small fake `figma` with a controllable clock.
// What this cannot show: real Figma timings, or that a real big file stays responsive.
import assert from 'node:assert';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const code = readFileSync(new URL('../../../figma-plugin/code.js', import.meta.url), 'utf8');

let clock = 0;
let perNode = 0;   // fake ms each layer costs when its name is read
const byId = new Map();
function node(type, id, name, children) {
  const n = { id, type, ...(children ? { children } : {}), description: '', key: `k${id}`, remote: false, documentationLinks: [], componentPropertyDefinitions: {} };
  Object.defineProperty(n, 'name', { get() { clock += perNode; return name; } });
  for (const c of children ?? []) c.parent = n;
  if (children) {
    const all = () => { const out = []; const go = (x) => { for (const c of x.children ?? []) { out.push(c); go(c); } }; go(n); return out; };
    n.findAllWithCriteria = ({ types }) => all().filter((c) => types.includes(c.type));
    n.findAll = () => all();
  }
  if (type === 'PAGE') { n.loadAsync = async () => {}; n.selection = []; }
  byId.set(id, n);
  return n;
}
const layers = (prefix, count) => Array.from({ length: count }, (_, i) => node('RECTANGLE', `${prefix}:${i}`, `r${i}`));
const pageA = node('PAGE', '0:1', 'A', [node('COMPONENT', '1:1', 'Button', []), ...layers('a', 1000)]);
const pageB = node('PAGE', '0:2', 'B', [node('COMPONENT_SET', '2:1', 'Chip', []), ...layers('b', 1000)]);
const root = node('DOCUMENT', '0:0', 'Doc', [pageA, pageB]);

const figma = {
  root, currentPage: pageA, mixed: Symbol('mixed'), fileKey: 'k', editorType: 'figma',
  ui: { postMessage() {}, onmessage: null }, showUI() {}, on() {}, loadAllPagesAsync: async () => {},
  getNodeByIdAsync: async (id) => byId.get(id) ?? null,
  getStyleByIdAsync: async () => null,
  getLocalPaintStylesAsync: async () => [], getLocalTextStylesAsync: async () => [], getLocalEffectStylesAsync: async () => [], getLocalGridStylesAsync: async () => [],
  variables: { getLocalVariableCollectionsAsync: async () => [], getLocalVariablesAsync: async () => [] },
  clientStorage: { getAsync: async () => undefined, setAsync: async () => {} },
};
const ctx = vm.createContext({ figma, __html__: '', console: { log() {}, warn() {}, error() {} }, setTimeout, clearTimeout, Date: class extends Date { static now() { return clock; } } });
vm.runInContext(code, ctx);
const call = async (method, params = {}) => JSON.parse(JSON.stringify(await ctx.handle(method, params)));

// scanner: stops on budget, resumes with no gap and no duplicate, always progresses
{
  perNode = 0;
  const seen = [];
  let cur = { page: 0, node: 0 }, rounds = 0;
  for (;;) {
    const limit = { over: () => true };   // out of time at every check
    const r = await ctx.scanRoots([pageA, pageB], (n) => { seen.push(n.id); }, { limit, yieldNow: async () => {}, ...cur });
    rounds++;
    assert.ok(rounds < 50, 'makes progress');
    if (r.done) break;
    cur = { page: r.page, node: r.node };
  }
  assert.strictEqual(seen.length, 2002);
  assert.strictEqual(new Set(seen).size, 2002, 'no duplicates');
  assert.ok(rounds > 5, 'stopped many times');
}

// get_components: current page by default, the file only when asked, partial with a cursor
{
  perNode = 0;
  let r = await call('get_components');
  assert.deepStrictEqual(r.components.map((c) => c.name), ['Button']);
  assert.strictEqual(r.sets.length, 0);
  assert.match(r.note, /Current page only/);
  assert.ok(!('componentPropertyDefinitions' in r.components[0]));
  r = await call('get_components', { allPages: true });
  assert.deepStrictEqual([r.components.length, r.sets.length], [1, 1]);
  r = await call('get_components', { allPages: true, maxResults: 1 });
  assert.strictEqual(r.partial, true);
  const next = await call('get_components', { allPages: true, pageCursor: r.nextPageCursor, nodeCursor: r.nextNodeCursor });
  assert.strictEqual(next.sets.length, 1);
}

// several pages by name, and the thread is released after a slow page
{
  perNode = 0;
  let r = await call('get_components', { pages: ['b', 'A'] });
  assert.deepStrictEqual([r.components.length, r.sets.length], [1, 1]);
  assert.ok(!r.note);
  await assert.rejects(ctx.handle('get_components', { pages: ['Nope'] }), /Page not found: "Nope".*"A", "B"/s);
  r = await call('search_nodes', { pages: ['B'], type: 'COMPONENT_SET' });
  assert.strictEqual(r.total, 1);
  let released = false;
  const limit = { over: () => false };
  const order = [];
  setTimeout(() => { released = true; }, 0);
  await ctx.scanRoots([pageA, pageB], (n) => { if (n.id === 'a:0') clock += 500; if (n.id === 'b:0') order.push(released); }, { limit, yieldNow: async () => {} });
  assert.deepStrictEqual(order, [true], 'a macrotask ran between the two pages');
}

// search_nodes: an untyped search is budgeted (it used to walk without stopping)
{
  perNode = 100;
  const r = await call('search_nodes', { name: 'r', allPages: true, timeBudgetMs: 55000 });
  assert.strictEqual(r.partial, true);
  assert.ok(r.total < 2000 && r.total > 0, `stopped early (${r.total})`);
  assert.ok(r.total <= 256, 'the 8s cap applies, not the 55s asked');
  assert.match(r.hint, /pageCursor=0 nodeCursor=/);
  perNode = 0;
  const all = await call('search_nodes', { name: 'r', allPages: true, maxResults: 5000 });
  assert.strictEqual(all.total, 2000);
  assert.strictEqual(all.pages.complete, true);
}

// the document is not a scope; native whole-file searches need the flag
{
  for (const [m, p] of [['search_nodes', { scope: '0:0' }], ['find_with_criteria', { scope: '0:0', types: ['FRAME'] }], ['get_text_content', { nodeId: '0:0' }], ['get_components', { scope: '0:0' }], ['get_audit', { scope: '0:0' }]]) {
    await assert.rejects(ctx.handle(m, p), /whole_file_scan_refused/, m);
  }
  await assert.rejects(ctx.handle('get_instances', { componentId: '1:1' }), /whole_file_scan_refused.*wholeFile:true/s);
  await assert.rejects(ctx.handle('get_style_consumers', { styleId: 'S' }), /whole_file_scan_refused/);
}

// get_audit stops on time and names what is unfinished
{
  perNode = 0;
  const realType = pageA.children[5];
  Object.defineProperty(realType, 'boundVariables', { get() { clock += 60_000; return undefined; } });
  const r = await call('get_audit', { allPages: true });
  assert.strictEqual(r.truncated, true);
  assert.deepStrictEqual(r.unfinished.map((p) => p.name), ['A', 'B']);
}

console.log('scan-limits.mjs: OK');

// run_script: whole-file spellings are rejected, page-at-a-time ones run
{
  for (const bad of ['await figma.loadAllPagesAsync()', 'figma.root.findAllWithCriteria({types:["TEXT"]})', 'for (const p of figma.root.children) p.findAll(n => true)']) {
    assert.match(ctx.inspectScript(bad) ?? '', /whole file|EVERY node/, bad);
  }
  assert.strictEqual(ctx.inspectScript('figma.root.children.map(p => p.name)'), null);
  assert.strictEqual(ctx.inspectScript('const p = figma.root.children[1]; await p.loadAsync(); p.findAllWithCriteria({types:["TEXT"]})'), null);
  const { heavyOps } = await import('../dist/script-hints.js');
  assert.deepStrictEqual(heavyOps('const c = page.clone()'), ['.clone()']);
  assert.deepStrictEqual(heavyOps('return 1'), []);
}

// replace_text allPages stops only between pages, so resuming never edits a page twice
{
  perNode = 0;
  const texts = [pageA, pageB].map((pg, i) => {
    const t = node('TEXT', `t:${i}`, 't');
    let chars = 'a';
    Object.defineProperty(t, 'characters', { get: () => chars, set: (v) => { chars = v; clock += 60_000; } });
    t.getRangeAllFontNames = () => [];
    pg.children.push(t); t.parent = pg;
    return t;
  });
  const first = await call('replace_text', { find: 'a', replace: 'aa', allPages: true });
  assert.deepStrictEqual([first.changed, first.partial, first.nextPageCursor], [1, true, 1]);
  const second = await call('replace_text', { find: 'a', replace: 'aa', allPages: true, pageCursor: first.nextPageCursor });
  assert.strictEqual(second.changed, 1);
  assert.ok(!second.partial);
  assert.deepStrictEqual(texts.map((t) => t.characters), ['aa', 'aa']);
}

console.log('scan-limits.mjs: OK (scripts, replace_text)');
