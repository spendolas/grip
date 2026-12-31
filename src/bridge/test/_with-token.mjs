// The features that use a Figma token are off in Grip (src/token-features.ts), and nothing but a different build turns them
// on. This makes one for a test: a copy of the compiled code, next to dist so that its packages resolve, with that one
// file changed. It is deleted when the test ends and never packaged.
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join } from 'node:path';

const bridge = fileURLToPath(new URL('..', import.meta.url));
export const distWithToken = mkdtempSync(join(bridge, 'dist-with-token-'));
process.on('exit', () => { try { rmSync(distWithToken, { recursive: true, force: true }); } catch { /* ignored by git */ } });
cpSync(join(bridge, 'dist'), distWithToken, { recursive: true });
const file = join(distWithToken, 'token-features.js'), code = readFileSync(file, 'utf8'), on = code.replace('TOKEN_FEATURES = false', 'TOKEN_FEATURES = true');
if (on === code) throw new Error('token-features.js does not look as expected');
writeFileSync(file, on);
export const load = (name) => import(pathToFileURL(join(distWithToken, name)).href);
