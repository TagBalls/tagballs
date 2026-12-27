import type { Queue } from './maps';
import type { RoomSettings } from './protocol';
import { cleanRules, hasCustomRules } from './rules';

export const MAP_QUEUE_MAX = 50;

/* the modes a custom game plays (the lobby's Mode menu) */
export const QUEUE_MODES: ReadonlySet<string> = new Set(['ctf', 'nf', 'rally', 'egg', 'gravity']);

/* per-map custom game settings (a roster entry's) */
export type MapQueueSettings = Partial<Pick<RoomSettings, 'timeLimitMin' | 'capLimit' | 'mercy' | 'teamSize' | 'bots' | 'botLevel' | 'flagReset' | 'gravityStyle' | 'rules'>>;

/* an entry's settings as the group keeps them and the room takes them (the room checks them again as host settings);
   undefined when there's nothing in it */
export function cleanQueueSettings(input: unknown, maxTeam = 12): MapQueueSettings | undefined {
  if (!input || typeof input !== 'object') return undefined;
  const s = input as Record<string, unknown>;
  const out: MapQueueSettings = {};
  const num = (v: unknown, lo: number, hi: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : undefined);
  const t = num(s.timeLimitMin, 1, 30), c = num(s.capLimit, 0, 20), m = num(s.mercy, 0, 10), z = num(s.teamSize, 1, maxTeam), f = num(s.flagReset, 0, 15);
  if (t !== undefined) out.timeLimitMin = t;
  if (c !== undefined) out.capLimit = c;
  if (m !== undefined) out.mercy = m;
  if (z !== undefined) out.teamSize = z;
  if (f !== undefined) out.flagReset = f;
  if (typeof s.bots === 'boolean') out.bots = s.bots;
  if (s.botLevel === 'rookie' || s.botLevel === 'regular' || s.botLevel === 'elite' || s.botLevel === 'expert') out.botLevel = s.botLevel;
  if (s.gravityStyle === 'new' || s.gravityStyle === 'classic') out.gravityStyle = s.gravityStyle;
  if (s.rules !== undefined) out.rules = cleanRules(s.rules);
  return Object.keys(out).length ? out : undefined;
}

/* "5 min · 3 caps · Classic gravity": a roster entry's settings in a few words */
export function queueSettingsText(s: MapQueueSettings | undefined): string {
  if (!s) return '';
  const out: string[] = [];
  if (s.timeLimitMin !== undefined) out.push(`${s.timeLimitMin} min`);
  if (s.capLimit !== undefined) out.push(s.capLimit ? `${s.capLimit} caps` : 'no cap limit');
  if (s.teamSize !== undefined) out.push(`${s.teamSize} v ${s.teamSize}`);
  if (s.gravityStyle) out.push(s.gravityStyle === 'new' ? 'new gravity' : 'classic gravity');
  if (hasCustomRules(s.rules)) out.push('changed rules');
  return out.join(' · ');
}

interface MapQueueEntry {
  mapId: string;
  settings?: MapQueueSettings;
}

/* an entry as kept and shown: the map's name and mode from when it was added */
export interface MapQueueItem extends MapQueueEntry {
  name: string;
  mode?: Queue;
  author?: string;
}

export interface MapQueue {
  maps: MapQueueItem[];
  loop: boolean;
}

/* as everyone sees it; while the group's game runs: `at` the entry playing now, `next` the one after (-1: none) */
export interface MapQueueView extends MapQueue {
  at?: number;
  next?: number;
}

export const isQueueMapId = (x: unknown): x is string => typeof x === 'string' && /^[a-z0-9_-]{1,40}$/i.test(x) && !x.startsWith('test-');

