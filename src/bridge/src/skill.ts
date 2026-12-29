// The Grip agent skill (skills/grip/SKILL.md): where it lives on the user's machine and how it gets there.
// Shared by the installer, the in-place updater and the daemon's first start, so all three follow one rule:
//
//   ONE copy, in the folder agents share (~/.agents/skills/grip). Claude Code reads only its own skills folder
//   but follows links, so <CLAUDE_CONFIG_DIR|~/.claude>/skills/grip is a link to that copy.
//
// A skill the user has edited, or one that is not ours, is never overwritten, moved or replaced by a link. "Edited"
// means: the text is none we ever shipped or wrote (SHIPPED_SKILLS, plus the hash recorded at the last write), or
// there are other files next to it. If a link cannot be made, the skill stays in the Claude folder as before.
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync, rmdirSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { homedir, userInfo } from 'node:os';
import { liveIdentity } from './identity.js';

// sha256 of every skill text a release carried, oldest first. test/skill.mjs fails until the current text is listed.
export const SHIPPED_SKILLS = [
  '98c23698789b6bbb8f079446eb37c36fb2c461ef87d7dd449447d9f3f669261a',   // 0.15.0
  'b4603f320ed73b248c5dc3c9589381f1d465bc0bad2c5b529a7ecfb5f0b06329',   // 0.15.3
  '8713b14296026f0808f59fad5fa0d6f61141cb5a8527be62f0ab06ef65485fb1',   // 0.15.4
  'a1ba51c00f2eb6305b37021efcf207527b7ae3c1f1c0f3cf7a3a984d6d25b024',   // 0.15.4
  '4b9533a73b5100f2026750a3b83e4a256efcad2ef54e91e38c489b783d068ce5',   // 0.17.0
  'eb8eb500174736da04725a0ca5971519f9c047688120ebb1da5d48688f5128be',   // 0.17.0
  'c0cc7b44ecd5a879475f281bd0b2f7fa0d4ee7609f2da3d7f6e2c222fcf8b163',   // 0.18.0
  '91e250b587aa8a0fd1519bb3630ee637c1314330bd396df408578dd2ca3d628e',   // 0.19.0
];

export const skillHash = (text: string): string => createHash('sha256').update(text.replace(/\r\n/g, '\n')).digest('hex');

const recordPath = () => join(liveIdentity().home, 'skill.json');
function readRecord(): { sha256?: string; skip?: boolean } {
  try { return JSON.parse(readFileSync(recordPath(), 'utf8')) ?? {}; } catch { return {}; }
}
function writeRecord(r: { sha256?: string; skip?: boolean }): void {
  try { mkdirSync(dirname(recordPath()), { recursive: true }); writeFileSync(recordPath(), JSON.stringify(r) + '\n', { mode: 0o600 }); } catch { /* advisory */ }
}
// The installer's --no-skill: later updates leave the skill out too.
export function declineSkill(): void { writeRecord({ skip: true }); }

export const sharedSkillDir = (): string => join(homedir(), '.agents', 'skills', 'grip');
// `create`: the installer passes true when Claude is installed here (its CLI is on the PATH) but its
// config folder has not been made yet, so the link is still put where Claude will look for it.
export function claudeSkillDir(create = false): string | null {
  const base = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude');
  return existsSync(base) || create ? join(base, 'skills', 'grip') : null;
}

type Kind = 'missing' | 'ours' | 'edited' | 'foreign' | 'link';
interface Found { kind: Kind; text?: string }

const JUNK = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini']);

function look(dir: string): Found {
  let st;
  try { st = lstatSync(dir); } catch { return { kind: 'missing' }; }
  if (st.isSymbolicLink()) return { kind: 'link' };
  if (!st.isDirectory()) return { kind: 'foreign' };
  const files = readdirSync(dir).filter((f) => !JUNK.has(f));
  if (!files.length) return { kind: 'missing' };   // an empty folder holds nothing to protect
  if (!files.includes('SKILL.md')) return { kind: 'foreign' };
  const text = readFileSync(join(dir, 'SKILL.md'), 'utf8');
  if (!/managed-by:\s*grip-installer/.test(text)) return { kind: 'foreign', text };
  const h = skillHash(text);
  const known = SHIPPED_SKILLS.includes(h) || readRecord().sha256 === h;
  return { kind: known && files.length === 1 ? 'ours' : 'edited', text };
}

function pointsTo(link: string, target: string): boolean {
  try { if (realpathSync(link) === realpathSync(target)) return true; } catch { /* one of them is not there */ }
  try { return resolve(dirname(link), readlinkSync(link)) === resolve(target); } catch { return false; }
}
// Some people link one skills folder to the other. Then both paths are the same place and no link of ours is needed.
function realDir(p: string): string {
  try { return realpathSync(p); } catch { const up = dirname(p); return up === p ? p : join(realDir(up), p.slice(up.length).replace(/^[\\/]/, '')); }
}

function writeText(dir: string, text: string): void {
  mkdirSync(dir, { recursive: true });
  const tmp = join(dir, `.SKILL.md.tmp-${process.pid}`);
  try { writeFileSync(tmp, text); renameSync(tmp, join(dir, 'SKILL.md')); }
  catch (err) { try { rmSync(tmp, { force: true }); } catch { /* ignore */ } throw err; }
  writeRecord({ sha256: skillHash(text) });
}

// Removes a skill folder that holds only our text (checked by the caller) and OS junk, file by file.
function removeOurs(dir: string): void {
  for (const f of readdirSync(dir)) if (f === 'SKILL.md' || JUNK.has(f)) unlinkSync(join(dir, f));
  rmdirSync(dir);
}

type MakeLink = (target: string, path: string) => void;
// A junction needs no administrator rights on Windows; a symbolic link would.
const makeLink: MakeLink = (target, path) => symlinkSync(target, path, process.platform === 'win32' ? 'junction' : 'dir');

// Turns the Claude folder's copy into a link to the shared one. The old folder is only set aside until the
// link has been read through, and comes back if anything fails.
function linkClaude(claude: string, shared: string, link: MakeLink): void {
  mkdirSync(dirname(claude), { recursive: true });
  const aside = join(dirname(claude), `.grip-moving-${process.pid}`);
  const had = existsSync(claude);
  if (had) renameSync(claude, aside);
  try {
    link(shared, claude);
    if (readFileSync(join(claude, 'SKILL.md'), 'utf8') !== readFileSync(join(shared, 'SKILL.md'), 'utf8')) throw new Error('the link does not lead to the skill');
  } catch (err) {
    try { if (lstatSync(claude).isSymbolicLink()) unlinkSync(claude); } catch { /* no link was made */ }
    if (had) renameSync(aside, claude);
    throw err;
  }
  if (had) { try { removeOurs(aside); } catch { /* harmless: a hidden leftover folder */ } }
}

const hint = 'To get the current text, delete it and run the installer again.';

function place(next: string, create: boolean, link: MakeLink): string {
  const shared = sharedSkillDir();
  const claude = claudeSkillDir(create);
  const sharedFile = join(shared, 'SKILL.md');
  const s = look(shared);
  if (s.kind === 'foreign' || s.kind === 'link') return `left ${shared} alone (it is not managed by the installer)`;
  const same = claude !== null && realDir(claude) === realDir(shared) && look(claude).kind !== 'link';
  const c: Found = claude === null || same ? { kind: 'missing' } : look(claude);
  const linked = claude !== null && c.kind === 'link' && pointsTo(claude, shared);

  // The user's own version in the Claude folder: it stays, and no second copy is put beside it.
  if (claude !== null && !linked && (c.kind === 'edited' || c.kind === 'foreign' || c.kind === 'link')) {
    const why = c.kind === 'edited' ? 'you have changed it' : 'it is not managed by the installer';
    if (s.kind === 'ours' && s.text !== next) writeText(shared, next);
    return `left ${claude} alone (${why}). ${hint}`;
  }

  const fresh = s.kind === 'missing';
  const current = s.text === next;
  if (s.kind !== 'edited' && !current) writeText(shared, next);
  if (claude !== null && !same && !linked) {
    try { linkClaude(claude, shared, link); }
    catch (err) {
      if (!fresh) return `could not link ${claude} to ${shared}: ${(err as Error).message}`;
      // No links here: keep one copy, where it has always been.
      removeOurs(shared);
      if (c.text !== next) writeText(claude, next);
      return `installed ${join(claude, 'SKILL.md')} (no link could be made to the shared folder: ${(err as Error).message})`;
    }
  }
  if (s.kind === 'edited') return `left ${sharedFile} alone (you have changed it). ${hint}`;
  const where = `${sharedFile}, one copy for all agents` + (claude !== null && !same ? `; ${claude} is a link to it` : '');
  return current && (claude === null || same || linked) ? `already current: ${where}` : `installed ${where}`;
}

// A test run must never reach the real home folder of whoever runs it.
function testRunInRealHome(): boolean {
  if (process.env.GRIP_TEST !== '1') return false;
  try { return resolve(homedir()) === resolve(userInfo().homedir); } catch { return true; }
}

// Returns a one-line status for the installer / updater to print. Never throws.
export function installSkillText(next: string, create = false, opts: { asked?: boolean; link?: MakeLink } = {}): string {
  if (testRunInRealHome()) return 'skipped (test run)';
  if (readRecord().skip) {
    if (!opts.asked) return 'skipped (installed with --no-skill)';
    writeRecord({});
  }
  try { return place(next, create, opts.link ?? makeLink); }
  catch (err) { return `could not install: ${(err as Error).message}`; }
}

// The update TO this version is still carried out by the old bridge, which writes the skill into the Claude folder.
// So the new bridge moves an unchanged copy to the shared folder when it starts. It never adds a skill where there
// was none. Returns a line for the log, or null when there was nothing to do.
export function moveSkillToShared(opts: { link?: MakeLink } = {}): string | null {
  if (testRunInRealHome()) return null;
  try {
    const claude = claudeSkillDir();
    if (!claude) return null;
    const c = look(claude);
    if (c.kind !== 'ours' || c.text === undefined) return null;
    if (realDir(claude) === realDir(sharedSkillDir())) return null;
    const s = look(sharedSkillDir());
    // Both there: keep the later text.
    const age = (t: string) => SHIPPED_SKILLS.indexOf(skillHash(t));
    const text = s.kind === 'ours' && s.text !== undefined && age(s.text) > age(c.text) ? s.text : c.text;
    return `skill: ${place(text, false, opts.link ?? makeLink)}`;
  } catch (err) { return `skill: not moved: ${(err as Error).message}`; }
}
