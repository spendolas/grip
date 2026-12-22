// Which node the front runs on (front-node.ts): off Windows the daemon's own; on Windows its own copy, replaced
// (with the front stopped first) when the daemon's Node changes. Windows is simulated here with a fake node file.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const { frontNodePath } = await import('../dist/front-node.js');
const dir = mkdtempSync(join(tmpdir(), 'grip-fn-'));
const home = join(dir, 'home');
const fakeNode = join(dir, 'node-a'); writeFileSync(fakeNode, 'node A, 12 bytes');
const base = { home, execPath: fakeNode, version: 'v24.1.0', win: true };
let running = false; const stops = [];
const io = { frontRunning: async () => running, stopFront: () => { stops.push('stop'); running = false; } };

// not Windows: the daemon's own node, nothing copied
assert.equal(await frontNodePath({ ...base, win: false, ...io }), fakeNode);
assert.ok(!existsSync(join(home, 'front')));

// Windows, first start: a copy in <home>/front/
const exe = join(home, 'front', 'node.exe');
assert.equal(await frontNodePath({ ...base, ...io }), exe);
assert.equal(readFileSync(exe, 'utf8'), 'node A, 12 bytes');
assert.deepEqual(stops, []);

// same node again: reused, not copied again
writeFileSync(exe, 'marker');
assert.equal(await frontNodePath({ ...base, ...io }), exe);
assert.equal(readFileSync(exe, 'utf8'), 'marker', 'an up-to-date copy is left alone');

// the pinned Node changed while a front runs from the copy: it is stopped, then the copy is replaced
writeFileSync(fakeNode, 'node B, a different size');
running = true;
assert.equal(await frontNodePath({ ...base, version: 'v24.2.0', ...io }), exe);
assert.deepEqual(stops, ['stop'], 'the front was stopped before its file was replaced');
assert.equal(readFileSync(exe, 'utf8'), 'node B, a different size');
assert.equal(readFileSync(join(home, 'front', 'VERSION'), 'utf8').trim(), `v24.2.0 ${'node B, a different size'.length}`);
assert.ok(!existsSync(`${exe}.new`), 'no temp file left');

// a copy that cannot be made falls back to the daemon's node instead of failing
const logs = [];
assert.equal(await frontNodePath({ ...base, home: join(fakeNode, 'not-a-dir'), version: 'v25', ...io, log: (l) => logs.push(l) }), fakeNode);
assert.ok(logs.some((l) => /could not prepare/.test(l)));

rmSync(dir, { recursive: true, force: true });
console.log('front-node.mjs: OK');
