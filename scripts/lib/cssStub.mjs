/* Node tests that run the game client (GameClient, LocalGame) on a mini-game: the mini-games' browser code
   (game/minis/all.ts, loaded late by game/minisLoad.ts) imports stylesheets, which Node can't load, so loadMinis
   failed and the client predicted with no mini-game part at all. This makes a stylesheet import an empty module in
   this process. Import it first: `import './lib/cssStub.mjs';` */
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`
export async function load(url, context, next) {
  if (/\\.css(\\?.*)?$/.test(url)) return { format: 'module', source: 'export default {};', shortCircuit: true };
  return next(url, context);
}`));
