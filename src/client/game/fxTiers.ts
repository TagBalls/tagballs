import type { Quality } from './render';

type FxTier = 'always' | 'notLow' | 'high';
interface FxEntry { tier: FxTier; info: boolean; cost: number; unit: string; fun: number; note: string }

const FX = {
  /* draw layers (render.ts phase marks): the frame's own work */
  tiles: { tier: 'always', info: true, cost: 0.26, unit: 'frame', fun: 3, note: 'the map layer; on a big map the pieces built as the view moves (LITE_TILES)' },
  tilelayer: { tier: 'always', info: true, cost: 0.09, unit: 'frame', fun: 3, note: 'the whole map picture under its sharp pieces (skipped under built pieces on Medium and Low)' },
  chunks: { tier: 'always', info: true, cost: 0, unit: 'frame', fun: 3, note: 'the sharp pieces of a big map; up to 4 built a frame on High, 1 on Medium and Low; not used on Low at 1366 x 768 (the picture is sharp enough)' },
  backdrop: { tier: 'always', info: false, cost: 0.68, unit: 'frame', fun: 1, note: 'one cached picture since lowend; Auto step plain backdrop' },
  parallax: { tier: 'high', info: false, cost: 0.32, unit: 'frame', fun: 1, note: 'the backdrop moving with the camera (specks, scenery, a backdrop picture) and Fair view\'s bands following it in the same frame (bands.ts frame: one style change on the bands\' element, no layer of its own); only on the bands\' moving kind (High or Auto at its top step, with a GPU) and without Reduce motion, else box and bands stand still; 0.32 ms a frame of script for the bands at 2560 x 1080 (parallax-bands-e2e, headless at High with a GPU named, software raster, load 23: indicative), the repaint of the bands not measured; not on Low or the slow stand-in' },
  features: { tier: 'always', info: true, cost: 0.65, unit: 'frame', fun: 3, note: 'boosts, bombs, gates, flags on the map' },
  pieces: { tier: 'always', info: true, cost: 0.18, unit: 'frame', fun: 3, note: 'moving pieces and contraptions (CT_CULL)' },
  place: { tier: 'always', info: false, cost: 0, unit: 'frame', fun: 1, note: 'a map\'s place (room and decor), drawn whole each frame, not culled; one still picture on Low (LITE_PLACE); no built-in map in the bench has one, so not measured' },
  pit: { tier: 'always', info: true, cost: 0.02, unit: 'frame', fun: 2, note: 'ball pit (PIT_CACHE)' },
  splats: { tier: 'always', info: false, cost: 0.02, unit: 'frame', fun: 2, note: 'pop marks on the floor; simple splats on Low' },
  balls: { tier: 'always', info: true, cost: 0.74, unit: 'frame', fun: 3, note: 'ball bodies, team colors, flags carried, powerups' },
  trails: { tier: 'always', info: false, cost: 0.04, unit: 'ball', fun: 2, note: 'busy 0.3 for 8 balls; one stroke a ball; past the budget a far ball\'s trail is the plain streak' },
  particles: { tier: 'always', info: false, cost: 0.03, unit: 'frame', fun: 2, note: 'bursts, celebrations, pops; capped at the trimmed count on Medium and Low' },
  over: { tier: 'always', info: true, cost: 0.03, unit: 'frame', fun: 3, note: 'over-ball marks (shields, timers)' },
  labels: { tier: 'always', info: true, cost: 0.25, unit: 'frame', fun: 3, note: 'names (cached pictures) and titles; titles past the budget dropped' },
  flairs: { tier: 'always', info: false, cost: 0.06, unit: 'frame', fun: 2, note: 'flairs beside names; still flairs on Auto' },
  voice: { tier: 'always', info: true, cost: 0, unit: 'talker', fun: 3, note: 'the voice ring and mic badge round a talker\'s ball; solid, no blur or pulse on Low and Fewer effects; one stroke a talker, not measured' },
  eggAim: { tier: 'always', info: true, cost: 0.01, unit: 'frame', fun: 3, note: 'Eggball aim: who the pass reaches, a teammate\'s lead (eggUiArt.ts); Low one stroke each' },
  arrows: { tier: 'always', info: true, cost: 0.02, unit: 'frame', fun: 3, note: 'off-screen flag and teammate arrows' },
  minimap: { tier: 'always', info: true, cost: 0.05, unit: 'frame', fun: 3, note: 'the 2D minimap' },
  infectHold: { tier: 'always', info: true, cost: 0, unit: 'ring', fun: 3, note: 'Infection hold to turn (modes/infect.ts): the ring filling round a survivor a zombie is on; one plain arc stroke on Low or Fewer effects, drawn only while they overlap; a track and the arc on Medium and High; one stroke a pair, not measured' },
  /* effects read with fxOn */
  dash: { tier: 'always', info: false, cost: 0.02, unit: 'ball', fun: 3, note: 'a Dash (dashFx.ts): two plain afterimages in one fill on Low; smear, start ring, dust and stretch on Medium and High; afterimages only with Reduce motion or Fewer effects; only while a ball dashes (220 ms)' },
  squash: { tier: 'notLow', info: false, cost: 0, unit: 'ball', fun: 2, note: 'Stomp (server-rs stomp.rs): a ball landed on squashed flat from its bottom for 320 ms, one scale in the ball\'s own transform; none on Low or with Reduce motion; a few at once at most, not measured' },
  floor: { tier: 'high', info: false, cost: 0.4, unit: 'frame', fun: 1, note: 'floor light-up under rolling balls; High only, so not measured on Low' },
  pets: { tier: 'always', info: false, cost: 0.08, unit: 'pet', fun: 2, note: 'procedural each frame (render-perf: 0.6 ms for 8 pets at 4x, 2x screen); past the budget a far ball\'s pet is not drawn' },
  decor: { tier: 'notLow', info: false, cost: 0, unit: 'frame', fun: 1, note: 'map props baked into the map picture: Auto on gravity maps, and with Full decoration (COZY-DECOR) the cozy layer on every map (ground detail, set pieces, grounds round top-down maps, horizon layers); the picture\'s one-off pass grew 3 to 11 ms at CPU 6x on the six bench maps; none on Low or Auto\'s detail step (the module is not even loaded), so Low\'s picture is unchanged' },
  decorLive: { tier: 'notLow', info: false, cost: 0.02, unit: 'frame', fun: 1, note: 'the moving props (a lamp dimming now and then, chimney smoke, vine tips, a lantern, birds; with Full decoration a fire\'s flicker and up to 28 drifting leaves, snow or petals, fireflies on dark packs, swaying grass, High only): up to 24 props on High, 8 on Medium, none on Low, Reduce motion or Fewer effects; 0.08 ms a frame at most at CPU 6x (decor-cost)' },
  /* map hints (shared/mapHints.ts, hintArt.ts): a maker's arrows, marks and guide lines; the still ones are part of the
     map's cached picture on every setting (no cost a frame), Settings > Map hints hides them */
  hints: { tier: 'always', info: false, cost: 0, unit: 'frame', fun: 2, note: 'baked into the map picture and its pieces on every setting, so nothing a frame (map-hints-e2e: 0 drawn a frame on Low); the picture\'s one-off pass with every cap full (60 arrows, 40 marks, 20 lines of 40 points) 0.35 ms, 2.1 ms at CPU 6x (headless, load 21: indicative)' },
  hintBob: { tier: 'notLow', info: false, cost: 0.18, unit: 'frame', fun: 1, note: 'pieces a maker set to bob, drawn each frame on Medium and High, those in view, at most 16 a map (HINT_BOB_MAX): 0.011 ms a piece at CPU 6x (headless, load 21: indicative); none on Low, Reduce motion, Fewer effects or Fast mode' },
  /* Builder run (game/minis/builder.ts): drawn only in that mode, each piece a fill (and on Medium and High its edge and
     grain), nothing at all a frame while no piece stands; not measured on the slow stand-in yet (cost from the draw calls:
     one fill a piece, at most 12) */
  'build.pieces': { tier: 'always', info: true, cost: 0.01, unit: 'frame', fun: 3, note: 'pieces as flat fills, the Bolt icon (a filled square, 6 px on Low) at each pin, the exit and the prizes, the prize mark over a runner holding one; nothing while no piece stands' },
  'build.outline': { tier: 'always', info: true, cost: 0.01, unit: 'frame', fun: 3, note: 'the cast outline everyone sees filling over the cast time, the Builder\'s reach circle and the outline under the pointer (red where the room would refuse); dashed lines, one stroke each' },
  'build.detail': { tier: 'notLow', info: false, cost: 0.01, unit: 'frame', fun: 1, note: 'a piece\'s edge and grain (crate braces), the prize\'s glow; off on Low (flat fills)' },
  'hud.build': { tier: 'always', info: true, cost: 0, unit: 'frame', fun: 3, note: 'the build bar (pieces, Bolt, casts left, the one-line reason) and the run results card; plain DOM, redrawn on a change only' },
  /* HUD over the canvas (CSS: game.css body.fx-off / body.blur-off); measured with the canvas still (client-ab --freeze) and
     moving, compositor thread ms a second (software, 1x CPU, Low, busy): base 264 to 271, every page effect off 202 to 209,
     canvas alone 198 to 208; still canvas: 33 against 7. So blur and the rest together about 1 ms of compositing a frame */
  'hud.blur': { tier: 'notLow', info: false, cost: 0.5, unit: 'frame', fun: 1, note: 'backdrop blur behind HUD panels, recomposited every frame in software; off at every setting where the canvas is drawn in software (SOFT_NO_BLUR)' },
  'hud.voiceRing': { tier: 'always', info: true, cost: 0, unit: 'talker', fun: 3, note: 'the talker\'s ring in the HUD\'s voice list and the top bar (voiceNav.css, voice.css): kept solid under body.fx-off; repainted only when talking starts or stops' },
  'hud.fx': { tier: 'notLow', info: false, cost: 0.5, unit: 'frame', fun: 1, note: 'shadows, text shadows, CSS animations and transitions over the canvas' },
} satisfies Record<string, FxEntry>;
type FxKey = keyof typeof FX;

/* (bench) one entry turned off and on within one page: window.__TB_FX_AB = '<key>' before load, then
   client-ab --flip /game/fxTiers.ts:FX_AB */
const FX_AB = { on: true };
const abKey = (globalThis as { __TB_FX_AB?: string }).__TB_FX_AB ?? '';

/* the entry's tier at this setting (Auto plays at High with its own steps; render.ts passes its quality) */
export function fxOn(key: FxKey, q: Quality): boolean {
  if (abKey === key && !FX_AB.on) return false;
  const t = FX[key].tier;
  return t === 'always' || (t === 'notLow' ? q !== 'low' : q === 'high');
}

/* Switches for the slow-pc changes (each off: as before; High never reaches them). A bench sets
   window.__TB_SLOWPC = { LITE_TILES: false, ... } before the page loads to compare pages (client-ab --ab) */
const SW = (globalThis as { __TB_SLOWPC?: Record<string, boolean> }).__TB_SLOWPC ?? {};
/* LITE_TILES: on Medium and Low a big map's sharp pieces are built one a frame (High: 4), and the whole map's low-res
   picture is drawn only where a piece isn't built yet, instead of under all of them */
export const LITE_TILES = { on: SW.LITE_TILES ?? true };
/* LOW_PAGEFX: Low and Fast mode turn the page's effects over the canvas off (body.fx-off) and Medium the backdrop blur
   (body.blur-off), as Auto's steps do; on a canvas drawn in software they cost the compositor a quarter of its time */
export const LOW_PAGEFX = { on: SW.LOW_PAGEFX ?? true };
export const LOW_BUDGET = { on: SW.LOW_BUDGET ?? true };
/* LITE_BACKDROP: Low draws the plain backdrop (Auto's step); LITE_PLACE: on Low a map's place is one still picture */
export const LITE_BACKDROP = { on: SW.LITE_BACKDROP ?? true };
export const LITE_PLACE = { on: SW.LITE_PLACE ?? true };
/* ART_BAKE (slow-frames): on Medium and Low a map's still floor art (mapArt.ts bakesWithMap) is drawn into the map's own
   picture and its pieces once, instead of as a second whole-view picture each frame (deep-well at 6x CPU in software:
   10 ms a frame). LOW_INT_SCALE: Low draws at a whole number of pixels a tile (at most 3% closer), so the map's picture
   is copied at 1:1 instead of resampled (another 4 to 5 ms) */
export const ART_BAKE = { on: SW.ART_BAKE ?? true };
export const LOW_INT_SCALE = { on: SW.LOW_INT_SCALE ?? true };
export const GRAV_DECOR = { on: SW.GRAV_DECOR ?? true };
const BUDGET_LIMITS: Record<Quality, { full: number; trails: number; titles: number }> = {
  high: { full: 24, trails: 32, titles: 48 },
  medium: { full: 6, trails: 8, titles: 12 },
  low: { full: 3, trails: 4, titles: 6 },
};
export function budgetLimits(q: Quality) {
  return BUDGET_LIMITS[LOW_BUDGET.on ? q : 'high'];
}
