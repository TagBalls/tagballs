/* The new modes' built-in maps (shared/modes.ts), one file per mode. Original layouts. */
import type { MapDef } from '../map';
import { RACE_MAPS } from './race';
import { HANG_MAPS } from './hangout';
import { INFECT_MAPS } from './infect';
import { TRAILS_MAPS } from './trails';
import { DISC_MAPS } from './frisbee';
import { lazyList } from './lazy';

export const MODE_MAPS: MapDef[] = lazyList(() => [...RACE_MAPS, ...HANG_MAPS, ...INFECT_MAPS, ...TRAILS_MAPS, ...DISC_MAPS]);
