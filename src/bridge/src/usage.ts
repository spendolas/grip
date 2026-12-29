// Usage figures (optional, off by default): how often each Grip tool was used and failed, so the maker can see what to
// improve. Never sent, counted or offered while USAGE_URL is empty, which it is until a privacy text is in place.
//
// Rules, each with a test in test/usage.mjs:
//   - Nothing is counted before the user has agreed. An agent may offer it; only the user can say yes (a question the
//     agent's app shows, or a terminal). A new wording of what is shared needs a new yes.
//   - Counts only: known tool names, error codes from a fixed list, duration groups, version numbers. They are counted
//     here, from the tool name and the result, never taken from the logs. No text, names, keys, ids or times of day.
//   - Counts go out about once a week, in one small request that is given up quietly and never holds up a call.
//   - A written note is shown to the user word for word and goes out only on a yes to exactly that text.
import { lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { FLAVOUR } from './flavour.gen.js';
import { IDENTITY, liveIdentity } from './identity.js';
import { BRIDGE_VERSION } from './types.js';

// The address of the Google Apps Script (scripts/usage-sheet). EMPTY = the whole feature is asleep.
export const USAGE_URL: string = '';

// What the user agrees to. Change the text = change the number: everybody is asked again.
export const CONSENT_VERSION = 1;
export const CONSENT_TEXT =
  'Share anonymous usage figures with the maker of Grip?\n\n' +
  'About once a week Grip sends: which Grip tools were used and how often, how often they failed and with which error code, how long they took, and the version numbers of Grip and its plugin.\n\n' +
  'Never: anything from your files, names, text, links, scripts, file paths, or who you are.\n\n' +
  'The figures go to a Google Sheet through Google, which sees your internet address like any website does. Off until you say yes, and you can stop at any time.';

const DAY = 86_400_000;
const SEND_EVERY_MS = 7 * DAY;
const RETRY_MS = DAY;
const SEND_TIMEOUT_MS = 10_000;
const FLUSH_MS = 10_000;
export const NOTE_MAX = 1500;
const MAX_COUNT = 1_000_000;

// Error codes that may appear in the counts. Anything else is "other": a message could carry a name.
export const KNOWN_CODES: ReadonlySet<string> = new Set([
  'plugin_disconnected', 'plugin_working', 'plugin_busy', 'plugin_overloaded', 'plugin_reconnected', 'plugin_queue_timeout', 'plugin_too_old',
  'request_timeout', 'maybe_applied', 'leader_shutdown', 'daemon_unavailable', 'bridge_restarting', 'bound_file_not_open', 'ambiguous_file_name',
  'ambiguous_active_file', 'not_a_file_key', 'node_not_found', 'node_on_other_page', 'library_key_unresolved', 'run_script_rejected',
  'whole_file_scan_refused', 'scan_incomplete', 'read_too_large', 'response_too_large', 'frame_too_large', 'rate_limited', 'too_many_items',
  'too_many_variants', 'snapshot_unsupported', 'snapshot_too_large', 'snapshot_disabled', 'copy_too_large', 'copy_target_read_only', 'copy_same_file',
  'copy_no_source', 'copy_missing_file', 'copy_bad_source', 'measurements_unavailable', 'version_required', 'version_changed', 'plugins_unverifiable',
  'incompatible_plugin', 'figma_token_missing', 'figma_token_refused', 'figma_permission_missing', 'figma_no_access', 'figma_not_found', 'figma_limit',
  'figma_unreachable', 'figma_unexpected', 'figma_replies_off', 'figma_cannot_confirm', 'not_in_this_editor', 'figma_maybe_posted',
]);

// Upper ends in milliseconds; the last group is everything slower.
export const DURATION_GROUPS = [100, 1000, 5000, 20_000] as const;
interface ToolCount { n: number; failed: number; ms: number[]; errors: Record<string, number> }
export interface UsageFile { agreed: number; since: string; nextSend: number; plugins: string[]; tools: Record<string, ToolCount> }

const path = (): string => join(liveIdentity().home, 'usage.json');

// Tests may point it at a server on this computer, and nowhere else.
export function usageUrl(): string {
  if (FLAVOUR.lockOverrides) return '';
  const t = process.env.GRIP_TEST === '1' ? process.env.GRIP_USAGE_URL ?? '' : '';
  return /^http:\/\/127\.0\.0\.1:\d+\//.test(t) ? t : USAGE_URL;
}
export const usageAvailable = (): boolean => usageUrl() !== '';

function read(): UsageFile | null {
  try {
    if (!lstatSync(path()).isFile()) return null;
    const v = JSON.parse(readFileSync(path(), 'utf8')) as UsageFile;
    return v && v.agreed === CONSENT_VERSION && typeof v.tools === 'object' && v.tools ? v : null;
  } catch { return null; }
}
function write(v: UsageFile): void {
  mkdirSync(liveIdentity().home, { recursive: true });
  const tmp = `${path()}.${randomBytes(6).toString('hex')}.tmp`;
  try { writeFileSync(tmp, JSON.stringify(v), { mode: 0o600, flag: 'wx' }); renameSync(tmp, path()); } catch (e) { rmSync(tmp, { force: true }); throw e; }
}

const firstSend = (now: number) => now + SEND_EVERY_MS + Math.floor(Math.random() * DAY);   // spread out: Google runs only a few at once
export const usageOn = (): boolean => usageAvailable() && read() !== null;

// Only ever called after the user's own yes (mcp-server.ts askUser, or the terminal question in usage-cli.ts).
export function turnOn(now = Date.now()): void {
  if (!usageAvailable()) throw new Error('usage_unavailable: this version of Grip has nowhere to send figures to.');
  if (!read()) write({ agreed: CONSENT_VERSION, since: day(now), nextSend: firstSend(now), plugins: [], tools: {} });
  checkedAt = 0;
}
// Stops at once and deletes what was counted but not sent.
export function turnOff(): boolean {
  pending.clear(); pendingPlugins.clear(); isOn = false; checkedAt = 0;
  try { lstatSync(path()); rmSync(path()); return true; } catch { return false; }
}

const day = (t: number) => new Date(t).toISOString().slice(0, 10);
const blank = (): ToolCount => ({ n: 0, failed: 0, ms: DURATION_GROUPS.map(() => 0).concat(0), errors: {} });
const pending = new Map<string, ToolCount>();
const pendingPlugins = new Set<string>();
let isOn = false, checkedAt = 0, flushTimer: NodeJS.Timeout | undefined;

export function errorCode(text: string): string {
  const m = /^(?:[a-z ]{0,40}: )?([a-z]+(?:_[a-z]+)+)\b/.exec(text);
  return m && KNOWN_CODES.has(m[1]!) ? m[1]! : 'other';
}

// One finished call. `tool` must be a name from Grip's own list: the caller checks it.
export function countCall(tool: string, ms: number, failed: boolean, resultText: string, pluginVersions: () => string[] = () => []): void {
  try {
    const now = Date.now();
    if (now - checkedAt > 5000) { isOn = usageOn(); checkedAt = now; }   // the terminal command can switch it at any time
    if (!isOn) return;
    let c = pending.get(tool);
    if (!c) pending.set(tool, c = blank());
    c.n++;
    const g = DURATION_GROUPS.findIndex((d) => ms < d);
    c.ms[g < 0 ? DURATION_GROUPS.length : g]!++;
    if (failed) { c.failed++; const code = errorCode(resultText.slice(0, 200)); c.errors[code] = (c.errors[code] ?? 0) + 1; }
    for (const v of pluginVersions()) if (/^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(v)) pendingPlugins.add(v);
    flushTimer ??= setTimeout(flush, FLUSH_MS).unref();
  } catch { /* counting never breaks a call */ }
}

const add = (a: number, b: number) => Math.min(MAX_COUNT, a + b);
export function flush(): void {
  clearTimeout(flushTimer); flushTimer = undefined;
  try {
    const f = usageAvailable() ? read() : null;   // read again: a "stop" in the meantime wins
    if (f && pending.size) {
      for (const [tool, c] of pending) {
        const t = (f.tools[tool] ??= blank());
        t.n = add(t.n, c.n); t.failed = add(t.failed, c.failed);
        c.ms.forEach((n, i) => { t.ms[i] = add(t.ms[i] ?? 0, n); });
        for (const [code, n] of Object.entries(c.errors)) t.errors[code] = add(t.errors[code] ?? 0, n);
      }
      f.plugins = [...new Set([...f.plugins, ...pendingPlugins])].sort().slice(-5);
      write(f);
    }
  } catch { /* counts are not worth an error */ }
  pending.clear(); pendingPlugins.clear();
}

export interface CountsReport { kind: 'counts'; v: 1; grip: string; plugins: string[]; days: number; tools: Record<string, ToolCount> }
export interface NoteReport { kind: 'note'; v: 1; grip: string; text: string }

// Exactly what would go out now, for the user to look at.
export function currentReport(now = Date.now()): CountsReport | null {
  flush();
  const f = usageAvailable() ? read() : null;
  if (!f) return null;
  return { kind: 'counts', v: 1, grip: BRIDGE_VERSION, plugins: f.plugins, days: Math.max(1, Math.min(366, Math.round((now - Date.parse(f.since)) / DAY))), tools: f.tools };
}

// Google's scripts answer a POST with a redirect to script.googleusercontent.com, where the reply waits. The data is not
// sent along there. Any other redirect is refused.
async function post(body: CountsReport | NoteReport, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  const url = usageUrl();
  if (!url) return false;
  const signal = AbortSignal.timeout(SEND_TIMEOUT_MS);
  try {
    let res = await fetchImpl(url, { method: 'POST', redirect: 'manual', signal, headers: { 'Content-Type': 'application/json', 'User-Agent': 'grip-bridge' }, body: JSON.stringify(body) });
    if (res.status >= 300 && res.status < 400) {
      const to = new URL(res.headers.get('location') ?? '', url);
      await res.body?.cancel();
      if (to.protocol !== 'https:' || to.hostname !== 'script.googleusercontent.com') return false;
      res = await fetchImpl(to.href, { method: 'GET', redirect: 'manual', signal, headers: { 'User-Agent': 'grip-bridge' } });
    }
    const text = (await res.text()).slice(0, 200);
    return res.status === 200 && /"ok":\s*true/.test(text);
  } catch { return false; }
}

let sending = false;
// Called every hour by the daemon; does something about once a week.
export async function sendIfDue(now = Date.now(), fetchImpl?: typeof fetch): Promise<'off' | 'not_due' | 'empty' | 'sent' | 'later'> {
  if (sending) return 'not_due';
  const f = usageAvailable() ? read() : null;
  if (!f) return 'off';
  if (now < f.nextSend) return 'not_due';
  sending = true;
  try {
    const report = currentReport(now);
    if (!report || !Object.keys(report.tools).length) { reschedule(now, null); return 'empty'; }
    const ok = await post(report, fetchImpl);
    reschedule(now, ok ? report : null, ok ? undefined : now + RETRY_MS);
    return ok ? 'sent' : 'later';
  } finally { sending = false; }
}

// After sending, take away exactly what was sent: calls counted meanwhile stay.
function reschedule(now: number, sent: CountsReport | null, next = firstSend(now)): void {
  const f = read();
  if (!f) return;   // stopped while sending
  if (sent) {
    for (const [tool, s] of Object.entries(sent.tools)) {
      const t = f.tools[tool];
      if (!t) continue;
      t.n -= s.n; t.failed -= s.failed; s.ms.forEach((n, i) => { t.ms[i]! -= n; });
      for (const [c, n] of Object.entries(s.errors)) { t.errors[c]! -= n; if (t.errors[c]! <= 0) delete t.errors[c]; }
      if (t.n <= 0) delete f.tools[tool];
    }
    f.since = day(now); f.plugins = [];
  }
  f.nextSend = next;
  try { write(f); } catch { /* next hour again */ }
}

export function startUsage(): void {
  if (!usageAvailable()) return;
  setInterval(() => { void sendIfDue().catch(() => {}); }, 3_600_000).unref();
  process.once('exit', flush);
}

// The text as it will be shown AND sent: what the user agrees to is what goes out.
export function cleanNote(text: string): string {
  return text.normalize('NFC').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, ' ').trim();
}
export const noteQuestion = (note: string): string => `Send this note to the maker of Grip? Exactly this text, with Grip's version number and nothing else, goes to a Google Sheet through Google:\n\n"${note}"`;
export const sendNote = (note: string, fetchImpl?: typeof fetch): Promise<boolean> => post({ kind: 'note', v: 1, grip: BRIDGE_VERSION, text: note }, fetchImpl);

export const usageCommand = (): string => `node ${IDENTITY.homeLabel}/grip-bridge.mjs usage`;
