// The installer's registration is the agent's decision: --no-register installs the
// files but writes NO agent config, and --print-config prints details and installs nothing.
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';

const HERE = dirname(fileURLToPath(import.meta.url));
const INSTALLER = join(HERE, '..', '..', '..', 'bridge', 'install.mjs');
if (!existsSync(INSTALLER)) { console.log('install-register.mjs: bridge not built, skipped'); process.exit(0); }

const run = (flags, home, gripHome) => spawnSync(process.execPath, [INSTALLER, ...flags], {
  env: { ...process.env, HOME: home, USERPROFILE: home, GRIP_HOME: gripHome, GRIP_STATUS_PATH: join(gripHome, 'nostatus.json') },
  encoding: 'utf8',
});
const fresh = () => ({ home: mkdtempSync(join(tmpdir(), 'grip-reg-home-')), gh: mkdtempSync(join(tmpdir(), 'grip-reg-gh-')) });

{ // --print-config: details only, nothing installed, nothing written
  const { home, gh } = fresh();
  const r = run(['--print-config'], home, gh);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /http:\/\/127\.0\.0\.1:7778\/mcp/);
  assert.match(r.stdout, /Cursor \(~\/\.cursor\/mcp\.json\)/);
  assert.match(r.stdout, /\[mcp_servers\.grip\]/);
  assert.ok(!existsSync(join(gh, 'grip-bridge.mjs')), 'installed nothing');
  assert.ok(!existsSync(join(home, '.claude.json')), 'wrote no agent config');
}
{ // --no-register: files installed, no agent config, details printed
  const { home, gh } = fresh();
  const r = run(['--no-register'], home, gh);
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.ok(existsSync(join(gh, 'grip-bridge.mjs')), 'bridge installed');
  assert.ok(!existsSync(join(home, '.claude.json')), 'no ~/.claude.json written');
  assert.match(r.stdout, /Not registering \(--no-register\)/);
  assert.match(r.stdout, /Register Grip in your MCP client/);
  // a fresh install makes pairing required but opens NO window: that happens when the user says the plugin is imported
  assert.match(r.stdout, /pairing: required\. The pairing window opens only after/);
  assert.match(r.stdout, /pair --wait/);
  assert.match(r.stdout, /Import plugin from manifest/);
  assert.ok(!existsSync(join(gh, 'pairing-window.json')), 'no pairing window at install');
  const pj = JSON.parse(readFileSync(join(gh, 'pairing.json'), 'utf8'));
  assert.strictEqual(pj.required, true); assert.deepStrictEqual(pj.tokens, []);
  // running the installer again leaves an existing pairing setup alone
  const again = run(['--no-register'], home, gh);
  assert.match(again.stdout, /pairing: already set up/);
}

{ // a release-style layout: every file of figma-plugin/ is copied, payload.json (loader flavours) included
  const root = mkdtempSync(join(tmpdir(), 'grip-reg-zip-'));
  mkdirSync(join(root, 'bridge')); mkdirSync(join(root, 'figma-plugin'));
  for (const f of ['install.mjs', 'grip-bridge.mjs']) writeFileSync(join(root, 'bridge', f), readFileSync(join(HERE, '..', '..', '..', 'bridge', f)));
  const files = { 'manifest.json': '{}', 'code.js': '// shell', 'ui.html': '<html></html>', 'payload.json': '{"layout":1,"probe":true}' };
  for (const [n, t] of Object.entries(files)) writeFileSync(join(root, 'figma-plugin', n), t);
  const { home, gh } = fresh();
  const r = spawnSync(process.execPath, [join(root, 'bridge', 'install.mjs'), '--no-register'], {
    env: { ...process.env, HOME: home, USERPROFILE: home, GRIP_HOME: gh, GRIP_STATUS_PATH: join(gh, 'nostatus.json') }, encoding: 'utf8',
  });
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  for (const [n, t] of Object.entries(files)) assert.strictEqual(readFileSync(join(gh, 'figma-plugin', n), 'utf8'), t, `${n} copied into figma-plugin/`);
}

{ // chooseMcpName: pure decision
  const { chooseMcpName } = await import('../dist/mcp-name.js');
  const { FLAVOUR } = await import('../dist/flavour.gen.js');
  const ours = { command: '/n', args: ['/a'] };
  assert.deepStrictEqual(chooseMcpName('grip', undefined, undefined, ours), { name: 'grip' }, 'no existing entry');
  assert.deepStrictEqual(chooseMcpName('grip', undefined, { command: '/n', args: ['/a'] }, ours), { name: 'grip' }, 'same target');
  const foreign = chooseMcpName('grip', undefined, { url: 'http://127.0.0.1:9/mcp' }, ours);
  assert.match(foreign.refuse, /"grip".*already registered.*--mcp-name/);
  assert.match(foreign.refuse, /127\.0\.0\.1:9/);
  assert.deepStrictEqual(chooseMcpName('grip', 'other', undefined, ours), { name: 'other' }, 'flag overrides');
  assert.ok(chooseMcpName('grip', 'other', { command: '/x' }, ours).refuse, 'a flag name that is taken by something else is refused too');
  assert.strictEqual(FLAVOUR.mcpName, 'grip');
}
{ // the installer registers under FLAVOUR.mcpName, refuses a foreign entry, honours --mcp-name (JSON fallback: no claude on PATH)
  const noClaude = (flags, home, gh) => spawnSync(process.execPath, [INSTALLER, ...flags], {
    env: { ...process.env, HOME: home, USERPROFILE: home, GRIP_HOME: gh, GRIP_STATUS_PATH: join(gh, 'nostatus.json'), PATH: '/nonexistent' },
    encoding: 'utf8',
  });
  let { home, gh } = fresh();
  let r = noClaude([], home, gh);
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.ok(JSON.parse(readFileSync(join(home, '.claude.json'), 'utf8')).mcpServers.grip, 'registered as grip');
  r = noClaude([], home, gh);
  assert.strictEqual(r.status, 0, 're-running over our own entry is fine');
  ({ home, gh } = fresh());
  writeFileSync(join(home, '.claude.json'), JSON.stringify({ mcpServers: { grip: { type: 'http', url: 'http://127.0.0.1:1/mcp' } } }));
  r = noClaude([], home, gh);
  assert.notStrictEqual(r.status, 0, 'refuses a foreign entry');
  assert.match(r.stdout + r.stderr, /--mcp-name/);
  assert.strictEqual(JSON.parse(readFileSync(join(home, '.claude.json'), 'utf8')).mcpServers.grip.url, 'http://127.0.0.1:1/mcp', 'foreign entry untouched');
  r = noClaude(['--mcp-name', 'grip-alt'], home, gh);
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  const cfg = JSON.parse(readFileSync(join(home, '.claude.json'), 'utf8')).mcpServers;
  assert.ok(cfg['grip-alt'] && cfg.grip.url === 'http://127.0.0.1:1/mcp');
}
// the fake `claude` is a shell script, which Windows cannot execute (the config-file path above covers Windows)
if (process.platform !== 'win32') { // the CLI path uses the chosen name
  const { home, gh } = fresh();
  const bin = mkdtempSync(join(tmpdir(), 'grip-reg-bin-'));
  const logf = join(bin, 'calls.log');
  writeFileSync(join(bin, 'claude'), `#!/bin/sh\necho "$@" >> "${logf}"\n`);
  chmodSync(join(bin, 'claude'), 0o755);
  const r = spawnSync(process.execPath, [INSTALLER, '--mcp-name', 'grip-x'], {
    env: { ...process.env, HOME: home, USERPROFILE: home, GRIP_HOME: gh, GRIP_STATUS_PATH: join(gh, 'nostatus.json'), PATH: bin + ':' + process.env.PATH },
    encoding: 'utf8',
  });
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  const calls = readFileSync(logf, 'utf8');
  assert.match(calls, /mcp remove -s user grip-x/);
  assert.match(calls, /mcp add -s user grip-x /);
  assert.ok(!/ grip\n|user grip /.test(calls), 'never touched the default name');
}
{ // --mcp-name: value required, validated, trimmed; refusals exit before any file is written
  const { validMcpName, chooseMcpName } = await import('../dist/mcp-name.js');
  for (const ok of ['grip', 'grip-alt', 'a', 'A.b_c-1', 'x'.repeat(64)]) assert.ok(validMcpName(ok), ok);
  for (const bad of ['', ' ', '-x', '.x', '_x', 'a b', 'a/b', 'a"b', "a'b", 'a$b', 'x'.repeat(65), 'a\nb']) assert.ok(!validMcpName(bad), JSON.stringify(bad));
  // (d) the refusal names the stale-entry remedy
  const ref = chooseMcpName('grip', undefined, { url: 'http://127.0.0.1:9/mcp' }, { command: '/n', args: ['/a'] }).refuse;
  assert.match(ref, /claude mcp remove -s user grip/);
  assert.match(ref, /re-run/i);

  const noClaude = (flags, home, gh) => spawnSync(process.execPath, [INSTALLER, ...flags], {
    env: { ...process.env, HOME: home, USERPROFILE: home, GRIP_HOME: gh, GRIP_STATUS_PATH: join(gh, 'nostatus.json'), PATH: '/nonexistent' },
    encoding: 'utf8',
  });
  const nothingWritten = (home, gh, what) => {
    assert.ok(!existsSync(join(gh, 'grip-bridge.mjs')), `${what}: no bridge written`);
    assert.ok(!existsSync(join(gh, 'figma-plugin')), `${what}: no plugin written`);
  };
  // (a) a missing, empty or flag-looking value is an error, not ignored
  for (const flags of [['--mcp-name'], ['--mcp-name', ''], ['--mcp-name', '--http'], ['--mcp-name', '-x'], ['--mcp-name='], ['--no-register', '--mcp-name']]) {
    const { home, gh } = fresh();
    const r = noClaude(flags, home, gh);
    assert.notStrictEqual(r.status, 0, JSON.stringify(flags));
    assert.match(r.stderr, /--mcp-name needs a value/, JSON.stringify(flags));
    nothingWritten(home, gh, JSON.stringify(flags));
    assert.ok(!existsSync(join(home, '.claude.json')), 'no agent config');
  }
  // (b) an invalid name is refused right after parsing
  for (const bad of ['bad name', 'a/b', '.x', 'a"b']) {
    const { home, gh } = fresh();
    const r = noClaude(['--mcp-name', bad], home, gh);
    assert.notStrictEqual(r.status, 0, bad);
    assert.match(r.stderr, /--mcp-name/, bad);
    nothingWritten(home, gh, bad);
  }
  { // (b) the value is trimmed and the trimmed name is what the guard looks up and registers
    let { home, gh } = fresh();
    let r = noClaude(['--mcp-name', '  grip-t  '], home, gh);
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    assert.deepStrictEqual(Object.keys(JSON.parse(readFileSync(join(home, '.claude.json'), 'utf8')).mcpServers), ['grip-t']);
    ({ home, gh } = fresh());
    writeFileSync(join(home, '.claude.json'), JSON.stringify({ mcpServers: { 'grip-t': { type: 'http', url: 'http://127.0.0.1:1/mcp' } } }));
    r = noClaude(['--mcp-name= grip-t '], home, gh);
    assert.notStrictEqual(r.status, 0, 'a padded name still hits the guard for the trimmed name');
    assert.strictEqual(JSON.parse(readFileSync(join(home, '.claude.json'), 'utf8')).mcpServers['grip-t'].url, 'http://127.0.0.1:1/mcp');
  }
  { // (c)+(d) a refusal exits before installBridge/installPlugin write anything
    const { home, gh } = fresh();
    writeFileSync(join(home, '.claude.json'), JSON.stringify({ mcpServers: { grip: { type: 'http', url: 'http://127.0.0.1:1/mcp' } } }));
    const r = noClaude([], home, gh);
    assert.notStrictEqual(r.status, 0);
    assert.match(r.stderr, /claude mcp remove -s user grip/);
    nothingWritten(home, gh, 'refusal');
    assert.ok(!existsSync(join(gh, 'pairing.json')), 'refusal: no pairing set up');
  }
}
{ // CLAUDE_CONFIG_DIR: the guard and the JSON writer use $CLAUDE_CONFIG_DIR/.claude.json
  const cfgEnv = (home, gh, cdir) => ({ ...process.env, HOME: home, USERPROFILE: home, GRIP_HOME: gh, GRIP_STATUS_PATH: join(gh, 'nostatus.json'), PATH: '/nonexistent', CLAUDE_CONFIG_DIR: cdir });
  const go = (home, gh, cdir) => spawnSync(process.execPath, [INSTALLER], { env: cfgEnv(home, gh, cdir), encoding: 'utf8' });
  { // writer
    const { home, gh } = fresh(); const cdir = mkdtempSync(join(tmpdir(), 'grip-reg-cfg-'));
    const r = go(home, gh, cdir);
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    assert.ok(JSON.parse(readFileSync(join(cdir, '.claude.json'), 'utf8')).mcpServers.grip, 'registered in CLAUDE_CONFIG_DIR');
    assert.ok(!existsSync(join(home, '.claude.json')), 'home config untouched');
  }
  { // guard reads the config dir's file
    const { home, gh } = fresh(); const cdir = mkdtempSync(join(tmpdir(), 'grip-reg-cfg-'));
    writeFileSync(join(cdir, '.claude.json'), JSON.stringify({ mcpServers: { grip: { type: 'http', url: 'http://127.0.0.1:1/mcp' } } }));
    const r = go(home, gh, cdir);
    assert.notStrictEqual(r.status, 0, 'foreign grip entry in CLAUDE_CONFIG_DIR is refused');
    assert.match(r.stderr, /claude mcp remove -s user grip/);
  }
}

// ---- downloaded files are removed after the install (strictly), the skill is installed, the footprint is reported
{
  const mkRelease = (extra) => {
    const dl = mkdtempSync(join(tmpdir(), 'grip-dl-'));
    const root = join(dl, 'extract', 'grip');
    mkdirSync(join(root, 'bridge'), { recursive: true }); mkdirSync(join(root, 'figma-plugin')); mkdirSync(join(root, 'skills', 'grip'), { recursive: true });
    for (const f of ['install.mjs', 'grip-bridge.mjs']) writeFileSync(join(root, 'bridge', f), readFileSync(join(HERE, '..', '..', '..', 'bridge', f)));
    for (const n of ['manifest.json', 'code.js', 'ui.html']) writeFileSync(join(root, 'figma-plugin', n), '{}');
    writeFileSync(join(root, 'skills', 'grip', 'SKILL.md'), '---\nname: grip\nmanaged-by: grip-installer\n---\nskill body\n');
    writeFileSync(join(dl, 'grip-install.zip'), 'zip'); writeFileSync(join(dl, 'SHA256SUMS.txt'), 'sums');
    if (extra) writeFileSync(join(root, extra), 'mine');
    return { dl, root };
  };
  const go = (root, flags = []) => {
    const { home, gh } = fresh();
    mkdirSync(join(home, '.claude'));   // a Claude config folder exists, so the skill goes in
    const r = spawnSync(process.execPath, [join(root, 'bridge', 'install.mjs'), '--no-register', ...flags], {
      env: { ...process.env, HOME: home, USERPROFILE: home, GRIP_HOME: gh, GRIP_STATUS_PATH: join(gh, 'nostatus.json') }, encoding: 'utf8',
    });
    return { r, home, gh };
  };
  { const { dl, root } = mkRelease(); const { r, home, gh } = go(root);
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    assert.ok(!existsSync(dl), 'the extracted folder, the archive and the temp folder are gone');
    assert.ok(existsSync(join(gh, 'figma-plugin', 'manifest.json')) && existsSync(join(gh, 'grip-bridge.mjs')), 'what the bridge needs is kept');
    assert.ok(existsSync(join(home, '.agents', 'skills', 'grip', 'SKILL.md')), 'the skill is installed in the shared folder');
    assert.ok(lstatSync(join(home, '.claude', 'skills', 'grip')).isSymbolicLink(), 'the Claude folder links to it');
    assert.ok(readFileSync(join(home, '.claude', 'skills', 'grip', 'SKILL.md'), 'utf8').includes('skill body'));
    assert.ok(r.stdout.includes(`Agent skill (a short guide to Grip for your agent): installed ${join(home, '.agents', 'skills', 'grip', 'SKILL.md')}`), 'the user is told where it went');
    assert.match(r.stdout, /Footprint/); assert.match(r.stdout, /Removed/); assert.match(r.stdout, /Kept, in/);
    assert.match(r.stdout, /pair --wait/); }
  { const { root } = mkRelease(); const { r, home, gh } = go(root, ['--no-skill']);
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    assert.ok(!existsSync(join(home, '.agents')) && !existsSync(join(home, '.claude', 'skills')), '--no-skill writes no skill');
    assert.strictEqual(JSON.parse(readFileSync(join(gh, 'skill.json'), 'utf8')).skip, true, 'and later updates know'); }
  { const { dl, root } = mkRelease(); const { r } = go(root, ['--keep-download']);
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    assert.ok(existsSync(join(root, 'bridge', 'install.mjs')) && existsSync(join(dl, 'grip-install.zip')), '--keep-download keeps everything'); }
  { const { dl, root } = mkRelease('my-notes.txt'); const { r } = go(root);
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    assert.ok(existsSync(join(root, 'my-notes.txt')), 'a folder holding files that are not the release is never removed');
    assert.match(r.stdout, /left in place/); }
}
console.log('install-register.mjs OK');
