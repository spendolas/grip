// Is this file really an SVG, and one that is safe to hand to Figma? The file is parsed as XML and a NEW text is written
// from what was understood, so nothing else in the file (comments, metadata, other programs' data) goes any further.
// Refused: anything that is not well-formed XML with an <svg> root, scripts, event handlers, foreignObject, entities,
// references to anything outside the file, and files that are too big or that unfold into too much.
// The reasons are fixed sentences: they never quote the file, because it may turn out to be something private.
import { realImage } from './real-image.js';

export const SVG_MAX_BYTES = 1024 * 1024;
const MAX_ELEMENTS = 10_000, MAX_DEPTH = 100, MAX_UNFOLDED = 20_000, MAX_REFERENCED = 500_000;
const SVG_NS = 'http://www.w3.org/2000/svg', XLINK = 'http://www.w3.org/1999/xlink', XML_NS = 'http://www.w3.org/XML/1998/namespace';

const KEEP = new Set((`svg g defs symbol use path rect circle ellipse line polyline polygon text tspan textPath image clipPath mask pattern marker
 linearGradient radialGradient stop filter style switch a feBlend feColorMatrix feComponentTransfer feComposite feConvolveMatrix feDiffuseLighting
 feDisplacementMap feDistantLight feDropShadow feFlood feFuncA feFuncB feFuncG feFuncR feGaussianBlur feImage feMerge feMergeNode feMorphology
 feOffset fePointLight feSpecularLighting feSpotLight feTile feTurbulence`).split(/\s+/));
// Not drawn, or movement Figma has no use for: left out of the new text.
const LEAVE_OUT = new Set(['title', 'desc', 'metadata', 'animate', 'animateTransform', 'animateMotion', 'animateColor', 'mpath', 'set', 'discard', 'view', 'cursor']);
const HOLDS_TEXT = new Set(['text', 'tspan', 'textPath', 'style', 'a']);
const DROP_ATTRS = /^(?:data-|aria-|role$|requiredFeatures$|requiredExtensions$|systemLanguage$)/;

class Refused extends Error {}
const no = (why: string): never => { throw new Refused(why); };
const MALFORMED = 'it is not well-formed XML', EXTERNAL = 'it refers to something outside the file', SCRIPT = 'it contains a script';

const NAME = /[\p{L}_][\p{L}\p{N}\p{M}_.-]*(?::[\p{L}_][\p{L}\p{N}\p{M}_.-]*)?/uy;
const NAMED: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
// eslint-disable-next-line no-control-regex
const BAD_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/;

function decode(s: string): string {
  if (!s.includes('&')) return s;
  return s.replace(/&([^;&\s]{1,10};)?/g, (_m, ref?: string) => {
    if (!ref) return no(MALFORMED);
    const r = ref.slice(0, -1);
    if (r[0] !== '#') return Object.hasOwn(NAMED, r) ? NAMED[r]! : no('it uses entities');
    const n = /^#x[0-9a-f]+$/i.test(r) ? parseInt(r.slice(2), 16) : /^#\d+$/.test(r) ? Number(r.slice(1)) : -1;
    if (n < 0 || n > 0x10ffff || (n >= 0xd800 && n < 0xe000)) return no(MALFORMED);
    const c = String.fromCodePoint(n);
    return BAD_CHARS.test(c) ? no(MALFORMED) : c;
  });
}
const escape = (s: string) => s.replace(/[&<>"\t\n\r]/g, (c) => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '"' ? '&quot;' : `&#${c.charCodeAt(0)};`));

// Style text, and any attribute that could hold a reference. Returns it without comments.
function css(s: string): string {
  if (s.includes('\\')) no('its styles use escapes');
  let v = '';
  for (let at = 0; ;) {                                                   // by hand: a pattern is slow on many unclosed comments
    const from = s.indexOf('/*', at);
    if (from < 0) { v += s.slice(at); break; }
    const to = s.indexOf('*/', from + 2);
    if (to < 0) return no('its styles are cut off');
    v += s.slice(at, from) + ' '; at = to + 2;
  }
  if (/javascript:|vbscript:|expression\s*\(|-moz-binding|behavior\s*:/i.test(v)) no(SCRIPT);
  if (/@import|@namespace|(?:^|[^\w-])(?:image|image-set|-webkit-image-set|cross-fade|src|element|paint)\s*\(/i.test(v)) no(EXTERNAL);
  const all = v.match(/url\s*\(/gi)?.length ?? 0, inside = v.match(/url\(\s*(["']?)#[^\s"'()<>]+\1\s*\)/gi)?.length ?? 0;
  if (all !== inside) no(EXTERNAL);
  return v;
}

function href(v: string, tag: string): string {
  const s = v.trim();
  if (/^#[^\s"'<>()]+$/.test(s)) return s;
  if (/^\s*(?:javascript|vbscript):/i.test(s)) no(SCRIPT);
  const m = tag === 'image' || tag === 'feImage' ? /^data:image\/[a-z+]+;base64,([A-Za-z0-9+/=\s]+)$/.exec(s) : null;
  if (!m) return no(EXTERNAL);
  const bytes = Buffer.from(m[1]!, 'base64'), img = realImage(bytes);      // a picture inside the file has to be a real one too
  if (!img) return no('it contains a picture that is not a real image');
  return `data:image/${img.type};base64,${bytes.subarray(0, img.end).toString('base64')}`;
}

interface Item { children: Item[]; uses: string[]; refs: string[] }

// <use> can repeat a group that repeats a group ...: a tiny file that unfolds into millions of layers.
function unfolded(root: Item, ids: Map<string, Item>, next: (i: Item) => string[], max: number): void {
  const size = new Map<Item, number>();                                  // -1 = being counted
  const count = (it: Item, depth: number): number => {
    const known = size.get(it);
    if (known === -1 || depth > 1000) return no('it refers to itself');
    if (known !== undefined) return known;
    size.set(it, -1);
    let n = 1;
    for (const c of it.children) n += count(c, depth + 1);
    for (const id of next(it)) { const t = ids.get(id); if (t) n += count(t, depth + 1); }
    if (n > max) no('it is too complex');
    size.set(it, n);
    return n;
  };
  count(root, 0);
}

function parse(s: string): string {
  let i = 0, elements = 0, doctype = false, rootSeen = false;
  const out: string[] = [];
  const top: Item = { children: [], uses: [], refs: [] };
  const ids = new Map<string, Item>();
  // `tag`: null = an element that is left out, with everything in it
  const stack: Array<{ raw: string; tag: string | null; ns: Map<string, string>; item: Item; css: string[] }> = [];
  const until = (end: string, from: number) => { const e = s.indexOf(end, from); return e < 0 ? no(MALFORMED) : e; };
  const space = () => { const at = i; while (i < s.length && ' \t\r\n'.includes(s[i]!)) i++; return i > at; };
  const name = (): string => { NAME.lastIndex = i; const m = NAME.exec(s); if (!m) return no(MALFORMED); i += m[0].length; return m[0]; };
  const text = (t: string) => {
    const el = stack[stack.length - 1];
    if (!el) { if (t.trim()) no(MALFORMED); return; }
    if (el.tag === 'style') el.css.push(t);
    else if (el.tag && HOLDS_TEXT.has(el.tag)) out.push(escape(t));       // anywhere else SVG ignores text
  };

  const decl = /^<\?xml\s+version\s*=\s*(["'])1\.\d\1(?:\s+encoding\s*=\s*(["'])([\w.-]+)\2)?(?:\s+standalone\s*=\s*(["'])(?:yes|no)\4)?\s*\?>/.exec(s);
  if (decl) {
    if (decl[3] && !/^(?:utf-?8|us-ascii)$/i.test(decl[3])) no('it is not in UTF-8');
    i = decl[0].length;
  }
  while (i < s.length) {
    if (s[i] !== '<') {
      const e = s.indexOf('<', i) < 0 ? s.length : s.indexOf('<', i);
      const t = s.slice(i, e);
      if (t.includes(']]>')) no(MALFORMED);
      text(decode(t)); i = e;
    } else if (s.startsWith('<!--', i)) {
      const e = until('--', i + 4);
      if (s[e + 2] !== '>') no(MALFORMED);
      i = e + 3;
    } else if (s.startsWith('<![CDATA[', i)) {
      if (!stack.length) no(MALFORMED);
      const e = until(']]>', i + 9); text(s.slice(i + 9, e)); i = e + 3;
    } else if (s.startsWith('<?', i)) {
      i += 2; const n = name().toLowerCase();
      if (n === 'xml') no(MALFORMED);
      if (n === 'xml-stylesheet') no(EXTERNAL);
      i = until('?>', i) + 2;
    } else if (s.startsWith('<!', i)) {
      // Only the standard line older programs write, and it is left out. Any other declares entities or points elsewhere.
      const m = /^<!DOCTYPE\s+svg(?:\s+PUBLIC\s+(["'])-\/\/W3C\/\/DTD SVG [\w. ]+\/\/EN\1\s+(["'])https?:\/\/www\.w3\.org\/[\w./-]+\2)?\s*>/.exec(s.slice(i, i + 400));
      if (!m || doctype || rootSeen) return no('it declares entities or its own document type');
      doctype = true; i += m[0].length;
    } else if (s[i + 1] === '/') {
      i += 2; const n = name(); space();
      const el = stack.pop();
      if (s[i++] !== '>' || !el || el.raw !== n) return no(MALFORMED);
      close(el);
    } else {
      i++;
      const raw = name(), attrs = new Map<string, string>();
      let self = false;
      for (;;) {
        const gap = space();
        if (s[i] === '>') { i++; break; }
        if (s[i] === '/' && s[i + 1] === '>') { i += 2; self = true; break; }
        if (!gap) no(MALFORMED);
        const a = name(); space();
        if (s[i++] !== '=') no(MALFORMED);
        space();
        const q = s[i++];
        if (q !== '"' && q !== "'") no(MALFORMED);
        const e = until(q!, i), v = s.slice(i, e);
        if (v.includes('<') || attrs.has(a)) no(MALFORMED);
        attrs.set(a, decode(v.replace(/[\t\n\r]/g, ' '))); i = e + 1;
      }
      open(raw, attrs, self);
    }
  }
  if (stack.length || !rootSeen) no(rootSeen ? MALFORMED : 'it has no <svg> in it');
  unfolded(top, ids, (it) => it.uses, MAX_UNFOLDED);
  unfolded(top, ids, (it) => [...it.uses, ...it.refs], MAX_REFERENCED);
  return out.join('');

  function close(el: (typeof stack)[number]): void {
    if (el.tag === 'style') out.push(escape(css(el.css.join(''))));
    if (el.tag) out.push(`</${el.tag}>`);
  }

  function open(raw: string, attrs: Map<string, string>, self: boolean): void {
    const parent = stack[stack.length - 1];
    if (!parent && rootSeen) no(MALFORMED);
    if (++elements > MAX_ELEMENTS || stack.length >= MAX_DEPTH) no('it is too complex');
    let ns = parent?.ns ?? new Map([['xml', XML_NS]]);
    for (const [k, v] of attrs) {
      if (k !== 'xmlns' && !k.startsWith('xmlns:')) continue;
      if (ns === parent?.ns) ns = new Map(ns);
      ns.set(k === 'xmlns' ? '' : k.slice(6), v);
    }
    const split = (n: string): [string | undefined, string] => {
      const [p, l] = n.includes(':') ? n.split(':') as [string, string] : ['', n];
      if (p && !ns.has(p)) no(MALFORMED);
      return [ns.get(p), l];
    };
    const [space, local] = split(raw);
    if (!rootSeen) {
      if (local !== 'svg' || space !== SVG_NS) no('its first element is not an <svg> in the SVG namespace');
      rootSeen = true;
    }
    const l = local.toLowerCase();
    if (l === 'script' || l === 'handler' || l === 'listener') no(SCRIPT);
    if (l === 'foreignobject' || ['iframe', 'object', 'embed', 'html'].includes(l)) no('it contains foreignObject or web page content');
    const item: Item = { children: [], uses: [], refs: [] };
    let tag: string | null = null;
    if (parent && parent.tag === null) tag = null;
    else if (space === SVG_NS && KEEP.has(local)) tag = local;
    else if (space === SVG_NS && !LEAVE_OUT.has(local)) no('it contains an element that is not part of a normal SVG');
    if (parent?.tag === 'style') no(MALFORMED);
    if (tag === 'style' && !/^(?:|text\/css)$/i.test(attrs.get('type') ?? '')) tag = null;

    const keep: string[] = [];
    let link: string | undefined;
    for (const [k, v] of attrs) {
      if (k === 'xmlns' || k.startsWith('xmlns:')) continue;
      const [ans, al] = k.includes(':') ? split(k) : [undefined, k];
      if (/^on/i.test(al)) no(SCRIPT);                                    // also in parts that are left out
      if (al === 'href' && (ans === undefined || ans === XLINK)) { if (tag) link = ans === undefined || link === undefined ? href(v, tag) : link; continue; }
      if (!tag) continue;
      if (ans !== undefined) { if (ans === XML_NS && al === 'space') keep.push(` xml:space="${escape(v)}"`); continue; }
      if (DROP_ATTRS.test(k) || !/^[A-Za-z][A-Za-z0-9-]*$/.test(k)) continue;
      const clean = k === 'id' || k === 'class' ? v : k === 'style' || /url|script|[\\@]|\(\s*["']/i.test(v) ? css(v) : v;
      if (k === 'id') { if (!ids.has(v)) ids.set(v, item); }
      else for (const m of clean.matchAll(/url\(\s*["']?#([^\s"'()<>]+)/gi)) item.refs.push(m[1]!);
      keep.push(` ${k}="${escape(clean)}"`);
    }
    if (tag) {
      if (link !== undefined) { keep.push(` xlink:href="${escape(link)}"`); if (link[0] === '#') item.uses.push(link.slice(1)); }
      (parent?.item ?? top).children.push(item);
      out.push(`<${tag}${parent ? '' : ` xmlns="${SVG_NS}" xmlns:xlink="${XLINK}"`}${keep.join('')}>`);
    }
    const el = { raw, tag, ns, item, css: [] as string[] };
    if (self) close(el); else stack.push(el);
  }
}

export function safeSvg(file: Buffer): { ok: true; svg: string } | { ok: false; why: string } {
  if (file.length > SVG_MAX_BYTES) return { ok: false, why: `it is over ${SVG_MAX_BYTES / 1048576} MB` };
  try {
    let s: string;
    try { s = new TextDecoder('utf-8', { fatal: true }).decode(file); } catch { return no('it is not in UTF-8'); }
    if (BAD_CHARS.test(s)) no(MALFORMED);
    return { ok: true, svg: parse(s) };
  } catch (e) {
    return { ok: false, why: e instanceof Refused ? e.message : MALFORMED };
  }
}
