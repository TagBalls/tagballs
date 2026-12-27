import { DT } from '../constants';
import { Settings } from './geom';

/* b2/world.ts B3Options, field for field (what each means is said there) */
export interface WorldOptions {
  dt: number;
  substeps: number;
  hertz: number;
  dampingRatio: number;
  wallDampingRatio: number;
  pushMax: number;
  restitutionThreshold: number;
  maxSpeed: number;
  speculative: boolean;
  planckIntegration: boolean;
  touchEnd: number;
  warmStarting: boolean;
  stateOrder: boolean;
  wireAngles: boolean;
  continuous: boolean;
}

/* b2/world.ts defaultB3Options(dt) */
function defaultWorldOptions(dt: number): WorldOptions {
  return {
    dt,
    substeps: 4,
    hertz: 60,
    dampingRatio: 40,
    wallDampingRatio: 1,
    pushMax: 3 * Settings.lengthUnitsPerMeter,
    restitutionThreshold: Settings.velocityThreshold * Settings.lengthUnitsPerMeter,
    maxSpeed: (Settings.maxTranslation * Settings.lengthUnitsPerMeter) / dt,
    speculative: false,
    planckIntegration: true,
    touchEnd: Settings.linearSlop * Settings.lengthUnitsPerMeter,
    warmStarting: true,
    stateOrder: true,
    wireAngles: true,
    continuous: false,
  };
}

/* the options of a world physics.ts createWorld makes in the game (physicsEngine.ts newB3World: the game's DT, no
   benchmark options), as B3World keeps them in `opt` */
export const gameWorldOptions = (): WorldOptions => ({ ...defaultWorldOptions(DT), dt: DT });
