// The Grip agent skill (skills/grip/SKILL.md): where it lives on the user's machine and how it is
// written. Shared by the installer and the in-place updater so both follow one rule: copy it into
// <CLAUDE_CONFIG_DIR|~/.claude>/skills/grip/ only when that config folder exists, and replace an
// existing copy only when it carries our `managed-by: grip-installer` marker, so a hand-edited or
// foreign skill is never overwritten.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';

export function skillDest(): string | null {
  const base = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude');
  return existsSync(base) ? join(base, 'skills', 'grip', 'SKILL.md') : null;
}

// Returns a one-line status for the installer / updater to print. Never throws.
export function installSkillText(next: string): string {
  const dest = skillDest();
  if (!dest) return 'no Claude config folder here';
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
