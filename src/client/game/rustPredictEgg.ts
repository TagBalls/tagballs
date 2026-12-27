/* Eggball and Frisbee on the Rust predictor (game/rustPredict.ts, server-rs predict_egg.rs; room-wasm-9e). The page's
   world has no egg: the egg flies in a world of its own (game/eggPredict.ts), so the predictor's room makes no egg and
   no spike posts either, and its balls' world stays the page's. The egg's rules in the input are the page's: each step,
   each ball's answers from shared/eggball.ts as client.ts stepAll's loop asks them (eggFrozen of the game state,
   eggPinned and eggSpeedScale of the egg state your ball moves by, your throw in it: eggMove) go to the predictor with
   its keys, where the room's own hooks take them (egg.rs egg_frozen and egg_pinned; the top speed's share as a mode's,
   RsPred.scale). */
import type { MapDef } from '../../shared/map';
import { eggFrozen, eggPinned, eggSpeedScale, type EggState } from '../../shared/simData/eggball';
import type { RsPred } from './rustPredict';

/* pred_keys' bits (predict_egg.rs): the ball is Frisbee's holder, held still; nobody steers this tick */
const PRED_EGG_PIN = 128;
const PRED_EGG_FROZEN = 1 << 16;

/* client.ts rpGate's mode check: Eggball, Frisbee and Rally (Hockey is a mini-game: rustPredictModes.ts MINIS) */
export const rpEggOk = (def: MapDef) => def.mode === 'egg' || def.mode === 'disc' || def.mode === 'rally';
/* a mode's big ball the Rust predictor makes as the page does (client.ts ensureBall): Rally's, Hockey's puck */
/* (tsoff-6d: and Boostball's, its height the page's own: game/rustPredictBb.ts; the game predicts on Rust only with
   the kind 'mini:boostball' on, shared/rustSimLive.ts RP_KINDS) */
export const rpBigOk = (def: MapDef | null | undefined) => def?.mode === 'rally' || (def?.mode === 'mini' && (def.mini === 'hockey' || def.mini === 'boostball'));

/* a ball's egg answers for the step on tick `tick` (`state`: the game state's egg, `egg`: the one your ball moves by,
   client.ts eggMove), as pred_keys' bits; its top speed's share sent to the predictor in place of the mode's, as
   stepAll's `egg ? eggSpeedScale : modeC.speedScale` */
export function rpEggBits(state: EggState | undefined, egg: EggState | undefined, rp: RsPred | null, id: number, tick: number): number {
  if (!egg) return 0;
  /* (rp null: the bits alone, nothing sent; the late module's log that asked so went with the TypeScript predictor,
     pred-out) */
  rp?.scale(id, eggSpeedScale(egg, id, tick));
  return (eggPinned(egg, id) ? PRED_EGG_PIN : 0) | (eggFrozen(state, tick) ? PRED_EGG_FROZEN : 0);
}
