// Tests for scripts/package-release.mjs. Run: node --test scripts/package-release.test.mjs
// Packages the real build output into a temp dir (never into ./dist). Nothing
// generated is committed, so run `npm run build` first; `npm test` does.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync, statSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { inflateRawSync } from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { packageRelease, buildZip, crc32, checkLockstep, readLockstepVersions, readMinPluginVersion, readProtocolConstants, readPluginProtocolConstants, buildCompat, checkTokenFeaturesOff, PackageError } from './package-release.mjs';
import { REQUIRED_ASSETS, INSTALL_MARKER } from './release-gate.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SIG_ASSET = 'SHA256SUMS.txt.sig';   // made by scripts/sign-release.mjs, not by the packager
const sha = (b) => createHash('sha256').update(b).digest('hex');
const tmp = (p) => mkdtempSync(join(tmpdir(), p));

// A small pure-node zip reader (central directory), to verify the writer without `unzip`.
function readZip(buf) {
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(eocd >= 0, 'end-of-central-directory record');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out = {};
  for (let i = 0; i < count; i++) {
    assert.equal(buf.readUInt32LE(p), 0x02014b50, 'central header signature');
    const method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16);
    const csize = buf.readUInt32LE(p + 20);
    const usize = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28);
    const xlen = buf.readUInt16LE(p + 30);
    const clen = buf.readUInt16LE(p + 32);
    const attr = buf.readUInt32LE(p + 38) >>> 16;
    const lho = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nlen);
    assert.equal(buf.readUInt32LE(lho), 0x04034b50, 'local header signature');
    const ln = buf.readUInt16LE(lho + 26), lx = buf.readUInt16LE(lho + 28);
    const raw = buf.subarray(lho + 30 + ln + lx, lho + 30 + ln + lx + csize);
    assert.equal(method, 8);
    const data = inflateRawSync(raw);
    assert.equal(data.length, usize, `${name} size`);
    assert.equal(crc32(data), crc, `${name} crc`);
    out[name] = { data, mode: attr & 0o7777, type: attr & 0o170000 };
    p += 46 + nlen + xlen + clen;
  }
  return out;
}

test('crc32 known vector', () => {
  assert.equal(crc32(Buffer.from('123456789')), 0xcbf43926);
  assert.equal(crc32(Buffer.alloc(0)), 0);
});

test('a release never carries the Figma token features switched on', () => {
  const real = readFileSync(join(ROOT, 'bridge', 'grip-bridge.mjs'), 'utf8');
  checkTokenFeaturesOff(real);
  for (const bad of [real.replace('TOKEN_FEATURES = false', 'TOKEN_FEATURES = true'), real.replace('TOKEN_FEATURES = false', "TOKEN_FEATURES = process.env.X === '1'"), real.replace('TOKEN_FEATURES = false', 'OTHER = false'), real + '\nvar TOKEN_FEATURES2 = true;\n']) {
    assert.notEqual(bad, real);
    assert.throws(() => checkTokenFeaturesOff(bad), PackageError);
  }
});

test('lockstep: the repo has one version in all four places', () => {
  const v = readLockstepVersions(ROOT);
  assert.equal(Object.keys(v).length, 4);
  assert.equal(new Set(Object.values(v)).size, 1, JSON.stringify(v));
  assert.match(checkLockstep(ROOT), /^\d+\.\d+\.\d+/);
});

test('packages every release asset with correct names and sums', () => {
  const out = tmp('grip-pkg-');
  const r = packageRelease({ root: ROOT, out });
  assert.equal(r.version, checkLockstep(ROOT));
  // every required asset except the signature, which scripts/sign-release.mjs adds after packaging
  const packaged = REQUIRED_ASSETS.filter((n) => n !== SIG_ASSET);
  assert.deepEqual(readdirSync(out).sort(), [...packaged].sort(), 'exactly the gate\'s required assets, minus the signature');
  assert.ok(!existsSync(join(out, SIG_ASSET)), 'the packager does not sign');
  assert.deepEqual([...r.files].sort(), [...packaged].sort());

  // copies are byte-identical to the build output
  const same = {
    'THIRD-PARTY-NOTICES.txt': 'bridge/THIRD-PARTY-NOTICES.txt',
    'grip-bridge.mjs': 'bridge/grip-bridge.mjs',
    'grip-plugin-code.js': 'figma-plugin/code.js',
    'grip-plugin-ui.html': 'figma-plugin/ui.html',
    'grip-plugin-manifest.json': 'figma-plugin/manifest.json',
  };
  for (const [asset, src] of Object.entries(same)) {
    assert.ok(readFileSync(join(out, asset)).equals(readFileSync(join(ROOT, src))), `${asset} == ${src}`);
  }

  // SHA256SUMS.txt: `<sha256>  <name>` for every asset except itself, and every sum verifies
  const text = readFileSync(join(out, 'SHA256SUMS.txt'), 'utf8');
  assert.ok(text.endsWith('\n'));
  const lines = text.trim().split('\n');
  const expected = REQUIRED_ASSETS.filter((n) => n !== 'SHA256SUMS.txt' && n !== SIG_ASSET).sort();
  assert.deepEqual(lines.map((l) => l.split('  ')[1]), expected, 'sorted, every asset incl. the zip, not itself');
  for (const l of lines) {
    assert.match(l, /^[0-9a-f]{64}  \S+$/, 'sha256sum format (two spaces)');
    const [hash, name] = l.split('  ');
    assert.equal(sha(readFileSync(join(out, name))), hash, `${name} verifies`);
  }
  // and the system tool agrees, where it exists
  const tool = spawnSync('sha256sum', ['-c', 'SHA256SUMS.txt'], { cwd: out, encoding: 'utf8' });
  if (!tool.error) assert.equal(tool.status, 0, tool.stdout + tool.stderr);
  else {
    const shasum = spawnSync('shasum', ['-a', '256', '-c', 'SHA256SUMS.txt'], { cwd: out, encoding: 'utf8' });
    if (!shasum.error) assert.equal(shasum.status, 0, shasum.stdout + shasum.stderr);
  }
});

test('compat.json is generated from types.ts, and listed in SHA256SUMS.txt', () => {
  const out = tmp('grip-pkg-');
  const r = packageRelease({ root: ROOT, out });
  const compat = JSON.parse(readFileSync(join(out, 'compat.json'), 'utf8'));
  assert.deepEqual(Object.keys(compat), ['version', 'minPlugin', 'flavour', 'protocol', 'minPluginProtocol', 'minNode']);
  assert.equal(compat.version, r.version);
  assert.equal(compat.minPlugin, readMinPluginVersion(ROOT));
  assert.equal(compat.flavour, JSON.parse(readFileSync(join(ROOT, 'flavour', 'flavour.json'), 'utf8')).slug);
  assert.deepEqual(readProtocolConstants(ROOT), { protocol: compat.protocol, minPluginProtocol: compat.minPluginProtocol });
  assert.match(compat.minPlugin, /^\d+\.\d+\.\d+$/);
  assert.ok(readFileSync(join(out, 'compat.json'), 'utf8').endsWith('\n'));
  const sums = readFileSync(join(out, 'SHA256SUMS.txt'), 'utf8');
  assert.ok(sums.includes(`${sha(readFileSync(join(out, 'compat.json')))}  compat.json`), 'compat.json is in SHA256SUMS.txt');
  // the same bytes the updater would be handed; no hand-edited copy exists in the repo
  assert.ok(!existsSync(join(ROOT, 'compat.json')) && !existsSync(join(ROOT, 'bridge', 'compat.json')));
});

test('compat.json: refuses a missing or nonsensical MIN_PLUGIN_VERSION', () => {
  const r = scratchRoot();
  const t = join(r, 'src', 'bridge', 'src', 'types.ts');
  const orig = readFileSync(t, 'utf8');
  writeFileSync(t, orig.replace(/export const MIN_PLUGIN_VERSION = '[^']+';/, ''));
  assert.throws(() => packageRelease({ root: r, out: tmp('grip-pkg-') }), /MIN_PLUGIN_VERSION/);
  writeFileSync(t, orig.replace(/MIN_PLUGIN_VERSION = '[^']+'/, "MIN_PLUGIN_VERSION = '99.0.0'"));
  assert.throws(() => packageRelease({ root: r, out: tmp('grip-pkg-') }), /newer than this release/);
  writeFileSync(t, orig.replace(/MIN_PLUGIN_VERSION = '[^']+'/, "MIN_PLUGIN_VERSION = 'soon'"));
  assert.throws(() => packageRelease({ root: r, out: tmp('grip-pkg-') }), /not major\.minor\.patch/);
  assert.deepEqual(JSON.parse(buildCompat(ROOT, '1.2.3')), { version: '1.2.3', minPlugin: readMinPluginVersion(ROOT), flavour: 'grip', protocol: 1, minPluginProtocol: 1, minNode: 20 });
});

test('compat.json: the flavour claim and the protocol integers are derived, and required', () => {
  assert.deepEqual(JSON.parse(buildCompat(ROOT, '1.2.3')), { version: '1.2.3', minPlugin: '0.6.0', flavour: 'grip', protocol: 1, minPluginProtocol: 1, minNode: 20 });
  const r = scratchRoot();
  const t = join(r, 'src', 'bridge', 'src', 'types.ts');
  const orig = readFileSync(t, 'utf8');
  writeFileSync(t, orig.replace(/export const PROTOCOL_VERSION = \d+;/, ''));
  assert.throws(() => buildCompat(r, '1.2.3'), (e) => e instanceof PackageError && /PROTOCOL_VERSION/.test(e.message));
  writeFileSync(t, orig.replace(/export const MIN_PLUGIN_PROTOCOL = \d+;/, ''));
  assert.throws(() => buildCompat(r, '1.2.3'), (e) => e instanceof PackageError && /MIN_PLUGIN_PROTOCOL/.test(e.message));
  writeFileSync(t, orig.replace(/MIN_PLUGIN_PROTOCOL = \d+/, 'MIN_PLUGIN_PROTOCOL = 2'));
  assert.throws(() => buildCompat(r, '1.2.3'), /MIN_PLUGIN_PROTOCOL 2 is newer than PROTOCOL_VERSION 1/);
  writeFileSync(t, orig);
  // the claim is the flavour file's slug (another flavour's release claims that flavour)
  const f = join(r, 'flavour', 'flavour.json');
  writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, 'utf8')), slug: 'acme' }));
  assert.equal(JSON.parse(buildCompat(r, '1.2.3')).flavour, 'acme');
  rmSync(join(r, 'flavour'), { recursive: true });
  assert.throws(() => buildCompat(r, '1.2.3'), (e) => e instanceof PackageError && /flavour/.test(e.message));
});

test('the protocol integers on both sides must fit each other', () => {
  assert.deepEqual(readPluginProtocolConstants(ROOT), { protocol: 1, minBridgeProtocol: 1 });
  const r = scratchRoot();
  const types = join(r, 'src', 'bridge', 'src', 'types.ts');
  const code = join(r, 'src', 'plugin', 'code.ts');
  const t0 = readFileSync(types, 'utf8'), c0 = readFileSync(code, 'utf8');
  // the plugin this release ships speaks a protocol below what the bridge demands of plugins
  writeFileSync(types, t0.replace(/PROTOCOL_VERSION = \d+;/, 'PROTOCOL_VERSION = 2;').replace(/MIN_PLUGIN_PROTOCOL = \d+;/, 'MIN_PLUGIN_PROTOCOL = 2;'));
  assert.throws(() => buildCompat(r, '1.2.3'), (e) => e instanceof PackageError && /plugin PROTOCOL_VERSION 1/.test(e.message) && /MIN_PLUGIN_PROTOCOL 2/.test(e.message));
  writeFileSync(types, t0);
  // the bridge this release ships speaks a protocol below what the plugin demands of bridges
  writeFileSync(code, c0.replace(/const PROTOCOL_VERSION = \d+;/, 'const PROTOCOL_VERSION = 2;').replace(/const MIN_BRIDGE_PROTOCOL = \d+;/, 'const MIN_BRIDGE_PROTOCOL = 2;'));
  assert.throws(() => buildCompat(r, '1.2.3'), (e) => e instanceof PackageError && /bridge PROTOCOL_VERSION 1/.test(e.message) && /MIN_BRIDGE_PROTOCOL 2/.test(e.message));
  // a plugin constant that cannot be found
  writeFileSync(code, c0.replace(/const MIN_BRIDGE_PROTOCOL = \d+;/, ''));
  assert.throws(() => buildCompat(r, '1.2.3'), (e) => e instanceof PackageError && /MIN_BRIDGE_PROTOCOL in src\/plugin\/code\.ts/.test(e.message));
  writeFileSync(code, c0);
  assert.equal(JSON.parse(buildCompat(r, '1.2.3')).protocol, 1);
});

test('grip-install.zip has the install layout, contents and modes', () => {
  const out = tmp('grip-pkg-');
  packageRelease({ root: ROOT, out });
  const zip = readZip(readFileSync(join(out, 'grip-install.zip')));
  assert.deepEqual(Object.keys(zip), [
    'grip/THIRD-PARTY-NOTICES.txt',
    'grip/bootstrap-runtime.ps1',
    'grip/bootstrap-runtime.sh',
    'grip/bridge/grip-bridge.mjs',
    'grip/bridge/install.mjs',
    'grip/figma-plugin/code.js',
    'grip/figma-plugin/manifest.json',
    'grip/figma-plugin/ui.html',
    'grip/skills/grip/SKILL.md',
  ]);
  const want = {
    'grip/THIRD-PARTY-NOTICES.txt': 'bridge/THIRD-PARTY-NOTICES.txt',
    'grip/bridge/grip-bridge.mjs': 'bridge/grip-bridge.mjs',
    'grip/bridge/install.mjs': 'bridge/install.mjs',
    'grip/figma-plugin/code.js': 'figma-plugin/code.js',
    'grip/figma-plugin/manifest.json': 'figma-plugin/manifest.json',
    'grip/figma-plugin/ui.html': 'figma-plugin/ui.html',
    'grip/skills/grip/SKILL.md': 'skills/grip/SKILL.md',
  };
  for (const [name, src] of Object.entries(want)) assert.ok(zip[name].data.equals(readFileSync(join(ROOT, src))), name);
  // the bootstrap scripts carry the pins of flavour/runtime-pins.json and are executable where it matters
  const pins = JSON.parse(readFileSync(join(ROOT, 'flavour', 'runtime-pins.json'), 'utf8')).node;
  assert.equal(zip['grip/bootstrap-runtime.sh'].mode, 0o755);
  const sh = zip['grip/bootstrap-runtime.sh'].data.toString('utf8'), ps = zip['grip/bootstrap-runtime.ps1'].data.toString('utf8');
  for (const k of ['darwin-x64', 'darwin-arm64']) assert.ok(sh.includes(pins.platforms[k].archiveSha256) && sh.includes(pins.platforms[k].binarySha256), `sh pins ${k}`);
  assert.ok(ps.includes(pins.platforms['win-x64'].archiveSha256) && ps.includes(pins.platforms['win-x64'].binarySha256), 'ps1 pins');
  assert.ok(sh.includes(pins.version) && ps.includes(pins.version));
  { const f = join(tmp('grip-sh-'), 'b.sh'); writeFileSync(f, sh);
    if (process.platform !== 'win32') assert.equal(spawnSync('bash', ['-n', f]).status, 0, 'bootstrap-runtime.sh is valid shell'); }
  assert.equal(zip['grip/bridge/install.mjs'].mode, 0o755);
  assert.equal(zip['grip/bridge/grip-bridge.mjs'].mode, 0o755);
  assert.equal(zip['grip/figma-plugin/manifest.json'].mode, 0o644);
  assert.equal(zip['grip/bridge/install.mjs'].type, 0o100000, 'regular files');

  // a real unzip agrees, where one exists
  const dest = tmp('grip-unzip-');
  const u = spawnSync('unzip', ['-q', join(out, 'grip-install.zip'), '-d', dest], { encoding: 'utf8' });
  if (!u.error) {
    assert.equal(u.status, 0, u.stderr);
    assert.ok(readFileSync(join(dest, 'grip', 'bridge', 'install.mjs')).equals(readFileSync(join(ROOT, 'bridge', 'install.mjs'))));
    if (process.platform !== 'win32') assert.ok(statSync(join(dest, 'grip', 'bridge', 'install.mjs')).mode & 0o100, 'install.mjs stays executable');
    const t = spawnSync('unzip', ['-tq', join(out, 'grip-install.zip')], { encoding: 'utf8' });
    assert.equal(t.status, 0, t.stdout + t.stderr);
  }
});

test('the zip is deterministic', () => {
  const a = tmp('grip-pkg-'), b = tmp('grip-pkg-');
  packageRelease({ root: ROOT, out: a });
  packageRelease({ root: ROOT, out: b });
  for (const n of REQUIRED_ASSETS.filter((x) => x !== SIG_ASSET)) assert.ok(readFileSync(join(a, n)).equals(readFileSync(join(b, n))), `${n} identical across runs`);
});

test('an extracted zip is what the installer expects (release layout)', () => {
  // install.mjs looks for ../figma-plugin beside bridge/ — the zip must provide it.
  const out = tmp('grip-pkg-');
  packageRelease({ root: ROOT, out });
  const zip = readZip(readFileSync(join(out, 'grip-install.zip')));
  const names = Object.keys(zip);
  assert.ok(names.includes('grip/figma-plugin/manifest.json'));
  assert.ok(names.every((n) => n.startsWith('grip/bridge/') || n.startsWith('grip/figma-plugin/') || n.startsWith('grip/skills/') || n === 'grip/THIRD-PARTY-NOTICES.txt' || /^grip\/bootstrap-runtime\.(sh|ps1)$/.test(n)));
});

test('asset names agree with the updater (src/bridge/dist/update.js)', async (t) => {
  const distJs = join(ROOT, 'src', 'bridge', 'dist', 'update.js');
  if (!existsSync(distJs)) return t.skip('src/bridge/dist not compiled');
  const U = await import(pathToFileURL(distJs).href);
  for (const n of U.UPDATE_ASSET_NAMES) assert.ok(REQUIRED_ASSETS.includes(n), `updater downloads ${n}, which a release must carry`);
  // each plugin asset maps to the file the updater writes into ~/.grip/figma-plugin
  assert.deepEqual(
    Object.entries(U.PLUGIN_ASSETS).sort(),
    [['grip-plugin-code.js', 'code.js'], ['grip-plugin-manifest.json', 'manifest.json'], ['grip-plugin-ui.html', 'ui.html']],
  );
  assert.equal(U.ASSET_BRIDGE, 'grip-bridge.mjs');
  assert.equal(U.ASSET_SUMS, 'SHA256SUMS.txt');
  assert.equal(U.ASSET_COMPAT, 'compat.json');
  assert.equal(U.ASSET_SUMS_SIG, SIG_ASSET);
  // the updater and the gate must cut the same footer marker
  assert.equal(U.INSTALL_MARKER, INSTALL_MARKER);
  // ten release assets in all; the updater downloads eight of them (not the zip / the notices).
  // The installer is not among them: it ships only inside grip-install.zip.
  assert.equal(REQUIRED_ASSETS.length, 10);
  assert.deepEqual([...U.UPDATE_ASSET_NAMES].sort(), ['SHA256SUMS.txt', 'SHA256SUMS.txt.sig', 'compat.json', 'grip-bridge.mjs', 'grip-plugin-code.js', 'grip-plugin-manifest.json', 'grip-plugin-ui.html', 'grip-skill.md']);
  // the bridge pins at least one release public key (scripts/sign-release.mjs reads the same constant from source)
  assert.ok(U.RELEASE_PUBLIC_KEYS.length >= 1);
  // ...and those figma-plugin files all exist
  for (const local of Object.values(U.PLUGIN_ASSETS)) assert.ok(existsSync(join(ROOT, 'figma-plugin', local)), local);
});

// ---- failure modes, on a scratch copy of the inputs ----

function scratchRoot() {
  const r = tmp('grip-root-');
  for (const rel of ['bridge/grip-bridge.mjs', 'bridge/install.mjs', 'bridge/THIRD-PARTY-NOTICES.txt', 'figma-plugin/manifest.json', 'figma-plugin/code.js', 'figma-plugin/ui.html', 'skills/grip/SKILL.md',
    'src/bridge/src/types.ts', 'src/bridge/package.json', 'src/plugin/package.json', 'src/plugin/code.ts', 'flavour/flavour.json']) {
    mkdirSync(join(r, dirname(rel)), { recursive: true });
    cpSync(join(ROOT, rel), join(r, rel));
  }
  return r;
}

test('fails when the four version places disagree', () => {
  const r = scratchRoot();
  const p = join(r, 'src', 'plugin', 'package.json');
  writeFileSync(p, readFileSync(p, 'utf8').replace(/"version": "[^"]+"/, '"version": "9.9.9"'));
  assert.throws(() => packageRelease({ root: r, out: tmp('grip-pkg-') }), (e) => e instanceof PackageError && /version mismatch/.test(e.message) && /9\.9\.9/.test(e.message));
});

test('fails when a bundle is stale or missing', () => {
  const r = scratchRoot();
  const t = join(r, 'src', 'bridge', 'src', 'types.ts');
  const v = checkLockstep(r);
  // bump every version place but leave the bundles on the old version
  const bump = (file, re, to) => writeFileSync(file, readFileSync(file, 'utf8').replace(re, to));
  bump(t, /BRIDGE_VERSION = '[^']+'/, "BRIDGE_VERSION = '77.0.0'");
  bump(join(r, 'src', 'bridge', 'package.json'), /"version": "[^"]+"/, '"version": "77.0.0"');
  bump(join(r, 'src', 'plugin', 'package.json'), /"version": "[^"]+"/, '"version": "77.0.0"');
  bump(join(r, 'src', 'plugin', 'code.ts'), /const PLUGIN_VERSION = '[^']+'/, "const PLUGIN_VERSION = '77.0.0'");
  assert.notEqual(v, '77.0.0');
  assert.throws(() => packageRelease({ root: r, out: tmp('grip-pkg-') }), /does not contain version 77\.0\.0/);

  const r2 = scratchRoot();
  writeFileSync(join(r2, 'figma-plugin', 'ui.html'), '');
  // (an empty file still packages; a MISSING one does not)
  rmSync(join(r2, 'bridge', 'install.mjs'));
  assert.throws(() => packageRelease({ root: r2, out: tmp('grip-pkg-') }), /missing bridge\/install\.mjs/);

  // the notices file is generated by the build; a release without it must not package
  const r3 = scratchRoot();
  rmSync(join(r3, 'bridge', 'THIRD-PARTY-NOTICES.txt'));
  assert.throws(() => packageRelease({ root: r3, out: tmp('grip-pkg-') }), /missing bridge\/THIRD-PARTY-NOTICES\.txt; run `npm run build`/);
});

test('refuses to write into the repo root', () => {
  const r = scratchRoot();
  assert.throws(() => packageRelease({ root: r, out: r }), /repo root/);
});

test('buildZip rejects unsafe names', () => {
  assert.throws(() => buildZip([{ name: '../evil', data: Buffer.from('x') }]), PackageError);
  assert.throws(() => buildZip([{ name: '/abs', data: Buffer.from('x') }]), PackageError);
});

test('CLI: --print-version and a default run', () => {
  const script = join(ROOT, 'scripts', 'package-release.mjs');
  const v = execFileSync(process.execPath, [script, '--print-version'], { encoding: 'utf8' }).trim();
  assert.equal(v, checkLockstep(ROOT));
  const out = tmp('grip-cli-');
  const o = execFileSync(process.execPath, [script, '--out', out], { encoding: 'utf8' });
  assert.match(o, /grip-install\.zip/);
  assert.ok(existsSync(join(out, 'SHA256SUMS.txt')));
  const bad = spawnSync(process.execPath, [script, '--bogus'], { encoding: 'utf8' });
  assert.equal(bad.status, 1);
});

// Nothing a user downloads or runs may be a native binary. Gatekeeper warns about
// unsigned/unnotarized executables ("could not verify ... is free of malware"),
// and the only binary on a user's machine must be Node itself. esbuild is a
// build-time tool that runs in CI and on developer machines, never in a release.
test('no release asset (or file inside the zip) is a native executable', () => {
  const out = tmp('grip-nobin-');
  packageRelease({ root: ROOT, out });
  const MAGIC = [
    ['Mach-O', [0xfe, 0xed, 0xfa, 0xce]], ['Mach-O 64', [0xfe, 0xed, 0xfa, 0xcf]],
    ['Mach-O (le)', [0xce, 0xfa, 0xed, 0xfe]], ['Mach-O 64 (le)', [0xcf, 0xfa, 0xed, 0xfe]],
    ['Mach-O universal', [0xca, 0xfe, 0xba, 0xbe]], ['ELF', [0x7f, 0x45, 0x4c, 0x46]],
    ['Windows PE', [0x4d, 0x5a]], ['Windows PE (shortcut/zone)', [0x4c, 0x00, 0x00, 0x00]],
  ];
  const isNative = (buf) => MAGIC.find(([, m]) => m.every((b, i) => buf[i] === b))?.[0] ?? null;
  const zipName = 'grip-install.zip';
  for (const name of readdirSync(out)) {
    const buf = readFileSync(join(out, name));
    if (name === zipName) {
      for (const [inner, entry] of Object.entries(readZip(buf))) {
        const data = entry.data ?? entry;
        assert.equal(isNative(Buffer.from(data)), null, `${zipName}:${inner} is a native executable`);
      }
    } else {
      assert.equal(isNative(buf), null, `${name} is a native executable`);
    }
  }
  assert.ok(!readdirSync(out).some((n) => /esbuild/i.test(n)), 'esbuild is never a release asset');
});
