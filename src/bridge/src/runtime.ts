// The private Node.js runtime: an official, unmodified Node binary kept in <GRIP_HOME>/runtime/, so Grip
// does not depend on whatever Node (or none) the machine has.
//
// The pins (version, per-platform archive hash, binary size and hash, signer) live in
// flavour/runtime-pins.json and are embedded in the bridge bundle (runtime-pins.gen.ts), so the signed
// bridge file itself carries the hashes it checks the runtime against: a new bridge release that pins a
// newer Node brings that Node with it. Nothing is trusted from the network: the archive must match the
// pinned SHA-256, the extracted binary the pinned size and SHA-256, on macOS the Apple signature of the
// pinned team, and `node --version` must print the pinned version. Download order: nodejs.org first, then
// a byte-identical mirror release on GitHub.
//
//   <home>/runtime/node(.exe)   the binary
//   <home>/runtime/VERSION      "<version> <platform>", written only after every check passed
//   <home>/runtime.new|.old     staging and swap folders (an interrupted swap is finished or undone)
//
// How it is used: the installer fetches it (with progress) and registers the login item, the agent entry
// and the start launchers with it; any bridge process started by another Node (an install that predates
// the runtime, an agent entry pointing at the system node) hands over to it (`trampolineTarget`, index.ts);
// a daemon on a stale or missing runtime fetches it in the background (`ensureRuntime`).
// Linux has no pin (Figma has no Linux desktop app): the system Node is used there.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { get as httpsGet } from 'node:https';
import { get as httpGet, type IncomingMessage } from 'node:http';
import { basename, join } from 'node:path';
import { gripHome, processCommandLine } from './update.js';
import { FLAVOUR } from './flavour.gen.js';
import { RUNTIME_PINS, type RuntimePins, type RuntimePlatform } from './runtime-pins.gen.js';

export class RuntimeError extends Error {
  constructor(message: string, readonly code: string = 'runtime') { super(message); }
}

const IS_TEST = process.env.GRIP_TEST === '1';
const STALL_MS = 60_000;          // no byte for a minute: this attempt is dead
const TOTAL_MS = 30 * 60_000;     // one download, at most
const MAX_BYTES = 200 * 1024 * 1024;
const HOST_OK = /^(nodejs\.org|github\.com|[a-z0-9-]+\.githubusercontent\.com)$/;

export function pins(): RuntimePins | null {
  if (IS_TEST && process.env.GRIP_RUNTIME_PINS) {
    try { return JSON.parse(readFileSync(process.env.GRIP_RUNTIME_PINS, 'utf8')) as RuntimePins; } catch { return null; }
  }
  return RUNTIME_PINS;
}

// darwin-x64 | darwin-arm64 | win-x64, or null where Grip has no pinned runtime (it then uses the system Node).
export function platformKey(): string | null {
  if (IS_TEST && process.env.GRIP_RUNTIME_PLATFORM) return process.env.GRIP_RUNTIME_PLATFORM;   // tests only
  if (process.platform === 'darwin') {
    // process.arch says x64 for a Rosetta-run node; the sysctl does not
    try { if (execFileSync('/usr/sbin/sysctl', ['-n', 'hw.optional.arm64'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() === '1') return 'darwin-arm64'; } catch { /* intel */ }
    return process.arch === 'arm64' ? 'darwin-arm64' : 'darwin-x64';
  }
  if (process.platform === 'win32' && (process.arch === 'x64' || process.env.PROCESSOR_ARCHITEW6432 === 'AMD64')) return 'win-x64';
  return null;
}

export function runtimeDir(home = gripHome()): string { return join(home, 'runtime'); }
export function runtimeNodePath(home = gripHome()): string { return join(runtimeDir(home), process.platform === 'win32' ? 'node.exe' : 'node'); }

function platformPin(p: RuntimePins | null = pins(), key = platformKey()): RuntimePlatform | null {
  return p && key ? (p.node.platforms[key] ?? null) : null;
}

export type RuntimeState = 'current' | 'stale' | 'missing' | 'unsupported';

// Cheap enough for every start: the stamp names the pinned version and platform and the binary has the
// pinned size. (The full hash is checked when it is fetched; the launch path does not read 120 MB.)
export function runtimeState(home = gripHome()): RuntimeState {
  const pin = platformPin();
  if (!pin) return 'unsupported';
  const bin = runtimeNodePath(home);
  if (!existsSync(bin)) return 'missing';
  try {
    const stamp = readFileSync(join(runtimeDir(home), 'VERSION'), 'utf8').trim();
    if (stamp === `${pins()!.node.version} ${platformKey()}` && statSync(bin).size === pin.binaryBytes) return 'current';
  } catch { /* no stamp */ }
  return 'stale';
}

export function installedRuntimeVersion(home = gripHome()): string | null {
  try { return readFileSync(join(runtimeDir(home), 'VERSION'), 'utf8').trim().split(' ')[0] || null; } catch { return null; }
}

// Hand a bridge process over to the private runtime? Returns its path when this process is not already
// running on it, it is current, and nothing switches the runtime off (GRIP_NO_RUNTIME, a loop guard).
export function trampolineTarget(): string | null {
  if (process.env.GRIP_NO_RUNTIME || process.env.GRIP_TRAMPOLINED === '1') return null;
  if (!pins()) return null;
  // a relocated home is a test or a custom setup that never fetched a runtime: nothing is there then anyway
  try {
    if (runtimeState() !== 'current') return null;
    const bin = runtimeNodePath();
    if (process.execPath === bin) return null;
    return runtimeStarts(bin) ? bin : null;
  } catch { return null; }
}

// ---------------------------------------------------------------------------------------------

const sha256File = (path: string): string => createHash('sha256').update(readFileSync(path)).digest('hex');

function hostAllowed(u: URL): boolean {
  if (IS_TEST && (u.hostname === '127.0.0.1' || u.hostname === 'localhost')) return true;
  return u.protocol === 'https:' && !u.port && HOST_OK.test(u.hostname);
}

// GET into a file, hashing as it streams. Redirects (3 max) must stay on allowed hosts. Stall and total budgets.
function download(url: string, dest: string, onProgress?: (done: number, total: number) => void, hops = 0): Promise<string> {
  return new Promise((resolve, reject) => {
    let u: URL;
    try { u = new URL(url); } catch { return reject(new RuntimeError(`bad url ${url}`, 'download')); }
    if (!hostAllowed(u)) return reject(new RuntimeError(`refusing to download from ${u.hostname}`, 'download'));
    const get = u.protocol === 'http:' ? httpGet : httpsGet;
    const started = Date.now();
    const req = get(u, { headers: { 'User-Agent': 'grip-bridge' } }, (res: IncomingMessage) => {
      const code = res.statusCode ?? 0;
      if (code >= 300 && code < 400 && res.headers.location) {
        res.resume();
        if (hops >= 3) return reject(new RuntimeError('too many redirects', 'download'));
        return download(new URL(res.headers.location, u).toString(), dest, onProgress, hops + 1).then(resolve, reject);
      }
      if (code !== 200) { res.resume(); return reject(new RuntimeError(`HTTP ${code} from ${u.hostname}`, 'download')); }
      const total = Number(res.headers['content-length'] ?? 0);
      if (total > MAX_BYTES) { res.resume(); return reject(new RuntimeError('download too large', 'download')); }
      const hash = createHash('sha256');
      const out = createWriteStream(dest);
      let done = 0;
      let stall: NodeJS.Timeout = setTimeout(() => req.destroy(new RuntimeError('download stalled', 'download')), STALL_MS);
      res.on('data', (b: Buffer) => {
        done += b.length;
        if (done > MAX_BYTES || Date.now() - started > TOTAL_MS) { req.destroy(new RuntimeError('download over budget', 'download')); return; }
        hash.update(b); out.write(b);
        clearTimeout(stall); stall = setTimeout(() => req.destroy(new RuntimeError('download stalled', 'download')), STALL_MS);
        onProgress?.(done, total);
      });
      res.on('end', () => { clearTimeout(stall); out.end(() => resolve(hash.digest('hex'))); });
      res.on('error', (e) => { clearTimeout(stall); out.destroy(); reject(new RuntimeError(e.message, 'download')); });
    });
    req.on('error', (e) => reject(e instanceof RuntimeError ? e : new RuntimeError(e.message, 'download')));
  });
}

function safeMember(m: string): boolean { return !m.startsWith('/') && !m.includes('..') && /^[\w.\-]+\/(bin\/)?node(\.exe)?$/.test(m); }

export interface EnsureOptions {
  home?: string;
  force?: boolean;
  log?: (line: string) => void;
  onProgress?: (done: number, total: number) => void;
  // tests only (GRIP_TEST=1): skip the Apple signature check on a fake binary
  skipSignature?: boolean;
}

// Windows will not overwrite, delete or move the folder of a RUNNING exe, but it does let that exe be RENAMED.
// So there the new Node goes in file by file: the running node.exe is renamed aside (`node.exe.old-<time>`), the
// new one takes its name, VERSION is written last, and the aside files are deleted on a later start, once nothing
// runs from them. That is what lets a long-lived process (the front) keep running on the shared runtime without
// blocking Node updates. Tests force this path anywhere with GRIP_RUNTIME_FILE_SWAP=1.
export function useFileSwap(): boolean {
  return process.platform === 'win32' || (IS_TEST && process.env.GRIP_RUNTIME_FILE_SWAP === '1');
}
const ASIDE = '.old-';
function asides(dir: string): string[] {
  try { return readdirSync(dir).filter((f) => f.includes(ASIDE)).map((f) => join(dir, f)); } catch { return []; }
}
// Best effort: one still in use (a running process) stays until the next start.
function removeAsides(dir: string): void {
  for (const f of asides(dir)) { try { rmSync(f, { force: true }); } catch { /* still running */ } }
}
// Swap the staged runtime into `dir` file by file. Throws (after undoing) when it cannot.
export function swapFiles(dir: string, staged: string): void {
  mkdirSync(dir, { recursive: true });
  removeAsides(dir);
  const moved: Array<[string, string]> = [];     // [aside, original]
  const files = readdirSync(staged).filter((f) => f !== 'VERSION');
  try {
    for (const f of files) {
      const target = join(dir, f);
      if (existsSync(target)) { const aside = `${target}${ASIDE}${Date.now()}`; renameSync(target, aside); moved.push([aside, target]); }
      renameSync(join(staged, f), target);
    }
    // VERSION goes last: a crash before it leaves a stale stamp, so the next start installs again
    renameSync(join(staged, 'VERSION'), join(dir, 'VERSION'));
  } catch (e) {
    for (const [aside, target] of moved.reverse()) { try { rmSync(target, { force: true }); renameSync(aside, target); } catch { /* best effort */ } }
    throw e;
  }
  removeAsides(dir);
  try { rmSync(staged, { recursive: true, force: true }); } catch { /* empty folder */ }
}

// Delete the replaced Node (94 MB) as soon as nothing runs on it. True while some of it is still in use.
export function cleanOldRuntime(home = gripHome()): boolean {
  const dir = runtimeDir(home), old = `${dir}.old`;
  if (existsSync(runtimeNodePath(home))) { removeAsides(dir); try { rmSync(old, { recursive: true, force: true }); } catch { /* in use */ } }
  return asides(dir).length > 0 || existsSync(old);
}

// Running on another Node than the pinned one that is installed now (it was replaced under us)?
export function onReplacedNode(): boolean {
  return !!pins() && runtimeState() === 'current' && process.version !== pins()!.node.version;
}

// Finish or undo an interrupted swap. Returns true when `runtime` is whole afterwards.
function recoverSwap(home: string): void {
  const dir = runtimeDir(home), old = `${dir}.old`;
  // file-by-file swap: an exe that was renamed aside and never replaced goes back; the rest is cleared
  try {
    const bin = runtimeNodePath(home);
    if (!existsSync(bin)) {
      const last = asides(dir).sort().pop();
      if (last && basename(last).startsWith(basename(bin) + ASIDE)) renameSync(last, bin);
    }
    removeAsides(dir);
  } catch { /* next time */ }
  if (!existsSync(dir) && existsSync(old)) { try { renameSync(old, dir); } catch { /* next time */ } }
  else if (existsSync(old)) { try { rmSync(old, { recursive: true, force: true }); } catch { /* next time */ } }
}

// The system tar. On Windows that is the bsdtar in System32: a GNU tar earlier on PATH (Git for Windows)
// reads "C:\\x" as a remote host and fails.
function tarBin(): string {
  return process.platform === 'win32' ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
}

// Fetch, verify and install the pinned runtime. Resolves 'current' (nothing to do), 'installed', or
// 'unsupported' (no pin for this platform). Throws RuntimeError and leaves any existing runtime untouched.
export async function ensureRuntime(o: EnsureOptions = {}): Promise<'current' | 'installed' | 'unsupported'> {
  const home = o.home ?? gripHome();
  const log = o.log ?? (() => {});
  const p = pins(); const key = platformKey(); const pin = platformPin(p, key);
  if (!p || !key || !pin) return 'unsupported';
  recoverSwap(home);
  if (!o.force && runtimeState(home) === 'current') return 'current';
  if (!/^[\w.\-]+$/.test(pin.archive) || !safeMember(pin.member)) throw new RuntimeError('the pins name an unsafe archive or member', 'pins');

  mkdirSync(home, { recursive: true });
  const dir = runtimeDir(home), staged = `${dir}.new`, old = `${dir}.old`;
  const tmp = mkdtempSync(join(home, '.runtime-tmp-'));
  try {
    const bases = [
      (IS_TEST && process.env.GRIP_RUNTIME_BASE_OFFICIAL) || p.node.official,
      (IS_TEST && process.env.GRIP_RUNTIME_BASE_MIRROR) || p.node.mirror,
    ];
    const archive = join(tmp, pin.archive);
    let got = false; let lastErr = 'no source worked';
    for (const [i, base] of bases.entries()) {
      const where = i === 0 ? 'nodejs.org' : 'the GitHub mirror';
      log(`downloading Node.js ${p.node.version} (${key}) from ${where}`);
      try {
        const sha = await download(base + pin.archive, archive, o.onProgress);
        if (sha !== pin.archiveSha256) { lastErr = `the download from ${where} does not match the pinned SHA-256`; log(lastErr); continue; }
        got = true; break;
      } catch (e) { lastErr = `${where}: ${(e as Error).message}`; log(`download failed (${lastErr})`); }
    }
    if (!got) throw new RuntimeError(`could not download Node.js ${p.node.version}: ${lastErr}`, 'download');

    // extract only the one member, then check it
    log('verifying');
    const ex = spawnSync(tarBin(), ['-xf', archive, '-C', tmp, pin.member], { stdio: 'ignore', timeout: 120_000 });
    const extracted = join(tmp, ...pin.member.split('/'));
    if (ex.status !== 0 || !existsSync(extracted)) throw new RuntimeError('could not unpack the Node.js archive', 'extract');
    const st = statSync(extracted);
    if (st.size !== pin.binaryBytes) throw new RuntimeError(`the Node.js binary has size ${st.size}, expected ${pin.binaryBytes}`, 'verify');
    if (sha256File(extracted) !== pin.binarySha256) throw new RuntimeError('the Node.js binary does not match its pinned SHA-256', 'verify');

    rmSync(staged, { recursive: true, force: true });
    mkdirSync(staged, { recursive: true });
    const stagedBin = join(staged, basename(extracted));
    renameSync(extracted, stagedBin);
    try { chmodSync(stagedBin, 0o755); } catch { /* windows */ }

    if (process.platform === 'darwin' && !(IS_TEST && o.skipSignature)) {
      try {
        execFileSync('/usr/bin/codesign', ['--verify', '--strict', stagedBin], { stdio: 'ignore' });
        const info = spawnSync('/usr/bin/codesign', ['-dv', '--verbose=2', stagedBin], { encoding: 'utf8' });
        if (!`${info.stderr}${info.stdout}`.includes(`TeamIdentifier=${p.node.signing.darwinTeamId}`)) throw new Error('wrong signer');
      } catch { throw new RuntimeError('the Node.js binary is not signed by the Node.js release team', 'verify'); }
    }
    let ver = '';
    try { ver = execFileSync(stagedBin, ['--version'], { encoding: 'utf8', timeout: 20_000, stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { /* reported below */ }
    if (ver !== p.node.version) throw new RuntimeError(`the Node.js binary reports "${ver || 'nothing'}", expected ${p.node.version}`, 'verify');
    writeFileSync(join(staged, 'VERSION'), `${p.node.version} ${key}\n`);

    // swap: runtime -> runtime.old, runtime.new -> runtime, drop runtime.old
    if (useFileSwap()) {
      try { swapFiles(dir, staged); } catch (e) {
        throw new RuntimeError(`the runtime could not be replaced now (${(e as Error).message}); it is staged and will be tried again`, 'swap');
      }
      log(`Node.js ${p.node.version} installed in ${dir}`);
      return 'installed';
    }
    rmSync(old, { recursive: true, force: true });
    const had = existsSync(dir);
    try {
      if (had) renameSync(dir, old);
      renameSync(staged, dir);
    } catch (e) {
      // a running Node.exe cannot be moved on Windows: undo, keep the verified copy staged for the next start
      try { if (had && !existsSync(dir) && existsSync(old)) renameSync(old, dir); } catch { /* none */ }
      throw new RuntimeError(`the runtime is in use and could not be replaced now (${(e as Error).message}); it is staged and will be tried again`, 'swap');
    }
    // The new runtime is live. On Windows the old one may still be running (its folder moved, its exe locked),
    // so removing it is best effort: recoverSwap / finishStagedSwap clear it on a later start.
    try { rmSync(old, { recursive: true, force: true }); } catch { log('the previous runtime is still in use; it is removed on a later start'); }
    log(`Node.js ${p.node.version} installed in ${dir}`);
    return 'installed';
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

// Before handing a process over: does the runtime actually start here? (a binary the OS refuses, a
// quarantine kill, a damaged file). A failed probe means "stay on this Node": a supervisor must never be
// left restarting a wrapper whose child cannot run. About 40 ms.
export function runtimeStarts(bin: string): boolean {
  try { return execFileSync(bin, ['--version'], { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] }).trim() === pins()?.node.version; }
  catch { return false; }
}

// An always-on launcher made before the runtime existed names the system Node by path; once the runtime is
// in place it should name that instead, so removing the system Node later cannot strand the daemon.
// macOS only (the Login Item app's launcher script). The new script is written beside it and renamed over
// it: the running bash keeps reading the old file, never a half-rewritten one. Returns true if it changed.
export function migrateLauncher(home = gripHome()): boolean {
  if (process.platform !== 'darwin') return false;
  try {
    if (runtimeState(home) !== 'current') return false;
    const launcher = join(process.env.HOME ?? '', 'Applications', `${FLAVOUR.daemonAppName}.app`, 'Contents', 'MacOS', 'grip-daemon');
    if (!existsSync(launcher)) return false;
    const text = readFileSync(launcher, 'utf8');
    const rt = runtimeNodePath(home);
    // Launchers written before the runtime lack the GRIP_SUPERVISED=1 prefix: accept both, always write it.
    const re = /(?:GRIP_SUPERVISED=1 )?"([^"]+)" "([^"]+)" --daemon --persistent &/;
    const m = re.exec(text);
    if (!m || !text.startsWith('#!/bin/bash')) return false;
    // The pause before the loop restarts the daemon: 5 s in launchers written before 0.17.0, 1 s now.
    const next = text.replace(re, () => `GRIP_SUPERVISED=1 "${rt}" "${m[2]}" --daemon --persistent &`).replace(/\n {2}sleep 5\n/, '\n  sleep 1\n');
    if (next === text) return false;
    const tmp = `${launcher}.new-${process.pid}`;
    writeFileSync(tmp, next, { mode: 0o755 });
    renameSync(tmp, launcher);
    return true;
  } catch { return false; }
}

// True when something restarts this daemon after it exits: GRIP_SUPERVISED=1 (new launcher / systemd), or,
// on macOS, a parent that is the Login Item launcher loop (a launcher written before the runtime existed
// restarts it too, just without the env var; the restarted process then hands over to the runtime).
export function isSupervised(): boolean {
  if (process.env.GRIP_SUPERVISED === '1') return true;
  if (process.platform !== 'darwin' || !process.ppid || process.ppid <= 1) return false;
  const cmd = processCommandLine(process.ppid);
  return !!cmd && cmd.includes(`${FLAVOUR.daemonAppName}.app/Contents/MacOS/grip-daemon`);
}

// A staged, fully verified runtime.new (left by a swap that had to wait) goes live when nothing holds the old one.
export function finishStagedSwap(home = gripHome()): boolean {
  const dir = runtimeDir(home), staged = `${dir}.new`;
  try { if (existsSync(dir)) rmSync(`${dir}.old`, { recursive: true, force: true }); } catch { /* still in use, next start */ }
  try {
    if (!existsSync(join(staged, 'VERSION'))) return false;
    const stamp = readFileSync(join(staged, 'VERSION'), 'utf8').trim();
    if (stamp !== `${pins()?.node.version} ${platformKey()}`) return false;
    if (useFileSwap()) { swapFiles(dir, staged); return true; }
    const old = `${dir}.old`;
    rmSync(old, { recursive: true, force: true });
    if (existsSync(dir)) renameSync(dir, old);
    renameSync(staged, dir);
    rmSync(old, { recursive: true, force: true });
    return true;
  } catch { return false; }
}

// Used by tests and the doctor: where things live.
export function runtimeInfo(home = gripHome()): { dir: string; node: string; state: RuntimeState; version: string | null; pinned: string | null } {
  return { dir: runtimeDir(home), node: runtimeNodePath(home), state: runtimeState(home), version: installedRuntimeVersion(home), pinned: pins()?.node.version ?? null };
}
