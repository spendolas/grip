// Run: node --test scripts/line-endings.test.mjs
// Tests, shell scripts and the plugin templates are read byte for byte, so a CRLF checkout
// (git on Windows converts by default) breaks them with errors that do not mention line endings.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
const skip = existsSync(join(root, '.git')) ? false : 'not a git checkout';

test('.gitattributes forces LF in every checkout', { skip }, () => {
  for (const f of ['TOOLS.md', 'skills/grip/SKILL.md', 'src/bridge/scripts/_flavour.sh', 'src/plugin/templates/manifest.json']) {
    assert.match(git('check-attr', 'eol', '--', f), /: eol: lf$/m, `${f}: .gitattributes must force eol=lf`);
  }
});

test('no tracked text file has CRLF line endings', { skip }, () => {
  const bad = git('ls-files', '--eol', '-z').split('\0')
    .filter((row) => /(^|\s)[iw]\/(crlf|mixed)\s/.test(row))
    .map((row) => row.slice(row.indexOf('\t') + 1));
  assert.deepEqual(bad, [], 'CRLF line endings. Convert these files to LF (after adding .gitattributes, a fresh clone does it):\n' + bad.join('\n'));
});
