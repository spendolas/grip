// The Grip skill: one copy in ~/.agents/skills/grip, a link to it from the Claude skills folder, and never a change
// to a skill the user edited. Runs on every OS, because the link is a junction on Windows.
import assert from 'node:assert';
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';

process.env.GRIP_TEST = '1';
delete process.env.CLAUDE_CONFIG_DIR;
const S = await import('../dist/skill.js');
const { FLAVOUR } = await import('../dist/flavour.gen.js');
const LINK = process.platform === 'win32' ? 'junction' : 'dir';
const current = readFileSync(new URL('../../../skills/grip/SKILL.md', import.meta.url), 'utf8');
const managed = (v) => `---\nname: grip\nmetadata:\n  managed-by: grip-installer\n---\n${v}\n`;

function fresh({ claude = true } = {}) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'grip-skill-')));
  process.env.HOME = process.env.USERPROFILE = home;
  process.env.GRIP_HOME = join(home, '.grip');
  if (claude) mkdirSync(join(home, '.claude'));
  const sharedDir = join(home, '.agents', 'skills', 'grip'), claudeDir = join(home, '.claude', 'skills', 'grip');
  const read = (d) => readFileSync(join(d, 'SKILL.md'), 'utf8');
  const put = (d, text) => { mkdirSync(d, { recursive: true }); writeFileSync(join(d, 'SKILL.md'), text); };
  const linked = () => lstatSync(claudeDir).isSymbolicLink() && realpathSync(claudeDir) === realpathSync(sharedDir);
  return { home, sharedDir, claudeDir, read, put, linked };
}
const noLinks = () => { throw new Error('no links here'); };

{ // the list of texts we shipped includes this one, so the next version recognises it as unchanged
  assert.strictEqual(S.SHIPPED_SKILLS.at(-1), S.skillHash(current), 'skills/grip/SKILL.md changed: put its hash at the end of SHIPPED_SKILLS in src/skill.ts (replace the last one if it was never released)');
}
{ // a first install, then an update, then nothing to do
  const t = fresh();
  assert.match(S.installSkillText(managed('v1')), /^installed .*one copy for all agents; .* is a link to it$/);
  assert.ok(t.linked());
  assert.match(S.installSkillText(managed('v2')), /^installed /);
  assert.deepStrictEqual([t.read(t.sharedDir), t.read(t.claudeDir)], [managed('v2'), managed('v2')], 'both places read the new text');
  assert.match(S.installSkillText(managed('v2')), /^already current/);
  assert.deepStrictEqual(readdirSync(join(t.home, '.claude', 'skills')), ['grip'], 'nothing is left over');
}
{ // no Claude here: only the shared copy; and with `create`, the link too
  const t = fresh({ claude: false });
  assert.match(S.installSkillText(managed('v1')), /one copy for all agents$/);
  assert.ok(existsSync(join(t.sharedDir, 'SKILL.md')) && !existsSync(join(t.home, '.claude')));
  S.installSkillText(managed('v1'), true);
  assert.ok(t.linked());
}
{ // first start after an update by an old bridge, which wrote the text into the Claude folder
  const t = fresh();
  t.put(t.claudeDir, current);
  writeFileSync(join(t.claudeDir, '.DS_Store'), 'x');
  assert.match(S.moveSkillToShared(), /^skill: installed /);
  assert.ok(t.linked());
  assert.strictEqual(t.read(t.sharedDir), current);
  assert.deepStrictEqual(readdirSync(join(t.home, '.claude', 'skills')), ['grip']);
  assert.strictEqual(S.moveSkillToShared(), null, 'the second start finds nothing to do');
  // an old bridge that updates again writes through the link: still one copy
  writeFileSync(join(t.claudeDir, 'SKILL.md'), managed('later'));
  assert.strictEqual(t.read(t.sharedDir), managed('later'));
}
{ // a start never adds a skill, and never touches one the user edited
  const t = fresh();
  assert.strictEqual(S.moveSkillToShared(), null);
  t.put(t.claudeDir, current + 'my own note\n');
  assert.strictEqual(S.moveSkillToShared(), null);
  assert.ok(!existsSync(join(t.home, '.agents')) && lstatSync(t.claudeDir).isDirectory());
}
{ // the user's versions: edited, their own, with files beside it, or a link of their own
  for (const make of [
    (t) => t.put(t.claudeDir, managed('v0, edited')),
    (t) => t.put(t.claudeDir, 'my own skill\n'),
    (t) => { t.put(t.claudeDir, current); writeFileSync(join(t.claudeDir, 'notes.md'), 'mine'); },
    (t) => { const mine = join(t.home, 'dotfiles', 'grip'); t.put(mine, current); mkdirSync(join(t.home, '.claude', 'skills')); symlinkSync(mine, t.claudeDir, LINK); },
  ]) {
    const t = fresh(); make(t);
    const before = [t.read(t.claudeDir), readdirSync(t.claudeDir), lstatSync(t.claudeDir).isSymbolicLink()];
    assert.match(S.installSkillText(managed('new')), /^left .* alone .* delete it and run the installer again/);
    assert.strictEqual(S.moveSkillToShared(), null);
    assert.deepStrictEqual([t.read(t.claudeDir), readdirSync(t.claudeDir), lstatSync(t.claudeDir).isSymbolicLink()], before);
    assert.ok(!existsSync(join(t.home, '.agents')), 'no second copy beside it');
  }
}
{ // the shared copy is edited after the install: it stays, for every agent
  const t = fresh();
  S.installSkillText(managed('v1'));
  t.put(t.sharedDir, managed('v1 and my note'));
  assert.match(S.installSkillText(managed('v2')), /^left .* alone \(you have changed it\)/);
  assert.strictEqual(t.read(t.claudeDir), managed('v1 and my note'));
}
{ // both folders are already one place: no link to itself
  const t = fresh();
  mkdirSync(join(t.home, '.claude', 'skills')); mkdirSync(join(t.home, '.agents'));
  symlinkSync(join(t.home, '.claude', 'skills'), join(t.home, '.agents', 'skills'), LINK);
  t.put(t.claudeDir, current);
  assert.strictEqual(S.moveSkillToShared(), null);
  assert.match(S.installSkillText(managed('v2')), /^installed /);
  assert.ok(!lstatSync(t.claudeDir).isSymbolicLink());
  assert.strictEqual(t.read(t.claudeDir), managed('v2'));
}
{ // no links on this disk: the skill stays, and is kept current, where it always was
  const t = fresh();
  t.put(t.claudeDir, current);
  assert.match(S.moveSkillToShared({ link: noLinks }), /no link could be made/);
  assert.ok(lstatSync(t.claudeDir).isDirectory() && !existsSync(t.sharedDir), 'one copy, in the old place');
  assert.match(S.installSkillText(managed('v2'), false, { link: noLinks }), /no link could be made/);
  assert.strictEqual(t.read(t.claudeDir), managed('v2'));
  assert.deepStrictEqual(readdirSync(join(t.home, '.claude', 'skills')), ['grip']);
}
{ // --no-skill is remembered until the user installs without it
  const t = fresh();
  S.declineSkill();
  assert.match(S.installSkillText(managed('v1')), /--no-skill/);
  assert.ok(!existsSync(t.sharedDir));
  assert.match(S.installSkillText(managed('v1'), false, { asked: true }), /^installed /);
  assert.match(S.installSkillText(managed('v2')), /^installed /);
}
{ // the real daemon: the installed bridge moves the skill when it starts, a bridge run from elsewhere does not
  const bundle = fileURLToPath(new URL('../../../bridge/grip-bridge.mjs', import.meta.url));
  const free = () => new Promise((res) => { const s = createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
  for (const installed of [true, false]) {
    const t = fresh();
    t.put(t.claudeDir, current);
    const home = join(t.home, FLAVOUR.homeDirName);
    mkdirSync(home, { recursive: true });
    copyFileSync(bundle, join(home, 'grip-bridge.mjs'));
    const log = join(t.home, 'bridge.log');
    const env = { ...process.env, GRIP_WS_PORT: String(await free()), GRIP_HTTP_PORT: String(await free()), GRIP_LOG_PATH: log, GRIP_STATUS_PATH: join(t.home, 'status.json'),
      GRIP_IPC_PATH: process.platform === 'win32' ? `\\\\.\\pipe\\grip-skill-${process.pid}-${installed}` : join(t.home, 's.sock'), GRIP_NO_UPDATE_CHECK: '1', GRIP_NO_RUNTIME: '1' };
    delete env.GRIP_HOME;
    const child = spawn(process.execPath, [installed ? join(home, 'grip-bridge.mjs') : bundle, '--daemon'], { env, stdio: 'ignore' });
    try {
      const started = () => existsSync(log) && /ipc server listening/.test(readFileSync(log, 'utf8')) && existsSync(join(t.home, 'status.json'));
      for (let i = 0; i < 300 && !(started() && (!installed || existsSync(t.sharedDir))); i++) await new Promise((r) => setTimeout(r, 50));
      assert.ok(started(), 'the daemon started');
      await new Promise((r) => setTimeout(r, 300));
    } finally { child.kill(); }
    assert.strictEqual(lstatSync(t.claudeDir).isSymbolicLink(), installed, installed ? readFileSync(log, 'utf8') : 'left alone');
    assert.strictEqual(existsSync(t.sharedDir), installed);
    assert.strictEqual(t.read(t.claudeDir), current);
  }
}
{ // a test run never writes into the real home folder
  process.env.HOME = process.env.USERPROFILE = userInfo().homedir;
  assert.strictEqual(S.installSkillText(managed('x')), 'skipped (test run)');
  assert.strictEqual(S.moveSkillToShared(), null);
}
console.log('skill.mjs OK');
