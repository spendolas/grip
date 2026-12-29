// Bridge-side snapshot cache: read a subtree from Figma ONCE, keep it in the bridge's memory, and
// answer many questions about it without touching Figma's single plugin thread. Design note:
// docs/perf/design-snapshot-cache-and-delta-reads.md. This file is the store, the query engine and
// the `snapshot` tool body; ws-server.ts feeds it change events, mcp-server.ts calls it.
//
// Correctness rule (conservative first version): ANY change to a file marks every snapshot of that
// file stale. A stale snapshot is re-read in full before it answers (unless the caller says
// allowStale). Changes come from three places: the plugin's 'docdelta' change feed (ids, 50 ms), a
// change call that settled or timed out through this bridge, and a window closing (edits made while
// nobody listened are unknowable). Every answer says how old the copy is and whether it is stale.

import { callContext } from './ws-server.js';
import type { PluginBridge } from './ws-server.js';
import type { McpSession } from './types.js';

export type Detail = 'lean' | 'standard';

// Memory budget. `bytes` below is an ESTIMATE of the heap a saved tree holds (JSON length x HEAP_FACTOR).
// Measured with scripts/bench/snapshot-bench.mjs on a synthetic 17k-node standard-detail frame: a parsed
// tree plus the query index holds 0.9 x its JSON size; 1.5 leaves room for less repetitive real files.
// GRIP_SNAPSHOT_MB sets the budget (default 256; 0 turns the cache off).
export const HEAP_FACTOR = Number(process.env.GRIP_SNAPSHOT_HEAP_FACTOR) > 0 ? Number(process.env.GRIP_SNAPSHOT_HEAP_FACTOR) : 1.5;
export function snapshotBudgetBytes(): number {
  const mb = Number(process.env.GRIP_SNAPSHOT_MB);
  return (mb >= 0 && Number.isFinite(mb) && process.env.GRIP_SNAPSHOT_MB !== undefined ? mb : 256) * 1024 * 1024;
}
const IDLE_DROP_MS = Number(process.env.GRIP_SNAPSHOT_IDLE_MS) > 0 ? Number(process.env.GRIP_SNAPSHOT_IDLE_MS) : 30 * 60_000;
const CHANGED_IDS_MAX = 2000;
// A fill is one plugin read whose result stays in the bridge. Below the 8MB response backstop.
export const FILL_CAP_BYTES = Math.min(7 * 1024 * 1024, Number(process.env.GRIP_RESPONSE_CAP_BYTES ?? 8 * 1024 * 1024) - 512 * 1024);
const FILL_MAX_NODES = 60_000;
// What one answer may cost the agent's context.
const ANSWER_MAX_BYTES = 100 * 1024;
const QUERY_BUDGET_MS = 1500;

interface Flat { n: any; parent: number; depth: number }

export interface Snap {
  fileId: string;
  nodeId: string;
  detail: Detail;
  tree: any;
  flat: Flat[];
  nodes: number;
  cutSubtrees: number;
  fields: Set<string>;
  jsonBytes: number;
  bytes: number;               // estimated heap bytes (see HEAP_FACTOR)
  asOf: number;
  readMs: number;
  stale: boolean;
  staleReason?: string;
  staleSince?: number;
  changedIds: Set<string>;
  changedCount: number;
  changedOverflow: boolean;
  lastUsed: number;
  tick: number;                // LRU order (monotonic, immune to equal timestamps)
  hits: number;
}

export interface TouchInfo { cause: string; ids?: string[]; count?: number; overflow?: boolean }

const keyOf = (fileId: string, nodeId: string, detail: Detail) => `${fileId}\u0000${nodeId}\u0000${detail}`;

export class SnapshotStore {
  private entries = new Map<string, Snap>();
  private gens = new Map<string, number>();
  private total = 0;
  private clock = 0;
  stats = { fills: 0, hits: 0, refills: 0, evictions: 0, invalidations: 0, tooLarge: 0 };
  constructor(public budgetBytes: number = snapshotBudgetBytes()) {}

  gen(fileId: string): number { return this.gens.get(fileId) ?? 0; }

  touch(fileId: string, info: TouchInfo): void {
    this.gens.set(fileId, this.gen(fileId) + 1);
    if (this.gens.size > 500) { const first = this.gens.keys().next().value; if (first !== undefined && first !== fileId) this.gens.delete(first); }
    for (const e of this.entries.values()) {
      if (e.fileId !== fileId) continue;
      if (!e.stale) { e.stale = true; e.staleSince = Date.now(); e.staleReason = info.cause; this.stats.invalidations++; }
      if (info.overflow) e.changedOverflow = true;
      for (const id of info.ids ?? []) {
        if (e.changedIds.size >= CHANGED_IDS_MAX) { e.changedOverflow = true; break; }
        e.changedIds.add(id);
      }
      e.changedCount += info.count ?? info.ids?.length ?? 1;
    }
  }

  get(fileId: string, nodeId: string, detail: Detail): Snap | undefined {
    const e = this.entries.get(keyOf(fileId, nodeId, detail));
    if (e) { e.lastUsed = Date.now(); e.tick = ++this.clock; e.hits++; }
    return e;
  }

  // Returns false when the snapshot alone is too big for the budget (it is then not kept).
  put(s: Snap, startGen: number): boolean {
    const k = keyOf(s.fileId, s.nodeId, s.detail);
    const old = this.entries.get(k);
    if (old) { this.total -= old.bytes; this.entries.delete(k); }
    this.sweepIdle();
    if (s.bytes > this.budgetBytes / 2) { this.stats.tooLarge++; return false; }
    // Something changed in the file while this read was running: keep the copy (allowStale can use it) but mark it.
    if (this.gen(s.fileId) !== startGen) { s.stale = true; s.staleSince = Date.now(); s.staleReason = 'changed during read'; }
    while (this.total + s.bytes > this.budgetBytes && this.entries.size) this.evictOldest();
    s.tick = ++this.clock;
    this.entries.set(k, s);
    this.total += s.bytes;
    return true;
  }

  private evictOldest(): void {
    let oldest: Snap | undefined;
    for (const e of this.entries.values()) if (!oldest || e.tick < oldest.tick) oldest = e;
    if (!oldest) return;
    this.entries.delete(keyOf(oldest.fileId, oldest.nodeId, oldest.detail));
    this.total -= oldest.bytes;
    this.stats.evictions++;
  }

  private sweepIdle(): void {
    const now = Date.now();
    for (const [k, e] of this.entries) {
      if (now - e.lastUsed > IDLE_DROP_MS) { this.entries.delete(k); this.total -= e.bytes; }
    }
  }

  drop(fileId: string, nodeId?: string): number {
    let n = 0;
    for (const [k, e] of this.entries) {
      if (e.fileId !== fileId || (nodeId && e.nodeId !== nodeId)) continue;
      this.entries.delete(k); this.total -= e.bytes; n++;
    }
    return n;
  }

  list(fileId?: string): Array<Record<string, unknown>> {
    const now = Date.now();
    return [...this.entries.values()].filter((e) => !fileId || e.fileId === fileId).map((e) => ({
      nodeId: e.nodeId, detail: e.detail, nodes: e.nodes, ageMs: now - e.asOf, stale: e.stale,
      ...(e.stale ? { staleReason: e.staleReason, changed: e.changedCount } : {}),
      estHeapMB: Math.round((e.bytes / 1048576) * 1000) / 1000, hits: e.hits,
    }));
  }

  summary(): Record<string, unknown> {
    return {
      snapshots: this.entries.size,
      estHeapMB: Math.round((this.total / 1048576) * 1000) / 1000,
      budgetMB: Math.round(this.budgetBytes / 1048576),
      ...this.stats,
    };
  }
}

// ---------- building a snapshot from a plugin read ----------

export function buildSnap(fileId: string, nodeId: string, detail: Detail, tree: any, readMs: number): Snap {
  const flat: Flat[] = [];
  const fields = new Set<string>();
  let cut = 0;
  // Iterative walk: a deep tree must not overflow the stack.
  const stack: Array<{ n: any; parent: number; depth: number }> = [{ n: tree, parent: -1, depth: 0 }];
  while (stack.length) {
    const it = stack.pop()!;
    const idx = flat.length;
    flat.push({ n: it.n, parent: it.parent, depth: it.depth });
    for (const k of Object.keys(it.n)) fields.add(k);
    if (it.n.truncated === true) cut++;
    const ch = it.n.children;
    if (Array.isArray(ch)) for (let i = ch.length - 1; i >= 0; i--) if (ch[i] && typeof ch[i] === 'object') stack.push({ n: ch[i], parent: idx, depth: it.depth + 1 });
  }
  const jsonBytes = JSON.stringify(tree).length;
  return {
    fileId, nodeId, detail, tree, flat, nodes: flat.length, cutSubtrees: cut, fields, jsonBytes,
    bytes: Math.round(jsonBytes * HEAP_FACTOR), asOf: Date.now(), readMs, stale: false,
    changedIds: new Set(), changedCount: 0, changedOverflow: false, lastUsed: Date.now(), tick: 0, hits: 0,
  };
}

// ---------- query engine (data only, no code) ----------

const WHERE_KEYS = ['type', 'name', 'text', 'fill', 'fontSize', 'fontFamily', 'fontWeight', 'width', 'height', 'layoutMode', 'hasStyle', 'visible', 'shown', 'within', 'component', 'depth', 'eq'] as const;

export interface QueryArgs {
  where?: Record<string, unknown>;
  select?: string[];
  groupBy?: string;
  stat?: string;
  count?: boolean;
  sort?: { by: string; desc?: boolean };
  limit?: number;
}

export const hasQuery = (a: QueryArgs): boolean => !!(a.where || a.select || a.groupBy || a.stat || a.count || a.sort || a.limit);

// `*` is a wildcard, no other pattern syntax: no regular expressions run on the daemon's event loop.
function globMatch(pattern: string, value: string): boolean {
  const p = pattern.toLowerCase();
  const v = value.toLowerCase();
  if (!p.includes('*')) return v.includes(p);
  const parts = p.split('*');
  let pos = 0;
  if (parts[0] && !v.startsWith(parts[0])) return false;
  pos = parts[0].length;
  for (let i = 1; i < parts.length - 1; i++) {
    if (!parts[i]) continue;
    const at = v.indexOf(parts[i], pos);
    if (at < 0) return false;
    pos = at + parts[i].length;
  }
  const last = parts[parts.length - 1];
  if (parts.length > 1 && last) return v.length - last.length >= pos && v.endsWith(last);
  return true;
}

function inRange(v: unknown, r: unknown): boolean {
  if (typeof v !== 'number') return false;
  if (typeof r === 'number') return v === r;
  if (r && typeof r === 'object') {
    const { min, max } = r as { min?: number; max?: number };
    if (typeof min === 'number' && v < min) return false;
    if (typeof max === 'number' && v > max) return false;
    return true;
  }
  return false;
}

// Every fill that draws something, bottom first: '#rrggbb' for a solid, else the paint type (IMAGE, GRADIENT_LINEAR ...).
function visibleFills(n: any): string[] {
  if (n.fills === 'mixed') return ['mixed'];
  if (!Array.isArray(n.fills)) return [];
  const out: string[] = [];
  for (const f of n.fills) {
    if (!f || f.visible === false || f.opacity === 0 || f.notShown) continue;
    if (Array.isArray(f.stops) && f.stops.length && f.stops.every((s: any) => s?.opacity === 0)) continue;
    out.push(f.type === 'SOLID' && typeof f.hex === 'string' ? f.hex.toLowerCase() : String(f.type));
  }
  return out;
}

// Can this layer be seen: not hidden or fully transparent, by itself or through an ancestor. The plugin's
// `notShown` also knows ancestors above the snapshot; older plugins send only the layer's own flags.
function isShown(flat: Flat[], i: number): boolean {
  for (let k = i; k >= 0; k = flat[k].parent) {
    const n = flat[k].n;
    if (n.notShown || n.visible === false || n.opacity === 0) return false;
  }
  return true;
}

function pathOf(flat: Flat[], i: number): string {
  const names: string[] = [];
  for (let k = i; k >= 0; k = flat[k].parent) names.push(String(flat[k].n.name ?? ''));
  return names.reverse().join(' / ');
}

// Derived fields and the read field each one needs, so asking for them is never reported as "missing".
const DERIVED: Record<string, string | undefined> = { fill: 'fills', text: 'characters', path: undefined, parentId: undefined, depth: undefined, childCount: undefined, shown: undefined };

// Value of a field for a node: top-level serialized fields plus a few derived ones.
function fieldOf(flat: Flat[], i: number, field: string): unknown {
  const n = flat[i].n;
  switch (field) {
    case 'fill': { const f = visibleFills(n); return f.length > 1 ? f : f[0]; }
    case 'shown': return isShown(flat, i);
    case 'path': return pathOf(flat, i);
    case 'parentId': return flat[i].parent >= 0 ? flat[flat[i].parent].n.id : undefined;
    case 'depth': return flat[i].depth;
    case 'childCount': return Array.isArray(n.children) ? n.children.length : (typeof n.childCount === 'number' ? n.childCount : undefined);
    case 'text': return n.characters;
    case 'children': return undefined;
    default: return n[field];
  }
}

const asKey = (v: unknown): string => {
  if (v === undefined || v === null) return '(none)';
  if (typeof v === 'object') { const j = JSON.stringify(v); return j.length > 80 ? j.slice(0, 80) + '…' : j; }
  return String(v);
};
const cell = (v: unknown): unknown => (v !== null && typeof v === 'object' ? JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === 'string' && x.length > 200 ? x.slice(0, 200) + '…' : x))) : (typeof v === 'string' && v.length > 200 ? v.slice(0, 200) + '…' : v));

export class QueryError extends Error {}

function compileWhere(snap: Snap, where: Record<string, unknown>): { test: (i: number) => boolean; needs: string[] } {
  for (const k of Object.keys(where)) {
    if (!(WHERE_KEYS as readonly string[]).includes(k)) {
      throw new QueryError(`snapshot: unknown where key '${k}'. Allowed: ${WHERE_KEYS.join(', ')}. Anything else: use eq:{field:value} or run_script.`);
    }
  }
  const preds: Array<(i: number) => boolean> = [];
  const needs: string[] = [];
  const flat = snap.flat;
  const w = where as Record<string, any>;
  if (w.type !== undefined) { const t = ([] as string[]).concat(w.type).map(String); preds.push((i) => t.includes(flat[i].n.type)); }
  if (w.name !== undefined) { const p = String(w.name); preds.push((i) => globMatch(p, String(flat[i].n.name ?? ''))); }
  if (w.text !== undefined) { const p = String(w.text); needs.push('characters'); preds.push((i) => typeof flat[i].n.characters === 'string' && globMatch(p, flat[i].n.characters)); }
  if (w.fill !== undefined) {
    const want = String(w.fill).toLowerCase();
    needs.push('fills');
    preds.push((i) => visibleFills(flat[i].n).some((f) => { const k = f.toLowerCase(); return k === want || (want === 'gradient' && k.startsWith('gradient_')); }));
  }
  if (w.fontSize !== undefined) { needs.push('fontSize'); preds.push((i) => inRange(flat[i].n.fontSize, w.fontSize)); }
  if (w.fontFamily !== undefined) { const f = String(w.fontFamily).toLowerCase(); needs.push('fontName'); preds.push((i) => String(flat[i].n.fontFamily ?? flat[i].n.fontName?.family ?? '').toLowerCase() === f); }
  if (w.fontWeight !== undefined) { const f = String(w.fontWeight).toLowerCase(); needs.push('fontName'); preds.push((i) => String(flat[i].n.fontWeight ?? flat[i].n.fontName?.style ?? '').toLowerCase() === f); }
  if (w.width !== undefined) { needs.push('width'); preds.push((i) => inRange(flat[i].n.width, w.width)); }
  if (w.height !== undefined) { needs.push('height'); preds.push((i) => inRange(flat[i].n.height, w.height)); }
  if (w.layoutMode !== undefined) { const m = String(w.layoutMode).toUpperCase(); needs.push('layoutMode'); preds.push((i) => flat[i].n.layoutMode === m); }
  if (w.hasStyle !== undefined) {
    const want = !!w.hasStyle;
    needs.push('fillStyleId');
    preds.push((i) => {
      const n = flat[i].n;
      const has = ['fillStyleId', 'strokeStyleId', 'effectStyleId', 'textStyleId'].some((k) => typeof n[k] === 'string' && n[k] !== '');
      return has === want;
    });
  }
  if (w.visible !== undefined) { const v = !!w.visible; preds.push((i) => (flat[i].n.visible !== false) === v); }
  if (w.shown !== undefined) { const v = !!w.shown; preds.push((i) => isShown(flat, i) === v); }
  if (w.component !== undefined) { const p = String(w.component); needs.push('componentName'); preds.push((i) => typeof flat[i].n.componentName === 'string' && globMatch(p, flat[i].n.componentName)); }
  if (w.depth !== undefined) preds.push((i) => inRange(flat[i].depth, w.depth));
  if (w.within !== undefined) {
    const rootIdx = flat.findIndex((f) => f.n.id === w.within);
    if (rootIdx < 0) throw new QueryError(`snapshot: where.within '${String(w.within)}' is not in this snapshot.`);
    preds.push((i) => { for (let k = i; k >= 0; k = flat[k].parent) if (k === rootIdx) return true; return false; });
  }
  if (w.eq !== undefined) {
    if (!w.eq || typeof w.eq !== 'object' || Array.isArray(w.eq)) throw new QueryError('snapshot: where.eq must be an object {field: value}.');
    for (const [f, v] of Object.entries(w.eq as Record<string, unknown>)) {
      const need = f in DERIVED ? DERIVED[f] : f;
      if (need) needs.push(need);
      preds.push((i) => { const x = fieldOf(flat, i, f); return x === v || (typeof x === 'object' && x !== null && JSON.stringify(x) === JSON.stringify(v)); });
    }
  }
  return { test: (i) => preds.every((p) => p(i)), needs };
}

export interface QueryResult { body: Record<string, unknown>; notes: string[] }

export function runQuery(snap: Snap, a: QueryArgs): QueryResult {
  const notes: string[] = [];
  const t0 = Date.now();
  const flat = snap.flat;
  const { test, needs } = compileWhere(snap, a.where ?? {});
  const missing = [...new Set(needs)].filter((f) => !snap.fields.has(f));
  if (missing.length) {
    notes.push(`this ${snap.detail} snapshot has no '${missing.join("', '")}' on any node, so those conditions match nothing${snap.detail === 'lean' ? "; re-run with detail:'standard'" : ' (the nodes may simply not have them)'}.`);
  }
  const hits: number[] = [];
  let timedOut = false;
  for (let i = 0; i < flat.length; i++) {
    if ((i & 255) === 0 && Date.now() - t0 > QUERY_BUDGET_MS) { timedOut = true; break; }
    if (test(i)) hits.push(i);
  }
  if (timedOut) notes.push(`query stopped after ${QUERY_BUDGET_MS}ms, scanned only part of the tree; the results are incomplete.`);
  if (snap.cutSubtrees) notes.push(`${snap.cutSubtrees} subtree(s) in this snapshot were cut by the size cap (truncated:true) and are not searched below their top node; snapshot a smaller nodeId for those.`);

  const limit = Math.min(Math.max(a.limit ?? 100, 1), 1000);

  if (a.count && !a.groupBy && !a.stat) return { body: { count: hits.length }, notes };

  const stats = (idxs: number[], field: string) => {
    let n = 0, sum = 0, min = Infinity, max = -Infinity;
    for (const i of idxs) {
      const v = fieldOf(flat, i, field);
      if (typeof v !== 'number') continue;
      n++; sum += v; if (v < min) min = v; if (v > max) max = v;
    }
    return n ? { field, count: n, min, max, avg: Math.round((sum / n) * 1000) / 1000, sum: Math.round(sum * 1000) / 1000 } : { field, count: 0 };
  };

  if (a.groupBy) {
    const groups = new Map<string, number[]>();
    let several = 0;
    for (const i of hits) {
      // A layer with several fills belongs to each of them.
      const fills = a.groupBy === 'fill' ? [...new Set(visibleFills(flat[i].n))] : [];
      if (fills.length > 1) several++;
      for (const k of fills.length ? fills : [asKey(fieldOf(flat, i, a.groupBy))]) {
        const g = groups.get(k);
        if (g) g.push(i); else groups.set(k, [i]);
      }
    }
    if (several) notes.push(`${several} layer(s) have several fills and are counted under each, so the counts add up to more than matches.`);
    let rows = [...groups.entries()].map(([key, idxs]) => ({
      key, count: idxs.length, sampleIds: idxs.slice(0, 3).map((i) => flat[i].n.id),
      ...(a.stat ? { stat: stats(idxs, a.stat) } : {}),
    }));
    rows.sort((x, y) => (a.sort?.by === 'key' ? (a.sort.desc ? y.key.localeCompare(x.key) : x.key.localeCompare(y.key)) : y.count - x.count));
    const total = rows.length;
    rows = rows.slice(0, limit);
    return { body: { groupBy: a.groupBy, matches: hits.length, groups: total, rows }, notes };
  }

  if (a.stat) return { body: { matches: hits.length, stat: stats(hits, a.stat) }, notes };

  let order = hits;
  if (a.sort) {
    const by = a.sort.by, dir = a.sort.desc ? -1 : 1;
    order = hits.slice().sort((x, y) => {
      const vx = fieldOf(flat, x, by), vy = fieldOf(flat, y, by);
      if (vx === vy) return 0;
      if (vx === undefined) return 1;
      if (vy === undefined) return -1;
      return (vx as any) < (vy as any) ? -dir : dir;
    });
  }
  const select = a.select?.length ? a.select : ['id', 'name', 'type'];
  let rows = order.slice(0, limit).map((i) => {
    const row: Record<string, unknown> = {};
    for (const f of select) { const v = fieldOf(flat, i, f); if (v !== undefined) row[f] = cell(v); }
    return row;
  });
  let size = JSON.stringify(rows).length;
  while (size > ANSWER_MAX_BYTES && rows.length > 1) {
    rows = rows.slice(0, Math.ceil(rows.length / 2));
    size = JSON.stringify(rows).length;
    notes.push(`rows cut to ${rows.length} to keep the answer under ${Math.round(ANSWER_MAX_BYTES / 1024)}KB; narrow where/select or page with sort+limit.`);
  }
  return { body: { matches: hits.length, returned: rows.length, rows }, notes };
}

// ---------- the `snapshot` tool ----------

export interface SnapshotArgs extends QueryArgs {
  nodeId?: string;
  detail?: Detail;
  refresh?: boolean;
  allowStale?: boolean;
  drop?: boolean;
  status?: boolean;
}

const inflight = new Map<string, Promise<Snap>>();

async function fill(bridge: PluginBridge, store: SnapshotStore, session: McpSession, fileId: string, nodeId: string, detail: Detail, refill: boolean): Promise<Snap> {
  const key = keyOf(fileId, nodeId, detail);
  const running = inflight.get(key);
  if (running) return running;
  const p = (async () => {
    const gen = store.gen(fileId);
    const t0 = Date.now();
    const params = { nodeId, depth: -1, maxNodes: FILL_MAX_NODES, detail, includeChildren: true };
    const store0 = callContext.getStore();
    const prevCap = store0?.capBytes;
    if (store0) store0.capBytes = FILL_CAP_BYTES;
    let tree: any;
    try {
      tree = store0
        ? await bridge.request('get_node', params, session)
        : await callContext.run({ capBytes: FILL_CAP_BYTES }, () => bridge.request('get_node', params, session));
    } finally {
      if (store0) store0.capBytes = prevCap;
    }
    if (!tree || typeof tree !== 'object') throw new Error(`snapshot: get_node returned nothing for ${nodeId}.`);
    const snap = buildSnap(fileId, nodeId, detail, tree, Date.now() - t0);
    if (!store.put(snap, gen)) {
      throw new Error(`snapshot_too_large: ${nodeId} is about ${Math.round(snap.bytes / 1048576)}MB in memory, over half of the ${Math.round(store.budgetBytes / 1048576)}MB snapshot budget (GRIP_SNAPSHOT_MB). Snapshot a smaller subtree, or use detail:'lean'.`);
    }
    if (refill) store.stats.refills++; else store.stats.fills++;
    return snap;
  })();
  inflight.set(key, p);
  try { return await p; } finally { inflight.delete(key); }
}

export async function snapshotTool(bridge: PluginBridge, store: SnapshotStore, session: McpSession, a: SnapshotArgs): Promise<Record<string, unknown>> {
  if (a.status) return { ...store.summary(), snapshots: store.list() };
  if (store.budgetBytes <= 0) throw new Error('snapshot_disabled: GRIP_SNAPSHOT_MB is 0 on this bridge. Read with get_node / search_nodes instead.');
  const file = await bridge.resolveFile(session);
  if (!file.docDelta) {
    throw new Error("snapshot_unsupported: this Figma window's Grip plugin has no change feed (needs plugin 0.14.0 or newer), so a saved copy could not be kept honest. Read with get_node / search_nodes instead, or update the plugin.");
  }
  if (a.drop) return { dropped: store.drop(file.fileId, a.nodeId) };
  if (!a.nodeId) throw new Error("snapshot: nodeId is required (the subtree root to read; a page id works too). Use status:true to list what is saved.");
  const detail: Detail = a.detail ?? 'standard';

  let snap = store.get(file.fileId, a.nodeId, detail);
  let refreshed = false;
  if (!snap || a.refresh || (snap.stale && !a.allowStale)) {
    const refill = !!snap;
    snap = await fill(bridge, store, session, file.fileId, a.nodeId, detail, refill);
    refreshed = true;
  } else {
    store.stats.hits++;
  }
  const meta: Record<string, unknown> = {
    nodeId: a.nodeId, detail, nodes: snap.nodes, ageMs: Date.now() - snap.asOf, ...(snap.stale ? { stale: true, staleReason: snap.staleReason, changed: snap.changedCount, ...(snap.changedIds.size ? { changedIds: [...snap.changedIds].slice(0, 20) } : {}) } : {}),
    ...(refreshed ? { refreshed: true, readMs: snap.readMs } : {}), ...(snap.cutSubtrees ? { cutSubtrees: snap.cutSubtrees } : {}),
  };
  if (!hasQuery(a)) return { snapshot: meta, note: "Saved. Ask it questions: snapshot {nodeId, where:{type,name,text,fill,fontSize,...}, select, groupBy, stat, count, sort, limit}. It refreshes itself after any change to the file." };
  const r = runQuery(snap, a);
  return { snapshot: meta, ...r.body, ...(r.notes.length ? { notes: r.notes } : {}) };
}
