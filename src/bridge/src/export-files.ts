// export_node for several layers at once ({nodeIds}), and for the original images inside layers ({originals:true}).
// One by one, so Figma stays usable for others between two files, with a cap on count and time. Every file goes through
// the same folder rules (guards.ts) and the same list (written-files.ts) as a single export.
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { checkExportWrite } from './guards.js';
import { realImage } from './real-image.js';
import { FILL_CAP_BYTES } from './snapshot.js';
import { callContext } from './ws-server.js';
import { tempExportPath, writeForAgent } from './written-files.js';

export type Ask = (method: string, params: Record<string, unknown>) => Promise<any>;
export const BATCH_MAX = 20;
const STOP_MS = 40_000;          // many agents give up on a call after 60 s
const READ_NODES = 20_000;       // layers looked through for original images
const TEXT = ['SVG', 'CSS', 'JSON'], VIDEO = ['MP4', 'GIF', 'WEBM'];
const extOf = (format: string): string => (format === 'JPEG' ? 'jpg' : format.toLowerCase());

// A layer's name as a file name that works on every system.
export function fileNameFor(name: string): string {
  const s = name.normalize('NFC').replace(/[^\p{L}\p{N} ._()+-]/gu, '_').replace(/\s+/g, ' ').slice(0, 80).replace(/^[. ]+|[. ]+$/g, '');
  return !s ? 'layer' : /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(s) ? `_${s}` : s;
}

interface Job { nodeId?: string; hash?: string; name: string; error?: string }
type Row = { nodeId?: string; imageHash?: string; layer?: string; path?: string; bytes?: number; error?: string };

// Reads with a higher size limit than an agent gets: the answer stays in the bridge.
async function readLayers(ask: Ask, params: Record<string, unknown>): Promise<any[]> {
  const ctx = callContext.getStore(), before = ctx?.capBytes;
  const read = () => ask('get_nodes', params);
  if (ctx) ctx.capBytes = FILL_CAP_BYTES;
  try { const r = await (ctx ? read() : callContext.run({ capBytes: FILL_CAP_BYTES }, read)); return Array.isArray(r) ? r : r?.nodes ?? []; }
  finally { if (ctx) ctx.capBytes = before; }
}

export async function exportMany(d: Record<string, any>, ask: Ask): Promise<Record<string, unknown>> {
  const { nodeIds, nodeId, originals, path: folder, overwrite, inline, format, ...render } = d;
  if (nodeIds && nodeId) throw new Error('export_node: pass nodeId or nodeIds, not both.');
  if (d.preview || d.previewSize) throw new Error('export_node: preview shows one layer; use nodeId.');
  if (inline) throw new Error('export_node: several files are always written to disk; leave out `inline`.');
  if (!originals && VIDEO.includes(format)) throw new Error('export_node: one video per call; use nodeId.');
  const ids: string[] = [...new Set<string>(nodeIds ?? [nodeId])], started = Date.now();
  if (folder !== undefined) {
    // The folder itself, judged like any file in it. Only the last level is made: a mistyped path is an error.
    const w = await checkExportWrite(join(folder, `grip-check.${extOf(format)}`), format, true);
    if (!w.ok) throw new Error(w.error);
    try { await mkdir(join(w.path, '..')); } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code !== 'EEXIST') throw new Error(`export_node: could not make the folder ${folder} (${code}).${code === 'ENOENT' ? ' The folder it should be in does not exist.' : ''}`);
    }
  }

  const jobs: Job[] = [];
  let cut = false;
  if (originals) {
    const seen = new Set<string>();
    const walk = (n: any) => {
      if (n?.truncated) cut = true;
      for (const f of Array.isArray(n?.fills) ? n.fills : []) if (f?.type === 'IMAGE' && f.imageHash && !seen.has(f.imageHash)) { seen.add(f.imageHash); jobs.push({ hash: String(f.imageHash), name: String(n.name ?? 'image') }); }
      for (const c of n?.children ?? []) walk(c);
    };
    for (const n of await readLayers(ask, { nodeIds: ids, depth: -1, maxNodes: READ_NODES, properties: ['name', 'fills'] })) {
      if (n?.error) jobs.push({ nodeId: n.id, name: '', error: String(n.error) }); else walk(n);
    }
  } else {
    // Names are only for the file names: without them the ids do.
    const nodes = await readLayers(ask, { nodeIds: ids, depth: 0, properties: ['name'] }).catch(() => []);
    const by = new Map(nodes.map((n) => [n?.id, n]));
    for (const id of ids) jobs.push({ nodeId: id, name: String(by.get(id)?.name ?? id), ...(by.get(id)?.error ? { error: String(by.get(id).error) } : {}) });
  }

  const files: Row[] = [], taken = new Set<string>();
  const nameIn = (name: string, ext: string): string => {
    const base = fileNameFor(name);
    let n = base;
    for (let i = 2; taken.has(`${n}.${ext}`.toLowerCase()); i++) n = `${base} ${i}`;
    taken.add(`${n}.${ext}`.toLowerCase());
    return `${n}.${ext}`;
  };
  let done = 0, notStarted = 0, unlisted = 0, stop = '';
  for (const j of jobs) {
    const row: Row = j.hash ? { imageHash: j.hash, layer: j.name } : { nodeId: j.nodeId };
    files.push(row);
    if (j.error) { row.error = j.error; continue; }
    if (!stop && done >= BATCH_MAX) stop = `more than ${BATCH_MAX} files`;
    if (!stop && Date.now() - started > STOP_MS) stop = 'this call took long enough';
    if (stop) { row.error = 'not started'; notStarted++; continue; }
    try {
      let data: Buffer, ext = extOf(format), as = String(format);
      if (j.hash) {
        const r = await ask('get_image_by_hash', { imageHash: j.hash });
        data = Buffer.from(String(r?.base64 ?? ''), 'base64');
        const type = realImage(data)?.type;
        if (!type) throw new Error('Figma did not return an image for this hash.');
        ext = type === 'jpeg' ? 'jpg' : type; as = ext.toUpperCase();
      } else {
        const r = await ask('export_node', { ...render, format, nodeId: j.nodeId });
        data = Buffer.from(String(r.data), TEXT.includes(format) ? 'utf8' : 'base64');
      }
      let out: string;
      if (folder === undefined) out = await tempExportPath(j.nodeId ?? 'image', ext);
      else {
        const w = await checkExportWrite(join(folder, nameIn(j.name, ext)), as, overwrite === true);
        if (!w.ok) throw new Error(w.error);
        out = w.path;
      }
      const w = await writeForAgent(out, data, { overwrite: overwrite === true, temp: folder === undefined });
      if (!w.listed) unlisted++;
      Object.assign(row, { path: out, bytes: data.length }); done++;
    } catch (e) {
      row.error = (e as Error).message;
      if (/^(request_timeout|plugin_[a-z_]+|bound_file_not_open|ambiguous_\w+)\b/.test(row.error)) stop = 'Figma is not answering';
    }
  }
  return {
    done, failed: files.length - done - notStarted, ...(notStarted ? { notStarted, note: `Stopped: ${stop}. ${originals ? 'Call again with fewer layers for the rest.' : 'Call again with the layers marked "not started".'}` } : {}),
    ...(originals && !jobs.length ? { note: 'These layers use no images.' } : {}),
    ...(cut ? { incomplete: `Only the first ${READ_NODES} layers were looked through. Pass smaller frames to be sure of every image.` } : {}),
    ...(unlisted ? { warning: `${unlisted} file(s) could not be added to the list of written files, so a later cleanup will not find them.` } : {}),
    files,
  };
}
