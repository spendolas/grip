// REAL Windows install smoke (CI windows-latest, or any Windows box): the release zip, bootstrap-runtime.ps1,
// the installer on the bundled node.exe, the daemon over HTTP, hand-over from another Node, and a stale
// runtime being replaced while the daemon runs. Skipped elsewhere. Needs `npm run build` first.
import assert from 'node:assert';
import { spawnSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'win32') { console.log('win-real.mjs: skipped (not Windows)'); process.exit(0); }
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const work = mkdtempSync(join(tmpdir(), 'grip-winreal-'));
const out = join(work, 'pkg'), dl = join(work, 'dl'), home = join(work, 'home');
mkdirSync(dl);
const run = (cmd, args, env = {}) => spawnSync(cmd, args, { encoding: 'utf8', env: { ...process.env, ...env }, timeout: 600_000 });
const ok = (r, what) => { if (r.status !== 0) { console.error(r.stdout, r.stderr); assert.fail(`${what} failed (exit ${r.status})`); } return r.stdout; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const env = { GRIP_HOME: home, GRIP_RUNTIME: '1', GRIP_NO_OPEN: '1', GRIP_TEST: '1', GRIP_WS_PORT: '27777', GRIP_HTTP_PORT: '27778', GRIP_IPC_PATH: '\\\\.\\pipe\\grip-winreal-' + process.pid };
const startup = join(process.env.APPDATA ?? '', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'GripDaemon.vbs');
const hadStartup = existsSync(startup);
const killGrip = () => spawnSync('powershell', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process -Filter "Name='node.exe'" | ? { $_.CommandLine -like '*${work.replace(/\\/g, '\\\\').replace(/'/g, "''")}*' -or $_.ExecutablePath -like '*${work.replace(/'/g, "''")}*' } | % { Stop-Process -Id $_.ProcessId -Force }`]);
const probe = async () => { const r = await fetch('http://127.0.0.1:27778/mcp', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 't', version: '1' } } }) }); return [r.status, await r.text()]; };

try {
  // 1. package, unpack like a user would
  ok(run('node', [join(root, 'scripts', 'package-release.mjs'), '--out', out]), 'package');
  ok(run(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', join(out, 'grip-install.zip'), '-C', dl]), 'unzip');
  const pkg = join(dl, 'grip');
  for (const f of ['bootstrap-runtime.ps1', 'bridge/install.mjs', 'bridge/grip-bridge.mjs']) assert.ok(existsSync(join(pkg, f)), f);

  // 2. bootstrap-runtime.ps1: real download, hash, Authenticode, swap; second run is a no-op
  const ps1 = (e) => run('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(pkg, 'bootstrap-runtime.ps1')], e);
  assert.match(ok(ps1(env), 'bootstrap #1'), /runtime:installed v\d+\.\d+\.\d+ win-x64/);
  assert.match(ok(ps1(env), 'bootstrap #2'), /runtime:current/);
  const rtNode = join(home, 'runtime', 'node.exe');
  assert.match(ok(run(rtNode, ['--version']), 'runtime node').trim(), /^v\d+\./);
  assert.deepStrictEqual(readdirSync(home).sort(), ['runtime'], 'no temp folders left by the bootstrap');

  // 3. installer on the bundled node.exe, always-on daemon; it fetches its own copy into a fresh home when asked
  ok(run(rtNode, [join(pkg, 'bridge', 'install.mjs'), '--no-register', '--no-wait', '--http'], env), 'installer');
  assert.ok(existsSync(join(home, 'grip-bridge.mjs')) && existsSync(join(home, 'figma-plugin', 'manifest.json')) && existsSync(join(home, 'pairing.json')));
  assert.ok(!existsSync(pkg), 'the installer removes the extracted package it ran from');
  let reply = null;
  for (let i = 0; i < 20 && !reply; i++) { try { reply = await probe(); } catch { await sleep(500); } }
  assert.ok(reply && reply[0] === 200 && /"serverInfo":\{"name":"grip"/.test(reply[1]), 'daemon answers over HTTP: ' + JSON.stringify(reply));

  // 4. hand-over: a bridge started by the runner's own node runs on the bundled node.exe
  const child = spawn('node', [join(home, 'grip-bridge.mjs')], { env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'ignore'] });
  let got = ''; child.stdout.on('data', (d) => (got += d));
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 't', version: '1' } } }) + '\n');
  for (let i = 0; i < 30 && !got.includes('serverInfo'); i++) await sleep(300);
  child.kill();
  assert.ok(got.includes('"name":"grip"'), 'a stdio shim started by another node works through the hand-over');

  // 5. stale runtime under a running daemon: the new one is fetched, never breaks the daemon, goes live by the next start
  killGrip(); await sleep(2000);
  writeFileSync(join(home, 'runtime', 'VERSION'), 'v0.0.1 win-x64\n');
  const daemon = spawn(rtNode, [join(home, 'grip-bridge.mjs'), '--daemon', '--persistent'], { env: { ...process.env, ...env, GRIP_LOG_PATH: join(home, 'log.txt') }, stdio: 'ignore', windowsHide: true });
  daemon.unref();
  let swapped = false;
  const verNow = () => readFileSync(join(home, 'runtime', 'VERSION'), 'utf8');
  for (let i = 0; i < 120 && !swapped; i++) { await sleep(1000); swapped = !verNow().startsWith('v0.0.1') || existsSync(join(home, 'runtime.new')); }
  assert.ok(swapped, 'the stale runtime was replaced or staged');
  assert.strictEqual((await probe())[0], 200, 'daemon still answers while its runtime is being replaced');
  killGrip(); await sleep(2000);
  const d2 = spawn(rtNode, [join(home, 'grip-bridge.mjs'), '--daemon', '--persistent'], { env: { ...process.env, ...env }, stdio: 'ignore', windowsHide: true }); d2.unref();
  for (let i = 0; i < 20; i++) { await sleep(500); if (!existsSync(join(home, 'runtime.new'))) break; }
  assert.ok(!readFileSync(join(home, 'runtime', 'VERSION'), 'utf8').startsWith('v0.0.1'), 'the new runtime is live after a restart');
  assert.ok(!existsSync(join(home, 'runtime.new')), 'nothing left staged');
  console.log('win-real.mjs OK');
} finally {
  killGrip(); await sleep(1500);
  if (!hadStartup) rmSync(startup, { force: true });
  try { rmSync(work, { recursive: true, force: true }); } catch { /* a locked exe: the runner is thrown away */ }
}
