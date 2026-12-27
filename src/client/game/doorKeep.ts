/* A world door's id kept for the join it leads to (game/worldDoors.ts keepDoor writes it, game/joinUrl.ts reads it).
   Only the read, small and light on imports: joinUrl.ts is in the first chunk every page loads. */
import { DOOR_KEEP_MS } from '../../shared/world';

export function doorFor(code: string): string | null {
  try {
    const k = JSON.parse(sessionStorage.getItem(`door:${code}`) ?? 'null') as { door?: string; at?: number } | null;
    return k?.door && Date.now() - (k.at ?? 0) < DOOR_KEEP_MS ? k.door : null;
  } catch {
    return null;
  }
}
