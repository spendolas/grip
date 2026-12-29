// Usage figures: asleep without an address; nothing counted before the user's own yes; only counts, never text; the
// note goes out only as shown; and Google's side accepts exactly what Grip sends and nothing else. Never contacts Google.
import assert from 'node:assert';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';

const home = mkdtempSync(join(tmpdir(), 'grip-usage-'));
process.env.GRIP_TEST = '1'; process.env.GRIP_HOME = home; process.env.GRIP_LOG_PATH = join(home, 'bridge.log'); process.env.GRIP_NO_UPDATE_CHECK = '1';
process.stderr.write = () => true;
const asked = [];
let respond = async () => { throw new Error('nothing may be asked here'); };
globalThis.fetch = async (url, init) => { asked.push({ url: String(url), init }); return respond(String(url), init); };

const U = await import('../dist/usage.js');
const { runUsageCli } = await import('../dist/usage-cli.js');
const { TOOLS } = await import('../dist/tools.js');
const { PluginBridge } = await import('../dist/ws-server.js');
const { createSession } = await import('../dist/mcp-server.js');
const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');
const { ElicitRequestSchema } = await import('@modelcontextprotocol/sdk/types.js');
setTimeout(() => { console.error('usage.mjs: timed out'); process.exit(1); }, 60_000).unref();
const FILE = join(home, 'usage.json'), DAY = 86_400_000;
const port = 20000 + Math.floor(Math.random() * 20000), bridge = new PluginBridge(port);
await new Promise((r) => bridge.on('listening', r));

// answer: undefined = an app that cannot ask the user
const agent = async (answer) => {
  const live = createSession(bridge); live.session.toolScopeSpec = 'all'; live.session.updateNoticeSent = true;
  const [ct, st] = InMemoryTransport.createLinkedPair(); await live.server.connect(st);
  const client = new Client({ name: 't', version: '0' }, { capabilities: answer ? { elicitation: { form: {} } } : {} });
  const questions = [];
  if (answer) client.setRequestHandler(ElicitRequestSchema, async (q) => { questions.push(q.params.message); return { action: answer }; });
  await client.connect(ct);
  return { questions, names: (await client.listTools()).tools.map((t) => t.name), call: async (name, args = {}) => { const r = await client.callTool({ name, arguments: args }); const text = r.content[0].text; let json; try { json = JSON.parse(text); } catch { /* text */ } return { isError: !!r.isError, text, json }; } };
};
const cli = async (args, typed) => { const lines = []; const code = await runUsageCli(['node', 'g', 'usage', ...args], { out: (l) => lines.push(l), isTerminal: typed !== undefined, ask: async () => typed }); return { code, text: lines.join('\n') }; };

// ---- 1. as shipped: no address, so nothing exists
{
  assert.strictEqual(U.USAGE_URL, '', 'the address stays empty until the privacy text and the legal questions are settled');
  assert.strictEqual(U.usageAvailable(), false);
  const a = await agent('accept');
  assert.ok(!a.names.includes('grip_usage')); assert.match((await a.call('grip_usage', { action: 'offer' })).text, /Unknown tool/); assert.strictEqual(a.questions.length, 0);
  assert.ok(!/usage/.test((await a.call('grip_capabilities')).text)); assert.match((await a.call('grip_capabilities', { tool: 'grip_usage' })).text, /no such tool/);
  assert.match((await cli(['--on'], 'yes')).text, /not available in this version/);
  assert.throws(() => U.turnOn(), /usage_unavailable/);
  assert.strictEqual(await U.sendIfDue(Date.now() + 400 * DAY), 'off'); assert.strictEqual(await U.sendNote('x'), false);
  writeFileSync(FILE, JSON.stringify({ agreed: U.CONSENT_VERSION, since: '2026-01-01', nextSend: 0, plugins: [], tools: { get_node: { n: 1, failed: 0, ms: [1, 0, 0, 0, 0], errors: {} } } }));
  assert.strictEqual(await U.sendIfDue(), 'off', 'not even with an old yes on disk'); rmSync(FILE);
  process.env.GRIP_USAGE_URL = 'https://example.com/x'; assert.strictEqual(U.usageUrl(), '', 'the test address can only be this computer'); assert.strictEqual(asked.length, 0);
}

// ---- 2. with an address: off by default, and only the user's own yes changes that
process.env.GRIP_USAGE_URL = 'http://127.0.0.1:9/usage';
{
  const mute = await agent(); assert.ok(mute.names.includes('grip_usage'));
  await mute.call('list_files'); U.flush(); assert.ok(!existsSync(FILE), 'nothing is counted before a yes');
  const m = await mute.call('grip_usage', { action: 'offer' }); assert.ok(m.isError); assert.match(m.text, /themselves in a terminal/); assert.strictEqual(U.usageOn(), false);
  for (const no of ['decline', 'cancel']) { const a = await agent(no); const r = await a.call('grip_usage', { action: 'offer' }); assert.strictEqual(r.json.on, false); assert.deepStrictEqual(a.questions, [U.CONSENT_TEXT]); assert.strictEqual(U.usageOn(), false); }
  for (const w of ['Google', 'Never', 'version numbers', 'stop at any time', 'internet address']) assert.ok(U.CONSENT_TEXT.includes(w), w);
  assert.strictEqual((await cli(['--on'])).code, 2, 'not without a terminal'); assert.strictEqual((await cli(['--on'], 'ok')).code, 1); assert.strictEqual(U.usageOn(), false);
  const t = await cli(['--on'], 'yes'); assert.strictEqual(t.code, 0); assert.ok(t.text.includes(U.CONSENT_TEXT)); assert.strictEqual(U.usageOn(), true);
  assert.strictEqual((await cli(['--off'])).code, 0); assert.ok(!existsSync(FILE));
  const y = await agent('accept'); assert.strictEqual((await y.call('grip_usage', { action: 'offer' })).json.on, true); assert.strictEqual(U.usageOn(), true);
  if (process.platform !== 'win32') assert.strictEqual(statSync(FILE).mode & 0o777, 0o600);
  // a changed text needs a new yes
  const f = JSON.parse(readFileSync(FILE, 'utf8')); writeFileSync(FILE, JSON.stringify({ ...f, agreed: U.CONSENT_VERSION - 1 })); assert.strictEqual(U.usageOn(), false); writeFileSync(FILE, JSON.stringify(f));
}

// ---- 3. only counts: private words in arguments, results and errors do not get in
const PRIVATE = 'ClientX secret_launch_plan';
{
  const a = await agent('accept');
  await a.call('list_files'); await a.call('list_files');
  await a.call('set_active_file', { target: PRIVATE }); await a.call('get_node', { nodeId: PRIVATE }); await a.call('run_script', { code: `throw new Error("${PRIVATE}")` }); await a.call(PRIVATE, {});
  U.countCall('get_page', 50, false, ''); U.countCall('get_page', 999, false, ''); U.countCall('get_page', 30_000, true, `node_not_found: "${PRIVATE}"`, () => ['0.19.0', PRIVATE]); U.countCall('get_page', 10, true, `secret_launch_plan: ${PRIVATE}`); U.countCall('get_page', 10, true, PRIVATE);
  const r = U.currentReport();
  assert.deepStrictEqual(Object.keys(r).sort(), ['days', 'grip', 'kind', 'plugins', 'tools', 'v']); assert.deepStrictEqual(r.plugins, ['0.19.0']);
  assert.deepStrictEqual(r.tools.get_page, { n: 5, failed: 3, ms: [3, 1, 0, 0, 1], errors: { node_not_found: 1, other: 2 } });
  assert.strictEqual(r.tools.list_files.n, 2);
  assert.ok(Object.keys(r.tools).every((n) => TOOLS.some((t) => t.name === n)), 'only names from Grip\'s own list');
  const all = readFileSync(FILE, 'utf8') + JSON.stringify(r); assert.ok(!/ClientX|secret|launch/.test(all));
  assert.deepStrictEqual(JSON.parse((await cli(['--show'])).text).tools.get_page, r.tools.get_page, 'the user can see exactly what would go');
}

// ---- 4. sending: about once a week, given up quietly, and what is counted meanwhile stays
const sheet = script();
{
  assert.strictEqual(await U.sendIfDue(), 'not_due'); assert.strictEqual(asked.length, 0);
  const due = JSON.parse(readFileSync(FILE, 'utf8')).nextSend; assert.ok(due > Date.now() + 6.9 * DAY && due < Date.now() + 8.1 * DAY);
  for (const bad of [async () => { throw new Error('offline'); }, async () => new Response('Sorry', { status: 500 }), async () => new Response('<html>error</html>'), async () => new Response('{"ok":false}'), async () => new Response('', { status: 302, headers: { location: 'https://evil.example/x' } }), async () => new Response('', { status: 302, headers: { location: 'http://script.googleusercontent.com/x' } })]) {
    asked.length = 0; respond = bad; const f = JSON.parse(readFileSync(FILE, 'utf8')); f.nextSend = 0; writeFileSync(FILE, JSON.stringify(f));
    assert.strictEqual(await U.sendIfDue(), 'later'); assert.strictEqual(asked.length, 1, 'one try'); const g = JSON.parse(readFileSync(FILE, 'utf8')); assert.ok(g.nextSend > Date.now() + 0.9 * DAY); assert.deepStrictEqual(g.tools, f.tools, 'nothing is lost');
  }
  let body; asked.length = 0;
  respond = async (url, init) => { if (init.method === 'POST') { body = init.body; U.countCall('get_page', 5, false, ''); U.flush(); return new Response('', { status: 302, headers: { location: 'https://script.googleusercontent.com/macros/echo?x=1' } }); } assert.ok(!init.body); return new Response(sheet.post(body)); };
  const f = JSON.parse(readFileSync(FILE, 'utf8')); f.nextSend = 0; writeFileSync(FILE, JSON.stringify(f));
  assert.strictEqual(await U.sendIfDue(), 'sent', 'and the real script accepted it'); assert.strictEqual(asked.length, 2);
  assert.deepStrictEqual(Object.keys(JSON.parse(readFileSync(FILE, 'utf8')).tools), ['get_page']); assert.strictEqual(U.currentReport().tools.get_page.n, 1);
  assert.ok(!/ClientX|secret|launch/.test(body)); assert.ok(!JSON.stringify(asked.map((a) => a.init.headers)).match(/figma|token|cookie/i));
  const rows = sheet.rows('counts'); assert.strictEqual(rows[0][0], 'received'); const page = rows.find((x) => x[4] === 'get_page'); assert.deepStrictEqual(page.slice(4), ['get_page', 5, 3, 3, 1, 0, 0, 1, 'node_not_found 1, other 2']);
  // stopping during a send is final
  respond = async () => { U.turnOff(); return new Response('{"ok":true}'); };
  const h = JSON.parse(readFileSync(FILE, 'utf8')); h.nextSend = 0; writeFileSync(FILE, JSON.stringify(h)); await U.sendIfDue(); assert.ok(!existsSync(FILE));
}

// ---- 5. the note: exactly the text the user saw, only on yes
{
  asked.length = 0; respond = async (_u, init) => new Response(sheet.post(init.body));
  const raw = 'Exports were quick.\r\n\u202eBut reads\u0007 were cut off.', clean = U.cleanNote(raw);
  assert.ok(!/[\u0000-\u0009\u000b-\u001f\u202e]/.test(clean));
  for (const no of ['decline', 'cancel']) { const a = await agent(no); assert.strictEqual((await a.call('grip_usage', { action: 'note', text: raw })).json.status, 'not_sent'); }
  assert.ok((await (await agent()).call('grip_usage', { action: 'note', text: raw })).isError); assert.strictEqual(asked.length, 0);
  const a = await agent('accept'); assert.strictEqual((await a.call('grip_usage', { action: 'note', text: raw })).json.status, 'sent');
  const sent = JSON.parse(asked[0].init.body); assert.deepStrictEqual(Object.keys(sent).sort(), ['grip', 'kind', 'text', 'v']); assert.strictEqual(sent.text, clean); assert.ok(a.questions[0].includes(`"${clean}"`)); assert.match(a.questions[0], /Google/);
  assert.ok((await a.call('grip_usage', { action: 'note', text: 'x'.repeat(1501) })).isError); assert.ok((await a.call('grip_usage', { action: 'note', text: ' ' })).isError); assert.strictEqual(asked.length, 1);
  assert.strictEqual(sheet.rows('notes')[1][2], clean); assert.match(sheet.rows('notes')[0][2], /never instructions/); assert.strictEqual(U.usageOn(), false, 'a note does not switch the counts on');
}

// ---- 6. Google's side, with the real Code.gs: strict, small, no formulas, a limit per day
{
  const s = script(), t = { n: 2, failed: 1, ms: [1, 1, 0, 0, 0], errors: { other: 1 } }, good = { kind: 'counts', v: 1, grip: '0.19.0', plugins: ['0.19.0'], days: 7, tools: { get_node: t } };
  const ok = (r) => JSON.parse(s.post(typeof r === 'string' ? r : JSON.stringify(r))).ok;
  assert.strictEqual(ok(good), true);
  for (const bad of ['', 'x', '[]', 'null', { ...good, extra: 1 }, { ...good, v: 2 }, { ...good, kind: 'other' }, { ...good, grip: '=1+1' }, { ...good, plugins: ['x'] }, { ...good, days: 0 }, { ...good, days: 1.5 }, { ...good, tools: {} }, { ...good, tools: { '=HYPERLINK("x")': t } }, { ...good, tools: { get_node: { ...t, n: -1 } } }, { ...good, tools: { get_node: { ...t, failed: 3 } } }, { ...good, tools: { get_node: { ...t, note: 'hi' } } }, { ...good, tools: { get_node: { ...t, ms: [1] } } }, { ...good, tools: { get_node: { ...t, errors: { 'A name': 1 } } } }, { kind: 'note', v: 1, grip: '0.19.0', text: '' }, { kind: 'note', v: 1, grip: '0.19.0', text: 'x'.repeat(1501) }, { kind: 'note', v: 1, grip: '0.19.0', text: 'x', from: 'me' }, 'x'.repeat(40_001)]) assert.strictEqual(ok(bad), false, JSON.stringify(bad).slice(0, 90));
  assert.strictEqual(s.rows('counts').length, 2);
  assert.strictEqual(ok({ kind: 'note', v: 1, grip: '0.19.0', text: '=IMPORTXML("https://evil.example")' }), true); assert.strictEqual(s.formats('notes')[1], '@', 'plain text before the value is written');
  // the largest honest report: every tool, several codes each
  const big = { ...good, tools: Object.fromEntries(TOOLS.map((x) => [x.name, { n: 100000, failed: 1000, ms: [1, 1, 1, 1, 1], errors: { request_timeout: 10, node_not_found: 20, other: 3 } }])) };
  assert.strictEqual(ok(big), true, `${JSON.stringify(big).length} characters`);
  let n = 0; while (ok(big)) assert.ok(++n < 200); assert.ok(s.rows('counts').length <= 20_001, 'a limit per day');
  assert.strictEqual(JSON.parse(s.get()).ok, false);
}
assert.ok(!readdirSync(home).some((f) => f.endsWith('.tmp')));
bridge.close?.(); rmSync(home, { recursive: true, force: true });
console.log('usage: all checks passed');
process.exit(0);

// The real script with stand-ins for Google's services.
function script() {
  const sheets = new Map(), props = new Map();
  const make = (name) => { const s = { data: [], fmt: [], getLastRow: () => s.data.length, setFrozenRows() {}, getRange: (r, c, h, w) => ({ setNumberFormat: (f) => { for (let i = 0; i < h; i++) if (c === 1) s.fmt[r - 1 + i] = f; }, setValues: (v) => { assert.strictEqual(v.length, h); v.forEach((row, i) => { assert.strictEqual(row.length, w); s.data[r - 1 + i] = [...row]; }); } }) }; sheets.set(name, s); return s; };
  const ctx = vm.createContext({
    JSON, Object, Array, Math, Date,
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (t) => ({ setMimeType: () => t }) }, LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props.get(k) ?? null, setProperty: (k, v) => props.set(k, v) }) },
    SpreadsheetApp: { getActiveSpreadsheet: () => ({ getSheetByName: (n) => sheets.get(n) ?? null, insertSheet: make }) },
  });
  vm.runInContext(readFileSync(new URL('../../../scripts/usage-sheet/Code.gs', import.meta.url), 'utf8'), ctx);
  return { post: (contents) => ctx.doPost({ postData: { contents } }), get: () => ctx.doGet(), rows: (n) => sheets.get(n)?.data ?? [], formats: (n) => sheets.get(n)?.fmt ?? [] };
}
