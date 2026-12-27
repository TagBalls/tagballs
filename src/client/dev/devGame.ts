/* The dev server's test game (dev/LocalGame.tsx): its address on the dev server only. In a production build Vite folds
   import.meta.env.DEV to false, so this is null and neither the address nor the page is in the bundle
   (scripts/dev-game-absent-test.mjs checks a build). */
/* (?.: Node tests import modules that use it, with no import.meta.env) */
const DEV_GAME: string | null = import.meta.env?.DEV ? '/dev/local-game' : null;
export const isDevGame = (p: string) => DEV_GAME !== null && p === DEV_GAME;
