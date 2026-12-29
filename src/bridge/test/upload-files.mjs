// upload_image_from_path with one and many files: what counts as a real image or a safe SVG, that nothing of a refused
// file (its error included) gets out, the limits, and the real plugin code placing the SVG layers in one call.
import assert from 'node:assert';
import { deflateSync } from 'node:zlib';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'grip-upload-')));
process.env.HOME = process.env.USERPROFILE = home;
delete process.env.GRIP_ALLOW_ANY_PATH; delete process.env.GRIP_ALLOWED_DIRS;
const { realImage } = await import('../dist/real-image.js');
const { safeSvg } = await import('../dist/safe-svg.js');
const { uploadFiles } = await import('../dist/upload-files.js');
const { TOOLS, baseInputSchema } = await import('../dist/tools.js');
const { fakeFigma } = await import('./_fake-figma.mjs');

// ---- small real files
const crc = (b) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; } return ~c >>> 0; };
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0); return b; };
const chunk = (t, d = Buffer.alloc(0)) => { const td = Buffer.concat([Buffer.from(t, 'latin1'), d]); return Buffer.concat([u32(d.length), td, u32(crc(td))]); };
const PNG_HEAD = Buffer.from('89504e470d0a1a0a', 'hex');
const ihdr = (w, h) => chunk('IHDR', Buffer.concat([u32(w), u32(h), Buffer.from([8, 0, 0, 0, 0])]));
const png = (w = 3, h = 2) => Buffer.concat([PNG_HEAD, ihdr(w, h), chunk('IDAT', deflateSync(Buffer.alloc((w + 1) * h))), chunk('IEND')]);
const jpg = Buffer.from('ffd8ffe000104a46494600010100000100010000ffc0000b080002000301011100ffda0008010100003f00d2ff00cfd0ffd9', 'hex');
const gif = Buffer.from('47494638396101000100800000000000ffffff21f90401000000002c00000000010001000002024401003b', 'hex');
const webp = Buffer.from('UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==', 'base64');

for (const [type, b, w, h] of [['png', png(), 3, 2], ['jpeg', jpg, 3, 2], ['gif', gif, 1, 1], ['webp', webp, 1, 1]]) {
  assert.deepStrictEqual(realImage(b), { type, width: w, height: h, end: b.length }, `a real ${type}`);
  assert.strictEqual(realImage(Buffer.concat([b, Buffer.from('SECRET')]))?.end, b.length, `${type}: what follows the image is not part of it`);
  for (let n = 0; n < b.length; n++) assert.strictEqual(realImage(b.subarray(0, n)), null, `${type} cut off after ${n} bytes`);
  const mask = Buffer.concat([b.subarray(0, 12), Buffer.from('-----BEGIN PRIVATE KEY-----\nSECRET SECRET SECRET SECRET\n')]);
  assert.strictEqual(realImage(mask), null, `text behind the first bytes of a ${type}`);
}
{ const bad = png(); bad[20] ^= 1; assert.strictEqual(realImage(bad), null, 'a damaged PNG'); }
assert.strictEqual(realImage(Buffer.concat([PNG_HEAD, ihdr(3, 2), chunk('IEND')])), null, 'a PNG without a picture');
assert.strictEqual(realImage(png(0, 2)), null, 'no width');

// ---- SVG
const NS = 'xmlns="http://www.w3.org/2000/svg"';
const S = (inner, attrs = '') => `<svg ${NS} ${attrs}>${inner}</svg>`;
const ok = (s) => { const r = safeSvg(Buffer.from(s)); assert.ok(r.ok, `${r.why}: ${s.slice(0, 120)}`); return r.svg; };
const no = (s, why, label = String(s).slice(0, 90)) => {
  const r = safeSvg(Buffer.isBuffer(s) ? s : Buffer.from(s));
  assert.ok(!r.ok, `must be refused: ${label}`); assert.match(r.why, why, label); assert.doesNotMatch(r.why, /SECRET/);
};
{
  const out = ok(`\ufeff<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<!-- Generator: SECRET --><!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">
<svg ${NS} xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:i="http://ns.inkscape.org/x" viewBox="0 0 24 24" i:version="SECRET" data-x="SECRET">
<title>SECRET</title><metadata><rdf xmlns="urn:x">SECRET</rdf></metadata><i:view a="SECRET"><b/></i:view><?foo SECRET?>
<defs><linearGradient id="g"><stop offset="0" stop-color="#f00"/></linearGradient><style><![CDATA[ .a > .b { fill: url(#g) } /* SECRET */ ]]></style></defs>
SECRET<g class="a"><path id="p" d="M0 0L10 10" fill="url(#g)" style="stroke:#000"/></g><use xlink:href="#p" x="2"/>
<text x="1">Fish &amp; chips &lt;3 &#x41;</text></svg>`);
  assert.doesNotMatch(out, /SECRET|<!|<\?|inkscape/, 'only what is drawn goes on');
  for (const part of ['viewBox="0 0 24 24"', 'd="M0 0L10 10"', 'fill="url(#g)"', 'xlink:href="#p"', 'Fish &amp; chips &lt;3 A', '.a &gt; .b { fill: url(#g) }', '<stop offset="0" stop-color="#f00"></stop>']) assert.ok(out.includes(part), part);
  assert.strictEqual(ok(out), out, 'the new text reads the same again');
  assert.ok(ok(`<s:svg xmlns:s="http://www.w3.org/2000/svg"><s:rect width="1"/></s:svg>`).includes('<rect width="1">'), 'a prefix for SVG itself');
}
const embedded = `data:image/png;base64,${Buffer.concat([png(), Buffer.from('SECRET')]).toString('base64')}`;
assert.ok(ok(S(`<image href="${embedded}"/>`)).includes(`data:image/png;base64,${png().toString('base64')}"`), 'a real picture inside stays, without what follows it');

for (const s of ['', 'SECRET', '{"key":"SECRET"}', '-----BEGIN PRIVATE KEY-----SECRET', '<svg', `<svg ${NS}>`, `<svg ${NS}></svgx>`, `<svg ${NS}/>SECRET`, `<svg ${NS}/><svg ${NS}/>`, `SECRET<svg ${NS}/>`,
  S('<g></svg>'), S('<rect a="1" a="2"/>'), S('<rect a=1/>'), S('<rect a/>'), S('<rect a="<"/>'), S('<rect a="1"b="2"/>'), S('<x:rect/>'), S('a & b'), S('&#0;'), S('&#xD800;'), S('<!-- a -- b -->'), S('<g ]]>'), S(']]>'), S('<?xml version="1.0"?>'), S('\u0001')]) no(s, /well-formed|no <svg>/);
no('<html xmlns="http://www.w3.org/1999/xhtml">SECRET</html>', /first element/);
no('<svg><rect/></svg>', /namespace/);
no(Buffer.from([0x3c, 0x73, 0xff, 0xfe]), /UTF-8/, 'broken UTF-8');
no(Buffer.from('\ufeff' + S(''), 'utf16le'), /UTF-8/, 'UTF-16');
no(`<?xml version="1.0" encoding="UTF-7"?>${S('')}`, /UTF-8/);
for (const s of [`<!DOCTYPE svg [<!ENTITY x "SECRET">]>${S('&x;')}`, `<!DOCTYPE svg SYSTEM "file:///etc/passwd">${S('')}`, `<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://evil.example/x.dtd">${S('')}`, `<!DOCTYPE html>${S('')}`, `<!DOCTYPE svg><!DOCTYPE svg>${S('')}`]) no(s, /declares entities/);
for (const s of [S('&nbsp;'), S('<text>&SECRET;</text>'), S('<rect fill="&x;"/>'), S('&toString;')]) no(s, /entities/);
for (const s of [S('<script>SECRET</script>'), S('<script href="x.js"/>'), S('<SCRIPT/>'), S('<x:script xmlns:x="urn:y"/>'), S('<metadata><script/></metadata>'), S('<rect onclick="SECRET"/>'), S('<g ONLOAD="x"/>'), S('', 'onload="x"'), S('<title onclick="x"/>'),
  S('<a href="javascript:SECRET"/>'), S('<a href=" jAvascript&#58;x"/>'), S('<a href="java&#9;script:x"/>').replace('&#9;', ''), S('<rect style="width:expression(1)"/>'), S('<rect fill="javascript:url(#a)"/>')]) no(s, /script/);
for (const s of [S('<foreignObject><p/></foreignObject>'), S('<x:foreignobject xmlns:x="urn:y"/>'), S('<iframe/>'), S('<metadata><html xmlns="http://www.w3.org/1999/xhtml"/></metadata>')]) no(s, /foreignObject/);
no(S('<audio/>'), /not part of a normal SVG/);
for (const s of [S('<image href="https://evil.example/SECRET.png"/>'), S('<image href="file:///etc/passwd"/>'), S('<image href="/etc/passwd"/>'), S('<use href="other.svg#a"/>'), S('<use href="//evil.example/#a"/>'), S('<use href="data:image/svg+xml;base64,AAAA"/>'), S('<image href="data:text/html;base64,AAAA"/>'), S('<a href="https://example.com"/>'),
  S('<image xmlns:q="http://www.w3.org/1999/xlink" q:href="http://evil.example/a"/>'), S('<rect fill="url(http://evil.example/#a)"/>'), S('<rect style="fill:url(\'https://evil.example\')"/>'), S('<rect fill="URL( //evil.example )"/>'), S('<rect style="fill:u/**/rl(x);a:url(x)"/>'),
  S('<style>@import "https://evil.example/a.css";</style>'), S('<style>@font-face{src:url(https://evil.example)}</style>'), S('<style>a{background:image-set("x" 1x)}</style>'), `<?xml-stylesheet href="https://evil.example"?>${S('')}`]) no(s, /outside the file/);
for (const s of [S('<style>a{fill:\\75rl(x)}</style>'), S('<rect style="fill:\\75rl(x)"/>'), S('<rect fill="\\75rl(x)"/>'), S('<style>a{} /* SECRET</style>')]) no(s, /styles/);
no(S(`<image href="data:image/png;base64,${Buffer.from('SECRET not a picture at all').toString('base64')}"/>`), /not a real image/);
for (const s of [S('<g id="a"><use href="#a"/></g>'), S('<g id="a"><use href="#b"/></g><g id="b"><use href="#a"/></g>'), S('<pattern id="a"><rect fill="url(#a)"/></pattern>')]) no(s, /refers to itself/);
no(S('<g>'.repeat(200) + '</g>'.repeat(200)), /too complex/, 'very deep');
no(S('<g/>'.repeat(10001)), /too complex/, 'very many elements');
no(S(Array.from({ length: 12 }, (_, i) => `<g id="l${i}">${i ? `<use href="#l${i - 1}"/>`.repeat(10) : '<rect/>'}</g>`).join('')), /too complex/, 'a small file that unfolds into billions of layers');
no(Buffer.alloc(1024 * 1024 + 1, 32), /over 1 MB/, 'too big');
{ // files made to be slow to check
  const t = Date.now(), M = 1024 * 1024 - 400;
  for (const s of [S(`<style>${'/* '.repeat(M / 3)}</style>`), S(`<style>${'url('.repeat(M / 4)}</style>`), S(`<style>url(${' '.repeat(M)}</style>`), S('&'.repeat(M)), '<'.repeat(M), S(`<rect ${'a '.repeat(M / 2)}/>`), S(`<rect fill="${'url(#'.repeat(M / 5)}"/>`), S(`<image href="data:image/png;base64,${'A'.repeat(M)}"/>`)]) assert.ok(!safeSvg(Buffer.from(s)).ok);
  assert.ok(Date.now() - t < 4000, `checked quickly (${Date.now() - t} ms)`);
}

// ---- the tool: real files, the real plugin code
const file = (name, data) => { const p = join(home, name); writeFileSync(p, data); return p; };
const f = fakeFigma();
f.figma.createImage = (b) => { if (b.length > 5000) throw new Error('Image is too large'); return { hash: `h${b.length}` }; };
f.figma.base64Decode = (s) => new Uint8Array(Buffer.from(s, 'base64'));
const sent = [];
const run = async (a, request) => {
  sent.length = 0;
  const r = await uploadFiles(a, request ?? (async (m, p) => { sent.push([m, p]); return f.call(m, p); }), async () => {});
  const text = r.content[0].text; let json; try { json = JSON.parse(text); } catch { /* error text */ }
  return { isError: !!r.isError, text, json };
};
const schema = TOOLS.find((t) => t.name === 'upload_image_from_path').schema;
assert.ok(schema.safeParse({ path: 'a' }).success && schema.safeParse({ paths: ['a'] }).success);
for (const bad of [{}, { path: 'a', paths: ['b'] }, { paths: [] }, { paths: Array(51).fill('a') }]) assert.ok(!schema.safeParse(bad).success, JSON.stringify(bad).slice(0, 60));

const a = file('a.png', Buffer.concat([png(), Buffer.from('SECRET')])), b = file('b.jpg', jpg);
const star = file('Star icon.svg', S('<path d="M0 0"/><!--SECRET-->')), dot = file('dot.SVG', S('<circle r="1"/>'));
let r = await run({ path: a });
assert.deepStrictEqual(r.json, { imageHash: `h${png().length}`, bytesLength: png().length, width: 3, height: 2 }, 'one image, as before');
assert.strictEqual(Buffer.from(sent[0][1].base64, 'base64').compare(png()), 0, 'what follows the image is not sent');

mkdirSync(join(home, '.ssh')); mkdirSync(join(home, 'folder.svg'));
const key = join(home, '.ssh', 'id.svg'); writeFileSync(key, 'SECRET');
const list = [a, star, file('fake.png', Buffer.concat([png().subarray(0, 40), Buffer.from('SECRET')])), file('fake.svg', 'SECRET <svg'), file('notes.txt', 'SECRET'), key, join(home, 'gone.png'), b, dot,
  file('no.svg', S('<g id="figma-says-no"/>')), join(home, 'folder.svg'), file('big.svg', S(' '.repeat(1024 * 1024))), file('large.png', png(300, 300).length > 5000 ? png(300, 300) : Buffer.concat([PNG_HEAD, ihdr(9, 9), chunk('IDAT', Buffer.alloc(6000)), chunk('IEND')]))];
if (process.platform !== 'win32') { const p = join(home, 'link.svg'); symlinkSync(join(home, 'notes.txt'), p); list.push(p); }
r = await run({ paths: list, x: 10, y: 5 });
assert.ok(!r.isError, 'some worked');
assert.deepStrictEqual(r.json.files.map((x) => x.path), list, 'reported in the order given');
assert.strictEqual(r.json.done, 4); assert.strictEqual(r.json.failed, list.length - 4);
const why = Object.fromEntries(r.json.files.map((x) => [x.path.slice(home.length + 1).replace('\\', '/'), x.error]));
assert.match(why['fake.png'], /not a complete PNG/); assert.match(why['fake.svg'], /was not used/); assert.match(why['notes.txt'], /was not read/); assert.match(why['.ssh/id.svg'], /hidden/);
assert.match(why['gone.png'], /Failed to read/); assert.match(why['no.svg'], /Figma could not read/); assert.match(why['folder.svg'], /not a regular file/); assert.match(why['big.svg'], /over the 1 MB SVG limit/); assert.match(why['large.png'], /too large/);
if (process.platform !== 'win32') assert.match(why['link.svg'], /was not read/, 'the real file counts, not the name of the link');
assert.doesNotMatch(r.text + JSON.stringify(sent), /SECRET|U0VDUkVU/, 'nothing from a refused file gets out');
assert.strictEqual(sent.filter(([m]) => m === 'create_svg_layers').length, 1, 'all SVGs in one call: one undo step');
const [s1, s2] = [r.json.files[1], r.json.files[8]];
assert.strictEqual(s1.name, 'Star icon'); assert.strictEqual(s2.name, 'dot');
assert.deepStrictEqual([f.node(s1.nodeId).x, f.node(s1.nodeId).y, f.node(s2.nodeId).x], [10, 5, 10 + 24 + 40], 'side by side');
assert.strictEqual(f.page.children.length, 2, 'the one Figma refused left nothing behind');

const frame = f.add(f.page, 'FRAME', { name: 'Icons' });
r = await run({ path: star, parentId: frame.id });
assert.ok(r.json.nodeId && r.json.path === undefined && f.node(r.json.nodeId).parent === frame, 'one SVG, into a parent');
r = await run({ paths: [star, a], parentId: f.add(f.page, 'RECTANGLE', {}).id });
assert.match(r.json.files[0].error, /cannot contain children/); assert.ok(r.json.files[1].imageHash);
r = await run({ paths: [file('x.svg', 'x'), file('x.png', 'x')] });
assert.ok(r.isError && r.json.failed === 2, 'nothing worked: an error');
r = await run({ path: file('y.svg', 'SECRET') });
assert.ok(r.isError && !r.json && /not well-formed/.test(r.text) && sent.length === 0, 'one refused file: a plain error, Figma hears nothing');
r = await run({ path: star }, async () => undefined);
assert.match(r.text, /plugin_too_old/, 'a plugin without this method');

// room for 4 MB of SVG in one call
const heavy = Array.from({ length: 6 }, (_, i) => file(`h${i}.svg`, S(' '.repeat(900 * 1024))));
r = await run({ paths: heavy });
assert.deepStrictEqual(r.json.files.map((x) => /^not started/.test(x.error ?? '')), [false, false, false, false, true, true], 'the rest is reported as not started');

await assert.rejects(uploadFiles({ paths: [a, b] }, () => assert.fail('sent'), async () => { throw new Error('no window'); }), /no window/, 'no window: one error');
rmSync(home, { recursive: true, force: true });
console.log('upload-files.mjs: all checks passed');
