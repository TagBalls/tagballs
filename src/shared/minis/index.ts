/* Every mini-game (shared/minis/types.ts), from the group files. A group file lists its games and their maps. */
import { MODE_LABEL, type MapDef } from '../map';
import type { MiniDef } from './types';
import { CORE_MINIS, CORE_MAPS } from './core';
import { A_MINIS, A_MAPS } from './groupA';
import { B_MINIS, B_MAPS } from './groupB';
import { C_MINIS, C_MAPS } from './groupC';
import { D_MINIS, D_MAPS } from './groupD';
import { F_MINIS, F_MAPS } from './groupF';
import { E_MINIS, E_MAPS } from './groupE';
import { G_MINIS, G_MAPS } from './groupG';
import { H_MINIS, H_MAPS } from './groupH';
import { I_MINIS, I_MAPS } from './groupI';
import { K_MINIS, K_MAPS } from './groupK';
import { L_MINIS, L_MAPS } from './groupL';
import { M_MINIS, M_MAPS } from './groupM';
import { N_MINIS, N_MAPS } from './groupN';
import { DG_MINIS, DG_MAPS } from '../simData/minis/dungeon';
import { isRemovedBuiltin } from '../removedMaps';
import { MINI_SIZES } from './sizes';
import { lazyList } from '../maps/lazy';

export type { MiniDef } from './types';
export const MINIS: MiniDef[] = [...CORE_MINIS, ...A_MINIS, ...B_MINIS, ...C_MINIS, ...D_MINIS, ...E_MINIS, ...F_MINIS, ...G_MINIS, ...H_MINIS, ...I_MINIS, ...K_MINIS, ...L_MINIS, ...M_MINIS, ...N_MINIS, ...DG_MINIS];
export const MINI_BY_ID: Record<string, MiniDef> = Object.fromEntries(MINIS.map((m) => [m.id, m]));
export const MINI_MAPS: MapDef[] = lazyList(() => [...CORE_MAPS, ...A_MAPS, ...B_MAPS, ...C_MAPS, ...D_MAPS, ...E_MAPS, ...F_MAPS, ...G_MAPS, ...H_MAPS, ...I_MAPS, ...K_MAPS, ...L_MAPS, ...M_MAPS, ...N_MAPS, ...DG_MAPS]);
/* the game a map plays (a mini-game map), or undefined */
export const miniOf = (def: Pick<MapDef, 'mode' | 'mini'> | null | undefined) => (def?.mode === 'mini' && def.mini ? MINI_BY_ID[def.mini] : undefined);
/* a random one of these games (the mini-games list's Random card, ui/modeGrid.tsx) */
export const randomMini = (games: Pick<MiniDef, 'id'>[], r = Math.random()) => games[Math.min(games.length - 1, Math.floor(r * games.length))].id;
const MINI_SIZE = 4;
const miniSize = (m: MiniDef) => Math.max(2, MINI_SIZES[m.id]?.size ?? MINI_SIZE);
/* may bots fill its empty seats (in a group's own game; public games keep their own rule) */
export const miniBotsFill = (m: MiniDef) => MINI_SIZES[m.id]?.bots ?? true;
export const miniTeamSize = (m: MiniDef) => Math.ceil(miniSize(m) / 2);
/* the finished games (a game marked hidden is left out everywhere players pick or see games) */
export const MINI_SHOWN: MiniDef[] = MINIS.filter((m) => !m.hidden && !m.exp);
/* the main lists' games, and the Experimental shelf's (MiniDef.experimental) */
export const MINI_MAIN: MiniDef[] = MINI_SHOWN.filter((m) => !m.experimental);
export const MINI_BETA: ReadonlySet<string> = new Set(['potato', 'gold', 'hoops', 'volley', 'sandvolley', 'watervolley', 'arrows', 'deatharrows', 'knockout', 'heavyweights']);
export const MINI_EXPERIMENTAL: MiniDef[] = MINI_SHOWN.filter((m) => m.experimental);
/* Party mode's pool (and the For fun vote's): every finished, non-experimental game whose map is there (and wasn't
   removed by an admin, shared/removedMaps.ts) */
export const partyPool = () => MINI_MAIN.filter((m) => !m.noParty && !isRemovedBuiltin(m.map) && MINI_MAPS.some((d) => d.id === m.map));

/* a map's mode as players read it: "Mini-game · Spleef" for a mini-game map, else the mode's name */
export function modeNameOf(def: Pick<MapDef, 'mode' | 'mini' | 'gravity'>, gravityLabel = false): string {
  const m = miniOf(def);
  if (m) return `Mini-game · ${m.name}`;
  if (def.mode === 'mini') return 'Mini-game';
  if (gravityLabel && def.gravity) return 'Gravity';
  return MODE_LABEL[def.mode] ?? 'Capture the flag';
}
