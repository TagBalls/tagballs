/* the key that opens and closes Live edit (editor/liveEdit.tsx, loaded when it first opens; free in every default
   binding but the Hangout places key's, which acts only in a Hangout) */
export const LIVE_KEY = 'KeyL';

const ELSEWHERE = new Set(['places']);

/* true when a game key of yours has this code (then the editor leaves the key to the game) */
export const gameHasKey = (keys: Record<string, string[] | undefined>, code: string) =>
  Object.entries(keys).some(([a, list]) => !ELSEWHERE.has(a) && !!list?.includes(code));
