// `node ~/.grip/grip-bridge.mjs figma-token [--status|--remove|--add-library <link>|--remove-library <link>]`
//
// The only way a Figma token gets into Grip: typed or pasted by the user at a hidden prompt in a terminal. It is
// refused as an argument (shell history) and through a pipe (the command that fills the pipe ends up in history or in
// an agent's log). Works through files under GRIP_HOME only and never starts a daemon.
import {
  FigmaApiError, LIMITS_TEXT, askFigma, hasToken, looksLikeToken, readState, removeToken, saveToken, tokenAddedAt, tokenCommand, tokenSupported, updateState,
} from './figma-token.js';
import { probeLibrary } from './figma-library.js';

export function isFigmaTokenCli(argv: string[]): boolean {
  return !argv.includes('--daemon') && argv[2] === 'figma-token';
}

export const SCOPES: ReadonlyArray<{ scope: string; what: string }> = [
  { scope: 'file_comments:read', what: 'read comments' },
  { scope: 'library_assets:read', what: 'find the library a component comes from' },
  { scope: 'library_content:read', what: 'search library components and styles' },
];

export interface TokenIo {
  out(line: string): void;
  isTerminal: boolean;
  askHidden(question: string): Promise<string | null>;   // null = cancelled
  fetchImpl?: typeof fetch;
}

const DAY = 86_400_000;

export async function runFigmaTokenCli(argv: string[], io: TokenIo = terminalIo()): Promise<number> {
  const rest = argv.slice(3);
  if (!tokenSupported()) { io.out('This build of Grip has no Figma token support.'); return 1; }
  if (rest.length === 2 && (rest[0] === '--add-library' || rest[0] === '--remove-library')) return library(rest[0] === '--add-library', rest[1]!, io);
  const unknown = rest.filter((a) => !['--status', '--remove'].includes(a));
  if (unknown.length) {
    // Never repeats the argument: it may be the token.
    io.out('Nothing was saved. Do not put a token on the command line: it stays in your shell history. If you just did, revoke it in Figma and make a new one.');
    io.out(`Run ${tokenCommand()} without anything after it and paste the token when asked. Also: --status, --remove, --add-library <link>, --remove-library <link>.`);
    return 2;
  }
  if (rest.includes('--status')) return status(io);
  if (rest.includes('--remove')) {
    const had = removeToken();
    io.out(had ? 'Removed. Grip no longer contacts Figma\'s API.' : 'No token was stored.');
    if (had) io.out('The token itself still works until you revoke it: Figma, Settings, Security, Personal access tokens.');
    return 0;
  }
  if (!io.isTerminal) {
    io.out('Run this yourself in a terminal window: the token is typed at a hidden prompt, so that it never passes through a chat or a log.');
    return 2;
  }
  io.out('This gives Grip your own Figma access token. Optional: everything else in Grip works without it.');
  io.out('');
  io.out('1. In Figma: Settings > Security > Personal access tokens > Generate new token.');
  io.out('2. Tick only these permissions, all read-only:');
  for (const s of SCOPES) io.out(`     ${s.scope}   (${s.what})`);
  io.out('3. Copy the token and paste it below. Nothing shows while you paste.');
  io.out('');
  io.out('Before you do:');
  io.out(`- ${LIMITS_TEXT}`);
  io.out('- A token lasts 90 days at most. After that you make a new one and run this again.');
  io.out('- It is stored in a file only your account can read. An agent that can run commands on this computer could read it too.');
  io.out('- Grip sends it to api.figma.com and nowhere else.');
  io.out('');
  const typed = await io.askHidden('Figma token (hidden, Enter to cancel): ');
  const token = (typed ?? '').trim();
  if (!token) { io.out('Cancelled. Nothing was saved.'); return 1; }
  return addToken(token, io.out, io.fetchImpl);
}

// Shared by every way in: check the shape, ask Figma once, save, say what works.
export async function addToken(token: string, out: (line: string) => void, fetchImpl?: typeof fetch): Promise<number> {
  if (!looksLikeToken(token)) { out('That does not look like a Figma token (one long word of letters, digits, - and _). Nothing was saved.'); return 1; }
  const r = await tryToken(token, fetchImpl);
  if (r.refused) {
    out(`Figma did not accept this token, so it was not saved${hasToken() ? ' and the one stored before stays' : ''}. Copy it again in full, or make a new one.`);
    return 1;
  }
  saveToken(token);
  out('Saved.');
  for (const line of r.lines) out(line);
  out('Agents find the new tools with grip_capabilities, in the group "figma_api".');
  return 0;
}

// One small request that uses up none of the comment or library limits. A token without the "current user" permission is
// refused there with the list of permissions it does have, which is exactly what is worth telling.
async function tryToken(token: string, fetchImpl?: typeof fetch): Promise<{ refused: boolean; lines: string[] }> {
  try {
    await askFigma('/v1/me', { token, fetchImpl });
    return { refused: false, lines: ['Figma accepts it. Figma did not say which permissions it has; Grip will tell you if one is missing.'] };
  } catch (err) {
    const e = err as FigmaApiError;
    if (e.code === 'figma_token_refused') return { refused: true, lines: [] };
    if (e.code === 'figma_permission_missing') {
      const have = new Set(e.info.scopes ?? []);
      if (!SCOPES.some((s) => have.has(s.scope))) {
        return { refused: false, lines: ['Figma accepts it. Grip could not see which permissions it has and will tell you if one is missing.'] };
      }
      const extra = [...have].filter((s) => s !== 'current_user:read' && !SCOPES.some((x) => x.scope === s));
      return { refused: false, lines: [
        ...SCOPES.map((s) => `${have.has(s.scope) ? 'Works' : 'Missing'}: ${s.what} (${s.scope})`),
        ...(extra.length ? [`This token can do more than Grip needs (${extra.join(', ')}). A new one with only the permissions above is safer.`] : []),
      ] };
    }
    return { refused: false, lines: [`Grip could not check it now: ${e.message.replace(/^\w+: /, '')}`, `Check later with ${tokenCommand()} --status.`] };
  }
}

function status(io: TokenIo): number {
  const added = tokenAddedAt();
  if (added === null) { io.out(`No Figma token. Grip works without one. To add one: ${tokenCommand()}`); return 0; }
  const days = Math.floor((Date.now() - Date.parse(added)) / DAY);
  io.out(`Figma token: stored${Number.isFinite(days) ? `, added ${added.slice(0, 10)} (${days} day${days === 1 ? '' : 's'} ago)` : ''}. The token itself is never shown.`);
  if (days >= 80) io.out('Figma tokens last 90 days at most, so this one ends soon or has ended.');
  const last = readState().last;
  const libs = readState().libraries ?? [];
  if (libs.length) io.out('Libraries added by link:');
  for (const l of libs) io.out(`  ${l.name ?? 'unnamed'}  https://www.figma.com/design/${l.key}`);
  io.out(last ? `Last request: ${last.at.slice(0, 16).replace('T', ' ')} UTC, ${last.ok ? 'worked' : `failed (${last.code ?? 'unknown'})`}.` : 'Not used yet.');
  return 0;
}

// A library's link. The part that counts is the main file's key: nothing can be published from a branch.
export function parseLibraryLink(link: string): { key: string; name?: string } | null {
  const m = link.trim().match(/^(?:https?:\/\/)?(?:www\.)?figma\.com\/(?:design|file)\/([A-Za-z0-9]{10,128})(?:\/([^?#]*))?(?:[?#].*)?$/i);
  if (!m) return null;
  let name = '';
  try { name = decodeURIComponent((m[2] ?? '').replace(/^branch\/[^/]+\/?/, '').split('/')[0]!); } catch { /* an odd name is no name */ }
  name = name.replace(/[\u0000-\u001f\u007f]/g, '').replace(/-+/g, ' ').trim().slice(0, 100);
  return { key: m[1]!, ...(name ? { name } : {}) };
}

const MAX_ADDED = 20;
// Links are no secret, so they may be arguments. Here and not a tool: which libraries Grip may ask about is the user's choice.
async function library(add: boolean, link: string, io: TokenIo): Promise<number> {
  const l = parseLibraryLink(link);
  if (!l) { io.out('That is not a link to a Figma design file. Open the library file in Figma, use Share > Copy link, and pass that.'); return 2; }
  const have = readState().libraries ?? [];
  if (!add) {
    const had = have.some((x) => x.key === l.key);
    updateState((s) => { s.libraries = (s.libraries ?? []).filter((x) => x.key !== l.key); });
    io.out(had ? 'Removed.' : 'That library was not in the list.');
    return 0;
  }
  if (!hasToken()) { io.out(`Add a Figma token first: ${tokenCommand()}`); return 1; }
  if (have.length >= MAX_ADDED && !have.some((x) => x.key === l.key)) { io.out(`There are already ${MAX_ADDED} libraries. Remove one first with --remove-library.`); return 1; }
  let count: number;
  try { count = await probeLibrary(l.key); } catch (err) { io.out(`Not added. ${(err as Error).message.replace(/^\w+: /, '')}`); return 1; }
  updateState((s) => { s.libraries = [...(s.libraries ?? []).filter((x) => x.key !== l.key), { ...l, addedAt: new Date().toISOString() }]; });
  io.out(`Added${l.name ? ` "${l.name}"` : ''}: ${count} published component${count === 1 ? '' : 's'} (each variant counts).${count ? '' : ' If you expected some, publish them in Figma first: only published items can be found.'}`);
  return 0;
}

// Reads one line with nothing echoed. Pasted text arrives in one chunk, with or without a line end.
export function readHidden(question: string, input: NodeJS.ReadStream = process.stdin, output: { write(s: string): unknown } = process.stdout): Promise<string | null> {
  return new Promise((resolve) => {
    let line = '';
    const finish = (v: string | null) => {
      input.off('data', onData); input.off('end', onEnd);
      input.setRawMode(false); input.pause();
      output.write('\n');
      resolve(v);
    };
    const onEnd = () => finish(null);
    const onData = (chunk: Buffer | string) => {
      // Terminals may wrap a paste in "bracketed paste" marks.
      for (const ch of String(chunk).replace(/\u001b\[20[01]~/g, '')) {
        if (ch === '\r' || ch === '\n') return finish(line);
        if (ch === '\u0003' || ch === '\u0004') return finish(null);
        if (ch === '\u007f' || ch === '\b') line = line.slice(0, -1);
        else if (ch === '\u0015') line = '';
        else if (ch >= ' ') line += ch;
      }
    };
    input.setRawMode(true);   // before the question, so nothing typed early is echoed
    output.write(question);
    input.on('data', onData); input.on('end', onEnd);
    input.resume();
  });
}

function terminalIo(): TokenIo {
  return {
    out: (l) => { process.stdout.write(l + '\n'); },
    isTerminal: !!process.stdin.isTTY && !!process.stdout.isTTY,
    askHidden: (q) => readHidden(q),
  };
}
