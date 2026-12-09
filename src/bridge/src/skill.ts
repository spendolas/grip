// The Grip agent skill (skills/grip/SKILL.md): where it lives on the user's machine and how it is
// written. Shared by the installer and the in-place updater so both follow one rule: copy it into
// <CLAUDE_CONFIG_DIR|~/.claude>/skills/grip/ only when that config folder exists, and replace an
// existing copy only when it carries our `managed-by: grip-installer` marker, so a hand-edited or
// foreign skill is never overwritten.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';

// `create`: the installer passes true when Claude is installed here (its CLI is on the PATH) but its
// config folder has not been made yet, so the skill is still put where Claude will look for it.
export function skillDest(create = false): string | null {
  const base = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude');
  return existsSync(base) || create ? join(base, 'skills', 'grip', 'SKILL.md') : null;
}

// Returns a one-line status for the installer / updater to print. Never throws.
export function installSkillText(next: string, create = false): string {
  const dest = skillDest(create);
  if (!dest) return 'skipped: no Claude config folder here (copy skills/grip/SKILL.md into your agent\'s skills folder if it reads Claude skills)';
  try {
    if (existsSync(dest)) {
      const cur = readFileSync(dest, 'utf8');
      if (cur === next) return 'already current';
      if (!/managed-by:\s*grip-installer/.test(cur)) return `left ${dest} alone (it is not managed by the installer)`;
    }
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, next);
    return `installed ${dest}`;
  } catch (err) {
    return `could not install: ${(err as Error).message}`;
  }
}
