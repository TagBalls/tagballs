/* A public local game's end vote on the Rust room (game/localCore.ts, scripts/lib/rsLocalGame.ts): what the
   TypeScript room GameHost makes for it draws from, as data for the module's base (server-rs base.rs game, `vote`).
   That room is on the 'any' line (host.ts makeRoom), a home-mode line (shared/maps MIX_LINES), so its vote is
   drawMixedOptions': home maps from its rotation (the map picked) and its home mode's built-in rotations (homeModeOf
   the first map: capture the flag's both kinds, Eggball's or Boostball's), one alternate card, and now and then a For
   fun pick (shared/funVote.ts pickFunOption, bots counted as players). A private game has no map vote: none. */
import type { MapDef } from '../../shared/map';
import { BUILTIN_BY_ID, homeModeOf, lineKeys, rotationFor } from '../../shared/maps';
import type { Queue } from '../../shared/maps/queues';
import { funMaps } from '../../shared/funVote';
import { MAP_PU_ON } from '../../shared/mapPuLive';
import { miniOf } from '../../shared/minis';
import type { RsLocalVote } from '../../server/rsRoom';

export function localVote(map: MapDef): RsLocalVote {
  /* (room.ts drawMixedOptions: home is the first map's home mode when it is one of these, else capture the flag's) */
  const h = homeModeOf(map);
  const home = h === 'egg' || h === 'boost' ? h : 'ctf';
  const rotations = lineKeys(home as Queue).map((k) => [k, rotationFor(k)] as [string, string[]]);
  const alt = home === 'egg' || home === 'boost' ? [...new Set([...rotationFor('ctf'), ...rotationFor('nf')])] : rotationFor('egg');
  const [minis, modes] = funMaps();
  /* (a mini-game's most a side, from its players line "2 to 4 v 4", as pickFunOption's fits reads it) */
  const most = (id: string) => Number(/to (\d+) v \d+/.exec((miniOf(BUILTIN_BY_ID[id]) as { players?: string } | undefined)?.players ?? '')?.[1]) || null;
  const ids = new Set([...rotations.flatMap((r) => r[1]), ...alt, ...minis, ...modes]);
  ids.delete(map.id);
  return {
    home,
    rotations,
    alt,
    fun: MAP_PU_ON ? { minis: minis.map((id) => [id, most(id)]), modes: modes.map((id) => [id, BUILTIN_BY_ID[id].mode as string]) } : null,
    maps: Object.fromEntries([...ids].filter((id) => BUILTIN_BY_ID[id]).map((id) => [id, BUILTIN_BY_ID[id]])),
  };
}
