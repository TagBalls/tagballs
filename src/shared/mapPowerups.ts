import { POWERUPS, type PowerupKind } from './constants';
import { powerupsFor } from './rules';

/* the default pool: the game's default (a custom game with no rules changed; read when called, rules.ts imports this) */
const defaultMapPowerups = (gravity: boolean): PowerupKind[] => powerupsFor({}, gravity);

/* Unclaimed powerups change (MapDef.puReroll, room.ts rerollOrbs): off unless the map turns it on, saved only when on */
export const cleanPuReroll = (v: unknown): true | undefined => (v === true ? true : undefined);

/* the pool as saved: known kinds, in POWERUPS order, no repeats; nothing (the default) when it is the default or empty */
export function cleanMapPowerups(v: unknown, gravity?: boolean): PowerupKind[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const set = new Set(v.filter((k): k is PowerupKind => (POWERUPS as readonly unknown[]).includes(k)));
  const out = POWERUPS.filter((k) => set.has(k));
  if (!out.length) return undefined;
  if (gravity !== undefined && out.join() === defaultMapPowerups(gravity).join()) return undefined;
  return out;
}

/* the map's pool for a game: its own, or the default */
export const mapPowerupPool = (def: { powerups?: readonly string[]; gravity?: number } | null | undefined): PowerupKind[] =>
  cleanMapPowerups(def?.powerups) ?? defaultMapPowerups(!!def?.gravity);

/* what's wrong with a saved pool ('' when fine); hasOrbs: the map has powerup orbs */
export function mapPowerupsProblem(v: unknown, hasOrbs: boolean): string {
  if (v === undefined) return '';
  if (!Array.isArray(v) || v.length > POWERUPS.length || v.some((k) => !(POWERUPS as readonly unknown[]).includes(k))) return 'Map powerups must be a list of powerups.';
  if (!v.length && hasOrbs) return 'Pick at least one powerup for the map’s powerup orbs.';
  return '';
}
