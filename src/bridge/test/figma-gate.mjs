// Everything that uses a Figma token is off in Grip (src/token-features.ts). This runs the bundle people get, with a token
// file already there and every variable set that could look like a way in, and checks that nothing gets through: no tool,
// no hint, no command, no request. The features themselves are tested on a different build (_with-token.mjs).
import assert from 'node:assert';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import WebSocket from 'ws';

const bundle = fileURLToPath(new URL('../../../bridge/grip-bridge.mjs', import.meta.url));
const SECRET = 'figd_TESTtoken-not-real_0123456789abcdefSECRET', KEY = 'AbCdEf1234567890GhIjKl';
const TOKEN_TOOLS = { figma_comments: {}, search_library: { query: 'button' }, reply_to_comment: { threadId: '1', text: 'hi' } };
const MENTIONS = /figma-token|figma_comments|search_library|reply_to_comment|figma_api|access token|api\.figma\.com/i;

// ---- 1. the switch: a plain "off" in the source and in the bundle, which looks at nothing
const src = readFileSync(new URL('../src/token-features.ts', import.meta.url), 'utf8').replace(/^\/\/.*$/gm, '').trim();
assert.strictEqual(src, 'export const TOKEN_FEATURES: boolean = false;');
const code = readFileSync(bundle, 'utf8');
assert.deepStrictEqual([...code.matchAll(/\bTOKEN_FEATURES\d*\s*=(?!=)\s*([^;\n]+)/g)].map((m) => m[1]), ['false']);
assert.match(code, /tokenSupported = \(locked[^)]*\) => TOKEN_FEATURES && !locked;/);

const home = mkdtempSync(join(tmpdir(), 'grip-figma-gate-')), tokenFile = join(home, 'figma-token.json'), fetched = join(home, 'fetched.txt');
const stub = join(home, 'stub.mjs');
writeFileSync(stub, `import { appendFileSync } from 'node:fs';\nglobalThis.fetch = async (u) => { appendFileSync(${JSON.stringify(fetched)}, String(u) + '\\n'); return new Response('{}', { status: 200 }); };\n`);
const stored = JSON.stringify({ token: SECRET, addedAt: '2026-12-30T00:00:00.000Z', replies: true });
const port = () => new Promise((res) => { const s = createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
const ws = await port(), http = await port();
const env = {
  ...process.env, HOME: home, USERPROFILE: home, GRIP_HOME: home, GRIP_LOG_PATH: join(home, 'bridge.log'), GRIP_STATUS_PATH: join(home, 'status'),
  GRIP_IPC_PATH: process.platform === 'win32' ? `\\\\.\\pipe\\grip-gate-${process.pid}` : join(home, 's'), GRIP_WS_PORT: String(ws), GRIP_HTTP_PORT: String(http),
  GRIP_PAIRING: 'off', GRIP_PERSISTENT: '1', GRIP_NO_FRONT: '1', GRIP_NO_RUNTIME: '1', GRIP_NO_UPDATE_CHECK: '1',
  // every way in somebody could think of
  GRIP_TEST: '1', GRIP_TOKEN_FEATURES: '1', TOKEN_FEATURES: 'true', GRIP_FIGMA_TOKEN: SECRET, FIGMA_TOKEN: SECRET, FIGMA_API_KEY: SECRET, FIGMA_ACCESS_TOKEN: SECRET, GRIP_TOOLS: 'all,figma_api',
};
const node = ['--import', pathToFileURL(stub).href, bundle];

// ---- 2. the command: accepts, stores and reads no token, whatever comes after it; --remove deletes, and only that
const cli = (...args) => { const r = spawnSync(process.execPath, [...node, 'figma-token', ...args], { env, encoding: 'utf8', input: SECRET + '\n', timeout: 20_000 }); return { code: r.status, out: r.stdout + r.stderr }; };
const link = `https://www.figma.com/design/${KEY}/x`;
for (const args of [[], ['--dialog'], ['--allow-replies'], ['--no-replies'], ['--status'], ['--add-library', link], ['--remove-library', link], [SECRET]]) {
  const r = cli(...args);
  assert.strictEqual(r.code, 1, args.join(' ')); assert.match(r.out, /not available yet\. No token was read or saved\./); assert.ok(!r.out.includes(SECRET));
  assert.ok(!existsSync(tokenFile) && !existsSync(join(home, 'figma-api.json')), `${args[0] ?? 'no argument'} stores nothing`);
}
assert.match(cli('--remove').out, /No token was stored/);
writeFileSync(tokenFile, stored, { mode: 0o600 });
for (const args of [[], ['--status'], ['--no-replies']]) { const r = cli(...args); assert.match(r.out, /not available yet/); assert.ok(!/stored,|added/.test(r.out)); }
assert.strictEqual(readFileSync(tokenFile, 'utf8'), stored);

// ---- 3. the running bridge, with that token file in place and a Figma window open
const daemon = spawn(process.execPath, [...node, '--daemon'], { env, stdio: ['ignore', 'ignore', 'pipe'] });
process.on('exit', () => daemon.kill('SIGKILL'));
let log = ''; daemon.stderr.on('data', (d) => { log += d; });
const timer = setTimeout(() => { console.error('figma-gate: timed out\n' + log.slice(-2000)); daemon.kill('SIGKILL'); process.exit(1); }, 60_000);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (let i = 0; ; i++) { try { await fetch(`http://127.0.0.1:${http}/`); break; } catch { assert.ok(i < 100, 'the bridge starts'); await sleep(100); } }
const seen = [];   // what the plugin is asked for
const plugin = new WebSocket(`ws://127.0.0.1:${ws}`);
await new Promise((res, rej) => { plugin.on('error', rej); plugin.on('message', (raw) => {
  const m = JSON.parse(raw);
  if (m.kind === 'welcome') { plugin.send(JSON.stringify({ kind: 'hello', version: '0.19.0', capabilities: [], fileKey: KEY, fileName: 'Design', currentPageId: '0:1', currentPageName: 'Page' })); setTimeout(res, 200); }
  if (m.method) { seen.push(m.method); plugin.send(JSON.stringify({ kind: 'response', id: m.id, result: { ok: true } })); }
}); });

async function agent(query) {
  let sid, seq = 0, instructions = '';
  const rpc = async (method, params, notify) => {
    const r = await fetch(`http://127.0.0.1:${http}/mcp${query}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...(sid ? { 'mcp-session-id': sid } : {}) }, body: JSON.stringify({ jsonrpc: '2.0', method, params, ...(notify ? {} : { id: ++seq }) }) });
    sid = r.headers.get('mcp-session-id') ?? sid; const b = await r.text(); if (notify) return null;
    const m = b.trimStart().startsWith('{') ? JSON.parse(b) : b.split('\n').filter((l) => l.startsWith('data:')).map((l) => JSON.parse(l.slice(5))).find((x) => x.id === seq);
    return m.result;
  };
  instructions = (await rpc('initialize', { protocolVersion: '2025-03-26', capabilities: { elicitation: {} }, clientInfo: { name: 't', version: '1' } })).instructions ?? '';
  await rpc('notifications/initialized', {}, true);
  const call = async (name, args = {}) => { const r = await rpc('tools/call', { name, arguments: args }); return { error: !!r.isError, text: r.content.map((c) => c.text ?? '').join('\n') }; };
  return { instructions, call, list: async () => (await rpc('tools/list', {})).tools };
}
for (const query of ['', '?tools=all', '?tools=figma_api', '?tools=core,figma_api,library,misc,read']) {
  const a = await agent(query), where = query || 'default';
  assert.ok(!MENTIONS.test(a.instructions), `${where}: the instructions do not bring it up`);
  const tools = await a.list();
  assert.ok(query === '?tools=figma_api' || tools.length > 20);
  for (const t of tools) assert.ok(!MENTIONS.test(JSON.stringify(t)), `${where}: ${t.name}`);
  for (const [name, args] of Object.entries(TOKEN_TOOLS)) {
    for (const r of [await a.call(name, args), await a.call(name, { ...args, file: KEY }), await a.call('on_file', { file: KEY, tool: name, args })]) {
      assert.ok(r.error && /unknown tool/i.test(r.text), `${where}: ${name}: ${r.text}`); assert.ok(!/figma-token|terminal|access token/i.test(r.text), 'and no hint how to get it');
    }
    const cap = await a.call('grip_capabilities', { tool: name }); assert.ok(!/figma-token|access token/i.test(cap.text), cap.text);
  }
  for (const args of [{}, ...['read the comments', 'reply to a comment', 'search the library', 'find a published component by name', 'figma token', 'figma_comments', 'figma api'].map((need) => ({ need }))]) {
    const r = await a.call('grip_capabilities', args); const t = r.text.replace(/"(?:scope|need)":\s*"[^"]*"/g, '');   // the agent's own words, said back to it
    assert.ok(!MENTIONS.test(t), `${JSON.stringify(args)}: ${t.match(MENTIONS)?.[0]}`);
  }
  const lt = await a.call('grip_load_tools', { categories: ['figma_api'] }); assert.ok(lt.error && /unknown category/.test(lt.text), lt.text);
  await a.call('grip_load_tools', { categories: ['all'] });
  assert.ok(!(await a.list()).some((t) => t.name in TOKEN_TOOLS), `${where}: not after loading everything`);
  assert.ok(!/figma-token|SECRET/.test((await a.call('grip_health')).text));
  assert.ok(!(await a.call('list_files')).error);
}
const works = await agent('?tools=library'); await works.call('get_library_usage', { scope: 'page' });
assert.ok(seen.includes('get_library_usage'), 'what needs no token still works');

// ---- 4. no request to Figma, the token nowhere, and --remove works while the bridge runs
assert.ok(!existsSync(fetched), `nothing was fetched: ${existsSync(fetched) && readFileSync(fetched, 'utf8')}`);
assert.strictEqual(readFileSync(tokenFile, 'utf8'), stored, 'not even touched'); assert.ok(!existsSync(join(home, 'figma-api.json')));
const rm = cli('--remove'); assert.strictEqual(rm.code, 0); assert.match(rm.out, /^Removed\./m); assert.ok(!rm.out.includes(SECRET)); assert.ok(!existsSync(tokenFile)); assert.ok(!existsSync(fetched), 'it only deletes');
plugin.close(); daemon.kill(); await new Promise((r) => (daemon.exitCode !== null || daemon.signalCode ? r() : daemon.on('exit', r)));
for (const f of readdirSync(home, { withFileTypes: true })) if (f.isFile()) assert.ok(!readFileSync(join(home, f.name)).includes(SECRET), f.name);
assert.ok(!log.includes(SECRET));
clearTimeout(timer);
rmSync(home, { recursive: true, force: true, maxRetries: 5 });
console.log('figma-gate: all checks passed');
process.exit(0);
