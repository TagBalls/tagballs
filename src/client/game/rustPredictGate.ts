/* The page's gate for the Rust predictor (client.ts rpGate; tsoff-6): what the page plays that the Rust predictor doesn't
   yet, from the map and the rules alone, as one pure function, so the inventory (scripts/rs-pred-inventory.ts) asks the
   very gate the page asks. predict.rs unfit says the rest from the room it makes. */
import type { MapDef } from '../../shared/map';
import { GRAVITY_POWERUPS } from '../../shared/constants';
import { powerupsFor, type Rules } from '../../shared/rules';
import { rpModeOk } from './rustPredictModes';
import { rpEggOk } from './rustPredictEgg';
import { rpKindsNow } from '../../shared/rustSimLive';

/* the powerups the Rust predictor plays (RUST_PREDICT): every one; a gravity map's own only on a gravity map.
   Juke Juice's grip; the bombs, Shock and Slow-mo by the stun, slow and freeze the page sets; Dash, Blink, Oil, Grapple,
   Brakes and Heavy by the ball's power both ways (game/rustPredict.ts); Mine and Sitter by the world's mines and blocks;
   the sizes, Feather, Bouncy, Magnet and Repel by the power the page sends; Swap and Mine's drop are the room's alone */
const RP_POWERUPS: ReadonlySet<string> = new Set(['grip', 'blast', 'hunter', 'freeze', 'invis', 'shrink', 'grow', 'light', 'dash', 'magnet', 'repel', 'bouncy', 'brake', 'oil', 'mine', 'blink', 'swap', 'grapple', 'shock', 'sitter', 'slowmo', 'heavy', 'rocket', 'spin']);

/* why the page doesn't open the Rust predictor for this game and follows the server ('': the predictor's own gate is
   asked next). `gravity`: the map as the page parsed it (GameMap.gravity); `custom`: a private room; `customOn`:
   RUST_PREDICT_CUSTOM; `rules`: the host's rules (a private room's only); `kinds`: the kinds switched on past the lists
   (RP_KINDS) */
export function rpGateWhy(def: MapDef, gravity: boolean, custom: boolean, customOn: boolean, rules: Rules | undefined, kinds: readonly string[] = rpKindsNow()): string {
  if (!rpModeOk(def, kinds) && !rpEggOk(def)) return 'mode';
  /* (a custom game only with its own switch on too) */
  if (custom && !customOn) return 'custom game';
  const pu = powerupsFor(custom ? rules : undefined, gravity, def.powerups);
  /* (a gravity map's own powerups are the room's input's: game/rustPredictGrav.ts) */
  const bad = pu.find((k) => !RP_POWERUPS.has(k) && !(gravity && GRAVITY_POWERUPS.includes(k)));
  if (bad) return `powerup ${bad}`;
  return '';
}
