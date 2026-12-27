import { CLIPS_MAX, CLIPS_MAX_PLUS } from './clips';
import { NOM } from './mapNom';
import { SHARES_MAX, SHARES_MAX_PLUS } from './replayShares';

type PlusLimit = 'loadouts' | 'drafts' | 'noms' | 'clips' | 'shares';
/* [free, Plus] */
export const PLUS_LIMITS: Record<PlusLimit, readonly [free: number, plus: number]> = {
  loadouts: [10, 20],
  drafts: [60, 200],
  noms: [NOM.slots, NOM.plusSlots],
  clips: [CLIPS_MAX, CLIPS_MAX_PLUS],
  shares: [SHARES_MAX, SHARES_MAX_PLUS],
};
export const limitOf = (k: PlusLimit, plus: boolean) => PLUS_LIMITS[k][plus ? 1 : 0];

