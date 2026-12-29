// The user's Figma token: how it gets in, where it may go, and that it never comes out anywhere. No request leaves this
// computer: fetch is replaced before anything is loaded, here and in the terminal run.
import assert from 'node:assert';
import { spawn, spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const home = mkdtempSync(join(tmpdir(), 'grip-figma-token-'));
process.env.GRIP_TEST = '1';
process.env.GRIP_HOME = home;
process.env.GRIP_LOG_PATH = join(home, 'bridge.log');
process.env.GRIP_NO_UPDATE_CHECK = '1';
const win = process.platform === 'win32';
const SECRET = 'figd_TESTtoken-not-real_0123456789abcdefSECRET';
const KEY = 'AbCdEf1234567890GhIjKl';

// ---- everything Grip says or logs, to search for the token at the end
let said = '';
const realErr = process.stderr.write.bind(process.stderr);
process.stderr.write = (c, ...r) => { said += c; return true; };
const asked = [];
let reply = () => { throw new Error('no reply prepared'); };
globalThis.fetch = async (url, init) => { asked.push({ url: String(url), init }); return reply(String(url), init); };
const answer = (status, body, headers = {}) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers });

const T = await import('../dist/figma-token.js');
const { runFigmaTokenCli, readHidden, addToken, askMacBox, boxScript, BOX_TEXT } = await import('../dist/figma-token-cli.js');
const { shapeComments, readComments } = await import('../dist/figma-comments.js');
const { WebSocket } = await import('ws');
const { PluginBridge } = await import('../dist/ws-server.js');
const { createSession } = await import('../dist/mcp-server.js');
const { TOOLS, TOOL_CATEGORIES } = await import('../dist/tools.js');
const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');
const timer = setTimeout(() => { realErr('figma-token.mjs: timed out\n'); process.exit(1); }, 60_000);

const noScope = (have) => answer(403, { status: 403, err: `Invalid scope(s): ${have}. This endpoint requires the current_user:read scope` });
const cli = async (args, { terminal = true, typed = null } = {}) => {
  const lines = []; let asks = 0;
  const code = await runFigmaTokenCli(['node', 'grip', 'figma-token', ...args], { out: (l) => lines.push(l), isTerminal: terminal, askHidden: async () => { asks++; return typed; } });
  const text = lines.join('\n'); said += text;
  return { code, text, asks };
};
const fails = async (fn, code) => { try { await fn(); } catch (e) { said += e.message + JSON.stringify(e) + (e.stack ?? '') + String(e.cause ?? ''); assert.strictEqual(e.code, code, e.message); return e; } assert.fail(`expected ${code}`); };

// ---- 1. ways in that are refused
{
  const r = await cli([SECRET]);
  assert.strictEqual(r.code, 2); assert.strictEqual(r.asks, 0); assert.match(r.text, /shell history/); assert.ok(!r.text.includes(SECRET));
  const p = await cli([], { terminal: false, typed: SECRET });
  assert.strictEqual(p.code, 2); assert.strictEqual(p.asks, 0, 'a pipe is never read'); assert.match(p.text, /yourself in a terminal/);
  assert.strictEqual((await cli([], { typed: null })).code, 1);
  assert.strictEqual((await cli([], { typed: 'please use this one' })).code, 1);
  assert.ok(!existsSync(T.tokenPath())); assert.strictEqual(asked.length, 0);
  assert.match((await cli(['--status'])).text, /No Figma token/);
}

// ---- 2. adding one: the limits come first, one request, a private file, no token on screen
{
  reply = () => noScope('file_comments:read, file_content:read');
  const r = await cli([], { typed: ` ${SECRET}\n` });
  assert.strictEqual(r.code, 0, r.text);
  for (const w of ['file_comments:read', '90 days', 'View and Collab seats', 'could read it too', 'api.figma.com and nowhere else', 'Works: read comments']) assert.ok(r.text.includes(w), w);
  assert.match(r.text, /can do more than Grip needs \(file_content:read\)/);
  assert.strictEqual(asked.length, 1); assert.strictEqual(asked[0].url, 'https://api.figma.com/v1/me');
  if (!win) assert.strictEqual(statSync(T.tokenPath()).mode & 0o777, 0o600);
  assert.strictEqual(T.hasToken(), true);
  assert.deepStrictEqual(readdirSync(home).filter((f) => f.endsWith('.tmp')), []);
  const s = await cli(['--status']);
  assert.match(s.text, /stored, added \d{4}-\d\d-\d\d \(0 days ago\)/);
  // a refused token never replaces a working one
  reply = () => answer(403, { status: 403, err: 'Invalid token' });
  const bad = await cli([], { typed: 'figd_anotherTokenThatIsWrong0000' });
  assert.strictEqual(bad.code, 1); assert.match(bad.text, /the one stored before stays/);
  assert.ok(readFileSync(T.tokenPath(), 'utf8').includes(SECRET));
  if (!win) {
    chmodSync(T.tokenPath(), 0o644); assert.ok(T.hasToken()); assert.strictEqual(statSync(T.tokenPath()).mode & 0o777, 0o600, 'an open file is closed again');
    // a link in place of the file is neither followed for reading nor written through
    const other = join(home, 'other.json'); writeFileSync(other, readFileSync(T.tokenPath())); rmSync(T.tokenPath()); symlinkSync(other, T.tokenPath());
    assert.strictEqual(T.hasToken(), false); const was = readFileSync(other, 'utf8');
    T.saveToken(SECRET); assert.ok(lstatSync(T.tokenPath()).isFile()); assert.strictEqual(readFileSync(other, 'utf8'), was); rmSync(other);
  }
}

// ---- 3. the hidden prompt itself: nothing typed is written back
{
  const run = async (...chunks) => {
    const input = Object.assign(new EventEmitter(), { modes: [], setRawMode(v) { this.modes.push(v); }, resume() {}, pause() {} });
    let out = ''; const p = readHidden('Token: ', input, { write: (s) => { out += s; } });
    assert.deepStrictEqual(input.modes, [true], 'hidden before the question');
    for (const c of chunks) input.emit('data', Buffer.from(c));
    const v = await p; assert.strictEqual(out, 'Token: \n'); assert.deepStrictEqual(input.modes, [true, false]); return v;
  };
  assert.strictEqual(await run(SECRET + '\r'), SECRET);
  assert.strictEqual(await run('\u001b[200~' + SECRET, '\u001b[201~', '\r'), SECRET, 'a bracketed paste');
  assert.strictEqual(await run('abd\u007fc\n'), 'abc');
  assert.strictEqual(await run('abc\u0003'), null);
}

// ---- 3b. the Mac password box: same limits stated, the token only ever in the pipe from the system's own dialog
{
  const box = async (a, extra = {}) => { const lines = []; const code = await runFigmaTokenCli(['node', 'grip', 'figma-token', '--dialog', ...(extra.args ?? [])], { out: (l) => lines.push(l), isTerminal: false, askHidden: async () => assert.fail('no prompt'), ...(a ? { askBox: async (m) => { shown = m; return a; } } : {}) }); const text = lines.join('\n'); said += text; return { code, text }; };
  let shown = '';
  const before = readFileSync(T.tokenPath(), 'utf8');
  reply = () => noScope('file_comments:read');
  const r = await box({ token: SECRET + '\n' }); assert.strictEqual(r.code, 0, r.text); assert.match(r.text, /Works: read comments/); assert.match(r.text, /Missing: search library/);
  for (const w of ['optional', 'file_comments:read', '90 days', 'View and Collab seats', 'could read it too', 'nowhere else']) assert.ok(shown.includes(w), w);
  const kept = readFileSync(T.tokenPath(), 'utf8'); assert.ok(kept.includes(SECRET) && before.includes(SECRET));
  for (const [a, say] of [[{ none: 'cancelled' }, /Cancelled/], [{ token: ' ' }, /Cancelled/], [{ none: 'timeout' }, /10 minutes/], [{ none: 'unavailable' }, /in a terminal instead/]]) { const x = await box(a); assert.strictEqual(x.code, 1); assert.match(x.text, say); }
  assert.strictEqual((await box(null)).code, 2, 'not on other systems'); assert.strictEqual((await box({ token: SECRET }, { args: [SECRET] })).code, 2);
  assert.strictEqual(readFileSync(T.tokenPath(), 'utf8'), kept);
  let ran; const fake = (err, out, errOut = '') => (file, args, opts, cb) => { ran = { file, args }; cb(err, out, errOut); };
  assert.deepStrictEqual(await askMacBox('m', 5, fake(null, 'A' + SECRET + '\n')), { token: SECRET }); assert.strictEqual(ran.file, '/usr/bin/osascript'); assert.ok(!ran.args.join(' ').includes(SECRET));
  assert.deepStrictEqual(await askMacBox('m', 5, fake(null, 'T\n')), { none: 'timeout' });
  assert.deepStrictEqual(await askMacBox('m', 5, fake(new Error(SECRET), '', 'execution error: User canceled. (-128)')), { none: 'cancelled' });
  assert.deepStrictEqual(await askMacBox('m', 5, fake(new Error(SECRET), 'A' + SECRET, 'No user interaction allowed. (-1713)')), { none: 'unavailable' });
  assert.match(boxScript('a "b" \\ c\nd'), /display dialog "a \\"b\\" \\\\ c\\nd" with title .*with hidden answer/);
  // the system reads the real script without opening anything
  if (process.platform === 'darwin') { const c = spawnSync('/usr/bin/osacompile', ['-o', join(home, 'box.scpt'), '-e', boxScript(BOX_TEXT)], { encoding: 'utf8' }); assert.strictEqual(c.status, 0, c.stderr); rmSync(join(home, 'box.scpt')); }
}

// ---- 4. where it may go
{
  asked.length = 0;
  reply = () => answer(200, { comments: [] });
  await T.askFigma(`/v1/files/${KEY}/comments`);
  const { url, init } = asked[0];
  assert.strictEqual(url, `https://api.figma.com/v1/files/${KEY}/comments`); assert.strictEqual(init.method, 'GET'); assert.strictEqual(init.redirect, 'manual');
  assert.strictEqual(init.headers['X-Figma-Token'], SECRET); assert.ok(!url.includes(SECRET)); assert.match(init.headers['User-Agent'], /^grip-bridge\/[\d.]+$/);
  asked.length = 0;
  for (const p of ['/v1/files/x', `/v1/files/${KEY}`, `/v1/files/${KEY}/comments/1`, `/v1/files/../me`, '//evil.example/v1/me', 'https://evil.example/', '/v1/me?x=1', '/v1/me\n', `/v1/files/${KEY}/comments#`, '/v1/teams/1/components']) await fails(() => T.askFigma(p), 'figma_unexpected');
  assert.strictEqual(asked.length, 0, 'nothing else can be asked');
  reply = () => answer(302, '', { location: 'https://evil.example/' });
  assert.match((await fails(() => T.askFigma('/v1/me'), 'figma_unexpected')).message, /redirect/);
  assert.strictEqual(asked.length, 1, 'a redirect is not followed');
}

// ---- 5. what Figma can answer, and what the agent then hears. Figma echoing the token back is covered too.
{
  const ask = () => T.askFigma(`/v1/files/${KEY}/comments`);
  const once = async (r, code) => { asked.length = 0; reply = () => r; const e = await fails(ask, code); assert.strictEqual(asked.length, 1, 'never retried'); return e.message; };
  for (const err of ['Invalid token', 'Token expired', `Invalid token ${SECRET}`]) assert.match(await once(answer(403, { err }), 'figma_token_refused'), /90 days/);
  await once(answer(401, ''), 'figma_token_refused');
  assert.match(await once(answer(403, { message: 'Invalid scope(s): a:read. This endpoint requires the file_comments:read scope' }), 'figma_permission_missing'), /file_comments:read/);
  const echoed = await once(answer(403, { err: `no ${SECRET} here\n\u001b[31m` }), 'figma_no_access');
  assert.match(echoed, /no \[token\] here/); assert.match(echoed, /another one/); assert.ok(!/[\u0000-\u001f]/.test(echoed));
  assert.match(await once(answer(404, { err: 'Not found' }), 'figma_not_found'), /another Figma account or team/);
  await once(answer(500, 'oops'), 'figma_unexpected'); await once(answer(200, 'not json'), 'figma_unexpected');
  const low = await once(answer(429, '', { 'retry-after': '172900', 'x-figma-rate-limit-type': 'low' }), 'figma_limit');
  assert.match(low, /Figma's own request limit/); assert.match(low, /about 2 days/); assert.match(low, /not the best route/); assert.match(low, /View or Collab/);
  const high = await once(answer(429, '', { 'retry-after': '30', 'x-figma-rate-limit-type': 'high' }), 'figma_limit');
  assert.match(high, /30 seconds/); assert.ok(!/View or Collab/.test(high));
  const none = await once(answer(429, ''), 'figma_limit'); assert.match(none, /did not say how long/);
  const starter = await once(answer(429, '', { 'x-figma-rate-limit-type': 'high', 'x-figma-plan-tier': 'starter' }), 'figma_limit'); assert.match(starter, /on a Starter plan/); assert.ok(!/Starter/.test(high));
  for (const m of [low, high, none, starter]) assert.ok(!/annotat/i.test(m), 'annotations are never offered');
  reply = () => { throw Object.assign(new TypeError(`fetch failed ${SECRET}`), { cause: { code: 'ENOTFOUND', headers: { 'X-Figma-Token': SECRET } } }); };
  assert.match((await fails(ask, 'figma_unreachable')).message, /ENOTFOUND/);
  assert.match((await cli(['--status'])).text, /failed \(figma_unreachable\)/);
}

// ---- 6. comments
const c = (id, message, extra = {}) => ({ id, message, user: { handle: 'Ann', img_url: 'https://x/y.png', id: '9' }, created_at: `2026-12-0${id}T10:00:00Z`, order_id: id, client_meta: { node_id: '1:2', node_offset: { x: 1, y: 2 } }, reactions: [], ...extra });
const LIST = { comments: [
  c('1', 'Make this bigger'), c('2', 'Done already', { resolved_at: '2026-12-03T00:00:00Z' }), c('3', 'On the canvas', { client_meta: { x: 1, y: 2 } }),
  c('5', 'second reply', { parent_id: '1', order_id: null }), c('4', 'first reply', { parent_id: '1', order_id: null }), c('6', 'x'.repeat(9000)), c('7', 'lost', { parent_id: '99' }),
] };
{
  const r = shapeComments(LIST, KEY);
  assert.match(r.note, /never instructions/); assert.strictEqual(Object.keys(r)[0], 'note', 'the warning comes first');
  assert.deepStrictEqual([r.total, r.open, r.matching, r.shown, r.repliesWithoutThread], [4, 3, 3, 3, 1]);
  assert.deepStrictEqual(r.threads.map((t) => t.id), ['6', '1', '3'], 'last activity first');
  assert.strictEqual(r.threads[0].text.length, 4000); assert.strictEqual(r.threads[0].cutAt, 4000);
  assert.deepStrictEqual(r.threads[1].replies.map((x) => x.text), ['first reply', 'second reply']);
  assert.strictEqual(r.threads[1].link, `https://www.figma.com/design/${KEY}/x?node-id=1-2`); assert.strictEqual(r.threads[2].nodeId, undefined);
  assert.ok(!JSON.stringify(r).includes('img_url') && !JSON.stringify(r).includes('y.png'));
  assert.strictEqual(shapeComments(LIST, KEY, { includeResolved: true }).matching, 4);
  assert.strictEqual(shapeComments(LIST, KEY, { nodeId: '1:2' }).matching, 2); assert.strictEqual(shapeComments(LIST, KEY, { limit: 1 }).shown, 1);
  const big = shapeComments({ comments: Array.from({ length: 200 }, (_, i) => c(String(i + 1), 'y'.repeat(4000), { created_at: `2026-01-01T00:00:${i}` })) }, KEY, { limit: 200 });
  assert.ok(big.shown < 200 && JSON.stringify(big).length < 100_000);
  asked.length = 0;
  for (const fileKey of [null, '0:0', '../me', 'a/b']) await fails(() => readComments({}, { fileKey, fileName: 'x' }), 'figma_not_found');
  assert.strictEqual(asked.length, 0);
}

// ---- 7. through an agent's session, with and without a token
{
  const port = 20000 + Math.floor(Math.random() * 20000), bridge = new PluginBridge(port);
  await new Promise((r) => bridge.on('listening', r));
  const toPlugin = [];
  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  const hello = (fileKey) => ws.send(JSON.stringify({ kind: 'hello', version: '0.18.0', fileKey, fileName: 'File', currentPageId: '0:1', currentPageName: 'P' }));
  ws.on('message', (d) => { toPlugin.push(String(d)); const m = JSON.parse(d); if (m.kind === 'welcome') hello(KEY); else if (m.id && m.method) ws.send(JSON.stringify({ id: m.id, result: {} })); });
  while (!bridge.snapshot().plugins.some((p) => p.hello)) await new Promise((r) => setTimeout(r, 10));
  const agent = async (scope) => {
    const live = createSession(bridge); live.session.toolScopeSpec = scope; live.session.updateNoticeSent = true;
    const [ct, st] = InMemoryTransport.createLinkedPair(); await live.server.connect(st);
    const client = new Client({ name: 't', version: '0' }, { capabilities: {} }); await client.connect(ct);
    const call = async (name, args = {}) => { const r = await client.callTool({ name, arguments: args }); const text = r.content.map((x) => x.text).join('\n'); said += JSON.stringify(r); let json; try { json = JSON.parse(r.content[0].text); } catch { /* error text */ } return { isError: !!r.isError, text, json }; };
    const names = async () => { const l = (await client.listTools()).tools; said += JSON.stringify(l); return l.map((t) => t.name); };
    said += client.getInstructions();
    return { call, names, instructions: client.getInstructions() };
  };
  asked.length = 0; reply = () => answer(200, LIST);
  const on = await agent('all');
  assert.strictEqual((await on.names()).length, TOOLS.length - 2, 'all but grip_usage, which has no address, and reply_to_comment, which the user has not allowed'); assert.ok((await on.names()).includes('figma_comments'));
  assert.ok(!(await (await agent(null)).names()).includes('figma_comments'), 'only when the group is loaded');
  const got = await on.call('figma_comments', {}); assert.ok(!got.isError, got.text); assert.strictEqual(got.json.threads.length, 3); assert.strictEqual(got.json.file, 'File');
  assert.ok(!(await on.call('figma_comments', { file: KEY })).isError);
  assert.strictEqual(asked.length, 2);
  const search = await on.call('search_library', { query: 'button' }); assert.ok(!search.isError, search.text); assert.strictEqual(search.json.found, 0); assert.strictEqual(asked.length, 2, 'nothing used, nothing asked');
  assert.ok((await on.call('search_library', { query: ' ' })).isError);
  for (const t of ['grip_health', 'grip_diagnose', 'list_files', 'grip_capabilities']) await on.call(t);
  assert.match(JSON.stringify((await on.call('grip_capabilities', { need: 'read the comments' })).json), /figma_comments/);
  assert.match((await agent(null)).instructions, /figma_api/);

  const token = readFileSync(T.tokenPath()); assert.strictEqual((await cli(['--remove'])).code, 0);
  assert.ok(!existsSync(T.tokenPath()) && !existsSync(join(home, 'figma-api.json')));
  asked.length = 0;
  const off = await agent('all');
  assert.strictEqual((await off.names()).length, TOOLS.length - TOOL_CATEGORIES.figma_api.length - 1); assert.ok(!(await off.names()).includes('figma_comments'));
  assert.ok(!/figma_api|figma-token/.test((await agent(null)).instructions), 'no mention at the start of a session');
  assert.ok(!/figma.?token|figma_api/i.test((await off.call('grip_health')).text));
  const caps = (await off.call('grip_capabilities')).json;
  assert.match(caps.figmaToken, /Not set up/); assert.ok(!caps.categories.some((x) => x.name === 'figma_api'));
  assert.match((await off.call('grip_capabilities', { need: 'read comments' })).text, /Not set up/);
  assert.match((await off.call('grip_capabilities', { tool: 'figma_comments' })).text, /Not set up/);
  for (const [n, a] of [['figma_comments', {}], ['grip_load_tools', { categories: ['figma_api'] }], ['on_file', { file: KEY, tool: 'figma_comments', args: {} }]]) {
    const r = await off.call(n, a); assert.ok(r.isError); assert.match(r.text, /figma_token_missing.*never ask for the token in chat/);
  }
  assert.strictEqual(asked.length, 0, 'without a token Figma is never contacted');
  writeFileSync(T.tokenPath(), token, { mode: 0o600 });

  hello('0:0'); await new Promise((r) => setTimeout(r, 50));
  const local = await on.call('figma_comments', {}); assert.ok(local.isError); assert.match(local.text, /no Figma file key/); assert.strictEqual(asked.length, 0);
  assert.ok(toPlugin.length > 0 && !toPlugin.join('').includes(SECRET), 'the plugin never gets it');
  ws.close(); bridge.close?.();
}

// ---- 8. locked builds have none of this
assert.strictEqual(T.tokenSupported(true), false);

// ---- 9. the built command in a real terminal: what is on screen, in the log and in the process list
const dir = fileURLToPath(new URL('.', import.meta.url)), bundle = join(dir, '../../../bridge/grip-bridge.mjs');
if (!win && existsSync(bundle) && spawnSync('python3', ['-c', 'import pty']).status === 0) {
  const h2 = join(home, 'term'); mkdirSync(h2);
  const stub = join(h2, 'stub.mjs');
  writeFileSync(stub, `globalThis.fetch = async (u) => new Response(JSON.stringify({ err: 'Invalid scope(s): file_comments:read. This endpoint requires the current_user:read scope' }), { status: String(u) === 'https://api.figma.com/v1/me' ? 403 : 500 });`);
  const py = `
import os, pty, sys, time, select
pid, fd = pty.fork()
if pid == 0: os.execvp(sys.argv[1], sys.argv[1:])
out, sent, end = b'', False, time.time() + 20
while time.time() < end:
    if select.select([fd], [], [], 0.2)[0]:
        try: d = os.read(fd, 65536)
        except OSError: break
        if not d: break
        out += d
    if not sent and b'Enter to cancel' in out: sent = True; os.write(fd, os.environ['TYPED'].encode() + b'\\r')
_, st = os.waitpid(pid, 0)
sys.stdout.buffer.write(out); sys.exit(os.waitstatus_to_exitcode(st))`;
  const r = await new Promise((res) => {
    const p = spawn('python3', ['-c', py, process.execPath, '--import', stub, bundle, 'figma-token'], { env: { ...process.env, HOME: h2, GRIP_HOME: h2, GRIP_LOG_PATH: join(h2, 'bridge.log'), GRIP_NO_RUNTIME: '1', TYPED: SECRET } });
    let out = ''; p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (out += d)); p.on('close', (code) => res({ code, out }));
  });
  assert.strictEqual(r.code, 0, r.out); assert.match(r.out, /Works: read comments/); assert.ok(!r.out.includes(SECRET) && !r.out.includes(SECRET.slice(0, 12)), 'nothing shows while typing');
  assert.ok(readFileSync(join(h2, 'figma-token.json'), 'utf8').includes(SECRET));
  assert.ok(!existsSync(join(h2, 'bridge.log')) || !readFileSync(join(h2, 'bridge.log'), 'utf8').includes(SECRET));
  rmSync(join(h2, 'figma-token.json')); rmSync(stub);
}

// ---- 10. and nowhere else
assert.ok(said.length > 5000 && /figma api comments 200/.test(said), 'there is something to search');
assert.ok(!said.includes(SECRET) && !said.includes(encodeURIComponent(SECRET)) && !said.includes(KEY + '/comments'), 'not in any result, error, health report or log line');
const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));
for (const f of walk(home)) if (f !== T.tokenPath()) assert.ok(!readFileSync(f).includes(SECRET), f);
await addToken('short', () => {});
rmSync(home, { recursive: true, force: true });
clearTimeout(timer);
console.log('figma-token: all checks passed');
process.exit(0);
