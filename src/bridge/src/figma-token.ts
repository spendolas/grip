// The user's own Figma access token (optional), and the one guarded path to Figma's REST API.
//
// Switched off in this version: see token-features.ts. What follows describes it when it is on.
//
// Grip needs no token. If the user adds one with `figma-token` (figma-token-cli.ts), a few extra tools appear.
// Rules this file keeps, each with a test in test/figma-token.mjs:
//   - The token lives in its own 0600 file under GRIP_HOME and is read for each request; it is never cached,
//     logged, put in an error or a tool result, or sent to the plugin.
//   - It goes to https://api.figma.com only. Redirects are refused, never followed.
//   - Reading only, with one exception: postReply answers one comment thread. It works only after the user's own
//     separate step (figma-token --allow-replies) and is called only after a yes to the exact text (figma-comments.ts).
//   - Only the addresses in ALLOWED can be asked for. There is no "call any Figma address" tool.
//   - Grip never retries by itself: at a limit it passes on how long Figma says to wait.
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { FLAVOUR } from './flavour.gen.js';
import { IDENTITY, liveIdentity } from './identity.js';
import { TOKEN_FEATURES } from './token-features.js';
import { BRIDGE_VERSION } from './types.js';

const API = 'https://api.figma.com';
const TIMEOUT_MS = 30_000;
const MAX_BYTES = 40 * 1024 * 1024;

// Figma's published limits for the two groups of requests Grip uses (developers.figma.com/docs/rest-api/rate-limits,
// read on 2026-12-29). "Depending on traffic and demand, the actual limit may be lower."
export const LIMITS_TEXT = 'Figma limits requests by seat: View and Collab seats get up to 5 comment requests and 10 library requests a minute, Dev and Full seats at least 25 and 50. For a file on the Starter plan it is 5 and 10 for every seat. Figma says the real limit can be lower, and it can change them.';

export const tokenPath = (): string => join(liveIdentity().home, 'figma-token.json');
const statePath = (): string => join(liveIdentity().home, 'figma-api.json');
// Grip's own Node when it is there: many computers have no other.
export function tokenCommand(): string {
  const exe = process.platform === 'win32' ? 'node.exe' : 'node';
  const node = existsSync(join(liveIdentity().home, 'runtime', exe)) ? `${IDENTITY.homeLabel}/runtime/${exe}` : 'node';
  return `${node} ${IDENTITY.homeLabel}/grip-bridge.mjs figma-token`;
}

// Off in this version (token-features.ts), and never in a locked build.
export const tokenSupported = (locked: boolean = FLAVOUR.lockOverrides): boolean => TOKEN_FEATURES && !locked;
export const NOT_AVAILABLE = "Grip's features that use a Figma token (comments, library search) are not available yet. No token was read or saved.";

interface TokenFile { token: string; addedAt: string; replies?: boolean }
export interface LastResult { at: string; ok: boolean; code?: string }
export interface AddedLibrary { key: string; name?: string; addedAt: string }
export interface ApiState { last?: LastResult; libraries?: AddedLibrary[] }

// What a Figma token can look like, loosely: the point is to refuse a pasted sentence, not to know the format.
export const looksLikeToken = (s: string): boolean => /^[A-Za-z0-9_-]{20,300}$/.test(s);

function writePrivate(path: string, value: unknown): void {
  mkdirSync(liveIdentity().home, { recursive: true });
  const tmp = `${path}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    writeFileSync(tmp, JSON.stringify(value) + '\n', { mode: 0o600, flag: 'wx' });
    renameSync(tmp, path);   // replaces a link instead of writing through it
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  }
}

function readToken(): TokenFile | null {
  if (!tokenSupported()) return null;
  try {
    const path = tokenPath();
    const st = lstatSync(path);
    if (!st.isFile()) return null;
    if (process.platform !== 'win32' && (st.mode & 0o077)) chmodSync(path, 0o600);
    const v = JSON.parse(readFileSync(path, 'utf8')) as TokenFile;
    return typeof v?.token === 'string' && looksLikeToken(v.token) ? { token: v.token, addedAt: String(v.addedAt ?? ''), replies: v.replies === true } : null;
  } catch { return null; }
}

export const hasToken = (): boolean => readToken() !== null;
export const repliesAllowed = (): boolean => readToken()?.replies === true;
export const tokenAddedAt = (): string | null => readToken()?.addedAt ?? null;

// `replies` belongs to this one token: adding another the ordinary way switches replies off again.
export function saveToken(token: string, replies = false): void {
  if (!tokenSupported()) throw new Error(NOT_AVAILABLE);
  if (!looksLikeToken(token)) throw new Error('That does not look like a Figma token.');   // never repeats what was typed
  writePrivate(tokenPath(), { token, addedAt: new Date().toISOString(), ...(replies ? { replies } : {}) } satisfies TokenFile);
}
export function stopReplies(): boolean {
  const t = readToken();
  if (!t?.replies) return false;
  writePrivate(tokenPath(), { token: t.token, addedAt: t.addedAt } satisfies TokenFile);
  return true;
}

// Removes the token and everything Grip noted alongside it.
export function removeToken(): boolean {
  let had = false;
  for (const p of [tokenPath(), statePath()]) {
    try { lstatSync(p); if (p === tokenPath()) had = true; rmSync(p); } catch { /* not there */ }
  }
  return had;
}

export function readState(): ApiState {
  try { const v = JSON.parse(readFileSync(statePath(), 'utf8')); return v && typeof v === 'object' ? v : {}; } catch { return {}; }
}
export function updateState(change: (s: ApiState) => void): void {
  const s = readState();
  change(s);
  try { writePrivate(statePath(), s); } catch { /* only a note */ }
}

export type FigmaErrorCode =
  | 'figma_token_missing' | 'figma_token_refused' | 'figma_permission_missing' | 'figma_no_access' | 'figma_not_found'
  | 'figma_limit' | 'figma_unreachable' | 'figma_unexpected' | 'figma_replies_off' | 'figma_cannot_confirm' | 'figma_maybe_posted';

export class FigmaApiError extends Error {
  constructor(public code: FigmaErrorCode, message: string, public info: { retryAfterS?: number; scopes?: string[]; status?: number } = {}) { super(`${code}: ${message}`); }
}

export const NOT_SET_UP = (): string => `Not set up. Grip can read Figma comments and search library components and styles with the user's own Figma access token, and works fully without one. The user runs this themselves in a terminal: ${tokenCommand()} (never ask for the token in chat).${process.platform === 'darwin' ? ' If they want one and do not use a terminal, you may run the same command with --dialog: it opens a password box on their Mac.' : ''}`;

export const REPLIES_OFF = (): string => `Replying is switched off. It is a separate step that only the user can take, with a token that may write comments: ${tokenCommand()} --allow-replies in a terminal. Do not run it for them. Without it, give them the text to post themselves.`;

const KEY = '[A-Za-z0-9_-]{1,128}';
const ALLOWED: ReadonlyArray<{ name: string; path: RegExp }> = [
  { name: 'me', path: /^\/v1\/me$/ },
  { name: 'comments', path: new RegExp(`^/v1/files/${KEY}/comments$`) },
  { name: 'library list', path: new RegExp(`^/v1/files/${KEY}/(?:components|component_sets|styles)$`) },
  { name: 'library lookup', path: new RegExp(`^/v1/(?:components|component_sets|styles)/${KEY}$`) },
];

// What the agent passes on when Figma says "too many". `low` is Figma's own word for View and Collab seats.
export function limitMessage(low: boolean | undefined, retryAfterS: number | undefined, kind = 'comments', plan?: string): string {
  const library = kind.startsWith('library');
  const wait = retryAfterS === undefined ? 'Figma did not say how long to wait' : `Figma asks to wait ${waitText(retryAfterS)}`;
  const base = `Figma's own request limit is reached, not one of Grip's. ${wait}; Grip does not retry by itself.${plan === 'starter' ? ' The file is on a Starter plan, which gets few requests whatever seat the user has elsewhere.' : ''}`;
  if (low) {
    return `${base} Figma counts this token as a View or Collab seat, which gets only a few requests. Tell the user plainly that a token is not the best route for them on that seat. What still works: ${library ? 'components and styles the file already uses, which Grip finds without a token (get_library_usage)' : kind === 'reply' ? 'they post the reply in Figma themselves' : 'they read the comments in Figma and paste what matters'}, or someone with a Dev or Full seat does this part. Do not propose ways around the seat.`;
  }
  return `${base} Tell the user, and go on with work that does not need it.${library ? ' Without a token: open the library file in Figma with Grip running in it, find the component there, and import it into the design file by its key.' : ''}`;
}

export function waitText(s: number): string {
  if (s < 120) return `${s} seconds`;
  if (s < 7200) return `about ${Math.round(s / 60)} minutes`;
  if (s < 172_800) return `about ${Math.round(s / 3600)} hours`;
  return `about ${Math.round(s / 86_400)} days`;
}

// Figma's own words, made safe to pass on: short, one line, and never the token, whatever Figma echoes back.
function figmaSays(body: unknown, token: string): string {
  const b = body as { err?: unknown; message?: unknown } | null;
  const raw = typeof b?.err === 'string' ? b.err : typeof b?.message === 'string' ? b.message : '';
  return raw.split(token).join('[token]').replace(/[\u0000-\u001f\u007f]+/g, ' ').slice(0, 200);
}

export function errorFor(status: number, headers: { get(n: string): string | null }, said: string, kind?: string): FigmaApiError {
  if (status === 429) {
    const r = Number(headers.get('retry-after') ?? NaN);
    const retryAfterS = Number.isFinite(r) && r >= 0 ? Math.ceil(r) : undefined;
    const type = headers.get('x-figma-rate-limit-type');
    return new FigmaApiError('figma_limit', limitMessage(type === 'low' ? true : type === 'high' ? false : undefined, retryAfterS, kind, headers.get('x-figma-plan-tier') ?? undefined), { retryAfterS });
  }
  if (status === 401 || (status === 403 && /token/i.test(said) && /invalid|expired|revoked/i.test(said) && !/scope/i.test(said))) {
    return new FigmaApiError('figma_token_refused', `Figma did not accept the token: it has expired (90 days at most), was revoked, or was not copied in full. The user makes a new one in Figma and runs ${tokenCommand()} again.`);
  }
  if (status === 403 && /scope/i.test(said)) {
    const scopes = said.match(/[a-z_]+:(?:read|write)/g) ?? [];
    return new FigmaApiError('figma_permission_missing', `The token lacks a permission for this. Figma says: "${said}". The user makes a new token with the permissions that ${tokenCommand()} lists.`, { scopes });
  }
  if (status === 403) {
    return new FigmaApiError('figma_no_access', `Figma refused: the account that made the token cannot open this${said ? ` ("${said}")` : ''}. If the user has several Figma accounts or teams, the token may belong to another one.`);
  }
  if (status === 404) {
    return new FigmaApiError('figma_not_found', 'Figma finds nothing there for this token. Either it does not exist or is not published, or the account that made the token cannot open it (the token may belong to another Figma account or team).');
  }
  return new FigmaApiError('figma_unexpected', `Figma answered with status ${status}${said ? ` ("${said}")` : ''}.`, { status });
}

async function readCapped(res: Response): Promise<string> {
  const parts: Uint8Array[] = [];
  let size = 0;
  if (!res.body) return '';
  for await (const part of res.body as unknown as AsyncIterable<Uint8Array>) {
    size += part.length;
    if (size > MAX_BYTES) throw new FigmaApiError('figma_unexpected', 'Figma sent more than 40 MB; Grip stopped reading.');
    parts.push(part);
  }
  return Buffer.concat(parts).toString('utf8');
}

// `token` tries a token that is not stored yet, so a bad paste never replaces a working one.
export interface AskOptions { query?: Record<string, string>; token?: string; fetchImpl?: typeof fetch }

// Reading from Figma. `path` is built by Grip's own code from checked keys, and checked again here.
export async function askFigma(path: string, opts: AskOptions = {}): Promise<any> {
  const kind = ALLOWED.find((r) => r.path.test(path))?.name;
  if (!kind) throw new FigmaApiError('figma_unexpected', 'Grip does not ask Figma for that.');
  return send(kind, path, opts);
}

// The one thing Grip can write through the API. Never repeated: if it is not certain that nothing was posted, it says so.
export async function postReply(fileKey: string, threadId: string, message: string, fetchImpl?: typeof fetch): Promise<any> {
  const path = `/v1/files/${fileKey}/comments`;
  if (!/^[A-Za-z0-9]{10,128}$/.test(fileKey) || !/^[A-Za-z0-9_:-]{1,60}$/.test(threadId)) throw new FigmaApiError('figma_unexpected', 'Grip does not ask Figma for that.');
  if (!repliesAllowed()) throw new FigmaApiError('figma_replies_off', REPLIES_OFF());
  try {
    return await send('reply', path, { fetchImpl }, { message, comment_id: threadId });
  } catch (err) {
    const e = err as FigmaApiError;
    const refused = ['figma_token_missing', 'figma_token_refused', 'figma_permission_missing', 'figma_no_access', 'figma_not_found', 'figma_limit'].includes(e.code) || (e.info?.status ?? 0) >= 400 && e.info.status! < 500;
    if (refused) throw e;
    throw new FigmaApiError('figma_maybe_posted', `It is not certain whether the reply was posted (${e.message.replace(/^\w+: /, '')}) Read the thread with figma_comments before anything else. Do not send it again unless it is missing there.`);
  }
}

// The one way out. Only askFigma and postReply call it.
async function send(kind: string, path: string, opts: AskOptions, body?: object): Promise<any> {
  if (!tokenSupported()) throw new FigmaApiError('figma_token_missing', NOT_AVAILABLE);
  const token = opts.token ?? readToken()?.token;
  if (!token) throw new FigmaApiError('figma_token_missing', NOT_SET_UP());
  const query = opts.query ? `?${new URLSearchParams(opts.query)}` : '';
  const t0 = Date.now();
  let status = 0;
  try {
    let res: Response;
    try {
      res = await (opts.fetchImpl ?? fetch)(`${API}${path}${query}`, {
        method: body ? 'POST' : 'GET', redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { 'X-Figma-Token': token, Accept: 'application/json', 'User-Agent': `grip-bridge/${BRIDGE_VERSION}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    } catch (err) {
      // Only the system's short code: a full message could one day carry the request.
      const e = err as { name?: string; cause?: { code?: unknown } };
      const why = e?.name === 'TimeoutError' ? 'no answer within 30 seconds' : typeof e?.cause?.code === 'string' ? e.cause.code.slice(0, 40) : 'no connection';
      throw new FigmaApiError('figma_unreachable', `Could not reach api.figma.com (${why}).`);
    }
    status = res.status;
    if (status >= 300 && status < 400) { await res.body?.cancel(); throw new FigmaApiError('figma_unexpected', 'Figma answered with a redirect. Grip never follows one with a token.'); }
    let text: string;
    try { text = await readCapped(res); } catch (err) {
      if (err instanceof FigmaApiError) throw err;
      throw new FigmaApiError('figma_unreachable', 'The connection to api.figma.com broke off.');
    }
    let got: any = null;
    try { got = JSON.parse(text); } catch { /* handled below */ }
    if (status !== 200) throw errorFor(status, res.headers, figmaSays(got, token), kind);
    if (!got || typeof got !== 'object') throw new FigmaApiError('figma_unexpected', 'Figma sent an answer Grip cannot read.');
    updateState((s) => { s.last = { at: new Date().toISOString(), ok: true }; });
    return got;
  } catch (err) {
    updateState((s) => { s.last = { at: new Date().toISOString(), ok: false, code: (err as FigmaApiError).code }; });
    throw err;
  } finally {
    // Which kind of request, never which file or whose token.
    process.stderr.write(`[grip] figma api ${kind} ${status || 'no answer'} ${Date.now() - t0}ms\n`);
  }
}
