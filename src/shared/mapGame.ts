/* A map's own custom-game settings (MapDef.game): what a private game plays on this map unless its host picks
 otherwise. The editor sets them with the lobby's own controls (ui/gameSettings.tsx); a private room takes them when it
 moves to the map (Room.takeMapGame), as do the editor's test play and group playtests. Only values that differ from a
 new custom game's are kept, so an empty one is no change. Public games never read it. */
import { DEFAULT_TEAM_SIZE, MAX_PLAYERS_PER_TEAM } from './constants';
import { cleanRules, type Rules } from './rules';

type BotLevelPick = 'rookie' | 'regular' | 'elite' | 'expert';
export interface MapGame {
  timeLimitMin?: number;
  capLimit?: number;
  mercy?: number;
  teamSize?: number;
  bots?: boolean;
  botLevel?: BotLevelPick;
  flagReset?: number;
  gravityStyle?: 'new' | 'classic';
  switching?: 'fair' | 'any' | 'off';
  rules?: Rules;
}

/* a new custom game's settings (Room's constructor); a map's game keeps only what differs */
export const GAME_DEFAULTS: Required<Omit<MapGame, 'rules'>> & { rules: Rules } = {
  timeLimitMin: 6,
  capLimit: 0,
  mercy: 3,
  teamSize: DEFAULT_TEAM_SIZE,
  bots: true,
  botLevel: 'expert',
  flagReset: 5,
  gravityStyle: 'classic',
  switching: 'fair',
  rules: {},
};

const EGG_WIN = { capLimit: 10, mercy: 0 } as const;
/* the points cap and mercy a game on this map has unless someone chose others: Eggball's, else `line`'s (the room's
   own for its other maps; a new custom game's by default) */
export function winFor(def: { mode?: string } | null | undefined, line: { capLimit: number; mercy: number } = GAME_DEFAULTS): { capLimit: number; mercy: number } {
  return def?.mode === 'egg' ? EGG_WIN : { capLimit: line.capLimit, mercy: line.mercy };
}

const int = (v: unknown, lo: number, hi: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : undefined);

/* the map's game, cleaned (drafts, publishing, rooms): undefined when nothing differs from the defaults (the cap and
   mercy: the map's mode's, winFor) */
export function cleanMapGame(input: unknown, def?: { mode?: string } | null): MapGame | undefined {
  if (!input || typeof input !== 'object') return undefined;
  const g = input as Record<string, unknown>;
  const out: MapGame = {};
  const t = int(g.timeLimitMin, 1, 30), c = int(g.capLimit, 0, 20), m = int(g.mercy, 0, 10), ts = int(g.teamSize, 1, MAX_PLAYERS_PER_TEAM), f = int(g.flagReset, 0, 15);
  if (t !== undefined && t !== GAME_DEFAULTS.timeLimitMin) out.timeLimitMin = t;
  const win = winFor(def);
  if (c !== undefined && c !== win.capLimit) out.capLimit = c;
  if (m !== undefined && m !== win.mercy) out.mercy = m;
  if (ts !== undefined && ts !== GAME_DEFAULTS.teamSize) out.teamSize = ts;
  if (f !== undefined && f !== GAME_DEFAULTS.flagReset) out.flagReset = f;
  if (g.bots === false) out.bots = false;
  if ((g.botLevel === 'rookie' || g.botLevel === 'regular' || g.botLevel === 'elite') && g.botLevel !== GAME_DEFAULTS.botLevel) out.botLevel = g.botLevel;
  if (g.gravityStyle === 'new') out.gravityStyle = 'new';
  if (g.switching === 'any' || g.switching === 'off') out.switching = g.switching;
  const rules = cleanRules(g.rules);
  if (Object.keys(rules).length) out.rules = rules;
  return Object.keys(out).length ? out : undefined;
}

/* the settings a map's game gives a room, every one filled in (the defaults where the map says nothing): moving to
   a map with a game starts from a clean custom game plus the map's picks */
export function mapGameSettings(game: MapGame | undefined, def?: { mode?: string } | null): Required<Omit<MapGame, 'rules'>> & { rules: Rules } {
  const g = cleanMapGame(game, def) ?? {};
  return { ...GAME_DEFAULTS, ...winFor(def), ...g, rules: g.rules ?? {} };
}

/* how many settings the map changes (the editor's "3 changed") */
export const mapGameCount = (game: MapGame | undefined, def?: { mode?: string } | null) => {
  const g = cleanMapGame(game, def);
  if (!g) return 0;
  return Object.keys(g).filter((k) => k !== 'rules').length + Object.keys(g.rules ?? {}).length;
};
