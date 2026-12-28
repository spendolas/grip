// Steering agents from run_script to the dedicated tools, and measuring whether it worked.
//
// run_script is the escape hatch, and agents reach for it first: in the 2026-12 daemon log most scripts
// fetched nodes by id, looped over children, or filtered rows, all of which a dedicated tool does
// faster, in fewer tokens and without risking Figma's single thread. Nothing here removes or gates
// run_script. Three pieces:
//   1. classifyScript(code): which of the common patterns a script matches (pure, regex over the text).
//   2. scriptHint(...): ONE line naming the better call, appended to the result of a matching run_script
//      as an extra text block (content[0] is untouched), plus a slow-callback-findAll warning. Shown the
//      first HINT_LIMIT times per pattern per session, so it nudges without nagging.
//   3. recordScriptCall / measureScripts: one JSONL record per run_script call, and the grip_measure tool
//      that reports the share of calls matching each pattern, from the records and from the old call log.
// PREFER_TABLE is the single "you want X, call Y" source for the run_script description, the session
// instructions and (checked by a test) the Grip skill.

import { appendFile, readFile, rename, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { liveIdentity } from './identity.js';
import { BRIDGE_VERSION } from './types.js';

export interface Prefer { want: string; call: string; cost: string }

// Costs are measured (docs/perf/2026-12-02-performance-pass.md, snapshot-cache-measurements-2026-12-03.md).
export const PREFER_TABLE: Prefer[] = [
  { want: 'read one or a few layers', call: "get_node / get_nodes with detail:'lean' or 'standard' or properties:[...]", cost: 'lean about 0.1 ms per layer' },
  { want: 'find layers by type or name', call: 'find_with_criteria / search_nodes', cost: '13 ms for 377 layers; a callback findAll costs 25 us per layer' },
  { want: 'ask several questions of one frame (font size, colour, style, path, counts)', call: 'snapshot {nodeId, where, groupBy, stat}', cost: 'one read, then 3 to 10 ms per question' },
  { want: 'change the same property on many layers', call: 'map_nodes {query, set}', cost: '40 changes in 16 ms; one at a time 188 ms' },
  { want: 'create many layers', call: 'create_tree', cost: 'one call, one undo step, up to 2000 layers' },
  { want: 'replace text', call: 'replace_text', cost: 'one bounded call, handles fonts' },
  { want: 'styles, variables, selection, plugin data, export', call: 'get_styles / get_variables / get_selection / get_plugin_data / export_node', cost: 'no script round trip' },
  { want: 'put a local image or file into Figma', call: "grip_load_tools {categories:['assets']}, then upload_image_from_path (returns imageHash), then an IMAGE fill via create_node props or run_script", cost: 'fetch and createImageAsync(url) are blocked in the plugin sandbox' },
];

// When run_script IS the right tool (kept short; the same list is in the Grip skill).
export const RUN_SCRIPT_RIGHT = [
  'logic that depends on what it just read, in one undo step',
  'Plugin API features no tool covers (check grip_capabilities for an unloaded category first)',
  'per-layer computation (maths, transforms, conditional edits)',
  'a multi-step batch that must be atomic',
];

export interface ScriptPattern {
  id: string;
  label: string;
  test: (code: string) => boolean;
  // The better call, as one sentence fragment.
  better: string;
}

const LOOP = /\b(?:for|while)\s*\(|\.(?:forEach|map|flatMap)\s*\(|\bfor\s+await\b/;
const PROP_SET = /\.(?:opacity|fills|strokes|name|visible|locked|x|y|width|height|rotation|cornerRadius|fontSize|fontName|characters|layoutMode|itemSpacing|paddingTop|paddingLeft|paddingRight|paddingBottom|effects|strokeWeight|clipsContent|textAlignHorizontal|layoutSizingHorizontal|layoutSizingVertical|fillStyleId|textStyleId|strokeStyleId|effectStyleId|constraints)\s*=(?!=)/;

export const SCRIPT_PATTERNS: ScriptPattern[] = [
  // Writes first: the better call for a script that reads AND writes is the write tool.
  { id: 'bulk_write', label: 'sets properties in a loop', test: (c) => LOOP.test(c) && PROP_SET.test(c) && !/\.characters\s*=/.test(c),
    better: "map_nodes {query, set} (no JS, 40 changes in 16 ms against 188 ms one at a time) or set_node_property" },
  { id: 'create_loop', label: 'creates layers in a loop', test: (c) => LOOP.test(c) && /\bfigma\.create(?:Frame|Rectangle|Text|Ellipse|Line|Polygon|Star|Component|Section|Vector)\s*\(/.test(c),
    better: 'create_tree (a whole nested spec in one call and one undo step, up to 2000 layers) or create_node' },
  { id: 'text_edit', label: 'edits text', test: (c) => /\.characters\s*=(?!=)/.test(c) || /\.insertCharacters\s*\(|\.deleteCharacters\s*\(/.test(c),
    better: 'replace_text (bounded, loads the fonts itself) or set_node_property {property:"characters"}' },
  // Reads.
  { id: 'findall_callback', label: 'walks the tree with a findAll/findOne callback', test: (c) => /\.(?:findAll|findOne|findChild|findChildren)\s*\(\s*[^)\s]/.test(c),
    better: 'find_with_criteria or search_nodes (native typed and name search: 13 ms for 377 layers, while a callback costs about 25 us per layer), then snapshot for further filters' },
  { id: 'fetch_by_id', label: 'fetches nodes by id', test: (c) => /\b(?:getNodeByIdAsync|getNodeById|getNode)\s*\(/.test(c) && !PROP_SET.test(c),
    better: "get_node / get_nodes (batch the ids) with detail:'lean' or 'standard' or properties:[...] (lean costs about 0.1 ms per layer)" },
  { id: 'child_loop', label: 'loops over .children', test: (c) => /\.children\b/.test(c) && LOOP.test(c) || /\bfor\s*\(\s*(?:const|let|var)\s+\w+\s+of\s+[\w.]*\.children\b/.test(c),
    better: "get_node {depth, detail} for the structure, find_with_criteria for typed layers, or snapshot {nodeId, where, select} to ask about a whole subtree" },
  { id: 'filter_rows', label: 'filters or aggregates node data in JS', test: (c) => /\.(?:filter|some|every|reduce|sort|find)\s*\(/.test(c) && /\b(?:fills|fontSize|fontName|characters|width|height|children|type|name)\b/.test(c),
    better: 'snapshot {nodeId, where, groupBy, stat, sort} (one read, then 3 to 10 ms per question)' },
  { id: 'styles_vars_read', label: 'reads styles or variables', test: (c) => /\bgetLocal(?:Paint|Text|Effect|Grid)StylesAsync\s*\(|\bgetLocalVariables(?:Async)?\s*\(|\bgetLocalVariableCollections(?:Async)?\s*\(/.test(c),
    better: 'get_styles / get_variables' },
  { id: 'selection_read', label: 'reads the selection', test: (c) => /\bfigma\.currentPage\.selection\b/.test(c) && !PROP_SET.test(c) && !LOOP.test(c) || /\bfigma\.currentPage\.selection\b/.test(c) && /\bserializeNode\b/.test(c),
    better: 'get_selection {detail}' },
  { id: 'plugin_data_read', label: 'reads plugin data', test: (c) => /\.getPluginData\s*\(|\.getSharedPluginData\s*\(/.test(c),
    better: 'get_plugin_data' },
  { id: 'export_call', label: 'exports a layer', test: (c) => /\.exportAsync\s*\(/.test(c),
    better: 'export_node (formats, scale, and a path to write to disk)' },
];

// Image import from inside a script: the plugin sandbox has no network, and a huge base64 literal does not
// fit the call. Returns a hint when the script (and, for fetch, its error) shows the pattern.
export const IMAGE_NETWORK_HINT = "grip hint: network access is blocked in the plugin sandbox (fetch and figma.createImageAsync(url) fail, also for localhost). To import an image, load the assets category (grip_load_tools {categories:['assets']}) and use upload_image_from_path (reads from home and temp folders, not ~/Library); it returns an imageHash for an IMAGE fill.";
export const IMAGE_BIG_HINT = "grip hint: figma.createImage with a very large base64 payload overflows the call. Load the assets category (grip_load_tools {categories:['assets']}) and use upload_image_from_path, which reads the file on the bridge side and returns an imageHash.";
export function imageHint(code: string, errText: string): string | undefined {
  if (/\bfigma\.createImage\s*\(/.test(code) && code.length > 50_000) return IMAGE_BIG_HINT;
  if (errText && /\b(?:fetch\s*\(|createImageAsync\s*\()/.test(code) && /failed to fetch|fetch failed|network|createImageAsync|unable to create image/i.test(errText)) return IMAGE_NETWORK_HINT;
  return undefined;
}

// Single synchronous Figma calls that can run for minutes and cannot report progress. Used to word a
// run_script timeout. (Whole-file walks are not here: the plugin rejects those before they run.)
const HEAVY_OPS: Array<[string, RegExp]> = [
  ['.clone()', /\.clone\s*\(/],
  ['.detachInstance()', /\.detachInstance\s*\(/],
  ['flatten()', /\bfigma\.flatten\s*\(/],
];
export function heavyOps(code: string): string[] {
  return HEAVY_OPS.filter(([, re]) => re.test(code)).map(([name]) => name);
}

export function classifyScript(code: string): string[] {
  const out: string[] = [];
  for (const p of SCRIPT_PATTERNS) { try { if (p.test(code)) out.push(p.id); } catch { /* a bad pattern never breaks a call */ } }
  return out;
}

const BY_ID = new Map(SCRIPT_PATTERNS.map((p) => [p.id, p]));

// Per pattern and session the hint appears this many times, then stays quiet (still counted).
export const HINT_LIMIT = 3;
// A callback findAll slower than this earns the slow-walk warning.
export const SLOW_FINDALL_MS = 500;

export interface HintResult { patterns: string[]; text?: string; pattern?: string }

// `shown` is the session's per-pattern counter (mutated). Returns the one-line hint, if any is due.
export function scriptHint(code: string, ms: number, shown: Record<string, number>): HintResult {
  const patterns = classifyScript(code);
  if (!patterns.length) return { patterns };
  const slowFind = patterns.includes('findall_callback') && ms >= SLOW_FINDALL_MS;
  // First pattern in priority order that has hints left (the slow-walk warning always counts as due).
  const pick = patterns.find((id) => (shown[id] ?? 0) < HINT_LIMIT) ?? (slowFind ? 'findall_callback' : undefined);
  if (!pick) return { patterns };
  shown[pick] = (shown[pick] ?? 0) + 1;
  const p = BY_ID.get(pick)!;
  let text = `grip hint: this script ${p.label}. A dedicated call is faster and uses fewer tokens: ${p.better}. run_script stays available for what they cannot do. ${SKILL_POINTER}`;
  if (slowFind) {
    // The bridge cannot see inside the script, so the node count is an estimate from the callback cost.
    const approx = Math.round(ms / 0.025 / 100) * 100;
    text += ` This run took ${ms} ms; a callback findAll costs about 25 us per layer, so it walked roughly ${approx.toLocaleString('en-US')} layers (estimate). find_with_criteria does the same typed search natively.`;
  }
  return { patterns, text, pattern: pick };
}

// The one paragraph for session instructions, from PREFER_TABLE.
export function preferParagraph(): string {
  return 'Prefer the dedicated tools over run_script (faster, fewer tokens, no risk to Figma\'s single thread): ' +
    PREFER_TABLE.map((r) => `${r.want} → ${r.call}`).join('; ') + '. ' +
    'Only core tool categories are loaded by default: state what you need up front with grip_capabilities {need:"upload a local image, fix auto-layout"} (any combination, plain words): it returns the matching tools with usage hints and loads their category. grip_capabilities with no arguments lists every category; grip_load_tools {categories:[...]} loads one. ' +
    'run_script is right for ' + RUN_SCRIPT_RIGHT.join('; ') + '. Grip adds a one-line hint to a run_script result when a dedicated call would have done it. ' +
    `There is a Grip skill named "${SKILL_NAME}": invoke it (Skill tool) before your first Grip action in Figma, and before writing any run_script. It says how to start, which call to use for what, and how to check the result. If your own rules say to invoke other skills first, this one comes with them.`;
}

// The skill agents should read before writing a run_script. Named in the session instructions, the
// run_script description and every hint, because a skill that is only listed in the client is not read.
export const SKILL_NAME = 'grip';
export const SKILL_POINTER = `Read the "${SKILL_NAME}" skill (Skill tool, skill: "${SKILL_NAME}") before writing a run_script.`;

// The compact "you want X, call Y" table for the run_script description (which is byte-budgeted).
export const RUN_SCRIPT_PREFER_LINE =
  'You want → call: read layers → get_node(s) detail:\'lean\'; find layers → find_with_criteria/search_nodes (never a findAll callback); ' +
  'many questions of one frame → snapshot; same edit on many layers → map_nodes; many new layers → create_tree; replace text → replace_text; ' +
  'styles/variables/selection/export → get_styles/get_variables/get_selection/export_node. ' + SKILL_POINTER;

// Heavy page-wide walk: a callback findAll/findOne on a page, the root or every page. The plugin rejects the
// literal figma.currentPage/root.findAll; this catches the other spellings (page.findAll, a pages loop,
// loadAllPagesAsync) and warns BEFORE the script runs. Never blocks.
export function heavyWalk(code: string): boolean {
  if (!/\.(?:findAll|findOne)\s*\(\s*[^)\s]/.test(code)) return false;
  return /\bfigma\.(?:root|currentPage)\b|loadAllPagesAsync|\.children\.(?:flatMap|map|forEach)|\bpages?\b\s*\.|\bpage\.findAll|\bfor\s*\(\s*(?:const|let|var)\s+\w*[pP]age\w*\s+of\b/.test(code);
}
export const HEAVY_WALK_WARNING =
  `grip warning: this script runs a findAll/findOne callback over a whole page or file. Figma runs it on one thread at about 25 us per layer, so a big page passes the 10 s budget and freezes the plugin. ` +
  `Use find_with_criteria / search_nodes (native, typed), or snapshot for several questions. It was not blocked. ${SKILL_POINTER}`;

// ---------- per-call records and the grip_measure tool ----------

const RECORDS_MAX_BYTES = 5 * 1024 * 1024;
const recordsPath = () => join(liveIdentity().home, 'script-calls.jsonl');

export interface ScriptRecord { t: number; v: string; s: string; p: string[]; ms: number; ok: boolean; h: boolean; n: number }

export function recordScriptCall(rec: ScriptRecord): void {
  const path = recordsPath();
  void (async () => {
    try {
      const st = await stat(path).catch(() => null);
      if (st && st.size > RECORDS_MAX_BYTES) await rename(path, path + '.1').catch(() => {});
      await appendFile(path, JSON.stringify(rec) + '\n', { mode: 0o600 });
    } catch { /* measuring must never break a call */ }
  })();
}

// The call log keeps the FULL code of every run_script between marker lines (no timestamps).
export function codeBlocksFromLog(log: string): string[] {
  const out: string[] = [];
  const re = /\[grip\] run_script\[[0-9a-f]+\] code:\n([\s\S]*?)\n\[grip\] run_script\[[0-9a-f]+\] \/code/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(log))) out.push(m[1]);
  return out;
}

function parseSince(since: string | undefined, now: number): number {
  if (!since) return 0;
  const m = /^(\d+)\s*(m|h|d)$/.exec(since.trim());
  if (m) return now - Number(m[1]) * ({ m: 60_000, h: 3_600_000, d: 86_400_000 }[m[2] as 'm' | 'h' | 'd']);
  const t = Date.parse(since);
  return Number.isFinite(t) ? t : 0;
}

const pct = (n: number, d: number) => (d ? Math.round((n / d) * 1000) / 10 : 0);
const quantile = (xs: number[], q: number) => { if (!xs.length) return 0; const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(s.length * q))]; };

export interface PatternShare { id: string; label: string; calls: number; sharePct: number; betterCall: string }

function shares(counts: Map<string, number>, total: number): PatternShare[] {
  return SCRIPT_PATTERNS.map((p) => ({ id: p.id, label: p.label, calls: counts.get(p.id) ?? 0, sharePct: pct(counts.get(p.id) ?? 0, total), betterCall: p.better }))
    .sort((a, b) => b.calls - a.calls);
}

export interface MeasureArgs { since?: string; source?: 'records' | 'log' | 'both' }

export async function measureScripts(a: MeasureArgs, now = Date.now()): Promise<Record<string, unknown>> {
  const source = a.source ?? 'both';
  const from = parseSince(a.since, now);
  const out: Record<string, unknown> = { window: { since: from ? new Date(from).toISOString() : 'all', to: new Date(now).toISOString() } };

  if (source !== 'log') {
    const lines: string[] = [];
    for (const p of [recordsPath() + '.1', recordsPath()]) {
      const txt = await readFile(p, 'utf8').catch(() => '');
      if (txt) lines.push(...txt.split('\n'));
    }
    const recs: ScriptRecord[] = [];
    for (const l of lines) { if (!l) continue; try { const r = JSON.parse(l) as ScriptRecord; if (r && typeof r.t === 'number' && r.t >= from) recs.push(r); } catch { /* skip */ } }
    const group = (rs: ScriptRecord[]) => {
      const counts = new Map<string, number>();
      let any = 0, hinted = 0, errors = 0;
      const mss: number[] = [];
      for (const r of rs) { if (r.p.length) any++; if (r.h) hinted++; if (!r.ok) errors++; mss.push(r.ms); for (const id of r.p) counts.set(id, (counts.get(id) ?? 0) + 1); }
      return { calls: rs.length, matchedAny: any, matchedAnyPct: pct(any, rs.length), hinted, errors, p50Ms: quantile(mss, 0.5), p95Ms: quantile(mss, 0.95), patterns: shares(counts, rs.length) };
    };
    const byVersion: Record<string, unknown> = {};
    for (const v of [...new Set(recs.map((r) => r.v))].sort()) byVersion[v] = group(recs.filter((r) => r.v === v));
    out.records = { ...group(recs), ...(recs.length ? { first: new Date(recs[0].t).toISOString(), last: new Date(recs[recs.length - 1].t).toISOString() } : {}), byVersion };
  }

  if (source !== 'records') {
    const logPath = liveIdentity().logPath;
    let text = '';
    for (const p of [logPath + '.1', logPath]) text += (await readFile(p, 'utf8').catch(() => '')) + '\n';
    const blocks = codeBlocksFromLog(text);
    const counts = new Map<string, number>();
    let any = 0;
    for (const code of blocks) { const ids = classifyScript(code); if (ids.length) any++; for (const id of ids) counts.set(id, (counts.get(id) ?? 0) + 1); }
    out.callLog = {
      note: 'Every run_script in the daemon log (it has no timestamps, so `since` does not apply). Mostly history from before the hints.',
      calls: blocks.length, matchedAny: any, matchedAnyPct: pct(any, blocks.length), patterns: shares(counts, blocks.length),
    };
  }
  out.bridgeVersion = BRIDGE_VERSION;
  out.how = 'Share = calls matching the pattern / all run_script calls (a call can match several). Compare `records.byVersion` before and after a change, or `records` against `callLog`.';
  return out;
}
