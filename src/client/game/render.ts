import './canvasGuard';
import { OverviewTween } from './introPan';
import type { RouteHint } from './portalRoute';
import { drawSrBall } from './srArt';
import { drawBoostFlame, drawBoostPad, type BoostPadDraw } from './boostArt';

import { drawHeldItem, drawItemPad } from './itemArt';
import type { ItemPadDraw } from './itemPredict';
import { PHYS, POWER, PUCK_ID, SHOCK_TILE, isBigBall, isMarsId, TEAM_BLUE, TEAM_MECH, TEAM_RED, TIMING, TICK_RATE, type Team } from '../../shared/constants';
import { drawRunGhosts } from './runGhostArt';
import type { RunGhostDraw } from './runHud';
import { EGG_ID } from '../../shared/simData/eggball';
import type { ClientMode, ModeDraw } from './modes';
import { EggToss, eggNear } from './eggToss';
import { drawDisc, drawEgg, drawEggFlash, drawEggPointer, drawGoalTag, drawHeldEgg, drawLooseEgg, drawThrowSlow, heldEggSpot, makeEggSplat, type EggDraw } from './eggArt';
import { EggHandoff, type HandoffOut } from './eggHandoff';
import { DashFx } from './dashFx';
import { drawAimLead, drawAimLine, drawAimReach, drawCallMark, drawMateAim, type EggUiDraw } from './eggUiArt';
import { drawAnswerZone, drawRaptorFx, raptorFxOn } from './eggBoatArt';
import { CONVEYOR_DIR, MAT_CODE, NEUTRAL_SPEED, ONEWAY_DIR, conveyorSpeedAt, tileTeamAt, charAt as charAtGrid, diagBase, diagHalfOutside, drawnMap, doorChangeIn, doorOpenAt, portalKind, type PortalKind, isDiagChar, isSolidChar, isVoidChar, tileOutline, type ParsedMap } from '../../shared/map';
import { lowWallArms } from './lowWallArms';
import { BF_ALIVE, BF_BLAST, BF_BLINK, BF_BLUE_FLAG, BF_DASH, BF_FROZEN, BF_GRIP, BF_HUNTER, BF_INVIS, BF_NEUTRAL_FLAG, BF_RED_FLAG, BF_STUN, blinkCharges, dashCharges, usesReservedName, type Phase, type PlayerInfo } from '../../shared/protocol';
import { EMOTE_ART, EMOTE_SHOW_MS, emoteSrc } from '../../shared/emotes';

import { drawSplatMark, makeSplat, pooledSplat, type SplatMark } from './splats';

import { boostPadsOf } from '../../shared/boost';
import { itemPadsOf } from '../../shared/simData/items';
let FLAIRS: typeof import('../../shared/flairs').FLAIR_BY_ID | null = null;
let flairsAsked = false;
import { paintFlair } from './flairBack';
import { NAME_COLOR_BY_KEY } from '../../shared/store';
import type { BallView } from './client';
import { SPIKE_OUTLINE } from '../../shared/hazards';
import { RAMP_DIR, rampLipTiles } from '../../shared/simData/air';
import { hasRamps, rampHeightAt } from '../../shared/ramps';
import { heightAt as terrainHeight, newSample as terrainSample, sampleTerrain, terrainOf, type Terrain } from '../../shared/terrain';
import { onTeamTile } from '../../shared/simData/physics';
import { TP_PACK_BY_ID } from '../../shared/tpPacks';
import { LIGHT_PACK } from './packLight';
import { BACKDROP_SPACE, SCENE_ROWS } from '../../shared/backdrops';

/* the painted scenes' keys (scenes/: loaded on their own when one is the backdrop) */
const SCENE_SET: ReadonlySet<string> = new Set(SCENE_ROWS.map((r) => r[0]));
import { FOUR_TEAM_SHADES } from '../../shared/fourTeams';
import { FFA_OWN, ffaShade } from '../../shared/ffaColors';
import { fillStyled, styledColor } from './ballStyle';
import { loadTpPack, tpBall, tpBelt, tpBomb, tpBoost, tpBumper, tpButton, tpDoorShut, tpFlag, tpFloor, tpGate, tpHole, tpIce, tpLoneWall, tpMud, tpShock, tpPortal, tpPowerup, tpSheets, tpSpike, tpSplat, tpWalls, setTpTeamTint, type TpSheets } from './tpPack';
import { keepsPictures, picKeys, picPlan } from './staticPics';
import { DECO, cellWallPath, decoKey, drawCadMarks, drawDrawnLines, drawOuterBorder, drawShapeBevel, drawWallStyles, drawnLinePath, shapePath, wallRingsPath } from './wallDeco';
/* the Map wall styles and Map borders settings (Play and replays set them each frame) */
export { setMapDeco } from './wallDeco';
import { WALL_BAND_LIVE, wallBand, type WallBand } from './wallBand';
import { setMapDeco as setDecoNow } from './wallDeco';
import { getSettings } from '../lib/settings';
import { cvOf, cvTeams, teamMarksOn, type ColorVision } from '../lib/colorVision';
/* the grab shield's bubble over a protected ball (Settings shieldFlash; off unless turned on) */
export const shieldFlashOn = () => !!getSettings().shieldFlash;
/* Settings > Screen > Jump marker (on unless turned off): your air jumps left as the frame has them, or -1 (none drawn) */
const jumpMarkIn = (aj: number | undefined) => (getSettings().jumpMark !== false && aj !== undefined ? aj : -1);
/* Settings > Screen > Dash direction (on unless turned off): the dash's way as the frame has it, or NaN (none drawn) */
const dashHintIn = (a: number | undefined) => (getSettings().dashHint !== false && a !== undefined ? a : NaN);
import { streakPath } from './trailPath';
import { drawShowboat } from './showboat';
import { EXTRA_PU_COLOR, cloakAlpha, drawExtraIcon, drawMine, drawMysteryOrb, drawOil, drawOily, drawPowerMarks, drawPuNext, drawPuRotNext, drawSitter } from './powerArt';
import { puCode, rotKind } from '../../shared/puRotate';
import { JumpMark, drawChargePips, drawDashHint, drawGpMove, drawJumpPips } from './powerArt';
import { BallStack, METER } from './ballStack';
import { drawPortalRing, portalRingAt, portalTimer, type PortalWaits } from './portalTimer';
import { portalReadyAt } from './portalShown';
import { drawRespawnTimers } from './respawnTimers';
import { gpRead } from '../../shared/simData/powers';
import { drawRangeRings } from './rangeRings';
import { GP_GLIDE, GP_TRIPLE } from '../../shared/simData/physics';
import { GRAV_PU } from '../../shared/constants';
const GP_FX_KIND = { air: 'triple', wall: 'walljump', jet: 'jet', pound: 'pound' } as const;
import { powerupsFor } from '../../shared/rules';
import { SITTER, type PowerupKind } from '../../shared/constants';
import { puKindAt } from '../../shared/puInfo';
import type { SitterState } from '../../shared/simData/sitter';
import { PU_HIDDEN } from '../../shared/puMystery';
import { POLISH_LIVE } from '../../shared/polishLive';
import { sizeOf } from '../../shared/simData/powers';
import { drawPlainSkin } from './plainLooks';
import { drawSwapLines, drawTethers } from './tetherArt';
import { METER_GRAPPLE, METER_HEAVY, METER_THRUST, abilityMeters, drawAbilitiesOver, drawAbilitiesUnder } from './abilityArt';
import { drawTiltLive, type TiltDraw } from './tiltArt';
import type { AbilityView } from './client';
import { blinkScale, drawBlinkPreview, drawBlinks, drawZaps } from './zapArt';
import { drawSlowWaves, drawSlowed } from './slowArt';
import { drawHeavyBall } from './heavyArt';
import { drawSwapPad, drawTeamOver, drawTeamUnder, type TeamView } from './teamArt';
import { drawPiecesOver, drawPiecesStatic, drawPiecesUnder, markLivePieces, type PieceLiveOpts } from './pieceArt';
import { drawObjectsLive, drawObjectsStatic, markLiveObjects } from './objectArt';
import { brushed, crateHookAt, drawContraptions } from './contraptionArt';
import { CtFx } from './ctFx';
import { drawTrapsLive, drawTrapsStatic, markLiveTraps, type TrapPal } from './trapArt';
import { shockUnder, trapsOf } from '../../shared/traps';
import { contraptionsOf, type CtPose } from '../../shared/simData/contraptions';
import { STAIR_DIR, STAIR_DOWN_DIR, stairEnds, stairsOf, type StairEnd, isLayered, isOpenAir, isPlaneLayer, layerLabel, layerView } from '../../shared/mapLayers';
import { WaterFx, drawBallWet, drawWaterMotion, drawWaterTile, type WaterFrame } from './waterArt';
import { StretchFx, type StretchFrame } from './stretchArt';
import { WATER_TILE } from '../../shared/water';
import { SAND_TILE } from '../../shared/sand';
import { PIT_TILE, hasPit } from '../../shared/pit';
import { SHAPES, SHAPE_BOX } from '../../shared/shapes';
import { boxLook } from './boxyArt';
import { SandFx, drawBallSand, drawSandTile, type SandFrame } from './sandArt';
import { PitCache, drawPitTile } from './pitArt';
import { FLOOR_ONLY, PIT_CACHE } from '../../shared/frameLive';
import { bumpPic, type FloorTrack } from './floorDirty';
import { BALL_SPRITE, LABEL_BAKE, MAP_SPRITES, PAINT_BUDGET, REST_PICS, START_LIGHT } from '../../shared/clientPerfLive';
import { drawFlagRing } from './flagRing';
import { BACKDROP_CULL, BACKDROP_CULL_GPU, SPLAT_TRIM, FX_FAR, FLAIR_TRIM, PARTICLE_BUDGET, SPLAT_POOL, FEATURE_SPRITES, FEATURE_SPRITES_MORE, PARTICLE_BATCH, LABEL_MEMO, ALLOC_TRIM, TRAIL_ALPHA, FLAG_SPRITES, BALL_GRAD, HEAT_ALPHA, ALLOC_FRAME, GC_FEATS, GC_DRAW, GC_FX, DRAW_BACKEND, SPRITE_STORE, FEAT_INDEX, BALL_INDEX, SCENE_BUDGET, SHARP_CELLS } from '../../shared/clientPerfLive';
import { SceneBudget } from './sceneBudget';
import { ART_BAKE, budgetLimits, fxOn, GRAV_DECOR, LITE_BACKDROP, LITE_PLACE, LITE_TILES, LOW_BUDGET, LOW_INT_SCALE } from './fxTiers';
import { motionReduced } from '../lib/motion';
import { featOut, visitFeats } from './featIndex';

import { BE, SP_BOT, SP_FEAT, SP_FLAIR, SP_LABEL, SP_PART, canvasBackend, useBackend, type DrawBackend, type Sprite } from './drawBackend';
import { BACKDROP_CACHE, BACKDROP_CACHE_GPU } from '../../shared/clientPerfLive';
import { PEEK_PER_SEC, SOFT_DPR1 } from '../../shared/clientPerfLive';
import { peekEase } from './frameEase';
import { backdropClip, bandTier, fillSpecks, gradientCopy, opaqueRects, opaqueTiles, opaqueTilesLater, softwareCanvas, speckBoxes, type OpaqueRect } from './backdropCull';
import { floorMix, type FloorMix } from './floorMix';
import { phase } from './drawPhase';
import { cleanText } from '../lib/cleanText';
import { LABEL_TUNE as LT, labelTuneRev } from './labelTune';
import { ChatBubbles } from './chatBubbles';
import { ArtRenderer, bakesWithMap, type ArtDraw } from './mapArt';
import { cleanArt, decorItemsOf, type ArtLayer } from '../../shared/mapArt';
import type { Hints } from '../../shared/mapHints';
import { mapAutoLevel, mapDecorOff } from './decor/level';

import { afterFirstFrame } from '../lib/afterFrame';
let DECOR: typeof import('./decor') | null = null;
let decorAsked = false;
/* (Renderer.placePic) what the kept picture of a place shows, bar its scale */
const placeKey = (p: { w: number; h: number; items: unknown[]; yard?: { w: number; items: unknown[] } }, moving: boolean, kit: boolean) =>
  `${p.w}:${p.h}:${p.items.length}:${moving ? 1 : 0}:${kit ? 1 : 0}:${COLORS.light ? 1 : 0}${p.yard ? `:${p.yard.w}:${p.yard.items.length}` : ''}`;
const decorMod = () => {
  if (!DECOR && !decorAsked) { decorAsked = true; import('./decor').then((m) => (DECOR = m ?? null), () => {}); }
  return DECOR;
};
let DECOR_PASS: { mod: typeof import('./decor'); lv: number } | null = null;
/* map hints' drawing (hintArt.ts), loaded for a map with hints only */
let HINTS: typeof import('./hintArt') | null = null;
let hintsAsked = false;
const hintMod = () => {
  if (!HINTS && !hintsAsked) { hintsAsked = true; import('./hintArt').then((m) => (HINTS = m ?? null), () => {}); }
  return HINTS;
};
/* (a map's hints, keyed for its picture: their stored items, hashed; shared/mapHints.ts HINT_LAYER, read here without
   importing it so the page's first load stays as it was) */
const hintKeyOf = (art: unknown) => {
  const ls = (art as { layers?: unknown } | undefined)?.layers;
  const items = Array.isArray(ls) ? (ls as { id?: unknown; items?: unknown[] }[]).find((L) => L?.id === 'hints')?.items : undefined;
  if (!items?.length) return '';
  const s = JSON.stringify(items);
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return `h${h.toString(36)}`;
};
export function drawStaticDecor(g: CanvasRenderingContext2D, m: ParsedMap, px: number, clearVoid: boolean, region: TileRegion | undefined, mod: typeof import('./decor')) {
  if (mapDecorOff(m.def)) { drawStatic(g, m, px, clearVoid, region); return; }
  const lv = mapAutoLevel(m.def);
  mod.DECOR_OPTS.auto = lv > 0;
  mod.DECOR_OPTS.full = lv === 2;
  mod.DECOR_OPTS.season = '';
  DECOR_PASS = { mod, lv: 0 };
  try { drawStatic(g, m, px, clearVoid, region); } finally { DECOR_PASS = null; }
}
import { isKnockDef, knockArena } from '../../shared/knock';
import { knockEdge } from '../../shared/knockEdge';
import { KNOCK_SMOOTH_LIVE } from '../../shared/knockSmoothLive';
import { knockFloorPath } from './modes/knock';
import { rallyBallOf } from '../../shared/simData/kick';
import { drawSoccer, drawSoccerShadow, rollTo, soccerGame, soccerRollOf } from './soccerArt';
import { viewScale } from './fairView';
import { EdgeFade, type FadeStrip } from './edgeFade';
import { Clouds, cloudReach, dustTone } from './portalPuff';

let STILL = false;
/* (FLAIR_TRIM) Auto's trim step: animated flairs on their still frame */
let TRIM = false;
/* (PARTICLE_BUDGET) live particles at most, and at Auto's trim step */
const PARTICLES_MAX = 300, PARTICLES_TRIM = 150;
/* Fast mode (Settings, for weak computers): no ball or wall shadows; set by Renderer.setFast */
let FAST = false;
/* (BALL_SPRITE) device px per tile of this frame's balls (0: not set, drawn as paths) */
let BALL_S = 0;

/* ---------- texture packs ---------- */

interface Theme {
  /* beyond the map: base color, a lighter edge for the gradient, and the faint specks drifting in it ('' = none) */
  voidHi: string; speck: string;
  /* Space without its team glows, and its specks standing still (classic packs' muted backdrop) */
  bdStill?: boolean;
  void: string; floorA: string; floorB: string; grid: string;
  wall: string; wallTop: string; wallEdge: string; wallShade: string;
  red: string; redDark: string; redSoft: string; blue: string; blueDark: string; blueSoft: string;
  yellow: string; yellowDark: string; spike: string; spikeDark: string;
  grip: string; blast: string; hunter: string; portal: string;
  text: string; textDim: string; labelStroke: string;
  reserved: string;
  /* a light floor: deeper name colors, stronger splats, no space sky */
  light: boolean;
  /* neutral boosts, and the dark line drawn under feature strokes so they read on any floor */
  boost: string; halo: string;
  /* neutral gates */
  gate: string;
  ice: string; iceLine: string; mud: string; mudDark: string;
  /* rubber walls: base, the bumper's light and dark ends, and the rim */
  rubber: string; rubberHi: string; rubberLo: string; rubberRim: string;
  /* a light pack's ink for the effects drawn white (sparks, rings, teamless respawn outlines), so they show on its
     floor; none: white */
  fxInk?: string;
  /* a light pack's used pickups (boost pads, bombs, orbs): a darker base and a pale empty track, refilled by a sweep on
     the halo's dark edge (scripts/pack-cover-test.ts); none: dimmed, as Arcade */
  usedBase?: string; usedTrack?: string;
}
/* how the floor, the walls and the sky beyond the arena are drawn */
type FloorArt = 'tiles' | 'turf' | 'sand' | 'frost' | 'pcb' | 'pixel' | 'basalt';
type WallArt = 'panel' | 'concrete' | 'carved' | 'crystal' | 'chip' | 'brick' | 'iron' | 'frosting';
type SkyArt = 'space' | 'plain' | 'stadium' | 'dunes' | 'aurora' | 'board' | 'pixel' | 'embers' | 'sweets';
interface Style {
  floorBevel: boolean; /* soft light and shade on each floor tile */
  wallBevel: boolean; /* lit top lip and shaded base on wall faces */
  wallShadow: boolean; /* walls cast a short shadow onto the floor */
  glow: boolean; /* glowing wall edges */
  gloss: boolean; /* shaded, shiny balls instead of flat ones */
  ballShadow: boolean;
  wallTexture: boolean; /* light grain and paneling on walls */
  floor: FloorArt;
  wall: WallArt;
  sky: SkyArt;
}

const BASE = {
  grip: '#3ee6c4', blast: '#ff8a3d', hunter: '#b6f24a', portal: '#b48cff', light: false,
  boost: '#ffe27a', halo: 'rgba(0,0,0,0.3)', gate: '#7ce38b',
  ice: 'rgba(190,230,255,0.42)', iceLine: 'rgba(255,255,255,0.55)', mud: 'rgba(110,72,38,0.78)', mudDark: 'rgba(60,38,18,0.6)',
  rubber: '#4c1d95', rubberHi: '#a78bfa', rubberLo: '#7c3aed', rubberRim: '#5b21b6',
};
const ART = { floor: 'tiles', wall: 'panel', sky: 'space' } as const;
const PACK_THEMES: Record<string, { c: Theme; s: Style }> = {
  arcade: {
    c: {
      ...BASE, voidHi: '#1a2033', speck: '#9fb2e0', void: '#10131c', floorA: '#232a3d', floorB: '#262e42', grid: 'rgba(0,0,0,0.22)',
      wall: '#4b5878', wallTop: '#6a7aa0', wallEdge: '#2c3449', wallShade: '#3a4560',
      red: '#ff3b55', redDark: '#a3142c', redSoft: 'rgba(255,59,85,0.2)', blue: '#2f8cff', blueDark: '#1350a6', blueSoft: 'rgba(47,140,255,0.2)',
      yellow: '#ffd23f', yellowDark: '#b8901a', spike: '#d4d9e4', spikeDark: '#4a4f5c',
      text: '#ffffff', textDim: '#c8cedb', labelStroke: 'rgba(5,7,12,0.8)', reserved: '#8dff6a',
    },
    s: { ...ART, floorBevel: true, wallBevel: true, wallShadow: true, glow: false, gloss: true, ballShadow: true, wallTexture: true },
  },
  neon: {
    c: {
      ...BASE, voidHi: '#0e1426', speck: '#6f8cff', void: '#070a12', floorA: '#141a28', floorB: '#161d2d', grid: 'rgba(255,255,255,0.025)',
      wall: '#1d2438', wallTop: '#303b56', wallEdge: '#5b7cff', wallShade: '#1a2032',
      red: '#ff4d6d', redDark: '#b3243f', redSoft: 'rgba(255,77,109,0.16)', blue: '#3fa7ff', blueDark: '#1b62b8', blueSoft: 'rgba(63,167,255,0.16)',
      yellow: '#ffd23f', yellowDark: '#b8901a', spike: '#97a3bd', spikeDark: '#3b445a',
      text: '#eef2fa', textDim: '#9aa6bb', labelStroke: 'rgba(7,10,18,0.85)', reserved: '#8dff6a',
    },
    s: { ...ART, floorBevel: false, wallBevel: false, wallShadow: false, glow: true, gloss: true, ballShadow: false, wallTexture: false },
  },
  paper: {
    c: {
      ...BASE, portal: '#8a5cf0', grip: '#0fa58a', hunter: '#5c9a12', voidHi: '#e2dccd', speck: '#8b8476', void: '#d6cfbf', floorA: '#efe9dc', floorB: '#ebe4d6', grid: 'rgba(60,50,30,0.06)',
      wall: '#8b8476', wallTop: '#a39c8d', wallEdge: '#5f594d', wallShade: '#7a7466',
      red: '#e5484d', redDark: '#a8282d', redSoft: 'rgba(229,72,77,0.16)', blue: '#3e7bd6', blueDark: '#24539a', blueSoft: 'rgba(62,123,214,0.16)',
      yellow: '#e0a800', yellowDark: '#8f6b00', spike: '#6b6558', spikeDark: '#3d3a33',
      text: '#2a2620', textDim: '#5f594d', labelStroke: 'rgba(255,255,255,0.9)', reserved: '#1e7a24',
      light: true, boost: '#f2b200', halo: 'rgba(58,44,18,0.8)', gate: '#2f9e55', ice: 'rgba(110,180,230,0.42)', iceLine: 'rgba(255,255,255,0.85)',
      usedBase: 'rgba(58,44,18,0.2)', usedTrack: '#ffffff',
    },
    s: { ...ART, sky: 'plain', floorBevel: false, wallBevel: true, wallShadow: true, glow: false, gloss: false, ballShadow: true, wallTexture: true },
  },
  contrast: {
    c: {
      ...BASE, voidHi: '#000000', speck: '', void: '#000000', floorA: '#000000', floorB: '#0b0b0b', grid: 'rgba(255,255,255,0.07)',
      wall: '#ffffff', wallTop: '#ffffff', wallEdge: '#ffffff', wallShade: '#ffffff',
      red: '#ff2a2a', redDark: '#9c0000', redSoft: 'rgba(255,42,42,0.3)', blue: '#00a2ff', blueDark: '#005a90', blueSoft: 'rgba(0,162,255,0.3)',
      yellow: '#ffe600', yellowDark: '#a39300', spike: '#ff3df2', spikeDark: '#000000',
      text: '#ffffff', textDim: '#ffffff', labelStroke: 'rgba(0,0,0,1)', reserved: '#33ff33', boost: '#ffe600', halo: 'rgba(0,0,0,0)',
    },
    s: { ...ART, sky: 'plain', floorBevel: false, wallBevel: false, wallShadow: false, glow: false, gloss: false, ballShadow: false, wallTexture: false },
  },
  /* a mown pitch under floodlights: grass stripes, white lines, concrete stands */
  turf: {
    c: {
      ...BASE, voidHi: '#13241c', speck: '#cfe8d6', void: '#0a130f', floorA: '#3f8a3c', floorB: '#357a33', grid: 'rgba(0,0,0,0)',
      wall: '#9a9c98', wallTop: '#b9bbb6', wallEdge: '#4f524f', wallShade: '#7c7e7a',
      red: '#ff3b4e', redDark: '#a3122a', redSoft: 'rgba(255,64,110,0.6)', blue: '#2b86ff', blueDark: '#123f9e', blueSoft: 'rgba(40,110,255,0.58)',
      yellow: '#ffd23f', yellowDark: '#b8901a', spike: '#e9ece8', spikeDark: '#3c403c',
      text: '#ffffff', textDim: '#e1ecdf', labelStroke: 'rgba(6,20,8,0.85)', reserved: '#d4ff6a',
      boost: '#ffe45c', halo: 'rgba(10,30,10,0.55)', gate: '#f2f7ff', mud: 'rgba(104,66,32,0.88)', ice: 'rgba(214,238,255,0.62)', iceLine: 'rgba(255,255,255,0.85)',
    },
    s: { floor: 'turf', wall: 'concrete', sky: 'stadium', floorBevel: false, wallBevel: true, wallShadow: true, glow: false, gloss: true, ballShadow: true, wallTexture: false },
  },
  /* warm desert paving and carved stone */
  /* a frozen cave: frosted rock underfoot, crystal walls, an aurora overhead */
  /* a circuit board: green solder mask, copper traces, chips for walls */
  circuit: {
    c: {
      ...BASE, voidHi: '#0b1f16', speck: '#5fe0a0', void: '#04100b', floorA: '#145234', floorB: '#145234', grid: 'rgba(0,0,0,0)',
      wall: '#17191d', wallTop: '#2c3036', wallEdge: '#a7b0ba', wallShade: '#0e0f12',
      red: '#ff4057', redDark: '#a3122a', redSoft: 'rgba(255,64,87,0.24)', blue: '#3d8fff', blueDark: '#1648a8', blueSoft: 'rgba(61,143,255,0.26)',
      yellow: '#ffd23f', yellowDark: '#b8901a', spike: '#e6eaee', spikeDark: '#3a4048',
      text: '#ffffff', textDim: '#cfe5d8', labelStroke: 'rgba(2,12,6,0.85)', reserved: '#e9ff7a',
      gate: '#eef3f6', halo: 'rgba(0,14,6,0.45)',
    },
    s: { floor: 'pcb', wall: 'chip', sky: 'board', floorBevel: false, wallBevel: false, wallShadow: true, glow: false, gloss: true, ballShadow: true, wallTexture: false },
  },
  /* chunky pixels, brick walls and flat balls */
  /* dark basalt with faintly glowing cracks, iron walls, embers rising */
  /* very dark and low glare, for long sessions */
  midnight: {
    c: {
      ...BASE, voidHi: '#07080b', speck: '', void: '#040507', floorA: '#0f1116', floorB: '#101218', grid: 'rgba(255,255,255,0.018)',
      wall: '#1d2028', wallTop: '#272b36', wallEdge: '#394050', wallShade: '#171a20',
      red: '#d8434f', redDark: '#7e1a24', redSoft: 'rgba(216,67,79,0.16)', blue: '#3a78dc', blueDark: '#1a3f80', blueSoft: 'rgba(58,120,220,0.17)',
      yellow: '#d9b440', yellowDark: '#8a7020', spike: '#a4aab6', spikeDark: '#2c303a',
      text: '#d4d8e0', textDim: '#8a909c', labelStroke: 'rgba(0,0,0,0.85)', reserved: '#79d85e',
      grip: '#35c4a8', blast: '#e07a38', hunter: '#9cd040', portal: '#9a7ce0', boost: '#d9c060', gate: '#62b874',
      ice: 'rgba(150,200,230,0.24)', iceLine: 'rgba(255,255,255,0.3)', mud: 'rgba(80,54,30,0.8)',
      rubber: '#2e1660', rubberHi: '#7a64c0', rubberLo: '#5232a8', rubberRim: '#3c1c86',
    },
    s: { ...ART, sky: 'plain', floorBevel: false, wallBevel: true, wallShadow: false, glow: false, gloss: false, ballShadow: false, wallTexture: true },
  },
  /* pastel sweets: cream with sprinkles, striped mint walls */
  /* Arcade's light counterpart (packLight.ts) */
  light: LIGHT_PACK,
};

const TP_BACKDROP = { on: true };
const tpVoid = () => (TP_BACKDROP.on ? { void: '#0d0f13', voidHi: '#1e2229', speck: '#8e9298', bdStill: true } : { void: '#000000', voidHi: '#000000', speck: '' });
const tpTheme = (light: boolean): { c: Theme; s: Style } => ({
  c: {
    ...PACK_THEMES.arcade.c, ...tpVoid(), light,
    ...(light ? { boost: PACK_THEMES.paper.c.boost, halo: PACK_THEMES.paper.c.halo, ice: PACK_THEMES.paper.c.ice, iceLine: PACK_THEMES.paper.c.iceLine } : {}),
  },
  s: { ...PACK_THEMES.arcade.s, sky: 'plain', floorBevel: false, wallBevel: false, wallShadow: false, wallTexture: false },
});

export const COLORS: Theme = { ...PACK_THEMES.arcade.c };
const spaceGlowA = () => (!COLORS.speck || COLORS.bdStill ? 0 : COLORS.light ? 0.1 : 0.13);
let STYLE: Style = { ...PACK_THEMES.arcade.s };
let packId = 'arcade';
/* Settings > Accessibility > Color vision (lib/colorVision.ts): the team colors laid over the pack's, and the pack and
   preset together as one key for every cache that bakes team colors in (the map layer, feature sprites, the minimap and
   the 3D floor through currentPack) */
let cvNow: ColorVision = 'default';
let packKey = 'arcade';
let TPG: TpSheets | null = null;
let TP_FLAT = false;

/* the pack drawn now (3D views key their textures by it) */
export const currentPack = () => packKey;
/* the 3D views' wall sides: a classic texture pack's own wall color once its sheets have loaded (their tops are its
   art), else the pack's */
export const wallColor3d = () => (tpSheets(packId) && TP_PACK_BY_ID[packId]?.swatch[1]) || COLORS.wall;
/* Switches every drawing in the game to a pack. Returns true when it changed. */
export type Quality = 'high' | 'medium' | 'low';

/* a pack worn for a moment (the Store's Fitting room): every setPack draws it instead until it's cleared (null) */
let packWorn: string | null = null;

export function setPack(id: string) {
  if (packWorn) id = packWorn;
  const tp = TP_PACK_BY_ID[id];
  const p = tp ? tpTheme(tp.light) : PACK_THEMES[id] ?? PACK_THEMES.arcade;
  const next = tp || PACK_THEMES[id] ? id : 'arcade';
  const cv = cvOf(getSettings());
  if (next === packId && cv === cvNow) return false;
  if (tp) loadTpPack(id);
  for (const k in COLORS) if (!(k in PACK_THEMES.arcade.c)) delete (COLORS as unknown as Record<string, unknown>)[k];
  Object.assign(COLORS, PACK_THEMES.arcade.c, p.c);
  const teams = cvTeams(cv, !!p.c.light);
  if (teams) Object.assign(COLORS, teams);
  setTpTeamTint(teams ? { key: cv, red: teams.red, blue: teams.blue } : null);
  STYLE = { ...p.s };
  packId = next;
  cvNow = cv;
  packKey = cv === 'default' ? next : `${next}~${cv}`;
  return true;
}

let bdPick = '';
let bdNow: string | null = null;
let bdPack = '';
export function setBackdrop(id: string | null | undefined) {
  if ((id ?? '') !== bdPick) (bdPick = id ?? ''), (bdNow = null);
}
/* the backdrop drawn now (3D views use it for their sky); worked out again only when something it depends on changes */
function currentBackdrop() {
  if (bdNow === null || bdPack !== packId) {
    bdPack = packId;
    bdNow = BACKDROP_SPACE;
  }
  return bdNow;
}

/* Draws with another pack for a moment (pack previews), then puts the current one back. */
export function withPack<T>(id: string, draw: () => T): T {
  const was = packId;
  if (!setPack(id)) return draw();
  try {
    return draw();
  } finally {
    setPack(was);
  }
}

/* green and gold (4-team games, shared/fourTeams.ts): one shade per floor brightness, the same in every pack */
const T34 = (t: number, light: boolean) => FOUR_TEAM_SHADES[t === 3 ? 'green' : 'gold'][light ? 'light' : 'dark'];
/* (a stand-in team in a free-for-all game, shared/ffaColors.ts: its own color) */
const glowMemo = new WeakMap<ParsedMap, { team: number; x: number; y: number }[]>();
function glowSpots(m: ParsedMap): { team: number; x: number; y: number }[] {
  let out = glowMemo.get(m);
  if (out) return out;
  const sum = new Map<number, { x: number; y: number; n: number }>();
  for (const f of m.flags) {
    if (f.team !== TEAM_RED && f.team !== TEAM_BLUE) continue;
    const s = sum.get(f.team);
    if (s) { s.x += f.cx; s.y += f.cy; s.n++; } else sum.set(f.team, { x: f.cx, y: f.cy, n: 1 });
  }
  const mx = m.w / 2, my = m.h / 2;
  out = [...sum].map(([team, s]) => { const cx = s.x / s.n, cy = s.y / s.n; return { team, x: cx + (cx - mx) * 0.6, y: cy + (cy - my) * 0.6 }; });
  glowMemo.set(m, out);
  return out;
}
export const teamColor = (t: Team | number) => (t === TEAM_RED ? COLORS.red : t === TEAM_BLUE ? COLORS.blue : t === 3 || t === 4 ? T34(t, COLORS.light).c : t >= FFA_OWN ? ffaShade(t)!.c : COLORS.yellow);
const teamDark = (t: Team | number) => (t === TEAM_RED ? COLORS.redDark : t === TEAM_BLUE ? COLORS.blueDark : t === 3 || t === 4 ? T34(t, COLORS.light).dark : t >= FFA_OWN ? ffaShade(t)!.dark : COLORS.yellowDark);
/* a team tile's wash (speed tiles, end zones) */
const teamSoft = (t: Team | number) => (t === TEAM_RED ? COLORS.redSoft : t === TEAM_BLUE ? COLORS.blueSoft : withAlpha(teamColor(t), COLORS.light ? 0.24 : 0.2));
/* an effect's color as drawn: white in the pack's effect ink (Theme fxInk) */
const fxInk = (c: string) => (c === '#ffffff' && COLORS.fxInk ? COLORS.fxInk : c);

interface Particle { x: number; y: number; vx: number; vy: number; life: number; max: number; color: string; size: number; square?: boolean; streak?: boolean; bubble?: boolean; rise?: number; a?: FxAnchor; l?: number; ib?: boolean }
/* (edge fade) how far past its ball a trail is looked for in the strips, in tiles */
const EF_TRAIL = 5;
/* (ib: made inside the game box, so it may fade on into the edge fade's strips, edgeFade.ts) */
interface Ring { x: number; y: number; r: number; life: number; max: number; color: string; width: number; a?: FxAnchor; l?: number; ib?: boolean }
/* A spawn effect or celebration riding on its ball (Renderer.withAnchor): x, y is where the ball was last drawn and
   dx, dy how far it moved this frame. Once the ball pops, hides, leaves view or jumps, live goes false and the
   effect finishes where it is. */
export interface FxAnchor { id: number; x: number; y: number; dx: number; dy: number; live: boolean; until: number }

export interface DrawInput {
  balls: BallView[];
  renderTick: number;
  you: number;
  players: Map<number, PlayerInfo>;
  feats: { s: number; u: number }[];
  carriers: Map<number, number>;
  /* false: no flag indicators (shared/flagMarks.ts: the edge arrows toward flags and carriers here and in the 3D views,
     the flags and carriers' marks on the minimaps); missing: shown (replays, clips, the tutorial) */
  flagMarks?: boolean;
  camera: { x: number; y: number };
  showNames: boolean;
  showFlairs: boolean;
  showLevels: boolean;
  /* other players' titles over their names (Settings: Titles); your own always shows; undefined = shown */
  showTitles?: boolean;
  /* the Plus badge before names (settings labelPlus; missing = off) */
  showPlus?: boolean;
  /* names (with flair) start at the ball's upper right instead of centered over it (settings nameSide) */
  labelSide?: boolean;
  /* names, flairs and what hangs off them, times their old size (settings nameSize, labelScaleOf); missing = 1 */
  labelScale?: number;
  reduceEffects: boolean;
  /* the replay viewer's Paths (game/replayPaths.ts): drawn on the floor under the balls, before their trails; ctx is
     in tiles. Replays only: live play never sets it */
  paths?: (ctx: CanvasRenderingContext2D) => void;
  petsStart?: boolean;
  hang?: boolean;
  myPetShow?: 'start' | 'always' | 'dim';
  myPetLevel?: number;
  phase?: Phase;
  /* names over balls, 0 (hidden) to 1: everyone else's and your own; undefined = 1 */
  nameAlpha?: number;
  myNameAlpha?: number;
  holeReach?: number;
  /* emotes over balls (Settings: Show emotes); undefined = shown */
  showEmotes?: boolean;
  /* a plain dark backdrop: no stars, glows or anything moving behind the arena (easier on motion-sensitive eyes) */
  plainBackdrop?: boolean;
  /* balls turn flat on the screen as they roll, instead of tumbling in 3D */
  flatSpin?: boolean;
  now: number;
  /* a spot the page wants you to go to (the tutorial): a pulsing ring there, and an arrow at the edge when it's off
     screen. Drawn whatever the effects setting. */
  marker?: { x: number; y: number } | null;
  /* neutral flag locked until this tick, after a cap in a private game */
  flagLock?: number;
  flagLockSecs?: number;
  /* the room's respawn times for the refill rings (a private game's custom rules); TIMING when missing */
  timing?: { boostCooldown: number; bombCooldown: number; powerupRespawn: number };
  /* eggball: who holds the egg, and whose pass is live */
  egg?: EggDraw;
  /* voice chat (game/voice.ts): who's talking now (player id → level 0 to 1), for a ring around their ball, and each
     one's channel (lib/voiceMarks.ts: the ring's look, Team when missing) */
  speaking?: ReadonlyMap<number, number>;
  speakCh?: ReadonlyMap<number, string>;
  /* showboat clocks (showboat.ts): player id → ms parked by their cap spot */
  showboat?: Map<number, number>;
  /* "Show next powerup": each empty orb's next powerup (feature index → kind) */
  puNext?: Record<number, number>;
  /* Respawn timers (respawnTimers.ts): the player's switch and the host's rule, worked out by the page */
  respawnTimers?: boolean;
  /* Mines on the floor, and Oil slicks (the tick each dries) */
  mines?: { n: number; team: number; x: number; y: number; arm: number; l?: number }[];
  /* Sitter blocks (shared/sitter.ts), your own drop included at once */
  sitters?: readonly SitterState[];
  /* the powerups this game gives, for rotating orbs (shared/puRotate.ts); a public game's when missing */
  puAllowed?: readonly PowerupKind[];
  /* Pick on respawn: while you're popped, each checkpoint you can pick (feature index → its number key) */
  cpPick?: Map<number, number>;
  routeHint?: RouteHint;
  /* Choose your spawn (custom rule): while you're popped, your team's spawn points with their number keys; `on` is the
     one picked (shown at once, before the server's answer) */
  spawnPick?: { x: number; y: number; n: number; on: boolean; l?: number }[];
  /* the Blink preview (zapArt.ts drawBlinkPreview): where a Blink pressed now would land your ball, while you hold one */
  blinkTo?: [number, number];
  /* the jump marker (client.ts myJumps, myJumpsMost, powerArt.ts JumpMark): your jumps left now and the most you can
     have; -1 or missing: none (not a gravity map, a replay, watching; Settings > Screen > Jump marker off: jumpMarkIn) */
  jumps?: number;
  jumpsMost?: number;
  /* the dash hint (client.ts myDashAim, powerArt.ts drawDashHint): the way a dash pressed now goes, radians; NaN or
     missing: none (Settings > Screen > Dash direction off: dashHintIn) */
  dashAim?: number;
  /* Eggball's aim line and pass calls (eggUiArt.ts): yours and your team's only; missing: nothing drawn */
  eggUi?: EggUiDraw;
  oil?: { x: number; y: number; until: number; tr?: 1; t?: number }[];
  /* tethers (shared/tether.ts): roped pairs of ball ids, two at a time */
  tethers?: number[];
  /* run records (runHud.tsx): the record's and your best run's ghosts, under the balls */
  runGhosts?: RunGhostDraw[];
  /* Lives (shared/lives.ts): the extra life pieces showing now */
  lifeOrbs?: { x: number; y: number }[];
  /* Boost pads (shared/boost.ts, game/boostArt.ts): up, or refilling */
  boostPads?: BoostPadDraw[];
  /* item pads (shared/items.ts, game/itemArt.ts): up, or coming back; and who holds which item (badges over balls) */
  itemPads?: ItemPadDraw[];
  itemsHeld?: Map<number, { k: number; n: number }>;
  /* Rally's charged kick (client.chargeView): each charging ball's charge, 0 to 1 */
  kickChg?: Map<number, number>;
  /* Settings > Screen > Powerup range rings (rangeRings.ts); missing = mine only */
  puRings?: 'mine' | 'all' | 'off';
  /* team mechanics (shared/teamMech.ts): Grapple hooks, bodyguards, slings on their way, the next shuffle */
  team?: TeamView;
  /* abilities (shared/abilities.ts, client.abView): ropes, heavy rims, thruster craft, the bow's draw, arrows */
  abil?: AbilityView;
  /* Tilt switches (shared/tiltSwitch.ts, tiltArt.ts): the floor's tilt (GameState.tiltSw) and the map's switches */
  tilt?: TiltDraw;
  /* multi-layer maps: the layer to draw as yours (your ball's, or the one you follow); missing keeps the last */
  viewLayer?: number;
  /* contraptions' poses (client.ctView; missing: drawn off the map's clock at renderTick) */
  ct?: CtPose[];
  /* the ball pit's balls (client.pitView: x, y pairs; missing: where the map starts them) */
  pit?: Float32Array;
  /* the hazards pack (trapArt.ts): the tick your own ball is simulated at (missing: renderTick), and the hazards'
     feature state as prediction has it (missing: feats) */
  hazardTick?: number;
  trapSt?: (i: number) => { s: number; u: number } | undefined;
  /* the new modes (game/modes/*): Light trails, the race course and ghost, zombies; drawn under and over the balls */
  mode?: ClientMode | null;
}

const flairImgs = new Map<string, HTMLImageElement>();
function flairImage(id: string) {
  let img = flairImgs.get(id);
  if (!img && !FLAIRS) {
    if (!flairsAsked) {
      flairsAsked = true;
      afterFirstFrame(() => void import('../../shared/flairs').then((m) => (FLAIRS = m.FLAIR_BY_ID)));
    }
    return undefined;
  }
  if (!img && FLAIRS?.[id]) {
    img = new Image();
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(FLAIRS[id].svg)}`;
    flairImgs.set(id, img);
  }
  return img;
}

/* the largest side, in pixels, of the one-canvas map layer */
const LAYER_MAX = 8192;
/* the camera slower than this (device px a second) counts as still for the sub-pixel camera (Renderer.subpixelShift) */
const STILL_PX_S = 3;
const CHUNK_VISIBLE_MAX = 36;
const CHUNK_CACHE_MAX = 48;

/* A stacked floor as drawn: its open air (wall with no floor beside it) is empty space, so the floors below show. */
const DRAW_LAYER = new WeakMap<ParsedMap, number>();
function airView(v: ParsedMap, l: number): ParsedMap {
  const grid = v.grid.map((row, y) => row.map((c, x) => (isOpenAir(v, x, y) ? ' ' : c)));
  const out: ParsedMap = { ...v, grid, layers: undefined };
  DRAW_LAYER.set(out, l);
  return out;
}
/* the layer a parsed map (or a layer's view) draws: its features are only those on it */
const drawLayerOf = (m: ParsedMap) => DRAW_LAYER.get(m) ?? (m.layers ? Math.max(0, m.layers.indexOf(m)) : 0);
const onDrawLayer = (m: ParsedMap, f: { layer?: number }) => (!m.layers && !DRAW_LAYER.has(m)) || (f.layer ?? 0) === drawLayerOf(m);

/* how long a respawn outline may stay, ms: until the ball is back (the spawn event clears it), capped at 12 s unless the
   server said the wait is longer (overtime), then that wait and a little more */
/* a powerup orb or boost pad as drawn this frame, for info on hover (Renderer.drawnOrbs): CSS px from the canvas's top left */
interface HoverPad { x: number; y: number; r: number; s: number | 'boost'; team?: number; ready?: boolean }

const ghostLife = (waitMs?: number) => Math.max(12_000, (waitMs ?? 0) + 3_000);

/* BACKDROP_CULL where canvases are drawn in software (backdropCull.ts softwareCanvas): with a GPU the fills are cheap
   and the clip and the dots' list cost more than they save (measured, chromebook-gpu) */
const cullOn = () => BACKDROP_CULL && (BACKDROP_CULL_GPU || softwareCanvas());
/* (clientPerfLive.ts BACKDROP_CACHE) the backdrop's base from a kept picture: where the canvas is drawn in software,
   and never over this many pixels (the picture is 4 bytes each) */
const baseCacheOn = () => BACKDROP_CACHE && (BACKDROP_CACHE_GPU || softwareCanvas());
const BASE_CACHE_MAX_PX = 4_000_000;
/* the context state a clip's restore would undo, put back after the culled backdrop (Renderer.culledBackdrop) */
const KEEP_STATE = ['fillStyle', 'strokeStyle', 'lineWidth', 'lineCap', 'lineJoin', 'miterLimit', 'lineDashOffset', 'globalAlpha', 'globalCompositeOperation', 'font', 'textAlign', 'textBaseline', 'direction', 'shadowBlur', 'shadowColor', 'shadowOffsetX', 'shadowOffsetY', 'imageSmoothingEnabled', 'imageSmoothingQuality', 'filter', 'letterSpacing', 'wordSpacing', 'fontKerning', 'fontStretch', 'fontVariantCaps', 'textRendering'];
export class Renderer {
  /* (swapped for a moment while paintFloor paints a 3D view's floor) */
  canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  /* 3D views (game/view3d): this frame paints only the floor (no backdrop, balls, flags standing up, roofs, names or
     arrows) into the 3D view's ground texture */
  private floorPass = false;
  /* (view3d.ts: the floor canvas's call watcher, floorDirty.ts; only during paintFloor) */
  floorTrack: FloorTrack | null = null;
  /* off-screen flag arrows drawn last frame (tests: scripts/flag-marks-e2e.mjs) */
  flagArrows = 0;
  /* Knockout (shared/knock.ts): the arena's box; the camera fits it whole, centred, instead of following your ball (a
     spectator's zoom past 1 eases back toward the ball they watch) */
  arena: { x0: number; y0: number; x1: number; y1: number } | null = null;
  /* Side-view zoom (shared/boxy.ts sideZoom, set by Play while a player sees farther than the fair view): the camera
     keeps the map in view. Along a side the map fits, it's centred; along one it doesn't, the view stops a tile past
     the edge. */
  sideFit = false;
  private sideFitCamera(vw: number, vh: number, camera: { x: number; y: number }) {
    const m = this.map!;
    const axis = (c: number, view: number, size: number) => (view >= size ? size / 2 : Math.max(view / 2 - 1, Math.min(size - view / 2 + 1, c)));
    return { x: axis(camera.x, vw, m.w), y: axis(camera.y, vh, m.h) };
  }
  private arenaFrame(W: number, H: number, camera: { x: number; y: number }) {
    const a = this.arena!;
    /* (a little short of the full height, so the round's line at the bottom and the chips at the top don't cover it) */
    const fit = Math.min(W / (a.x1 - a.x0), (H * 0.8) / (a.y1 - a.y0));
    const z = Math.max(1, this.zoom);
    const cx = (a.x0 + a.x1) / 2, cy = (a.y0 + a.y1) / 2, k = 1 - 1 / z;
    return { S: fit * z, camera: { x: cx + (camera.x - cx) * k, y: cy + (camera.y - cy) * k } };
  }
  /* 3D views: a click's world point comes from the 3D camera */
  pick3d: ((clientX: number, clientY: number) => { x: number; y: number }) | null = null;
  /* (and a floor point's spot on screen, client px with k px per tile there; null behind the camera) */
  project3d: ((x: number, y: number) => { x: number; y: number; k: number } | null) | null = null;
  /* What's this on hover (game/whatsThis.ts): while on, each frame lists the balls it drew (not the puck or egg) and where,
     in CSS px from the canvas's top left with the radius on screen (no card on balls); a 3D view fills it from its overlay. Off: nothing. */
  hoverBalls = false;
  drawnBalls = new Map<number, { x: number; y: number; r: number }>();
  /* (and, with the polish batch on: lib/polishLive.ts, the powerup orbs that are up and the boost pads, by feature
     index: s the orb's powerup code (PU_HIDDEN: a Mystery orb), or 'boost' with the pad's team) */
  drawnOrbs = new Map<number, HoverPad>();
  /* each recharging pad's, bomb's and orb's fill as drawn this frame, by feature index (scripts/sandbox-e2e.mjs) */
  featK = new Map<number, number>();
  /* (GC_FEATS) the pieces' sprite keys kept */
  private featKeys = new KeyMemo();
  /* (clientPerfLive.ts DRAW_BACKEND, drawBackend.ts) what draws this renderer's kept pictures and particle groups: the
     Canvas 2D backend; the frame's transform as it is handed over, and the particle groups' numbers, kept and refilled */
  backend: DrawBackend = canvasBackend;
  private beXf = { S: 1, rs: 1, sx: 0, sy: 0, W: 0, H: 0, dpr: 1 };
  /* (SPRITE_STORE) the scale the pieces' pictures are painted at: the frame's scale once it has stood still for a
     frame. While it eases (the whole-map view, a map's start, a watcher's zoom) the pictures already kept are drawn
     scaled, so an ease makes none of its own. Pictures are only ever shrunk far, never blown up far (a small picture
     stretched is soft): easing back in from the whole-map view, they are painted for the scale the ease ends at
     (`ahead`: kept from before, or painted a few a frame); growing to an end not known (a watcher zooming in), a
     quarter ahead each time the frame's scale passes a quarter over the pictures'. A scale that keeps moving for
     over a second and a half is caught up with now and then. */
  private zoomRs = 0;
  private zoomPrev = 0;
  private zoomSince = 0;
  private rasterScale(S: number, now: number, ahead: number) {
    if (!this.zoomRs || S === this.zoomPrev) {
      this.zoomRs = S;
      this.zoomSince = now;
    } else if (ahead) {
      if (ahead > this.zoomRs) this.zoomRs = ahead;
    } else if (S > this.zoomRs * 1.25) this.zoomRs = S * 1.25;
    else if (now < this.zoomSince) this.zoomSince = now;
    else if (now - this.zoomSince > 1500) {
      this.zoomRs = S;
      this.zoomSince = now;
    }
    this.zoomPrev = S;
    return this.zoomRs;
  }
  private dotBuf = new Float64Array(512);
  /* resting portals' whole waits, for their timers (portalTimer.ts; the 3D views read it too) */
  readonly portalWaits: PortalWaits = new Map();
  /* where portal picks show (drawRouteHint), worked out once a map and team count: exit middle, picture key, exit index */
  private routeMemo: { m: ParsedMap; teams: number; spots: { x: number; y: number; key: string; k: number; fi: number }[] } | null = null;
  private routeSpots(m: ParsedMap, teams: number) {
    if (this.routeMemo?.m === m && this.routeMemo.teams === teams) return this.routeMemo.spots;
    const spots: { x: number; y: number; key: string; k: number; fi: number }[] = [];
    for (const f of m.features) {
      if (f.type !== 'portal' || !f.route || !f.exits) continue;
      const n = f.exits.length;
      for (let k = 0; k < n; k++) {
        const x = f.exits[k].to[0] + 0.5, y = f.exits[k].to[1] + 0.5;
        if (f.route === 'turn' || f.route === 'player') spots.push({ x, y, key: `rn|${k + 1}`, k, fi: f.i });
        else {
          let ts = '';
          for (let t = 1; t <= Math.min(4, teams); t++) if ((t - 1) % n === k) ts += t;
          if (ts) spots.push({ x, y, key: `rt|${ts}`, k, fi: f.i });
        }
      }
    }
    this.routeMemo = { m, teams, spots };
    return spots;
  }
  private map: ParsedMap | null = null;
  private layer: HTMLCanvasElement | null = null;
  private layerPx = 0;
  private layerKey = '';
  /* Maps too big for one sharp canvas are drawn in pieces around the camera, over a low-res copy of the whole map.
     Pieces are cached, least recently used first out. */
  private chunked = false;
  /* the last frame's mapping from world to device pixels, for clicks (toWorld) */
  private lastXform = { S: 1, sx: 0, sy: 0 };
  /* the world point under a point on screen (client px), as of the last frame drawn */
  private rect: DOMRect | null = null;
  private rectAt = -1e9;
  private canvasRect() {
    const now = performance.now();
    if (!this.rect || now - this.rectAt > 250) {
      this.rect = this.canvas.getBoundingClientRect();
      this.rectAt = now;
    }
    return this.rect;
  }
  toWorld(clientX: number, clientY: number) {
    if (this.pick3d) return this.pick3d(clientX, clientY);
    const r = this.canvasRect();
    const { S, sx, sy } = this.lastXform;
    return { x: ((clientX - r.left) * this.dpr - sx) / S, y: ((clientY - r.top) * this.dpr - sy) / S };
  }
  /* a world point's spot on screen (client px) and px per tile there, as of the last frame drawn (game/whatsThis.ts) */
  toScreen(x: number, y: number): { x: number; y: number; k: number } | null {
    if (this.project3d) return this.project3d(x, y);
    const r = this.canvasRect();
    const { S, sx, sy } = this.lastXform;
    return { x: r.left + (x * S + sx) / this.dpr, y: r.top + (y * S + sy) / this.dpr, k: S / this.dpr };
  }
  /* (shared/clientPerfLive.ts FX_FAR) a world point this far past the view's edge, as of the last frame drawn: a
     short-lived effect there is never seen (the camera moves under 12 tiles in the second it lives). Never in a 3D
     view or a layered map's split views (their cameras are their own). */
  farOff(x: number, y: number, pad = 12): boolean {
    if (!FX_FAR || this.project3d || this.drawViews) return false;
    const { S, sx, sy } = this.lastXform;
    if (!(S > 0)) return false;
    const x0 = -sx / S, y0 = -sy / S, x1 = (this.canvas.width - sx) / S, y1 = (this.canvas.height - sy) / S;
    return x < x0 - pad || x > x1 + pad || y < y0 - pad || y > y1 + pad;
  }
  /* Replay "Show keys" (ReplayView): a small arrow pad under each ball, the pressed arrows lit. Under the ball, so
     it never covers the name above it. Drawn over the last frame, in its camera. keys: the KEY_* bits (up 1, down 2,
     left 4, right 8). */
  drawKeys(balls: { x: number; y: number; keys: number }[]) {
    const ctx = this.ctx;
    const { S, sx, sy } = this.lastXform;
    const r = 0.475 * S;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    for (const b of balls) drawKeyArrows(ctx, b.x * S + sx, b.y * S + sy, r, b.keys);
    ctx.restore();
  }
  private chunkPx = 0;
  private decorLv = -1;
  private chunkTiles = 16;
  private chunks = new Map<string, HTMLCanvasElement>();
  /* ---------- multi-layer maps (shared/mapLayers.ts) ----------
     Your layer is drawn as any map. Floors of your stack below it show darkened through its open air; floors above it
     are a see-through roof where they have floor, clearer round your ball; other planes aren't drawn, only a shimmer
     where their balls are. */
  private drawViews: ParsedMap[] | null = null;
  private layerCans: HTMLCanvasElement[] = [];
  private dimCans: HTMLCanvasElement[] = [];
  /* each layer's see-through cells (empty space and open air), as a path in tiles */
  private seeThrough: (Path2D | undefined)[] = [];
  private roofCan: HTMLCanvasElement | null = null;
  private chunkFl = 0;
  /* the map's still pictures built so far: the whole-map layer (and why: the key part that changed) and the sharp
     pieces (a bench reads them, scripts/bench/client-ab.mjs); map3d: the 3D view's map (view3d.ts buildMap) */
  staticStats = { layer: 0, chunk: 0, why: '', layerMs: 0, chunkMs: 0, map3d: 0 };
  /* the sharp pieces' own key: the layer's and the pieces' size (a size change alone builds only the pieces again) */
  private chunkKey = '';
  private artMask: ParsedMap | null = null;
  /* the layer drawn as yours */
  viewFl = 0;
  /* how layer l's things show from yours: 0 yours, 1 a floor below, 2 a floor above, 3 not at all (another plane) */
  /* The backdrop where the map's picture doesn't cover it (backdropCull.ts, shared/clientPerfLive.ts BACKDROP_CULL): the
     opaque tiles of the pictures drawn first (yours, and the floors below shown through it), from their pixels once per
     build. The clip goes again after it, keeping whatever the backdrop left set (as without the clip). */
  private cull: { key: string; grids: Map<HTMLCanvasElement, Uint8Array>; rects: Map<string, OpaqueRect[]>; reading: Set<HTMLCanvasElement> } | null = null;
  private culledBackdrop(ctx: CanvasRenderingContext2D, W: number, H: number, camera: { x: number; y: number }, S: number, sx: number, sy: number, t: number, plain?: boolean) {
    const m = this.map!, V = this.viewFl;
    if (this.cull?.key !== this.layerKey) this.cull = { key: this.layerKey, grids: new Map(), rects: new Map(), reading: new Set() };
    const pics = this.drawViews ? [...(FLOOR_ONLY ? [] : this.dimCans.filter((_, l) => l < V && this.relOf(l) === 1)), this.layerCans[V]] : [this.layer!];
    const rk = this.drawViews ? pics.map((c) => this.dimCans.indexOf(c) + ':' + this.layerCans.indexOf(c)).join(',') : '0';
    let rects = this.cull.rects.get(rk);
    if (!rects) {
      const cu = this.cull, px = this.layerPx;
      let wait = false;
      const grids = pics.filter(Boolean).map((c) => {
        let g = cu.grids.get(c);
        /* (START_LIGHT) read in idle moments (backdropCull.ts opaqueTilesLater); the whole backdrop until then */
        if (!g && START_LIGHT) {
          wait = true;
          if (!cu.reading.has(c)) {
            cu.reading.add(c);
            opaqueTilesLater(c, m.w, m.h, px, (op) => cu.grids.set(c, op));
          }
        } else if (!g) cu.grids.set(c, (g = opaqueTiles(c, m.w, m.h, px)));
        return g!;
      });
      if (wait) {
        this.backdrop(ctx, W, H, camera, S, t, plain);
        return;
      }
      cu.rects.set(rk, (rects = opaqueRects(grids, m.w, m.h)));
    }
    ctx.save();
    const clip = backdropClip(ctx, rects, S, sx, sy, W, H, this.layerPx);
    if (!clip) {
      ctx.restore();
      this.backdrop(ctx, W, H, camera, S, t, plain);
      return;
    }
    this.backdrop(ctx, W, H, camera, S, t, plain, clip === 'all');
    const k = ctx as unknown as Record<string, unknown>, keep: [string, unknown][] = KEEP_STATE.map((n) => [n, k[n]]), tf = ctx.getTransform(), dash = ctx.getLineDash();
    ctx.restore();
    for (const [n, v] of keep) if (k[n] !== v) k[n] = v;
    ctx.setTransform(tf);
    ctx.setLineDash(dash);
  }
  private relOf(l: number) {
    const m = this.map!, V = this.viewFl;
    if (l === V) return 0;
    if (isPlaneLayer(m, l) || isPlaneLayer(m, V)) return 3;
    return l < V ? 1 : 2;
  }
  /* each floor on its own (floorMix.ts): the stair's other floor this frame, or null */
  private mix: FloorMix | null = null;
  /* for the 3D view: the same, worked out from its own followed ball */
  floorMixAt(m: ParsedMap, V: number, x: number, y: number) {
    return FLOOR_ONLY ? floorMix(m, V, x, y) : null;
  }
  /* the ball the view is on: yours, else (watching) the one nearest the middle of the view, on floor V */
  private soloMix(d: DrawInput, cam: { x: number; y: number }, V: number) {
    let me: BallView | undefined;
    for (const b of d.balls) {
      if (!(b.flags & BF_ALIVE) || (b.fl ?? 0) !== V || isBigBall(b.id) || b.id === EGG_ID) continue;
      if (b.id === d.you) {
        me = b;
        break;
      }
      if (!me || (b.x - cam.x) ** 2 + (b.y - cam.y) ** 2 < (me.x - cam.x) ** 2 + (me.y - cam.y) ** 2) me = b;
    }
    return me ? floorMix(this.map!, V, me.x, me.y) : null;
  }
  /* On a stair: the floor it leads to (its cached picture, its pieces at rest and its balls) drawn over yours at mix.a,
     a full-view picture drawn once a frame and only while you're on a stair. ctx is in tile units and is left so. */
  private drawFloorMix(ctx: CanvasRenderingContext2D, d: DrawInput, mix: FloorMix, S: number, sx: number, sy: number, W: number, H: number, t: number) {
    const m = this.map!, l = mix.o;
    if (!this.layerCans[l]) return;
    const rc = (this.roofCan ??= document.createElement('canvas'));
    if (rc.width !== W || rc.height !== H) {
      rc.width = W;
      rc.height = H;
    }
    const g = rc.getContext('2d')!;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = 'source-over';
    g.globalAlpha = 1;
    g.clearRect(0, 0, W, H);
    g.imageSmoothingEnabled = true;
    g.drawImage(this.layerCans[l], sx, sy, m.w * S, m.h * S);
    g.setTransform(S, 0, 0, S, sx, sy);
    for (const f of m.features) {
      if ((f.layer ?? 0) !== l || f.type === 'spawn' || f.type === 'rally' || f.type === 'egg') continue;
      drawFeatureIdle(g, f);
    }
    for (const b of d.balls) {
      if (!(b.flags & BF_ALIVE) || isBigBall(b.id) || b.id === EGG_ID || (b.fl ?? 0) !== l) continue;
      drawBall(g, b.x, b.y, d.players.get(b.id)?.team ?? 0, b.id === d.you, b.flags, t, undefined, d.players.get(b.id)?.skin);
    }
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = mix.a;
    ctx.drawImage(rc, 0, 0);
    ctx.restore();
  }
  /* After your layer's balls: the floors above yours as a see-through roof (their floor and railings, what's on them,
     and their balls), cleared further round your ball so you see where you're going; then a shimmer where balls on
     other planes are. ctx is in tile units; it's left that way. */
  private drawRoofs(ctx: CanvasRenderingContext2D, d: DrawInput, S: number, sx: number, sy: number, W: number, H: number, t: number) {
    const m = this.map!, V = this.viewFl, R = PHYS.ballRadius;
    const ups: number[] = [];
    this.drawStairPreview(ctx, d, S, sx, sy, W, H, t);
    const alive = (b: BallView) => !!(b.flags & BF_ALIVE) && !isBigBall(b.id) && b.id !== EGG_ID;
    if (ups.length) {
      const rc = (this.roofCan ??= document.createElement('canvas'));
      if (rc.width !== W || rc.height !== H) {
        rc.width = W;
        rc.height = H;
      }
      const g = rc.getContext('2d')!;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, W, H);
      g.imageSmoothingEnabled = true;
      for (const l of ups) {
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.drawImage(this.layerCans[l], sx, sy, m.w * S, m.h * S);
        g.setTransform(S, 0, 0, S, sx, sy);
        for (const f of m.features) {
          if ((f.layer ?? 0) !== l || f.type === 'spawn' || f.type === 'rally' || f.type === 'egg') continue;
          drawFeatureIdle(g, f);
        }
        for (const b of d.balls) if (alive(b) && (b.fl ?? 0) === l) drawBall(g, b.x, b.y, d.players.get(b.id)?.team ?? 0, b.id === d.you, b.flags, t, undefined, d.players.get(b.id)?.skin);
      }
      /* clearer round your ball */
      const me = d.balls.find((b) => b.id === d.you && alive(b) && (b.fl ?? 0) === V);
      if (me) {
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.globalCompositeOperation = 'destination-out';
        const cx = sx + me.x * S, cy = sy + me.y * S;
        const gr = g.createRadialGradient(cx, cy, 0.8 * S, cx, cy, 3.4 * S);
        gr.addColorStop(0, 'rgba(0,0,0,0.7)');
        gr.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = gr;
        g.fillRect(cx - 3.5 * S, cy - 3.5 * S, 7 * S, 7 * S);
        g.globalCompositeOperation = 'source-over';
      }
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      /* its shadow on your floor first, a little down and right, then the roof itself */
      ctx.globalAlpha = 0.22;
      ctx.filter = 'brightness(0)';
      ctx.drawImage(rc, 0.18 * S, 0.3 * S);
      ctx.filter = 'none';
      ctx.globalAlpha = 0.55;
      ctx.drawImage(rc, 0, 0);
      ctx.restore();
    }
    /* balls on another plane: a faint shimmer, never the ball */
    const k = this.quiet ? 0 : t;
    for (const b of d.balls) {
      if (!alive(b) || this.relOf(b.fl ?? 0) !== 3) continue;
      const col = teamColor(d.players.get(b.id)?.team ?? 0);
      const wob = Math.sin(k * 4 + b.id) * 0.06;
      const r = R * (1.1 + wob);
      const gr = ctx.createRadialGradient(b.x, b.y, r * 0.3, b.x, b.y, r * 1.5);
      gr.addColorStop(0, withAlpha(col, 0));
      gr.addColorStop(0.6, withAlpha(col, 0.2));
      gr.addColorStop(1, withAlpha(col, 0));
      ctx.fillStyle = gr;
      ctx.beginPath();
      ctx.arc(b.x, b.y, r * 1.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.save();
      ctx.strokeStyle = 'rgba(220,235,255,0.32)';
      ctx.lineWidth = 0.035;
      ctx.setLineDash([0.12, 0.16]);
      ctx.lineDashOffset = -k * 0.5;
      ctx.beginPath();
      ctx.arc(b.x, b.y, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }
  private stairUps: { m: ParsedMap; list: { x: number; y: number; l: number }[] } | null = null;
  private peek = { k: 0, x: 0, y: 0, l: -1, at: 0 };
  private drawStairPreview(ctx: CanvasRenderingContext2D, d: DrawInput, S: number, sx: number, sy: number, W: number, H: number, t: number) {
    const m = this.map!, V = this.viewFl;
    if (FAST || this.low || !m.layers) { this.peek.k = 0; return; }
    if (this.stairUps?.m !== m) this.stairUps = { m, list: stairsOf(m).filter((q) => !isPlaneLayer(m, q.l + 1) && !isPlaneLayer(m, q.l)).map((q) => ({ x: q.x + 0.5, y: q.y + 0.5, l: q.l })) };
    const alive = (b: BallView) => !!(b.flags & BF_ALIVE) && !isBigBall(b.id) && b.id !== EGG_ID;
    /* the ball: yours, else the one nearest the middle of the view (the camera follows the ball you watch) */
    const cx = (W / 2 - sx) / S, cy = (H / 2 - sy) / S;
    let me = d.balls.find((b) => b.id === d.you && alive(b) && (b.fl ?? 0) === V);
    if (!me) for (const b of d.balls) if (alive(b) && (b.fl ?? 0) === V && (!me || (b.x - cx) ** 2 + (b.y - cy) ** 2 < (me.x - cx) ** 2 + (me.y - cy) ** 2)) me = b;
    let want = 0;
    const pk = this.peek;
    const now = performance.now(), dt = Math.min(0.1, pk.at ? (now - pk.at) / 1000 : 0);
    if (me) {
      let best: { x: number; y: number; l: number } | null = null, bd = 9;
      for (const q of this.stairUps.list) {
        if (q.l !== V) continue;
        const dd = (q.x - me.x) ** 2 + (q.y - me.y) ** 2;
        if (dd < bd) { bd = dd; best = q; }
      }
      if (best && this.layerCans[best.l + 1]) {
        const dist = Math.sqrt(bd);
        want = dist < 0.8 ? 0.92 : Math.max(0, Math.min(0.7, 0.7 * (3 - dist) / 2));
        if (pk.l !== best.l + 1 || pk.k < 0.02) { pk.x = best.x; pk.y = best.y; pk.l = best.l + 1; }
        else {
          /* (hi-refresh, PEEK_PER_SEC: a fifth of the way a 60th of a second, at any frame rate; it was a fifth a frame,
             4 times as quick at 240 Hz) */
          const k = PEEK_PER_SEC ? peekEase(dt) : 0.2;
          pk.x += (best.x - pk.x) * k;
          pk.y += (best.y - pk.y) * k;
        }
      }
    }
    pk.at = now;
    pk.k += (want - pk.k) * Math.min(1, dt * 6);
    /* (development builds: for scripts/stair-peek-e2e.mjs) */
    if (import.meta.env.DEV) (window as unknown as { __stairPeek?: typeof pk }).__stairPeek = pk;
    if (pk.k < 0.01 || pk.l < 0 || !this.layerCans[pk.l]) return;
    const rc = (this.roofCan ??= document.createElement('canvas'));
    if (rc.width !== W || rc.height !== H) { rc.width = W; rc.height = H; }
    const g = rc.getContext('2d')!;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = 'source-over';
    g.clearRect(0, 0, W, H);
    g.imageSmoothingEnabled = true;
    g.drawImage(this.layerCans[pk.l], sx, sy, m.w * S, m.h * S);
    g.setTransform(S, 0, 0, S, sx, sy);
    for (const f of m.features) {
      if ((f.layer ?? 0) !== pk.l || f.type === 'spawn' || f.type === 'rally' || f.type === 'egg') continue;
      if ((f.cx - pk.x) ** 2 + (f.cy - pk.y) ** 2 > 16) continue;
      drawFeatureIdle(g, f);
    }
    for (const b of d.balls) if (alive(b) && (b.fl ?? 0) === pk.l) drawBall(g, b.x, b.y, d.players.get(b.id)?.team ?? 0, b.id === d.you, b.flags, t, undefined, d.players.get(b.id)?.skin);
    /* only round the stairs: a soft circle */
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = 'destination-in';
    const px = sx + pk.x * S, py = sy + pk.y * S;
    const gr = g.createRadialGradient(px, py, 1.2 * S, px, py, 3.2 * S);
    gr.addColorStop(0, 'rgba(0,0,0,1)');
    gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, W, H);
    /* and never over the ball itself */
    if (me) {
      g.globalCompositeOperation = 'destination-out';
      const bx = sx + me.x * S, by = sy + me.y * S;
      const hole = g.createRadialGradient(bx, by, 0.6 * S, bx, by, 1.3 * S);
      hole.addColorStop(0, 'rgba(0,0,0,1)');
      hole.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = hole;
      g.fillRect(bx - 1.4 * S, by - 1.4 * S, 2.8 * S, 2.8 * S);
    }
    g.globalCompositeOperation = 'source-over';
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = pk.k;
    ctx.drawImage(rc, 0, 0);
    ctx.restore();
  }
  /* "Floor 2", "Plane B": a small tag at the top left, under the room's head count and the Clip row (Play.tsx
     hud-tl-row), in screen pixels */
  /* the game page shows the floor tag itself (pages/Play.tsx FloorTag), larger and with a hover list of the floors */
  floorTagHtml = false;
  private drawLayerTag(ctx: CanvasRenderingContext2D) {
    const m = this.map!, dpr = this.dpr;
    const text = layerLabel(m.def, this.viewFl);
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.font = `600 ${12 * dpr}px "Inter Variable", system-ui, sans-serif`;
    const tw = ctx.measureText(text).width;
    const plane = isPlaneLayer(m, this.viewFl);
    const x = 12 * dpr, y = 88 * dpr, h = 24 * dpr, w = tw + 30 * dpr;
    ctx.fillStyle = 'rgba(10,14,24,0.72)';
    roundRect(ctx, x, y, w, h, h / 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.14)';
    ctx.lineWidth = dpr;
    ctx.stroke();
    /* a little stack of layers (planes: side by side) with yours lit */
    const n = this.layerCans.length, ix = x + 9 * dpr, iy = y + h / 2;
    for (let i = 0; i < n; i++) {
      ctx.fillStyle = i === this.viewFl ? '#9fe3ff' : 'rgba(255,255,255,0.28)';
      if (plane) ctx.fillRect(ix + (i - (n - 1) / 2) * 3 * dpr - dpr, iy - 4 * dpr, 2 * dpr, 8 * dpr);
      else ctx.fillRect(ix - 4 * dpr, iy + ((n - 1) / 2 - i) * 3 * dpr - dpr, 8 * dpr, 2 * dpr);
    }
    ctx.fillStyle = '#e8eefc';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x + 20 * dpr, iy + 0.5 * dpr);
    ctx.restore();
  }
  /* parts: [x, y, w, h] in cells of the padded shadow, only where it can show (backdrops-01.r4) */
  private contact: { key: string; c: HTMLCanvasElement; pad: number; k: number; parts: number[] } | null = null;
  /* where the map sits this frame (draw, with the clip of culledBackdrop): the contact shadow is part of the backdrop,
     drawn before onBackdrop and inside the clip, so only the pixels the map leaves showing are touched (backdrops-01.r4:
     drawn after the clip over the whole map's rect, under the floor, it cost a scaled copy of the map's size a frame) */
  private csAt: { S: number; sx: number; sy: number } | null = null;
    private backdropEnd(ctx: CanvasRenderingContext2D, hidden: boolean) {
    const c = this.csAt;
    this.onBackdrop?.();
  }
      private groundPic(_m: ParsedMap): { c: HTMLCanvasElement; pad: number } | null {
    return null;
  }
  private seeThroughOf(l: number) {
    let p = this.seeThrough[l];
    if (p) return p;
    const v = this.drawViews![l];
    p = new Path2D();
    for (let y = 0; y < v.h; y++) for (let x = 0; x < v.w; x++) if (isVoidChar(v.grid[y][x])) p.rect(x, y, 1, 1);
    return (this.seeThrough[l] = p);
  }
  dpr = 1;
  scale = 40; /* css px per tile */
  zoom = 1;
  private particles: Particle[] = [];
  private rings: Ring[] = [];
  /* where popped balls will respawn, shown faintly until they do */
  private ghosts = new Map<number, { x: number; y: number; team: number; at: number; end: number; l?: number }>();

  /* l: the layer it comes back on (multi-layer maps); waitMs: how long until it's back, when the server said (a long
     overtime respawn), so the outline stays the whole wait */
  ghost(id: number, x: number, y: number, team: number, l?: number, waitMs?: number) {
    const at = performance.now();
    this.ghosts.set(id, { x, y, team, at, end: at + ghostLife(waitMs), ...(l ? { l } : {}) });
  }
  /* a ball the server moved at once (taking over a spare ball): its trail and roll start over where it is now */
  jumped(id: number) {
    this.hist.delete(id);
    this.trailK.delete(id);
    this.heading.delete(id);
    this.rolls.delete(id);
  }
  clearGhost(id: number) {
    this.ghosts.delete(id);
  }
  /* an outline set each frame from a recording (the replay viewer, client/game/replayExtras.ts): ageMs is how long it's
     been showing in replay time, so its fade and pulse follow playback, paused or seeking */
  ghostAt(id: number, x: number, y: number, team: number, l: number | undefined, ageMs: number) {
    const now = performance.now();
    this.ghosts.set(id, { x, y, team, at: now - ageMs, end: now + 5000, ...(l ? { l } : {}) });
  }
  private trails = new Map<number, number>(); /* ball id → effect end time */
  /* how far each ball has rolled, for the turning texture (sa: the sim's own angle, its spin BallView.w added up frame by
     frame, for a classic texture pack's ball) */
  private rolls = new Map<number, { x: number; y: number; phase: number; ux: number; uy: number; spin: number; w: number; sa: number }>();

  subpixel = false;
  private shift = { x: 0, y: 0, lx: NaN, ly: NaN, still: 0 };
  private subpixelShift(fx: number, fy: number, ox: number, oy: number, dt: number) {
    const sh = this.shift;
    /* moving: faster than STILL_PX_S device pixels a second (a ball creeping to a stop under that reads as still, and a
       whole-pixel step once a second or so can't be seen; with a per-frame test it stayed between pixels for seconds) */
    const moving = Number.isNaN(sh.lx) || Math.hypot(ox - sh.lx, oy - sh.ly) > STILL_PX_S * Math.max(dt, 1 / 240);
    sh.lx = ox;
    sh.ly = oy;
    if (moving) {
      sh.still = 0;
      sh.x = fx;
      sh.y = fy;
    } else {
      sh.still += dt;
      /* (still for a moment: back to whole pixels, gently) */
      if (sh.still > 0.1) {
        const k = Math.exp(-dt / 0.06);
        sh.x = Math.abs(sh.x * k) < 0.02 ? 0 : sh.x * k;
        sh.y = Math.abs(sh.y * k) < 0.02 ? 0 : sh.y * k;
      }
    }
    return sh;
  }
  /* lowLatency: the game page's canvas (shared/frameLive.ts LOW_LATENCY_CANVAS): frames reach the screen without
     waiting for the page's compositor where the browser supports it */
  constructor(canvas: HTMLCanvasElement, opts?: { lowLatency?: boolean }) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', opts?.lowLatency ? { alpha: false, desynchronized: true } : { alpha: false })!;
  }

  setMap(map: ParsedMap, keepPictures = false) {
    const keep = keepPictures && keepsPictures(this.map?.def, map.def, !!this.layer);
    this.checkpoints = new Set();
    this.map = map;
    this.arena = isKnockDef(map.def) ? knockArena(map) : null;
    /* its cannons' barrels turn live (pieceArt.ts), so the map layer leaves them out */
    markLivePieces(map);
    /* (and its free belts run live, objectArt.ts) */
    markLiveObjects(map);
    for (const v of map.layers ?? []) markLiveObjects(v);
    /* (and its hazards move and switch live, trapArt.ts) */
    markLiveTraps(map);
    for (const v of map.layers ?? []) markLiveTraps(v);
    /* a multi-layer map: one picture per layer (stacked floors with their open air left out) */
    this.drawViews = isLayered(map) ? map.layers!.map((v, l) => (l && !isPlaneLayer(map, l) ? airView(v, l) : v)) : null;
    /* the tops of stairs up from below and the feet of stairs down from above, so the way back shows */
    if (this.drawViews) {
      const views = map.layers!;
      this.drawViews.forEach((v, l) => {
        const ends = stairEnds((i) => views[i]?.grid, l);
        STAIR_ENDS.set(v, ends);
        if (!l) STAIR_ENDS.set(map, ends);
      });
    }
    for (const v of map.layers ?? []) markLivePieces(v);
    /* (map art's wall cut is keyed on the map it was cut by, mapArt.ts maskId: the same map's first parse keeps it) */
    if (!keep) this.artMask = map;
    if (!keep) {
      this.layerCans = [];
      this.dimCans = [];
      this.seeThrough = [];
      this.layerKey = '';
    }
    this.viewFl = 0;
    this.heat = new Float32Array((map.layers?.length ?? 1) * map.w * map.h);
    this.heatTeam = new Uint8Array((map.layers?.length ?? 1) * map.w * map.h);
    this.hot = [];
    this.hist.clear();
    this.wallHits = [];
    this.splats = [];
    this.particles = [];
    this.rings = [];
    this.ghosts.clear();
    /* map art (mapArt.ts): cleaned once here, since everyone in a game draws what the maker sent */
    this.art.setArt(map.def.art ? cleanArt(map.def.art, map.w, map.h, map.layers?.length ?? 1) : null, map.w, map.h);
    /* map hints (shared/mapHints.ts): arrows, marks and guide lines, a look only */
    this.hintKey = hintKeyOf(map.def.art);
    this.hintSrc = this.hintKey ? map.def.art : undefined;
    this.hintsRead = null;
  }

  resize() {
    const r = this.canvas.getBoundingClientRect();
    /* a canvas with no size is hidden (a game kept behind another page, lib/gameKeep.ts: display none): it keeps the
       size it had. Sizing to 0 left a 0 scale on a 0 by 0 canvas, and the first frame back with the whole-map view on
       divided 0 by 0 (scripts/kept-canvas-e2e.mjs) */
    if (r.width < 1 || r.height < 1) return;
    this.rect = r;
    this.rectAt = performance.now();
    this.dpr = Math.min(window.devicePixelRatio || 1, this.auto.pixels || (SOFT_DPR1 && softwareCanvas()) || this.quality === 'low' ? 1 : this.quality === 'medium' ? 1.5 : 2.5) * this.auto.scale;
    this.canvas.width = Math.round(r.width * this.dpr);
    this.canvas.height = Math.round(r.height * this.dpr);
    this.scale = viewScale(r.width, r.height, this.zoom);
    /* (fxTiers.ts LOW_INT_SCALE) Low: a whole number of device pixels a tile, rounded up (never more of the map in view),
       so the map's picture, made at whole pixels a tile, is copied 1:1 instead of resampled */
    if (LOW_INT_SCALE.on && this.quality === 'low') { const s = this.scale * this.dpr; if (s >= 4) this.scale = Math.ceil(s - 1e-3) / this.dpr; }
  }

  private ensureLayer() {
    const m = this.map!;
    const sharp = Math.max(1, Math.min(96, Math.floor(this.scale * this.dpr)));
    const fits = Math.max(1, Math.floor(LAYER_MAX / Math.max(m.w, m.h)));
    const chunked = sharp > fits * 1.2;
    /* under the pieces, a small copy is plenty */
    const want = chunked ? Math.max(1, Math.floor(LAYER_MAX / 2 / Math.max(m.w, m.h))) : Math.min(sharp, fits);
    DECO.low = this.quality === 'low' || this.auto.detail;
    const autoLv = mapAutoLevel(m.def);
    const dm = !mapDecorOff(m.def) && (decorItemsOf(m.def).length > 0 || autoLv > 0) && GRAV_DECOR.on && DECO.decor && !TPG && fxOn('decor', this.quality) && !this.auto.detail ? decorMod() : null;
    this.decorLv = dm ? (fxOn('decorLive', this.quality) && !this.quiet && !motionReduced() ? (this.quality === 'high' ? 2 : 1) : 0) : -1;
    const season = '';
    if (dm) { dm.DECOR_OPTS.auto = autoLv > 0; dm.DECOR_OPTS.full = autoLv === 2; dm.DECOR_OPTS.season = season; }
    /* (pieces: a size change, Auto's pixel steps, keeps the low-res layer and builds only the pieces, staticPics.ts) */
    /* (fxTiers.ts ART_BAKE: 0 none, 1 still art, 2 art with effects; the frame then leaves those layers out) */
    this.artBake = ART_BAKE.on && this.quality !== 'high' && this.artOn && this.art.has && !this.drawViews ? (!this.quiet && !FAST ? 2 : 1) : 0;
    /* (map hints, hintArt.ts: the still ones are part of the picture on every setting; fxTiers.ts hintBob: the bobbing
       ones are left out of it and drawn each frame on Medium and High, without Reduce motion or Fewer effects) */
    this.hintBob = fxOn('hintBob', this.quality) && !this.quiet && !FAST && !motionReduced();
    this.hintBake = this.hints && this.hintsOn && !this.drawViews && hintMod() ? `${this.hintKey}${this.hintBob ? 'b' : ''}` : '';
    const keys = picKeys(m.def.id, want, sharp, chunked, `${packKey}:${TPG ? 1 : 0}:${decoKey()}:${FAST ? 1 : 0}:${this.decorLv}:${season}:${autoLv}:${this.artBake}:${this.hintBake}`);
    const key = keys.layer;
    /* (a multi-layer map's big pieces are of the layer you're on) */
    if (this.drawViews && this.chunkFl !== this.viewFl) {
      this.chunkFl = this.viewFl;
      this.chunks.clear();
    }
    const plan = picPlan({ layer: this.layerKey, chunk: this.chunkKey, built: !!this.layer }, keys);
    if (plan === 'chunks') this.sizeChunks(keys.chunk, sharp, chunked);
    if (plan !== 'all') return;
    if (this.staticStats.layer < 40) { const a = this.layerKey.split(':'), b = key.split(':'); this.staticStats.why += b.map((v, i) => (v !== a[i] ? `${i}:${a[i]}>${v}` : '')).filter(Boolean).join(',') + ';'; }
    this.staticStats.layer++;
    const t0 = performance.now();
    this.layerKey = key;
    this.layerPx = want;
    this.sizeChunks(keys.chunk, sharp, chunked);
    const c = this.layer ?? document.createElement('canvas');
    c.width = m.w * want;
    c.height = m.h * want;
    const g = c.getContext('2d')!;
    DECOR_PASS = dm && this.decorLv >= 0 ? { mod: dm, lv: this.decorLv } : null;
    drawStatic(g, m, want, true);
    this.bakeArt(g, m, want, 0, 0, c.width, c.height);
    this.bakeHints(g, want, 0, 0, m.w, m.h);
    this.layer = c;
    bumpPic(c);
    if (this.drawViews) this.layerCans = this.drawViews.map((v, l) => {
      if (!l) return c;
      const lc = this.layerCans[l] ?? document.createElement('canvas');
      lc.width = m.w * want;
      lc.height = m.h * want;
      drawStatic(lc.getContext('2d')!, v, want, true);
      bumpPic(lc);
      return lc;
    });
    DECOR_PASS = null;
    /* each layer darkened, for when it shows below yours */
    if (this.drawViews) this.dimCans = this.layerCans.map((lc, l) => {
      const dc = this.dimCans[l] ?? document.createElement('canvas');
      dc.width = lc.width;
      dc.height = lc.height;
      const dg = dc.getContext('2d')!;
      dg.globalCompositeOperation = 'source-over';
      dg.clearRect(0, 0, dc.width, dc.height);
      dg.drawImage(lc, 0, 0);
      dg.globalCompositeOperation = 'source-atop';
      dg.fillStyle = 'rgba(4,8,18,0.5)';
      dg.fillRect(0, 0, dc.width, dc.height);
      dg.globalCompositeOperation = 'source-over';
      return dc;
    });
    this.staticStats.layerMs = performance.now() - t0;
  }
  /* (fxTiers.ts ART_BAKE) the still floor art into a map picture or piece whose top left is tile (x0, y0), px a tile */
  private artBake = 0;
  private artBaked = (L: ArtLayer) => bakesWithMap(L, this.artBake === 2);
  private bakeArt(g: CanvasRenderingContext2D, m: ParsedMap, px: number, x0: number, y0: number, w: number, h: number) {
    if (!this.artBake) return;
    const fx = this.artBake === 2;
    this.art.draw(g, 'under', { S: px, sx: -x0 * px, sy: -y0 * px, W: w, H: h, t: 0, fx, floor: 0, layered: false, mask: this.artMask ?? m, eager: true, still: true, hidden: (L) => !bakesWithMap(L, fx) });
  }
  /* map hints (hintArt.ts) into a map picture or piece whose top left is tile (x0, y0) and bottom right (x1, y1) */
  private hintKey = '';
  private hintSrc: unknown;
  private hintsRead: Hints | null = null;
  /* the map's hints, read by the drawing module once it is in (null till then, and for a map without) */
  private get hints(): Hints | null {
    if (!this.hintSrc || this.hintsRead) return this.hintsRead;
    const hm = hintMod();
    if (hm) { this.hintsRead = hm.hintsOf(this.hintSrc as { layers?: unknown }); if (!this.hintsRead) this.hintSrc = undefined; }
    return this.hintsRead;
  }
  private hintsOn = true;
  private hintBob = false;
  private hintBake = '';
  /* Settings: Map hints */
  setMapHints(on: boolean) { this.hintsOn = on; }
  /* (tests and the FPS check) hints drawn in the last frame, in the last picture or piece, and the time spent baking */
  hintStats = { frame: 0, baked: 0, bakeMs: 0 };
  private bakeHints(g: CanvasRenderingContext2D, px: number, x0: number, y0: number, x1: number, y1: number) {
    if (!this.hintBake || !this.hints || !HINTS) return;
    g.save();
    g.setTransform(px, 0, 0, px, -x0 * px, -y0 * px);
    const t0 = performance.now();
    this.hintStats.baked = HINTS.drawHints(g, this.hints, { t: 0, bob: this.hintBob, part: 'still', view: { x0, y0, x1, y1 } });
    this.hintStats.bakeMs += performance.now() - t0;
    g.restore();
  }
  private sizeChunks(chunkKey: string, sharp: number, chunked: boolean) {
    this.chunkKey = chunkKey;
    this.chunked = chunked;
    this.chunkPx = sharp;
    this.chunkTiles = Math.max(4, Math.floor(1024 / sharp));
    this.chunks.clear();
  }

  /* (lite, fxTiers.ts LITE_TILES) the low-res picture drawn here for each piece not built yet, instead of whole under them all,
     and one piece built a frame; false when the view holds too many pieces (the caller then draws the whole picture) */
  private drawChunks(ctx: CanvasRenderingContext2D, m: ParsedMap, S: number, sx: number, sy: number, W: number, H: number, lite = false): boolean {
    const T = this.chunkTiles;
    const cx0 = Math.max(0, Math.floor(-sx / S / T)), cy0 = Math.max(0, Math.floor(-sy / S / T));
    const cx1 = Math.min(Math.ceil(m.w / T) - 1, Math.floor((W - sx) / S / T)), cy1 = Math.min(Math.ceil(m.h / T) - 1, Math.floor((H - sy) / S / T));
    /* zoomed far out the low-res copy is sharp enough */
    if ((cx1 - cx0 + 1) * (cy1 - cy0 + 1) > CHUNK_VISIBLE_MAX) return false;
    let built = 0;
    const most = lite ? 1 : 4, L = this.layerPx;
    for (let cy = cy0; cy <= cy1; cy++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        const k = `${cx},${cy}`;
        let c = this.chunks.get(k);
        if (c) this.chunks.delete(k);
        else {
          /* a few new pieces per frame; the low-res copy shows until the rest arrive */
          const x0 = cx * T, y0 = cy * T, x1 = Math.min(m.w, x0 + T), y1 = Math.min(m.h, y0 + T);
          if (built >= most) {
            if (lite) {
              const l = sx + Math.round(x0 * S), t = sy + Math.round(y0 * S);
              ctx.drawImage(this.layer!, x0 * L, y0 * L, (x1 - x0) * L, (y1 - y0) * L, l, t, sx + Math.round(x1 * S) - l, sy + Math.round(y1 * S) - t);
            }
            continue;
          }
          built++;
          this.staticStats.chunk++;
          const t0 = performance.now();
          if (this.chunks.size >= CHUNK_CACHE_MAX) {
            const old = this.chunks.keys().next().value!;
            c = this.chunks.get(old);
            this.chunks.delete(old);
          }
          c ??= document.createElement('canvas');
          c.width = (x1 - x0) * this.chunkPx;
          c.height = (y1 - y0) * this.chunkPx;
          DECOR_PASS = DECOR && this.decorLv >= 0 ? { mod: DECOR, lv: this.decorLv } : null;
          drawStatic(c.getContext('2d')!, this.drawViews?.[this.viewFl] ?? m, this.chunkPx, true, { x0, y0, x1, y1 });
          DECOR_PASS = null;
          this.bakeArt(c.getContext('2d')!, m, this.chunkPx, x0, y0, c.width, c.height);
          this.bakeHints(c.getContext('2d')!, this.chunkPx, x0, y0, x1, y1);
          bumpPic(c);
          this.staticStats.chunkMs += performance.now() - t0;
        }
        this.chunks.set(k, c);
        /* whole-pixel edges so neighbouring pieces meet without seams (the camera's sub-pixel part, in sx and sy, is the
           same for every piece, so they still meet exactly) */
        const l = sx + Math.round(cx * T * S), t = sy + Math.round(cy * T * S);
        const r = sx + Math.round(Math.min(m.w, (cx + 1) * T) * S), b = sy + Math.round(Math.min(m.h, (cy + 1) * T) * S);
        ctx.drawImage(c, l, t, r - l, b - t);
      }
    }
    return true;
  }
  private placeCan: { c: HTMLCanvasElement; key: string; ck: string; k: number; S: number; held: number; p: object; m: boolean; kit: boolean; light: boolean } | null = null;
  private placePic(ctx: CanvasRenderingContext2D, p: { w: number; h: number; items: [string, number, number][]; yard?: { w: number; h: number; items: [string, number, number][] } }, S: number, moving = true) {
    const kit = undefined, pc = this.placeCan, PW = p.w + (p.yard ? p.yard.w + 1 : 0);
    const cap = Math.min(4096 / (PW + 4), 4096 / (p.h + 4)), want = Math.min(S, cap);
    /* (the same home, pieces, kit and pack as the last frame: no key made unless the place object changed) */
    const same = !!pc && pc.m === moving && pc.kit === !!kit && pc.light === COLORS.light && (pc.p === p || pc.ck === placeKey(p, moving, !!kit));
    if (same) {
      pc.held = S === pc.S ? pc.held + 1 : 0;
      pc.S = S;
      pc.p = p;
      if (pc.k >= want && pc.k <= want * 1.3 && (pc.k === want || pc.held < 10)) return ctx.drawImage(pc.c, -2, -2, PW + 4, p.h + 4);
    }
    if (!kit) {}
    const k = same && pc.held < 10 && want > pc.k ? Math.min(cap, want * 1.15) : want;
    const c = pc?.c ?? document.createElement('canvas');
    c.width = Math.ceil((PW + 4) * k);
    c.height = Math.ceil((p.h + 4) * k);
    const g = c.getContext('2d')!;
    g.setTransform(k, 0, 0, k, 2 * k, 2 * k);
    
    bumpPic(c);
    const ck = placeKey(p, moving, !!kit);
    this.placeCan = { c, key: `${k.toFixed(2)}:${ck}`, ck, k, S, held: same ? pc.held : 0, p, m: moving, kit: !!kit, light: COLORS.light };
    ctx.drawImage(c, -2, -2, PW + 4, p.h + 4);
  }
  /* Floor that answers back: each tile a ball rolls over lights up in its team's color and fades. */
  private heat = new Float32Array(0);
  private heatTeam = new Uint8Array(0);
  /* the cells with any heat, so a frame visits those instead of the whole map (a big map has 600k cells) */
  private hot: number[] = [];
  /* where each ball has been lately, for trails */
  private hist = new Map<number, { x: number; y: number; at: number }[]>();
  /* the balls drawn last frame */
  private prevIds = new Set<number>();
  /* (clientPerfLive.ts GC_DRAW) what drawFrame refills each frame instead of making anew: the other set of balls seen,
     the balls on the floor drawn, the balls in height order, the water's, sand's, bands' and motion pieces' inputs (their
     helpers read this frame's map and draw input from gcFrame), and each hover ball's spot */
  private spareIds = new Set<number>();
  private gcOnFloor: BallView[] = [];
  private gcOrder: BallView[] = [];
  private gcFrame: { m: ParsedMap | null; layered: boolean; d: DrawInput | null } = { m: null, layered: false, d: null };
  private gcView = (fl: number) => (this.gcFrame.layered ? layerView(this.gcFrame.m!, fl) : this.gcFrame.m!);
  private gcWater: WaterFrame = {
    m: null as unknown as ParsedMap, view: this.gcView, side: false, balls: [], alive: (b) => !!(b.flags & BF_ALIVE), cam: { x: 0, y: 0 }, fx: false, low: false, light: false,
    trail: (id) => (this.gcFrame.d!.players.get(id)?.trail ?? 'none') !== 'none',
  };
  private gcSand: SandFrame = { m: null as unknown as ParsedMap, view: this.gcView, side: false, balls: [], alive: (b) => !!(b.flags & BF_ALIVE), inView: () => false, fx: false, now: 0 };
  private gcStretch: StretchFrame = { m: null as unknown as ParsedMap, layered: false, layer: 0, balls: [], cam: { x: 0, y: 0 }, fx: false, now: 0 };
  private gcPieces: PieceLiveOpts = { now: 0, quiet: false, you: 0, color: (id) => teamColor(this.gcFrame.d!.players.get(id)?.team ?? 0), inView: () => false, floor: false };
  private gcSpots = new Map<number, { x: number; y: number; r: number }>();
  /* mud: how muddy each ball is (0 to 1), and the tracks balls leave */
  private mud = new Map<number, number>();
  /* water (waterArt.ts): splashes, ripples and wakes, and how wet each ball is */
  private water = new WaterFx();
  /* glass effects (ctFx.ts) */
  readonly ctFx = new CtFx();
  /* sand (sandArt.ts): grains, tracks and craters, and how sunk each ball is */
  private sand = new SandFx();
  /* elastic bands and sticky strands (stretchArt.ts) */
  private stretch = new StretchFx();
  /* map art (mapArt.ts), and Settings: Map art */
  readonly art = new ArtRenderer();
  private artOn = true;
  setMapArt(on: boolean) {
    this.artOn = on;
  }
  /* grab shield per ball: when it came on, and when it went off (0 while on), so it can ease in and out */
  private shields = new Map<number, { on: number; off: number }>();
  /* (l: the floor each is on, multi-layer maps) */
  private tracks: { x: number; y: number; at: number; a: number; dx: number; dy: number; ice?: boolean; l: number }[] = [];
  private heading = new Map<number, number>();
  private trackAt = new Map<number, { x: number; y: number }>();
  /* balls knocking walls: a ripple where they hit */
  private wallHits: { x: number; y: number; at: number; k: number; rubber?: boolean; l?: number }[] = [];
  /* the gravity powerups' moments per ball (Play sets them from 'gpu' events): what and when, for their effect */
  gpFx = new Map<number, { k: 'air' | 'wall' | 'jet' | 'pound'; at: number }>();
  /* the jump marker under your ball (powerArt.ts JumpMark) */
  private jumpMark = new JumpMark();
  /* the marks under each ball, laid out by one rule (ballStack.ts); this frame's meter and spare tag tops by ball, for
     the passes that draw them later */
  private stack = new BallStack();
  private meterTops = new Map<number, number>();
  private tagTops = new Map<number, number>();
  /* gravity maps: the checkpoints you've unlocked (feature indices), drawn lit in your color */
  checkpoints = new Set<number>();
  /* when each bumper last had a ball on it (performance.now ms), for its flash */
  private bumped = new Map<number, number>();

  /* The air rushing out of a popped ball, timed like the genre's reference game: a burst of 16 puffs 22.5° apart,
     every 0.08 s for 0.17 s (three waves), each living 0.4 s, slowing from 7.5 to 2.5 tiles/s, shrinking from full
     size to nothing and fading from 0.15 to 0, the ball's color to white. */
  private puffs: { x: number; y: number; vx: number; vy: number; born: number; color: string; an: FxAnchor | null; l?: number }[] = [];
  airburst(x: number, y: number, color: string) {
    if (hidden()) return;
    const now = performance.now(), an = this.fxAnchor;
    for (let wave = 0; wave < 3; wave++) {
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2;
        this.puffs.push({ x, y, vx: Math.cos(a), vy: Math.sin(a), born: now + wave * 80, color, an });
      }
    }
    if (this.puffs.length > 600) this.puffs.splice(0, this.puffs.length - 600);
  }

  /* Portal puffs (portalPuff.ts): a cloud where a ball comes out of a portal (big) and where it went in (small, not on
     Low), from the room's 'portal' event (Play.tsx). Only where the spot is in the picture: inside the game's box (fair
     view) or, in a 3D view, on screen. l: the floor it is on (multi-layer maps) */
  readonly clouds = new Clouds();
  portalPuff(x: number, y: number, color: string, big: boolean, l?: number) {
    if (hidden() || (!big && this.low) || !this.inPicture(x, y)) return;
    this.clouds.add({ x, y, born: performance.now(), big, tone: dustTone(color), seed: Math.random() * Math.PI * 2, ...(l ? { l } : {}) });
  }
  private inPicture(x: number, y: number) {
    if (this.project3d) {
      const s = this.project3d(x, y), r = this.canvasRect();
      return !!s && s.x >= r.left && s.x <= r.left + r.width && s.y >= r.top && s.y <= r.top + r.height;
    }
    const { S, sx, sy } = this.lastXform;
    if (!(S > 0)) return false;
    const px = sx + x * S, py = sy + y * S;
    return px >= 0 && px <= this.canvas.width && py >= 0 && py <= this.canvas.height;
  }

  private drawPuffs(ctx: CanvasRenderingContext2D, now: number) {
    const LIFE = 400;
    if (GC_FX) {
      /* (the live ones moved down in place, in order, instead of a new list a frame) */
      const ps = this.puffs;
      let j = 0;
      for (let i = 0; i < ps.length; i++) if (now - ps[i].born < LIFE) ps[j++] = ps[i];
      ps.length = j;
    } else this.puffs = this.puffs.filter((p) => now - p.born < LIFE);
    const layered = !!this.drawViews, V = this.viewFl;
    const ps = this.puffs;
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i];
      const age = now - p.born;
      if (age < 0) continue;
      if (layered && p.l !== undefined && p.l !== V) continue;
      const u = age / LIFE;
      /* 7.5 tiles/s slowing to 2.5: distance is the integral */
      const d = (7.5 * u - 2.5 * u * u) * (LIFE / 1000);
      const x = p.x + p.vx * d, y = p.y + p.vy * d;
      const r = 0.3 * (1 - u);
      if (r <= 0.005) continue;
      const c = mix(p.color, '#ffffff', u);
      const gr = ctx.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, withAlpha(c, 0.15 * (1 - u)));
      gr.addColorStop(1, withAlpha(c, 0));
      ctx.fillStyle = gr;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
  }

  /* A pop: a spray of pixel bits in the ball's color, and a splat left on the floor that fades over a few seconds. */
  private splats: { at: number; mark: SplatMark; a: number; style: string; tp?: { c: HTMLCanvasElement; x: number; y: number } | null; life?: number; l?: number; x?: number; y?: number; ib?: boolean }[] = [];
        /* (edge fade, edgeFade.ts) is a source at map point (x, y) inside the game box, as the last frame drew it */
  private efSrc(x: number, y: number) {
    const xf = this.lastXform;
    return this.ef.inBox(xf.sx + x * xf.S, xf.sy + y * xf.S);
  }
  /* (edge fade) the strips a thing at map point (x, y) reaches, `reach` tiles round it (its source already in the box) */
  private efAt(x: number, y: number, reach: number) {
    if (!this.ef.on) return 0;
    const xf = this.lastXform;
    return this.ef.near(xf.sx + x * xf.S, xf.sy + y * xf.S, 0, reach * xf.S, false);
  }
  /* style: the pop effect; splatStyle: the floor mark (SPLATS); vx, vy: how the ball was moving, when known */
  /* l: the floor the pop was on (multi-layer maps; the ground when missing): its mark and effects show on that floor only */
  splat(x: number, y: number, color: string, reduce = false, style = 'classic', splatStyle = 'classic', vx = 0, vy = 0, l?: number) {
    if (hidden()) return;
    const fl = this.drawViews ? l ?? 0 : undefined;
    const p0 = this.particles.length, r0 = this.rings.length, f0 = this.puffs.length, s0 = this.spawnFx.length;
    const light = lighten(color, 0.35);
    /* a pop effect from the store or the degree track; reduced effects and slow frames keep Classic's minimal version */
    const far = this.farOff(x, y);
    const fancy = !reduce && !far && !this.low && !this.fxOff.pops && style !== 'classic' && this.popFx(x, y, color, style);
    if (!reduce && !far && !fancy && !this.fxOff.pops) {
      this.airburst(x, y, color);
      for (let i = 0; i < 12; i++) {
        const a = Math.random() * Math.PI * 2, sp = 2 + Math.random() * 4;
        this.particles.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 0, max: 0.35 + Math.random() * 0.35, color: i % 4 ? color : light, size: 0.06 + Math.floor(Math.random() * 2) * 0.03, square: true });
      }
    }
    if (fl !== undefined) {
      for (let i = p0; i < this.particles.length; i++) this.particles[i].l = fl;
      for (let i = r0; i < this.rings.length; i++) this.rings[i].l = fl;
      for (let i = f0; i < this.puffs.length; i++) this.puffs[i].l = fl;
      for (let i = s0; i < this.spawnFx.length; i++) this.spawnFx[i].l = fl;
    }
    /* Splats off: no floor mark */
    if (this.fxOff.splats) return;
    /* the floor mark, in the player's splat design (splats.ts); paint pops throw extra spatter */
    const mark = (SPLAT_POOL ? pooledSplat : makeSplat)(x, y, color, splatStyle, reduce || this.low || (SPLAT_TRIM && this.fxTrim) || this.auto.splats, vx, vy, fancy && style === 'paint');
    const tps = tpSheets(packId), tpc = tps && splatStyle === 'classic' ? tpSplat(tps, color === COLORS.red ? TEAM_RED : color === COLORS.blue ? TEAM_BLUE : 0) : null;
    const tp = tpc ? { c: tpc, x, y } : null;
    const entry = { at: performance.now(), mark, a: splatStyle === 'pixel' ? 0.8 : 1, style: splatStyle, tp, l: fl, x, y, ib: this.efSrc(x, y) };
    this.splats.push(entry);
    if (this.splats.length > 40) this.splats.shift();
    return entry;
  }

  /* Eggball: a thrown egg smashed on a wall at (x, y), the wall facing (nx, ny): a burst of white and yolk off the wall
     and a mark there that fades in a few seconds. */
  eggSplat(x: number, y: number, nx: number, ny: number, speed: number, reduce = false) {
    if (hidden()) return;
    const k = Math.min(1, speed / 14);
    if (!reduce && !this.low) {
      for (let i = 0; i < 10; i++) {
        const a = Math.atan2(ny, nx) + (Math.random() - 0.5) * 2.4, sp = (1.5 + Math.random() * 3.5) * (0.5 + k * 0.5);
        this.particles.push({ x: x + nx * 0.1, y: y + ny * 0.1, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 0, max: 0.25 + Math.random() * 0.3, color: i % 3 ? '#fff6e0' : '#f7b52c', size: 0.05 + Math.random() * 0.04 });
      }
    }
    this.splats.push({ at: performance.now(), mark: makeEggSplat(x, y, nx, ny, speed, reduce || this.low), a: 1 / (COLORS.light ? 0.68 : 0.6), style: 'egg', life: 4500, x, y, ib: this.efSrc(x, y) });
    if (this.splats.length > 40) this.splats.shift();
  }

  /* The egg toss (eggToss.ts) this frame: eggs move on (a ball in the way takes one), each landing a tiny burst (not
     with Fewer effects, Low quality or Auto's trims), then the splats on balls over them. */
  private eggToss(ctx: CanvasRenderingContext2D, d: DrawInput, hide: (id: number) => boolean) {
    const now = performance.now(), R = PHYS.ballRadius;
    const size = (b: { flags: number }) => R * sizeOf(b.flags);
    const alive = (b: { flags: number }) => (b.flags & BF_ALIVE) !== 0;
    this.eggs.guard = this.eggGuard;
    this.eggs.step(now, d.balls, alive, size, hide);
    if (this.eggs.landed.length && !this.quiet && !this.fxTrim && !this.auto.particles && !hidden()) {
      for (const h of this.eggs.landed) {
        const base = h.k === 'floor' ? Math.random() * Math.PI * 2 : Math.atan2(h.ny, h.nx);
        for (let i = 0; i < 6; i++) {
          const a = base + (Math.random() - 0.5) * (h.k === 'floor' ? 6.3 : 2.2), sp = 1.2 + Math.random() * 2.2;
          this.particles.push({ x: h.x, y: h.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 0, max: 0.2 + Math.random() * 0.2, color: i % 3 ? '#fff6e0' : '#f7b52c', size: 0.04 + Math.random() * 0.03 });
        }
      }
    }
    if (!this.floorPass) this.eggs.drawOnBalls(ctx, d.balls, now, size, hide, this.quiet);
  }

  /* a guessed pop that didn't happen: take its floor mark back */
  removeSplat(entry: unknown) {
    const i = this.splats.indexOf(entry as (typeof this.splats)[number]);
    if (i >= 0) this.splats.splice(i, 1);
  }

  /* Pop effects other than Classic. Short (all gone within 0.8 s), and none outlines the spot where the ball was:
     rings start well outside it, everything else flies off. Returns false for an unknown style (Classic is used). */
  private popFx(x: number, y: number, color: string, style: string) {
    const R = PHYS.ballRadius;
    const light = lighten(color, 0.35);
    const P = this.particles;
    const out = (n: number, s0: number, s1: number, f: (i: number, a: number, sp: number) => Partial<Particle>) => {
      for (let i = 0; i < n; i++) {
        const a = Math.random() * Math.PI * 2, sp = s0 + Math.random() * (s1 - s0);
        P.push({ x: x + Math.cos(a) * R * 0.5, y: y + Math.sin(a) * R * 0.5, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 0, max: 0.5, color, size: 0.06, ...f(i, a, sp) });
      }
    };
    switch (style) {

      case 'confetti': {
        const cols = [color, '#ffffff', '#ffe680', '#8ff0cf', '#ffb0de'];
        out(30, 2.5, 6.5, (i) => ({ square: i % 2 === 0, max: 0.5 + Math.random() * 0.25, color: cols[i % cols.length], size: 0.05 + Math.random() * 0.04 }));
        return true;
      }


    }
    return false;
  }
  private timedFx(x: number, y: number, color: string, style: string) {
    this.spawnFx.push({ x, y, color, style, born: performance.now(), seed: Math.random() * 1000, a: this.fxAnchor });
    if (this.spawnFx.length > 40) this.spawnFx.shift();
  }

  
  /* the map's boost and item pads, which marks keep clear of too */
  private padsFor: ParsedMap | null = null;
  private pads: { x: number; y: number; r: number }[] = [];
  /* (`age`: ms the mark has already been there, for a replay that seeks into one) */
  private padsOf(m: ParsedMap) {
    if (this.padsFor !== m) {
      this.padsFor = m;
      this.pads = [...boostPadsOf(m.def).map((p) => ({ x: p.x, y: p.y, r: p.big ? 0.92 : 0.5 })), ...itemPadsOf(m.def).map((p) => ({ x: p.x, y: p.y, r: 0.5 }))];
    }
    return this.pads;
  }
  /* an egg splat that would reach a protected piece or pad shows only for a moment (eggToss.ts eggNear) */
  private eggGuard = (x: number, y: number, r: number) => {
    const m = this.map;
    return !!m && eggNear(m.features, this.padsOf(m), x, y, r);
  };
  
  /* splats left by pops */
  private drawSplats(ctx: CanvasRenderingContext2D, now: number) {
    this.splats = this.splats.filter((s) => now - s.at < (s.life ?? 9000));
    const layered = !!this.drawViews, V = this.viewFl;
    for (const s of this.splats) {
      /* (a multi-layer map: a pop's mark stays on its floor) */
      if (layered && s.l !== undefined && s.l !== V) continue;
      const u = (now - s.at) / (s.life ?? 9000);
      const a = s.a * (COLORS.light ? 0.68 : 0.6) * (1 - u * u);
      /* (edge fade: a splat from a pop in the box carries on into the strips it reaches, edgeFade.ts) */
      const efm = s.ib ? this.efAt(s.x!, s.y!, 2.2) : 0;
      const g = efm ? this.ef.begin(efm) : ctx;
      if (s.tp) {
        g.globalAlpha = a / 0.6;
        g.drawImage(s.tp.c, s.tp.x - 1.5, s.tp.y - 1.5, 3, 3);
        g.globalAlpha = 1;
      } else drawSplatMark(g, s.mark, a);
      if (efm) this.ef.end();
    }
    /* (a 3D view's floor: the wall ones stand on the walls there, but seen from straight above: floorEggWalls) */
    /* (Fewer effects or Low quality: the cheap form, the newest few, small and short) */
    if (this.eggs?.marks.length) this.eggs.drawMarks(ctx, now, COLORS.light, !this.floorPass || this.floorEggWalls, this.quiet);
  }

  petAt(x: number, y: number) {
    return null;
  }
  petted(id: number) {
    return false;
  }

  /* Stomp (server-rs stomp.rs): a ball landed on squashes flat from its bottom and springs back (fxTiers squash: notLow;
     none with Reduce motion) */
  private squashes = new Map<number, number>();
  squash(id: number) {
    if (!fxOn('squash', this.quality) || motionReduced()) return;
    if (this.squashes.size > 32) this.squashes.clear();
    this.squashes.set(id, performance.now());
  }
  /* how flat it is now, 0 to SQUASH_MAX */
  private squashOf(id: number, now: number) {
    const at = this.squashes.get(id);
    if (at === undefined) return 0;
    const k = (now - at) / SQUASH_MS;
    if (k >= 1 || k < 0) {
      this.squashes.delete(id);
      return 0;
    }
    return SQUASH_MAX * (1 - k) * (1 - k);
  }

  /* someone tooted: show the horn over them for a moment */
  private honks = new Map<number, number>();
  honk(id: number) {
    if (hidden()) return;
    this.honks.set(id, performance.now());
  }

  
  /* a 3D view's floor picture: egg splats on walls painted on it too (view3d.ts: top-down, where walls' faces are
     edge-on; the other views stand them on the faces, eggs3d.ts) */
  floorEggWalls = true;
  /* the egg toss (eggToss.ts): eggs in flight and their splats on walls, the floor and balls */
  readonly eggs = new EggToss();
  /* Eggball's change of hands drawn (eggHandoff.ts); eggSeen: this frame's egg sprites and the last one's place (the
     tests read it) */
  readonly eggHand = new EggHandoff();
  /* a Dash drawn: streak, afterimages, start ring, stretch (dashFx.ts) */
  readonly dash = new DashFx();
  eggSeen = { n: 0, x: NaN, y: NaN };
  /* (a 3D view: this frame's change of hands, worked out in its floor pass, for the scene's loose egg and the overlay's
     held one; null in 2D) */
  eggHand3d: HandoffOut | null = null;
  /* (public: a 3D view's own egg mesh counts too, view3d.ts) */
  seeEgg(x: number, y: number) {
    this.eggSeen.n++;
    this.eggSeen.x = x;
    this.eggSeen.y = y;
  }
  /* an emote over a ball: a new one replaces the last on that ball */
  private emoteFx = new Map<number, { e: string; at: number }>();
  private puWords = new Map<number, { text: string; color: string; at: number }>();
  puWord(id: number, text: string, color: string) {
    this.puWords.set(id, { text, color, at: performance.now() });
  }
  private drawPuWord(g: CanvasRenderingContext2D, id: number, x: number, y: number, nowMs: number) {
    const w = this.puWords.get(id);
    if (!w) return;
    const t = (nowMs - w.at) / PU_WORD_MS;
    if (t >= 1 || t < 0) {
      this.puWords.delete(id);
      return;
    }
    const dpr = this.dpr;
    const a = t < 0.75 ? 1 : 1 - (t - 0.75) / 0.25;
    const rise = (1 - Math.pow(1 - Math.min(1, t * 2.2), 3)) * 10 * dpr;
    const fs = 13 * dpr;
    g.save();
    g.globalAlpha = a;
    g.font = `800 ${fs}px "Inter Variable", system-ui, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'alphabetic';
    g.lineJoin = 'round';
    g.lineWidth = 3 * dpr;
    g.strokeStyle = 'rgba(8,10,20,0.9)';
    g.strokeText(w.text, x, y - rise);
    g.fillStyle = w.color;
    g.fillText(w.text, x, y - rise);
    g.restore();
  }
  /* chat bubbles over balls (chatBubbles.ts; pages/Play.tsx picks the lines) */
  readonly bubbles = new ChatBubbles();
  chatBubble(id: number, text: string, team?: number) {
    this.bubbles.add(id, cleanText(text), team === undefined ? undefined : teamColor(team));
  }
  /* how far over a ball's top its bubbles start (CSS px): over the name and its title, and over a typing bubble or an
     emote while one shows */
  private bubbleLift(id: number, p: PlayerInfo | undefined, d: DrawInput) {
    const bs = bubbleScale(d);
    if (this.emoteFx.has(id) && d.showEmotes !== false) return labelReach(p, d) + 10 + 30 * bs + 2;
    if (p && (p.typing || p.afk || p.inGame)) return labelReach(p, d) + 2 + 20 * bs + 2;
    return labelReach(p, d);
  }
  readonly tagLift = new Map<number, number>();
  /* where each label is placed this frame (its lift before easing), by ball id */
  private tagGoal = new Map<number, number>();
  private tagLiftAt = 0;
  private tagBoxes: TagBox[] = [];
  private tagPool: TagBox[] = [];
  /* each name's strength (1, or less while it glides past another), by ball id */
  readonly tagAlpha = new Map<number, number>();
  /* each name's place in last frame's order (liftTags) */
  private tagRank = new Map<number, number>();
  private tagSeen = new Set<number>();
  private liftTags(n: number, nowMs: number) {
    const boxes = this.tagBoxes;
    const dt = Math.min(100, Math.max(0, nowMs - this.tagLiftAt));
    this.tagLiftAt = nowMs;
    /* lowest ball first, kept in last frame's order until a ball is clearly lower (TAG_ORDER_PX): two balls at about
       the same height never swap their names back and forth as they wobble */
    boxes.length = n;
    const rank = this.tagRank;
    for (let i = 0; i < n; i++) {
      const b = boxes[i];
      b.rank = rank.get(b.id) ?? 1e6 - b.by;
    }
    boxes.sort((a, b) => a.rank - b.rank || a.id - b.id);
    const hold = TAG_ORDER_PX * this.dpr;
    for (let i = 1; i < n; i++) for (let j = i; j > 0 && boxes[j].by > boxes[j - 1].by + hold; j--) {
      const t = boxes[j];
      boxes[j] = boxes[j - 1];
      boxes[j - 1] = t;
    }
    rank.clear();
    for (let i = 0; i < n; i++) rank.set(boxes[i].id, i);
    const gap = 1 * this.dpr, keep = 4 * this.dpr, sliver = 5 * this.dpr;
    const ease = 1 - Math.exp(-dt / TAG_EASE_MS), most = TAG_MAX_SPEED * this.dpr * dt;
    this.tagSeen.clear();
    for (let i = 0; i < n; i++) {
      const t = boxes[i];
      /* (lifted last frame: it stays lifted until it clears by `keep`) */
      const m = (this.tagGoal.get(t.id) ?? 0) > 0.5 ? keep : 0;
      /* placed against where the ones under it are placed (not where they show while easing), so the layout depends on
         the balls alone; each box under it is cleared at most once, so i + 1 rounds always settle */
      let goal = 0;
      for (let k = 0; k <= i; k++) {
        let hit = -1;
        for (let j = 0; j < i; j++) {
          const r = boxes[j];
          if (t.x0 - m < r.x1 && t.x1 + m > r.x0 && t.y0 - goal - m < r.y1 - r.goal && t.y1 - goal + m > r.y0 - r.goal) {
            hit = j;
            break;
          }
        }
        if (hit < 0) break;
        const r = boxes[hit];
        /* (clear of it by the margin too, so the same box never counts again) */
        goal = t.y1 + m - (r.y0 - r.goal) + gap;
      }
      t.goal = goal;
      this.tagGoal.set(t.id, goal);
      /* shown: eased toward it, at most TAG_MAX_SPEED */
      const was = this.tagLift.get(t.id) ?? 0;
      const step = Math.max(-most, Math.min(most, (goal - was) * ease));
      t.lift = Math.abs(goal - was - step) < 0.25 ? goal : was + step;
      this.tagLift.set(t.id, t.lift);
      this.tagSeen.add(t.id);
    }
    /* while one glides past another (their order changed: one has to cross the other), the one moving fades to
       TAG_PASS_ALPHA until they're apart, so a name is never drawn over another at full strength */
    const fade = 1 - Math.exp(-dt / TAG_FADE_MS);
    for (let i = 0; i < n; i++) boxes[i].dim = false;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const a = boxes[i], b = boxes[j];
      const xo = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0), yo = Math.min(a.y1 - a.lift, b.y1 - b.lift) - Math.max(a.y0 - a.lift, b.y0 - b.lift);
      if (xo <= sliver || yo <= sliver) continue;
      if (Math.abs(a.goal - a.lift) > Math.abs(b.goal - b.lift)) a.dim = true;
      else b.dim = true;
    }
    for (let i = 0; i < n; i++) {
      const t = boxes[i];
      const was = this.tagAlpha.get(t.id) ?? 1, want = t.dim ? TAG_PASS_ALPHA : 1;
      const al = Math.abs(want - was) < 0.02 ? want : was + (want - was) * fade;
      t.alpha = al;
      this.tagAlpha.set(t.id, al);
    }
    if (this.tagLift.size > n) for (const id of this.tagLift.keys()) if (!this.tagSeen.has(id)) {
      this.tagLift.delete(id);
      this.tagGoal.delete(id);
      this.tagAlpha.delete(id);
    }
  }
  private tagBox(i: number) {
    let b = this.tagPool[i];
    if (!b) this.tagPool[i] = b = { id: 0, x0: 0, x1: 0, y0: 0, y1: 0, lift: 0, goal: 0, by: 0, rank: 0, dim: false, alpha: 1 };
    this.tagBoxes[i] = b;
    return b;
  }
  /* the emotes drawn last frame (ball id, emote id), for tests */
  emotesDrawn: { id: number; e: string }[] = [];
  emote(id: number, e: string) {
    if (hidden()) return;
    emoteImage(e);
    this.emoteFx.set(id, { e, at: performance.now() });
  }

  /* A bomb went off: in sand, a crater and a burst of grains (sandArt.ts; nothing with effects off or on Low) */
  sandBlast(m: ParsedMap, x: number, y: number, reduce: boolean) {
    this.sand.blast(m, x, y, !!m.gravity, !reduce && !this.low && !TPG, !this.farOff(x, y));
  }

  /* l: the floor the knock was on (multi-layer maps) */
  wallHit(x: number, y: number, strength: number, rubber = false, l?: number) {
    if (hidden()) return;
    if (this.wallHits.length > 24) this.wallHits.shift();
    this.wallHits.push({ x, y, at: performance.now(), k: strength, rubber, l: this.drawViews ? l ?? 0 : undefined });
  }

  private floorFx(ctx: CanvasRenderingContext2D, d: DrawInput, dt: number, view: { x0: number; y0: number; x1: number; y1: number }) {
    const m = this.map!;
    const layered = !!this.drawViews, V = this.viewFl;
    const nl = layered ? m.layers!.length : 1, wh = m.w * m.h;
    const floorOf = (b: { fl?: number }) => (layered ? Math.min(nl - 1, b.fl ?? 0) : 0);
    if (this.heat.length !== nl * wh) {
      this.heat = new Float32Array(nl * wh);
      this.heatTeam = new Uint8Array(nl * wh);
      this.hot = [];
    }
    const decay = Math.exp(-dt / 0.5);
    const hot = this.hot;
    for (let j = hot.length - 1; j >= 0; j--) {
      const i = hot[j];
      if (this.heat[i] < 0.01) {
        this.heat[i] = 0;
        hot[j] = hot[hot.length - 1];
        hot.pop();
      } else this.heat[i] *= decay;
    }
    /* the tile under a rolling ball lights up in its team's color, brighter the faster it rolls, and fades */
    for (const b of d.balls) {
      if (!(b.flags & BF_ALIVE) || b.z > 0 || isBigBall(b.id)) continue;
      const sp = Math.hypot(b.vx, b.vy);
      if (sp < 1.5) continue;
      const cx = Math.floor(b.x), cy = Math.floor(b.y);
      if (cx < 0 || cy < 0 || cx >= m.w || cy >= m.h) continue;
      const fl = floorOf(b);
      /* floor only: sloped wall corners never light */
      const ch = layerView(m, fl).grid[cy][cx];
      if (isSolidChar(ch) || isDiagChar(ch) || isVoidChar(ch)) continue;
      const i = fl * wh + cy * m.w + cx;
      const k = Math.min(1, (sp - 1.5) / 6);
      if (k > this.heat[i]) {
        if (!this.heat[i]) hot.push(i);
        this.heat[i] = k;
        this.heatTeam[i] = d.players.get(b.id)?.team ?? 0;
      }
    }
    const x0 = Math.max(0, Math.floor(view.x0)), x1 = Math.min(m.w - 1, Math.ceil(view.x1));
    const y0 = Math.max(0, Math.floor(view.y0)), y1 = Math.min(m.h - 1, Math.ceil(view.y1));
    const a = COLORS.light ? 0.14 : 0.11;
    let heatC = '';
    const heatGa = ctx.globalAlpha;
    for (const i of hot) {
      const h = this.heat[i];
      if (h < 0.02) continue;
      /* (the shown floor's tiles only) */
      const li = i - V * wh;
      if (li < 0 || li >= wh) continue;
      const x = li % m.w, y = (li - x) / m.w;
      if (x < x0 || x > x1 || y < y0 || y > y1) continue;
      const c = teamColor(this.heatTeam[i]);
      if (HEAT_ALPHA && c.startsWith('#')) {
        /* (the team color set only when it changes; the tile's fade at withAlpha's own 1/255 steps) */
        if (c !== heatC) ctx.fillStyle = heatC = c;
        const ha = h * a, k = ha <= 0 ? 0 : ha >= 1 ? 255 : Math.round(ha * 255);
        ctx.globalAlpha = heatGa * (k / 255);
      } else {
        ctx.globalAlpha = heatGa;
        ctx.fillStyle = withAlpha(c, h * a);
        heatC = '';
      }
      ctx.fillRect(x + 0.04, y + 0.04, 0.92, 0.92);
    }
    ctx.globalAlpha = heatGa;
    ctx.globalCompositeOperation = 'source-over';
    /* mud: balls on it get muddier, and lay tracks every few tenths of a tile while muddy */
    const now = performance.now();
    for (const b of d.balls) {
      if (!(b.flags & BF_ALIVE) || isBigBall(b.id)) continue;
      const fl = floorOf(b), grid = layerView(m, fl).grid;
      const onMud = b.z <= 0 && grid[Math.floor(b.y)]?.[Math.floor(b.x)] === 'u';
      let k = this.mud.get(b.id) ?? 0;
      k = onMud ? Math.min(1, k + dt * 1.6) : k * Math.exp(-dt / 2.5);
      if (k < 0.01) k = 0;
      this.mud.set(b.id, k);
      const last = this.trackAt.get(b.id);
      if (k > 0.05 && b.z <= 0) {
        if (!last || Math.hypot(b.x - last.x, b.y - last.y) > 0.28) {
          if (last && Math.hypot(b.x - last.x, b.y - last.y) < 2) {
            const dx = b.x - last.x, dy = b.y - last.y, l = Math.hypot(dx, dy) || 1;
            this.tracks.push({ x: b.x, y: b.y, at: now, a: k, dx: dx / l, dy: dy / l, l: fl });
            if (this.tracks.length > 400) this.tracks.shift();
          }
          this.trackAt.set(b.id, { x: b.x, y: b.y });
        }
      } else this.trackAt.delete(b.id);
      /* ice: a fast ball whose heading swings hard is skidding; scratch the ice */
      const sp = Math.hypot(b.vx, b.vy);
      const onIce = b.z <= 0 && grid[Math.floor(b.y)]?.[Math.floor(b.x)] === 'i';
      const hd = Math.atan2(b.vy, b.vx), ph = this.heading.get(b.id);
      this.heading.set(b.id, hd);
      if (onIce && sp > 3 && ph !== undefined && dt > 0) {
        let dh = hd - ph;
        if (dh > Math.PI) dh -= Math.PI * 2;
        if (dh < -Math.PI) dh += Math.PI * 2;
        if (Math.abs(dh) / dt > 0.9) this.tracks.push({ x: b.x, y: b.y, at: now, a: Math.min(1, Math.abs(dh) / dt / 3), dx: Math.cos(hd), dy: Math.sin(hd), ice: true, l: fl });
      }
    }
    /* (in place, no new list a frame) */
    const TR = this.tracks;
    let tn = 0;
    for (let i = 0; i < TR.length; i++) if (now - TR[i].at < 7000) TR[tn++] = TR[i];
    TR.length = tn;
    for (const tr of TR) {
      if (layered && tr.l !== V) continue;
      const u = (now - tr.at) / 7000;
      ctx.fillStyle = tr.ice ? `rgba(255,255,255,${0.5 * tr.a * (1 - u)})` : `rgba(52,34,18,${0.45 * tr.a * (1 - u)})`;
      /* two ruts either side of the line of travel */
      for (let side = -1; side <= 1; side += 2) {
        ctx.beginPath();
        ctx.ellipse(tr.x - tr.dy * 0.17 * side, tr.y + tr.dx * 0.17 * side, 0.12, 0.06, Math.atan2(tr.dy, tr.dx), 0, Math.PI * 2);
        ctx.fill();
      }
    }
    this.drawSplats(ctx, now);
    /* wall knocks */
    const WH = this.wallHits;
    let wn = 0;
    for (let i = 0; i < WH.length; i++) if (now - WH[i].at < 450) WH[wn++] = WH[i];
    WH.length = wn;
    for (const w of WH) {
      if (layered && w.l !== undefined && w.l !== V) continue;
      const u = (now - w.at) / 450;
      ctx.strokeStyle = withAlpha(w.rubber ? '#c4b5fd' : COLORS.wallTop, (1 - u) * (0.35 + 0.5 * w.k));
      ctx.lineWidth = 0.06 * (1 - u) + 0.01;
      ctx.beginPath();
      ctx.arc(w.x, w.y, 0.1 + u * (0.5 + w.k * 0.6), 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  /* Trails behind fast balls, in the style each player picked. */
  private trailK = new Map<number, number>();
  private drawTrail(ctx: CanvasRenderingContext2D, b: BallView, style: string, team: number, now: number, dt: number) {
    const fade = this.trailFade(b, style, now, dt);
    if (fade >= 0) paintTrail(ctx, this.hist.get(b.id)!, style, team, now, fade);
  }
  /* a ball's trail history and strength brought up to now; -1: nothing to draw */
  private trailFade(b: BallView, style: string, now: number, dt: number) {
    let h = this.hist.get(b.id);
    if (!h) this.hist.set(b.id, (h = []));
    const last = h[h.length - 1];
    if (last && Math.hypot(b.x - last.x, b.y - last.y) > 3) h.length = 0; /* respawn or portal */
    h.push({ x: b.x, y: b.y, at: now });
    while (h.length && now - h[0].at > 320) h.shift();
    const sp = Math.hypot(b.vx, b.vy);
    /* eased: comes up quickly as you speed up, fades out over a third of a second as you slow */
    /* (in water a trail goes out, water.ts) */
    const want = b.z > 0 || (this.water.wetOf(b.id)?.wet ?? 0) > 0.5 ? 0 : Math.max(0, Math.min(1, (sp - 2.5) / 3));
    let fade = this.trailK.get(b.id) ?? 0;
    fade += (want - fade) * Math.min(1, dt * (want > fade ? 10 : 3));
    this.trailK.set(b.id, fade);
    if (style === 'none' || h.length < 3 || fade < 0.02) return -1;
    return fade;
  }
  /* a boosting ball's streak, over its trail */
  private streakPts: number[] = [];
  private boostStreak(ctx: CanvasRenderingContext2D, b: BallView, p: PlayerInfo | undefined, trailEnd: number, now: number) {
    const R = PHYS.ballRadius;
    const k = Math.min(1, (trailEnd - now) / 400);
    /* along where the ball was (its history), not minus its velocity: a wall bounce turns the velocity in one frame */
    const sp = this.streakPts, n = streakPath(this.hist.get(b.id), b.x, b.y, b.vx, b.vy, 2.2, sp);
    const grad = ctx.createLinearGradient(b.x, b.y, sp[n * 2 - 2], sp[n * 2 - 1]);
    grad.addColorStop(0, withAlpha(teamColor(p?.team ?? 0), 0.5 * k));
    grad.addColorStop(1, withAlpha(teamColor(p?.team ?? 0), 0));
    ctx.strokeStyle = grad;
    ctx.lineWidth = R * 1.6;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(sp[0], sp[1]);
    for (let i = 1; i < n; i++) ctx.lineTo(sp[i * 2], sp[i * 2 + 1]);
    ctx.stroke();
    ctx.lineJoin = 'miter';
  }
  
  private tw: { b: BallView; p: PlayerInfo | undefined; style: string; fade: number; batched: boolean }[] = [];
  /* (SCENE_BUDGET) */
  private budget = new SceneBudget();
  /* (CROWD_LABELS, sceneBudget.ts) a crowd in view now (past 16 balls, until 12 or fewer for 5 s): Auto's crowd steps
     read it (pages/Play.tsx); and the balls in view at the last frame */
  get crowd(): boolean {
    return this.budget.crowd;
  }
  
  /* back from a hidden tab: drop anything still in flight */
  clearEffects() {
    this.water.clear();
    this.stretch.clear();
    this.particles = [];
    this.rings = [];
    this.puffs = [];
    this.wallHits = [];
    this.spawnFx = [];
    this.pendingSpawn.clear();
    this.anchors.length = 0;
    
    this.eggs.clear();
    this.eggHand.clear();
    this.dash.clear();
  }

  private spawnFx: { x: number; y: number; color: string; style: string; born: number; seed: number; a: FxAnchor | null; l?: number }[] = [];
  private pendingSpawn = new Map<number, { style: string; at: number }>();
  private lastSpawnFx = new Map<number, number>();
  spawned(id: number, style: string | undefined, reduce = false) {
    if (hidden() || reduce || this.low || this.fxOff.spawns || !style || style === 'classic') return;
    const now = performance.now();
    /* one per appearance, even if the event and a resend both arrive */
    if (now - (this.lastSpawnFx.get(id) ?? -1e9) < 400) return;
    this.lastSpawnFx.set(id, now);
    this.pendingSpawn.set(id, { style, at: now });
  }
  private firePendingSpawn(b: BallView, team: number) {
    const p = this.pendingSpawn.get(b.id);
    if (!p) return;
    this.pendingSpawn.delete(b.id);
    if (performance.now() - p.at < 1000) this.spawnAt(b.x, b.y, teamColor(team), p.style, b.id);
  }
  /* starts one spawn effect at a spot (also used by previews); id: the ball it follows */
  spawnAt(x: number, y: number, color: string, style: string, id?: number) {
    if (id !== undefined) return this.withAnchor(id, x, y, () => this.spawnAt(x, y, color, style));
    if (hidden()) return;
    const P = this.particles;
    const light = lighten(color, 0.35);
    switch (style) {

    }
    this.timedFx(x, y, color, style);
  }
  /* ---------- effects that follow their ball ----------
     A spawn effect or celebration started through here rides on ball `id`: its drawn part, rings, puffs and particles
     move with where the ball is drawn each frame (followFx), until the ball pops, hides, leaves view or jumps. */
  private anchors: FxAnchor[] = [];
  private fxAnchor: FxAnchor | null = null;
  private withAnchor(id: number, x: number, y: number, start: () => void) {
    const a: FxAnchor = { id, x, y, dx: 0, dy: 0, live: true, until: performance.now() + 3000 };
    const p0 = this.particles.length;
    this.fxAnchor = a;
    try {
      start();
    } finally {
      this.fxAnchor = null;
    }
    for (let i = p0; i < this.particles.length; i++) this.particles[i].a = a;
    /* (the same ball's older effect stays where it was) */
    for (const o of this.anchors) if (o.id === id) o.live = false;
    this.anchors.push(a);
    if (this.anchors.length > 48) this.anchors.shift()!.live = false;
  }
  /* each frame before the effects draw: moves what rides on a ball by how far it moved since the last frame */
  private followFx(balls: readonly BallView[], hide: (id: number) => boolean, inView: (x: number, y: number, pad?: number) => boolean) {
    const A = this.anchors, now = performance.now();
    let n = 0, moved = false;
    for (let i = 0; i < A.length; i++) {
      const a = A[i];
      a.dx = a.dy = 0;
      if (!a.live || now > a.until) {
        a.live = false;
        continue;
      }
      let b: BallView | undefined;
      for (let j = 0; j < balls.length; j++) if (balls[j].id === a.id) { b = balls[j]; break; }
      const dx = b ? b.x - a.x : 0, dy = b ? b.y - a.y : 0;
      if (!b || !(b.flags & BF_ALIVE) || hide(a.id) || !inView(b.x, b.y, 2)) {
        a.live = false;
        continue;
      }
      a.dx = dx;
      a.dy = dy;
      a.x = b.x;
      a.y = b.y;
      if (dx || dy) moved = true;
      A[n++] = a;
    }
    A.length = n;
    if (!moved) return;
    for (let i = 0; i < this.spawnFx.length; i++) {
      const f = this.spawnFx[i], a = f.a;
      if (a) { f.x += a.dx; f.y += a.dy; }
    }
    for (let i = 0; i < this.rings.length; i++) {
      const r = this.rings[i], a = r.a;
      if (a) { r.x += a.dx; r.y += a.dy; }
    }
    for (let i = 0; i < this.puffs.length; i++) {
      const p = this.puffs[i], a = p.an;
      if (a) { p.x += a.dx; p.y += a.dy; }
    }
    /* sparks and bits keep flying out from the moving ball; slow floaters (falling petals, rising embers, long confetti)
       ride along the first half of their life, then let go as they fade, so the last of them drifts off behind it */
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i], a = p.a;
      if (!a) continue;
      const u = p.life / p.max, k = !(p.rise || p.max > 0.8) || u < 0.5 ? 1 : Math.max(0, 2 - 2 * u);
      p.x += a.dx * k;
      p.y += a.dy * k;
    }
  }
  private drawSpawnFx(ctx: CanvasRenderingContext2D, now: number) {
    const R = PHYS.ballRadius;
    const LIFE: Record<string, number> = {};
    this.spawnFx = this.spawnFx.filter((f) => now - f.born < (LIFE[f.style] ?? 0));
    const layered = !!this.drawViews, V = this.viewFl;
    for (const f of this.spawnFx) {
      if (layered && f.l !== undefined && f.l !== V) continue;
      const u = (now - f.born) / (LIFE[f.style]);
      const rnd = (i: number) => {
        const v = Math.sin(f.seed + i * 12.9898) * 43758.5453;
        return v - Math.floor(v);
      };
      const { x, y, color } = f;
      ctx.save();
      switch (f.style) {

        default:
          break;
      }
      ctx.restore();
    }
  }

  /* Eggball's aids (eggUiArt.ts): your aim line (the bounce on High and Medium only) and each call's rings, with a line
     from you to the caller while you hold the egg */
  private drawEggUi(ctx: CanvasRenderingContext2D, d: DrawInput, u: EggUiDraw) {
    /* (teammates' aims, shared/teamAim.ts: information, so on every setting; one stroke each on Low) */
    if (u.mates) for (const m of u.mates) {
      const b = this.ballOf(d, m.id);
      if (b && b.flags & BF_ALIVE) drawMateAim(ctx, b, PHYS.ballRadius * sizeOf(b.flags), m, this.low, COLORS.light);
    }
    /* (with the line: who the pass reaches and a teammate's lead, information, so on every setting: fxTiers.ts eggAim) */
    const hints = !!u.aim && fxOn('eggAim', this.quality);
    if (u.aim) drawAimLine(ctx, u.aim, this.low, COLORS.light, hints ? u.reach?.who : 'none', u.mine);
    if (hints && u.lead && u.mine) drawAimLead(ctx, u.lead, u.mine, this.low, COLORS.light);
    if (hints && u.reach && u.reach.who !== 'none') {
      const b = this.ballOf(d, u.reach.id);
      if (b && b.flags & BF_ALIVE) drawAimReach(ctx, b, PHYS.ballRadius * sizeOf(b.flags), u.reach, this.low, COLORS.light);
    }
    if (!u.calls?.length) return;
    const me = u.holding ? this.ballOf(d, d.you) : undefined;
    for (const c of u.calls) {
      const b = this.ballOf(d, c.id);
      if (b && b.flags & BF_ALIVE) drawCallMark(ctx, b, PHYS.ballRadius * sizeOf(b.flags), c.color, c.k, me && me.flags & BF_ALIVE ? me : null, this.low);
    }
  }

  /* Graphics quality. High: full resolution and every extra. Medium: lower resolution, no floor light-up. Low:
     resolution 1, extras off, so the game itself stays smooth on slow machines. */
  quality: Quality = 'high';
  get low() {
    return this.quality === 'low' || this.auto.detail;
  }
  setQuality(q: Quality) {
    if (q === this.quality) return;
    this.quality = q;
    this.resize();
  }
  /* Fast mode: shadows off (the map layer's key changes, so it's redrawn without its wall shadows) */
  setFast(on: boolean) {
    FAST = on;
  }
  
  /* The way out of the wall a ball is rubbing against (unit vector), or null when it's clear of walls: samples
     around the ball just past its edge. */
  private wallNormal(x: number, y: number, R: number) {
    const m = this.map;
    if (!m) return null;
    let nx = 0, ny = 0;
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2, cx = Math.cos(a), cy = Math.sin(a);
      const px = x + cx * (R + 0.06), py = y + cy * (R + 0.06);
      const c = charAtGrid(m, Math.floor(px), Math.floor(py));
      let solid = isSolidChar(c);
      if (!solid && isDiagChar(c)) {
        /* a diagonal tile is solid on one side of its corner-to-corner line */
        const fx = px - Math.floor(px), fy = py - Math.floor(py);
        const b = diagBase(c);
        solid = b === '7' ? fx + fy < 1 : b === '9' ? fx > fy : b === '1' ? fy > fx : fx + fy > 1;
      }
      if (solid) {
        nx -= cx;
        ny -= cy;
      }
    }
    const l = Math.hypot(nx, ny);
    return l > 1e-6 ? { x: nx / l, y: ny / l } : null;
  }

  /* whole-map view: set showOverview; overview eases between 0 and 1. `intro` shows the whole map too (the countdown
     before a game) with everyone still drawn, and eases out slowly so it pans in to you. */
  showOverview = false;
  intro = false;
  /* the whole-map view hides everyone but you while you play (a glance at the layout, not a radar); spectators see all */
  overviewHidesOthers = true;
  private overview = 0;
  /* its tween: the countdown's zoom out and pan in, the whole-map key's quick ease (game/introPan.ts) */
  private overviewTween = new OverviewTween();

  /* ---------- backdrop ----------
     Beyond the arena: a soft gradient, each team's color glowing faintly off its side of the map, and two layers of
     specks that move slower than the camera (so the arena reads as floating above them) and drift a little. */
  private speckTiles: { pack: typeof packId; dpr: number; near: CanvasPattern; far: CanvasPattern; nearBox: Float32Array; farBox: Float32Array; nearW: number; farW: number } | null = null;
  private bgCopy: HTMLCanvasElement | null = null;

  private specks(ctx: CanvasRenderingContext2D) {
    if (this.speckTiles && this.speckTiles.pack === packId && this.speckTiles.dpr === this.dpr) return this.speckTiles;
    const make = (size: number, n: number, rMin: number, rMax: number, aMax: number, seed: number) => {
      const c = document.createElement('canvas');
      c.width = c.height = Math.round(size * this.dpr);
      const g = c.getContext('2d')!;
      let s = seed;
      const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
      g.fillStyle = COLORS.speck;
      for (let i = 0; i < n; i++) {
        const x = rnd() * c.width, y = rnd() * c.height, r = (rMin + rnd() * (rMax - rMin)) * this.dpr;
        g.globalAlpha = 0.05 + rnd() * aMax;
        /* the pixel sky has square stars */
        if (STYLE.sky === 'pixel') {
          const q = Math.max(2, Math.round(r * 1.6));
          g.fillRect(Math.round(x), Math.round(y), q, q);
          continue;
        }
        g.beginPath();
        g.arc(x, y, r, 0, Math.PI * 2);
        g.fill();
        /* a few catch the light */
        if (rnd() < 0.06) {
          g.globalAlpha *= 0.6;
          g.fillRect(x - r * 3, y - 0.35 * this.dpr, r * 6, 0.7 * this.dpr);
          g.fillRect(x - 0.35 * this.dpr, y - r * 3, 0.7 * this.dpr, r * 6);
        }
      }
      tiles.push(c);
      return ctx.createPattern(c, 'repeat')!;
    };
    const tiles: HTMLCanvasElement[] = [];
    const far = make(300, 70, 0.5, 1.1, 0.22, 7), near = make(420, 34, 0.9, 1.9, 0.3, 91);
    /* (where each tile has dots: backdropCull.ts fillSpecks) */
    this.speckTiles = { pack: packId, dpr: this.dpr, far, near, farBox: cullOn() ? speckBoxes(tiles[0]) : new Float32Array(0), nearBox: cullOn() ? speckBoxes(tiles[1]) : new Float32Array(0), farW: tiles[0].width, nearW: tiles[1].width };
    return this.speckTiles;
  }

  private bgGrad: { h: number; hi: string; lo: string; g: CanvasGradient } | null = null;
  private glowGrads = new Map<number, { rad: number; color: string; a0: number; g: CanvasGradient }>();
  /* Fair view (game/fairView.ts): the bands beside the game's 16:10 box on a wide screen are the backdrop's colours and
     a still scatter of its specks, a little darker (game.css), never more of the field. The colours go to the canvas's
     parent only when they change: three string compares a frame, no style work. */
  private bar = { hi: '', lo: '', speck: '' };
  private barColors(plain: boolean) {
    const hi = plain ? '#0a0d14' : COLORS.voidHi, lo = plain ? '#0a0d14' : COLORS.void, speck = plain || this.low || !COLORS.speck ? 'transparent' : COLORS.speck;
    if (hi === this.bar.hi && lo === this.bar.lo && speck === this.bar.speck) return;
    this.bar = { hi, lo, speck };
    const s = this.canvas.parentElement?.style;
    s?.setProperty('--fv-hi', hi);
    s?.setProperty('--fv-lo', lo);
    s?.setProperty('--fv-speck', speck);
  }
  /* hidden: the map's picture covers the whole screen this frame (culledBackdrop): the fills are skipped, the rest runs
     as ever (the sky's timing and the context left as it would be) */
  private backdrop(ctx: CanvasRenderingContext2D, W: number, H: number, cam: { x: number; y: number }, S: number, t: number, plain = false, hidden = false) {
    if (plain) {
      this.parallax = false;
      ctx.fillStyle = '#0a0d14';
      ctx.fillRect(0, 0, W, H);
      return;
    }
    this.parallax = this.parallaxNow();
    this.bdT = t;
    const m0 = this.map;
    /* (still without parallax: the team glows and the scenery from the map's middle at the view's own scale, never the
       camera or a zoom tween, so they stand still where the bands' still kinds have them; bands-seam-e2e) */
    if (!this.parallax && m0) {
      cam = { x: m0.w / 2, y: m0.h / 2 };
      S = this.scale * this.dpr;
    }
    this.bdView.cx = cam.x;
    this.bdView.cy = cam.y;
    this.bdView.S = S;
    this.bdView.W = W;
    this.bdView.H = H;
    /* (the bands' canvas under the box: the backdrop drawn once there, the box's part copied from it: underPaint) */
    if (this.under && this.underPaint(ctx, W, H, cam, S, t, hidden)) return;
    const bk = this.backdropKey();
    {}
    const bgc = this.bgGrad;
    if (!bgc || bgc.h !== H || bgc.hi !== COLORS.voidHi || bgc.lo !== COLORS.void) {
      const bg = ctx.createLinearGradient(0, 0, 0, H);
      bg.addColorStop(0, COLORS.voidHi);
      bg.addColorStop(1, COLORS.void);
      this.bgGrad = { h: H, hi: COLORS.voidHi, lo: COLORS.void, g: bg };
    }
    const m = this.map;
    /* (BACKDROP_CACHE: the gradient and the team glows together, from a picture) */
    const glowA = spaceGlowA();
    const baked = !hidden && !!m && glowA > 0 && !this.low && baseCacheOn() && W * H <= BASE_CACHE_MAX_PX && this.bakedBase(ctx, W, H, cam, S, glowA);
    /* (BACKDROP_CULL: copied from a picture of it, made once a size) */
    if (baked) ctx.fillStyle = this.bgGrad!.g;
    else if (hidden) ctx.fillStyle = this.bgGrad!.g;
    else if (cullOn()) ctx.drawImage((this.bgCopy = gradientCopy(this.bgCopy, W, H, this.bgGrad!.g, `${this.bgGrad!.hi}:${this.bgGrad!.lo}`)), 0, 0);
    else {
      ctx.fillStyle = this.bgGrad!.g;
      ctx.fillRect(0, 0, W, H);
    }
    if (m && COLORS.speck && !this.low) {
      if (!baked && glowA > 0) this.teamGlows(ctx, W, H, cam, S, glowA, hidden);
      const sp = this.specks(ctx);
      for (let li = 0; li < 2; li++) {
        /* (still without parallax: the tiles from the canvas's corner, where the bands' still specks carry on) */
        const pat = li ? sp.near : sp.far, depth = !this.parallax ? 0 : li ? 0.5 : 0.25, drift = !this.parallax || COLORS.bdStill ? 0 : li ? 6 : 3;
        const ox = -cam.x * S * depth + t * drift * this.dpr, oy = -cam.y * S * depth + t * drift * 0.4 * this.dpr;
        this.bdSpecks[li].x = ox;
        this.bdSpecks[li].y = oy;
        /* (BACKDROP_CULL: only over the tile's dots, the same picture) */
        /* (and drawn in software only: a GPU fills the whole screen faster than it takes to list the dots) */
        if (hidden) ctx.fillStyle = pat;
        else if (cullOn()) fillSpecks(ctx, pat, li ? sp.nearBox : sp.farBox, li ? sp.nearW : sp.farW, li ? sp.nearW : sp.farW, ox, oy, W, H);
        else {
          ctx.setTransform(1, 0, 0, 1, ox, oy);
          ctx.fillStyle = pat;
          ctx.fillRect(-ox, -oy, W, H);
        }
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    }
    if (m && !this.low && STYLE.sky !== 'space' && STYLE.sky !== 'plain') this.scenery(ctx, W, H, cam, S, t);
    
    if (m && COLORS.speck && !this.low && STYLE.sky === 'space' && !this.quiet) this.sky(ctx, W, H);
    this.onBackdrop?.();
  }

  backdropKey(): string {
    return BACKDROP_SPACE;
  }

  parallax = false;
  /* the specks' offsets this frame, far then near (canvas px), and the clock the backdrop was drawn at */
  readonly bdSpecks = [{ x: 0, y: 0 }, { x: 0, y: 0 }];
  bdT = 0;
  readonly bdView = { cx: 0, cy: 0, S: 0, W: 0, H: 0 };
  readonly bdGlow = { ox: 0, oy: 0, S: 0 };
  onBackdrop: (() => void) | null = null;
  private parallaxNow() {
    return fxOn('parallax', this.quality) && !motionReduced() && bandTier(this, false, softwareCanvas()) === 'dyn';
  }

  /* (clientPerfLive.ts BACKDROP_CACHE) The backdrop's base, the gradient and the team glows, as one picture of the
     canvas's size, put down with one copy. The glows sit on the map, so the picture belongs to one camera spot: it is
     painted again when the map's place on screen has moved half a step from where it was painted (a step is a
     sixteenth of the glow's radius, at least 16 px: a glow fades from 13% to nothing over its radius, so over a
     thirty-second of it a pixel changes by about one level of 255), and once more at the exact spot when the camera
     stands still, so a still view is byte for byte what the fills draw. Painted by the same calls (the gradient's fill, teamGlows). */
  private base: { c: HTMLCanvasElement; g: CanvasRenderingContext2D; W: number; H: number; hi: string; lo: string; red: string; blue: string; a0: number; S: number; map: ParsedMap | null; ox: number; oy: number; pick: CanvasImageSource | null; px: number; py: number } | null = null;
  private baseAt = { ox: NaN, oy: NaN };
  /* the picture painted so far, and the frames it was put down (tests and benches) */
  baseStats = { bakes: 0, frames: 0 };
  /* pick: a player's own backdrop (pickedBackdrop): its picture put at (px, py) instead of the sky's gradient */
  private bakedBase(ctx: CanvasRenderingContext2D, W: number, H: number, cam: { x: number; y: number }, S: number, a0: number, pick: CanvasImageSource | null = null, px = 0, py = 0): boolean {
    if (typeof document === 'undefined') return false;
    const m = this.map!;
    /* where the map's corner is on screen: what the glows move with */
    const ox = W / 2 - cam.x * S, oy = H / 2 - cam.y * S;
    const still = ox === this.baseAt.ox && oy === this.baseAt.oy;
    this.baseAt.ox = ox;
    this.baseAt.oy = oy;
    const q = Math.max(16, Math.floor((Math.max(m.w, m.h) * 0.75 * S) / 16));
    const red = teamColor(TEAM_RED), blue = teamColor(TEAM_BLUE);
    let b = this.base;
    if (!b) {
      /* (a canvas of the same kind as the frame's, so both paint a gradient the same way) */
      const c = document.createElement('canvas'), g = c.getContext('2d', { willReadFrequently: !!ctx.getContextAttributes?.().willReadFrequently });
      if (!g) return false;
      this.base = b = { c, g, W: 0, H: 0, hi: '', lo: '', red: '', blue: '', a0: 0, S: 0, map: null, ox: NaN, oy: NaN, pick: null, px: 0, py: 0 };
    }
    const same = b.W === W && b.H === H && b.hi === COLORS.voidHi && b.lo === COLORS.void && b.red === red && b.blue === blue && b.a0 === a0 && b.S === S && b.map === m && b.pick === pick && b.px === px && b.py === py;
    /* (kept while the map's corner is within half a step of where it was painted; a still camera wants its exact spot) */
    if (!same || (still ? b.ox !== ox || b.oy !== oy : Math.abs(ox - b.ox) > q / 2 || Math.abs(oy - b.oy) > q / 2)) {
      if (b.W !== W || b.H !== H) {
        b.c.width = W;
        b.c.height = H;
      }
      b.W = W; b.H = H; b.hi = COLORS.voidHi; b.lo = COLORS.void; b.red = red; b.blue = blue; b.a0 = a0; b.S = S; b.map = m;
      b.pick = pick; b.px = px; b.py = py;
      b.ox = ox;
      b.oy = oy;
      const g = b.g;
      g.setTransform(1, 0, 0, 1, 0, 0);
      if (pick) {
        g.clearRect(0, 0, W, H);
        g.drawImage(pick, px, py);
      } else {
        g.fillStyle = this.bgGrad!.g;
        g.fillRect(0, 0, W, H);
      }
      this.teamGlows(g, W, H, cam, S, a0, false);
      this.baseStats.bakes++;
    }
    this.baseStats.frames++;
    ctx.drawImage(b.c, 0, 0);
    let cg = this.clearGrad;
    if (!cg || cg.ctx !== ctx) {
      const g = ctx.createLinearGradient(0, 0, 0, 1);
      g.addColorStop(0, 'rgba(0,0,0,0)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      this.clearGrad = cg = { ctx, g };
    }
    ctx.fillStyle = cg.g;
    ctx.fillRect(0, 0, 1, 1);
    return true;
  }
  private clearGrad: { ctx: CanvasRenderingContext2D; g: CanvasGradient } | null = null;

  /* team glows, one a team, centred well behind its flags (glowSpots; a0: the glow's strength at its middle) */
  private teamGlows(ctx: CanvasRenderingContext2D, W: number, H: number, cam: { x: number; y: number }, S: number, a0: number, hidden: boolean) {
    const m = this.map!;
    const rad = Math.max(m.w, m.h) * 0.75 * S;
    this.bdGlow.ox = W / 2 - cam.x * S;
    this.bdGlow.oy = H / 2 - cam.y * S;
    this.bdGlow.S = S;
    for (const f of glowSpots(m)) {
      const ax = f.x, ay = f.y;
      const px = W / 2 + (ax - cam.x) * S, py = H / 2 + (ay - cam.y) * S;
      const tc = teamColor(f.team);
      let gr = this.glowGrads.get(f.team);
      if (!gr || gr.rad !== rad || gr.color !== tc || gr.a0 !== a0) {
        const g = ctx.createRadialGradient(0, 0, 0, 0, 0, rad);
        g.addColorStop(0, withAlpha(tc, a0));
        g.addColorStop(1, withAlpha(tc, 0));
        this.glowGrads.set(f.team, (gr = { rad, color: tc, a0, g }));
      }
      const A = this.area ?? { x0: 0, y0: 0, x1: W, y1: H };
      ctx.setTransform(1, 0, 0, 1, this.org.x + px, this.org.y + py);
      ctx.fillStyle = gr.g;
      if (!hidden) ctx.fillRect(A.x0 - px, A.y0 - py, A.x1 - A.x0, A.y1 - A.y0);
    }
    ctx.setTransform(1, 0, 0, 1, this.org.x, this.org.y);
  }

      
  /* the forge's embers drifting up (scenery 'embers'), across the box's width; edgeFade: faded out before its edges */
  private embersAir(ctx: CanvasRenderingContext2D, W: number, H: number, cam: { x: number; y: number }, S: number, t: number) {
    const d = this.dpr, wave = -cam.x * S * 0.12;
    for (let i = 0; i < 36; i++) {
      const a = ((i * 7919) % 1000) / 1000, b = ((i * 104729) % 1000) / 1000;
      const life = 7 + b * 6, u = ((t + a * life) / life) % 1;
      const x = ((((a * 1.37 + b * 0.21) * W + Math.sin(t * 0.7 + i) * 18 * d + wave) % W) + W) % W;
      const y = H * (1.04 - u * 1.08), r = (0.8 + b * 1.4) * d;
      const k = this.edgeFade ? this.fadeAt(x, y, W, H) : 1;
      if (k <= 0) continue;
      ctx.fillStyle = `rgba(255,${(150 + b * 80) | 0},70,${(0.55 * Math.sin(u * Math.PI) * k).toFixed(3)})`;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
  }
  /* (still, the bands' canvas painted once: what moves by itself is drawn in the box alone and fades to nothing over
     the 40 px before an edge that has a band beyond it, so nothing is cut off at the box's edge) */
  private edgeFade = false;
  private fadeEdges = { x: false, y: false };
  private fadeAt(x: number, y: number, W: number, H: number) {
    const f = 40 * this.dpr;
    let k = 1;
    if (this.fadeEdges.x) k = Math.min(k, x / f, (W - x) / f);
    if (this.fadeEdges.y) k = Math.min(k, y / f, (H - y) / f);
    return Math.max(0, Math.min(1, k));
  }

  under: { c: HTMLCanvasElement; g: CanvasRenderingContext2D; nx: number; ny: number; cw: number; ch: number } | null = null;
  feather: FadeStrip[] | null = null;
  /* Things that move fade across the same strips: a ball, its skin, carried flag, trail,
     name and flair, splats, particles and rings, drawn there only while partly inside the box (or, for splats,
     particles and rings, from a source inside it), under the strip's fade. edgeFadeMode (window.__TB_EDGEFADE, tests
     set it here): 'off' none (the hard cut at the box, as before); 'all' every quality; anything else (the default)
     every quality but Low, which keeps the hard cut (slow computers first). */
  readonly ef = new EdgeFade();
  edgeFadeMode = typeof window !== 'undefined' ? String((window as unknown as { __TB_EDGEFADE?: string }).__TB_EDGEFADE ?? '') : '';
  featherStats = { paints: 0, ms: 0 };
  private featherKey = '';
  private paintFeather(m: ParsedMap, pic: HTMLCanvasElement, S: number, sx: number, sy: number) {
    const k = `${S}|${sx}|${sy}|${this.layerKey}|${this.viewFl}|${m.w}x${m.h}`;
    if (k === this.featherKey) return;
    this.featherKey = k;
    const t0 = performance.now();
    const L = pic.width / m.w;
    for (const f of this.feather!) {
      /* (the strip's floor, unmasked, kept: the frame's end puts it on the strip under the fade, edgeFade.ts finish,
         with whatever moved into the strip this frame over it) */
      if (!f.base || f.base.width !== f.w || f.base.height !== f.h) {
        f.base = document.createElement('canvas');
        f.base.width = f.w;
        f.base.height = f.h;
      }
      f.dirty = true;
      const g = f.base.getContext('2d');
      if (!g) continue;
      g.clearRect(0, 0, f.w, f.h);
      /* the strip's tiles, cut to the map */
      const tx0 = Math.max(0, (f.x - sx) / S), ty0 = Math.max(0, (f.y - sy) / S);
      const tx1 = Math.min(m.w, (f.x + f.w - sx) / S), ty1 = Math.min(m.h, (f.y + f.h - sy) / S);
      if (tx1 <= tx0 || ty1 <= ty0) continue;
      g.imageSmoothingEnabled = true;
      g.drawImage(pic, tx0 * L, ty0 * L, (tx1 - tx0) * L, (ty1 - ty0) * L, tx0 * S + sx - f.x, ty0 * S + sy - f.y, (tx1 - tx0) * S, (ty1 - ty0) * S);
    }
    this.featherStats.paints++;
    this.featherStats.ms += performance.now() - t0;
  }
  underStale = false;
  underStats = { paints: 0, copies: 0 };
  private underKey = '';
  private org = { x: 0, y: 0 };
  private area: { x0: number; y0: number; x1: number; y1: number } | null = null;
  private noAir = false;
  private underPaint(ctx: CanvasRenderingContext2D, W: number, H: number, cam: { x: number; y: number }, S: number, t: number, hidden: boolean): boolean {
    const u = this.under!;
    if (u.cw !== W || u.ch !== H || u.c.width < u.nx + W || u.c.height < u.ny + H) {
      this.underStale = true;
      return false;
    }
    const m = this.map, bk = this.backdropKey(), bart = null;
    const red = teamColor(TEAM_RED), blue = teamColor(TEAM_BLUE);
    const key = `${'-'}|${W}x${H}|${u.nx},${u.ny}|${u.c.width}x${u.c.height}|${packId}|${bk}|${COLORS.voidHi}|${COLORS.void}|${COLORS.speck}|${red}|${blue}|${this.low}|${this.quiet}|${this.parallax}|${this.dpr}|${m ? `${m.def.id}:${m.w}x${m.h}:${m.flags.map((f) => `${f.cx},${f.cy},${f.team}`).join(';')}` : '-'}|${cam.x}|${cam.y}|${S}|${this.parallax ? t : 0}`;
    if (key !== this.underKey) {
      this.underKey = key;
      this.underStats.paints++;
      const g = u.g;
      this.org = { x: u.nx, y: u.ny };
      const A = (this.area = { x0: -u.nx, y0: -u.ny, x1: u.c.width - u.nx, y1: u.c.height - u.ny });
      this.noAir = !this.parallax;
      g.globalAlpha = 1;
      g.globalCompositeOperation = 'source-over';
      g.setTransform(1, 0, 0, 1, u.nx, u.ny);
      try {
        {
          const bg = g.createLinearGradient(0, 0, 0, H);
          bg.addColorStop(0, COLORS.voidHi);
          bg.addColorStop(1, COLORS.void);
          g.fillStyle = bg;
          g.fillRect(A.x0, A.y0, A.x1 - A.x0, A.y1 - A.y0);
          if (m && COLORS.speck && !this.low) {
            if (spaceGlowA() > 0) this.teamGlows(g, W, H, cam, S, spaceGlowA(), false);
            const sp = this.specks(ctx);
            for (let li = 0; li < 2; li++) {
              const pat = li ? sp.near : sp.far, depth = !this.parallax ? 0 : li ? 0.5 : 0.25, drift = !this.parallax || COLORS.bdStill ? 0 : li ? 6 : 3;
              const ox = -cam.x * S * depth + t * drift * this.dpr, oy = -cam.y * S * depth + t * drift * 0.4 * this.dpr;
              this.bdSpecks[li].x = ox;
              this.bdSpecks[li].y = oy;
              g.setTransform(1, 0, 0, 1, u.nx + ox, u.ny + oy);
              g.fillStyle = pat;
              g.fillRect(A.x0 - ox, A.y0 - oy, A.x1 - A.x0, A.y1 - A.y0);
            }
            g.setTransform(1, 0, 0, 1, u.nx, u.ny);
          }
          if (m && !this.low && STYLE.sky !== 'space' && STYLE.sky !== 'plain') this.scenery(g, W, H, cam, S, t);
          
          if (m && COLORS.speck && !this.low && STYLE.sky === 'space' && !this.quiet && this.parallax) this.sky(g, W, H);
        }
      } finally {
        this.org = { x: 0, y: 0 };
        this.area = null;
        this.noAir = false;
        g.setTransform(1, 0, 0, 1, 0, 0);
      }
    }
    if (!hidden) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(u.c, u.nx, u.ny, W, H, 0, 0, W, H);
      this.underStats.copies++;
    }
    if (!this.parallax && m && !this.low && !this.quiet) {
      this.edgeFade = true;
      this.fadeEdges = { x: u.nx > 0 || u.c.width > u.nx + W, y: u.ny > 0 || u.c.height > u.ny + H };
      if (STYLE.sky === 'space' && COLORS.speck) this.sky(ctx, W, H);
      if (STYLE.sky === 'embers') this.embersAir(ctx, W, H, cam, S, t);
      this.edgeFade = false;
    }
    this.backdropEnd(ctx, hidden);
    return true;
  }
  
  /* Each pack's scenery beyond the arena, in screen space and faint, so it never competes with play. The near parts
     move a little with the camera; anything that moves by itself stands still under Fewer effects. */
  private scenery(ctx: CanvasRenderingContext2D, W: number, H: number, cam: { x: number; y: number }, S: number, t: number) {
    const d = this.dpr, tt = this.quiet || !this.parallax ? 0 : t;
    const wave = (depth: number) => -cam.x * S * depth;
    /* (what the fills cover: the canvas, or the bands' canvas under it: underPaint) */
    const A = this.area ?? { x0: 0, y0: 0, x1: W, y1: H };
    switch (STYLE.sky) {

    }
  }

  /* ---------- the sky's little surprises ----------
     Every so often something crosses the dark behind the arena: mostly shooting stars, now and then a comet, rarely
     a blinking satellite, and very rarely a small saucer that wobbles across and sometimes stops to look. Screen
     space (the sky is far away), drawn under the map so it never gets in the way of play. */
  quiet = false; /* reduce effects is on: no sky events */
  /* the last frame drew the plain backdrop (the setting, Auto's step or Low: LITE_BACKDROP); the bands follow it */
  plainNow = false;
  /* effects a player turned off in Settings (lib/visualToggles.ts fxOff); previews leave them all on */
  fxOff = { celebrations: false, pops: false, spawns: false, splats: false, floor: true, tags: false, floorGrav: true };
  private skyEvents: { kind: 'star' | 'comet' | 'sat' | 'ufo'; at: number; dur: number; x0: number; y0: number; x1: number; y1: number; seed: number }[] = [];
  private nextSky = performance.now() + 6000 + Math.random() * 10000;
  /* ?sky=1 in the URL: one every 1.5 s, cycling through the kinds (for checking them) */
  private skyTest = typeof location !== 'undefined' && /[?&]sky=1/.test(location.search);
  private skyN = 0;

  private sky(ctx: CanvasRenderingContext2D, W: number, H: number) {
    const now = performance.now();
    if (now >= this.nextSky) {
      this.nextSky = now + (this.skyTest ? 1500 : 10000 + Math.random() * 25000);
      const r = Math.random();
      const kind = this.skyTest ? (['star', 'comet', 'sat', 'ufo'] as const)[this.skyN++ % 4] : r < 0.78 ? 'star' : r < 0.9 ? 'comet' : r < 0.97 ? 'sat' : 'ufo';
      const fromLeft = Math.random() < 0.5;
      const y0 = H * (0.05 + Math.random() * 0.45);
      if (kind === 'star' || kind === 'comet') {
        const x0 = W * (fromLeft ? Math.random() * 0.4 : 0.6 + Math.random() * 0.4);
        const len = W * (kind === 'star' ? 0.25 + Math.random() * 0.2 : 0.5 + Math.random() * 0.3);
        const ang = (fromLeft ? 0.35 : Math.PI - 0.35) + (Math.random() - 0.5) * 0.4;
        this.skyEvents.push({ kind, at: now, dur: kind === 'star' ? 700 + Math.random() * 500 : 6000 + Math.random() * 3000, x0, y0, x1: x0 + Math.cos(ang) * len, y1: y0 + Math.sin(ang) * len, seed: Math.random() });
      } else {
        /* straight across the screen, slowly */
        const x0 = fromLeft ? -40 * this.dpr : W + 40 * this.dpr, x1 = fromLeft ? W + 40 * this.dpr : -40 * this.dpr;
        this.skyEvents.push({ kind, at: now, dur: kind === 'sat' ? 26000 : 14000, x0, y0, x1, y1: y0 + (Math.random() - 0.5) * H * 0.2, seed: Math.random() });
      }
    }
    this.skyEvents = this.skyEvents.filter((e) => now - e.at < e.dur);
    const d = this.dpr;
    for (const e of this.skyEvents) {
      const u = (now - e.at) / e.dur;
      if (e.kind === 'star' || e.kind === 'comet') {
        /* the head eases along; the tail trails behind and fades in and out */
        const k = e.kind === 'star' ? 1 - (1 - u) * (1 - u) : u;
        const hx = e.x0 + (e.x1 - e.x0) * k, hy = e.y0 + (e.y1 - e.y0) * k;
        const tail = e.kind === 'star' ? 0.35 : 0.22;
        const tx = hx - (e.x1 - e.x0) * tail, ty = hy - (e.y1 - e.y0) * tail;
        const a = Math.sin(u * Math.PI) * (this.edgeFade ? Math.min(this.fadeAt(hx, hy, W, H), this.fadeAt(tx, ty, W, H)) : 1);
        const gr = ctx.createLinearGradient(hx, hy, tx, ty);
        const head = e.kind === 'star' ? '255,255,255' : '190,230,255';
        gr.addColorStop(0, `rgba(${head},${0.95 * a})`);
        gr.addColorStop(1, `rgba(${head},0)`);
        ctx.strokeStyle = gr;
        ctx.lineCap = 'round';
        ctx.lineWidth = (e.kind === 'star' ? 1.6 : 3.2) * d;
        ctx.beginPath();
        ctx.moveTo(hx, hy);
        ctx.lineTo(tx, ty);
        ctx.stroke();
        const glow = ctx.createRadialGradient(hx, hy, 0, hx, hy, (e.kind === 'star' ? 5 : 12) * d);
        glow.addColorStop(0, `rgba(${head},${0.9 * a})`);
        glow.addColorStop(1, `rgba(${head},0)`);
        ctx.fillStyle = glow;
        ctx.fillRect(hx - 12 * d, hy - 12 * d, 24 * d, 24 * d);
      } else if (e.kind === 'sat') {
        const x = e.x0 + (e.x1 - e.x0) * u, y = e.y0 + (e.y1 - e.y0) * u;
        const blink = Math.sin(now / 180) > 0.6 ? 1 : 0.35;
        ctx.globalAlpha = this.edgeFade ? this.fadeAt(x, y, W, H) : 1;
        ctx.fillStyle = `rgba(255,250,230,${0.8 * blink})`;
        ctx.fillRect(x - 1.2 * d, y - 1.2 * d, 2.4 * d, 2.4 * d);
        ctx.fillStyle = 'rgba(140,170,255,0.5)';
        ctx.fillRect(x - 6 * d, y - 0.6 * d, 3.5 * d, 1.2 * d);
        ctx.fillRect(x + 2.5 * d, y - 0.6 * d, 3.5 * d, 1.2 * d);
      } else {
        /* the saucer: drifts across, stops halfway for a look (sometimes), wobbles, blinks a beam */
        const pause = e.seed < 0.5;
        const p = pause ? (u < 0.4 ? u / 0.4 * 0.5 : u < 0.6 ? 0.5 : 0.5 + ((u - 0.6) / 0.4) * 0.5) : u;
        const x = e.x0 + (e.x1 - e.x0) * p, y = e.y0 + (e.y1 - e.y0) * p + Math.sin(now / 300) * 4 * d;
        ctx.globalAlpha = this.edgeFade ? this.fadeAt(x, y, W, H) : 1;
        const s = 1.4 * d;
        if (pause && u > 0.42 && u < 0.58) {
          const gr = ctx.createLinearGradient(x, y, x, y + 40 * s);
          gr.addColorStop(0, `rgba(170,255,200,${0.25 + 0.1 * Math.sin(now / 90)})`);
          gr.addColorStop(1, 'rgba(170,255,200,0)');
          ctx.fillStyle = gr;
          ctx.beginPath();
          ctx.moveTo(x - 3 * s, y + 2 * s);
          ctx.lineTo(x + 3 * s, y + 2 * s);
          ctx.lineTo(x + 12 * s, y + 40 * s);
          ctx.lineTo(x - 12 * s, y + 40 * s);
          ctx.fill();
        }
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(Math.sin(now / 400) * 0.12);
        ctx.fillStyle = 'rgba(150,220,255,0.75)';
        ctx.beginPath();
        ctx.ellipse(0, -2 * s, 4 * s, 3.5 * s, 0, Math.PI, 0);
        ctx.fill();
        ctx.fillStyle = '#9aa6bb';
        ctx.beginPath();
        ctx.ellipse(0, 0, 10 * s, 3 * s, 0, 0, Math.PI * 2);
        ctx.fill();
        for (let i = -1; i <= 1; i++) {
          ctx.fillStyle = Math.floor(now / 250 + i) % 3 === 0 ? '#ffd23f' : 'rgba(255,210,63,0.3)';
          ctx.beginPath();
          ctx.arc(i * 5 * s, 0.6 * s, 1 * s, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
    }
    ctx.globalAlpha = 1;
  }

  /* ---------- effects ---------- */

  /* Rolling over your own team's tiles (not carrying) speeds you up: sparks fly off behind the ball, more the
     faster it goes. */
  private sparkDebt = new Map<number, number>();
  private teamTileSparks(b: BallView, team: number, dt: number) {
    const sp = Math.hypot(b.vx, b.vy);
    if (b.z > 0 || sp < 0.6 || b.flags & (BF_RED_FLAG | BF_BLUE_FLAG | BF_NEUTRAL_FLAG) || !onTeamTile(this.map!, b.x, b.y, team)) {
      this.sparkDebt.delete(b.id);
      return;
    }
    const R = PHYS.ballRadius;
    let n = (this.sparkDebt.get(b.id) ?? 0) + dt * (14 + sp * 3);
    const ux = b.vx / sp, uy = b.vy / sp;
    const hot = withAlpha(team === TEAM_RED ? '#ffe2b8' : '#e2f0ff', 0.7);
    for (; n >= 1; n--) {
      /* from the back of the ball, thrown backwards and out to the sides */
      const side = (Math.random() - 0.5) * 2;
      const back = 0.8 + Math.random() * 0.6;
      const s = 1.5 + Math.random() * 2 + sp * 0.15;
      this.particles.push({
        x: b.x - ux * R * 0.8 + uy * side * R * 0.6, y: b.y - uy * R * 0.8 - ux * side * R * 0.6,
        vx: (-ux * back + uy * side * 0.7) * s, vy: (-uy * back - ux * side * 0.7) * s,
        life: 0, max: 0.15 + Math.random() * 0.15, color: Math.random() < 0.5 ? hot : withAlpha(teamColor(team), 0.65), size: 0.026 + Math.random() * 0.016, streak: true,
      });
    }
    this.sparkDebt.set(b.id, n);
  }

  burst(x: number, y: number, color: string, n = 18, speed = 4) {
    if (hidden() || this.farOff(x, y)) return;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, s = speed * (0.4 + Math.random());
      this.particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: 0, max: 0.4 + Math.random() * 0.4, color, size: 0.06 + Math.random() * 0.08 });
    }
  }
  /* a ball frozen solid thaws: the block cracks apart into square ice chips flung out, and a quick white flash ring */
  shatter(x: number, y: number) {
    if (hidden()) return;
    const R = PHYS.ballRadius;
    this.rings.push({ x, y, r: R * 1.5, life: 0, max: 0.22, color: 'rgba(230,250,255,0.9)', width: 0.05 });
    const cols = ['#ffffff', '#e8fbff', '#b8ecff', '#8fdcff', '#5fb8e8'];
    for (let i = 0; i < 22; i++) {
      const a = (i / 22) * Math.PI * 2 + Math.random() * 0.3, s = 2 + Math.random() * 3.5;
      /* from the block's edge, not its middle */
      const e = R * (0.9 + Math.random() * 0.3);
      this.particles.push({ x: x + Math.cos(a) * e, y: y + Math.sin(a) * e, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: 0, max: 0.3 + Math.random() * 0.3, color: cols[i % cols.length], size: 0.05 + Math.random() * 0.06, square: true });
    }
  }
  /* Mystery powerups: an orb was grabbed and gave this (1 + POWERUPS index). Its icon pops out of the orb, rises and
     fades, with a ring and a few sparks in its color, so everyone sees what it was. */
  private reveals: { x: number; y: number; kind: number; at: number }[] = [];
  puReveal(x: number, y: number, kind: number) {
    if (hidden()) return;
    this.reveals.push({ x, y, kind, at: performance.now() });
    const c = puColor(kind);
    this.ring(x, y, 0.75, c, 0.4, 0.08);
    this.burst(x, y, c, 12, 3);
  }
  private drawReveals(g: CanvasRenderingContext2D, now: number) {
    const DUR = 1100;
    this.reveals = this.reveals.filter((r) => now - r.at < DUR);
    for (const r of this.reveals) {
      const k = (now - r.at) / DUR;
      /* out with a little overshoot, hold, then up and away */
      const pop = k < 0.22 ? easeOutBack(k / 0.22) : 1;
      const rise = k < 0.45 ? 0 : easeOut((k - 0.45) / 0.55) * 0.45;
      const a = k < 0.6 ? 1 : 1 - (k - 0.6) / 0.4;
      g.save();
      g.globalAlpha = Math.max(0, a);
      g.translate(r.x, r.y - 0.15 - rise);
      g.scale(0.4 + 0.75 * pop, 0.4 + 0.75 * pop);
      drawPowerup(g, 0, 0, r.kind, 0, 0);
      g.restore();
    }
  }
  /* (fire false: a shockwave, no explosion: a 3D view stands up the ring only, Boostball's goal blast) */
  ring(x: number, y: number, r: number, color: string, max = 0.45, width = 0.12, fire = true) {
    if (hidden() || this.farOff(x, y)) return;
    const a = this.fxAnchor;
    this.rings.push(a ? { x, y, r, life: 0, max, color, width, a } : { x, y, r, life: 0, max, color, width });
    this.onRing?.(x, y, r, color, a, fire);
  }
  /* 3D views (game/view3d/pieces3d.ts): a ring was added, for a blast standing up (bombs, Rolling Bombs, Freeze, Shock);
     a: the ball it rides on (a spawn or celebration's), or null */
  onRing: ((x: number, y: number, r: number, color: string, a: FxAnchor | null, fire: boolean) => void) | null = null;
  trail(id: number, ms: number, now: number) {
    if (hidden()) return;
    this.trails.set(id, now + ms);
  }
  /* A capture or goal, in the scorer's unlocked style. */
  /* the Konami code easter egg (Play.tsx): your ball glows in cycling rainbow colors until then. Yours only. */
  rainbowUntil = 0;
  private rainbow(ctx: CanvasRenderingContext2D, x: number, y: number, t: number) {
    const R = PHYS.ballRadius;
    ctx.save();
    ctx.lineWidth = 0.09;
    ctx.lineCap = 'round';
    for (let i = 0; i < 6; i++) {
      const a = t * 2.4 + (i * Math.PI) / 3;
      ctx.strokeStyle = `hsl(${(t * 140 + i * 60) % 360}, 95%, 62%)`;
      ctx.beginPath();
      ctx.arc(x, y, R * 1.38, a, a + Math.PI / 3.2);
      ctx.stroke();
    }
    ctx.restore();
    if (!this.quiet && Math.random() < 0.35) {
      const a = Math.random() * Math.PI * 2;
      this.particles.push({ x: x + Math.cos(a) * R, y: y + Math.sin(a) * R, vx: Math.cos(a) * 1.2, vy: Math.sin(a) * 1.2, life: 0, max: 0.5, color: `hsl(${Math.floor(Math.random() * 360)}, 95%, 65%)`, size: 0.05 });
    }
  }

  /* id: the scoring ball, which the celebration follows */
  celebrate(x: number, y: number, team: Team, style: string, id?: number) {
    if (id !== undefined) return this.withAnchor(id, x, y, () => this.celebrate(x, y, team, style));
    if (hidden() || this.fxOff.celebrations) return;
    const c = teamColor(team);
    switch (style) {

      /* store celebrations (src/shared/store.ts) */

      default:
        this.confetti(x, y, team);
    }
  }

  confetti(x: number, y: number, team: Team) {
    const colors = [teamColor(team), '#ffffff', COLORS.yellow];
    for (let i = 0; i < 46; i++) {
      const a = Math.random() * Math.PI * 2, s = 3 + Math.random() * 6;
      this.particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 2, life: 0, max: 0.8 + Math.random() * 0.7, color: colors[i % 3], size: 0.08 + Math.random() * 0.08 });
    }
  }

  /* ---------- frame ---------- */

  draw(d: DrawInput, dt: number) {
    if (!(dt > 0)) dt = 0;
    TPG = tpSheets(packId);
    TP_FLAT = !!d.flatSpin;
    try {
      this.drawFrame(d, dt);
    } finally {
      /* (the edge fade's strips: the fade over what was drawn into them this frame) */
      if (!this.floorPass) this.ef.finish();
      TPG = null;
      if (DRAW_BACKEND) {
        BE.end();
        useBackend(canvasBackend);
      }
    }
  }

  /* (BALL_INDEX) the frame's balls by id, the first of each id as d.balls.find gives it: an entry per id kept from frame
     to frame and stamped with the frame it holds a ball for, so the index makes nothing new a frame */
  private byId = new Map<number, { b: BallView; f: number }>();
  private byIdFrame = 0;
  /* (BALL_INDEX) the balls the floor pieces react to (alive, on the ground, not a big ball), in order; -1: not made
     this frame */
  private ground: BallView[] = [];
  private groundFrame = -1;
  /* the change of hands' look this frame (eggHandoff.ts), from the balls as drawn */
  private eggHandFrame(d: DrawInput, R: number): HandoffOut {
    const live = (id: number) => { const b = this.ballOf(d, id); return b && b.flags & BF_ALIVE && b.id !== EGG_ID ? b : undefined; };
    const eb = this.ballOf(d, EGG_ID);
    const out = this.eggHand.frame({
      now: performance.now(),
      holder: d.egg?.holder ?? 0,
      spot: (id) => { const b = live(id); return b ? heldEggSpot(b.x, b.y, R, airScale(b.z)) : undefined; },
      loose: eb && eb.flags & BF_ALIVE ? { x: eb.x, y: eb.y } : null,
      low: this.low,
      teamOf: (id) => d.players.get(id)?.team ?? 0,
      alive: () => d.balls.filter((b) => b.flags & BF_ALIVE && b.id !== EGG_ID && !isBigBall(b.id)),
    });
    return out;
  }
  private ballOf(d: DrawInput, id: number): BallView | undefined {
    if (!BALL_INDEX) return d.balls.find((b) => b.id === id);
    const e = this.byId.get(id);
    return e && e.f === this.byIdFrame ? e.b : undefined;
  }
  private groundOf(d: DrawInput) {
    if (this.groundFrame !== this.byIdFrame) {
      const G = this.ground;
      G.length = 0;
      for (let i = 0; i < d.balls.length; i++) { const b = d.balls[i]; if (b.flags & BF_ALIVE && !(b.z > 0) && !isBigBall(b.id)) G.push(b); }
      this.groundFrame = this.byIdFrame;
    }
    return this.ground;
  }
  private drawFrame(d: DrawInput, dt: number) {
    phase?.('tiles');
    if (BALL_INDEX) {
      const M = this.byId, fr = ++this.byIdFrame;
      /* (ids that have left are dropped now and then, not each frame) */
      if (M.size > 64 && M.size > d.balls.length * 4) M.clear();
      for (let i = 0; i < d.balls.length; i++) {
        const b = d.balls[i];
        let e = M.get(b.id);
        if (!e) M.set(b.id, (e = { b, f: 0 }));
        if (e.f !== fr) { e.b = b; e.f = fr; }
      }
    }
    /* (ctx: the frame's context; while a thing near the box's edge is drawn, the edge fade's tee, edgeFade.ts) */
    const ctx0 = this.ctx;
    let ctx = ctx0;
    const W = this.canvas.width, H = this.canvas.height;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    let S = this.scale * this.dpr; /* device px per tile */
    /* the whole-map view eases the camera out until the arena fits */
    let camera = d.camera;
    if (this.arena && !this.floorPass) ({ S, camera } = this.arenaFrame(W, H, camera));
    else if (this.sideFit && this.map && !this.floorPass) camera = this.sideFitCamera(W / S, H / S, camera);
    /* (SPRITE_STORE: the scale before the whole-map view's ease, which is where an ease back in ends) */
    const S0 = S;
    const wantOverview = this.showOverview || this.intro ? 1 : 0;
    /* A timed tween: quick for the whole-map key, about a second's ease-out for the pan in to you during the countdown
       (game/introPan.ts). One slow frame (the game starting up) moves it at most a 30th of a second, so it never jumps. */
    this.overview = this.overviewTween.step(dt, this.showOverview, this.intro);
    if (this.map && this.overview > 0 && !this.floorPass) {
      const mm = this.map, k = this.overview;
      const fit = Math.min(1, Math.min(W / (mm.w * S), H / (mm.h * S)) * 0.94);
      /* zoom in even steps (the scale blended in log space), and the camera kept on the same blend */
      S *= Math.pow(fit, k);
      const kc = fit < 1 ? (1 - Math.pow(fit, k)) / (1 - fit) : k;
      camera = { x: camera.x + (mm.w / 2 - camera.x) * kc, y: camera.y + (mm.h / 2 - camera.y) * kc };
    }
    this.quiet = d.reduceEffects || this.low;
    /* (fxTiers.ts LITE_BACKDROP) Low draws the plain backdrop, as Auto's plain backdrop step does */
    /* (a painted scene keeps its still picture on Low: one copy a frame, no motion; Auto's plain step still hides it) */
    const plainBd = d.plainBackdrop || (LITE_BACKDROP.on && this.quality === 'low' && !SCENE_SET.has(currentBackdrop()));
    if (!this.floorPass) {
      this.plainNow = !!plainBd;
      this.barColors(this.plainNow);
    }
    /* (a 3D view's floor: see-through beyond the map and through open air) */
    if (this.floorPass) {
      this.floorTrack?.still(true);
      ctx.clearRect(0, 0, W, H);
      this.floorTrack?.still(false);
    }
    /* (with a map, only where its picture leaves it showing: culledBackdrop, below) */
    else if (!cullOn() || !this.map) { phase?.('backdrop'); this.backdrop(ctx, W, H, camera, S, d.now / 1000, plainBd); phase?.('tiles'); }
    if (!this.map) return;
    this.meterTops.clear();
    this.tagTops.clear();
    /* a multi-layer map: the layer you're on (kept while your ball is popped) */
    const layered = !!this.drawViews;
    if (layered && d.viewLayer !== undefined && this.drawViews![d.viewLayer]) this.viewFl = d.viewLayer;
    const V = this.viewFl;
    this.ensureLayer();
    const m = this.map;
    const ox = W / 2 - camera.x * S, oy = H / 2 - camera.y * S;
    /* (a 3D view's floor: whole canvas pixels, where view3d.ts lays the picture on the map) */
    const snap = this.floorPass ? 1 : Math.max(1, Math.round((typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1) / this.dpr));
    const sx0 = Math.round(ox * snap) / snap, sy0 = Math.round(oy * snap) / snap;
    /* while the camera moves, the picture sits at the camera's exact position instead (subpixelShift), so the view
       moves by just what the camera did each frame; still, it's back on whole pixels */
    const sub = this.subpixel && !this.floorPass ? this.subpixelShift(ox - sx0, oy - sy0, ox, oy, dt) : null;
    const sx = sub ? sx0 + sub.x : sx0, sy = sub ? sy0 + sub.y : sy0;
    this.lastXform = { S, sx, sy };
    /* the edge fade (edgeFade.ts): on with the feather's strips, 2D, not on Low unless asked, nor under the 50 fps floor's
       'no edge fade' step (game/autoNotch.ts floorOrder) */
    const efMode = this.edgeFadeMode;
    if (!this.floorPass) this.ef.frame(ctx0, this.feather, W, H, !this.project3d && efMode !== 'off' && (efMode === 'all' || (!this.low && !this.auto.edges)));
    else this.ef.on = false;
    const ef = this.ef.on ? this.ef : null;
    /* (PAINT_BUDGET) a new frame's time for painting pictures */
    PAINT_MS = 0;
    if (DRAW_BACKEND) {
      const xf = this.beXf;
      xf.S = S; xf.sx = sx; xf.sy = sy; xf.W = W; xf.H = H; xf.dpr = this.dpr;
      /* (a 3D view's floor is painted at its own fixed scale) */
      FS = S;
      xf.rs = RS = SPRITE_STORE && !this.floorPass ? this.rasterScale(S, d.now, this.overview > 0 && !wantOverview ? S0 : 0) : S;
      useBackend(this.backend);
      BE.begin(ctx, xf);
    }
    /* (a painted scene: the map sits on its ground; baked with the map's picture where it can be: groundPic) */
    const gr = !plainBd && !this.floorPass ? this.groundPic(m) : null;
    if (cullOn() && !this.floorPass) {
      phase?.('backdrop');
      this.csAt = plainBd || gr ? null : { S, sx, sy };
      this.culledBackdrop(ctx, W, H, camera, S, sx, sy, d.now / 1000, plainBd);
      this.csAt = null;
      phase?.('tiles');
    }
    /* (else with the cull, drawn in the backdrop: backdropEnd) */
    if (this.hoverBalls && !this.floorPass) {
      this.drawnBalls.clear();
      this.drawnOrbs.clear();
    }
    const padHover = POLISH_LIVE && this.hoverBalls && !this.floorPass;
    ctx.imageSmoothingEnabled = true;
    let layerDone = false;
    const ft = this.floorPass ? this.floorTrack : null;
    ft?.still(true);
    if (layered) {
      /* the floors below yours, darkened, then yours over them (its open air lets them show) */
      /* (a 3D view draws the floors below at their own heights) */
      /* (each floor on its own, FLOOR_ONLY: none below) */
      if (!this.floorPass && !FLOOR_ONLY) for (let l = 0; l < V; l++) if (this.relOf(l) === 1) ctx.drawImage(this.dimCans[l], sx, sy, m.w * S, m.h * S);
      ctx.drawImage(this.layerCans[V], sx, sy, m.w * S, m.h * S);
    } else {
      /* (fxTiers.ts LITE_TILES: Medium and Low draw the low-res picture only where a sharp piece isn't built yet) */
      const lite = LITE_TILES.on && this.quality !== 'high' && this.chunked && S > this.layerPx * 1.2;
      phase?.('tilelayer');
      if (gr) ctx.drawImage(gr.c, sx - gr.pad * S, sy - gr.pad * S, (m.w + gr.pad * 2) * S, (m.h + gr.pad * 2) * S);
      else if (!lite || !this.drawChunks(ctx, m, S, sx, sy, W, H, true)) ctx.drawImage(this.layer!, sx, sy, m.w * S, m.h * S);
      phase?.('tiles');
      if (lite) layerDone = true;
    }
    phase?.('chunks');
    if (!layerDone && this.chunked && S > this.layerPx * 1.2) this.drawChunks(ctx, m, S, sx, sy, W, H);
    ft?.still(false);
    /* the map carried on past the box's edge and faded (feather, above): its still picture only */
    if (this.feather && !this.floorPass && !this.project3d) this.paintFeather(m, layered ? this.layerCans[V] : this.layer!, S, sx, sy);
    phase?.('tiles');
    /* map art on the floor, under the pieces and cut away by the walls (mapArt.ts); still with effects off */
    const artOpts: ArtDraw | null = this.artOn && this.art.has ? { S, sx, sy, W, H, t: d.now / 1000, fx: !d.reduceEffects && !this.low && !FAST, floor: V, layered, mask: layered ? layerView(m, V) : this.artMask ?? m, baked: this.artBake ? this.artBaked : undefined } : null;
    if (artOpts) this.art.draw(ctx, 'under', artOpts);
    ctx.setTransform(S, 0, 0, S, sx, sy);
    /* map hints (hintArt.ts): baked into the picture above; here only the bobbing ones, or all of them on a multi-layer map */
    if (!this.floorPass) this.hintStats.frame = 0;
    if (this.hints && this.hintsOn && !this.floorPass) {
      const hm = hintMod();
      this.hintStats.frame = hm && (!this.hintBake || this.hintBob) ? hm.drawHints(ctx, this.hints, { t: d.now / 1000, bob: this.hintBob, part: this.hintBake ? 'moving' : 'all', view: { x0: -sx / S, y0: -sy / S, x1: (W - sx) / S, y1: (H - sy) / S } }) : 0;
    }
    if (DECOR && this.decorLv > 0 && !this.floorPass && !layered) DECOR.drawDecorLive(ctx, m, { x0: -sx / S, y0: -sy / S, x1: (W - sx) / S, y1: (H - sy) / S }, d.now / 1000, this.decorLv, COLORS);
    /* (fxTiers.ts LITE_PLACE) on Low a map's place (its room and decor) is one picture, made once per scale: its decor stands still */
    if (m.def.place) {
      /* (Medium and High: the same still picture without the moving pieces, which draw each frame with the home's light) */
      if (LITE_PLACE.on) {
        const low = this.quality === 'low';
        ft?.still(true);
        this.placePic(ctx, m.def.place, S, low);
        ft?.still(false);
        if (!low) {}
      } else {}
    }
    const minePetEarly = !this.floorPass && d.myPetShow === 'dim';

    const view = { x0: -sx / S - 1, y0: -sy / S - 1, x1: (W - sx) / S + 1, y1: (H - sy) / S + 1 };
    const inView = (x: number, y: number, pad = 1) => x > view.x0 - pad && x < view.x1 + pad && y > view.y0 - pad && y < view.y1 + pad;
    const t = d.now / 1000;

    /* Oil slicks lie on the floor, under everything */
    if (d.oil?.length) { const mine = d.players.get(d.you)?.team ?? 0, play = mine === TEAM_RED || mine === TEAM_BLUE; drawOil(ctx, d.oil, d.renderTick, this.quiet, (t) => ({ color: teamColor(t), dash: play && t !== mine })); }
    /* features */
    /* (multi-layer maps: what's on a floor below yours shows faded through your open air; floors above are the roof,
       drawn after the balls; other planes not at all) */
    const below = layered && V > 0 ? this.seeThroughOf(V) : null;
    const relB = (b: { fl?: number }) => (layered ? this.relOf(b.fl ?? 0) : 0);
    /* each floor on its own (floorMix.ts, shared/frameLive.ts FLOOR_ONLY): only your floor's things; on a stair the
       floor it leads to fades in over it (drawFloorMix, before the balls) */
    const solo = FLOOR_ONLY && layered && !this.floorPass;
    this.mix = solo ? this.soloMix(d, camera, V) : null;
    phase?.('features');
    /* (each recharging piece's fill as drawn this frame, by feature index: scripts/sandbox-e2e.mjs checks it moves every frame) */
    if (!this.floorPass) this.featK.clear();
    /* (GC_FEATS: the piece in hand, read by the frame's helpers below, made once a frame instead of three a piece) */
    let fSt = FEAT_UP, fI = 0;
    const progressF = (dur: number) => (fSt.u ? Math.max(0, Math.min(1, 1 - (fSt.u - d.renderTick) / dur)) : 0);
    /* a used piece's seconds until it's back (a blinking texture pack's last second, tpPack.ts blinkLit) */
    const backIn = (st: { u: number }) => (st.u ? (st.u - d.renderTick) / TICK_RATE : Infinity);
    const markF = (k: number) => {
      if (!this.floorPass) this.featK.set(fI, k);
      return k;
    };
    const fm = this.featKeys;
    /* (GC_FEATS: inView's test for every piece of the map written out, as inView(x, y) with its pad of 1, so the piece's
       middle isn't handed to a function: each number handed over is a new heap number in the optimized code, two a
       piece of the map a frame) */
    const fx0 = view.x0 - 1, fx1 = view.x1 + 1, fy0 = view.y0 - 1, fy1 = view.y1 + 1;
    /* (by index: every piece of the map, in order, as for...of; the optimized drawFrame made an iterator result for
       each piece a frame, the "next" under drawFrame in the allocation profile) */
    const feats = m.features;
    /* (a respawning powerup's next kind, as a code, when the game says; made once a frame, GC_FEATS) */
    const nextPu = (f: (typeof feats)[number], st: { s: number; u: number }) => (f.rot && d.puNext && st.u ? puCode(rotKind(f, st.u, d.puAllowed ?? powerupsFor(undefined))?.kind ?? 'grip') : d.puNext?.[f.i]);
    /* (FEAT_INDEX, featIndex.ts: only the pieces in the buckets the view touches, still in the map's order) */
    const nf = FEAT_INDEX ? visitFeats(feats, fx0, fy0, fx1, fy1) : feats.length;
    if (DRAW_BACKEND) BE.stats.piecesVisited += nf;
    /* (edge fade: a piece whose tile is over the box's edge is drawn into the strip beside it too, its state as the
       box already shows it; one wholly outside is not, edgeFade.ts. Ended at the next piece, whatever way this one ends) */
    let eff = 0;
    for (let fk = 0; fk < nf; fk++) {
      if (eff) {
        ef!.end();
        ctx = ctx0;
        eff = 0;
      }
      const f = feats[FEAT_INDEX ? featOut[fk] : fk];
      if (GC_FEATS ? !(f.cx > fx0 && f.cx < fx1 && f.cy > fy0 && f.cy < fy1) : !inView(f.cx, f.cy)) continue;
      if (DRAW_BACKEND) BE.stats.piecesDrawn++;
      const fr = layered ? this.relOf(f.layer ?? 0) : 0;
      /* (each floor on its own: also a 3D view's floor picture, which shows only its own floor's pieces) */
      if (fr >= 2 || (FLOOR_ONLY && fr)) continue;
      if (ef) {
        eff = ef.near(sx + f.cx * S, sy + f.cy * S, 0.5 * S, 0.8 * S);
        /* (fainter as its tile leaves the box, so it is all but gone when the strip stops drawing it: edgeFade.ts out) */
        if (eff) ctx = ef.begin(eff, true, ef.out(sx + f.cx * S, sy + f.cy * S, 0.5 * S));
      }
      if (fr === 1) {
        /* (a filter, since some pieces set their own alpha) */
        ctx.save();
        ctx.clip(below!);
        ctx.filter = 'brightness(0.5)';
        ctx.globalAlpha = 0.8;
      }
      const st = d.feats[f.i] ?? (GC_FEATS ? FEAT_UP : { s: 1, u: 0 });
      fSt = st;
      fI = f.i;
      const progress = GC_FEATS ? progressF : (dur: number) => (st.u ? Math.max(0, Math.min(1, 1 - (st.u - d.renderTick) / dur)) : 0);
      const stepped = this.fxTrim || this.quality !== 'high' || this.auto.pieces;
      const parts = this.partsOn;
      const spr = FEATURE_SPRITES && !TPG && !fr, nph = this.fxTrim || this.quality !== 'high' ? 16 : 32;
      const pq = GC_FEATS ? pq32 : (k: number) => Math.round(k * 32) / 32;
      const mark = GC_FEATS ? markF : (k: number) => {
        if (!this.floorPass) this.featK.set(f.i, k);
        return k;
      };
      switch (f.type) {
        case 'boost':
          if (spr && stepped) {
            const on = !!st.s, k = on ? 0 : mark(pq(progress((d.timing ?? TIMING).boostCooldown))), ph = on ? phaseOf(t, 1 / 1.4, nph) : 0;
            if (GC_FEATS) {
              const sk = spriteSk(S), key = fm.get(f, 1, on ? 1 : 0, k, ph * 64 + nph, sk) ?? fm.set(f, 1, on ? 1 : 0, k, ph * 64 + nph, sk, `o|${f.team}|${on ? 1 : 0}|${k}|${ph}/${nph}|${sk}`);
              spriteAt(ctx, featGet(key) ?? featSprite(key, S, (g) => drawBoost(g, 0.5, 0.5, f.team, on, k, phaseT(ph, 1 / 1.4, nph))), f.cx - 0.5, f.cy - 0.5);
            } else spriteAt(ctx, featSprite(`o|${f.team}|${on ? 1 : 0}|${k}|${ph}/${nph}|${spriteSk(S)}`, S, (g) => drawBoost(g, 0.5, 0.5, f.team, on, k, phaseT(ph, 1 / 1.4, nph))), f.cx - 0.5, f.cy - 0.5);
          } else if (spr && parts) {
            /* (FEATURE_SPRITES_MORE) the pad and rings a picture; up, each chevron a picture moved out and faded along
               the pulse; recharging, the still chevrons in the picture and the refill's arc live */
            const on = !!st.s, color = f.team ? teamColor(f.team) : COLORS.boost, sk = `${f.team}|${color}|${spriteSk(S)}`;
            partAt(ctx, partSprite(`ob|${on ? 1 : 0}|${sk}`, S, -0.5, -0.5, 1, 1, (g) => (on ? boostBase(g, color, true) : drawBoost(g, 0, 0, f.team, false, 0, 0))), S, f.cx, f.cy, -0.5, -0.5);
            ctx.save();
            ctx.translate(f.cx, f.cy);
            if (on) {
              const pulse = (t * 1.4) % 1, r = 0.12 + pulse * 0.1;
              /* (the dark under-stroke of all four first, then the color, as drawBoost: they blend the same at the fade) */
              ctx.globalAlpha = 1 - pulse * 0.6;
              boostInks(color).forEach(([col, w], n) => {
                const ch = partSprite(`oc${n}|${col}|${w}|${spriteSk(S)}`, S, -0.17, -0.17, 0.34, 0.25, (g) => { g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = col; g.lineWidth = w; boostChevron(g, 0); });
                for (let i = 0; i < 4; i++) {
                  partAt(ctx, ch, S, 0, -r, -0.17, -0.17);
                  ctx.rotate(Math.PI / 2);
                }
              });
            } else {
              const k = mark(progress((d.timing ?? TIMING).boostCooldown));
              if (k > 0) progressArc(ctx, 0.38, k, color);
            }
            ctx.restore();
          } else drawBoost(ctx, f.cx, f.cy, f.team, !!st.s, st.s ? progress((d.timing ?? TIMING).boostCooldown) : mark(progress((d.timing ?? TIMING).boostCooldown)), t, TPG ? backIn(st) : Infinity, d.reduceEffects);
          break;
        case 'bomb':
          if (spr && stepped) {
            const on = !!st.s, k = on ? 0 : mark(pq(progress((d.timing ?? TIMING).bombCooldown))), ph = on ? phaseOf(t, (2 * Math.PI) / 6, nph) : 0;
            if (GC_FEATS) {
              const sk = spriteSk(S), key = fm.get(f, 2, on ? 1 : 0, k, ph * 64 + nph, sk) ?? fm.set(f, 2, on ? 1 : 0, k, ph * 64 + nph, sk, `b|${on ? 1 : 0}|${k}|${ph}/${nph}|${sk}`);
              spriteAt(ctx, featGet(key) ?? featSprite(key, S, (g) => drawBomb(g, 0.5, 0.5, on, k, phaseT(ph, (2 * Math.PI) / 6, nph))), f.cx - 0.5, f.cy - 0.5);
            } else spriteAt(ctx, featSprite(`b|${on ? 1 : 0}|${k}|${ph}/${nph}|${spriteSk(S)}`, S, (g) => drawBomb(g, 0.5, 0.5, on, k, phaseT(ph, (2 * Math.PI) / 6, nph))), f.cx - 0.5, f.cy - 0.5);
          } else if (spr && parts && st.s) {
            /* (FEATURE_SPRITES_MORE) up: the body and fuse a picture, the glow live over it */
            partAt(ctx, partSprite(`bb|${spriteSk(S)}`, S, -0.5, -0.5, 1, 1, (g) => { bombBody(g); bombFuse(g); }), S, f.cx, f.cy, -0.5, -0.5);
            ctx.save();
            ctx.translate(f.cx, f.cy);
            bombGlow(ctx, t);
            ctx.restore();
          } else drawBomb(ctx, f.cx, f.cy, !!st.s, st.s ? progress((d.timing ?? TIMING).bombCooldown) : mark(progress((d.timing ?? TIMING).bombCooldown)), t, TPG ? backIn(st) : Infinity, d.reduceEffects);
          break;
        case 'powerup': {
          /* a rotating orb shows what it gives now, and what comes next in a corner (shared/puRotate.ts) */
          const rk = f.rot && st.s && st.s !== PU_HIDDEN ? rotKind(f, Math.floor(d.renderTick), d.puAllowed ?? powerupsFor(undefined)) : null;
          /* (a sprite for a plain orb: the mystery orb and a rotating one move inside, and draw live; so does a refill at
             full quality) */
          if (spr && !rk && st.s !== PU_HIDDEN && (st.s || stepped)) {
            const code = st.s, k = code ? 0 : mark(pq(progress((d.timing ?? TIMING).powerupRespawn)));
            if (GC_FEATS) {
              const sk = spriteSk(S), key = fm.get(f, 3, code, k, 0, sk) ?? fm.set(f, 3, code, k, 0, sk, `p|${code}|${k}|${sk}`);
              spriteAt(ctx, featGet(key) ?? featSprite(key, S, (g) => drawPowerup(g, 0.5, 0.5, code, k, 0)), f.cx - 0.5, f.cy - 0.5);
            } else spriteAt(ctx, featSprite(`p|${code}|${k}|${spriteSk(S)}`, S, (g) => drawPowerup(g, 0.5, 0.5, code, k, 0)), f.cx - 0.5, f.cy - 0.5);
          } else drawPowerup(ctx, f.cx, f.cy, rk ? puCode(rk.kind) : st.s, st.s ? progress((d.timing ?? TIMING).powerupRespawn) : mark(progress((d.timing ?? TIMING).powerupRespawn)), t, TPG ? backIn(st) : Infinity, d.reduceEffects, TPG && !st.s && st.u ? nextPu(f, st) ?? 0 : 0);
          if (padHover && !fr && st.s) this.drawnOrbs.set(f.i, { x: (f.cx * S + sx) / this.dpr, y: (f.cy * S + sy) / this.dpr, r: (0.36 * S) / this.dpr, s: rk ? puCode(rk.kind) : st.s });
          if (rk) {
            const nc = puCode(rk.next);
            drawPuRotNext(ctx, f.cx, f.cy, puColor(nc), () => puIcon(ctx, nc), 1 - (rk.at - d.renderTick) / (f.rot ?? 1));
          }
          /* (a rotating orb comes back showing what it shows at that tick) */
          const next = nextPu(f, st);
          /* (a texture pack draws the classic game's mark for its own three, its art at a third in the spot, tpPowerup;
             the seconds are respawnTimers.ts's, in their own pass) */
          if (!st.s && next && st.u) drawPuNext(ctx, f.cx, f.cy, puColor(next), TPG && next <= 3 ? () => {} : () => puIcon(ctx, next));
          break;
        }
        case 'gate':
          if (spr && (stepped || !st.s)) {
            /* (the stripes' cycle; the fill's slower pulse is sampled along it) */
            const ph = st.s ? phaseOf(t, 0.5 / 0.6, nph) : 0;
            if (GC_FEATS) {
              const gs = st.s, sk = spriteSk(S), key = fm.get(f, 4, gs, 0, ph * 64 + nph, sk) ?? fm.set(f, 4, gs, 0, ph * 64 + nph, sk, `g|${gs}|${f.diag ?? ''}|${ph}/${nph}|${sk}`);
              spriteAt(ctx, featGet(key) ?? featSprite(key, S, (g) => drawGate(g, 0, 0, gs, phaseT(ph, 0.5 / 0.6, nph), f.diag)), f.x, f.y);
            } else spriteAt(ctx, featSprite(`g|${st.s}|${f.diag ?? ''}|${ph}/${nph}|${spriteSk(S)}`, S, (g) => drawGate(g, 0, 0, st.s, phaseT(ph, 0.5 / 0.6, nph), f.diag)), f.x, f.y);
          } else if (spr && parts && !f.diag) {
            /* (FEATURE_SPRITES_MORE) closed: the fill's pulse and the frame live, the stripes one picture moved along */
            const color = st.s === 1 ? COLORS.gate : st.s === 2 ? COLORS.red : COLORS.blue;
            ctx.fillStyle = withAlpha(color, 0.28 + 0.06 * Math.sin(t * 4));
            ctx.fillRect(f.x, f.y, 1, 1);
            ctx.strokeStyle = withAlpha(color, 0.9);
            ctx.lineWidth = 0.06;
            ctx.strokeRect(f.x + 0.03, f.y + 0.03, 0.94, 0.94);
            ctx.save();
            ctx.beginPath();
            ctx.rect(f.x, f.y, 1, 1);
            ctx.clip();
            partAt(ctx, partSprite(`gs|${color}|${spriteSk(S)}`, S, -1.6, -0.1, 3.7, 1.2, (g) => gateStripes(g, 0, 0, color, 0)), S, f.x + (t * 0.6) % 0.5, f.y, -1.6, -0.1);
            ctx.restore();
          } else drawGate(ctx, f.x, f.y, st.s, t, f.diag);
          break;
        case 'button':
          if (spr && GC_FEATS) {
            const on = st.s ? 1 : 0, sk = spriteSk(S), key = fm.get(f, 5, on, 0, 0, sk) ?? fm.set(f, 5, on, 0, 0, sk, `x|${on}|${sk}`);
            spriteAt(ctx, featGet(key) ?? featSprite(key, S, (g) => drawButton(g, 0.5, 0.5, !!on)), f.cx - 0.5, f.cy - 0.5);
          } else if (spr) spriteAt(ctx, featSprite(`x|${st.s ? 1 : 0}|${spriteSk(S)}`, S, (g) => drawButton(g, 0.5, 0.5, !!st.s)), f.cx - 0.5, f.cy - 0.5);
          else drawButton(ctx, f.cx, f.cy, !!st.s);
          break;
        case 'portal': {
          /* (FEATURE_SPRITES_MORE) the disc and the arrows from pictures, the swirl live between them */
          /* (drawn ready only when the room would take a ball: its exit portal resting too keeps it shut; an exit-only
             portal takes nobody, so it is never drawn lit; portalShown.ts) */
          const readyAt = portalReadyAt(f, d.feats), open = readyAt === 0;
          if (spr && parts) {
            const on = open, kind = portalKind(f), team = f.team ?? 0, ink = team ? teamColor(team) : COLORS.portal, sk = `${on ? 1 : 0}|${kind}|${team}|${ink}|${spriteSk(S)}`;
            partAt(ctx, partSprite(`pb|${sk}`, S, -0.5, -0.5, 1, 1, (g) => portalBase(g, on, kind, team, ink)), S, f.cx, f.cy, -0.5, -0.5);
            ctx.save();
            ctx.translate(f.cx, f.cy);
            ctx.globalAlpha = on ? 1 : 0.3;
            portalSwirl(ctx, on, kind, t, ink);
            ctx.restore();
            if (kind !== 'two') partAt(ctx, partSprite(`pa|${sk}`, S, -0.5, -0.5, 1, 1, (g) => { g.globalAlpha = on ? 1 : 0.3; portalArrows(g, kind, ink); }), S, f.cx, f.cy, -0.5, -0.5);
          }
          /* (the ring runs to the tick the room takes a ball again: the later of its own rest's end and its exit's,
             portalShown.ts portalReadyAt; timed on the tick this page plays its own ball at, so it ends when the room
             takes a ball at any ping. The exit of a trip seen here shows no ring while its own rest is the later one) */
          const now = d.hazardTick ?? d.renderTick;
          const ringAt = open ? 0 : portalRingAt(f, d.feats, readyAt);
          const pt = ringAt < 0 ? null : portalTimer(this.portalWaits, f.i, ringAt, now);
          if (!(spr && parts)) drawPortal(ctx, f.cx, f.cy, open, portalKind(f), t, f.team, pt?.k ?? 0, pt ? (ringAt - now) / TICK_RATE : Infinity, d.reduceEffects);
          if (pt && !TPG) drawPortalRing(ctx, f.cx, f.cy, pt.k, f.team ? teamColor(f.team) : COLORS.portal);
          break;
        }
        case 'door': {
          const tick = d.renderTick, ph = f.phase ?? 0;
          const open = doorOpenAt(Math.floor(tick), ph), left = doorChangeIn(Math.floor(tick), ph);
          drawDoor(ctx, f.x, f.y, !open, left / (open ? TIMING.doorOpen : TIMING.doorShut), open && left <= TIMING.doorWarn, d.reduceEffects ? 0 : t);
          break;
        }
        case 'bumper': {
          /* lights up when a ball touches it */
          const now = performance.now();
          const gb = BALL_INDEX ? this.groundOf(d) : d.balls;
          for (let bi1 = 0; bi1 < gb.length; bi1++) {
            const b = gb[bi1];
            if (!BALL_INDEX && (!(b.flags & BF_ALIVE) || b.z > 0 || isBigBall(b.id))) continue;
            if ((b.x - f.cx) ** 2 + (b.y - f.cy) ** 2 < (PHYS.ballRadius + PHYS.bumperRadius + 0.08) ** 2) this.bumped.set(f.i, now);
          }
          const hit = this.bumped.get(f.i);
          const flash = hit === undefined ? 0 : Math.max(0, 1 - (now - hit) / 320);
          /* (MAP_SPRITES) a bumper at rest is a picture; lit, it is drawn live */
          if (MAP_SPRITES && spr && flash === 0) {
            const k = f.kick ?? 1;
            spriteAt(ctx, featGet(`bu|${k}|${spriteSk(S)}`) ?? featSprite(`bu|${k}|${spriteSk(S)}`, S, (g) => drawBumper(g, 0.5, 0.5, 0, k)), f.cx - 0.5, f.cy - 0.5);
          } else drawBumper(ctx, f.cx, f.cy, flash, f.kick ?? 1);
          break;
        }
        case 'exit': drawExit(ctx, f.cx, f.cy, d.reduceEffects ? 0 : t); break;
        case 'swappad': {
          /* glows (both ends) while a ball is on it or on its pair (teamArt.ts) */
          const pr = f.pair !== undefined ? m.features[f.pair] : undefined;
          let busy = 0;
          if (BALL_INDEX) {
            /* (the ground balls made once a frame; both ends tested without a new list a ball) */
            const gb = this.groundOf(d), rr = (PHYS.ballRadius + TEAM_MECH.pad.radius + 0.1) ** 2;
            for (let bi2 = 0; bi2 < gb.length && !busy; bi2++) {
              const b = gb[bi2];
              if ((b.x - f.cx) ** 2 + (b.y - f.cy) ** 2 < rr || (pr && (b.x - pr.cx) ** 2 + (b.y - pr.cy) ** 2 < rr)) busy = 1;
            }
          } else for (let bi2 = 0; bi2 < d.balls.length; bi2++) {
            const b = d.balls[bi2];
            if (!(b.flags & BF_ALIVE) || b.z > 0 || isBigBall(b.id)) continue;
            for (const q of pr ? [f, pr] : [f]) if ((b.x - q.cx) ** 2 + (b.y - q.cy) ** 2 < (PHYS.ballRadius + TEAM_MECH.pad.radius + 0.1) ** 2) busy = 1;
          }
          drawSwapPad(ctx, f.cx, f.cy, { on: !!st.s, busy, paired: !!pr, t: d.reduceEffects ? 0 : t });
          break;
        }
        case 'bwall': drawButtonWall(ctx, f.x, f.y, (d.feats[f.i]?.s ?? (f.shutFirst ? 1 : 0)) !== 0, !!f.shutFirst); break;
        case 'checkpoint':
          /* plain floor on a top-down map */
          if (m.gravity) drawCheckpoint(ctx, f.cx, f.cy, this.checkpoints.has(f.i) ? teamColor(d.players.get(d.you)?.team ?? 0) : null, d.reduceEffects ? 0 : t);
          /* Pick on respawn: its number key while you're popped */
          if (m.gravity && d.cpPick?.has(f.i)) drawCpNumber(ctx, f.cx, f.cy - 0.95, d.cpPick.get(f.i)!, t);
          break;
        case 'spike':
          /* a black hole swirls and draws the floor around it in */
          if (f.hole) drawHoleLive(ctx, f.cx, f.cy, d.reduceEffects ? 0 : t, false, f.holeK ?? 1, f.holeR ?? d.holeReach, t);
          break;
        case 'whitehole':
          drawHoleLive(ctx, f.cx, f.cy, d.reduceEffects ? 0 : t, true, f.holeK ?? 1, f.holeR, t);
          break;
        case 'flag': {
          const carried = d.carriers.has(f.i);
          const locked = f.team === 0 && (d.flagLock ?? 0) > d.renderTick;
          /* every flag home is marked by the small dashed ring (steady at home, slowly pulsing when taken) */
          /* (a 3D view stands its flags up as 3D flags: view3d/flag3d.ts) */
          /* (every home spot keeps its capture ring, under the flag: flagRing.ts; a texture pack's cell draws its own) */
          if (!TPG) drawFlagRing(ctx, f.cx, f.cy, teamColor(f.team), carried, t);
          if (!this.floorPass) {
            const fa = carried ? 0.3 : locked ? 0.4 : 1;
            /* (FLAG_SPRITES, or Auto's 'baked flags' step: one of the cloth's phases, as the pieces' sprites) */
            if ((FLAG_SPRITES || this.auto.flags) && !TPG && !fr) {
              const nf = nph * 2, fp = flagPhase(performance.now() / 1000, f.cx, nf);
              spriteAt(ctx, featSprite(`F|${f.team}|${fa}|${fp}/${nf}|${teamColor(f.team)}|${spriteSk(S)}`, S, (g) => drawFlag(g, 0.5, 0.5, f.team, fa, 1, undefined, flagPhaseT(fp, nf))), f.cx - 0.5, f.cy - 0.5);
            } else drawFlag(ctx, f.cx, f.cy, f.team, fa, 1);
          }
          if (locked) {
            /* a ring that fills as the flag comes back into play */
            const left = (d.flagLock! - d.renderTick) / TICK_RATE;
            ctx.strokeStyle = withAlpha(COLORS.yellow, 0.85);
            ctx.lineWidth = 0.07;
            ctx.beginPath();
            ctx.arc(f.cx, f.cy, 0.6, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (1 - Math.min(1, left / (d.flagLockSecs || 5))));
            ctx.stroke();
            ctx.font = '700 0.42px "Inter Variable", system-ui, sans-serif';
            ctx.textAlign = 'center';
            ctx.fillStyle = COLORS.text;
            ctx.fillText(String(Math.ceil(left)), f.cx, f.cy + 1.05);
            ctx.textAlign = 'start';
          }
          break;
        }
      }
      if (fr === 1) ctx.restore();
    }
    if (eff) {
      ef!.end();
      ctx = ctx0;
    }

    phase?.('pieces');
    /* Mines, on top of the floor pieces */
    for (const mn of d.mines ?? []) if (inView(mn.x, mn.y) && (!layered || (mn.l ?? 0) === V)) drawMine(ctx, mn.x, mn.y, teamColor(mn.team as Team), d.renderTick >= mn.arm, t);
    /* extra life pieces (Lives), still at their spot (like powerups: you grab one at its edge) */
    for (const h of d.lifeOrbs ?? []) if (inView(h.x, h.y)) drawLifeOrb(ctx, h.x, h.y);
    /* Boost pads (game/boostArt.ts) */
    /* (boost pads are on the ground: each floor on its own shows them only there) */
    if (!solo || V === 0) for (const bp of d.boostPads ?? []) if (inView(bp.x, bp.y)) drawBoostPad(ctx, bp, t, !!d.reduceEffects);
    /* item pads (game/itemArt.ts), on their own layer */
    for (const ip of d.itemPads ?? []) if (inView(ip.x, ip.y) && (!layered || ip.l === V)) drawItemPad(ctx, ip, t, !!d.reduceEffects);
    /* Sitter blocks, until their time is up */
    for (const sb of d.sitters ?? []) if (sb.die > d.renderTick && inView(sb.x, sb.y) && (!layered || (sb.l ?? 0) === V)) drawSitter(ctx, sb.x, sb.y, SITTER.half, teamColor(sb.team as Team), (sb.die - d.renderTick) / SITTER.life, t, !!d.reduceEffects);
    /* the new modes: under the balls (trails, the course, a ghost) */
    const modeDraw: ModeDraw | null = d.mode ? { balls: d.balls, renderTick: d.renderTick, now: d.now, you: d.you, players: d.players, reduce: !!d.reduceEffects, quality: this.low ? 'low' : this.quality, inView, ...(this.floorPass ? { floor: true } : {}) } : null;
    if (modeDraw) d.mode!.drawUnder?.(ctx, modeDraw);

    {

      const belts = beltsOf(layered ? layerView(m, V) : m);
      const phase = t * 1.1, beltPx = MAP_SPRITES ? Math.round(S) : 0;
      for (const [bx, by, bc, bk, bt] of belts) if (inView(bx + 0.5, by + 0.5)) drawConveyor(ctx, m, bx, by, bc, phase * bk, bt, beltPx);
    }
    /* free belts run and fans blow (objectArt.ts) */
    if (m.objIx) drawObjectsLive(ctx, m, t, inView, layered ? V : 0, !!d.reduceEffects);
    /* elastic bands bend round the balls sunk in them and twang; sticky walls pull strands that snap (stretchArt.ts) */
    {
      const sf = GC_DRAW ? this.gcStretch : { m, layered, layer: layered ? V : 0, balls: d.balls, cam: camera, fx: !d.reduceEffects && !this.low, now: d.now };
      if (GC_DRAW) {
        sf.m = m;
        sf.layered = layered;
        sf.layer = layered ? V : 0;
        sf.balls = d.balls;
        sf.cam = camera;
        sf.fx = !d.reduceEffects && !this.low;
        sf.now = d.now;
      }
      this.stretch.update(sf);
      this.stretch.drawBands(ctx, sf, inView, REST_PICS);
      this.stretch.drawStrands(ctx, sf);
    }
    /* the hazards: lasers, spike traps, saws, crushers, platforms, crumbling floors (trapArt.ts) */
    if ((m.layers?.[0] ?? m).trapIx) {
      const fv = layered ? layerView(m, V) : m;
      drawTrapsLive(ctx, m, d.hazardTick ?? d.renderTick, d.trapSt ?? ((i) => d.feats[i]), inView, layered ? V : 0, this.quiet, trapPal(), (x, y) => floorTile(ctx, fv, x, y, true), d.now);
    }
    /* contraptions at their poses (shared/contraptions.ts: the game's prediction, or off the map's clock), on the ground */
    /* (a multi-layer map: those on the floor drawn, a crate wherever it has got to) */
    if (contraptionsOf(m).length) {
      drawContraptions(ctx, m, d.ct, d.renderTick, COLORS, inView, t, layered ? V : undefined, { quiet: this.quiet || FAST, floor: this.floorPass, pics: REST_PICS });
      /* glass cracking, shattering and growing back (ctFx.ts: client-only) */
      if (d.ct) {
        const me = this.ballOf(d, d.you);
        this.ctFx.update(m, d.ct, d.balls.filter((b) => b.flags & BF_ALIVE), dt / 1000, {
          reduce: !!d.reduceEffects, low: this.low,
          near: (x, y) => (me ? Math.max(0, 1 - Math.hypot(x - me.x, y - me.y) / 18) : 0.5),
        });
        this.ctFx.draw(ctx, d.ct);
      }
    }
    /* portal picks at the exits of a routed portal (DrawInput.routeHint): cached pictures, only on a map with one */
    if (d.routeHint && (!layered || V === 0)) {
      const rh = d.routeHint, rl = this.routeSpots(m, rh.teams);
      for (let ri = 0; ri < rl.length; ri++) {
        const q = rl[ri];
        if (!inView(q.x, q.y)) continue;
        /* (your own ball's next exit at a Turn or Player portal lit: portalRoute.ts TurnCounts, RouteBook) */
        const key = q.key.startsWith('rn|') && rh.next?.(q.fi) === q.k ? `${q.key}|on` : q.key;
        spriteAt(ctx, featSprite(`${key}|${spriteSk(S)}`, S, (g) => drawRouteHint(g, key)), q.x - 0.5, q.y - 0.5);
      }
    }
    /* the ball pit's balls (pitArt.ts), on the ground */
    phase?.('pit');
    if (hasPit(m) && (!layered || V === 0)) this.pitCache.draw(ctx, m, d.pit, inView, COLORS.light, PIT_CACHE);
    if (!d.reduceEffects && !TPG && !this.low) drawWaterMotion(ctx, layered ? layerView(m, V) : m, t, COLORS.light, !!m.gravity, inView);
    phase?.('pieces');
    /* splashes going in, and the ripples and wake of balls moving through water (the sound plays either way) */
    {
      const fxOn = !d.reduceEffects && this.overview < 0.15;
      /* (ALLOC_TRIM) one list of the balls on this floor for both, not two new ones a frame */
      if (GC_DRAW) {
        /* (GC_DRAW: the same list and inputs, refilled; their helpers made once, reading this frame's map and players) */
        const onFloor = this.gcOnFloor;
        onFloor.length = 0;
        for (let i = 0; i < d.balls.length; i++) {
          const b = d.balls[i];
          if (!isBigBall(b.id) && b.id !== EGG_ID && (!layered || (b.fl ?? 0) === V)) onFloor.push(b);
        }
        const g = this.gcFrame;
        g.m = m;
        g.layered = layered;
        g.d = d;
        const wf = this.gcWater;
        wf.m = m;
        wf.side = !!m.gravity;
        wf.balls = onFloor;
        wf.cam = camera;
        wf.fx = fxOn;
        wf.low = this.low;
        wf.light = COLORS.light;
        this.water.update(wf, dt);
        if (fxOn) this.water.drawUnder(ctx, COLORS.light);
        const sd = this.gcSand;
        sd.m = m;
        sd.side = !!m.gravity;
        sd.balls = onFloor;
        sd.inView = inView;
        sd.fx = fxOn && !this.low && !TPG;
        sd.now = d.now;
        this.sand.update(sd, dt);
      } else {
        const onFloor = d.balls.filter((b) => !isBigBall(b.id) && b.id !== EGG_ID && (!layered || (b.fl ?? 0) === V));
        this.water.update({
          m, view: (fl) => (layered ? layerView(m, fl) : m), side: !!m.gravity,
          balls: onFloor,
          alive: (b) => !!(b.flags & BF_ALIVE), cam: camera, fx: fxOn, low: this.low, light: COLORS.light,
          trail: (id) => (d.players.get(id)?.trail ?? 'none') !== 'none',
        }, dt);
        if (fxOn) this.water.drawUnder(ctx, COLORS.light);
        /* sand (sandArt.ts): the spray of grains, tracks and craters (none with effects off or on Low quality) */
        this.sand.update({
          m, view: (fl) => (layered ? layerView(m, fl) : m), side: !!m.gravity,
          balls: ALLOC_TRIM ? onFloor : d.balls.filter((b) => !isBigBall(b.id) && b.id !== EGG_ID && (!layered || (b.fl ?? 0) === V)),
          alive: (b) => !!(b.flags & BF_ALIVE), inView, fx: fxOn && !this.low && !TPG, now: d.now,
        }, dt);
      }
      this.sand.drawUnder(ctx, inView, !!m.gravity);
    }

    /* signs (MapDef.signs): a small board on a post in the tile's corner; rolling over one shows its text (Play.tsx) */
    const signs = (layered ? layerView(m, V) : m).def.signs;
    if (signs) {
      ctx.save();
      for (const k in signs) {
        const [gx, gy] = k.split(',').map(Number);
        if (!inView(gx + 0.5, gy + 0.5)) continue;
        ctx.fillStyle = '#6b4a2b';
        ctx.fillRect(gx + 0.66, gy + 0.38, 0.06, 0.5);
        ctx.fillStyle = '#f3e3b5';
        ctx.strokeStyle = '#6b4a2b';
        ctx.lineWidth = 0.04;
        ctx.beginPath();
        ctx.roundRect(gx + 0.45, gy + 0.12, 0.48, 0.32, 0.06);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#6b4a2b';
        ctx.fillRect(gx + 0.52, gy + 0.21, 0.34, 0.04);
        ctx.fillRect(gx + 0.52, gy + 0.31, 0.22, 0.04);
      }
      ctx.restore();
    }

    /* map art over the pieces, under the balls */
    if (artOpts) this.art.draw(ctx, 'over', artOpts);

    /* the whole-map view shows the map, not where people are: only your own ball is drawn while it's open */
    const flById = layered ? new Map(d.balls.map((b) => [b.id, b.fl ?? 0])) : null;
    /* (each floor on its own: a ball's floor shows fully, the stair's other floor by how far along it you are, others
       not at all; what hangs off a ball (horn, emotes, bubbles) shows with it once its floor is at least half there,
       its name fades with it) */
    const mix = this.mix;
    const fa = (id: number) => {
      if (!solo) return 1;
      const fl = flById!.get(id) ?? 0;
      return fl === V ? 1 : mix && fl === mix.o ? mix.a : 0;
    };
    /* (Knockout: everyone sees the whole arena anyway, so the whole-map view hides nobody) */
    const hideBase = (id: number) => (this.overviewHidesOthers && !this.arena && this.showOverview && this.overview > 0.15 && id !== d.you && !isBigBall(id) && id !== EGG_ID)
      /* (a ball on another plane: only its shimmer shows) */
      || (!!flById && this.relOf(flById.get(id) ?? 0) === 3)
      /* (a mode's own ball, Dungeon's foes: the mode draws it) */
      || !!d.mode?.ownsBall?.(id);
    const hide = solo ? (id: number) => hideBase(id) || fa(id) < 0.5 : hideBase;
    phase?.('splats');
    /* egg splats: none once the game ends, none with Show emotes off (eggToss.ts) */
    if ((d.phase === 'ended' || d.showEmotes === false) && (this.eggs.flights.length || this.eggs.marks.length || this.eggs.onBalls.size)) this.eggs.clear();
    if (!d.reduceEffects && !this.fxOff.floor && !(this.fxOff.floorGrav && this.map?.gravity) && fxOn('floor', this.quality) && !this.fxTrim && !this.auto.glows && this.overview < 0.15) this.floorFx(ctx, d, dt, view);
    /* without the floor effects, splats still show (their simple version) */
    else if (this.overview < 0.15 && (this.splats.length || this.eggs.marks.length)) this.drawSplats(ctx, performance.now());
    if (!this.fxOff.tags && this.overview < 0.15) {}
    /* respawn timers (respawnTimers.ts): inside each used piece's own tile, over every piece, splat and tag, under the balls */
    if (d.respawnTimers && !this.floorPass) drawRespawnTimers(ctx, m.features, d.feats, d.renderTick, (f) => inView(f.cx, f.cy) && (!layered || this.relOf((f as { layer?: number }).layer ?? 0) === 0));
    const R = PHYS.ballRadius;
    phase?.('balls');
    this.eggSeen.n = 0;
    /* respawn outlines */
    for (const [id, gh] of this.ghosts) {
      const age = (d.now - gh.at) / 1000;
      /* shown from the pop until the ball appears (the spawn event clears it); this cap only cleans up strays (past
         the wait the server gave: overtime respawns grow past 12 s) */
      if (d.now > gh.end) {
        this.ghosts.delete(id);
        continue;
      }
      if (d.players.size && !d.players.has(id)) {
        this.ghosts.delete(id);
        continue;
      }
      if (layered && (gh.l ?? 0) !== V) continue;
      const color = gh.team ? teamColor(gh.team) : fxInk('#ffffff');
      const k = Math.min(1, age / 0.25);
      ctx.fillStyle = withAlpha(color, 0.16 * k);
      ctx.beginPath();
      ctx.arc(gh.x, gh.y, R, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = withAlpha(color, (0.45 + 0.2 * Math.sin(age * 6)) * k);
      ctx.lineWidth = 0.06;
      ctx.beginPath();
      ctx.arc(gh.x, gh.y, R - 0.03, 0, Math.PI * 2);
      ctx.stroke();
      if (d.egg && !d.egg.disc && d.egg.holder === id && !((this.ballOf(d, id)?.flags ?? 0) & BF_ALIVE)) {
        const sp = heldEggSpot(gh.x, gh.y, R);
        ctx.globalAlpha = 0.85 * k;
        drawEgg(ctx, sp.x, sp.y, 0.38, 0.95);
        ctx.globalAlpha = 1;
        this.seeEgg(sp.x, sp.y);
      }
    }

    STILL = this.quiet;
    TRIM = FLAIR_TRIM && (this.fxTrim || this.auto.flairs);
    BALL_S = BALL_SPRITE ? S : 0;
    /* A ball that wasn't in the last frame (back from being hidden by a Cloak, or new) starts its trail and roll
       afresh, so nothing is drawn across where it was unseen */
    /* (GC_DRAW: the last frame's set but one, emptied, instead of a new one) */
    const ids = GC_DRAW ? this.spareIds : new Set<number>();
    if (GC_DRAW) ids.clear();
    for (let bi3 = 0; bi3 < d.balls.length; bi3++) {
      const b = d.balls[bi3];
      ids.add(b.id);
      if (this.prevIds.has(b.id)) continue;
      this.hist.delete(b.id);
      this.trailK.delete(b.id);
      this.heading.delete(b.id);
      const r = this.rolls.get(b.id);
      if (r) { r.x = b.x; r.y = b.y; }
    }
    if (GC_DRAW) this.spareIds = this.prevIds;
    this.prevIds = ids;
    if (SCENE_BUDGET && !this.floorPass) {
      const me = this.ballOf(d, d.you), mine = me && me.flags & BF_ALIVE;
      this.budget.lim = budgetLimits(this.low ? 'low' : this.quality);
      this.budget.plan(d.balls, view.x0 - 1, view.y0 - 1, view.x1 + 1, view.y1 + 1, hide, d.you, d.egg?.holder ?? -1, mine ? me.x : (view.x0 + view.x1) / 2, mine ? me.y : (view.y0 + view.y1) / 2);
      if (DRAW_BACKEND) BE.stats.farBalls += this.budget.far;
    } else this.budget.off();
    /* (SHARP_CELLS, skinCells) cell-painted skins sharp on High and Medium, for the balls nearest yours */
    const cme = this.ballOf(d, d.you), cmine = cme && cme.flags & BF_ALIVE;
    cellPlan(ctx, !this.low && !FAST, d.balls, cmine ? cme.x : (view.x0 + view.x1) / 2, cmine ? cme.y : (view.y0 + view.y1) / 2, view.x0 - 1, view.y0 - 1, view.x1 + 1, view.y1 + 1);
    phase?.('trails');
    /* the replay viewer's Paths, under every trail and ball */
    if (d.paths) d.paths(ctx);
    /* Eggball's aim line and pass calls (eggUiArt.ts), under the balls (a 3D view: on its floor) */
    if (d.eggUi) this.drawEggUi(ctx, d, d.eggUi);
    /* trails, all of them before any ball, so a trail never covers a ball */
    if (!d.reduceEffects) {
      for (let bi4 = 0; bi4 < d.balls.length; bi4++) {
        const b = d.balls[bi4];
        if (!(b.flags & BF_ALIVE) || isBigBall(b.id) || b.id === EGG_ID || !inView(b.x, b.y, 4) || hide(b.id) || relB(b)) continue;
        const p = d.players.get(b.id);
        if (DRAW_BACKEND && p?.trail && p.trail !== 'none') BE.stats.trails++;
        if (this.budget.level >= 2 && p?.trail && p.trail !== 'none' && this.budget.isFar(b.id)) {
          /* (SCENE_BUDGET: a far ball's trail is the plain Streak, its strength in eighths) */
          const fade = this.trailFade(b, 'streak', d.now, dt), fq = Math.round(fade * 8) / 8;
          if (fade >= 0 && fq > 0) paintTrail(ctx, this.hist.get(b.id)!, 'streak', p.team ?? 0, d.now, fq);
        } else {
          /* (edge fade, as the batched trails above) */
          const eft = ef ? ef.near(sx + b.x * S, sy + b.y * S, R * S, EF_TRAIL * S) : 0;
          this.drawTrail(eft ? ef!.begin(eft, true, ef!.out(sx + b.x * S, sy + b.y * S, R * S)) : ctx, b, p?.trail ?? 'none', p?.team ?? 0, d.now, dt);
          if (eft) ef!.end();
        }
        if (this.map && p?.team) this.teamTileSparks(b, p.team, dt);
        const trailEnd = this.trails.get(b.id) ?? 0;
        if (trailEnd > d.now && !d.reduceEffects) this.boostStreak(ctx, b, p, trailEnd, d.now);
      }
    }
    phase?.('balls');
    /* tethers, under the balls (tetherArt.ts) */
    if (d.tethers?.length) drawTethers(ctx, d.balls, d.tethers, (id) => teamColor(d.players.get(id)?.team ?? 0), { quiet: this.quiet, gravity: !!m.gravity, now: d.now, hidden: hide });
    /* Grapple ropes and bodyguards' shield links, under the balls too (teamArt.ts) */
    if (d.team) drawTeamUnder(ctx, d.balls, d.team, (id) => teamColor(d.players.get(id)?.team ?? 0), { quiet: this.quiet, now: d.now, hidden: hide, hookAt: (h) => crateHookAt(d.ct, h) });
    /* abilities' ropes, your Grapple aim, stuck arrows (abilityArt.ts) */
    if (d.abil) drawAbilitiesUnder(ctx, d.balls, d.abil, { quiet: this.quiet, hidden: hide });
    /* the floor tilted by a Tilt switch or item: drifting chevrons, the lit switch, an arrow by your ball (tiltArt.ts) */
    if (d.tilt) {
      const me0 = this.ballOf(d, d.you), me = me0 && me0.flags & BF_ALIVE ? me0 : undefined;
      /* (the chevrons stay on the map: the visible part of it) */
      drawTiltLive(ctx, d.tilt, d.renderTick, { x0: Math.max(view.x0, 0), y0: Math.max(view.y0, 0), x1: Math.min(view.x1, m.w), y1: Math.min(view.y1, m.h) }, me ?? null, d.now, this.quiet);
    }
    /* motion pieces (pieceArt.ts): fan air, loop boosters, empty cannons' barrels */
    const pieceOpts = GC_DRAW ? this.gcPieces : { now: d.now, quiet: this.quiet || FAST, you: d.you, color: (id: number) => teamColor(d.players.get(id)?.team ?? 0), inView, floor: this.floorPass };
    if (GC_DRAW) {
      this.gcFrame.d = d;
      pieceOpts.now = d.now;
      pieceOpts.quiet = this.quiet || FAST;
      pieceOpts.you = d.you;
      pieceOpts.inView = inView;
      pieceOpts.floor = this.floorPass;
    }
    const pv = layered ? layerView(m, V) : m, pb = layered ? d.balls.filter((b) => !relB(b)) : d.balls;
    drawPiecesUnder(ctx, pv, pb, pieceOpts);
    /* run ghosts (runGhostArt.ts), under the live balls */
    drawRunGhosts(ctx, d.runGhosts, d.now);
    /* Eggball overtime's answer: the end zone a Raptor Boat must be caught in (High pulsing, Medium still, Low none) */
    if (d.egg?.answer && !this.low) drawAnswerZone(ctx, d.egg.answer, d.now, this.quality === 'high');
    /* Eggball: a change of hands this frame (eggHandoff.ts); a 3D view works it out in its floor pass and draws it
       itself (eggHand3d: the scene's loose egg, drawOverlay3d's held one) */
    const hand = d.egg && !d.egg.disc ? this.eggHandFrame(d, R) : null;
    this.eggHand3d = this.floorPass ? hand : null;
    /* a Dash: its streak, afterimages and start ring under the balls (dashFx.ts; on a 3D view's floor too) */
    const dnow = performance.now();
    if (this.dash.busy) this.dash.draw(ctx, { now: dnow, renderTick: d.renderTick, ball: (id) => { const b = this.ballOf(d, id); return b && b.flags & BF_ALIVE ? b : undefined; }, color: (id) => teamColor(d.players.get(id)?.team ?? 0), low: this.low, calm: !!d.reduceEffects || motionReduced(), high: this.quality === 'high' });
    /* portal puffs under the balls, over the floor and walls (portalPuff.ts; a 3D view's floor too) */
    if (this.clouds.list.length) this.clouds.draw(ctx, dnow, this.low, this.drawViews ? (c) => (c.l ?? 0) !== this.viewFl : undefined);
    /* balls, lowest first so a ball in the air passes over the rest (on terrain, by the ground under them too) */
    const terr = terrainOf(m.def);
    /* (an arena with a ceiling, shared/shell.ts: balls reach 11 tiles up, so the height cues stretch: airScale) */
    SHELL_DRAW = !!m.def.shell;
    /* (real ramps, shared/ramps.ts: a ball up one is drawn at its height, as in the air) */
    const rampy = hasRamps(m);
    const rampH = (b: { x: number; y: number; fl?: number }) => (rampy ? rampHeightAt(layerView(m, b.fl ?? 0), b.x, b.y) : 0);
    const order = terr || rampy ? [...d.balls].sort((a, b) => a.z + rampH(a) + (terr ? terrainHeight(terr, a.x, a.y) : 0) - b.z - rampH(b) - (terr ? terrainHeight(terr, b.x, b.y) : 0)) : GC_DRAW ? byHeight(d.balls, this.gcOrder) : d.balls.some((b) => b.z > 0) ? [...d.balls].sort((a, b) => a.z - b.z) : d.balls;
    /* powerup range rings (rangeRings.ts): under the balls, and on a 3D view's floor */
    drawRangeRings(ctx, d, { floor: this.floorPass, rel: (l) => this.relOf(l), hide, blast: COLORS.blast });
    /* (a 3D view draws the balls itself; their spawn effects still start here, on the floor) */
    if (this.floorPass && this.pendingSpawn.size) for (const b of order) if (b.flags & BF_ALIVE && !hide(b.id)) this.firePendingSpawn(b, d.players.get(b.id)?.team ?? 0);
    /* each floor on its own, on a stair: the floor it leads to, faded by how far along it you are */
    if (mix) this.drawFloorMix(ctx, d, mix, S, sx, sy, W, H, t);
    /* team marks (Settings > Accessibility, lib/colorVision.ts): your teammates (watching: the red team) get a broken ring,
       so who is on your side never rests on color alone; once a frame, never per ball */
    const myT = d.players.get(d.you)?.team ?? 0;
    const markT = !teamMarksOn(getSettings()) ? -1 : myT === TEAM_RED || myT === TEAM_BLUE || myT === 3 || myT === 4 ? myT : TEAM_RED;
    if (!this.floorPass) for (let bi5 = 0; bi5 < order.length; bi5++) {
      const b = order[bi5];
      if (!(b.flags & BF_ALIVE) || !inView(b.x, b.y) || hide(b.id)) continue;
      const br = relB(b);
      if (br >= 2 || (solo && br)) continue;
      /* (edge fade: a ball over the box's edge is drawn into the strip beside it too, its skin, carried flag and marks
         with it; a ball wholly outside the box is not, edgeFade.ts) */
      const efr = ef ? R * sizeOf(b.flags) * airScale(b.z) : 0;
      const efm = ef ? ef.near(sx + b.x * S, sy + b.y * S, efr * S, (efr + 1.2) * S) : 0;
      /* (and fainter as its body leaves, box and strip alike: no pop when it stops being drawn there, edgeFade.ts out) */
      if (efm) ctx = ef!.begin(efm, true, ef!.out(sx + b.x * S, sy + b.y * S, efr * S));
      if (DRAW_BACKEND) BE.stats.balls++;
      if (this.hoverBalls && !isBigBall(b.id) && b.id !== EGG_ID) {
        if (GC_DRAW) {
          /* (GC_DRAW: each ball's spot kept and set again; whatsThis.ts only reads them in the frame) */
          let o = this.gcSpots.get(b.id);
          if (!o) this.gcSpots.set(b.id, (o = { x: 0, y: 0, r: 0 }));
          o.x = (b.x * S + sx) / this.dpr;
          o.y = (b.y * S + sy) / this.dpr;
          o.r = (PHYS.ballRadius * sizeOf(b.flags) * S) / this.dpr;
          this.drawnBalls.set(b.id, o);
        } else this.drawnBalls.set(b.id, { x: (b.x * S + sx) / this.dpr, y: (b.y * S + sy) / this.dpr, r: (PHYS.ballRadius * sizeOf(b.flags) * S) / this.dpr });
      }
      if (br === 1) {
        ctx.save();
        ctx.clip(below!);
        ctx.filter = 'brightness(0.55)';
        ctx.globalAlpha = 0.85;
      }
      const p = d.players.get(b.id);
      const team = p?.team ?? 0;
      if (this.pendingSpawn.size) this.firePendingSpawn(b, team);
      /* a boosting ball's flame, behind it (game/boostArt.ts) */
      if (b.bst && (b.z <= 0 || SHELL_DRAW)) drawBoostFlame(ctx, b.x, b.y, b.vx, b.vy, PHYS.ballRadius * sizeOf(b.flags) * airScale(b.z), t, !!d.reduceEffects);
      /* (Boostball's: a soccer ball, soccerArt.ts) */
      /* (Rally (small ball)'s: orange panels, drawPuck) */
      if (b.id === PUCK_ID) drawPuck(ctx, b.x, b.y, b.r, b.z, SHELL_DRAW, soccerGame(m.def) ? S : 0, !!rallyBallOf(m.def));
      else if (isMarsId(b.id)) drawMarsBall(ctx, b.x, b.y);
      else if (b.id === EGG_ID) {
        if (!hand?.hideLoose) {
          drawLooseEgg(ctx, b, d.egg, d.now);
          this.seeEgg(b.x, b.y);
        }
      }
      else {
        let r = this.rolls.get(b.id);
        if (!r) this.rolls.set(b.id, (r = { x: b.x, y: b.y, phase: Math.random() * 6, ux: 1, uy: 0, spin: Math.random() * 6, w: 0, sa: 0 }));
        const mx = b.x - r.x, my = b.y - r.y, dist = Math.hypot(mx, my);
        if (dist > 2) r.phase += 0; /* respawn or portal: don't spin wildly */
        else if (dist > 1e-4) {
          r.phase += dist / R;
          /* only turn the bands while really moving, so tiny nudges don't swing them around */
          const k = Math.hypot(b.vx, b.vy) < 0.4 ? 0 : Math.min(1, dist * 4);
          r.ux += (mx / dist - r.ux) * k;
          r.uy += (my / dist - r.uy) * k;
          const ul = Math.hypot(r.ux, r.uy) || 1;
          r.ux /= ul;
          r.uy /= ul;
        }
        r.x = b.x;
        r.y = b.y;
        if (b.w && dist <= 2) r.sa = (r.sa + b.w * dt) % (Math.PI * 2);
        /* Flat spin, like a ball seen from above with real physics: rolling across open floor hardly turns it;
           rubbing along a wall spins it (the contact rolls without slipping), and the spin dies away slowly. */
        if (d.flatSpin) {
          const n = dist <= 2 ? this.wallNormal(b.x, b.y, R) : null;
          if (n) r.w += ((n.x * b.vy - n.y * b.vx) / R - r.w) * Math.min(1, dt * 14);
          else r.w *= Math.exp(-dt * 0.9);
          r.spin += r.w * dt;
        }
        /* flat spin: one still pose, turned on the screen */
        const look = d.flatSpin ? { phase: 0.6, ux: Math.cos(r.spin), uy: Math.sin(r.spin), sa: r.sa } : r;
        /* Shrink and Grow draw the ball at its size; a cloaked ball is see-through to those who can see it */
        /* (and a ball just in from a Blink scales up to its size, zapArt.ts) */
        /* (a spare ball, nobody driving it, shared/spares.ts: dimmed) */
        /* (on terrain, shared/terrain.ts: a touch bigger the higher the ground, nearer the camera) */
        const size = (1 - 0.6 * (b.fk ?? 0)) * sizeOf(b.flags) * blinkScale(b.id, this.quiet) * (terr ? 1 + Math.min(6, terrainHeight(terr, b.x, b.y)) * 0.045 : 1), fade = cloakAlpha(b.flags) * (p?.spare ? SPARE_ALPHA : 1) * (b.fade ?? 1);
        /* (handover-01, Jump 3D: under the floor's level off an open edge, smaller and fainter the deeper (b.fk), its colour kept) */
        const sink = b.sink ?? 0;
        /* your own Cloak: a ring at the distance enemies start to see you (POWER.cloakReveal), red while one is inside */
        if (b.id === d.you && b.flags & BF_INVIS) {
          let seen = false;
          for (const o of d.balls) {
            const t = d.players.get(o.id)?.team;
            if (o.id === b.id || !t || t === p?.team || (t !== TEAM_RED && t !== TEAM_BLUE) || !(o.flags & BF_ALIVE)) continue;
            if (Math.hypot(o.x - b.x, o.y - b.y) < POWER.cloakReveal) { seen = true; break; }
          }
          ctx.save();
          ctx.setLineDash([0.22, 0.16]);
          ctx.lineWidth = 0.05;
          ctx.strokeStyle = seen ? 'rgba(255,96,96,0.8)' : 'rgba(255,255,255,0.32)';
          ctx.beginPath();
          ctx.arc(b.x, b.y, POWER.cloakReveal, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }
        /* (just dashed: stretched along the dash, dashFx.ts; Medium and High) */
        const st = this.floorPass ? undefined : this.dash.stretch(b.id, dnow);
        /* (stomped: squashed flat from its bottom for a moment, Stomp; Medium and High) */
        const sq = this.squashes.size && !this.floorPass ? this.squashOf(b.id, dnow) : 0;
        if (size !== 1 || fade !== 1 || st || sq) {
          ctx.save();
          ctx.globalAlpha *= fade;
          ctx.translate(b.x, b.y);
          if (st) {
            ctx.rotate(st.a);
            ctx.scale(1 + st.s, 1 - st.s * 0.45);
            ctx.rotate(-st.a);
          }
          if (sq) {
            ctx.translate(0, R);
            ctx.scale(1 + sq * 0.6, 1 - sq);
            ctx.translate(0, -R);
          }
          ctx.scale(size, size);
          ctx.translate(-b.x, -b.y);
        }
        /* (up a ramp: its height over the floor counts, so a ball rolling up one grows and casts a shadow as in the air) */
        const zz = sink > 0 ? 0 : b.z + rampH(b);
        /* the body: its team, or its skin's own look (PlayerInfo.look, set by the game page from Settings skinLook) */
        const body = p?.look ?? team;
        if (zz > 0) {
          /* in the air: a shadow on the floor, and the ball nearer the camera */
          const h = Math.min(zz, 2.5);
          if (!FAST && SHELL_DRAW) {
            /* (up a wall or on the ceiling: the shadow stays close under it, fainter the higher it is, and a ring round
               it the higher it is, so its height reads at a glance) */
            const hs = Math.min(b.z, 11), off = Math.min(0.9, hs * 0.08);
            ctx.fillStyle = `rgba(0,0,0,${Math.max(0.1, 0.32 - hs * 0.02)})`;
            ctx.beginPath();
            ctx.ellipse(b.x + off * 0.6, b.y + off, R * 0.9, R * 0.8, 0, 0, Math.PI * 2);
            ctx.fill();
            if (hs > 1.5) {
              ctx.strokeStyle = `rgba(255,255,255,${Math.min(0.55, hs * 0.05)})`;
              ctx.lineWidth = 0.05;
              ctx.beginPath();
              ctx.arc(b.x, b.y, R * airScale(b.z) + 0.12, 0, Math.PI * 2);
              ctx.stroke();
            }
          } else if (!FAST) {
            ctx.fillStyle = `rgba(0,0,0,${0.32 - h * 0.07})`;
            ctx.beginPath();
            ctx.ellipse(b.x + h * 0.28, b.y + h * 0.42, R * (1 - h * 0.12), R * (0.9 - h * 0.12), 0, 0, Math.PI * 2);
            ctx.fill();
          }
          const k = airScale(zz);
          ctx.save();
          ctx.translate(b.x, b.y);
          ctx.scale(k, k);
          ctx.translate(-b.x, -b.y);
          if (b.shape) drawShapedBall(ctx, b.shape, b.a ?? 0, b.x, b.y, body, b.id === d.you, b.flags, t, p?.skin, GC_DRAW ? velOf(b) : { x: b.vx, y: b.vy }, b.id, false);
          else drawBall(ctx, b.x, b.y, body, b.id === d.you, b.flags, t, look, p?.skin, GC_DRAW ? velOf(b) : { x: b.vx, y: b.vy }, false);
          if (body !== team) teamRing(ctx, b.x, b.y, team);
          ctx.restore();
        } else if (b.shape) drawShapedBall(ctx, b.shape, b.a ?? 0, b.x, b.y, body, b.id === d.you, b.flags, t, p?.skin, GC_DRAW ? velOf(b) : { x: b.vx, y: b.vy }, b.id, false);
        else drawBall(ctx, b.x, b.y, body, b.id === d.you, b.flags, t, look, p?.skin, GC_DRAW ? velOf(b) : { x: b.vx, y: b.vy }, false);
        if (body !== team && !(zz > 0)) teamRing(ctx, b.x, b.y, team);
        if (team === markT && b.id !== d.you) drawTeamMark(ctx, b.x, b.y, R * (zz > 0 ? airScale(zz) : 1), COLORS.light, S * size);
        if (size !== 1 || fade !== 1 || st || sq) ctx.restore();
        
        if (b.id === d.you && this.rainbowUntil > performance.now()) this.rainbow(ctx, b.x, b.y, t);
        const muddy = this.mud.get(b.id) ?? 0;
        if (muddy > 0.02) drawMud(ctx, b.x, b.y, muddy, b.id, r);
        /* in water: a blue tint and its waterline (waterArt.ts) */
        const wet = this.water.wetOf(b.id);
        if (wet && b.z <= 0) drawBallWet(ctx, b.x, b.y, R * size, wet, t, COLORS.light, !!m.gravity, b.id);
        /* in sand: sunk a little (side view) or heaped round (sandArt.ts) */
        const sandy = this.sand.sunkOf(b.id);
        if (sandy && b.z <= 0) drawBallSand(ctx, b.x, b.y, R * size, sandy.s, sandy.col, !!m.gravity);
        /* oily tracks: a glossy sheen while it's oily, fading as it wears off */
        if (b.oily) drawOily(ctx, b.x, b.y, R * size * airScale(b.z), Math.min(1, b.oily / 6), t, this.quiet);
        /* slowed by an enemy's Slow-mo: a time-warp tint, clock ticks and afterimages (slowArt.ts) */
        if (b.slow) drawSlowed(ctx, b.x, b.y, R * size * airScale(b.z), b.slow, b.vx, b.vy, t, this.quiet);
        /* the Heavy powerup: ready, or heavy now (heavyArt.ts) */
        if (b.hvy || b.hvo) drawHeavyBall(ctx, b.id, b.x, b.y, R * size * airScale(b.z), b.hvy ?? 0, !!b.hvo, t, this.quiet);
        /* Rocket's flame and gauge, Spin dash's charge (srArt.ts) */
        if (b.sr) drawSrBall(ctx, b.id, b.x, b.y, R * size * airScale(b.z), b.sr, b.vx, b.vy, t, this.quiet);
        /* the gravity powerups: Glide's wings floating down, a Ground Pound's streak, and each moment's effect (air jump
           ring, wall dust, jet flame, pound ring); Triple Jump's jumps left go in the stack below */
        const gq = b.gp ? gpRead(b.gp) : null;
        if (gq) {
          if (gq.held & GP_GLIDE && !gq.pounding && b.vy > 0.4 && b.vy < GRAV_PU.glideFall + 0.9) drawGpMove(ctx, 'glide', b.x, b.y, 1, t);
          if (gq.pounding) drawGpMove(ctx, 'pound', b.x, b.y, 0, t);
        }
        /* The marks under the ball, one stack (ballStack.ts), the jumps nearest: your jump marker (powerArt.ts JumpMark)
           or Triple Jump's pips, Dash's charges, Blink's charges, your ability meters (drawn later, abilityArt.ts, at
           meterTop) and a spare's tag (drawn later in screen pixels). It starts past a ring drawn round the ball: the
           egg holder's, the Heavy powerup's timer, the Heavy ability's rim. The dash hint slides out past them all. */
        {
          const mine = b.id === d.you;
          const Rb = R * size * (zz > 0 ? airScale(zz) : 1);
          const ab = d.abil?.balls.get(b.id);
          const ring = d.egg?.holder === b.id ? (R + 0.215) * airScale(b.z) : b.hvy || b.hvo ? Rb + 0.125 * (Rb / R) : ab?.hv ? R + 0.075 : 0;
          const st = this.stack.begin(Rb, this.dpr / S, ring);
          const jl = mine ? jumpMarkIn(d.jumps) : -1, most = d.jumpsMost ?? 0;
          /* (yours: the jump marker counts Triple Jump's, while it's on) */
          const iJ = jl >= 0 && most > 0 ? st.dots('jumps', most) : gq && gq.held & GP_TRIPLE ? st.dots('triple', GRAV_PU.tripleAir) : -1;
          const iD = b.flags & BF_DASH ? st.dots('dash', dashCharges(b.flags)) : -1;
          const iB = b.flags & BF_BLINK ? st.dots('blink', blinkCharges(b.flags)) : -1;
          const meters = mine && d.abil ? abilityMeters(d.abil, b.id, b.flags) : 0;
          for (const bit of METER_BITS) if (meters & bit) {
            const i = st.bar('meter', METER.w, METER.h);
            if (!this.meterTops.has(b.id)) this.meterTops.set(b.id, st.top(i));
          }
          if (p?.spare) this.tagTops.set(b.id, st.top(st.bar('tag', SPARE_TAG.w * st.unit, SPARE_TAG.h * st.unit)));
          if (iJ >= 0 || iD >= 0 || iB >= 0) {
            if (fade !== 1) {
              ctx.save();
              ctx.globalAlpha *= fade;
            }
            if (iJ >= 0 && st.kind[iJ] === 'jumps') this.jumpMark.draw(ctx, b.x, b.y + st.cy[iJ], jl, most, COLORS.light, st.r[iJ], st.step[iJ]);
            else if (iJ >= 0) drawJumpPips(ctx, b.x, b.y + st.cy[iJ], gq!.airLeft, GRAV_PU.tripleAir, EXTRA_PU_COLOR.triple!, st.r[iJ], st.step[iJ]);
            if (iD >= 0) drawChargePips(ctx, b.x, b.y + st.cy[iD], st.count[iD], EXTRA_PU_COLOR.dash!, st.r[iD], st.step[iD]);
            if (iB >= 0) drawChargePips(ctx, b.x, b.y + st.cy[iB], st.count[iB], EXTRA_PU_COLOR.blink!, st.r[iB], st.step[iB]);
            if (fade !== 1) ctx.restore();
          }
          /* the dash hint: the way a dash pressed now goes (powerArt.ts drawDashHint) */
          if (mine) {
            const da = dashHintIn(d.dashAim);
            if (da === da) drawDashHint(ctx, b.x, b.y, Rb, da, COLORS.light, st.hintOut(da));
          }
        }
        /* an item held (shared/items.ts): a small badge over the ball's top right */
        const held = d.itemsHeld?.get(b.id);
        if (held) drawHeldItem(ctx, b.x + R * size * 0.85, b.y - R * size * 0.85, held.k);
        /* Rally: Space held, a ring filling round the ball (drawKickCharge) */
        const kc = d.kickChg?.get(b.id);
        if (kc) drawKickCharge(ctx, b.x, b.y, R * size * airScale(b.z), kc, t);
        const gfx = this.gpFx.get(b.id);
        if (gfx) {
          const k = (performance.now() - gfx.at) / (gfx.k === 'pound' ? 650 : 420);
          if (k >= 1) this.gpFx.delete(b.id);
          else drawGpMove(ctx, GP_FX_KIND[gfx.k], b.x, b.y, gfx.k === 'pound' ? Math.max(0.01, k) : k, t);
        }
        /* grab shield: a clear bubble that pops on around the new carrier, holds, and fades away when it ends (off
           unless Settings, Display, Flash protected balls: drawGrabShield) */
        drawGrabShield(ctx, this.shields, b, R * airScale(b.z), performance.now(), shieldFlashOn());
        if (d.egg?.holder === b.id) {
          const noEgg = hand?.hide === b.id;
          drawHeldEgg(ctx, b.x, b.y, R, teamColor(team), d.now, airScale(b.z), d.egg.disc, noEgg);
          if (!noEgg) { const sp = heldEggSpot(b.x, b.y, R, airScale(b.z)); this.seeEgg(sp.x, sp.y); }
        }
        if (hand?.flash?.id === b.id) drawEggFlash(ctx, b.x, b.y, R * airScale(b.z), hand.flash.k);
        else if (d.egg?.slow?.id === b.id) drawThrowSlow(ctx, b.x, b.y, R * airScale(b.z), d.egg.slow.k, d.now);
      }
      if (br === 1) ctx.restore();
      if (efm) {
        ef!.end();
        ctx = ctx0;
      }
    }
    /* the egg toss (eggToss.ts): eggs meet balls and walls as drawn; splats on the balls over them */
    if (this.eggs.busy) this.eggToss(ctx, d, hide);
    /* (SCENE_BUDGET: not a far ball's) */

    /* the new modes: over the balls (zombies) */
    if (modeDraw) d.mode!.drawOver?.(ctx, modeDraw);
    /* abilities over the balls: heavy rims, thruster craft, the bow's draw, arrows in flight (abilityArt.ts) */
    if (d.abil) drawAbilitiesOver(ctx, d.balls, d.abil, (id) => teamColor(d.players.get(id)?.team ?? 0), { quiet: this.quiet, gravity: m.gravity || 0, now: d.now, hidden: hide, meterTop: (id) => this.meterTops.get(id) });
    /* loaded cannons over their balls, aim guides and muzzle puffs */
    drawPiecesOver(ctx, pv, pb, pieceOpts);
    /* multi-layer maps: the roof (floors above yours) and other planes' shimmer */
    if (layered && !this.floorPass && !solo) this.drawRoofs(ctx, d, S, sx, sy, W, H, t);
    phase?.('particles');
    /* effects */
    if (this.anchors.length) this.followFx(d.balls, hide, inView);
    if (this.puffs.length) this.drawPuffs(ctx, performance.now());
    if (this.spawnFx.length) this.drawSpawnFx(ctx, performance.now());
    if (this.reveals.length) this.drawReveals(ctx, performance.now());
    this.fxView = view;
    this.updateEffects(ctx, dt, d.reduceEffects);
    this.fxView = null;
    if (ef && !d.reduceEffects) this.edgeFx(S, sx, sy);
    phase?.('over');
    /* splash drops and steam, over the balls */
    this.water.drawOver(ctx, COLORS.light);
    /* sand grains in the air, over the balls */
    this.sand.drawOver(ctx);
    drawSwapLines(ctx, this.quiet);
    /* a Raptor Boat's moment (eggBoatArt.ts; started on High only) */
    if (raptorFxOn()) drawRaptorFx(ctx, d.now);
    /* Eggball: the egg on its way to its new holder, over the balls (eggHandoff.ts) */
    if (hand?.at && !this.floorPass) {
      drawEgg(ctx, hand.at.x, hand.at.y, 0.38, 0.95);
      this.seeEgg(hand.at.x, hand.at.y);
    }
    /* eggs in flight (eggToss.ts), under names and flairs */
    if (this.eggs.flights.length) this.eggs.drawFlights(ctx, performance.now(), this.quiet, inView, this.floorPass);
    /* Shock arcs and Blink warps (zapArt.ts) */
    drawZaps(ctx, d.balls, this.quiet);
    drawBlinks(ctx, this.quiet);
    /* Slow-mo's time bubble (slowArt.ts) */
    drawSlowWaves(ctx, this.quiet);
    /* where a Blink would land you now (your own screen only; kept with fewer effects, standing still) */
    if (d.blinkTo) {
      const mb = this.ballOf(d, d.you);
      drawBlinkPreview(ctx, d.blinkTo[0], d.blinkTo[1], PHYS.ballRadius * (mb ? sizeOf(mb.flags) : 1), EXTRA_PU_COLOR.blink ?? '#c56bff', this.quiet ? 0 : t);
    }
    /* slings winding up and the shuffle storm's warning (teamArt.ts) */
    if (d.team) drawTeamOver(ctx, d.balls, d.team, d.renderTick, { quiet: this.quiet });
    /* Choose your spawn: over the balls, so a ball sitting on a spawn point never hides its number */
    for (const sp of d.spawnPick ?? []) if (inView(sp.x, sp.y) && (!layered || (sp.l ?? 0) === V)) drawSpawnPick(ctx, sp.x, sp.y, sp.n, sp.on, teamColor(d.players.get(d.you)?.team ?? 0), d.reduceEffects ? 0 : t);

    /* map art in the sky: over everything but names, kept faint (shared/mapArt.ts ART_SKY_MAX) */
    if (artOpts) this.art.draw(ctx, 'sky', artOpts);
    /* a 3D view's floor ends here: names, emotes and arrows go on its overlay (drawOverlay3d) */
    if (this.floorPass) {
      STILL = false;
      cellPlanEnd();
      return;
    }

    phase?.('labels');
    /* labels, in screen pixels for crisp text */
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const nowMs = performance.now();
    /* names kept apart (liftTags): each shown name's box, then how far each moves up; what stacks over a name moves with it */
    let nTags = 0;
    /* (refilled from the pool in ball order: last frame's sort left it in another order) */
    this.tagBoxes.length = 0;
    if (d.showNames && TAGS_APART) {
      const lu = this.dpr * (d.labelScale ?? 1);
      for (let bi = 0; bi < d.balls.length; bi++) {
        const b = d.balls[bi];
        if (!(b.flags & BF_ALIVE) || !inView(b.x, b.y) || hideBase(b.id) || !fa(b.id)) continue;
        const p = d.players.get(b.id);
        if (!p || p.spare || ((b.id === d.you ? d.myNameAlpha : d.nameAlpha) ?? 1) <= 0) continue;
        const bx = sx + b.x * S, top = sy + (b.y - R * airScale(b.z)) * S;
        const w = labelWidth(ctx, p, lu, d);
        const t = this.tagBox(nTags++);
        t.id = b.id;
        t.by = top;
        t.lift = 0;
        t.y0 = top - labelReach(p, d) * this.dpr;
        if (d.labelSide) {
          const FL = LT.flairSide * lu, fx = bx + LT.flairDx * lu;
          t.x0 = fx - FL / 2;
          t.x1 = fx + FL / 2 + LT.nameDx * lu + w.name;
          t.y1 = top + (w.below ? LT.degDy + 2 : LT.nameFont * 0.4) * lu;
        } else {
          t.x0 = bx - w.total / 2;
          t.x1 = bx + w.total / 2;
          t.y1 = top + (LT.nameFont * 0.3 - LT.nameOverDy) * lu;
        }
      }
    }
    if (nTags) this.liftTags(nTags, nowMs);
    else if (this.tagLift.size) {
      this.tagLift.clear();
      this.tagGoal.clear();
      this.tagAlpha.clear();
    }
    const lift = (id: number) => (nTags ? this.tagLift.get(id) ?? 0 : 0);
    /* (edge fade: what is drawn over a ball (horn, showboat clock, emote) goes into the strips with it and fades out with
       it, as its name does; a ball wholly outside the box takes none of it there, edgeFade.ts) */
    const efLabel = (b: BallView) => (ef ? ef.near(sx + b.x * S, sy + b.y * S, R * airScale(b.z) * S, Math.max(3 * S, 160 * this.dpr)) : 0);
    const efBegin = (m: number, b: BallView) => ef!.begin(m, true, ef!.out(sx + b.x * S, sy + b.y * S, R * airScale(b.z) * S));
    /* (a ball wholly past the box's edge on a side with a strip: what is drawn over it has faded out with it) */
    const efGone = (b: BallView) => !!ef && ef.out(sx + b.x * S, sy + b.y * S, R * airScale(b.z) * S) === 0;
    /* a little horn over whoever just tooted, floating up as it fades */
    for (const [id, at] of this.honks) {
      const age = (nowMs - at) / 1100;
      if (age >= 1) {
        this.honks.delete(id);
        continue;
      }
      const b = this.ballOf(d, id);
      if (!b || !(b.flags & BF_ALIVE) || hide(id) || efGone(b)) continue;
      const hx = sx + b.x * S + 14 * this.dpr, hy = sy + (b.y - R * airScale(b.z)) * S - (labelReach(d.players.get(id), d) + 6) * this.dpr - age * 10 * this.dpr - lift(id);
      /* (edge fade: with its ball, as the names, edgeFade.ts) */
      const efh = efLabel(b);
      drawHornIcon(efh ? efBegin(efh, b) : ctx, hx, hy, this.dpr, 1 - age * age, age);
      if (efh) ef!.end();
    }
    /* showboat clocks: above the name (or the ball, names off) and clear of the carried flag; emotes and bubbles
       draw over them */
    for (const [id, ms] of d.showboat ?? []) {
      const b = this.ballOf(d, id);
      if (!b || !(b.flags & BF_ALIVE) || hide(id) || !inView(b.x, b.y, 2) || efGone(b)) continue;
      const k = airScale(b.z);
      const top = sy + (b.y - R * k) * S - (labelReach(d.players.get(id), d) + 1) * this.dpr - lift(id);
      const efh = efLabel(b);
      drawShowboat(efh ? efBegin(efh, b) : ctx, sx + b.x * S, Math.min(top, sy + (b.y - 0.84 * k) * S - 3 * this.dpr), ms, this.dpr, d.reduceEffects);
      if (efh) ef!.end();
    }
    /* emotes: above the name and clear of the horn (which sits to the right at name height) */
    this.emotesDrawn = [];
    for (const [id, em] of this.emoteFx) {
      const ms = nowMs - em.at;
      if (ms >= EMOTE_SHOW_MS) {
        this.emoteFx.delete(id);
        continue;
      }
      if (d.showEmotes === false) continue;
      const b = this.ballOf(d, id);
      if (!b || !(b.flags & BF_ALIVE) || hide(id) || !inView(b.x, b.y, 2) || efGone(b)) continue;
      const ex = sx + b.x * S, ey = sy + (b.y - R * airScale(b.z)) * S - (labelReach(d.players.get(id), d) + 10) * this.dpr - lift(id);
      const efh = efLabel(b);
      drawEmote(efh ? efBegin(efh, b) : ctx, ex, ey, em.e, d.players.get(id)?.team ?? 0, ms, d.reduceEffects, this.dpr * bubbleScale(d));
      if (efh) ef!.end();
      this.emotesDrawn.push({ id, e: em.e });
    }
    if (d.showEmotes !== false) {}
    /* voice chat: a soft ring around a talker's ball (yours too) while they talk, in their channel's look */
    if (d.speaking?.size) {
      for (const [id, lv] of d.speaking) {
        const b = this.ballOf(d, id);
        if (!b || !(b.flags & BF_ALIVE) || hide(id) || !inView(b.x, b.y)) continue;
        drawSpeakRing(ctx, sx + b.x * S, sy + b.y * S, R * airScale(b.z) * S, lv, this.dpr, nowMs, this.quiet, d.speakCh?.get(id));
      }
    }
    /* typing, away and in a game: a small bubble above the name (an emote, while it shows, has that spot) */
    for (let bi6 = 0; bi6 < d.balls.length; bi6++) {
      const b = d.balls[bi6];
      if (!(b.flags & BF_ALIVE) || !inView(b.x, b.y) || hide(b.id) || this.emoteFx.has(b.id)) continue;
      const p = d.players.get(b.id);
      if (!p || (!p.typing && !p.afk && !p.inGame)) continue;
      /* above the name, and above its title when one shows */
      const bx = sx + b.x * S, by = sy + (b.y - R * airScale(b.z)) * S - (labelReach(p, d) + 2) * this.dpr - lift(b.id);
      drawStatusBubble(ctx, bx, by, this.dpr * bubbleScale(d), p.typing ? 'typing' : p.afk ? 'afk' : 'game', nowMs);
    }
    /* spare balls: no name, a small "spare" tag under the ball (names on or off) */
    for (let bi7 = 0; bi7 < d.balls.length; bi7++) {
      const b = d.balls[bi7];
      if (!(b.flags & BF_ALIVE) || !inView(b.x, b.y) || hide(b.id) || !d.players.get(b.id)?.spare) continue;
      /* (below the marks under it, ballStack.ts) */
      const tt = this.tagTops.get(b.id);
      drawSpareTag(ctx, sx + b.x * S, tt !== undefined ? sy + (b.y + tt) * S : sy + (b.y + R * airScale(b.z)) * S + 3 * this.dpr, this.dpr);
    }
    if (d.showNames) {
      for (let bi8 = 0; bi8 < d.balls.length; bi8++) {
        const b = d.balls[bi8];
        if (!(b.flags & BF_ALIVE) || !inView(b.x, b.y) || hideBase(b.id) || !fa(b.id)) continue;
        const p = d.players.get(b.id);
        if (!p || p.spare) continue;
        /* name opacity (Settings): yours and everyone else's apart; on a stair, times its floor's (fa) */
        /* (and fainter while it glides past another: liftTags) */
        const a = Math.max(0, Math.min(1, (b.id === d.you ? d.myNameAlpha : d.nameAlpha) ?? 1)) * fa(b.id) * (nTags ? this.tagAlpha.get(b.id) ?? 1 : 1);
        if (a <= 0) continue;
        /* (edge fade: the name, flair and title of a ball at least partly in the box carry on into the strips, under
           their fade, so a name fades out with its ball, edgeFade.ts) */
        const efl = ef ? ef.near(sx + b.x * S, sy + b.y * S, R * airScale(b.z) * S, Math.max(3 * S, 160 * this.dpr)) : 0;
        /* (its ball wholly past the box's edge on a strip's side: faded out with it, so the name, wider than the ball, does
           not come back at full in the box) */
        if (efGone(b)) continue;
        if (efl) ctx = ef!.begin(efl, true, ef!.out(sx + b.x * S, sy + b.y * S, R * airScale(b.z) * S));
        ctx.globalAlpha = a;
        const lu = this.dpr * (d.labelScale ?? 1);
        /* (moved up clear of the names under it: liftTags) */
        const up = lift(b.id);
        const ly = sy + (b.y - R * airScale(b.z)) * S - LT.nameOverDy * lu - up;
        /* beside: the flair over the ball, the name off its upper right */
        const rr = R * airScale(b.z) * S;
        /* (CROWD_LABELS: a crowd's far balls fade their flair and title, sceneBudget.ts crowdA; the name stays) */
        const ca = this.budget.crowdA(b.id);
        if (d.labelSide) drawLabel(ctx, sx + b.x * S + rr * 0.95, sy + b.y * S - rr * 0.95 - up, p, lu, d, { x: sx + b.x * S, y: sy + b.y * S - rr - up }, ca);
        else drawLabel(ctx, sx + b.x * S, ly, p, lu, d, undefined, ca);
        if (efl) {
          ef!.end();
          ctx = ctx0;
        }
      }
      ctx.globalAlpha = 1;
    }
    /* powerup words, over the name (and its title) */
    if (this.puWords.size) {
      for (let bi9 = 0; bi9 < d.balls.length; bi9++) {
        const b = d.balls[bi9];
        if (!this.puWords.has(b.id) || !(b.flags & BF_ALIVE) || !inView(b.x, b.y) || hide(b.id) || efGone(b)) continue;
        const ly = sy + (b.y - R * airScale(b.z)) * S - (labelReach(d.players.get(b.id), d) + 2) * this.dpr - lift(b.id);
        const efh = efLabel(b);
        this.drawPuWord(efh ? efBegin(efh, b) : ctx, b.id, sx + b.x * S, ly, nowMs);
        if (efh) ef!.end();
      }
    }
    /* chat bubbles, over everything else on the ball */
    this.bubbles.drawn = [];
    if (this.bubbles.size) {
      this.bubbles.prune(nowMs);
      for (let bi10 = 0; bi10 < d.balls.length; bi10++) {
        const b = d.balls[bi10];
        if (!this.bubbles.has(b.id) || !(b.flags & BF_ALIVE) || !inView(b.x, b.y, 2) || hide(b.id) || efGone(b)) continue;
        const by = sy + (b.y - R * airScale(b.z)) * S - this.bubbleLift(b.id, d.players.get(b.id), d) * this.dpr - lift(b.id);
        const efh = efLabel(b);
        this.bubbles.draw(efh ? efBegin(efh, b) : ctx, b.id, sx + b.x * S, by, this.dpr * bubbleScale(d), nowMs, d.reduceEffects);
        if (efh) ef!.end();
      }
    }

    STILL = false;
    cellPlanEnd();
    phase?.('arrows');
    const edge = 26 * this.dpr;
    if (d.marker) {
      const mx = sx + d.marker.x * S, my = sy + d.marker.y * S;
      const pulse = (d.now / 1100) % 1;
      if (mx > 0 && mx < W && my > 0 && my < H) {
        /* two rings growing out of the spot, and a steady one on it */
        ctx.save();
        for (const k of [pulse, (pulse + 0.5) % 1]) {
          ctx.globalAlpha = 0.9 * (1 - k);
          ctx.strokeStyle = '#ffd23f';
          ctx.lineWidth = 3 * this.dpr;
          ctx.beginPath();
          ctx.arc(mx, my, (0.6 + k * 1.1) * S, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.globalAlpha = 0.85;
        ctx.lineWidth = 2 * this.dpr;
        ctx.setLineDash([6 * this.dpr, 5 * this.dpr]);
        ctx.beginPath();
        ctx.arc(mx, my, 0.55 * S, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      } else {
        /* off screen: a gold arrow at the edge, pointing the way */
        const cx = W / 2, cy = H / 2;
        const ang = Math.atan2(my - cy, mx - cx);
        const k = Math.min((W / 2 - edge * 1.6) / Math.abs(Math.cos(ang) || 1e-6), (H / 2 - edge * 1.6) / Math.abs(Math.sin(ang) || 1e-6));
        const bob = Math.sin(d.now / 180) * 3 * this.dpr;
        ctx.save();
        ctx.translate(cx + Math.cos(ang) * (k + bob), cy + Math.sin(ang) * (k + bob));
        ctx.rotate(ang);
        ctx.fillStyle = '#ffd23f';
        ctx.strokeStyle = 'rgba(20,14,0,0.85)';
        ctx.lineWidth = 2 * this.dpr;
        ctx.beginPath();
        ctx.moveTo(18 * this.dpr, 0);
        ctx.lineTo(-8 * this.dpr, -12 * this.dpr);
        ctx.lineTo(-3 * this.dpr, 0);
        ctx.lineTo(-8 * this.dpr, 12 * this.dpr);
        ctx.closePath();
        ctx.stroke();
        ctx.fill();
        ctx.restore();
      }
    }
    /* off-screen flags (flag indicators: shared/flagMarks.ts) */
    this.flagArrows = 0;
    if (d.flagMarks !== false) for (const f of m.flags) {
      const carrierId = d.carriers.get(f.i);
      let x = f.cx, y = f.cy;
      if (carrierId) {
        const b = this.ballOf(d, carrierId);
        if (b) { x = b.x; y = b.y; }
      }
      const px = sx + x * S, py = sy + y * S;
      if (px > 0 && px < W && py > 0 && py < H) continue;
      this.flagArrows++;
      const cx = W / 2, cy = H / 2;
      const ang = Math.atan2(py - cy, px - cx);
      const k = Math.min((W / 2 - edge) / Math.abs(Math.cos(ang) || 1e-6), (H / 2 - edge) / Math.abs(Math.sin(ang) || 1e-6));
      const ex = cx + Math.cos(ang) * k, ey = cy + Math.sin(ang) * k;
      const dp = this.dpr;
      const pulse = carrierId ? 1 + 0.12 * Math.sin(performance.now() / 140) : 1;
      ctx.save();
      ctx.translate(ex, ey);
      ctx.rotate(ang);
      ctx.scale(pulse, pulse);
      ctx.fillStyle = teamColor(f.team);
      ctx.globalAlpha = carrierId ? 1 : 0.65;
      ctx.beginPath();
      ctx.moveTo(14 * dp, 0);
      ctx.lineTo(-6 * dp, -9 * dp);
      ctx.lineTo(-2 * dp, 0);
      ctx.lineTo(-6 * dp, 9 * dp);
      ctx.closePath();
      if (carrierId) {
        ctx.lineJoin = 'round';
        ctx.lineWidth = 2 * dp;
        ctx.strokeStyle = 'rgba(255,255,255,0.95)';
        ctx.stroke();
      }
      ctx.fill();
      ctx.restore();
      if (carrierId) {
        const carrierTeam = d.players.get(carrierId)?.team ?? 0;
        const bx = ex - Math.cos(ang) * 20 * dp, by = ey - Math.sin(ang) * 20 * dp, r = 7 * dp;
        ctx.save();
        ctx.beginPath();
        ctx.arc(bx, by, r, 0, Math.PI * 2);
        ctx.fillStyle = teamColor(carrierTeam);
        ctx.fill();
        ctx.lineWidth = 1.5 * dp;
        ctx.strokeStyle = 'rgba(255,255,255,0.9)';
        ctx.stroke();
        /* the flag: a pole and a pennant over the ball */
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.4 * dp;
        ctx.beginPath();
        ctx.moveTo(bx - 1 * dp, by - r + 1 * dp);
        ctx.lineTo(bx - 1 * dp, by - 12 * dp);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(bx - 0.5 * dp, by - 12 * dp);
        ctx.lineTo(bx + 7 * dp, by - 9.5 * dp);
        ctx.lineTo(bx - 0.5 * dp, by - 7 * dp);
        ctx.closePath();
        ctx.fillStyle = teamColor(f.team);
        ctx.fill();
        ctx.lineWidth = 1 * dp;
        ctx.stroke();
        ctx.restore();
      }
    }
    /* off-screen egg: wherever it is, loose or held */
    const eh = d.egg?.holder ? this.ballOf(d, d.egg.holder) : undefined;
    const eggAt = d.egg?.holder ? (eh && eh.flags & BF_ALIVE ? eh : undefined) : this.ballOf(d, EGG_ID);
    if (eggAt) drawEggPointer(ctx, W, H, sx + eggAt.x * S, sy + eggAt.y * S, d.egg?.holder ? teamColor(d.players.get(d.egg.holder)?.team ?? 0) : '#fbf1da', this.dpr);
    /* a teammate calling for a pass off screen (eggUiArt.ts): the same edge arrow in their color */
    if (d.eggUi?.calls) for (const c of d.eggUi.calls) {
      const cb = this.ballOf(d, c.id);
      if (cb && cb.flags & BF_ALIVE) drawEggPointer(ctx, W, H, sx + cb.x * S, sy + cb.y * S, c.color, this.dpr);
    }
    /* Eggball's second half: where each side scores now (eggPlay.tsx eggGoalTags) */
    for (const gt of d.egg?.goals ?? []) drawGoalTag(ctx, W, H, sx + gt.x * S, sy + gt.y * S, gt.text, teamColor(gt.team), this.dpr);
    const mp = d.mode?.pointer?.();
    if (mp) drawEggPointer(ctx, W, H, sx + mp.x * S, sy + mp.y * S, mp.color, this.dpr);
    if (layered && !this.floorTagHtml) this.drawLayerTag(ctx);
  }

  /* ---------- 3D views (game/view3d): the 2D art reused ---------- */

  /* Paints this frame's floor (the map, pieces, splats, trails, effects; no balls, standing flags, names or arrows)
     into a 3D view's ground canvas, `px` pixels per tile, centered on d.camera. Effects added with splat, burst, ring
     and the rest land here, so the page's event code is the same in both views. */
  paintFloor(target: HTMLCanvasElement, tctx: CanvasRenderingContext2D, d: DrawInput, dt: number, px: number) {
    const was = { canvas: this.canvas, ctx: this.ctx, scale: this.scale, dpr: this.dpr, xf: this.lastXform };
    this.canvas = target;
    this.ctx = tctx;
    this.scale = px;
    this.dpr = 1;
    this.floorPass = true;
    try {
      this.draw(d, dt);
    } finally {
      this.floorPass = false;
      this.canvas = was.canvas;
      this.ctx = was.ctx;
      this.scale = was.scale;
      this.dpr = was.dpr;
      this.lastXform = was.xf;
    }
  }

  /* The whole map's still picture (floor and wall tops) of one layer, `px` pixels per tile, see-through beyond the map,
     in void and through a stacked floor's open air. */
  staticCanvas(layer: number, px: number) {
    const m = this.map!;
    const v = this.drawViews?.[layer] ?? m;
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(m.w * px));
    c.height = Math.max(1, Math.round(m.h * px));
    TPG = tpSheets(packId);
    try {
      drawStatic(c.getContext('2d')!, v, px, true);
    } finally {
      TPG = null;
    }
    return c;
  }

  /* 3D top-down (game/view3d): what the 2D frame would show for a camera point, as drawFrame works it out (the
     whole-map view's and countdown's zoom and pan included): device px per tile on the 2D canvas, its size, and the
     middle. Call it outside paintFloor. */
  frame2d(camera: { x: number; y: number }) {
    let S = this.scale * this.dpr;
    const W = this.canvas.width, H = this.canvas.height;
    if (this.arena) ({ S, camera } = this.arenaFrame(W, H, camera));
    let x = camera.x, y = camera.y;
    if (this.map && this.overview > 0) {
      const mm = this.map, k = this.overview;
      const fit = Math.min(1, Math.min(W / (mm.w * S), H / (mm.h * S)) * 0.94);
      S *= Math.pow(fit, k);
      const kc = fit < 1 ? (1 - Math.pow(fit, k)) / (1 - fit) : k;
      x += (mm.w / 2 - x) * kc;
      y += (mm.h / 2 - y) * kc;
    }
    return { S, W, H, x, y };
  }

  /* the whole-map view is hiding other balls now (live play), as drawFrame's hide() does */
  overviewHiding() {
    return this.overviewHidesOthers && !this.arena && this.showOverview && this.overview > 0.15;
  }

  /* Names, titles, emotes, horns, typing bubbles, voice rings and spare tags over a 3D view, in device pixels on its
     overlay canvas. P maps a world point (z: height in tiles) to the overlay, with k = device px per tile there; null
     when it's behind the camera or off the overlay. `top` is a ball's top as drawn (its center height plus radius).
     Labels are placed nearest first and nudged up off each other, then drawn farthest first. */
  private eggOverlay3d(g: CanvasRenderingContext2D, d: DrawInput, P: (x: number, y: number, z: number) => { x: number; y: number; k: number } | null, top: (b: BallView) => number, at: Map<number, { b: BallView; x: number; y: number; k: number }>) {
    const e = d.egg!, hand = this.eggHand3d, R = PHYS.ballRadius;
    const put = (x: number, y: number, z: number, disc: boolean) => {
      const q = P(x, y, z);
      if (!q) return;
      g.save();
      g.translate(q.x, q.y);
      g.scale(q.k, q.k);
      if (disc) drawDisc(g, 0, 0, d.now / 90, 0.95);
      else drawEgg(g, 0, 0, 0.38, 0.95);
      g.restore();
      this.seeEgg(x, y);
    };
    const h = e.holder ? at.get(e.holder) : undefined;
    if (h && hand?.hide !== e.holder) {
      const sp = heldEggSpot(h.b.x, h.b.y, R, sizeOf(h.b.flags));
      put(sp.x, sp.y, top(h.b), !!e.disc);
    }
    /* (on its way: at the height of the ball it goes to) */
    const to = hand?.hide ? at.get(hand.hide) : undefined;
    if (hand?.at && to) put(hand.at.x, hand.at.y, top(to.b), false);
    const f = hand?.flash ? at.get(hand.flash.id) : undefined;
    if (f) {
      const q = P(f.b.x, f.b.y, top(f.b) - R * sizeOf(f.b.flags));
      if (q) {
        g.save();
        g.translate(q.x, q.y);
        g.scale(q.k, q.k);
        drawEggFlash(g, 0, 0, R * sizeOf(f.b.flags), hand!.flash!.k);
        g.restore();
      }
    }
  }

  drawOverlay3d(g: CanvasRenderingContext2D, d: DrawInput, P: (x: number, y: number, z: number) => { x: number; y: number; k: number } | null, top: (b: BallView) => number, shown: (b: BallView) => boolean) {
    const dpr = this.dpr, nowMs = performance.now();
    STILL = d.reduceEffects || this.low;
    const R = PHYS.ballRadius;
    const at = new Map<number, { b: BallView; x: number; y: number; k: number }>();
    if (this.hoverBalls) this.drawnBalls.clear();
    for (const b of d.balls) {
      if (!(b.flags & BF_ALIVE) || !shown(b)) continue;
      const q = P(b.x, b.y, top(b));
      if (q) at.set(b.id, { b, ...q });
      /* (ball info on hover: its middle, a radius below its top) */
      if (q && this.hoverBalls) {
        const r = R * sizeOf(b.flags) * q.k;
        this.drawnBalls.set(b.id, { x: q.x / dpr, y: (q.y + r) / dpr, r: r / dpr });
      }
    }
    /* Eggball: the held egg and its change of hands, under the names */
    if (d.egg) this.eggOverlay3d(g, d, P, top, at);
    /* voice rings first (they sit round the ball, under the names) */
    for (const [id, lv] of d.speaking ?? []) {
      const a = at.get(id);
      if (a) drawSpeakRing(g, a.x, a.y + R * a.k, R * a.k, lv, dpr, nowMs, d.reduceEffects || this.low, d.speakCh?.get(id));
    }
    /* names: nearest first claims its spot */
    const placed: { x0: number; y0: number; x1: number; y1: number }[] = [];
    /* each name's baseline (nudged); what stacks over it starts at its ball's top, nudged the same: base() */
    const labelY = new Map<number, number>();
    const lu = dpr * (d.labelScale ?? 1);
    const base = (id: number, y: number) => (labelY.get(id) ?? y - LT.nameOverDy * lu) + LT.nameOverDy * lu;
    const near = [...at.values()].sort((a, b) => b.k - a.k);
    g.font = `600 ${12 * lu}px "Inter Variable", system-ui, sans-serif`;
    for (const a of near) {
      const p = d.players.get(a.b.id);
      let y = a.y - LT.nameOverDy * lu;
      if (d.showNames && p && !p.spare) {
        const w = g.measureText(p.name).width + 34 * lu, h = 17 * lu;
        for (let n = 0; n < 6; n++) {
          const hit = placed.find((r) => a.x + w / 2 > r.x0 && a.x - w / 2 < r.x1 && y > r.y0 && y - h < r.y1);
          if (!hit) break;
          y = hit.y0 - 1 * dpr;
        }
        placed.push({ x0: a.x - w / 2, y0: y - h, x1: a.x + w / 2, y1: y });
      }
      labelY.set(a.b.id, y);
    }
    const far = near.slice().reverse();
    for (const a of far) {
      const b = a.b, p = d.players.get(b.id);
      const ly = labelY.get(b.id) ?? a.y - LT.nameOverDy * lu;
      /* spare balls: no name, a small "spare" tag under the ball */
      if (p?.spare) {
        drawSpareTag(g, a.x, a.y + 2 * R * a.k + 3 * dpr, dpr);
        continue;
      }
      if (d.showNames && p) {
        const al = Math.max(0, Math.min(1, (b.id === d.you ? d.myNameAlpha : d.nameAlpha) ?? 1));
        if (al > 0) {
          g.globalAlpha = al;
          if (d.labelSide) drawLabel(g, a.x + R * a.k * 0.95, a.y + R * a.k * 0.05, p, lu, d, { x: a.x, y: a.y });
          else drawLabel(g, a.x, ly, p, lu, d);
          g.globalAlpha = 1;
        }
      }
      if (this.puWords.has(b.id)) this.drawPuWord(g, b.id, a.x, ly + LT.nameOverDy * lu - (labelReach(p, d) + 2) * dpr, nowMs);
      /* typing and away: a small bubble above the name (an emote has that spot while it shows) */
      if (p && (p.typing || p.afk || p.inGame) && !this.emoteFx.has(b.id)) drawStatusBubble(g, a.x, ly + LT.nameOverDy * lu - (labelReach(p, d) + 2) * dpr, dpr * bubbleScale(d), p.typing ? 'typing' : p.afk ? 'afk' : 'game', nowMs);
    }
    /* showboat clocks, over the name */
    for (const [id, ms] of d.showboat ?? []) {
      const a = at.get(id);
      if (a) drawShowboat(g, a.x, base(id, a.y) - (labelReach(d.players.get(id), d) + 1) * dpr, ms, dpr, d.reduceEffects);
    }
    /* horns: to the right at name height, floating up as they fade */
    for (const [id, t0] of this.honks) {
      const age = (nowMs - t0) / 1100;
      if (age >= 1) {
        this.honks.delete(id);
        continue;
      }
      const a = at.get(id);
      if (a) drawHornIcon(g, a.x + 14 * dpr, base(id, a.y) - (labelReach(d.players.get(id), d) + 6) * dpr - age * 10 * dpr, dpr, 1 - age * age, age);
    }
    /* emotes, above the name */
    this.emotesDrawn = [];
    for (const [id, em] of this.emoteFx) {
      const ms = nowMs - em.at;
      if (ms >= EMOTE_SHOW_MS) {
        this.emoteFx.delete(id);
        continue;
      }
      if (d.showEmotes === false) continue;
      const a = at.get(id);
      if (!a) continue;
      drawEmote(g, a.x, base(id, a.y) - (labelReach(d.players.get(id), d) + 10) * dpr, em.e, d.players.get(id)?.team ?? 0, ms, d.reduceEffects, dpr * bubbleScale(d));
      this.emotesDrawn.push({ id, e: em.e });
    }
    /* chat bubbles, over the rest, nearest drawn last */
    this.bubbles.drawn = [];
    if (this.bubbles.size) {
      this.bubbles.prune(nowMs);
      for (const a of far) {
        if (!this.bubbles.has(a.b.id)) continue;
        this.bubbles.draw(g, a.b.id, a.x, base(a.b.id, a.y) - this.bubbleLift(a.b.id, d.players.get(a.b.id), d) * dpr, dpr * bubbleScale(d), nowMs, d.reduceEffects);
      }
    }
    STILL = false;
  }

  /* a still ball pit, drawn once (pitArt.ts) */
  private pitCache = new PitCache();
  /* the tiles in view this frame (drawFrame), so particles off screen move but aren't drawn; null draws all */
  private fxView: { x0: number; y0: number; x1: number; y1: number } | null = null;
  /* Auto quality's first step down (Play.tsx): effects trimmed at full resolution: no floor light-up, particles fade
     out in 60% of their time (fewer on screen at once), no 3D shadows. Resolution only drops after that. */
  fxTrim = false;
  /* Auto quality's notches (game/autoNotch.ts, shared/clientPerfLive.ts AUTO2): each a switch read where it bites;
     scale shrinks the picture's pixels (resize); shadows go through setFast; labels and the backdrop through the page's
     draw input */
  /* (shared/clientPerfLive.ts FEATURE_SPRITES_MORE) the moving pieces' still parts as pictures; a field so a bench can
     flip it within one page (scripts/bench/client-16.mjs --flip partsOn) */
  partsOn = FEATURE_SPRITES_MORE;
  auto = { pixels: false, nofx: false, pagefx: false, splats: false, particles: false, flairs: false, flags: false, pieces: false, banners: false, glows: false, shadows: false, labels: false, backdrop: false, detail: false, scale: 1, edges: false };
  setAutoPixels(on: boolean) {
    if (on === this.auto.pixels) return;
    this.auto.pixels = on;
    this.resize();
  }
  setAutoScale(k: number) {
    if (k === this.auto.scale) return;
    this.auto.scale = k;
    this.resize();
  }
  /* (PARTICLE_BATCH) this frame's plain particles by color and alpha level */
  private batches = new Map<string, { color: string; alpha: number; list: Particle[] }>();
  /* (ALLOC_TRIM) the same groups kept by color and level, and this frame's in the order they started */
  private keptBatches = new Map<string, { color: string; alpha: number; list: Particle[] }[]>();
  private liveBatches: { color: string; alpha: number; list: Particle[] }[] = [];
  private updateEffects(ctx: CanvasRenderingContext2D, dt: number, reduce: boolean) {
    const batches = this.batches;
    const span = this.fxTrim ? 0.6 : 1;
    const P = this.particles;
    let n = 0;
    for (let i = 0; i < P.length; i++) {
      const p = P[i];
      if (p.life === 0 && p.ib === undefined) p.ib = this.efSrc(p.x, p.y);
      if ((p.life += dt) < p.max * span) P[n++] = p;
    }
    P.length = n;
    /* (PARTICLE_BUDGET) a cap on what's alive at once, the oldest first out */
    if (PARTICLE_BUDGET) {
      const most = this.fxTrim || this.auto.particles || (LOW_BUDGET.on && this.quality !== 'high') ? PARTICLES_TRIM : PARTICLES_MAX;
      if (n > most) P.splice(0, n - most);
    }
    const R = this.rings;
    n = 0;
    for (let i = 0; i < R.length; i++) {
      const r = R[i];
      if (r.life === 0 && r.ib === undefined) r.ib = this.efSrc(r.x, r.y);
      if ((r.life += dt) < r.max) R[n++] = r;
    }
    R.length = n;
    if (DRAW_BACKEND) BE.stats.particles += P.length;
    if (reduce) return;
    const v = this.fxView;
    /* (a multi-layer map: a pop's bits stay on its floor) */
    const layered = !!this.drawViews, V = this.viewFl;
    for (let i = 0; i < P.length; i++) {
      const p = P[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 1 - 2.5 * dt;
      p.vy *= 1 - 2.5 * dt;
      if (p.rise) p.vy -= p.rise * dt;
      /* (off screen: moved, not drawn; a particle is well under a tile) */
      if (v && (p.x < v.x0 || p.x > v.x1 || p.y < v.y0 || p.y > v.y1)) continue;
      if (layered && p.l !== undefined && p.l !== V) continue;
      const alpha = 1 - p.life / (p.max * span);
      /* (PARTICLE_BATCH) the plain bits go in groups, drawn after the loop */
      if (PARTICLE_BATCH && !p.bubble && !p.streak) {
        const lv = Math.max(1, Math.round(alpha * 16));
        if (ALLOC_TRIM) {
          /* (ALLOC_TRIM) the groups kept from frame to frame, found by color and level without a key string; drawn in
             the order they first got a bit this frame, as before */
          let byLv = this.keptBatches.get(p.color);
          if (!byLv) this.keptBatches.set(p.color, (byLv = []));
          let g = byLv[lv];
          if (!g) byLv[lv] = g = { color: p.color, alpha: lv / 16, list: [] };
          if (!g.list.length) this.liveBatches.push(g);
          g.list.push(p);
          continue;
        }
        const k = `${p.color}|${lv}`;
        let g = batches.get(k);
        if (!g) batches.set(k, (g = { color: p.color, alpha: lv / 16, list: [] }));
        g.list.push(p);
        continue;
      }
      ctx.globalAlpha = alpha;
      ctx.fillStyle = fxInk(p.color);
      if (p.bubble) {
        ctx.strokeStyle = fxInk(p.color);
        ctx.lineWidth = 0.025;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.stroke();
        continue;
      }
      if (p.streak) {
        /* a spark: a short bright line along its path, shrinking as it slows */
        ctx.strokeStyle = fxInk(p.color);
        ctx.lineWidth = p.size;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - p.vx * 0.045, p.y - p.vy * 0.045);
        ctx.stroke();
        continue;
      }
      if (p.square) {
        /* pixel bits: snapped to a coarse grid so they read as pixels, not dust */
        const q = 0.07;
        ctx.fillRect(Math.round(p.x / q) * q - p.size / 2, Math.round(p.y / q) * q - p.size / 2, p.size, p.size);
        continue;
      }
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      ctx.fill();
    }
    if (batches.size || this.liveBatches.length) {
      const q = 0.07;
      for (const g of ALLOC_TRIM ? this.liveBatches : batches.values()) {
        if (DRAW_BACKEND) {
          /* (drawBackend.ts dots: the group's numbers into the kept buffer, then one call; the same path and fill) */
          const L = g.list, nd = L.length;
          if (this.dotBuf.length < nd * 4) this.dotBuf = new Float64Array(Math.max(nd * 4, this.dotBuf.length * 2));
          const buf = this.dotBuf;
          for (let i = 0, j = 0; i < nd; i++, j += 4) {
            const p = L[i];
            if (p.square) {
              buf[j] = Math.round(p.x / q) * q - p.size / 2;
              buf[j + 1] = Math.round(p.y / q) * q - p.size / 2;
              buf[j + 3] = 1;
            } else {
              buf[j] = p.x;
              buf[j + 1] = p.y;
              buf[j + 3] = 0;
            }
            buf[j + 2] = p.size;
          }
          BE.dots(ctx, fxInk(g.color), g.alpha, buf, nd);
          if (ALLOC_TRIM) L.length = 0;
          continue;
        }
        ctx.globalAlpha = g.alpha;
        ctx.fillStyle = fxInk(g.color);
        ctx.beginPath();
        for (const p of g.list) {
          if (p.square) ctx.rect(Math.round(p.x / q) * q - p.size / 2, Math.round(p.y / q) * q - p.size / 2, p.size, p.size);
          else {
            ctx.moveTo(p.x + p.size, p.y);
            ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
          }
        }
        ctx.fill();
        if (ALLOC_TRIM) g.list.length = 0;
      }
      batches.clear();
      this.liveBatches.length = 0;
      if (this.keptBatches.size > 512) this.keptBatches.clear();
    }
    for (let i = 0; i < R.length; i++) {
      const r = R[i];
      const k = r.life / r.max;
      if (v && (r.x + r.r < v.x0 || r.x - r.r > v.x1 || r.y + r.r < v.y0 || r.y - r.r > v.y1)) continue;
      if (layered && r.l !== undefined && r.l !== V) continue;
      ctx.globalAlpha = (1 - k) * 0.9;
      ctx.strokeStyle = fxInk(r.color);
      ctx.lineWidth = r.width * (1 - k * 0.6);
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.r * (0.25 + 0.75 * easeOut(k)), 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  /* (edge fade, edgeFade.ts) particles and rings made inside the game box, drawn on into the strips they reach, as
     updateEffects drew them (after it, this frame's places and strengths); none made outside the box */
  private edgeFx(S: number, sx: number, sy: number) {
    const ef = this.ef, P = this.particles, Rg = this.rings;
    const layered = !!this.drawViews, V = this.viewFl, span = this.fxTrim ? 0.6 : 1;
    const off = (l?: number) => layered && l !== undefined && l !== V;
    let m = 0;
    for (let i = 0; i < P.length; i++) { const p = P[i]; if (p.ib && !off(p.l)) m |= ef.near(sx + p.x * S, sy + p.y * S, 0, (p.size + 0.1) * S, false); }
    for (let i = 0; i < Rg.length; i++) { const r = Rg[i]; if (r.ib && !off(r.l)) m |= ef.near(sx + r.x * S, sy + r.y * S, 0, (r.r + r.width) * S, false); }
    /* (portal puffs: each made in the picture, portalPuff.ts) */
    const C = this.clouds.list, cnow = performance.now();
    for (let i = 0; i < C.length; i++) { const c = C[i]; if (!off(c.l)) m |= ef.near(sx + c.x * S, sy + c.y * S, 0, cloudReach(c, cnow - c.born) * S, false); }
    if (!m) return;
    const g = ef.begin(m, false);
    g.setTransform(S, 0, 0, S, sx, sy);
    const q = 0.07;
    for (let i = 0; i < P.length; i++) {
      const p = P[i];
      if (!p.ib || off(p.l) || !ef.near(sx + p.x * S, sy + p.y * S, 0, (p.size + 0.1) * S, false)) continue;
      const alpha = 1 - p.life / (p.max * span);
      if (!(alpha > 0)) continue;
      g.globalAlpha = PARTICLE_BATCH && !p.bubble && !p.streak ? Math.max(1, Math.round(alpha * 16)) / 16 : alpha;
      const ink = fxInk(p.color);
      g.fillStyle = ink;
      g.beginPath();
      if (p.bubble || p.streak) {
        g.strokeStyle = ink;
        g.lineWidth = p.bubble ? 0.025 : p.size;
        g.lineCap = 'round';
        if (p.bubble) g.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        else {
          g.moveTo(p.x, p.y);
          g.lineTo(p.x - p.vx * 0.045, p.y - p.vy * 0.045);
        }
        g.stroke();
      } else if (p.square) {
        g.rect(Math.round(p.x / q) * q - p.size / 2, Math.round(p.y / q) * q - p.size / 2, p.size, p.size);
        g.fill();
      } else {
        g.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        g.fill();
      }
    }
    for (let i = 0; i < Rg.length; i++) {
      const r = Rg[i];
      if (!r.ib || off(r.l) || !ef.near(sx + r.x * S, sy + r.y * S, 0, (r.r + r.width) * S, false)) continue;
      const k = r.life / r.max;
      g.globalAlpha = (1 - k) * 0.9;
      g.strokeStyle = fxInk(r.color);
      g.lineWidth = r.width * (1 - k * 0.6);
      g.beginPath();
      g.arc(r.x, r.y, r.r * (0.25 + 0.75 * easeOut(k)), 0, Math.PI * 2);
      g.stroke();
    }
    if (C.length) {
      g.globalAlpha = 1;
      this.clouds.draw(g, cnow, this.low, (c) => off(c.l) || !ef.near(sx + c.x * S, sy + c.y * S, 0, cloudReach(c, cnow - c.born) * S, false));
    }
    ef.end();
  }
}

/* Mud caked on a ball: brown blotches inside its edge, turning with it as it rolls. */
function drawMud(g: CanvasRenderingContext2D, x: number, y: number, k: number, id: number, roll: { phase: number; ux: number; uy: number }) {
  const R = PHYS.ballRadius;
  g.save();
  g.beginPath();
  g.arc(x, y, R, 0, Math.PI * 2);
  g.clip();
  for (let i = 0; i < 9; i++) {
    /* each blotch sits at its own spot on the ball and rolls across it with the ball */
    const a = i * 2.39996 + id;
    const ph = roll.phase + i * 1.7;
    const along = Math.sin(ph) * R * 0.85;
    const across = Math.cos(a) * R * 0.75;
    const bx = x + roll.ux * along - roll.uy * across, by = y + roll.uy * along + roll.ux * across;
    const face = Math.cos(ph);
    if (face < -0.2) continue;
    g.fillStyle = `rgba(74,49,26,${Math.min(0.85, k * (0.55 + 0.3 * face))})`;
    g.beginPath();
    g.ellipse(bx, by, R * (0.18 + (i % 3) * 0.06), R * (0.12 + (i % 2) * 0.05), a, 0, Math.PI * 2);
    g.fill();
  }
  g.restore();
}

/* a hidden tab draws nothing, so effects made then would all burst out at once on return: skip them */
const hidden = () => typeof document !== 'undefined' && document.hidden;

const emoteImgs = new Map<string, HTMLImageElement>();
function emoteImage(id: string) {
  let img = emoteImgs.get(id);
  if (!img && EMOTE_ART[id] && !EMOTE_ART[id].text && typeof Image !== 'undefined') {
    img = new Image();
    img.src = emoteSrc(id);
    emoteImgs.set(id, img);
  }
  return img;
}

/* An emote whose bottom center is at (x, y), in pixels (dpr = device pixels per CSS pixel). `ms` since it appeared:
   it springs in, hangs, then fades out drifting up. With fewer effects it only fades in and out. Text emotes are
   speech bubbles edged in the team color, with the tail pointing down at the ball. */
function drawEmote(g: CanvasRenderingContext2D, x: number, y: number, id: string, team: Team | number, ms: number, reduce: boolean, dpr: number) {
  const art = EMOTE_ART[id];
  if (!art) return;
  const IN = 280, OUT = 320;
  const tIn = Math.min(1, ms / IN), tOut = Math.max(0, (ms - (EMOTE_SHOW_MS - OUT)) / OUT);
  let scale = 1, alpha = 1, lift = 0;
  if (reduce) {
    alpha = Math.min(1, ms / 120) * (1 - tOut);
  } else {
    /* ease out back: overshoots a little, then settles */
    const c = 2.2, u = tIn - 1;
    scale = 0.35 + 0.65 * (1 + (c + 1) * u * u * u + c * u * u);
    alpha = Math.min(1, ms / 90) * (1 - tOut);
    lift = tOut * 8 * dpr;
  }
  if (alpha <= 0) return;
  g.save();
  g.globalAlpha = alpha;
  g.translate(x, y - lift);
  g.scale(scale, scale);
  if (art.text) {
    const fs = 13 * dpr;
    g.font = `800 ${fs}px "Inter Variable", system-ui, sans-serif`;
    const w = g.measureText(art.text).width + 16 * dpr, h = 22 * dpr, tail = 5 * dpr;
    const edge = teamColor(team);
    g.beginPath();
    g.roundRect(-w / 2, -h - tail, w, h, 9 * dpr);
    g.moveTo(-4.5 * dpr, -tail - 0.5);
    g.lineTo(0, 0);
    g.lineTo(4.5 * dpr, -tail - 0.5);
    g.shadowColor = 'rgba(0,0,0,0.45)';
    g.shadowBlur = 5 * dpr;
    g.shadowOffsetY = 1.5 * dpr;
    g.fillStyle = '#ffffff';
    g.fill();
    g.shadowColor = 'transparent';
    g.lineWidth = 2 * dpr;
    g.lineJoin = 'round';
    g.strokeStyle = edge;
    g.stroke();
    g.fillStyle = '#141824';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(art.text, 0, -tail - h / 2 + 0.5 * dpr);
  } else {
    const img = emoteImage(id);
    const sz = 30 * dpr;
    if (img?.complete && img.naturalWidth) {
      g.shadowColor = 'rgba(0,0,0,0.5)';
      g.shadowBlur = 4 * dpr;
      g.shadowOffsetY = 1 * dpr;
      g.drawImage(img, -sz / 2, -sz, sz, sz);
    }
  }
  g.restore();
}

/* A small horn with sound waves, in screen pixels: a flared bell, a mouthpiece, and arcs that pulse outward. */
/* A speech bubble over a ball: three dots bouncing while they type, "AFK" while they're away. (x, y) is the tip of
   its tail, which points down at the ball. */
/* the voice ring: just outside the ball, brighter and a touch wider with a louder voice (no pulse or glow with Fewer
   effects or on Low: information, drawn on every setting, fxTiers.ts voice) */
/* the talking ring's look by channel (lib/voiceMarks.ts; the tags' colours, ui/voice.css): Team a solid ring, All
   dashed, Group dotted, Nearby long dashes, so the channel reads without its colour */
const SPEAK_LOOK: Record<string, { rgb: string; fill: string; dash: number[] }> = {
  team: { rgb: '92, 240, 150', fill: '#5cf096', dash: [] },
  all: { rgb: '255, 179, 92', fill: '#ffb35c', dash: [5, 3] },
  group: { rgb: '182, 156, 255', fill: '#b69cff', dash: [1.5, 3] },
  nearby: { rgb: '127, 212, 255', fill: '#7fd4ff', dash: [9, 4] },
};
function drawSpeakRing(g: CanvasRenderingContext2D, x: number, y: number, r: number, level: number, dpr: number, nowMs: number, calm: boolean, ch?: string) {
  const k = Math.max(0.3, Math.min(1, level));
  const pulse = calm ? 0 : Math.sin(nowMs / 140) * 0.6 * dpr;
  const look = SPEAK_LOOK[ch ?? 'team'] ?? SPEAK_LOOK.team;
  g.save();
  g.lineWidth = (2 + k * 1.5) * dpr;
  g.strokeStyle = `rgba(${look.rgb}, ${0.55 + k * 0.4})`;
  g.shadowColor = `rgba(${look.rgb}, 0.7)`;
  g.shadowBlur = calm ? 0 : 6 * dpr * k;
  if (look.dash.length) g.setLineDash(look.dash.map((v) => v * dpr));
  g.beginPath();
  g.arc(x, y, r + (3 + k * 2) * dpr + pulse, 0, Math.PI * 2);
  g.stroke();
  if (look.dash.length) g.setLineDash([]);
  const bx = x + r * 0.8, by = y + r * 0.8, br = 6.5 * dpr;
  g.shadowBlur = 0;
  g.fillStyle = look.fill;
  g.beginPath();
  g.arc(bx, by, br, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = g.strokeStyle = '#0b1a12';
  g.lineWidth = 1.2 * dpr;
  g.beginPath();
  g.roundRect(bx - 1.6 * dpr, by - 4 * dpr, 3.2 * dpr, 5.2 * dpr, 1.6 * dpr);
  g.fill();
  g.beginPath();
  g.arc(bx, by - 0.4 * dpr, 2.9 * dpr, 0.15 * Math.PI, 0.85 * Math.PI);
  g.moveTo(bx, by + 2.5 * dpr);
  g.lineTo(bx, by + 4 * dpr);
  g.stroke();
  g.restore();
}

function drawStatusBubble(g: CanvasRenderingContext2D, x: number, y: number, dpr: number, kind: 'typing' | 'afk' | 'game', nowMs: number) {
  const s = dpr;
  const w = (kind === 'typing' ? 26 : kind === 'game' ? 58 : 30) * s, h = 16 * s;
  const left = x - w / 2, top = y - h - 4 * s;
  g.save();
  g.beginPath();
  g.roundRect(left, top, w, h, 8 * s);
  g.moveTo(x - 4 * s, top + h - 0.5 * s);
  g.lineTo(x, y);
  g.lineTo(x + 4 * s, top + h - 0.5 * s);
  g.closePath();
  g.fillStyle = kind === 'typing' ? 'rgba(255,255,255,0.94)' : 'rgba(40,46,62,0.92)';
  g.strokeStyle = kind === 'typing' ? 'rgba(10,14,24,0.55)' : 'rgba(255,255,255,0.35)';
  g.lineWidth = 1.2 * s;
  g.fill();
  g.stroke();
  const cx = left + w / 2, cy = top + h / 2;
  if (kind === 'typing') {
    g.fillStyle = '#2a3245';
    for (let i = 0; i < 3; i++) {
      const lift = Math.max(0, Math.sin(nowMs / 160 - i * 0.9)) * 2.4 * s;
      g.beginPath();
      g.arc(cx + (i - 1) * 6 * s, cy - lift + 0.5 * s, 1.9 * s, 0, Math.PI * 2);
      g.fill();
    }
  } else {
    g.fillStyle = '#c9d2e6';
    g.font = `800 ${9.5 * s}px system-ui, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(kind === 'game' ? 'In a game' : 'AFK', cx, cy + 0.5 * s);
  }
  g.restore();
}

function drawHornIcon(g: CanvasRenderingContext2D, x: number, y: number, dpr: number, alpha: number, age: number) {
  /* a round badge: a white speaker in a dark disc with a gold ring, and sound waves rippling out to the right. It pops
     in, then fades. */
  const pop = age < 0.12 ? 0.55 + (age / 0.12) * 0.55 : age < 0.22 ? 1.1 - ((age - 0.12) / 0.1) * 0.1 : 1;
  const s = dpr * 1.05 * pop;
  g.save();
  g.globalAlpha = Math.max(0, alpha);
  g.translate(x, y);
  const R = 8.5 * s;
  g.beginPath();
  g.arc(0, 0, R, 0, Math.PI * 2);
  g.fillStyle = 'rgba(12,16,26,0.88)';
  g.fill();
  g.lineWidth = 1.4 * s;
  g.strokeStyle = '#ffd23f';
  g.stroke();
  /* speaker: a little box and its cone */
  g.fillStyle = '#ffffff';
  g.beginPath();
  g.moveTo(-4.6 * s, -1.9 * s);
  g.lineTo(-2.3 * s, -1.9 * s);
  g.lineTo(0.9 * s, -4.4 * s);
  g.lineTo(0.9 * s, 4.4 * s);
  g.lineTo(-2.3 * s, 1.9 * s);
  g.lineTo(-4.6 * s, 1.9 * s);
  g.closePath();
  g.fill();
  /* waves: two inside the badge, and one that travels out past the ring */
  g.lineCap = 'round';
  g.strokeStyle = '#ffd23f';
  for (let i = 0; i < 3; i++) {
    const r = (i < 2 ? 3.2 + i * 2.6 : 9.6 + age * 6) * s;
    g.globalAlpha = Math.max(0, alpha * (i < 2 ? 1 - i * 0.25 : 0.9 * (1 - age)));
    g.lineWidth = (i < 2 ? 1.3 : 1.5) * s;
    g.beginPath();
    g.arc(0.9 * s, 0, r, -0.7, 0.7);
    g.stroke();
  }
  g.restore();
}

/* blend two hex colors */
function paintTrail(ctx: CanvasRenderingContext2D, h: { x: number; y: number; at: number }[], style: string, team: number, now: number, fade: number) {
  const R = PHYS.ballRadius;
  const n = h.length;
  if (n < 3) return;
  const c = teamColor(team);
  if (paintStoreTrail(ctx, h, style, c, now, fade)) return;
  /* (TRAIL_ALPHA) one color, each piece's fade in globalAlpha */
  const ga = ctx.globalAlpha;
  if (TRAIL_ALPHA && c.startsWith('#') && (style === 'bubbles' || style === 'sparks' || style === 'streak' || style === 'comet')) {
    paintTrailAlpha(ctx, h, style, c, now, fade, ga);
    ctx.globalAlpha = ga;
    return;
  }
  if (style === 'bubbles') {
    for (let i = 0; i < n - 1; i += 3) {
      const u = i / n;
      ctx.strokeStyle = withAlpha(c, 0.5 * u * fade);
      ctx.lineWidth = 0.03;
      ctx.beginPath();
      ctx.arc(h[i].x + Math.sin(i * 1.7) * 0.12, h[i].y + Math.cos(i * 2.3) * 0.12, R * (0.15 + 0.3 * (1 - u)), 0, Math.PI * 2);
      ctx.stroke();
    }
    return;
  }
  if (style === 'sparks') {
    for (let i = 0; i < n - 1; i += 2) {
      const u = i / n;
      const j = ((i * 7919 + Math.floor(now / 60)) % 13) / 13 - 0.5;
      ctx.fillStyle = withAlpha(i % 4 ? '#ffd23f' : '#ffffff', 0.85 * u * fade);
      const s = 0.05 + 0.05 * u;
      ctx.fillRect(h[i].x + j * 0.5 - s / 2, h[i].y - j * 0.5 - s / 2, s, s);
    }
    return;
  }
  /* ribbons: streak (team color), comet (hot white core in a team halo), prism (shifting rainbow) */
  ctx.lineCap = 'round';
  for (let i = 1; i < n; i++) {
    const u = i / n;
    const col = style === 'prism' ? `hsl(${(now / 4 + i * 14) % 360} 90% 62%)` : c;
    ctx.strokeStyle = withAlpha(col, (style === 'comet' ? 0.35 : 0.45) * u * fade);
    ctx.lineWidth = R * 1.7 * u;
    ctx.beginPath();
    ctx.moveTo(h[i - 1].x, h[i - 1].y);
    ctx.lineTo(h[i].x, h[i].y);
    ctx.stroke();
    if (style === 'comet') {
      ctx.strokeStyle = withAlpha('#fff6d8', 0.7 * u * u * fade);
      ctx.lineWidth = R * 0.7 * u;
      ctx.stroke();
    }
  }
}

/* (TRAIL_ALPHA) paintTrail's plain styles, each piece faded by globalAlpha (ga: the context's own) on one color: the
   same pixels as an rgba() fill or stroke at that alpha, without a new color string per piece */
function paintTrailAlpha(ctx: CanvasRenderingContext2D, h: { x: number; y: number; at: number }[], style: string, c: string, now: number, fade: number, ga: number) {
  const R = PHYS.ballRadius;
  const n = h.length;
  if (style === 'bubbles') {
    ctx.strokeStyle = c;
    ctx.lineWidth = 0.03;
    for (let i = 0; i < n - 1; i += 3) {
      const u = i / n;
      ctx.globalAlpha = ga * 0.5 * u * fade;
      ctx.beginPath();
      ctx.arc(h[i].x + Math.sin(i * 1.7) * 0.12, h[i].y + Math.cos(i * 2.3) * 0.12, R * (0.15 + 0.3 * (1 - u)), 0, Math.PI * 2);
      ctx.stroke();
    }
    return;
  }
  if (style === 'sparks') {
    for (let i = 0; i < n - 1; i += 2) {
      const u = i / n;
      const j = ((i * 7919 + Math.floor(now / 60)) % 13) / 13 - 0.5;
      ctx.fillStyle = i % 4 ? '#ffd23f' : '#ffffff';
      ctx.globalAlpha = ga * 0.85 * u * fade;
      const s = 0.05 + 0.05 * u;
      ctx.fillRect(h[i].x + j * 0.5 - s / 2, h[i].y - j * 0.5 - s / 2, s, s);
    }
    return;
  }
  /* ribbons: streak, comet */
  ctx.lineCap = 'round';
  for (let i = 1; i < n; i++) {
    const u = i / n;
    ctx.strokeStyle = c;
    ctx.globalAlpha = ga * (style === 'comet' ? 0.35 : 0.45) * u * fade;
    ctx.lineWidth = R * 1.7 * u;
    ctx.beginPath();
    ctx.moveTo(h[i - 1].x, h[i - 1].y);
    ctx.lineTo(h[i].x, h[i].y);
    ctx.stroke();
    if (style === 'comet') {
      ctx.strokeStyle = '#fff6d8';
      ctx.globalAlpha = ga * 0.7 * u * u * fade;
      ctx.lineWidth = R * 0.7 * u;
      ctx.stroke();
    }
  }
}

/* Store trails (src/shared/store.ts). Returns false for a style that isn't one of them. */
function paintStoreTrail(ctx: CanvasRenderingContext2D, h: { x: number; y: number; at: number }[], style: string, c: string, now: number, fade: number) {
  const R = PHYS.ballRadius;
  const n = h.length;
  /* the unit normal to the path at point i */
  const nrm = (i: number) => {
    const a = h[Math.max(0, i - 1)], b = h[Math.min(n - 1, i + 1)];
    const dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy) || 1;
    return { x: -dy / l, y: dx / l };
  };
  switch (style) {

  }
  return false;
}

/* Team marks (Settings > Accessibility): a ring broken into four arcs just outside a teammate's ball, in the pack's text
   ink (white on dark floors, dark on light ones), so it reads on any team color, skin or texture pack and never on
   color alone. */
const MARK_ARC = Math.PI / 3;
/* (drawn once per size and floor brightness into a small picture, then put down with drawImage: a stroked path per
   teammate a frame cost about 5 microseconds each, 0.056 ms for 11; the picture under 0.002 ms for all 11) */
const markSprites = new Map<string, HTMLCanvasElement>();
function drawTeamMark(g: CanvasRenderingContext2D, x: number, y: number, r: number, light: boolean, S = 0) {
  const rr = r + 0.12, half = rr + 0.04;
  if (S > 0 && typeof document !== 'undefined') {
    const px = Math.max(8, Math.ceil(half * 2 * S));
    const key = `${px}|${Math.round(rr * 100)}|${light ? 1 : 0}`;
    let c = markSprites.get(key);
    if (!c) {
      c = document.createElement('canvas');
      c.width = c.height = px;
      const m = c.getContext('2d')!;
      const k = px / (half * 2);
      m.scale(k, k);
      markPath(m, half, half, rr, light);
      if (markSprites.size > 64) markSprites.delete(markSprites.keys().next().value!);
      markSprites.set(key, c);
    }
    g.drawImage(c, x - half, y - half, half * 2, half * 2);
    return;
  }
  markPath(g, x, y, rr, light);
}
function markPath(g: CanvasRenderingContext2D, x: number, y: number, rr: number, light: boolean) {
  g.strokeStyle = light ? 'rgba(20,16,12,0.7)' : 'rgba(255,255,255,0.72)';
  g.lineWidth = 0.05;
  g.beginPath();
  for (let k = 0; k < 4; k++) {
    const a = Math.PI / 4 + (k * Math.PI) / 2 - MARK_ARC / 2;
    g.moveTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
    g.arc(x, y, rr, a, a + MARK_ARC);
  }
  g.stroke();
}

/* a team's ring round a ball drawn in its skin's own colors (Settings skinLook 'designed'), just outside its edge */
function teamRing(g: CanvasRenderingContext2D, x: number, y: number, team: number) {
  g.strokeStyle = teamColor(team);
  g.lineWidth = 0.07;
  g.beginPath();
  g.arc(x, y, PHYS.ballRadius + 0.045, 0, Math.PI * 2);
  g.stroke();
}

/* The in-game name color: a store color (deeper on light packs), or the pack's text color. High contrast keeps its own. */
function nameFill(p: PlayerInfo) {
  const nc = p.color ? NAME_COLOR_BY_KEY[p.color] : undefined;
  /* signed-in players' names are green, guests' white; a store name color replaces the green */
  if (!nc || packId === 'contrast') return usesReservedName(p) ? COLORS.reserved : COLORS.text;
  return COLORS.light ? nc.ink : nc.hex;
}

/* (GC_FX) mix's colors parsed once, and its answers kept by their value: the same text, without a slice, a closure and
   three strings a call (a pop's 48 air puffs asked for one each a frame) */
const mixIn = new Map<string, number>(), mixOut = new Map<number, string>();
const mixParse = (a: string) => {
  let n = mixIn.get(a);
  if (n === undefined) {
    if (mixIn.size > 256) mixIn.clear();
    mixIn.set(a, (n = parseInt(a.slice(1), 16)));
  }
  return n;
};
function mix(a: string, b: string, k: number) {
  if (GC_FX) {
    const pa = mixParse(a), pb = mixParse(b);
    const n = (Math.round(((pa >> 16) & 255) * (1 - k) + ((pb >> 16) & 255) * k) << 16) | (Math.round(((pa >> 8) & 255) * (1 - k) + ((pb >> 8) & 255) * k) << 8) | Math.round((pa & 255) * (1 - k) + (pb & 255) * k);
    let out = mixOut.get(n);
    if (out === undefined) {
      if (mixOut.size > 4096) mixOut.clear();
      mixOut.set(n, (out = `#${n.toString(16).padStart(6, '0')}`));
    }
    return out;
  }
  const pa = parseInt(a.slice(1), 16), pb = parseInt(b.slice(1), 16);
  const ch = (sh: number) => Math.round(((pa >> sh) & 255) * (1 - k) + ((pb >> sh) & 255) * k);
  return `#${((ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).padStart(6, '0')}`;
}

/* ---------- static map layer ---------- */

/* clearVoid leaves cells outside the arena see-through, for the game's backdrop to show (the editor wants them filled) */
/* Draws the map's fixed art. `region` (tile range, end exclusive) draws just that part with its corner at the
   canvas origin, for big maps drawn in pieces. */
/* Multi-layer maps: each layer's picture (a parsed view) with the other ends of the stairs that lead to it
   (mapLayers.ts stairEnds), set when the views are made; drawStatic draws them over the floor. */
export const STAIR_ENDS = new WeakMap<object, StairEnd[]>();
/* an edge lying on the map's own bounds (its outer rectangle) */
const onBounds = (m: ParsedMap, a: { x: number; y: number }, q: { x: number; y: number }) =>
  (a.x === q.x && (a.x <= 0 || a.x >= m.w)) || (a.y === q.y && (a.y <= 0 || a.y >= m.h));

/* the spare canvas drawStatic's inWalls draws on (one, grown as needed and kept) */
let wallScratchC: HTMLCanvasElement | null = null;
function wallScratch(w: number, h: number): CanvasRenderingContext2D | null {
  if (typeof document === 'undefined' || w * h > 8192 * 8192) return null;
  wallScratchC ??= document.createElement('canvas');
  if (wallScratchC.width < w) wallScratchC.width = w;
  if (wallScratchC.height < h) wallScratchC.height = h;
  return wallScratchC.getContext('2d');
}
export function drawStatic(g: CanvasRenderingContext2D, m: ParsedMap, px: number, clearVoid = false, region?: TileRegion) {
  const r = region ?? { x0: 0, y0: 0, x1: m.w, y1: m.h };
  /* one tile of padding catches shadows and corners that spill over from neighbours */
  const X0 = Math.max(0, r.x0 - 1), Y0 = Math.max(0, r.y0 - 1), X1 = Math.min(m.w, r.x1 + 1), Y1 = Math.min(m.h, r.y1 + 1);
  g.setTransform(px, 0, 0, px, -r.x0 * px, -r.y0 * px);
  /* tiles only a few pixels wide (thumbnails, huge maps) skip detail nobody could see */
  const fine = px >= 6;
  const tp = TPG;
  const grass = !tp && fieldGrass(m);
  if (clearVoid) g.clearRect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0);
  else {
    g.fillStyle = COLORS.void;
    g.fillRect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0);
  }
  /* Knockout's smooth edge (shared/knockEdge.ts): the floor cut to its loops, and the empty tiles it reaches into
     floored */
  const dm = drawnMap(m);
  const kEdge = KNOCK_SMOOTH_LIVE && isKnockDef(m.def) ? knockEdge(m) : null;
  const band: WallBand | null = WALL_BAND_LIVE.on && !m.cover && !kEdge && !m.def.gravity ? wallBand(m) : null;
  if (kEdge) {
    g.save();
    g.clip(knockFloorPath(m), 'evenodd');
  }
  /* with the band, the floor is kept to the playable area grown a little (under the band's eased corners): a corner
     piece's floor tile reaches past the band at its far corner (0.71 of a tile from the slope) */
  const underPath = (gg: CanvasRenderingContext2D) => {
    gg.beginPath();
    for (const r of band!.under) { gg.moveTo(r[0][0], r[0][1]); for (const q of r) gg.lineTo(q[0], q[1]); gg.closePath(); }
  };
  if (band) {
    g.save();
    underPath(g);
    g.clip();
  }
  for (let y = Y0; y < Y1; y++) {
    for (let x = X0; x < X1; x++) {
      /* a curved piece's or drawn wall's cell: floor under it (the shape is drawn over it below) */
      let raw = m.cover?.[y * m.w + x] ? (m.def.tiles[y]?.[x] === ' ' ? ' ' : '.') : m.grid[y][x];
      if (kEdge && isVoidChar(raw) && kEdge.edge[y * m.w + x]) raw = '.';
      /* (a post's corner by the edge: its open half is floor, the smooth edge passes outside it) */
      if (isSolidChar(raw) || isVoidChar(raw) || (isDiagChar(raw) && diagHalfOutside(m, x, y) && !kEdge)) continue;
      /* a diagonal wall's open half takes the team tile or end zone beside it, so a patch runs right up to the slope */
      const c = isDiagChar(raw) ? diagFloor(m, x, y, raw) : raw;
      if (tp) tpFloor(g, tp, c, x, y);
      else floorTile(g, m, x, y, fine);
      if (c === WATER_TILE) drawWaterTile(g, m, x, y, fine, !!tp, COLORS.light, !!m.def.gravity);
      else if (c === SAND_TILE) drawSandTile(g, m, x, y, fine, !!tp, !!m.def.gravity);
      else if (c === PIT_TILE) drawPitTile(g, m, x, y, fine, COLORS.light, !!m.def.gravity);
      else if (c === 'i' && tp) g.drawImage(tpIce(tp), x, y, 1, 1);
      else if (c === 'u' && tp) g.drawImage(tpMud(tp), x, y, 1, 1);
      else if (c === SHOCK_TILE && tp) g.drawImage(tpShock(tp), x, y, 1, 1);
      else if (c === SHOCK_TILE) drawShockFloor(g, m, x, y, fine);
      else if (c === 'i') {
        /* ice: pale and glassy with frosted streaks */
        g.fillStyle = COLORS.ice;
        g.fillRect(x, y, 1, 1);
        g.strokeStyle = COLORS.iceLine;
        g.lineWidth = 0.04;
        g.beginPath();
        g.moveTo(x + 0.15, y + 0.75); g.lineTo(x + 0.55, y + 0.35);
        g.moveTo(x + 0.45, y + 0.9); g.lineTo(x + 0.85, y + 0.5);
        g.stroke();
        if (STYLE.floor === 'frost') {
          /* on a frosted floor, ice gets a clear rim where it meets the rock, so it never blends in */
          g.fillStyle = COLORS.iceLine;
          if (charAtGrid(m, x, y - 1) !== 'i') g.fillRect(x, y, 1, 0.05);
          if (charAtGrid(m, x, y + 1) !== 'i') g.fillRect(x, y + 0.95, 1, 0.05);
          if (charAtGrid(m, x - 1, y) !== 'i') g.fillRect(x, y, 0.05, 1);
          if (charAtGrid(m, x + 1, y) !== 'i') g.fillRect(x + 0.95, y, 0.05, 1);
        }
      } else if (c === 'u') {
        /* mud: brown with darker wet clumps */
        g.fillStyle = COLORS.mud;
        g.fillRect(x, y, 1, 1);
        g.fillStyle = COLORS.mudDark;
        let h = (x * 92821) ^ (y * 68917);
        for (let k = 0; k < 3; k++) {
          h = (h * 1103515245 + 12345) & 0x7fffffff;
          const px = (h % 100) / 100, py = ((h >> 8) % 100) / 100;
          g.beginPath();
          g.ellipse(x + 0.15 + px * 0.7, y + 0.15 + py * 0.7, 0.12, 0.08, px * 3, 0, Math.PI * 2);
          g.fill();
        }
      }
      const ramp = RAMP_DIR[c];
      if (ramp) drawRamp(g, x, y, ramp);
      else if (STAIR_DIR[c]) drawStairs(g, x, y, STAIR_DIR[c]);
      else if (STAIR_DOWN_DIR[c]) drawStairs(g, x, y, STAIR_DOWN_DIR[c], true);
      if (CONVEYOR_DIR[c]) drawConveyor(g, m, x, y, c, 0);
      else if (ONEWAY_DIR[c]) drawOneWay(g, m, x, y, c);
      else if (c === 't' || c === 'T') drawDoorFrame(g, x, y);
      /* a low wall (hurdle, air.ts HOP): a short block, lit on top with a shadow below, so it reads as low */
      if (c === '_') drawLowWall(g, m, x, y);
      if (fine && STYLE.floorBevel && !ramp && !(grass && isPlainAt(m, x, y))) {
        /* each tile is a shallow pad: lit along the top and left, shaded along the bottom and right */
        g.fillStyle = 'rgba(255,255,255,0.045)';
        g.fillRect(x, y, 1, 0.06);
        g.fillRect(x, y, 0.06, 1);
        g.fillStyle = 'rgba(0,0,0,0.16)';
        g.fillRect(x, y + 0.94, 1, 0.06);
        g.fillRect(x + 0.94, y, 0.06, 1);
      }
      if (!tp && (c === '(' || c === ')' || c === NEUTRAL_SPEED)) {
        /* plain team color: no arrow, since the tile speeds you up whichever way you go (the sparks show it) */
        /* (MapDef.tileTeam makes one green's or gold's; a neutral one is the neutral flag's yellow, team 0) */
        const st = c === NEUTRAL_SPEED ? 0 : tileTeamAt(m.def, x, y) || (c === '(' ? TEAM_RED : TEAM_BLUE);
        g.fillStyle = teamSoft(st);
        g.fillRect(x, y, 1, 1);
        if (COLORS.light) {
          /* a pale floor washes a tint out: edge the patch in the plain team color */
          g.fillStyle = withAlpha(teamColor(st), 0.7);
          if (charAtGrid(m, x, y - 1) !== c) g.fillRect(x, y, 1, 0.06);
          if (charAtGrid(m, x, y + 1) !== c) g.fillRect(x, y + 0.94, 1, 0.06);
          if (charAtGrid(m, x - 1, y) !== c) g.fillRect(x, y, 0.06, 1);
          if (charAtGrid(m, x + 1, y) !== c) g.fillRect(x + 0.94, y, 0.06, 1);
        }
      }
      if (!tp && (c === '[' || c === ']')) {
        const team = tileTeamAt(m.def, x, y) || (c === '[' ? TEAM_RED : TEAM_BLUE);
        /* end zone: a checkered finish line in the team's color (gates are moving stripes, so they never look alike) */
        if (grass) {
          /* painted on a football field: a solid team color under the tint, so grass doesn't muddy it */
          g.fillStyle = teamDark(team);
          g.fillRect(x, y, 1, 1);
        }
        g.fillStyle = teamSoft(team);
        g.fillRect(x, y, 1, 1);
        g.fillStyle = withAlpha(teamColor(team), 0.3);
        const q = 0.25;
        for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) if ((i + j + x + y) % 2 === 0) g.fillRect(x + i * q, y + j * q, q, q);
      }
    }
  }
  /* with the band, floor goes under the walls beside it too: an eased convex wall corner shows floor, not the backdrop */
  /* (only near the floor's edge: the band covers the rest of it, and beyond the band is the backdrop) */
  if (band) for (let y = Y0; y < Y1; y++) for (let x = X0; x < X1; x++) {
    const c = m.grid[y][x];
    if (!isSolidChar(c) || isVoidChar(c) || !bandFloorNear(m, x, y)) continue;
    if (tp) tpFloor(g, tp, '.', x, y);
    else floorTile(g, m, x, y, fine);
  }
  if (m.def.floor === 'field') fieldDecor(g, m, X0, Y0, X1, Y1, fine, grass);
  else if (fine && !tp) floorDecor(g, m, X0, Y0, X1, Y1);
  if (kEdge || band) g.restore();
  /* each ramp's tall end: a wall face along the high edge, casting a shadow on the floor beyond, since it stops a ball
     coming at it from that side */
  for (const l of lipsOf(m)) {
    if (l.x < X0 || l.x >= X1 || l.y < Y0 || l.y >= Y1) continue;
    g.save();
    if (l.d[0] && l.d[1]) {
      /* a diagonal crest: across the far corner, inside the tile */
      g.beginPath();
      g.rect(l.x, l.y, 1, 1);
      g.clip();
    }
    g.translate(l.x + 0.5, l.y + 0.5);
    g.rotate(Math.atan2(l.d[1], l.d[0]));
    const sh = g.createLinearGradient(0.5, 0, 0.85, 0);
    sh.addColorStop(0, 'rgba(0,0,0,0.38)');
    sh.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = sh;
    g.fillRect(0.5, -0.5, 0.35, 1);
    g.fillStyle = COLORS.wall;
    g.fillRect(0.4, -0.5, 0.14, 1);
    g.fillStyle = COLORS.wallTop;
    g.fillRect(0.4, -0.5, 0.04, 1);
    g.restore();
  }
  /* smooth terrain (shared/terrain.ts): hillshade and contour lines over the floor, under the walls */
  const terr = terrainOf(m.def);
  if (terr) drawTerrain(g, terr, X0, Y0, X1, Y1, px);
  if (fine && !tp && !grass && !COLORS.grid.endsWith(',0)')) {
    g.save();
    if (clearVoid) {
      g.beginPath();
      for (let y = Y0; y < Y1; y++) for (let x = X0; x < X1; x++) if (!isVoidChar(dm.grid[y][x]) && !(band && isSolidChar(dm.grid[y][x])) && !(isDiagChar(dm.grid[y][x]) && diagHalfOutside(dm, x, y) && !kEdge)) g.rect(x, y, 1, 1);
      g.clip();
    }
    /* (and with the band, never past the floor: beyond the band is the backdrop) */
    if (band) { underPath(g); g.clip(); }
    g.strokeStyle = COLORS.grid;
    g.lineWidth = 1 / px;
    g.beginPath();
    for (let x = X0; x <= X1; x++) { g.moveTo(x, Y0); g.lineTo(x, Y1); }
    for (let y = Y0; y <= Y1; y++) { g.moveTo(X0, y); g.lineTo(X1, y); }
    g.stroke();
    g.restore();
  }
  if (DECOR_PASS && !tp) DECOR_PASS.mod.drawDecorStatic(g, m, r, DECOR_PASS.lv, COLORS);
  /* walls (cells of curved pieces and drawn walls are left to their own shapes) */
  const cov = (x: number, y: number) => !!m.cover?.[y * m.w + x];
  const wallPath = (dx = 0, dy = 0, gg: CanvasRenderingContext2D = g) => {
    gg.beginPath();
    if (band) {
      /* the band: one shape, ring by ring (no tile seams) */
      for (let i = 0; i < band.rings.length; i++) {
        const b = band.boxes[i], ring = band.rings[i];
        if (b[2] < X0 - 1 || b[0] > X1 + 1 || b[3] < Y0 - 1 || b[1] > Y1 + 1) continue;
        gg.moveTo(ring[0][0] + dx, ring[0][1] + dy);
        for (let k = 1; k < ring.length; k++) gg.lineTo(ring[k][0] + dx, ring[k][1] + dy);
        gg.closePath();
      }
      return;
    }
    for (let y = Y0; y < Y1; y++) {
      for (let x = X0; x < X1; x++) {
        const c = dm.grid[y][x];
        if (isVoidChar(c)) continue;
        if (isSolidChar(c) && !cov(x, y)) {
          /* a row's run of square walls is one rectangle: far fewer shapes to fill on big maps */
          let e = x + 1;
          while (e < X1 && isSolidChar(dm.grid[y][e]) && !isVoidChar(dm.grid[y][e]) && !cov(e, y)) e++;
          gg.rect(x + dx, y + dy, e - x, 1);
          x = e - 1;
          continue;
        }
        if (!isDiagChar(c)) continue;
        const poly = tileOutline(c, x, y)!;
        gg.moveTo(poly[0][0] + dx, poly[0][1] + dy);
        for (const p of poly.slice(1)) gg.lineTo(p[0] + dx, p[1] + dy);
        gg.closePath();
      }
    }
    if (m.cover) shapePath(gg, m, dx, dy);
  };
  const inWalls = (draw: (gg: CanvasRenderingContext2D) => void) => {
    const sc = wallScratch(g.canvas.width, g.canvas.height);
    if (!sc) { g.save(); wallPath(); g.clip(); draw(g); g.restore(); return; }
    sc.save();
    sc.setTransform(1, 0, 0, 1, 0, 0);
    sc.clearRect(0, 0, g.canvas.width, g.canvas.height);
    sc.setTransform(g.getTransform());
    draw(sc);
    sc.globalCompositeOperation = 'destination-in';
    sc.fillStyle = '#000';
    wallPath(0, 0, sc);
    sc.fill();
    sc.restore();
    g.save();
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
    g.drawImage(sc.canvas, 0, 0, g.canvas.width, g.canvas.height, 0, 0, g.canvas.width, g.canvas.height);
    g.restore();
  };
  const styled = !!(m.def.wallStyle || m.drawn?.some((d) => d.style || d.et)) && packId !== 'contrast';
  if (STYLE.wallShadow && !FAST) {
    g.fillStyle = 'rgba(0,0,0,0.28)';
    wallPath(0.07, 0.12);
    g.fill();
  }
  if (tp) {
    /* (with the band, the pack's own wall tiles cut to it: the same pieces, nothing beyond the band) */
    if (band) inWalls((gg) => tpWalls(gg, tp, dm, X0, Y0, X1, Y1));
    else tpWalls(g, tp, dm, X0, Y0, X1, Y1);
    /* a pack has no sprites for curved pieces or drawn walls: they take the pack's wall color, with a dark rim */
    if (m.cover) {
      g.fillStyle = TP_PACK_BY_ID[tp.id]?.swatch[1] ?? COLORS.wall;
      g.beginPath();
      shapePath(g, m);
      g.fill();
      g.strokeStyle = 'rgba(0,0,0,0.35)';
      g.lineWidth = 0.06;
      g.stroke();
    }
  } else {
    g.fillStyle = COLORS.wall;
    wallPath();
    g.fill();
  }
  if (fine && !tp && STYLE.wall !== 'panel') inWalls((gg) => wallArt(gg, dm, X0, Y0, X1, Y1));
  const grain = (g: CanvasRenderingContext2D) => {
    for (let y = Y0; y < Y1; y++) for (let x = X0; x < X1; x++) {
      if (!isSolidChar(dm.grid[y][x]) || isVoidChar(dm.grid[y][x]) || cov(x, y)) continue;
      let h = (x * 73856093) ^ (y * 19349663);
      const rnd = () => ((h = (h * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
      for (let k = 0; k < 4; k++) {
        g.fillStyle = rnd() < 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.08)';
        const sz = 0.04 + rnd() * 0.05;
        g.fillRect(x + 0.12 + rnd() * 0.72, y + 0.12 + rnd() * 0.72, sz, sz);
      }
    }
  };
  if (fine && STYLE.wallTexture) {
    if (band) inWalls(grain);
    else grain(g);
  }
  /* the map maker's wall textures, over the pack's walls (Settings: Map wall styles) */
  if (styled) inWalls((gg) => drawWallStyles(gg, dm, X0, Y0, X1, Y1, fine, 'tex'));
  if (fine && STYLE.wallBevel && band) inWalls((gg) => bandLips(gg, band, X0, Y0, X1, Y1));
  else if (fine && STYLE.wallBevel) {
    /* a lit lip on faces looking up or left, shade on faces looking down or right */
    /* corner pieces count as wall here, so lips stop where a slope begins instead of leaving a notch; no lips face
       empty space (nothing is drawn there to light) */
    const solid = (x: number, y: number) => {
      const c = charAtGrid(dm, x, y);
      return isSolidChar(c) || isDiagChar(c) || isVoidChar(c);
    };
    for (let y = Y0; y < Y1; y++) {
      for (let x = X0; x < X1; x++) {
        const c = dm.grid[y][x];
        if (cov(x, y)) continue;
        if (isDiagChar(c)) {
          /* (a square cut along a slope's outer side faces empty space: no lip, as for its square sides) */
          if (c !== m.grid[y][x]) continue;
          const poly = tileOutline(c, x, y)!, anti = diagBase(c) === '7' || diagBase(c) === '3';
          const P = anti ? [x + 1, y] : [x, y], Q = anti ? [x, y + 1] : [x + 1, y + 1];
          const C = poly.find((v) => !(v[0] === P[0] && v[1] === P[1]) && !(v[0] === Q[0] && v[1] === Q[1]))!;
          /* (the edge line, half of its 0.08 inside, covers 0.04 of a straight lip but 0.04 x sqrt 2 of a slope's measured
             along a tile side: the slope's strip is that much deeper so the visible lips match) */
          const t = 0.14 + 0.04 * (Math.SQRT2 - 1);
          g.fillStyle = diagBase(c) === '3' || diagBase(c) === '1' ? COLORS.wallTop : COLORS.wallShade;
          g.beginPath();
          g.moveTo(P[0], P[1]);
          g.lineTo(Q[0], Q[1]);
          const nx = anti ? x - 1 : x + 1;
          if (charAtGrid(m, nx, y + 1) === c && !cov(nx, y + 1)) g.lineTo(Q[0] + (C[0] + nx - x - Q[0]) * t, Q[1] + (C[1] + 1 - Q[1]) * t);
          g.lineTo(Q[0] + (C[0] - Q[0]) * t, Q[1] + (C[1] - Q[1]) * t);
          g.lineTo(P[0] + (C[0] - P[0]) * t, P[1] + (C[1] - P[1]) * t);
          g.closePath();
          g.fill();
          const band = g.fillStyle;
          for (const [E, F] of [[P, Q], [Q, P]]) {
            const u = [E[0] - C[0], E[1] - C[1]], w = [C[0] - F[0], C[1] - F[1]];
            /* the square wall whose face goes on, the open cell across that face, and the wall cell the wedge is in */
            const wall = [Math.floor(E[0] + 0.5 * u[0] + 0.5 * w[0]), Math.floor(E[1] + 0.5 * u[1] + 0.5 * w[1])];
            const open = [Math.floor(E[0] + 0.5 * u[0] - 0.5 * w[0]), Math.floor(E[1] + 0.5 * u[1] - 0.5 * w[1])];
            const wedge = [Math.floor(E[0] - 0.5 * u[0] + 0.5 * w[0]), Math.floor(E[1] - 0.5 * u[1] + 0.5 * w[1])];
            const sq = (q: number[]) => { const k = charAtGrid(dm, q[0], q[1]); return isSolidChar(k) && !isVoidChar(k) && !(q[0] >= 0 && q[1] >= 0 && q[0] < m.w && q[1] < m.h && cov(q[0], q[1])); };
            if (!sq(wall) || !sq(wedge) || solid(open[0], open[1])) continue;
            const d = w[1] ? 0.14 : 0.1, M = [E[0] + w[0] * d + (d - t) * u[0], E[1] + w[1] * d + (d - t) * u[1]];
            g.fillStyle = band;
            g.beginPath(); g.moveTo(E[0], E[1]); g.lineTo(E[0] - u[0] * t, E[1] - u[1] * t); g.lineTo(M[0], M[1]); g.closePath(); g.fill();
            g.fillStyle = w[1] > 0 || w[0] > 0 ? COLORS.wallTop : COLORS.wallShade;
            g.beginPath(); g.moveTo(E[0], E[1]); g.lineTo(M[0], M[1]); g.lineTo(E[0] + w[0] * d, E[1] + w[1] * d); g.closePath(); g.fill();
          }
          continue;
        }
        if (!solid(x, y) || isVoidChar(c)) continue;
        g.fillStyle = COLORS.wallTop;
        if (!solid(x, y - 1)) g.fillRect(x, y, 1, 0.14);
        if (!solid(x - 1, y)) g.fillRect(x, y, 0.1, 1);
        g.fillStyle = COLORS.wallShade;
        if (!solid(x + 1, y)) g.fillRect(x + 0.9, y, 0.1, 1);
        if (!solid(x, y + 1)) g.fillRect(x, y + 0.86, 1, 0.14);
      }
    }
    if (m.cover) drawShapeBevel(g, m, COLORS);
  }
  g.lineJoin = 'round';
  g.strokeStyle = COLORS.wallEdge;
  g.lineWidth = STYLE.glow ? 0.06 : 0.08;
  if (STYLE.glow) {
    g.shadowColor = COLORS.wallEdge;
    g.shadowBlur = px * 0.35;
  }
  const boxes = loopBoxes(dm);
  if (band && !tp) bandEdges(g, m, band, X0, Y0, X1, Y1);
  else for (let li = 0; li < dm.loops.length; li++) {
    const loop = dm.loops[li], b = boxes[li];
    if (tp || b[2] < X0 || b[0] > X1 || b[3] < Y0 || b[1] > Y1) continue;
    g.beginPath();
    g.moveTo(loop[0].x, loop[0].y);
    for (let i = 1; i <= loop.length; i++) {
      const a = loop[i - 1], q = loop[i % loop.length];
      if (onBounds(m, a, q)) g.moveTo(q.x, q.y);
      else g.lineTo(q.x, q.y);
    }
    g.stroke();
  }
  /* closed drawn walls are edged like the rest; open ones are drawn as lines, edge and all */
  for (const d of m.drawn ?? []) {
    if (!d.closed || tp || d.ghost) continue;
    drawnLinePath(g, d.pts, true);
    g.stroke();
    for (const hr of d.holes ?? []) {
      drawnLinePath(g, hr, true);
      g.stroke();
    }
  }
  g.shadowBlur = 0;
  if (m.drawn?.length) {
    const pal = tp ? { ...COLORS, wall: TP_PACK_BY_ID[tp.id]?.swatch[1] ?? COLORS.wall, wallEdge: 'rgba(0,0,0,0.45)' } : COLORS;
    const matCol = (mt: string) => (tp ? null : mt === 'rubber' ? COLORS.rubberHi : mt === 'cushion' ? '#57b8a5' : mt === 'sticky' ? '#e0a020' : mt === 'ice' ? '#bfe9ff' : mt === 'metal' ? '#c4ccd8' : mt === 'bouncy' ? '#ff4fb0' : '#f0c870');
    drawDrawnLines(g, m, pal, matCol);
    /* CAD walls: ghosts, deadly teeth, one-way arrows (cad.ts) */
    drawCadMarks(g, m, pal, (mt) => (mt === 'rubber' ? COLORS.rubberHi : mt === 'cushion' ? '#57b8a5' : mt === 'sticky' ? '#e0a020' : mt === 'ice' ? '#bfe9ff' : mt === 'metal' ? '#c4ccd8' : mt === 'bouncy' ? '#ff4fb0' : '#f0c870'));
  }
  /* wall materials (a pack tints its own walls): rubber, cushion, sticky and slick, on any wall shape; a corner gets
     its triangle of the material, its slope rimmed */
  const mats = (g: CanvasRenderingContext2D) => { for (let y = Y0; y < Y1; y++) for (let x = X0; x < X1; x++) {
    const code = m.mat[y * m.w + x];
    if (!code) continue;
    const c = dm.grid[y][x];
    if (cov(x, y)) {
      /* a curved piece: its part of the cell; a drawn wall's material goes with its shape, below */
      if (m.cover![y * m.w + x] !== 1) continue;
      g.save();
      g.beginPath();
      g.rect(x, y, 1, 1);
      g.clip();
      if (cellWallPath(g, m, x, y)) {
        g.clip();
        if (code === 1) drawRubber(g, m, x, y);
        else if (code === 2) drawCushion(g, m, x, y);
        else if (code === 5) drawIceWall(g, x, y);
        else if (code === 6) drawMetalWall(g, x, y);
        else if (code === 7) drawBouncyWall(g, m, x, y);
        else drawSticky(g, m, x, y, code === 4);
      }
      g.restore();
      continue;
    }
    const diag = isDiagChar(c);
    if (diag) {
      const poly = tileOutline(c, x, y)!;
      g.save();
      g.beginPath();
      g.moveTo(poly[0][0], poly[0][1]);
      for (const q of poly.slice(1)) g.lineTo(q[0], q[1]);
      g.closePath();
      g.clip();
    }
    if (code === 1) drawRubber(g, m, x, y);
    else if (code === 2) drawCushion(g, m, x, y);
    else if (code === 5) drawIceWall(g, x, y);
    else if (code === 6) drawMetalWall(g, x, y);
    else if (code === 7) drawBouncyWall(g, m, x, y);
    else drawSticky(g, m, x, y, code === 4);
    if (diag) {
      g.restore();
      g.strokeStyle = code === 1 ? COLORS.rubberRim : code === 2 ? 'rgba(200,245,236,0.8)' : code === 3 ? '#ffc14d' : code === 6 ? '#e6ebf2' : code === 7 ? '#ffb3e0' : code === 5 ? '#dff4ff' : '#ffe2a6';
      g.lineWidth = 0.07;
      g.lineCap = 'round';
      g.beginPath();
      const bb = diagBase(c);
      if (bb === '7' || bb === '3') { g.moveTo(x + 0.97, y + 0.03); g.lineTo(x + 0.03, y + 0.97); }
      else { g.moveTo(x + 0.03, y + 0.03); g.lineTo(x + 0.97, y + 0.97); }
      g.stroke();
    }
  } };
  /* (with the band, a material is cut to it like the rest of the wall) */
  if (!tp && band) inWalls(mats);
  else if (!tp) mats(g);
  /* closed drawn walls of a material: the material inside their shape */
  if (!tp) for (const d of m.drawn ?? []) {
    if (!d.closed || !d.mat || d.ghost) continue;
    const code = MAT_CODE[d.mat];
    g.save();
    if (d.holes) {
      wallRingsPath(g, d);
      g.clip('evenodd');
    } else {
      drawnLinePath(g, d.pts, true);
      g.clip();
    }
    const xs = d.pts.map((p) => p[0]), ys = d.pts.map((p) => p[1]);
    for (let y = Math.max(Y0, Math.floor(Math.min(...ys))); y < Math.min(Y1, Math.ceil(Math.max(...ys))); y++) {
      for (let x = Math.max(X0, Math.floor(Math.min(...xs))); x < Math.min(X1, Math.ceil(Math.max(...xs))); x++) {
        if (code === 1) drawRubber(g, m, x, y);
        else if (code === 2) drawCushion(g, m, x, y);
        else if (code === 5) drawIceWall(g, x, y);
        else if (code === 6) drawMetalWall(g, x, y);
        else if (code === 7) drawBouncyWall(g, m, x, y);
        else drawSticky(g, m, x, y, code === 4);
      }
    }
    g.restore();
  }
  /* trims along styled walls, then the outer border (Settings: Map borders), both kept inside the walls */
  if (styled || (DECO.borders && !tp && packId !== 'contrast')) inWalls((gg) => {
    if (styled) drawWallStyles(gg, dm, X0, Y0, X1, Y1, fine, 'trim');
    /* (the band's own lit line runs along its outer side: no border there) */
    if (!tp && packId !== 'contrast' && !band) drawOuterBorder(gg, dm, COLORS, X0, Y0, X1, Y1);
  });
  if (DECOR_PASS && !tp) DECOR_PASS.mod.drawDecorStatic(g, m, r, DECOR_PASS.lv, COLORS, 1);
  /* the other end of stairs from the layer below or above (STAIR_ENDS): the way back, drawn as stairs going back */
  for (const e of STAIR_ENDS.get(m) ?? []) if (e.x >= X0 && e.x < X1 && e.y >= Y0 && e.y < Y1) drawStairs(g, e.x, e.y, e.d, e.down);
  /* free objects on the floor: belts, wind, zones (objectArt.ts) */
  drawObjectsStatic(g, m, X0, Y0, X1, Y1, fine, !!COLORS.light, 'floor');
  for (const f of m.features) {
    if (f.type !== 'spike' || f.x < X0 || f.x >= X1 || f.y < Y0 || f.y >= Y1 || !onDrawLayer(m, f)) continue;
    if (f.hole) drawHole(g, f.cx, f.cy, 0);
    else drawSpike(g, f.cx, f.cy);
  }
  if (m.def.floor === 'field') fieldPosts(g, m);
  /* loops, cannon bases, springs and fans (pieceArt.ts) */
  drawPiecesStatic(g, m, X0, Y0, X1, Y1, fine);
  /* and the rest of the free objects: springs, gates, magnets, kickers, signs */
  drawObjectsStatic(g, m, X0, Y0, X1, Y1, fine, !!COLORS.light, 'top');
  /* the hazards' fixed parts (trapArt.ts; all of them, as they start, outside a game) */
  drawTrapsStatic(g, m, X0, Y0, X1, Y1, fine, trapPal());
}
/* a wall cell with floor beside it (sides or corners): floor is drawn under it when the band is on */
function bandFloorNear(m: ParsedMap, x: number, y: number) {
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    const c = charAtGrid(m, x + dx, y + dy);
    if ((dx || dy) && !isSolidChar(c) && !isVoidChar(c)) return true;
  }
  return false;
}
/* the band's edge segments: a and b, the normal away from the wall (the wall lies left of travel in every ring) */
function bandSegs(band: WallBand, X0: number, Y0: number, X1: number, Y1: number, each: (a: number[], b: number[], nx: number, ny: number, ring: number[][], k: number) => void) {
  for (let i = 0; i < band.rings.length; i++) {
    const bx = band.boxes[i], ring = band.rings[i];
    if (bx[2] < X0 - 1 || bx[0] > X1 + 1 || bx[3] < Y0 - 1 || bx[1] > Y1 + 1) continue;
    for (let k = 0; k < ring.length; k++) {
      const a = ring[k], b = ring[(k + 1) % ring.length], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy);
      if (l > 1e-9) each(a, b, dy / l, -dx / l, ring, k);
    }
  }
}
function bandLips(g: CanvasRenderingContext2D, band: WallBand, X0: number, Y0: number, X1: number, Y1: number) {
  const nrm = (a: number[], b: number[]) => { const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1; return [dy / l, -dx / l]; };
  for (const lit of [true, false]) {
    g.fillStyle = lit ? COLORS.wallTop : COLORS.wallShade;
    g.beginPath();
    bandSegs(band, X0, Y0, X1, Y1, (a, b, nx, ny, ring, k) => {
      if ((ny < -1e-6 || (Math.abs(ny) <= 1e-6 && nx < 0)) !== lit) return;
      /* (depth: the edge line covers 0.04 of it; what shows is 0.1 on a face looking up or down, 0.06 on one looking sideways,
         as the tile lips were, and on a slope 0.06, which reads as tall as a straight top's: wall-joints-e2e) */
      const d = 0.04 + Math.max(0.1 * ny * ny, 0.06 * nx * nx) + 0.04 * (nx * ny) ** 2, L = ring.length;
      const p = ring[(k + L - 1) % L], q = ring[(k + 2) % L];
      const n0 = nrm(p, a), n2 = nrm(b, q);
      /* the inner ends: along each corner's bisector, d deep from this segment (at most 3 d along it) */
      const end = (v: number[], o: number[]) => {
        let mx = o[0] + nx, my = o[1] + ny;
        const ml = Math.hypot(mx, my);
        if (ml < 1e-6) { mx = nx; my = ny; } else { mx /= ml; my /= ml; }
        const k2 = Math.min(3, 1 / Math.max(1e-3, mx * nx + my * ny));
        return [v[0] - mx * d * k2, v[1] - my * d * k2];
      };
      const a2 = end(a, n0), b2 = end(b, n2);
      g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.lineTo(b2[0], b2[1]); g.lineTo(a2[0], a2[1]); g.closePath();
    });
    g.fill();
  }
}
/* the edge line along the band (where wall meets floor and where the band meets the backdrop); none along the map's own
   bounds */
function bandEdges(g: CanvasRenderingContext2D, m: ParsedMap, band: WallBand, X0: number, Y0: number, X1: number, Y1: number) {
  const onB = (a: number[], b: number[]) => (a[0] === b[0] && (a[0] <= 0 || a[0] >= m.w)) || (a[1] === b[1] && (a[1] <= 0 || a[1] >= m.h));
  g.beginPath();
  for (let i = 0; i < band.rings.length; i++) {
    const bx = band.boxes[i], ring = band.rings[i], L = ring.length;
    if (bx[2] < X0 - 1 || bx[0] > X1 + 1 || bx[3] < Y0 - 1 || bx[1] > Y1 + 1) continue;
    /* one continuous line round the ring (joins, not butt ends, at every vertex), started after a stretch on the bounds */
    let s0 = 0;
    for (let k = 0; k < L; k++) if (onB(ring[k], ring[(k + 1) % L])) { s0 = (k + 1) % L; break; }
    let pen = false;
    for (let j = 0; j < L; j++) {
      const a = ring[(s0 + j) % L], b = ring[(s0 + j + 1) % L];
      if (onB(a, b)) { pen = false; continue; }
      if (!pen) g.moveTo(a[0], a[1]);
      g.lineTo(b[0], b[1]);
      pen = true;
    }
    if (pen && !onB(ring[(s0 + L - 1) % L], ring[s0]) && s0 === 0) g.closePath();
  }
  g.stroke();
}
const trapPal = (): TrapPal => ({ red: COLORS.red, blue: COLORS.blue, light: COLORS.light, wall: COLORS.wall, wallTop: COLORS.wallTop, wallShade: COLORS.wallShade, team: teamColor });

/* ---------- pack floors and walls ----------
   All drawn per tile from the tile's own coordinates, so a map drawn in pieces joins up without seams. */

/* a steady random number in [0, 1) for a tile (and a salt) */
function tileHash(x: number, y: number, k = 0) {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(k, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
const isFloorAt = (m: ParsedMap, x: number, y: number) => {
  const c = charAtGrid(m, x, y);
  return !isSolidChar(c) && !isDiagChar(c) && !isVoidChar(c);
};
/* plain floor: what pitch lines and other floor art may cross */
const isPlainAt = (m: ParsedMap, x: number, y: number) => isFloorAt(m, x, y) && !/[iu()[\]<>^vAFZX8462fylaNSEWHLMC]/.test(charAtGrid(m, x, y));

/* Links between neighbouring floor tiles (traces, cracks): `dir` 0 is the link to the right, 1 the one below. */
function linked(m: ParsedMap, x: number, y: number, dir: 0 | 1, odds: number, salt: number) {
  const nx = x + (dir ? 0 : 1), ny = y + (dir ? 1 : 0);
  return isPlainAt(m, x, y) && isPlainAt(m, nx, ny) && tileHash(x, y, salt + dir) < odds;
}
/* the links of tile (x, y) as unit steps: left, right, up, down */
function linksOf(m: ParsedMap, x: number, y: number, odds: number, salt: number) {
  const out: [number, number][] = [];
  if (linked(m, x - 1, y, 0, odds, salt)) out.push([-1, 0]);
  if (linked(m, x, y, 0, odds, salt)) out.push([1, 0]);
  if (linked(m, x, y - 1, 1, odds, salt)) out.push([0, -1]);
  if (linked(m, x, y, 1, odds, salt)) out.push([0, 1]);
  return out;
}

/* One floor tile: its base color and the pack's surface. */
/* The floor under a diagonal wall's open half: a team tile or end zone when one sits against an open side (the side
   the slope faces), else the diagonal itself (plain floor). */
const PATCH = new Set(['(', ')', NEUTRAL_SPEED, '[', ']']);
function diagFloor(m: ParsedMap, x: number, y: number, c: string) {
  /* the open sides of each slope: 7 is solid top-left, 9 top-right, 3 bottom-right, 1 bottom-left */
  const b = diagBase(c);
  const sides: [number, number][] = b === '7' ? [[1, 0], [0, 1]] : b === '9' ? [[-1, 0], [0, 1]] : b === '3' ? [[-1, 0], [0, -1]] : [[1, 0], [0, -1]];
  const near = sides.map(([dx, dy]) => charAtGrid(m, x + dx, y + dy)).filter((n) => PATCH.has(n));
  if (!near.length) return c;
  /* both open sides the same kind: that; otherwise the first one found */
  return near.length > 1 && near[0] !== near[1] ? near[0] : near[0];
}

/* Shock floor: a dark violet plate crossed by a forked yellow bolt, edged in yellow where it meets plain floor. Electric,
   so it never reads as ice (pale blue glaze) or mud (brown). The bolt's shape varies tile to tile. */
const SHOCK_BOLTS: [number, number][][] = [
  [[0.06, 0.62], [0.32, 0.36], [0.45, 0.6], [0.7, 0.28], [0.94, 0.44]],
  [[0.06, 0.4], [0.3, 0.66], [0.5, 0.42], [0.68, 0.7], [0.94, 0.52]],
  [[0.38, 0.06], [0.62, 0.34], [0.4, 0.5], [0.64, 0.72], [0.48, 0.94]],
];
function drawShockFloor(g: CanvasRenderingContext2D, m: ParsedMap, x: number, y: number, fine = true) {
  const light = COLORS.light;
  g.fillStyle = light ? 'rgba(70,52,170,0.26)' : 'rgba(44,30,112,0.66)';
  g.fillRect(x, y, 1, 1);
  /* (a shock floor set to pop, shared/traps.ts: its bolt in hazard red) */
  const pop = !!shockUnder(trapsOf(m), m.layers ? Math.max(0, m.layers.indexOf(m)) : 0, x + 0.5, y + 0.5)?.pop;
  const ink = pop ? (light ? '#d0103a' : '#ff4d6d') : light ? '#b88400' : '#ffe14a';
  if (fine) {
    /* a faint plate grid, like a charged grille */
    g.strokeStyle = light ? 'rgba(70,52,170,0.22)' : 'rgba(150,130,255,0.18)';
    g.lineWidth = 0.025;
    g.beginPath();
    for (const k of [0.25, 0.5, 0.75]) {
      g.moveTo(x + k, y);
      g.lineTo(x + k, y + 1);
      g.moveTo(x, y + k);
      g.lineTo(x + 1, y + k);
    }
    g.stroke();
  }
  const pts = SHOCK_BOLTS[((x * 7 + y * 13) % 3 + 3) % 3];
  g.lineCap = 'round';
  g.lineJoin = 'round';
  for (const [col, w] of [[withAlpha(ink, 0.28), 0.15], [ink, 0.05]] as const) {
    g.strokeStyle = col;
    g.lineWidth = w;
    g.beginPath();
    g.moveTo(x + pts[0][0], y + pts[0][1]);
    for (const p of pts.slice(1)) g.lineTo(x + p[0], y + p[1]);
    /* a short fork off the middle */
    g.moveTo(x + pts[2][0], y + pts[2][1]);
    g.lineTo(x + pts[2][0] + 0.12, y + pts[2][1] + 0.2);
    g.stroke();
  }
  g.fillStyle = withAlpha(ink, 0.85);
  if (charAtGrid(m, x, y - 1) !== SHOCK_TILE) g.fillRect(x, y, 1, 0.05);
  if (charAtGrid(m, x, y + 1) !== SHOCK_TILE) g.fillRect(x, y + 0.95, 1, 0.05);
  if (charAtGrid(m, x - 1, y) !== SHOCK_TILE) g.fillRect(x, y, 0.05, 1);
  if (charAtGrid(m, x + 1, y) !== SHOCK_TILE) g.fillRect(x + 0.95, y, 0.05, 1);
}

function floorTile(g: CanvasRenderingContext2D, m: ParsedMap, x: number, y: number, fine: boolean) {
  const art = STYLE.floor;
  if (fieldGrass(m)) {
    /* a football field: grass blades on one green (fieldDecor mows the stripes and paints the lines) */
    g.fillStyle = FIELD_GREEN;
    g.fillRect(x, y, 1, 1);
    if (!fine) return;
    for (let k = 0; k < 7; k++) {
      const a = tileHash(x, y, 10 + k), b = tileHash(x, y, 20 + k);
      g.fillStyle = k % 2 ? 'rgba(255,255,255,0.06)' : 'rgba(0,40,0,0.14)';
      g.fillRect(x + 0.05 + a * 0.88, y + 0.05 + b * 0.82, 0.03, 0.12);
    }
    return;
  }
  if (art === 'turf') {
    /* mown stripes two tiles wide, across the line between the flags */
    const along = turfAxis(m) ? y : x;
    g.fillStyle = Math.floor(along / 2) % 2 ? COLORS.floorA : COLORS.floorB;
    g.fillRect(x, y, 1, 1);
    if (!fine) return;
    for (let k = 0; k < 7; k++) {
      const a = tileHash(x, y, 10 + k), b = tileHash(x, y, 20 + k);
      g.fillStyle = k % 2 ? 'rgba(255,255,255,0.06)' : 'rgba(0,40,0,0.12)';
      g.fillRect(x + 0.05 + a * 0.88, y + 0.05 + b * 0.82, 0.03, 0.12);
    }
    return;
  }
  if (art === 'sand') {
    /* paving slabs two tiles long, each row half a slab along, each slab its own shade of sand */
    const off = y & 1, slab = Math.floor((x + off) / 2);
    g.fillStyle = mix(COLORS.floorA, '#c79a62', tileHash(slab, y, 3) * 0.38);
    g.fillRect(x, y, 1, 1);
    if (!fine) return;
    g.fillStyle = 'rgba(112,72,34,0.26)';
    g.fillRect(x, y, 1, 0.05);
    if ((x + off) % 2 === 0) g.fillRect(x, y, 0.05, 1);
    g.fillStyle = 'rgba(255,248,230,0.3)';
    g.fillRect(x, y + 0.05, 1, 0.03);
    for (let k = 0; k < 3; k++) {
      g.fillStyle = k ? 'rgba(120,80,40,0.16)' : 'rgba(255,250,236,0.35)';
      g.beginPath();
      g.arc(x + 0.12 + tileHash(x, y, 30 + k) * 0.76, y + 0.15 + tileHash(x, y, 40 + k) * 0.72, 0.025 + tileHash(x, y, 50 + k) * 0.03, 0, Math.PI * 2);
      g.fill();
    }
    return;
  }
  g.fillStyle = art === 'pcb' || art === 'pixel' ? COLORS.floorA : (x + y) % 2 ? COLORS.floorA : COLORS.floorB;
  g.fillRect(x, y, 1, 1);
  /* ice, mud and team tiles cover the floor: no art under them */
  if (!fine || !isPlainAt(m, x, y)) return;
  if (art === 'frost') {
    /* frost on dark rock: soft patches and tiny six-armed crystals */
    if (tileHash(x, y, 1) < 0.45) {
      const cx = x + 0.2 + tileHash(x, y, 2) * 0.6, cy = y + 0.2 + tileHash(x, y, 3) * 0.6;
      const gr = g.createRadialGradient(cx, cy, 0, cx, cy, 0.55);
      gr.addColorStop(0, 'rgba(220,240,255,0.09)');
      gr.addColorStop(1, 'rgba(220,240,255,0)');
      g.fillStyle = gr;
      g.fillRect(x, y, 1, 1);
    }
    g.strokeStyle = 'rgba(225,245,255,0.26)';
    g.lineWidth = 0.018;
    g.beginPath();
    for (let k = 0; k < 3; k++) {
      if (tileHash(x, y, 4 + k) < 0.35) continue;
      const cx = x + 0.12 + tileHash(x, y, 8 + k) * 0.76, cy = y + 0.12 + tileHash(x, y, 12 + k) * 0.76, r = 0.04 + tileHash(x, y, 16 + k) * 0.05;
      for (let i = 0; i < 3; i++) {
        const a = (i * Math.PI) / 3;
        g.moveTo(cx - Math.cos(a) * r, cy - Math.sin(a) * r);
        g.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
      }
    }
    g.stroke();
  } else if (art === 'pcb') {
    /* copper traces running tile to tile, with a via where one ends; a few solder pads on bare board */
    const links = linksOf(m, x, y, 0.26, 60);
    const cx = x + 0.5, cy = y + 0.5;
    g.strokeStyle = 'rgba(214,150,70,0.42)';
    g.lineWidth = 0.06;
    g.lineCap = 'butt';
    g.lineJoin = 'round';
    g.beginPath();
    if (links.length === 2 && links[0][0] !== -links[1][0] && links[0][1] !== -links[1][1]) {
      /* a bend: cut the corner at 45 degrees, like a real board */
      const [a, b] = links;
      g.moveTo(cx + a[0] * 0.5, cy + a[1] * 0.5);
      g.lineTo(cx + a[0] * 0.18, cy + a[1] * 0.18);
      g.lineTo(cx + b[0] * 0.18, cy + b[1] * 0.18);
      g.lineTo(cx + b[0] * 0.5, cy + b[1] * 0.5);
    } else for (const [dx, dy] of links) {
      g.moveTo(cx, cy);
      g.lineTo(cx + dx * 0.5, cy + dy * 0.5);
    }
    g.stroke();
    if (links.length === 1 || links.length > 2) {
      g.fillStyle = 'rgba(214,150,70,0.6)';
      g.beginPath();
      g.arc(cx, cy, 0.09, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = 'rgba(5,30,18,0.9)';
      g.beginPath();
      g.arc(cx, cy, 0.04, 0, Math.PI * 2);
      g.fill();
    } else if (!links.length && tileHash(x, y, 5) < 0.18) {
      g.fillStyle = 'rgba(205,210,200,0.4)';
      const v = tileHash(x, y, 6) < 0.5;
      const px0 = x + 0.25 + tileHash(x, y, 7) * 0.3, py0 = y + 0.25 + tileHash(x, y, 8) * 0.3;
      g.fillRect(px0, py0, v ? 0.12 : 0.09, v ? 0.09 : 0.12);
      g.fillRect(px0 + (v ? 0 : 0.2), py0 + (v ? 0.2 : 0), v ? 0.12 : 0.09, v ? 0.09 : 0.12);
    }
    /* a faint sheen on the solder mask */
    g.fillStyle = 'rgba(255,255,255,0.025)';
    g.fillRect(x, y, 1, 0.5);
  } else if (art === 'pixel') {
    /* an 8 by 8 pixel tile: lit top and left, dark bottom and right, a few dithered pixels */
    const q = 0.125;
    g.fillStyle = 'rgba(255,255,255,0.07)';
    g.fillRect(x, y, 1, q);
    g.fillRect(x, y + q, q, 1 - q);
    g.fillStyle = 'rgba(0,0,0,0.3)';
    g.fillRect(x, y + 1 - q, 1, q);
    g.fillRect(x + 1 - q, y, q, 1 - q);
    for (let k = 0; k < 4; k++) {
      g.fillStyle = k % 2 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.16)';
      g.fillRect(x + q * (1 + Math.floor(tileHash(x, y, 70 + k) * 6)), y + q * (1 + Math.floor(tileHash(x, y, 80 + k) * 6)), q, q);
    }
  } else if (art === 'basalt') {
    /* dark stone, mottled, with thin cracks that glow from the heat below */
    for (let k = 0; k < 4; k++) {
      g.fillStyle = k % 2 ? 'rgba(255,240,230,0.025)' : 'rgba(0,0,0,0.14)';
      g.beginPath();
      g.ellipse(x + 0.15 + tileHash(x, y, 90 + k) * 0.7, y + 0.15 + tileHash(x, y, 94 + k) * 0.7, 0.08 + tileHash(x, y, 98 + k) * 0.12, 0.06 + tileHash(x, y, 102 + k) * 0.08, tileHash(x, y, 106 + k) * 3, 0, Math.PI * 2);
      g.fill();
    }
    const links = linksOf(m, x, y, 0.09, 120);
    if (links.length) {
      /* the crack's knee wanders inside the tile; where it crosses an edge is fixed by that edge, so neighbours meet */
      const kx = x + 0.3 + tileHash(x, y, 130) * 0.4, ky = y + 0.3 + tileHash(x, y, 131) * 0.4;
      const ends = links.map(([dx, dy]) => {
        const ex = dx > 0 ? x + 1 : dx < 0 ? x : 0, ey = dy > 0 ? y + 1 : dy < 0 ? y : 0;
        const ax = dx ? Math.min(x, x + dx) : x, ay = dy ? Math.min(y, y + dy) : y;
        const j = 0.3 + tileHash(ax, ay, 140 + (dx ? 0 : 1)) * 0.4;
        return dx ? [ex, y + j] : [x + j, ey];
      });
      const crack = () => {
        g.beginPath();
        for (const [ex, ey] of ends) {
          g.moveTo(kx, ky);
          g.lineTo((kx + ex) / 2 + (ey - ky) * 0.09, (ky + ey) / 2 - (ex - kx) * 0.09);
          g.lineTo(ex, ey);
        }
      };
      g.lineCap = 'round';
      g.lineJoin = 'round';
      for (const [w, col] of [[0.12, 'rgba(255,110,30,0.05)'], [0.045, 'rgba(255,130,40,0.14)'], [0.016, 'rgba(255,186,120,0.36)']] as const) {
        g.strokeStyle = col;
        g.lineWidth = w;
        crack();
        g.stroke();
      }
    }

  }
}

/* Turf runs its stripes and halfway line across the line between the flags: true when that line is vertical. */
const axisCache = new WeakMap<ParsedMap, boolean>();
function turfAxis(m: ParsedMap) {
  let v = axisCache.get(m);
  if (v === undefined) {
    const r = m.flags.find((f) => f.team === TEAM_RED), b = m.flags.find((f) => f.team === TEAM_BLUE);
    v = r && b ? Math.abs(r.cy - b.cy) > Math.abs(r.cx - b.cx) : m.h > m.w;
    axisCache.set(m, v);
  }
  return v;
}

/* ---------- football field (MapDef.floor 'field') ---------- */

const FIELD_GREEN = '#3c8a3a';
const fieldGrass = (m: ParsedMap) => m.def.floor === 'field' && packId !== 'contrast';
/* The field of play runs from goal line to goal line (the inner edges of the two end zones) and sideline to sideline
   (the end zones' own top and bottom). `back` is each end zone's back line, where the goalposts stand. */
interface Gridiron { x0: number; x1: number; y0: number; y1: number; back: [number, number] }
const fieldCache = new WeakMap<ParsedMap, Gridiron>();
function fieldOf(m: ParsedMap): Gridiron {
  let f = fieldCache.get(m);
  if (f) return f;
  const zones = m.features.filter((z) => z.type === 'endzone');
  const red = zones.filter((z) => z.team === TEAM_RED), blue = zones.filter((z) => z.team === TEAM_BLUE);
  const mean = (zs: typeof zones) => zs.reduce((s, z) => s + z.x, 0) / zs.length;
  if (!red.length || !blue.length) f = { x0: 1, x1: m.w - 1, y0: 1, y1: m.h - 1, back: [1, m.w - 1] };
  else {
    const [l, r] = mean(red) < mean(blue) ? [red, blue] : [blue, red];
    const xs = (zs: typeof zones) => zs.map((z) => z.x), ys = zones.map((z) => z.y);
    f = {
      x0: Math.max(...xs(l)) + 1, x1: Math.min(...xs(r)),
      y0: Math.min(...ys), y1: Math.max(...ys) + 1,
      back: [Math.min(...xs(l)), Math.max(...xs(r)) + 1],
    };
  }
  fieldCache.set(m, f);
  return f;
}

/* The field's paint, over the floor tiles and under the walls: mown stripes every 5 yards (on our grass only), a line
   every 5 yards (goal lines and the 50 bolder), sidelines, hash marks every yard and the yard numbers. Plain floor
   only, so end zones and team tiles keep their own look. */
function fieldDecor(g: CanvasRenderingContext2D, m: ParsedMap, X0: number, Y0: number, X1: number, Y1: number, fine: boolean, mow: boolean) {
  const f = fieldOf(m);
  const yd = (f.x1 - f.x0) / 100, H = f.y1 - f.y0, mid = (f.y0 + f.y1) / 2;
  if (yd <= 0 || H <= 0) return;
  g.save();
  g.beginPath();
  for (let y = Y0; y < Y1; y++) for (let x = X0; x < X1; x++) if (isPlainAt(m, x, y)) g.rect(x, y, 1, 1);
  g.clip();
  if (mow) {
    g.fillStyle = 'rgba(0,36,0,0.16)';
    for (let k = 1; k < 20; k += 2) g.fillRect(f.x0 + k * 5 * yd, f.y0, 5 * yd, H);
  }
  const paint = (a: number) => (COLORS.light && !mow ? `rgba(40,40,40,${a})` : `rgba(255,255,255,${a})`);
  for (let k = 0; k <= 20; k++) {
    const x = f.x0 + k * 5 * yd;
    const w = k === 0 || k === 20 ? 0.2 : k === 10 ? 0.14 : k % 2 === 0 ? 0.1 : 0.07;
    g.fillStyle = paint(k % 2 ? 0.5 : 0.75);
    g.fillRect(x - w / 2, f.y0, w, H);
  }
  /* sidelines along the walls */
  g.fillStyle = paint(0.7);
  g.fillRect(f.x0, f.y0, f.x1 - f.x0, 0.12);
  g.fillRect(f.x0, f.y1 - 0.12, f.x1 - f.x0, 0.12);
  if (fine) {
    /* a hash mark every yard: two rows inside, one along each sideline */
    g.fillStyle = paint(0.55);
    const rows = [f.y0 + 0.2, mid - H * 0.125 - 0.18, mid + H * 0.125 - 0.18, f.y1 - 0.56];
    for (let i = 1; i < 100; i++) {
      if (i % 5 === 0) continue;
      const x = f.x0 + i * yd;
      for (const y of rows) g.fillRect(x - 0.025, y, 0.05, 0.36);
    }
    /* yard numbers either side of every 10-yard line, facing the near sideline, with an arrow to the nearer goal */
    const size = Math.min(1.5, H * 0.07);
    g.font = `700 ${size}px "Inter Variable", system-ui, sans-serif`;
    g.textBaseline = 'middle';
    g.fillStyle = paint(0.6);
    for (let t = 1; t <= 9; t++) {
      const n = String((t <= 5 ? t : 10 - t) * 10);
      const x = f.x0 + t * 10 * yd;
      for (const top of [false, true]) {
        g.save();
        g.translate(x, top ? f.y0 + H * 0.17 : f.y1 - H * 0.17);
        if (top) g.rotate(Math.PI);
        const gap = size * 0.12;
        g.textAlign = 'right';
        g.fillText(n[0], -gap, 0);
        g.textAlign = 'left';
        g.fillText(n[1], gap, 0);
        if (t !== 5) {
          /* the arrow points at the nearer goal; upside down on the far side, so it flips with the numbers */
          const dir = (t < 5 ? -1 : 1) * (top ? -1 : 1);
          const ax = dir * (g.measureText(n[1]).width + gap + size * 0.28);
          g.beginPath();
          g.moveTo(ax + dir * size * 0.24, -size * 0.2);
          g.lineTo(ax, -size * 0.34);
          g.lineTo(ax, -size * 0.06);
          g.closePath();
          g.fill();
        }
        g.restore();
      }
    }
  }
  g.restore();
}

function fieldPosts(g: CanvasRenderingContext2D, m: ParsedMap) {
  const f = fieldOf(m);
  const mid = (f.y0 + f.y1) / 2, half = Math.max(1, (f.y1 - f.y0) * 0.085);
  const shape = (back: number, dir: number, dx: number, dy: number) => {
    g.beginPath();
    g.moveTo(back - dir * 0.45 + dx, mid + dy);
    g.lineTo(back + dir * 0.35 + dx, mid + dy);
    g.moveTo(back + dir * 0.35 + dx, mid - half + dy);
    g.lineTo(back + dir * 0.35 + dx, mid + half + dy);
    g.stroke();
  };
  g.save();
  g.lineCap = 'round';
  for (const [back, dir] of [[f.back[0], 1], [f.back[1], -1]] as const) {
    /* the shadow, then a dark rim, then the yellow */
    g.strokeStyle = 'rgba(0,0,0,0.3)';
    g.lineWidth = 0.2;
    shape(back, dir, 0.1, 0.16);
    g.fillStyle = '#4b4f55';
    g.beginPath();
    g.roundRect(back - dir * 0.45 - 0.22, mid - 0.22, 0.44, 0.44, 0.08);
    g.fill();
    g.strokeStyle = '#7a5d08';
    g.lineWidth = 0.22;
    shape(back, dir, 0, 0);
    g.strokeStyle = '#ffd23f';
    g.lineWidth = 0.13;
    shape(back, dir, 0, 0);
    for (const s of [-1, 1]) {
      g.fillStyle = '#7a5d08';
      g.beginPath();
      g.arc(back + dir * 0.35, mid + s * half, 0.16, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#ffe27a';
      g.beginPath();
      g.arc(back + dir * 0.35, mid + s * half, 0.11, 0, Math.PI * 2);
      g.fill();
    }
  }
  g.restore();
}

/* Art laid over the whole floor after the tiles: the pitch's white lines. */
function floorDecor(g: CanvasRenderingContext2D, m: ParsedMap, X0: number, Y0: number, X1: number, Y1: number) {
  if (STYLE.floor !== 'turf') return;
  /* painted on plain grass only, never over ice, mud or team tiles */
  g.save();
  g.beginPath();
  for (let y = Y0; y < Y1; y++) for (let x = X0; x < X1; x++) if (isPlainAt(m, x, y)) g.rect(x, y, 1, 1);
  g.clip();
  const r = m.flags.find((f) => f.team === TEAM_RED), b = m.flags.find((f) => f.team === TEAM_BLUE);
  const cx = r && b ? (r.cx + b.cx) / 2 : m.w / 2, cy = r && b ? (r.cy + b.cy) / 2 : m.h / 2;
  g.strokeStyle = 'rgba(255,255,255,0.5)';
  g.lineWidth = 0.08;
  g.beginPath();
  if (turfAxis(m)) { g.moveTo(0, cy); g.lineTo(m.w, cy); }
  else { g.moveTo(cx, 0); g.lineTo(cx, m.h); }
  g.moveTo(cx + 3, cy);
  g.arc(cx, cy, 3, 0, Math.PI * 2);
  /* a ring round each home flag */
  for (const f of [r, b]) if (f) { g.moveTo(f.cx + 2.2, f.cy); g.arc(f.cx, f.cy, 2.2, 0, Math.PI * 2); }
  g.stroke();
  g.fillStyle = 'rgba(255,255,255,0.5)';
  g.beginPath();
  g.arc(cx, cy, 0.14, 0, Math.PI * 2);
  g.fill();
  g.restore();
}

/* The pack's wall surface, drawn inside the walls' outline (the caller clips to it). */
function wallArt(g: CanvasRenderingContext2D, m: ParsedMap, X0: number, Y0: number, X1: number, Y1: number) {
  const art = STYLE.wall;
  if (art === 'frosting') {
    /* candy stripes running corner to corner across every wall */
    g.strokeStyle = 'rgba(255,255,255,0.4)';
    g.lineWidth = 0.26;
    g.beginPath();
    for (let k = X0 - Y1; k <= X1 - Y0; k += 1) { g.moveTo(X0, X0 - k); g.lineTo(X1, X1 - k); }
    g.stroke();
    return;
  }
  for (let y = Y0; y < Y1; y++) {
    for (let x = X0; x < X1; x++) {
      const c = m.grid[y][x];
      if (isVoidChar(c) || !(isSolidChar(c) || isDiagChar(c)) || c === '=') continue;
      const h = (k: number) => tileHash(x, y, k);
      if (art === 'concrete') {
        /* poured concrete: aggregate specks, an expansion joint every three tiles */
        for (let k = 0; k < 6; k++) {
          g.fillStyle = k % 2 ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.12)';
          g.fillRect(x + 0.08 + h(k) * 0.8, y + 0.08 + h(k + 6) * 0.8, 0.04 + h(k + 12) * 0.04, 0.04 + h(k + 18) * 0.03);
        }
        g.fillStyle = 'rgba(0,0,0,0.16)';
        if (x % 3 === 0) g.fillRect(x, y, 0.035, 1);
        if (y % 3 === 0) g.fillRect(x, y, 1, 0.035);
      } else if (art === 'carved') {
        /* sandstone blocks in a running bond, with wavy layers in the rock */
        const off = y & 1;
        g.fillStyle = 'rgba(60,32,14,0.3)';
        g.fillRect(x, y, 1, 0.05);
        if ((x + off) % 2 === 0) g.fillRect(x, y, 0.05, 1);
        g.fillStyle = 'rgba(255,230,190,0.18)';
        g.fillRect(x, y + 0.05, 1, 0.035);
        if ((x + off) % 2 === 0) g.fillRect(x + 0.05, y + 0.05, 0.035, 0.95);
        g.strokeStyle = 'rgba(70,36,14,0.16)';
        g.lineWidth = 0.03;
        g.beginPath();
        for (const ly of [0.32, 0.58, 0.82]) {
          for (let i = 0; i <= 4; i++) {
            const u = x + i / 4, yy = y + ly + Math.sin(u * 2.3 + y * 1.7 + ly * 9) * 0.04;
            if (i) g.lineTo(u, yy); else g.moveTo(u, yy);
          }
        }
        g.stroke();
      } else if (art === 'crystal') {
        /* each tile a cut crystal: four facets round an off-centre point, lit from the top left */
        const px = x + 0.3 + h(1) * 0.4, py = y + 0.3 + h(2) * 0.4;
        const corners: [number, number][] = [[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1]];
        const shade = ['rgba(255,255,255,0.3)', 'rgba(0,30,50,0.08)', 'rgba(0,30,50,0.2)', 'rgba(255,255,255,0.14)'];
        for (let i = 0; i < 4; i++) {
          const a = corners[i], b = corners[(i + 1) % 4];
          g.fillStyle = shade[i];
          g.beginPath();
          g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.lineTo(px, py);
          g.closePath();
          g.fill();
        }
        g.strokeStyle = 'rgba(255,255,255,0.4)';
        g.lineWidth = 0.02;
        g.beginPath();
        for (const [a, b] of corners) { g.moveTo(a, b); g.lineTo(px, py); }
        g.stroke();
        if (h(3) < 0.12) {
          g.fillStyle = 'rgba(255,255,255,0.85)';
          g.fillRect(px - 0.09, py - 0.012, 0.18, 0.024);
          g.fillRect(px - 0.012, py - 0.09, 0.024, 0.18);
        }
      } else if (art === 'chip') {
        /* chips: silver pins along every face you can touch, a dimple or a faint marking here and there */
        const open = (dx: number, dy: number) => isFloorAt(m, x + dx, y + dy);
        g.fillStyle = '#b9c1c9';
        for (const at of [0.2, 0.62]) {
          if (open(0, -1)) g.fillRect(x + at, y, 0.18, 0.1);
          if (open(0, 1)) g.fillRect(x + at, y + 0.9, 0.18, 0.1);
          if (open(-1, 0)) g.fillRect(x, y + at, 0.1, 0.18);
          if (open(1, 0)) g.fillRect(x + 0.9, y + at, 0.1, 0.18);
        }
        if (h(4) < 0.08) {
          g.fillStyle = 'rgba(255,255,255,0.1)';
          g.beginPath();
          g.arc(x + 0.5, y + 0.5, 0.09, 0, Math.PI * 2);
          g.fill();
        } else if (h(4) < 0.2) {
          g.fillStyle = 'rgba(255,255,255,0.08)';
          g.fillRect(x + 0.26, y + 0.4, 0.48, 0.05);
          g.fillRect(x + 0.26, y + 0.52, 0.3, 0.05);
        }
      } else if (art === 'brick') {
        /* pixel bricks, eight pixels to a tile, each row of bricks half a brick along */
        const q = 0.125;
        for (const r of [0, 4]) {
          g.fillStyle = COLORS.wallTop;
          g.fillRect(x, y + (r + 1) * q, 1, q);
          g.fillStyle = COLORS.wallShade;
          g.fillRect(x, y + (r + 3) * q, 1, q);
          g.fillStyle = COLORS.wallEdge;
          g.fillRect(x, y + r * q, 1, q);
          const shift = ((y * 2 + r / 4) & 1) * 2;
          for (const col of [shift, shift + 4]) g.fillRect(x + col * q, y + r * q, q, 4 * q);
        }
      } else if (art === 'iron') {
        /* riveted iron plates */
        g.strokeStyle = 'rgba(0,0,0,0.35)';
        g.lineWidth = 0.035;
        g.strokeRect(x + 0.03, y + 0.03, 0.94, 0.94);
        for (const [rx, ry] of [[0.17, 0.17], [0.83, 0.17], [0.17, 0.83], [0.83, 0.83]]) {
          g.fillStyle = 'rgba(0,0,0,0.4)';
          g.beginPath();
          g.arc(x + rx + 0.012, y + ry + 0.018, 0.05, 0, Math.PI * 2);
          g.fill();
          g.fillStyle = '#7d726c';
          g.beginPath();
          g.arc(x + rx, y + ry, 0.045, 0, Math.PI * 2);
          g.fill();
        }
        if (h(5) < 0.3) {
          g.fillStyle = 'rgba(255,255,255,0.03)';
          g.fillRect(x + 0.1, y + 0.1, 0.8, 0.35);
        }
      }
    }
  }
}

const lipCache = new WeakMap<ParsedMap, ReturnType<typeof rampLipTiles>>();
function lipsOf(m: ParsedMap) {
  let l = lipCache.get(m);
  if (!l) lipCache.set(m, (l = rampLipTiles(m)));
  return l;
}

export interface TileRegion { x0: number; y0: number; x1: number; y1: number }

/* each wall loop's bounding box [minX, minY, maxX, maxY], so a piece only strokes the loops that touch it */
const loopBoxCache = new WeakMap<ParsedMap, [number, number, number, number][]>();
function loopBoxes(m: ParsedMap) {
  let b = loopBoxCache.get(m);
  if (!b) {
    b = m.loops.map((l) => {
      let a = Infinity, c = Infinity, e = -Infinity, f = -Infinity;
      for (const p of l) { a = Math.min(a, p.x); c = Math.min(c, p.y); e = Math.max(e, p.x); f = Math.max(f, p.y); }
      return [a, c, e, f] as [number, number, number, number];
    });
    loopBoxCache.set(m, b);
  }
  return b;
}

/* ---------- pieces ---------- */

/* How much bigger a ball looks at height z. */
const airScale = (z: number) => (z > 0 ? (SHELL_DRAW ? 1 + Math.min(z, 11) * 0.06 : 1 + Math.min(z, 2.5) * 0.26) : 1);
/* this frame's map is an arena with a ceiling (shared/shell.ts): heights go to 11 tiles */
let SHELL_DRAW = false;

/* A ramp: shaded from its low edge to its bright lip, with chevrons pointing the way up. */
function drawRamp(g: CanvasRenderingContext2D, x: number, y: number, d: readonly [number, number]) {
  if (d[0] && d[1]) return drawDiagRamp(g, x, y, d);
  g.save();
  /* a diagonal ramp is the same art turned 45°, kept to its tile */
  g.beginPath();
  g.rect(x, y, 1, 1);
  g.clip();
  g.translate(x + 0.5, y + 0.5);
  g.rotate(Math.atan2(d[1], d[0]));
  const grad = g.createLinearGradient(-0.5, 0, 0.5, 0);
  grad.addColorStop(0, 'rgba(0,0,0,0.22)');
  grad.addColorStop(1, 'rgba(255,255,255,0.16)');
  g.fillStyle = grad;
  g.fillRect(-0.5, -0.5, 1, 1);
  /* side rails */
  g.fillStyle = 'rgba(0,0,0,0.18)';
  g.fillRect(-0.5, -0.5, 1, 0.07);
  g.fillRect(-0.5, 0.43, 1, 0.07);
  /* the crest you launch from */
  g.fillStyle = 'rgba(255,255,255,0.3)';
  g.fillRect(0.42, -0.5, 0.06, 1);
  g.globalAlpha = 0.85;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  for (const [col, w] of [[COLORS.halo, COLORS.light ? 0.14 : 0.11], [COLORS.yellow, 0.08]] as const) {
    g.strokeStyle = col;
    g.lineWidth = w;
    for (const ox of [-0.22, 0.08]) {
      g.beginPath();
      g.moveTo(ox - 0.1, -0.2);
      g.lineTo(ox + 0.1, 0);
      g.lineTo(ox - 0.1, 0.2);
      g.stroke();
    }
  }
  g.restore();
}

/* Stairs (multi-layer maps): steps rising toward the arrow, each lighter than the one before, a lit edge on each
   step's top and a chevron pointing up them. Drawn over the floor, so a texture pack's floor shows round them. */
/* stairs up: steps rising its way, a cyan chevron; stairs down (down): steps falling its way, an amber chevron */
function drawStairs(g: CanvasRenderingContext2D, x: number, y: number, d: readonly [number, number], down = false) {
  g.save();
  g.beginPath();
  g.rect(x, y, 1, 1);
  g.clip();
  g.translate(x + 0.5, y + 0.5);
  g.rotate(Math.atan2(d[1], d[0]));
  const N = 4, w = 1 / N;
  for (let i = 0; i < N; i++) {
    const x0 = -0.5 + i * w;
    const k = down ? N - 1 - i : i;
    g.fillStyle = `rgba(${k < 2 ? '0,0,0' : '255,255,255'},${[0.34, 0.16, 0.05, 0.17][k]})`;
    g.fillRect(x0, -0.44, w, 0.88);
    /* the riser: shade under each step's front */
    g.fillStyle = 'rgba(0,0,0,0.42)';
    g.fillRect(down ? x0 + w - 0.05 : x0, -0.44, 0.05, 0.88);
    /* the tread's lit nose */
    g.fillStyle = 'rgba(255,255,255,0.3)';
    g.fillRect(down ? x0 : x0 + w - 0.035, -0.44, 0.035, 0.88);
  }
  /* side walls of the stair */
  g.fillStyle = 'rgba(0,0,0,0.3)';
  g.fillRect(-0.5, -0.5, 1, 0.06);
  g.fillRect(-0.5, 0.44, 1, 0.06);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  for (const [col, lw] of [[COLORS.halo, COLORS.light ? 0.13 : 0.1], [down ? '#ffc46b' : '#9fe3ff', 0.065]] as const) {
    g.strokeStyle = col;
    g.lineWidth = lw;
    g.beginPath();
    g.moveTo(-0.08, -0.2);
    g.lineTo(0.14, 0);
    g.lineTo(-0.08, 0.2);
    g.stroke();
  }
  g.restore();
}

/* A diagonal ramp: shaded low to high along its diagonal, a lit crest across the far corner, chevrons up the slope. */
function drawDiagRamp(g: CanvasRenderingContext2D, x: number, y: number, d: readonly [number, number]) {
  const cx = x + 0.5, cy = y + 0.5;
  g.save();
  g.beginPath();
  g.rect(x, y, 1, 1);
  g.clip();
  const grad = g.createLinearGradient(cx - d[0] * 0.7, cy - d[1] * 0.7, cx + d[0] * 0.7, cy + d[1] * 0.7);
  grad.addColorStop(0, 'rgba(0,0,0,0.22)');
  grad.addColorStop(1, 'rgba(255,255,255,0.16)');
  g.fillStyle = grad;
  g.fillRect(x, y, 1, 1);
  /* the crest: the line half a tile out from the middle, across the far corner */
  const sx = Math.sign(d[0]), sy = Math.sign(d[1]), k = Math.SQRT2 * 0.5 - 0.5;
  g.strokeStyle = 'rgba(255,255,255,0.35)';
  g.lineWidth = 0.06;
  g.beginPath();
  g.moveTo(cx + sx * 0.5, cy + sy * k);
  g.lineTo(cx + sx * k, cy + sy * 0.5);
  g.stroke();
  g.translate(cx, cy);
  g.rotate(Math.atan2(d[1], d[0]));
  g.globalAlpha = 0.85;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  for (const [col, w] of [[COLORS.halo, COLORS.light ? 0.14 : 0.11], [COLORS.yellow, 0.08]] as const) {
    g.strokeStyle = col;
    g.lineWidth = w;
    for (const ox of [-0.26, 0.04]) {
      g.beginPath();
      g.moveTo(ox - 0.09, -0.17);
      g.lineTo(ox + 0.09, 0);
      g.lineTo(ox - 0.09, 0.17);
      g.stroke();
    }
  }
  g.restore();
}

/* Drawn from the same outline the game uses to pop you, so touching what you see is exactly what pops. */
function drawSpike(g: CanvasRenderingContext2D, x: number, y: number) {
  if (TPG) return tpSpike(g, TPG, x, y);
  g.fillStyle = COLORS.spike;
  g.beginPath();
  for (const [px, py] of SPIKE_OUTLINE) g.lineTo(x + px, y + py);
  g.closePath();
  g.fill();
  g.fillStyle = COLORS.spikeDark;
  g.beginPath();
  g.arc(x, y, 0.16, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#ff5d73';
  g.beginPath();
  g.arc(x, y, 0.06, 0, Math.PI * 2);
  g.fill();
}

/* left, still: the seconds until a used one is back, and Fewer effects, for a texture pack that blinks instead of its
   refill ring (tpPack.ts blinkLit). (Exported for pack-draw-e2e's used boost check.) */
function drawBoost(g: CanvasRenderingContext2D, x: number, y: number, team: number, on: boolean, progress: number, t: number, left = Infinity, still = false) {
  /* (a texture pack draws red's and blue's own pads; green's and gold's get their color as a ring) */
  if (TPG) return tpBoost(g, TPG, x, y, team, on, progress, t, team === 3 || team === 4 ? teamColor(team) : undefined, left, still);
  const color = team ? teamColor(team) : COLORS.boost;
  g.save();
  g.translate(x, y);
  boostBase(g, color, on);
  /* four chevrons, pulsing outward: a boost pushes the way you are going */
  const pulse = on ? (t * 1.4) % 1 : 0;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  for (const [col, w] of boostInks(color, !on)) {
    g.strokeStyle = col;
    g.lineWidth = w;
    for (let i = 0; i < 4; i++) {
      g.save();
      g.rotate((i * Math.PI) / 2);
      const r = 0.12 + pulse * 0.1;
      g.globalAlpha = on ? 1 - pulse * 0.6 : COLORS.usedTrack ? 1 : 0.35;
      boostChevron(g, r);
      g.restore();
    }
  }
  g.globalAlpha = 1;
  if (!on && progress > 0) progressArc(g, 0.38, progress, color);
  g.restore();
}
/* drawBoost's parts (FEATURE_SPRITES_MORE: the pad and its rings are a picture, each chevron a picture moved and faded
   along its pulse). Each takes the context at the pad's middle. */
/* (each stroke goes over a darker, wider one, like name labels, so a boost reads on any floor) */
const boostInks = (color: string, used = false) => { const halo = COLORS.light ? 0.06 : 0.035; return used && COLORS.usedTrack ? ([[COLORS.usedTrack, 0.075]] as const) : ([[COLORS.halo, 0.075 + halo], [color, 0.075]] as const); };
function boostBase(g: CanvasRenderingContext2D, color: string, on: boolean) {
  const halo = COLORS.light ? 0.06 : 0.035, used = !on && COLORS.usedTrack ? COLORS.usedTrack : '';
  g.globalAlpha = on || used ? 1 : 0.35;
  g.fillStyle = used ? COLORS.usedBase ?? '' : withAlpha(color, on ? (COLORS.light ? 0.22 : 0.16) : 0.06);
  g.beginPath();
  g.arc(0, 0, 0.42, 0, Math.PI * 2);
  g.fill();
  for (const [col, w] of used ? ([[used, 0.06 + halo]] as const) : ([[COLORS.halo, 0.06 + halo], [color, 0.06]] as const)) {
    g.strokeStyle = col;
    g.lineWidth = w;
    g.beginPath();
    g.arc(0, 0, 0.38, 0, Math.PI * 2);
    g.stroke();
  }
}
function boostChevron(g: CanvasRenderingContext2D, r: number) {
  g.beginPath();
  g.moveTo(-0.09, -r); g.lineTo(0, -r - 0.09); g.lineTo(0.09, -r);
  g.stroke();
}

/* (exported for scripts/tp-pieces-e2e.mjs) */
function drawBomb(g: CanvasRenderingContext2D, x: number, y: number, on: boolean, progress: number, t: number, left = Infinity, still = false) {
  if (TPG) return tpBomb(g, TPG, x, y, on, progress, left, still);
  g.save();
  g.translate(x, y);
  if (on) {
    bombBody(g);
    bombGlow(g, t);
    bombFuse(g);
  } else {
    /* recharging: a dim bomb (body and fuse, so it reads as a bomb, not a powerup) filling with orange from the bottom */
    const ink = COLORS.light ? 'rgba(200,70,40,' : 'rgba(255,122,89,';
    g.fillStyle = COLORS.usedBase ?? (COLORS.light ? 'rgba(27,32,48,0.12)' : 'rgba(27,32,48,0.55)');
    g.beginPath();
    g.arc(0, 0.04, 0.34, 0, Math.PI * 2);
    g.fill();
    if (progress > 0) {
      g.save();
      g.beginPath();
      g.arc(0, 0.04, 0.34, 0, Math.PI * 2);
      g.clip();
      g.fillStyle = COLORS.usedBase ? COLORS.halo : `${ink}0.32)`;
      const top = 0.38 - 0.68 * progress;
      g.fillRect(-0.36, top, 0.72, 0.4 - top);
      g.restore();
    }
    g.strokeStyle = `${ink}0.5)`;
    g.lineWidth = 0.045;
    g.beginPath();
    g.arc(0, 0.04, 0.34, 0, Math.PI * 2);
    g.stroke();
    g.strokeStyle = COLORS.light ? 'rgba(160,120,20,0.45)' : 'rgba(255,209,102,0.4)';
    g.beginPath();
    g.moveTo(0.18, -0.24);
    g.quadraticCurveTo(0.3, -0.42, 0.42, -0.36);
    g.stroke();
    if (progress > 0) progressArc(g, 0.44, progress, '#ff7a59');
  }
  g.restore();
}

/* drawBomb's parts when it's up (FEATURE_SPRITES_MORE: the body and the fuse are a picture, the glow drawn live over it;
   the two never overlap). Each takes the context at the bomb's middle. */
function bombBody(g: CanvasRenderingContext2D) {
  g.fillStyle = '#1b2030';
  g.strokeStyle = '#ff7a59';
  g.lineWidth = 0.05;
  g.beginPath();
  g.arc(0, 0.04, 0.34, 0, Math.PI * 2);
  g.fill();
  g.stroke();
}
function bombGlow(g: CanvasRenderingContext2D, t: number) {
  const glow = 0.5 + 0.5 * Math.sin(t * 6);
  g.fillStyle = `rgba(255,90,70,${0.45 + glow * 0.5})`;
  g.beginPath();
  g.arc(0, 0.04, 0.12, 0, Math.PI * 2);
  g.fill();
}
function bombFuse(g: CanvasRenderingContext2D) {
  g.strokeStyle = '#ffd166';
  g.lineWidth = 0.05;
  g.beginPath();
  g.moveTo(0.18, -0.24);
  g.quadraticCurveTo(0.3, -0.42, 0.42, -0.36);
  g.stroke();
}

const PU_COLORS = () => [COLORS.grip, COLORS.blast, COLORS.hunter];
export function puColor(kind: number) {
  /* (an unknown code, a newer server's kind: white, shared/puInfo.ts) */
  const k = puKindAt(kind);
  return (kind >= 1 && kind <= 3 ? PU_COLORS()[kind - 1] : k && EXTRA_PU_COLOR[k]) ?? '#ffffff';
}

/* Pick on respawn: a checkpoint's number key in a bright tag above it, bobbing */
/* a routed portal's exit, in a 1-tile picture: `rt|<teams>` rings in those teams' colours, `rn|<n>` the exit's number in a
   badge at its top right (`rn|<n>|on`: your ball's next exit there, the badge lit and a ring round the exit) */
function drawRouteHint(g: CanvasRenderingContext2D, key: string) {
  const [kind, v, on] = key.split('|');
  g.save();
  if (kind === 'rn') {
    if (on === 'on') {
      g.beginPath();
      g.arc(0.5, 0.5, 0.52, 0, Math.PI * 2);
      g.strokeStyle = '#fff';
      g.lineWidth = 0.07;
      g.stroke();
    }
    g.fillStyle = on === 'on' ? COLORS.portal : 'rgba(10,14,24,0.85)';
    g.strokeStyle = on === 'on' ? '#fff' : COLORS.portal;
    g.lineWidth = 0.05;
    g.beginPath();
    g.arc(0.86, 0.14, 0.2, 0, Math.PI * 2);
    g.fill();
    g.stroke();
    g.fillStyle = '#fff';
    g.font = '800 0.28px system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(v, 0.86, 0.155);
  } else {
    const inks = v.split('').map((t) => teamColor(Number(t)));
    for (let j = 0; j < inks.length; j++) {
      g.beginPath();
      g.arc(0.5, 0.5, 0.5 + j * 0.08, 0, Math.PI * 2);
      g.strokeStyle = 'rgba(10,14,24,0.7)';
      g.lineWidth = 0.1;
      g.stroke();
      g.strokeStyle = inks[j];
      g.lineWidth = 0.06;
      g.stroke();
    }
  }
  g.restore();
}

function drawCpNumber(g: CanvasRenderingContext2D, x: number, y: number, n: number, t: number) {
  const yy = y + Math.sin(t * 4) * 0.05;
  g.save();
  g.fillStyle = 'rgba(10,14,24,0.85)';
  g.strokeStyle = '#ffd166';
  g.lineWidth = 0.05;
  g.beginPath();
  g.arc(x, yy, 0.3, 0, Math.PI * 2);
  g.fill();
  g.stroke();
  g.fillStyle = '#ffd166';
  g.font = '800 0.36px system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(String(n), x, yy + 0.02);
  g.restore();
}

/* a spawn point you can pick: a ring in your team's color round the spot and its number; the one picked is gold and full */
function drawSpawnPick(g: CanvasRenderingContext2D, x: number, y: number, n: number, on: boolean, color: string, t: number) {
  g.save();
  g.lineWidth = on ? 0.09 : 0.06;
  g.strokeStyle = on ? '#ffd166' : color;
  g.globalAlpha = on ? 1 : 0.85;
  if (!on) g.setLineDash([0.16, 0.1]);
  g.lineDashOffset = -t * 0.3;
  g.beginPath();
  g.arc(x, y, 0.62, 0, Math.PI * 2);
  g.stroke();
  g.restore();
  drawCpNumber(g, x, y, n, on ? 0 : t);
  if (on) {
    g.save();
    g.fillStyle = 'rgba(255,209,102,0.18)';
    g.beginPath();
    g.arc(x, y, 0.62, 0, Math.PI * 2);
    g.fill();
    g.restore();
  }
}

function puIcon(g: CanvasRenderingContext2D, kind: number) {
  if (kind > 3 || kind < 1) return drawExtraIcon(g, kind, puColor(kind));
  g.save();
  g.scale(0.6, 0.6);
  drawPowerup(g, 0, 0, kind, 0, 0);
  g.restore();
}

export function drawPowerup(g: CanvasRenderingContext2D, x: number, y: number, kind: number, progress: number, t: number, left = Infinity, still = false, next = 0) {
  if (TPG && kind <= 3) return tpPowerup(g, TPG, x, y, kind, progress, left, still, next);
  g.save();
  g.translate(x, y);
  if (kind === PU_HIDDEN) {
    /* Mystery powerups: every orb that's up looks the same until someone grabs it (powerArt.ts) */
    drawMysteryOrb(g, t);
    g.restore();
    return;
  }
  if (kind > 0) {
    const color = puColor(kind);
    /* an orb: a glassy sphere in the powerup's color, its icon floating inside */
    g.fillStyle = 'rgba(0,0,0,0.28)';
    g.beginPath();
    g.ellipse(0.03, 0.1, 0.3, 0.26, 0, 0, Math.PI * 2);
    g.fill();
    const R0 = 0.34;
    const orb = g.createRadialGradient(-R0 * 0.35, -R0 * 0.4, R0 * 0.08, 0, 0, R0);
    orb.addColorStop(0, lighten(color, 0.55));
    orb.addColorStop(0.55, color);
    orb.addColorStop(1, withAlpha(color, 0.55));
    g.fillStyle = orb;
    g.beginPath();
    g.arc(0, 0, R0, 0, Math.PI * 2);
    g.fill();
    /* dark glass core, so the icon reads */
    const core = g.createRadialGradient(0, 0.02, 0, 0, 0.02, R0 * 0.82);
    core.addColorStop(0, 'rgba(10,14,24,0.88)');
    core.addColorStop(1, 'rgba(10,14,24,0.45)');
    g.fillStyle = core;
    g.beginPath();
    g.arc(0, 0.02, R0 * 0.8, 0, Math.PI * 2);
    g.fill();
    /* rim and shine */
    g.strokeStyle = withAlpha(lighten(color, 0.3), 0.9);
    g.lineWidth = 0.03;
    g.beginPath();
    g.arc(0, 0, R0 - 0.015, 0, Math.PI * 2);
    g.stroke();
    g.fillStyle = 'rgba(255,255,255,0.5)';
    g.beginPath();
    g.ellipse(-R0 * 0.38, -R0 * 0.5, R0 * 0.28, R0 * 0.14, -0.6, 0, Math.PI * 2);
    g.fill();
    g.save();
    g.scale(0.85, 0.85);
    g.strokeStyle = color;
    g.fillStyle = color;
    g.lineWidth = 0.07;
    g.lineCap = 'round';
    g.lineJoin = 'round';
    if (kind > 3) drawExtraIcon(g, kind, color);
    else if (kind === 1) {
      /* Juke Juice: a drop of juice with a bolt in it */
      g.lineWidth = 0.05;
      g.beginPath();
      g.moveTo(0, -0.21);
      g.bezierCurveTo(0.05, -0.12, 0.16, -0.02, 0.16, 0.06);
      g.arc(0, 0.06, 0.16, 0, Math.PI);
      g.bezierCurveTo(-0.16, -0.02, -0.05, -0.12, 0, -0.21);
      g.closePath();
      g.fillStyle = withAlpha(color, 0.28);
      g.fill();
      g.stroke();
      g.fillStyle = color;
      g.beginPath();
      g.moveTo(0.03, -0.1); g.lineTo(-0.07, 0.05); g.lineTo(-0.005, 0.05); g.lineTo(-0.035, 0.17); g.lineTo(0.07, 0.01); g.lineTo(0.005, 0.01);
      g.closePath();
      g.fill();
    } else if (kind === 2) {
      /* blast: burst */
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        g.beginPath(); g.moveTo(Math.cos(a) * 0.06, Math.sin(a) * 0.06); g.lineTo(Math.cos(a) * 0.17, Math.sin(a) * 0.17); g.stroke();
      }
    } else {
      /* hunter: crosshair */
      g.beginPath(); g.arc(0, 0, 0.12, 0, Math.PI * 2); g.stroke();
      g.beginPath(); g.moveTo(0, -0.2); g.lineTo(0, -0.06); g.moveTo(0, 0.2); g.lineTo(0, 0.06); g.moveTo(-0.2, 0); g.lineTo(-0.06, 0); g.moveTo(0.2, 0); g.lineTo(0.06, 0); g.stroke();
    }
    g.restore();
  } else {
    g.strokeStyle = COLORS.usedTrack ?? (COLORS.light ? 'rgba(40,30,20,0.28)' : 'rgba(255,255,255,0.12)');
    g.setLineDash([0.06, 0.08]);
    g.lineWidth = 0.035;
    g.beginPath();
    g.arc(0, 0, 0.3, 0, Math.PI * 2);
    g.stroke();
    g.setLineDash([]);
    if (progress > 0) progressArc(g, 0.3, progress, COLORS.light ? 'rgba(40,30,20,0.5)' : 'rgba(255,255,255,0.35)');
  }
  g.restore();
}

/* (shared/clientPerfLive.ts FEATURE_SPRITES) a map piece's picture for one state, at one scale: painted once by the same
   function that draws it live, round a tile with a little room, kept by key; animated pieces in SPRITE_PHASES phases of
   their own cycle (phaseOf / phaseT). Drawn with one drawImage at the tile (spriteAt). */
const SPRITE_PAD = 0.125, SPRITE_SPAN = 1 + 2 * SPRITE_PAD;
const featSprites = new Map<string, HTMLCanvasElement>();
/* (clientPerfLive.ts DRAW_BACKEND) a kept picture: the backend's (drawBackend.ts), or with the switch off the canvas
   the renderer's own caches keep, as before */
type Pic = HTMLCanvasElement | Sprite;
type PartPic = Part | Sprite;
/* (SPRITE_STORE) the frame's scale and the scale its pictures are painted at (Renderer.rasterScale): the same while the
   scale stands still */
let FS = 0, RS = 0;
const rasterOf = (S: number) => (SPRITE_STORE && S === FS ? RS : S);
const featGet = (key: string): Pic | undefined => (DRAW_BACKEND ? BE.find(SP_FEAT, key, RS) : featSprites.get(key));
/* (clientPerfLive.ts GC_DRAW) a ball's speed for drawBall (its carried flag's wind, read at once, never kept: drawFlag
   copies it), one object set again for each ball */
const VEL = { x: 0, y: 0 };
const velOf = (b: { vx: number; vy: number }) => {
  VEL.x = b.vx;
  VEL.y = b.vy;
  return VEL;
};
/* (GC_DRAW) the balls lowest first when any is in the air (the same stable sort with the same comparison as
   [...balls].sort), into a kept list; the list as it is when none is */
const byZ = (a: BallView, b: BallView) => a.z - b.z;
function byHeight(balls: BallView[], out: BallView[]): BallView[] {
  let up = false;
  for (let i = 0; i < balls.length; i++) if (balls[i].z > 0) { up = true; break; }
  if (!up) return balls;
  out.length = 0;
  for (let i = 0; i < balls.length; i++) out.push(balls[i]);
  return out.sort(byZ);
}
/* (clientPerfLive.ts GC_FEATS) a piece with no state is up; one shared, never changed */
const FEAT_UP: { readonly s: number; readonly u: number } = Object.freeze({ s: 1, u: 0 });
const pq32 = (k: number) => Math.round(k * 32) / 32;
/* (GC_FEATS) each piece's last sprite key, by feature index, kept while what it is made from (the piece itself, the
   case, three numbers and the scale-and-theme text, compared by identity) stays the same: the same text the template
   made, without a new one a piece a frame. The numbers sit in double arrays, so keeping them makes nothing. */
class KeyMemo {
  private key: (string | undefined)[] = [];
  private obj: unknown[] = [];
  private tag: number[] = [];
  private a: number[] = [];
  private b: number[] = [];
  private c: number[] = [];
  private sk: string[] = [];
  get(f: { i: number }, tag: number, a: number, b: number, c: number, sk: string): string | undefined {
    const i = f.i;
    return this.obj[i] === f && this.tag[i] === tag && this.a[i] === a && this.b[i] === b && this.c[i] === c && this.sk[i] === sk ? this.key[i] : undefined;
  }
  set(f: { i: number }, tag: number, a: number, b: number, c: number, sk: string, key: string): string {
    const i = f.i;
    /* (filled in order so the arrays stay packed) */
    while (this.key.length <= i) {
      this.key.push(undefined);
      this.obj.push(null);
      this.tag.push(-1);
      this.a.push(0.5);
      this.b.push(0.5);
      this.c.push(0.5);
      this.sk.push('');
    }
    this.obj[i] = f;
    this.tag[i] = tag;
    this.a[i] = a;
    this.b[i] = b;
    this.c[i] = c;
    this.sk[i] = sk;
    this.key[i] = key;
    return key;
  }
  clear() {
    this.key.length = this.obj.length = this.tag.length = this.a.length = this.b.length = this.c.length = this.sk.length = 0;
  }
}
/* (clientPerfLive.ts PAINT_BUDGET) ms spent this frame painting pictures; past PAINT_BUDGET_MS a missing one is drawn
   live this frame (featSprite answers LIVE_PIC, spriteAt runs LIVE_PAINT in place) and painted on a later frame */
const PAINT_BUDGET_MS = 3;
const NO_DASH: number[] = [];
let PAINT_MS = 0;
let LIVE_PAINT: ((g: CanvasRenderingContext2D) => void) | null = null;
const LIVE_PIC = { live: true } as unknown as Pic;
function featSprite(key: string, S: number, paint: (g: CanvasRenderingContext2D) => void): Pic {
  if (DRAW_BACKEND) {
    /* (SPRITE_STORE: painted at the settled scale; one kept at another scale is drawn scaled, spriteAt's box) */
    const rs = rasterOf(S), s = BE.find(SP_FEAT, key, rs);
    if (s) return s;
    if (PAINT_BUDGET && PAINT_MS > PAINT_BUDGET_MS) {
      LIVE_PAINT = paint;
      return LIVE_PIC;
    }
    const px = Math.max(1, Math.ceil(rs * SPRITE_SPAN)), t0 = PAINT_BUDGET ? performance.now() : 0;
    const made = BE.define(SP_FEAT, key, px, px, rs, (g) => {
      g.scale(px / SPRITE_SPAN, px / SPRITE_SPAN);
      g.translate(SPRITE_PAD, SPRITE_PAD);
      paint(g);
    });
    if (PAINT_BUDGET) PAINT_MS += performance.now() - t0;
    return made;
  }
  let c = featSprites.get(key);
  if (c) return c;
  if (PAINT_BUDGET && PAINT_MS > PAINT_BUDGET_MS) {
    LIVE_PAINT = paint;
    return LIVE_PIC;
  }
  const t0 = PAINT_BUDGET ? performance.now() : 0;
  const px = Math.max(1, Math.ceil(S * SPRITE_SPAN));
  c = document.createElement('canvas');
  c.width = c.height = px;
  const g = c.getContext('2d')!;
  g.scale(px / SPRITE_SPAN, px / SPRITE_SPAN);
  g.translate(SPRITE_PAD, SPRITE_PAD);
  paint(g);
  featSprites.set(key, c);
  if (featSprites.size > 800) featSprites.delete(featSprites.keys().next().value!);
  if (PAINT_BUDGET) PAINT_MS += performance.now() - t0;
  return c;
}
/* (FLAG_SPRITES) a standing flag's cloth: its wave runs at t * 2 + x * 1.3 radians (drawFlag, no wind), so a flag at x
   is in phase floor((that / 2π mod 1) n); the picture of phase p is painted at x 0.5 at the time that puts it there */
const flagPhase = (t: number, x: number, n: number) => Math.floor(((((t * 2 + x * 1.3) / (Math.PI * 2)) % 1 + 1) % 1) * n);
const flagPhaseT = (p: number, n: number) => ((p / n) * Math.PI * 2 - 0.5 * 1.3) / 2;
/* n phases of a cycle (32 at full quality, 16 at the trim step and below) */
const phaseOf = (t: number, period: number, n: number) => Math.floor(((((t / period) % 1) + 1) % 1) * n);
const phaseT = (ph: number, period: number, n: number) => (ph / n) * period;
const spriteAt = (ctx: CanvasRenderingContext2D, c: Pic, x: number, y: number) => {
  if (c === LIVE_PIC) {
    /* (PAINT_BUDGET) over this frame's painting time: the art drawn in place, from the state a picture starts with */
    ctx.save();
    ctx.translate(x, y);
    ctx.lineWidth = 1;
    ctx.lineCap = 'butt';
    ctx.lineJoin = 'miter';
    ctx.miterLimit = 10;
    ctx.setLineDash(NO_DASH);
    ctx.shadowBlur = 0;
    ctx.shadowColor = 'transparent';
    ctx.textAlign = 'start';
    ctx.textBaseline = 'alphabetic';
    LIVE_PAINT!(ctx);
    ctx.restore();
    LIVE_PAINT = null;
    return;
  }
  if (DRAW_BACKEND) BE.spriteBox(ctx, c as Sprite, x - SPRITE_PAD, y - SPRITE_PAD, SPRITE_SPAN, SPRITE_SPAN);
  else ctx.drawImage(c as HTMLCanvasElement, x - SPRITE_PAD, y - SPRITE_PAD, SPRITE_SPAN, SPRITE_SPAN);
};
/* the key's scale and theme part */
/* (clientPerfLive.ts ALLOC_FRAME: the last answer kept, as S and the theme rarely change, instead of a new text a
   feature a frame) */
/* (the pack and color vision preset are in it too: gates and pads bake the team colors in) */
let skS = NaN, skLight = false, skPack = '', skText = '';
const spriteSk = (S: number) => {
  /* (SPRITE_STORE: no scale in the key; the store keeps each scale under it) */
  if (SPRITE_STORE) {
    if (COLORS.light !== skLight || packKey !== skPack || !skText) {
      skLight = COLORS.light;
      skPack = packKey;
      skText = `${skLight ? 'L' : 'D'}|${packKey}`;
    }
    return skText;
  }
  if (!ALLOC_FRAME) return `${Math.round(S * 4)}|${COLORS.light ? 'L' : 'D'}|${packKey}`;
  if (S !== skS || COLORS.light !== skLight || packKey !== skPack) {
    skS = S;
    skLight = COLORS.light;
    skPack = packKey;
    skText = `${Math.round(S * 4)}|${skLight ? 'L' : 'D'}|${packKey}`;
  }
  return skText;
};
/* (FEATURE_SPRITES_MORE) a still part of a piece: a picture of the box (ox, oy, w, h) round the piece's middle (or a
   tile's corner), at exactly S device pixels a tile, so putting it down only shifts it by a fraction of a pixel, never
   scales it. Drawn with partAt. */
/* (an ImageBitmap where the browser has OffscreenCanvas: drawing one costs less than drawing a canvas, which the browser
   snapshots on each use) */
type Part = HTMLCanvasElement | ImageBitmap;
const partSprites = new Map<string, Part>();
function partSprite(key: string, S: number, ox: number, oy: number, w: number, h: number, paint: (g: CanvasRenderingContext2D) => void): PartPic {
  if (DRAW_BACKEND) {
    const rs = rasterOf(S), s = BE.find(SP_PART, key, rs);
    if (s) return s;
    return BE.define(SP_PART, key, Math.max(1, Math.ceil(w * rs)), Math.max(1, Math.ceil(h * rs)), rs, (g) => {
      g.scale(rs, rs);
      g.translate(-ox, -oy);
      paint(g);
    }, true);
  }
  let c = partSprites.get(key);
  if (c) return c;
  const pw = Math.max(1, Math.ceil(w * S)), ph = Math.max(1, Math.ceil(h * S));
  const off = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(pw, ph) : null;
  const el = off ? null : Object.assign(document.createElement('canvas'), { width: pw, height: ph });
  const g = (off ? off.getContext('2d') : el!.getContext('2d')) as CanvasRenderingContext2D;
  g.scale(S, S);
  g.translate(-ox, -oy);
  paint(g);
  c = off ? off.transferToImageBitmap() : el!;
  partSprites.set(key, c);
  if (partSprites.size > 800) {
    const k = partSprites.keys().next().value!, old = partSprites.get(k);
    partSprites.delete(k);
    if (old && 'close' in old) old.close();
  }
  return c;
}
const partAt = (ctx: CanvasRenderingContext2D, c: PartPic, S: number, x: number, y: number, ox: number, oy: number) => {
  /* (SPRITE_STORE: its size in tiles is its pixels over the scale it was painted at, which is S when the scale stands still) */
  if (DRAW_BACKEND) BE.spriteBox(ctx, c as Sprite, x + ox, y + oy, (c as Sprite).w / (SPRITE_STORE ? (c as Sprite).px : S), (c as Sprite).h / (SPRITE_STORE ? (c as Sprite).px : S));
  else ctx.drawImage(c as Part, x + ox, y + oy, (c as Part).width / S, (c as Part).height / S);
};
function drawGate(g: CanvasRenderingContext2D, x: number, y: number, s: number, t: number, diag?: string) {
  if (diag) {
    /* a gate corner: the same gate, cut to its triangle, its slope edged */
    const poly = tileOutline(diag, x, y)!;
    g.save();
    g.beginPath();
    g.moveTo(poly[0][0], poly[0][1]);
    for (const q of poly.slice(1)) g.lineTo(q[0], q[1]);
    g.closePath();
    g.clip();
    drawGate(g, x, y, s, t);
    g.restore();
    const color = s === 1 ? COLORS.gate : s === 2 ? COLORS.red : s === 3 ? COLORS.blue : COLORS.light ? 'rgba(40,30,20,0.45)' : 'rgba(255,255,255,0.4)';
    g.strokeStyle = color;
    g.lineWidth = 0.06;
    if (!s) g.setLineDash([0.12, 0.1]);
    g.beginPath();
    if (diag === '7' || diag === '3') { g.moveTo(x + 1, y); g.lineTo(x, y + 1); }
    else { g.moveTo(x, y); g.lineTo(x + 1, y + 1); }
    g.stroke();
    g.setLineDash([]);
    return;
  }
  if (TPG) return tpGate(g, TPG, x, y, s);
  if (s === 0) {
    /* open: a dashed outline and faint stripes, so you can see where it will close */
    const ink = COLORS.light ? 'rgba(40,30,20,' : 'rgba(255,255,255,';
    g.save();
    g.beginPath();
    g.rect(x, y, 1, 1);
    g.clip();
    g.strokeStyle = `${ink}${COLORS.light ? 0.14 : 0.1})`;
    g.lineWidth = 0.06;
    g.beginPath();
    for (let k = -1; k <= 1; k += 0.5) { g.moveTo(x + k, y + 1); g.lineTo(x + k + 1, y); }
    g.stroke();
    g.restore();
    g.strokeStyle = `${ink}${COLORS.light ? 0.5 : 0.42})`;
    g.lineWidth = 0.05;
    g.setLineDash([0.12, 0.1]);
    g.strokeRect(x + 0.07, y + 0.07, 0.86, 0.86);
    g.setLineDash([]);
    return;
  }
  const color = s === 1 ? COLORS.gate : s === 2 ? COLORS.red : COLORS.blue;
  g.fillStyle = withAlpha(color, 0.28 + 0.06 * Math.sin(t * 4));
  g.fillRect(x, y, 1, 1);
  /* a bright frame: it's a barrier, not floor */
  g.strokeStyle = withAlpha(color, 0.9);
  g.lineWidth = 0.06;
  g.strokeRect(x + 0.03, y + 0.03, 0.94, 0.94);
  g.save();
  g.beginPath();
  g.rect(x, y, 1, 1);
  g.clip();
  gateStripes(g, x, y, color, (t * 0.6) % 0.5);
  g.restore();
}
/* a closed gate's stripes, moved along by off (0 to 0.5): FEATURE_SPRITES_MORE puts down one picture of them at off 0
   moved by off, inside the same clip */
function gateStripes(g: CanvasRenderingContext2D, x: number, y: number, color: string, off: number, from = -1.5, to = 1) {
  g.strokeStyle = withAlpha(color, 0.75);
  g.lineWidth = 0.08;
  for (let k = from; k <= to; k += 0.5) {
    g.beginPath();
    g.moveTo(x + k + off, y + 1); g.lineTo(x + k + off + 1, y);
    g.stroke();
  }
}

/* ---------- newer map pieces ---------- */

/* conveyor cells per map, for the moving belts */
/* each: x, y, its char and its speed (MapDef.conveyorSpeed, 1 = the game's), so a fast belt runs visibly faster, and
   its team (MapDef.tileTeam: a team conveyor, drawn in that team's color; 0 for everyone's) */
const BELTS = new WeakMap<ParsedMap, [number, number, string, number, number][]>();
function beltsOf(m: ParsedMap) {
  let b = BELTS.get(m);
  if (!b) {
    b = [];
    for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) if (CONVEYOR_DIR[m.grid[y][x]]) b.push([x, y, m.grid[y][x], conveyorSpeedAt(m.def, x, y), tileTeamAt(m.def, x, y)]);
    BELTS.set(m, b);
  }
  return b;
}
const turnOf = (d: readonly [number, number]) => Math.atan2(d[1], d[0]);

/* Conveyor: a dark belt with ribs and amber chevrons that run the way it pushes (phase in tiles moves them), and a
   steel rail along each side where the belt ends. Neighbouring tiles of one belt join up. */
/* A team conveyor (MapDef.tileTeam) moves only its team: its belt is washed and its chevrons and rails drawn in the
   team's color, so it reads at a glance whose it is. */
function drawConveyor(g: CanvasRenderingContext2D, m: ParsedMap, x: number, y: number, c: string, phase: number, team = tileTeamAt(m.def, x, y), px = 0) {
  const d = CONVEYOR_DIR[c];
  const off = ((phase % 0.5) + 0.5) % 0.5;
  if (px > 0 && !TPG && !(d[0] && d[1])) {
    /* (MAP_SPRITES) the belt from its strip picture, cropped at this phase: one drawImage, no clip */
    const pic = beltPic(team, px), n = pic.height;
    g.save();
    g.translate(x + 0.5, y + 0.5);
    g.rotate(turnOf(d));
    g.drawImage(pic, (0.5 - off) * n, 0, n, n, -0.5, -0.5, 1, 1);
    g.restore();
  } else {
    g.save();
    g.beginPath();
    g.rect(x, y, 1, 1);
    g.clip();
    if (TPG) g.drawImage(tpBelt(TPG), x, y, 1, 1);
    else beltBase(g, team, x, y, 1);
    g.translate(x + 0.5, y + 0.5);
    g.rotate(turnOf(d));
    /* local: the belt runs toward +x, the tile is -0.5..0.5 */
    beltMarks(g, team, ((phase % 0.25) + 0.25) % 0.25, off, -0.75, 0.5, -0.75, 0.75);
    g.restore();
  }
  /* rails on the belt's sides, where the next tile across isn't the same belt (a diagonal belt has none) */
  if (d[0] && d[1]) return;
  const sx = d[1], sy = d[0];
  g.fillStyle = team ? teamColor(team) : COLORS.light ? '#9aa3b5' : '#7d879c';
  for (const s of [-1, 1]) {
    if (charAtGrid(m, x + sx * s, y + sy * s) === c && tileTeamAt(m.def, x + sx * s, y + sy * s) === team) continue;
    if (sx) g.fillRect(s < 0 ? x : x + 0.92, y, 0.08, 1);
    else g.fillRect(x, s < 0 ? y : y + 0.92, 1, 0.08);
  }
}

/* a belt's floor (and its team's wash) over the box x..x+w, y..y+1 */
function beltBase(g: CanvasRenderingContext2D, team: number | undefined, x: number, y: number, w: number) {
  g.fillStyle = COLORS.light ? '#3b4252' : '#171c26';
  g.fillRect(x, y, w, 1);
  if (team) {
    const a = g.globalAlpha;
    g.globalAlpha = a * 0.3;
    g.fillStyle = teamDark(team);
    g.fillRect(x, y, w, 1);
    g.globalAlpha = a;
  }
}
/* a belt's ribs (every 0.25, from r0 to r1, moved on by rib) and chevrons (every 0.5, c0 to c1, moved on by off), in the
   belt's own frame: it runs toward +x, y -0.5..0.5 */
function beltMarks(g: CanvasRenderingContext2D, team: number | undefined, rib: number, off: number, r0: number, r1: number, c0: number, c1: number) {
  g.strokeStyle = 'rgba(255,255,255,0.07)';
  g.lineWidth = 0.035;
  g.beginPath();
  for (let k = r0; k <= r1; k += 0.25) { g.moveTo(k + rib, -0.5); g.lineTo(k + rib, 0.5); }
  g.stroke();
  g.lineCap = 'round';
  g.lineJoin = 'round';
  for (const [col, w] of [['rgba(0,0,0,0.45)', 0.15], [team ? teamColor(team) : '#f5b041', 0.085]] as const) {
    g.strokeStyle = col;
    g.lineWidth = w;
    g.beginPath();
    for (let k = c0; k <= c1; k += 0.5) {
      const cx = k + off;
      g.moveTo(cx - 0.11, -0.19);
      g.lineTo(cx + 0.07, 0);
      g.lineTo(cx - 0.11, 0.19);
    }
    g.stroke();
  }
}
/* (MAP_SPRITES) a straight belt's picture at phase 0: its frame's x -1..0.5 (a tile and one chevron period), n px a tile
   (n even, so the strip is a whole number of px); a tile at phase off is the crop from x -0.5 - off. Kept by team, theme
   and size. */
const beltPics = new Map<string, HTMLCanvasElement>();
function beltPic(team: number | undefined, px: number): HTMLCanvasElement {
  const n = Math.max(2, 2 * Math.round(px / 2)), key = `${team ?? 0}|${COLORS.light ? 'L' : 'D'}|${packKey}|${n}`;
  let c = beltPics.get(key);
  if (c) return c;
  c = document.createElement('canvas');
  c.width = n * 1.5;
  c.height = n;
  const g = c.getContext('2d')!;
  g.scale(n, n);
  g.translate(1, 0.5);
  beltBase(g, team, -1, -0.5, 1.5);
  beltMarks(g, team, 0, 0, -1, 0.5, -1.25, 0.75);
  beltPics.set(key, c);
  if (beltPics.size > 24) beltPics.delete(beltPics.keys().next().value!);
  return c;
}

/* One-way wall: a cyan field with arrows the way you can go, and a short wall bar on the far side: from beyond, it
   is a wall. */
function drawOneWay(g: CanvasRenderingContext2D, m: ParsedMap, x: number, y: number, c: string) {
  const d = ONEWAY_DIR[c];
  if (d[0] && d[1]) return drawDiagOneWay(g, x, y, d);
  g.save();
  g.translate(x + 0.5, y + 0.5);
  g.rotate(turnOf(d));
  /* local: you pass toward +x; the bar is at +0.5 */
  const grad = g.createLinearGradient(-0.5, 0, 0.5, 0);
  grad.addColorStop(0, 'rgba(77,208,225,0)');
  grad.addColorStop(1, 'rgba(77,208,225,0.32)');
  g.fillStyle = grad;
  g.fillRect(-0.5, -0.5, 1, 1);
  if (TPG) g.drawImage(tpLoneWall(TPG), 0.34, -0.5, 0.16, 1);
  else {
    g.fillStyle = COLORS.wall;
    g.fillRect(0.34, -0.5, 0.16, 1);
  }
  g.fillStyle = '#4dd0e1';
  g.fillRect(0.34, -0.5, 0.05, 1);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  for (const [col, w] of [['rgba(0,0,0,0.4)', 0.15], ['#8ff0fa', 0.08]] as const) {
    g.strokeStyle = col;
    g.lineWidth = w;
    g.beginPath();
    for (const ax of [-0.3, 0.02]) {
      g.moveTo(ax - 0.1, -0.2);
      g.lineTo(ax + 0.1, 0);
      g.lineTo(ax - 0.1, 0.2);
    }
    g.stroke();
  }
  g.restore();
  void m;
}

/* A diagonal one-way wall: the cyan field brightening toward the barrier corner to corner across the tile (wall
   colored, its open side edged cyan), and arrows on the side you come from, pointing through. */
function drawDiagOneWay(g: CanvasRenderingContext2D, x: number, y: number, d: readonly [number, number]) {
  const cx = x + 0.5, cy = y + 0.5;
  g.save();
  g.beginPath();
  g.rect(x, y, 1, 1);
  g.clip();
  const grad = g.createLinearGradient(cx - d[0] * 0.7, cy - d[1] * 0.7, cx, cy);
  grad.addColorStop(0, 'rgba(77,208,225,0)');
  grad.addColorStop(1, 'rgba(77,208,225,0.32)');
  g.fillStyle = grad;
  g.fillRect(x, y, 1, 1);
  /* the barrier, square to the way through */
  const tx = Math.sign(-d[1]) * 0.5, ty = Math.sign(d[0]) * 0.5;
  g.lineCap = 'butt';
  g.strokeStyle = COLORS.wall;
  g.lineWidth = 0.14;
  g.beginPath();
  g.moveTo(cx - tx + d[0] * 0.07, cy - ty + d[1] * 0.07);
  g.lineTo(cx + tx + d[0] * 0.07, cy + ty + d[1] * 0.07);
  g.stroke();
  g.strokeStyle = '#4dd0e1';
  g.lineWidth = 0.05;
  g.beginPath();
  g.moveTo(cx - tx, cy - ty);
  g.lineTo(cx + tx, cy + ty);
  g.stroke();
  g.translate(cx, cy);
  g.rotate(Math.atan2(d[1], d[0]));
  g.lineCap = 'round';
  g.lineJoin = 'round';
  for (const [col, w] of [['rgba(0,0,0,0.4)', 0.13], ['#8ff0fa', 0.07]] as const) {
    g.strokeStyle = col;
    g.lineWidth = w;
    g.beginPath();
    for (const ax of [-0.36, -0.16]) {
      g.moveTo(ax - 0.08, -0.16);
      g.lineTo(ax + 0.08, 0);
      g.lineTo(ax - 0.08, 0.16);
    }
    g.stroke();
  }
  g.restore();
}

/* Cushion wall: a quilted pad, stitched in diamonds with a tuft at each crossing, its open faces rounded off. */
/* an ice wall (a drawn wall of ice, material code 5): frosted over, with a glint across each tile */
function drawMetalWall(g: CanvasRenderingContext2D, x: number, y: number) {
  g.save();
  const gr = g.createLinearGradient(x, y, x + 1, y + 1);
  gr.addColorStop(0, '#aab3c1');
  gr.addColorStop(0.5, '#848e9e');
  gr.addColorStop(1, '#5d6676');
  g.fillStyle = gr;
  g.fillRect(x, y, 1, 1);
  g.beginPath();
  g.rect(x, y, 1, 1);
  g.clip();
  brushed(g, x, y, 1, 1);
  g.lineWidth = 0.05;
  g.strokeStyle = 'rgba(255,255,255,0.4)';
  g.beginPath();
  g.moveTo(x + 0.04, y + 0.96);
  g.lineTo(x + 0.04, y + 0.04);
  g.lineTo(x + 0.96, y + 0.04);
  g.stroke();
  g.strokeStyle = 'rgba(16,20,28,0.45)';
  g.beginPath();
  g.moveTo(x + 0.96, y + 0.04);
  g.lineTo(x + 0.96, y + 0.96);
  g.lineTo(x + 0.04, y + 0.96);
  g.stroke();
  for (const [rx, ry] of [[0.16, 0.16], [0.84, 0.16], [0.16, 0.84], [0.84, 0.84]]) {
    g.fillStyle = 'rgba(16,20,28,0.5)';
    g.beginPath();
    g.arc(x + rx + 0.012, y + ry + 0.015, 0.05, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#d9dfe8';
    g.beginPath();
    g.arc(x + rx, y + ry, 0.042, 0, Math.PI * 2);
    g.fill();
  }
  g.restore();
}
function drawIceWall(g: CanvasRenderingContext2D, x: number, y: number) {
  g.fillStyle = 'rgba(190,232,255,0.42)';
  g.fillRect(x, y, 1, 1);
  g.strokeStyle = 'rgba(255,255,255,0.55)';
  g.lineWidth = 0.05;
  g.beginPath();
  g.moveTo(x + 0.18, y + 0.62);
  g.lineTo(x + 0.62, y + 0.18);
  g.moveTo(x + 0.45, y + 0.82);
  g.lineTo(x + 0.82, y + 0.45);
  g.stroke();
}
function drawCushion(g: CanvasRenderingContext2D, m: ParsedMap, x: number, y: number) {
  const open = (dx: number, dy: number) => !isSolidChar(charAtGrid(m, x + dx, y + dy)) && !isDiagChar(charAtGrid(m, x + dx, y + dy));
  g.save();
  g.fillStyle = COLORS.light ? '#3f8a86' : '#1f5653';
  g.fillRect(x, y, 1, 1);
  const grad = g.createRadialGradient(x + 0.4, y + 0.35, 0.05, x + 0.5, y + 0.5, 0.75);
  grad.addColorStop(0, '#8fd3c8');
  grad.addColorStop(1, '#2f7a74');
  g.fillStyle = grad;
  g.beginPath();
  g.roundRect(x + 0.05, y + 0.05, 0.9, 0.9, 0.3);
  g.fill();
  g.beginPath();
  g.rect(x + 0.05, y + 0.05, 0.9, 0.9);
  g.clip();
  g.strokeStyle = 'rgba(20,60,58,0.55)';
  g.lineWidth = 0.035;
  g.setLineDash([0.06, 0.05]);
  g.beginPath();
  g.moveTo(x, y + 0.5); g.lineTo(x + 0.5, y); g.lineTo(x + 1, y + 0.5); g.lineTo(x + 0.5, y + 1); g.closePath();
  g.stroke();
  g.setLineDash([]);
  g.fillStyle = 'rgba(20,60,58,0.75)';
  for (const [tx, ty] of [[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5], [0.5, 0.5]]) {
    g.beginPath();
    g.arc(x + tx, y + ty, tx === 0.5 && ty === 0.5 ? 0.055 : 0.045, 0, Math.PI * 2);
    g.fill();
  }
  g.restore();
  /* a soft light rim on every face you can hit */
  g.strokeStyle = 'rgba(200,245,236,0.7)';
  g.lineWidth = 0.06;
  g.lineCap = 'round';
  g.beginPath();
  if (open(0, -1)) { g.moveTo(x + 0.12, y + 0.05); g.lineTo(x + 0.88, y + 0.05); }
  if (open(0, 1)) { g.moveTo(x + 0.12, y + 0.95); g.lineTo(x + 0.88, y + 0.95); }
  if (open(-1, 0)) { g.moveTo(x + 0.05, y + 0.12); g.lineTo(x + 0.05, y + 0.88); }
  if (open(1, 0)) { g.moveTo(x + 0.95, y + 0.12); g.lineTo(x + 0.95, y + 0.88); }
  g.stroke();
}

/* Rubber wall: a soft purple bumper, inset and glossy, rimmed on every face you can hit. */
function drawBouncyWall(g: CanvasRenderingContext2D, m: ParsedMap, x: number, y: number) {
  const open = (dx: number, dy: number) => !isSolidChar(charAtGrid(m, x + dx, y + dy)) && !isDiagChar(charAtGrid(m, x + dx, y + dy));
  g.save();
  const gr = g.createLinearGradient(x, y, x, y + 1);
  gr.addColorStop(0, '#ff6fc2');
  gr.addColorStop(1, '#c2187a');
  g.fillStyle = gr;
  g.fillRect(x, y, 1, 1);
  g.strokeStyle = 'rgba(255,240,250,0.85)';
  g.lineWidth = 0.07;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.beginPath();
  g.moveTo(x + 0.14, y + 0.5);
  for (let i = 1; i <= 6; i++) g.lineTo(x + 0.14 + i * 0.12, y + (i % 2 ? 0.28 : 0.72));
  g.stroke();
  g.strokeStyle = '#ffd1ee';
  g.lineWidth = 0.08;
  g.beginPath();
  if (open(0, -1)) { g.moveTo(x + 0.04, y + 0.04); g.lineTo(x + 0.96, y + 0.04); }
  if (open(0, 1)) { g.moveTo(x + 0.04, y + 0.96); g.lineTo(x + 0.96, y + 0.96); }
  if (open(-1, 0)) { g.moveTo(x + 0.04, y + 0.04); g.lineTo(x + 0.04, y + 0.96); }
  if (open(1, 0)) { g.moveTo(x + 0.96, y + 0.04); g.lineTo(x + 0.96, y + 0.96); }
  g.stroke();
  g.restore();
}

function drawRubber(g: CanvasRenderingContext2D, m: ParsedMap, x: number, y: number) {
  const open = (dx: number, dy: number) => !isSolidChar(charAtGrid(m, x + dx, y + dy)) && !isDiagChar(charAtGrid(m, x + dx, y + dy));
  g.fillStyle = COLORS.rubber;
  g.fillRect(x, y, 1, 1);
  const grad = g.createLinearGradient(x, y, x, y + 1);
  grad.addColorStop(0, COLORS.rubberHi);
  grad.addColorStop(1, COLORS.rubberLo);
  g.fillStyle = grad;
  g.beginPath();
  g.roundRect(x + 0.08, y + 0.08, 0.84, 0.84, 0.22);
  g.fill();
  g.fillStyle = 'rgba(255,255,255,0.35)';
  g.beginPath();
  g.roundRect(x + 0.18, y + 0.14, 0.5, 0.14, 0.07);
  g.fill();
  g.strokeStyle = COLORS.rubberRim;
  g.lineWidth = 0.07;
  g.lineCap = 'round';
  g.beginPath();
  if (open(0, -1)) { g.moveTo(x + 0.04, y + 0.035); g.lineTo(x + 0.96, y + 0.035); }
  if (open(0, 1)) { g.moveTo(x + 0.04, y + 0.965); g.lineTo(x + 0.96, y + 0.965); }
  if (open(-1, 0)) { g.moveTo(x + 0.035, y + 0.04); g.lineTo(x + 0.035, y + 0.96); }
  if (open(1, 0)) { g.moveTo(x + 0.965, y + 0.04); g.lineTo(x + 0.965, y + 0.96); }
  g.stroke();
}

/* Sticky wall: warm amber gum, glossy, with drips hanging off its open faces. The slick one is paler and banded. */
function drawSticky(g: CanvasRenderingContext2D, m: ParsedMap, x: number, y: number, slick: boolean) {
  const open = (dx: number, dy: number) => !isSolidChar(charAtGrid(m, x + dx, y + dy)) && !isDiagChar(charAtGrid(m, x + dx, y + dy));
  g.save();
  g.fillStyle = slick ? '#b98a3c' : '#9a5a12';
  g.fillRect(x, y, 1, 1);
  const grad = g.createLinearGradient(x, y, x + 0.4, y + 1);
  grad.addColorStop(0, slick ? '#ffe2a6' : '#ffc14d');
  grad.addColorStop(1, slick ? '#d9a65a' : '#c7741a');
  g.fillStyle = grad;
  g.beginPath();
  g.roundRect(x + 0.04, y + 0.04, 0.92, 0.92, 0.18);
  g.fill();
  if (slick) {
    /* pale bands running down: it slides */
    g.beginPath();
    g.rect(x + 0.04, y + 0.04, 0.92, 0.92);
    g.clip();
    g.fillStyle = 'rgba(255,255,255,0.28)';
    for (const bx of [0.18, 0.5, 0.82]) g.fillRect(x + bx - 0.06, y, 0.12, 1);
  }
  g.restore();
  /* gloss */
  g.fillStyle = 'rgba(255,255,255,0.45)';
  g.beginPath();
  g.ellipse(x + 0.32, y + 0.24, 0.17, 0.07, -0.4, 0, Math.PI * 2);
  g.fill();
  /* drips off the underside, and down the sides */
  const drip = slick ? '#e0b060' : '#d98a22';
  g.fillStyle = drip;
  const h = tileHash(x, y, 7);
  if (open(0, 1)) {
    for (const [dxp, len] of [[0.22 + h * 0.1, 0.16 + h * 0.08], [0.68 - h * 0.08, 0.1 + (1 - h) * 0.1]]) {
      g.beginPath();
      g.moveTo(x + dxp - 0.06, y + 0.96);
      g.quadraticCurveTo(x + dxp - 0.05, y + 0.96 + len, x + dxp, y + 0.98 + len);
      g.quadraticCurveTo(x + dxp + 0.05, y + 0.96 + len, x + dxp + 0.06, y + 0.96);
      g.closePath();
      g.fill();
    }
  }
  for (const s of [-1, 1]) {
    if (!open(s, 0)) continue;
    const ex = s < 0 ? x : x + 1, yy = y + 0.35 + h * 0.3;
    g.beginPath();
    g.ellipse(ex, yy, 0.05, 0.12, 0, 0, Math.PI * 2);
    g.fill();
  }
}

/* Timed door: amber brackets in each corner, open or shut, so the doorway always shows. */
function drawDoorFrame(g: CanvasRenderingContext2D, x: number, y: number) {
  g.strokeStyle = 'rgba(245,176,65,0.85)';
  g.lineWidth = 0.06;
  g.lineCap = 'round';
  g.beginPath();
  const a = 0.06, b = 0.26;
  for (const [cx, cy, sx, sy] of [[x + a, y + a, 1, 1], [x + 1 - a, y + a, -1, 1], [x + 1 - a, y + 1 - a, -1, -1], [x + a, y + 1 - a, 1, -1]]) {
    g.moveTo(cx + sx * (b - a), cy);
    g.lineTo(cx, cy);
    g.lineTo(cx, cy + sy * (b - a));
  }
  g.stroke();
}

/* A timed door now: shut, a striped slab; open, a dashed outline that blinks before it shuts. The ring in the middle
   is how much of this state is left. */
function drawDoor(g: CanvasRenderingContext2D, x: number, y: number, shut: boolean, left: number, warn: boolean, t: number) {
  const amber = '#f5b041';
  if (shut && TPG) g.drawImage(tpDoorShut(TPG), x, y, 1, 1);
  else if (shut) {
    g.fillStyle = COLORS.wall;
    g.fillRect(x + 0.03, y + 0.03, 0.94, 0.94);
    g.save();
    g.beginPath();
    g.rect(x + 0.1, y + 0.1, 0.8, 0.8);
    g.clip();
    g.strokeStyle = withAlpha(amber, 0.6);
    g.lineWidth = 0.1;
    g.beginPath();
    for (let k = -1; k <= 1; k += 0.3) { g.moveTo(x + k, y + 1); g.lineTo(x + k + 1, y); }
    g.stroke();
    g.restore();
    g.strokeStyle = amber;
    g.lineWidth = 0.06;
    g.strokeRect(x + 0.06, y + 0.06, 0.88, 0.88);
  } else {
    const blink = warn && (t === 0 || Math.floor(t * 8) % 2 === 0);
    if (blink) {
      g.fillStyle = withAlpha(amber, 0.3);
      g.fillRect(x + 0.06, y + 0.06, 0.88, 0.88);
    }
    g.strokeStyle = withAlpha(amber, blink ? 0.95 : 0.5);
    g.lineWidth = 0.05;
    g.setLineDash([0.12, 0.1]);
    g.strokeRect(x + 0.08, y + 0.08, 0.84, 0.84);
    g.setLineDash([]);
  }
  /* the timer */
  const cx = x + 0.5, cy = y + 0.5;
  g.lineWidth = 0.07;
  g.strokeStyle = 'rgba(0,0,0,0.45)';
  g.beginPath();
  g.arc(cx, cy, 0.17, 0, Math.PI * 2);
  g.stroke();
  g.strokeStyle = shut ? '#ffffff' : warn ? '#ff6b4a' : amber;
  g.beginPath();
  g.arc(cx, cy, 0.17, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0, Math.min(1, left)));
  g.stroke();
}

/* Bumper: a round post with a hot pink ring that flashes white and glows when it kicks. */
/* k: its own kick (MapDef.bumperKick): a stronger bumper has a thicker, hotter ring */
function drawBumper(g: CanvasRenderingContext2D, x: number, y: number, flash: number, k = 1) {
  const r = PHYS.bumperRadius;
  if (flash > 0) {
    const glow = g.createRadialGradient(x, y, r * 0.5, x, y, r + 0.45);
    glow.addColorStop(0, `rgba(255,120,190,${0.55 * flash})`);
    glow.addColorStop(1, 'rgba(255,120,190,0)');
    g.fillStyle = glow;
    g.beginPath();
    g.arc(x, y, r + 0.45, 0, Math.PI * 2);
    g.fill();
  }
  if (TPG) {
    g.drawImage(tpBumper(TPG), x - r - 0.05, y - r - 0.05, (r + 0.05) * 2, (r + 0.05) * 2);
    if (flash > 0) {
      g.strokeStyle = `rgba(255,225,240,${flash.toFixed(3)})`;
      g.lineWidth = 0.08;
      g.beginPath();
      g.arc(x, y, Math.max(0, r - 0.02), 0, Math.PI * 2);
      g.stroke();
    }
    return;
  }
  g.fillStyle = 'rgba(0,0,0,0.3)';
  g.beginPath();
  g.arc(x + 0.04, y + 0.06, r + 0.02, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#2a1030';
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = flash > 0.5 ? '#ffe1f0' : k > 1 ? '#ff2f8a' : k < 1 ? '#d9659c' : '#ff4fa3';
  g.lineWidth = (0.1 + 0.04 * flash) * (0.65 + 0.35 * k);
  g.beginPath();
  g.arc(x, y, Math.max(0, r - 0.05), 0, Math.PI * 2);
  g.stroke();
  const cap = g.createRadialGradient(x - 0.05, y - 0.06, 0.01, x, y, r * 0.55);
  cap.addColorStop(0, '#ffffff');
  cap.addColorStop(1, flash > 0 ? '#ff9ccc' : '#c23a7d');
  g.fillStyle = cap;
  g.beginPath();
  g.arc(x, y, r * 0.5, 0, Math.PI * 2);
  g.fill();
}

function drawHole(g: CanvasRenderingContext2D, x: number, y: number, t: number, push = false, spin = t) {
  const core = PHYS.spikeOuter;
  if (TPG) g.drawImage(tpHole(TPG), x - 0.5, y - 0.5, 1, 1);
  const disk = g.createRadialGradient(x, y, core * 0.9, x, y, 0.5);
  if (push) {
    disk.addColorStop(0, 'rgba(200,245,255,0.95)');
    disk.addColorStop(0.35, 'rgba(80,190,255,0.75)');
    disk.addColorStop(0.75, 'rgba(60,110,255,0.4)');
    disk.addColorStop(1, 'rgba(60,110,255,0)');
  } else {
    disk.addColorStop(0, 'rgba(255,214,150,0.95)');
    disk.addColorStop(0.35, 'rgba(255,140,60,0.75)');
    disk.addColorStop(0.75, 'rgba(142,92,255,0.4)');
    disk.addColorStop(1, 'rgba(142,92,255,0)');
  }
  g.fillStyle = disk;
  g.beginPath();
  g.arc(x, y, 0.5, 0, Math.PI * 2);
  g.fill();
  /* swirl arms falling in */
  g.save();
  g.lineCap = 'round';
  g.lineWidth = 0.035;
  for (let k = 0; k < 3; k++) {
    const a0 = (push ? -t : t) * 1.8 + (k * Math.PI * 2) / 3;
    g.strokeStyle = push ? 'rgba(210,240,255,0.7)' : 'rgba(255,230,190,0.7)';
    g.beginPath();
    for (let i = 0; i <= 10; i++) {
      const u = i / 10, rr = 0.49 - u * (0.49 - core), a = a0 + u * 1.9;
      const px = x + Math.cos(a) * rr, py = y + Math.sin(a) * rr;
      if (i) g.lineTo(px, py);
      else g.moveTo(px, py);
    }
    g.stroke();
  }
  g.restore();
  if (push) {
    /* a white hole: a bright core, solid to the touch */
    const glow = g.createRadialGradient(x - 0.06, y - 0.07, 0.02, x, y, core);
    glow.addColorStop(0, '#ffffff');
    glow.addColorStop(0.7, '#d8f4ff');
    glow.addColorStop(1, '#8fd8ff');
    g.fillStyle = glow;
  } else g.fillStyle = '#000000';
  g.beginPath();
  g.arc(x, y, core, 0, Math.PI * 2);
  g.fill();
  if (spin) {
    g.save();
    g.lineCap = 'round';
    g.lineWidth = 0.028;
    g.strokeStyle = push ? 'rgba(60,140,255,0.55)' : 'rgba(255,170,90,0.6)';
    for (let k = 0; k < 3; k++) {
      const a0 = (push ? -spin : spin) * 1.4 + (k * Math.PI * 2) / 3;
      g.beginPath();
      for (let i = 0; i <= 8; i++) {
        const u = i / 8, rr = core * (0.9 - u * 0.75), a = a0 + (push ? -u : u) * 2.6;
        const px = x + Math.cos(a) * rr, py = y + Math.sin(a) * rr;
        if (i) g.lineTo(px, py);
        else g.moveTo(px, py);
      }
      g.stroke();
    }
    g.restore();
  }
  g.strokeStyle = push ? 'rgba(190,235,255,0.9)' : 'rgba(255,224,170,0.9)';
  g.lineWidth = 0.03;
  g.beginPath();
  g.arc(x, y, core, 0, Math.PI * 2);
  g.stroke();
}

/* Button wall: shut, a wall block with a button mark on it; open, a dashed outline with the mark. The open-first kind
   has its mark hollow, so you can tell which way it flips. */
function drawButtonWall(g: CanvasRenderingContext2D, x: number, y: number, shut: boolean, shutFirst: boolean) {
  const ink = '#ffe27a';
  if (shut) {
    if (TPG) g.drawImage(tpLoneWall(TPG), x, y, 1, 1);
    else {
      g.fillStyle = COLORS.wall;
      g.fillRect(x + 0.02, y + 0.02, 0.96, 0.96);
      g.fillStyle = COLORS.wallTop;
      g.fillRect(x + 0.02, y + 0.02, 0.96, 0.1);
    }
    g.strokeStyle = withAlpha(ink, 0.85);
    g.lineWidth = 0.05;
    g.strokeRect(x + 0.07, y + 0.07, 0.86, 0.86);
  } else {
    g.strokeStyle = withAlpha(ink, 0.5);
    g.lineWidth = 0.05;
    g.setLineDash([0.12, 0.1]);
    g.strokeRect(x + 0.08, y + 0.08, 0.84, 0.84);
    g.setLineDash([]);
  }
  /* the button mark */
  g.beginPath();
  g.arc(x + 0.5, y + 0.5, 0.15, 0, Math.PI * 2);
  if (shutFirst) {
    g.fillStyle = withAlpha(ink, shut ? 0.95 : 0.55);
    g.fill();
  } else {
    g.strokeStyle = withAlpha(ink, shut ? 0.95 : 0.6);
    g.lineWidth = 0.05;
    g.stroke();
  }
}

/* Portal exit: a hollow dashed ring in the portal color with an arrow pointing down into it: you land here. */
function drawExit(g: CanvasRenderingContext2D, x: number, y: number, t: number) {
  g.save();
  g.lineWidth = 0.07;
  g.strokeStyle = 'rgba(0,0,0,0.4)';
  g.beginPath();
  g.arc(x, y, 0.36, 0, Math.PI * 2);
  g.stroke();
  g.strokeStyle = COLORS.portal;
  g.setLineDash([0.13, 0.09]);
  g.lineDashOffset = -t * 0.25;
  g.lineWidth = 0.05;
  g.beginPath();
  g.arc(x, y, 0.36, 0, Math.PI * 2);
  g.stroke();
  g.setLineDash([]);
  const bob = t ? Math.sin(t * 4) * 0.03 : 0;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  for (const [col, w] of [['rgba(0,0,0,0.45)', 0.13], [COLORS.portal, 0.07]] as const) {
    g.strokeStyle = col;
    g.lineWidth = w;
    g.beginPath();
    g.moveTo(x, y - 0.2 + bob);
    g.lineTo(x, y + 0.12 + bob);
    g.moveTo(x - 0.12, y + bob);
    g.lineTo(x, y + 0.13 + bob);
    g.lineTo(x + 0.12, y + bob);
    g.stroke();
  }
  g.restore();
}

/* Checkpoint: a beacon on a short post. Unlit, a hollow grey crystal; once you've reached it, it glows in your color. */
function drawCheckpoint(g: CanvasRenderingContext2D, x: number, y: number, lit: string | null, t: number) {
  const top = y - 0.12;
  if (lit) {
    const pulse = 0.75 + 0.25 * Math.sin(t * 3);
    const glow = g.createRadialGradient(x, top, 0.05, x, top, 0.55);
    glow.addColorStop(0, withAlpha(lit, 0.55 * pulse));
    glow.addColorStop(1, withAlpha(lit, 0));
    g.fillStyle = glow;
    g.beginPath();
    g.arc(x, top, 0.55, 0, Math.PI * 2);
    g.fill();
  }
  /* base and post */
  g.fillStyle = 'rgba(0,0,0,0.3)';
  g.beginPath();
  g.ellipse(x, y + 0.4, 0.2, 0.06, 0, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = COLORS.light ? '#6b7280' : '#9aa3b5';
  g.fillRect(x - 0.035, top + 0.12, 0.07, 0.4);
  g.fillRect(x - 0.13, y + 0.36, 0.26, 0.06);
  /* the crystal */
  g.beginPath();
  g.moveTo(x, top - 0.2);
  g.lineTo(x + 0.13, top);
  g.lineTo(x, top + 0.17);
  g.lineTo(x - 0.13, top);
  g.closePath();
  g.fillStyle = lit ?? 'rgba(150,160,180,0.25)';
  g.fill();
  g.strokeStyle = lit ? '#ffffff' : COLORS.light ? '#6b7280' : '#b8c0d0';
  g.lineWidth = 0.035;
  g.stroke();
  g.beginPath();
  g.moveTo(x - 0.13, top);
  g.lineTo(x + 0.13, top);
  g.stroke();
}

/* How far it pulls: the floor dims toward it, inside a faint dashed ring. */
function drawHoleReach(g: CanvasRenderingContext2D, x: number, y: number, t: number, push = false, k = 1, R: number = PHYS.holeRadius) {
  const dim = g.createRadialGradient(x, y, 0.4, x, y, R);
  /* darker the stronger it is */
  const a = Math.min(0.7, (COLORS.light ? 0.22 : 0.4) * (0.6 + 0.4 * k));
  dim.addColorStop(0, push ? `rgba(20,60,120,${a})` : `rgba(20,0,40,${a})`);
  dim.addColorStop(1, push ? 'rgba(20,60,120,0)' : 'rgba(20,0,40,0)');
  g.fillStyle = dim;
  g.beginPath();
  g.arc(x, y, R, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = push ? 'rgba(120,200,255,0.3)' : 'rgba(170,130,255,0.28)';
  g.lineWidth = 0.04;
  g.setLineDash([0.14, 0.16]);
  g.lineDashOffset = (push ? -t : t) * 0.3;
  g.beginPath();
  g.arc(x, y, R - 0.02, 0, Math.PI * 2);
  g.stroke();
  g.setLineDash([]);
  g.lineDashOffset = 0;
}

/* In a game: the reach, rings drifting in, and the swirl turning. */
/* spin: the inside's turn (seconds), even when t is 0 (Fewer effects) */
function drawHoleLive(g: CanvasRenderingContext2D, x: number, y: number, t: number, push = false, strength = 1, R: number = PHYS.holeRadius, spin = t) {
  drawHoleReach(g, x, y, t, push, strength, R);
  if (t) {
    for (let k = 0; k < 3; k++) {
      /* rings drift in to a pulling hole, out of a pushing one, faster the stronger it is */
      const f = (t * 0.4 * (0.6 + 0.4 * strength) + k / 3) % 1;
      const u = push ? f : 1 - f;
      const r = 0.5 + u * (R - 0.5);
      g.strokeStyle = push ? `rgba(150,215,255,${(0.22 * (1 - u)).toFixed(3)})` : `rgba(190,150,255,${(0.22 * (1 - u)).toFixed(3)})`;
      g.lineWidth = 0.05;
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
      g.stroke();
    }
  }
  drawHole(g, x, y, t, push, spin);
}

function drawButton(g: CanvasRenderingContext2D, x: number, y: number, pressed: boolean) {
  if (TPG) return tpButton(g, TPG, x, y, pressed);
  g.fillStyle = pressed ? COLORS.boost : '#3a4560';
  g.strokeStyle = pressed ? (COLORS.light ? COLORS.halo : '#fff3b0') : '#5b6a8f';
  g.lineWidth = 0.05;
  g.beginPath();
  g.arc(x, y, pressed ? 0.2 : 0.22, 0, Math.PI * 2);
  g.fill();
  g.stroke();
  if (pressed) {
    g.fillStyle = withAlpha(COLORS.boost, COLORS.light ? 0.3 : 0.2);
    g.beginPath();
    g.arc(x, y, 0.42, 0, Math.PI * 2);
    g.fill();
  }
}

/* Portals: a swirl you can go into. Both ways: the plain swirl. A one-way entrance: the swirl with arrows pointing in.
   An exit (only somewhere other portals lead): a still ring with arrows pointing out, since you can't go in. */
/* A team portal (shared/teamPortalsLive.ts) is all in its team's color, with a solid rim, so it reads apart from a
   neutral one even where the colors are close. */
/* (exported for scripts/tp-pieces-e2e.mjs) */
function drawPortal(g: CanvasRenderingContext2D, x: number, y: number, on: boolean, kind: PortalKind, t: number, team = 0, k = 0, left = Infinity, still = false) {
  const ink = team ? teamColor(team) : COLORS.portal;
  if (TPG) return tpPortal(g, TPG, x, y, on, kind, t, ink, team ? ink : undefined, k, left, still);
  g.save();
  g.translate(x, y);
  portalBase(g, on, kind, team, ink);
  portalSwirl(g, on, kind, t, ink);
  portalArrows(g, kind, ink);
  g.restore();
}
/* drawPortal's three parts, in its order (FEATURE_SPRITES_MORE: the first and last are still and come from pictures,
   the swirl is drawn live between them). Each takes the context at the portal's middle. */
function portalBase(g: CanvasRenderingContext2D, on: boolean, kind: PortalKind, team: number, ink: string) {
  g.globalAlpha = on ? 1 : 0.3;
  g.fillStyle = team ? withAlpha(ink, kind === 'out' ? 0.1 : 0.22) : kind === 'out' ? 'rgba(180,140,255,0.07)' : 'rgba(180,140,255,0.15)';
  g.beginPath();
  g.arc(0, 0, 0.42, 0, Math.PI * 2);
  g.fill();
  if (team) {
    g.strokeStyle = ink;
    g.lineWidth = 0.035;
    g.stroke();
  }
}
function portalSwirl(g: CanvasRenderingContext2D, on: boolean, kind: PortalKind, t: number, ink: string) {
  g.strokeStyle = ink;
  g.lineWidth = COLORS.light ? 0.075 : 0.06;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  if (kind === 'out') {
    g.beginPath();
    g.arc(0, 0, 0.2, 0, Math.PI * 2);
    g.stroke();
  } else {
    const spin = on ? t * (kind === 'in' ? 4 : 3) : 0;
    for (let i = 0; i < 3; i++) {
      const r = 0.14 + i * 0.1;
      const a = spin * (1 + i * 0.3) + i * 2;
      g.beginPath();
      g.arc(0, 0, r, a, a + Math.PI * 1.2);
      g.stroke();
    }
  }
}
function portalArrows(g: CanvasRenderingContext2D, kind: PortalKind, ink: string) {
  if (kind === 'two') return;
  /* four small chevrons on the rim: pointing in for an entrance, out for an exit */
  g.strokeStyle = ink;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  const dir = kind === 'in' ? -1 : 1;
  const base = kind === 'in' ? 0.47 : 0.3;
  g.lineWidth = 0.05;
  for (let k = 0; k < 4; k++) {
    const a = k * (Math.PI / 2) + Math.PI / 4;
    const c = Math.cos(a), s = Math.sin(a);
    const tip = base + dir * 0.1;
    g.beginPath();
    g.moveTo(c * base - s * 0.07, s * base + c * 0.07);
    g.lineTo(c * tip, s * tip);
    g.lineTo(c * base + s * 0.07, s * base - c * 0.07);
    g.stroke();
  }
}

/* a carried flag's outline (drawFlag; tpPack.ts tpFlag draws the packs' own): its color, and its width outside the cloth's
   edge in tiles (1/40: one pixel of a 40 px tile) */
const CARRY_OUTLINE = 'rgba(10,12,18,0.88)';
const CARRY_OUTLINE_W = 1 / 40;
/* (tests: the flag drawn without its outline, to find its own footprint: scripts/flag-carrier-pixels-e2e.mjs) */
let CARRY_OUTLINE_ON = true;

/* A carried flag's cloth turned to stream behind its carrier (dx, dy: the way the carrier goes, a unit vector, the cloth
   streams the other way; k: how far it streams, 0 hanging to 1 fully out), about where it meets the pole */
function clothTurn(g: CanvasRenderingContext2D, dx: number, dy: number, k: number) {
  /* blend from hanging (pointing right) to fully streaming as speed builds */
  const ax = 1 - k - dx * k, ay = -dy * k;
  g.translate(-0.15, -0.24);
  g.rotate(Math.atan2(ay, ax));
  /* streaming left, the droop turns over to stay downward: gradually (thinner, as if seen at an angle, going straight up
     or down), not in one flip */
  const turn = Math.min(1, Math.max(0.35, Math.abs(ax) * 3));
  g.scale(1, ax < 0 ? -turn : turn);
  g.translate(0.15, 0.24);
}

/* `wind`: the carrier's velocity; the cloth streams the other way, waving faster the faster they go. */
/* each carried flag's eased wind, by team */
const flagWind = new Map<number, { x: number; y: number; at: number }>();

/* (`at`: the cloth's time in seconds, for a picture of one phase: FLAG_SPRITES; else now) */
export function drawFlag(g: CanvasRenderingContext2D, x: number, y: number, team: number, alpha: number, size: number, wind?: { x: number; y: number }, at?: number, bx = 0, by = 0, br = 0) {
  if (TPG) return tpFlag(g, TPG, x, y, team, alpha, size, bx, by, br, CARRY_OUTLINE_ON);
  g.save();
  g.translate(x, y);
  g.scale(size, size);
  g.globalAlpha = alpha;
  if (alpha < 1) {
    g.strokeStyle = teamColor(team);
    g.lineWidth = 0.05;
    g.setLineDash([0.08, 0.07]);
    g.beginPath();
    g.arc(0, 0, 0.38, 0, Math.PI * 2);
    g.stroke();
    g.setLineDash([]);
  }
  /* pole: a shadow at its foot (when it stands on the floor), the pole, a small ball on top */
  if (!wind) {
    g.fillStyle = 'rgba(0,0,0,0.28)';
    g.beginPath();
    g.ellipse(-0.14, 0.41, 0.11, 0.045, 0, 0, Math.PI * 2);
    g.fill();
  }
  /* a dark outline under the pole and its knob, so a white pole still shows on a pale floor */
  g.lineCap = 'round';
  g.strokeStyle = COLORS.halo;
  g.lineWidth = 0.065 + (COLORS.light ? 0.055 : 0.035);
  g.beginPath();
  g.moveTo(-0.18, 0.4);
  g.lineTo(-0.18, -0.4);
  g.stroke();
  g.fillStyle = COLORS.halo;
  g.beginPath();
  g.arc(-0.18, -0.42, 0.045 + (COLORS.light ? 0.03 : 0.018), 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = '#e9eef7';
  g.lineWidth = 0.065;
  g.beginPath();
  g.moveTo(-0.18, 0.4);
  g.lineTo(-0.18, -0.4);
  g.stroke();
  g.fillStyle = '#ffffff';
  g.beginPath();
  g.arc(-0.18, -0.42, 0.045, 0, Math.PI * 2);
  g.fill();
  /* cloth: a slow wave travels from the pole to the free end, bigger toward the end */
  const now = performance.now();
  const t = at ?? now / 1000;
  const N = 8, L = 0.52, top = -0.39, h = 0.3;
  /* the wind eases toward the carrier's motion (about a quarter second), so the cloth swings round instead of
     snapping with every turn */
  if (wind) {
    const w = flagWind.get(team) ?? { x: wind.x, y: wind.y, at: now };
    const a = Math.min(1, (now - w.at) / 250);
    w.x += (wind.x - w.x) * a;
    w.y += (wind.y - w.y) * a;
    w.at = now;
    flagWind.set(team, w);
    wind = { x: w.x, y: w.y };
  }
  const sp = wind ? Math.hypot(wind.x, wind.y) : 0;
  /* flutter builds with speed: barely at a slow roll, fully only near top speed */
  const k = Math.min(1, Math.max(0, (sp - 1) / 6) ** 1.5);
  const freq = 2 + k * 4.5;
  /* the free end sags when there's no wind to hold it out */
  const sag = 1 - k;
  const wave = (u: number) => Math.sin(t * freq - u * 3.6 + x * 1.3) * (0.01 + k * 0.03) * u;
  /* (ALLOC_TRIM) the outline's points in a kept array, not 18 new pairs a flag a frame */
  const pts = ALLOC_TRIM ? flagPts : [];
  let np = 0;
  for (let i = 0; i <= N; i++) {
    const u = i / N;
    pts[np++] = -0.15 + u * L * (1 - 0.06 * sag);
    pts[np++] = top + wave(u) + u * u * 0.07 * sag;
  }
  for (let i = N; i >= 0; i--) {
    const u = i / N;
    /* the free corner droops a touch */
    pts[np++] = -0.15 + u * L * (0.98 - 0.1 * sag);
    pts[np++] = top + h - u * 0.03 + wave(u) + u * u * 0.1 * sag;
  }
  if (wind && CARRY_OUTLINE_ON) {
    g.save();
    if (br > 0) {
      g.beginPath();
      g.rect(-4, -4, 8, 8);
      g.arc((bx - x) / size, (by - y) / size, (br + CARRY_OUTLINE_W) / size, 0, Math.PI * 2);
      g.clip('evenodd');
    }
    if (sp > 0.5) clothTurn(g, wind.x / sp, wind.y / sp, k);
    g.lineJoin = 'round';
    g.beginPath();
    for (let i = 0; i < np; i += 2) g.lineTo(pts[i], pts[i + 1]);
    g.closePath();
    g.strokeStyle = CARRY_OUTLINE;
    g.lineWidth = 0.035 + (2 * CARRY_OUTLINE_W) / size;
    g.stroke();
    g.restore();
  }
  /* stream behind the carrier: turn the cloth about where it meets the pole */
  g.save();
  if (sp > 0.5) clothTurn(g, wind!.x / sp, wind!.y / sp, k);
  /* cloth: lit near the pole, a touch darker toward the loose end */
  const cloth = ALLOC_TRIM ? flagCloth(g, teamColor(team), teamDark(team), L) : g.createLinearGradient(-0.15, 0, -0.15 + L, 0);
  if (!ALLOC_TRIM) {
    cloth.addColorStop(0, lighten(teamColor(team), 0.12));
    cloth.addColorStop(1, teamDark(team));
  }
  g.lineJoin = 'round';
  g.beginPath();
  for (let i = 0; i < np; i += 2) g.lineTo(pts[i], pts[i + 1]);
  g.closePath();
  g.fillStyle = teamColor(team);
  g.strokeStyle = teamDark(team);
  g.lineWidth = 0.035;
  g.fill();
  g.globalAlpha *= 0.55;
  g.fillStyle = cloth;
  g.fill();
  g.globalAlpha /= 0.55;
  /* folds: shade where the cloth turns away */
  g.save();
  g.clip();
  const ga = g.globalAlpha;
  for (let i = 0; i < N; i++) {
    const u = (i + 0.5) / N;
    const slope = Math.cos(t * freq - u * 4.5 + x * 1.3) * (0.35 + 0.65 * k);
    /* (ALLOC_TRIM) white or black at the fold's alpha through globalAlpha, not a new rgba() string each */
    if (ALLOC_TRIM) {
      g.fillStyle = slope > 0 ? '#ffffff' : '#000000';
      g.globalAlpha = ga * (slope > 0 ? 0.16 * slope * u : -0.22 * slope * u);
    } else g.fillStyle = slope > 0 ? `rgba(255,255,255,${0.16 * slope * u})` : `rgba(0,0,0,${-0.22 * slope * u})`;
    g.fillRect(-0.15 + (i / N) * L, top - 0.1, L / N + 0.01, h + 0.2);
  }
  g.globalAlpha = ga;
  g.restore();
  g.stroke();
  g.restore();
  g.restore();
}

/* (BALL_GRAD) a shiny ball's body gradient per color and dark color, round the origin (a CanvasGradient serves any
   context) */
const ballGrads = new Map<string, CanvasGradient>();
function ballGrad(g: CanvasRenderingContext2D, color: string, dark: string) {
  const key = color + dark;
  let gr = ballGrads.get(key);
  if (gr) return gr;
  const R = PHYS.ballRadius;
  gr = g.createRadialGradient(-R * 0.35, -R * 0.4, R * 0.1, 0, 0, R);
  gr.addColorStop(0, lighten(color, 0.35));
  gr.addColorStop(0.6, color);
  gr.addColorStop(1, dark);
  if (ballGrads.size > 64) ballGrads.clear();
  ballGrads.set(key, gr);
  return gr;
}
/* (BALL_SPRITE) how far past its radius a ball drawn from its picture reaches, in the picture's pixels: the half pixel
   of its own soft edge and the one pixel the scaled, smoothed drawImage spreads it by (the arc fill reaches half a
   pixel of the canvas, which the carried flag's outline already keeps off: CARRY_OUTLINE_W). Without it the outline
   covered the faint outermost pixels of a carrier's ball (flag-carrier-pixels-e2e: 1 to 8 of them) */
const BALL_EDGE = 1.5;
/* (BALL_SPRITE) the plain glossy ball's picture: its contact shadow (sh), body and rim, as drawBall draws them */
function ballBase(g: CanvasRenderingContext2D, x: number, y: number, color: string, dark: string, sh: boolean) {
  const R = PHYS.ballRadius;
  g.translate(x, y);
  if (sh) {
    g.translate(0.03, 0.07);
    g.scale(0.95, 0.85);
    g.fillStyle = shadeGrad(g, R);
    g.beginPath();
    g.arc(0, 0, R, 0, Math.PI * 2);
    g.fill();
    g.scale(1 / 0.95, 1 / 0.85);
    g.translate(-0.03, -0.07);
  }
  g.fillStyle = ballGrad(g, color, dark);
  g.beginPath();
  g.arc(0, 0, R, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = withAlpha('#ffffff', 0.18);
  g.lineWidth = 0.035;
  g.beginPath();
  g.arc(0, 0, R - 0.0175, 0, Math.PI * 2);
  g.stroke();
  g.translate(-x, -y);
}
/* a ball's contact shadow round the origin, made once (a CanvasGradient serves any context) */
let ballShade: CanvasGradient | null = null;
function shadeGrad(g: CanvasRenderingContext2D, R: number) {
  const gr = g.createRadialGradient(0, 0, 0, 0, 0, R);
  gr.addColorStop(0, 'rgba(0,0,0,0.3)');
  gr.addColorStop(0.9, 'rgba(0,0,0,0.3)');
  gr.addColorStop(1, 'rgba(0,0,0,0)');
  return gr;
}
/* (pips false: no charge dots under it; a game draws them with the other marks under the ball, ballStack.ts) */
export function drawBall(g: CanvasRenderingContext2D, x: number, y: number, team: number, mine: boolean, flags: number, t: number, roll?: { phase: number; ux: number; uy: number; sa?: number }, skin?: string, vel?: { x: number; y: number }, pips = true) {
  const R = PHYS.ballRadius;
  const color = teamColor(team);
  const tpb = !!TPG && (!skin || skin === 'classic') && tpBall(g, TPG, x, y, team, roll?.sa !== undefined ? roll.sa : TP_FLAT && roll ? Math.atan2(roll.uy, roll.ux) : 0);
  /* a color style (gradient, metallic, neon, hue shift: game/ballStyle.ts) */
  const styled = !tpb && STYLE.gloss ? styledColor(team) : null;
  /* (BALL_SPRITE) the plain glossy ball's shadow, body and rim are one picture made once per color and scale */
  const spr = BALL_S > 0 && !tpb && !styled && STYLE.gloss && BALL_GRAD;
  if (spr) {
    const dark = teamDark(team), sh = STYLE.ballShadow && !FAST;
    spriteAt(g, featSprite(`ball|${color}|${dark}|${sh ? 1 : 0}|${spriteSk(BALL_S)}`, BALL_S, (h) => ballBase(h, 0.5, 0.5, color, dark, sh)), x - 0.5, y - 0.5);
  } else if (!tpb && STYLE.ballShadow && !FAST) {
    /* tucked under the ball, a sliver showing at its lower right; soft at its rim, so on a light floor that sliver
       fades into the floor instead of a hard grey step round the edge */
    g.translate(x + 0.03, y + 0.07);
    g.scale(0.95, 0.85);
    g.fillStyle = ballShade ??= shadeGrad(g, R);
    g.beginPath();
    g.arc(0, 0, R, 0, Math.PI * 2);
    g.fill();
    g.scale(1 / 0.95, 1 / 0.85);
    g.translate(-(x + 0.03), -(y + 0.07));
  }
  if (tpb) {
    /* the pack's ball, drawn above */
  } else if (styled) {
    fillStyled(g, x, y, R, styled, t, !FAST && STYLE.ballShadow);
    g.strokeStyle = withAlpha('#ffffff', 0.18);
    g.lineWidth = 0.035;
    g.beginPath();
    g.arc(x, y, R - 0.0175, 0, Math.PI * 2);
    g.stroke();
    if (skin && skin !== 'classic') drawSkin(g, x, y, R, team, skin, roll?.phase ?? 0, t, roll);
    else if (roll) drawRoll(g, x, y, R, team, roll);
    g.fillStyle = 'rgba(255,255,255,0.42)';
    g.beginPath();
    g.ellipse(x - R * 0.32, y - R * 0.42, R * 0.34, R * 0.2, -0.5, 0, Math.PI * 2);
    g.fill();
  } else if (STYLE.gloss) {
    if (spr) {
      /* (drawn above) */
    } else if (BALL_GRAD) {
      /* (made once per color round the origin; the context moved to the ball for the fill) */
      g.translate(x, y);
      g.fillStyle = ballGrad(g, color, teamDark(team));
      g.beginPath();
      g.arc(0, 0, R, 0, Math.PI * 2);
      g.fill();
      g.translate(-x, -y);
    } else {
      const grad = g.createRadialGradient(x - R * 0.35, y - R * 0.4, R * 0.1, x, y, R);
      grad.addColorStop(0, lighten(color, 0.35));
      grad.addColorStop(0.6, color);
      grad.addColorStop(1, teamDark(team));
      g.fillStyle = grad;
      g.beginPath();
      g.arc(x, y, R, 0, Math.PI * 2);
      g.fill();
    }
    /* rims sit just inside the edge so a ball never looks bigger than it is */
    if (!spr) {
      g.strokeStyle = withAlpha('#ffffff', 0.18);
      g.lineWidth = 0.035;
      g.beginPath();
      g.arc(x, y, R - 0.0175, 0, Math.PI * 2);
      g.stroke();
    }
    if (skin && skin !== 'classic') drawSkin(g, x, y, R, team, skin, roll?.phase ?? 0, t, roll);
    else if (roll) drawRoll(g, x, y, R, team, roll, spr);
    /* specular highlight */
    g.fillStyle = 'rgba(255,255,255,0.42)';
    g.beginPath();
    g.ellipse(x - R * 0.32, y - R * 0.42, R * 0.34, R * 0.2, -0.5, 0, Math.PI * 2);
    g.fill();
  } else {
    g.fillStyle = color;
    g.beginPath();
    g.arc(x, y, R, 0, Math.PI * 2);
    g.fill();
    if (skin && skin !== 'classic') drawSkin(g, x, y, R, team, skin, roll?.phase ?? 0, t, roll);
    else if (roll) drawRoll(g, x, y, R, team, roll);
    g.strokeStyle = teamDark(team);
    g.lineWidth = 0.06;
    g.beginPath();
    g.arc(x, y, R - 0.03, 0, Math.PI * 2);
    g.stroke();
  }
  /* Powerups show inside the ball only, so its edge is always exactly where it can touch and be touched. Their marks
     sit on the ball's surface and turn over with it as it rolls. */
  if (flags & (BF_HUNTER | BF_BLAST | BF_GRIP)) {
    const rl = roll ?? { phase: t * 2, ux: 1, uy: 0 };
    g.save();
    g.beginPath();
    g.arc(x, y, R, 0, Math.PI * 2);
    g.clip();
    if (flags & BF_BLAST) {
      /* Rolling Bomb: hot from the rim inward, pulsing, with glowing seams rolling over it */
      const p = 0.5 + 0.5 * Math.sin(t * 10);
      const gr = g.createRadialGradient(x, y, R * 0.35, x, y, R);
      gr.addColorStop(0, 'rgba(255,138,61,0)');
      gr.addColorStop(1, `rgba(255,138,61,${0.35 + p * 0.35})`);
      g.fillStyle = gr;
      g.fillRect(x - R, y - R, R * 2, R * 2);
      const seams = [0.5, -0.5, 0];
      for (const tilt of seams) seam(g, x, y, R * 0.97, rl, tilt, 0, (face) => `rgba(40,8,0,${0.55 * face})`, 0.095);
      for (const tilt of seams) seam(g, x, y, R * 0.97, rl, tilt, 0, (face) => `rgba(255,${190 + 50 * p | 0},${90 + 60 * p | 0},${0.95 * face})`, 0.05);
      g.lineWidth = 0.075;
      g.strokeStyle = 'rgba(30,6,0,0.6)';
      g.beginPath();
      g.arc(x, y, R - 0.07, 0, Math.PI * 2);
      g.stroke();
      g.lineWidth = 0.045;
      g.strokeStyle = `rgba(255,${150 + 80 * p | 0},60,${0.75 + 0.25 * p})`;
      g.beginPath();
      g.arc(x, y, R - 0.07, 0, Math.PI * 2);
      g.stroke();
    }
    if (flags & BF_HUNTER) {
      /* TagBall: a pulsing lime rim and electric seams that roll and crackle (dark under the lime so it reads
         on light packs too) */
      const p = 0.5 + 0.5 * Math.sin(t * 9);
      const gr = g.createRadialGradient(x, y, R * 0.3, x, y, R);
      gr.addColorStop(0, withAlpha(COLORS.hunter, 0));
      gr.addColorStop(0.7, withAlpha(COLORS.hunter, 0.12 + p * 0.1));
      gr.addColorStop(1, withAlpha(COLORS.hunter, 0.55 + p * 0.3));
      g.fillStyle = gr;
      g.fillRect(x - R, y - R, R * 2, R * 2);
      /* a cage of green lines: seams round two crossing axes (so they don't all meet in one knot), crackling */
      const across = { phase: rl.phase, ux: -rl.uy, uy: rl.ux };
      const cage: [typeof rl, number][] = [[rl, 0.75], [rl, -0.75], [rl, 0], [across, 0.75], [across, -0.75]];
      for (const [fr, tilt] of cage) seam(g, x, y, R * 0.97, fr, tilt, t, (face) => `rgba(10,30,0,${0.45 * face})`, 0.075);
      for (const [fr, tilt] of cage) seam(g, x, y, R * 0.97, fr, tilt, t, (face) => withAlpha(COLORS.hunter, face), 0.045);
    }
    if (flags & BF_GRIP) {
      /* Juke Juice: no tint over the ball (it muddied the skin); the glow outside and these bubbles show it */
      /* fizz bubbles on the surface, tumbling as it rolls */
      for (let i = 0; i < 10; i++) {
        const zz = 1 - (2 * (i + 0.5)) / 10, rr = Math.sqrt(1 - zz * zz), th = i * 2.39996 + Math.sin(t * 3 + i) * 0.15;
        const pt = onBall(x, y, R * 0.92, rl, rr * Math.cos(th), rr * Math.sin(th), zz);
        if (pt.face <= 0.05) continue;
        g.fillStyle = withAlpha(COLORS.grip, 0.75 * pt.face);
        g.beginPath();
        g.arc(pt.x, pt.y, (0.035 + (i % 3) * 0.014) * (0.5 + 0.5 * pt.face), 0, Math.PI * 2);
        g.fill();
      }
    }
    g.restore();
    if (flags & BF_BLAST) {
      /* a quick, faint orange flicker just outside the ball (outside, so the ball's own edge stays crisp) */
      const bp = 0.5 + 0.5 * Math.sin(t * 10);
      const halo = g.createRadialGradient(x, y, R * 1.02, x, y, R * 1.3);
      halo.addColorStop(0, `rgba(255,120,40,${0.3 + bp * 0.25})`);
      halo.addColorStop(1, 'rgba(255,120,40,0)');
      g.fillStyle = halo;
      g.beginPath();
      g.arc(x, y, R * 1.3, 0, Math.PI * 2);
      g.arc(x, y, R * 1.02, 0, Math.PI * 2, true);
      g.fill();
    }
    if (flags & BF_GRIP) {
      const jp = 0.5 + 0.5 * Math.sin(t * 4);
      const halo = g.createRadialGradient(x, y, R * 1.02, x, y, R * 1.24);
      halo.addColorStop(0, withAlpha(COLORS.grip, 0.32 + jp * 0.1));
      halo.addColorStop(1, withAlpha(COLORS.grip, 0));
      g.fillStyle = halo;
      g.beginPath();
      g.arc(x, y, R * 1.24, 0, Math.PI * 2);
      g.arc(x, y, R * 1.02, 0, Math.PI * 2, true);
      g.fill();
    }
  }
  if (flags >>> 9) drawPowerMarks(g, x, y, R, flags, t, pips);
  if (flags & BF_STUN) drawStunned(g, x, y, R, t);
  if (flags & BF_FROZEN) drawFrozen(g, x, y, R, t);
  const flag = flags & BF_RED_FLAG ? TEAM_RED : flags & BF_BLUE_FLAG ? TEAM_BLUE : flags & BF_NEUTRAL_FLAG ? 0 : -1;
  /* (the ball's own pixels stay as they were: the carried flag's outline keeps off it, drawFlag's bx, by, br; a ball
     from its picture reaches further, BALL_EDGE) */
  if (flag >= 0) drawFlag(g, x + 0.3, y - 0.42, flag, 1, 0.9, vel, undefined, x, y, spr ? R + BALL_EDGE / BALL_S : R);
}

/* A 3D view's ball texture (game/view3d): the ball as seen from straight above, flat (the 3D lights shade it), filling
   a px × px canvas so the sphere's top and bottom halves both show it. The pack's ball, or the skin, or the team color
   with its rolling band. */
/* Show keys (replays): a ball's four arrows under it, pressed ones lit, for a ball drawn at (x, y) with radius r (pixels,
   on a context with no transform). The 2D view and the 3D overlay (at each ball's projected point) both draw these. */
export function drawKeyArrows(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, keys: number) {
  const a = Math.max(3.5, r * 0.26), gap = a * 1.45;
  const cx = x, cy = y + r + gap + a * 1.6;
  ctx.save();
  ctx.lineJoin = 'round';
  for (const [bit, dx, dy] of [[1, 0, -1], [2, 0, 1], [4, -1, 0], [8, 1, 0]] as const) {
    const on = (keys & bit) !== 0;
    const tx = cx + dx * gap, ty = cy + dy * gap;
    /* a small triangle pointing out */
    const px = -dy, py = dx;
    ctx.beginPath();
    ctx.moveTo(tx + dx * a, ty + dy * a);
    ctx.lineTo(tx - dx * a * 0.2 + px * a, ty - dy * a * 0.2 + py * a);
    ctx.lineTo(tx - dx * a * 0.2 - px * a, ty - dy * a * 0.2 - py * a);
    ctx.closePath();
    ctx.globalAlpha = on ? 1 : 0.22;
    ctx.fillStyle = on ? '#fff3c4' : '#ffffff';
    ctx.lineWidth = Math.max(1.5, a * 0.28);
    ctx.strokeStyle = 'rgba(8, 11, 20, 0.85)';
    ctx.stroke();
    ctx.fill();
  }
  ctx.restore();
}

/* A ball shape (shared/shapes.ts): the ball's art (skin, pack ball, powerup marks) drawn big enough to cover the shape,
   turned with it and cut to its outline, then the outline in the team's dark color; a flag carried stays upright above.
   The art keeps still on the shape (no rolling bands): the shape's own turning shows it moving. */
const STILL_LOOK = { phase: 0.6, ux: 1, uy: 0 };
const CARRY_FLAGS = BF_RED_FLAG | BF_BLUE_FLAG | BF_NEUTRAL_FLAG;
function ballShapePath(g: CanvasRenderingContext2D, shape: number, r: number) {
  const o = SHAPES[shape].outline;
  g.beginPath();
  o.forEach(([x, y], i) => (i ? g.lineTo(x * r, y * r) : g.moveTo(x * r, y * r)));
  g.closePath();
}
/* Stomp's squash: how long, and how flat at first */
const SQUASH_MS = 320;
const SQUASH_MAX = 0.42;
/* (Box movement, shared/boxy.ts: the box squashes and stretches from its bottom, game/boxyArt.ts; id: the ball's) */
function drawShapedBall(g: CanvasRenderingContext2D, shape: number, ang: number, x: number, y: number, team: number, mine: boolean, flags: number, t: number, skin?: string, vel?: { x: number; y: number }, id?: number, pips = true) {
  const R = PHYS.ballRadius, S = SHAPES[shape];
  if (!S?.outline.length) return drawBall(g, x, y, team, mine, flags, t, STILL_LOOK, skin, vel, pips);
  g.save();
  g.translate(x, y);
  if (shape === SHAPE_BOX && id !== undefined && vel) {
    const k = boxLook(id, vel.y), hb = S.reach * R * Math.SQRT1_2;
    g.translate(0, hb);
    g.scale(k.sx, k.sy);
    g.translate(0, -hb);
  }
  g.rotate(ang);
  if (STYLE.ballShadow && !FAST) {
    g.save();
    g.translate(0.03 * Math.cos(ang) + 0.07 * Math.sin(ang), 0.07 * Math.cos(ang) - 0.03 * Math.sin(ang));
    ballShapePath(g, shape, R * 0.98);
    g.fillStyle = 'rgba(0,0,0,0.3)';
    g.fill();
    g.restore();
  }
  g.save();
  ballShapePath(g, shape, R);
  g.clip();
  /* (a touch past its farthest point, so the art's own rim stays outside the cut) */
  const k = S.reach * 1.12;
  g.scale(k, k);
  drawBall(g, 0, 0, team, mine, flags & ~CARRY_FLAGS, t, STILL_LOOK, skin, undefined, pips);
  g.restore();
  ballShapePath(g, shape, R - 0.02);
  g.lineJoin = 'round';
  g.lineWidth = 0.05;
  g.strokeStyle = teamDark(team);
  g.stroke();
  g.strokeStyle = withAlpha('#ffffff', 0.2);
  g.lineWidth = 0.02;
  ballShapePath(g, shape, R - 0.055);
  g.stroke();
  g.restore();
  const flag = flags & BF_RED_FLAG ? TEAM_RED : flags & BF_BLUE_FLAG ? TEAM_BLUE : flags & BF_NEUTRAL_FLAG ? 0 : -1;
  /* (the ball's own pixels stay as they were: the carried flag's outline keeps off it, drawFlag's bx, by, br) */
  if (flag >= 0) drawFlag(g, x + 0.3, y - 0.42, flag, 1, 0.9, vel, undefined, x, y, R);
}

export function paintBall3d(g: CanvasRenderingContext2D, px: number, team: number, skin: string | undefined, t = 0) {
  const R = PHYS.ballRadius;
  g.save();
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, px, px);
  g.setTransform(px / (2 * R), 0, 0, px / (2 * R), px / 2, px / 2);
  g.fillStyle = teamColor(team);
  g.fillRect(-R, -R, 2 * R, 2 * R);
  TPG = tpSheets(packId);
  try {
    const tpb = !!TPG && (!skin || skin === 'classic') && tpBall(g, TPG, 0, 0, team, 0);
    if (!tpb) {
      const still = { phase: 0, ux: 1, uy: 0 };
      if (skin && skin !== 'classic') drawSkin(g, 0, 0, R, team, skin, 0, t, still);
      else drawRoll(g, 0, 0, R, team, still);
      g.strokeStyle = teamDark(team);
      g.lineWidth = 0.05;
      g.beginPath();
      g.arc(0, 0, R - 0.025, 0, Math.PI * 2);
      g.stroke();
    }
  } finally {
    TPG = null;
    g.restore();
  }
}

/* Paralyzed (the shock floor): the ball goes pale and yellow sparks crackle round its rim, jumping a few times a
   second so it reads as live current, not a ring. */
function drawStunned(g: CanvasRenderingContext2D, x: number, y: number, R: number, t: number) {
  g.save();
  g.beginPath();
  g.arc(x, y, R, 0, Math.PI * 2);
  g.clip();
  g.fillStyle = 'rgba(220,235,255,0.32)';
  g.fillRect(x - R, y - R, R * 2, R * 2);
  g.restore();
  const frame = Math.floor(t * 14);
  let h = (frame * 2654435761) >>> 0;
  const rnd = () => ((h = (h * 1103515245 + 12345) >>> 0) % 1000) / 1000;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  for (let k = 0; k < 3; k++) {
    const a0 = rnd() * Math.PI * 2, span = 0.9 + rnd() * 0.8;
    const pts: [number, number][] = [];
    for (let i = 0; i <= 5; i++) {
      const a = a0 + (span * i) / 5, r = R * (1.06 + (i % 2 ? 0.14 : 0) + rnd() * 0.06);
      pts.push([x + Math.cos(a) * r, y + Math.sin(a) * r]);
    }
    for (const [col, w] of [['rgba(255,225,74,0.35)', 0.1], ['#fff3a0', 0.035]] as const) {
      g.strokeStyle = col;
      g.lineWidth = w;
      g.beginPath();
      g.moveTo(pts[0][0], pts[0][1]);
      for (const p of pts.slice(1)) g.lineTo(p[0], p[1]);
      g.stroke();
    }
  }
}

/* Frozen solid (a Freeze Bomb): the ball sits inside a square block of ice, drawn on a pixel grid so it stays crisp:
   pale see-through ice, a light bevel top and left and a deep one bottom and right, a hard two-tone outline, frost
   pixels nibbling the edges and corners, and a glint. t = 0 (Fewer effects, previews) holds the glint still. */
function drawFrozen(g: CanvasRenderingContext2D, x: number, y: number, R: number, t: number) {
  /* one ice pixel, and the block's half-size in them (just bigger than the ball) */
  const P = R / 10, n = 12, h = n * P;
  const X = (i: number) => x - h + i * P, Y = (j: number) => y - h + j * P;
  const px = (i: number, j: number, w = 1, hh = 1) => g.fillRect(X(i), Y(j), w * P, hh * P);
  const N = n * 2;
  g.save();
  /* the ice itself: see-through, so the ball (and its team) still shows */
  g.fillStyle = 'rgba(178,232,255,0.42)';
  px(1, 1, N - 2, N - 2);
  /* bevels: light along the top and left, deep along the bottom and right */
  g.fillStyle = 'rgba(240,252,255,0.62)';
  px(1, 1, N - 2, 2);
  px(1, 3, 2, N - 5);
  g.fillStyle = 'rgba(70,150,205,0.5)';
  px(3, N - 3, N - 4, 2);
  px(N - 3, 3, 2, N - 6);
  /* outline: dark ice outside, a bright line inside it; the corners cut so it reads as a block, not a box */
  g.fillStyle = 'rgba(28,86,128,0.9)';
  px(1, 0, N - 2, 1); px(1, N - 1, N - 2, 1); px(0, 1, 1, N - 2); px(N - 1, 1, 1, N - 2);
  g.fillStyle = '#eafcff';
  px(2, 1, N - 4, 1); px(1, 2, 1, N - 4);
  g.fillStyle = 'rgba(160,225,255,0.95)';
  px(2, N - 2, N - 4, 1); px(N - 2, 2, 1, N - 4);
  /* frost: white pixels nibbling in along every edge, thicker at the corners (a fixed pattern, so it doesn't crawl) */
  g.fillStyle = 'rgba(255,255,255,0.85)';
  for (let i = 2; i < N - 2; i++) {
    const k = (i * 2654435761) >>> 0;
    if (k % 5 < 2) px(i, 2 + ((k >>> 3) & 1));
    if ((k >>> 5) % 5 < 2) px(i, N - 3 - ((k >>> 8) & 1));
    if ((k >>> 11) % 5 < 2) px(2 + ((k >>> 13) & 1), i);
    if ((k >>> 16) % 5 < 2) px(N - 3 - ((k >>> 19) & 1), i);
  }
  for (const [ci, cj, di, dj] of [[2, 2, 1, 1], [N - 3, 2, -1, 1], [2, N - 3, 1, -1], [N - 3, N - 3, -1, -1]] as const) {
    px(ci, cj); px(ci + di, cj); px(ci, cj + dj);
  }
  /* a glint across the top left: two short diagonal strokes of pixels */
  g.fillStyle = 'rgba(255,255,255,0.9)';
  for (let k = 0; k < 4; k++) px(5 + k, 8 - k);
  for (let k = 0; k < 2; k++) px(5 + k, 11 - k);
  /* and a sparkle that comes and goes (still at t = 0) */
  const tw = t ? 0.5 + 0.5 * Math.sin(t * 3.1 + x * 1.7 + y) : 0.6;
  if (tw > 0.35) {
    g.globalAlpha = Math.min(1, (tw - 0.35) * 2);
    g.fillStyle = '#ffffff';
    px(N - 7, 4); px(N - 8, 5); px(N - 7, 5); px(N - 6, 5); px(N - 7, 6);
  }
  g.restore();
}

/* A point on a ball's surface, given as (along, across, toward-you) in the ball's own frame, after the ball has
 rolled `phase` radians along (ux, uy). Returns where it lands on screen and how squarely it faces you (0 to 1). */
function onBall(x: number, y: number, R: number, roll: { phase: number; ux: number; uy: number }, a: number, b: number, c: number) {
  const cs = Math.cos(roll.phase), sn = Math.sin(roll.phase);
  /* rolling forward carries the top of the ball toward the direction of travel */
  const a2 = a * cs + c * sn, c2 = c * cs - a * sn;
  return { x: x + R * (a2 * roll.ux - b * roll.uy), y: y + R * (a2 * roll.uy + b * roll.ux), face: Math.max(0, c2) };
}

/* A seam: a great circle around the ball, tilted `tilt` radians off the line of travel, drawn on the side facing
 you. `crackle` > 0 jitters it like electricity. */
function seam(g: CanvasRenderingContext2D, x: number, y: number, R: number, roll: { phase: number; ux: number; uy: number }, tilt: number, crackle: number, color: (face: number) => string, width: number) {
  const N = 48;
  let prev: { x: number; y: number; face: number } | null = null;
  /* flat ends so the short pieces join into one smooth line */
  g.lineCap = 'butt';
  g.lineWidth = width;
  for (let i = 0; i <= N; i++) {
    const th = (i / N) * Math.PI * 2;
    const j = crackle ? Math.sin(crackle * 31 + i * 7.3) * 0.06 * Math.sin(crackle * 17 + i) : 0;
    /* a circle in the along/toward-you plane, turned about the along axis by `tilt` */
    const a = Math.cos(th), r = Math.sin(th);
    const pt = onBall(x, y, R * (1 + j), roll, a, r * Math.sin(tilt), r * Math.cos(tilt));
    if (prev && pt.face > 0.02 && prev.face > 0.02) {
      g.strokeStyle = color((pt.face + prev.face) / 2);
      g.beginPath();
      g.moveTo(prev.x, prev.y);
      g.lineTo(pt.x, pt.y);
      g.stroke();
    }
    prev = pt;
  }
}

const CELL_NEAR = 4;
/* a game frame's plan (cellPlan) for its canvas CELL_G: 0 not in a game frame, 1 squares, 2 sharp for the CELL_K balls
   at cellX, cellY (nearest first; a ball is drawn at its own place) */
let CELL_GAME = 0, CELL_K = 0, CELL_G: CanvasRenderingContext2D | null = null;
const cellD2 = new Float64Array(CELL_NEAR), cellX = new Float64Array(CELL_NEAR), cellY = new Float64Array(CELL_NEAR), cellV = new Float64Array(CELL_NEAR);
function cellPlan(g: CanvasRenderingContext2D, sharp: boolean, balls: readonly { x: number; y: number; vx?: number; vy?: number; flags: number }[], cx: number, cy: number, x0: number, y0: number, x1: number, y1: number) {
  CELL_GAME = sharp ? 2 : 1;
  CELL_G = g;
  if (!sharp) return;
  if (SHARP_CELLS) cellPace();
  /* the CELL_NEAR nearest live balls in view, kept sorted by squared distance */
  let k = 0;
  for (const b of balls) {
    if (!(b.flags & BF_ALIVE) || b.x < x0 || b.x > x1 || b.y < y0 || b.y > y1) continue;
    const d2 = (b.x - cx) ** 2 + (b.y - cy) ** 2;
    if (k === CELL_NEAR && d2 >= cellD2[k - 1]) continue;
    let i = k < CELL_NEAR ? k++ : k - 1;
    while (i > 0 && cellD2[i - 1] > d2) { cellD2[i] = cellD2[i - 1]; cellX[i] = cellX[i - 1]; cellY[i] = cellY[i - 1]; cellV[i] = cellV[i - 1]; i--; }
    cellD2[i] = d2; cellX[i] = b.x; cellY[i] = b.y; cellV[i] = Math.hypot(b.vx ?? 0, b.vy ?? 0);
  }
  CELL_K = k;
}
const cellPlanEnd = () => { CELL_GAME = 0; CELL_G = null; };
/* Going down when frames are slow (SHARP_CELLS): over each 60 frames of a game, more than 1 in 5 frames apart by over
   20 ms steps one level down (0: the CELL_NEAR nearest sharp, 1: yours only, 2: none); 600 frames in a row with no more
   than 1 in 20 slow step one back up. Gaps over 200 ms (a hidden tab, a hitch) aren't counted. */
let cellLevel = 0, cellLast = 0, cellN = 0, cellSlow = 0, cellCalm = 0;
function cellPace() {
  const now = performance.now(), dt = now - cellLast;
  cellLast = now;
  if (dt > 200) return;
  cellN++;
  if (dt > 20) cellSlow++;
  if (cellN < 60) return;
  if (cellSlow * 5 > cellN) { if (cellLevel < 2) cellLevel++; cellCalm = 0; }
  else if (cellSlow * 20 <= cellN) { cellCalm += cellN; if (cellCalm >= 600 && cellLevel > 0) { cellLevel--; cellCalm = 0; } }
  else cellCalm = 0;
  cellN = cellSlow = 0;
}

/* Unlockable ball skins: patterns inside the ball, over the team color, turning as the ball rolls. */
function drawSkin(g: CanvasRenderingContext2D, x: number, y: number, R: number, team: number, skin: string, spin: number, _t: number, roll?: { phase: number; ux: number; uy: number }) {
  drawPlainSkin(g, x, y, R, teamDark(team), skin, roll ?? { phase: spin, ux: 1, uy: 0 });
}

/* Two faint bands that turn over the ball in the direction it travels, at the speed it rolls. */
/* (open: no clip to the ball, BALL_SPRITE's way: a band reaches past the rim by at most 1.3% of the radius, where it is
   thinnest, under a third of a pixel at the default zoom; a clip is a mask a ball, the costliest part of a ball drawn
   without a GPU) */
function drawRoll(g: CanvasRenderingContext2D, x: number, y: number, R: number, team: number, r: { phase: number; ux: number; uy: number }, open = false) {
  if (!open) {
    g.save();
    g.beginPath();
    g.arc(x, y, R, 0, Math.PI * 2);
    g.clip();
  }
  g.fillStyle = withAlpha(teamDark(team), 0.32);
  const ang = Math.atan2(r.uy, r.ux);
  for (let k = 0; k < 2; k++) {
    const th = r.phase + k * Math.PI;
    const c = Math.cos(th);
    if (c <= 0.05) continue;
    const off = Math.sin(th) * R;
    const span = Math.sqrt(Math.max(0, 1 - (off / R) ** 2)) * R;
    g.beginPath();
    g.ellipse(x + r.ux * off, y + r.uy * off, R * 0.16 * c, span * 0.98, ang, 0, Math.PI * 2);
    g.fill();
  }
  if (!open) g.restore();
}

/* Rally's ball: off-white with seams that roll as it moves; Boostball's (soccer: px per tile, 0 for the rest) a soccer
   ball, its baked frames picked by how far it has rolled (soccerArt.ts). */
/* (r: its own radius, Boostball's big ball; z: its height, drawn a touch bigger with its shadow left on the floor) */
/* (panels: Rally (small ball)'s, shared/kick.ts RALLY_SMALL: the same ball with its three seam panels filled orange, so it
   reads as the other ball at a glance) */
function drawPuck(g: CanvasRenderingContext2D, x: number, y0: number, r?: number, z = 0, shell = false, soccer = 0, panels = false) {
  const R0 = r ?? PHYS.puckRadius;
  /* (in an arena with a ceiling it goes 11 tiles up: a gentler growth and the shadow kept close under it) */
  const hz = shell ? Math.min(11, Math.max(0, z)) : Math.min(4, Math.max(0, z));
  const R = R0 * (1 + hz * (shell ? 0.045 : 0.07));
  const so = shell ? Math.min(1, hz * 0.09) : hz;
  if (soccer) {
    drawSoccerShadow(g, x + 0.08 + so * 0.25, y0 + 0.22 + so * 0.35, R0 * 0.97, R0 * 0.82, (shell ? Math.max(0.1, 0.3 - hz * 0.018) : 0.3 - hz * 0.04));
    if (shell && hz > 1.5) {
      g.strokeStyle = `rgba(255,255,255,${Math.min(0.55, hz * 0.05)})`;
      g.lineWidth = 0.07;
      g.beginPath();
      g.arc(x, y0, R + 0.15, 0, Math.PI * 2);
      g.stroke();
    }
    const st = soccerRollOf(g, x, y0), k = rollTo(st, x, y0, R0);
    drawSoccer(g, x, y0, R, soccer, k, st.ux, st.uy, R0);
    return;
  }
  g.fillStyle = `rgba(0,0,0,${shell ? Math.max(0.1, 0.3 - hz * 0.018) : 0.3 - hz * 0.04})`;
  g.beginPath();
  g.ellipse(x + 0.08 + so * 0.25, y0 + 0.22 + so * 0.35, R0 * 0.97, R0 * 0.82, 0, 0, Math.PI * 2);
  g.fill();
  if (shell && hz > 1.5) {
    g.strokeStyle = `rgba(255,255,255,${Math.min(0.55, hz * 0.05)})`;
    g.lineWidth = 0.07;
    g.beginPath();
    g.arc(x, y0, R + 0.15, 0, Math.PI * 2);
    g.stroke();
  }
  const y = y0;
  const grad = g.createRadialGradient(x - R * 0.35, y - R * 0.4, R * 0.1, x, y, R);
  grad.addColorStop(0, '#ffffff');
  grad.addColorStop(0.65, '#ece6d6');
  grad.addColorStop(1, '#a9a18c');
  g.fillStyle = grad;
  g.beginPath();
  g.arc(x, y, R, 0, Math.PI * 2);
  g.fill();
  g.save();
  g.beginPath();
  g.arc(x, y, R, 0, Math.PI * 2);
  g.clip();
  const roll = (x + y) * 1.3;
  if (panels) {
    g.fillStyle = 'rgba(236,112,36,0.88)';
    for (let i = 0; i < 3; i++) {
      const a = roll + (i * Math.PI * 2) / 3;
      g.beginPath();
      g.ellipse(x + Math.cos(a) * R * 0.55, y + Math.sin(a) * R * 0.55, R * 0.7, R * 0.28, a + Math.PI / 2, 0, Math.PI * 2);
      g.fill();
    }
  }
  g.strokeStyle = 'rgba(120,110,90,0.55)';
  g.lineWidth = 0.06;
  for (let i = 0; i < 3; i++) {
    const a = roll + (i * Math.PI * 2) / 3;
    g.beginPath();
    g.ellipse(x + Math.cos(a) * R * 0.55, y + Math.sin(a) * R * 0.55, R * 0.7, R * 0.28, a + Math.PI / 2, 0, Math.PI * 2);
    g.stroke();
  }
  g.restore();
  g.strokeStyle = 'rgba(80,72,55,0.6)';
  g.lineWidth = 0.05;
  g.beginPath();
  g.arc(x, y, R, 0, Math.PI * 2);
  g.stroke();
}

/* A mars ball (constants.ts MARS_ID0): the rally ball's size, drawn as our own heavy ball: brushed steel, a band
   round it that rolls with it, and a firm outline so it never reads as a player */
export function drawMarsBall(g: CanvasRenderingContext2D, x: number, y: number) {
  const R = PHYS.puckRadius;
  g.fillStyle = 'rgba(0,0,0,0.34)';
  g.beginPath();
  g.ellipse(x + 0.1, y + 0.24, R * 0.97, R * 0.82, 0, 0, Math.PI * 2);
  g.fill();
  const grad = g.createRadialGradient(x - R * 0.35, y - R * 0.4, R * 0.08, x, y, R);
  grad.addColorStop(0, '#eef1f5');
  grad.addColorStop(0.45, '#a3abb7');
  grad.addColorStop(1, '#4a515c');
  g.fillStyle = grad;
  g.beginPath();
  g.arc(x, y, R, 0, Math.PI * 2);
  g.fill();
  g.save();
  g.beginPath();
  g.arc(x, y, R, 0, Math.PI * 2);
  g.clip();
  const a = (x - y) * 1.1;
  g.strokeStyle = 'rgba(40,46,56,0.55)';
  g.lineWidth = 0.13;
  g.beginPath();
  g.ellipse(x + Math.cos(a) * R * 0.25, y + Math.sin(a) * R * 0.25, R * 1.02, R * 0.36, a + Math.PI / 2, 0, Math.PI * 2);
  g.stroke();
  g.strokeStyle = 'rgba(255,255,255,0.18)';
  g.lineWidth = 0.04;
  g.stroke();
  g.restore();
  g.strokeStyle = 'rgba(30,34,42,0.85)';
  g.lineWidth = 0.07;
  g.beginPath();
  g.arc(x, y, R, 0, Math.PI * 2);
  g.stroke();
}

interface LabelArt { c: HTMLCanvasElement; total: number; flairW: number; pad: number; top: number; s?: Sprite }
/* how long a powerup word floats over a ball (Renderer.puWord) */
const PU_WORD_MS = 1600;
const labelCache = new Map<string, LabelArt>();
/* (DRAW_BACKEND: the label's picture kept by the backend, its measures with it) */
const labelGet = (key: string): LabelArt | undefined => (DRAW_BACKEND ? (BE.find(SP_LABEL, key)?.meta as LabelArt | undefined) : labelCache.get(key));
const LABEL_PAD = 8, LABEL_TOP = 18, LABEL_BOT = 14;
/* cached labels wait for Inter, so they never keep a fallback font */
let labelFontOk = false;
const labelFontReady = () => labelFontOk || (labelFontOk = typeof document === 'undefined' || !document.fonts || document.fonts.check('500 12px "Inter Variable"'));

/* (shared/clientPerfLive.ts LABEL_MEMO) a label's parts per player record and scale */
interface LabelMemo {
  u: number; rev: number; flags: number; stroke: string; dim: string; pack: string; fontOk: boolean;
  name: string; level: string; gemId: string | null; flairId: string | null; flairDone: boolean; botHead?: HTMLCanvasElement;
  tag: string; nameFont: string; plus: boolean; fill: string; live: boolean; below: boolean; key: string; art?: LabelArt;
  bake?: LabelBake;
}
/* (LABEL_BAKE) a label's picture with its still flair painted in: drawn at (left + ox, y + oy); fk names the flair, ink
   the pack's effect ink it was painted with */
interface LabelBake { c: HTMLCanvasElement; s?: Sprite; ox: number; oy: number; fk: string; ink: string }
const bakeCache = new Map<string, LabelBake>();
function labelBaked(m: LabelMemo, art: LabelArt, flair: HTMLImageElement | HTMLCanvasElement, fk: string, apart: boolean, u: number, fs: number, FL: number): LabelBake {
  const ink = COLORS.fxInk ?? '';
  const was = m.bake;
  if (was && was.fk === fk && was.ink === ink && !was.s?.dead) return was;
  const key = `${m.key}\n${fk}\n${ink}\n${apart ? 1 : 0}`;
  let bk = DRAW_BACKEND ? (BE.find(SP_LABEL, key)?.meta as LabelBake | undefined) : bakeCache.get(key);
  if (!bk || bk.s?.dead) {
    /* where the live path draws them, from the label's (left, y): the name's picture at (lx0, ly0), the flair's px-square
       at (fdx, fdy); the name keeps its exact spot in the picture (a whole-pixel offset a, b), the flair is rounded */
    const lx0 = (apart ? 0 : art.flairW) - art.pad * u, ly0 = -art.top * u;
    const px = Math.max(1, Math.round(apart ? FL : LT.flairOver * u));
    const fdx = (apart ? -(FL / 2 + LT.nameDx * u) : LT.flairOverDx * u) - px / 2;
    const fdy = (apart ? FL / 2 - fs * 0.36 - LT.nameDy * u : LT.flairOverDy * u) - px;
    const a = Math.max(0, Math.ceil(lx0 - fdx)), b = Math.max(0, Math.ceil(ly0 - fdy));
    const fx = Math.round(a + fdx - lx0), fy = Math.round(b + fdy - ly0);
    const w = Math.max(a + art.c.width, fx + px), h = Math.max(b + art.c.height, fy + px);
    const fpic = DRAW_BACKEND ? flairSprite(flair, px).img : flairCanvas(flair, px);
    const paint = (cg: CanvasRenderingContext2D) => {
      cg.drawImage(fpic, fx, fy);
      cg.drawImage(art.c, a, b);
    };
    if (DRAW_BACKEND) {
      const s = BE.define(SP_LABEL, key, w, h, 0, paint);
      s.meta = bk = { c: s.img as HTMLCanvasElement, s, ox: lx0 - a, oy: ly0 - b, fk, ink };
    } else {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      paint(c.getContext('2d')!);
      bk = { c, ox: lx0 - a, oy: ly0 - b, fk, ink };
      bakeCache.set(key, bk);
      if (bakeCache.size > 96) bakeCache.delete(bakeCache.keys().next().value!);
    }
  }
  return (m.bake = bk);
}
const labelMemos = new WeakMap<PlayerInfo, LabelMemo>();
function labelMemoFor(p: PlayerInfo, u: number, fs: number, d: DrawInput): LabelMemo {
  const flags = (d.showLevels ? 1 : 0) | (d.showFlairs ? 2 : 0) | (d.showPlus === true ? 4 : 0) | (d.labelSide ? 8 : 0);
  const rev = labelTuneRev(), fontOk = labelFontReady();
  let m = labelMemos.get(p);
  if (m && m.u === u && m.rev === rev && m.flags === flags && m.stroke === COLORS.labelStroke && m.dim === COLORS.textDim && m.pack === packId && m.fontOk === fontOk) return m;
  const gemId = d.showFlairs && p.flair ? p.flair : null;
  const gem = false;
  const flairId = d.showFlairs && p.flair ? p.flair : null;
  const nc = p.color ? NAME_COLOR_BY_KEY[p.color] : undefined;
  m = {
    u, rev, flags, stroke: COLORS.labelStroke, dim: COLORS.textDim, pack: packId, fontOk,
    name: cleanText(p.name, true),
    level: d.showLevels && p.registered && !p.hideLevel && !p.bot ? `${p.level}°` : '',
    gemId: null, flairId, flairDone: !!(flairId && flairImage(flairId)?.complete),
    tag: '', nameFont: `${usesReservedName(p) ? 800 : 500} ${fs}px "Inter Variable", system-ui, sans-serif`,
    plus: !!p.plus && !p.bot && d.showPlus === true, fill: nameFill(p),
    live: (!!nc?.cycle && packId !== 'contrast') || !fontOk, below: false, key: '',
  };
  labelMemoKey(m, p, u, d);
  labelMemos.set(p, m);
  return m;
}
/* the parts that follow whether the flair's picture has loaded (the bot head stands in until it has): the tag, the key */
function labelMemoKey(m: LabelMemo, p: PlayerInfo, u: number, d: DrawInput) {
  const hasImg = m.gemId !== null || m.flairDone;
  m.botHead = p.bot && !hasImg ? botHeadImage(p.botLevel ?? '', u) : undefined;
  m.tag = p.bot && !m.botHead ? `bot:${p.botLevel ?? ''}` : '';
  m.below = !!d.labelSide && !!m.level;
  m.key = `${m.name}\n${m.nameFont}\n${m.fill}\n${m.level}\n${m.tag}\n${m.plus ? 1 : 0}${hasImg || m.botHead ? 1 : 0}${m.below ? 1 : 0}\n${COLORS.labelStroke}\n${COLORS.textDim}\n${u}\n${labelTuneRev()}`;
  m.art = undefined;
  m.bake = undefined;
}
/* (fa: the flair's strength, CROWD_LABELS' fade, sceneBudget.ts crowdA; 0 leaves its spot empty, so the name never moves) */
function drawLabel(g: CanvasRenderingContext2D, x: number, y: number, p: PlayerInfo, u: number, d: DrawInput, top?: { x: number; y: number }, fa = 1) {
  const fs = LT.nameFont * u;
  const FL = LT.flairSide * u;
  if (d.labelSide && top) {
    const mid = top.y - FL / 2 - LT.flairDy * u;
    y = mid + fs * 0.36 + LT.nameDy * u;
    x = top.x + LT.flairDx * u + FL / 2 + LT.nameDx * u;
  }
  g.textBaseline = 'alphabetic';
  let name: string, level: string, tag: string, nameFont: string, plus: boolean, fill: string, live: boolean, below: boolean, key: string;
  let flair: HTMLImageElement | HTMLCanvasElement | undefined;
  let art: LabelArt | undefined;
  let bakeK = '';
  const memo = LABEL_MEMO ? labelMemoFor(p, u, fs, d) : null;
  if (memo) {
    const gemFlair = null;
    const flairImg = memo.flairId ? flairImage(memo.flairId) : undefined;
    if (!!flairImg?.complete !== memo.flairDone) {
      memo.flairDone = !!flairImg?.complete;
      labelMemoKey(memo, p, u, d);
    }
    flair = gemFlair ?? (memo.flairDone ? flairImg : undefined) ?? memo.botHead;
    /* (LABEL_BAKE) a flair that is not animating names itself for the label's picture */
    if (LABEL_BAKE && flair) bakeK = gemFlair ? (STILL || TRIM || gemFlair === null ? `g:${memo.gemId}` : '') : memo.flairDone ? `f:${memo.flairId}` : `b:${p.botLevel ?? ''}`;
    ({ name, level, tag, nameFont, plus, fill, live, below, key } = memo);
    /* (SPRITE_STORE: a picture the store dropped is asked for again) */
    if (memo.art?.s?.dead) memo.art = undefined;
    art = live ? undefined : (memo.art ??= labelGet(key));
  } else {
    /* other people's names with slurs or swearing masked, per the viewer's chat settings (lib/cleanText.ts) */
    name = cleanText(p.name, true);
    level = d.showLevels && p.registered && !p.hideLevel && !p.bot ? `${p.level}°` : '';
    const gemFlair = null;
    const flairImg = d.showFlairs && p.flair && !gemFlair ? flairImage(p.flair) : undefined;
    const botHead = p.bot && !(gemFlair ?? (flairImg?.complete ? flairImg : undefined)) ? botHeadImage(p.botLevel ?? '', u) : undefined;
    flair = gemFlair ?? (flairImg?.complete ? flairImg : undefined) ?? botHead;
    tag = p.bot && !botHead ? `bot:${p.botLevel ?? ''}` : '';
    nameFont = `${usesReservedName(p) ? 800 : 500} ${fs}px "Inter Variable", system-ui, sans-serif`;
    plus = !!p.plus && !p.bot && d.showPlus === true;
    fill = nameFill(p);
    const nc = p.color ? NAME_COLOR_BY_KEY[p.color] : undefined;
    live = (!!nc?.cycle && packId !== 'contrast') || !labelFontReady();
    below = !!d.labelSide && !!level;
    key = `${name}\n${nameFont}\n${fill}\n${level}\n${tag}\n${plus ? 1 : 0}${flair ? 1 : 0}${below ? 1 : 0}\n${COLORS.labelStroke}\n${COLORS.textDim}\n${u}\n${labelTuneRev()}`;
    art = live ? undefined : labelGet(key);
  }
  if (!art) {
    g.font = nameFont;
    const nameW = g.measureText(name).width;
    g.font = levelFont(fs, below);
    const tagW = tag ? botBadgeW(tag, u) : 0;
    const lvW = level ? g.measureText(level).width + LT.degOverDx * u : 0;
    const flairW = flair ? LT.flairOverW * u : 0;
    /* TagBalls Plus: a small gold badge before the name */
    const plusW = plus ? LT.plusW * u : 0;
    const total = flairW + nameW + plusW + (tagW ? tagW + 4 * u : 0) + (below ? 0 : lvW);
    const paint = (c: CanvasRenderingContext2D, cx: number, by: number) => paintLabel(c, cx, by, { name, nameFont, fill, level, tag, nameW, tagW, lvW, plusW, fs, dpr: u, below });
    if (live) {
      const apart = !!(d.labelSide && top);
      const cx = d.labelSide ? x : x - total / 2;
      if (flair && fa > 0) {
        const was = g.globalAlpha;
        if (fa < 1) g.globalAlpha = was * fa;
        drawFlair(g, flair, apart ? top!.x + LT.flairDx * u : cx + LT.flairOverDx * u, apart ? top!.y - LT.flairDy * u : y + LT.flairOverDy * u, apart ? FL : LT.flairOver * u);
        if (fa < 1) g.globalAlpha = was;
      }
      paint(g, apart ? cx : cx + flairW, y);
      if (DRAW_BACKEND) BE.stats.labels++;
      return;
    }
    /* (room round the text for its outline and shadow, and for parts the tune moves further out) */
    const pad = LABEL_PAD + Math.max(0, -LT.degDx);
    const lt = Math.max(LABEL_TOP, LT.nameFont * 1.44, LT.plusDy + LT.plusR + 2, LT.degFont - LT.degDy + 2, LT.degOverDy + LT.degOverFont + 2);
    const lb = Math.max(LABEL_BOT, LT.degDy + 4, LT.plusR - LT.plusDy + 2);
    if (DRAW_BACKEND) {
      const s = BE.define(SP_LABEL, key, Math.ceil(Math.max(total - flairW, below ? plusW + LT.degDx * u + lvW : 0) + 2 * pad * u), Math.ceil((lt + lb) * u), 0, (cg) => {
        cg.textBaseline = 'alphabetic';
        paint(cg, pad * u, lt * u);
      });
      s.meta = art = { c: s.img as HTMLCanvasElement, total, flairW, pad, top: lt, s };
      if (memo) memo.art = art;
    } else {
    const c = document.createElement('canvas');
    c.width = Math.ceil(Math.max(total - flairW, below ? plusW + LT.degDx * u + lvW : 0) + 2 * pad * u);
    c.height = Math.ceil((lt + lb) * u);
    const cg = c.getContext('2d')!;
    cg.textBaseline = 'alphabetic';
    paint(cg, pad * u, lt * u);
    art = { c, total, flairW, pad, top: lt };
    labelCache.set(key, art);
    if (memo) memo.art = art;
    if (labelCache.size > 96) labelCache.delete(labelCache.keys().next().value!);
    }
  }
  const apart = !!(d.labelSide && top);
  const left = d.labelSide ? x : x - art.total / 2;
  /* (LABEL_BAKE) a still flair at full strength: the name and flair in one picture, one drawImage */
  if (bakeK && fa >= 1 && memo) {
    const bk = labelBaked(memo, art, flair!, bakeK, apart, u, fs, FL);
    if (DRAW_BACKEND && bk.s) {
      BE.stats.labels++;
      BE.sprite(g, bk.s, left + bk.ox, y + bk.oy);
    } else g.drawImage(bk.c, left + bk.ox, y + bk.oy);
    return;
  }
  if (flair && fa > 0) {
    phase?.('flairs');
    const was = g.globalAlpha;
    if (fa < 1) g.globalAlpha = was * fa;
    drawFlair(g, flair, apart ? top!.x + LT.flairDx * u : left + LT.flairOverDx * u, apart ? top!.y - LT.flairDy * u : y + LT.flairOverDy * u, apart ? FL : LT.flairOver * u);
    if (fa < 1) g.globalAlpha = was;
    phase?.('labels');
  }
  /* (unscaled, at the exact spot: a sub-pixel shift keeps its shape, where any resampling would wobble it) */
  if (DRAW_BACKEND && art.s) {
    BE.stats.labels++;
    BE.sprite(g, art.s, left + (apart ? 0 : art.flairW) - art.pad * u, y - art.top * u);
  } else g.drawImage(art.c, left + (apart ? 0 : art.flairW) - art.pad * u, y - art.top * u);
}
/* a flair `size` device px across, its bottom middle at (x, y): painted once per picture and whole-pixel size, then
   drawn unscaled at the exact spot (a picture scaled as it's drawn wobbles a little as it moves by fractions of a pixel) */
const flairSized = new WeakMap<object, Map<number, HTMLCanvasElement>>();
/* (DRAW_BACKEND: the same, the sized pictures the backend's, still kept with their image) */
const flairPics = new WeakMap<object, Map<number, Sprite>>();
function drawFlair(g: CanvasRenderingContext2D, img: HTMLImageElement | HTMLCanvasElement, x: number, y: number, size: number) {
  const px = Math.max(1, Math.round(size));
  if (DRAW_BACKEND) {
    BE.sprite(g, flairSprite(img, px), x - px / 2, y - px);
    return;
  }
  g.drawImage(flairCanvas(img, px), x - px / 2, y - px);
}
/* (DRAW_BACKEND) the flair's picture `px` device px across */
function flairSprite(img: HTMLImageElement | HTMLCanvasElement, px: number): Sprite {
  /* (with an effect ink, a light pack: an edge under the art, flairBack.ts; kept apart from the plain picture) */
  const ink = COLORS.fxInk, k = ink ? -px : px;
  let m = flairPics.get(img);
  if (!m) flairPics.set(img, (m = new Map()));
  let s = m.get(k);
  if (!s || s.dead) {
    s = BE.define(SP_FLAIR, null, px, px, 0, (cg) => paintFlair(cg, img, px, ink));
    m.set(k, s);
    if (m.size > 4) {
      const k = m.keys().next().value!;
      BE.release(m.get(k)!);
      m.delete(k);
    }
  }
  return s;
}
function flairCanvas(img: HTMLImageElement | HTMLCanvasElement, px: number): HTMLCanvasElement {
  const ink = COLORS.fxInk, k = ink ? -px : px;
  let m = flairSized.get(img);
  if (!m) flairSized.set(img, (m = new Map()));
  let c = m.get(k);
  if (!c) {
    c = document.createElement('canvas');
    c.width = c.height = px;
    paintFlair(c.getContext('2d')!, img, px, ink);
    m.set(k, c);
    if (m.size > 4) m.delete(m.keys().next().value!);
  }
  return c;
}
/* the degree's font: smaller under the name (beside the ball) than raised after it */
const levelFont = (fs: number, below: boolean) => `700 ${fs * ((below ? LT.degFont : LT.degOverFont) / LT.nameFont)}px "Inter Variable", system-ui, sans-serif`;
/* how far over a ball's top its label reaches (CSS px): the flair or name, and the title over it; with no name, a
   little room. Horns, showboat clocks, typing bubbles, emotes, powerup words and chat bubbles stack from here. */
function labelReach(p: PlayerInfo | undefined, d: DrawInput) {
  if (!d.showNames || !p || p.spare) return 4;
  const titled = false;
  return (d.labelSide ? (LT.reachSide) : LT.reachOver) * (d.labelScale ?? 1);
}
const TAGS_APART = (globalThis as { __TB_PERF?: Record<string, boolean> }).__TB_PERF?.TAGS_APART === true;
/* ms for a moved label to get most of the way to its new spot, and the fastest it moves (CSS px a ms: 26 px, a label's
   height, in about 40 ms, so a label is seldom over another while it moves) */
const TAG_EASE_MS = 35;
const TAG_MAX_SPEED = 0.7;
/* CSS px: how much lower a ball must be before its name takes the place under another's */
const TAG_ORDER_PX = 6;
/* a name gliding past another: drawn at this strength, reached in about TAG_FADE_MS */
const TAG_PASS_ALPHA = 0.2;
const TAG_FADE_MS = 30;
/* a shown name's box in device px (liftTags): lift, where it shows over its spot; goal, where it is placed */
interface TagBox { id: number; x0: number; x1: number; y0: number; y1: number; lift: number; goal: number; by: number; rank: number; dim: boolean; alpha: number }
/* a label's width in device px, for keeping labels apart: the cached picture's when there is one, else measured once per
   label; `total` all of it (over the ball), `name` the name and what follows it (beside the ball) */
const labelWs = new WeakMap<PlayerInfo, { key: string; total: number; flairW: number }>();
const labelW = { total: 0, name: 0, below: false };
function labelWidth(g: CanvasRenderingContext2D, p: PlayerInfo, u: number, d: DrawInput) {
  const m = labelMemoFor(p, u, LT.nameFont * u, d);
  let total: number, flairW: number;
  if (m.art) ({ total, flairW } = m.art);
  else {
    let c = labelWs.get(p);
    if (!c || c.key !== m.key) {
      const f0 = g.font;
      g.font = m.nameFont;
      const nameW = g.measureText(m.name).width;
      g.font = f0;
      const fw = m.gemId || m.flairId || m.botHead ? LT.flairOverW * u : 0;
      c = { key: m.key, total: fw + nameW + (m.plus ? LT.plusW * u : 0) + (m.tag ? 34 * u : 0) + (m.level && !m.below ? LT.degOverFont * 1.6 * u : 0), flairW: fw };
      labelWs.set(p, c);
    }
    ({ total, flairW } = c);
  }
  labelW.total = total;
  labelW.name = total - flairW + (m.below && m.level ? LT.degDx * u : 0);
  labelW.below = m.below;
  return labelW;
}
/* emotes, typing bubbles and chat bubbles grow half as much as names do */
const bubbleScale = (d: DrawInput) => 1 + ((d.labelScale ?? 1) - 1) * LT.bubbleGrow;

/* spare balls (shared/spares.ts): drawn see-through, with a small tag under them centred on (x, top) */
const SPARE_ALPHA = 0.5;
/* the spare tag's size in CSS px, as drawn below (the stack under the ball leaves it this much room) */
const SPARE_TAG = { w: 40, h: 13 };
/* the meters under your ball in the order they stack (abilityArt.ts abilityMeters) */
const METER_BITS = [METER_THRUST, METER_HEAVY, METER_GRAPPLE] as const;
function drawSpareTag(g: CanvasRenderingContext2D, x: number, top: number, dpr: number) {
  const fs = 12.5 * dpr * 0.72;
  g.font = `700 ${fs}px "Inter Variable", system-ui, sans-serif`;
  g.textBaseline = 'alphabetic';
  const w = g.measureText('spare').width + 8 * dpr;
  g.fillStyle = COLORS.labelStroke;
  roundRect(g, x - w / 2, top, w, 13 * dpr, 4 * dpr);
  g.fill();
  g.fillStyle = COLORS.textDim;
  g.fillText('spare', x - w / 2 + 4 * dpr, top + 9.5 * dpr);
}

/* the label after its flair: Plus badge, name, level, bot tag; (cx, y) is where the name's baseline starts */
function paintLabel(g: CanvasRenderingContext2D, cx: number, y: number, o: { name: string; nameFont: string; fill: string; level: string; tag: string; nameW: number; tagW: number; lvW: number; plusW: number; fs: number; dpr: number; below?: boolean }) {
  const { name, level, tag, fs, dpr } = o;
  if (o.plusW) {
    drawPlusBadge(g, cx + LT.plusDx * dpr, y - LT.plusDy * dpr, LT.plusR * dpr);
    cx += o.plusW;
  }
  const nameX = cx;
  g.font = o.nameFont;
  /* a thin outline and a soft drop shadow: crisp on any floor without looking heavy */
  g.lineJoin = 'round';
  g.lineWidth = 1.6 * dpr;
  g.strokeStyle = COLORS.labelStroke;
  g.strokeText(name, cx, y);
  g.shadowColor = 'rgba(0,0,0,0.55)';
  g.shadowBlur = 4 * dpr;
  g.shadowOffsetY = 1 * dpr;
  g.fillStyle = o.fill;
  g.fillText(name, cx, y);
  g.shadowColor = 'transparent';
  g.shadowBlur = 0;
  g.shadowOffsetY = 0;
  cx += o.nameW;
  if (level) {
    g.font = levelFont(fs, !!o.below);
    g.fillStyle = COLORS.textDim;
    /* under the name, a little right (beside the ball), or raised after it (over the ball) */
    const lx = o.below ? nameX + LT.degDx * dpr : cx + LT.degOverDx * dpr, ly = o.below ? y + LT.degDy * dpr : y - LT.degOverDy * dpr;
    g.strokeText(level, lx, ly);
    g.fillText(level, lx, ly);
    if (!o.below) cx += o.lvW;
  }
  if (tag) {
    cx += 4 * dpr;
    drawBotBadge(g, cx, y, tag, o.tagW, dpr);
  }
}

/* the bot badge on a ball label: a robot head in the level's color, then one pip per level step */
const BOT_PIPS: Record<string, number> = { trainee: 1, rookie: 2, regular: 3, elite: 4, expert: 5 };
const BOT_TINT: Record<string, string> = { trainee: '#aab3c5', rookie: '#6cd48a', regular: '#6aa8ff', elite: '#b98cff', expert: '#ffcc4d' };
/* the bot's head as a flair: a 13 px rounded square in its level's color with two eyes and an antenna, drawn once per
   level and scale */
const botHeads = new Map<string, HTMLCanvasElement>();
function botHeadImage(level: string, dpr: number): HTMLCanvasElement | undefined {
  if (typeof document === 'undefined') return undefined;
  const k = `${level}\n${dpr}\n${COLORS.labelStroke}`;
  const px = Math.ceil(13 * dpr * 2);
  if (DRAW_BACKEND) return (BE.find(SP_BOT, k) ?? BE.define(SP_BOT, k, px, px, 0, (g) => paintBotHead(g, level, px / 13))).img as HTMLCanvasElement;
  let c = botHeads.get(k);
  if (c) return c;
  c = document.createElement('canvas');
  c.width = c.height = px;
  paintBotHead(c.getContext('2d')!, level, px / 13);
  botHeads.set(k, c);
  return c;
}
function paintBotHead(g: CanvasRenderingContext2D, level: string, u: number) {
  const tint = BOT_TINT[level] ?? COLORS.textDim;
  g.fillStyle = COLORS.labelStroke;
  roundRect(g, 0.5 * u, 2.5 * u, 12 * u, 10 * u, 3 * u);
  g.fill();
  g.fillStyle = tint;
  roundRect(g, 1.5 * u, 3.5 * u, 10 * u, 8 * u, 2.4 * u);
  g.fill();
  g.fillRect(6 * u, 0.8 * u, 1 * u, 2.8 * u);
  g.beginPath();
  g.arc(6.5 * u, 0.9 * u, 0.9 * u, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = COLORS.labelStroke;
  g.fillRect(3.6 * u, 6 * u, 1.8 * u, 1.8 * u);
  g.fillRect(7.6 * u, 6 * u, 1.8 * u, 1.8 * u);
  g.fillRect(4.6 * u, 9 * u, 3.8 * u, 0.9 * u);
}
function botBadgeW(tag: string, dpr: number) {
  const n = BOT_PIPS[tag.slice(4)] ?? 0;
  return (15 + (n ? n * 4 + 2 : 0)) * dpr;
}
function drawBotBadge(g: CanvasRenderingContext2D, x: number, y: number, tag: string, w: number, dpr: number) {
  const lv = tag.slice(4), n = BOT_PIPS[lv] ?? 0, tint = BOT_TINT[lv] ?? COLORS.textDim;
  g.fillStyle = COLORS.labelStroke;
  roundRect(g, x, y - 11 * dpr, w, 13 * dpr, 4 * dpr);
  g.fill();
  /* the head: a rounded square with two eyes and an antenna */
  const hx = x + 3 * dpr, hy = y - 8 * dpr, hs = 8 * dpr;
  g.fillStyle = tint;
  roundRect(g, hx, hy, hs, hs * 0.85, 2 * dpr);
  g.fill();
  g.fillRect(hx + hs / 2 - 0.6 * dpr, hy - 2 * dpr, 1.2 * dpr, 2 * dpr);
  g.fillStyle = COLORS.labelStroke;
  g.fillRect(hx + 1.8 * dpr, hy + 2.4 * dpr, 1.6 * dpr, 1.6 * dpr);
  g.fillRect(hx + hs - 3.4 * dpr, hy + 2.4 * dpr, 1.6 * dpr, 1.6 * dpr);
  for (let i = 0; i < n; i++) {
    g.beginPath();
    g.arc(x + (15 + 1.6 + i * 4) * dpr, y - 4.5 * dpr, 1.5 * dpr, 0, Math.PI * 2);
    g.fillStyle = tint;
    g.fill();
  }
}

/* a gold coin with a plus: the TagBalls Plus mark on ball labels */
function drawPlusBadge(g: CanvasRenderingContext2D, x: number, y: number, r: number) {
  const gr = g.createLinearGradient(0, y - r, 0, y + r);
  gr.addColorStop(0, '#ffe08a');
  gr.addColorStop(1, '#e9a628');
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fillStyle = gr;
  g.fill();
  g.lineWidth = Math.max(1, r * 0.22);
  g.strokeStyle = 'rgba(61,39,0,0.85)';
  g.stroke();
  const a = r * 0.5, t = Math.max(1, r * 0.3);
  g.fillStyle = '#3d2700';
  g.fillRect(x - a, y - t / 2, a * 2, t);
  g.fillRect(x - t / 2, y - a, t, a * 2);
}

function progressArc(g: CanvasRenderingContext2D, r: number, k: number, color: string) {
  /* (a pack with a used track: at full strength on the halo's dark edge, as a ready boost's ring) */
  g.globalAlpha = COLORS.usedTrack ? 1 : 0.7;
  for (const [col, w] of COLORS.usedTrack ? ([[COLORS.halo, 0.12], [color, 0.06]] as const) : ([[color, 0.05]] as const)) {
    g.strokeStyle = col;
    g.lineWidth = w;
    g.beginPath();
    g.arc(0, 0, r, -Math.PI / 2, -Math.PI / 2 + k * Math.PI * 2);
    g.stroke();
  }
  g.globalAlpha = 1;
}

export function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

export function withAlpha(hex: string, a: number) {
  if (!hex.startsWith('#')) return hex;
  /* (ALLOC_TRIM) kept per color at 256 alpha steps (what a pixel can show), not a new string per call: the draw path
     asked for a few hundred a frame */
  if (ALLOC_TRIM) {
    const k = a <= 0 ? 0 : a >= 1 ? 255 : Math.round(a * 255);
    let row = alphaSteps.get(hex);
    if (!row) {
      if (alphaSteps.size > 256) alphaSteps.clear();
      alphaSteps.set(hex, (row = []));
    }
    let v = row[k];
    if (v === undefined) {
      const n = parseInt(hex.slice(1), 16);
      row[k] = v = `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${k / 255})`;
    }
    return v;
  }
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
const alphaSteps = new Map<string, string[]>();
/* (ALLOC_TRIM) a flag's cloth gradient (drawFlag), in the flag's own units, per color */
const clothGrads = new Map<string, Map<string, CanvasGradient>>();
const flagPts: number[] = [];
function flagCloth(g: CanvasRenderingContext2D, color: string, dark: string, L: number) {
  let m = clothGrads.get(color);
  if (!m) clothGrads.set(color, (m = new Map()));
  let gr = m.get(dark);
  if (!gr) {
    gr = g.createLinearGradient(-0.15, 0, -0.15 + L, 0);
    gr.addColorStop(0, lighten(color, 0.12));
    gr.addColorStop(1, dark);
    m.set(dark, gr);
  }
  return gr;
}
function lighten(hex: string, k: number) {
  const n = parseInt(hex.slice(1), 16);
  const ch = (v: number) => Math.round(v + (255 - v) * k);
  return `rgb(${ch((n >> 16) & 255)},${ch((n >> 8) & 255)},${ch(n & 255)})`;
}
const easeOut = (k: number) => 1 - (1 - k) * (1 - k);
const easeOutBack = (k: number) => 1 + 2.2 * (k - 1) ** 3 + 1.2 * (k - 1) ** 2;
export { TICK_RATE };

/* Draws a feature the way it looks when idle, for the editor and previews. */
export function drawFeatureIdle(g: CanvasRenderingContext2D, f: { type: string; team: number; x: number; y: number; cx: number; cy: number; gateDefault?: string; to?: unknown; twoWay?: boolean; hole?: boolean; holePush?: boolean; holeK?: number; holeR?: number; kick?: number; phase?: number; shutFirst?: boolean; diag?: string; pair?: number }) {
  switch (f.type) {
    case 'door': drawDoor(g, f.x, f.y, !!f.phase, 1, false, 0); break;
    case 'checkpoint': drawCheckpoint(g, f.cx, f.cy, null, 0); break;
    case 'exit': drawExit(g, f.cx, f.cy, 0); break;
    case 'swappad': drawSwapPad(g, f.cx, f.cy, { on: true, busy: 0, paired: f.pair !== undefined, t: 0 }); break;
    case 'bwall': drawButtonWall(g, f.x, f.y, !!f.shutFirst, !!f.shutFirst); break;
    case 'bumper': drawBumper(g, f.cx, f.cy, 0, f.kick ?? 1); break;
    case 'spike': if (f.hole) drawHoleReach(g, f.cx, f.cy, 0, false, f.holeK ?? 1, f.holeR); break;
    case 'whitehole': drawHoleReach(g, f.cx, f.cy, 0, true, f.holeK ?? 1, f.holeR); drawHole(g, f.cx, f.cy, 0, true); break;
    case 'boost': drawBoost(g, f.cx, f.cy, f.team, true, 0, 0.3); break;
    case 'bomb': drawBomb(g, f.cx, f.cy, true, 0, 0.5); break;
    case 'powerup': drawPowerupGeneric(g, f.cx, f.cy); break;
    case 'gate': {
      const code = { off: 0, all: 1, red: 2, blue: 3 }[f.gateDefault ?? 'off'] ?? 0;
      drawGate(g, f.x, f.y, code, 0, f.diag);
      break;
    }
    case 'button': drawButton(g, f.cx, f.cy, false); break;
    case 'portal': drawPortal(g, f.cx, f.cy, true, portalKind(f), 0.4, f.team); break;
    case 'flag': drawFlag(g, f.cx, f.cy, f.team, 1, 1); break;
    case 'rally': drawPuck(g, f.cx, f.cy); break;
    case 'egg': drawEgg(g, f.cx, f.cy, 0, 1.3); break;
    case 'spawn': {
      g.strokeStyle = withAlpha(teamColor(f.team), 0.8);
      g.lineWidth = 0.06;
      g.beginPath();
      g.arc(f.cx, f.cy, 0.3, 0, Math.PI * 2);
      g.stroke();
      g.fillStyle = withAlpha(teamColor(f.team), 0.5);
      g.beginPath();
      g.arc(f.cx, f.cy, 0.12, 0, Math.PI * 2);
      g.fill();
      break;
    }
  }
}

function drawPowerupGeneric(g: CanvasRenderingContext2D, x: number, y: number) {
  g.fillStyle = '#10141f';
  g.strokeStyle = '#e9eef7';
  g.lineWidth = 0.06;
  roundRect(g, x - 0.3, y - 0.3, 0.6, 0.6, 0.14);
  g.fill();
  g.stroke();
  g.fillStyle = '#e9eef7';
  g.font = '700 0.42px system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('?', x, y + 0.02);
  g.textAlign = 'start';
  g.textBaseline = 'alphabetic';
}

/* Thumbnails and previews draw with the chosen pack too, and with the player's Map wall styles and Map borders
   settings (a game reapplies them each frame). This file loads on demand (renderLoad.ts), so it applies them itself. */
setPack(getSettings().pack);
setDecoNow({ styles: getSettings().mapWallStyles !== false, borders: !!getSettings().mapBorders });

function drawLowWall(g: CanvasRenderingContext2D, m: ParsedMap, x: number, y: number) {
  const arms = lowWallArms((dx, dy) => charAtGrid(m, x + dx, y + dy) === '_');
  g.save();
  g.translate(x, y);
  for (const pass of [0, 1]) for (const [x0, x1, down] of arms) {
    g.save();
    if (down) g.transform(0, 1, 1, 0, 0, 0);
    if (!pass) {
      /* shadow on the floor (first, under every arm) */
      g.fillStyle = 'rgba(0,0,0,0.28)';
      g.fillRect(x0 + 0.04, 0.62, x1 - x0, 0.3);
    } else {
      /* face */
      g.fillStyle = COLORS.light ? '#9aa3b8' : '#5d6782';
      g.fillRect(x0, 0.42, x1 - x0, 0.34);
      /* top */
      g.fillStyle = COLORS.light ? '#c9d0de' : '#8a96b4';
      g.fillRect(x0, 0.22, x1 - x0, 0.22);
      g.fillStyle = 'rgba(255,255,255,0.22)';
      g.fillRect(x0, 0.22, x1 - x0, 0.04);
      /* a hurdle's stripes on the face */
      g.fillStyle = 'rgba(255,214,90,0.55)';
      for (let k = 0; k < 3; k++) {
        const sx = Math.max(x0, 0.12 + k * 0.32), w = Math.min(0.12 + k * 0.32 + 0.14, x1) - sx;
        if (w >= 0.06) g.fillRect(sx, 0.48, w, 0.2);
      }
      g.strokeStyle = 'rgba(0,0,0,0.35)';
      g.lineWidth = 0.03;
      g.strokeRect(x0, 0.22, x1 - x0, 0.54);
    }
    g.restore();
  }
  g.restore();
}

/* an extra life piece (shared/lives.ts): a heart in a soft pink glow, in tile units; still, so its edge is where you
   grab it */
function drawLifeOrb(ctx: CanvasRenderingContext2D, x: number, y: number) {
  ctx.save();
  ctx.translate(x, y);
  const glow = ctx.createRadialGradient(0, 0, 0.05, 0, 0, 0.7);
  glow.addColorStop(0, 'rgba(255, 93, 138, 0.45)');
  glow.addColorStop(1, 'rgba(255, 93, 138, 0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(0, 0, 0.7, 0, Math.PI * 2);
  ctx.fill();
  ctx.scale(0.36, 0.36);
  ctx.beginPath();
  ctx.moveTo(0, 0.85);
  ctx.bezierCurveTo(-1.1, 0.05, -1.05, -0.95, -0.5, -0.95);
  ctx.bezierCurveTo(-0.2, -0.95, 0, -0.7, 0, -0.5);
  ctx.bezierCurveTo(0, -0.7, 0.2, -0.95, 0.5, -0.95);
  ctx.bezierCurveTo(1.05, -0.95, 1.1, 0.05, 0, 0.85);
  ctx.closePath();
  ctx.fillStyle = '#ff5d8a';
  ctx.fill();
  ctx.lineWidth = 0.12;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
  ctx.stroke();
  ctx.restore();
}

/* Terrain shading (shared/terrain.ts), over the floor of [X0, X1) × [Y0, Y1): hillshade lit from the top left (slopes
   facing the light brighter, facing away darker, steep banks darkest), a faint lift with height, and contour lines
   every half tile (each tile stronger), so slopes read at a glance whatever the floor art. Sampled 4 times a tile into a
   small picture drawn smoothed, then the contours as lines (marching squares on the same samples). */
const TERR_SHADE = new WeakMap<Terrain, { key: string; c: HTMLCanvasElement | OffscreenCanvas }>();
function drawTerrain(g: CanvasRenderingContext2D, T: Terrain, X0: number, Y0: number, X1: number, Y1: number, px: number) {
  const N = 4, w = (X1 - X0) * N + 1, h = (Y1 - Y0) * N + 1;
  if (w < 2 || h < 2) return;
  const H = new Float32Array(w * h), GX = new Float32Array(w * h), GY = new Float32Array(w * h);
  const S = terrainSample();
  let lo = Infinity;
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    sampleTerrain(T, X0 + i / N, Y0 + j / N, S);
    const k = j * w + i;
    H[k] = S.h;
    GX[k] = S.hx;
    GY[k] = S.hy;
    if (S.h < lo) lo = S.h;
  }
  const key = `${X0},${Y0},${X1},${Y1}`;
  let cached = TERR_SHADE.get(T);
  if (cached?.key !== key) {
    const img = new ImageData(w, h);
    /* light from the top left, a little above the horizon's middle */
    const lx = -0.5, ly = -0.6, lz = 0.9, ll = Math.hypot(lx, ly, lz);
    for (let k = 0; k < w * h; k++) {
      const nl = Math.hypot(GX[k], GY[k], 1);
      const d = (-GX[k] * lx - GY[k] * ly + lz) / (nl * ll) - lz / ll;
      /* lit: white; shaded: black; higher ground a little lighter (HEIGHT_2D: stronger, and lighter by its height over
         the map's floor, not the region's lowest point, so a hill's top and a bank's lip read as the light ground) */
      const a = HEIGHT_2D ? (d >= 0 ? Math.min(0.42, d * 1.15) : -Math.min(0.56, -d * 1.25)) : d >= 0 ? Math.min(0.3, d * 0.8) : -Math.min(0.42, -d * 0.9);
      const v = a + (HEIGHT_2D ? Math.min(0.24, Math.max(0, H[k]) * 0.07) : Math.min(0.12, (H[k] - lo) * 0.03));
      const o = k * 4;
      if (v >= 0) img.data[o] = img.data[o + 1] = img.data[o + 2] = 255;
      img.data[o + 3] = Math.round(255 * Math.min(HEIGHT_2D ? 0.6 : 0.45, Math.abs(v)));
    }
    const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
    (c.getContext('2d') as CanvasRenderingContext2D).putImageData(img, 0, 0);
    cached = { key, c };
    TERR_SHADE.set(T, cached);
  }
  g.save();
  g.imageSmoothingEnabled = true;
  /* (each sample is a pixel at its point, so the picture spans half a sample past each edge) */
  g.drawImage(cached!.c as CanvasImageSource, X0 - 0.5 / N, Y0 - 0.5 / N, w / N, h / N);
  /* contours: every half tile, each whole tile a little stronger */
  if (px >= 4) {
    let hi = -Infinity;
    for (const v of H) if (v > hi) hi = v;
    /* each line engraved: a dark line with a light one a pixel under it, so it shows on lit and shaded ground alike */
    for (let lev = Math.ceil(lo / 0.5) * 0.5; lev <= hi; lev += 0.5) {
      if (lev <= lo) continue;
      const major = Math.abs(lev - Math.round(lev)) < 1e-6;
      g.beginPath();
      for (let j = 0; j < h - 1; j++) for (let i = 0; i < w - 1; i++) {
        const a = H[j * w + i], b = H[j * w + i + 1], c = H[(j + 1) * w + i + 1], d = H[(j + 1) * w + i];
        const k = (a > lev ? 1 : 0) | (b > lev ? 2 : 0) | (c > lev ? 4 : 0) | (d > lev ? 8 : 0);
        if (k === 0 || k === 15) continue;
        const x = X0 + i / N, y = Y0 + j / N, q = 1 / N;
        const t = (u: number, v: number) => (lev - u) / (v - u);
        const top = [x + t(a, b) * q, y], right = [x + q, y + t(b, c) * q], bottom = [x + t(d, c) * q, y + q], left = [x, y + t(a, d) * q];
        const seg = (p: number[], r: number[]) => { g.moveTo(p[0], p[1]); g.lineTo(r[0], r[1]); };
        switch (k) {
          case 1: case 14: seg(left, top); break;
          case 2: case 13: seg(top, right); break;
          case 3: case 12: seg(left, right); break;
          case 4: case 11: seg(right, bottom); break;
          case 6: case 9: seg(top, bottom); break;
          case 7: case 8: seg(left, bottom); break;
          case 5: seg(left, top); seg(right, bottom); break;
          case 10: seg(top, right); seg(bottom, left); break;
        }
      }
      g.lineWidth = (major ? 1.5 : 1) / px;
      g.strokeStyle = HEIGHT_2D ? (major ? 'rgba(255,255,255,0.3)' : 'rgba(255,255,255,0.14)') : major ? 'rgba(255,255,255,0.2)' : 'rgba(255,255,255,0.1)';
      g.save();
      g.translate(0, 1 / px);
      g.stroke();
      g.restore();
      g.strokeStyle = HEIGHT_2D ? (major ? 'rgba(0,0,0,0.5)' : 'rgba(0,0,0,0.26)') : major ? 'rgba(0,0,0,0.34)' : 'rgba(0,0,0,0.18)';
      g.stroke();
    }
    /* (HEIGHT_2D) slope ticks: on every slope steeper than about 1 in 5, a short dark wedge from each half-tile point
       downhill, wide at its top and thinning to a point at its foot, longer and stronger the steeper, so which way is up
       reads at a glance (a bank curving up to the wall, the sides of a hill) and a flat top has none */
    if (HEIGHT_2D) {
      const hw = Math.max(1.7 / px, 0.05);
      for (const [lo2, hi2, al] of [[0.2, 0.7, 0.22], [0.7, 1.6, 0.32], [1.6, Infinity, 0.44]] as const) {
        g.beginPath();
        for (let j = 1; j < h - 1; j += 2) for (let i = 1 + ((j >> 1) & 1); i < w - 1; i += 2) {
          const k = j * w + i, gx = GX[k], gy = GY[k], sl = Math.hypot(gx, gy);
          if (sl < lo2 || sl >= hi2) continue;
          const len = Math.min(0.42, 0.16 + 0.12 * sl), x = X0 + i / N, y = Y0 + j / N, ux = -gx / sl, uy = -gy / sl;
          g.moveTo(x - uy * hw, y + ux * hw);
          g.lineTo(x + uy * hw, y - ux * hw);
          g.lineTo(x + ux * len, y + uy * len);
          g.closePath();
        }
        g.fillStyle = `rgba(0,0,0,${al})`;
        g.fill();
      }
    }
  }
  g.restore();
}
const HEIGHT_2D: boolean = (globalThis as { __TB_HEIGHT2D?: boolean }).__TB_HEIGHT2D ?? true;

function drawGrabShield(ctx: CanvasRenderingContext2D, shields: Map<number, { on: number; off: number }>, b: { id: number; x: number; y: number; shield?: boolean }, R: number, now: number, on: boolean) {
  if (!on) {
    shields.delete(b.id);
    return;
  }
  let sh = shields.get(b.id);
  if (b.shield && (!sh || sh.off)) shields.set(b.id, (sh = { on: now, off: 0 }));
  else if (!b.shield && sh && !sh.off) sh.off = now;
  if (!sh) return;
  const FADE = 200;
  if (sh.off && now - sh.off > FADE) {
    shields.delete(b.id);
    return;
  }
  const pop = Math.min(1, (now - sh.on) / 90);
  const ease = 1 - (1 - pop) ** 3;
  const a = sh.off ? 1 - (now - sh.off) / FADE : 1;
  const rr = R + (0.05 + (1 - ease) * 0.12 + (sh.off ? ((now - sh.off) / FADE) * 0.08 : 0)) * (R / PHYS.ballRadius);
  ctx.save();
  ctx.globalAlpha = Math.max(0, a) * ease;
  const gr = ctx.createRadialGradient(b.x - rr * 0.35, b.y - rr * 0.4, rr * 0.1, b.x, b.y, rr);
  gr.addColorStop(0, 'rgba(255,255,255,0.22)');
  gr.addColorStop(0.7, 'rgba(255,255,255,0.05)');
  gr.addColorStop(1, 'rgba(255,255,255,0.28)');
  ctx.fillStyle = gr;
  ctx.beginPath();
  ctx.arc(b.x, b.y, rr, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.lineWidth = 0.045;
  ctx.stroke();
  /* a small highlight, like light on glass */
  ctx.strokeStyle = 'rgba(255,255,255,0.7)';
  ctx.lineWidth = 0.05;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(b.x, b.y, rr * 0.78, Math.PI * 1.08, Math.PI * 1.38);
  ctx.stroke();
  ctx.restore();
}

/* Rally's charged kick (shared/kick.ts CHARGE): a faint track round the ball and a gold arc filling it clockwise from the
   top as Space is held; full, the whole ring brightens and throbs a little. f: 0 to 1, t: seconds. */
function drawKickCharge(g: CanvasRenderingContext2D, x: number, y: number, r: number, f: number, t: number) {
  const rr = r + 0.11;
  g.save();
  g.lineCap = 'round';
  g.lineWidth = 0.06;
  g.strokeStyle = 'rgba(255,255,255,0.28)';
  g.beginPath();
  g.arc(x, y, rr, 0, Math.PI * 2);
  g.stroke();
  const full = f >= 1;
  g.lineWidth = full ? 0.09 + 0.02 * Math.sin(t * 14) : 0.08;
  g.strokeStyle = full ? '#ffe27a' : '#f5b82e';
  if (full) {
    g.save();
    g.lineWidth = 0.2;
    g.strokeStyle = 'rgba(255,214,90,0.25)';
    g.beginPath();
    g.arc(x, y, rr, 0, Math.PI * 2);
    g.stroke();
    g.restore();
  }
  g.beginPath();
  g.arc(x, y, rr, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, f));
  g.stroke();
  g.restore();
}
