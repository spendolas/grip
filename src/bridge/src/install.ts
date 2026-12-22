// grip install — sets up the local half of Grip.
//
// The Figma plugin is inert on its own: it opens a WebSocket to 127.0.0.1:7777
// and nothing is listening until this bridge runs. This installs it.
//
// Ships as a BUNDLE (bridge/install.js) sitting next to bridge/grip-bridge.js,
// which is itself a single self-contained file. So installing is: copy one file
// to a stable home, then register it with the agent. No npm, no node_modules.
//
// --http is the recommended install: an always-on daemon, using each platform's
// own mechanism (all inlined here — no shell scripts shipped), registered over
// HTTP. Without the flag it is stdio + on-demand: nothing stays running, and the
// first agent call spawns the daemon (the plugin is grey until then).
//
// Usage:
//   node install.js --http         # always-on daemon + HTTP (recommended)
//   node install.js                # stdio, on demand; registers with Claude
//   node install.js --no-register  # install the files only; the agent registers Grip in ITS client
//   node install.js --print-config # print the connection details and ready-to-paste snippets, install nothing

import { execFileSync, spawn } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, rmdirSync, statSync, writeFileSync } from 'node:fs';
import { homedir, platform, tmpdir } from 'node:os';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { detectInstallSource, gripHome, stopRunningDaemon, writeInstallRecord } from './update.js';
import { INSTALL_WINDOW_MS, PairingStore, prepareInstall, waitForPairing } from './pairing.js';
import { BRIDGE_VERSION, MIN_NODE_MAJOR } from './types.js';
import { writeAppIcon } from './app-icon.js';
import { ensureRuntime, runtimeNodePath, runtimeState } from './runtime.js';
import { FLAVOUR } from './flavour.gen.js';
import { liveIdentity } from './identity.js';
import { installSkillText } from './skill.js';
import { chooseMcpName, validMcpName, type McpTarget } from './mcp-name.js';
import { createInterface } from 'node:readline';   // phase 2B
import { createForeignGuardFromFlavour, foreignCliLines, preflightForeign } from './foreign-guard.js';   // phase 2B

const args = new Set(process.argv.slice(2));
const wantHttp = args.has('--http');
const noRegister = args.has('--no-register');
const printConfig = args.has('--print-config');
const noSkill = args.has('--no-skill');
// Reveal the manifest in the file manager and copy its path (skipped: --no-open, GRIP_NO_OPEN, CI, tests).
// A relocated GRIP_HOME means a test or a custom setup, never a person about to import the plugin.
const noOpen = args.has('--no-open') || !!process.env.GRIP_NO_OPEN || !!process.env.CI || !!process.env.GRIP_TEST || !!process.env.GRIP_HOME;
// Keep the extracted installer (and the archive it came from) instead of removing them at the end.
const keepDownload = args.has('--keep-download') || !!process.env.GRIP_KEEP_DOWNLOAD;
// Do not stop at the "plugin imported?" prompt (an interactive run only) and do not open a pairing window.
const noWait = args.has('--no-wait') || !!process.env.GRIP_NO_OPEN;
// Skip the private Node runtime and use the Node running this installer (a relocated GRIP_HOME, i.e. a test or a
// custom setup, does so unless GRIP_RUNTIME=1 asks for the runtime).
const useSystemNode = args.has('--system-node') || !!process.env.GRIP_NO_RUNTIME || !!process.env.GRIP_FAKE_PLATFORM || (!!process.env.GRIP_HOME && process.env.GRIP_RUNTIME !== '1');
// --mcp-name <name> | --mcp-name=<name>: present means a value is required (a missing,
// empty or flag-looking value is an error, never silently the default), trimmed, and
// held to MCP_NAME_RE. The trimmed value is the one used everywhere after this.
const mcpNameFlag = ((): string | undefined => {
  const argv = process.argv.slice(2);
  let raw: string | undefined;
  let present = false;
  const i = argv.indexOf('--mcp-name');
  if (i >= 0) { present = true; raw = argv[i + 1]; }
  else {
    const eq = argv.find((a) => a.startsWith('--mcp-name='));
    if (eq !== undefined) { present = true; raw = eq.slice('--mcp-name='.length); }
  }
  if (!present) return undefined;
  const v = (raw ?? '').trim();
  if (!v || v.startsWith('-')) die('--mcp-name needs a value');
  if (!validMcpName(v)) die(`--mcp-name "${v}" is not a valid name (letters, digits, ".", "-", "_"; must start with a letter or digit; at most 64 characters)`);
  return v;
})();
const HOME = homedir();
// Platform seam so the test suite can exercise win32/linux branches anywhere.
const PLAT = process.env.GRIP_FAKE_PLATFORM ?? platform();

// This file ships next to the bundled bridge.
const HERE = dirname(fileURLToPath(import.meta.url));
const SOURCE_BRIDGE = join(HERE, 'grip-bridge.mjs');

// Stable home, so the path registered with the agent survives repo moves,
// rebuilds, and the repo being deleted entirely.
// (GRIP_HOME in the environment overrides ~/.grip — used by tests.)
const GRIP_HOME = gripHome();
const SOURCE_PLUGIN = [join(HERE, '..', 'figma-plugin'), join(HERE, 'figma-plugin')]
  .find((d) => existsSync(join(d, 'manifest.json')));
// 'clone' when this installer sits inside a work tree of the repo (a developer
// install: updates are `git pull`, and the updater never overwrites it);
// 'release' when it runs from an extracted grip-install.zip. Recorded in
// ~/.grip/install.json.
const INSTALL_TYPE = detectInstallSource(HERE);
const PLUGIN_DIR = join(GRIP_HOME, 'figma-plugin');
const ENTRY = join(GRIP_HOME, 'grip-bridge.mjs');
const HTTP_URL = liveIdentity().httpUrl;
// The Node that the agent entry and the always-on launcher run: the private runtime once it is in place
// (setupRuntime below), else the Node that runs this installer.
let NODE_BIN = process.execPath;
// How the commands we print name the Node to run (the full path once it is a private runtime; else plain `node`).
const nodeCmd = () => (NODE_BIN !== process.execPath ? `"${NODE_BIN}"` : 'node');
const HOME_LABEL = liveIdentity().homeLabel;
const SERVICE_NAME = `${FLAVOUR.slug}-bridge`;

function log(msg = '') { process.stdout.write(msg + '\n'); }
function step(n: number, msg: string) { log(`\x1b[1m[${n}]\x1b[0m ${msg}`); }
function ok(msg: string) { log(`  \x1b[32m✓\x1b[0m ${msg}`); }
function warn(msg: string) { log(`  \x1b[33m!\x1b[0m ${msg}`); }
function die(msg: string): never {
  process.stderr.write(`\x1b[31merror:\x1b[0m ${msg}\n`);
  process.exit(1);
}

// ---------------------------------------------------------------------------

// The bridge is built for MIN_NODE_MAJOR and the installer registers THIS node with the agent, so an
// older one would install something that cannot start. Say so before anything is written.
if (parseInt(process.versions.node, 10) < MIN_NODE_MAJOR) {
  die(`Grip needs Node.js ${MIN_NODE_MAJOR} or newer, but this is Node ${process.versions.node}.\n` +
      `       Install the current Node.js LTS from https://nodejs.org, then run this installer again with it.`);
}

function installBridge() {
  step(1, `Installing bridge → ${ENTRY}`);
  if (!existsSync(SOURCE_BRIDGE)) {
    die(`grip-bridge.mjs not found next to this installer (looked in ${HERE}).\n` +
        `       Run this from the bridge/ folder of the Grip repo, or rebuild with 'npm run build'.`);
  }
  mkdirSync(GRIP_HOME, { recursive: true });
  copyFileSync(SOURCE_BRIDGE, ENTRY);
  try { chmodSync(ENTRY, 0o755); } catch { /* non-fatal on Windows */ }
  const kb = Math.round(readFileSync(ENTRY).length / 1024);
  ok(`single file installed (${kb} KB, no dependencies)`);
  try {
    writeInstallRecord(INSTALL_TYPE, BRIDGE_VERSION);
    ok(`install type: ${INSTALL_TYPE === 'clone' ? 'developer clone (update with git pull)' : 'release'}`);
  } catch { warn('could not write install.json; updates will treat this as a release install'); }
}

// Copy the plugin next to the bridge. Import THAT copy in Figma and later
// updates (`grip_update`, the plugin's "update" button, `update` CLI) can refresh
// it in place. Optional: when the installer runs from a bare copy with no
// figma-plugin/ beside it, just warn.
function installPlugin(): boolean {
  // The bundles are build output, not committed: a clone that has not been built
  // has the bridge (we are running it) but no code.js beside manifest.json.
  if (SOURCE_PLUGIN && !existsSync(join(SOURCE_PLUGIN, 'code.js'))) {
    warn(`code.js is missing in ${SOURCE_PLUGIN}: the plugin has not been built. Run \`npm run build\` in your Grip clone, then run this installer again.`);
    warn(`Skipped copying the plugin; an existing ${HOME_LABEL}/figma-plugin was left as it was.`);
    return false;
  }
  if (!SOURCE_PLUGIN) {
    warn(`figma-plugin/ not found next to the installer (looked beside ${HERE}); skipped.`);
    warn('Import the plugin from your Grip checkout instead (after `npm run build` there), and update it with git pull && npm run build.');
    return false;
  }
  mkdirSync(PLUGIN_DIR, { recursive: true });
  let n = 0;
  for (const name of readdirSync(SOURCE_PLUGIN)) {
    const src = join(SOURCE_PLUGIN, name);
    if (name.startsWith('.') || !statSync(src).isFile()) continue;
    // tmp + rename so a running Figma never reads a half-written plugin file
    const dest = join(PLUGIN_DIR, name);
    const tmp = `${dest}.tmp-${process.pid}`;
    copyFileSync(src, tmp);
    renameSync(tmp, dest);
    n++;
  }
  ok(`plugin copied (${n} files) → ${PLUGIN_DIR}`);
  return true;
}

// A daemon from a previous install keeps running the OLD bridge in memory
// (and re-running this installer used to leave it there). Stop it so the new
// file takes over. Conservative: only a verified grip daemon, see update.ts.
function replaceRunningDaemon() {
  const r = stopRunningDaemon();
  if (r.stopped) ok(r.note); else log(`  · ${r.note}`);
}

// A fresh install is set up with pairing REQUIRED and a window open for the next few minutes
// (pairing.ts): no open-ended trust on first use. An existing pairing setup is left alone.
function preparePairing() {
  try {
    const r = prepareInstall(GRIP_HOME);
    if (r === 'prepared') ok('pairing: required. The pairing window opens only after you say the plugin is imported (below), so it cannot run out early.');
    else if (r === 'kept') log('  · pairing: already set up, left as it was');
    else log('  · pairing: switched off (GRIP_PAIRING=off)');
  } catch (err) { warn(`could not set up pairing (${(err as Error).message}); run \`${nodeCmd()} ${ENTRY} pair\` before opening the plugin`); }
}

function hasClaudeCli(): boolean {
  try { execFileSync('claude', ['--version'], { stdio: 'ignore' }); return true; }
  catch { return false; }
}

// The entry this install would write, and whether an existing one is already this install's
// (either transport: switching --http on or off must not be refused).
function oursTarget(): McpTarget { return wantHttp ? { url: HTTP_URL } : { command: NODE_BIN, args: [ENTRY] }; }
function isOurs(e: McpTarget): boolean { return e.url === HTTP_URL || (Array.isArray(e.args) && e.args.includes(ENTRY)); }

// The file the Claude CLI uses: $CLAUDE_CONFIG_DIR/.claude.json when that is set, else ~/.claude.json.
function userConfigPath() {
  const dir = process.env.CLAUDE_CONFIG_DIR;
  return dir ? join(dir, '.claude.json') : join(HOME, '.claude.json');
}
function readUserConfig(): Record<string, any> | null {
  try { return JSON.parse(readFileSync(userConfigPath(), 'utf8')); } catch { return null; }
}

// Decide the registration name once, from the user config (the file the CLI writes), or exit.
function resolveMcpName(): string {
  const raw = readUserConfig()?.mcpServers?.[mcpNameFlag ?? FLAVOUR.mcpName];
  const existing: McpTarget | undefined = raw && typeof raw === 'object'
    ? { command: raw.command, url: raw.url, args: Array.isArray(raw.args) ? raw.args : undefined } : undefined;
  const ours = oursTarget();
  const r = chooseMcpName(FLAVOUR.mcpName, mcpNameFlag, existing, existing && isOurs(existing) ? existing : ours);
  if ('refuse' in r) die(r.refuse);
  return r.name;
}

function registerViaCli(name: string): boolean {
  try { execFileSync('claude', ['mcp', 'remove', '-s', 'user', name], { stdio: 'ignore' }); }
  catch { /* wasn't registered — fine */ }
  try {
    const add = wantHttp
      ? ['mcp', 'add', '--transport', 'http', '-s', 'user', name, HTTP_URL]
      : ['mcp', 'add', '-s', 'user', name, NODE_BIN, ENTRY];
    execFileSync('claude', add, { stdio: 'ignore' });
    return true;
  } catch { return false; }
}

// Fallback: write ~/.claude.json directly (the file the CLI actually uses —
// NOT ~/.claude/mcp.json, which Claude Code does not read).
function registerViaJson(name: string) {
  const cfgPath = userConfigPath();
  let cfg: Record<string, any> = {};
  if (existsSync(cfgPath)) {
    try { cfg = JSON.parse(readFileSync(cfgPath, 'utf8')); }
    catch { die(`${cfgPath} exists but isn't valid JSON — fix or remove it, then re-run.`); }
  }
  cfg.mcpServers ??= {};
  cfg.mcpServers[name] = wantHttp
    ? { type: 'http', url: HTTP_URL }
    : { command: NODE_BIN, args: [ENTRY] };
  writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
  ok(`wrote ${name} server to ${cfgPath}`);
}

// What ANY MCP client needs to reach Grip, plus examples for common clients.
// Examples only: a client's config format can change, so its own docs win.
function connectionDetails(): string {
  const stdioArgs = JSON.stringify([ENTRY]);
  const name = mcpNameFlag ?? FLAVOUR.mcpName;
  return [
    'Connect Grip to your MCP client (any client works):',
    `  HTTP (recommended; needs the always-on daemon, install with --http):  ${HTTP_URL}`,
    `  stdio (on demand, nothing stays running):                            ${NODE_BIN} ${ENTRY}`,
    '',
    'Examples (check your client\'s docs if its format differs):',
    `  Claude Code:  claude mcp add -s user ${name} ` + NODE_BIN + ' ' + ENTRY,
    '  Cursor (~/.cursor/mcp.json):',
    '    ' + JSON.stringify({ mcpServers: { [name]: { command: NODE_BIN, args: [ENTRY] } } }),
    '  Codex (~/.codex/config.toml):',
    `    [mcp_servers.${name}]`,
    '    command = ' + JSON.stringify(NODE_BIN),
    '    args = ' + stdioArgs,
  ].join('\n');
}

function registerMcp(name: string | null) {
  if (noRegister || name === null) {
    step(3, 'Not registering (--no-register)');
    log(connectionDetails());
    return;
  }
  step(3, `Registering with your agent (${wantHttp ? 'http' : 'stdio'})`);
  if (hasClaudeCli() && registerViaCli(name)) ok(`registered via 'claude mcp add'`);
  else {
    warn('claude CLI not found (or add failed) — writing config directly');
    registerViaJson(name);
  }
}

// --- always-on daemon, per platform (only with --http) ---------------------

function installPersistentDaemon() {
  step(4, `Installing always-on daemon (${PLAT})`);
  if (PLAT === 'darwin') return daemonMac();
  if (PLAT === 'win32') return daemonWindows();
  if (PLAT === 'linux') return daemonLinux();
  warn(`no recipe for '${PLAT}'; start it yourself: ${nodeCmd()} ${ENTRY} --daemon --persistent`);
}

// macOS: a hidden Login Item .app whose executable IS the daemon. Built in
// ~/Applications so no admin password is ever needed.
function daemonMac() {
  const app = join(HOME, 'Applications', `${FLAVOUR.daemonAppName}.app`);
  const macos = join(app, 'Contents', 'MacOS');
  rmSync(app, { recursive: true, force: true });
  mkdirSync(macos, { recursive: true });
  writeFileSync(join(app, 'Contents', 'Info.plist'),
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>${FLAVOUR.daemonAppName}</string>
  <key>CFBundleIdentifier</key><string>${FLAVOUR.daemonBundleId}</string>
  <key>CFBundleExecutable</key><string>grip-daemon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>LSUIElement</key><true/>
</dict>
</plist>
`);
  try { writeAppIcon(app); } catch (e) { warn(`no icon for the background app: ${(e as Error).message}`); }
  const launcher = join(macos, 'grip-daemon');
  // Keep-alive: launchd can't be used (program lives on a noowners volume for
  // some setups), so this app supervises the daemon itself and respawns it.
  // Quitting the app (TERM/INT) stops the child and ends the loop.
  writeFileSync(launcher, [
    '#!/bin/bash',
    'trap \'kill "$CHILD" 2>/dev/null; exit 0\' TERM INT',
    'while true; do',
    `  GRIP_SUPERVISED=1 "${NODE_BIN}" "${ENTRY}" --daemon --persistent &`,
    '  CHILD=$!',
    '  wait "$CHILD"',
    '  sleep 1',
    'done',
    '',
  ].join('\n'));
  chmodSync(launcher, 0o755);
  try {
    execFileSync('osascript', ['-e',
      `tell application "System Events" to delete (every login item whose name is "${FLAVOUR.daemonAppName}")`],
      { stdio: 'ignore' });
  } catch { /* none registered yet */ }
  try {
    execFileSync('osascript', ['-e',
      `tell application "System Events" to make login item at end with properties {path:"${app}", hidden:true}`],
      { stdio: 'ignore' });
    execFileSync('open', [app], { stdio: 'ignore' });
    ok('login item installed and started — runs at every login');
  } catch {
    warn(`could not register the login item; start it yourself: open "${app}"`);
  }
}

// Windows: a hidden VBS launcher in the Startup folder. VBS (window style 0)
// starts node with NO console window, unlike a .cmd.
function daemonWindows() {
  const startup = join(
    process.env.APPDATA ?? join(HOME, 'AppData', 'Roaming'),
    'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup',
  );
  mkdirSync(startup, { recursive: true });
  const vbsPath = join(startup, `${FLAVOUR.daemonAppName.replace(/\s+/g, '')}.vbs`);
  writeFileSync(vbsPath,
    'Set s = CreateObject("WScript.Shell")\r\n' +
    `s.Run """${NODE_BIN}"" ""${ENTRY}"" --daemon --persistent", 0, False\r\n`);
  ok(`startup launcher written → ${vbsPath}`);
  try {
    execFileSync('wscript', [vbsPath], { stdio: 'ignore' });
    ok('daemon started');
  } catch {
    warn('could not start now; it will start at next sign-in');
  }
}

// Linux: a systemd --user service. (Figma has no Linux desktop app and its browser version cannot
// run development plugins, so this is kept for completeness only.)
function daemonLinux() {
  const unitDir = join(HOME, '.config', 'systemd', 'user');
  mkdirSync(unitDir, { recursive: true });
  const unitPath = join(unitDir, `${SERVICE_NAME}.service`);
  writeFileSync(unitPath,
    `[Unit]\nDescription=${FLAVOUR.displayName} bridge daemon (Figma <-> MCP)\n\n` +
    '[Service]\n' +
    `ExecStart=${NODE_BIN} ${ENTRY} --daemon --persistent\n` +
    // Always (not on-failure): a self-update restarts the daemon with a clean exit.
    'Environment=GRIP_SUPERVISED=1\nRestart=always\nRestartSec=2\n\n' +
    '[Install]\nWantedBy=default.target\n');
  ok(`systemd unit written → ${unitPath}`);
  try {
    execFileSync('systemctl', ['--user', 'daemon-reload'], { stdio: 'ignore' });
    execFileSync('systemctl', ['--user', 'enable', '--now', SERVICE_NAME], { stdio: 'ignore' });
    ok('service enabled and started');
    warn('to survive logout: loginctl enable-linger $USER');
  } catch {
    warn(`systemctl unavailable; start it yourself: ${nodeCmd()} ${ENTRY} --daemon --persistent &`);
  }
}

// ---------------------------------------------------------------------------

if (printConfig) {
  if (!useSystemNode && runtimeState() === 'current') NODE_BIN = runtimeNodePath();
  log(connectionDetails());
  process.exit(0);
}

log();
log('\x1b[1mGrip — installing the local bridge\x1b[0m');
log();
// >>> phase 2B: insecure-Grip preflight (a flavour with a watchlist only; nothing happens in the public build)
{
  const guard = createForeignGuardFromFlavour();
  if (guard) {
    const report = await guard.refresh();
    // The new bridge is not installed yet: the removal command runs from the copy next to this installer.
    const ownEntry = { displayName: FLAVOUR.displayName, entryPath: SOURCE_BRIDGE };
    foreignCliLines(report, ownEntry).forEach((l) => log(l));
    const continueFlag = args.has('--continue-with-foreign');
    let interactiveYes: boolean | null = null;
    if (report.worst?.state === 'insecure' && !continueFlag && process.stdin.isTTY) {
      interactiveYes = await new Promise<boolean>((res) => {
        const rl = createInterface({ input: process.stdin, output: process.stdout });
        rl.question('Continue installing anyway? [y/N] ', (a) => { rl.close(); res(/^y(es)?$/i.test(a.trim())); });
        rl.on('close', () => res(false));
      });
    }
    const verdict = preflightForeign(report, { interactiveYes, continueFlag }, ownEntry);
    verdict.lines.forEach((l) => log(l));
    if (!verdict.proceed) process.exit(verdict.exitCode);
  }
}
// <<< phase 2B
// The Grip skill (skills/grip/SKILL.md): a short "you want X, call Y" table with measured costs for agents
// that read Claude skills. Copied to <claude config>/skills/grip/ when that folder tree exists (an agent
// that is not Claude Code just never sees it). An existing copy is replaced only when it carries our
// `managed-by: grip-installer` marker, so a hand-edited skill is never overwritten. --no-skill skips it.
function installSkill(): string {
  if (noSkill) return 'skipped (--no-skill)';
  const src = [join(HERE, '..', 'skills', 'grip', 'SKILL.md'), join(HERE, 'skills', 'grip', 'SKILL.md')].find((p) => existsSync(p));
  if (!src) return 'not in this bundle';
  return installSkillText(readFileSync(src, 'utf8'), hasClaudeCli());
}

// Put the pinned private Node runtime in place (a one-time download of about 50 MB, checked against hashes
// built into this installer) so Grip runs on its own Node whatever the machine has. Any failure falls back
// to the Node running this installer, which is why the minimum Node version is still checked above.
async function setupRuntime(): Promise<string> {
  step(2, 'Node.js runtime');
  if (useSystemNode) { log('  · using the Node that runs this installer (system Node requested)'); return process.execPath; }
  let lastPct = -10;
  try {
    const r = await ensureRuntime({
      log: (l) => log(`  · ${l}`),
      onProgress: (done, total) => {
        if (!total || !process.stdout.isTTY) return;
        const pct = Math.floor((done / total) * 100);
        if (pct >= lastPct + 10) { lastPct = pct; process.stdout.write(`\r  · ${pct}%   `); }
      },
    });
    if (process.stdout.isTTY && lastPct >= 0) process.stdout.write('\n');
    if (r === 'unsupported') { log('  · no bundled Node for this platform: using your Node'); return process.execPath; }
    ok(r === 'current' ? 'Node.js runtime already in place' : `Node.js runtime installed → ${runtimeNodePath()}`);
    return runtimeNodePath();
  } catch (err) {
    warn(`could not set up the bundled Node.js (${(err as Error).message}); using your Node ${process.versions.node} instead`);
    return process.execPath;
  }
}

// Decided before anything is written, so a refusal leaves the disk untouched.
const mcpName = noRegister ? null : resolveMcpName();
installBridge();
const pluginInstalled = installPlugin();
NODE_BIN = await setupRuntime();
registerMcp(mcpName);
const skillResult = installSkill();
preparePairing();
replaceRunningDaemon();
if (wantHttp) installPersistentDaemon();
log();
log(`\x1b[1m\x1b[32mDone.\x1b[0m Grip ${BRIDGE_VERSION} installed.`);
log();

// --- guided plugin import -------------------------------------------------------------------

const MANIFEST = join(PLUGIN_DIR, 'manifest.json');

function tryRun(cmd: string, argv: string[], input?: string): boolean {
  try { execFileSync(cmd, argv, { stdio: ['pipe', 'ignore', 'ignore'], input, timeout: 5000 }); return true; }
  catch { return false; }
}
// Show the manifest in the file manager and put its path on the clipboard, so the Figma file
// dialog is one paste (or one drag) away. Best effort; reports what actually worked.
function helpLocateManifest(): { revealed: boolean; copied: boolean } {
  if (noOpen || !pluginInstalled) return { revealed: false, copied: false };
  let revealed = false, copied = false;
  if (PLAT === 'darwin') { revealed = tryRun('open', ['-R', MANIFEST]); copied = tryRun('pbcopy', [], MANIFEST); }
  else if (PLAT === 'win32') {
    // explorer.exe exits 1 even when it opens the window, so it is fire-and-forget
    try { const c = spawn('explorer.exe', [`/select,${MANIFEST}`], { stdio: 'ignore', detached: true }); c.on('error', () => { /* no explorer here */ }); c.unref(); revealed = true; } catch { /* none */ }
    copied = tryRun('clip', [], MANIFEST);
  } else {
    revealed = tryRun('xdg-open', [PLUGIN_DIR]);
    copied = tryRun('wl-copy', [], MANIFEST) || tryRun('xclip', ['-selection', 'clipboard'], MANIFEST);
  }
  return { revealed, copied };
}

const interactive = !!process.stdin.isTTY && !!process.stdout.isTTY && !noWait;
const located = helpLocateManifest();
const manifestShown = pluginInstalled ? MANIFEST : 'the figma-plugin folder of your Grip checkout (after `npm run build` there)';
const where = pluginInstalled
  ? `\x1b[1m${MANIFEST}\x1b[0m${located.copied ? '\n     (path copied to your clipboard' + (located.revealed ? '; the file is selected in a file-manager window' : '') + ')'
      : located.revealed ? '\n     (the file is selected in a file-manager window)' : ''}`
  : `\x1b[1m${manifestShown}\x1b[0m`;

log('Next:');
log(noRegister
  ? '  1. Register Grip in your MCP client (details above), then restart it.'
  : '  1. Restart your agent so it picks up the new server.');
log('  2. Add the plugin to Figma (Figma Desktop; it takes a minute):');
log('       a. Open any design file, then the menu: Plugins → Development → Import plugin from manifest…');
log(`       b. Choose ${where}`);
log(pluginInstalled
  ? '          (import THIS copy, not a repo folder, so updates can refresh it in place).'
  : '          (a clone is updated with git pull && npm run build).');
log('       c. Run it: Plugins → Development → Grip. A thin grey strip appears; that is fine for now.');
log('  3. Pair it with the bridge. This is a one-time handshake that opens a 5 minute window ONLY when you ask:');

let paired: 'paired' | 'timeout' | 'stopped' | 'skipped' = 'skipped';
if (interactive) {
  log('     When the strip is showing, press \x1b[1mEnter\x1b[0m here (the window opens then).');
  await new Promise<void>((res) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    rl.question('', () => { rl.close(); res(); });
    rl.on('close', () => res());
  });
  if (!wantHttp) {
    // on demand mode: nothing is running yet, so start the bridge for the handshake (it exits on its own when idle)
    try { const d = spawn(NODE_BIN, [ENTRY, '--daemon'], { detached: true, stdio: 'ignore' }); d.on('error', () => { /* reported by the pairing wait */ }); d.unref(); } catch { warn('could not start the bridge; start it with: node ' + ENTRY + ' --daemon'); }
  }
  log('     Pairing window open. Click the plugin strip if it does not pair within ~10 seconds.');
  let stopped = false;
  process.once('SIGINT', () => { stopped = true; });
  paired = await waitForPairing(new PairingStore(GRIP_HOME), INSTALL_WINDOW_MS, { stop: () => stopped });
  if (paired === 'paired') ok('paired. The strip turns \x1b[32mgreen\x1b[0m once it connects.');
  else warn(`no plugin paired (${paired}). Open the plugin, then run: ${nodeCmd()} ${ENTRY} pair --wait`);
} else {
  log(`     Once the plugin is running, open the window: \x1b[1m${nodeCmd()} ${ENTRY} pair --wait\x1b[0m`);
  log('     (it waits until the plugin has paired, up to 5 minutes).');
  log('');
  log('  \x1b[1mFor an agent running this installer:\x1b[0m do NOT open the pairing window yet. Walk the user through');
  log('  steps 2a-2c, wait until they say the plugin is running, then run the `pair --wait` command above and');
  log('  report whether it paired.');
}
log('     Then ask your agent to read your Figma selection.');
log(`     Later (another Figma profile, or a reinstall): ${nodeCmd()} ${ENTRY} pair --wait`);
log();
log(`Agent skill (a short tool guide for Claude): ${skillResult}`);
log();

// --- remove what the install downloaded --------------------------------------------------------

// The installer ran from an extracted grip-install.zip. Everything it needs now lives under GRIP_HOME,
// so the extracted folder (and the archive and checksum files that came with it) can go. Strict:
// only a folder that looks exactly like the release layout, made of plain files, never a link, never
// anything holding other data; the folder holding the archive is only removed when it is left empty
// and sits in the temp folder.
const DOWNLOAD_ROOT_ENTRIES = new Set(['bridge', 'figma-plugin', 'skills', 'THIRD-PARTY-NOTICES.txt', 'bootstrap-runtime.sh', 'bootstrap-runtime.ps1']);
const DOWNLOAD_SIBLINGS = ['grip-install.zip', 'SHA256SUMS.txt', 'SHA256SUMS.txt.sig', 'compat.json'];

// Only regular files (and plain folders) below `dir`, at most 4 levels. Anything else = not ours.
function plainTree(dir: string, depth = 0): boolean {
  if (depth > 4) return false;
  for (const name of readdirSync(dir)) {
    const st = lstatSync(join(dir, name));
    if (st.isDirectory()) { if (!plainTree(join(dir, name), depth + 1)) return false; }
    else if (!st.isFile()) return false;
  }
  return true;
}
function inside(child: string, parent: string): boolean {
  const c = resolve(child), p = resolve(parent);
  return c === p || c.startsWith(p.endsWith(sep) ? p : p + sep);
}

function removeDownload(): { removed: string[]; note: string } {
  const removed: string[] = [];
  if (keepDownload) return { removed, note: 'kept (--keep-download)' };
  if (INSTALL_TYPE !== 'release') return { removed, note: 'nothing to remove (developer clone: your checkout is left alone)' };
  try {
    if (basename(HERE) !== 'bridge') return { removed, note: 'left in place (the installer is not in the release layout)' };
    const root = dirname(HERE);
    const real = realpathSync(root);
    if (inside(real, GRIP_HOME) || inside(GRIP_HOME, real) || inside(real, HOME) && real === HOME) return { removed, note: 'left in place (it is the install folder)' };
    const entries = readdirSync(root);
    if (!entries.includes('bridge') || entries.some((e) => !DOWNLOAD_ROOT_ENTRIES.has(e)) || !plainTree(root)) {
      return { removed, note: `left in place (${root} holds files that are not part of the release)` };
    }
    try { if (inside(process.cwd(), root)) process.chdir(tmpdir()); } catch { /* none */ }
    rmSync(root, { recursive: true, force: true });
    removed.push(root);
    // The archive and checksum files that came with it, and the folders they sit in: only below the
    // temp folder (never the temp folder itself, never anywhere else), the folder only if left empty.
    // Checks the extract folder's parent and then ITS parent (the download folder: <dl>/extract/grip).
    const tmp = realpathSync(tmpdir());
    let dir = dirname(root);
    for (let i = 0; i < 2; i++) {
      let d: string;
      try { d = realpathSync(dir); } catch { break; }
      if (d === tmp || !inside(d, tmp)) break;
      for (const n of DOWNLOAD_SIBLINGS) {
        const f = join(d, n);
        try { if (lstatSync(f).isFile()) { rmSync(f); removed.push(f); } } catch { /* not there */ }
      }
      try { rmdirSync(d); removed.push(d); } catch { /* not empty: something else lives there, leave it */ break; }
      dir = dirname(d);
    }
    return { removed, note: 'removed' };
  } catch (err) {
    return { removed, note: `could not remove everything (${(err as Error).message})` };
  }
}

const cleanup = removeDownload();
log('\x1b[1mFootprint\x1b[0m');
log(`  Kept, in ${HOME_LABEL}:`);
log(`    grip-bridge.mjs    the bridge (one file; the agent connects to it)`);
if (NODE_BIN !== process.execPath || runtimeState() === 'current') log(`    runtime/           Node.js ${'' }(a private copy, about 120 MB on disk) that the bridge runs on, so no system Node is needed`);
log(`    figma-plugin/      the plugin files; the manifest you import lives here`);
log(`    install.json, pairing.json   install record and the pairing secret (owner-only)`);
if (wantHttp) log(`  Kept, background service: a login item that keeps the bridge running (${PLAT === 'darwin' ? FLAVOUR.daemonAppName + '.app in ~/Applications' : PLAT === 'win32' ? 'a Startup entry' : 'a systemd user service'}).`);
log(`  Kept: logs ~/${FLAVOUR.filePrefix}.log, status ~/${FLAVOUR.filePrefix}.status; the agent skill (${skillResult.startsWith('installed') || skillResult === 'already current' ? 'in your Claude skills folder' : 'see above'}).`);
if (cleanup.removed.length) {
  log('  Removed (downloaded for the install, no longer needed):');
  for (const r of cleanup.removed) log(`    ${r}`);
} else log(`  Downloaded files: ${cleanup.note}`);
log();
if (INSTALL_TYPE === 'clone') {
  log('Updating later: this is a developer install. Run `git pull && npm run build && node bridge/install.mjs`');
  log('in your clone (the in-place updater never overwrites a clone install).');
} else {
  log('Updating later: ask your agent to "update Grip", click the plugin strip when it');
  log(`turns purple, or run: ${nodeCmd()} ${ENTRY} update`);
}
log();
if (!wantHttp) {
  log('  (on demand: nothing stays running; the first call starts it, and the plugin');
  log('   is grey until then. For an always-on bridge, re-run this installer with --http.)');
}
log(`Logs: ~/${FLAVOUR.filePrefix}.log   Status: ~/${FLAVOUR.filePrefix}.status`);
