// upload_image_from_path: one or many image and SVG files into Figma in one call. A file is read under the rules of
// guards.ts and proven to be a real image (real-image.ts) or a safe SVG (safe-svg.ts) before anything from it is sent
// anywhere. Images go one by one, so other agents' calls get their turn in between; SVGs go in one call, one undo step.
import { basename } from 'node:path';
import { MAX_IMAGE_BYTES, readForFigma } from './guards.js';
import { realImage } from './real-image.js';
import { safeSvg } from './safe-svg.js';

export interface UploadArgs { path?: string; paths?: string[]; parentId?: string; x?: number; y?: number }
type Done = { path: string; error?: string } & Record<string, unknown>;

const SVG_ROOM = 4 * 1024 * 1024;
const STOP_STARTING_MS = Number(process.env.GRIP_UPLOAD_STOP_MS ?? 40_000);
const NOT_STARTED = 'not started: this call was taking too long; send it in another call.';

export async function uploadFiles(a: UploadArgs, request: (method: string, params: Record<string, unknown>) => Promise<unknown>, reachable: () => Promise<unknown>) {
  await reachable();                                                      // no window open: say so once, not per file
  const started = Date.now(), late = () => Date.now() - started > STOP_STARTING_MS;
  const files: Done[] = (a.paths ?? [a.path!]).map((path) => ({ path }));
  const svgs: Array<{ svg: string; name: string; file: Done }> = [];
  let imageRoom = MAX_IMAGE_BYTES, svgRoom = SVG_ROOM;

  for (const f of files) {
    if (late()) { f.error = NOT_STARTED; continue; }
    const isSvg = /\.svg$/i.test(f.path);
    const read = await readForFigma(f.path, isSvg ? svgRoom : imageRoom, true);
    if (!read.ok) { f.error = read.error; continue; }
    const bytes = read.bytes!;
    if (/\.svg$/i.test(read.path)) {
      svgRoom -= bytes.length;
      const r = safeSvg(bytes);
      if (r.ok) svgs.push({ svg: r.svg, name: basename(f.path).replace(/\.svg$/i, '') || 'SVG', file: f });
      else f.error = `${f.path} was not used: ${r.why}.`;
      continue;
    }
    imageRoom -= bytes.length;
    const img = realImage(bytes);
    if (!img) { f.error = `${f.path} was not used: it is not a complete PNG, JPEG, GIF or WebP image.`; continue; }
    try {
      const up = await request('upload_image', { base64: bytes.subarray(0, img.end).toString('base64') }) as Record<string, unknown>;
      Object.assign(f, up, { width: img.width, height: img.height });
    } catch (err) { f.error = (err as Error).message; }
  }

  if (svgs.length && late()) for (const s of svgs) s.file.error = NOT_STARTED;
  else if (svgs.length) {
    try {
      const made = await request('create_svg_layers', { items: svgs.map(({ svg, name }) => ({ svg, name })), parentId: a.parentId, x: a.x, y: a.y }) as { layers: Array<Record<string, unknown>> } | undefined;
      if (!made?.layers) throw new Error('plugin_too_old: the Grip plugin in this file cannot place SVG files yet. Update the Grip plugin in Figma, then retry.');
      svgs.forEach((s, i) => {
        const l = made.layers[i] ?? {};
        if (l.nodeId) Object.assign(s.file, { nodeId: l.nodeId, name: s.name, width: l.width, height: l.height });
        else s.file.error = l.notStarted ? NOT_STARTED : `Figma could not read this SVG: ${String(l.error ?? 'no reason given')}`;
      });
    } catch (err) { for (const s of svgs) s.file.error = (err as Error).message; }
  }

  const failed = files.filter((f) => f.error !== undefined).length;
  const { path: _p, ...one } = files[0]!;
  const answer = a.paths ? { done: files.length - failed, failed, files } : one;
  const text = !a.paths && failed ? files[0]!.error! : JSON.stringify(answer);
  return { ...(failed === files.length ? { isError: true } : {}), content: [{ type: 'text' as const, text }] };
}
