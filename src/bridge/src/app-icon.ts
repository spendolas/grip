// The icon of the macOS background app (~/Applications/<name>.app). It is embedded in the bundle
// (flavour/daemon.icns, see scripts/gen-flavour.mjs), so the installer and the updater need no extra file: the
// installer writes it into a new app, and the daemon adds it to an app made by an older version.
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { APP_ICON_BASE64 } from './app-icon.gen.js';
import { FLAVOUR } from './flavour.gen.js';

const ICON = 'grip-daemon';
const LSREGISTER = '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister';

function replace(path: string, data: Buffer | string): void {
  const tmp = `${path}.new-${process.pid}`;
  writeFileSync(tmp, data);
  renameSync(tmp, path);
}

// Puts the icon into the app. Returns true if it changed something.
export function writeAppIcon(app: string): boolean {
  if (!APP_ICON_BASE64) return false;
  const plist = join(app, 'Contents', 'Info.plist');
  const file = join(app, 'Contents', 'Resources', `${ICON}.icns`);
  const icon = Buffer.from(APP_ICON_BASE64, 'base64');
  const text = readFileSync(plist, 'utf8');
  const named = text.includes('<key>CFBundleIconFile</key>');
  if (named && existsSync(file) && readFileSync(file).equals(icon)) return false;
  mkdirSync(dirname(file), { recursive: true });
  replace(file, icon);
  if (!named) replace(plist, text.replace(/<dict>/, `<dict>\n  <key>CFBundleIconFile</key><string>${ICON}</string>`));
  return true;
}

// On daemon start: an app made before it had an icon, or with an older one, gets the current one. Only the app
// whose launcher starts THIS install (a test or a second install must not touch another one's app).
export function refreshAppIcon(home: string): boolean {
  if (process.platform !== 'darwin') return false;
  try {
    const app = join(process.env.HOME ?? '', 'Applications', `${FLAVOUR.daemonAppName}.app`);
    const launcher = join(app, 'Contents', 'MacOS', 'grip-daemon');
    if (!existsSync(launcher) || !readFileSync(launcher, 'utf8').includes(`"${home}/`)) return false;
    if (!writeAppIcon(app)) return false;
    const now = new Date();
    utimesSync(app, now, now);                                  // Finder caches icons by the app's date
    if (process.env.GRIP_TEST !== '1') execFile(LSREGISTER, ['-f', app], () => { /* only a cache refresh */ });
    return true;
  } catch { return false; }
}
