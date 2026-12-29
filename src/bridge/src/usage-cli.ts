// `usage [--on|--off|--show]`: the user's own switch for the usage figures (usage.ts). Files only, never starts a daemon.
import { createInterface } from 'node:readline/promises';
import { CONSENT_TEXT, currentReport, turnOff, turnOn, usageAvailable, usageCommand, usageOn } from './usage.js';

export function isUsageCli(argv: string[]): boolean { return !argv.includes('--daemon') && argv[2] === 'usage'; }

export interface UsageIo { out(line: string): void; isTerminal: boolean; ask(question: string): Promise<string> }

export async function runUsageCli(argv: string[], io: UsageIo = terminalIo()): Promise<number> {
  const a = argv[3];
  if (argv.length > 4 || (a && !['--on', '--off', '--show'].includes(a))) { io.out('usage [--on | --off | --show]'); return 2; }
  if (a === '--off') { io.out(turnOff() ? 'Off. What was counted and not sent yet is deleted.' : 'It was off already.'); return 0; }
  if (!usageAvailable()) { io.out('Usage figures are not available in this version of Grip. Nothing is counted and nothing is sent.'); return 0; }
  if (a === '--on') {
    if (usageOn()) { io.out('It is on already.'); return 0; }
    if (!io.isTerminal) { io.out(`Only you can agree to this: run ${usageCommand()} --on yourself in a terminal window.`); return 2; }
    io.out(CONSENT_TEXT);
    if (!/^y(es)?$/i.test((await io.ask('\nType yes to share, anything else to leave it off: ')).trim())) { io.out('Left off. Nothing is counted or sent.'); return 1; }
    turnOn();
    io.out(`On. Look at the figures with ${usageCommand()} --show, stop with --off.`);
    return 0;
  }
  if (!usageOn()) { io.out(`Off: nothing is counted or sent. Turn it on with ${usageCommand()} --on.`); return 0; }
  if (a === '--show') io.out(JSON.stringify(currentReport(), null, 2)); else io.out('On: counts go out about once a week. --show prints exactly what would be sent, --off stops it.');
  return 0;
}

function terminalIo(): UsageIo {
  return {
    out: (l) => { process.stdout.write(l + '\n'); },
    isTerminal: !!process.stdin.isTTY && !!process.stdout.isTTY,
    ask: async (q) => { const rl = createInterface({ input: process.stdin, output: process.stdout }); try { return await rl.question(q); } catch { return ''; } finally { rl.close(); } },
  };
}
