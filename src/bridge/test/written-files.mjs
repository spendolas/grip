// The list of files Grip writes for an agent, and the cleanup. Works in temporary folders with a stand-in Trash; the
// real one is only used on a throwaway disk image (macOS), in a temporary home (Linux) or on a CI machine (Windows).
import assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer as createNetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';

const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'grip-files-')));
process.on('exit', () => rmSync(root, { recursive: true, force: true }));
const user = join(root, 'user'), tmp = join(root, 'tmp'), out = join(user, 'Designs');
for (const d of [user, tmp, out]) mkdirSync(d);
process.env.HOME = process.env.USERPROFILE = user;
process.env.TMPDIR = process.env.TEMP = process.env.TMP = tmp;
process.env.GRIP_HOME = join(root, 'grip');
process.env.GRIP_NO_UPDATE_CHECK = '1';
setTimeout(() => { console.error('written-files.mjs: timed out'); process.exit(1); }, 100_000).unref();

const { writeForAgent, tempExportPath, listWritten, cleanWritten, sweepTemp, TEMP_DAYS } = await import('../dist/written-files.js');
const { trasherFor } = await import('../dist/trash.js');
const ledger = join(process.env.GRIP_HOME, 'written-files.jsonl');
const DAY = 24 * 3600_000;
const win = process.platform === 'win32';
const link = (target, path) => symlinkSync(target, path, win ? 'junction' : undefined);     // folders only on Windows

// a stand-in Trash: a folder
const bin = join(root, 'bin'); mkdirSync(bin);
let trashed = [];
const trash = async (paths) => paths.map((p, i) => { trashed.push(p); renameSync(p, join(bin, `${trashed.length}-${i}`)); return null; });
const find = async (p) => (await listWritten()).files.find((f) => f.path === p);
const reasons = (r) => Object.fromEntries((r.left ?? []).map((l) => [l.path, l.reason]));

// ---- 1. every write is listed: where, when, how big
{
  const a = join(out, 'a.png');
  const t0 = Date.now();
  assert.deepEqual(await writeForAgent(a, Buffer.from('hello')), { path: a, listed: true });
  const f = await find(a);
  assert.equal(f.bytes, 5); assert.equal(f.state, 'unchanged'); assert.ok(Date.parse(f.written) >= t0 - 1);
  assert.ok(!f.temporary && !f.deletedAfter, 'a file with a path is never temporary');
  if (!win) assert.equal(statSync(ledger).mode & 0o777, 0o600, 'the list is private');
  await assert.rejects(writeForAgent(a, Buffer.from('x')), /exists/);
  assert.equal(readFileSync(a, 'utf8'), 'hello', 'nothing is replaced without overwrite');
  await writeForAgent(a, Buffer.from('second'), { overwrite: true });
  const l = await listWritten();
  assert.equal(l.count, 1); assert.equal(l.totalBytes, 6); assert.equal(l.canBeCleaned, 1, "replacing Grip's own unchanged file: still Grip's");
  await Promise.all(Array.from({ length: 20 }, (_, i) => writeForAgent(join(out, `p${i}.svg`), Buffer.from(`${i}`))));
  assert.equal((await listWritten()).count, 21, 'parallel exports are all listed');
  console.log('ok   every write is listed');
}

// ---- 2. cleanup: only what Grip made and nobody changed, to the Trash
{
  const p = (n) => join(out, n);
  await assert.rejects(cleanWritten({}, trash), /paths.*or all:true/);
  assert.equal(trashed.length, 0);
  // changed since (same size, and even the same date)
  await writeForAgent(p('changed.png'), Buffer.from('aaaa'));
  const st = statSync(p('changed.png'));
  writeFileSync(p('changed.png'), 'bbbb'); utimesSync(p('changed.png'), st.atime, st.mtime);
  // somebody's own file that was replaced
  writeFileSync(p('mine.png'), 'my work');
  await writeForAgent(p('mine.png'), Buffer.from('grip'), { overwrite: true });
  // Grip's file, edited by the user, then replaced: theirs now
  await writeForAgent(p('edited.png'), Buffer.from('grip'));
  writeFileSync(p('edited.png'), 'user edit');
  await writeForAgent(p('edited.png'), Buffer.from('grip again'), { overwrite: true });
  // never written by Grip
  writeFileSync(p('foreign.png'), 'x');
  // a folder on the way became a link to somewhere else with an identical file
  mkdirSync(p('sub')); await writeForAgent(join(p('sub'), 'f.png'), Buffer.from('same'));
  mkdirSync(join(root, 'elsewhere')); writeFileSync(join(root, 'elsewhere', 'f.png'), 'same');
  rmSync(p('sub'), { recursive: true }); link(join(root, 'elsewhere'), p('sub'));
  // the user deleted this one
  await writeForAgent(p('gone.png'), Buffer.from('gone')); rmSync(p('gone.png'));
  // the file itself became a link to an identical one
  if (!win) {
    await writeForAgent(p('linked.png'), Buffer.from('same')); rmSync(p('linked.png')); symlinkSync(join(root, 'elsewhere', 'f.png'), p('linked.png'));
  }
  assert.equal((await find(p('gone.png'))).state, 'missing');
  assert.equal((await find(p('mine.png'))).replacedAnotherFile, true);

  const one = await cleanWritten({ paths: [p('a.png'), p('a.png'), p('foreign.png'), p('gone.png')] }, trash);
  assert.deepEqual(trashed, [p('a.png')], 'exactly the chosen file, once');
  assert.equal(one.movedToTrash, 1);
  assert.match(reasons(one)[p('foreign.png')], /not in the list/); assert.match(reasons(one)[p('gone.png')], /no longer there/);
  assert.equal(readFileSync(join(bin, '1-0'), 'utf8'), 'second', 'moved, not deleted');

  trashed = [];
  const all = await cleanWritten({ all: true }, trash);
  assert.equal(all.movedToTrash, 20); assert.ok(trashed.every((x) => /[\\/]p\d+\.svg$/.test(x)));
  const why = reasons(all);
  assert.match(why[p('changed.png')], /changed since/, 'same size and date, other content');
  assert.match(why[p('mine.png')], /replaced a file/); assert.match(why[p('edited.png')], /replaced a file/);
  assert.match(why[join(p('sub'), 'f.png')], /changed since/, 'no link is followed');
  if (!win) assert.match(why[p('linked.png')], /changed since/);
  for (const [f, text] of [['changed.png', 'bbbb'], ['mine.png', 'grip'], ['edited.png', 'grip again'], ['foreign.png', 'x']]) assert.equal(readFileSync(p(f), 'utf8'), text);
  assert.equal(readFileSync(join(root, 'elsewhere', 'f.png'), 'utf8'), 'same');
  assert.equal(await find(p('p1.svg')), undefined, 'what is in the Trash leaves the list');
  assert.ok(await find(p('mine.png')), 'what stays, stays listed');

  // no Trash: the file stays, stays listed, and the answer says why
  await writeForAgent(p('stay.png'), Buffer.from('stay'));
  const none = await cleanWritten({ paths: [p('stay.png')] }, trasherFor('sunos'));
  assert.equal(none.movedToTrash, 0); assert.match(reasons(none)[p('stay.png')], /no Trash for this location/);
  assert.ok(existsSync(p('stay.png')) && await find(p('stay.png')));
  if (!win) {
    // a hard link elsewhere is untouched when the listed name goes
    await writeForAgent(p('h.png'), Buffer.from('hard')); linkSync(p('h.png'), p('h-copy.png'));
    await cleanWritten({ paths: [p('h.png')] }, trash);
    assert.equal(readFileSync(p('h-copy.png'), 'utf8'), 'hard');
    // overwrite never writes through a link
    symlinkSync(p('foreign.png'), p('l.png'));
    await assert.rejects(writeForAgent(p('l.png'), Buffer.from('no'), { overwrite: true }), /not a regular file/);
    await assert.rejects(writeForAgent(p('l.png'), Buffer.from('no')), /exists/);
    assert.equal(readFileSync(p('foreign.png'), 'utf8'), 'x');
  }
  console.log('ok   cleanup: only unchanged files Grip created, no link followed, no Trash = the file stays');
}

// ---- 3. temporary exports
{
  const write = async (id, text) => { const p = await tempExportPath(id, 'png'); return (await writeForAgent(p, Buffer.from(text), { temp: true })).path; };
  const old = await write('1:2', 'old'), edited = await write('1:2', 'edited');
  assert.notEqual(old, edited, 'two exports in the same millisecond get two names');
  writeFileSync(edited, 'by the user');
  const named = join(tmp, 'grip-exports', 'named.png');
  await writeForAgent(named, Buffer.from('named'));              // the agent gave this path itself
  const stray = join(tmp, 'grip-exports', 'stray.png'); writeFileSync(stray, 'not from Grip');
  const f = await find(old);
  assert.equal(f.temporary, true); assert.equal(Date.parse(f.deletedAfter) - Date.parse(f.written), TEMP_DAYS * DAY);
  assert.equal(await sweepTemp(Date.now() + (TEMP_DAYS - 1) * DAY), 0);
  assert.ok(existsSync(old), 'not before its time');
  assert.equal(await sweepTemp(Date.now() + (TEMP_DAYS + 1) * DAY), 1);
  assert.ok(!existsSync(old), 'then it is deleted');
  for (const p of [edited, named, stray]) assert.ok(existsSync(p), `${p} stays`);
  assert.ok(existsSync(join(out, 'stay.png')), 'a file with a path is never swept');
  assert.equal(await find(old), undefined);
  console.log(`ok   temporary exports go after ${TEMP_DAYS} days, changed, named and foreign files stay`);
}

// ---- 4. a damaged list
{
  const n = (await listWritten()).files.length;
  writeFileSync(ledger, readFileSync(ledger, 'utf8') + '{"path":"/x","sha');
  await writeForAgent(join(out, 'after.png'), Buffer.from('1'));
  assert.equal((await listWritten()).files.length, n + 1, 'a cut-off line loses neither the rest nor the next one');
}

// ---- 5. through the tools: export_node lists what it writes, grip_update shows and cleans
{
  const { PluginBridge } = await import('../dist/ws-server.js');
  const { createSession } = await import('../dist/mcp-server.js');
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');
  const port = await new Promise((res) => { const s = createNetServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
  const bridge = new PluginBridge(port); await new Promise((r) => bridge.once('listening', r));
  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  await new Promise((ready) => ws.on('message', (d) => {
    const m = JSON.parse(d.toString());
    if (m.kind === 'welcome') { ws.send(JSON.stringify({ kind: 'hello', version: '0.18.0', fileKey: 'K1', fileName: 'F', currentPageId: '0:1', currentPageName: 'P' })); setTimeout(ready, 200); }
    else if (m.method === 'export_node') ws.send(JSON.stringify({ id: m.id, result: m.params.format === 'SVG' ? { format: 'SVG', data: '<svg/>' } : { format: m.params.format, data: Buffer.from('pixels').toString('base64') } }));
  }));
  const live = createSession(bridge); live.session.updateNoticeSent = true;
  const [ct, st] = InMemoryTransport.createLinkedPair(); await live.server.connect(st);
  const client = new Client({ name: 't', version: '0' }); await client.connect(ct);
  const call = async (name, args) => { const r = await client.callTool({ name, arguments: args }); return r.isError ? { error: r.content[0].text } : JSON.parse(r.content[0].text); };

  const named = join(out, 'tool.svg');
  assert.equal((await call('export_node', { nodeId: '1:2', format: 'SVG', path: named })).path, named);
  const temp = (await call('export_node', { nodeId: '1:2', format: 'PNG' })).path;
  const viaOnFile = join(out, 'on-file.png');
  await call('on_file', { file: 'K1', tool: 'export_node', args: { nodeId: '1:2', format: 'PNG', path: viaOnFile } });
  const inline = await call('export_node', { nodeId: '1:2', format: 'SVG' });
  assert.equal(inline.data, '<svg/>', 'an inline answer writes nothing');
  const l = await call('grip_update', { action: 'files' });
  const at = (p) => l.files.find((f) => f.path === realpathSync.native(p));
  assert.ok(at(named) && !at(named).temporary); assert.ok(at(viaOnFile)); assert.equal(at(temp).temporary, true);
  assert.match((await call('grip_update', { action: 'clean_files' })).error, /all:true/);
  assert.match((await call('grip_update', { action: 'clean_files', paths: ['/not/grips.png'] })).left[0].reason, /not in the list/);
  const need = await call('grip_capabilities', { need: 'which files did Grip write, clean up old exports' });
  assert.ok(need.needs.every((n) => n.tools.some((t) => t.name === 'grip_update')), 'the agent finds the tool in plain words');
  // the one place that writes for an agent stays the one place
  const src = readFileSync(new URL('../src/mcp-server.ts', import.meta.url), 'utf8') + readFileSync(new URL('../src/copy.ts', import.meta.url), 'utf8') + readFileSync(new URL('../src/snapshot.ts', import.meta.url), 'utf8');
  assert.ok(!/\b(?:writeFile|appendFile|createWriteStream|copyFile|writeFileSync)\b/.test(src), 'tool code writes files only through writeForAgent');
  await client.close(); ws.close(); bridge.close();
  console.log('ok   export_node lists its files; grip_update shows them');
}

// ---- 6. the real Trash
if (process.platform === 'darwin') {
  // a throwaway disk image has its own Trash, so nothing reaches the user's
  const img = join(root, 'd.dmg'), mnt = join(root, 'mnt');
  execFileSync('hdiutil', ['create', '-quiet', '-size', '3m', '-fs', 'HFS+', '-volname', 'GripTest', img]);
  execFileSync('hdiutil', ['attach', '-quiet', '-nobrowse', '-mountpoint', mnt, img]);
  try {
    const f = join(mnt, "it's a \"test\" $(x).png"), g = join(mnt, 'b.png');
    writeFileSync(f, 'one'); writeFileSync(g, 'two');
    assert.deepEqual(await trasherFor('darwin')([f, g]), [null, null]);
    assert.ok(!existsSync(f) && !existsSync(g));
    assert.equal(readFileSync(join(mnt, '.Trashes', String(process.getuid()), 'b.png'), 'utf8'), 'two', 'in the Trash, not deleted');
    console.log('ok   macOS Trash');
  } finally { execFileSync('hdiutil', ['detach', '-quiet', '-force', mnt]); }
}
if (!win) {
  // the Linux rules, in a temporary home (they are plain renames, so they run here too)
  const home = join(root, 'lx'); mkdirSync(home);
  const t = trasherFor('linux', home, {});
  const f = join(home, 'a b%.png');
  for (const text of ['one', 'two']) { writeFileSync(f, text); assert.deepEqual(await t([f]), [null]); }
  const files = join(home, '.local/share/Trash/files'), info = join(home, '.local/share/Trash/info');
  assert.deepEqual(readdirSync(files).sort(), ['a b%.png', 'a b%.png.2']);
  assert.equal(readFileSync(join(files, 'a b%.png.2'), 'utf8'), 'two');
  assert.match(readFileSync(join(info, 'a b%.png.trashinfo'), 'utf8'), /^\[Trash Info\]\nPath=\/.*a%20b%25\.png\nDeletionDate=\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\n$/);
  assert.match((await t([join(home, 'nope.png')]))[0], /could not be moved/);
  if (process.platform === 'linux' && existsSync('/dev/shm') && statSync('/dev/shm').dev !== statSync(home).dev) {
    const d = mkdtempSync('/dev/shm/grip-'); const p = join(d, 'x.png'); writeFileSync(p, 'x');
    try { assert.match((await t([p]))[0], /no Trash for this location/); assert.ok(existsSync(p)); } finally { rmSync(d, { recursive: true }); }
  }
  console.log('ok   Linux Trash');
}
if (win && process.env.CI) {
  const name = `grip-trash-test-${process.pid}.png`, f = join(root, name);
  writeFileSync(f, 'one');
  assert.deepEqual(await trasherFor('win32')([f]), [null]);
  assert.ok(!existsSync(f));
  const found = execFileSync('powershell', ['-NoProfile', '-Command', `((New-Object -ComObject Shell.Application).Namespace(10).Items() | Where-Object { $_.Name -like 'grip-trash-test-${process.pid}*' } | Measure-Object).Count`], { encoding: 'utf8' }).trim();
  assert.equal(found, '1', 'in the Recycle Bin, not deleted');
  const share = `\\\\localhost\\${f[0]}$${f.slice(2)}`;          // a network path has no bin: the file must stay
  writeFileSync(f, 'two');
  assert.match((await trasherFor('win32')([share]))[0], /no Trash for this location/);
  assert.equal(readFileSync(f, 'utf8'), 'two');
  console.log('ok   Windows Recycle Bin');
}
console.log('written-files.mjs OK');
process.exit(0);
