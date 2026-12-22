// Temporary check: what Windows allows for a node.exe that is running.
import { copyFileSync, mkdirSync, mkdtempSync, renameSync, rmSync, unlinkSync, existsSync, readdirSync } from 'node:fs';
import { spawn, execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const home = mkdtempSync(join(tmpdir(), 'swap-')); const dir = join(home, 'runtime'); mkdirSync(dir);
const exe = join(dir, 'node.exe'); copyFileSync(process.execPath, exe);
const code = `const h=require('http').createServer(async(q,r)=>{try{const c=require('child_process').execFileSync(process.execPath,['-p','1+1'],{encoding:'utf8'}).trim();const z=require('zlib').gzipSync('x').length;r.end('alive child='+c+' zlib='+z+' exec='+process.execPath)}catch(e){r.end('ERR '+e.message)}}).listen(0,'127.0.0.1',()=>console.log(h.address().port))`;
const p = spawn(exe, ['-e', code], { stdio: ['ignore', 'pipe', 'inherit'] });
const port = await new Promise((r) => p.stdout.once('data', (d) => r(String(d).trim())));
const ask = async () => (await fetch(`http://127.0.0.1:${port}/`)).text();
const step = (name, f) => { try { f(); console.log('YES', name); return true; } catch (e) { console.log('NO ', name, '-', e.code ?? e.message); return false; } };
console.log(process.platform, process.version, await ask());
step('overwrite the running exe', () => copyFileSync(process.execPath, exe));
step('delete the running exe', () => unlinkSync(exe));
if (!existsSync(exe)) console.log('    (the path is gone)');
if (step('rename the folder holding the running exe', () => renameSync(dir, join(home, 'moved')))) renameSync(join(home, 'moved'), dir);
const aside = join(home, 'node-old.exe');
step('rename the running exe itself', () => renameSync(exe, aside));
step('put a new exe in its place', () => copyFileSync(process.execPath, exe));
step('run the new exe', () => execFileSync(exe, ['--version']));
console.log('old process after the swap:', await ask());
step('delete the old exe while it still runs', () => unlinkSync(aside));
console.log('old file listed:', readdirSync(home).join(', '));
const t = Date.now(); p.kill(); await new Promise((r) => p.once('exit', r));
let tries = 0; while (existsSync(aside)) { tries++; try { rmSync(aside, { force: true }); } catch { /* again */ } await sleep(20); if (Date.now() - t > 10000) break; }
console.log(existsSync(aside) ? 'NO  still there' : 'YES', `deleted ${Date.now() - t} ms after the old process was told to stop, ${tries} tries`);
