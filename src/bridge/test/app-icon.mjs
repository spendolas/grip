// The icon of the macOS background app: written into a new app, added to an older one on daemon start, and never
// into the app of another install.
import assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { refreshAppIcon, writeAppIcon } from '../dist/app-icon.js';
import { FLAVOUR } from '../dist/flavour.gen.js';

const work = mkdtempSync(join(tmpdir(), 'grip-icon-'));
const source = readFileSync(new URL('../../../flavour/daemon.icns', import.meta.url));
const app = join(work, 'Applications', `${FLAVOUR.daemonAppName}.app`);
const plist = join(app, 'Contents', 'Info.plist'), icon = join(app, 'Contents', 'Resources', 'grip-daemon.icns');
const oldPlist = '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n<dict>\n  <key>CFBundleName</key><string>x</string>\n  <key>LSUIElement</key><true/>\n</dict>\n</plist>\n';
const home = process.env.HOME;
process.env.GRIP_TEST = '1';                                   // do not register the temp app with macOS
try {
  mkdirSync(join(app, 'Contents', 'MacOS'), { recursive: true });
  writeFileSync(plist, oldPlist);
  writeFileSync(join(app, 'Contents', 'MacOS', 'grip-daemon'), `#!/bin/bash\n  GRIP_SUPERVISED=1 "/n/node" "${work}/.grip/grip-bridge.mjs" --daemon --persistent &\n`);

  if (process.platform === 'darwin') {
    process.env.HOME = work;
    assert.equal(refreshAppIcon(join(work, '.other')), false, "another install's app is left alone");
    assert.ok(!existsSync(icon));
    assert.equal(refreshAppIcon(join(work, '.grip')), true, 'an app without an icon gets it');
    assert.equal(execFileSync('plutil', ['-extract', 'CFBundleIconFile', 'raw', plist], { encoding: 'utf8' }).trim(), 'grip-daemon');
    assert.equal(execFileSync('plutil', ['-extract', 'LSUIElement', 'raw', plist], { encoding: 'utf8' }).trim(), 'true', 'still hidden from the Dock');
    execFileSync('iconutil', ['-c', 'iconset', icon, '-o', join(work, 'x.iconset')]);
    assert.equal(readdirSync(join(work, 'x.iconset')).length, 10, 'macOS reads every size');
  } else assert.equal(writeAppIcon(app), true);
  assert.ok(readFileSync(icon).equals(source), 'the icon in the bundle is flavour/daemon.icns');
  assert.ok(!source.includes('icp4') && !source.includes('icp5'), 'the 16 and 32 px images are ic04/ic05: macOS tools read a PNG in icp4/icp5 as noise');
  assert.equal(writeAppIcon(app), false, 'nothing to do the second time');
  writeFileSync(icon, 'an older icon');
  assert.equal(writeAppIcon(app), true, 'an older icon is replaced');
  assert.equal(readFileSync(plist, 'utf8').split('CFBundleIconFile').length, 2, 'named once');
  assert.ok(!readdirSync(join(app, 'Contents')).some((f) => f.includes('.new-')), 'no temp file left');
} finally { process.env.HOME = home; rmSync(work, { recursive: true, force: true }); }
console.log('app-icon.mjs OK');
