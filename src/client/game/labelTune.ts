/* Every number in the labels over balls (render.ts drawLabel, paintLabel, drawTitleTag, labelReach, bubbleScale), in
   one place so the dev tuning page (/dev/labels, pages/DevLabels.tsx, development only) can move them live. Units are
   CSS px at Name size 1x; the game multiplies them by the Name size scale (settings labelScaleOf) and the screen's
   pixel ratio. The defaults are what ships. In development only, the page's edits are kept in this browser
   (localStorage) so a dev game open in another tab follows them; production builds never read them. */
interface LabelTune {
  /* name */
  nameFont: number;
  /* beside the ball (Settings: names beside, the default): flair over the ball's top, name to its upper right */
  flairSide: number;
  /* the flair's middle, right of the ball's middle */
  flairDx: number;
  /* the flair's bottom, over the ball's top */
  flairDy: number;
  /* the name's start, right of the flair's right edge */
  nameDx: number;
  /* the name's baseline, down from level with the flair's middle */
  nameDy: number;
  /* the degree under the name: font, right of the name's start, under its baseline */
  degFont: number;
  degDx: number;
  degDy: number;
  /* the title's middle, over the ball's top */
  titleDy: number;
  /* Plus badge before the name: radius, its middle right of where it starts and over the baseline, room it takes */
  plusR: number;
  plusDx: number;
  plusDy: number;
  plusW: number;
  /* title font */
  titleFont: number;
  /* centered over the ball (names beside off): flair size, its middle right of the label's start, down from the
     baseline, and the room it takes */
  flairOver: number;
  flairOverDx: number;
  flairOverDy: number;
  flairOverW: number;
  /* the name's baseline over the ball's top */
  nameOverDy: number;
  /* the degree after the name, raised: font, gap after the name, over the baseline */
  degOverFont: number;
  degOverDx: number;
  degOverDy: number;
  /* the title, over the name's baseline */
  titleOverDy: number;
  /* how far over the ball's top the label reaches; horns, typing bubbles, emotes, powerup words and chat bubbles stack
     from here (beside / centered, with and without a title) */
  reachSide: number;
  reachSideTitled: number;
  reachOver: number;
  reachOverTitled: number;
  /* emotes and bubbles grow this share of what names grow with Name size */
  bubbleGrow: number;
}

const LABEL_TUNE_DEFAULTS: Readonly<LabelTune> = Object.freeze({
  nameFont: 7.5,
  flairSide: 12,
  flairDx: 0,
  flairDy: 2.5,
  nameDx: 5.5,
  nameDy: 1,
  degFont: 7.5,
  degDx: 4.5,
  degDy: 9,
  titleDy: 24,
  plusR: 6.5,
  plusDx: 6.5,
  plusDy: 4.6,
  plusW: 17,
  titleFont: 9.25,
  flairOver: 13,
  flairOverDx: 6.5,
  flairOverDy: 1,
  flairOverW: 15,
  nameOverDy: 6,
  degOverFont: 9.375,
  degOverDx: 4,
  degOverDy: 5,
  titleOverDy: 13.5,
  reachSide: 20,
  reachSideTitled: 32,
  reachOver: 19,
  reachOverTitled: 28,
  bubbleGrow: 0.5,
});

/* the values drawn now (render.ts reads these each frame) */
export const LABEL_TUNE: LabelTune = { ...LABEL_TUNE_DEFAULTS };
/* goes up on every change; render.ts puts it in its label cache keys */
let rev = 0;
export const labelTuneRev = () => rev;

const KEY = 'tagballs.dev.labelTune';
/* (vite.config.ts: false in builds; missing where no bundler runs, as in node scripts) */
const DEV = typeof __DEV_PAGES__ !== 'undefined' && __DEV_PAGES__;

function apply(patch: Partial<LabelTune> | null) {
  Object.assign(LABEL_TUNE, LABEL_TUNE_DEFAULTS);
  for (const k of Object.keys(LABEL_TUNE_DEFAULTS) as (keyof LabelTune)[]) {
    const v = patch?.[k];
    if (typeof v === 'number' && Number.isFinite(v)) LABEL_TUNE[k] = v;
  }
  rev++;
}

/* (development: a dev game follows the tuning page, in this tab and others) */
if (DEV && typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
  const load = () => {
    try {
      const s = localStorage.getItem(KEY);
      apply(s ? (JSON.parse(s) as Partial<LabelTune>) : null);
    } catch {
      /* (bad or no storage: the defaults) */
    }
  };
  load();
  window.addEventListener('storage', (e) => {
    if (e.key === KEY || e.key === null) load();
  });
}
