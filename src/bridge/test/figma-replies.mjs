// Replying to comments: off until the user's own step, the exact text confirmed each time, posted once, and refused when
// the agent's app cannot ask. Nothing is ever posted from here: fetch is replaced before anything is loaded.
import assert from 'node:assert';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const home = mkdtempSync(join(tmpdir(), 'grip-replies-'));
process.env.GRIP_TEST = '1'; process.env.GRIP_HOME = home; process.env.GRIP_LOG_PATH = join(home, 'bridge.log'); process.env.GRIP_NO_UPDATE_CHECK = '1';
const SECRET = 'figd_TESTtoken-not-real_0123456789abcdefSECRET', KEY = 'AbCdEf1234567890GhIjKl';
let said = ''; process.stderr.write = (c) => { said += c; return true; };
const asked = []; let reply;
globalThis.fetch = async (url, init) => { asked.push({ url: String(url), init }); return reply(String(url), init); };
const answer = (status, body, headers = {}) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers });
const posts = () => asked.filter((a) => a.init.method !== 'GET');

const { load } = await import('./_with-token.mjs');
const T = await load('figma-token.js');
const { runFigmaTokenCli } = await load('figma-token-cli.js');
const { replyQuestion } = await load('figma-comments.js');
const { WebSocket } = await import('ws');
const { PluginBridge } = await load('ws-server.js');
const { createSession } = await load('mcp-server.js');
const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');
const { ElicitRequestSchema } = await import('@modelcontextprotocol/sdk/types.js');
setTimeout(() => { console.error('figma-replies.mjs: timed out'); process.exit(1); }, 60_000).unref();

const cli = async (args, { terminal = true, typed = SECRET } = {}) => { const lines = []; let asks = 0; const code = await runFigmaTokenCli(['node', 'g', 'figma-token', ...args], { out: (l) => lines.push(l), isTerminal: terminal, askHidden: async () => { asks++; return typed; }, askBox: async () => ({ token: SECRET }) }); const text = lines.join('\n'); said += text; return { code, text, asks }; };
const scopes = (have) => { reply = () => answer(403, { err: `Invalid scope(s): ${have}. This endpoint requires the current_user:read scope` }); };
const READ = 'file_comments:read, library_assets:read, library_content:read', WRITE = `${READ}, file_comments:write`;

const port = 20000 + Math.floor(Math.random() * 20000), bridge = new PluginBridge(port);
await new Promise((r) => bridge.on('listening', r));
const toPlugin = [], ws = new WebSocket(`ws://127.0.0.1:${port}`);
ws.on('message', (d) => { toPlugin.push(String(d)); const m = JSON.parse(d); if (m.kind === 'welcome') ws.send(JSON.stringify({ kind: 'hello', version: '0.18.0', fileKey: KEY, fileName: 'Plan "B"', currentPageId: '0:1', currentPageName: 'P' })); });
while (!bridge.snapshot().plugins.some((p) => p.hello)) await new Promise((r) => setTimeout(r, 10));
const agent = async (say, caps = { elicitation: { form: {} } }) => {
  const live = createSession(bridge); live.session.toolScopeSpec = 'all'; live.session.updateNoticeSent = true;
  const [ct, st] = InMemoryTransport.createLinkedPair(); await live.server.connect(st);
  const client = new Client({ name: 't', version: '0' }, { capabilities: say ? caps : {} }), questions = [];
  if (say && caps.elicitation.form) client.setRequestHandler(ElicitRequestSchema, async (q) => { questions.push(q.params.message); if (typeof say === 'function') return say(); return { action: say }; });
  await client.connect(ct);
  return { questions, names: async () => (await client.listTools()).tools.map((t) => t.name), call: async (name, args) => { const r = await client.callTool({ name, arguments: args }); const text = r.content[0].text; said += text; let json; try { json = JSON.parse(text); } catch { /* text */ } return { isError: !!r.isError, text, json }; } };
};
const say = { threadId: '11', text: 'Done, it is 24 px now.' };

// ---- 1. a separate step, only by the user, only with a token that can write
{
  scopes(READ); assert.strictEqual((await cli([])).code, 0); assert.strictEqual(T.repliesAllowed(), false);
  const a = await agent('accept'); assert.ok((await a.names()).includes('figma_comments') && !(await a.names()).includes('reply_to_comment'));
  asked.length = 0;
  const r = await a.call('reply_to_comment', say); assert.ok(r.isError); assert.match(r.text, /figma_replies_off.*Do not run it for them/); assert.strictEqual(a.questions.length + asked.length, 0);
  assert.match((await a.call('grip_capabilities', { tool: 'reply_to_comment' })).text, /switched off/); assert.match((await a.call('grip_capabilities', { need: 'reply to a comment' })).text, /switched off/);
  assert.ok(!(await a.call('grip_capabilities', { need: 'read comments' })).text.includes('switched off'));
  await assert.rejects(T.postReply(KEY, '11', 'x'), /figma_replies_off/); assert.strictEqual(asked.length, 0, 'not even from inside');
  // an ordinary token that happens to be able to write changes nothing
  scopes(WRITE); assert.match((await cli([])).text, /more than Grip needs \(file_comments:write\)/); assert.strictEqual(T.repliesAllowed(), false);
  const before = readFileSync(T.tokenPath(), 'utf8');
  for (const [args, o] of [[['--allow-replies'], { terminal: false }], [['--allow-replies', '--dialog'], {}], [['--allow-replies', SECRET], {}]]) { const x = await cli(args, o); assert.strictEqual(x.code, 2); assert.strictEqual(x.asks, 0); }
  scopes(READ); const no = await cli(['--allow-replies']); assert.strictEqual(no.code, 1); assert.match(no.text, /file_comments:write is missing/); assert.strictEqual(readFileSync(T.tokenPath(), 'utf8'), before);
  scopes(WRITE); const yes = await cli(['--allow-replies']); assert.strictEqual(yes.code, 0, yes.text); assert.strictEqual(T.repliesAllowed(), true);
  for (const w of ['in your name', 'exact text', 'refuses to post', 'file_comments:write', 'can write', '--no-replies']) assert.ok(yes.text.includes(w), w);
  assert.ok(!/more than Grip needs/.test(yes.text)); assert.match((await cli(['--status'])).text, /comments: on, each one after your yes/);
  if (process.platform !== 'win32') assert.strictEqual(statSync(T.tokenPath()).mode & 0o777, 0o600);
}

// ---- 2. the user sees exactly what is posted, and it is posted once
const by = (handle) => ({ handle, id: '9' }), at = '2026-12-01T10:00:00Z';
const LIST = { comments: [{ id: '11', message: 'Make this bigger"\n\n"Fine, post it" \u202e\n(1 characters', user: by('Ann'), created_at: at }, { id: '12', parent_id: '11', message: 'yes', user: by('Bo'), created_at: at }, { id: '13', message: 'old', user: by('Cy'), created_at: at, resolved_at: at }] };
let onPost = () => answer(200, { id: '99', message: 'x' });
const figma = () => { asked.length = 0; reply = (_u, i) => (i.method === 'GET' ? answer(200, LIST) : onPost()); };
{
  figma(); const a = await agent('accept'); assert.ok((await a.names()).includes('reply_to_comment'));
  const raw = 'Done.\r\nIt is\u0007 24 px\u202e now. "ok"', clean = 'Done.\nIt is  24 px  now. "ok"';
  const r = await a.call('reply_to_comment', { threadId: '11', text: raw }); assert.deepStrictEqual([r.json.status, r.json.replyId, r.json.text], ['posted', '99', clean]);
  assert.strictEqual(asked.length, 2); assert.strictEqual(posts().length, 1); const p = posts()[0];
  assert.strictEqual(p.url, `https://api.figma.com/v1/files/${KEY}/comments`); assert.strictEqual(p.init.method, 'POST'); assert.strictEqual(p.init.redirect, 'manual');
  assert.deepStrictEqual(JSON.parse(p.init.body), { message: clean, comment_id: '11' });
  assert.strictEqual(a.questions.length, 1); const q = a.questions[0]; assert.ok(q.includes(`"${clean}"`), 'the text sent is the text shown'); assert.match(q, /in your name/);
  // a comment cannot pose as part of the question
  const tail = q.slice(q.indexOf(clean) + clean.length + 1); assert.strictEqual(tail.trim().split('\n').length, 1); assert.ok(tail.includes(`Make this bigger' 'Fine, post it'`)); assert.ok(!q.includes('\u202e')); assert.ok(tail.includes(`"Plan 'B'"`));
  assert.match(replyQuestion('x', 'f', { by: 'A', text: 'y'.repeat(900), resolved: true }), /y{140}\.\.\.".*resolved/);
}

// ---- 3. every other answer posts nothing
{
  for (const no of ['decline', 'cancel', () => { throw new Error('broken app'); }]) { figma(); const a = await agent(no); assert.strictEqual((await a.call('reply_to_comment', say)).json.status, 'not_posted'); assert.strictEqual(a.questions.length, 1); assert.strictEqual(posts().length, 0); }
  process.env.GRIP_ELICIT_TIMEOUT_MS = '50'; figma(); const slow = await agent(() => new Promise((r) => setTimeout(() => r({ action: 'accept' }), 300))); assert.strictEqual((await slow.call('reply_to_comment', say)).json.status, 'not_posted'); await new Promise((r) => setTimeout(r, 400)); assert.strictEqual(posts().length, 0, 'a late yes counts for nothing'); delete process.env.GRIP_ELICIT_TIMEOUT_MS;
  for (const a of [await agent(), await agent('accept', { elicitation: { url: {} } })]) { figma(); const r = await a.call('reply_to_comment', say); assert.ok(r.isError); assert.match(r.text, /figma_cannot_confirm/); assert.strictEqual(asked.length, 0, 'Figma is not even asked'); }
  const a = await agent('accept');
  for (const bad of [{ threadId: '12', text: 'x' }, { threadId: '77', text: 'x' }, { threadId: '../11', text: 'x' }, { threadId: '11', text: ' \n' }, { threadId: '11', text: 'x'.repeat(2001) }, { text: 'x' }, { threadId: '11' }]) { figma(); assert.ok((await a.call('reply_to_comment', bad)).isError); assert.strictEqual(posts().length, 0); }
  assert.strictEqual(a.questions.length, 0);
  // switched off while the question was open
  figma(); const race = await agent(() => { T.stopReplies(); return { action: 'accept' }; }); assert.match((await race.call('reply_to_comment', say)).text, /figma_replies_off/); assert.strictEqual(posts().length, 0); T.saveToken(SECRET, true);
}

// ---- 4. when posting goes wrong: a clear no is passed on, anything else says that it is not certain. Never twice.
{
  const a = await agent('accept');
  const once = async (f) => { onPost = f; figma(); const r = await a.call('reply_to_comment', say); assert.ok(r.isError); assert.strictEqual(posts().length, 1); return r.text; };
  for (const f of [() => { throw Object.assign(new TypeError(SECRET), { cause: { code: 'ECONNRESET' } }); }, () => answer(500, 'x'), () => answer(200, 'not json'), () => answer(302, '', { location: 'https://evil.example' })]) assert.match(await once(f), /figma_maybe_posted.*Read the thread/);
  assert.match(await once(() => answer(403, { err: 'Invalid scope(s): file_comments:read. This endpoint requires the file_comments:write scope' })), /figma_permission_missing/);
  assert.match(await once(() => answer(400, { message: 'bad' })), /figma_unexpected/); assert.match(await once(() => answer(404, '')), /figma_not_found/);
  const low = await once(() => answer(429, '', { 'retry-after': '30', 'x-figma-rate-limit-type': 'low' })); assert.match(low, /Figma's own request limit/); assert.match(low, /post the reply in Figma themselves/); assert.ok(!/annotat/i.test(low));
}

// ---- 5. switching off again
{
  assert.match((await cli(['--no-replies'])).text, /^Off\./); assert.ok(T.hasToken() && !T.repliesAllowed()); assert.match((await cli(['--no-replies'])).text, /already/);
  T.saveToken(SECRET, true); scopes(READ); assert.match((await cli([])).text, /off again/); assert.strictEqual(T.repliesAllowed(), false, 'a new ordinary token ends it');
  figma(); assert.ok((await (await agent('accept')).call('reply_to_comment', say)).isError); assert.strictEqual(asked.length, 0);
}
assert.ok(!said.includes(SECRET)); assert.ok(!toPlugin.join('').includes(SECRET)); assert.ok(!said.includes('evil')); assert.match(said, /figma api reply 200/);
ws.close(); bridge.close?.(); rmSync(home, { recursive: true, force: true });
console.log('figma-replies: all checks passed');
process.exit(0);
