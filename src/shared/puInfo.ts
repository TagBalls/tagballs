/* A powerup's name and line by kind, safe for a kind this page does not know (a newer server's, or a map made for one,
   before this page loads the new build): "Powerup" with no line, a white orb with a plain ring for its icon, never a
   throw. Every lookup by a name that came from a room, a snapshot or a map goes through here; scripts/pu-unknown-test.ts
   feeds an unknown kind through each one and checks that the game's files read POWERUP_INFO only here. On its own (not
   in constants.ts) so the entry every page loads stays as it was. */
import { POWERUP_INFO, POWERUPS, type PowerupKind } from './constants';

const PU_UNKNOWN: Readonly<{ name: string; desc: string }> = { name: 'Powerup', desc: '' };
/* the code (1 + POWERUPS index) an unknown kind draws with: past the known ones, as a newer server's orb arrives */
const PU_CODE_UNKNOWN = POWERUPS.length + 1;

export const isPuKind = (k: unknown): k is PowerupKind => typeof k === 'string' && Object.prototype.hasOwnProperty.call(POWERUP_INFO, k);
export const puInfo = (k: unknown): Readonly<{ name: string; desc: string }> => (isPuKind(k) ? POWERUP_INFO[k] : PU_UNKNOWN);
export const puName = (k: unknown) => puInfo(k).name;
/* 1 + POWERUPS index; PU_CODE_UNKNOWN for a kind this page does not know */
export const puCode = (k: unknown) => (isPuKind(k) ? 1 + POWERUPS.indexOf(k) : PU_CODE_UNKNOWN);
/* the kind of a code (1 + POWERUPS index), undefined past the known ones */
export const puKindAt = (code: number): PowerupKind | undefined => (Number.isInteger(code) && code >= 1 && code <= POWERUPS.length ? POWERUPS[code - 1] : undefined);
