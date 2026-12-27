import type { WaitMode } from '../../shared/waiting';

export type LookGame = 'ctf' | 'egg' | 'duel';
export const LOOK_GAMES: readonly LookGame[] = ['ctf', 'egg', 'duel'];
export const LOOK_GAME_LABEL: Record<LookGame, string> = { ctf: 'Capture the flag', egg: 'Eggball', duel: 'Duel' };
const isLookGame = (x: unknown): x is LookGame => x === 'ctf' || x === 'egg' || x === 'duel';
/* the game the circle looks for: the last one picked (Settings lookGame), Capture the flag at first */
export const lookGameOf = (s: { lookGame?: unknown }): LookGame => (isLookGame(s.lookGame) ? s.lookGame : 'ctf');
/* the waiting line's mode for a game, and back (a look's mode, lib/waitLine.ts) */
export const lookModeOf = (g: LookGame): WaitMode => (g === 'egg' ? 'egg' : g === 'duel' ? 'duel' : 'any');
export const gameOfMode = (m: string | undefined): LookGame => (m === 'egg' ? 'egg' : m === 'duel' ? 'duel' : 'ctf');
/* the line a game's Play joins (?mode=) */
export const lineOfGame = (g: LookGame) => (g === 'egg' ? 'egg' : g === 'duel' ? 'duel' : 'ctf');

const CAPTURE = new Set(['any', 'ctf', 'nf']);
/* the look line of a Quick Play line: 'any' (Capture the flag), 'egg' (Eggball), or null (a fun line: no wait) */
export const lookLineOf = (line: string): string | null => (CAPTURE.has(line) ? 'any' : line === 'egg' ? 'egg' : null);
/* the waiting line's mode for a look on a line ('egg': Eggball's, else Capture's) */
export const lookMode = (line: string): WaitMode => (line === 'egg' ? 'egg' : 'any');

/* For fun: open public games of the lines nobody waits for, with people and a free seat in a region that fits, fullest
   first, at most `max` */
interface FunRoom { id: string; custom: boolean; phase: string; humans: number; teamSize: number; queue: string; region: string }
const WAIT_LINES = new Set(['any', 'ctf', 'nf', 'egg', 'egg6', 'duel', 'ofm']);
export function funRoomsOf<T extends FunRoom>(rooms: readonly T[], fits: (region: string) => boolean, max = 4): T[] {
  return rooms.filter((r) => !r.custom && !WAIT_LINES.has(r.queue) && r.phase !== 'ended' && r.humans > 0 && r.humans < r.teamSize * 2 && fits(r.region)).sort((a, b) => b.humans - a.humans).slice(0, max);
}
/* a For fun row's name: its line as players know it */
const FUN_NAMES: Record<string, string> = { gravity: 'Gravity games', mini: 'Mini-game', knock: 'Knockout', boost: 'Boostball', race: 'Race', hang: 'Hangout', infect: 'Infection', trails: 'Light trails', disc: 'Frisbee', rally: 'Rally' };
export const funName = (queue: string) => FUN_NAMES[queue] ?? 'Fun game';
