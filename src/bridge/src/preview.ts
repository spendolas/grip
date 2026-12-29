// export_node {preview:true}: the full picture goes to disk as always, and a small one comes back in the answer, so the
// agent sees its work without a second step. Both are rendered on every call: "unchanged" is a comparison of what Figma
// drew just now with what this agent was shown, so an edit from anyone else can never make it wrong.
import { createHash } from 'node:crypto';
import { checkExportWrite } from './guards.js';
import type { Ask } from './export-files.js';
import { realImage } from './real-image.js';
import { tempExportPath, writeForAgent } from './written-files.js';

export const PREVIEW_PX = 500, PREVIEW_MAX_PX = 1500, PICTURES_MAX = 8;
const BIG_PNG = 300 * 1024;        // a photo as PNG: ask for a JPG instead
const MAX_BYTES = 1024 * 1024;     // more is not worth sending: the file is there

// What one agent has been shown. Lives as long as its session.
export interface Pictures { count: number; shown: Map<string, { full: string; small: string; nr: number }> }
export const newPictures = (): Pictures => ({ count: 0, shown: new Map() });
const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex');

export interface PreviewAnswer { info: Record<string, unknown>; picture?: { data: string; mimeType: string } }

export async function exportPreview(d: Record<string, any>, fileId: string, ask: Ask, mem: Pictures): Promise<PreviewAnswer> {
  const { preview: _p, previewSize, path, overwrite, inline, ...render } = d;
  if (inline) throw new Error('export_node: preview already returns a picture; leave out `inline`.');
  const format = String(d.format);
  if (format !== 'PNG' && format !== 'JPG') throw new Error('export_node: preview works with PNG and JPG.');
  const px = Number(previewSize ?? PREVIEW_PX);
  let out: string;
  if (path) { const w = await checkExportWrite(path, format, overwrite === true); if (!w.ok) throw new Error(w.error); out = w.path; }
  else out = await tempExportPath(d.nodeId, format.toLowerCase());

  const draw = async (p: Record<string, unknown>): Promise<Buffer> => Buffer.from(String((await ask('export_node', p)).data), 'base64');
  const full = await draw(render);
  const { listed } = await writeForAgent(out, full, { overwrite: overwrite === true, temp: !path });
  const size = realImage(full);
  const info: Record<string, unknown> = {
    path: out, format, bytes: full.length, ...(size ? { width: size.width, height: size.height } : {}),
    ...(listed ? {} : { warning: 'Grip could not add this file to its list of written files, so a later cleanup will not find it.' }),
  };
  const only = (why: string): PreviewAnswer => ({ info: { ...info, preview: why } });

  const key = JSON.stringify([fileId, px, render]), fullHash = sha(full), before = mem.shown.get(key);
  const spent = `no picture: ${PICTURES_MAX} were sent in this session. Read the file at \`path\` if you need to look.`;
  if (mem.count >= PICTURES_MAX && before?.full !== fullHash) return only(spent);
  let small = full, mimeType = format === 'PNG' ? 'image/png' : 'image/jpeg';
  try {
    const { scale: _s, constraint: _c, ...rest } = render;
    const fit = { ...rest, constraint: { type: size && size.height > size.width ? 'HEIGHT' : 'WIDTH', value: px } };
    if (!size || Math.max(size.width, size.height) > px) small = await draw(fit);
    if (format === 'PNG' && small.length > BIG_PNG) {
      const jpg = await draw({ ...fit, format: 'JPG', ...(size && Math.max(size.width, size.height) <= px ? { constraint: { type: 'WIDTH', value: size.width } } : {}) });
      if (jpg.length < small.length) { small = jpg; mimeType = 'image/jpeg'; }
    }
  } catch (e) { return only(`no picture: ${(e as Error).message} The full image is at \`path\`.`); }
  const smallHash = sha(small);
  if (before && before.full === fullHash && before.small === smallHash) return only(`unchanged since picture ${before.nr}. If you no longer have that picture, Read the file at \`path\`.`);
  if (mem.count >= PICTURES_MAX) return only(spent);
  const shown = realImage(small);
  if (!shown || small.length > MAX_BYTES) return only('no picture: it is too large to send. Read the file at `path` if you need to look.');
  const nr = ++mem.count;
  mem.shown.set(key, { full: fullHash, small: smallHash, nr });
  return { info: { ...info, preview: { picture: nr, width: shown.width, height: shown.height } }, picture: { data: small.toString('base64'), mimeType } };
}
