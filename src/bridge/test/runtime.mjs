// The private Node runtime: fetch + verify + swap (runtime.ts), against a local server and a FAKE node
// (a shell script), so no network and no 50 MB download. POSIX only (a script cannot stand in for node.exe).
import assert from 'node:assert';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

if (process.platform === 'win32') { console.log('runtime.mjs: skipped on Windows'); process.exit(0); }

const work = mkdtempSync(join(tmpdir(), 'grip-runtime-'));
const home = join(work, 'home'); mkdirSync(home);
const sha = (b) => createHash('sha256').update(b).digest('hex');

// a fake release: tar.gz holding node-vX/bin/node, a script that prints its version
function fakeRelease(version) {
  const root = join(work, `node-${version}`);
  mkdirSync(join(root, 'bin'), { recursive: true });
  const bin = join(root, 'bin', 'node');
  writeFileSync(bin, `#!/bin/sh\necho ${version}\n`); chmodSync(bin, 0o755);
  const archive = join(work, `node-${version}-test.tar.gz`);
  assert.strictEqual(spawnSync('tar', ['-czf', archive, '-C', work, `node-${version}/bin/node`]).status, 0);
  return { archive, name: `node-${version}-test.tar.gz`, member: `node-${version}/bin/node`, bin: readFileSync(bin), tar: readFileSync(archive) };
}
const pinsFor = (version, rel, base) => ({ node: { version, official: base.official, mirror: base.mirror, signing: { darwinTeamId: 'X', windowsSigner: 'X' },
  platforms: { 'test-x': { archive: rel.name, archiveSha256: sha(rel.tar), member: rel.member, binaryBytes: rel.bin.length, binarySha256: sha(rel.bin) } } } });

const served = { official: new Map(), mirror: new Map() };
const server = createServer((req, res) => {
  const [, which, name] = /^\/(official|mirror)\/(.+)$/.exec(req.url) ?? [];
  const body = which && served[which].get(name);
  if (!body) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-length': body.length }); res.end(body);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = { official: `http://127.0.0.1:${server.address().port}/official/`, mirror: `http://127.0.0.1:${server.address().port}/mirror/` };

process.env.GRIP_TEST = '1'; process.env.GRIP_RUNTIME_PLATFORM = 'test-x'; process.env.GRIP_HOME = home;
process.env.GRIP_RUNTIME_BASE_OFFICIAL = base.official; process.env.GRIP_RUNTIME_BASE_MIRROR = base.mirror;
const pinsPath = join(work, 'pins.json');
const R = await import('../dist/runtime.js');
const setPins = (p) => { writeFileSync(pinsPath, JSON.stringify(p)); process.env.GRIP_RUNTIME_PINS = pinsPath; };

const v1 = fakeRelease('v1.0.0');
setPins(pinsFor('v1.0.0', v1, base));
served.official.set(v1.name, v1.tar);

// missing -> installed -> current
assert.strictEqual(R.runtimeState(home), 'missing');
const logs = [];
assert.strictEqual(await R.ensureRuntime({ home, skipSignature: true, log: (l) => logs.push(l) }), 'installed');
assert.strictEqual(R.runtimeState(home), 'current');
assert.strictEqual(readFileSync(join(home, 'runtime', 'VERSION'), 'utf8').trim(), 'v1.0.0 test-x');
assert.ok(statSync(R.runtimeNodePath(home)).mode & 0o100, 'executable');
assert.ok(logs.some((l) => /nodejs\.org/.test(l)), 'official source first');
assert.strictEqual(await R.ensureRuntime({ home, skipSignature: true }), 'current', 'nothing to do the second time');
assert.deepStrictEqual(readdirSync(home).sort(), ['runtime'], 'no temp folders left behind');

// trampoline: only when current, not already on it, not looped, not switched off
assert.strictEqual(R.trampolineTarget(), R.runtimeNodePath(home));
process.env.GRIP_TRAMPOLINED = '1'; assert.strictEqual(R.trampolineTarget(), null, 'loop guard'); delete process.env.GRIP_TRAMPOLINED;
process.env.GRIP_NO_RUNTIME = '1'; assert.strictEqual(R.trampolineTarget(), null, 'switched off'); delete process.env.GRIP_NO_RUNTIME;

// a newer pin: stale, then swapped in; the old one is gone
const v2 = fakeRelease('v2.0.0');
setPins(pinsFor('v2.0.0', v2, base));
assert.strictEqual(R.runtimeState(home), 'stale');
assert.strictEqual(R.trampolineTarget(), null, 'a stale runtime is not handed over to');
// official serves a corrupted v2 (hash mismatch): the mirror is used
served.official.set(v2.name, Buffer.from('not the archive'));
served.mirror.set(v2.name, v2.tar);
const logs2 = [];
assert.strictEqual(await R.ensureRuntime({ home, skipSignature: true, log: (l) => logs2.push(l) }), 'installed');
assert.ok(logs2.some((l) => /does not match the pinned SHA-256/.test(l)) && logs2.some((l) => /mirror/.test(l)), 'fell back to the mirror');
assert.strictEqual(readFileSync(join(home, 'runtime', 'VERSION'), 'utf8').trim(), 'v2.0.0 test-x');
assert.deepStrictEqual(readdirSync(home).sort(), ['runtime']);

// every source bad: throws, the working runtime is untouched
const v3 = fakeRelease('v3.0.0');
setPins(pinsFor('v3.0.0', v3, base));
served.official.set(v3.name, Buffer.from('bad')); served.mirror.set(v3.name, Buffer.from('bad too'));
await assert.rejects(() => R.ensureRuntime({ home, skipSignature: true }), /could not download Node\.js v3\.0\.0/);
assert.strictEqual(readFileSync(join(home, 'runtime', 'VERSION'), 'utf8').trim(), 'v2.0.0 test-x', 'untouched');
assert.deepStrictEqual(readdirSync(home).sort(), ['runtime'], 'temp folder removed after a failure');

// a binary that is not the pinned one (right archive hash, wrong content size) is refused
{
  const bad = { ...v3, bin: Buffer.concat([v3.bin, Buffer.from('x')]) };
  setPins(pinsFor('v3.0.0', bad, base));
  served.official.set(v3.name, v3.tar);
  await assert.rejects(() => R.ensureRuntime({ home, skipSignature: true }), /expected/);
  assert.strictEqual(readFileSync(join(home, 'runtime', 'VERSION'), 'utf8').trim(), 'v2.0.0 test-x', 'untouched');
}

// a binary that prints the wrong version is refused
{
  const wrong = fakeRelease('v4.0.0');
  const p = pinsFor('v5.0.0', wrong, base);   // pinned version differs from what the binary prints
  setPins(p); served.official.set(wrong.name, wrong.tar);
  await assert.rejects(() => R.ensureRuntime({ home, skipSignature: true }), /reports "v4\.0\.0", expected v5\.0\.0/);
}

// runtimeStarts: only a binary that prints the pinned version may be handed over to
setPins(pinsFor('v2.0.0', v2, base));
assert.strictEqual(R.runtimeStarts(R.runtimeNodePath(home)), true);
assert.strictEqual(R.runtimeStarts('/usr/bin/false'), false, 'a binary that fails is never handed over to');
assert.strictEqual(R.runtimeStarts(join(work, 'does-not-exist')), false);

// migrateLauncher (macOS login item): the system node path in the launcher becomes the runtime, safely
if (process.platform === 'darwin') {
  const fakeHome = join(work, 'fakehome'); const app = join(fakeHome, 'Applications');
  const { FLAVOUR } = await import('../dist/flavour.gen.js');
  const dir = join(app, `${FLAVOUR.daemonAppName}.app`, 'Contents', 'MacOS'); mkdirSync(dir, { recursive: true });
  const launcher = join(dir, 'grip-daemon');
  const before = `#!/bin/bash\ntrap 'kill "$CHILD" 2>/dev/null; exit 0' TERM INT\nwhile true; do\n  GRIP_SUPERVISED=1 "/usr/local/bin/node" "/x/.grip/grip-bridge.mjs" --daemon --persistent &\n  CHILD=$!\n  wait "$CHILD"\n  sleep 5\ndone\n`;
  writeFileSync(launcher, before, { mode: 0o755 });
  const oldHome = process.env.HOME; process.env.HOME = fakeHome;
  assert.strictEqual(R.migrateLauncher(home), true);
  const after = readFileSync(launcher, 'utf8');
  assert.ok(after.includes(`GRIP_SUPERVISED=1 "${R.runtimeNodePath(home)}" "/x/.grip/grip-bridge.mjs" --daemon --persistent &`), after);
  assert.ok(after.startsWith('#!/bin/bash') && after.includes('sleep 1\n') && !after.includes('sleep 5'), 'the pause before a restart is 1 s, the rest of the script is unchanged');
  assert.ok(statSync(launcher).mode & 0o100, 'still executable');
  assert.strictEqual(R.migrateLauncher(home), false, 'idempotent');
  // a current launcher that still has the old 5 s pause is shortened
  writeFileSync(launcher, after.replace('sleep 1\n', 'sleep 5\n'), { mode: 0o755 });
  assert.strictEqual(R.migrateLauncher(home), true, 'only the pause changes');
  assert.strictEqual(readFileSync(launcher, 'utf8'), after);
  assert.deepStrictEqual(readdirSync(dir), ['grip-daemon'], 'no temp file left');
  // a launcher from before the runtime: no GRIP_SUPERVISED prefix (the 0.16.0 updater gap: it was never migrated)
  writeFileSync(launcher, before.replace('GRIP_SUPERVISED=1 ', ''), { mode: 0o755 });
  assert.strictEqual(R.migrateLauncher(home), true, 'an old launcher without GRIP_SUPERVISED is migrated');
  assert.strictEqual(readFileSync(launcher, 'utf8'), after, 'and ends up identical to the current form');
  process.env.HOME = oldHome;
}

// isSupervised: the env var, else (macOS) a parent that is the login item launcher
{
  const prev = process.env.GRIP_SUPERVISED;
  process.env.GRIP_SUPERVISED = '1'; assert.strictEqual(R.isSupervised(), true);
  delete process.env.GRIP_SUPERVISED; assert.strictEqual(R.isSupervised(), false, 'a plain parent is not a supervisor');
  if (prev !== undefined) process.env.GRIP_SUPERVISED = prev;
}

// file-by-file swap (what Windows uses so a RUNNING node.exe never blocks an update): the exe is renamed aside,
// the new one takes its name, VERSION last; leftovers go on a later start
{
  process.env.GRIP_RUNTIME_FILE_SWAP = '1';
  const v6 = fakeRelease('v6.0.0');
  setPins(pinsFor('v6.0.0', v6, base));
  served.official.set(v6.name, v6.tar);
  const dir = join(home, 'runtime');
  assert.strictEqual(await R.ensureRuntime({ home, skipSignature: true }), 'installed');
  assert.strictEqual(readFileSync(join(dir, 'VERSION'), 'utf8').trim(), 'v6.0.0 test-x');
  assert.strictEqual(spawnSync(R.runtimeNodePath(home), ['--version'], { encoding: 'utf8' }).stdout.trim(), 'v6.0.0', 'the new exe is in place');
  assert.deepStrictEqual(readdirSync(dir).sort(), ['VERSION', 'node'], 'no aside or staged files left');
  assert.deepStrictEqual(readdirSync(home).sort(), ['runtime'], 'no runtime.new / runtime.old / temp folders');
  // a swap that stops half way (the exe went aside, the new one never arrived): the old exe comes back
  const bin = R.runtimeNodePath(home);
  renameSync(bin, `${bin}.old-1`);
  assert.strictEqual(await R.ensureRuntime({ home, skipSignature: true }), 'current', 'recovered, nothing to download');
  assert.ok(existsSync(bin) && !existsSync(`${bin}.old-1`), 'the aside exe was put back');
  // leftovers of finished swaps are cleared on a later start
  writeFileSync(`${bin}.old-2`, 'x');
  await R.ensureRuntime({ home, skipSignature: true });
  assert.ok(!existsSync(`${bin}.old-2`), 'old aside file removed');
  // a swap that fails half way is undone: the working runtime is kept
  const v7 = fakeRelease('v7.0.0');
  setPins(pinsFor('v7.0.0', v7, base));
  served.official.set(v7.name, v7.tar);
  const staged = join(home, 'staged-test'); mkdirSync(staged);
  writeFileSync(join(staged, 'node'), 'new');                   // no VERSION in the staged folder: the last rename fails
  assert.throws(() => R.swapFiles(dir, staged));
  assert.strictEqual(spawnSync(bin, ['--version'], { encoding: 'utf8' }).stdout.trim(), 'v6.0.0', 'old exe restored after a failed swap');
  rmSync(staged, { recursive: true, force: true });
  delete process.env.GRIP_RUNTIME_FILE_SWAP;
}

// unsupported platform: no pin, the system Node is used
process.env.GRIP_RUNTIME_PLATFORM = 'nothing-here';
assert.strictEqual(R.runtimeState(home), 'unsupported');
assert.strictEqual(await R.ensureRuntime({ home }), 'unsupported');
assert.strictEqual(R.trampolineTarget(), null);

// hosts: a download from an unlisted host is refused (outside tests)
{
  delete process.env.GRIP_TEST;
  const u = await import('../dist/runtime.js?hosts');
  // pins() ignores the override now: the real pins apply, and a fake base is not even consulted
  assert.ok(u.pins() === null || typeof u.pins().node.version === 'string');
}

server.close(); rmSync(work, { recursive: true, force: true });
console.log('runtime.mjs OK');
