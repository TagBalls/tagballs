import type { LeaveTo } from '../lib/leaveTo';

import type { WatchWhy } from '../../shared/watchWhy';
import { awayWhileGone } from '../lib/watchNotice';

import { setYourNet } from './yourNet';
import { ShownNames } from '../lib/genericNames';

import { Vec2, planckSlop } from '../../shared/simData/geom';
import type { BodyLike as Body, BuildWorldLike } from '../../shared/simData/bodyLike';
/* the page's world as client.ts holds it: game/pageWorld.ts's records (rec.ts RecWorld), built and dropped here */
type World = BuildWorldLike & { destroy(): void };
import { movedToDedicated } from '../lib/movedLine';
import { DT, ITEM_BOMB_RADIUS, KEY_ACTION, KEY_DOWN, KEY_JUMP, KEY_LEFT, KEY_RIGHT, KEY_UP, PHYS, PUCK_ID, isBigBall, TICK_RATE, TIMING, TEAM_BLUE, TEAM_RED, type Team } from '../../shared/constants';
import { isSolidChar, parseMap, type MapDef, type ParsedMap } from '../../shared/map';
import { LightKnocks, type Knock, type KnockBall } from './lightKnocks';
import { OTHERS_KNOCKS_SERVER } from '../../shared/knocksLive';
import type { JumpState } from '../../shared/simData/physics';
import { bindFeatures } from '../../shared/simData/worldLists';
import { createPageBall, createPagePuck, createPageWorld, retunePageWorld } from './pageWorld';
import { contraptionsOf, ctResetToHeard, ctTakeBlock, type Contraption } from '../../shared/simData/contraptions';
/* what a hit sounds like, by the surface (rubber and bouncy boing) */
import { hitMat, propBoings, propNear, wallSound } from './hitSurface';
import { CtPredict } from './ctPredict';
import { physFor, powerupsFor, timingFor, type Phys, type Timing } from '../../shared/rules';
import { roomReach } from './roomReach';
import { setRollingBombReach } from './rangeRings';
import { rotKind } from '../../shared/puRotate';
import { DISC, EGG_ID, type EggState } from '../../shared/eggball';
import { EggPredictor } from './eggPredict';
import { PassCalls, isCall } from './eggUi';
import { AimSender, AimSmoother, SNAP_TEAM_AIM_MARK, TEAM_AIM, encodeAim, readTeamAims } from '../../shared/teamAim';
import { CONTACT, PRED_CARRIER, PRED_CARRY, PRED_GRIP, PRED_K_M, PRED_K_P, PRED_K_V, PRED_K_W9, PRED_PHASE, PRED_TEAM_SHIFT, RsPred, lazyWorld } from './rustPredict';
import { rpAirSounds } from './rustPredictMaps';
import { rpModeBits } from './rustPredictModes';
import { rpGateWhy } from './rustPredictGate';
import { rpBigOk, rpEggBits } from './rustPredictEgg';
import { rpKindsNow, rpLightAll, rpLightProps, rpPairsNow, rpSetPath, rustPredict, rustPredictCustom } from '../../shared/rustSimLive';
import type { RecWorld } from './rec';
/* (pred-late: the Rust predictor opened mid-map, rpLate; the oil the page knows sent to it then) */
import { rpLateOpen, rpLateSleep, rpLateStand } from '../../shared/rustSimLive';
import { StandWatch, ballAtRest } from './rustPredictSleep';
import { oilSlicks } from '../../shared/simData/worldLists';
import { roomRsFailed, roomRsGaveUp, roomRsModule, roomRsRetry, roomRsWantSpace, rulesWantSpace } from '../../server/rsRoomSource';
import { instanceReady } from '../../server/wasmInstance';
import { PHYS_FIX } from '../../shared/physFixLive';
import { makeClientMode, type ClientMode } from './modes';
import { loadMinis, minisNow } from './minisLoad';
import { puckOpts } from '../../shared/minis/groupD';
import { miniOf } from '../../shared/minis';
import { firstTouch, gateTouch, spikeTouch } from '../../shared/hazards';
import { trapHit, trapSteps, trapsOf } from '../../shared/traps';
import { SW_REST, swappedBy, switchTouch } from '../../shared/spikeBlocks';
import { bindTrapState } from '../../shared/simData/trapWorld';
import { airTagsOn, bindAir, flying, hopLift, hopOn, land, setFlying, type Air } from '../../shared/air';
import { rampAbove } from '../../shared/ramps';
import {
  BF_ALIVE, BF_BLAST, BK_SHIELD, BF_BLUE_FLAG, BF_GRIP, BF_HUNTER, BF_NEUTRAL_FLAG, BF_RED_FLAG, decodeSnapshot, encodeInput, type BallSnap, type Clip, type EndResult, type GameEvent, type GameState,
  type PlayerInfo, type RoomInfo, type ServerMsg, type ClientMsg, type ChatVote, type SbRate, PROTOCOL_VERSION, ONESPACE_PROTO_ADD, ONESPACE_LINE,
} from '../../shared/protocol';
/* (powers hook) paralysis (the shock floor), freezes and the extra powerups: each ball's power from the snapshot, see shared/powers.ts */
import { gpRead, gpWire, syncPower } from '../../shared/powers';
import { floorOfBody, inCannon, powerOf as pieceStateOf, setFloor } from '../../shared/simData/ballState';
import { dashSnap, dashStep } from './dashFx';
import { layerView } from '../../shared/mapLayers';
import { PIECE, piecesOf } from '../../shared/simData/pieces';
/* (clientPerfLive.ts GC_PREDICT) the boost and item pads' "not a player's ball" test, made once */
/* (rowsNow while the page has no rows of this game) */
const NO_ROWS: ReadonlyMap<number, number[]> = new Map();
const notPlayerBall = (id: number) => isBigBall(id) || id === EGG_ID;
/* a predicted ball's cannon, for the art */
const cannonView = (body: Body) => {
  const s = pieceStateOf(body);
  const fl = s.layer & 7;
  return { ...(s.can ? { cannon: { n: s.can, aim: s.aim, chg: s.chg, in: s.cin } } : {}), ...(fl ? { fl } : {}), ...(s.oily ? { oily: s.oily } : {}), ...(s.slow > 0 ? { slow: s.slow } : {}) };
};
/* a predicted ball's Heavy powerup, for the art: ticks of heavy left, heavy now */
const heavyView = (body: Body) => {
  const s = pieceStateOf(body);
  return { ...(s.hvy ? { hvy: s.hvy } : {}), ...(s.hvOn ? { hvo: 1 } : {}), ...(s.sr ? { sr: s.sr } : {}) };
};
import { ACT_SLOW } from '../../shared/simData/physics';
import { ACT_BOMB, ACT_SHOCK } from '../../shared/simData/physics';
import { addOil, blinksDone, setMines, setTethers, setWorldTick, slicksLaid } from '../../shared/simData/worldLists';
import { isFrozen, radiusOf } from '../../shared/simData/ballState';
import { jumpsLeft, jumpsMost } from '../../shared/simData/ballState';
import { setHooks, setSlings } from '../../shared/simData/worldLists';
/* (the page's guesses, off physics.ts: PRED-OUT slice D) */
import { ballsMeet, blinkSpot, boosted, boostOnTeamTile, dashAim, freezeAround, poost, poostTagOrder, shockAround, slowAround } from './guess';
import { KEY_ABS, abCfgOf, abilityCfg, applyAbBlock, arrowsOf, readAbBlock, setAbilities, setArrows, type AbCfg, type AbState, type Arrow } from '../../shared/simData/abilities';
/* what the renderer draws for abilities (game/abilityArt.ts) */
/* (aims: others' aims while they draw, from the arrows block; keyAim: your aim comes from the keys now, Arrow aim: Keys) */
export interface AbilityView { cfg: AbCfg; balls: Map<number, AbState>; arrows: readonly Arrow[]; tick: number; you: number; aim: number; aims?: ReadonlyMap<number, number>; keyAim?: boolean; stunned?: boolean }
import { aimCodeOf, aimLerp, keyAimTick, newKeyAim, readArrowBlock, SNAP_ARROW_MARK } from '../../shared/arrowAim';
import { ARROW_JUMP_LIVE } from '../../shared/arrowJumpLive';
import { ARROW_SPIN_LIVE } from '../../shared/arrowSpinLive';
import { cleanTiltNow } from '../../shared/tiltSwitch';
import { setTiltSwitch } from '../../shared/simData/worldLists';
import { BOOST, boostInAir, boostInfOn, boostOf } from '../../shared/boost';
import { BoostPred } from './boostPredict';
import { ItemPred } from './itemPredict';
import { itemStep } from './itemStep';
import { SNAP_SHELL_MARK, readShellBlock, shellOfWorld } from '../../shared/shell';
import { BB } from '../../shared/boostball';
import { shellDamping } from '../../shared/shellMove';
import { setAirRules, setBallPass } from '../../shared/simData/ballState';
import { setBallShape, shapeOfBody } from '../../shared/simData/ballState';
import type { Engine } from '../../shared/simData/physicsEngine';
import { sourcesReady, whenSources } from '../lib/physicsReady';
import { lerpAngle, shapeFor, shapeOntoBalls } from '../../shared/shapes';
import { blendBall, blendOn, blendPair, blendTick, snapGap } from './specBlend';
import { boxyOn } from '../../shared/boxy';
import { collideMode, publicCollideMode, ffaOn, taggingOn, type CollideMode } from '../../shared/ballRules';
import { PU_HIDDEN } from '../../shared/puMystery';
import { PU_ENTER, puRollIn } from '../../shared/puEnterLive';
import { BF_BLINK, BF_BRAKE, BF_DASH, BF_FREEZE, BF_FROZEN, BF_MINE, BF_OIL, BF_STUN, BF_SWAP, SNAP_CANNON_AIM_MARK, actionOf, readCannonAims } from '../../shared/protocol';
import { setKeptAims } from './pieceArt';
import { ACT_BLINK, ACT_BRAKE, ACT_DASH, ACT_GRAPPLE, ACT_JET, ACT_MINE, ACT_NONE, ACT_OIL, ACT_SITTER, ACT_SWAP } from '../../shared/simData/physics';
import { gpDone } from '../../shared/simData/worldLists';
import { ACT_HEAVY } from '../../shared/simData/physics';
import { setSitters } from '../../shared/simData/sitter';
import { sitterSpot, sittersOf, withSitter } from '../../shared/simData/sitter';
import { SITTER, isMarsId } from '../../shared/constants';
import { puKindAt } from '../../shared/puInfo';
/* what a touch sounds like (Play.tsx onClank) */
type ClankKind = 'ball' | 'wall' | 'rubber' | 'metal' | 'heavy' | 'heavy-wall';
import { endHeld } from '../../shared/endHold';
import { CHARGE, CHARGE_SPENT, KICK, bigInGoal, chargeFrac, chargeStep, kickApply, kickInReach, kickOn } from '../../shared/kick';

import { shownSeat } from '../../shared/botLooks';

import { CLOCK_MEND_ON } from '../../shared/clockMendLive';
import { OTHERS_SMOOTH_ON } from '../../shared/othersSmoothLive';
import { OthersKeys, type GuessTune } from './othersSmooth';
import { BIN_KEYS_AHEAD, KeysAhead } from './keysAhead';
import { BIN_SUB_SNAP, SubSnaps, ackTick, align, asNum, asTick, headKeys, subSets, subsOf, trialSpare, wireSeq, type GameTick, type InputNum, type SubSnap } from './tickTrial';
import { OTHERS_SWING_ON } from '../../shared/othersCalmLive';
import { TRACK } from '../../shared/othersGuessLive';
import { OTHERS_INTERP } from '../../shared/othersInterpLive';
import { CRISP_EVENTS_ON } from '../../shared/crispEventsLive';
import { TIMELINE, TIMELINE_BIG, TIMELINE_ON } from '../../shared/timelineLive';
import { SEGMENT_BOUNCE, SEGMENT_ON } from '../../shared/segmentLive';
import { portalTakes } from '../../shared/teamPortalsLive';
import { PORTAL_CHAIN, portalLockAt } from '../../shared/portalChainLive';
import { routeExit, RouteBook, TurnCounts } from './portalRoute';
import { clearPortalEntries } from './portalTimer';
import { sitGuess, sitSpeed, sitWindowAfter, sitWindowOf, type SitBall } from './portalSit';
/* launch-jump's least upward part of a launch's way (server-rs launchjump.rs UP_MIN) */
const LAUNCH_UP_MIN = 0.2;
import { floorOf } from '../../shared/layers';
import { LIGHT_NET_ON } from '../../shared/lightNetLive';
import { WAKE, WAKE_ON } from '../../shared/wakeLive';
import { ALLOC_STEP, REPLAY_SKIP, REPLAY_SKIP_ONLINE, SNAP_AFTER_STEP, SNAP_BACKLOG, SNAP_BACKLOG_BEFORE, SNAP_BACKLOG_HOLD, SNAP_BACKLOG_MS, SNAP_PER_FRAME, GC_VIEW, GC_PREDICT, GC_NET, PHASE_SET, HITCH_ONCE, HITCH_ONCE_TICKS } from '../../shared/clientPerfLive';
import { SKIP_REACH, SKIP_REACH_ON } from '../../shared/skipReachLive';
import { ReplaySkip, farCarry } from './replaySkip';
import { BOMB_EDGE, BOMB_EDGE_RULE, guessUnc, BOMB_GUESS_ON, BOMB_SURE, GRAB_GUESS_ON, GRAB_SURE, PU_GUESS_ON, POP_MEET, POP_MEET_ON, SERVER_EVENTS_ON, SPIKE_HOLD_ON, TAG_GUESS_ON } from '../../shared/serverEventsLive';
import { LIGHT, LightDots, LightNet, softAhead } from './lightNet';
/* (netauto) a switch between Classic and Light eases each ball's difference out over this long (ms) */
const HAND_MS = 250;
import { ctWorldOf } from '../../shared/simData/contraptions';
import type { EarlySocket } from './earlySocket';
import { KEY_ASK_MS, SHORT_SPAN, SnapExpander, WIRE_VERSION, encodeInputShort } from '../../shared/wire';
import { AckedExpander } from '../../shared/wireAcked';
import { ACKED_ANY, BUNDLE_CHANGES, INPUT_REDUNDANT, WIRE_ACKED } from '../../shared/lossyLive';
import { BUNDLE_EVERY, HEAD2, PING_SLOW, PLAYERS_DIFF, SB_DEMAND, SECS_PAGE, SNAP_ASK, STATS_DIFF, WIRE5, WIRE6, WIRE7 } from '../../shared/wireSizeLive';
import { applyPlayersDiff } from '../../shared/playersWire';
import { LEAD_FRAC, LEAD_MARGIN_MS, LEAD_SPREAD, LEAD_STEADY_MS, LEAD_WINDOW_MS } from '../../shared/leadLive';
import { PAST_NEAR, PAST_NEAR_INSTANT_RTT, PAST_NEAR_MAX, PAST_NEAR_MIN, PAST_NEAR_STEPS, PAST_STRICT, STILL_CATCH } from '../../shared/settleLive';
import { secsState, statsApply, statsSecsApply } from '../../shared/statsWire';
import { encodeAck, encodeBundle, type InputEntry } from '../../shared/inputBundle';
import { WEBTRANSPORT, WT_DRAIN_MS, WT_OLD_GONE_MS, WT_SNAP_WAIT_MS, WT_WAIT_MS } from '../../shared/transportLive';
import { ADAPTIVE, ECHO_EVERY, MOVE_ASK_MS, MOVE_ASKS, MOVE_COOL_MS, MOVE_NOKEY_MS, MOVE_TRIES, moveJitter } from '../../shared/adaptiveLive';
import { StallDetector } from './lossDetect';
import { chosenPath, firstBlocked, forcedPath, mayMoveUp, remember, startPath, takeBack, udpFailed, udpWorked, WtMeter, type NetPath, type PathNote } from '../lib/netPath';
import { CONN_CHOICE, HAND_GAP_MS, HAND_SLACK_MS } from '../../shared/connChoiceLive';
import { WtSocket, wsBackUrl, wtSupported, wtUrl } from './wtSocket';
import { SIM, SIM_RANKED_OFF, canAddPing, pathMayMeasure, saysRankedLine, type GameKind } from './simLink';
import { SEAT_HOLD, SEAT_HOLD_HIDDEN_MS, SEAT_HOLD_MS } from '../../shared/seatHoldLive';
import { PING_SPLIT_LIVE, SERVER_BEHIND_WINDOW_MS, serverBehindShown, splitPing } from '../../shared/pingSplitLive';
import { REDIAL_LAST_MS, REDIAL_LATE_MS, RedialPace } from './redial';
import { FlapGuard, OTHER_MSG, SeatTabs, TAKEN_MSG, cleanClose, displacedBy, type Took } from './seatTabs';
import { serverText } from '../lib/serverText';
import { joinBack } from './joinBack';
import { TLS_PORT_OFFSET, dialGame } from '../../shared/directTls';

/* (rpClanks: a map without props) */
const NO_PROPS: Contraption[] = [];

const TICK_MS = 1000 / TICK_RATE;

interface LocalBall {
  body: Body;
  /* Triple Jump's jumps left as the last snapshot said (drawing another ball's pips) */
  gpAir?: number;
  /* another ball's correction closes quickly until this server tick: a Jet Burst the snapshot showed (its charges went
     down), FAST_CLOSE */
  fastUntil?: number;
  prev: { x: number; y: number; z: number };
  cur: { x: number; y: number; z: number };
  err: { x: number; y: number };
  /* how fast err is changing (tiles per ms): corrections ease in and out instead of starting at full speed */
  errV: { x: number; y: number };
  fix?: { x: number; y: number; n: number };
  keys: number;
  flags: number;
  alive: boolean;
  air: Air;
  shield: boolean;
  /* where it was before this tick's step */
  px: number;
  py: number;
  pvx: number;
  pvy: number;
  /* a ball shape (shared/shapes.ts): its angle before and after this tick's step, and what's left of a correction to
     it (drawn only, eased away) */
  a0?: number;
  a1?: number;
  aErr?: number;
  /* when a correction last brought a blast (BLAST_DV) */
  blastAt?: number;
}

/* (a power of two) */
const PTS_CAP = 2048;
/* (a cell with no features, for the per-step scans: no new empty array per cell per ball per step) */
const NO_FEATS: readonly number[] = [];
/* Estimates the server's tick from snapshot arrivals. Only the least-delayed packets count, so late bursts don't move
 it: the rate from the fastest packet near each end of an 8 s window (servers may run a little off 60 Hz), the offset
 from the fastest packet of the last 3 s. */
class ServerClock {
  /* the arrivals, oldest first: a ring of times (ms) and ticks (net10: no object per snapshot, no shifting the array;
     the same points as before, PTS_CAP being far more than 8 s of them) */
  private ts = new Float64Array(PTS_CAP);
  private tk = new Float64Array(PTS_CAP);
  private h = 0;
  private n = 0;
  rate = 1 / TICK_MS; /* ticks per ms */
  private offset = 0;
  ready = false;
  /* scale: the sandbox's slow motion, the server's ticks per real tick (1 everywhere else) */
  constructor(public scale = 1) {
    this.rate = scale / TICK_MS;
  }
  /* the i-th point's slot, oldest first */
  private at(i: number) {
    return (this.h + i) & (PTS_CAP - 1);
  }
  /* the server now runs at k: the clock follows at once, from the tick it shows now */
  rescale(k: number, t: number) {
    const tick = this.now(t);
    this.scale = k;
    this.rate = k / TICK_MS;
    this.offset = tick - t * this.rate;
    this.n = 0;
  }

  /* how far one snapshot lately moved this clock on (ticks; fading by half in 5 s of snapshots): a room whose ticks
     come late for a stretch and then on time again runs a tick sooner than the clock said by this much (the live
     Cloudflare trace: 0.13 to 0.45; a steady room over a 1 ms link: under 0.03). settleLive.ts PAST_NEAR reads it. */
  jump = 0;
  add(t: number, tick: number) {
    const was = this.ready ? this.now(t) : NaN;
    if (this.n) {
      const lt = this.tk[this.at(this.n - 1)];
      if (tick < lt || tick - lt > 600) this.n = 0;
    }
    if (this.n === PTS_CAP) { this.h = (this.h + 1) & (PTS_CAP - 1); this.n--; }
    const w = this.at(this.n++);
    this.ts[w] = t;
    this.tk[w] = tick;
    while (this.n > 2 && t - this.ts[this.h] > 8000) { this.h = (this.h + 1) & (PTS_CAP - 1); this.n--; }
    const firstT = this.ts[this.h], firstTick = this.tk[this.h];
    void firstTick;
    /* (the points are in time order, so each stretch is a run of them: only its own points are looked at, in the same
       order as a scan of all of them, which took three passes over 480 points a snapshot, 8 ms a second at 10x CPU) */
    if (t - firstT > 4000) {
      const a = this.fastest(0, firstT + 1500), b = this.fastest(this.from(t - 1500), t);
      if (a >= 0 && b >= 0 && this.ts[b] - this.ts[a] > 2000) {
        const fit = (this.tk[b] - this.tk[a]) / (this.ts[b] - this.ts[a]);
        const clamped = Math.max((0.8 * this.scale) / TICK_MS, Math.min((1.2 * this.scale) / TICK_MS, fit));
        this.rate += (clamped - this.rate) * 0.05;
      }
    }
    let best = -Infinity;
    for (let i = this.from(t - 3000); i < this.n; i++) {
      const j = this.at(i);
      best = Math.max(best, this.tk[j] - this.ts[j] * this.rate);
    }
    this.offset = best;
    this.jump = Math.max(this.now(t) - was > 0 ? this.now(t) - was : 0, this.jump * 0.9977);
    this.ready = true;
  }
  /* the first point at or after time `from` (the newest few seconds: a scan back from the end) */
  private from(from: number) {
    let i = this.n;
    while (i > 0 && this.ts[this.at(i - 1)] >= from) i--;
    return i;
  }
  /* the least-delayed packet from the i0-th point to time `to`: the one furthest ahead of a nominal clock (the first
     of equals); its slot, or -1 */
  private fastest(i0: number, to: number) {
    let best = -1, bv = -Infinity;
    for (let i = i0; i < this.n; i++) {
      const j = this.at(i);
      if (this.ts[j] > to) break;
      const v = this.tk[j] - this.ts[j] / TICK_MS;
      if (v > bv) { bv = v; best = j; }
    }
    return best;
  }

  now(t: number) {
    return t * this.rate + this.offset;
  }
  /* the server held its tick for `ms` (a pause): carry on as if that time never passed */
  shift(ms: number) {
    for (let i = 0; i < this.n; i++) this.ts[this.at(i)] += ms;
    this.offset -= ms * this.rate;
  }
}

/* (clientPerfLive.ts PHASE_SET, phaseNote) where the input clock is put in its tick at the frames: `top` short of its
   end, and `k` times the spread the frames saw further from it (a jittery clock crossing the end at some frames and not
   others numbers inputs unevenly), never below `lo`; left where it is while between `u` past the drawn delay's share of a
   tick (your key at the next frame, others drawn well into their step) and a third of `win` past the target; judged
   over `n` frames; moved at `rate` of the clock's rate; at most `max` ticks from where the lead puts it; not moved again
   while it drifts over `drift` ticks a window; only while the round trip is under `rtt` ms and the drawn delay under
   `dmax` ticks. Tests: TB_PHASE='{"on":false}', other numbers, or {"force": ticks} (scripts/phase-sweep.mjs). */
const PHASE = { on: PHASE_SET, top: 0.12, k: 2.5, lo: 0.5, u: 0.3, win: 0.15, n: 30, rate: 0.02, max: 1, drift: 0.02, dmax: 0.35, rtt: 12, ...JSON.parse((globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.TB_PHASE || '{}') } as { on: boolean; top: number; k: number; lo: number; u: number; win: number; n: number; rate: number; max: number; drift: number; dmax: number; rtt: number; force?: number };
/* the three kinds of flag a ball can carry (oneHolder) */
const CARRY_BITS = [BF_RED_FLAG, BF_BLUE_FLAG, BF_NEUTRAL_FLAG] as const;
/* How fast the drawn moment may run ahead or fall behind to catch up with the clock: 5%, so a change in the network
 never shows as a skip or a stall. Further off than this many ticks (a hidden tab, a long freeze), it jumps. */
const SLEW = 0.05;
const SLEW_SNAP = 12;
/* A correction bigger than this (tiles) is a respawn-sized jump: draw it at once. */
const BLEND_MAX = 4;
/* (SPIKE_HOLD_ON) a hold is let go once the server has taken this many of your inputs past the touch with you still in
   (spike-pop r4's undo rule), or after a round trip and this many ms with no word at all */
const SPIKE_HOLD_TICKS = 6;
const SPIKE_HOLD_LATE = 820;
/* Tags are shown before the server confirms only this many ticks past its last snapshot, and only for a touch closing
 at this speed (tiles/s) or more; others wait for the server, held where they were touched. */
const TAG_AHEAD = 12;
const TAG_CLOSING = 1;
/* Prediction off: how long the drawing delay stays up after a late stretch before it eases back down (ms). */
const DELAY_HOLD = 4000;
/* Input timing: the lead is trimmed while every input of the last SLACK_WINDOW ms reached the server more than
 SLACK_SPARE ticks early, and none was late for SLACK_HOLD ms (a late one still pushes it back up at once) */
const SLACK_SPARE = 1;
const SLACK_WINDOW = 4000;
const SLACK_HOLD = 8000;
/* (leadLive.ts LEAD_FRAC: the room's spares a pong carries, over this long) */
const LF_WINDOW = LEAD_WINDOW_MS;
/* How hard a correction may swing another ball's drawn path, in times a ball's own acceleration (8: half a tile/s per
 frame). Measured with scripts/lag-test.ts at 150 ms ± 40: other balls' visible kinks fell by half, at 80 ms by two
 thirds, with the drawn path no further from the server's. */
const BLEND_ACCEL = 8;
/* the game over's still field (shared/endHold.ts): ms a ball drawn ahead by prediction takes to settle where it stopped */
const STILL_EASE = 150;
/* and your own ball stays where prediction had drawn it when that's within this of where the room stopped it (the lead
   it ran ahead; a correction that size blends anyway): the end is a freeze, not a slide back */
const STILL_KEEP = 1.5;
/* (shared/crispEventsLive.ts) other balls' tags, grabs and caps are shown early only this many ticks past the newest
 snapshot */
const CRISP_AHEAD = 10;
/* (crispSure) how far past the snapshot a fast head-on hit is still shown as a pop at once, and how fast is fast (tiles/s) */
const TAG_AHEAD_FAST = 30;
const TAG_FAST = 3;
/* a third ball this close (tiles past touching) to a touch between two others makes a tag guess unsure (it could have
   touched first): predictOthersTags */
const OTHERS_THIRD = 1.5;
/* (grabShown) a server grab within this many ticks of a guessed one, same flag and holder, is that grab: half a second,
   past any guess's error at 150 ms and inside a second grab by the same ball (its pop and three-second wait between) */
const GRAB_SAME = 30;
/* (shared/othersSmoothLive.ts) another ball this close to yours (tiles, centre to centre) has the usual blend, closer
 a quicker one (NEAR_BLEND ms), further a softer one, softest at twice the distance */
const NEAR_YOU = 2;
const NEAR_BLEND = 20;
const FAST_CLOSE = { on: true, jetTicks: 15 } as const;
/* Most of a speed change (tiles/s) that a correction may smooth over. */
const BLEND_SPEED = 3;

/* how far a step your ball rolled through may run (shared/segmentLive.ts): its speed after the step, or with
   SEGMENT_BOUNCE the faster of that and the speed it started at (a bounce ran most of the step at the speed before it:
   18 tiles/s into a wall comes off it at 4, and the old reach read the 0.18-tile step as a jump, so the segment ran
   back from the wall's far side and the drawn ball came off the wall 0.2 tiles early for ~100 ms) */
const segReach = (vx: number, vy: number, pvx: number, pvy: number) => Math.max(Math.hypot(vx, vy), SEGMENT_BOUNCE ? Math.hypot(pvx, pvy) : 0) * DT * 1.5 + 0.05;
/* a speed change (tiles/s) this big in a correction is a blast (bombs push about 20), not keys or a bump */
const BLAST_DV = 8;
/* how long after such a correction it may still be that big (ms) */
const BLAST_GLIDE = 400;

export interface BallView {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  flags: number;
  /* height off the floor, in tiles (ramps) */
  z: number;
  /* (handover-01, Jump 3D) your own ball under the floor's level off an open edge, in tiles down (the predictor's;
     the wire's height is not signed): drawn shrinking and darker, in 3D dropping */
  sink?: number;
  /* (handover-01) another ball past an open edge: drawn at this opacity, 1 down to 0 over the fall */
  fade?: number;
  /* (handover-01) how far into an edge fall, 0 to 1: drawn smaller (down to 0.4 of its size) and see-through (down to 0.35) by it, its colour kept */
  fk?: number;
  /* just grabbed a flag and can't be tagged yet */
  shield?: boolean;
  /* in a cannon (pieces.ts): which one (CannonPiece.n), its aim in aim steps and its charge in ticks */
  /* in: ticks inside (the art's countdown before it fires you, PIECE.cannonWarn) */
  cannon?: { n: number; aim: number; chg: number; in?: number };
  /* multi-layer maps (mapLayers.ts): the layer it's on, when it isn't the ground (render.ts draws by it) */
  fl?: number;
  /* oily tracks: steps still oily (POWER.oilySteps when fresh off a slick), for its sheen */
  oily?: number;
  /* the gravity powerups (powers.ts gpWire): held, a Ground Pound under way, Triple Jump's jumps left */
  gp?: number;
  /* boosting now (shared/boost.ts), for the flame */
  bst?: boolean;
  /* its radius when not the usual (Boostball's big ball) */
  r?: number;
  /* its climb (tiles/s) while off the floor, for a flame or a roll in 3D */
  vz?: number;
  /* a ball shape (shared/shapes.ts SHAPES index, missing: a ball) and its angle (radians) */
  shape?: number;
  a?: number;
  /* its spin (radians a second, the sim's: the predictor's body or the snapshot's; missing: 0), for a classic texture pack's
     ball, which turns by it (render.ts rolls sa) */
  w?: number;
  /* Slow-mo: ticks still slowed (for the time-warp look), and holding one */
  slow?: number;
  slh?: number;
  /* Heavy: ticks of heavy left while it holds one, and 1 while heavy now (heavyArt.ts) */
  hvy?: number;
  hvo?: number;
  /* Rocket and Spin dash (SNAP_SR_MARK): gauge | charge << 8 | bits << 16 (srArt.ts) */
  sr?: number;
}

interface Snap {
  tick: number;
  ack: number;
  balls: Map<number, BallSnap>;
  /* the contraptions' props block (shared/contraptions.ts), when it had one */
  props?: Uint8Array;
  /* the abilities' per-ball block (shared/abilities.ts), when it had one */
  ab?: Uint8Array;
  /* tagged blocks (protocol 19) by mark: the boost meters (shared/boost.ts) */
  tags?: Map<number, Uint8Array>;
}

export interface ChatLine {
  id: number;
  name: string;
  team: Team;
  text: string;
  toTeam: boolean;
  system?: boolean;
  /* said by a spectator */
  spec?: boolean;
  at: number;
  key: number;
  /* the sender's account name, if they have one */
  user?: string;
  /* a quick chat phrase's id */
  quick?: string;
  /* a whisper (shared/whisper.ts): 'from' someone to you, or your own 'to' them; peer is the other person */
  whisper?: 'to' | 'from';
  peer?: number;
  peerName?: string;
  note?: 'join' | 'pop' | 'fun';
  /* a vote's system line: the vote, for its button (ui/voteChip.tsx) */
  vote?: ChatVote;
  fun?: string;
  funTo?: string;
  /* a bot's line (server/botChat.ts): shown with the bot tag; the Bot chat switch (Settings and the Esc menu, beside Spectator chat) hides them */
  bot?: boolean;
}

type Listener = () => void;

/* What the client needs from its connection: a WebSocket, or an in-page socket to a game running in this tab
 (local.ts). Either way the same strings and ArrayBuffers go through it. */
export interface ClientSocket {
  readonly readyState: number;
  /* a link that may lose and reorder binary messages (WebTransport datagrams, stage 2; a test's simulated link):
     shared/lossyLive.ts */
  readonly lossy?: boolean;
  binaryType: BinaryType;
  send(data: string | ArrayBuffer): void;
  close(): void;
  onmessage: ((e: MessageEvent) => void) | null;
  onclose: ((e: CloseEvent) => void) | null;
  onopen: ((e: Event) => void) | null;
}

/* the socket of a game left on purpose (GameClient.abandon): closed for good, so nothing more goes out or comes in */
/* a close whose reason is the room's words to the player (server-rs net.rs kick: taken over, kicked, banned) */
const CLOSE_SAID = 4000;
/* (GameClient.awayClosed: the room's words for away.out, server-rs idle.rs AWAY_OUT_MSG; and how early a close may
   come before the ask's time and still be the out) */
const AWAY_OUT_EN = 'You were away, so we took you out of the game.';
const AWAY_CLOSE_EARLY_MS = 1000;
const DEAD_SOCKET: ClientSocket = { readyState: 3, binaryType: 'arraybuffer', send() {}, close() {}, onmessage: null, onclose: null, onopen: null };

/* the first 3 s after joining: ping samples settle (see the 'pong' case) */
const PING_SETTLE_MS = 3000;

/* the keys a tap of which must reach a tick (client.frame): up (a jump on gravity maps), Jump and action (a hop) */
const TAP_KEYS = KEY_UP | KEY_JUMP | KEY_ACTION;

/* the room's WebTransport offer (its wire answer; `mk`: it gives move keys) */
type WtOffer = { port: number; hash?: number[]; mk?: number; /* it takes a move back to a WebSocket (FEATS wt-move-back) */ mb?: number };
/* a session being dialled (GameClient.tryWt): `seated` the room said the seat is the session's (`mv`: by a move key,
   the game carries on as it is), `ready` a snapshot came on it, `got` its messages so far, read at the swap */
type WtPend = { old: ClientSocket; wt: WtSocket | WebSocket; o: WtOffer; move: boolean; /* a move by hand (moveTo) */ hand: boolean; /* the room leaves the old connection only once told a snapshot came here (`mv` with ack: {t:'sw'} said at ready, {t:'swd'} heard: done) */ ack?: boolean; done?: boolean; tick?: number; /* said `sw`: the key changes sent on the new connection since (upStart, upInput) */ up?: InputEntry[]; oldClosed: CloseEvent | null; got: MessageEvent[]; opened: boolean; seated: boolean; mv: boolean; ready: boolean; timer: ReturnType<typeof setTimeout>; settle: ReturnType<typeof setTimeout> | undefined };
export class GameClient {
  ws: ClientSocket;
  you = 0;
  /* when the room last told you "Joining" (performance.now; 0: never) */
  joiningAt = 0;
  room: RoomInfo | null = null;
  /* the room's physics and timers: a private game's custom rules (shared/rules.ts), the same numbers the server runs */
  phys: Phys = physFor(undefined);
  timing: Timing = TIMING;
  private rulesKey = '';
  mapDef: MapDef | null = null;
  map: ParsedMap | null = null;
  private names = new ShownNames<ChatLine, EndResult>(() => this.you);
  get playersReal(): Map<number, PlayerInfo> {
    return this.names.playersReal;
  }
  get players(): Map<number, PlayerInfo> {
    return this.names.players();
  }
  set players(m: Map<number, PlayerInfo>) {
    this.names.setPlayers(m);
  }
  get chat(): ChatLine[] {
    return this.names.chat();
  }
  set chat(lines: ChatLine[]) {
    this.names.setChat(lines);
  }
  get end(): EndResult | null {
    return this.names.end();
  }
  set end(e: EndResult | null) {
    this.names.setEnd(e);
  }
  /* Generic names on or off (Play.tsx from settings genericNames); numbers stay for this connection */
  setGenericNames(on: boolean) {
    if (this.names.setOn(on)) this.emit();
  }
  realName(id: number): string | undefined {
    return this.playersReal.get(id)?.name;
  }
  /* the players list as the room last sent it (an init's or a players message's), for its changes (shared/playersWire.ts) */
  private playersSent: PlayerInfo[] = [];
  state: GameState = { phase: 'warmup', score: [0, 0], phaseEnds: 0, flags: [] };
  /* Feature state as the server last said, and as of the moment being drawn. */
  featsLatest: { s: number; u: number }[] = [];
  featsView: { s: number; u: number }[] = [];
  /* who privately messaged you in this game, by ball id and name (a guest in a public game may reply to them only:
     server/chatGuard.ts noteWhisper; lib/whisper.ts messageState) */
  messagedBy = new Map<number, string>();
  /* id → [id, score, captures, grabs, tags, pops, returns, holdSec, preventSec]: the rows as this socket has them, the
     base the room's next `statsd` changes apply to (so never cleared between games: the room keeps its own copy) */
  liveStats = new Map<number, number[]>();
  /* (`sp`, shared/statsWire.ts) each row's seconds-played step and the rows' ids, as the room keeps them for this page; like
     liveStats, moved only by the rows the room sends, however far apart (the scoreboard on demand) */
  private liveSecs = secsState();
  /* the scoreboard on demand (SB_DEMAND): a page whose rows stop between readers would show a past game's rows in the
     next one, so the rows the page shows (rowsNow: Scoreboard, PingNote, ratedBadge, a clip's opening rows) are none
     from a join or a new game until the room sends some; statsSeq counts the sends, statsAt is when the last came */
  private statsOld = false;
  statsSeq = 0;
  statsAt = -Infinity;
  rowsNow(): ReadonlyMap<number, number[]> {
    return this.statsOld ? NO_ROWS : this.liveStats;
  }
  /* the end screen's thumbs-up (server/thumbs.ts): who you gave it to (0: nobody yet), whether it's on its way, the
     last refusal, and who gave you one */
  thumbs: { gave: number; sending: boolean; err: string; got: number[] } = { gave: 0, sending: false, err: '', got: [] };
  giveThumb(id: number) {
    if (this.thumbs.gave || this.thumbs.sending) return;
    this.thumbs = { ...this.thumbs, sending: true, err: '' };
    this.send({ t: 'thumb', id });
    this.emit();
  }
      /* a game in this tab (practice, the tutorial), not a server: replays may treat it apart */
  readonly inTab: boolean;
  /* play of the game, sent a moment after the game ends */
  /* top plays, worst first; the last is the play of the game */
  potg: Clip[] | null = null;
  /* the next-map vote: counts so far, and what you picked */
  votes: Record<string, number> | null = null;
  /* each choice's voters (player ids), with the counts */
  voteWho: Record<string, number[]> = {};
  /* approval vote: every choice you back (pick again to take it back) */
  myVotes = new Set<string>();
  vote(mapId: string) {
    const on = !this.myVotes.has(mapId);
    if (on) this.myVotes.add(mapId);
    else this.myVotes.delete(mapId);
    this.myVotes = new Set(this.myVotes);
    this.send({ t: 'vote', mapId, on });
    this.emit();
  }
  /* "Don't auto-join next game" (end screen): one game only; remembered per tab until the room says it took (sitOut
     message), sent again on a join before then */
  sitOut = (() => {
    try {
      return sessionStorage.getItem('tb.sitOut') === '1';
    } catch {
      return false;
    }
  })();
  /* Settings > "Join the next game" off: every game, not just the next (Play.tsx sets it on joining) */
  sitOutAlways = false;
  setSitOut(on: boolean) {
    this.sitOut = on;
    try {
      if (on) sessionStorage.setItem('tb.sitOut', '1');
      else sessionStorage.removeItem('tb.sitOut');
    } catch {
      /* private window: this tab only */
    }
    this.send({ t: 'sitOut', on });
    this.emit();
  }
  error: string | null = null;
  /* the server wants a password before letting us in */
  needPassword = false;
  /* no server in the player's Joiner settings regions could take this join (worker.ts match): the waiting screen offers Any region */
  regionsOut = false;
  /* World refused a Casual joiner game's seat it did not hold (worker.ts match, need 'joiner'): the page goes back to the line */
  joinerFull = false;
  /* (a Casual joiner game's watcher taking a team asks World first, lib/joinerStray.ts joinerTeamAsk: true holds the pick) */
  teamAsk: ((team: Team) => boolean) | null = null;
  closed = false;
  /* a dropped connection being made again by itself, the game kept as it was (shared/seatHoldLive.ts; no screen) */
  reconnecting = false;
  seatGone = false;
  /* this drop began with the room closing for a restart (1012: a deploy's roll, tb-rooms told to stop): GameDrop says so */
  restarted = false;
  ping = 0;
  hold = 0;
  /* last 40 round trips, one a second (the whole round trip: input lead, below) */
  pingHistory: number[] = [];
  /* the readout's split (shared/pingSplitLive.ts): the round trip without the time the ping waited in a stopped room,
     its last 40 for the network graph, and the room's recent waits (when, how long) for "Server behind N ms" */
  netPing = 0;
  netHistory: number[] = [];
  private roomWaits: { at: number; ms: number }[] = [];
  /* the most the room held a ping lately, if that's worth saying (ms; 0: not) */
  serverBehind(now = performance.now()): number {
    if (!PING_SPLIT_LIVE) return 0;
    this.roomWaits = this.roomWaits.filter((x) => now - x.at <= SERVER_BEHIND_WINDOW_MS);
    /* (80 ms or more twice in the window, or once 150 ms or more: shared/pingSplitLive.ts serverBehindShown) */
    return serverBehindShown(this.roomWaits, now);
  }
  /* when this game's first message (init) arrived; pings before PING_SETTLE_MS after it don't count fully */
  private joinedAt = 0;
  lastSnapTick = 0;
  /* a keys ahead test room's relays (keysAhead.ts): made when its init says keysAhead, else null; kaHello: the last wire
     hello sent on this socket, so a join that learns the room is one asks again with `ka: 1` (kaJoin) */
  kaStore: KeysAhead | null = null;
  ttN = 1;
  private ttShift = 0;
  private ttAckWire = asNum(0);
  ttSnaps: SubSnaps | null = null;
  private ttOpen: { seq: number; at: number; done: number } | null = null;
  private ttSpareWas: number | null = null;
  private kaHello: Extract<ClientMsg, { t: 'wire' }> | null = null;
  /* Prediction error per server update, in tiles (for the debug readout and tests). */
  corrMax = 0;
  corrAvg = 0;
  corrN = 0;
  /* each of your ball's corrections (tiles), for tests */
  corrList: number[] = [];
  /* (tests, rapier-room-e2e: snapshots decoded and the room's events heard by kind, in every room, 3D or not) */
  snapsIn = 0;
  evSeen: Record<string, number> = {};
  /* the same for everyone else's extrapolated balls */
  othersAvg = 0;
  othersP95: number[] = [];
  /* tag prediction health, for tests: predicted, confirmed by the server, and undone */
  tagStats = { predicted: 0, confirmed: 0, undone: 0, confirmMs: [] as number[], selfCorr: [] as number[], selfPredicted: 0, selfConfirmed: 0, selfUndone: 0,
    /* each guess on another ball: how hard the touch was, ticks past the last snapshot, and the server's answer */
    log: [] as { id: number; closing: number; ahead: number; head: number; res: number; sure: boolean }[],
    /* touches too unsure to guess: held at the touch, then popped there or let go */
    held: 0, heldPopped: 0, heldReleased: 0 };
  /* snapshot corrections (tiles) for balls within 1.5 tiles of another ball, yours and others', for tests */
  contactCorr = { self: [] as number[], others: [] as number[] };
  /* the server tick your ball and everyone else are drawn at, as of the last view(), and the tick your newest input
     runs at on the server (for tests: input minus self is the input delay on screen) */
  viewTicks = { self: 0, others: 0, input: 0 };
  /* server tick minus input seq: an input seq runs on the server at seq + this */
  private seqTick = 0;

  private snaps: Snap[] = [];
  private clock = new ServerClock();
  /* the sandbox's slow motion (game/sandbox.ts): the in-tab server now ticks k times as fast as normal */
  setTimeScale(k: number) {
    this.clock.rescale(k, performance.now());
  }
  /* the sandbox's "can't pop": don't show your own pops before the server says so (it won't) */
  invincible = false;
  private inputTick = 0;
  /* Extra ticks of lead, tuned from the server's input-buffer byte. */
  private leadAdj = 1;
  private calmSince = 0;
  /* your inputs' time to spare at the server (ticks), from snapshots (see onSnapshot) */
  private slack: { t: number; q: number }[] = [];
  /* input seqs sent that no snapshot has shown the server hearing or running yet */
  private unheard: number[] = [];
  private starvedAt = 0;
  private sentKeys = -1;
  /* jump keys seen down since the last tick's input (frame: a tap between two ticks still goes out) */
  private tapLatch = 0;
  private sentSeq = 0;
  /* abilities (shared/abilities.ts): the aim toward the pointer now (Play sets it; 0: none), the last one sent, and the
     aim the server runs with at each input seq (the newest sent at or before it), for the replay */
  aimNow = 0;
  private sentAim = 0;
  private abAim = new Map<number, number>();
  /* Arrow aim: Keys (shared/arrowAim.ts; Play sets it from Settings): while the Arrows key is held the move keys turn
     the aim; keyAimCode is that aim while it's on (0: off). arrowAims: others' aims while they draw (the arrows block) */
  keyAimOn = false;
  /* Grapple aim (Play sets it from Settings): false, the default, sends no aim while only the Grapple key is down, so
     the rope goes to the nearest wall (shared/abilities.ts nearestHold); true aims it at the pointer */
  grapplePointer = false;
  /* the mouse button held over the game (Play.tsx): the Grapple key down, aimed at the pointer */
  grappleMouse = false;
  /* the ability keys (KEY_AB1...) bound to the Jump key too (Play sets it from Settings): on a Jump map, Up hops while
     that one aims (arrowAim.ts KeyAimOpts.upHop) */
  jumpShare = 0;
  private kAim = newKeyAim();
  keyAimCode = 0;
  /* (the key aim a tick before the newest, so your aim line is drawn between input ticks: smooth at any frame rate) */
  private kAimPrev = 0;
  private arrowAims = new Map<number, number>();
  /* messages actually sent, for tests */
  inputsSent = 0;
  starves = 0;
  private alpha = 0;
  private pendingEvents: { tick: number; ev: GameEvent }[] = [];
  private listeners = new Set<Listener>();
  /* `shown`: its effects already played from a prediction. `heard`: a neutral flag handover whose cue a guess already
     played, handed to another ball than the room's (handHeard): the page shows it but plays no cue */
  onEvent: ((ev: GameEvent, shown?: boolean, heard?: boolean) => void) | null = null;
  onHiddenMessage: (() => void) | null = null;
  /* the frames held under a lobby that covers the field (lib/drawHold.ts): the game steps on messages, as hidden */
  drawHeld = false;
  /* a game hosted on someone's computer (pages/Hosted.tsx): whose, for the note where the region shows */
  hostedBy: { name: string; you: boolean } | null = null;
  onChat: ((c: ChatLine) => void) | null = null;
  /* a teammate called for a pass (the page plays the sound) */
  onPassCall: ((id: number) => void) | null = null;
  tauntLeft: { free: number; price: number } | null = null;
    /* more listeners for the room's chat lines beside the page's onChat (lib/chatUnread.ts): the page sets onChat once
     its canvas is up, after the game was shown, so a hook kept in that slot was dropped and a whisper never badged;
     called once the line is in `chat` (onRoomMsg's hooks run before it is) */
  readonly chatWatchers = new Set<(c: ChatLine) => void>();
  /* team voice chat (game/voice.ts): the room's 'voice' and 'rtc' messages */
  voiceTap: ((msg: Extract<ServerMsg, { t: 'voice' | 'rtc' }>) => void) | null = null;
  /* match recording (recorder.ts): every message and snapshot as it arrives */
  tap: ((msg: ServerMsg) => void) | null = null;
  tapSnap: ((tick: number, balls: BallSnap[], ab?: Uint8Array, arrows?: Uint8Array) => void) | null = null;
  /* the clip buffer (clipBuffer.ts): the same, on its own hooks so it runs whether or not the match is recorded */
  clipTap: ((msg: ServerMsg) => void) | null = null;
  clipTapSnap: ((tick: number, balls: BallSnap[]) => void) | null = null;
  /* the scoreboard on demand (shared/wireSizeLive.ts SB_DEMAND): what reads the rows now (scoreboards up, Play.tsx; the
     ranked "Play m:ss more to count" line, ui/ratedBadge.tsx; the match recorder recording, recorder.ts), the rate
     last said (in the hello or since), the one the hello said, and whether this room takes it (its answer's `sb`) */
  sbBoards = 0;
  sbRanked = false;
  sbRec: (() => boolean) | null = null;
  sbRate: SbRate = 1;
  private sbHello: SbRate = 1;
  private sbOn = false;
  /* every second while a board or the ranked countdown is up, every 10 s while the recorder records, else never */
  sbWant(): SbRate {
    return this.sbBoards > 0 || this.sbRanked ? 1 : this.sbRec?.() ? 10 : 0;
  }
  /* this room sends the rows at the rate the page says (its answer's `sb`); false: every second, as before */
  get sbLive() {
    return this.sbOn;
  }
  /* the rate the page wants changed: said to a room that takes it (never on a timer). Once after the current task, so
     a board that unmounts as another mounts (the pinned board and the Esc board) says nothing */
  private sbQueued = false;
  sbCheck() {
    if (!SB_DEMAND || this.sbQueued) return;
    this.sbQueued = true;
    queueMicrotask(() => {
      this.sbQueued = false;
      const e = this.sbWant();
      if (e === this.sbRate) return;
      this.sbRate = e;
      if (this.sbOn) this.send({ t: 'sb', e });
    });
  }
  private roomHooks = new Set<(msg: ServerMsg) => void>();
  onRoomMsg(fn: (msg: ServerMsg) => void) {
    this.roomHooks.add(fn);
    return () => void this.roomHooks.delete(fn);
  }
  lastRated: Extract<ServerMsg, { t: 'rated' }> | undefined;
  lookNote: { text: string; at: number } | null = null;
  /* bot games gathered (server/merge.ts): the fresh game you'll be moved to, its people, and when (performance.now()) */
  /* (on: a game already being played, offered from the page: Play.tsx WaitGather) */
  /* (say: the page's own offer, which asks the room to tell the others: 'moving') */
  /* (runs: Dedicated or Cloud, when the offer knows it, for the banner's "US West · Dedicated · about 140 ms") */
  moveOffer: { room: string; n: number; at: number; on?: boolean; say?: boolean; runs?: string; region?: string } | null = null;
  /* watching, not by your choice: why and the team you were on (shared/watchWhy.ts; Play.tsx WatchNotice); at: when it
     came (a new one plays the notice sound) */
  watching: { why: WatchWhy; team?: Team; at: number } | null = null;
  /* asked "Are you there?" when the connection went: the game and the team, for the banner on the rejoin (awayWhileGone) */
  private askedGone: { room: string; team: Team } | null = null;
  /* away in a public game (the room's {t:'afk', out:1}, server-rs idle.rs): out of the game s seconds after at unless
     there is input (Play.tsx AreYouThere) */
  afkWarn: { s: number; at: number } | null = null;
  /* the room put you out for being away, or closed a game nobody played: its line, in the page's language (Play.tsx
     goes to the Play page with it) */
  awayLine: string | null = null;
  /* seated on a farther server because yours has none up: where (at), your
     region (home), whether one is starting there and about when; from the site's goto (worker.ts gotoRoomHost), shown by
     ui/farSeat.tsx FarLine */
  far: { at: string; home: string; starting: boolean; eta: number } | null = null;
  /* a Backup Server starting for this join (worker.ts gotoRoomHost boot, server/rustBackup.ts): the wait says so
     (game/joinWait.tsx) until its room's first message */
  booting = false;
  /* (the region of that Backup room, from the goto: the wait's "Dedicated server starting" line, game/joinWait.tsx) */
  bootRegion: string | null = null;

  /* prediction */
  predict = true;
  interpMs = 50;
  /* the spare the lead trim works toward, ticks (SLACK_SPARE; a staff tick room sets its own, trialSpare) */
  slackSpare = SLACK_SPARE;
  netcode: 'classicgame' | 'classic' = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.NETCODE === 'classic' ? 'classic' : 'classicgame';
  correction: 'blend' | 'classicgame' = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.CORR === 'classicgame' ? 'classicgame' : 'blend';
  /* Light netcode (game/lightNet.ts, shared/lightNetLive.ts): no physics here, the server's newest update rolled on to
     the moment drawn. On only when the player picks it (the third choice, 'off', setNetcode). */
  light = false;
  /* (the netcode pick's Light alone: `light` is also on while `following`) */
  private lightPick = false;
  /* (shared/rustSimLive.ts RP_FOLLOW) why this map is drawn from the server's updates and not predicted: the Rust
     predictor's reason (rpWhy), '' while it predicts. `onFollow` hears each change (the HUD's badge says Light:
     ui/qualityBadge.tsx). */
  following = '';
  onFollow: ((why: string) => void) | null = null;
  onMapChange: ((next: MapDef | null) => void) | null = null;
  /* (`predict` as it was before following, where no netcode was picked: tests) */
  private followPredict: boolean | null = null;
  private netBusy = false;
  readonly lightNet = new LightNet();
  readonly lightDots = new LightDots();
  /* Light's knocks (no world steps there, so no clanks()): found per update, sounded at their tick (lightKnocksDue) */
  private readonly lightKnocks = new LightKnocks();
  private lightKnockQ: { tick: number; k: Knock }[] = [];
  /* the netcode picked in Settings (null until setNetcode: predict and netcode stay as set, as tests set them) */
  private netPick: 'auto' | 'classicgame' | 'classic' | 'off' | null = null;
  /* (netauto) ms spent replaying snapshots (reconcile) since the page began; pages/Play.tsx adds frame()'s own and reads
     the share for Auto's Light step (shared/clientPerfLive.ts AUTO_LIGHT_PRED) */
  predMs = 0;
  /* (netauto) Automatic's Light: Auto quality's last step (pages/Play.tsx, game/autoNotch.ts 'light') for a computer that
     can't keep up with prediction; only while the pick is 'auto' */
  autoLight = false;
  /* (netauto) a switch between Classic and Light: what was drawn at the switch (handFrom; back to prediction, Light stays
     drawn until a snapshot has replayed the world, handReady), then each ball's difference in place and speed from the
     new netcode's first frame, eased out over HAND_MS (hand, from handAt) so nothing jumps */
  private handFrom: Map<number, BallView> | null = null;
  private handFromAt = 0;
  private handReady = false;
  private handRecon = false;
  private hand = new Map<number, { x: number; y: number; vx: number; vy: number }>();
  private handAt = 0;
  /* Key events wait for the server (shared/serverEventsLive.ts): pops, bombs, grabs, caps and pickups aren't guessed
     here, they show with the server's word; touches that may be tags hold the other ball (tagHold) until then */
  serverEvents = SERVER_EVENTS_ON;
  /* with serverEvents: tags with your ball the sure-guess rule calls still pop at the drawn touch (TAG_GUESS_ON) */
  tagGuess = TAG_GUESS_ON;
  /* with serverEvents: bombs the strict sure-rule calls go off at the drawn touch (BOMB_GUESS_ON), and the rest hold
     their ball at the touch till the server's word (BOMB_HOLD_ON) or let it roll on */
  bombGuess = BOMB_GUESS_ON;
  /* The smooth timeline (shared/timelineLive.ts): in Classic the balls are drawn from a short history of their stepped
     positions at a drawn moment that runs at the tick rate and follows the one the delay sets (disp, in stepDelayed) at
     TIMELINE.slew, at TIMELINE.catch once over TIMELINE.far off, at most TIMELINE.ahead ahead of it; the world, the
     inputs, the delay and the corrections stay as they are, so a swing of the clock estimate, the server's late stretch
     or its catch-up, is a moment more (or a tick less) drawn latency that eases out, never a speed change or a
     correction. Your ball, and with TIMELINE.others every ball, so the scene drawn is one moment. */
  smoothTimeline = TIMELINE_ON;
  smoothOthers: boolean = TIMELINE.others;
  /* (not in a game with a Minimum ping floor, whose hold was tuned to the old timing, scripts/min-ping-test.ts; not
     for Light, which has its own delay; not for Instant, whose drawn moment is the input clock) */
  private get smoothNow() {
    return this.smoothTimeline && !this.hold && !this.light && this.netcode !== 'classic';
  }
  /* (shared/timelineLive.ts TIMELINE_BIG: the big ball at your ball's moment too) */
  smoothBig = TIMELINE_BIG;
  private smoothed(id: number) {
    return id === this.you || this.smoothOthers || (this.smoothBig && isBigBall(id));
  }
  /* each ball's stepped positions and speeds by input number (a ring of TIMELINE.ring: seq, then x, y, z, vx, vy, and
     whether the ball jumped into it), written by stepLocal, by the replay and by the reset to a snapshot; and the drawn
     moment, in input numbers like disp */
  private hist = new Map<number, { seq: Int32Array; p: Float64Array; jump: Uint8Array }>();
  private drawDisp = 0;
  /* (shared/settleLive.ts) the switches, per client for tests */
  pastStrict = PAST_STRICT;
  pastNear = PAST_NEAR;
  private nearAt = 0;
  /* (PAST_NEAR) the lead's cushion before the rule's first step: at most PAST_NEAR_STEPS ticks on top of it until the
     trim has taken the lead below it again. In the page's sandbox (the room in a worker) steps without a limit took the
     lead from 2.3 to 6.3 ticks in a 30 s game (scripts/bench/latency-probe.mjs); a single one left late inputs on the
     live trace (the drawn clock trails a clock that jumped by over a tick, and one tick doesn't cover it) */
  private nearAdj = Infinity;
  /* (PAST_NEAR) times the lead went up a tick before an input was late */
  nears = 0;
  stillCatch = STILL_CATCH;
  /* (clientPerfLive.ts PHASE_SET) the game's phase, per client for tests; phaseLead: ticks the input clock is moved on
     (eased toward phaseWant); phaseStats: what it measured and did */
  phaseTune = PHASE;
  private phaseLead = 0;
  private phaseWant = 0;
  private phaseSetOnce = false;
  private phaseOut = 0;
  private phasePrev = -1;
  private phaseDrift = 0;
  private phaseWander = 0;
  private phaseWins = 0;
  /* (the longest of the last few round trips, ms) */
  private phaseRtt = Infinity;
  private phaseAt = 0;
  private phasePer = 0;
  private phaseN = 0;
  private phaseC = 0;
  private phaseS = 0;
  phaseStats = { sets: 0, mean: NaN, sd: NaN, want: NaN, lead: 0, drift: 0, wander: 0, late: 0 };
  /* (tests: each setting, when a test gives it an array) */
  phaseLog: { at: number; m: number; sd: number; want: number; lead: number; adj: number; lv: number; delay: number }[] | null = null;
  /* Each drawn frame (view): where the input clock is in its tick (inAlpha). Over `n` frames on a screen at the tick
     rate, its circular mean and spread; when it's out of place the first time in a game, or two windows running after
     (the lead or the clock moved it), the input clock is moved to `want` by the share of a tick between them, which
     keeps the input each frame sends the same (no input numbered a tick earlier or later at the frame). */
  private phaseNote(now: number) {
    const T = this.phaseTune;
    const dt = now - this.phaseAt;
    this.phaseAt = now;
    if (!T.on || dt <= 0 || dt > 100) return;
    this.phasePer = this.phasePer ? this.phasePer + (dt - this.phasePer) * 0.05 : dt;
    if (this.netcode !== 'classicgame' || this.light || !this.predict || this.hold || this.simDelay < 0 || !this.clock.ready || this.frozenAt || this.endStill || this.hiddenAt || Math.abs(this.phasePer * this.clock.rate - 1) > 0.03 || Math.abs(this.phaseWant - this.phaseLead) > 0.01) {
      this.phaseN = this.phaseC = this.phaseS = 0;
      return;
    }
    /* (tests: the input clock moved by `force` ticks once, and left there) */
    if (typeof T.force === 'number') {
      if (!this.phaseSetOnce) { this.phaseSetOnce = true; this.phaseWant = T.force; this.phaseStats.sets++; this.phaseStats.lead = T.force; }
      return;
    }
    const a = this.inAlpha * 2 * Math.PI;
    this.phaseC += Math.cos(a);
    this.phaseS += Math.sin(a);
    if (++this.phaseN < T.n) return;
    const R = Math.min(1, Math.hypot(this.phaseC, this.phaseS) / this.phaseN);
    let m = Math.atan2(this.phaseS, this.phaseC) / (2 * Math.PI);
    if (m < 0) m += 1;
    const sd = Math.sqrt(-2 * Math.log(Math.max(1e-9, R))) / (2 * Math.PI);
    this.phaseN = this.phaseC = this.phaseS = 0;
    const want = Math.max(T.lo, 1 - T.top - T.k * sd);
    const st = this.phaseStats;
    st.mean = m;
    st.sd = sd;
    st.want = want;
    /* (how far it moved since the window before, with no move of ours between: a screen not quite at the tick rate, 59.94
       Hz say, moves it the same way every window and through every point of the tick in under a minute, which no
       setting holds; then it's left where it is) */
    const half = (x: number) => x - Math.round(x);
    /* (a jump over a tenth of a tick is the lead or the clock moving, not drift: left out) */
    if (this.phasePrev >= 0 && Math.abs(half(m - this.phasePrev)) <= 0.1) {
      this.phaseDrift += (half(m - this.phasePrev) - this.phaseDrift) * 0.3;
      this.phaseWander += (Math.abs(half(m - this.phasePrev)) - this.phaseWander) * 0.3;
      this.phaseWins++;
    }
    this.phasePrev = m;
    st.drift = this.phaseDrift;
    st.wander = this.phaseWander;
    st.late = this.lateP95;
    if (this.phaseRtt > T.rtt || this.simDelay > T.dmax) return;
    /* (drifting: the input clock back where the lead puts it, since no point holds and a moved one only drew the field
       further ahead: at 59.94 Hz others' jerks 7.8 to 12.7 a minute with it left moved. Not set before four windows
       have measured the drift) */
    if (Math.abs(this.phaseDrift) > T.drift) {
      if (this.phaseWant) { this.phaseWant = 0; this.phasePrev = -1; st.lead = 0; }
      return;
    }
    if (this.phaseWins < 4) return;
    /* (a point that already shows your key at the next frame with others drawn well into their step is left where it
       is: `u` past the drawn delay's share of a tick, and not past `want`) */
    const d = this.simDelay - Math.floor(this.simDelay), lo = Math.min(want, Math.max(T.lo, d + T.u));
    const inPlace = m >= lo - (this.phaseSetOnce ? sd : 0) && m <= want + T.win / 3 + (this.phaseSetOnce ? sd : 0);
    let x: number;
    if (!this.phaseSetOnce) {
      this.phaseSetOnce = true;
      if (inPlace) return;
      x = want - m;
    } else {
      /* (moved out of place since: to `want` by the nearest way, so a point that crossed the tick's end since is brought
         back across it, and the inputs the frames send stay where the lead puts them) */
      if (inPlace) {
        this.phaseOut = 0;
        return;
      }
      if (++this.phaseOut < 2) return;
      /* (of the moves that bring it back, the one that keeps this offset nearest none: a trim of the lead that moved the
         point is kept in whole ticks, so the lead's own cushion still works, rather than undone and done again) */
      const x0 = -half(m - want);
      x = [x0 - 1, x0, x0 + 1].reduce((a, b) => (Math.abs(this.phaseLead + b) < Math.abs(this.phaseLead + a) ? b : a));
      if (Math.abs(this.phaseLead + x) > T.max) return;
    }
    this.phaseOut = 0;
    this.phaseSetOnce = true;
    this.phasePrev = -1;
    this.phaseWant = this.phaseLead + x;
    st.sets++;
    st.lead = this.phaseWant;
    if (this.phaseLog) this.phaseLog.push({ at: now, m, sd, want, lead: this.phaseWant, adj: this.leadAdj, lv: this.lead, delay: this.simDelay });
  }
  /* (jump: the ball didn't roll into this step's position, a portal trip, a blink, a swap, a respawn: drawn as a jump) */
  private record(id: number, seq: number, b: LocalBall, jump: boolean) {
    const R = TIMELINE.ring;
    let h = this.hist.get(id);
    if (!h) this.hist.set(id, (h = { seq: new Int32Array(R).fill(-1), p: new Float64Array(R * 5), jump: new Uint8Array(R) }));
    const i = ((seq % R) + R) % R, q = b.body.getPosition(), v = b.body.getLinearVelocity();
    h.seq[i] = seq;
    h.p[i * 5] = q.x;
    h.p[i * 5 + 1] = q.y;
    h.p[i * 5 + 2] = b.air.z;
    h.p[i * 5 + 3] = v.x;
    h.p[i * 5 + 4] = v.y;
    h.jump[i] = jump ? 1 : 0;
  }
  private recordAll(seq: number, jumped: Set<number>) {
    for (const [id, b] of this.balls) if (this.smoothed(id)) this.record(id, seq, b, jumped.has(id));
  }
  /* where a ball was at drawn input number d: between the nearest stepped positions either side (a step the ring
     hasn't got, a snapshot that jumped the world on, is bridged in a straight line), or past the newest step (top)
     carried on at that step's speed; null until the ring has a step at or before d */
  private histAt(id: number, d: number, top = this.simSeq): { x: number; y: number; z: number; jump?: boolean } | null {
    const h = this.hist.get(id);
    if (!h) return null;
    const R = TIMELINE.ring, k = Math.min(Math.floor(d), top);
    const at = (q: number) => { const i = ((q % R) + R) % R; return h.seq[i] === q ? i : -1; };
    let a = -1, b = -1;
    for (let q = k; q > k - R && a < 0; q--) a = at(q);
    if (a < 0) return null;
    for (let q = k + 1; q <= top && q < k + R && b < 0; q++) b = at(q);
    const P = h.p, ax = P[a * 5], ay = P[a * 5 + 1], az = P[a * 5 + 2];
    if (b < 0) {
      const t = Math.min(Math.max(0, d - h.seq[a]), TIMELINE.ahead + 1) / TICK_RATE;
      return { x: ax + P[a * 5 + 3] * t, y: ay + P[a * 5 + 4] * t, z: az };
    }
    const u = (d - h.seq[a]) / (h.seq[b] - h.seq[a]), bx = P[b * 5], by = P[b * 5 + 1];
    /* (a jump between the two: its tick's path runs back from the far end along its speed, as stepLocal draws it) */
    if (h.jump[b] || (bx - ax) ** 2 + (by - ay) ** 2 > 9) return { x: bx - (P[b * 5 + 3] * (1 - u)) / TICK_RATE, y: by - (P[b * 5 + 4] * (1 - u)) / TICK_RATE, z: P[b * 5 + 2], jump: true };
    return { x: ax + (bx - ax) * u, y: ay + (by - ay) * u, z: az + (P[b * 5 + 2] - az) * u };
  }
  /* every smoothed ball's drawn spot at the drawn moment (before its history is rewritten) */
  private drawnHist(top = this.simSeq) {
    const m = new Map<number, { x: number; y: number; jump?: boolean }>();
    if (!this.smoothNow || !this.drawDisp) return m;
    for (const id of this.balls.keys()) if (this.smoothed(id)) { const p = this.histAt(id, this.drawDisp - 1, top); if (p) m.set(id, p); }
    return m;
  }
  /* a shift of where a ball is drawn from (its history rewritten, the drawn moment moved): into its correction offset,
     so the drawn ball stays put and the change eases out like a correction (not across a jump, which is drawn as one) */
  private histShift(id: number, from: { x: number; y: number; jump?: boolean } | null | undefined, to: { x: number; y: number; jump?: boolean } | null) {
    const b = this.balls.get(id);
    if (!b || !from || !to || from.jump || to.jump) return;
    b.err.x += from.x - to.x;
    b.err.y += from.y - to.y;
    if (this.correction === 'classicgame') { const n = Math.max(1, Math.ceil(1000 / this.frameMs / 10)); b.fix = { x: b.err.x / n, y: b.err.y / n, n }; }
  }
  /* (shared/segmentLive.ts) a correction's drawn segment starts where the replay's last step started (reconcile) */
  segmentReal = SEGMENT_ON;
  /* with serverEvents: your own grabs and caps when no one else is near (GRAB_GUESS_ON) */
  grabGuess = GRAB_GUESS_ON;
  /* with serverEvents: your own powerup pickups when no one else is near (PU_GUESS_ON) */
  puGuess = PU_GUESS_ON;
  bombHold = false;
  /* a tag the server's word brings while the drawn balls are apart eases them into contact first (meetPop) */
  popMeetOn = POP_MEET_ON;
  private meets = new Map<number, { ev: GameEvent; at: number; mover: number; anchor: number; popped: number; from: { x: number; y: number }; view: BallView; was?: { x: number; y: number }; now?: { x: number; y: number } }>();
  /* what view() drew last, by ball (meetPop starts from there) */
  private drawnLast = new Map<number, BallView>();
  /* each meet's time from the server's word to the pop shown (ms), and its gap closed (tiles), for tests */
  meetStats: { ms: number; gap: number }[] = [];
  /* Light: ticks the moment drawn sits behind the clock's newest on top of lightDelay (0: none; for measuring) */
  lightLag = 0;
  /* Light: how far behind the clock the field is drawn (ticks, eased like interpDelay): only as far as most updates
     come late (LIGHT.lateQ of the last 3 s, at most LIGHT.lateMax), so a server that runs its ticks unevenly isn't
     rolled on past what it has done and then pulled back. 0 on an even feed. */
  private lightDelay = 0;
  private lightLate = 0;
  /* the last input seq the local world has stepped (Classic: always seq), how far it trails seq (ticks, eased), and the
   seq the last frame wanted it at */
  private simSeq = 0;
  private simDelay = -1;
  private simWant = 0;
  /* the input clock's fraction of a tick, last frame */
  private inAlpha = 0;
  /* the mode last frame, and whether the delay is easing to a new mode (no jumps then, however far) */
  private lastNetcode: 'classicgame' | 'classic' | '' = '';
  private switching = false;
  private frameMs = 1000 / 60;
  private world: World | null = null;
  private balls = new Map<number, LocalBall>();
  /* when view() last eased the shapes' angle corrections */
  private angEasedAt = 0;
  /* eggball: the loose egg, flown to the present on its own (eggPredict.ts) */
  readonly eggPred = new EggPredictor();
  /* Eggball: calls for a pass (eggUi.ts): your send limit and your teammates' markers */
  readonly passCalls = new PassCalls();
  /* Eggball: teammates' aims (shared/teamAim.ts): the room said it takes ours (`ta`), theirs by ball id (the newest
     snapshot's bytes), our send pace, the drawn ones eased between updates */
  taOn = false;
  teamAims = new Map<number, number>();
  readonly aimSender = new AimSender();
  readonly aimSmooth = new AimSmoother();
  /* send our aim byte (eggUiPage.ts paces it); nothing to a room that didn't say `ta` */
  sendAim(b: number) {
    if (this.taOn && this.ws.readyState === 1) this.put(encodeAim(b).buffer as ArrayBuffer);
  }
  /* the new modes (shared/modes.ts): Race, Infection and Light trails' prediction and drawing (game/modes/*) */
  modeC: ClientMode | null = null;
  /* a mini-game's messages for its part while its code loads (game/minisLoad.ts) */
  private modeWait: Extract<ServerMsg, { t: 'mode' }>[] | null = null;
  /* Boost (shared/boost.ts): the meters and pads in prediction */
  readonly boostP = new BoostPred();
  /* item pads (shared/items.ts): every ball's item, the pads and your Item key in prediction */
  readonly itemP = new ItemPred();
  /* contraptions (shared/contraptions.ts): their drawn poses and corrections (ctPredict.ts) */
  readonly ctp = new CtPredict();
  /* eggball: your throw, until the server's state has it: the input seq it goes with, and when (for the slow after) */
  private myThrow: { seq: number; at: number } | null = null;
  /* Frisbee: your catch as the egg predictor saw it (the input seq it came after), until the server's state has it, so
     your ball stops on the very tick the server stops it */
  private myCatch: { seq: number; at: number } | null = null;
  /* your pop shown before the server confirms it: when, the input seq it happened on, and whether a tag did it */
  private predPop: { at: number; seq: number; tag?: boolean; x?: number; y?: number } | null = null;
  /* The hazards pack (shared/traps.ts): crumbling floors and triggered spike traps your own ball set off, by feature,
     until the server's word for them comes (it goes when it does, or after a round trip and a bit if it never does). */
  private trapPred = new Map<number, { s: number; u: number; at: number }>();
  readonly trapSt = (i: number) => this.trapPred.get(i) ?? this.featsLatest[i];
  /* your flag grab, shown the moment you touch it; undone if the server doesn't agree in time */
  private predGrab: { flag: number; at: number; from?: number; seq?: number } | null = null;
  /* your cap, shown the moment you touch your flag with theirs; `flags` is the flag state from before, put back if the
     server doesn't agree; `touched`: the latest replay touched your flag too (the cap still holds) */
  private predCap: { seq: number; at: number; flags: GameState['flags'] } | null = null;
  private capTouched = false;
  lastPredictedGrabFx = 0;
  /* (home: the flag left its spot, your grab of it there; false: a neutral flag handed on to you by a guessed tag, the
     spot already empty, so no pulse there: spotPulse) */
  onPredictedGrab: ((flag: number, home: boolean) => void) | null = null;
  /* two balls just touched (x, y where, strength 0..1), for the clank */
  /* what was hit: another ball, a wall, or a rubber wall */
  /* (metal: a metal wall, block or prop, or an anvil: a clank) */
  /* (heavy, heavy-wall: a mars ball meeting a ball or another mars ball, or a wall: sound.ts heavyThud) */
  /* (who: the ball that hit, for the boing's rate limit; -1 not known) */
  onClank: ((x: number, y: number, strength: number, kind: ClankKind, who?: number) => void) | null = null;
  /* the server's cap for one this page guessed and showed already (game/capMoment.ts) */
  onCapSure: ((id: number) => void) | null = null;
  private touching = new Set<string>();
  private clankAt = new Map<string, number>();
  private preVel = new Map<unknown, { x: number; y: number }>();
  /* (clientPerfLive.ts GC_PREDICT) kept and refilled: each body's speed before the step, the reconcile's maps, each
     ball's before entry, and the balls as two lists */
  private gcPreVel = new WeakMap<object, { x: number; y: number }>();
  private gcBefore = new Map<number, { x: number; y: number; z: number; vx: number; vy: number; alive: boolean }>();
  private gcBeforeOf = new Map<number, { x: number; y: number; z: number; vx: number; vy: number; alive: boolean }>();
  private gcReleased = new Map<number, { x: number; y: number }>();
  private gcAngBefore = new Map<number, number>();
  private gcIds: number[] = [];
  private gcBalls: LocalBall[] = [];
  /* other balls we popped on our screen (tags) before the server confirmed, and bombs we set off locally */
  private predOthers = new Map<number, { at: number; seq: number; x: number; y: number; oo?: boolean }>();
  /* other balls drawn held where you touched them while the server decides a tag we didn't guess */
  private tagHold = new Map<number, { at: number; seq: number; x: number; y: number }>();
  /* (shared/serverEventsLive.ts SPIKE_HOLD_ON) your ball drawn held where it touched a hazard that pops it, until the
     server's pop (drawn there) or SPIKE_HOLD_TICKS inputs past the touch with you still in (let go, gliding back).
     Only the drawn ball: the predictor, the camera (holdCam), inputs and every other ball go on as before. */
  spikeHoldOn = SPIKE_HOLD_ON;
  private spikeHold: { at: number; seq: number; x: number; y: number; cause: string } | null = null;
  /* for tests: holds started, ended by the server's pop, let go (and how long each let-go one was held, ms) */
  holdStats = { held: 0, popped: 0, released: 0, releasedMs: [] as number[], causes: {} as Record<string, number> };
  /* where your ball would be drawn without the hold (the camera follows this), null when not held */
  holdCam: { x: number; y: number } | null = null;
  /* the touch, at once (pages/Play.tsx: flash, squash, spark and a clank) */
  onSpikeHold: ((x: number, y: number, cause: string) => void) | null = null;
    /* hold your drawn ball at (x, y): live steps only (a replay's touch was seen live, or is the room's to tell) */
  private holdAt(x: number, y: number, seq: number, cause: string, replay: boolean) {
    /* (Light draws your ball from the server's updates: nothing to hold) */
    if (!this.spikeHoldOn || !this.serverEvents || replay || this.spikeHold || this.light) return;
    this.spikeHold = { at: performance.now(), seq, x, y, cause };
    this.holdStats.held++;
    this.holdStats.causes[cause] = (this.holdStats.causes[cause] ?? 0) + 1;
    this.onSpikeHold?.(x, y, cause);
  }
  /* balls a wrong pop guess hid, and where: they come back from there and glide to where they really are */
  private revive = new Map<number, { x: number; y: number }>();
  private lastAck = 0;
  /* when a tag guess on this ball (or yours) was last undone: no new guess for a second, so it can't flicker */
  private tagUndoneAt = new Map<number, number>();
  private lastTagAt = 0;
  private bombUsedAt = new Map<number, number>();
  /* Rolling Bombs set off here since the last snapshot (holder id → the input seq it went off on) */
  private blastUsedAt = new Map<number, number>();
  /* (powers hook) balls whose bomb is a Shock, by the server's word: its action code says so while it's the newest
     action powerup (protocol.ts has no flag bit left), and it stays a Shock until the bomb is gone */
  private shockHeld = new Set<number>();
  /* (powers hook) balls holding a Slow-mo, by the snapshot's Slow-mo block (protocol 22) */
  private slowHeld = new Set<number>();
  /* (powers hook) when each of your own blinks was shown from prediction, so the server's word for it isn't shown again */
  private myBlinks: number[] = [];
  /* (powers hook) your Mine dropped by a press since the last snapshot (the room drops it; Space moves on next tick) */
  private mineSpent = false;
  /* effects already shown from a prediction, so the server's echo doesn't repeat them */
  private fxSeen = new Map<string, number>();
  /* (`from`: a neutral flag handed over by a guessed tag, the carrier that guessed pop was of: handHeard) */
  private grabsShown: { flag: number; to: number; tick: number; at: number; from?: number }[] = [];
  private markGrabShown(flag: number, to: number, seq: number, now: number, from?: number) {
    this.grabsShown = this.grabsShown.filter((g) => now - g.at < 3000);
    this.grabsShown.push({ flag, to, tick: seq + this.seqTick, at: now, ...(from !== undefined ? { from } : {}) });
  }
  private handHeard(ev: { id: number; flag: number }, tick: number) {
    let from = -1;
    for (const q of this.pendingEvents) if (q.tick === tick && q.ev.k === 'pop' && q.ev.by === ev.id) { from = q.ev.id; break; }
    return from >= 0 && this.grabsShown.some((g) => g.from === from && g.flag === ev.flag && g.to !== ev.id && Math.abs(tick - g.tick) <= GRAB_SAME);
  }
  /* the server's grab at `tick` is one a guess showed: same flag, same holder, within GRAB_SAME ticks of the guessed
     tick (a guess runs early or late by its guessed places; a real second grab by the same ball comes far later) */
  private grabShown(ev: { id: number; flag: number }, tick: number) {
    return this.grabsShown.some((g) => g.flag === ev.flag && g.to === ev.id && Math.abs(tick - g.tick) <= GRAB_SAME);
  }
  onPredictedBomb: ((x: number, y: number) => void) | null = null;
  private lastPredictedPopFx = 0;
  private presentTick = 0;
  /* Corrections from the server blend in on the drawn layer only, over about 3 times this long (ms): your ball, and
   everyone else. Others used to get a softer 60 to hide the kink each correction made; with that kink gone (reconcile)
   and their blend's swing capped (BLEND_ACCEL), 40 settles a guess that was off in about 120 to 150 ms, as smoothly
   and a little closer to where they really are (scripts/lag-test.ts, 80 ms ± 20). */
  blendMs = { you: 35, others: 40 };
  /* (FAST_CLOSE: other balls' Ground Pounds and Jet Bursts close quickly; false: as before, for tests) */
  fastClose = FAST_CLOSE.on;
  /* (FAST_CLOSE) another ball in a Ground Pound or just after a Jet Burst on a gravity map, by the snapshots (`tick`: the
     server tick to judge by): its corrections glide in up to twice as far and close as quickly as your own */
  private fastBall(id: number, b: LocalBall, tick: number) {
    return this.fastClose && !!this.map?.gravity && id !== this.you && (!!pieceStateOf(b.body).pounding || (b.fastUntil ?? 0) > tick);
  }
  /* Other balls drawn smoother (shared/othersSmoothLive.ts, game/othersSmooth.ts). 'on': past the newest snapshot their
     keys turn from what it said toward their recent average push, and away from your ball their corrections blend in
     softer (othersSwing, othersSoft). Your own ball, and others near it, are as before. */
  othersSmooth: 'off' | 'on' = OTHERS_SMOOTH_ON ? 'on' : 'off';
  /* (blend: others' blend time (ms) while on; accel to hi: how hard it may swing them, times a ball's own acceleration,
     from a small miss to one `far` tiles off; see othersSwing) */
  /* (shared/othersCalmLive.ts: SWING 2 to 8 times a ball's push, 8 from 0.3 tiles off; COAST the push fading to
     nothing, TRUST only for a ball whose guesses keep missing) */
  othersTune: GuessTune & { accel: number; blend: number; hi: number; far: number } = {
    hold: 2, span: 8, fade: 6, accel: OTHERS_SWING_ON ? 2 : 3, blend: 60, hi: BLEND_ACCEL, far: OTHERS_SWING_ON ? 0.3 : 0.25,
    ...(({})),
  };
  private othersKeys = new OthersKeys();
  /* Show tags involving your ball the moment they touch, when the guess is sure enough (TAG_AHEAD, TAG_CLOSING);
   a wrong one (about 1 in 150 measured) brings the ball back from where it vanished. Off: every tag waits for the
   server, a round trip after the touch. */
  tagPredict = true;
  /* prediction off: how far behind the clock balls are drawn (ticks), at least interpMs and enough to cover late
   snapshots, eased like the clock */
  private interpDelay = 0;
  /* the delay it's holding to, and when it last needed that much */
  private delayHeld = 0;
  private delayHeldAt = 0;
  private lateTicks: number[] = [];
  private lateP95 = 0;
  /* the server tick being drawn (smoothed), and how far ahead of it inputs run */
  private viewTick = 0;
  private lead = 0;
  /* A pop shown from a guess (a tag) that the server didn't make: that ball is back. The page can take back the
   effect it drew (its floor mark) for this ball. */
  onPredictedPopUndone: ((id: number) => void) | null = null;
  /* Called the instant your ball touches a spike or closed gate, before the server confirms (and a guessed tag); mine:
     your ball popped, or one your ball popped (its pop sounds over the touch's clank, sound.ts popFirst) */
  onPredictedPop: ((x: number, y: number, team: Team, mine?: boolean) => void) | null = null;
  /* your ball took off or landed (for sounds) */
  /* `fall`: downward speed at touchdown, tiles/s */
  onAir: ((what: 'launch' | 'land', wasFlying: boolean, fall: number) => void) | null = null;
  /* your ball dropped into a cannon, or fired out of one (k: the charge, 0 to 1) (pieces.ts) */
  onCannon: ((what: 'in' | 'fire', k: number) => void) | null = null;
  private seq = 0;
  /* wire 2 (shared/wire.ts): every binary frame expands back to a classic snapshot here; short inputs once the room says */
  private wire: SnapExpander = new SnapExpander();
  private wire2 = false;
  /* shared/lossyLive.ts: the room reads input bundles (r), sends this socket acked deltas (acked); the last key
     changes sent, oldest first */
  private redOn = false;
  private ackedOn = false;
  private changes: InputEntry[] = [];
  private keyAskedAt = -Infinity;
  /* (shared/wireSizeLive.ts WIRE6) a wire-6 frame could not be read (shared/wire.ts SnapExpander.bad6): this page asks
     for no more wire 6, on this socket or a later one. The hello again without `w6` and `sh` (and without `wt`: the
     room would answer with its WebTransport port a second time): the room takes it as a new hello, forgets its base
     and sends a key frame, then wire 5. Frames coded before it got there are dropped as they come (their base is
     gone), never drawn. wire6Fell counts them for the tests. */
  wire6Off = false;
  wire6Fell = 0;
  private wire6Fallback() {
    this.wire6Off = true;
    this.wire6Fell++;
    const acked = this.wire instanceof AckedExpander;
    this.keyAskedAt = performance.now();
    this.sbOn = false;
    this.sbHello = this.sbRate = this.sbWant();
    this.send({ t: 'wire', v: WIRE_VERSION, ...(acked ? { ack: 1 as const } : {}), ...(acked || SNAP_ASK ? { age: 1 as const } : {}), ...(SNAP_ASK ? { rate: SNAP_ASK } : {}), ...(STATS_DIFF ? { sd: 1 as const, ...(SECS_PAGE ? { sp: 1 as const } : {}) } : {}), ...(WIRE5 ? { w5: 1 as const } : {}), ...(PLAYERS_DIFF ? { pd: 1 as const } : {}), ...(LEAD_FRAC ? { lf: 1 as const } : {}), ...(TEAM_AIM ? { ta: 1 as const } : {}), ...(this.room?.keysAhead ? { ka: 1 as const } : {}), ...((this.room?.tickSubs ?? 1) > 1 ? { tt: 1 as const } : {}), ...(SB_DEMAND ? { sb: 1 as const } : {}), ...(SB_DEMAND ? { se: this.sbRate } : {}) });
  }
  private wireSeen = [0, 0, 0];
  private pending: { seq: number; keys: number; sub?: number[] }[] = [];
  /* page tests only (scripts/jump3d-page-e2e.mjs): the keys for an input tick, undefined to keep the held ones */
  keyScript: ((seq: number) => number | undefined) | null = null;
  /* balls the server just teleported (a Swap): the next snapshot draws them there at once */
  private teleported = new Set<number>();
  private myFlags = 0;
  private myAlive = false;
  /* whether your own ball is in play (the last snapshot's word) */
  get alive() {
    return this.myAlive;
  }
  private jump: JumpState = { cooldown: 0, air: false, up: false };
  /* your jump state after each input seq (coyote time, jump buffer, the air jump, a jump still rising), so a replay
     from a snapshot starts from the state at that snapshot's input, as the server had it */
  private jumpHist = new Map<number, JumpState>();
  /* Sitter: your blocks left as prediction counts them (the game state's, less the drops replayed since) */
  private sitLeft = 0;
  /* your own kicks of the big ball, by tick, as prediction has them (shared/kick.ts: the rest before the next) */
  private myKicks: number[] = [];
  /* the ticks of your kicks already shown from prediction: the server's word for each is skipped, any other shows */
  private kicksShown: number[] = [];
  /* Rally's charged kick (shared/kick.ts CHARGE): your charge as prediction steps it, and after each input (by seq) so a
     replay starts from the charge it had at the snapshot's input */
  private kickChg = 0;
  private chgHist = new Map<number, number>();
  /* others' charges as their snapshots' keys show them: the tick each one's Space hold counts from, and their last kick */
  private holdFrom = new Map<number, number>();
  private kickedAt = new Map<number, number>();
  /* gravity maps: whether your ball stood on something after each input seq's step ([gravity down, up]), for the first
     tick run after a snapshot reset the world, replayed or not (the world's contacts are another step's by then) */
  private groundHist = new Map<number, [boolean, boolean, number]>();
  private replayFirst = false;
  private boostUsedAt = new Map<number, number>();
  private lastFrame = 0;
  private chatKey = 0;
  private pingTimer: ReturnType<typeof setInterval>;

  /* a ws:// URL, a socket to a game in this tab (local.ts), or the socket the page opened as it started, with what the
     room sent on it so far (game/earlySocket.ts) */
  /* when this client was made: a game left after it (game/joinUrl.ts leftGameAt) was this one's game (lib/keptShow.ts) */
  readonly born = Date.now();
  /* Left on purpose (abandon): never shown as a game again; whoever finds it starts a fresh join (lib/keptShow.ts) */
  dead = false;

  /* `kind`: what this game is, from whoever makes it (game/simLink.ts GameKind); none given is treated as unknown */
  constructor(target: string | ClientSocket | EarlySocket, kind?: GameKind) {
    const early = typeof target === 'object' && 'got' in target ? target : null;
    this.ws = early ? early.ws : typeof target === 'string' ? new WebSocket(target) : (target as ClientSocket);
    this.inTab = typeof target !== 'string' && !early;
    if (typeof target === 'string') this.url = target;
    else if (early) this.url = early.url;
    /* (JOIN_DIRECT: the found answer's goto, not World's hop: a refusal by the server goes back through the hop, gotoHost) */
    if (early?.direct) this.directHop = early.url;
    /* a game in this tab (practice, the tutorial) is never sat out */
    if (this.inTab) this.sitOut = false;
    /* (Add ping, game/simLink.ts: only in a kind of game that can never change a rating, decided here, before any message) */
    this.addPing = canAddPing(kind);
    SIM.game(this, this.addPing);
    /* (shared/rustSimLive.ts RUST_PREDICT: the room's module, if Play's hover or page didn't ask for it already:
       lib/physicsReady.ts prefetchRoomRs; a map that starts before it's in follows the server, the next opens on it) */
    if (rustPredict.wanted()) roomRsModule();
    this.attach(this.ws, early?.at);
    /* the early socket: what came so far, in order (each snapshot but the newest marked stale: one replay, as for a
       busy tab's batch), then the hello if it's open already; once the page has subscribed (a microtask) */
    if (early) {
      const ws = this.ws;
      const got = early.got.splice(0);
      const open = early.open && ws.readyState === 1;
      queueMicrotask(() => {
        let last = -1;
        for (let i = got.length - 1; i >= 0; i--) if (typeof got[i] !== 'string') { last = i; break; }
        got.forEach((data, i) => ws.onmessage?.({ data, stale: i < last && typeof data !== 'string' } as MessageEvent & { stale: boolean }));
        if (open) ws.onopen?.(new Event('open'));
        /* (refused before the game took it, or a rejoin load's dial closed: the reason above, then the close, no dial of its own) */
        if (early.closed) ws.onclose?.({ code: early.closed.code, reason: early.closed.reason } as CloseEvent);
        /* (World's goto above, its hop closed since: gotoHost moved to the server, so this.ws is that socket now; a goto
           it didn't take is told as the close it was) */
        else if (early.ended && this.ws === ws) ws.onclose?.({ code: early.ended.code, reason: early.ended.reason } as CloseEvent);
      });
    }
    /* (coming back to a hidden tab starts over from the next snapshot: wake) */
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', this.onVisibility);
    if (typeof window !== 'undefined') {
      window.addEventListener('offline', this.onOffline);
      window.addEventListener('online', this.onOnline);
    }
    this.pingTimer = setInterval(this.beat, CLOCK_MEND_ON ? 250 : 1000);
    /* (another tab of this browser took this seat after this one did: stop, game/seatTabs.ts) */
    this.offSeat = SeatTabs.on((t) => {
      if (displacedBy(this.seatTook, t)) this.displace('tab');
    });
  }
  /* the socket's handlers (the first one, and each made again after a drop: redial) */
  private attach(ws: ClientSocket, openedAt?: number) {
    ws.binaryType = 'arraybuffer';
    /* (Add ping: nothing on this connection waits until its init is read, simInit) */
    this.simInit = false;
    /* (Add ping, game/simLink.ts: while it is on, each message waits there first; off, the handler is called as it came) */
    const onMsg = (e: MessageEvent) => {
      if (ws !== this.ws) return;
      /* the room runs on our own box (server/hostTicket.ts): carry on there, same handlers (not the room speaking: the
         seat hold's clock goes on, so a box that keeps failing can't keep the redials going, #join-loop) */
      if (typeof e.data === 'string' && e.data.startsWith('{"t":"goto"') && this.gotoHost(e.data)) return;
      /* (a Dedicated server's roll: where its next process takes this seat, just before the close, rollSwap) */
      if (typeof e.data === 'string' && e.data.startsWith('{"t":"swap"') && this.noteSwap(e.data)) return;
      this.lastMsgAt = Date.now();
      this.dropAt = 0;
      this.restarted = false;
      this.booting = false;
      /* (back in after a drop: the room's init carries on as the same player, seatHoldLive.ts) */
      if (this.reconnecting) {
        this.reconnecting = false;
        this.wentOffline = false;
        this.emit();
      }
      /* (`stale`: a game in this tab sent a newer snapshot right behind this one, game/local.ts) */
      this.onMessage(e.data, (e as MessageEvent & { stale?: boolean }).stale === true);
      /* a hidden tab gets no animation frames, so the game steps from here and its sounds play on time */
      const hidden = (typeof document !== 'undefined' && document.hidden) || this.offscreenNow;
      if (hidden || this.drawHeld) this.onHiddenMessage?.();
      /* (and its timers run once a second at best: its pings ride on the room's messages, seatHoldLive.ts) */
      if (hidden && SEAT_HOLD.on && performance.now() - this.beatAt >= (CLOCK_MEND_ON ? 250 : 1000)) this.beat();
    };
    const late = (e: MessageEvent) => {
      if (!this.destroyed) onMsg(e);
    };
    ws.onmessage = (e) => {
      if (!this.addPing || !this.simInit || !SIM.busy(this)) return onMsg(e);
      if (this.destroyed) return;
      /* (a state that says Ranked line game is judged as it comes, not after its own wait: what is held goes first, then it) */
      if (typeof e.data === 'string' && simPeekRanked(e.data) && this.simRanked()) return onMsg(e);
      if (SIM.shaping) this.simSeen = true;
      SIM.recv(ws, e, late, this);
    };
    const opened = openedAt ?? Date.now();
    ws.onclose = (e) => {
      if (ws !== this.ws) return;
      /* (moving onto WebTransport: the room closes the WebSocket as the session takes the seat; what happens next is
         the session's to say, wtOldClosed) */
      if (this.wtPend?.old === ws) return this.wtOldClosed(this.wtPend, e ?? ({ code: 1005, reason: '' } as CloseEvent));
      /* (marked reconnecting by the browser's offline before this close: still a drop to count) */
      if (!this.inTab && (!this.reconnecting || this.wentOffline)) {}
      this.wentOffline = false;
      /* (when the page first saw this drop, and whether the room said it was restarting) */
      if (!this.dropAt) this.dropAt = Date.now();
      if (e?.code === 1012) this.restarted = true;
      /* (a roll's close after its swap message: straight to the new process, quietly, rollSwap) */
      if (this.rollSwap()) return;
      /* (the room's reason in the close itself, a takeover's or a kick's words: server-rs net.rs kick, CLOSE_SAID) */
      if (e?.code === CLOSE_SAID && e.reason && !this.error) this.error = e.reason;
      this.awayClosed();
      if (this.afkWarn && this.room) this.askedGone = { room: this.room.id, team: this.players.get(this.you)?.team ?? (0 as Team) };
      /* (the seat is held by another tab or device: stop, no redial; game/seatTabs.ts) */
      if (this.heldElsewhere(e?.code ?? 1005)) return;
      /* a drop: made again by itself while the room keeps the seat (seatHoldLive.ts) */
      if (this.keepOn(e?.code ?? 1005)) return;
      this.reconnecting = false;
      this.closed = true;
      this.emit();
    };
    ws.onopen = () => {
      if (ws !== this.ws) return;
      /* (a handover key is this socket's join's: a new socket waits for its own, {t:'wtk'}) */
      if (ws.lossy !== true) this.wtKey = undefined;
      this.redials.opened(Date.now());
      if (!this.inTab) {}
      /* (shared/lossyLive.ts: a lossy link asks for deltas on what it acknowledged; per connection, as wire 2) */
      const askAcked = WIRE_ACKED && (ws.lossy === true || ACKED_ANY);
      this.wire = askAcked ? new AckedExpander() : new SnapExpander();
      this.redOn = this.ackedOn = false;
      this.changes = [];
      /* (shared/transportLive.ts: a browser that can dial WebTransport says so; a box that takes it answers with its port) */
      const canWt = WEBTRANSPORT && !this.inTab && !this.wtFailed && ws.lossy !== true && wtSupported();
      this.sbOn = false;
      this.sbHello = this.sbRate = this.sbWant();
      this.send({ t: 'wire', v: WIRE_VERSION, ...(askAcked ? { ack: 1 as const } : {}), ...(askAcked || SNAP_ASK ? { age: 1 as const } : {}), ...(SNAP_ASK ? { rate: SNAP_ASK } : {}), ...(STATS_DIFF ? { sd: 1 as const, ...(SECS_PAGE ? { sp: 1 as const } : {}) } : {}), ...(WIRE5 ? { w5: 1 as const } : {}), ...(WIRE6 && !this.wire6Off ? { w6: 1 as const, ...(WIRE7 ? { w7: 1 as const } : {}), ...(!askAcked && ws.lossy !== true ? { sh: 1 as const, ...(HEAD2 ? { s2: 1 as const } : {}) } : {}) } : {}), ...(PLAYERS_DIFF ? { pd: 1 as const } : {}), ...(LEAD_FRAC ? { lf: 1 as const } : {}), ...(TEAM_AIM ? { ta: 1 as const } : {}), ...(this.room?.keysAhead ? { ka: 1 as const } : {}), ...((this.room?.tickSubs ?? 1) > 1 ? { tt: 1 as const } : {}), ...(SB_DEMAND ? { sb: 1 as const } : {}), ...(SB_DEMAND ? { se: this.sbRate } : {}), ...(canWt ? { wt: 1 as const } : {}) });
      if (SEAT_HOLD.on && !this.inTab && ((typeof document !== 'undefined' && document.hidden) || this.parked)) {
        this.saidHidden = true;
        this.send({ t: 'vis', hidden: true });
      }
      this.send({ t: 'ping', c: performance.now() });
    };
  }
  /* the pings (shared/netSmooth.ts, shared/clockMendLive.ts: three more a second between the counted ones, so the room
     can keep its ticks on real time; only those count for ping) */
  private beats = 0;
  private beatAt = 0;
  private slowBeat = false;
  private beat = () => {
    const c = performance.now();
    this.beatAt = c;
    /* (the scoreboard on demand: the rows' message was the page's one emit a second while nothing else moves; while
       the room sends them less often, the beat gives that second, so nothing that drew on it stops) */
    if (this.sbOn && this.sbRate !== 1 && (this.beats % 4 === 0 || !(CLOCK_MEND_ON))) this.emit();
    if (!(CLOCK_MEND_ON)) return this.send({ t: 'ping', c, rtt: this.ping });
    /* (shared/wireSizeLive.ts PING_SLOW: a room on a real clock, a Dedicated server, said the in-between pings are no use
       to it: only the counted one, once a second) */
    if (this.slowBeat && this.beats % 4 !== 0) {
      this.beats++;
      return;
    }
    if (this.beats++ % 4 === 0) this.send({ t: 'ping', c, rtt: this.ping });
    else if (this.ws.readyState === 1) {
      this.quietPings.add(c);
      if (this.quietPings.size > 40) this.quietPings.delete(this.quietPings.values().next().value!);
      this.send({ t: 'ping', c });
    }
  };

  /* ---------- keeping the game on (shared/seatHoldLive.ts) ---------- */
  /* the game's address (null: a game in this tab), when the room last said anything, and whether we'd gone */
  private url: string | null = null;
  /* the address this game was joined by (ui/serverNear.tsx FarServer: was its region picked) */
  get joinUrl() {
    return this.url;
  }
  private lastMsgAt = Date.now();
  /* when the room last spoke, and whether this room said its game ended */
  get heardAt() {
    return this.lastMsgAt;
  }
  endedSeen = false;
  private destroyed = false;
  /* the page let this game go (destroy): things that outlive a render stop with it (game/spotJoinLive.ts) */
  get gone() {
    return this.destroyed;
  }
  private redialTimer: ReturnType<typeof setTimeout> | undefined;
  /* when the page first saw the drop it's dialling back from (0: none), and when the next dial is due */
  private dropAt = 0;
  private redialDue = 0;
  /* the hold ran out because the page wasn't here, not the room: it heard nothing for the whole hold before it saw the
     drop (asleep, frozen), or a dial came more than REDIAL_LATE_MS past its time (asleep while dialling) */
  private wasAway(hold: number, now = Date.now()) {
    return this.dropAt - this.lastMsgAt >= hold - REDIAL_LAST_MS || (this.redialDue > 0 && now - this.redialDue > REDIAL_LATE_MS);
  }
  /* the waits between redials: backing off, with jitter (game/redial.ts; each redial is a join, #join-loop) */
  private redials = new RedialPace();
  /* the page was hidden when it last told the room (the room then keeps a dropped seat longer) */
  private saidHidden = false;
  /* the server runs another PROTOCOL_VERSION than this page: closed, and the page loads the site again (Play.tsx
     GameDrop) */
  outdated = false;
  get oneSpace() {
    return this.room?.onespace === 'lock';
  }
  /* a 3D room this page's module cannot predict (no engine in it, or its load failed): closed with the plain line */
  private oneSpaceRefused() {
    this.rpWhy = 'onespace';
    this.error = ONESPACE_LINE;
    this.closed = true;
    this.send({ t: 'bye' });
    this.ws.close();
    this.emit();
  }
  private awayClosed() {
    const w = this.afkWarn;
    if (!w || this.error || performance.now() < w.at + w.s * 1000 - AWAY_CLOSE_EARLY_MS) return;
    this.awayLine = this.error = serverText({ c: 'away.out', msg: AWAY_OUT_EN });
    this.afkWarn = null;
  }
  private keepOn(code: number) {
    if (!SEAT_HOLD.on || this.inTab || !this.url || this.destroyed || this.dead || this.error || this.outdated || !this.room) return false;
    /* (1013: the game moved elsewhere) */
    if (code === 1013) return false;
    const hold = this.saidHidden ? SEAT_HOLD_HIDDEN_MS : SEAT_HOLD_MS;
    /* (backing off, the last dial just inside the hold, game/redial.ts) */
    const wait = this.redials.next(Date.now(), hold - (Date.now() - this.lastMsgAt));
    if (wait === null) {
      this.seatGone = this.wasAway(hold);
      return false;
    }
    this.reconnecting = true;
    this.emit();
    clearTimeout(this.redialTimer);
    this.redialDue = Date.now() + wait;
    this.redialTimer = setTimeout(this.redial, wait);
    return true;
  }
  private wentOffline = false;
  private onOffline = () => {
    if (this.destroyed || this.dead || this.closed || this.inTab || !this.room || !SEAT_HOLD.on || this.reconnecting) return;
    this.wentOffline = true;
    this.reconnecting = true;
    this.emit();
  };
  private onOnline = () => {
    if (this.destroyed || this.dead || this.closed || !this.reconnecting || !this.redialTimer) return;
    clearTimeout(this.redialTimer);
    this.redialTimer = undefined;
    this.redial();
  };
  /* the password this page set as the host (empty: none), as the room keeps it (room.ts hostSettings: trimmed, 32 at
     most): a redial carries it, as a join through the password prompt does. The room lets nobody back in without it, so
     a host who set one and dropped came back to the prompt. */
  private hostPw = '';
  private keepPassword(pw: string) {
    this.hostPw = pw.trim().slice(0, 32);
    const code = this.room?.code;
    if (!code) return;
    try {
      if (this.hostPw) sessionStorage.setItem(`pw:${code}`, this.hostPw);
      else sessionStorage.removeItem(`pw:${code}`);
    } catch {
      /* (private mode, or no sessionStorage: this page's redial still has it) */
    }
  }
  private redial = () => {
    this.redialTimer = undefined;
    if (this.destroyed || this.dead || !this.url) return;
    if (this.seatTook && displacedBy(this.seatTook, SeatTabs.last(this.seatTook.k))) return this.displace('tab');
    const hold = this.saidHidden ? SEAT_HOLD_HIDDEN_MS : SEAT_HOLD_MS;
    const away = this.wasAway(hold);
    this.redialDue = 0;
    if (Date.now() - this.lastMsgAt >= hold) {
      this.reconnecting = false;
      this.seatGone = away;
      this.closed = true;
      this.emit();
      return;
    }
    /* the same game: a public room by its id (the address may have been Quick Play's), a private one by its code */
    const url = new URL(this.url);
    if (this.room?.private && this.hostPw) url.searchParams.set('pw', this.hostPw);
    if (this.room && !this.room.private) {
      url.searchParams.set('room', this.room.id);
      for (const k of ['mode', 'pings', 'not', 'map', 'seat']) url.searchParams.delete(k);
    }
    /* (the per-connection state starts over: wire 2's base, the input clock the room counts from) */
    this.wire = new SnapExpander();
    const ws = new WebSocket(url.href);
    this.ws = ws;
    this.attach(ws);
  };
  /* LEAD_FRAC (shared/leadLive.ts): the room said `lf`, and each counted pong carries the least spare (ms) of our inputs
     since the one before: from arrival to the tick that ran them. Over the last LF_WINDOW, with nothing late for
     SLACK_HOLD, the lead comes down toward LEAD_MARGIN_MS of spare at the least (half the excess a pong, half a tick at
     most); a late input still puts it up a tick at once (onSnapshot), as before. */
  private lfOn = false;
  private lfSpares: { t: number; sp: number }[] = [];
  private leadFracNote(sp: number) {
    const now = performance.now();
    this.lfSpares.push({ t: now, sp });
    while (this.lfSpares.length && now - this.lfSpares[0].t > LF_WINDOW) this.lfSpares.shift();
    if (this.lfSpares.length < 3 || now - this.starvedAt < SLACK_HOLD) return;
    /* (the margin grows with the spread the window saw: a jittery link keeps more of its cushion) */
    const sps = this.lfSpares.map((x) => x.sp).sort((x, y) => x - y);
    const least = sps[0], mid = sps[sps.length >> 1];
    const tickMs = 1000 / TICK_RATE;
    /* (a link whose spares spread over LEAD_STEADY_MS keeps today's whole-tick cushion: trimming there made inputs late) */
    if (mid - least > LEAD_STEADY_MS) return;
    const excess = (least - (LEAD_MARGIN_MS + LEAD_SPREAD * (mid - least))) / tickMs;
    if (excess > 0.1) this.leadAdj = Math.max(-60, this.leadAdj - Math.min(0.5, excess * 0.5));
  }

  /* ---------- WebTransport (shared/transportLive.ts) ---------- */
  /* which carries the game: the WebSocket, or WebTransport (the corner readout names it) */
  get transportName(): 'ws' | 'wt' {
    return this.ws instanceof WtSocket ? 'wt' : 'ws';
  }
  /* a session that didn't open: this game stays on the WebSocket, redials included */
  private wtFailed = false;
  /* the Dedicated server's handover key for this socket's join ({t:'wtk'}, roomHost.ts wtKeyFor) */
  private wtKey: string | undefined;
  /* (scripts/wt-check.mjs reads these: the room offered WebTransport, and how long the session took to open, ms) */
  wtOffered = false;
  wtMs = 0;
  /* a session being dialled while the game plays on where it is (tryWt): the WebSocket `old` stays the game's
     connection until the session has the seat and a snapshot */
  private wtPend: WtPend | null = null;
  /* ---------- adaptive transport (shared/adaptiveLive.ts) ---------- */
  /* the room's offer, kept while this game plays on the WebSocket */
  private wtKept: WtOffer | null = null;
  private stallSeen = new StallDetector();
  private wtMeter = new WtMeter();
  /* (the lab reads these: moves tried because loss was seen, and why this game is on WebTransport) */
  pathMoves = 0;
  pathWhy: '' | 'start' | 'loss' | 'hand' = '';
  /* a move waiting to dial: its random wait, then the room's move key ({t:'wtmk'} asked, {t:'wtk', mv} answered) */
  private moveAsk: { o: WtOffer; timer: ReturnType<typeof setTimeout>; /* a move by hand, and where to */ hand?: NetPath } | null = null;
  /* move keys asked for this game */
  pathAsks = 0;
  /* the second secret of the move key on its way ({t:'wts'}, just before its {t:'wtk'}) */
  private moveSecret = '';
  /* no new try before this (performance.now()) */
  private pathNextAt = 0;
  /* the page's short notices for a move (lib/netPath.ts PATH_NOTE; Play shows them with the lag warnings) */
  onPathNote: ((n: PathNote) => void) | null = null;
  /* ---------- the Connection choice (shared/connChoiceLive.ts) ---------- */
  /* the WebSocket address this game joined with (the way back from a session dials it again) */
  private wsFrom = '';
  /* where the player's last move by hand in this game put it: it stays there, whatever the setting read at the start */
  private handPin: NetPath | null = null;
  /* no move by hand before this (performance.now()); moves by hand done (the lab and the tests read it) */
  private handNextAt = 0;
  /* when this page last asked the room for a move key, automatic or by hand: the room's pace counts
     every key a seat was given (ticket.rs MoveLimit, one every 10 s), so "Switch back" pressed just after an automatic
     move was refused ("Couldn't switch", conn-move-room-e2e). A move by hand inside that gap now waits for its end */
  private keyAskAt = -Infinity;
  private handWait: { to: NetPath; timer: ReturnType<typeof setTimeout> } | null = null;
  handMoves = 0;
  /* the room's offer as last heard, whatever the automatic rule did with its own copy (wtKept): what a move by hand reads */
  private wtSeen: WtOffer | null = null;
  /* What the Connection control can do in this game, now: the transport in use, and for each choice whether a move
     there can be asked and, when not, why in two words. A page-hosted or local game (the Bot Lab, the editor, a hosted
     game) has no connection to choose: both off. */
  connCan(): { now: NetPath; pin: NetPath | 'auto'; auto: boolean; wt: boolean; ws: boolean; why: { wt: string; ws: string }; busy: boolean } {
    const now = this.transportName, o = this.wtSeen, watcher = this.me?.team === 0;
    const why = {
      wt: this.inTab ? 'Local game' : !wtSupported() || !WEBTRANSPORT ? 'Not supported' : !o ? 'Not here' : watcher ? 'Players only' : o.mk !== 1 ? 'Next game' : '',
      ws: this.inTab ? 'Local game' : watcher ? 'Players only' : now === 'wt' && (o?.mb !== 1 || !this.wsFrom) ? 'Next game' : '',
    };
    /* (`pin`: where the player put this game by hand, or the setting's own choice; 'auto' only where the automatic rule runs) */
    const set = forcedPath();
    return { now, pin: this.handPin ?? (ADAPTIVE ? set : now), auto: ADAPTIVE, wt: CONN_CHOICE && !why.wt, ws: CONN_CHOICE && !why.ws, why, busy: !!this.moveAsk || !!this.wtPend || !!this.handWait };
  }
  /* back to Automatic for this game: the automatic rule may move it again (the setting is Play's to save) */
  unpin() {
    if (this.handWait) clearTimeout(this.handWait.timer);
    this.handWait = null;
    this.handPin = null;
    this.emit();
  }
  /* the game stays on the transport it is on: no automatic move after this (nothing moves now) */
  pinHere() {
    if (this.handWait) clearTimeout(this.handWait.timer);
    this.handWait = null;
    this.handPin = this.transportName;
    this.emit();
  }
  /* A move by hand, either way, by the same hand-over as any move: a move key asked on the live connection, the new
     one dialled with it, the old one the game's until the new one has the seat and a snapshot. False and "Couldn't
     switch" when it cannot be asked now; the room's own limit (a seat: one key every 10 s, 6 a game; a rated game 3,
     none in its last minute) answers `mv:0`, said the same way. Nothing the player sees changes on a move that fails. */
  moveTo(to: NetPath): boolean {
    if (!CONN_CHOICE || to === this.transportName) return false;
    const can = this.connCan(), o = this.wtSeen, now = performance.now();
    /* (the automatic rule's own ask still in its random wait: the hand's move takes its place) */
    if (this.moveAsk && !this.moveAsk.hand && !this.wtPend) {
      clearTimeout(this.moveAsk.timer);
      this.moveAsk = null;
      can.busy = false;
    }
    /* (a second press while one waits for the room's gap: the newer choice replaces it) */
    if (this.handWait) {
      clearTimeout(this.handWait.timer);
      this.handWait = null;
      can.busy = !!this.moveAsk || !!this.wtPend;
    }
    if (!o || !can[to] || can.busy || this.ws.readyState !== 1) {
      this.onPathNote?.('couldnt');
      return false;
    }
    /* (inside the room's gap since the last key asked: pinned now, moved when the gap ends; HAND_SLACK_MS for the way
       the ask takes) */
    const at = Math.max(this.handNextAt, this.keyAskAt + HAND_GAP_MS + HAND_SLACK_MS);
    if (now < at) {
      this.handPin = to;
      const wait = { to, timer: setTimeout(() => {
        if (this.handWait !== wait) return;
        this.handWait = null;
        this.moveTo(to);
      }, at - now) };
      this.handWait = wait;
      this.emit();
      return true;
    }
    this.handNextAt = now + HAND_GAP_MS;
    this.keyAskAt = now;
    this.pathWhy = 'hand';
    this.pathAsks++;
    const ask = (this.moveAsk = {
      o,
      hand: to,
      timer: setTimeout(() => {
        if (this.moveAsk !== ask) return;
        this.moveAsk = null;
        this.handDone(false);
      }, MOVE_ASK_MS),
    });
    this.send({ t: 'wtmk' });
    this.emit();
    return true;
  }
  /* a move by hand ended: done (the game stays there: handPin), or not (where it was) */
  private handDone(ok: boolean) {
    if (ok) {
      this.handPin = this.transportName;
      this.handMoves++;
    }
    this.onPathNote?.(!ok ? 'couldnt' : this.transportName === 'wt' ? 'moved' : 'movedWs');
    this.emit();
  }
  /* the room offered WebTransport: taken now when this game starts there (lib/netPath.ts; a watcher too
     when its stored choice is WebTransport), else
     kept for the detector, and only where the room gives move keys (`mk`, server-rs FEATS wt-move-key: a move made past
     the join ticket's minute needs one; a room without them is never asked to move a game) */
  private wtOffer(o: WtOffer) {
    /* (the Connection choice: the offer is kept for a move by hand either way) */
    this.wtSeen = o;
    /* (the automatic rule off: taken now when the game is to be on WebTransport: the choice read at the start, or
       where the last move by hand in this game put it) */
    if (CONN_CHOICE && !ADAPTIVE) {
      if (this.ws instanceof WtSocket || (this.handPin ?? chosenPath()) !== 'wt') return;
      return this.tryWt(o);
    }
    if (!ADAPTIVE) return this.tryWt(o);
    if (this.ws instanceof WtSocket) return;
    this.wtKept = null;
    /* (a move by hand pins this game: its offers after that are neither taken at the start nor kept for the detector) */
    if (this.handPin) return;
    if (startPath() === 'wt' && this.me?.team !== 0) {
      this.pathWhy = 'start';
      return this.tryWt(o);
    }
    if (o.mk !== 1 || this.pathMoves >= MOVE_TRIES || this.pathAsks >= MOVE_ASKS) return;
    this.wtKept = o;
    this.stallSeen.reset();
  }
  /* each snapshot taken. On the WebSocket: the stalls a lossy link makes; once they are sustained (StallDetector) the
     game moves onto WebTransport and this device's next game starts there. On WebTransport: the ticks that never came.
     A move: a random wait (every page behind one stalled room would otherwise dial in the same second), a move key
     asked of the room on the live socket, then the dial; at most MOVE_TRIES a game, MOVE_COOL_MS apart. */
  private pathSnap(tick: number, now: number, heard = -1) {
    /* (never on a link Add ping shaped, game/simLink.ts: its delay, jitter and loss are not the network's) */
    if (!pathMayMeasure(this.simSeen)) return this.stallSeen.rest();
    if (this.ws instanceof WtSocket) {
      /* (kept on the device as it goes, not only at the end: a closed tab or a page load never reaches end or destroy;
         a stay with no game end is cut into stretches) */
      return this.wtMeter.snap(tick, now);
    }
    /* (a pause sends nothing; a watcher's stalls cost no play; a move on its way or just refused) */
    /* (and a game the player put somewhere by hand stays there: no automatic move after it) */
    if (this.frozenAt || !this.wtKept || this.handPin || this.moveAsk || this.wtPend || this.me?.team === 0 || now < this.pathNextAt) return this.stallSeen.rest();
    /* (the device's memory is read only when the detector fires, never per snapshot) */
    if (!this.stallSeen.snap(now, tick, heard) || !mayMoveUp()) return;
    remember('wt');
    const o = this.wtKept;
    this.wtKept = null;
    this.pathWhy = 'loss';
    this.pathAsks++;
    const ws = this.ws;
    const ask = (this.moveAsk = {
      o,
      timer: setTimeout(() => {
        if (this.moveAsk !== ask) return;
        if (this.ws !== ws || ws.readyState !== 1) {
          this.moveAsk = null;
          return this.moveOver(o, false);
        }
        ask.timer = setTimeout(() => {
          if (this.moveAsk !== ask) return;
          this.moveAsk = null;
          this.moveOver(o, false);
        }, MOVE_ASK_MS);
        this.keyAskAt = performance.now();
        this.send({ t: 'wtmk' });
      }, moveJitter()),
    });
  }
  /* the room's answer to {t:'wtmk'}: a move key (dial with it now) or none (stay; nothing was said to the player) */
  private moveKey(k: string | undefined) {
    const a = this.moveAsk;
    if (!a) return;
    clearTimeout(a.timer);
    this.moveAsk = null;
    /* (adapt-03: a key is half of it. Its second secret came just before, in a message of its own ({t:'wts'}); it is
       said as the session's first message and is in no address. A key with no secret is no key) */
    const s = this.moveSecret;
    this.moveSecret = '';
    if (k && !s) k = undefined;
    if (a.hand) {
      if (k && a.hand === 'ws') this.tryWs(a.o, k, s);
      else if (k) this.tryWt(a.o, k, true, s, true);
      if (!this.wtPend?.hand) this.handDone(false);
      return;
    }
    if (k) {
      this.pathMoves++;
      this.tryWt(a.o, k, true, s);
    }
    if (this.wtPend?.move) this.onPathNote?.('moving');
    else this.moveOver(a.o, false, !k);
  }
  /* a move that did not happen: the game is where it was. Another try once the detector fires again after
     MOVE_COOL_MS, while tries are left; none after a session that never opened (UDP does not pass here) */
  private moveOver(o: WtOffer, silent: boolean, noKey = false) {
    /* (no key: the room's share of keys for that second was out, as when every page behind one stall asks at once. Not
       a try: asked again sooner, each page after its own random wait, MOVE_ASKS times a game at most) */
    this.pathNextAt = performance.now() + (noKey ? MOVE_NOKEY_MS * (1 + 2 * Math.random()) : MOVE_COOL_MS);
    if (silent || this.pathMoves >= MOVE_TRIES || this.pathAsks >= MOVE_ASKS || this.ws instanceof WtSocket) return;
    this.wtKept = o;
    this.stallSeen.reset();
  }
  /* a stretch on WebTransport ended (the game's end, leaving; lib/netPath.ts WtMeter cuts a stay with no end itself):
     judged on the device, its clean time adding up across games until the next game may start on the WebSocket */
  private pathJudge(why: 'end' | 'leave') {
    if (ADAPTIVE && this.ws instanceof WtSocket && pathMayMeasure(this.simSeen)) this.wtMeter.end(why);
  }
  private tryWt(o: WtOffer, key: string | undefined = this.wtKey, move = false, secret = '', hand = false) {
    /* (a session that did not open at the start keeps the start's automatic take off; a move by hand may still try) */
    if (!WEBTRANSPORT || this.inTab || (this.wtFailed && !hand) || this.wtPend || !wtSupported() || this.ws instanceof WtSocket) return;
    const old = this.ws;
    const from = (old as WebSocket).url;
    if (!from) return;
    this.wsFrom = from;
    const wt = new WtSocket(wtUrl(from, o.port, this.room && !this.room.private ? this.room.id : null, key), o.hash ? [new Uint8Array(o.hash)] : undefined);
    this.wtOffered = true;
    const dialAt = performance.now();
    const pend: WtPend = (this.wtPend = { old, wt, o, move, hand, oldClosed: null, got: [], opened: false, seated: false, mv: false, ready: false, timer: setTimeout(() => this.wtGiveUp(pend, !pend.opened), WT_WAIT_MS), settle: undefined });
    wt.onclose = () => this.wtGiveUp(pend, false);
    wt.onopen = () => {
      if (this.wtPend !== pend) return wt.close();
      pend.opened = true;
      /* (a move key's second secret, first: the room gives the seat to no session that has not said it) */
      if (move && secret) wt.send(JSON.stringify({ t: 'wts', s: secret }));
      this.wtMs = Math.round(performance.now() - dialAt);
      if (ADAPTIVE) udpWorked();
    };
    wt.onmessage = (e) => this.pendMsg(pend, e);
  }
  /* The way back (the Connection choice): from a WebTransport session to a WebSocket, by the same hand-over. A new
     WebSocket to the address the game joined with, by a move key asked on the live session, as the same player; the
     key's second secret is its first message; the session stays the game's connection, read and written, until the
     room has said `mv` on the WebSocket and a snapshot came on it; then the swap, the unplayed inputs sent again (the
     room dedupes them one by one: the session's packets came in any order, server-rs session.rs moved_span), and the
     session is closed. A WebSocket that does not open, is refused or says nothing in WT_WAIT_MS changes nothing. */
  private tryWs(o: WtOffer, key: string, secret: string) {
    if (this.inTab || this.wtPend || !(this.ws instanceof WtSocket) || !this.wsFrom) return;
    const old = this.ws;
    let ws: WebSocket;
    try {
      ws = new WebSocket(wsBackUrl(this.wsFrom, this.room && !this.room.private ? this.room.id : null, key));
    } catch {
      return;
    }
    ws.binaryType = 'arraybuffer';
    const pend: WtPend = (this.wtPend = { old, wt: ws, o, move: true, hand: true, oldClosed: null, got: [], opened: false, seated: false, mv: false, ready: false, timer: setTimeout(() => this.wtGiveUp(pend, false), WT_WAIT_MS), settle: undefined });
    ws.onclose = () => this.wtGiveUp(pend, false);
    ws.onopen = () => {
      if (this.wtPend !== pend) return ws.close();
      pend.opened = true;
      ws.send(JSON.stringify({ t: 'wts', s: secret }));
    };
    ws.onmessage = (e) => this.pendMsg(pend, e);
  }
  /* a message on the connection being dialled (tryWt, tryWs) */
  private pendMsg(pend: WtPend, e: MessageEvent) {
    if (this.wtPend !== pend) return;
    if (!pend.seated) {
      /* (the room's first word: the seat. Anything else before it is a refusal's line, its close follows) */
      let t: unknown;
      try {
        t = typeof e.data === 'string' ? (JSON.parse(e.data) as { t?: unknown }).t : undefined;
      } catch {
        t = undefined;
      }
      if (t !== 'init' && t !== 'mv') return;
      pend.seated = true;
      pend.mv = t === 'mv';
      if (pend.mv) {
        const m = JSON.parse(e.data as string) as { ack?: number; tick?: number };
        pend.ack = m.ack === 1;
        pend.tick = m.tick;
      }
      if (!pend.mv) pend.got.push(e);
      pend.settle = setTimeout(() => this.wtReady(pend), WT_SNAP_WAIT_MS);
      return;
    }
    /* (the room's answer to `sw`: the seat is this connection's from here, the old one is being closed) */
    if (pend.ack && !pend.done && typeof e.data === 'string' && e.data.startsWith('{"t":"swd"')) {
      pend.done = true;
      clearTimeout(pend.settle);
      if (pend.oldClosed) this.wtSwap(pend);
      else pend.settle = setTimeout(() => this.wtSwap(pend), WT_DRAIN_MS);
      return;
    }
    pend.got.push(e);
    if (pend.ready || !(e.data instanceof ArrayBuffer)) return;
    /* (its first snapshot) */
    this.wtReady(pend);
  }
  /* the session has the seat and a snapshot (or the game is paused). The room closed the WebSocket as it gave the
     seat: what it sent there before (a pop, a cap, a respawn, the countdown, the game's end) is read first, in order,
     up to that close, and only then the session's messages. A WebSocket stalled by the very loss this move is for
     gets WT_DRAIN_MS to deliver; the game is no later for it than the stall already made it. */
  private wtReady(pend: WtPend) {
    if (this.wtPend !== pend || pend.ready) return;
    pend.ready = true;
    clearTimeout(pend.settle);
    if (pend.ack) {
      try {
        pend.wt.send(JSON.stringify({ t: 'sw', tick: Math.max(pend.tick ?? 0, this.lastSnapTick) }));
        this.upStart(pend);
      } catch {
        /* closing: its close gives the move up */
      }
      return;
    }
    if (pend.oldClosed) this.wtSwap(pend);
    else pend.settle = setTimeout(() => this.wtSwap(pend), WT_DRAIN_MS);
  }
  /* the WebSocket closed while a session is being dialled: the room's own close as it gave the session the seat (the
     session says so within moments), or a drop of its own (then WT_OLD_GONE_MS later it is a drop like any other) */
  private wtOldClosed(pend: WtPend, e: CloseEvent) {
    pend.oldClosed = e;
    /* (a room that waits for `sw` closes the old connection only after it: before `swd` this close is the old
       connection's own drop; the new one may still take the seat, and pend.timer decides if it does not) */
    if (pend.ack) return pend.done ? this.wtSwap(pend) : undefined;
    if (pend.ready) return this.wtSwap(pend);
    if (pend.seated) return;
    clearTimeout(pend.timer);
    pend.timer = setTimeout(() => {
      /* (seated meanwhile: the swap is on its way, wtReady) */
      if (!pend.seated) this.wtGiveUp(pend, false);
    }, WT_OLD_GONE_MS);
  }
  /* the swap: the session is the game's connection from here. Its messages so far are read in order (a key frame
     first; the snapshot handler takes none at or under the newest tick it has), then, after a move by a move key, the
     inputs the room has not played are sent again (resendUnplayed), then the WebSocket is closed. */
  private wtSwap(pend: WtPend) {
    if (this.wtPend !== pend) return;
    this.wtPend = null;
    clearTimeout(pend.timer);
    clearTimeout(pend.settle);
    const old = pend.old, wt = pend.wt as ClientSocket;
    if (this.destroyed || this.ws !== old) {
      wt.onclose = wt.onmessage = wt.onopen = null;
      return wt.close();
    }
    old.onclose = old.onmessage = null;
    this.ws = wt;
    this.attach(wt);
    /* (attach's open: the wire hello and a ping on the new connection) */
    wt.onopen?.(new Event('open'));
    if (wt instanceof WtSocket) wt.flushQueued();
    for (const e of pend.got) wt.onmessage?.(e);
    if (pend.mv) this.resendUnplayed();
    if (pend.hand) this.handDone(true);
    if (ADAPTIVE) {
      this.wtMeter.begin();
      if (this.pathWhy === 'loss') this.onPathNote?.('moved');
    }
    try {
      old.close();
    } catch {
      /* already closed */
    }
    this.emit();
  }
  /* the session did not open (`silent`: no answer at all, UDP does not pass here), was refused, or said nothing in
     time: the game is where it was. Only when the room had already closed the WebSocket (it gave the seat to a session
     that then died) is this a drop, and the seat hold's redial */
  private wtGiveUp(pend: WtPend, silent: boolean) {
    if (this.wtPend !== pend) return;
    this.wtPend = null;
    clearTimeout(pend.timer);
    clearTimeout(pend.settle);
    const { old, wt } = pend;
    wt.onclose = wt.onmessage = wt.onopen = null;
    try {
      wt.close();
    } catch {
      /* already closed */
    }
    if (ADAPTIVE) {
      if (silent) udpFailed();
      /* (said once a page load when UDP does not pass; a move that was announced always gets its answer) */
      if (silent && firstBlocked()) this.onPathNote?.('blocked');
      else if (this.pathWhy === 'loss') this.onPathNote?.('failed');
    }
    if (pend.hand) this.handDone(false);
    else if (pend.move) this.moveOver(pend.o, silent);
    else this.wtFailed = true;
    if (pend.oldClosed && this.ws === old) {
      this.wtFailed = true;
      old.onclose?.(pend.oldClosed);
    }
  }
  /* leaving, stopping or a seat taken elsewhere: a move on its way is dropped, nothing said */
  private wtDrop() {
    if (this.moveAsk) clearTimeout(this.moveAsk.timer);
    this.moveAsk = null;
    if (this.handWait) clearTimeout(this.handWait.timer);
    this.handWait = null;
    const pend = this.wtPend;
    if (!pend) return;
    this.wtPend = null;
    clearTimeout(pend.timer);
    clearTimeout(pend.settle);
    pend.wt.onclose = pend.wt.onmessage = pend.wt.onopen = null;
    try {
      pend.wt.close();
    } catch {
      /* already closed */
    }
  }
  /* After a move by a move key the room kept this seat's input queue and counts (server-rs net.rs, session.rs
     moved_floor), and this page its own: one numbered stream over both connections. What the room has not played
     (every pending input is past the newest snapshot's ack) is sent again on the session, each change of keys once, in
     order, in the long form: inputs sent on the WebSocket after the room had left it are heard here; a copy of one the
     WebSocket did deliver is at or under the room's floor and dropped there. */
  private resendUnplayed() {
    if (this.ws.readyState !== 1) return;
    /* (as bundles, the room's deduped path, lossy.rs accept_inputs: the room may have heard some of these on this
       connection already, upStart and upInput, and a copy in the long form is run again or wipes what is queued
       behind it; eight a bundle, oldest first) */
    const l = this.unplayedChanges();
    for (let i = 0; i < l.length; i += 8) this.put(encodeBundle(l.slice(i, i + 8)).buffer as ArrayBuffer);
  }
  /* the inputs the room has not played, each change of keys once, oldest first */
  private unplayedChanges(): InputEntry[] {
    const l: InputEntry[] = [];
    let prev = -1;
    for (const p of this.pending) {
      if (p.keys === prev) continue;
      prev = p.keys;
      l.push({ seq: p.seq, keys: p.keys, aim: this.abAim.get(p.seq) ?? 0 });
    }
    return l;
  }
  private upStart(pend: WtPend) {
    pend.up = this.unplayedChanges();
    for (let i = 0; i < pend.up.length; i += 8) pend.wt.send(encodeBundle(pend.up.slice(i, i + 8)).buffer as ArrayBuffer);
  }
  private upInput(e: InputEntry) {
    const pend = this.wtPend;
    if (!pend?.up) return;
    const last = pend.up[pend.up.length - 1];
    if (last && e.seq <= last.seq) return;
    try {
      pend.wt.send(encodeBundle([...pend.up.slice(-7), e]).buffer as ArrayBuffer);
    } catch {
      /* closing */
    }
    if (!last || last.keys !== e.keys || last.aim !== e.aim) {
      pend.up.push(e);
      if (pend.up.length > 32) pend.up.shift();
    }
  }
  /* {t:'goto', url}: the join moved to a room box (server/hostTicket.ts); only a wss address on this site's own domain
     (or anything local in development). The old socket's close isn't a drop. A box that closes (or can't be reached)
     before its first message (down, full, or finishing its games for a deploy) isn't one either: the same join goes
     once more to the site with cf=1, which plays on Cloudflare. */
  private gotoHost(data: string) {
    try {
      const msg = JSON.parse(data) as { url?: unknown; retry?: unknown; boot?: unknown; at?: unknown; note?: unknown; far?: { at?: unknown; home?: unknown; starting?: unknown; eta?: unknown } };
      const url = new URL(String(msg.url));
      const site = location.hostname.split('.').slice(-2).join('.');
      const local = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
      if (!(local || (url.protocol === 'wss:' && (url.hostname === site || url.hostname.endsWith(`.${site}`))))) return false;
      const old = this.ws as WebSocket;
      const back = new URL(old.url);
      const move = (to: string) => {
        const ws = new WebSocket(to);
        this.ws = ws;
        this.attach(ws);
        return ws;
      };
      const f = msg.far;
      if (f && typeof f.at === 'string' && typeof f.home === 'string') this.far = { at: f.at, home: f.home, starting: f.starting === true, eta: typeof f.eta === 'number' ? f.eta : 6 };
      this.booting = msg.boot === true;
      this.bootRegion = this.booting && typeof msg.at === 'string' ? msg.at : null;
      /* (a game the servers play with one setting changed, World's degrade: its one line, as a system chat line) */
      if (typeof msg.note === 'string' && msg.note) {
        this.chat = [...this.chat.slice(-60), { id: -1, name: '', team: 0, text: msg.note.slice(0, 160), toTeam: false, system: true, at: performance.now(), key: ++this.chatKey }];
        this.emit();
      }
      old.onclose = old.onmessage = null;
      old.close();
      this.boxUrl = url.href;
      const goBack = (ws: WebSocket, e: CloseEvent | undefined) => {
        back.searchParams.set('cfwhy', `${e?.code ?? ''}${e?.reason ? ` ${e.reason}` : ''}`.slice(0, 60));
        this.booting = false;
        if (this.ws === ws) move(back.href);
      };
      /* (the goto's address is the process's own TLS port, shared/directTls.ts: one more try of it after a short pause,
         with World's retry proof, then the way back, where World places the join again; never a front) */
      this.via = 'direct';
      let hop = this.directHop;
      this.directHop = null;
      const watch = (ws: WebSocket) => {
        if (!hop) return ws;
        const { onmessage } = ws;
        ws.onmessage = (e) => {
          ws.onmessage = onmessage;
          if (hop && this.ws === ws && typeof e.data === 'string' && e.data.startsWith('{"t":"error"')) {
            const to = hop;
            hop = null;
            ws.onclose = null;
            ws.close();
            this.via = null;
            move(to);
            return;
          }
          hop = null;
          onmessage?.call(ws, e);
        };
        return ws;
      };
      dialGame<WebSocket>({
        url: url.href,
        retry: msg.retry,
        move: (to) => watch(move(to)),
        current: (d) => this.ws === d && !this.destroyed,
        back: (ws, e: CloseEvent) => {
          if (!joinBack(back, url)) return false;
          goBack(ws, e);
          return true;
        },
      });
      return true;
    } catch {
      return false;
    }
  }
  /* how this game's socket reached its server after World's goto: its own TLS port (never a front, shared/directTls.ts) */
  via: 'direct' | null = null;
  /* (JOIN_DIRECT) the site's join address to go back to once when the server refuses the found answer's goto */
  private directHop: string | null = null;
  /* ---------- a Dedicated server's roll ---------- */
  /* the box address this game joined by (World's goto, its own ticket in it), and where the roll's swap sends it next */
  private boxUrl: string | null = null;
  private swapTo: { url: string; at: number } | null = null;
  /* {t:'swap', from, port, k}: the room closes for its server's roll in a moment; its next process, the pair's other
     port, takes this seat with the page's own ticket and this token. The address is this game's own with the port
     swapped (its TLS port <from>+1000 to <port>+1000; in development /p/<from>/ to /p/<port>/, or the port itself), so it
     never leads anywhere else. A server that never sends
     it, or a page without the box address: the close is a drop as before (keepOn, through World) */
  private noteSwap(data: string) {
    try {
      const m = JSON.parse(data) as { from?: unknown; port?: unknown; k?: unknown };
      const from = Number(m.from), port = Number(m.port);
      const base = this.boxUrl ?? (this.ws as { url?: string }).url ?? '';
      if (!base || typeof m.k !== 'string' || !m.k || m.k.length > 2048 || !Number.isInteger(from) || !Number.isInteger(port) || (from ^ 1) !== port) return true;
      const u = new URL(base);
      const path = `/p/${from}/`;
      /* (the game's own TLS port, its goto's address: the pair's other process's TLS port, shared/directTls.ts) */
      if (u.port === String(from + TLS_PORT_OFFSET)) u.port = String(port + TLS_PORT_OFFSET);
      else if (u.pathname.startsWith(path)) u.pathname = `/p/${port}/${u.pathname.slice(path.length)}`;
      else if (u.port === String(from)) u.port = String(port);
      /* (tls-gate: a process's own name behind its server's 443 gate, p<port>.<server>) */
      else if (u.hostname.startsWith(`p${from}.`)) u.hostname = `p${port}.${u.hostname.slice(`p${from}.`.length)}`;
      else return true;
      if (!u.searchParams.get('t')) return true;
      for (const k of ['up', 'wk']) u.searchParams.delete(k);
      u.searchParams.set('sw', m.k);
      this.swapTo = { url: u.href, at: Date.now() };
    } catch {
      /* (not one this page can use: the close is a drop as before) */
    }
    return true;
  }
  /* the close right after a swap message: dial the new process at once, no "reconnecting". It closing before its first
     message (an older process there, a token refused): the drop it was, keepOn */
  private rollSwap() {
    const sw = this.swapTo;
    this.swapTo = null;
    if (!sw || Date.now() - sw.at > 3000 || this.destroyed || this.dead || this.inTab) return false;
    this.wire = new SnapExpander();
    const ws = new WebSocket(sw.url);
    this.ws = ws;
    this.boxUrl = sw.url;
    this.attach(ws);
    const { onmessage, onclose } = ws;
    ws.onmessage = (e) => {
      ws.onmessage = onmessage;
      ws.onclose = onclose;
      this.swaps++;
      onmessage?.call(ws, e);
    };
    ws.onclose = (e) => {
      ws.onmessage = onmessage;
      ws.onclose = onclose;
      onclose?.call(ws, e);
    };
    return true;
  }
  /* (scripts/roll-swap-e2e.ts reads it: the rolls this game came through by its swap) */
  swaps = 0;
  /* the in-between pings sent and not yet answered (their send times) */
  private quietPings = new Set<number>();

  /* leaving on purpose: the room lets the seat go at once (seatHoldLive.ts); destroy, and a move to another room */
  sayBye() {
    if (SEAT_HOLD.on && !this.inTab) this.send({ t: 'bye' });
  }

  /* why this tab stopped: another tab of this browser took the seat, or the room kept closing it soon after it was
     taken (another device); Play.tsx shows Play here (ui/gameElsewhere.tsx) */
  displaced: 'tab' | 'other' | null = null;
  private seatTook: Took | null = null;
  private seatAt = 0;
  private flaps = new FlapGuard();
  private offSeat: () => void = () => {};
  /* the socket closed: is the seat someone else's now (no redial then) */
  private heldElsewhere(code: number) {
    if (this.inTab || this.error || this.displaced || this.outdated || !this.url) return false;
    const up = this.seatAt ? Date.now() - this.seatAt : null;
    this.seatAt = 0;
    if (this.seatTook && displacedBy(this.seatTook, SeatTabs.last(this.seatTook.k))) return this.displace('tab'), true;
    if (this.flaps.closed(up, cleanClose(code))) return this.displace('other'), true;
    return false;
  }
  /* stopped, as a kick is: no redial, no pings, the socket closed; it plays again only by Play here (a fresh join) */
  private displace(why: 'tab' | 'other') {
    if (this.destroyed || this.dead || this.displaced || this.inTab) return;
    this.displaced = why;
    if (!this.error || why === 'tab') this.error = why === 'tab' ? TAKEN_MSG : OTHER_MSG;
    clearTimeout(this.redialTimer);
    this.redialTimer = undefined;
    clearInterval(this.pingTimer);
    this.reconnecting = false;
    this.wtDrop();
    const ws = this.ws;
    ws.onclose = ws.onmessage = ws.onopen = null;
    try {
      ws.close();
    } catch {
      /* */
    }
    this.ws = DEAD_SOCKET;
    this.closed = true;
    this.emit();
  }

  /* Leaving on purpose (lib/gameKeep.ts abandonOnline: Leave game, the kept game ended, another game picked): the room
     lets the seat go now ('leave', then the seat hold's bye), and this client is dead at once, in the same call: its
     socket closed and swapped for a closed one, a WebTransport session on its way closed as it opens (tryWt), no redial,
     no beat. The page holding it may still draw a moment (the fade) but nothing shows it as a game again: App.tsx
     GameKeep starts a fresh join instead (lib/keptShow.ts mayShowKept). The world stays for that page; destroy frees it.
     `to` (lib/leaveTo.ts): where it is going, for the room's "<name> went to <place>." line; sent only to a room whose
     info says `lt` (server-rs leaveto.rs, leave-to) */
  abandon(to?: LeaveTo) {
    if (this.dead || this.destroyed) return;
    this.send(to && this.room?.lt === 1 ? { t: 'leave', to } : { t: 'leave' });
    this.sayBye();
    this.dead = true;
    this.lastRated = undefined;
    clearTimeout(this.redialTimer);
    clearInterval(this.pingTimer);
    this.wtDrop();
    this.reconnecting = false;
    const ws = this.ws;
    ws.onclose = ws.onmessage = ws.onopen = null;
    ws.close();
    this.ws = DEAD_SOCKET;
    this.emit();
  }

  /* A Hangout place kept behind a game (lib/placePark.ts), now back on its own page or let go for another place: the
     socket closes with no leave and no goodbye, so the room holds the ball as for a drop (server-rs seathold.rs) and the
     page's new join takes it over; then the client is freed. */
  quietEnd() {
    if (this.destroyed) return;
    this.dead = true;
    clearTimeout(this.redialTimer);
    this.redialTimer = undefined;
    clearInterval(this.pingTimer);
    this.wtDrop();
    this.reconnecting = false;
    const ws = this.ws;
    ws.onclose = ws.onmessage = ws.onopen = null;
    try {
      ws.close();
    } catch {
      /* */
    }
    /* (destroy's goodbye goes to the closed stand-in, so the room never hears it) */
    this.ws = DEAD_SOCKET;
    this.destroy();
  }

  destroy() {
    this.pathJudge('leave');
    this.onMapChange?.(null);
    this.sayBye();
    this.destroyed = true;
    this.offSeat();
    clearTimeout(this.redialTimer);
    clearInterval(this.pingTimer);
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.onVisibility);
    if (typeof window !== 'undefined') {
      window.removeEventListener('offline', this.onOffline);
      window.removeEventListener('online', this.onOnline);
    }
    /* (the Rust predictor's world freed and the world's set hook off, which holds this client) */
    this.rp?.close();
    this.rp = null;
    this.rpHook(false);
    this.world?.destroy();
    this.world = null;
    this.wtDrop();
    this.ws.onclose = null;
    this.ws.close();
    this.listeners.clear();
    /* (Add ping: this game no longer counts, and what is held for it is dropped) */
    SIM.gameEnd(this);
  }

  /* a game with people to move to, from the page (Play.tsx WaitGather), shown as the room's own would be */
  offerMove(o: NonNullable<GameClient['moveOffer']>) {
    this.moveOffer = o;
    this.emit();
  }

  subscribe(l: Listener) {
    this.listeners.add(l);
    return () => void this.listeners.delete(l);
  }
  /* the room's phase changing (a few times a game), told even while kept behind another page (lib/gameReturn.ts) */
  private phaseSubs = new Set<(now: string, was: string) => void>();
  onPhase(l: (now: string, was: string) => void) {
    this.phaseSubs.add(l);
    return () => void this.phaseSubs.delete(l);
  }
  /* how many times the listeners were told (game/useClient.ts useClientTick) */
  emits = 0;
  private emit() {
    /* (kept running while you browse the site, lib/gameKeep.ts: the page's parts aren't drawn, so they aren't told; one
       catch-up tell when it shows again) */
    if (this.offscreenNow) {
      this.emitLater = true;
      return;
    }
    this.emits++;
    this.listeners.forEach((l) => l());
  }
  /* The game kept running while another page of the site shows (lib/gameKeep.ts, App.tsx GameKeep): the socket stays,
     snapshots keep coming and step the game as in a hidden tab (no frames drawn, no page renders), then a resync and
     one render on return. */
  private offscreenNow = false;
  private emitLater = false;
  get offscreen() {
    return this.offscreenNow;
  }
  set offscreen(v: boolean) {
    /* (a parked place stays offscreen until it ends: lib/placePark.ts) */
    if (v === this.offscreenNow || (this.parked && !v)) return;
    this.offscreenNow = v;
    if (!v) {
      this.resync();
      if (this.emitLater) {
        this.emitLater = false;
        this.emit();
      }
    }
  }

  send(msg: ClientMsg) {
    /* a ghost sends nothing but its clock and page state (the room drops the rest anyway) */
    /* (this socket's last wire hello, for a keys ahead room's ask again: kaJoin) */
    if (msg.t === 'wire') this.kaHello = msg;
    /* the host setting the game's password: kept for this page's redial and a reload (Play.tsx reads pw:<code>) */
    if (msg.t === 'settings' && typeof msg.settings?.password === 'string') this.keepPassword(msg.settings.password);
    if (msg.t === 'team' && this.teamAsk?.(msg.team)) return;
    /* (Generic names: a whisper to "Player 3" names the real person for the room) */
    if (msg.t === 'chat' && this.names.on && typeof msg.text === 'string') msg = { ...msg, text: this.names.outText(msg.text) };
    if (this.ws.readyState === 1) this.put(JSON.stringify(msg));
  }
  /* every message out: straight to the socket, or held by Add ping (game/simLink.ts) while it is on */
  private put(d: string | ArrayBuffer) {
    if (!this.addPing || !this.simInit || !SIM.busy(this)) return this.ws.send(d);
    SIM.send(this.ws, d, this);
  }
  /* Add ping may apply to this game: its kind is not 'ranked' (game/simLink.ts canAddPing), and no state has said it
     is a Ranked line game (simRanked) */
  private addPing = false;
  /* behind the kind (game/simLink.ts ranked): a game of another kind that is told it is a Ranked line game loses Add
     ping for good, and everything held for it is handed over now. True: this call took it off. Said once in chat if
     the setting was on */
  private simRanked(): boolean {
    if (!this.addPing || this.destroyed) return false;
    this.addPing = false;
    if (SIM.ranked(this)) this.chat = [...this.chat.slice(-60), { id: 0, name: '', team: 0 as Team, text: SIM_RANKED_OFF, toTeam: false, system: true, at: performance.now(), key: ++this.chatKey }];
    return true;
  }
  private simRank(): boolean {
    return saysRankedLine(this.state.ranked === true) && this.simRanked();
  }
  /* the room's init has been read on this connection (attach clears it). Until then no message, in or out, waits: the
     room sends init first on every game connection (server-rs net.rs join: session.rs init_msg, then send; only an
     `error` and a close can come before it), and its state says whether this is a Ranked line game (state.ranked,
     statemsg.rs lr_on), so a client made with the wrong kind (a reload or a second tab into a Ranked queue game, before
     the line's first poll) is judged before anything of it is delayed. Kind at creation first, this second, a later
     state third (simPeekRanked) */
  private simInit = false;
  /* this connection ran with Add ping on at some point (game/simLink.ts): the adaptive transport neither measures nor
     moves it, so a simulated link can never move a player between transports */
  private simSeen = false;
  /* a line on the page for a few seconds (as a room's error that closes nothing) */
  sayError(said: string) {
    this.error = said;
    this.emit();
    setTimeout(() => {
      if (this.error === said && !this.closed) (this.error = null), this.emit();
    }, 4000);
  }

  get me() {
    return this.players.get(this.you);
  }
  /* world doors (game/worldDoors.ts): where your ball is now as prediction has it, and its velocity, in tiles (and tiles
     a second); null without a ball in play */
  myTile(): [number, number, number, number] | null {
    const b = this.balls.get(this.you);
    if (!b || !b.alive) return null;
    const p = b.body.getPosition(), v = b.body.getLinearVelocity();
    return [p.x, p.y, v.x, v.y];
  }

  /* ---------- incoming ---------- */

  /* messages that came before this page knew where the Rust predictor's module is (lib/physicsReady.ts: a small chunk
     of code, no Box2D and no world of the page's any more), handled in order once it does. A map that opened before
     that would find no module and no way to ask for one (server/rsRoomSource.ts roomRsFailed). */
  private beforeSources: [unknown, boolean][] = [];
  private onMessage(data: unknown, stale = false) {
    if (this.beforeSources.length || !sourcesReady()) {
      this.beforeSources.push([data, stale]);
      if (this.beforeSources.length === 1) {
        void whenSources().then(() => {
          for (const [d, s] of this.beforeSources.splice(0)) this.onMessage(d, s);
        });
      }
      return;
    }
    if (data instanceof ArrayBuffer) {
      /* (a keys ahead relay, never a snapshot: kept for the predictor in a test room that asked, else dropped;
         keysAhead.ts) */
      if (this.ttSnaps && data.byteLength >= 1 && new Uint8Array(data, 0, 1)[0] === BIN_SUB_SNAP) {
        if (!stale && this.ttSnaps.take(data)) this.ttTaken();
        return;
      }
      if (data.byteLength >= 1 && new Uint8Array(data, 0, 1)[0] === BIN_KEYS_AHEAD) {
        if (this.kaStore && !stale) this.kaStore.onFrame(new Uint8Array(data), SIM.realAt || performance.now(), (id) => id !== this.you && this.balls.has(id));
        return;
      }
      /* (wire 2: frames that waited for this one follow it, oldest first; a lost one asks for a key frame) */
      for (let snap = this.wire.expand(data); snap; snap = this.wire.next()) this.onSnapshot(snap, stale);
      const w = this.wire;
      /* (a wire-6 frame this page could not read: no more wire 6 for this page, wire6Fallback) */
      if (w.bad6 && !this.wire6Off) this.wire6Fallback();
      /* (a base missing or a body failing its check: a key frame at once, and again while none comes; prediction
         carries on meanwhile, as through any gap) */
      if (w.needKey) {
        const now = performance.now();
        if (now - this.keyAskedAt >= KEY_ASK_MS) {
          this.keyAskedAt = now;
          this.send({ t: 'wire', v: WIRE_VERSION, key: 1 });
        }
      } else this.keyAskedAt = -Infinity;
      /* (counted for the ops stability report) */
      if (w.waited !== this.wireSeen[0] || w.bad !== this.wireSeen[1] || w.asks !== this.wireSeen[2]) {
        
        this.wireSeen = [w.waited, w.bad, w.asks];
      }
      return;
    }
    let msg = JSON.parse(String(data)) as ServerMsg;
    /* (Add ping: the init says Ranked line game or not, before anything of this connection is held: simInit) */
    if (msg.t === 'init') {
      if (saysRankedLine(msg.state?.ranked === true)) this.simRanked();
      this.simInit = true;
    }
    /* the players list as changes (shared/playersWire.ts): put back together on the list as the room sent it, so
       everything after (the recorder, clips, the game) reads a whole list as ever */
    if (msg.t === 'pd') msg = { t: 'players', players: applyPlayersDiff(this.playersSent, msg) };
    if (msg.t === 'init' || msg.t === 'players') {
      this.playersSent = msg.players;
      /* (portal-route Team and Player: each ball's slot and routing team, portalRoute.ts RouteBook) */
      if (msg.t === 'init') this.routes.clear();
      this.routes.heard(msg.players);
    }
    /* the scoreboard as changes (shared/statsWire.ts) likewise: the whole rows, as a page without `sd` gets them */
    if (msg.t === 'statsd') msg = { t: 'stats', s: [...statsApply(this.liveStats, msg.o, msg.d).values()] };
    /* (and `sp`: the seconds played counted here, the ids only when they changed: statsSecsApply) */
    else if (msg.t === 'statsp') msg = { t: 'stats', s: [...statsSecsApply(this.liveStats, this.liveSecs, msg.o, msg.d, msg.g).values()] };
    this.tap?.(msg);
    this.clipTap?.(msg);
    if (msg.t === 'rated') this.lastRated = msg;
    for (const h of this.roomHooks) h(msg);
    /* (rows of this game came: the page shows them again, rowsNow; `statsd` and `statsp` are whole rows by now) */
    if (msg.t === 'stats') {
      this.statsOld = false;
      this.statsSeq++;
      this.statsAt = performance.now();
    }
    /* (the recorder starts and stops on messages) */
    this.sbCheck();
    const tl: unknown = msg;
    
    switch (msg.t) {
      case 'sitOut':
        /* "Join the next game" off in Settings sits out every game: ask again */
        if (this.sitOutAlways) {
          this.send({ t: 'sitOut', on: true });
          break;
        }
        /* the room cleared a one-game sit-out: untick the box (and this tab's memory of it) */
        if (this.sitOut) {
          this.sitOut = false;
          try {
            sessionStorage.removeItem('tb.sitOut');
          } catch {
            /* private window */
          }
          this.emit();
        }
        break;
      case 'init':
        this.tauntLeft = null;
        /* (a new game or connection: the gap before it is not the link's, lossDetect.ts) */
        if (ADAPTIVE) this.stallSeen.rest();
        /* a deploy changed the game's protocol: this page can't play the new server's game; load the site again */
        /* (a Rapier 3D room says its protocol plus ONESPACE_PROTO_ADD, so a page before it reloads; this page reads it) */
        if (typeof msg.room.proto === 'number' && msg.room.proto - (msg.room.onespace ? ONESPACE_PROTO_ADD : 0) !== PROTOCOL_VERSION) {
          this.outdated = true;
          this.closed = true;
          this.ws.close();
          this.emit();
          return;
        }
        setYourNet([]);
        if (!this.joinedAt) this.joinedAt = performance.now();
        this.you = msg.you;
        this.players = this.playersReal;
        this.afkWarn = null;
        /* (the same room back on a Dedicated server after a Backup one: it moved between games, server/backupMove.ts;
           its chat stays, the corner reads the new room's runsOn, and a line in chat says so) */
        const movedLine = movedToDedicated(this.room, msg.room);
        this.room = msg.room;
        this.kaJoin();
        /* (this tab has this seat now: the browser's other tabs hear it, game/seatTabs.ts) */
        if (!this.inTab) {
          this.seatTook = SeatTabs.took(`${msg.room.id}:${msg.you}`);
          this.seatAt = Date.now();
        }
        if (movedLine) this.chat = [...this.chat.slice(-60), { id: 0, name: '', team: 0 as Team, text: movedLine, toTeam: false, system: true, at: performance.now(), key: ++this.chatKey }];
        this.useRules(msg.room);
        this.setMap(msg.map);
        /* (portal-route: every ball's Turn counts as the room has them: portalRoute.ts) */
        this.turns.init(msg.feats, msg.tick);
        this.players = new Map(msg.players.map((p) => [p.id, shownSeat(p)]));
        this.state = msg.state;
        /* (back watching the game the room moved you out of while the page was gone: its banner, never sent again) */
        const wasOn = awayWhileGone(this.askedGone, msg.room.id, this.players.get(this.you)?.team);
        if (wasOn !== null) this.watching = { why: 'away', team: wasOn, at: performance.now() };
        this.askedGone = null;
        /* (joined, or back in, while paused: the room's tick is the init's; a pause still on keeps the moment it reached
           us, so the resume moves the clock on by the whole hold, as for a page that never dropped) */
        if (msg.state.pause) this.heldTick = msg.tick;
        else this.frozenAt = 0;
        this.pauseNow(performance.now(), true);
        this.featsLatest = msg.feats.map((f) => ({ s: f.s, u: f.u ?? 0 }));
        /* (a new game or a rejoin: the portal trips heard before are not this game's, portalTimer.ts) */
        clearPortalEntries();
        this.featsView = this.featsLatest.map((f) => ({ ...f }));
        this.featsVer++;
        this.orbTaken.clear();
        this.snaps = [];
        this.sitTrips = [];
        this.sitWins = [];
        this.sitLate = [];
        this.pendingEvents = [];
        this.end = null;
        this.potg = null;
        this.statsOld = true;
        if (this.sitOut) this.send({ t: 'sitOut', on: true });
        this.emit();
        break;
      case 'players':
        this.players = new Map(msg.players.map((p) => [p.id, shownSeat(p)]));
        /* (someone who left ended that pair, as in the room) */
        for (const [id, name] of this.messagedBy) if (this.playersReal.get(id)?.name !== name) this.messagedBy.delete(id);
        this.emit();
        break;
      case 'state':
        if (msg.state.phase !== 'ended' && this.state.phase === 'ended') {
          this.end = null;
          this.potg = null;
          /* (the next game: the last game's rows are not this one's) */
          this.statsOld = true;
          this.thumbs = { gave: 0, sending: false, err: '', got: [] };
          
        }
        /* (a new game's countdown or warmup: the room's Turn counts back at 0, reset_game; portalRoute.ts) */
        if (msg.state.phase !== this.state.phase && (msg.state.phase === 'countdown' || msg.state.phase === 'warmup')) {
          this.turns.clear();
          /* (and the last game's portal trips, portalTimer.ts) */
          clearPortalEntries();
        }
        /* a revote while staying to chat (shared/chatBreakLive.ts) starts the picks over */
        if ((msg.state.chill?.revotes ?? 0) !== (this.state.chill?.revotes ?? 0)) this.myVotes = new Set();
        const wasPhase = this.state.phase;
        this.state = msg.state;
        if (msg.state.phase === 'ended') this.endedSeen = true;
        this.simRank();
        this.pauseNow(performance.now());
        if (this.predCap) this.capFlagsHome();
        this.emit();
        /* (told even while the game is kept behind another page, when emit stays quiet: lib/gameReturn.ts) */
        if (msg.state.phase !== wasPhase) for (const l of this.phaseSubs) l(msg.state.phase, wasPhase);
        break;
      case 'yournet':
        setYourNet(Array.isArray(msg.ids) ? msg.ids : []);
        break;
      case 'room':
        this.room = msg.room;
        this.useRules(msg.room);
        this.emit();
        break;
      case 'ev':
        for (const [n, ev] of msg.ev.entries()) {
          if (ev.k === 'feat') {
            /* Mystery powerups: a hidden orb taken. The server sends the grab's 'pu' event just before it */
            const prev = msg.ev[n - 1];
            if (!ev.s && prev?.k === 'pu' && this.featsLatest[ev.i]?.s === PU_HIDDEN) this.orbOf.set(prev, ev.i);
            this.featsLatest[ev.i] = { s: ev.s, u: ev.u ?? 0 };
            this.featsVer++;
            /* (the server's word on a hazard your ball set off replaces the guess) */
            this.trapPred.delete(ev.i);
            this.boostUsedAt.delete(ev.i);
            this.portalUsedAt.delete(ev.i);
            this.bombUsedAt.delete(ev.i);
          }
          /* Builder run (game/minis/builder.ts): pieces made, welded and gone, to the predictor and the mode as heard */
          if (ev.k === 'build') {
            this.rp?.buildEvent(ev);
            this.modeC?.roomEvent?.(ev);
          }
          if (ev.k === 'oil' && this.world) {
            addOil(this.world, ev.x, ev.y, ev.until, ev.id, !!ev.tr, ev.t ?? 0); /* (powers hook) Oil slicks and oily trails, for prediction */
            /* (and the Rust predictor's world, RUST_PREDICT) */
            this.rp?.oil(ev.x, ev.y, ev.until, ev.id, !!ev.tr, ev.t ?? 0);
          }
          /* a bomb picked up: a Shock or not (its flag is a Rolling Bomb's; the action code only tells while no move
             powerup holds Space, and the Bomb key sets it off either way) */
          if (ev.k === 'pu' && ev.kind === 'shock') this.shockHeld.add(ev.id);
          else if (ev.k === 'pu' && (ev.kind === 'blast' || ev.kind === 'freeze')) this.shockHeld.delete(ev.id);
          /* a Swap is a server teleport: both balls are drawn at their new spots at once, not glided there */
          if (ev.k === 'swapped') this.teleported.add(ev.id).add(ev.to);
          /* swap pads and the shuffle storm are server teleports too (shared/teamMech.ts) */
          if (ev.k === 'swapPad') this.teleported.add(ev.a).add(ev.b);
          if (ev.k === 'shuffle') for (const m of ev.moves) this.teleported.add(m[0]);
          if (ev.k === 'spare') {
            this.teleported.add(ev.id).add(ev.from);
            /* (a takeover: the ball's Turn counts go with it, as the room's swap_balls) */
            this.turns.swap(ev.id, ev.from, msg.tick);
          }
          /* a ball brought back while it was in play (a mini-game's line-up after a goal, server/minis): a teleport too */
          if (ev.k === 'spawn') this.teleported.add(ev.id);
          /* your kick as the server made it: its rest counts from there for prediction too, foreseen or not */
          if (ev.k === 'kick' && ev.id !== this.you) this.kickedAt.set(ev.id, msg.tick);
          if (ev.k === 'kick' && ev.id === this.you && !this.myKicks.some((t) => Math.abs(t - msg.tick) <= 6)) {
            this.myKicks.push(msg.tick);
            this.myKicks.sort((a, b) => a - b);
            if (this.myKicks.length > 8) this.myKicks.shift();
          }
          /* (portal-sit-2's window for the trip, once its tick's snapshot is here: sitTripsSee) */
          /* (a routed trip says its exit: that ball's count at a Turn portal moves past it; no x, nothing: portalRoute.ts) */
          if (ev.k === 'portal') this.turns.heard(ev.from, ev.id, ev.x, msg.tick);
          if (ev.k === 'portal' && this.sitOn() && this.sitTrips.length < 16) this.sitTrips.push({ id: ev.id, tick: msg.tick, from: ev.from, to: ev.to });
          this.pendingEvents.push({ tick: msg.tick, ev });
          /* (tests: the events heard, by kind; a pop by a tag also as 'tag') */
          this.evSeen[ev.k] = (this.evSeen[ev.k] ?? 0) + 1;
          if (ev.k === 'pop' && ev.cause === 'tag') this.evSeen.tag = (this.evSeen.tag ?? 0) + 1;
        }
        if (this.sitTrips.length) this.sitTripsSee();
        break;
      case 'chat': {
        /* Eggball: a teammate's call for a pass is a marker, not a chat line (eggUi.ts; the page leaves out a muted
           player's) */
        if (isCall(msg, this.room?.mode, this.me?.team)) {
          if (this.passCalls.heard(msg.id, performance.now()) && msg.id !== this.you) this.onPassCall?.(msg.id);
          break;
        }
        /* the room's "Joining" to you (server-rs joinplace.rs): the next counted ball is yours (game/takeoverPan.ts) */
        if (msg.system && !msg.id && msg.text === 'Joining') this.joiningAt = performance.now();
        /* user: the sender's account, so an ignored player's lines stay hidden after they leave */
        const line: ChatLine = { ...msg, at: performance.now(), key: ++this.chatKey, user: this.playersReal.get(msg.id)?.user };
        this.chat = [...this.chat.slice(-60), line];
        if (msg.whisper === 'from') this.messagedBy.set(msg.id, msg.name);
        /* (watchers: bubbles over balls, sounds and notices get the shown line) */
        const seen = this.chat[this.chat.length - 1] ?? line;
        this.onChat?.(seen);
        for (const f of this.chatWatchers) f(seen);
        this.emit();
        break;
      }
      case 'wts':
        if (this.moveAsk && typeof msg.s === 'string') this.moveSecret = msg.s;
        break;
      case 'wtk':
        /* (a move key, the answer to {t:'wtmk'}: never this socket's join key) */
        if (msg.mv !== undefined) this.moveKey(msg.mv === 1 && typeof msg.k === 'string' ? msg.k : undefined);
        else this.wtKey = typeof msg.k === 'string' ? msg.k : undefined;
        break;
      case 'wire':
        this.wire2 = msg.v >= 2;
        /* (bundles on a lossy link only: over a WebSocket a copy can't help, TCP loses nothing) */
        this.redOn = INPUT_REDUNDANT && msg.r === 1 && this.ws.lossy === true;
        this.ackedOn = msg.ack === 1 && this.wire instanceof AckedExpander;
        if (msg.wt) this.wtOffer(msg.wt);
        /* (the first game back on the WebSocket after clean time on WebTransport: said once, on Automatic) */
        if (ADAPTIVE && !this.inTab && !this.wtPend && !this.moveAsk && !(this.ws instanceof WtSocket) && takeBack() && forcedPath() === 'auto') this.onPathNote?.('back');
        this.lfOn = LEAD_FRAC;
        this.lfSpares = [];
        this.slowBeat = PING_SLOW && msg.beat === 1000;
        /* (teammates' aims, shared/teamAim.ts: this room takes ours and sends theirs) */
        this.taOn = TEAM_AIM && msg.ta === 1;
        this.aimSender.reset();
        if (!this.taOn) this.teamAims.clear();
        /* (the scoreboard on demand: a rate changed since the hello goes now) */
        this.sbOn = SB_DEMAND && msg.sb === 1;
        if (this.sbOn && this.sbRate !== this.sbHello) this.send({ t: 'sb', e: this.sbRate });
        break;
      case 'pong': {
        /* (the room asked for its `at` back at once: it measures the round trip itself, room.ts srtts) */
        if (msg.q === 1 && typeof msg.at === 'number') this.send({ t: 'pq', at: msg.at });
        /* (a ping out while the page was away, or answered while it's frozen, measured the stall, not the network: it
           doesn't count, wake. Counted, one held 6 s put the input lead 77 ticks ahead for seconds after.) */
        if (this.wakeResync && (msg.c < this.wokeAt || (this.lastFrame && performance.now() - this.lastFrame > WAKE.gap))) {
          this.quietPings.delete(msg.c);
        } else if (!this.quietPings.delete(msg.c)) {
          const rtt = Math.round(performance.now() - msg.c);
          /* (the part of it the ping spent waiting in a stopped room: at most what the room says, and never more than
             this ping's excess over the best round trip lately, shared/pingSplitLive.ts) */
          const { net, waited } = splitPing(rtt, msg.w, this.netHistory.length ? Math.min(...this.netHistory) : this.netPing || rtt);
          if (waited > 0) this.roomWaits.push({ at: performance.now(), ms: waited });
          if (!this.joinedAt || msg.c < this.joinedAt || performance.now() - this.joinedAt < PING_SETTLE_MS) {
            this.ping = this.ping ? Math.min(this.ping, rtt) : rtt;
            this.netPing = this.netPing ? Math.min(this.netPing, net) : net;
          } else {
            this.ping = rtt;
            this.netPing = net;
            
            this.pingHistory = [...this.pingHistory.slice(-39), this.ping];
            this.netHistory = [...this.netHistory.slice(-39), net];
          }
        }
        /* (leadLive.ts LEAD_FRAC: how early the room says our inputs came, in ms) */
        if (this.lfOn && typeof msg.sp === 'number') this.leadFracNote(msg.sp);
        const hold = typeof msg.hold === 'number' && msg.hold > 0 ? Math.min(60, msg.hold) : 0;
        if (hold !== this.hold) {
          /* the ticks to spare measured so far had the old hold in them: measure afresh */
          this.hold = hold;
          this.slack = [];
          this.calmSince = performance.now();
        }
        break;
      }
      case 'stats':
        this.liveStats = new Map(msg.s.map((r) => [r[0], r]));
        this.emit();
        break;
      case 'end':
        this.pathJudge('end');
        /* a fresh end (not the XP follow-up for the same game) starts a fresh vote */
        if (!this.end || this.end.vote?.map((v) => v.id).join() !== msg.result.vote?.map((v) => v.id).join()) {
          this.votes = null;
          this.voteWho = {};
          this.myVotes = new Set();
        }
        this.end = msg.result && { ...msg.result, players: msg.result.players };
        this.emit();
        break;
      case 'votes':
        this.votes = msg.counts;
        this.voteWho = msg.who ?? {};
        this.emit();
        break;
      case 'clap':
        
        this.emit();
        break;
      case 'thumb':
        if (msg.from === this.you) this.thumbs = { ...this.thumbs, sending: false, gave: msg.err ? 0 : msg.to, err: msg.err ?? '' };
        else if (msg.to === this.you && !this.thumbs.got.includes(msg.from)) this.thumbs = { ...this.thumbs, got: [...this.thumbs.got, msg.from] };
        this.emit();
        break;
      case 'mode':
        if (this.modeWait) this.modeWait.push(msg);
        else this.modeC?.message?.(msg);
        break;
      case 'voice':
      case 'rtc':
        this.voiceTap?.(msg);
        break;
      case 'potg':
        this.potg = msg.clips;
        this.emit();
        break;
      case 'look':
        this.lookNote = { text: msg.note, at: performance.now() };
        this.emit();
        break;
      /* bot games gathered (server/merge.ts): a fresh game with people; Play.tsx MoveNotice moves you unless you stay */
      case 'move':
        this.moveOffer = { room: msg.room, n: msg.n, at: performance.now() + msg.secs * 1000 };
        this.emit();
        break;
      /* put to watch, not by your choice: Play.tsx WatchNotice */
      case 'afk':
        this.afkWarn = msg.s > 0 && msg.out ? { s: msg.s, at: performance.now() } : null;
        this.emit();
        break;
      case 'watching':
        this.watching = { why: msg.why, ...(msg.team ? { team: msg.team } : {}), at: performance.now() };
        /* (moved to spectating for being away, server-rs idle.rs away_spec: the ask is over, and a later close is not
           the away out awayClosed reads it as) */
        if (msg.why === 'away') this.afkWarn = null;
        this.emit();
        break;
      case 'error': {
        /* (by code in the page's language when the room sent one: lib/serverText.ts) */
        const said = serverText(msg);
        /* (put out for being away: the page goes to Play with the line; the error keeps the socket from dialling back) */
        if (msg.c === 'away.out' || msg.c === 'away.closed') {
          this.awayLine = said;
          this.afkWarn = null;
        }
        this.error = said;
        if (msg.need === 'password') this.needPassword = true;
        /* (World's own, worker.ts refuse: not in the rooms' protocol, so typed here) */
        if ((msg as { need?: string }).need === 'regions') this.regionsOut = true;
        if ((msg as { need?: string }).need === 'joiner') this.joinerFull = true;
        this.emit();
        setTimeout(() => {
          /* an error the server closed on (kicked, joined another game) stays up */
          if (this.error === said && !this.closed) {
            this.error = null;
            this.emit();
          }
        }, 4000);
        break;
      }
    }
  }

  /* prediction plays by the room's rules: the server sends them with the room, and only private games have any */
  private useRules(room: RoomInfo) {
    /* an online sandbox (shared/sandbox.ts): the room's slow motion, and whether you can't pop */
    const sb = room.sandbox;
    if (sb) {
      const k = sb.speed > 0 && sb.speed <= 1 ? sb.speed : 1;
      if (k !== this.clock.scale) this.setTimeScale(k);
      this.invincible = sb.safeAll || sb.safe.includes(this.you);
    }
    const rules = room.private ? room.settings.rules : undefined;
    this.rollIn = puRollIn(rules);
    /* (the gravity feel the room plays, RoomInfo.gf: a server before it says none and plays the first) */
    const gf = room.gf ?? 0;
    /* (the Thrusters feel the room plays on a gravity map, RoomInfo.tf: a server before it says none and plays the first) */
    const tf = room.tf ?? 1;
    /* (rubber-soft, RoomInfo.rs: slow hits on rubber and moving bouncy walls bounce; a server before it says none) */
    const rs = room.rs ?? 0;
    /* (bouncy-level, RoomInfo.bl: a bouncy hit straight back from a facing bouncy or rubber wall bounces level, 2 from
       any face touched in the last 3 s (bouncy-box); a server before it says none) */
    const bl = room.bl ?? 0;
    /* (grapple-jump, RoomInfo.gj: a rope caught above gives back the air jump; a server before it says none) */
    const gj = room.gj ?? 0;
    /* (portal-shove-4, RoomInfo.ps: the Classic exit shove of 4 tiles; a server before it says none and shoves
       PORTAL_SHOVE_BEFORE) */
    const ps = room.ps ?? 0;
    /* (bomb-reach-5, RoomInfo.br: the Rolling Bomb's 5 tiles; a server before it says none and reaches ROLLING_BOMB_BEFORE) */
    const br = room.br ?? 0;
    const key = JSON.stringify(rules ?? {}) + gf + '/' + tf + '/' + rs + '/' + bl + '/' + gj + '/' + ps + '/' + br;
    if (key === this.rulesKey) return;
    this.rulesKey = key;
    const phys: ReturnType<typeof physFor> & { gravityFeel?: number; thrustFeel?: number; rubberSoft?: number; bouncyLevel?: number; grappleJump?: number } = { ...physFor(rules) };
    phys.gravityFeel = gf;
    phys.thrustFeel = tf;
    phys.rubberSoft = rs;
    phys.bouncyLevel = bl;
    phys.grappleJump = gj;
    roomReach(phys, room);
    setRollingBombReach(phys.blastRadius);
    this.phys = phys;
    this.timing = timingFor(rules);
    /* (a page world, game/pageWorld.ts: its own retune) */
    if (this.world) retunePageWorld(this.world as unknown as RecWorld, this.phys);
    /* (the Rust predictor's world isn't retuned: dropped, and the map follows the server, RP_FOLLOW) */
    if (this.rp) this.rpDrop('rules changed');
  }

  private setMap(def: MapDef) {
    this.onMapChange?.(def);
    this.snapDue = null;
    this.skip.reset();
    this.mapDef = def;
    this.map = parseMap(def);
    this.world?.destroy();
    /* (the page's world: plain records, game/rec.ts, made with no engine file behind it, game/pageWorld.ts) */
    this.world = createPageWorld(this.map, this.phys) as unknown as World;
    setBallShape(this.world, this.shapeNow);
    bindFeatures(this.world, (i) => this.featsLatest[i]?.s);
    /* (shared/rustSimLive.ts RUST_PREDICT: the Rust predictor beside it, game/rustPredict.ts) */
    this.rpOpen(def);
    /* the hazards pack (shared/traps.ts): the server's latest word, with your own ball's footsteps on top */
    this.trapPred.clear();
    bindTrapState(this.world, this.trapSt);
    this.ctp.setWorld(this.world);
    this.lightDots.setWorld(ctWorldOf(this.world));
    this.lightNet.clear();
    this.lightKnocks.clear();
    this.lightKnockQ = [];
    const m = this.map;
    this.lightNet.solid = (x, y) => x < 0 || y < 0 || x >= m.w || y >= m.h || isSolidChar(m.grid[y][x]) || (m.cover?.[y * m.w + x] ?? 0) === 1;
    this.applyNet(true);
    this.eggPred.setMap(this.map, this.engine);
    this.modeC?.destroy?.();
    this.modeC = makeClientMode(this, def);
    /* (MINIS_LATE_LIVE) a mini-game whose code isn't in yet: its part once it is, with the mode's messages from meanwhile */
    this.modeWait = null;
    if (def.mode === 'mini' && def.mini && !minisNow()) {
      const q: Extract<ServerMsg, { t: 'mode' }>[] = (this.modeWait = []);
      void loadMinis().then(() => {
        if (this.mapDef !== def || this.modeWait !== q) return;
        this.modeWait = null;
        this.modeC = makeClientMode(this, def);
        for (const m of q) this.modeC?.message?.(m);
      }, () => {});
    }
    this.balls.clear();
    this.predPop = null;
    this.pending = [];
    this.boostUsedAt.clear();
    this.padIn.clear();
    this.predOthers.clear();
    this.tagHold.clear();
    this.spikeHold = null;
    this.holdCam = null;
    this.predCap = null;
    this.predGrab = null;
    this.blastUsedAt.clear();
  }

  /* the engine prediction runs: Box2D v3, the room's too (RoomInfo.engine) */
  engine: Engine = 'b3';
  /* prediction has its world (Box2D v3 loaded and a map in): the live smoke checks it (pages/Play.tsx __tbEngine) */
  get hasWorld() {
    return this.world !== null;
  }

  /* Start prediction and the clock over from the next server snapshot, as if just connected, keeping the connection
   and your seat. For when the game looks out of step with the server. */
  resync() {
    if (!this.mapDef) return;
    this.setMap(this.mapDef);
    this.clock = new ServerClock(this.clock.scale);
    this.snaps = [];
    this.sitTrips = [];
    this.sitWins = [];
    this.sitLate = [];
    this.snapTimes = [];
    this.lateTicks = [];
    this.lateP95 = 0;
    this.inputTick = 0;
    this.leadAdj = 1;
    this.nearAdj = Infinity;
    this.calmSince = 0;
    this.slack = [];
    this.unheard = [];
    this.starvedAt = 0;
    this.lead = 0;
    this.viewTick = 0;
    this.interpDelay = 0;
    this.delayHeld = 0;
    this.delayHeldAt = 0;
    this.presentTick = 0;
    this.alpha = 0;
    this.lastFrame = 0;
    this.seqTick = 0;
    this.simSeq = 0;
    this.simDelay = -1;
    this.hist.clear();
    this.drawDisp = 0;
    this.phaseLead = this.phaseWant = 0;
    this.phaseSetOnce = false;
    this.phaseOut = this.phaseN = this.phaseDrift = this.phaseWander = this.phaseWins = 0;
    this.phasePrev = -1;
    this.ip.clear();
    this.simWant = 0;
    /* send the keys held now with the next input, whatever was sent before */
    this.sentKeys = -1;
    this.rpStand.reset();
    this.jump = { cooldown: 0, air: false, up: false };
    this.jumpHist.clear();
    this.kickChg = 0;
    this.chgHist.clear();
    this.holdFrom.clear();
    this.kickedAt.clear();
    this.groundHist.clear();
    this.revive.clear();
    this.tagUndoneAt.clear();
    this.bombUsedAt.clear();
    this.portalUsedAt.clear();
    this.fxSeen.clear();
    /* (and what the netcode kept between snapshots: Light's delay, portal locks, meets, guessed flags, others' keys) */
    this.lightDelay = this.lightLate = 0;
    this.portalLocks.clear();
    this.meets.clear();
    this.crispGrab.clear();
    this.crispCap.clear();
    this.crispPopFlags.clear();
    this.othersKeys = new OthersKeys();
    this.wokeAt = performance.now();
    this.emit();
  }

  wakeResync = WAKE_ON;
  private hiddenAt = 0;
  /* when the netcode last started over (resync): pings sent before then measured the time away */
  private wokeAt = 0;
  /* the longest wait between the game's steps while hidden (ms): a tab the browser kept stepping (each message as it
     came) is in step and carries on as it is; starting it over cost a few corrections in its first second back for
     nothing (scripts/wake-test.ts hidden) */
  private hiddenGap = 0;
  /* (the page's visibility; called by the listener below, or by tests) */
  sleep(now: number) {
    if (!this.hiddenAt) {
      this.hiddenAt = now;
      this.hiddenGap = 0;
    }
  }
  wake(now: number) {
    const away = this.hiddenAt ? now - this.hiddenAt : 0;
    this.hiddenAt = 0;
    if (this.wakeResync && away >= WAKE.hidden && this.hiddenGap > WAKE.hiddenGap) this.startOver();
  }
  /* resync, keeping what was learned of the link (the input lead's margin: the network didn't change while away;
     starting it over at 1 had a 150 ms player's inputs late at the server for seconds after) */
  private startOver() {
    const adj = this.leadAdj;
    this.resync();
    this.leadAdj = adj;
  }
  private onVisibility = () => {
    if (typeof document === 'undefined') return;
    if (document.hidden) this.sleep(performance.now());
    else this.wake(performance.now());
    /* (the room keeps a hidden page's dropped seat longer, seatHoldLive.ts) */
    if (SEAT_HOLD.on && !this.inTab) {
      /* (a place kept behind a game is hidden whatever the tab does: lib/placePark.ts) */
      this.saidHidden = document.hidden || this.parked;
      this.send({ t: 'vis', hidden: this.saidHidden });
    }
  };
  /* a Hangout place kept behind a game in this tab (lib/placePark.ts): no page, offscreen, said hidden */
  parked = false;

  /* when snapshots arrived (last few seconds), to tell a choppy feed from a slow computer */
  private snapTimes: number[] = [];
  /* snapshots more than 50 ms apart in the last 5 s (the server sends one every ~17 ms) */
  lateSnapshots(now: number) {
    let late = 0;
    const t = this.snapTimes;
    for (let i = 1; i < t.length; i++) if (t[i] > now - 5000 && t[i] - t[i - 1] > 50) late++;
    return late;
  }

  private onSnapshot(buf: ArrayBuffer, stale = false) {
    const s = decodeSnapshot(buf);
    if (!s) return;
    this.snapsIn++;
    if (this.ttN > 1 && s.ack) {
      this.ttAckWire = asNum(s.ack);
      this.ttShift = align(this.ttShift, this.ttAckWire, this.ttN);
      s.ack = ackTick(this.ttAckWire, this.ttN, this.ttShift);
      if (s.queued > 0 && s.queued < 127) s.queued = Math.max(1, Math.floor(s.queued / this.ttN));
    }
    if (this.ttSnaps) this.ttSnaps.full(s.tick);
    /* never step back to an older state (a socket keeps order, but a relay or test link might not): it would undo
       a bomb or boost the newer one already had */
    const newest = this.snaps[this.snaps.length - 1]?.tick;
    if (newest !== undefined && s.tick <= newest && newest - s.tick < 600) {
      /* (but kept, by a portal, for portal-sit's window: a trip's own snapshot behind a newer one, sitLateSee) */
      if (s.tick < newest && newest - s.tick <= 8 && this.sitOn()) this.sitLateSee(s.tick, s.balls);
      return;
    }
    /* Ball shape (shared/shapes.ts): each ball's angle, from its block */
    shapeOntoBalls(s.tags, s.balls);
    this.tapSnap?.(s.tick, s.balls, s.ab, s.tags?.get(SNAP_ARROW_MARK));
    this.clipTapSnap?.(s.tick, s.balls);
    const now = performance.now();
    if (typeof document === 'undefined' || !document.hidden) {
      this.snapTimes.push(now);
      if (this.snapTimes.length > 400) this.snapTimes.splice(0, this.snapTimes.length - 400);
    }
    this.clock.add(now, s.tick);
    /* how late each snapshot is against the clock, so prediction-off play waits just long enough for most of them */
    this.lateTicks.push(Math.max(0, this.clock.now(now) - s.tick));
    
    if (this.lateTicks.length > 180) this.lateTicks.shift();
    if (s.tick % 15 === 0) this.lateP95 = [...this.lateTicks].sort((a, b) => a - b)[Math.floor(this.lateTicks.length * 0.95)] ?? 0;
    if (this.light && s.tick % 15 === 0) this.lightLate = Math.min(LIGHT.lateMax, [...this.lateTicks].sort((a, b) => a - b)[Math.floor(this.lateTicks.length * LIGHT.lateQ)] ?? 0);
    if (this.inputTick) {
      /* how early each input you sent reached the server (ticks): the first snapshot whose queue byte shows it heard
         (ack + queued, the newest input it has), or 0 if it ran without being heard early (on time, or late) */
      const heard = s.queued > 0 && s.queued < 127 ? s.ack + s.queued : -1;
      while (this.unheard.length) {
        const seq = this.unheard[0];
        if (heard >= seq) this.slack.push({ t: now, q: Math.max(0, (this.ttN > 1 ? (this.ttWire(asTick(seq)) - this.ttAckWire) / this.ttN : seq - s.ack) - this.hold) });
        else if (s.ack >= seq) this.slack.push({ t: now, q: 0 });
        else break;
        this.unheard.shift();
      }
      while (this.slack.length && now - this.slack[0].t > SLACK_WINDOW) this.slack.shift();
      /* a key change reached the server after its tick: send a little earlier. Ease back after calm stretches. */
      /* (wake: the first snapshots after starting over report the inputs the server starved for while the page was
         away; they say nothing about the link, so they don't raise the lead) */
      if (s.starved && (!this.wakeResync || !this.wokeAt || now - this.wokeAt > WAKE.gap)) {
        this.starves++;
        this.leadAdj = Math.min(12, this.leadAdj + 1);
        this.calmSince = this.starvedAt = now;
      } else if (this.slack.length >= 6 && now - this.slack[0].t > SLACK_WINDOW * 0.8) {
        /* Every input of the last few seconds, even the latest, had ticks to spare (and none was late for a while):
           trim the lead toward SLACK_SPARE. The server runs input seq n at a tick fixed by the first input it heard,
           so a lead that grew after that (the first ping, a slow first packet, a run of late ones) only made every
           input wait there: up to 10 ticks at 150 ms, and the whole field drawn that much further ahead. */
        if (now - this.calmSince > 1000 && now - this.starvedAt > SLACK_HOLD) {
          let least = Infinity;
          for (const x of this.slack) least = Math.min(least, x.q);
          if (least > this.slackSpare + 4) {
            this.leadAdj = Math.max(-60, this.leadAdj - (least - this.slackSpare - 1));
            this.slack = [];
          } else if (least > this.slackSpare) this.leadAdj = Math.max(-60, this.leadAdj - Math.min(1, (least - this.slackSpare) * 0.5));
          this.calmSince = now;
        }
      } else if (now - this.calmSince > 4000 && !this.lfOn) {
        this.leadAdj = Math.max(0.5, this.leadAdj - 0.5);
        this.calmSince = now;
      }
    }
    const snap: Snap = { tick: s.tick, ack: s.ack, balls: new Map(s.balls.map((b) => [b.id, b])), ...(s.props ? { props: s.props } : {}), ...(s.ab ? { ab: s.ab } : {}), ...(s.tags.size ? { tags: s.tags } : {}) };
    /* a Dash, read from each ball's dash rest (dashFx.ts); yours from the predictor while it draws you */
    if (!stale) dashSnap(this.snaps[this.snaps.length - 1], snap, this.predict && !this.light ? this.you : 0);
    this.snaps.push(snap);
    if (this.snaps.length > 90) this.snaps.shift();
    /* (the inputs sent and not yet heard by the room at this snapshot, in ms: the detector's view of the way up) */
    /* (when the snapshot really came, not when Add ping handed it over: game/simLink.ts realAt) */
    /* (adapt-04: the newest input the room had heard, for the input echo) */
    if (ADAPTIVE) this.pathSnap(s.tick, SIM.realAt || performance.now(), s.ack ? s.ack + (s.queued > 0 ? s.queued : 0) : -1);
    this.lastSnapTick = s.tick;
    /* (keys ahead: this snapshot is the truth to its tick; relays it covers go, keysAhead.ts) */
    this.kaStore?.snap(s.tick, SIM.realAt || performance.now());
    /* (paused: a snapshot from before the pause that came after its word, a WebTransport datagram behind the stream,
       is still the room's tick; held steps send none) */
    if (this.frozenAt && s.tick > this.heldTick) this.heldTick = s.tick;
    if (s.ack) this.seqTick = s.tick - s.ack;
    if (this.sitOn()) {
      this.sitSnapSee(snap, this.snaps[this.snaps.length - 2]);
      if (this.sitTrips.length) this.sitTripsSee();
    }
    if (this.chargeOn()) this.noteHolds(s.tick, s.balls);
    if (this.othersSmooth !== 'off') for (const b of s.balls) if (b.id !== this.you && b.keys !== undefined) this.othersKeys.note(b.id, s.tick, b.keys, b.vx, b.vy);
    this.modeC?.onSnap?.(s.tick, snap.balls, snap.tags);
    /* cannon-keep: the cannons' kept aims (an empty barrel is drawn there, pieceArt.ts; the predictor takes a ball in there) */
    const cans = this.map ? piecesOf(this.map)?.cannons : undefined;
    if (cans?.length) {
      const ka = readCannonAims(s.tags.get(SNAP_CANNON_AIM_MARK));
      setKeptAims(ka);
      this.rp?.maps.aims(ka, cans);
    }
    /* Eggball: your teammates' aims (shared/teamAim.ts), the newest snapshot's */
    if (!stale) {
      const ta = s.tags.get(SNAP_TEAM_AIM_MARK);
      if (ta || this.teamAims.size) this.teamAims = readTeamAims(ta);
    }
    /* a newer snapshot is right behind this one: keep the props that moved (they come only when they change), and
       let the newer one reset and replay the world */
    if (stale) {
      if (this.world && this.map && this.ctp.active) ctTakeBlock(this.world, snap.props, snap.tick);
      return;
    }
    /* (SNAP_PER_FRAME: the replay waits for the next frame's step, takeSnap; a newer snapshot before it makes this one
       stale, as above) */
    /* (SNAP_BACKLOG: behind, one snapshot a frame: while the frames are slow, each waits as SNAP_PER_FRAME's do) */
    if ((SNAP_PER_FRAME || (this.snapBacklog && this.slowAt > 0 && performance.now() - this.slowAt < SNAP_BACKLOG_HOLD)) && !this.light) {
      const old = this.snapDue;
      if (old && this.world && this.map && this.ctp.active) ctTakeBlock(this.world, old.props, old.tick);
      this.snapDue = snap;
      /* (each snapshot's knocks still heard: they compare one snapshot with the one before, not prediction) */
      if (this.snapBacklog && OTHERS_KNOCKS_SERVER && this.predict) this.takeKnocks(snap, this.you);
      return;
    }
    /* (an older one still waiting is stale now, as above) */
    if (this.snapDue) {
      if (this.world && this.map && this.ctp.active) ctTakeBlock(this.world, this.snapDue.props, this.snapDue.tick);
      this.snapDue = null;
    }
    const swapped = this.light && this.teleported.size ? new Set(this.teleported) : null;
    const r0 = performance.now();
    this.reconcile(snap);
    const rMs = performance.now() - r0;
    
    this.predMs += rMs;
    if (this.light) this.lightTake(snap, swapped);
    /* (Classic and Instant: other balls' knocks from the server's word, shared/knocksLive.ts) */
    else if (OTHERS_KNOCKS_SERVER && this.predict) this.takeKnocks(snap, this.you);
  }

  /* ---------- Light netcode (game/lightNet.ts) ---------- */

  /* 'auto' (Automatic, the default): Classic, or Light while autoLight is on */
  setNetcode(pick: 'auto' | 'classicgame' | 'classic' | 'off') {
    this.netPick = pick;
    this.applyNet();
  }
  /* (netauto) Auto quality's Light step on or off (pages/Play.tsx applySteps, at a calm moment) */
  setAutoLight(on: boolean) {
    if (this.autoLight === on) return;
    this.autoLight = on;
    this.applyNet();
  }
  /* the netcode in use: the pick, Automatic's resolved */
  get netNow(): 'classicgame' | 'classic' | 'off' {
    return this.netPick === 'auto' ? (this.autoLight && LIGHT_NET_ON ? 'off' : 'classicgame') : this.netPick ?? (this.lightPick ? 'off' : this.netcode);
  }
  /* `fresh`: a map just opened (setMap): nothing drawn hands over and no older update is taken */
  private applyNet(fresh = false) {
    if (this.netBusy) return;
    if (!this.netPick && !this.following && (this.rp || !this.world)) return;
    this.netBusy = true;
    const pick = this.netNow;
    const lightPick = !!this.netPick && LIGHT_NET_ON && pick === 'off';
    if (lightPick && !this.lightPick) {
      /* (tsoff-6b: Light switched on mid-map on a map with props: the TypeScript predictor from here, as when the map
         opens under Light, rpOpen) */
      /* (tsoff-6c: unless RP_LIGHT_PROPS and the set path are on; pred-out: dropped, the map follows the server) */
      if (this.rp && this.rp.kinds() & PRED_K_P && !this.rpLightPropsOk()) this.rpDrop('light netcode');
    }
    /* (RP_FOLLOW: no Rust predictor on this map: the server's updates drawn as Light draws them, whatever the pick) */
    /* (pred-out: also where Rust prediction is switched off as a whole, RUST_PREDICT: there is no other predictor) */
    const follow = !this.rp && !!this.world;
    const light = lightPick || (follow && LIGHT_NET_ON);
    if (this.netPick) {
      this.predict = pick !== 'off' && !follow;
      this.netcode = pick === 'classic' ? 'classic' : 'classicgame';
    } else if (follow) {
      if (this.followPredict === null) this.followPredict = this.predict;
      this.predict = false;
    } else if (this.followPredict !== null) this.predict = this.followPredict;
    if (!follow) this.followPredict = null;
    const drawn = !fresh && this.lastDrawn && performance.now() - this.lastDrawn.at < 500 ? this.lastDrawn.balls : null;
    if (light && !this.light) {
      /* (switching on mid-game: start from the newest update) */
      this.lightNet.clear();
      this.lightKnocks.clear();
      this.lightKnockQ = [];
      const s = fresh ? undefined : this.snaps[this.snaps.length - 1];
      if (s) this.lightTake(s, null);
    }
    /* (netauto: what was drawn hands over to the new netcode's first frame, view) */
    if (light !== this.light) {
      this.handFrom = drawn ? new Map(drawn.map((v) => [v.id, { ...v }])) : null;
      this.handFromAt = this.lastDrawn?.at ?? 0;
      this.handReady = light;
      this.handRecon = false;
    }
    this.light = light;
    this.lightPick = lightPick;
    const why = follow ? this.rpWhy || 'no predictor' : '';
    if (why !== this.following) {
      this.following = why;
      this.onFollow?.(why);
    }
    this.netBusy = false;
  }
  /* the tick drawn now: the clock's newest, as frame() eases it, no buffer */
  private lightTick(now: number) {
    return this.drawnTick(now) - this.lightLag - this.lightDelay;
  }
  /* the move keys a ball holds at server tick t: yours as sent (the input the server runs then), others' as last seen */
  private lightKeys = (id: number, t: number) => {
    if (id !== this.you) return this.balls.get(id)?.keys ?? 0;
    const seq = t - this.seqTick;
    let k = this.pending[0]?.keys ?? this.sentKeys;
    for (const p of this.pending) {
      if (p.seq > seq) break;
      k = p.keys;
    }
    return Math.max(0, k);
  };
  private lightTake(snap: Snap, swapped: ReadonlySet<number> | null) {
    const ln = this.lightNet, at = this.lightTick(performance.now());
    ln.phys = this.phys;
    ln.gravity = !!this.map?.gravity;
    ln.you = this.you;
    ln.keysAt = this.lightKeys;

    ln.take(snap.tick, snap.balls, at, swapped ?? new Set());
    this.lightDots.take(at);
    /* knocks from update to update (game/lightKnocks.ts), sounded at the tick they happened as it's drawn (lightView) */
    this.takeKnocks(snap, -1);
  }
  /* knocks in this update against the one before (game/lightKnocks.ts), but ball `except`'s (yours in Classic and
     Instant, where prediction finds them) */
  private takeKnocks(snap: Snap, except: number) {
    const kb: KnockBall[] = [];
    for (const [id, sb] of snap.balls) if (sb.flags & BF_ALIVE) kb.push({ id, x: sb.x, y: sb.y, vx: sb.vx, vy: sb.vy, r: radiusOf(this.balls.get(id)?.body), layer: sb.layer ?? 0, air: (sb.z ?? 0) > 0.05 });
    for (const k of this.lightKnocks.take(snap.tick, kb, this.lightNet.solid, performance.now(), except)) if (this.lightKnockQ.length < 64) this.lightKnockQ.push({ tick: snap.tick, k });
  }
  /* Light's knocks due by the tick drawn, to onClank as clanks() would: a ball, a plain wall, rubber or metal */
  private lightKnocksDue(at: number) {
    const q = this.lightKnockQ, m = this.map;
    while (q.length && q[0].tick <= at + 0.5) {
      const { k } = q.shift()!;
      let kind: ClankKind = k.big ? 'heavy' : 'ball';
      /* (the tile's material: rubber and bouncy boing, metal clanks; game/hitSurface.ts) */
      if (k.kind === 'wall') kind = k.big ? 'heavy-wall' : wallSound(hitMat(m, k.tx ?? -1, k.ty ?? -1));
      this.onClank?.(k.x, k.y, k.strength, kind, k.id ?? -1);
    }
  }
  /* how far past the props' last word they're drawn, as a step fraction (ctPredict.ts view) */
  private lightAlpha(at: number, from = this.ctp.tick) {
    return 1 + softAhead(at - from);
  }
  /* Balls as Light draws them: the newest update's, each rolled on to the tick drawn */
  private lightView(now: number): { balls: BallView[]; renderTick: number } {
    const at = this.lightTick(now);
    this.viewTicks = { self: at, others: at, input: this.seq - 1 + this.inAlpha + this.seqTick };
    this.flushEvents(at);
    this.lightKnocksDue(at);
    const out: BallView[] = [];
    const snap = this.snaps[this.snaps.length - 1];
    for (const [id, sb] of snap.balls) {
      if (!(sb.flags & BF_ALIVE)) continue;
      const r = this.lightNet.at(id, at);
      if (!r) continue;
      const n = this.lightNet.ticksPast(id, at) / TICK_RATE, z = sb.z ?? 0;
      out.push({
        id,
        x: r[0],
        y: r[1],
        vx: r[2],
        vy: r[3],
        flags: sb.flags,
        z: z > 0 ? Math.max(0, z + (sb.vz ?? 0) * n) : 0,
        shield: ((sb.keys ?? 0) & BK_SHIELD) !== 0,
        ...(sb.can ? { cannon: { n: sb.can, aim: sb.aim ?? 0, chg: sb.chg ?? 0, in: sb.cin ?? 0 } } : {}),
        ...(sb.layer! & 7 ? { fl: sb.layer! & 7 } : {}),
        ...(sb.oily ? { oily: sb.oily } : {}),
        ...(sb.slow ? { slow: sb.slow } : {}),
        ...(sb.slh ? { slh: 1 } : {}),
        ...(sb.hvy ? { hvy: sb.hvy } : {}),
        ...(sb.hvo ? { hvo: 1 } : {}),
        ...(sb.sr ? { sr: sb.sr } : {}),
        ...(sb.gp ? { gp: sb.gp } : {}),
        ...(this.boostP.on && (sb.xk ?? 0) & 2 && (Math.hypot(sb.vx, sb.vy) > 1 || this.mapDef?.shell) && (!z || this.mapDef?.shell || boostInAir(this.mapDef)) ? { bst: true } : {}),
        ...(z > 0 && sb.vz ? { vz: sb.vz } : {}),
        ...(id === PUCK_ID && this.balls.get(PUCK_ID) && radiusOf(this.balls.get(PUCK_ID)!.body) !== PHYS.puckRadius ? { r: radiusOf(this.balls.get(PUCK_ID)!.body) } : {}),
        ...(sb.sh && sb.a !== undefined ? { shape: sb.sh, a: sb.a + (sb.w ?? 0) * n } : {}),
        ...(sb.w ? { w: sb.w } : {}),
      });
    }
    return { balls: out, renderTick: at };
  }

  /* ---------- prediction ----------
   The Rust predictor (game/rustPredict.ts, the room's own code in room_rs.wasm) runs the same Box2D world as the
   server, with every ball in it. Each snapshot resets all balls to the server's state, then replays your
   unacknowledged inputs; everyone else keeps pressing the keys they appear to be holding. So the whole field is drawn
   at the present moment and bumps resolve exactly as they will on the server, with no overlap. Your pops on spikes and
   closed gates are predicted too, and undone if the server disagrees. The page's own world is its mirror: what the
   predictor's steps leave is written into it (lazily, b2/world.ts setLazy), and the page's guesses and drawing read it;
   it never steps itself. */

  /* The Rust predictor (shared/rustSimLive.ts RUST_PREDICT, game/rustPredict.ts): open for a map when the switch is on,
     the room's module is in, and the game is one it plays (rpGate, predict.rs unfit); else the map follows the server,
     drawn as Light draws it (RP_FOLLOW, applyNet), until the next map, or until it can open mid-map (rpLate: the module
     in, the host's new rules). `rpWhy` says why not (tests, the badge).
     Light netcode opens it too: nothing steps while Light draws, and the Rust predictor plays from the next snapshot
     once the netcode changes to Classic or Instant (Settings, or Auto quality's Light step). */
  private rp: RsPred | null = null;
  /* Builder run (game/minis/builder.ts): the predictor's pieces (null: no predictor, or a module from before them), and
     what the mode feeds it besides the events client.ts passes on */
  buildPieces(): Float64Array | null {
    return this.rp?.buildPieces() ?? null;
  }
  buildFeed(ev: object) {
    this.rp?.buildEvent(ev);
  }
  buildUnstick(ids: readonly number[]) {
    this.rp?.buildUnstick(ids);
  }
  rpWhy = '';
  /* (tests: the steps the Rust predictor took this game, live and replayed) */
  rpSteps = 0;
    private rpOpen(def: MapDef) {
    this.rpLateAsked = false;
    /* (RP_FOLLOW: setMap's applyNet settles the netcode once this has opened or not) */
    this.netBusy = true;
    this.rpDrop('');
    this.netBusy = false;
    if (!rustPredict.wanted()) return void (this.rpWhy = 'off');
    const why = this.rpGate(def);
    if (why) return void (this.rpWhy = why);
    /* (handover-01: a room with jump3d on predicts on the Jump 3D build, fetched now if not yet: until it is in, this
       map follows the server and rpLate opens on it) */
    roomRsWantSpace(this.j3Now);
    /* (an instance of it not ready on this thread, server/wasmInstance.ts: as not in yet) */
    const mod = ((m) => (m && instanceReady(m) ? m : null))(roomRsModule());
    /* (not in yet, or failed: this map follows the server, the next opens on it, RP_FOLLOW) */
    /* (pred-out: a load that failed is asked for once more at each map's open, online too: one dropped fetch must not
       leave every later map following; while that fetch runs the map is 'module not in', and rpLate opens on it) */
    /* (a 3D room whose engine build failed for good: refused, never followed on today's engine) */
    /* (rapier-room: and when the retry failed too, roomRsGaveUp: a module missing, cut short or not a module is refused
       with the line, not followed forever as 'module not in') */
    if (!mod && this.oneSpace && roomRsFailed() && (roomRsGaveUp() || !roomRsRetry())) return this.oneSpaceRefused();
    if (!mod) return void (this.rpWhy = roomRsFailed() && !roomRsRetry() ? 'module failed' : 'module not in');
    const p = RsPred.open(mod, def, this.rpBase(def), this.oneSpace);
    /* (a 3D room on a module without the engine: never played on today's engine against the server's 3D one) */
    if (p === 'onespace') return this.oneSpaceRefused();
    if (typeof p === 'string') return void (this.rpWhy = p);
    /* (handover-01: the room flies a jump in its 3D engine; the predictor must too, or it would predict today's hop) */
    if (!p.jump3d(this.j3Now)) {
      p.close();
      return void (this.rpWhy = 'jump3d');
    }
    /* (batch 6 merge: Light netcode opens it where W9g proved that, W8's games and its own; not on W9's, W9m's or W9v's
       kinds of map, which were proven without it) */
    /* (tsoff-6b: props under Light keep the TypeScript predictor whatever the switch. Proven the same but for one thing:
       after Light and back to Classic a rope bridge's resting plank is drawn a float32's last place off for some
       frames on Lab: Gravity (rs-pred-test props-light-lab-gravity at 40 s), every body, slot and ball the same) */
    /* (tsoff-6c: its cause was the set path; with RP_SET_PATH and RP_LIGHT_PROPS on they open under Light too) */
    if (this.lightPick && ((p.kinds() & PRED_K_P && !this.rpLightPropsOk()) || (!rpLightAll.wanted() && p.kinds() & (PRED_K_W9 | PRED_K_M | PRED_K_V)))) {
      p.close();
      return void (this.rpWhy = 'light netcode');
    }
    if (!p.subs(this.ttN, this.room?.tickSolver === 'full')) {
      p.close();
      return void (this.rpWhy = 'tick rate');
    }
    this.rp = p;
    /* (the page's world lazy while Rust predicts: its bodies set in their JavaScript copies only, b2/world.ts setLazy) */
    lazyWorld(this.world, true);
    this.rpHook(true);
  }
  /* (props under Light: only with the set path, shared/rustSimLive.ts RP_LIGHT_PROPS) */
  private rpLightPropsOk() {
    return rpLightProps.wanted() && rpSetPath.wanted();
  }
  /* the set path (shared/rustSimLive.ts RP_SET_PATH): a body set a second time before the next step sends the first
     state to the predictor's world first (b2/world.ts setHook) */
  private rpSets = () => {
    try {
      this.rp?.sets(this.world, this.balls);
    } catch (e) {
      this.rpDrop(`panic: ${this.rp?.panic || (e as Error).message}`);
    }
  };
  private rpHook(on: boolean) {
    const w = this.world as unknown as { setHook?: (() => void) | null } | null;
    if (w && 'setHook' in w) w.setHook = on && rpSetPath.wanted() ? this.rpSets : null;
  }
  private rpDrop(why: string) {
    const was = !!this.rp;
    this.rp?.close();
    this.rp = null;
    this.rpWhy = why;
    this.rpHook(false);
    /* (the page's world plain again: every set reaches Box2D, for what reads it while the map follows the server) */
    lazyWorld(this.world, false);
    /* (RP_FOLLOW: dropped mid-map: the server's updates from here; rpOpen's own call comes before setMap's applyNet) */
    /* (pred-out: the balls and props taken out and put back after a drop went with the TypeScript predictor, whose
       broad phase they were for: nothing steps the page's world after a drop now) */
    if (was) this.applyNet();
  }
  /* (pred-late, shared/rustSimLive.ts RP_LATE_OPEN) a map following the server for a reason that clears opens the Rust
     predictor at a snapshot (reconcile, before its reset): the module in now, the host's new rules, Classic back after
     Light dropped it. A panic or a big ball it does not play waits for the next map (a panic again would loop). The
     balls the page made go in in the order it made them, then the oil it knows; the snapshot's reset and the first
     step's records send the rest (each ball's place and power, the world's lists, the props), as at a map's open, and
     the replay plays the inputs since. applyNet takes the map off following and hands the drawn balls over (handFrom). */
  private rpLate(snap: Snap) {
    const why = this.rpWhy, def = this.mapDef;
    if (!def || !this.world || !rpLateOpen.wanted()) return;
    /* (pred-b13: on a gravity map your ball is watched from the first snapshot the map follows, so a module that comes
       while it stands opens at once) */
    const stand = !!this.map?.gravity && rpLateStand.wanted();
    if (stand) this.rpStand.see(snap.tick, snap.balls.get(this.you));
    if (why === 'module not in') {
      /* (a load that failed after this map opened, its fetch under way at the open: asked for once more in this map, as
         rpOpen asks at each map's open; once a map, so a module that keeps failing costs a request a map) */
      if (roomRsFailed()) {
        if (this.oneSpace && roomRsGaveUp()) return this.oneSpaceRefused();
        if (!this.rpLateAsked) {
          this.rpLateAsked = true;
          roomRsRetry();
        }
        return;
      }
      roomRsWantSpace(this.j3Now);
      const m = roomRsModule();
      if (!m || !instanceReady(m)) return;
    } else if (why !== 'rules changed' && !(why === 'light netcode' && !this.lightPick)) return;
    /* (pred-b13, RP_LATE_STAND: held until your ball stands, so the JumpState the room never sends is the blank one's.
       Not where the page still has its own for this snapshot's input, jumpHist: a drop a snapshot ago, the host's
       rules changing, opens at once with it as before) */
    if (stand && !this.jumpHist.has(snap.ack)) {
      if (!this.rpStand.ok(snap.tick, snap.balls.has(this.you))) return;
      this.jump = { cooldown: 0, air: false, up: false };
      this.jumpHist.clear();
    }
    this.rpOpen(def);
    const rp = this.rp;
    if (rp) for (const id of this.balls.keys()) this.rpMake(id);
    /* (a big ball it does not play drops it again: rpMake) */
    if (rp && this.rp === rp) {
      for (const [x, y, until, by, tr, t] of oilSlicks(this.world, 0)) rp.oil(x, y, until, by, tr === 1, t);
      /* (no correction in this reconcile: the predicted field is drawn from here with the hand-over alone, handFrom; a
         correction too would ease the old place out on another curve over it) */
      for (const id of this.balls.keys()) this.teleported.add(id);
      this.rpLateAt = performance.now();
      this.rpLateRp = rpLateSleep.wanted() ? rp : null;
    }
    /* (and the badge: another reason, the gate's or the predictor's, where it did not open) */
    this.applyNet();
  }
  /* (tests: when the Rust predictor last opened mid-map) */
  rpLateAt = -1;
  /* (rpLate asked once more for a module that failed in this map) */
  private rpLateAsked = false;
  /* (pred-b13: the predictor that opened mid-map, whose Mars balls at rest sleep: game/rustPredictSleep.ts) */
  private rpLateRp: RsPred | null = null;
  /* (and how many of them the last full reconcile asked to sleep: skipWhy) */
  private rpRestN = 0;
  /* (pred-b13: your ball standing, for a mid-map open on a gravity map, RP_LATE_STAND; tests read its counts) */
  readonly rpStand = new StandWatch();
  /* what the page plays that the Rust predictor doesn't yet, from the map and the rules alone (setMap runs it before the
     map's own parts are made); predict.rs unfit says the rest from the room it makes (boost, jump, items, the ball's
     shape, props, pieces, ramps, doors) */
  private rpGate(def: MapDef): string {
    const priv = !!this.room?.private;
    return rpGateWhy(def, !!this.map!.gravity, priv, rustPredictCustom.wanted(), priv ? this.room!.settings.rules : undefined);
  }
  /* the game's base as room_open takes it (server/rsRoom.ts rsBaseOf), from what the page knows */
  private rpBase(def: MapDef): Record<string, unknown> {
    const opt = (this.world as unknown as { opt: { restitutionThreshold?: number } }).opt;
    const room = this.room;
    const rules = room?.private ? room.settings.rules : undefined;
    return {
      map: def,
      players: [],
      phys: this.phys,
      timing: this.timing,
      opt,
      planckSlop: planckSlop(),
      thresh: opt.restitutionThreshold,
      init: {},
      seed: 1,
      seed0: 1,
      puKinds: powerupsFor(rules, !!this.map?.gravity, def.powerups),
      timeLimitMin: room?.settings.timeLimitMin ?? 10,
      capLimit: room?.settings.capLimit ?? 3,
      mercy: room?.settings.mercy ?? 0,
      fillTo: 0,
      physFix: PHYS_FIX,
      settings: room?.settings ?? {},
      isPrivate: !!room?.private,
      tick: 0,
      features: this.map!.features,
      t0: Date.now(),
      defaultEmotes: [],
      humanOnly: true,
      /* (the merge gate's pairs proven since batch 6: shared/rustSimLive.ts RP_PAIRS) */
      predPairs: rpPairsNow(),
      /* (and the kinds switched on past the predictor's own lists: RP_KINDS) */
      predKinds: rpKindsNow(),
    };
  }
  /* (rpStep's keys and bits, made once) */
  private rpKeys = 0;
  /* (the tick rpStep plays, for the mode's answers: game/rustPredictModes.ts) */
  private rpT = 0;
  private rpKeysOf = (id: number) => (id === this.you ? this.rpKeys : this.balls.get(id)?.keys ?? 0);
  private rpBitsOf = (id: number) => {
    const b = this.balls.get(id);
    if (!b) return 0;
    const carry = id === this.you ? this.iCarry : (b.flags & (BF_RED_FLAG | BF_BLUE_FLAG | BF_NEUTRAL_FLAG)) !== 0 || this.crispGrab.has(id);
    return (carry ? PRED_CARRY : 0) | (b.flags & BF_GRIP ? PRED_GRIP : 0) | (pieceStateOf(b.body).carrier ? PRED_CARRIER : 0) | (this.teamOf(id) << PRED_TEAM_SHIFT) | rpModeBits(this.modeC, this.rp, id, b.body, this.rpT, id === this.you, id === this.you ? this.abAim.get(this.rpT - this.seqTick) ?? 0 : 0) | rpEggBits(this.state.egg, this.rpEgg, this.rp, id, this.rpT);
  };
  /* (the egg state stepAll's balls move by this step, eggMove: game/rustPredictEgg.ts) */
  private rpEgg: EggState | undefined;
  /* stepAll's physics, on the Rust predictor (every ball's input, the world's step, the countdown's hold and the air, as
     the room runs them): each ball's place and speed going into the step noted, then one step of the predictor's world,
     every body set to it */
  private rpStep(seq: number, keys: number, egg: EggState | undefined) {
    this.rpEgg = egg;
    for (const [id, b] of this.balls) {
      if (!b.body.isActive() || isBigBall(id)) continue;
      const p = b.body.getPosition(), v = b.body.getLinearVelocity();
      b.px = p.x;
      b.py = p.y;
      b.pvx = v.x;
      b.pvy = v.y;
    }
    this.rpKeys = keys;
    if (this.ttN > 1) {
      const last = this.pending.find((p) => p.seq === seq - 1)?.sub ?? null;
      this.rpKeys = headKeys(last, keys);
      this.rp!.subKeys(this.you, this.ttSubOf(seq, keys));
    }
    this.rpSteps++;
    /* (a gravity map: your JumpState and the first replayed step's footing, game/rustPredictGrav.ts) */
    this.rpT = seq + this.seqTick;
    /* (a panic in the module traps: the call throws after the panic hook kept its message; the map follows the server
       from the next step, as for a panic it reports, rather than the throw leaving the frame loop) */
    try {
      this.rp!.grav.own(this.you, this.jump, this.replayFirst ? this.groundHist.get(seq - 1) : undefined);
      this.rp!.step(this.world, seq + this.seqTick, PRED_PHASE[this.state.phase] ?? PRED_PHASE.playing, this.balls, this.rpKeysOf, this.rpBitsOf, this.phys);
      this.rp!.grav.take(this.balls, this.world, this.you, this.jump);
    } catch (e) {
      return this.rpDrop(`panic: ${this.rp?.panic || (e as Error).message}`);
    }
    if (this.rp!.panic) this.rpDrop(`panic: ${this.rp!.panic}`);
  }
  /* the balls touching a ball after the last step, as its contact list's userData, newest touch first: the Rust
     predictor's (the page's world doesn't step); none without it */
  private touchUds(id: number, _body: Body, out: unknown[]): unknown[] {
    if (this.rp) {
      try {
        return this.rp.touching(id, out as { kind: 'ball'; id: number }[]);
      } catch (e) {
        /* (a panic in the module: the map follows the server from here, as in rpStep) */
        this.rpDrop(`panic: ${this.rp?.panic || (e as Error).message}`);
      }
    }
    out.length = 0;
    return out;
  }
  private tuA: unknown[] = [];
  private tuB: unknown[] = [];
  private tuC: unknown[] = [];
  private tuD: unknown[] = [];

  private ensureBall(id: number) {
    let b = this.balls.get(id);
    if (!b) {
      /* (a mini-game's own puck: Hockey's lighter one, shared/minis/groupD.ts) */
      /* (a page world, game/pageWorld.ts: its own makers, the same bodies) */
      const w = this.world as unknown as RecWorld;
      const body = (isBigBall(id) ? createPagePuck(w, 0, 0, id === PUCK_ID ? puckOpts(this.mapDef) : undefined) : createPageBall(w, id, 0, 0, !!this.map!.gravity, this.phys)) as unknown as Body;
      /* (a mars ball's body knows its id, so its touches sound as a heavy ball's: clanks()) */
      if (isMarsId(id)) body.setUserData({ kind: 'puck', id });
      body.setActive(false);
      b = { body, prev: { x: 0, y: 0, z: 0 }, cur: { x: 0, y: 0, z: 0 }, err: { x: 0, y: 0 }, errV: { x: 0, y: 0 }, keys: 0, flags: 0, alive: false, air: { z: 0, vz: 0 }, shield: false, px: 0, py: 0, pvx: 0, pvy: 0 };
      bindAir(body, b.air);
      this.balls.set(id, b);
      this.rpMake(id);
      this.hist.delete(id);
    }
    return b;
  }
  /* (the Rust predictor makes it the same way: a mars ball, a mode's big ball it plays (game/rustPredictEgg.ts); any
     other big ball drops it) */
  private rpMake(id: number) {
    if (!this.rp) return;
    if (isMarsId(id)) this.rp.mars(id);
    else if (id === PUCK_ID && rpBigOk(this.mapDef)) this.rp.big(id, puckOpts(this.mapDef));
    else if (isBigBall(id)) this.rpDrop('big ball');
    else this.rp.ball(id, this.teamOf(id));
  }

  /* Guess which keys a player is holding from how their velocity changed between two snapshots. */
  private inferKeys(prev: BallSnap | undefined, now: BallSnap, ticks: number) {
    if (!prev || ticks <= 0 || ticks > 12) return 0;
    const gravity = !!this.map?.gravity;
    const f = Math.pow(1 / (1 + DT * (gravity ? this.phys.gravityDamping : this.phys.damping)), ticks);
    const rx = now.vx - prev.vx * f, ry = now.vy - prev.vy * f;
    const thr = this.phys.accel * DT * ticks * 0.35;
    let k = 0;
    if (rx > thr) k |= KEY_RIGHT;
    else if (rx < -thr) k |= KEY_LEFT;
    if (!gravity) {
      if (ry > thr) k |= KEY_DOWN;
      else if (ry < -thr) k |= KEY_UP;
    }
    return k;
  }

  /* Replay skip (game/replaySkip.ts): why this snapshot needs the full rewind and replay whatever its balls say, or ''.
     Anything prediction has in flight that the replay re-decides (a guessed pop, grab, cap, kick, portal trip), a new
     game state (mines, sitters, tethers, tilt, rules go into the world here), blocks the replay applies (abilities,
     tags), the egg and the mini modes' own reconcile, and the drawn moment going back. */
  private skipWhy(snap: Snap): string {
    if (!this.predict || this.light) return 'netcode';
    /* (REPLAY_SKIP_ONLINE off: games in this tab only, where the room is deterministic and a tick away) */
    if (!this.inTab && !REPLAY_SKIP_ONLINE) return 'online';
    if (this.simSeq < snap.ack) return 'ahead';
    if (this.simSeq > this.simWant && this.simWant >= snap.ack) return 'back';
    if (snap.ab || snap.tags?.size) return 'blocks';
    /* (the features too: a portal or pad that came back to life since the last full reconcile would be taken by the
       replay of the inputs already stepped past it; measured, the feel audit's portal chain) */
    if (this.skipSeen[0] !== this.state || this.skipSeen[1] !== this.players || this.skipSeen[2] !== this.room || this.skipSeen[3] !== this.featsVer) return 'state';
    if (this.state.egg || this.modeC?.reconcile || this.predictedCarry !== undefined) return 'mode';
    if (this.predPop || this.spikeHold || this.predGrab || this.predCap || this.predOthers.size || this.tagHold.size || this.revive.size || this.myKicks.length || this.teleported.size || this.portalJumped.size || this.myThrow || this.myCatch || this.meets.size) return 'guess';
    if (this.frozenAt) return 'paused';
    /* (pred-b13: while a Mars ball sleeps in a predictor opened mid-map every snapshot takes the full path, which asks
       the predictor again for each one. A predictor open from the map's start takes it on such a map too from about
       30 ms of ping: its own resting Mars ball is 4e-4 tiles off the snapshot's after each replay) */
    if (this.rpRestN && this.rp && this.rp === this.rpLateRp) return 'rest';
    return '';
  }
  /* a skipped snapshot's bookkeeping: what the full path does that doesn't touch the world */
  replayFar = false;
  private farMoved = new Map<number, number[]>();
  /* each far ball moved by its difference at the snapshot (place, speed, spin), drawn where it was (the change eases in
     like a correction) */
  private transport(far: Map<number, number[]>, ack: number) {
    /* (the difference at the snapshot carried to now: its speed part has moved the ball on and been damped since) */
    const [dp, dv] = farCarry(Math.max(0, this.simSeq - ack));
    for (const [id, d] of far) {
      const b = this.balls.get(id);
      if (!b || !b.body.isActive()) continue;
      const p = b.body.getPosition(), v = b.body.getLinearVelocity();
      const sx = d[0] + d[2] * dp, sy = d[1] + d[3] * dp;
      b.body.setTransform(Vec2(p.x + sx, p.y + sy), b.body.getAngle());
      b.body.setLinearVelocity(Vec2(v.x + d[2] * dv, v.y + d[3] * dv));
      if (d[4]) b.body.setAngularVelocity(b.body.getAngularVelocity() + d[4]);
      b.cur.x += sx;
      b.cur.y += sy;
      b.prev.x += sx;
      b.prev.y += sy;
      b.px += sx;
      b.py += sy;
      b.err.x -= sx;
      b.err.y -= sy;
      /* (the drawn speed carries on too, then bends to the new one, as reconcile's correction loop does) */
      let ex = -d[2] * dv, ey = -d[3] * dv;
      const e = Math.hypot(ex, ey);
      if (e > BLEND_SPEED) { ex *= BLEND_SPEED / e; ey *= BLEND_SPEED / e; }
      b.errV.x += ex / 1000;
      b.errV.y += ey / 1000;
      if (Math.hypot(b.err.x, b.err.y) > (this.fastBall(id, b, ack) ? BLEND_MAX * 2 : BLEND_MAX)) {
        b.err = { x: 0, y: 0 };
        b.errV = { x: 0, y: 0 };
      }
    }
  }
  private skipped(snap: Snap) {
    this.pending = this.pending.filter((p) => p.seq > snap.ack);
    this.lastAck = snap.ack;
    /* (portal-route: Turn counts as of this snapshot, your trips it covers done with: portalRoute.ts TurnCounts) */
    this.turns.seen(snap.tick, snap.ack);
    for (const k of this.jumpHist.keys()) if (k < snap.ack) this.jumpHist.delete(k);
    for (const k of this.groundHist.keys()) if (k < snap.ack) this.groundHist.delete(k);
    for (const k of this.chgHist.keys()) if (k < snap.ack) this.chgHist.delete(k);
    for (const [f, seq] of this.portalUsedAt) if (seq < snap.ack - 40) this.portalUsedAt.delete(f);
    /* others' keys as the server has them (the base their guesses hold from, guessOthers) */
    for (const [id, sb] of snap.balls) {
      const b = this.balls.get(id);
      if (b && id !== this.you && sb.keys !== undefined) b.keys = (sb.keys & 31) | ((sb.xk ?? 0) << 7);
    }
    /* the props' last word, as a stale snapshot's (ctResetToHeard reads it at the next full reconcile) */
    if (this.ctp.active && this.world) {
      ctTakeBlock(this.world, snap.props, snap.tick);
      /* (at prediction's own tick, as the full path's reconciled() is called) */
      this.ctp.noCorrection(Math.max(snap.tick, this.simSeq + this.seqTick));
    }
    /* the drawn path as a full reconcile leaves it for a ball it didn't move: the segment into this tick runs back from
       the ball along its own speed, with the offset that keeps the drawn spot where it is (reconcile's correction loop).
       Skipped and full snapshots then leave the same path; mixing the two kinked an accelerating ball (a boost) at the
       next full reconcile (the feel audit). */
    const fromHist = this.smoothNow && this.drawDisp > 0;
    if (this.predict) for (const [id, b] of this.balls) {
      if (!b.alive || !b.body.isActive()) continue;
      const pos = b.body.getPosition(), v = b.body.getLinearVelocity();
      /* (shared/timelineLive.ts: a ball drawn from its history is drawn where it was; its offset stays as it is) */
      const keep = fromHist && this.smoothed(id) && this.histAt(id, this.drawDisp - 1);
      /* (shared/segmentLive.ts: your ball's segment starts where its last step ran from, as the full path's does) */
      const pre = this.segmentReal && id === this.you && (b.px - pos.x) ** 2 + (b.py - pos.y) ** 2 <= segReach(v.x, v.y, b.pvx, b.pvy) ** 2;
      const nx = pre ? b.px : pos.x - v.x * DT, ny = pre ? b.py : pos.y - v.y * DT, a = this.alpha;
      if (!keep) {
        b.err.x += b.prev.x + (pos.x - b.prev.x) * a - (nx + (pos.x - nx) * a);
        b.err.y += b.prev.y + (pos.y - b.prev.y) * a - (ny + (pos.y - ny) * a);
      }
      if (Math.hypot(b.err.x, b.err.y) > (this.fastBall(id, b, snap.tick) ? BLEND_MAX * 2 : BLEND_MAX)) {
        b.err = { x: 0, y: 0 };
        b.errV = { x: 0, y: 0 };
      }
      b.prev = { x: nx, y: ny, z: b.prev.z };
    }
    /* (a correction of nothing, so the Network panel's average counts this snapshot too) */
    this.corrN++;
    this.corrAvg += (0 - this.corrAvg) / Math.min(this.corrN, 120);
    if (this.corrList.length < 20000) this.corrList.push(0);
    
  }

  private ttTaken() {
    if (!this.predict || !this.rp || this.light || this.snapDue) return;
    const last = this.snaps[this.snaps.length - 1];
    if (last && this.ttSnaps?.forReplay(last.tick)) this.snapDue = last;
  }
  private ttSubAt: { sub: SubSnap; step: number } | null = null;
  ttSubSets = 0;

  private reconcile(snap: Snap) {
    if (!this.world || !this.map) return;
    this.ttSubAt = this.ttSnaps?.forReplay(snap.tick) ?? null;
    /* the snapshot is what prediction had at its tick and nothing is in flight: nothing to rewind or replay
       (game/replaySkip.ts, shared/clientPerfLive.ts REPLAY_SKIP) */
    if (REPLAY_SKIP) {
      /* (the keys a replay would step the other balls with, for a tick past the snapshot: guessOthers's) */
      const keysFor = (id: number, seq: number, near: boolean) => {
        const sb = snap.balls.get(id);
        const base = sb && sb.keys !== undefined ? (sb.keys & 31) | ((sb.xk ?? 0) << 7) : this.balls.get(id)?.keys ?? 0;
        /* (keys ahead: a relay for this tick or before it, after the snapshot, is what the step uses: guessOthers) */
        const ahead = this.kaStore && !isBigBall(id) ? this.kaStore.at(id, seq + this.seqTick) : undefined;
        if (ahead !== undefined) return ahead;
        if (this.othersSmooth === 'off' || near || isBigBall(id)) return base;
        return this.othersKeys.keysAt(id, base, seq + this.seqTick - this.lastSnapTick, this.lastSnapTick, this.guessTune);
      };
      /* (shared/skipReachLive.ts: a fresh guess for a ball that can't touch yours before the drawn moment doesn't call
         for the replay; the most a ball can gain in the window is a boost tile's speed) */
      const reach = this.skipReach ? { gain: Math.max(this.phys.speedTileMax, this.phys.maxSpeed * 2), radius: PHYS.ballRadius, margin: SKIP_REACH.margin } : null;
      /* (shared/replayFarLive.ts: far balls whose motion alone differs are moved, not replayed) */
      const far = this.replayFar && reach ? this.farMoved : null;
      const why = (this.ttSubAt ? 'tick rate' : '') || this.skipWhy(snap) || this.skip.check(snap, this.balls, this.world, this.simSeq, this.you, keysFor, NEAR_YOU, reach, far);
      if (!why) {
        if (far?.size) this.transport(far, snap.ack);
        return this.skipped(snap);
      }
      this.skip.full(snap, why);
      this.skipSeen = [this.state, this.players, this.room, this.featsVer];
    }
    /* (pred-late: the Rust predictor mid-map, from this snapshot) */
    if (this.following) this.rpLate(snap);
    /* Ball shape (shared/shapes.ts): the game's, as on the server, before the balls are fitted below */
    setBallShape(this.world, this.shapeNow);
    this.pending = this.pending.filter((p) => p.seq > snap.ack);
    this.lastAck = snap.ack;
    /* (portal-route: the replay below runs from each Turn count as of this snapshot's tick and finds your trips again:
       portalRoute.ts TurnCounts) */
    this.turns.rewind(snap.tick);
    /* (the game over and the field held still, shared/endHold.ts: the room runs no input, so nothing to replay, and the
       lead prediction was ahead by isn't a correction) */
    const still = this.endStill;
    /* (the replay's portal trips, below) */
    this.portalJumped.clear();
    for (const [id, l] of this.portalLocks) if (l.guess) this.portalLocks.delete(id);
    for (const [f, seq] of this.portalUsedAt) if (seq < snap.ack - 40) this.portalUsedAt.delete(f);
    /* (portalSnap: the replay finds each trip afresh, at whatever tick its touch comes this time, as bombs and boosts;
       pinning the guess's tick missed it when the touch came a tick later, drawing the trip, then undoing it, then
       making it again. The room's locks, portalLocks, keep it from going straight back.) */
    if (this.portalSnap) for (const [f, seq] of this.portalUsedAt) if (seq > snap.ack) this.portalUsedAt.delete(f);
    /* Rolling Bombs, bombs and boosts we set off are found again by the replay below, at whatever tick the touch comes
       on this time (a late input or a bump moves it by a tick or two); one the server already used is off in its
       state (its 'feat' event comes just before this snapshot). Pinning the first guess's tick instead missed the
       touch when it moved later: the ball flew on past the bomb and snapped back a round trip later. */
    this.blastUsedAt.clear();
    this.bombUsedAt.clear();
    this.boostUsedAt.clear();
    const prevSnap = this.snaps[this.snaps.length - 2];
    /* a ball the server just sent through a portal (a jump its speed can't make): that portal and its pair are spent for
       the replay, so it isn't sent straight back before the portal's rest reaches us; and any such jump is drawn at once */
    if (this.portalSnap && prevSnap && this.map) for (const [id, sb] of snap.balls) {
      const sa = prevSnap.balls.get(id);
      if (!sa) continue;
      const jump = Math.hypot(sb.x - sa.x, sb.y - sa.y) - Math.max(Math.hypot(sb.vx, sb.vy), Math.hypot(sa.vx, sa.vy)) * Math.max(1, snap.tick - prevSnap.tick) * DT;
      if (jump < 0.8) continue;
      /* (any jump the server made, a portal, a blink, a swap: drawn where it is at once, no blend across) */
      this.teleported.add(id);
      const r2 = (this.phys.portalRadius + PHYS.ballRadius + 0.6) ** 2;
      if (PORTAL_CHAIN.on) {
        /* (portalChainLive.ts: only the portal it came out of, the one it landed on, and its pair are spent and locked;
           a portal beside the exit takes it at once, as on the server) */
        const out = portalLockAt(this.map.features, undefined, sb.x, sb.y, floorOf(sb.layer ?? 0));
        const f = out >= 0 ? this.map.features[out] : undefined;
        if (f) {
          this.portalUsedAt.set(f.i, snap.ack);
          if (f.pair !== undefined) this.portalUsedAt.set(f.pair, snap.ack);
          this.portalLocks.set(id, { f: f.i, ready: 0 });
        }
      } else for (const f of this.map.features) if (f.type === 'portal' && (f.cx - sb.x) ** 2 + (f.cy - sb.y) ** 2 < r2) {
        this.portalUsedAt.set(f.i, snap.ack);
        if (f.pair !== undefined) this.portalUsedAt.set(f.pair, snap.ack);
        /* (and the ball can't go back in where it came out, as on the server: portalLocks) */
        this.portalLocks.set(id, { f: f.i, ready: snap.ack + 30 });
      }
    }
    const now = performance.now();
    /* (GC_PREDICT: the three maps kept and emptied, each ball's before entry kept and set again) */
    const before = GC_PREDICT ? this.gcBefore : new Map<number, { x: number; y: number; z: number; vx: number; vy: number; alive: boolean }>();
    const released = GC_PREDICT ? this.gcReleased : new Map<number, { x: number; y: number }>();
    const angBefore = GC_PREDICT ? this.gcAngBefore : new Map<number, number>();
    if (GC_PREDICT) {
      before.clear();
      released.clear();
      angBefore.clear();
    }
    for (const [id, b] of this.balls) {
      const v = b.body.getLinearVelocity();
      if (GC_PREDICT) {
        let e = this.gcBeforeOf.get(id);
        if (!e) this.gcBeforeOf.set(id, (e = { x: 0, y: 0, z: 0, vx: 0, vy: 0, alive: false }));
        e.x = b.cur.x;
        e.y = b.cur.y;
        e.z = b.cur.z;
        e.vx = v.x;
        e.vy = v.y;
        e.alive = b.alive && b.body.isActive();
        before.set(id, e);
      } else before.set(id, { ...b.cur, vx: v.x, vy: v.y, alive: b.alive && b.body.isActive() });
      /* (a ball shape's angle as drawn now, so a correction to it eases in too) */
      if (b.a1 !== undefined) angBefore.set(id, lerpAngle(b.a0 ?? b.a1, b.a1, this.alpha) + (b.aErr ?? 0));
    }

    for (const [id, b] of this.balls) {
      if (!snap.balls.has(id)) {
        this.world.destroyBody(b.body);
        this.rp?.remove(id);
        this.balls.delete(id);
      }
    }
    let restN = 0;
    for (const [id, sb] of snap.balls) {
      if (id === EGG_ID) continue;
      const b = this.ensureBall(id);
      b.flags = sb.flags;
      if (!(sb.flags & BF_BLAST) || sb.flags & BF_FREEZE || actionOf(sb.flags) === ACT_BOMB) this.shockHeld.delete(id);
      else if (actionOf(sb.flags) === ACT_SHOCK) this.shockHeld.add(id);
      if (sb.slh) this.slowHeld.add(id);
      else this.slowHeld.delete(id);
      b.alive = (sb.flags & BF_ALIVE) !== 0;
      b.shield = ((sb.keys ?? 0) & BK_SHIELD) !== 0;
      if (id === this.you) {
        this.myFlags = sb.flags;
        if (!b.alive || sb.flags & (BF_RED_FLAG | BF_BLUE_FLAG | BF_NEUTRAL_FLAG)) this.predGrab = null;
        else if (this.predGrab && now - this.predGrab.at > Math.max(this.ping, 30) + 220) this.predGrab = null;
        /* (another ball has it by the server's word: yours gives way now, oneHolder) */
        else if (this.predGrab && this.flagTaken(this.predGrab.flag, this.you, snap) && !this.handStands(this.predGrab, snap)) this.predGrab = null;
        if (this.predCap && (!b.alive || !(sb.flags & (BF_RED_FLAG | BF_BLUE_FLAG | BF_NEUTRAL_FLAG)))) this.predCap = null;
        const sh = this.spikeHold;
        if (sh && !b.alive) {
          /* (the server's pop: drawn where the ball was held, the last place drawn) */
          this.holdStats.popped++;
          this.spikeHold = null;
        } else if (sh && (snap.ack >= sh.seq + SPIKE_HOLD_TICKS || now - sh.at > Math.max(this.ping, 30) + SPIKE_HOLD_LATE)) {
          /* not popped after all (a shove, a shield, a rule): let go, gliding from where it was held */
          this.holdStats.released++;
          if (this.holdStats.releasedMs.length < 5000) this.holdStats.releasedMs.push(now - sh.at);
          this.spikeHold = null;
          released.set(id, sh);
        }
        if (!b.alive) {
          if (this.predPop?.tag) this.tagStats.selfConfirmed++;
          this.predPop = null;
        } else if (this.predPop && (now - this.predPop.at > Math.max(this.ping, 30) + 220 || (this.predPop.tag && this.predPop.seq !== undefined && snap.ack >= this.predPop.seq + 2))) {
          /* server says no (it's past that tick and you're still in): come back, gliding from where you vanished */
          if (this.predPop.tag) {
            this.tagStats.selfUndone++;
            this.tagUndoneAt.set(id, now);
            this.onPredictedPopUndone?.(id);
          }
          const p = b.body.getPosition();
          this.revive.set(id, { x: this.predPop.x ?? p.x, y: this.predPop.y ?? p.y });
          this.predPop = null;
        }
        this.myAlive = b.alive;
      } else {
        /* the keys they really held at this tick; they keep holding them until we hear otherwise */
        b.keys = (sb.keys !== undefined ? sb.keys & 31 : (prevSnap ? this.inferKeys(prevSnap.balls.get(id), sb, snap.tick - prevSnap.tick) : 0)) | ((sb.xk ?? 0) << 7);
      }
      const pred = this.predOthers.get(id);
      if (pred && !b.alive) {
        if (pred.oo) this.crispStats.popOk++;
        this.tagStats.confirmed++;
        if (this.tagStats.confirmMs.length < 20000) this.tagStats.confirmMs.push(now - pred.at);
        const e = [...this.tagStats.log].reverse().find((x) => x.id === id && !x.res);
        if (e) e.res = 1;
        this.predOthers.delete(id);
      } else if (pred && (now - pred.at > Math.max(this.ping, 30) + 220 || snap.ack >= pred.seq + 2)) {
        /* the server is past the tag's tick (with a tick to spare for a late input) and they're still in: a wrong guess */
        if (pred.oo) this.crispUndo(id, 'pop');
        this.tagStats.undone++;
        const e = [...this.tagStats.log].reverse().find((x) => x.id === id && !x.res);
        if (e) e.res = -1;
        this.predOthers.delete(id);
        this.tagUndoneAt.set(id, now);
        this.onPredictedPopUndone?.(id);
        this.revive.set(id, { x: pred.x, y: pred.y });
      }
      if (this.crispOn && id !== this.you) this.crispSettle(id, b, snap.ack, now);
      /* (another ball's guessed grab, the server's holder being someone else: put back now, oneHolder) */
      const cg = id !== this.you ? this.crispGrab.get(id) : undefined;
      if (cg && !(b.flags & (BF_RED_FLAG | BF_BLUE_FLAG | BF_NEUTRAL_FLAG)) && this.flagTaken(cg.flag, id, snap) && !this.handStands(cg, snap)) this.crispUndo(id, 'grab');
      const hold = this.tagHold.get(id);
      if (hold && !b.alive) {
        this.tagStats.heldPopped++;
        this.tagHold.delete(id);
      } else if (hold && (now - hold.at > Math.max(this.ping, 30) + 220 || snap.ack >= hold.seq + 2)) {
        /* no tag after all: let go, gliding from where it was held */
        this.tagStats.heldReleased++;
        this.tagHold.delete(id);
        this.tagUndoneAt.set(id, now);
        released.set(id, hold);
      }
      /* a ball we guessed was tagged stays in the replay until that tick (it was still there on the server, and you
         bounced off it there), then the replay hides it again */
      const until = id === this.you ? this.predPop?.seq : this.predOthers.get(id)?.seq;
      const show = b.alive && (until === undefined || until > snap.ack);
      b.body.setActive(show);
      if (show) {
        /* (a ball shape's angle, shared/shapes.ts; a ball's is always 0) */
        b.body.setTransform(Vec2(sb.x, sb.y), sb.a ?? 0);
        b.body.setLinearVelocity(Vec2(sb.vx, sb.vy));
        b.body.setAngularVelocity(sb.w ?? 0);
      }
      /* (pred-b13: a Mars ball the snapshots show at rest sleeps in a predictor opened mid-map, RP_LATE_SLEEP) */
      if (this.rp && this.rp === this.rpLateRp && isMarsId(id)) {
        const rest = show && ballAtRest(sb, prevSnap?.balls.get(id), prevSnap ? snap.tick - prevSnap.tick : 0);
        this.rp.sleep(id, rest);
        if (rest) restN++;
      }
      /* (a mode's own ball, Dungeon's foes, is fitted by the mode instead) */
      const jetWas = pieceStateOf(b.body).jet ?? 0;
      const fitted = !isBigBall(id) && !!this.modeC?.syncBody?.(id, b.body);
      if (!isBigBall(id) && !fitted) syncPower(b.body, sb, this.teamOf(id), this.phys); /* (powers hook) */
      /* (tsoff-6d: the Rust predictor's ball made the size and weight the mode made this one, game/rustPredict.ts fit) */
      else if (fitted) this.rp?.fit(id, b.body);
      /* (another ball's Jet Burst: its charges went down since the last snapshot, FAST_CLOSE) */
      if (id !== this.you && (pieceStateOf(b.body).jet ?? 0) < jetWas) b.fastUntil = snap.tick + FAST_CLOSE.jetTicks;
      b.gpAir = gpRead(sb.gp ?? 0).airLeft;
      if (!isBigBall(id)) {
        const up = (sb.z ?? 0) > 0;
        if (up) {
          if (!flying(b.air)) setFlying(b.body, true);
          b.air.z = sb.z!;
          b.air.vz = sb.vz ?? 0;
        } else if (flying(b.air)) land(b.body, b.air);
        /* (j3aj: the server's word on the flight's air jump, for the predictor's next correction) */
        this.rp?.maps.tell(id, sb.aj);
      }
    }
    this.rpRestN = restN;
    const jh = this.jumpHist.get(snap.ack);
    if (jh) this.jump = { ...jh };
    else this.jump.cooldown = 0;
    this.rp?.grav.rewind(snap.tick);
    /* your charge at the snapshot's input, as prediction had it; spent by a kick of yours since it began (the server's
       word for one prediction missed) */
    this.kickChg = this.chgHist.get(snap.ack) ?? 0;
    if (this.kickChg > 0 && this.myKicks.some((t) => t <= snap.tick && t >= snap.tick - this.kickChg)) this.kickChg = CHARGE_SPENT;
    for (const k of this.chgHist.keys()) if (k < snap.ack) this.chgHist.delete(k);
    for (const k of this.jumpHist.keys()) if (k < snap.ack) this.jumpHist.delete(k);
    for (const k of this.groundHist.keys()) if (k < snap.ack) this.groundHist.delete(k);
    /* abilities (shared/abilities.ts): the game's, every ball's state at this snapshot (others keep holding their ability
       keys), and the arrows */
    this.abilitiesAt(snap);
    /* an arena with a ceiling (shared/shell.ts): every ball's surface, height and climb, the big ball's too */
    if (shellOfWorld(this.world)) {
      const sh = readShellBlock(snap.tags?.get(SNAP_SHELL_MARK));
      for (const [id, a] of sh) {
        const b = this.balls.get(id);
        if (!b) continue;
        const up = a.z > 0;
        b.air.z = up ? a.z : 0;
        b.air.vz = up ? a.vz : 0;
        b.air.sf = up ? a.sf : 0;
        /* (the big ball keeps its own drag: shared/boostball.ts) */
        if (id === PUCK_ID) b.body.setLinearDamping(up ? BB.airDamping : BB.damping);
        else {
          /* (in the arena this only sets the drag: the floor's, the air's, then a wall's) */
          setFlying(b.body, up);
          shellDamping(b.body, b.air);
        }
      }
    }
    /* Boost (shared/boost.ts): every ball's meter and the pads as the server had them (game/boostPredict.ts) */
    this.boostP.sync(this.mapDef, this.room?.private ? this.room.settings.rules : undefined, !!this.map.gravity);
    this.boostP.atSnap(snap.tags, this.balls, this.state.boostPads);
    /* item pads (shared/items.ts): every ball's item and the pads as the server had them (game/itemPredict.ts) */
    this.itemP.sync(this.mapDef, this.room?.private ? this.room.settings.rules : undefined);
    this.itemP.serverOnly = this.serverEvents;
    this.itemP.you = this.you;
    this.itemP.atSnap(snap.tags, this.balls, this.state.itemPads);
    this.replayFirst = true;
    this.capTouched = false;
    setMines(this.world, this.state.mines, snap.tick); /* (powers hook) Mines, for prediction */
    /* Sitter blocks: the server's, before the replay drops your own again (shared/sitter.ts) */
    setSitters(this.world!, this.map!, this.state.sitters);
    this.sitLeft = 0;
    for (let i = 0; i + 1 < (this.state.sitC?.length ?? 0); i += 2) if (this.state.sitC![i] === this.you) this.sitLeft = this.state.sitC![i + 1];
    /* tethers: the same pairs roped as on the server (shared/tether.ts), so the rope pulls your ball the same way */
    setTethers(this.world, this.state.tethers);
    /* mini games (shared/ballRules.ts): the same balls pass through each other as on the server */
    setBallPass(this.world, this.collideNow);
    /* Jump and air tags (shared/air.ts): the game's, as on the server */
    setAirRules(this.world, this.hopNow, this.airTagsNow, hopLift(this.room?.private ? this.room.settings.rules : undefined));
    /* Grapples' hooks and team slings on their way (shared/teamMech.ts): the same as the server's at this snapshot */
    setHooks(this.world, this.state.hooks);
    setSlings(this.world, this.state.slings);
    /* Tilt switches and the Tilt item (shared/tiltSwitch.ts): the floor's tilt as the server has it */
    setTiltSwitch(this.world, cleanTiltNow(this.state.tiltSw));
    /* contraptions: every prop as the server had it at this snapshot, before the replay (shared/contraptions.ts) */
    if (this.ctp.active) {
      ctTakeBlock(this.world, snap.props, snap.tick);
      ctResetToHeard(this.world, snap.tick);
    }
    this.modeC?.reconcile?.(snap.tick);
    /* (shared/timelineLive.ts: where your ball was drawn from its history before this snapshot rewrites it; the
       difference goes into its correction offset below, so the drawn ball stays put and the change blends in) */
    const histBefore = this.drawnHist();
    /* (kicks past the snapshot are replayed below) */
    if (this.myKicks.length) this.myKicks = this.myKicks.filter((t) => t <= snap.tick);
    let ahead = 0;
    if (this.handFrom && this.predict) this.handRecon = true;
    if (this.predict && !still) {
      this.recordAll(snap.ack, this.teleported);
      if (this.simSeq < snap.ack) this.simSeq = snap.ack;
      else if (this.simSeq > this.simWant && this.simWant >= snap.ack) this.simSeq = this.simWant;
      this.mineSpent = false;
      for (const p of this.pending) {
        /* (the Rust predictor dropped in this replay, a panic: nothing steps from here, the map follows the server) */
        if (p.seq > this.simSeq || !this.rp) break;
        this.stepJumped.clear();
        if (this.ttSubAt && ahead === this.ttSubAt.step) {
          for (const b of subSets(this.ttSubAt.sub, this.you)) if (this.rp.subSet(b.id, b.k, b.x, b.y, b.vx, b.vy)) this.ttSubSets++;
        }
        this.stepAll(p.seq, p.keys, true);
        this.recordAll(p.seq, this.stepJumped);
        if (REPLAY_SKIP) this.skip.record(p.seq, this.balls, this.world, p.seq + this.seqTick, this.othersSmooth !== 'off' ? this.lastGuess : null);
        ahead++;
      }
    }
    /* a cap we showed that the server is past without making, and the replay from its state doesn't touch your flag
       either: take it back */
    if (this.predCap && ((!this.capTouched && snap.ack >= this.predCap.seq + 2) || now - this.predCap.at > 1500)) {
      if (this.state.flags.every((f) => f.carrier !== this.you)) this.state = { ...this.state, flags: this.predCap.flags };
      this.predCap = null;
    }
    const egg = this.state.egg;
    /* a throw in its first second: the predictor works out whether it has left its thrower's reach yet */
    /* (Frisbee: a disc stays a throw until it lands, and a loose one is only the other team's to pick up. The room says
       it landed with the side it now belongs to (egg.ts egg_drop_side; 0 while it flies): from then on it is no throw,
       so the catch guess asks whose side it is (eggPredict.ts checkCatch) and never hands it to the thrower's team) */
    const thrown = egg && egg.thrower && !egg.holder && !(egg.disc && egg.side) && snap.tick - egg.thrownAt < (egg.disc ? DISC.flightTicks : TICK_RATE) ? { id: egg.thrower, since: snap.tick - egg.thrownAt } : undefined;
    this.eggPred.side = egg?.side ?? 0;
    this.eggPred.selfPass = this.room?.sp ?? 0;
    this.eggPred.teamOf = (id) => this.teamOf(id);
    this.eggPred.sync(snap.balls.get(EGG_ID), ahead, this.balls, this.ping, thrown, snap.tick);
    if (this.ctp.active) {
      /* (Light: drawn rolled on past the last word, lightAlpha) */
      if (this.light) {
        const at = this.lightTick(now);
        this.ctp.reconciled(snap.tick, this.lightAlpha(at, snap.tick), this.lightAlpha(at));
      } else this.ctp.reconciled(this.predict ? Math.max(snap.tick, this.simSeq + this.seqTick) : snap.tick, this.alpha);
    }

    /* (GC_PREDICT: the balls and their ids as two lists, for the "another ball close by" test inside the loop below,
       which walked the map's entries (a new pair each) for every ball: the same balls, none added or removed in it) */
    const gIds = this.gcIds, gBs = this.gcBalls;
    if (GC_PREDICT) {
      gIds.length = gBs.length = 0;
      for (const [id, b] of this.balls) {
        gIds.push(id);
        gBs.push(b);
      }
    }
    for (const [id, b] of this.balls) {
      const pos = b.body.getPosition();
      const after = { x: pos.x, y: pos.y, z: b.air.z };
      /* a ball shape (shared/shapes.ts): the drawn angle's two ends round this tick, and the correction to ease away */
      if (shapeOfBody(b.body) && b.body.isActive()) {
        const a1 = b.body.getAngle(), a0 = a1 - b.body.getAngularVelocity() * DT, was = angBefore.get(id);
        b.a0 = a0;
        b.a1 = a1;
        const e = was === undefined || !this.predict ? 0 : lerpAngle(0, was - lerpAngle(a0, a1, this.alpha), 1);
        b.aErr = Math.abs(e) < 1.2 ? e : 0;
      } else b.a0 = b.a1 = b.aErr = undefined;
      const was = before.get(id);
      if (was?.alive && b.body.isActive() && this.predict && !still && !this.teleported.has(id) && !this.portalJumped.has(id) && !this.acrossPortal(was.x, was.y, after.x, after.y)) {
        const dx = was.x - after.x, dy = was.y - after.y;
        let close = false;
        if (GC_PREDICT) for (let j = 0; j < gIds.length; j++) {
          const oid = gIds[j], o = gBs[j];
          if (oid === id || isBigBall(oid) || !o.body.isActive()) continue;
          const q = o.body.getPosition();
          if ((q.x - after.x) ** 2 + (q.y - after.y) ** 2 < 1.5 * 1.5) close = true;
        }
        else for (const [oid, o] of this.balls) {
          if (oid === id || isBigBall(oid) || !o.body.isActive()) continue;
          const q = o.body.getPosition();
          if ((q.x - after.x) ** 2 + (q.y - after.y) ** 2 < 1.5 * 1.5) close = true;
        }
        if (close && !isBigBall(id)) {
          const list = id === this.you ? this.contactCorr.self : this.contactCorr.others;
          if (list.length < 20000) list.push(Math.hypot(dx, dy));
        }
        if (id === this.you) {
          /* (in an arena with a ceiling a correction in height counts too) */
          const c = Math.hypot(dx, dy, this.mapDef?.shell ? was.z - after.z : 0);
          if ((this.predOthers.size || now - this.lastTagAt < 600) && this.tagStats.selfCorr.length < 20000) this.tagStats.selfCorr.push(c);
          this.corrN++;
          
          this.corrAvg += (c - this.corrAvg) / Math.min(this.corrN, 120);
          this.corrMax = Math.max(this.corrMax, c);
          if (this.corrList.length < 20000) this.corrList.push(c);
        } else {
          const c = Math.hypot(dx, dy);
          this.othersKeys.miss(id, c);
          this.othersAvg += (c - this.othersAvg) / 200;
          if (this.othersP95.length < 5000) this.othersP95.push(c);
        }
        /* The drawn ball stays exactly where it was drawn: the new path's segment into this tick runs back from its
           position along its own speed, and the offset is taken at the drawn point within that segment. (Shifting
           the old segment by the tick's correction instead kept the old speed for the rest of the tick while the
           speed blend below already ran from the new one: a kink every correction, up to a tile/s at 150 ms.) */
        const v = b.body.getLinearVelocity();
        /* (shared/segmentLive.ts: the replay's last step ran from where the ball was then, the segment's real start.
           Running it back along the speed after the step put a push that landed at the step's end, a bomb or a boost,
           a whole tick early on the segment, so a right guess still drew the ball 13 px ahead for a frame and a
           correction easing out after: the feel audit's "early bomb snap", 60 a minute in bomb play) */
        /* (your ball only: another ball's guessed path gained nothing measurable from it and once drew a kink in the
           feel audit's boost scene. The start is where the replay's last step ran from, or, when no step was replayed,
           where the snapshot before this one had the ball; and only a step the ball rolled through: a portal trip or a
           blink in it, however short, is drawn as a jump as before) */
        let sx = NaN, sy = NaN;
        /* (and the speed it ran from: a step that bounced off a wall ran a long way at the speed before it, so the
           speed after it alone is too short a reach, SEGMENT_BOUNCE) */
        let svx = 0, svy = 0;
        if (this.segmentReal && id === this.you) {
          if (ahead > 0) { sx = b.px; sy = b.py; svx = b.pvx; svy = b.pvy; }
          else for (let i = this.snaps.length - 1; i >= 0 && i >= this.snaps.length - 3; i--) if (this.snaps[i].tick === snap.tick - 1) { const pb = this.snaps[i].balls.get(id); if (pb) { sx = pb.x; sy = pb.y; svx = pb.vx; svy = pb.vy; } break; }
        }
        const pre = Number.isFinite(sx) && (sx - after.x) ** 2 + (sy - after.y) ** 2 <= segReach(v.x, v.y, svx, svy) ** 2;
        const nx = pre ? sx : after.x - v.x * DT, ny = pre ? sy : after.y - v.y * DT, a = this.alpha;
        const hb = histBefore.get(id), ha = hb ? this.histAt(id, this.drawDisp - 1) : null;
        if (hb && ha) {
          /* (a ball drawn from its history: the offset keeps it where it was drawn, the rewritten history blends in;
             not across a jump, which is drawn as one) */
          this.histShift(id, hb, ha);
        } else {
          b.err.x += b.prev.x + (was.x - b.prev.x) * a - (nx + (after.x - nx) * a);
          b.err.y += b.prev.y + (was.y - b.prev.y) * a - (ny + (after.y - ny) * a);
        }
        /* the drawn speed carries on too, then bends to the new path (a big change, like a hit, shows at once) */
        let dvx = was.vx - v.x, dvy = was.vy - v.y;
        const dv = Math.hypot(dvx, dvy);
        if (dv > BLEND_SPEED) dvx *= BLEND_SPEED / dv, dvy *= BLEND_SPEED / dv;
        b.errV.x += dvx / 1000;
        b.errV.y += dvy / 1000;
        /* (shared/serverEventsLive.ts: a blast the server's word brings, a speed change no key makes, glides up to
           twice as far for BLAST_GLIDE ms rather than jumping: at 150 ms a ball blown out of a second bomb lands 4 to 5
           tiles off, and the next snapshots still carry that while it eases out) */
        if (this.serverEvents && dv > BLAST_DV) b.blastAt = now;
        /* (FAST_CLOSE: another ball's Ground Pound or Jet Burst is such a change too: a correction up to twice as far
           glides in, quickly, rather than popping it there; at 150 ms in Instant a pound shows 4 to 5 tiles late) */
        const glide = now - (b.blastAt ?? -1e9) < BLAST_GLIDE || this.fastBall(id, b, snap.tick);
        if (Math.hypot(b.err.x, b.err.y) > (glide ? BLEND_MAX * 2 : BLEND_MAX)) {
          b.err = { x: 0, y: 0 };
          b.errV = { x: 0, y: 0 };
        }
        b.prev = { x: nx, y: ny, z: b.prev.z };
      } else {
        b.err = { x: 0, y: 0 };
        b.errV = { x: 0, y: 0 };
        /* back from a wrong pop guess: drawn from where it vanished, gliding to where it really is */
        const from = this.revive.get(id);
        if (from && b.body.isActive() && Math.hypot(from.x - after.x, from.y - after.y) < BLEND_MAX) b.err = { x: from.x - after.x, y: from.y - after.y };
        b.prev = after;
        /* (a jump, a portal trip or a blink: its tick's path runs back along its speed, so it carries on at full speed) */
        if (this.portalSnap && b.body.isActive() && (this.teleported.has(id) || this.portalJumped.has(id))) {
          const v = b.body.getLinearVelocity();
          b.prev = { x: after.x - v.x * DT, y: after.y - v.y * DT, z: after.z };
        }
      }
      b.cur = after;
    }
    this.revive.clear();
    this.teleported.clear();
    this.portalJumped.clear();
    for (const [id, h] of released) {
      const b = this.balls.get(id);
      if (!b?.body.isActive() || Math.hypot(h.x - b.cur.x, h.y - b.cur.y) > BLEND_MAX) continue;
      b.prev = { ...b.cur };
      /* (drawn from its history: the offset is from where that draws it) */
      const base = (this.smoothNow && this.drawDisp > 0 && this.smoothed(id) && this.histAt(id, this.drawDisp - 1)) || b.cur;
      b.err = { x: h.x - base.x, y: h.y - base.y };
      b.errV = { x: 0, y: 0 };
    }
    if (this.correction === 'classicgame') {
      const n = Math.max(1, Math.ceil(1000 / this.frameMs / 10));
      for (const b of this.balls.values()) {
        b.errV = { x: 0, y: 0 };
        b.fix = b.err.x || b.err.y ? { x: b.err.x / n, y: b.err.y / n, n } : undefined;
      }
    }
  }

  /* Arrow aim: Keys (shared/arrowAim.ts keyAimTick): one input tick's keys as they go out, and keyAimCode (the aim to
     send, or 0). Off with Mouse aim, in games without Arrows, and with Thrusters (they take the move keys). */
  private keyAimFor(keys: number): number {
    const c = this.world ? abCfgOf(this.world) : null;
    const ak = this.keyAimOn && c?.slot.arrows && !c.kinds.includes('thrusters') ? c.slot.arrows : 0;
    const me = this.balls.get(this.you)?.body;
    const v = me ? me.getLinearVelocity() : { x: 0, y: 0 };
    const was = this.keyAimCode ? this.kAim.a : null;
    /* (jumping while you aim: Up and Down keep their job on a gravity map; on a Jump map whose Jump key is the Arrows
       key, Up hops) */
    const r = keyAimTick(this.kAim, keys, ak, v.x, v.y, undefined, !ARROW_JUMP_LIVE ? {} : this.map?.gravity ? { pass: KEY_UP | KEY_DOWN } : { upHop: this.hopNow && (this.jumpShare & ak) !== 0 });
    this.kAimPrev = was ?? this.kAim.a;
    this.keyAimCode = r.aim;
    return r.keys;
  }
  /* Abilities (shared/abilities.ts): does this game aim anything (Grapple, Arrows), so the aim goes out with the keys */
  private get abAimOn() {
    const c = this.world ? abCfgOf(this.world) : null;
    return !!c && !!(c.slot.grapple || c.slot.arrows);
  }
  /* the game's abilities as the room plays them, every ball's state at this snapshot, the arrows as the server had them */
  private abilitiesAt(snap: Snap) {
    if (!this.world) return;
    const priv = !!this.room?.private, rules = priv ? this.room!.settings.rules : undefined, m = miniOf(this.mapDef);
    const cfg = abilityCfg(rules, this.mapDef, priv, priv && ffaOn(rules), m ? m.teams : true);
    setAbilities(this.world, cfg ? { ...cfg, phys: this.phys } : null);
    for (const k of this.abAim.keys()) if (k < snap.ack) this.abAim.delete(k);
    if (!cfg && !snap.ab) return;
    const by = readAbBlock(snap.ab);
    const bodies: [number, Body][] = [];
    for (const [id, b] of this.balls) {
      if (isBigBall(id) || id === EGG_ID) continue;
      bodies.push([id, b.body]);
      /* others keep holding the ability keys they held then, as they keep their move keys */
      if (id !== this.you) b.keys = (b.keys & ~KEY_ABS) | (by.get(id)?.k ?? 0);
    }
    applyAbBlock(this.world, by, bodies);
    setArrows(this.world, this.state.arrows, snap.tick);
    /* Arrows (shared/arrowAim.ts): each ball's damage, and others' aims while they draw */
    this.arrowAims.clear();
    for (const [id, r] of readArrowBlock(snap.tags?.get(SNAP_ARROW_MARK))) {
      const s = this.balls.get(id)?.body ? pieceStateOf(this.balls.get(id)!.body).ab : undefined;
      if (s && r.dmg) s.dmg = r.dmg;
      if (r.aim && id !== this.you) this.arrowAims.set(id, r.aim);
    }
  }

  /* Abilities (shared/abilities.ts): this game's (null: none), and what the renderer draws: every ball's state as
     prediction has it, the arrows, and the tick they're drawn at */
  abilities() {
    return this.world ? abCfgOf(this.world) : null;
  }
  abView(): AbilityView | undefined {
    const cfg = this.abilities();
    if (!cfg || !this.world) return undefined;
    const balls = new Map<number, AbState>();
    for (const [id, b] of this.balls) {
      const s = b.body.isActive() ? pieceStateOf(b.body).ab : undefined;
      if (s) balls.set(id, s);
    }
    return { cfg, balls, arrows: arrowsOf(this.world), tick: this.predict ? this.viewTicks.self : this.viewTicks.others, you: this.you, aim: this.keyAimCode ? (ARROW_SPIN_LIVE ? aimCodeOf(aimLerp(this.kAimPrev, this.kAim.a, this.inAlpha)) : this.keyAimCode) : this.aimNow, aims: this.arrowAims, keyAim: this.keyAimCode > 0, stunned: (this.myFlags & (BF_STUN | BF_FROZEN)) !== 0 };
  }

  /* The new modes: every ball as prediction has it this tick (position, in play, size, in the air) */
  simBalls(): { id: number; x: number; y: number; vx: number; vy: number; alive: boolean; r: number; air: boolean }[] {
    const out: { id: number; x: number; y: number; vx: number; vy: number; alive: boolean; r: number; air: boolean }[] = [];
    for (const [id, b] of this.balls) {
      if (isBigBall(id)) continue;
      const q = b.body.getPosition(), v = b.body.getLinearVelocity();
      out.push({ id, x: q.x, y: q.y, vx: v.x, vy: v.y, alive: b.body.isActive(), r: radiusOf(b.body), air: flying(b.air) });
    }
    return out;
  }

  /* The new modes: your ball pops now, as the server will (a Light trail). Undone like any predicted pop if the server
     doesn't agree within a round trip. */
  popMe(seq: number, replay: boolean) {
    /* (shared/serverEventsLive.ts: the server's word pops it; your drawn ball held at the touch meanwhile, SPIKE_HOLD_ON) */
    if (this.serverEvents) {
      const m = this.balls.get(this.you);
      if (m?.body.isActive() && !this.invincible) { const q = m.body.getPosition(); this.holdAt(q.x, q.y, seq, 'mode', replay); }
      return false;
    }
    const me = this.balls.get(this.you);
    if (!me || !me.body.isActive() || this.predPop || this.invincible) return false;
    const q = me.body.getPosition();
    me.cur = { x: q.x, y: q.y, z: 0 };
    this.predPop = { at: performance.now(), seq };
    me.body.setActive(false);
    if (!replay) {
      this.lastPredictedPopFx = performance.now();
      this.fxSeen.set(`pop:${this.you}`, performance.now());
      this.onPredictedPop?.(q.x, q.y, this.teamOf(this.you), true);
    }
    return true;
  }

  eggThrew(): InputNum {
    this.myThrow = { seq: this.seq + 1, at: performance.now() };
    return this.ttWire(asTick(this.seq + 1));
  }

  /* The egg state your ball moves by on input `seq`: the server's, plus your own throw until the server's state has it
     (dropped if the server never makes it). */
  private eggMove(seq: number) {
    let e = this.state.egg;
    const t = this.myThrow;
    if (e?.disc && this.myCatch) {
      if (e.holder === this.you || (e.holder && e.holder !== this.you) || performance.now() - this.myCatch.at > Math.max(this.ping, 40) + 250) this.myCatch = null;
      else if (seq > this.myCatch.seq && !t) e = { ...e, holder: this.you };
    }
    if (!e || !t) return e;
    const tick = t.seq + this.seqTick;
    if ((e.thrower === this.you && e.thrownAt >= tick - 4) || performance.now() - t.at > Math.max(this.ping, 40) + 400) {
      this.myThrow = null;
      return e;
    }
    if (seq < t.seq) return e;
    return { ...e, holder: e.holder === this.you ? 0 : e.holder, thrower: this.you, thrownAt: tick };
  }

  /* the egg state your ball moves by now (with your throw before the server's state has it) and the server tick your
     ball is at, for drawing */
  /* (powers hook) your Oil charges left, as prediction has them (for the powerup bar) */
  get myOil() {
    const b = this.balls.get(this.you);
    return b ? pieceStateOf(b.body).oil : 0;
  }

  /* (powers hook) the Blink preview: where a Blink pressed now with these keys would land your ball (physics.ts
     blinkSpot, the rule the blink itself uses, from where prediction has your ball), while you hold Blink with a
     charge left; null otherwise */
  blinkPreview(keys: number): [number, number] | null {
    const b = this.balls.get(this.you);
    if (!b || !b.alive || !b.body.isActive() || !(b.flags & BF_BLINK) || !(pieceStateOf(b.body).blink > 0) || inCannon(b.body) || isFrozen(b.body) || flying(b.air)) return null;
    return blinkSpot(b.body, keys);
  }

  /* (powers hook) What Space fires for your ball this tick (BallPower.act), the way the room works it out each tick
     (constants.ts spaceOrder, room.ts spaceTurn and powerTick): the snapshot's action code is the first in line, and
     the other Space powerup held (a ball holds one move and one bomb at most) is second. The first gives way when
     it's used up (a bomb set off, a Mine dropped, the last charge of a Dash, Blink, Oil, Sitter or Grapple spent), and
     Brakes go to the back when you let go of Space after braking. A Swap gives way with the server's word (it's a
     server teleport anyway). */
  private spaceStep(me: { body: Body; flags: number }, keys: number) {
    const pw = pieceStateOf(me.body), f = me.flags;
    const bombish = (a: number) => a === ACT_BOMB || a === ACT_SHOCK || a === ACT_MINE || a === ACT_SLOW;
    const used = (a: number) =>
      a === ACT_DASH ? pw.dash <= 0
        : a === ACT_BLINK ? pw.blink <= 0
          : a === ACT_OIL ? pw.oil <= 0
            : a === ACT_SITTER ? this.sitLeft <= 0
              : a === ACT_JET ? !((pw.jet ?? 0) > 0)
              : a === ACT_HEAVY ? !((pw.hvy ?? 0) > 0)
              : a === ACT_GRAPPLE ? !((pw.grapple ?? 0) > 0) && !pw.hook
                : a === ACT_MINE ? !(f & BF_MINE) || this.mineSpent
                  : a === ACT_BOMB || a === ACT_SHOCK ? !(f & BF_BLAST)
                    : a === ACT_SLOW ? !this.slowHeld.has(this.you)
                      : false;
    let a = pw.act;
    if (a === ACT_NONE) return;
    const other = bombish(a)
      ? f & BF_DASH ? ACT_DASH : f & BF_BLINK ? ACT_BLINK : f & BF_BRAKE ? ACT_BRAKE : f & BF_OIL ? ACT_OIL : f & BF_SWAP ? ACT_SWAP : (pw.grapple ?? 0) > 0 || pw.hook ? ACT_GRAPPLE : this.sitLeft > 0 ? ACT_SITTER : (pw.jet ?? 0) > 0 ? ACT_JET : (pw.hvy ?? 0) > 0 ? ACT_HEAVY : ACT_NONE
      : f & BF_MINE ? ACT_MINE : f & BF_BLAST ? (f & BF_FREEZE || !this.shockHeld.has(this.you) ? ACT_BOMB : ACT_SHOCK) : this.slowHeld.has(this.you) ? ACT_SLOW : ACT_NONE;
    const next = other !== ACT_NONE && !used(other) ? other : ACT_NONE;
    if (used(a)) a = next;
    else if (a === ACT_BRAKE && pw.action && !(keys & KEY_ACTION) && next !== ACT_NONE) a = next;
    pw.act = a;
  }

  /* (powers hook) Space's order for your ball now, as action codes (the first is what Space fires), for the bar */
  get mySpace(): number[] {
    const b = this.balls.get(this.you);
    if (!b || !b.alive) return [];
    const pw = pieceStateOf(b.body);
    const f = b.flags;
    const all = [f & BF_DASH ? ACT_DASH : 0, f & BF_BLINK ? ACT_BLINK : 0, f & BF_BRAKE ? ACT_BRAKE : 0, f & BF_OIL ? ACT_OIL : 0, f & BF_SWAP ? ACT_SWAP : 0, (pw.grapple ?? 0) > 0 || pw.hook ? ACT_GRAPPLE : 0, this.sitLeft > 0 ? ACT_SITTER : 0, (pw.hvy ?? 0) > 0 ? ACT_HEAVY : 0, f & BF_MINE ? ACT_MINE : 0, f & BF_BLAST ? (this.shockHeld.has(this.you) && !(f & BF_FREEZE) ? ACT_SHOCK : ACT_BOMB) : 0, this.slowHeld.has(this.you) ? ACT_SLOW : 0].filter((a) => a && a !== pw.act);
    return pw.act ? [pw.act, ...all] : all;
  }

  /* a predicted ball's gravity powerups for drawing (powers.ts gpWire): yours with Triple Jump's jumps as prediction
     has them, another ball's as the last snapshot said */
  private gpView(id: number, b: LocalBall): { gp?: number } {
    const s = pieceStateOf(b.body);
    if (!s.gp && !s.pounding && !s.jet) return {};
    return { gp: gpWire(s.gp ?? 0, s.jet ?? 0, s.pounding ?? 0, id === this.you ? (this.jump.tri ?? 0) + ((s.gp ?? 0) & 1 && this.jump.air && this.room?.settings.gravityStyle !== 'new' && this.map?.def.gravityStyle !== 'nimble' && !this.boxyNow ? 1 : 0) : b.gpAir ?? 0) };
  }
  /* (GC_VIEW) gpView's number, for a ball whose state has a gravity powerup on */
  private gpWireOf(id: number, b: LocalBall, s: ReturnType<typeof pieceStateOf>): number {
    return gpWire(s.gp ?? 0, s.jet ?? 0, s.pounding ?? 0, id === this.you ? (this.jump.tri ?? 0) + ((s.gp ?? 0) & 1 && this.jump.air && this.room?.settings.gravityStyle !== 'new' && this.map?.def.gravityStyle !== 'nimble' && !this.boxyNow ? 1 : 0) : b.gpAir ?? 0);
  }

  /* a predicted ball's body and height (a mode's own ball: Boostball's big ball), or undefined */
  ballOf(id: number): { body: Body; air: Air } | undefined {
    const b = this.balls.get(id);
    return b ? { body: b.body, air: b.air } : undefined;
  }
  /* the world prediction runs (a mode installs its contact rules on it) */
  get simWorld() {
    return this.world;
  }
  /* Boost (shared/boost.ts): your meter as prediction has it (units, 0 to BOOST.full), and whether you're boosting;
     null when the game has no Boost or you have no ball. Boost that never runs out (MapDef.boostInf) shows full, always.
     (Light runs no physics here: whether you boost is the drawn ball's flame, from the room's keys.) */
  get myBoost(): { m: number; on: boolean } | null {
    const b = this.balls.get(this.you);
    if (!this.boostP.on || !b || !b.body.isActive()) return null;
    const s = boostOf(b.body);
    const on = this.light ? !!this.lastDrawn?.balls.find((v) => v.id === this.you)?.bst : s.on;
    return { m: boostInfOn(this.mapDef) ? BOOST.full : s.m, on };
  }
  /* Gravity maps: is ball `id` touching a surface (a floor, a ceiling, a wall it rolls along, the inside of a loop, a free
     rail it rides), as the predicted world has it after its last step: the contacts jumping reads (physics.ts
     isGrounded, wallSideOf; read, never changed). null: not a gravity map, or nothing known (Light netcode never steps
     the world, nor does anything without the Rust predictor; a ball not in it, or in a cannon). For the rolling sound
     (game/rollContact.ts bodyTouching, on the predictor's contacts: rustPredictGrav.ts touching). */
  touchingNow(id: number): boolean | null {
    const map = this.map;
    if (!map?.gravity || this.light || !this.rp) return null;
    const body = this.balls.get(id)?.body;
    if (!body || !body.isActive()) return null;
    return this.rp.grav.touching(id, body, map);
  }
  /* The jump marker (powerArt.ts JumpMark; Settings > Screen > Jump marker): the jumps you have left now as prediction
     has them (physics.ts jumpsLeft on the same JumpState applyInput steps: two on the floor, one after a jump or once
     you've rolled off a ledge past its grace, none when both are spent; Triple Jump's on top), and the most you can
     have (jumpsMost). -1: nothing to show (not a gravity map, no ball, or Light, which runs no physics here). */
  get myJumps(): number {
    const b = this.jumpBall();
    return b ? jumpsLeft(this.jump, this.room?.settings.gravityStyle !== 'new', this.map!.def.gravityStyle === 'nimble' || this.boxyNow, this.map!.def.jumps) : -1;
  }
  get myJumpsMost(): number {
    const b = this.jumpBall();
    return b ? jumpsMost(this.room?.settings.gravityStyle !== 'new', this.map!.def.gravityStyle === 'nimble' || this.boxyNow, pieceStateOf(b.body).gp ?? 0, this.map!.def.jumps) : -1;
  }
  private jumpBall() {
    if (!this.map?.gravity || !this.predict || this.light) return null;
    const b = this.balls.get(this.you);
    return b && b.alive && b.body.isActive() && !inCannon(b.body) ? b : null;
  }
  /* The dash hint (powerArt.ts drawDashHint; Settings > Screen > Dash direction): the way a dash pressed now goes, as
     the room will send it (physics.ts dashAim on the keys going out, sentKeys), in radians, while Space would fire a
     ready Dash (the action applyInput takes: ACT_DASH first, a charge, no rest, not stunned or frozen) and a move key is
     held; NaN otherwise (no keys: the dash goes the way you roll, and nothing is shown). */
  get myDashAim(): number {
    if (!this.predict || this.light) return NaN;
    const b = this.balls.get(this.you);
    if (!b || !b.alive || !b.body.isActive()) return NaN;
    const pw = pieceStateOf(b.body);
    if (pw.act !== ACT_DASH || pw.dash <= 0 || pw.dashCd !== 0 || pw.stun > 0 || pw.frozen > 0 || pw.can) return NaN;
    const k = Math.max(0, this.sentKeys) & (KEY_UP | KEY_DOWN | KEY_LEFT | KEY_RIGHT);
    if (!k) return NaN;
    const u = dashAim(b.body, k);
    return u ? Math.atan2(u[1], u[0]) : NaN;
  }
  /* the pads to draw now: up, or refilling (render.ts) */
  boostPadView(tick: number) {
    if (!this.boostP.on) return undefined;
    return this.boostP.pads.map((p, i) => {
      const back = this.boostP.back[i] ?? 0, len = p.big ? BOOST.bigBack : BOOST.smallBack;
      return { x: p.x, y: p.y, big: p.big, up: back <= tick, fill: back <= tick ? 1 : 1 - (back - tick) / len };
    });
  }
  /* item pads (shared/items.ts): your item as prediction has it (null: none), for the HUD */
  get myItem() {
    return this.itemP.mine(this.balls.get(this.you));
  }
  /* who holds which item, for the badges over balls: the last snapshot's, your own as prediction has it */
  itemHeldView() {
    if (!this.itemP.on) return undefined;
    const m = new Map(this.itemP.held);
    const mine = this.myItem;
    if (mine) m.set(this.you, { k: mine.k, n: mine.n });
    else m.delete(this.you);
    return m;
  }
  /* the item pads to draw now: up, or coming back (render.ts) */
  itemPadView(tick: number) {
    return this.itemP.view(tick);
  }
  /* your Heavy's ticks of heavy left and whether you're heavy now, as prediction has them (for the powerup bar) */
  get myHeavy() {
    const b = this.balls.get(this.you), s = b ? pieceStateOf(b.body) : undefined;
    return { left: Math.max(0, s?.hvy ?? 0), on: !!s?.hvOn };
  }
  /* your Jet Bursts left, as prediction has them (for the powerup bar) */
  get myJets() {
    const b = this.balls.get(this.you);
    return b ? Math.max(0, Math.min(3, pieceStateOf(b.body).jet ?? 0)) : 0;
  }

  /* Spike switches (shared/spikeBlocks.ts): your ball pressing one swaps blue and green on your screen on that tick, by
     the room's own rule (server/trapRules.ts: a fresh touch, the switch rested SW_REST), so the spikes going in show
     going in as you press and the ones coming out get their whole flicker; before, nothing changed until the server's
     'feat' came back, a round trip and more later. The server's event replaces the guess (a tick or two apart at
     most). Only when sure: no other ball near a switch (it may have swapped them first, unheard of yet); a guess the
     server never confirms goes SW_UNSURE ticks after its tick, so a wrong one shows only briefly. Fresh ticks only: a
     replay keeps the guess as made (one made in a replay could follow a correction onto a switch the ball has left). */
  private swWas = -1;
  private predictSwitch(me: LocalBall | undefined, seq: number, replay: boolean) {
    const tx = this.map ? trapsOf(this.map) : null, spk = tx?.spk;
    if (!tx || !spk?.pressable) return;
    /* (ticks past a guess's tick with no word from the server: it didn't happen; tiles from a switch another ball is near) */
    const SW_UNSURE = 8, SW_NEAR = 3;
    const g = this.trapPred.get(spk.feat);
    if (g && this.lastSnapTick - g.u > SW_UNSURE) this.trapPred.delete(spk.feat);
    if (replay) return;
    if (!me || !me.body.isActive() || !me.alive || inCannon(me.body)) {
      this.swWas = -1;
      return;
    }
    const q = me.body.getPosition(), r = radiusOf(me.body), l = floorOfBody(me.body), air = flying(me.air);
    let on = -1;
    for (const S of spk.switches) if (S.l === l && switchTouch(S, tx.gravity, q.x, q.y, r, air, q.y - me.py, me.pvx, me.pvy)) { on = S.n; break; }
    const was = this.swWas;
    this.swWas = on;
    if (on < 0 || on === was) return;
    const T = seq + this.seqTick, cur = this.trapSt(spk.feat);
    if (cur?.u && T - cur.u < SW_REST) return;
    for (const [id, b] of this.balls) {
      if (id === this.you || isBigBall(id) || !b.body.isActive()) continue;
      const p = b.body.getPosition();
      if (spk.switches.some((S) => S.kind !== 'timer' && (p.x - S.x - 0.5) ** 2 + (p.y - S.y - 0.5) ** 2 < SW_NEAR * SW_NEAR)) return;
    }
    this.trapPred.set(spk.feat, { s: swappedBy(cur?.s ?? 0, on), u: T, at: performance.now() });
  }

  /* Rally's charged kick is on here (the room's puck; not Hockey's) */
  private chargeOn() {
    return this.mapDef?.mode === 'rally' && this.balls.has(PUCK_ID);
  }
  /* others' charges from their snapshots' keys (the room counts them the same way, room.ts chargeStep): a hold counts from
     its first snapshot; spent (-1) while it couldn't kick (a Space powerup, flying, the countdown) until Space is let go */
  private noteHolds(tick: number, balls: readonly BallSnap[]) {
    for (const b of balls) {
      if (b.id === this.you || isBigBall(b.id)) continue;
      if (!((b.keys ?? 0) & KEY_ACTION)) this.holdFrom.delete(b.id);
      else if (actionOf(b.flags) !== ACT_NONE || (b.z ?? 0) > 0 || this.state.phase === 'countdown') this.holdFrom.set(b.id, -1);
      else if (!this.holdFrom.has(b.id)) this.holdFrom.set(b.id, tick);
    }
  }
  /* each ball's charge to draw (0 to 1; render.ts drawKickCharge): yours as prediction has it, others' from their keys;
     only once a charged kick would fire, and not spent */
  chargeView(): Map<number, number> | undefined {
    if (!this.chargeOn()) return undefined;
    const out = new Map<number, number>();
    if (this.kickChg >= CHARGE.min) out.set(this.you, chargeFrac(this.kickChg));
    for (const [id, from] of this.holdFrom) {
      if (from < 0) continue;
      const chg = this.lastSnapTick - from;
      if (chg >= CHARGE.min && chg <= CHARGE.lose && !((this.kickedAt.get(id) ?? -1) >= from)) out.set(id, chargeFrac(chg));
    }
    return out.size ? out : undefined;
  }

  /* your kick of the big ball this tick (shared/kick.ts), as the room does it: the rest since your last, then in reach.
     `chg`: a charged kick's ticks (Rally), 0 a tap */
  private predictKick(me: Body, seq: number, replay: boolean, chg = 0) {
    const tick = seq + this.seqTick;
    const ball = this.balls.get(PUCK_ID);
    if (!ball?.body.isActive() || this.modeC?.hold?.(this.you, tick)) return;
    if (this.myKicks.length && tick - this.myKicks[this.myKicks.length - 1] < KICK.cd) return;
    /* (a goal going in: the server puts the ball back, so no guess here; its word decides) */
    const bp = ball.body.getPosition();
    /* (the ball's own radius: Rally (small ball)'s, shared/kick.ts rallyBallOf, made by puckOpts) */
    if (this.map && bigInGoal(this.map, bp.x, bp.y, radiusOf(ball.body))) return;
    const hit = kickApply(me, ball.body, radiusOf(me), radiusOf(ball.body), chg);
    if (!hit) return;
    /* (Rally: a kick spends the charge until Space is let go) */
    if (this.chargeOn()) this.kickChg = CHARGE_SPENT;
    this.myKicks.push(tick);
    if (this.myKicks.length > 8) this.myKicks.shift();
    if (!replay) {
      this.kicksShown.push(tick);
      if (this.kicksShown.length > 8) this.kicksShown.shift();
      this.onEvent?.({ k: 'kick', id: this.you, ...hit }, false);
    }
  }
  /* Space would kick now (a horn kept on Space honks otherwise): a kick game, no Space powerup, rested, the big ball in reach */
  kickReady(): boolean {
    if (!kickOn(this.mapDef)) return false;
    const me = this.balls.get(this.you), ball = this.balls.get(PUCK_ID);
    if (!me?.body.isActive() || !me.alive || !ball?.body.isActive() || pieceStateOf(me.body).act !== ACT_NONE || flying(me.air)) return false;
    if (this.myKicks.length && this.simSeq + this.seqTick - this.myKicks[this.myKicks.length - 1] < KICK.cd) return false;
    return kickInReach(me.body, ball.body, radiusOf(me.body), radiusOf(ball.body));
  }

  /* your Sitter blocks left to drop, as prediction counts them (for the powerup bar) */
  get mySitters() {
    return Math.max(0, Math.min(9, this.sitLeft));
  }

  /* Sitter blocks as prediction has them (your own drop at once), for drawing */
  get sitterView() {
    return sittersOf(this.world);
  }

  eggNow() {
    return { egg: this.eggMove(this.simSeq), tick: this.simSeq + this.seqTick };
  }

  /* One tick for the whole local world: your input, everyone else's guessed keys, physics, then your tile rules. */
  /* (the physics are the Rust predictor's, rpStep: with none, nothing steps; predict is off then, applyNet) */
  private stepAll(seq: number, keys: number, replay = false) {
    if (!this.rp) return;
    const map = this.map!;
    /* (powers hook) the tick the server's world was at before this tick's inputs, so slicks, doors and blinks read it
       on a replay too */
    setWorldTick(this.world!, seq + this.seqTick - 1);
    if (!replay) {
      this.preVel.clear();
      for (const b of this.balls.values()) if (b.body.isActive()) {
        const v = b.body.getLinearVelocity();
        if (GC_PREDICT) {
          /* (GC_PREDICT: each body's entry kept and set again; read only within the step) */
          let pv = this.gcPreVel.get(b.body);
          if (!pv) this.gcPreVel.set(b.body, (pv = { x: 0, y: 0 }));
          pv.x = v.x;
          pv.y = v.y;
          this.preVel.set(b.body, pv);
        } else this.preVel.set(b.body, { x: v.x, y: v.y });
      }
    }
    const myTeam = this.me?.team ?? 0;
    const egg = this.eggMove(seq);
    /* Space sets your Rolling Bomb off before anyone moves, as on the server (a fresh press, there too) */
    const meNow = this.balls.get(this.you);
    /* Space's turn: what it fires this tick for your ball, as the room works it out (spaceStep) */
    if (meNow?.body.isActive() && meNow.alive) this.spaceStep(meNow, keys);
    /* a fresh press with a Sitter drops your block now, where the server will (the same spot from the same ball) */
    if (keys & KEY_ACTION && meNow?.body.isActive() && this.sitLeft > 0 && !pieceStateOf(meNow.body).action && !inCannon(meNow.body) && !isFrozen(meNow.body) && !flying(meNow.air) && pieceStateOf(meNow.body).act === ACT_SITTER && this.state.phase !== 'countdown') {
      const q = meNow.body.getPosition(), v = meNow.body.getLinearVelocity(), l = floorOfBody(meNow.body);
      const at = sitterSpot(map, q.x, q.y, v.x, v.y, keys, radiusOf(meNow.body), l, sittersOf(this.world));
      if (at) {
        setSitters(this.world!, map, withSitter(sittersOf(this.world), { n: -seq, id: this.you, team: this.teamOf(this.you), x: at[0], y: at[1], die: seq + this.seqTick + SITTER.life, ...(l ? { l } : {}) }));
        this.sitLeft--;
      }
    }
    /* Rally: Space held charges your kick, as the room counts it (shared/kick.ts chargeStep) */
    const charging = this.chargeOn() && meNow?.body.isActive() && meNow.alive;
    if (charging) this.kickChg = chargeStep(this.kickChg, keys, pieceStateOf(meNow!.body).action, pieceStateOf(meNow!.body).act === ACT_NONE && !inCannon(meNow!.body) && !isFrozen(meNow!.body) && !flying(meNow!.air) && this.state.phase !== 'countdown');
    /* a fresh press with no Space powerup beside the big ball (Rally, Hockey): your kick, as the room will (shared/kick.ts) */
    if (keys & KEY_ACTION && meNow?.body.isActive() && meNow.alive && !pieceStateOf(meNow.body).action && pieceStateOf(meNow.body).act === ACT_NONE && !inCannon(meNow.body) && !isFrozen(meNow.body) && !flying(meNow.air) && this.state.phase !== 'countdown' && kickOn(this.mapDef)) this.predictKick(meNow.body, seq, replay);
    /* Rally: held long enough, the charged kick the first tick the big ball is in reach */
    else if (charging && this.kickChg >= CHARGE.min) this.predictKick(meNow!.body, seq, replay, this.kickChg);
    this.chgHist.set(seq, this.kickChg);
    if (keys & KEY_ACTION && meNow?.body.isActive() && !pieceStateOf(meNow.body).action && !inCannon(meNow.body) && !isFrozen(meNow.body) && meNow.flags & BF_BLAST && (pieceStateOf(meNow.body).act === ACT_BOMB || pieceStateOf(meNow.body).act === ACT_SHOCK) && this.state.phase !== 'countdown') {
      /* (your own Space sets your bomb off: sure, so with BOMB_GUESS it goes off here, as the room fires it; waiting for
         the server kept Space on the bomb a round trip after the room had handed it on, scripts/space-order-test.ts) */
      this.ownFire = true;
      this.predictBlast(this.you, seq, replay); /* (powers hook: only when the bomb is the action powerup) */
      this.ownFire = false;
    }
    /* a fresh press with a Slow-mo: the enemies near you are slowed now, as the room will (physics.ts slowAround) */
    if (keys & KEY_ACTION && meNow?.body.isActive() && meNow.alive && !pieceStateOf(meNow.body).action && !inCannon(meNow.body) && !isFrozen(meNow.body) && pieceStateOf(meNow.body).act === ACT_SLOW && this.slowHeld.has(this.you) && this.state.phase !== 'countdown') this.predictSlow(meNow.body, replay);
    /* a fresh press with a Mine: the room drops it (not predicted), and Space moves on from the next tick */
    if (keys & KEY_ACTION && meNow?.body.isActive() && !pieceStateOf(meNow.body).action && !inCannon(meNow.body) && !isFrozen(meNow.body) && pieceStateOf(meNow.body).act === ACT_MINE && this.state.phase !== 'countdown') this.mineSpent = true;
    /* item pads (game/itemStep.ts, shared/items.ts's copy): your Item key's turn before your input, as the room takes it; a bomb pushes the
       enemies near you with the room's numbers (a mine waits for the server) */
    if (this.itemP.on && meNow?.body.isActive() && meNow.alive) {
      const used = itemStep(meNow.body, meNow.air, keys, !!map.gravity, this.phys, this.state.phase !== 'countdown');
      if (used === 'bomb') this.predictItemBomb(meNow.body, replay);
      else if (used === 'hover' && !replay && !map.gravity) this.onAir?.('launch', false, 0);
    }
    /* (other balls' keys this far past the snapshot, game/othersSmooth.ts; put back after their step) */
    const heldKeys = this.othersSmooth !== 'off' || this.kaStore ? this.guessOthers(seq) : null;
    /* (RUST_PREDICT: the Rust predictor steps every ball, the world and the air at once, game/rustPredict.ts) */
    if (this.rp) this.rpStep(seq, keys, egg);
    if (heldKeys) for (const [id, k] of heldKeys) this.balls.get(id)!.keys = k;
    const myPc = this.balls.get(this.you)?.body;
    const canWas = myPc ? (this.rp?.maps.canWasOf(this.you) ?? pieceStateOf(myPc).can) : 0, chgWas = myPc ? (this.rp?.maps.chgWasOf(this.you) ?? pieceStateOf(myPc).chg) : 0;
    /* (powers hook) Oil slicks dropped this tick show at once (the server's word for them is the same) */
    /* (and your own oily trail; other balls' trails show when the server's word comes) */
    if (!replay) for (const [x, y, until, id, tr, st] of slicksLaid(this.world!)) if (!tr || id === this.you) this.onEvent?.({ k: 'oil', id, x, y, until, ...(tr ? { tr: 1 as const } : {}), ...(st ? { t: st } : {}) }, false);
    /* (powers hook) your own Blink's warp shows the tick it happens; other balls' come with the server's word */
    /* your own gravity powerups' moments (air jumps, wall kicks, jets, pound landings) show the tick they happen; other
       balls' come with the server's word (fxSeen keeps the server's echo of yours from showing twice) */
    if (!replay) for (const g of gpDone(this.world!)) if (g.id === this.you) {
      this.fxSeen.set(`gpu:${g.k}:${g.id}`, performance.now());
      this.onEvent?.({ k: 'gpu', id: g.id, what: g.k, x: g.x, y: g.y }, false);
    }
    if (this.portalSnap) for (const b of blinksDone(this.world!)) {
      this.portalJumped.add(b.id);
      /* (in the replay too: shared/timelineLive.ts marks the step a jump in your ball's history) */
      this.stepJumped.add(b.id);
    }
    if (!replay) for (const b of blinksDone(this.world!)) if (b.id === this.you) {
      this.myBlinks.push(performance.now());
      this.onEvent?.({ k: 'blink', ...b }, false);
    }
    if (!replay && myPc && this.onCannon) {
      const can = pieceStateOf(myPc).can;
      if (canWas && !can) this.onCannon('fire', chgWas / PIECE.cannonCharge);
      else if (!canWas && can) this.onCannon('in', 0);
    }
    if (this.rp && !replay) rpAirSounds(this.rp.maps, this.you, this.onAir);
    /* Boost pads taken this tick, as the room takes them (game/boostPredict.ts) */
    this.boostP.afterAir(this.balls, GC_PREDICT ? notPlayerBall : (id) => isBigBall(id) || id === EGG_ID, seq + this.seqTick, this.you, replay);
    /* item pads taken this tick, as the room takes them (game/itemPredict.ts) */
    this.itemP.afterAir(this.balls, GC_PREDICT ? notPlayerBall : (id) => isBigBall(id) || id === EGG_ID, seq + this.seqTick, this.you, replay);
    if (!replay) this.clanks();
    this.jumpHist.set(seq, { ...this.jump });
    this.replayFirst = false;
    if (map.gravity && myPc?.isActive() && this.rp) this.groundHist.set(seq, this.rp.grav.footing(this.you));
    this.holdOthersAtHazards();
    if (!replay && this.sitWins.length) this.sitWinPrune(seq);
    if (this.tagPredict) this.predictTags(seq, replay);
    if (this.crispOn && !replay && !this.serverEvents) this.predictOthersEvents(seq);
    /* (with server events: tags between two other balls guessed when sure) */
    if (!replay && this.serverEvents && this.tagGuess) this.predictOthersTags(seq);
    if (replay) {
      for (const [id, p] of this.predOthers) {
        const ob = p.seq === seq ? this.balls.get(id) : undefined;
        if (!ob) continue;
        /* the replay pops them on the same tick, so your ball gets the same poost again */
        if (ob.body.isActive()) this.poostMe(ob.body);
        ob.body.setActive(false);
      }
      if (this.predPop?.seq === seq) this.balls.get(this.you)?.body.setActive(false);
    }
    this.predictBlastTouches(seq, replay);
    /* Only predict what can't be wrong: your own ball against things that don't move. Tags, and bombs set off by
       other players, depend on where someone else really is, so they wait for the server (a few frames) rather
       than risk showing a pop that didn't happen. */
    /* (shared/serverEventsLive.ts: a bomb the strict sure-rule calls goes off here, BOMB_GUESS; any other one waits,
       its ball held at the touch or rolling on, BOMB_HOLD) */
    if (!this.serverEvents) this.predictBombs(seq, replay);
    else {
      if (this.bombGuess) this.predictBombs(seq, replay, true);
      if (this.bombHold) this.holdAtBombs(seq);
    }
    this.predictPads(seq, keys, myTeam);
    /* the new modes: a Light trail popping your ball, by the server's own rule */
    this.modeC?.afterStep?.(seq, seq + this.seqTick, replay);
    if (!replay && this.orbTaken.size) this.settleOrbs();
    const me = this.balls.get(this.you);
    /* your Dash drawn on the step you press it (dashFx.ts; replays never start it) */
    if (!replay && this.predict && !this.light) {
      const on = !!me && me.alive && me.body.isActive(), v = on ? me!.body.getLinearVelocity() : null;
      dashStep(this.you, on ? pieceStateOf(me!.body).dashCd : 0, v?.x ?? 0, v?.y ?? 0, on);
    }
    /* (a popped ball comes back into whatever orb it spawns on, as on the server: shared/puEnterLive.ts) */
    if (!replay && me && !me.body.isActive()) this.orbIn.clear();
    /* (spike switches your ball presses, in the air too: before the return) */
    this.predictSwitch(me, seq, replay);
    if (!me || !me.body.isActive() || flying(me.air) || inCannon(me.body)) return;
    const body = me.body;
    const q = body.getPosition();
    const R = radiusOf(body); /* (powers hook) Shrink and Grow */
    /* the hazards pack (shared/traps.ts): what your ball sets off, and what pops it, by the same rules as the room */
    const tx = trapsOf(map);
    if (tx) {
      const T = seq + this.seqTick, now = performance.now();
      for (const [i, g] of this.trapPred) if (now - g.at > Math.max(this.ping, 30) + 400) this.trapPred.delete(i);
      const bq = { x: q.x, y: q.y, r: R, team: myTeam, l: floorOfBody(body), carrier: this.iCarry };
      for (const fi of trapSteps(tx, T, this.trapSt, bq)) this.trapPred.set(fi, { s: 1, u: T, at: now });
      const th0 = !this.predPop && !this.invincible && (!this.serverEvents || (this.spikeHoldOn && !replay && !this.spikeHold)) ? trapHit(tx, map.layers ?? [map], T, this.trapSt, bq) : null;
      /* (a mode that runs saws itself pushes you off instead: ClientMode.ownHazards) */
      const th = th0?.cause === 'saw' && this.modeC?.ownHazards ? null : th0;
      /* (a squeeze by something a button moves waits for the server: where it is depends on when the button went) */
      /* (and a spike block a ball's switch may have just swapped: shared/spikeBlocks.ts) */
      if (th && this.serverEvents) {
        /* (server events: held at the touch, any cause, a wrong one costs a short hitch) */
        const [hx, hy] = th.hit ? firstTouch(me.px, me.py, q.x, q.y, th.hit) : [q.x, q.y];
        this.holdAt(hx, hy, seq, `trap:${th.cause}`, replay);
      } else if (th && (th.sure || (th.cause !== 'crush' && th.cause !== 'spike'))) {
        const [hx, hy] = th.hit ? firstTouch(me.px, me.py, q.x, q.y, th.hit) : [q.x, q.y];
        body.setTransform(Vec2(hx, hy), 0);
        me.cur = { x: hx, y: hy, z: 0 };
        this.predPop = { at: now, seq };
        body.setActive(false);
        if (!replay) {
          this.lastPredictedPopFx = now;
          this.fxSeen.set(`pop:${this.you}`, now);
          this.onPredictedPop?.(hx, hy, myTeam, true);
        }
        return;
      }
    }
    /* the orbs your ball has rolled out of (orbIn) */
    if (!replay && this.orbIn.size) for (const i of this.orbIn) {
      const f = map.features[i];
      if (!f || (q.x - f.cx) ** 2 + (q.y - f.cy) ** 2 >= (R + PHYS.powerupRadius) ** 2) this.orbIn.delete(i);
    }
    /* what's on your own layer (multi-layer maps) */
    const myView = layerView(map, floorOfBody(body));
    /* (free objects' features are listed in every cell round them, shared/objects.ts: each counts once) */
    const once = map.objFeats ? new Set<number>() : null;
    for (let cy = Math.floor(q.y - 1); cy <= Math.floor(q.y + 1); cy++) {
      for (let cx = Math.floor(q.x - 1); cx <= Math.floor(q.x + 1); cx++) {
        if (cx < 0 || cy < 0 || cx >= map.w || cy >= map.h) continue;
        for (const i of myView.byCell[cy * map.w + cx] ?? NO_FEATS) {
          const f = map.features[i];
          if (once && f.obj !== undefined) {
            if (once.has(i)) continue;
            once.add(i);
          }
          const d2 = (q.x - f.cx) ** 2 + (q.y - f.cy) ** 2;
          if (f.type === 'flag') {
            if (!replay && d2 < (R + PHYS.flagRadius) ** 2) this.maybePredictGrab(f.i, f.team);
            /* a cap is only shown for a solid touch: a graze waits for the server */
            if (d2 < (R + PHYS.flagRadius - 0.05) ** 2) this.maybePredictCap(f.i, f.team, seq, replay);
          } else if (f.type === 'boost') {
            /* boost pads: state is known and the impulse is deterministic */
            if (!this.featsLatest[i]?.s || (f.team && f.team !== myTeam)) continue;
            if (this.padInstant(f)) {
              if (!this.padInstantTakes(i, this.you, seq, d2 < (R + this.phys.boostRadius) ** 2)) continue;
            } else {
              const used = this.boostUsedAt.get(i);
              if (used !== undefined && used !== seq) continue;
              if (d2 >= (R + this.phys.boostRadius) ** 2) continue;
            }
            const v = body.getLinearVelocity();
            /* the same rule as the server: along the momentum going into the step */
            let nx = me.pvx, ny = me.pvy, sp = Math.hypot(nx, ny);
            /* (a free boost with an arrow: along it) */
            if (f.dir) {
              [nx, ny] = f.dir;
              sp = 1;
            } else if (sp < 0.2) {
              nx = (keys & 8 ? 1 : 0) - (keys & 4 ? 1 : 0);
              ny = (keys & 2 ? 1 : 0) - (keys & 1 ? 1 : 0);
              sp = Math.hypot(nx, ny) || 1;
            }
            const myCarry = this.iCarry;
            const [bx, by] = boosted(v.x, v.y, nx / sp, ny / sp, !myCarry && boostOnTeamTile(map, q.x, q.y, nx / sp, ny / sp, myTeam, floorOfBody(body)), this.phys);
            body.setLinearVelocity(Vec2(bx, by));
            this.boostUsedAt.set(i, seq);
            /* (launch-jump: a launch up gives the jumps back, server-rs launchjump.rs) */
            this.launchJump(ny / sp, me.px, me.py, f.cx, f.cy, R + this.phys.boostRadius);
          } else if (f.type === 'powerup') {
            /* Mystery powerups (shared/puMystery.ts): the orb you roll over goes at once. What it gave is the server's
               secret until its pickup event, so its effect comes with the server's word, as for any powerup. */
            /* (only as your ball comes into it, as on the server: orbIn) */
            /* (Powerup pickup: Over it, any touch: puRollIn) */
            const comes = !replay && d2 < (R + PHYS.powerupRadius) ** 2 && (!this.rollIn || !this.orbIn.has(i));
            if (comes && this.rollIn) this.orbIn.add(i);
            /* (shared/serverEventsLive.ts PU_GUESS: with server events, any orb you roll into that no other ball is near
               goes at once, its pickup shown (the kind is known unless it's a Mystery orb); else the server's word) */
            const pst = this.featsLatest[i]?.s ?? 0;
            const puSure = this.serverEvents && this.puGuess && pst > 0 && !this.nearOthers(f, GRAB_SURE);
            if (comes && !this.predPop && (this.serverEvents ? puSure : pst === PU_HIDDEN) && !this.orbTaken.has(i)) {
              const now = performance.now();
              this.orbTaken.set(i, now);
              this.featsView[i] = { s: 0, u: 0 };
              /* (a rotating orb gives what it shows at this tick, shared/puRotate.ts, as the room does) */
              const kind = pst !== PU_HIDDEN ? (f.rot ? rotKind(f, seq + this.seqTick, powerupsFor(this.room?.settings.rules, !!this.map?.gravity, this.map?.def.powerups))?.kind : undefined) ?? puKindAt(pst) : undefined;
              if (kind) {
                /* (the server's word of this pickup, a round trip away, is shown already: fxSeen, by ball and kind, so a
                   second powerup given soon after, another orb or Overtime's Juke Juice, still shows) */
                this.fxSeen.set(`pu:${this.you}:${kind}`, now);
                this.onEvent?.({ k: 'pu', id: this.you, kind }, false);
              }
            }
          } else if (!this.predPop && !this.invincible && (!this.serverEvents || (this.spikeHoldOn && !replay && !this.spikeHold))) {
            const st = this.featsLatest[i]?.s ?? 0;
            /* a bomb (or the second after one went off at a gate) gets you through closed gates; a Rolling Bomb (or the
               second after one went off at a gate, a spike or a black hole) through spikes and black holes too (server-rs
               bombsave.rs, bomb-spike: the Rolling Bomb only) */
            const rolling = this.rollingHeld(this.you, me.flags);
            const gateOk = (me.flags & BF_BLAST) !== 0 || performance.now() < this.gatePassUntil;
            const spikeOk = rolling || performance.now() < this.spikePassUntil;
            /* (a ball up a ramp beside a spike is over it, as on the server: shared/ramps.ts rampAbove) */
            const hit = f.type === 'spike' && !spikeOk && (f.hole ? this.phys.holePop : !this.modeC?.ownHazards) && !rampAbove(myView, q.x, q.y, f) ? (x: number, y: number) => spikeTouch(x, y, R, f.cx, f.cy)
              : f.type === 'gate' && !gateOk && (st === 1 || (st === 2 && myTeam !== TEAM_RED) || (st === 3 && myTeam !== TEAM_BLUE)) ? (x: number, y: number) => gateTouch(x, y, R, f.x, f.y, f.diag)
              : null;
            const atGate = (me.flags & BF_BLAST) && f.type === 'gate' && gateTouch(q.x, q.y, R, f.x, f.y, f.diag) && (st === 1 || (st === 2 && myTeam !== TEAM_RED) || (st === 3 && myTeam !== TEAM_BLUE));
            const atSpike = rolling && f.type === 'spike' && (f.hole ? this.phys.holePop : !this.modeC?.ownHazards) && spikeTouch(q.x, q.y, R, f.cx, f.cy);
            if (atGate || atSpike) {
              const until = performance.now() + (TIMING.gatePass / TICK_RATE) * 1000 + 150;
              this.gatePassUntil = Math.max(this.gatePassUntil, until);
              if (rolling) this.spikePassUntil = Math.max(this.spikePassUntil, until);
            }
            if (hit && hit(q.x, q.y) && this.serverEvents) {
              /* (server events: drawn held where the edge first touched; the pop is the server's, SPIKE_HOLD_ON) */
              const [hx, hy] = firstTouch(me.px, me.py, q.x, q.y, hit);
              this.holdAt(hx, hy, seq, f.type === 'gate' ? 'gate' : f.hole ? 'hole' : 'spike', replay);
            } else if (hit && hit(q.x, q.y)) {
              /* pop exactly where the edge first touched, as the server does */
              const [hx, hy] = firstTouch(me.px, me.py, q.x, q.y, hit);
              body.setTransform(Vec2(hx, hy), 0);
              me.cur = { x: hx, y: hy, z: 0 };
              this.predPop = { at: performance.now(), seq };
              body.setActive(false);
              if (!replay) {
                this.lastPredictedPopFx = performance.now();
                this.fxSeen.set(`pop:${this.you}`, performance.now());
                this.onPredictedPop?.(hx, hy, myTeam, true);
              }
              return;
            }
          }
        }
      }
    }
  }

  /* Mystery orbs you rolled over (feature index → when): hidden at once, until the server takes them too. If it hasn't
     within a round trip and a bit, you didn't get it (someone was there first, or you weren't quite on it): the orb is
     shown as the server has it again. */
  private orbTaken = new Map<number, number>();
  /* the orbs your ball was in at its last step: a Mystery orb goes only as you come into it (shared/puEnterLive.ts) */
  private orbIn = new Set<number>();
  /* powerups taken by rolling in, as the room has it (shared/puEnterLive.ts puRollIn: a custom game can pick Over it) */
  private rollIn = PU_ENTER.on;
  /* Mystery powerups: the orb each 'pu' event came from (feature index), for the reveal where it was */
  readonly orbOf = new WeakMap<GameEvent, number>();
  private settleOrbs() {
    const now = performance.now();
    for (const [i, at] of this.orbTaken) {
      if (!this.featsLatest[i]?.s) this.orbTaken.delete(i);
      else if (now - at > Math.max(this.ping, 30) + 300) {
        this.orbTaken.delete(i);
        this.featsView[i] = { ...this.featsLatest[i] };
      }
    }
  }

  /* Other balls hitting boosts, and anyone going through a portal: the same rules as the server, so a ball doesn't
   carry on along its old path until the server's word arrives and then jump across the map. */
  private portalUsedAt = new Map<number, number>();
  /* each ball's counts at the routed Turn portals (portalRoute.ts) */
  readonly turns = new TurnCounts();
  /* each ball's Player slot and routing team (portalRoute.ts) */
  readonly routes = new RouteBook();
  /* your own ball's next exit index at Turn portal fi as prediction has it (your count, your trips made ahead, the
     exits up now): the hint's lit exit (render.ts routeHint); null not a Turn portal or every exit resting */
  readonly turnNext = (fi: number): number | null => {
    const f = this.map?.features[fi];
    const me = this.players.get(this.you);
    if (!f || (f.route !== 'turn' && f.route !== 'player') || !f.exits || !me || me.team === 0) return null;
    return routeExit(f, this.routes.teamOf(this.you, me.team), this.turns.at(fi, this.you, Number.MAX_SAFE_INTEGER), this.routes.slotOf(this.you));
  };
  portalSnap = true;
  /* balls a portal sent across in the steps since the last snapshot (drawn there at once, no blend) */
  private portalJumped = new Set<number>();
  /* (and in the live step now running) */
  private stepJumped = new Set<number>();
  /* each ball's portal lock as the room keeps it: the portal it came out of (-1: left it) and the input seq it may take
     a portal again from */
  /* (guess: from a trip prediction took, dropped at each snapshot so the replay finds the trip again and sets it anew) */
  private portalLocks = new Map<number, { f: number; ready: number; guess?: boolean }>();
  /* portal-sit-2's no-tag window (portalsit.rs): your own guessed trip onto a covered exit's back side (the 3rd or 4th
     side in sitSides order); you and that sitter don't tag for 30 ticks while within 2 tiles, as the room */
  private sitBack: { id: number; until: number } | null = null;
  /* the same window for trips the room tells of, anyone's onto anyone, you as the sitter too: the
     pair a, b doesn't tag before room tick `until` (portalSit.ts sitWindowOf); trips heard, waiting for their tick's
     snapshot. sitWinOn false: the page as before, only your own guessed trip's window (the control,
     scripts/portal-sit-window-test.ts) */
  private sitWins: { a: number; b: number; until: number; lo: number; hi: number }[] = [];
  private sitTrips: { id: number; tick: number; from: number; to: number; after?: boolean }[] = [];
  /* snapshots that came after a newer one (WebTransport sends them as datagrams), only the
     balls within 3 tiles of a portal's two ends, the last 4 (at most 4 x 24 balls; in play a few, under 1 KB): a trip's
     own tick is still read from them */
  private sitLate: Snap[] = [];
  private sitLinkMemo: { map: ParsedMap; links: { ex: number; ey: number; tx: number; ty: number }[] } | null = null;
  sitWinOn = true;
  private sitOn() {
    return this.sitWinOn && (this.room?.sit ?? 0) >= 2;
  }
  /* every way through a portal on this map (entrance middle, exit middle), free-object portals left out */
  private sitLinks() {
    const map = this.map;
    if (!map) return [];
    if (this.sitLinkMemo?.map !== map) {
      const links: { ex: number; ey: number; tx: number; ty: number }[] = [];
      for (const f of map.features) if (f.type === 'portal' && !f.toAt) for (const [x, y] of f.exits ? f.exits.map((e) => e.to) : f.to ? [f.to] : []) links.push({ ex: f.cx, ey: f.cy, tx: x + 0.5, ty: y + 0.5 });
      this.sitLinkMemo = { map, links };
    }
    return this.sitLinkMemo.links;
  }
  private sitSnapAt(tick: number): Snap | undefined {
    const sn = this.snaps;
    for (let j = sn.length - 1; j >= 0 && sn[j].tick >= tick; j--) if (sn[j].tick === tick) return sn[j];
    return this.sitLate.find((s) => s.tick === tick);
  }
  private sitBalls(s: Snap) {
    const out: (SitBall & { vx: number; vy: number })[] = [];
    for (const [id, b] of s.balls) if (b.flags & BF_ALIVE && !isBigBall(id) && !((b.z ?? 0) > 0.05)) out.push({ id, x: b.x, y: b.y, vx: b.vx, vy: b.vy, r: radiusOf(this.balls.get(id)?.body) });
    return out;
  }
  private sitOpen(a: number, b: number, until: number, lo: number, hi: number) {
    /* (one per arrival, a newer trip's replaces it, as the room's sit_window_open) */
    this.sitWins = this.sitWins.filter((w) => w.a !== a);
    this.sitWins.push({ a, b, until, lo, hi });
  }
  /* a late snapshot, kept by the portals for its tick's trip (a heard trip read from the one after it is read again) */
  private sitLateSee(tick: number, bs: BallSnap[]) {
    const links = this.sitLinks();
    if (!links.length || this.sitSnapAt(tick)) return;
    const balls = new Map<number, BallSnap>();
    for (const b of bs) if (links.some((l) => (b.x - l.ex) ** 2 + (b.y - l.ey) ** 2 < 9 || (b.x - l.tx) ** 2 + (b.y - l.ty) ** 2 < 9)) balls.set(b.id, b);
    if (!balls.size) return;
    this.sitLate.push({ tick, ack: 0, balls });
    if (this.sitLate.length > 4) this.sitLate.shift();
    if (this.sitTrips.length) this.sitTripsSee();
  }
  /* (P2-A) a trip seen in the snapshots themselves, before or without its event (on WebTransport the event comes on the
     stream, which a lost packet holds back a round trip): a ball now within 1.6 tiles of an exit a ball about covers,
     over half a tile (and 0.3 a tick) from where its speed in the snapshot before would have rolled it, alive in both:
     it jumped (the entrance: the one nearest where it was; it may have been put there on the trip's own tick). Its tick
     known (the snapshot before is the tick before): read as the event's; else a window up to 30 ticks from now if a
     sitter covers the exit within 2 tiles of it (the safe side). The event, when it comes, reads the trip again
     (sitTripsSee) and replaces this. */
  private sitSnapSee(s: Snap, p: Snap | undefined) {
    if (!p || s.tick - p.tick > 8) return;
    const links = this.sitLinks(), k = s.tick - p.tick, jump = (0.5 + 0.3 * k) ** 2, dt = k * DT;
    let balls: (SitBall & { vx: number; vy: number })[] | null = null;
    for (const l of links) {
      let near = false;
      for (const b of s.balls.values()) if ((b.x - l.tx) ** 2 + (b.y - l.ty) ** 2 < 0.36) near = true;
      if (!near) continue;
      for (const [id, b] of s.balls) {
        const q = p.balls.get(id);
        if (!q || !(b.flags & BF_ALIVE) || !(q.flags & BF_ALIVE) || (b.x - l.tx) ** 2 + (b.y - l.ty) ** 2 > 2.6 || (b.x - q.x - q.vx * dt) ** 2 + (b.y - q.y - q.vy * dt) ** 2 < jump) continue;
        const de = (q.x - l.ex) ** 2 + (q.y - l.ey) ** 2;
        if (links.some((m) => m !== l && m.tx === l.tx && m.ty === l.ty && (q.x - m.ex) ** 2 + (q.y - m.ey) ** 2 < de)) continue;
        balls ??= this.sitBalls(s);
        const a = { id, x: b.x, y: b.y, vx: b.vx, vy: b.vy, keys: b.keys, r: radiusOf(this.balls.get(id)?.body) };
        const sitter = k === 1 ? sitWindowOf(l.tx, l.ty, l.ex, l.ey, this.phys.portalRadius, a, { x: q.x, y: q.y, vx: q.vx, vy: q.vy }, balls) : sitWindowAfter(l.tx, l.ty, this.phys.portalRadius, Infinity, 0, a, balls);
        if (sitter >= 0) this.sitOpen(id, sitter, s.tick + 30, p.tick, s.tick);
      }
    }
  }
  /* the trips the room told of ('portal' events), read once their tick's snapshot is here (sitWindowOf), or, that one
     lost or late, the first after it (sitWindowAfter; read again if its own comes late) */
  private sitTripsSee() {
    const sn = this.snaps, newest = sn[sn.length - 1]?.tick ?? -1, map = this.map;
    for (let i = 0; i < this.sitTrips.length; ) {
      const t = this.sitTrips[i], own = this.sitSnapAt(t.tick);
      if (t.tick > newest || (t.after && !own)) {
        i++;
        continue;
      }
      this.sitTrips.splice(i, 1);
      const f = map?.features[t.from];
      if (!f || f.type !== 'portal' || f.toAt) continue;
      let s = own;
      if (!s) for (let j = sn.length - 1; j >= 0 && sn[j].tick > t.tick; j--) s = sn[j];
      const a = s?.balls.get(t.id);
      if (!s || !a) continue;
      const k = s.tick - t.tick, pre = k === 0 ? this.sitSnapAt(t.tick - 1)?.balls.get(t.id) : undefined;
      const balls = this.sitBalls(s), r = radiusOf(this.balls.get(t.id)?.body);
      const outs = f.exits ? f.exits.filter((e) => (e.pair ?? -1) === t.to).map((e) => e.to) : f.to ? [f.to] : [];
      let sitter = -1;
      for (const [x, y] of outs) {
        sitter = k === 0 ? sitWindowOf(x + 0.5, y + 0.5, f.cx, f.cy, this.phys.portalRadius, { id: t.id, x: a.x, y: a.y, vx: a.vx, vy: a.vy, keys: a.keys, r }, pre && { x: pre.x, y: pre.y, vx: pre.vx, vy: pre.vy }, balls) : sitWindowAfter(x + 0.5, y + 0.5, this.phys.portalRadius, k, this.phys.accel * DT, { id: t.id, x: a.x, y: a.y, vx: a.vx, vy: a.vy, r }, balls);
        if (sitter >= 0) break;
      }
      /* (what the snapshots alone made of this trip, sitSnapSee or a read from the one after, is replaced) */
      this.sitWins = this.sitWins.filter((w) => w.a !== t.id || !(w.lo < t.tick && t.tick <= w.hi));
      if (sitter >= 0) this.sitOpen(t.id, sitter, t.tick + 30, t.tick - 1, t.tick);
      if (k > 0) this.sitTrips.push({ ...t, after: true });
    }
    /* (a trip whose snapshot never came: dropped once a second has gone by) */
    this.sitTrips = this.sitTrips.filter((t) => t.tick > newest - 60);
  }
  private sitWinPrune(seq: number) {
    const T = seq + this.seqTick;
    this.sitWins = this.sitWins.filter((w) => {
      if (T >= w.until) return false;
      const p = this.balls.get(w.a)?.body.getPosition(), q = this.balls.get(w.b)?.body.getPosition();
      return !!p && !!q && (p.x - q.x) ** 2 + (p.y - q.y) ** 2 <= 4;
    });
  }
  /* whether the room's window keeps balls a and b from tagging at the live step `seq` */
  private sitWinHolds(a: number, b: number, seq: number) {
    if (!this.sitWins.length) return false;
    const T = seq + this.seqTick;
    return this.sitWins.some((w) => T < w.until && ((w.a === a && w.b === b) || (w.a === b && w.b === a)));
  }
  /* whether a ball drawn at a, now at b, went through a portal (or a guessed trip was undone): a is by a portal and b
     by its far end, or the other way round */
  private acrossPortal(ax: number, ay: number, bx: number, by: number) {
    if (!this.portalSnap || (ax - bx) ** 2 + (ay - by) ** 2 < 0.36 || !this.map) return false;
    const r2 = (this.phys.portalRadius + PHYS.ballRadius + 0.6) ** 2;
    const near = (x: number, y: number, px: number, py: number) => (x - px) ** 2 + (y - py) ** 2 < r2;
    for (const f of this.map.features) {
      if (f.type !== 'portal') continue;
      const outs = f.exits ? f.exits.map((e) => [e.to[0] + 0.5, e.to[1] + 0.5]) : f.to ? [f.toAt ?? [f.to[0] + 0.5, f.to[1] + 0.5]] : [];
      for (const [ex, ey] of outs) if ((near(ax, ay, f.cx, f.cy) && near(bx, by, ex, ey)) || (near(bx, by, f.cx, f.cy) && near(ax, ay, ex, ey))) return true;
    }
    return false;
  }
  /* after your bomb goes off at a closed gate (or your Rolling Bomb at a spike), you can pass gates until this time
     (performance.now ms) */
  private gatePassUntil = 0;
  /* after your Rolling Bomb goes off at a gate, a spike or a black hole, spikes and black holes too (bombsave.rs) */
  private spikePassUntil = 0;
  /* holding a Rolling Bomb, as far as the page knows: a Freeze Bomb (BF_FREEZE) and a Shock (shockHeld) show as a bomb
     too, and only the Rolling Bomb goes off at spikes and black holes (server-rs bombsave.rs) */
  private rollingHeld(id: number, flags: number) {
    return (flags & BF_BLAST) !== 0 && !(flags & BF_FREEZE) && !this.shockHeld.has(id);
  }
  /* pad-instant (MapDef.padInstant, server-rs pads.rs): a boost with no timer of its own stays up, and a ball takes it
     again only once it has left it. padIn: pad and ball (i * 256 + id) to the step it last took it */
  private padIn = new Map<number, number>();
  private padInstant(f: { rest?: number }) {
    return !!this.map?.def.padInstant && !((f.rest ?? 0) !== 0);
  }
  /* whether this step takes instant pad `i` for ball `id` (inside: the ball is on it now); a replay of a step that
     took it takes it again, a ball off it lets go of it */
  private padInstantTakes(i: number, id: number, seq: number, inside: boolean): boolean {
    const k = i * 256 + id, u = this.padIn.get(k);
    if (!inside) {
      if (u !== undefined && u <= seq) this.padIn.delete(k);
      return false;
    }
    if (u !== undefined && u < seq) return false;
    this.padIn.set(k, seq);
    return true;
  }
  /* portal-sit's guess for ball `id` going into a portal at (ex, ey) whose exit's middle is (tx, ty): the way it went in
     (its speed; at rest, the way it last moved, else to the entrance's middle), the balls the page draws (portalSit.ts) */
  private sitGuess(id: number, b: { body: { getPosition(): { x: number; y: number }; getLinearVelocity(): { x: number; y: number } }; pvx: number; pvy: number }, tx: number, ty: number, ex: number, ey: number, exit: number | undefined) {
    /* (a room that says it places the trip, RoomInfo.sit 2 (portalSit.ts sitGuess); else the exit's middle as before.
       __TB_SIT_GUESS false: the control, as before, for the probes) */
    if ((globalThis as { __TB_SIT_GUESS?: boolean }).__TB_SIT_GUESS === false) return null;
    const q = b.body.getPosition(), v = b.body.getLinearVelocity();
    let [ax, ay] = [v.x, v.y];
    if (ax * ax + ay * ay < 1e-6) [ax, ay] = [b.pvx, b.pvy];
    if (ax * ax + ay * ay < 1e-12) [ax, ay] = [ex - q.x, ey - q.y];
    const balls: SitBall[] = [];
    for (const [o, ob] of this.balls) {
      if (isBigBall(o) || !ob.body.isActive() || flying(ob.air)) continue;
      const p = ob.body.getPosition();
      balls.push({ id: o, x: p.x, y: p.y, r: PHYS.ballRadius });
    }
    return sitGuess(this.map!, this.phys, this.room?.sit, id, PHYS.ballRadius, tx, ty, ax, ay, exit, balls);
  }

  /* (ALLOC_STEP) predictPads' set of pieces a ball touched, kept */
  private padOnce = new Set<number>();
  private predictPads(seq: number, keys: number, myTeam: number) {
    const map = this.map!;
    const R = PHYS.ballRadius;
    for (const id of this.balls.keys()) {
      const b = this.balls.get(id)!;
      if (isBigBall(id) || !b.body.isActive() || flying(b.air)) continue;
      const mine = id === this.you;
      const team = mine ? myTeam : this.teamOf(id);
      const q = b.body.getPosition();
      const fl = floorOfBody(b.body), lv = layerView(map, fl);
      /* (shared/clientPerfLive.ts ALLOC_STEP: one set kept, emptied for each ball) */
      const once = map.objFeats ? (ALLOC_STEP ? (this.padOnce.clear(), this.padOnce) : new Set<number>()) : null;
      /* (a ball that has left the portal it came out of may take it again) */
      const lk = this.portalLocks.get(id);
      if (lk && lk.f >= 0) {
        const lf = map.features[lk.f];
        if (!lf || (q.x - lf.cx) ** 2 + (q.y - lf.cy) ** 2 >= (R + this.phys.portalRadius) ** 2) lk.f = -1;
      }
      for (let cy = Math.floor(q.y - 1); cy <= Math.floor(q.y + 1); cy++) {
        for (let cx = Math.floor(q.x - 1); cx <= Math.floor(q.x + 1); cx++) {
          if (cx < 0 || cy < 0 || cx >= map.w || cy >= map.h) continue;
          for (const i of lv.byCell[cy * map.w + cx] ?? NO_FEATS) {
            const f = map.features[i];
            if (once && f.obj !== undefined) {
              if (once.has(i)) continue;
              once.add(i);
            }
            const d2 = (q.x - f.cx) ** 2 + (q.y - f.cy) ** 2;
            if (f.type === 'boost' && !mine) {
              if (!this.featsLatest[i]?.s || (f.team && f.team !== team)) continue;
              if (this.padInstant(f)) {
                if (!this.padInstantTakes(i, id, seq, d2 < (R + this.phys.boostRadius) ** 2)) continue;
              } else {
                const used = this.boostUsedAt.get(i);
                if (used !== undefined && used !== seq) continue;
                if (d2 >= (R + this.phys.boostRadius) ** 2) continue;
              }
              const v = b.body.getLinearVelocity();
              let nx = b.pvx, ny = b.pvy, sp = Math.hypot(nx, ny);
              if (f.dir) {
                [nx, ny] = f.dir;
                sp = 1;
              } else if (sp < 0.2) {
                const k = b.keys;
                nx = (k & 8 ? 1 : 0) - (k & 4 ? 1 : 0);
                ny = (k & 2 ? 1 : 0) - (k & 1 ? 1 : 0);
                sp = Math.hypot(nx, ny) || 1;
              }
              const carry = (b.flags & (BF_RED_FLAG | BF_BLUE_FLAG | BF_NEUTRAL_FLAG)) !== 0;
              const [bx, by] = boosted(v.x, v.y, nx / sp, ny / sp, !carry && boostOnTeamTile(map, q.x, q.y, nx / sp, ny / sp, team, fl), this.phys);
              b.body.setLinearVelocity(Vec2(bx, by));
              this.boostUsedAt.set(i, seq);
            } else if (f.type === 'portal' && f.to && (!f.exits || (f.route && mine))) {
              /* (another ball's trip waits for the server's word, drawn as one jump then (acrossPortal): guessed, a touch
                 a tick off sent it there, back and there again, measured with scripts/portal-test.ts) */
              if (this.portalSnap && !mine) continue;
              /* (a routed portal, your own trip: the exit the room picks by its rule, from your team or your own Turn
                 count; by weight waits for the room as every portal with several exits: portalRoute.ts) */
              const rk = f.exits ? routeExit(f, this.routes.teamOf(this.you, team), this.turns.at(i, this.you, seq), this.routes.slotOf(this.you)) : null;
              const ex = rk === null ? undefined : f.exits![rk];
              if (f.exits && !ex) continue;
              const fTo = ex ? ex.to : f.to, fPair = ex ? ex.pair : f.pair, fLayer = ex ? ex.toLayer : f.toLayer, fAt = ex ? undefined : f.toAt;
              /* (the room's lock: not back in through the portal it came out of until it's left it, nor any portal for
                 30 ticks after a trip: Room portalLock, portalReady) */
              const lock = this.portalSnap ? this.portalLocks.get(id) : undefined;
              if (lock && (lock.f === i || seq < lock.ready)) continue;
              /* (a team portal takes only its team, as on the server: shared/teamPortalsLive.ts) */
              /* (a routed exit is taken resting or not, the rule's alone: portalroute.rs route_pick) */
              if (!this.featsLatest[i]?.s || (rk === null && fPair !== undefined && !this.featsLatest[fPair]?.s) || !portalTakes(f, team)) continue;
              const used = this.portalUsedAt.get(i);
              if (used !== undefined && used !== seq) continue;
              if (d2 >= (R + this.phys.portalRadius) ** 2) continue;
              /* (portal-sit: an exit another ball covers completely, beside it as the room puts you: portalSit.ts) */
              const sit = fAt || map.layers ? null : this.sitGuess(id, b, fTo[0] + 0.5, fTo[1] + 0.5, f.cx, f.cy, fPair);
              b.body.setTransform(sit ? Vec2(sit[0], sit[1]) : fAt ? Vec2(fAt[0], fAt[1]) : Vec2(fTo[0] + 0.5, fTo[1] + 0.5), 0);
              if (sit) {
                if (mine && sit[5] >= 2) this.sitBack = { id: sit[4], until: seq + 30 };
                const v = b.body.getLinearVelocity();
                const [nx, ny] = sitSpeed(v.x, v.y, sit[2], sit[3]);
                if (nx !== v.x || ny !== v.y) b.body.setLinearVelocity(Vec2(nx, ny));
              }
              /* to the layer it leads to, as on the server */
              if (map.layers) setFloor(b.body, fLayer ?? 0);
              this.portalUsedAt.set(i, seq);
              if (fPair !== undefined) this.portalUsedAt.set(fPair, seq);
              if (rk !== null && f.route === 'turn') this.turns.took(i, this.you, seq, rk);
              if (this.portalSnap) {
                this.portalJumped.add(id);
                this.stepJumped.add(id);
                /* (portalChainLive.ts: the portal it comes out of only; off: and no portal for 30 ticks) */
                const at = fAt ?? [fTo[0] + 0.5, fTo[1] + 0.5];
                this.portalLocks.set(id, PORTAL_CHAIN.on ? { f: portalLockAt(map.features, fPair, at[0], at[1], fLayer ?? 0), ready: 0, guess: true } : { f: fPair ?? -1, ready: seq + 30, guess: true });
              }
            }
          }
        }
      }
    }
  }

  /* New ball-on-ball contacts on the live step (not replays), with how hard they met along the line between them: the
     Rust predictor's (rpClanks; the page's world doesn't step) */
  private clanks() {
    if (this.rp) this.rpClanks();
  }

  /* clanks() on the Rust predictor's contacts (RsPred.contacts): the same rules, read from its numbers; the page's bodies
     are the predictor's after the step. A wall's own material (a drawn wall's) isn't in them: the tile's is used. */
  private rpClanks() {
    const now = new Set<string>();
    let got: { list: Float64Array; n: number };
    /* (a panic in the module: the map follows the server from here, as in rpStep) */
    try {
      got = this.rp!.contacts();
    } catch (e) {
      return void this.rpDrop(`panic: ${this.rp?.panic || (e as Error).message}`);
    }
    const { list: f, n } = got;
    for (let o = 0; o + CONTACT <= n; o += CONTACT) {
      const ka = f[o], kb = f[o + 2];
      if (ka === 1 || kb === 1) {
        const id = ka === 1 ? f[o + 3] : f[o + 1];
        if (OTHERS_KNOCKS_SERVER && id !== this.you) continue;
        const ball = this.balls.get(id)?.body;
        if (!ball) continue;
        const key = `w:${id}`;
        now.add(key);
        if (this.touching.has(key)) continue;
        const nx = f[o + 4], ny = f[o + 5];
        const s = ka === 0 ? 1 : -1;
        const v = this.preVel.get(ball) ?? ball.getLinearVelocity();
        const into = (v.x * nx + v.y * ny) * s;
        const t = performance.now();
        if (into < 1.2 || t - (this.clankAt.get(key) ?? 0) < 120) continue;
        this.clankAt.set(key, t);
        const bp = f[o + 6] > 0 ? { x: f[o + 7], y: f[o + 8] } : ball.getPosition();
        const cx = Math.floor(bp.x + nx * s * 0.02), cy = Math.floor(bp.y + ny * s * 0.02);
        const own = ka === 1 ? f[o + 1] : f[o + 3];
        this.onClank?.(bp.x, bp.y, Math.min(1, into / 8), wallSound(hitMat(this.map, cx, cy, own)), id);
        continue;
      }
      /* (two balls, or a ball and a body of another kind: a bumper post's, still, its id 'p') */
      const ia = ka === 0 ? f[o + 1] : -1, ib = kb === 0 ? f[o + 3] : -1;
      if (OTHERS_KNOCKS_SERVER && ia !== this.you && ib !== this.you) continue;
      const a = this.balls.get(ia)?.body, b = this.balls.get(ib)?.body;
      if ((ka === 0 && !a) || (kb === 0 && !b)) continue;
      const key = [ia < 0 ? 'p' : ia, ib < 0 ? 'p' : ib].sort().join(':');
      now.add(key);
      if (this.touching.has(key)) continue;
      const still = { x: f[o + 9], y: f[o + 10] }, zero = { x: 0, y: 0 };
      const pa = a ? a.getPosition() : still, pb = b ? b.getPosition() : still;
      const dx = pb.x - pa.x, dy = pb.y - pa.y, d = Math.hypot(dx, dy) || 1;
      /* (tsoff-6b: a prop or a pit ball moves: its speed after the step, as clanks() reads a body's that is no ball) */
      const moving = { x: f[o + 11], y: f[o + 12] };
      const va = a ? this.preVel.get(a) ?? a.getLinearVelocity() : ka === 2 ? moving : zero, vb = b ? this.preVel.get(b) ?? b.getLinearVelocity() : kb === 2 ? moving : zero;
      const closing = ((va.x - vb.x) * dx + (va.y - vb.y) * dy) / d;
      const t = performance.now();
      if (closing < 0.8 || t - (this.clankAt.get(key) ?? 0) < 220) continue;
      this.clankAt.set(key, t);
      if (this.clankAt.size > 200) this.clankAt.clear();
      /* (a trampoline's pad or a rubber or bouncy prop boings: the prop at the moving side's place, hitSurface.ts) */
      const props = !f[o + 13] && (ka === 2 || kb === 2) ? contraptionsOf(this.map) : NO_PROPS, poses = props.length ? this.ctView() : undefined;
      const prop = poses && poses.length === props.length ? propNear(poses, f[o + 9], f[o + 10]) : -1;
      const kind: ClankKind = isMarsId(ia) || isMarsId(ib) ? 'heavy' : f[o + 13] ? 'metal' : prop >= 0 && propBoings(props[prop]) ? 'rubber' : 'ball';
      this.onClank?.((pa.x + pb.x) / 2, (pa.y + pb.y) / 2, Math.min(1, closing / 9), kind, ia >= 0 ? ia : ib);
    }
    this.touching = now;
  }

  /* The same rule as the server: an enemy flag (any flag but yours; the neutral one in neutral flag) that is at home,
   while you carry nothing and the game isn't over. */
  /* Your cap, by the server's rule: you carry a flag (the server has confirmed it) and touch your own flag while it's
   at home. Shown at once, and you stop carrying here too. */
  private maybePredictCap(flag: number, flagTeam: number, seq: number, replay: boolean) {
    /* (with server events: only when sure, GRAB_GUESS: no enemy near enough to tag you first) */
    const me = this.balls.get(this.you)?.body.getPosition();
    if (this.serverEvents && !(this.grabGuess && me && !this.nearOthers({ cx: me.x, cy: me.y }, GRAB_SURE, true))) return;
    if (this.predCap) {
      this.capTouched = true;
      return;
    }
    const myTeam = this.me?.team ?? 0;
    if (!myTeam || this.room?.mode !== 'ctf' || this.state.phase === 'ended' || flagTeam !== myTeam) return;
    if (!(this.myFlags & (BF_RED_FLAG | BF_BLUE_FLAG | BF_NEUTRAL_FLAG)) || this.state.flags.find((x) => x.i === flag)?.carrier) return;
    this.predCap = { seq, at: performance.now(), flags: this.state.flags };
    this.predGrab = null;
    if (replay) this.capTouched = true;
    this.capFlagsHome();
    this.fxSeen.set(`cap:${this.you}`, performance.now());
    this.onEvent?.({ k: 'cap', id: this.you, team: myTeam, guess: true }, false);
  }

  /* the flag you capped goes home on screen */
  private capFlagsHome() {
    if (this.state.flags.some((f) => f.carrier === this.you)) this.state = { ...this.state, flags: this.state.flags.map((f) => (f.carrier === this.you ? { ...f, carrier: 0 } : f)) };
  }

  /* Whether you carry a flag at the moment being predicted: the server's word, or a grab shown early, but not after a
   cap shown early. */
  private get iCarry() {
    return (!this.predCap && (this.myFlags & (BF_RED_FLAG | BF_BLUE_FLAG | BF_NEUTRAL_FLAG)) !== 0) || this.predGrab !== null;
  }

  private maybePredictGrab(flag: number, flagTeam: number) {
    /* (with server events: only when sure, GRAB_GUESS: no other ball near enough to have taken it first) */
    if (this.serverEvents && !(this.grabGuess && !this.nearOthers(this.map!.features[flag], GRAB_SURE))) return;
    if (this.predGrab || this.iCarry || (this.predCap && this.myFlags & (BF_RED_FLAG | BF_BLUE_FLAG | BF_NEUTRAL_FLAG))) return;
    const myTeam = this.me?.team ?? 0;
    const mode = this.room?.mode;
    if (!myTeam || mode === 'rally' || this.state.phase === 'ended') return;
    if (mode === 'nf' ? flagTeam !== 0 : flagTeam === myTeam) return;
    if ((this.state.flagLock ?? 0) > this.serverTickNow(performance.now())) return;
    if (this.state.flags.find((x) => x.i === flag)?.carrier) return;
    const now = performance.now();
    this.predGrab = { flag, at: now };
    this.lastPredictedGrabFx = now;
    /* (not marked shown: the server's word of your grab still reaches the page, for its line "You took the flag"; the
       page knows its own guess sounded, lastPredictedGrabFx) */
    this.onPredictedGrab?.(flag, true);
  }

  /* A ball drawn off its simulated spot (a correction blending in) never shows inside a spike or closed gate: it
   stops at the edge, where the pop would happen. */
  /* (clientPerfLive.ts GC_NET: offHazards answers in this pair, read at once by its callers) */
  private hzOut: [number, number] = [0, 0];
  private hzPair(x: number, y: number): [number, number] {
    if (!GC_NET) return [x, y];
    this.hzOut[0] = x;
    this.hzOut[1] = y;
    return this.hzOut;
  }
  private offHazards(id: number, b: LocalBall, bx: number, by: number, x: number, y: number): [number, number] {
    const map = this.map;
    if (!map || flying(b.air)) return this.hzPair(x, y);
    const R = radiusOf(b.body); /* (powers hook) Shrink and Grow */
    const team = this.teamOf(id);
    const gateOk = (b.flags & BF_BLAST) !== 0 || (id === this.you && performance.now() < this.gatePassUntil);
    const spikeOk = this.rollingHeld(id, b.flags) || (id === this.you && performance.now() < this.spikePassUntil);
    const lv = layerView(map, floorOfBody(b.body));
    for (let cy = Math.floor(y - 1); cy <= Math.floor(y + 1); cy++) for (let cx = Math.floor(x - 1); cx <= Math.floor(x + 1); cx++) {
      if (cx < 0 || cy < 0 || cx >= map.w || cy >= map.h) continue;
      for (const i of lv.byCell[cy * map.w + cx] ?? NO_FEATS) {
        const f = map.features[i];
        const st = this.featsLatest[i]?.s ?? 0;
        const hit = f.type === 'spike' && !spikeOk && (!f.hole || this.phys.holePop) && !rampAbove(lv, x, y, f) ? (px: number, py: number) => spikeTouch(px, py, R, f.cx, f.cy)
          : f.type === 'gate' && !gateOk && (st === 1 || (st === 2 && team !== TEAM_RED) || (st === 3 && team !== TEAM_BLUE)) ? (px: number, py: number) => gateTouch(px, py, R, f.x, f.y, f.diag)
          : null;
        if (!hit || !hit(x, y) || hit(bx, by)) continue;
        [x, y] = firstTouch(bx, by, x, y, hit);
      }
    }
    return this.hzPair(x, y);
  }

  /* ---------- crisp events (shared/crispEventsLive.ts) ----------
     Other balls' tags, grabs and caps are shown the moment prediction has them, by the room's own rules, when the guess
     is sure: within CRISP_AHEAD ticks of the newest snapshot (both balls' spots barely guessed) and, for a tag, closing
     at TAG_CLOSING or more. Before, they waited for the server's word: a round trip after the touch was drawn, more
     while the room ran late (scripts/others-smooth-test.ts EVENTS=1). A guess the server doesn't confirm in time is
     put back (the ball comes back gliding, the flag goes back where it was). */
  crispOn = CRISP_EVENTS_ON;
  crispAhead = CRISP_AHEAD;
  crispStats = { pops: 0, popOk: 0, popUndone: 0, grabs: 0, grabOk: 0, grabUndone: 0, caps: 0, capOk: 0, capUndone: 0 };
  /* by ball: a grab or a cap shown early, the flags as they were before (to put back), the state we changed them in */
  private crispGrab = new Map<number, { flag: number; at: number; seq: number; from?: number; was: GameState['flags']; st: GameState }>();
  private crispCap = new Map<number, { at: number; seq: number; was: GameState['flags']; st: GameState }>();
  private crispPopFlags = new Map<number, { was: GameState['flags']; st: GameState }>();

  /* A fast, head-on hit (closing at TAG_FAST or more, most of the two balls' relative speed into each other) is sure up
     to TAG_AHEAD_FAST ticks past the snapshot: at that speed the guessed spot of the other ball would have to be off by
     most of a ball to miss. Instant's guesses run a round trip and its lead ahead (15 ticks at 60 ms with the live
     timing), so a boost into an enemy was shown as a bounce and the pop came after (scripts/fast-tag-test.ts). */
  private predictOthersTags(seq: number) {
    const ahead = seq - this.lastAck;
    if (!this.map || this.modeC || this.state.egg || this.state.phase === 'ended' || this.state.phase === 'countdown' || !this.taggingNow || this.ffaNow) return;
    const mode = this.room?.mode;
    if (mode !== 'ctf' && mode !== 'nf') return;
    const now = performance.now();
    const CARRY = BF_RED_FLAG | BF_BLUE_FLAG | BF_NEUTRAL_FLAG;
    const recent = (id: number) => now - (this.tagUndoneAt.get(id) ?? -1e9) < 1000;
    const near3 = (x: number, y: number, a: number, b: number) => {
      for (const [id, o] of this.balls) {
        if (id === a || id === b || isBigBall(id) || id === EGG_ID || !o.body.isActive()) continue;
        const q = o.body.getPosition();
        if ((q.x - x) ** 2 + (q.y - y) ** 2 < (PHYS.ballRadius * 2 + OTHERS_THIRD) ** 2) return true;
      }
      return false;
    };
    for (const [id, a] of this.balls) {
      if (id === this.you || isBigBall(id) || !a.body.isActive() || !a.alive || this.predOthers.has(id) || this.tagHold.has(id)) continue;
      /* (a flag a guess just handed it counts, with the room's grab shield from the guess) */
      const ga = this.crispGrab.get(id), shielded = a.shield || (!!ga && now - ga.at < (TIMING.grabShield / TICK_RATE) * 1000);
      if (!(a.flags & CARRY || ga) || a.flags & BF_BLAST || shielded || this.shockHeld.has(id) || this.guarded(id) || recent(id)) continue;
      const team = this.teamOf(id);
      if (!team) continue;
      const tl = this.touchUds(id, a.body, this.tuA);
      for (let k = 0; k < tl.length; k++) {
        const ud = tl[k] as { kind?: string; id?: number } | undefined;
        if (ud?.kind !== 'ball' || ud.id === undefined || ud.id === this.you) continue;
        const o = this.balls.get(ud.id);
        const ot = this.teamOf(ud.id);
        if (!o || !o.body.isActive() || !o.alive || !ot || ot === team || o.flags & BF_BLAST || this.tagHold.has(ud.id) || !ballsMeet(a.body, o.body) || this.sitWinHolds(id, ud.id, seq)) continue;
        const p = a.body.getPosition(), q = o.body.getPosition();
        const va = this.preVel.get(a.body), vb = this.preVel.get(o.body);
        const nx = p.x - q.x, ny = p.y - q.y, d = Math.hypot(nx, ny) || 1;
        const closing = (((vb?.x ?? 0) - (va?.x ?? 0)) * nx + ((vb?.y ?? 0) - (va?.y ?? 0)) * ny) / d;
        const rel = Math.hypot((vb?.x ?? 0) - (va?.x ?? 0), (vb?.y ?? 0) - (va?.y ?? 0));
        const trade = !!(a.flags & BF_HUNTER || o.flags & BF_HUNTER || o.flags & CARRY);
        /* (and neither ball's guessed path since its snapshot near a portal: others' trips aren't predicted, so the server
           may have it gone, net9) */
        const sure = !trade && ((ahead <= this.crispAhead && closing >= TAG_CLOSING) || this.crispSure(seq, closing, rel)) && !near3((p.x + q.x) / 2, (p.y + q.y) / 2, id, ud.id) && !this.portalOnPath(id) && !this.portalOnPath(ud.id);
        const at = { x: p.x + a.err.x, y: p.y + a.err.y };
        /* (too unsure to show: the server's word, both drawn as the physics has them. Holding the two where they touched
           was tried: a touch that isn't a tag on the server, a shield or a bump, drew a ball stopped and then let go,
           2 to 5 more kinks a minute per other ball in the 2 s after a carrier pop or handover, feel audit) */
        if (!sure) break;
        /* the carrier pops where it's drawn; the popper gets the room's poost; a neutral flag is the popper's now */
        /* (handed over only when the tag is certain, tagCertain; else the flag stays with the popped carrier, not drawn, until
           the server's word) */
        const hand = mode === 'nf' && !!(a.flags & BF_NEUTRAL_FLAG || ga) && this.tagCertain(id, ud.id, seq);
        if (hand) this.nfHandTo(ud.id, id, seq, now);
        for (const [bid, b] of this.balls) if (bid !== id && !isBigBall(bid) && b.body.isActive() && !flying(b.air)) poost(b.body, p.x, p.y, this.phys);
        if (this.phys.popAll) poostTagOrder(o.body, a.body, this.phys, this.room?.tm === 1);
        a.body.setActive(false);
        this.predOthers.set(id, { at: now, seq, ...at, oo: true });
        this.crispStats.pops++;
        this.tagStats.predicted++;
        this.fxSeen.set(`pop:${id}`, now);
        this.onPredictedPop?.(at.x, at.y, team);
        const to = mode === 'nf' ? (hand ? ud.id : id) : 0;
        if (ga) this.crispGrab.delete(id);
        this.crispPopFlags.set(id, this.crispSetFlags((f) => (f.carrier === id || (ga && f.i === ga.flag) ? { ...f, carrier: to } : f)));
        break;
      }
    }
  }
  private tagCertain(aId: number, bId: number, seq: number) {
    const a = this.balls.get(aId), b = this.balls.get(bId);
    if (!a || !b) return false;
    const k = Math.max(0, seq - this.lastAck);
    let unc2 = 0;
    for (const id of [aId, bId]) {
      if (id === this.you) continue;
      if (this.portalOnPath(id)) return false;
      unc2 += guessUnc(k) ** 2;
    }
    const p = a.body.getPosition(), q = b.body.getPosition(), va = this.preVel.get(a.body) ?? a.body.getLinearVelocity(), vb = this.preVel.get(b.body) ?? b.body.getLinearVelocity();
    const dx = p.x - q.x, dy = p.y - q.y, ux = vb.x - va.x, uy = vb.y - va.y, u = Math.hypot(ux, uy);
    if (u < 1e-6 || dx * ux + dy * uy <= 0) return false;
    return Math.abs(dx * uy - dy * ux) / u <= 2 * PHYS.ballRadius - Math.sqrt(unc2);
  }
  /* another ball's guessed path since its newest snapshot passes within reach of a portal's mouth */
  private portalOnPath(id: number) {
    if (id === this.you || !this.map) return false;
    const b = this.balls.get(id), s = this.snaps[this.snaps.length - 1]?.balls.get(id);
    if (!b || !s) return false;
    const q = b.body.getPosition(), fl = floorOfBody(b.body), r = PHYS.ballRadius + this.phys.portalRadius;
    const ex = q.x - s.x, ey = q.y - s.y, L = ex * ex + ey * ey;
    for (const f of this.map.features) {
      if (f.type !== 'portal' || (f.layer ?? 0) !== fl) continue;
      const t = L > 0 ? Math.max(0, Math.min(1, ((f.cx - s.x) * ex + (f.cy - s.y) * ey) / L)) : 0;
      if ((s.x + ex * t - f.cx) ** 2 + (s.y + ey * t - f.cy) ** 2 < r * r) return true;
    }
    return false;
  }
  private crispSure(seq: number, closing: number, rel: number) {
    return seq - this.lastAck <= TAG_AHEAD_FAST && closing >= TAG_FAST && closing >= rel * 0.6;
  }

  private crispFlags(id: number, flags: number) {
    const g = this.crispGrab.get(id);
    if (g) return flags | this.carryBit(g.flag);
    if (this.crispCap.has(id) || this.crispPopFlags.has(id)) return flags & ~(BF_RED_FLAG | BF_BLUE_FLAG | BF_NEUTRAL_FLAG);
    return flags;
  }

  /* the flags as the server will have them after this, on screen until its word comes */
  /* a neutral flag handed over by a guessed tag: to you (your grab, predGrab: undone like one if the server doesn't
     agree), or to the ball that popped you (crispGrab: drawn on it, undone by crispSettle) */
  /* (false: as before, the handover waits for the server; for tests) */
  nfHand = true;
  private nfHandTo(to: number, from: number, seq: number, now: number) {
    if (!this.nfHand || this.room?.mode !== 'nf' || !this.tagCertain(from, to, seq)) return;
    const flag = this.state.flags.find((x) => x.carrier === from)?.i;
    if (flag === undefined) return;
    if (to === this.you) {
      if (this.predGrab || this.iCarry) return;
      this.predGrab = { flag, at: now, from, seq };
      this.lastPredictedGrabFx = now;
      this.markGrabShown(flag, this.you, seq, now, from);
      this.onPredictedGrab?.(flag, false);
    } else if (!this.crispGrab.has(to)) {
      this.crispGrab.set(to, { flag, at: now, seq, from, was: this.state.flags, st: this.state });
      this.markGrabShown(flag, to, seq, now, from);
      /* the page hears and shows it now, as for any guessed grab (crispOthers): the server's word of it is skipped as
         shown (flushEvents), so without this a flag handed to another ball by a tag made no sound at all
 */
      this.onEvent?.({ k: 'grab', id: to, flag, hand: 1 }, false);
    }
  }
  private crispSetFlags(map: (f: GameState['flags'][number]) => GameState['flags'][number]) {
    const was = this.state.flags;
    this.state = { ...this.state, flags: was.map(map) };
    return { was, st: this.state };
  }

  private predictOthersEvents(seq: number) {
    const ahead = seq - this.lastAck;
    if (ahead > Math.max(this.crispAhead, TAG_AHEAD_FAST) || !this.map || this.modeC || this.state.egg || this.state.phase === 'ended' || this.state.phase === 'countdown') return;
    const mode = this.room?.mode;
    if (mode !== 'ctf' && mode !== 'nf') return;
    const now = performance.now();
    const CARRY = BF_RED_FLAG | BF_BLUE_FLAG | BF_NEUTRAL_FLAG;
    const carrying = (id: number, b: LocalBall) => !this.crispCap.has(id) && ((b.flags & CARRY) !== 0 || this.crispGrab.has(id));
    const recent = (id: number) => now - (this.tagUndoneAt.get(id) ?? -1e9) < 1000;
    /* tags between two other balls: the carrier popped (no Tagball, bombs, shields or guards: those wait for the server) */
    if (this.taggingNow && !this.ffaNow) for (const [id, a] of this.balls) {
      if (id === this.you || isBigBall(id) || !a.body.isActive() || !a.alive || this.predOthers.has(id)) continue;
      if (!carrying(id, a) || this.crispGrab.has(id) || a.flags & (BF_HUNTER | BF_BLAST) || a.shield || this.shockHeld.has(id) || this.guarded(id) || recent(id)) continue;
      const team = this.teamOf(id);
      if (!team) continue;
      const tl = this.touchUds(id, a.body, this.tuB);
      for (let k = 0; k < tl.length; k++) {
        const ud = tl[k] as { kind?: string; id?: number } | undefined;
        if (ud?.kind !== 'ball' || ud.id === undefined || ud.id === this.you) continue;
        const o = this.balls.get(ud.id);
        const ot = this.teamOf(ud.id);
        if (!o || !o.body.isActive() || !o.alive || !ot || ot === team || o.flags & BF_HUNTER || carrying(ud.id, o) || !ballsMeet(a.body, o.body)) continue;
        const p = a.body.getPosition(), q = o.body.getPosition();
        const va = this.preVel.get(a.body), vb = this.preVel.get(o.body);
        const nx = p.x - q.x, ny = p.y - q.y, d = Math.hypot(nx, ny) || 1;
        const closing = (((vb?.x ?? 0) - (va?.x ?? 0)) * nx + ((vb?.y ?? 0) - (va?.y ?? 0)) * ny) / d;
        if (closing < TAG_CLOSING || (ahead > this.crispAhead && !this.crispSure(seq, closing, Math.hypot((vb?.x ?? 0) - (va?.x ?? 0), (vb?.y ?? 0) - (va?.y ?? 0))))) continue;
        /* where it's drawn now: it vanishes, or comes back, from exactly here */
        const at = { x: p.x + a.err.x, y: p.y + a.err.y };
        this.poostMe(a.body);
        a.body.setActive(false);
        this.predOthers.set(id, { at: now, seq, ...at, oo: true });
        this.crispStats.pops++;
        this.fxSeen.set(`pop:${id}`, now);
        this.onPredictedPop?.(at.x, at.y, team);
        /* the flag it carried goes home (neutral flag: to the popper) */
        const g = this.crispGrab.get(id);
        if (g) this.crispGrab.delete(id);
        const to = mode === 'nf' ? ud.id : 0;
        this.crispPopFlags.set(id, this.crispSetFlags((f) => (f.carrier === id || (g && f.i === g.flag) ? { ...f, carrier: to } : f)));
        break;
      }
    }
    /* grabs and caps: a ball over a flag at home, by the room's flagRule */
    if (ahead > this.crispAhead) return;
    const lock = (this.state.flagLock ?? 0) > this.serverTickNow(now);
    for (const [id, a] of this.balls) {
      if (id === this.you || isBigBall(id) || !a.body.isActive() || !a.alive || flying(a.air) || this.predOthers.has(id)) continue;
      const team = this.teamOf(id);
      if (!team) continue;
      const p = a.body.getPosition(), R = radiusOf(a.body);
      for (const f of this.map.flags) {
        const d2 = (p.x - f.cx) ** 2 + (p.y - f.cy) ** 2;
        if (d2 >= (R + PHYS.flagRadius) ** 2 || (f.layer ?? 0) !== floorOfBody(a.body)) continue;
        const home = !this.state.flags.find((x) => x.i === f.i)?.carrier && ![...this.crispGrab.values()].some((x) => x.flag === f.i);
        if (!home) continue;
        const has = carrying(id, a);
        if (!has && (mode === 'nf' ? f.team === 0 && !lock : f.team !== team) && !this.crispGrab.has(id)) {
          this.crispGrab.set(id, { flag: f.i, at: now, seq, ...this.crispSetFlags((x) => (x.i === f.i ? { ...x, carrier: id } : x)) });
          this.crispStats.grabs++;
          this.markGrabShown(f.i, id, seq, now);
          this.onEvent?.({ k: 'grab', id, flag: f.i }, false);
        } else if (has && mode === 'ctf' && f.team === team && !this.crispGrab.has(id) && !this.crispCap.has(id) && d2 < (R + PHYS.flagRadius - 0.05) ** 2) {
          this.crispCap.set(id, { at: now, seq, ...this.crispSetFlags((x) => (x.carrier === id ? { ...x, carrier: 0 } : x)) });
          this.crispStats.caps++;
          this.fxSeen.set(`cap:${id}`, now);
          this.onEvent?.({ k: 'cap', id, team, guess: true }, false);
        }
      }
    }
  }

  /* a snapshot's word on another ball's early grab or cap: kept when it agrees, put back once it's past the tick
     without it (with a tick to spare, as for tags) */
  private crispSettle(id: number, b: LocalBall, ack: number, now: number) {
    const CARRY = BF_RED_FLAG | BF_BLUE_FLAG | BF_NEUTRAL_FLAG;
    const late = (x: { at: number; seq: number }) => now - x.at > Math.max(this.ping, 30) + 220 || ack >= x.seq + 2;
    const g = this.crispGrab.get(id);
    if (g && b.flags & CARRY) {
      this.crispGrab.delete(id);
      this.crispStats.grabOk++;
    } else if (g && (late(g) || !b.alive)) this.crispUndo(id, 'grab');
    const c = this.crispCap.get(id);
    if (c && !(b.flags & CARRY)) {
      this.crispCap.delete(id);
      this.crispStats.capOk++;
    } else if (c && late(c)) this.crispUndo(id, 'cap');
    if (!b.alive || !this.predOthers.has(id)) this.crispPopFlags.delete(id);
  }

  /* a guess the server turned down: the flags go back as they were, unless its word on them came since */
  private crispUndo(id: number, k: 'pop' | 'grab' | 'cap') {
    const e = k === 'grab' ? this.crispGrab.get(id) : k === 'cap' ? this.crispCap.get(id) : this.crispPopFlags.get(id);
    if (e && this.state === e.st) this.state = { ...this.state, flags: e.was };
    if (k === 'grab') { this.crispGrab.delete(id); this.crispStats.grabUndone++; }
    else if (k === 'cap') { this.crispCap.delete(id); this.crispStats.capUndone++; }
    else { this.crispPopFlags.delete(id); this.crispStats.popUndone++; }
  }

  /* The flag you're shown carrying before the server confirms it, if any. */
  get predictedCarry() {
    /* (not while a snapshot's holder of that flag outranks it: oneHolder) */
    if (this.predGrab && this.contested & this.carryBit(this.predGrab.flag)) return undefined;
    return this.predGrab?.flag;
  }

  /* Other balls are never drawn inside a spike or closed gate: one that reaches one waits at its edge until the
   server says whether it popped (they may have turned away in time, so we don't guess the pop itself). */
  private holdOthersAtHazards() {
    const map = this.map!;
    const R = PHYS.ballRadius;
    for (const [id, b] of this.balls) {
      if (id === this.you || isBigBall(id) || !b.body.isActive() || flying(b.air)) continue;
      const team = this.teamOf(id);
      const q = b.body.getPosition();
      const lv = layerView(map, floorOfBody(b.body));
      scan: for (let cy = Math.floor(q.y - 1); cy <= Math.floor(q.y + 1); cy++) for (let cx = Math.floor(q.x - 1); cx <= Math.floor(q.x + 1); cx++) {
        if (cx < 0 || cy < 0 || cx >= map.w || cy >= map.h) continue;
        /* (by index: no iterator and results for each of the nine cells round each ball each step) */
        const cell = lv.byCell[cy * map.w + cx] ?? NO_FEATS;
        for (let ci = 0; ci < cell.length; ci++) {
          const i = cell[ci];
          const f = map.features[i];
          const st = this.featsLatest[i]?.s ?? 0;
          const hit = f.type === 'spike' && !this.rollingHeld(id, b.flags) && (f.hole ? this.phys.holePop : !this.modeC?.ownHazards) && !rampAbove(lv, q.x, q.y, f) ? (x: number, y: number) => spikeTouch(x, y, R, f.cx, f.cy)
            : f.type === 'gate' && !(b.flags & BF_BLAST) && (st === 1 || (st === 2 && team !== TEAM_RED) || (st === 3 && team !== TEAM_BLUE)) ? (x: number, y: number) => gateTouch(x, y, R, f.x, f.y, f.diag)
            : null;
          if (!hit || !hit(q.x, q.y)) continue;
          const [hx, hy] = firstTouch(b.px, b.py, q.x, q.y, hit);
          b.body.setTransform(Vec2(hx, hy), 0);
          break scan;
        }
      }
    }
  }

  /* Rolling Bombs on a touch with your ball, by the server's rule: a touch that would pop a holder (they carry a flag,
   or the other ball has Tagball) sets theirs off instead, unless they're inside a fresh grab's shield. */
  /* Mini games (shared/ballRules.ts), as the room reads them: the host's picks, else the map's; public games always
     collide and tag (a mode's own default aside: ballRules.ts modeCollide) */
  private get collideNow(): CollideMode {
    return this.room?.private ? collideMode(this.room.settings.rules, this.mapDef) : publicCollideMode(this.mapDef);
  }
  private get taggingNow() {
    return this.room?.private ? taggingOn(this.room.settings.rules, this.mapDef) : true;
  }
  /* Jump (shared/air.ts hopOn): Space hops in this game, by the same rule as the room */
  /* Jump 3D (handover-01): the room's rule jump3d, a private game's (the room plays it only where it can) */
  get j3Now() {
    return this.oneSpace || rulesWantSpace(this.room?.private ? this.room.settings.rules : undefined);
  }
  /* (handover-01) when each other ball was first drawn past an open edge (ms) */
  private j3Off = new Map<number, number>();
  /* (handover-01) your ball is falling past an edge now (the abilities' line stands aside, ui/abilityHud.tsx) */
  j3Down = false;
  /* (handover-01) an edge fall, drawn: your ball from the predictor's signed height (sink), every other ball, whose
     height the wire holds a hair over 0, fading out from the moment it is past the floor's edge over the time a fall
     to the pop takes (1 tile from rest at the Space's gravity, space/mod.rs GRAVITY 29.353: 0.26 s) */
  private j3FallView(out: BallView[], now: number) {
    const grid = this.map?.grid;
    this.j3Down = false;
    for (const bv of out) {
      if (bv.id === this.you) {
        const h = this.rp?.j3Height(bv.id);
        if (h !== null && h !== undefined && h < 0) { bv.sink = Math.min(1, -h); bv.fk = bv.sink; bv.fade = 1 - 0.65 * bv.fk; this.j3Down = true; }
        continue;
      }
      const off = !!grid && bv.z > 0 && !((grid[Math.floor(bv.y)]?.[Math.floor(bv.x)] ?? ' ') !== ' ' && bv.x >= 0 && bv.y >= 0);
      if (!off) { this.j3Off.delete(bv.id); continue; }
      const t0 = this.j3Off.get(bv.id) ?? (this.j3Off.set(bv.id, now), now);
      bv.fk = Math.min(1, (now - t0) / 261);
      bv.fade = 1 - 0.65 * bv.fk;
    }
  }
  /* Ball shape (shared/shapes.ts shapeFor): the shape everyone plays, by the same rule as the room */
  get shapeNow() {
    return shapeFor(this.room?.private ? this.room.settings.rules : undefined, this.mapDef);
  }
  /* Box movement (shared/boxy.ts boxyOn), by the same rule as the room */
  get boxyNow() {
    return boxyOn(this.room?.private ? this.room.settings.rules : undefined, this.mapDef);
  }
  /* Wall jump (shared/wallJump.ts): as the room says it plays (RoomInfo.wj), so a room built before it predicts right */
  get wallJumpNow() {
    return !!this.room?.wj;
  }
  get hopNow() {
    return hopOn(this.room?.private ? this.room.settings.rules : undefined, this.mapDef, !!this.map?.gravity);
  }
  /* air tags (shared/air.ts airTagsOn), as the room reads them */
  private get airTagsNow() {
    return airTagsOn(this.room?.private ? this.room.settings.rules : undefined, this.mapDef);
  }
  /* free for all (shared/ballRules.ts): teammates tag each other too */
  private get ffaNow() {
    return !!this.room?.private && ffaOn(this.room.settings.rules);
  }

  private predictBlastTouches(seq: number, replay: boolean) {
    if (this.serverEvents) return;
    const me = this.balls.get(this.you);
    /* (in the air too: air tags, ballsMeet says which balls meet) */
    if (!me || !me.body.isActive()) return;
    /* tagging off: no touch sets a bomb off */
    if (!this.taggingNow) return;
    const CARRY = BF_RED_FLAG | BF_BLUE_FLAG | BF_NEUTRAL_FLAG;
    const myTeam = this.teamOf(this.you);
    const myCarry = this.iCarry;
    const myShield = me.shield || (this.predGrab !== null && performance.now() - this.predGrab.at < (TIMING.grabShield / TICK_RATE) * 1000);
    const tl = this.touchUds(this.you, me.body, this.tuC);
    for (let k = 0; k < tl.length; k++) {
      const ud = tl[k] as { kind?: string; id?: number } | undefined;
      if (ud?.kind !== 'ball' || ud.id === undefined) continue;
      const ob = this.balls.get(ud.id);
      const team = this.teamOf(ud.id);
      /* (free for all: teammates too; a neutral map ball, team 0, sets off nobody's bomb: shared/spares.ts) */
      if (!ob || !ob.body.isActive() || (team === myTeam && !this.ffaNow) || team === 0) continue;
      if (!ballsMeet(me.body, ob.body)) continue;
      const iHunt = (me.flags & BF_HUNTER) !== 0, theyHunt = (ob.flags & BF_HUNTER) !== 0;
      if (me.flags & BF_BLAST && (myCarry || theyHunt) && !myShield) this.predictBlast(this.you, seq, replay);
      if (ob.flags & BF_BLAST && ((ob.flags & CARRY) !== 0 || iHunt) && !ob.shield) this.predictBlast(ud.id, seq, replay);
    }
  }

  /* An item Bomb of yours (shared/items.ts): every other ball near you, teammates too, pushed with the Rolling Bomb's
     falloff out to ITEM_BOMB_RADIUS, as the room does (Room.itemUsed); the server's word replaces it within a round trip */
  private predictItemBomb(body: Body, replay: boolean) {
    /* (your own Item key: sure, as your Space bomb) */
    if (this.serverEvents && !this.bombGuess) return;
    const c = body.getPosition();
    const fl = floorOfBody(body);
    for (const [oid, o] of this.balls) {
      if (isBigBall(oid) || oid === EGG_ID || oid === this.you || !o.body.isActive() || flying(o.air) || isFrozen(o.body) || floorOfBody(o.body) !== fl) continue;
      const p = o.body.getPosition();
      const dx = p.x - c.x, dy = p.y - c.y, d = Math.hypot(dx, dy);
      if (d > ITEM_BOMB_RADIUS) continue;
      const k = this.phys.blastImpulse * (1 - d / ITEM_BOMB_RADIUS);
      const v = o.body.getLinearVelocity();
      o.body.setLinearVelocity(Vec2(v.x + (d > 1e-4 ? dx / d : 0) * k, v.y + (d > 1e-4 ? dy / d : -1) * k));
    }
    if (!replay && performance.now() - (this.fxSeen.get(`blast:${this.you}`) ?? -1e9) > 1500) {
      this.fxSeen.set(`blast:${this.you}`, performance.now());
      this.onEvent?.({ k: 'blast', id: this.you, x: c.x, y: c.y }, false);
    }
  }

  /* Your Slow-mo going off: the enemies near you are slowed with the room's rule; spent until the next snapshot says
     otherwise (a replay from it sets it off again, as the room did) */
  private predictSlow(body: Body, replay: boolean) {
    this.slowHeld.delete(this.you);
    const c = body.getPosition();
    const hit = slowAround(this.world!, c.x, c.y, this.teamOf(this.you), floorOfBody(body));
    if (!replay && performance.now() - (this.fxSeen.get(`slowmo:${this.you}`) ?? -1e9) > 1500) {
      this.fxSeen.set(`slowmo:${this.you}`, performance.now());
      this.onEvent?.({ k: 'slowmo', id: this.you, x: c.x, y: c.y, hit }, false);
    }
  }

  /* A Rolling Bomb going off: every other ball nearby, teammates and enemies, is pushed (the holder keeps their line),
   with the server's exact falloff. Each replay sets it off again where its touch comes; the server's word replaces it
   within a round trip. */
  /* (set while your own Space or Item key fires: guessed with BOMB_GUESS, as the room fires it on that tick) */
  private ownFire = false;
  private predictBlast(id: number, seq: number, replay: boolean) {
    if (this.serverEvents && !(this.bombGuess && this.ownFire && id === this.you)) return;
    if (this.blastUsedAt.has(id)) return;
    const holder = this.balls.get(id);
    if (!holder) return;
    this.blastUsedAt.set(id, seq);
    /* spent: no bomb look, no gate pass (the next snapshot puts it back for a replay, which sets it off again) */
    holder.flags &= ~BF_BLAST;
    const c = holder.body.getPosition();
    const team = this.teamOf(id);
    /* (powers hook) a Freeze Bomb freezes the enemies near it solid instead of pushing them */
    if (holder.flags & BF_FREEZE) { holder.flags &= ~BF_FREEZE; freezeAround(this.world!, c.x, c.y, team, floorOfBody(holder.body)); if (!replay) this.onEvent?.({ k: 'freeze', id, x: c.x, y: c.y }, false); return; }
    /* (powers hook) a Shock paralyzes them instead (keys off, gliding on), with the server's rule */
    if (this.shockHeld.has(id)) {
      const hit = shockAround(this.world!, c.x, c.y, team, floorOfBody(holder.body));
      if (!replay && performance.now() - (this.fxSeen.get(`shock:${id}`) ?? -1e9) > 1500) {
        this.fxSeen.set(`shock:${id}`, performance.now());
        this.onEvent?.({ k: 'shock', id, x: c.x, y: c.y, hit }, false);
      }
      return;
    }
    for (const [oid, o] of this.balls) {
      if (isBigBall(oid) || oid === id || !o.body.isActive() || flying(o.air) || isFrozen(o.body) || floorOfBody(o.body) !== floorOfBody(holder.body)) continue;
      const p = o.body.getPosition();
      const dx = p.x - c.x, dy = p.y - c.y, d = Math.hypot(dx, dy);
      if (d > this.phys.blastRadius) continue;
      const k = this.phys.blastImpulse * (1 - d / this.phys.blastRadius);
      const v = o.body.getLinearVelocity();
      o.body.setLinearVelocity(Vec2(v.x + (d > 1e-4 ? dx / d : 0) * k, v.y + (d > 1e-4 ? dy / d : -1) * k));
    }
    if (!replay && performance.now() - (this.fxSeen.get(`blast:${id}`) ?? -1e9) > 1500) {
      this.fxSeen.set(`blast:${id}`, performance.now());
      this.onEvent?.({ k: 'blast', id, x: c.x, y: c.y }, false);
    }
  }

  /* Bombs: any ball touching a live bomb sets it off here at once, with the server's exact push. Your own touch always
     counts; someone else's only within TAG_AHEAD ticks of their last snapshot, where their guessed path is trusted
     (as for tags). Every replay finds the touch again, so a wrong guess is gone with the next snapshot, and a bomb an
     enemy sets off next to you no longer throws your ball a whole round trip late. */
  /* (strict, with server events: only a bomb no other ball is near, BOMB_SURE tiles past its trigger, which no one else
     could have set off first on the server, and another ball's touch only within TAG_AHEAD of its last snapshot, as
     before) */
  bombEdgeRule = BOMB_EDGE_RULE;
  private bombEdgeAt(seq: number) {
    return this.bombEdgeRule === 'none' ? 0 : this.bombEdgeRule === 'fixed' ? BOMB_EDGE : guessUnc(Math.max(0, seq - this.lastAck));
  }
  /* launch-jump (server-rs launchjump.rs; a room that says RoomInfo.gf 7 or more): your ball launched along a way whose
     y part is uy, at least UP_MIN up, from outside the launch's reach (cx, cy, reach) the tick before (it was at
     px, py), gets its jumps back as a Grapple rope caught above gives them (JumpState air, and the map's count's) */
  private launchJump(uy: number, px: number, py: number, cx: number, cy: number, reach: number) {
    if ((this.room?.gf ?? 0) < 7 || !this.map?.gravity || uy > -LAUNCH_UP_MIN) return;
    if ((px - cx) ** 2 + (py - cy) ** 2 < reach ** 2) return;
    this.jump.air = true;
    this.jump.an = 0;
  }
  private bombsFired = new Set<number>();
  private predictBombs(seq: number, replay: boolean, strict = false) {
    if (this.serverEvents && !strict) return;
    const map = this.map!;
    const R = PHYS.ballRadius;
    const fired = this.bombsFired;
    fired.clear();
    const othersOk = seq - this.lastAck <= TAG_AHEAD;
    for (const id of this.balls.keys()) {
      const b = this.balls.get(id)!;
      if ((id !== this.you && !othersOk) || isBigBall(id) || !b.body.isActive() || flying(b.air)) continue;
      const q = b.body.getPosition();
      const lv = layerView(map, floorOfBody(b.body));
      for (let cy = Math.floor(q.y - 1); cy <= Math.floor(q.y + 1); cy++) for (let cx = Math.floor(q.x - 1); cx <= Math.floor(q.x + 1); cx++) {
        if (cx < 0 || cy < 0 || cx >= map.w || cy >= map.h) continue;
        for (const i of lv.byCell[cy * map.w + cx] ?? NO_FEATS) {
          const f = map.features[i];
          if (f.type !== 'bomb' || !this.featsLatest[i]?.s) continue;
          const used = this.bombUsedAt.get(i);
          if (used !== undefined && used !== seq) continue;
          if ((q.x - f.cx) ** 2 + (q.y - f.cy) ** 2 >= PHYS.bombTrigger ** 2) continue;
          /* (strict: another ball only when well inside the trigger: by how far off its guessed place may be this far
             past its last snapshot, guessUnc; BOMB_EDGE_RULE) */
          if (strict && id !== this.you && (q.x - f.cx) ** 2 + (q.y - f.cy) ** 2 >= (PHYS.bombTrigger - this.bombEdgeAt(seq)) ** 2) continue;
          if (fired.has(i)) continue;
          if (strict && this.bombContested(id, f)) continue;
          fired.add(i);
          const first = used === undefined;
          this.bombUsedAt.set(i, seq);
          for (const oid of this.balls.keys()) {
            const o = this.balls.get(oid)!;
            if (isBigBall(oid) || !o.body.isActive() || flying(o.air) || isFrozen(o.body) || floorOfBody(o.body) !== (f.layer ?? 0)) continue;
            const p = o.body.getPosition();
            const dx = p.x - f.cx, dy = p.y - f.cy, d = Math.hypot(dx, dy);
            if (d > PHYS.bombRadius) continue;
            const k = PHYS.bombImpulse * (1 - d / PHYS.bombRadius);
            const v = o.body.getLinearVelocity();
            o.body.setLinearVelocity(Vec2(v.x + (d > 1e-4 ? dx / d : 0) * k, v.y + (d > 1e-4 ? dy / d : -1) * k));
            /* (launch-jump: your own ball thrown up gets its jumps back, server-rs launchjump.rs) */
            if (oid === this.you) this.launchJump(d > 1e-4 ? dy / d : -1, o.px, o.py, f.cx, f.cy, PHYS.bombTrigger);
          }
          /* the touch is found afresh after every snapshot, so the effect goes by when it last played (a bomb is off
             for at least a second after it goes) */
          if (!replay && first && performance.now() - (this.fxSeen.get(`bomb:${i}`) ?? -1e9) > 900) {
            this.fxSeen.set(`bomb:${i}`, performance.now());
            this.onPredictedBomb?.(f.cx, f.cy);
          }
        }
      }
    }
  }

  /* Bombs wait for the server (shared/serverEventsLive.ts): a ball touching a live bomb is held where it first touched
     (its speed kept, while it's coming in) until the server's word, which pushes it from there. Rolling on through the bomb instead (as far as
     the update takes to come, about a tile at a blast's speed) drew a ball thrown into a second bomb flying past it and
     then pulled back: scripts/lag-test.ts bomb at 80 ms drew the flight 17% too far. Others only as far past their last
     snapshot as bombs were ever guessed for them (TAG_AHEAD). */
  /* another ball (an enemy only, with `foes`) within `d` tiles of a point, past the touching distance */
  private nearOthers(f: { cx: number; cy: number }, d: number, foes = false) {
    const r = (PHYS.ballRadius * 2 + d) ** 2, mine = this.teamOf(this.you);
    for (const [id, o] of this.balls) {
      if (id === this.you || isBigBall(id) || id === EGG_ID || !o.body.isActive() || (foes && this.teamOf(id) === mine)) continue;
      const p = o.body.getPosition();
      if ((p.x - f.cx) ** 2 + (p.y - f.cy) ** 2 < r) return true;
    }
    return false;
  }
  private bombContested(id: number, f: { cx: number; cy: number }) {
    const near = (PHYS.bombTrigger + BOMB_SURE) ** 2;
    for (const [oid, o] of this.balls) {
      if (oid === id || isBigBall(oid) || oid === EGG_ID || !o.body.isActive() || flying(o.air)) continue;
      const p = o.body.getPosition();
      if ((p.x - f.cx) ** 2 + (p.y - f.cy) ** 2 < near) return true;
    }
    return false;
  }
  private holdAtBombs(seq: number) {
    const map = this.map!;
    const T = PHYS.bombTrigger;
    const othersOk = seq - this.lastAck <= TAG_AHEAD;
    for (const [id, b] of this.balls) {
      if ((id !== this.you && !othersOk) || isBigBall(id) || id === EGG_ID || !b.body.isActive() || flying(b.air)) continue;
      const q = b.body.getPosition();
      const lv = layerView(map, floorOfBody(b.body));
      scan: for (let cy = Math.floor(q.y - 1); cy <= Math.floor(q.y + 1); cy++) for (let cx = Math.floor(q.x - 1); cx <= Math.floor(q.x + 1); cx++) {
        if (cx < 0 || cy < 0 || cx >= map.w || cy >= map.h) continue;
        for (const i of lv.byCell[cy * map.w + cx] ?? NO_FEATS) {
          const f = map.features[i];
          if (f.type !== 'bomb' || !this.featsLatest[i]?.s || (q.x - f.cx) ** 2 + (q.y - f.cy) ** 2 >= T * T) continue;
          /* (one set off here this tick, BOMB_GUESS, has pushed it already) */
          if (this.bombUsedAt.get(i) === seq) continue;
          /* (only coming in: a ball the server's word already pushed out of it rolls on) */
          const v = b.body.getLinearVelocity();
          if (v.x * (f.cx - q.x) + v.y * (f.cy - q.y) <= 0) continue;
          const [hx, hy] = firstTouch(b.px, b.py, q.x, q.y, (x, y) => (x - f.cx) ** 2 + (y - f.cy) ** 2 < T * T);
          b.body.setTransform(Vec2(hx, hy), b.body.getAngle());
          break scan;
        }
      }
    }
  }

  /* Your ball's poost off a ball you popped by touch: the server's push (shared poost, the same for a carrier's pop
     and a Tagball pop), so the bounce shows at once with nothing to correct. */
  private poostMe(popped: Body) {
    const me = this.balls.get(this.you);
    if (!me || !me.body.isActive() || flying(me.air)) return;
    const c = popped.getPosition();
    poost(me.body, c.x, c.y, this.phys);
    if (this.phys.popAll) poostTagOrder(me.body, popped, this.phys, this.room?.tm === 1);
  }

  /* Tags: touching an enemy carrier (or anyone, with Tagball) pops them here at once; same rules as the server. */
  /* a carrier with a bodyguard (GameState.guards: carrier, guard, ...) */
  private guarded(id: number) {
    const g = this.state.guards;
    if (!g) return false;
    for (let i = 0; i < g.length; i += 2) if (g[i] === id) return true;
    return false;
  }
  private predictTags(seq: number, replay: boolean) {
    /* only as it happens: a guess already made stays until the server answers, and replays don't start new ones */
    if (replay) return;
    /* tagging off (shared/ballRules.ts): touches pop nobody */
    if (!this.taggingNow) return;
    const me = this.balls.get(this.you);
    /* (in the air too: air tags, ballsMeet says which balls meet) */
    if (!me || !me.body.isActive()) return;
    /* (portal-sit-2's window: over after 30 ticks, or once the two centres are more than 2 tiles apart) */
    const sb = this.sitBack, sp = sb && this.balls.get(sb.id)?.body.getPosition(), mp = me.body.getPosition();
    if (sb && (!sp || seq >= sb.until || (sp.x - mp.x) ** 2 + (sp.y - mp.y) ** 2 > 4)) this.sitBack = null;
    const now = performance.now();
    const recent = (id: number) => now - (this.tagUndoneAt.get(id) ?? -1e9) < 1000;
    const myTeam = this.teamOf(this.you);
    const CARRY = BF_RED_FLAG | BF_BLUE_FLAG | BF_NEUTRAL_FLAG;
    /* the same shield as the server: a fresh carrier can't be popped for a moment */
    const myShield = me.shield || (this.predGrab !== null && now - this.predGrab.at < (TIMING.grabShield / TICK_RATE) * 1000);
    const tl = this.touchUds(this.you, me.body, this.tuD);
    for (let k = 0; k < tl.length; k++) {
      const ud = tl[k] as { kind?: string; id?: number } | undefined;
      if (ud?.kind !== 'ball' || ud.id === undefined) continue;
      const ob = this.balls.get(ud.id);
      const team = this.teamOf(ud.id);
      /* a neutral map ball (team 0, shared/spares.ts): it pops nobody, and pops like an enemy carrier when it holds a flag */
      const neutral = team === 0 && !!this.players.get(ud.id)?.spare;
      /* (free for all, shared/ballRules.ts: teammates too) */
      if (!ob || !ob.body.isActive() || (team === myTeam && !neutral && !this.ffaNow) || (team === 0 && !neutral)) continue;
      if (!ballsMeet(me.body, ob.body) || this.sitBack?.id === ud.id || this.sitWinHolds(this.you, ud.id, seq)) continue;
      const iHunt = !!(me.flags & BF_HUNTER), theyHunt = !!(ob.flags & BF_HUNTER);
      const iCarry = this.iCarry, theyCarry = !!(ob.flags & CARRY);
      let popThem = false, popMe = false;
      if (iHunt && theyHunt) popThem = popMe = true;
      else if (iHunt) { popThem = true; popMe = iCarry; }
      else if (theyHunt) { popMe = true; popThem = theyCarry; }
      else { popThem = theyCarry; popMe = iCarry; }
      if (neutral) popMe = false;
      const theyPop = popThem && !(ob.flags & BF_BLAST);
      /* a Rolling Bomb saves whoever this touch would have popped (the server sets it off) */
      /* (a flag handed over by a guess comes with the room's grab shield: TIMING.grabShield from the guess) */
      const fresh = this.crispGrab.get(ud.id);
      const theirShield = ob.shield || (!!fresh && now - fresh.at < (TIMING.grabShield / TICK_RATE) * 1000);
      if (ob.flags & BF_BLAST || theirShield || recent(ud.id)) popThem = false;
      /* Bodyguards (shared/teamMech.ts): a guarded carrier's guard pops instead, so it waits for the server */
      if (this.guarded(ud.id)) popThem = false;
      if (this.guarded(this.you)) popMe = false;
      if (me.flags & BF_BLAST || myShield || recent(this.you)) popMe = false;
      if (!popThem && !popMe) continue;
      /* How sure the guess is. Their spot is extrapolated from the last snapshot, so it's only trusted close to it
         (TAG_AHEAD ticks: measured 0.5% wrong at 100 ms ping, about 10% beyond); a glancing touch could be a miss. */
      const p = ob.body.getPosition(), q = me.body.getPosition();
      const va = this.preVel.get(me.body), vb = this.preVel.get(ob.body);
      const nx = p.x - q.x, ny = p.y - q.y, d = Math.hypot(nx, ny) || 1;
      const rvx = (va?.x ?? 0) - (vb?.x ?? 0), rvy = (va?.y ?? 0) - (vb?.y ?? 0);
      const closing = (rvx * nx + rvy * ny) / d;
      /* (shared/crispEventsLive.ts: a fast head-on hit is sure further past the snapshot, crispSure) */
      /* (shared/serverEventsLive.ts: never; the server's word pops, the other ball held at the touch till then) */
      /* (TAG_GUESS_ON: as before for tags with your ball, the rest of the events still waiting) */
      const sure = (!this.serverEvents || this.tagGuess) && ((seq - this.lastAck <= TAG_AHEAD && closing >= TAG_CLOSING) || (this.crispOn && this.crispSure(seq, closing, Math.hypot(rvx, rvy))));
      if (popThem) {
        /* where it's drawn now: it vanishes, waits or comes back from exactly here */
        const at = { x: p.x + ob.err.x, y: p.y + ob.err.y };
        if (this.tagStats.log.length < 5000) this.tagStats.log.push({ id: ud.id, closing, ahead: seq - this.lastAck, head: closing / (Math.hypot(rvx, rvy) || 1), res: 0, sure });
        if (sure) {
          /* the server pushes the popper off the popped ball (shared poost); not when this touch pops you too */
          if (!popMe) this.poostMe(ob.body);
          /* (a carrier's pop, or any in Classic, pushes every ball near, Room.pop explode: the others too, as
             predictOthersTags does; leaving them out drew them corrected just after, "jitteriness after each NF handoff") */
          if (this.serverEvents && (theyCarry || this.phys.popAll)) for (const [bid, b] of this.balls) if (bid !== ud.id && bid !== this.you && !isBigBall(bid) && b.body.isActive() && !flying(b.air)) poost(b.body, p.x, p.y, this.phys);
          ob.body.setActive(false);
          this.tagHold.delete(ud.id);
          this.predOthers.set(ud.id, { at: now, seq, ...at });
          this.lastTagAt = now;
          this.tagStats.predicted++;
          this.fxSeen.set(`pop:${ud.id}`, now);
          this.onPredictedPop?.(p.x, p.y, team, true);
          /* Neutral flag: popping its carrier by touch hands it to you, as the room does (Room.pop), shown with the pop */
          if (!popMe && ob.flags & BF_NEUTRAL_FLAG) this.nfHandTo(this.you, ud.id, seq, now);
        } else if (!this.tagHold.has(ud.id)) {
          /* too unsure to show the pop: hold them where you touched them until the server answers, so they don't
             roll off and then pop somewhere else */
          this.tagHold.set(ud.id, { at: now, seq, ...at });
          this.tagStats.held++;
        }
      }
      if (popMe && sure && !this.predPop && !this.invincible) {
        /* (Neutral flag: theirs now, drawn on them at once) */
        if (!theyPop && this.myFlags & BF_NEUTRAL_FLAG) this.nfHandTo(ud.id, this.you, seq, now);
        this.predPop = { at: now, seq, tag: true, x: q.x + me.err.x, y: q.y + me.err.y };
        me.body.setActive(false);
        this.tagStats.selfPredicted++;
        this.lastPredictedPopFx = now;
        this.fxSeen.set(`pop:${this.you}`, now);
        this.onPredictedPop?.(q.x, q.y, myTeam, true);
        return;
      }
    }
  }

  /* Sends one input per server tick. The input clock follows the server's measured tick rate, a little ahead of it
   (half the round trip plus a tuned margin), so each input reaches the server just before the tick that uses it. */
  /* Snapshots wait here for the next frame (shared/clientPerfLive.ts SNAP_PER_FRAME): when two or more arrive between
     frames (a slow computer, a bunched delivery) only the newest is reconciled and replayed, the rest kept as stale
     ones are in a bunch (their moved props). The frame draws the same either way: it comes after them all. */
  /* (shared/skipReachLive.ts: the skip ignores a fresh key guess for a ball out of your ball's reach this window) */
  skipReach = SKIP_REACH_ON;
  /* snapshots that agree with prediction skip the rewind and replay (game/replaySkip.ts, REPLAY_SKIP) */
  readonly skip = new ReplaySkip();
  /* the game state, players and room the last full reconcile saw: a new one needs a full reconcile */
  private skipSeen: unknown[] = [];
  /* the features' states (featsLatest) change in place: a count of the changes, for the same check */
  private featsVer = 0;
  /* the keys guessed for the other balls at the last step (guessOthers), by ball: the replay skip checks a replay would
     guess the same (replaySkip.ts) */
  private lastGuess = new Map<number, number>();
  private snapDue: Snap | null = null;
  /* (SNAP_BACKLOG) when a frame last came over SNAP_BACKLOG_MS after the one before (0: not yet; a hidden tab's steps,
     which run on the room's messages, and a page away over a second don't count); the switch per client for tests
     (scripts/snap-backlog-test.ts) */
  snapBacklog = SNAP_BACKLOG;
  /* (SNAP_BACKLOG_BEFORE, per client for tests: scripts/snap-stall-test.ts) */
  snapBefore = SNAP_BACKLOG_BEFORE;
  /* (HITCH_ONCE, per client for tests: scripts/pred-spiral-test.ts; the ticks it has skipped) */
  hitchOnce = HITCH_ONCE;
  hitchSkipped = 0;
  private hitchSteps = 0;
  /* (the newest input put on the socket: a key change, a heartbeat or a bundle) */
  private wireSeq = 0;
  private slowAt = 0;
  /* (GC_NET) the steady round trip frame() last worked out, and the history and ping it came from */
  private rttOf: number[] | null = null;
  private rttPing = -1;
  private rttMid = 0;
  /* (game/frameRate.ts) a frame the 30 fps lock doesn't draw: a snapshot that came waits for the next drawn one, so the
     replay runs once a drawn frame, from the newest (Play sets it for that frame) */
  snapHold = false;
  private takeSnap() {
    const snap = this.snapDue;
    if (!snap) return;
    this.snapDue = null;
    const r0 = performance.now();
    this.reconcile(snap);
    const rMs = performance.now() - r0;
    
    this.predMs += rMs;
  }

  frame(now: number, keys: number) {
    /* (Add ping, game/simLink.ts: what came due since the last timer goes before this frame's step) */
    if (SIM.on) SIM.pump();
    if (ADAPTIVE) this.stallSeen.beat(performance.now());
    /* (clientPerfLive.ts SNAP_AFTER_STEP: a snapshot of a tick prediction hasn't stepped to yet is taken after this
       frame's steps, which usually reach it, so its match can skip the replay instead of always rewinding: 'ahead') */
    /* (SNAP_BACKLOG_BEFORE: one that waited for SNAP_BACKLOG is taken before them, as it would have been on arrival: a
       slow frame steps several ticks, and after them its replay corrected ticks the room had already run, drawn) */
    const later = SNAP_AFTER_STEP && !!this.snapDue && this.snapDue.ack > this.simSeq && !(this.snapBefore && !SNAP_PER_FRAME) && this.predict && !this.light && this.clock.ready && !this.frozenAt;
    if (!later && !this.snapHold) this.takeSnap();
    if (this.lastFrame && now - this.lastFrame > SNAP_BACKLOG_MS && now - this.lastFrame < 1000 && !(typeof document !== 'undefined' && document.hidden)) this.slowAt = now;
    /* Time never runs back here. A key's step runs at the key's own time (pages/Play.tsx inputNow), and the next
       animation frame's timestamp is its vsync, which comes before that when the key lands between the vsync and the
       frame's callbacks: a negative dt ran the blends below backwards (a correction swinging the other way and
       growing) and stepped the drawn moment back. Measured, scripts/tick-jitter-test.ts inputnow: others' kinks 265 to
       1000 a minute per ball at 35 to 80 ms; with this, under 1. */
    if (now < this.lastFrame) now = this.lastFrame;
    /* a page that was away (frozen, or a stall over WAKE.gap ms): start over from the next snapshot (wake) */
    if (this.wakeResync && this.lastFrame && now - this.lastFrame > WAKE.gap) this.startOver();
    /* (a hidden tab's longest wait between steps, wake) */
    if (this.hiddenAt && this.lastFrame) this.hiddenGap = Math.max(this.hiddenGap, now - this.lastFrame);
    const dt = this.lastFrame ? now - this.lastFrame : 16;
    this.lastFrame = now;
    if (!this.clock.ready) return;
    /* paused: no inputs, no steps; the field holds where it is */
    if (this.frozenAt) return;
    /* the game is over and the room holds every ball still (shared/endHold.ts): no keys, no steps (view draws the room's
       word); inputs still go out, so the clock and the room's count of them run on into the next game */
    const still = this.endStill;
    if (still) keys = 0;
    /* the drawn moment runs at the server's rate and drifts toward the clock estimate, never jumping for small changes */
    const want = this.clock.now(now);
    if (this.viewTick) this.viewTick += dt * this.clock.rate;
    if (!this.viewTick || Math.abs(want - this.viewTick) > SLEW_SNAP) this.viewTick = want;
    else {
      const step = dt * this.clock.rate * SLEW;
      this.viewTick += Math.max(-step, Math.min(step, (want - this.viewTick) * Math.min(1, dt / 250)));
    }
    /* lead from a steady round trip (the median of the last few), so one slow ping doesn't shift it */
    /* (clientPerfLive.ts GC_NET: worked out again only when a ping comes, once a second, not every frame) */
    let rtt: number;
    if (GC_NET && this.rttOf === this.pingHistory && this.rttPing === this.ping) rtt = this.rttMid;
    else {
      const recent = this.pingHistory.slice(-7).sort((a, b) => a - b);
      rtt = recent.length ? recent[recent.length >> 1] : this.ping;
      this.rttOf = this.pingHistory;
      this.rttPing = this.ping;
      this.rttMid = rtt;
    }
    /* (PHASE_SET: the longest of the last 7 round trips, once three are in, or one or two all under half the limit (a
       game in this tab sets within a second); before, a round trip reads as none) */
    if (this.phaseTune.on) {
      const h = this.pingHistory;
      let most = 0;
      for (let i = Math.max(0, h.length - 7); i < h.length; i++) most = Math.max(most, h[i]);
      this.phaseRtt = h.length >= 3 || (h.length && most <= this.phaseTune.rtt / 2) ? most : Infinity;
    }
    const leadWant = Math.max(-40, (Math.max(rtt, 10) / 2) * this.clock.rate + 1 + this.leadAdj);
    if (!this.lead || Math.abs(leadWant - this.lead) > SLEW_SNAP) this.lead = leadWant;
    else {
      const step = dt * this.clock.rate * SLEW;
      this.lead += Math.max(-step, Math.min(step, (leadWant - this.lead) * Math.min(1, dt / 250)));
    }
    /* (clientPerfLive.ts PHASE_SET: the input clock moved within its tick, phaseNote; eased) */
    if (this.phaseLead !== this.phaseWant) {
      const step = dt * this.clock.rate * this.phaseTune.rate, was = this.phaseLead;
      this.phaseLead += Math.max(-step, Math.min(step, this.phaseWant - this.phaseLead));
      /* (your ball's drawn moment moves with it, as the field's does: left to the timeline's 1% it trailed the move for
         about a second, and a key pressed then showed a frame or two late) */
      if (this.drawDisp) this.drawDisp += this.phaseLead - was;
    }
    let target = this.viewTick + this.lead + this.phaseLead;
    /* (shared/settleLive.ts PAST_NEAR: with PAST_STRICT the page rests with no whole tick to spare, the room having run
       every input numbered so far. On a room whose ticks come unevenly the next one can then run before its input is
       sent: a late input, and the snapshot of a tick the page hasn't stepped moves your ball a tick on at once. So
       when the next input's time to spare, by the clock, is under what the clock itself has jumped by lately, the
       lead goes up a tick at once and stays up as after a late input (onSnapshot trims it later). A steady room's clock
       jumps by less than PAST_NEAR_MIN, and nothing changes there.) */
    /* (PAST_NEAR: the trim has taken the lead below where the rule started: it starts afresh) */
    if (this.leadAdj < this.nearAdj) this.nearAdj = Infinity;
    /* (Instant only with next to no ping, measured (three pings in), where its late inputs were: at 5 and 15 ms on the live trace its own ball
       had none to mend and the extra tick drew other balls further ahead, others-smooth-test jerks 189 to 210 and 213 to
       253 a minute a ball) */
    if (this.pastStrict && this.pastNear > 0 && this.lastAck && this.seq === this.lastAck && this.seqTick && this.lead && now - this.nearAt > 500 && this.leadAdj < this.nearAdj + PAST_NEAR_STEPS && (this.netcode !== 'classic' || (this.pingHistory.length >= 3 && rtt < PAST_NEAR_INSTANT_RTT))) {
      /* (the next input goes out at the first frame the input clock has passed its tick; it is run at tick seq + 1 +
         seqTick; the clock reads a snapshot's way behind the room, and the input takes the way up) */
      const dtF = Math.max(0.05, dt * this.clock.rate), wait = Math.max(0, Math.ceil((this.inputTick + 1 - target) / dtF)) * dtF;
      const spare = this.seqTick + this.seq + 1 - (want + wait + rtt * this.clock.rate);
      if (this.clock.jump >= PAST_NEAR_MIN && spare < Math.min(PAST_NEAR_MAX, this.pastNear * this.clock.jump)) {
        this.nearAt = now;
        this.nears++;
        if (this.nearAdj === Infinity) this.nearAdj = this.leadAdj;
        this.leadAdj = Math.min(12, this.leadAdj + 1);
        this.lead += 1;
        target += 1;
        this.calmSince = this.starvedAt = now;
      }
    }
    /* at most 200 ms extra: a rarer, longer stall coasts (view) rather than holding everyone further back */
    const need = Math.max(this.interpMs * this.clock.rate, Math.min(12, this.lateP95 + 1));
    /* with hysteresis: up at once, down only after DELAY_HOLD ms that never needed more, so a jittery link settles on
       one delay instead of breathing with every burst (each change is a slow-motion or fast-forward stretch) */
    if (need >= this.delayHeld || now - this.delayHeldAt > DELAY_HOLD) {
      if (need >= this.delayHeld) this.delayHeldAt = now;
      else this.delayHeldAt = now - DELAY_HOLD / 2;
      this.delayHeld = need;
    }
    const delayWant = this.delayHeld;
    if (!this.interpDelay) this.interpDelay = delayWant;
    else {
      const step = dt * this.clock.rate * SLEW;
      this.interpDelay += Math.max(-step, Math.min(step, (delayWant - this.interpDelay) * Math.min(1, dt / 250)));
    }
    this.presentTick = this.viewTick + Math.max(1, this.lead);
    if (!this.inputTick || Math.abs(target - this.inputTick) > 40) this.inputTick = Math.floor(target) - 1;
    /* (clientPerfLive.ts HITCH_ONCE: a frame that stalled left more ticks to number than a frame ever has. They are
       numbered now, all at once, with the keys the room last heard (what it ran them with), before the check below.
       Numbered 8 a frame instead, the check ran first on a number that was still a stall behind, found the room past
       it and restarted the numbers just ahead of the room; the loop then numbered the missed ticks as well. The stall
       was counted twice: every input after it reached the room that many ticks early and waited there, and each
       replay ran that many more steps, until the trim (onSnapshot) took it off seconds later.) */
    if (this.hitchOnce && Math.floor(target) - 1 - this.inputTick > HITCH_ONCE_TICKS) {
      const ticks = Math.floor(target) - 1 - this.inputTick, held = Math.max(0, this.sentKeys);
      /* (the room runs on for 30 ticks past the last input it heard, then waits for the next: the ticks it waited
         are not numbered, it never ran them; the next input reaches it half a round trip from now) */
      const most = this.wireSeq ? this.wireSeq + 32 + Math.round((Math.max(rtt, 10) / 2) * this.clock.rate) : Infinity;
      const n = Math.max(0, Math.min(ticks, most - this.seq));
      for (let s = this.seq + 1; s <= this.seq + n; s++) {
        this.pending.push({ seq: s, keys: held });
        if (this.sentAim || this.abAim.size) this.abAim.set(s, this.sentAim);
      }
      if (this.pending.length > 120) this.pending.splice(0, this.pending.length - 120);
      this.seq += n;
      this.inputTick += ticks;
      this.hitchSkipped += ticks;
      this.hitchSteps = n;
    }
    /* The server is already past our inputs: it ran on, then held, while this page froze (over 40 ticks skips their
       numbers). Every key from then on reached it after its tick, for the rest of the game, and your ball was no
       longer predicted (measured: after a 0.7 s freeze at 150 ms, 40 to 85 late inputs per 30 s). Number
       them from just ahead of where it is; late ones or ticks to spare tune it from there (onSnapshot). */
    /* (shared/settleLive.ts PAST_STRICT: past the next input, not the newest one sent: the snapshot of the tick that ran
       that one often comes just before this frame at a low ping, which isn't late) */
    if (this.lastAck && (this.pastStrict ? this.seq < this.lastAck : this.seq <= this.lastAck)) {
      const to = this.lastAck + Math.round((Math.max(rtt, 10) / 2) * this.clock.rate) + 2;
      if (this.netcode !== 'classic' && this.simDelay >= 0) {
        for (let s = this.seq + 1; s <= to; s++) this.pending.push({ seq: s, keys: Math.max(0, this.sentKeys) });
        this.simDelay += to - this.seq;
      }
      this.seq = to;
    }
    const classicNow = this.netcode === 'classic' && this.simDelay <= 0;
    this.tapLatch |= keys & TAP_KEYS;
    let tap = this.tapLatch;
    let n = 0;
    if (this.ttN > 1) this.ttSubs(Math.floor(target), this.keyAimFor(keys));
    while (this.inputTick < Math.floor(target) && n < 8) {
      this.inputTick++;
      n++;
      this.seq++;
      /* only changes go out, plus a heartbeat every 15 ticks so the server knows we're here */
      /* (abilities: a new aim goes out while an ability key is held, at most every third tick) */
      let aimWant = this.abAimOn ? this.aimNow : 0;
      /* (Grapple without a pointer aim: nothing sent while only the Grapple key is down, the nearest wall; the mouse
         button held is the Grapple key aimed at the pointer) */
      const cfgNow = this.world ? abCfgOf(this.world) : null;
      if (cfgNow?.slot.grapple && this.grappleMouse) keys |= cfgNow.slot.grapple;
      else if (!this.grapplePointer && cfgNow?.slot.grapple && keys & cfgNow.slot.grapple && !(cfgNow.slot.arrows && keys & cfgNow.slot.arrows)) aimWant = 0;
      /* Arrow aim: Keys: the move keys turn the aim while the Arrows key is held (the input goes out without them) */
      const keysIn = keys;
      keys = this.keyAimFor(keysIn | tap);
      tap = 0;
      /* (page tests: keys by input tick, so two games get the same keys on the same ticks; never set by the game) */
      if (this.keyScript) keys = this.keyScript(this.seq) ?? keys;
      this.tapLatch = 0;
      if (this.keyAimCode) aimWant = this.keyAimCode;
      /* (shared/lossyLive.ts: on a lossy link a packet goes every tick, carrying the ack and, with redundant inputs, the
         last key changes) */
      /* (shared/wireSizeLive.ts BUNDLE_EVERY: every n ticks while no key changes) */
      const every = (this.ackedOn || (this.redOn && this.ws.lossy === true)) && this.seq % BUNDLE_EVERY === 0;
      /* (adapt-04: while the detector reads snapshots the heartbeat goes every ECHO_EVERY ticks: shared/adaptiveLive.ts) */
      const change = keys !== this.sentKeys || this.seq - this.sentSeq >= (ADAPTIVE && this.stallSeen.armed ? ECHO_EVERY : 15) || (aimWant !== this.sentAim && (keys & KEY_ABS) !== 0 && this.seq - this.sentSeq >= 3);
      if (change || every) {
        const sendAim = change ? aimWant : this.sentAim;
        if (this.ws.readyState === 1) {
          const ack = this.ackedOn ? (this.wire as AckedExpander).newest : -1;
          if (this.redOn || (this.ackedOn && change)) {
            const now = { seq: this.ttWire(asTick(this.seq)), keys, aim: sendAim };
            this.put(encodeBundle(this.redOn ? [...this.changes, now] : [now], ack).buffer as ArrayBuffer);
            this.wireSeq = this.seq;
          } else if (change) {
            this.put(this.wire2 && this.ttN === 1 && this.seq - this.sentSeq < SHORT_SPAN ? encodeInputShort(this.seq, keys, aimWant) : encodeInput(this.ttWire(asTick(this.seq)), keys, aimWant));
            this.wireSeq = this.seq;
          } else if (ack >= 0) this.put(encodeAck(ack).buffer as ArrayBuffer);
          /* (the lead's early-arrival samples: key changes and heartbeats, as before, not every tick's copy) */
          if (change) {
            if (ADAPTIVE) this.stallSeen.sent(this.seq, performance.now());
            this.unheard.push(this.seq);
            if (this.unheard.length > 120) this.unheard.shift();
          }
        }
        /* (a move said `sw`: the room reads the new connection from there, whatever the old one's state) */
        if (change && this.wtPend?.up) this.upInput({ seq: this.ttWire(asTick(this.seq)), keys, aim: sendAim });
        if (change) {
          /* (a key or aim the room counts as you being here, idle.rs: "Are you there?" goes at once, not a second
             later with the room's answer; put out already, the room's line follows. Not the first input after a
             resync, sentKeys -1: the same keys again, which the room doesn't count) */
          if (this.afkWarn && this.ws.readyState === 1 && this.sentKeys >= 0 && (keys !== this.sentKeys || sendAim !== this.sentAim)) {
            this.afkWarn = null;
            this.emit();
          }
          if (this.redOn && (keys !== this.sentKeys || aimWant !== this.sentAim)) {
            this.changes.push({ seq: this.ttWire(asTick(this.seq)), keys, aim: aimWant });
            if (this.changes.length > BUNDLE_CHANGES) this.changes.shift();
          }
          this.sentAim = aimWant;
          this.sentKeys = keys;
          this.sentSeq = this.seq;
          this.inputsSent++;
        }
      }
      this.pending.push(this.ttN > 1 ? { seq: this.seq, keys, sub: new Array<number>(this.ttN).fill(keys) } : { seq: this.seq, keys });
      if (this.ttN > 1) this.ttOpen = { seq: this.seq, at: this.inputTick, done: 1 };
      if (this.sentAim || this.abAim.size) this.abAim.set(this.seq, this.sentAim);
      if (this.pending.length > 120) this.pending.shift();
      if (classicNow) {
        if (this.predict && this.world && !still) this.stepLocal(this.seq, keys);
        this.simSeq = this.seq;
      }
      keys = keysIn;
    }
    if (this.ttN > 1) this.ttSubs(target, this.keyAimFor(keys));
    this.inAlpha = Math.max(0, Math.min(1, target - this.inputTick));
    if (classicNow) {
      this.alpha = this.inAlpha;
      this.simWant = this.seq;
      if (this.inputTick) this.simDelay = 0;
    } else if (!still) this.stepDelayed(dt, rtt);
    if (later && !this.snapHold) this.takeSnap();
    this.frameMs += (Math.min(100, Math.max(4, dt)) - this.frameMs) * 0.1;
    /* (meets view() didn't finish, a hidden tab: shown now) */
    if (this.meets.size) for (const m of [...this.meets.values()]) if (now - m.at > POP_MEET.most + 50) this.meetDone(m, now);
    
    this.ctp.blend(dt);
    /* (netauto: back to prediction, ready once a snapshot has replayed the world and a frame has stepped it on) */
    if (this.handFrom && !this.handReady) {
      this.lightNet.blend(dt);
      if (this.handRecon) this.handReady = true;
    }
    if (this.light) {
      const step = dt * this.clock.rate * SLEW;
      this.lightDelay += Math.max(-step, Math.min(step, (this.lightLate - this.lightDelay) * Math.min(1, dt / 250)));
      this.lightNet.blend(dt);
      this.lightDots.blend(dt);
      return;
    }
    if (this.correction === 'classicgame') return this.fixStep();
    /* corrections ease out on a critically damped spring: no jolt as they start, no overshoot */
    const wy = 1 / this.blendMs.you, ey = Math.exp(-wy * Math.min(dt, 1000));
    const wo = 1 / this.blendMs.others, eo = Math.exp(-wo * Math.min(dt, 1000));
    const fastOn = this.fastClose && !!this.map?.gravity;
    for (const [id, b] of this.balls) {
      /* (FAST_CLOSE: another ball in a Ground Pound or just after a Jet Burst, as the snapshots say, is on the server's
         path already: its late start closes as quickly as your own ball's corrections, with no swing limit) */
      const fast = fastOn && this.fastBall(id, b, this.lastSnapTick);
      /* (shared/othersSmoothLive.ts: away from your ball, others' blend is softer, othersSoft) */
      const soft = id !== this.you && !fast && this.othersSmooth !== 'off' ? this.othersSoft(b) : 0;
      const w = id === this.you || fast ? wy : soft ? 1 / (this.blendMs.others + ((soft > 0 ? this.othersTune.blend : NEAR_BLEND) - this.blendMs.others) * Math.abs(soft)) : wo;
      const e = id === this.you || fast ? ey : soft ? Math.exp(-w * Math.min(dt, 1000)) : eo;
      const cx = b.errV.x + w * b.err.x, cy = b.errV.y + w * b.err.y;
      const nvx = (b.errV.x - w * cx * dt) * e, nvy = (b.errV.y - w * cy * dt) * e;
      /* Other balls: the blend never swings the drawn ball harder than a few times its own push (each correction
         would otherwise kink the path the frame it lands); a bigger correction just takes a little longer. */
      const turn = Math.hypot(nvx - b.errV.x, nvy - b.errV.y), most = id === this.you || fast ? Infinity : this.phys.accel * (soft ? this.othersSwing(b, soft) : BLEND_ACCEL) * 1e-6 * dt;
      if (turn > most) {
        const k = most / turn, vx = b.errV.x + (nvx - b.errV.x) * k, vy = b.errV.y + (nvy - b.errV.y) * k;
        b.err.x += ((b.errV.x + vx) / 2) * dt;
        b.err.y += ((b.errV.y + vy) / 2) * dt;
        b.errV.x = vx;
        b.errV.y = vy;
      } else {
        b.err.x = (b.err.x + cx * dt) * e;
        b.err.y = (b.err.y + cy * dt) * e;
        b.errV.x = nvx;
        b.errV.y = nvy;
      }
      if (Math.abs(b.err.x) + Math.abs(b.err.y) < 1e-5 && Math.abs(b.errV.x) + Math.abs(b.errV.y) < 1e-6) {
        b.err = { x: 0, y: 0 };
        b.errV = { x: 0, y: 0 };
      }
    }
  }

  /* How hard another ball's blend may swing it (times a ball's own acceleration): gently for the small guesses that were
     off (a ball's own push or a little more, so it rolls like a ball), harder the further off it is (a bump the guess
     missed), up to BLEND_ACCEL */
  /* the guess numbers for others' keys: shared/othersCalmLive.ts COAST in Classic only (Instant guesses as before) */
  private plainTune: [GuessTune, GuessTune] | null = null;
  /* (shared/othersGuessLive.ts TRACK: others' keys planned the way a bot drives, from the physics' own push, top speed
     and damping; not on side-view maps, where up is a jump) */
  guessTrack = false;
  trackTh = TRACK.th;
  private trackTune: [GuessTune, Phys, number, GuessTune] | null = null;
  private get guessTune(): GuessTune {
    let t: GuessTune = this.othersTune;
    if (this.netcode === 'classic' && t.floor !== undefined) {
      if (this.plainTune?.[0] !== t) this.plainTune = [t, { ...t, floor: undefined, trust: undefined }];
      t = this.plainTune[1];
    }
    if (!this.guessTrack || this.map?.gravity) return t;
    const ph = this.phys;
    if (this.trackTune?.[0] !== t || this.trackTune[1] !== ph || this.trackTune[2] !== this.trackTh) this.trackTune = [t, ph, this.trackTh, { ...t, track: { th: this.trackTh, acc: ph.accel * DT, max: ph.maxSpeed, damp: 1 / (1 + ph.damping * DT) } }];
    return this.trackTune[3];
  }
  private othersSwing(b: LocalBall, soft: number) {
    const t = this.othersTune;
    const off = Math.hypot(b.err.x, b.err.y) + Math.hypot(b.errV.x, b.errV.y) * 100;
    /* (near yours: a quicker blend, but never a harder swing than before, which would kink the path) */
    if (soft < 0) return BLEND_ACCEL;
    /* (shared/othersCalmLive.ts SWING: not while your ball is out, popped or waiting: the ball that popped you, still
       beside where you were, blends in as before) */
    /* (and Classic only: in Instant, guessing a round trip ahead, its bigger corrections kinked more) */
    /* (clientPerfLive.ts GC_NET: the pair picked without a new array a ball a frame) */
    const calm = OTHERS_SWING_ON && (this.netcode === 'classic' || !this.balls.get(this.you)?.body.isActive());
    let lo: number, far: number;
    if (GC_NET) { lo = calm ? 3 : t.accel; far = calm ? 0.25 : t.far; }
    else [lo, far] = calm ? [3, 0.25] : [t.accel, t.far];
    return BLEND_ACCEL + (lo + (t.hi - lo) * Math.min(1, off / far) - BLEND_ACCEL) * soft;
  }
  /* How soft another ball's blend is, 0 to 1: as before (0) within NEAR_YOU tiles of your ball, so bumps and tags
     are drawn where they happen, fully soft from twice that */
  private othersSoft(b: LocalBall) {
    const me = this.balls.get(this.you);
    if (!me?.body.isActive()) return 1;
    const d = Math.hypot(b.cur.x - me.cur.x, b.cur.y - me.cur.y);
    /* (closer than NEAR_YOU it goes below 0: stiffer than before, so a ball about to touch yours is drawn where it is) */
    return Math.max(-1, Math.min(1, (d - NEAR_YOU) / NEAR_YOU));
  }

  /* Other balls' keys for the step to server tick seq + seqTick (game/othersSmooth.ts), the ones they hold returned */
  /* A join's init: a keys ahead test room keeps a store for its relays and, when this socket's hello did not ask (the
     first hello goes before init), asks again with the same hello and `ka: 1` (never `wt` twice: wire6Fallback); any
     other room: none (the last room's store dropped), nothing sent */
  private kaJoin() {
    this.ttJoin();
    if (!this.room?.keysAhead) {
      this.kaStore = null;
      return;
    }
    this.kaStore = new KeysAhead();
    const h = this.kaHello;
    if (!h || (h.ka && (this.ttN === 1 || h.tt))) return;
    const again: Extract<ClientMsg, { t: 'wire' }> = { ...h, ka: 1, ...(this.ttN > 1 ? { tt: 1 as const } : {}), ...('se' in h ? { se: this.sbRate } : {}) };
    delete again.wt;
    this.send(again);
  }
  private ttJoin() {
    const n = subsOf(this.room);
    this.ttN = n;
    this.ttShift = 0;
    this.ttAckWire = asNum(0);
    this.ttOpen = null;
    this.ttSnaps = n > 1 ? new SubSnaps(n) : null;
    if (n > 1) {
      this.ttSpareWas ??= this.slackSpare;
      this.slackSpare = trialSpare(this.room, this.slackSpare);
    } else if (this.ttSpareWas !== null) {
      this.slackSpare = this.ttSpareWas;
      this.ttSpareWas = null;
    }
    const h = this.kaHello;
    if (n === 1 || this.room?.keysAhead || !h || h.tt) return;
    const again: Extract<ClientMsg, { t: 'wire' }> = { ...h, tt: 1, ...('se' in h ? { se: this.sbRate } : {}) };
    delete again.wt;
    this.send(again);
  }
  /* the wire number of sub-step k of tick seq: seq itself in any other room */
  private ttWire(seq: GameTick, k = 0): InputNum {
    return this.ttN > 1 ? wireSeq(seq, k, this.ttN, this.ttShift) : asNum(seq);
  }
  /* the open tick's sub-steps due by the input clock `upTo`: each takes the keys held now (the room reads them before
     that sub-step), and a change goes out at once, numbered for that sub-step */
  private ttSubs(upTo: number, keys: number) {
    const o = this.ttOpen, n = this.ttN;
    if (!o) return;
    const e = this.pending[this.pending.length - 1]?.seq === o.seq ? this.pending[this.pending.length - 1] : this.pending.find((p) => p.seq === o.seq);
    while (o.done < n && o.at + o.done / n <= upTo) {
      const k = o.done++;
      if (e?.sub) for (let j = k; j < n; j++) e.sub[j] = keys;
      if (keys !== this.sentKeys && this.ws.readyState === 1) {
        this.put(encodeInput(this.ttWire(asTick(o.seq), k), keys, this.sentAim));
        this.sentKeys = keys;
        this.sentSeq = o.seq;
        this.inputsSent++;
      }
    }
  }
  /* the tick's sub-step keys (the step's own keys at each where none were read) */
  private ttSubOf(seq: number, keys: number): number[] {
    const e = this.pending.find((p) => p.seq === seq);
    return e?.sub ?? new Array<number>(this.ttN).fill(keys);
  }
  /* (guessOthers's keys held, one map for every step: stepAll reads it back before the next) */
  private heldGuess = new Map<number, number>();
  private guessOthers(seq: number) {
    const held = this.heldGuess;
    held.clear();
    this.lastGuess.clear();
    /* (keys ahead: a ball whose change for this tick or before came ahead of its snapshot steps on it, near yours or
       not, smoothing on or off; never before its tick, and the snapshot of that tick drops it: keysAhead.ts) */
    const ka = this.kaStore;
    if (ka) {
      for (const [id, b] of this.balls) {
        if (id === this.you || isBigBall(id) || !b.body.isActive()) continue;
        const r = ka.at(id, seq + this.seqTick);
        if (r === undefined) continue;
        held.set(id, b.keys);
        b.keys = r;
        this.lastGuess.set(id, r);
      }
    }
    if (this.othersSmooth === 'off') return held;
    const k = seq + this.seqTick - this.lastSnapTick;
    if (k <= this.othersTune.hold) return held;
    /* (not within NEAR_YOU of your ball: a ball about to touch yours steps on the keys it was seen holding, as before) */
    const me = this.balls.get(this.you)?.body;
    const mp = me?.isActive() ? me.getPosition() : null;
    for (const [id, b] of this.balls) {
      if (id === this.you || isBigBall(id) || !b.body.isActive() || held.has(id)) continue;
      if (mp) { const q = b.body.getPosition(); if ((q.x - mp.x) ** 2 + (q.y - mp.y) ** 2 < NEAR_YOU * NEAR_YOU) continue; }
      held.set(id, b.keys);
      b.keys = this.othersKeys.keysAt(id, b.keys, k, this.lastSnapTick, this.guessTune);
      this.lastGuess.set(id, b.keys);
    }
    return held;
  }

  /* One tick of the local world on its own (not a replay), and the drawn path's two ends around it. */
  private stepLocal(seq: number, keys: number) {
    for (const b of this.balls.values()) {
      b.prev = { ...b.cur };
      b.a0 = b.a1;
    }
    this.stepJumped.clear();
    this.stepAll(seq, keys);
    if (REPLAY_SKIP) this.skip.record(seq, this.balls, this.world, seq + this.seqTick, this.othersSmooth !== 'off' || this.kaStore ? this.lastGuess : null);
    this.eggPred.step(this.balls, this.you);
    if (this.state.egg?.disc && this.eggPred.caughtBy === this.you && this.state.egg.holder !== this.you && !this.myCatch && !this.myThrow) this.myCatch = { seq, at: performance.now() };
    this.ctp.stepped(seq + this.seqTick);
    for (const b of this.balls.values()) {
      const p = b.body.getPosition();
      b.cur = { x: p.x, y: p.y, z: b.air.z };
      if (shapeOfBody(b.body)) b.a1 = b.body.getAngle();
      else b.a0 = b.a1 = undefined;
      /* a portal trip: draw it at the far end, not sliding across the map in between (however short), and drop any
         correction it was easing out */
      if ((b.cur.x - b.prev.x) ** 2 + (b.cur.y - b.prev.y) ** 2 > 9) b.prev = { ...b.cur };
    }
    /* (shared/timelineLive.ts: this step into your ball's history; drawn past the newest step, the drawn ball stays
       where it was as the real step takes over) */
    {
      const from = this.drawDisp - 1 >= this.simSeq ? this.drawnHist() : null;
      this.recordAll(seq, this.stepJumped);
      if (from) for (const [id, p] of from) this.histShift(id, p, this.histAt(id, this.drawDisp - 1, seq));
    }
    for (const id of this.stepJumped) {
      const b = this.balls.get(id);
      if (!b) continue;
      /* (its tick's path runs back from the far end along its speed, so it carries on at full speed: no hitch) */
      const v = b.body.getLinearVelocity();
      b.prev = { x: b.cur.x - v.x * DT, y: b.cur.y - v.y * DT, z: b.cur.z };
      b.err = { x: 0, y: 0 };
      b.errV = { x: 0, y: 0 };
    }
  }

  private stepDelayed(dt: number, rtt: number) {
    const owd = (Math.max(rtt, 10) / 2) * this.clock.rate;
    const seqAt = this.seq + this.inAlpha;
    /* (Minimum ping: the room runs our keys `hold` ticks later, so its present for them is that much further on) */
    const cap = owd + this.hold;
    const want = this.netcode === 'classic' ? 0 : Math.max(0, Math.min(cap, this.seqTick ? seqAt + this.seqTick - (this.viewTick + owd) : cap + 1));
    if (this.netcode !== this.lastNetcode) {
      this.lastNetcode = this.netcode;
      if (this.simDelay >= 0) this.switching = true;
    }
    if (this.switching && Math.abs(want - this.simDelay) < 0.25) this.switching = false;
    if (this.simDelay < 0 || (!this.switching && Math.abs(want - this.simDelay) > SLEW_SNAP)) this.simDelay = want;
    else {
      const step = dt * this.clock.rate * SLEW;
      this.simDelay += Math.max(-step, Math.min(step, (want - this.simDelay) * Math.min(1, dt / 250)));
    }
    /* eased all the way out to Classic */
    if (this.netcode === 'classic' && this.simDelay < 0.02) this.simDelay = 0;
    const disp = seqAt - this.simDelay;
    this.simWant = Math.floor(disp);
    /* a long freeze: start from here rather than run through it (the next snapshot puts everyone right) */
    if (this.simWant - this.simSeq > 40) this.simSeq = this.simWant - 1;
    /* (HITCH_ONCE: the ticks a stall missed are stepped in this frame too, so the world is at the moment drawn) */
    const more = this.hitchSteps;
    this.hitchSteps = 0;
    let m = 0;
    for (const p of this.pending) {
      if (p.seq <= this.simSeq) continue;
      if (p.seq > this.simWant || m >= 8 + more) break;
      if (this.predict && this.world) this.stepLocal(p.seq, p.keys);
      this.simSeq = p.seq;
      m++;
    }
    this.alpha = Math.max(0, Math.min(1, disp - this.simSeq));
    /* (shared/timelineLive.ts: the balls' drawn moment runs at the tick rate and follows disp at TIMELINE.slew, at
       TIMELINE.catch once over TIMELINE.far off: at most TIMELINE.ahead ahead of disp (carried on at their speed past
       the newest step), never further behind than SLEW_SNAP or the ring holds. A jump in it goes into the correction
       offsets rather than the drawn balls.) */
    if (this.smoothNow) {
      const was = this.drawDisp, tick = (dt * TICK_RATE) / 1000;
      /* (further off than SLEW_SNAP, a netcode switched back or a long freeze: from disp, as viewTick does) */
      const restart = !was || Math.abs(disp - was) > SLEW_SNAP;
      if (restart) this.drawDisp = disp;
      else {
        const gap = disp - was - tick, k = Math.abs(gap) > TIMELINE.far ? TIMELINE.catch : TIMELINE.slew;
        this.drawDisp = was + tick + Math.max(-tick * k, Math.min(tick * k, gap * Math.min(1, dt / 250)));
        /* (shared/settleLive.ts STILL_CATCH: on to the delay's moment at once when that moves your drawn ball no further
           than a fraction of a pixel beyond its normal advance: at rest, a start or a respawn, it's drawn at the right
           moment. Only on, never back: a moment drawn ahead eases back as before, so nothing shown is shown later) */
        if (this.stillCatch > 0 && disp - this.drawDisp > 0.01) {
          const a = this.histAt(this.you, was + tick - 1), b = this.histAt(this.you, disp - 1);
          if (a && b && !a.jump && !b.jump && Math.abs(a.x - b.x) + Math.abs(a.y - b.y) <= this.stillCatch) this.drawDisp = disp;
        }
      }
      this.drawDisp = Math.max(this.simSeq - TIMELINE.ring + 2, disp - SLEW_SNAP, Math.min(disp + TIMELINE.ahead, this.drawDisp));
      if (!restart && Math.abs(this.drawDisp - was - tick) > 0.5) for (const id of this.balls.keys()) if (this.smoothed(id)) this.histShift(id, this.histAt(id, was - 1), this.histAt(id, this.drawDisp - 1));
    }
    this.presentTick = this.viewTick + owd;
  }

  private fixStep() {
    for (const b of this.balls.values()) {
      b.errV.x = b.errV.y = 0;
      const f = b.fix;
      if (!f || f.n <= 0) {
        b.err.x = b.err.y = 0;
        continue;
      }
      if (f.x === 0 || Math.abs(f.x) >= Math.abs(b.err.x) || Math.sign(f.x) !== Math.sign(b.err.x)) b.err.x = f.x = 0;
      else b.err.x -= f.x;
      if (f.y === 0 || Math.abs(f.y) >= Math.abs(b.err.y) || Math.sign(f.y) !== Math.sign(b.err.y)) b.err.y = f.y = 0;
      else b.err.y -= f.y;
      f.n--;
    }
  }

  /* ---------- the view ---------- */

  /* the contraptions as drawn now (shared/contraptions.ts; undefined on a map without any) */
  ctView() {
    return this.ctp.view(this.light ? this.lightAlpha(this.viewTicks.self) : this.alpha);
  }
  /* the ball pit's balls as drawn now (x, y pairs, shared/pitWorld.ts; undefined on a map without a pit) */
  pitView() {
    return this.light ? this.lightDots.view(this.viewTicks.self) : this.ctp.dots.view(this.alpha);
  }

  /* the room's tick now, for everything shown by it (the game's clock, countdowns, powerups, holds); paused, the tick
     the room holds (heldTick), not the clock's guess at the moment the pause reached us */
  serverTickNow(now: number) {
    if (this.frozenAt) return this.heldTick;
    return this.clock.ready ? this.clock.now(now) : this.lastSnapTick;
  }
  /* the tick drawn now without prediction (Light, interpolation): frame()'s eased tick run on to `now`, else the
     clock's; paused, as at the moment the pause reached us (frame() doesn't run, so it would run on 100 ms, then step
     back) */
  private drawnTick(now: number) {
    const t = this.frozenAt || now;
    if (this.viewTick && t - this.lastFrame < 100) return this.viewTick + (t - this.lastFrame) * this.clock.rate;
    return this.clock.ready ? this.clock.now(t) : this.lastSnapTick;
  }

  /* when the pause reached us (performance.now), 0 while playing */
  frozenAt = 0;
  /* while paused: the tick the room holds */
  heldTick = 0;
  /* when the latest pause state arrived, for its countdown (pauseLeft) */
  private pauseSeen = 0;
  get paused() {
    return !!this.state.pause;
  }
  /* (Play alone on a course, pages/CoursePlay.tsx) the page pauses the game itself: P, the menu's Pause and the course
     bar call `toggle`; Play shows the page's own card, not the host's banner */
  localPause: { toggle(): void } | null = null;
  /* an adventure's course (pages/AdventurePlay.tsx): the run HUD leaves out Play alone's records, best and course card */
  runPlain = false;
  /* the page's pause on or off: the field freezes and nothing is sent, as for a room's pause (pauseNow), while the
     local room takes no step (game/courseCore.ts) */
  holdLocal(on: boolean) {
    if (on === !!this.state.pause) return;
    this.state = { ...this.state, pause: on ? { by: '' } : undefined };
    if (!on) delete this.state.pause;
    this.pauseNow(performance.now());
    this.emit();
  }
  /* your ball's speed in the newest snapshot (tiles/s; 0 without one): CoursePlay's return from a hidden tab counts
     3-2-1 only for a moving ball */
  mySpeed() {
    const b = this.snaps[this.snaps.length - 1]?.balls.get(this.you);
    return b ? Math.hypot(b.vx, b.vy) : 0;
  }
  /* ms until play resumes (the 3-2-1), or null when it's not counting */
  pauseLeft(now: number) {
    const go = this.state.pause?.go;
    return go === undefined ? null : Math.max(0, go - (now - this.pauseSeen));
  }
  /* ms until the pause ends by itself */
  pauseAuto(now: number) {
    const a = this.state.pause?.auto;
    return a === undefined ? null : Math.max(0, a - (now - this.pauseSeen));
  }
  private pauseNow(now: number, init = false) {
    if (this.state.pause) {
      this.pauseSeen = now;
      if (!this.frozenAt) {
        this.frozenAt = now;
        if (!init) this.heldTick = this.lastSnapTick;
      }
    } else if (this.frozenAt) {
      const held = now - this.frozenAt;
      this.frozenAt = 0;
      this.clock.shift(held);
      for (const sl of this.slack) sl.t += held;
      /* (the gap isn't a late feed) */
      this.snapTimes = [];
      this.lastFrame = now;
    }
  }

  /* Server ticks per second, as measured. */
  get tickRate() {
    return this.clock.rate * 1000;
  }

  /* Balls as they should be drawn now. With prediction on, the whole field is drawn at the present; with it off,
   everything is drawn a little in the past, exactly as the server had it. */
  view(now: number): { balls: BallView[]; renderTick: number } {
    /* (snapshots held for the frame are taken first: the room's word on the hold comes with them) */
    this.takeSnap();
    /* the game is over and the room holds every ball still (shared/endHold.ts): the still field, carrying on from the
       last frame drawn (stillView) */
    if (this.endStill) return this.stillView(now);
    this.still = null;
    const r = this.viewNow(now);
    this.phaseNote(now);
    if (this.handFrom && this.handReady) this.handStart(r.balls, now);
    if (this.hand.size) this.handApply(r.balls, now);
    this.oneHolder(r.balls);
    this.lastDrawn = { at: now, tick: r.renderTick, self: this.viewTicks.self, balls: r.balls };
    return r;
  }
  private viewNow(now: number): { balls: BallView[]; renderTick: number } {
    this.holdCam = null;
    /* (a spectator on 30 snapshots a second: drawn between its last two, game/specBlend.ts) */
    this.specBlending = this.snaps.length > 1 && blendOn((!!this.me && this.me.team === 0), snapGap(this.snaps));
    if (this.specBlending) return this.specView(now);
    if (this.light && this.snaps.length) return this.lightView(now);
    /* (netauto: back to prediction, Light drawn until a snapshot has replayed the world; what it drew last is handed over) */
    if (this.handFrom && !this.handReady && this.snaps.length) {
      const r = this.lightView(now);
      this.handFrom = new Map(r.balls.map((v) => [v.id, { ...v }]));
      this.handFromAt = now;
      return r;
    }
    if (this.predict && this.balls.size) {
      /* events are already in the past of what we draw, so they show as soon as they arrive */
      this.flushEvents(Infinity);
      this.lightKnocksDue(Infinity);
      const out: BallView[] = [];
      /* (a ball shape's angle correction eases away over about 50 ms) */
      const ease = Math.exp(-Math.max(0, Math.min(100, now - this.angEasedAt)) / 50);
      this.angEasedAt = now;
      const smooth = this.smoothNow && this.drawDisp > 0;
      /* (shared/othersInterpLive.ts: other players' balls drawn this tick, between snapshots) */
      const ot = this.othersInterp !== 0 && this.snaps.length ? this.interpTick(now) : 0;
      for (const [id, b] of this.balls) {
        if (!b.alive || !b.body.isActive()) continue;
        const v = b.body.getLinearVelocity();
        let bx = b.prev.x + (b.cur.x - b.prev.x) * this.alpha, by = b.prev.y + (b.cur.y - b.prev.y) * this.alpha, bz = b.prev.z + (b.cur.z - b.prev.z) * this.alpha;
        /* (shared/timelineLive.ts: at the smooth drawn moment, from its stepped positions) */
        const sm = smooth && this.smoothed(id) ? this.histAt(id, this.drawDisp - 1) : null;
        if (sm) { bx = sm.x; by = sm.y; bz = sm.z; }
        const ip = ot && id !== this.you && !isBigBall(id) ? this.interpAt(id, ot, now) : null;
        /* (SPIKE_HOLD_ON: your ball held at a hazard's touch; the camera follows where it would be drawn, holdCam) */
        const sh = id === this.you ? this.spikeHold : null;
        const hold = this.tagHold.get(id) ?? sh ?? undefined;
        if (sh) this.holdCam = b.err.x || b.err.y ? { x: bx + b.err.x, y: by + b.err.y } : { x: bx, y: by };
        if (GC_VIEW) {
          /* (GC_VIEW: the same view, its fields set in the order the spreads below gave them, without the small objects
             spread into it and the pair of numbers made to unpack) */
          let x: number, y: number;
          if (hold) { x = hold.x; y = hold.y; }
          else if (ip) { x = ip.x; y = ip.y; }
          else if (b.err.x || b.err.y) { const q = this.offHazards(id, b, bx, by, bx + b.err.x, by + b.err.y); x = q[0]; y = q[1]; }
          else { x = bx; y = by; }
          if (ip) bz = ip.z;
          const bv: BallView = {
            id,
            x,
            y,
            vx: v.x,
            vy: v.y,
            flags: id === this.you && this.predGrab ? b.flags | this.carryBit(this.predGrab.flag) : id === this.you && this.predCap ? b.flags & ~(BF_RED_FLAG | BF_BLUE_FLAG | BF_NEUTRAL_FLAG) : this.crispFlags(id, b.flags),
            z: Math.max(0, bz),
            shield: id === this.you && this.predGrab ? performance.now() - this.predGrab.at < (TIMING.grabShield / TICK_RATE) * 1000 : b.shield,
          };
          const s = pieceStateOf(b.body);
          /* (cannonView) */
          if (s.can) bv.cannon = { n: s.can, aim: s.aim, chg: s.chg, in: s.cin };
          const fl = s.layer & 7;
          if (fl) bv.fl = fl;
          if (s.oily) bv.oily = s.oily;
          if (s.slow > 0) bv.slow = s.slow;
          if (this.slowHeld.has(id)) bv.slh = 1;
          /* (heavyView) */
          if (s.hvy) bv.hvy = s.hvy;
          if (s.hvOn) bv.hvo = 1;
          if (s.sr) bv.sr = s.sr;
          /* (gpView) */
          if (s.gp || s.pounding || s.jet) bv.gp = this.gpWireOf(id, b, s);
          if (this.boostP.on && boostOf(b.body).on) bv.bst = true;
          if (b.air.z > 0) bv.vz = b.air.vz;
          if (id === PUCK_ID && radiusOf(b.body) !== PHYS.puckRadius) bv.r = radiusOf(b.body);
          const w = b.body.getAngularVelocity();
          if (w) bv.w = w;
          if (b.a1 !== undefined) {
            bv.shape = shapeOfBody(b.body);
            bv.a = lerpAngle(b.a0 ?? b.a1, b.a1, this.alpha) + (b.aErr = (b.aErr ?? 0) * ease);
          }
          out.push(bv);
          continue;
        }
        const [x, y] = hold ? [hold.x, hold.y] : ip ? [ip.x, ip.y] : b.err.x || b.err.y ? this.offHazards(id, b, bx, by, bx + b.err.x, by + b.err.y) : [bx, by];
        if (ip) bz = ip.z;
        const w = b.body.getAngularVelocity();
        out.push({
          id,
          x,
          y,
          vx: v.x,
          vy: v.y,
          flags: id === this.you && this.predGrab ? b.flags | this.carryBit(this.predGrab.flag) : id === this.you && this.predCap ? b.flags & ~(BF_RED_FLAG | BF_BLUE_FLAG | BF_NEUTRAL_FLAG) : this.crispFlags(id, b.flags),
          z: Math.max(0, bz),
          shield: id === this.you && this.predGrab ? performance.now() - this.predGrab.at < (TIMING.grabShield / TICK_RATE) * 1000 : b.shield,
          ...cannonView(b.body),
          ...(this.slowHeld.has(id) ? { slh: 1 } : {}),
          ...heavyView(b.body),
          ...this.gpView(id, b),
          ...(this.boostP.on && boostOf(b.body).on ? { bst: true } : {}),
          ...(b.air.z > 0 ? { vz: b.air.vz } : {}),
          ...(id === PUCK_ID && radiusOf(b.body) !== PHYS.puckRadius ? { r: radiusOf(b.body) } : {}),
          ...(b.a1 !== undefined ? { shape: shapeOfBody(b.body), a: lerpAngle(b.a0 ?? b.a1, b.a1, this.alpha) + (b.aErr = (b.aErr ?? 0) * ease) } : {}),
          ...(w ? { w } : {}),
        });
      }
      if (this.j3Now && this.rp) this.j3FallView(out, now);
      if (this.meets.size) this.meetView(out, now);
      this.drawnLast.clear();
      for (const v of out) this.drawnLast.set(v.id, v);
      /* (a pass heard late drawn in flight, from the hands it was last drawn in: shared/eggFlightLive.ts) */
      const egg = this.eggPred.view(this.alpha, this.state.egg ? { now, state: this.state, you: this.you, pos: (id) => out.find((v) => v.id === id), tick: this.lastSnapTick } : undefined);
      if (egg) out.push({ ...egg, z: 0, shield: false });
      const at = this.simSeq - 1 + this.alpha + this.seqTick;
      const st = this.drawDisp - 1 + this.seqTick;
      this.viewTicks = { self: smooth ? st : at, others: ot || (smooth && this.smoothOthers ? st : at), input: this.seq - 1 + this.inAlpha + this.seqTick };
      this.ipLast = now;
      return { balls: out, renderTick: this.presentTick || this.serverTickNow(now) };
    }
    const renderTick = this.drawnTick(now) - (this.interpDelay || this.interpMs * this.clock.rate);
    this.viewTicks = { self: renderTick, others: renderTick, input: this.seq - 1 + this.inAlpha + this.seqTick };
    this.flushEvents(renderTick);
    const out: BallView[] = [];
    const n = this.snaps.length;
    if (!n) return { balls: out, renderTick };
    let a = this.snaps[0], b = this.snaps[0];
    for (let i = n - 1; i >= 0; i--) {
      if (this.snaps[i].tick <= renderTick) {
        a = this.snaps[i];
        b = this.snaps[Math.min(n - 1, i + 1)];
        break;
      }
    }
    if (renderTick < this.snaps[0].tick) a = b = this.snaps[0];
    const span = b.tick - a.tick;
    const t = Math.max(0, Math.min(1, span > 0 ? (renderTick - a.tick) / span : 0));
    /* past the newest snapshot (a stall): balls coast on a little rather than stop and then jump */
    const coast = span === 0 && b === this.snaps[n - 1] ? Math.max(0, Math.min(8, renderTick - b.tick)) / TICK_RATE : 0;
    for (const [id, sb] of b.balls) {
      const sa = a.balls.get(id) ?? sb;
      const jump = Math.hypot(sb.x - sa.x, sb.y - sa.y) > 3 || (sa.flags & BF_ALIVE) !== (sb.flags & BF_ALIVE);
      const src = jump ? (t < 0.5 ? sa : sb) : null;
      out.push({
        id,
        x: src ? src.x : sa.x + (sb.x - sa.x) * t + sb.vx * coast,
        y: src ? src.y : sa.y + (sb.y - sa.y) * t + sb.vy * coast,
        vx: sb.vx,
        vy: sb.vy,
        flags: src ? src.flags : sb.flags,
        z: src ? src.z ?? 0 : (sa.z ?? 0) + ((sb.z ?? 0) - (sa.z ?? 0)) * t,
        shield: ((sb.keys ?? 0) & BK_SHIELD) !== 0,
        ...(sb.can ? { cannon: { n: sb.can, aim: sb.aim ?? 0, chg: sb.chg ?? 0, in: sb.cin ?? 0 } } : {}),
        ...((src ?? sb).layer! & 7 ? { fl: (src ?? sb).layer! & 7 } : {}),
        ...((src ?? sb).oily ? { oily: (src ?? sb).oily } : {}),
        ...((src ?? sb).slow ? { slow: (src ?? sb).slow } : {}),
        ...((src ?? sb).slh ? { slh: 1 } : {}),
        ...((src ?? sb).hvy ? { hvy: (src ?? sb).hvy } : {}),
        ...((src ?? sb).hvo ? { hvo: 1 } : {}),
        ...((src ?? sb).sr ? { sr: (src ?? sb).sr } : {}),
        ...((src ?? sb).gp ? { gp: (src ?? sb).gp } : {}),
        ...(this.boostP.on && (sb.xk ?? 0) & 2 && (Math.hypot(sb.vx, sb.vy) > 1 || this.mapDef?.shell) && (!(sb.z ?? 0) || this.mapDef?.shell || boostInAir(this.mapDef)) ? { bst: true } : {}),
        ...((sb.z ?? 0) > 0 && sb.vz ? { vz: sb.vz } : {}),
        ...(id === PUCK_ID && this.balls.get(PUCK_ID) && radiusOf(this.balls.get(PUCK_ID)!.body) !== PHYS.puckRadius ? { r: radiusOf(this.balls.get(PUCK_ID)!.body) } : {}),
        ...(sb.sh && sb.a !== undefined ? { shape: sb.sh, a: src ? src.a ?? sb.a : lerpAngle(sa.a ?? sb.a, sb.a, t) + (sb.w ?? 0) * coast } : {}),
        ...(sb.w ? { w: sb.w } : {}),
      });
    }
    return { balls: out, renderTick };
  }

  /* ---------- a spectator on 30 snapshots a second (game/specBlend.ts) ----------
     Its balls between the last two snapshots it has, one snapshot interval behind the newest tick the clock expects,
     never past the newest; events, sounds, timers and the world as the netcode in use has them (Light's tick, else
     the present). */
  specBlending = false;
  private specOut = { x: 0, y: 0, z: 0, src: null as BallSnap | null };
  private specView(now: number): { balls: BallView[]; renderTick: number } {
    const at = this.light ? this.lightTick(now) : Infinity;
    this.flushEvents(at);
    this.lightKnocksDue(at);
    const rt = blendTick(this.drawnTick(now), snapGap(this.snaps));
    this.viewTicks = { self: this.light ? at : this.simSeq - 1 + this.alpha + this.seqTick, others: rt, input: this.seq - 1 + this.inAlpha + this.seqTick };
    const out: BallView[] = [];
    const pr = blendPair(this.snaps, rt);
    if (pr) {
      const { a, b, t } = pr, q = this.specOut;
      for (const [id, sb] of b.balls) {
        const sa = a.balls.get(id);
        blendBall(sa, sb, t, BF_ALIVE, q);
        const s = q.src ?? sb, z = q.z;
        out.push({
          id,
          x: q.x,
          y: q.y,
          vx: sb.vx,
          vy: sb.vy,
          flags: s.flags,
          z,
          shield: ((sb.keys ?? 0) & BK_SHIELD) !== 0,
          ...(sb.can ? { cannon: { n: sb.can, aim: sb.aim ?? 0, chg: sb.chg ?? 0, in: sb.cin ?? 0 } } : {}),
          ...(s.layer! & 7 ? { fl: s.layer! & 7 } : {}),
          ...(s.oily ? { oily: s.oily } : {}),
          ...(s.slow ? { slow: s.slow } : {}),
          ...(s.slh ? { slh: 1 } : {}),
          ...(s.hvy ? { hvy: s.hvy } : {}),
          ...(s.hvo ? { hvo: 1 } : {}),
          ...(s.sr ? { sr: s.sr } : {}),
          ...(s.gp ? { gp: s.gp } : {}),
          ...(this.boostP.on && (sb.xk ?? 0) & 2 && (Math.hypot(sb.vx, sb.vy) > 1 || this.mapDef?.shell) && (!z || this.mapDef?.shell || boostInAir(this.mapDef)) ? { bst: true } : {}),
          ...(z > 0 && sb.vz ? { vz: sb.vz } : {}),
          ...(id === PUCK_ID && this.balls.get(PUCK_ID) && radiusOf(this.balls.get(PUCK_ID)!.body) !== PHYS.puckRadius ? { r: radiusOf(this.balls.get(PUCK_ID)!.body) } : {}),
          ...(sb.sh && sb.a !== undefined ? { shape: sb.sh, a: q.src ? q.src.a ?? sb.a : lerpAngle(sa?.a ?? sb.a, sb.a, t) } : {}),
          ...(sb.w ? { w: sb.w } : {}),
        });
      }
    }
    this.drawnLast.clear();
    for (const v of out) this.drawnLast.set(v.id, v);
    return { balls: out, renderTick: this.light ? at : this.presentTick || this.serverTickNow(now) };
  }

  /* ---------- other balls drawn behind (shared/othersInterpLive.ts) ---------- */
  othersInterp = OTHERS_INTERP;
  /* by ball: where its interpolation last put it (raw), and the offset easing out a jump in that */
  private ip = new Map<number, { x: number; y: number; vx: number; vy: number; ox: number; oy: number }>();
  private ipLast = 0;
  /* the server tick other balls are drawn at: the newest one the clock expects now, less othersInterp snapshot
     intervals (the median gap between the last few snapshots) */
  private interpTick(now: number) {
    const n = this.snaps.length;
    const gaps: number[] = [];
    for (let i = Math.max(1, n - 8); i < n; i++) gaps.push(this.snaps[i].tick - this.snaps[i - 1].tick);
    gaps.sort((a, b) => a - b);
    const gap = gaps.length ? Math.max(1, gaps[gaps.length >> 1]) : 1;
    const newest = this.drawnTick(now);
    /* (-1, for comparison: the late-snapshot-covering delay the interpolated netcode uses, interpDelay) */
    return newest - (this.othersInterp < 0 ? this.interpDelay || this.interpMs * this.clock.rate : this.othersInterp * gap);
  }
  /* a ball at server tick rt: between the snapshots either side, or past the newest coasting on its speed (up to 8
     ticks), with a jump in that from one frame to the next (a late snapshot ending a coast) eased out over the others'
     blend time */
  private interpAt(id: number, rt: number, now: number): { x: number; y: number; z: number } | null {
    let a: BallSnap | undefined, b: BallSnap | undefined, ta = 0, tb = 0;
    for (let i = this.snaps.length - 1; i >= 0; i--) {
      const sb = this.snaps[i].balls.get(id);
      if (!sb) continue;
      if (this.snaps[i].tick <= rt) { a = sb; ta = this.snaps[i].tick; break; }
      b = sb;
      tb = this.snaps[i].tick;
    }
    if (!a && !b) return null;
    let x: number, y: number, z: number;
    const vx = (b ?? a)!.vx, vy = (b ?? a)!.vy;
    if (a && b && Math.hypot(b.x - a.x, b.y - a.y) <= 3 && (a.flags & BF_ALIVE) === (b.flags & BF_ALIVE)) {
      const t = tb > ta ? (rt - ta) / (tb - ta) : 0;
      x = a.x + (b.x - a.x) * t;
      y = a.y + (b.y - a.y) * t;
      z = (a.z ?? 0) + ((b.z ?? 0) - (a.z ?? 0)) * t;
    } else if (a && !b) {
      const c = Math.max(0, Math.min(8, rt - ta)) / TICK_RATE;
      x = a.x + a.vx * c;
      y = a.y + a.vy * c;
      z = a.z ?? 0;
    } else {
      const s = (a && b ? (rt - ta < tb - rt ? a : b) : (a ?? b))!;
      x = s.x;
      y = s.y;
      z = s.z ?? 0;
    }
    const was = this.ip.get(id), dt = Math.max(0, Math.min(100, now - this.ipLast)) / 1000;
    let ox = 0, oy = 0;
    if (was) {
      const ex = was.x + was.vx * dt, ey = was.y + was.vy * dt, e = Math.exp((-dt * 1000) / this.blendMs.others);
      ox = was.ox * e;
      oy = was.oy * e;
      const jx = ex - x, jy = ey - y, j = Math.hypot(jx, jy);
      if (j > 0.05 && j < BLEND_MAX) { ox += jx; oy += jy; }
      if (Math.hypot(ox, oy) > BLEND_MAX || j >= BLEND_MAX) ox = oy = 0;
    }
    this.ip.set(id, { x, y, vx, vy, ox, oy });
    return { x: x + ox, y: y + oy, z };
  }

  /* ---------- the end's still field (shared/endHold.ts) ---------- */
  /* the room's word that every ball holds still now: the game is over and a snapshot from then on is here */
  get endStill() {
    return endHeld(this.state.phase, this.state.endHold, this.lastSnapTick);
  }
  /* the last frame viewNow drew: when, its drawn moment (renderTick, and viewTicks.self) and its balls */
  private lastDrawn: { at: number; tick: number; self: number; balls: BallView[] } | null = null;
  /* (netauto) the new netcode's first frame: each ball's difference from where it was drawn (place, and speed up to
     LIGHT.blendSpeed), to ease out; a ball further off than LIGHT.blendMax tiles (a respawn, a portal) starts where the
     new netcode has it */
  private handStart(out: BallView[], now: number) {
    const from = this.handFrom!, dt = Math.max(0, Math.min(100, now - this.handFromAt)) / 1000;
    this.handFrom = null;
    this.hand.clear();
    this.handAt = now;
    for (const v of out) {
      const h = from.get(v.id);
      if (!h) continue;
      /* (where it was drawn, carried on at its drawn speed to now) */
      const x = h.x + h.vx * dt - v.x, y = h.y + h.vy * dt - v.y;
      if (Math.hypot(x, y) > LIGHT.blendMax) continue;
      let vx = h.vx - v.vx, vy = h.vy - v.vy;
      const dv = Math.hypot(vx, vy);
      if (dv > LIGHT.blendSpeed) (vx *= LIGHT.blendSpeed / dv), (vy *= LIGHT.blendSpeed / dv);
      this.hand.set(v.id, { x, y, vx, vy });
    }
  }
  /* the handed-over difference at `now`: a cubic from (place, speed) to nothing at rest over HAND_MS */
  private handApply(out: BallView[], now: number) {
    const T = HAND_MS, u = Math.min(1, Math.max(0, (now - this.handAt) / T));
    if (u >= 1) return this.hand.clear();
    const a = 2 * u * u * u - 3 * u * u + 1, b = (u * u * u - 2 * u * u + u) * (T / 1000);
    for (const v of out) {
      const h = this.hand.get(v.id);
      if (!h) continue;
      v.x += a * h.x + b * h.vx;
      v.y += a * h.y + b * h.vy;
    }
  }
  /* the still field since the game ended: when it began, its drawn moment (run on from the last frame's at the clock's
     rate, never back), when that was last advanced, and where each ball was drawn as it began */
  private still: { at: number; tick: number; self: number; last: number; from: Map<number, BallView> } | null = null;
  private stillView(now: number): { balls: BallView[]; renderTick: number } {
    /* events are in the past of what's drawn: shown as they arrive */
    this.flushEvents(Infinity);
    const rate = this.clock.rate;
    if (!this.still) {
      const ld = this.lastDrawn, dt = ld ? Math.max(0, now - ld.at) : 0;
      const tick = ld ? ld.tick + dt * rate : this.serverTickNow(now);
      this.still = { at: now, tick, self: ld ? ld.self + dt * rate : tick, last: now, from: new Map((ld?.balls ?? []).map((b) => [b.id, b])) };
    } else {
      const dt = Math.max(0, now - this.still.last);
      this.still.tick += dt * rate;
      this.still.self += dt * rate;
      this.still.last = now;
    }
    const st = this.still;
    this.viewTicks = { self: st.self, others: st.self, input: this.seq - 1 + this.inAlpha + this.seqTick };
    const snap = this.snaps[this.snaps.length - 1];
    if (!snap) return { balls: [], renderTick: st.tick };
    const u = Math.max(0, Math.min(1, (now - st.at) / STILL_EASE));
    const e = u < 0.5 ? 2 * u * u : 1 - (-2 * u + 2) ** 2 / 2;
    const out: BallView[] = [];
    for (const [id, sb] of snap.balls) {
      const was = st.from.get(id);
      const d = was && sb.flags & BF_ALIVE && was.flags & BF_ALIVE ? Math.hypot(was.x - sb.x, was.y - sb.y) : Infinity;
      /* (a ball drawn far from its spot, a guess the room didn't make, is drawn at its spot at once) */
      const keep = id === this.you && d < STILL_KEEP, ease = !keep && d < BLEND_MAX && e < 1;
      out.push({
        id,
        x: keep ? was!.x : ease ? was!.x + (sb.x - was!.x) * e : sb.x,
        y: keep ? was!.y : ease ? was!.y + (sb.y - was!.y) * e : sb.y,
        vx: 0,
        vy: 0,
        flags: sb.flags,
        z: sb.z ?? 0,
        shield: ((sb.keys ?? 0) & BK_SHIELD) !== 0,
        ...(sb.can ? { cannon: { n: sb.can, aim: sb.aim ?? 0, chg: sb.chg ?? 0, in: sb.cin ?? 0 } } : {}),
        ...(sb.layer! & 7 ? { fl: sb.layer! & 7 } : {}),
        ...(sb.oily ? { oily: sb.oily } : {}),
        ...(sb.slow ? { slow: sb.slow } : {}),
        ...(sb.hvy ? { hvy: sb.hvy } : {}),
        ...(sb.sr ? { sr: sb.sr } : {}),
        ...(sb.gp ? { gp: sb.gp } : {}),
        ...(id === PUCK_ID && this.balls.get(PUCK_ID) && radiusOf(this.balls.get(PUCK_ID)!.body) !== PHYS.puckRadius ? { r: radiusOf(this.balls.get(PUCK_ID)!.body) } : {}),
        ...(sb.sh && sb.a !== undefined ? { shape: sb.sh, a: sb.a } : {}),
        ...(sb.w ? { w: sb.w } : {}),
      });
    }
    return { balls: out, renderTick: st.tick };
  }

  /* ---------- pops meet (shared/serverEventsLive.ts POP_MEET) ----------
     A tag the server's word brings (cause tag or hunter: returns, kisses, Tagball) with your ball, or between two balls
     near yours, while the two drawn balls are apart (up to POP_MEET.far tiles, nearGap for others): the popped ball
     (the tagger, when you're the one popped) eases into contact over POP_MEET.ms, and the pop shows then, never later
     than POP_MEET.most after the word. A tagger that moved keeps that offset as a correction (it blends back). */
  private meetPop(ev: GameEvent & { k: 'pop' }) {
    if (!this.popMeetOn || !this.predict || ev.by === undefined || (ev.cause !== 'tag' && ev.cause !== 'hunter') || this.meets.has(ev.id) || this.meets.has(ev.by)) return false;
    const a = this.drawnLast.get(ev.id), b = this.drawnLast.get(ev.by), me = this.drawnLast.get(this.you);
    if (!a || !b) return false;
    const mine = ev.id === this.you || ev.by === this.you;
    if (!mine && (!me || Math.hypot(a.x - me.x, a.y - me.y) > POP_MEET.nearYou)) return false;
    const gap = Math.hypot(a.x - b.x, a.y - b.y) - this.meetR(ev.id) - this.meetR(ev.by);
    if (gap <= 0.025 || gap > (mine ? POP_MEET.far : POP_MEET.nearGap)) return false;
    const mover = ev.id === this.you ? ev.by : ev.id, anchor = mover === ev.id ? ev.by : ev.id;
    const v = mover === ev.id ? a : b;
    this.meets.set(mover, { ev, at: performance.now(), mover, anchor, popped: ev.id, from: { x: v.x, y: v.y }, view: { ...v } });
    return true;
  }
  private meetR(id: number) {
    const b = this.balls.get(id)?.body;
    return b ? radiusOf(b) : PHYS.ballRadius;
  }
  /* the meets this frame: the mover drawn on its way into contact (the popped ball drawn on till then, though the
     server's word has it gone), and each that's arrived shown */
  private meetView(out: BallView[], now: number) {
    for (const m of [...this.meets.values()]) {
      let anc = out.find((v) => v.id === m.anchor);
      if (!anc) {
        const last = this.drawnLast.get(m.anchor);
        if (!last) { this.meetDone(m, now); continue; }
        anc = { ...last };
        out.push(anc);
      }
      let mv = out.find((v) => v.id === m.mover);
      if (!mv) {
        mv = { ...m.view };
        out.push(mv);
      }
      /* (a neutral flag handed over: drawn on the popped ball till the pop shows, not on both) */
      const CARRY = BF_RED_FLAG | BF_BLUE_FLAG | BF_NEUTRAL_FLAG, popV = m.mover === m.popped ? mv : anc, tagV = popV === mv ? anc : mv;
      if (popV.flags & CARRY && tagV.flags & CARRY) tagV.flags &= ~CARRY;
      const k = Math.min(1, (now - m.at) / POP_MEET.ms), e = 1 - (1 - k) * (1 - k);
      const dx = m.from.x - anc.x, dy = m.from.y - anc.y, d = Math.hypot(dx, dy) || 1, rr = this.meetR(m.mover) + this.meetR(m.anchor);
      const tx = anc.x + (dx / d) * rr, ty = anc.y + (dy / d) * rr;
      m.was = { x: mv.x, y: mv.y };
      mv.x = m.from.x + (tx - m.from.x) * e;
      mv.y = m.from.y + (ty - m.from.y) * e;
      m.now = { x: mv.x, y: mv.y };
      if (k >= 1 || now - m.at >= POP_MEET.most) {
        this.meetDone(m, now);
        /* (the popped ball goes with its pop, this frame) */
        if (!this.balls.get(m.popped)?.body.isActive()) {
          const i = out.findIndex((v) => v.id === m.popped);
          if (i >= 0) out.splice(i, 1);
        }
      }
    }
  }
  private meetDone(m: { ev: GameEvent; at: number; mover: number; from: { x: number; y: number }; was?: { x: number; y: number }; now?: { x: number; y: number } }, now: number) {
    this.meets.delete(m.mover);
    /* a mover still in play (the tagger) keeps where it was drawn, blending back from there */
    const b = this.balls.get(m.mover);
    if (b?.body.isActive() && m.was && m.now) {
      b.err.x += m.now.x - m.was.x;
      b.err.y += m.now.y - m.was.y;
    }
    if (this.meetStats.length < 5000) this.meetStats.push({ ms: now - m.at, gap: m.now ? Math.hypot(m.now.x - m.from.x, m.now.y - m.from.y) : 0 });
    this.onEvent?.(m.ev, false);
  }

  handover(ev: GameEvent): boolean {
    if (ev.k !== 'grab') return false;
    const q = this.pendingEvents;
    let tick = -1;
    for (let i = 0; i < q.length; i++) if (q[i].ev === ev) { tick = q[i].tick; break; }
    if (tick < 0) return false;
    for (let i = 0; i < q.length; i++) {
      const e = q[i].ev;
      if (q[i].tick === tick && e.k === 'pop' && e.by === ev.id) return true;
    }
    return false;
  }
  /* the flag's spot pulses for this event: a grab that takes the flag from its spot, not a handover */
  spotPulse(ev: GameEvent): boolean {
    return ev.k === 'grab' && !ev.hand && !this.handover(ev);
  }

  private flushEvents(renderTick: number) {
    if (!this.pendingEvents.length) return;
    let i = 0, threw = true;
    try {
      for (; i < this.pendingEvents.length; i++) {
        const p = this.pendingEvents[i];
        /* Never hold an event more than half a second, even if the clock estimate is off. */
        if (p.tick > renderTick && p.tick - this.lastSnapTick > -30) break;
        if (p.ev.k === 'feat') this.featsView[p.ev.i] = { s: p.ev.s, u: p.ev.u ?? 0 };
        /* more than a second older than the newest snapshot (the page was asleep): only what changes state, no sounds or effects piling up */
        if (this.lastSnapTick - p.tick > TICK_RATE && !(p.ev.k === 'spawn' || p.ev.k === 'spawnAt' || p.ev.k === 'pu' || p.ev.k === 'puEnd' || (p.ev.k === 'pop' && p.ev.id === this.you))) continue;
        /* effects we already showed from a prediction: a bomb is only effects, but a pop also changes state (it ends your powerups) */
        const fxKey = p.ev.k === 'pop' ? `pop:${p.ev.id}` : p.ev.k === 'bomb' ? `bomb:${p.ev.f}` : p.ev.k === 'blast' ? `blast:${p.ev.id}` : p.ev.k === 'shock' ? `shock:${p.ev.id}` : p.ev.k === 'slowmo' ? `slowmo:${p.ev.id}` : p.ev.k === 'cap' ? `cap:${p.ev.id}` : p.ev.k === 'gpu' ? `gpu:${p.ev.what}:${p.ev.id}` : p.ev.k === 'pu' && !p.ev.rep ? `pu:${p.ev.id}:${p.ev.kind}` : '';
        /* (a pickup guess runs the server's word by a round trip at most: a shorter window, so a second one soon after shows) */
        const shown = p.ev.k === 'grab' ? this.grabShown(p.ev, p.tick) : !!fxKey && performance.now() - (this.fxSeen.get(fxKey) ?? -1e9) < (p.ev.k === 'pu' ? 1000 : 1500);
        if (p.ev.k === 'pop' || p.ev.k === 'grab' || p.ev.k === 'cap' || p.ev.k === 'bomb' || p.ev.k === 'pu') {
          const mine = 'id' in p.ev && p.ev.id === this.you;
          
        }
        if ((p.ev.k === 'ret' && p.ev.by !== undefined) || this.handover(p.ev)) {}
        /* (a cap guessed and shown: the server's word for it, game/capMoment.ts plays the crowd it held) */
        if (shown && p.ev.k === 'cap') this.onCapSure?.(p.ev.id);
        if (shown && p.ev.k !== 'pop') continue;
        /* your own kick, shown already from prediction at that tick (a kick the page didn't foresee still shows) */
        if (p.ev.k === 'kick' && p.ev.id === this.you) {
          /* (a late press runs a few ticks after prediction ran it: the same kick) */
          const at = this.kicksShown.findIndex((t) => Math.abs(t - p.tick) <= 6);
          if (at >= 0) { this.kicksShown.splice(at, 1); continue; }
        }
        /* (powers hook) your own blink: each one the server confirms matches one shown from prediction in the last second */
        if (p.ev.k === 'blink' && p.ev.id === this.you) {
          const now = performance.now();
          while (this.myBlinks.length && now - this.myBlinks[0] > 1000) this.myBlinks.shift();
          if (this.myBlinks.length) { this.myBlinks.shift(); continue; }
        }
        /* (a tag whose drawn balls are apart: they meet first, meetPop) */
        if (p.ev.k === 'pop' && !shown && this.meetPop(p.ev)) continue;
        this.onEvent?.(p.ev, shown, p.ev.k === 'grab' && this.handHeard(p.ev, p.tick));
      }
      threw = false;
    } finally {
      const n = threw ? i + 1 : i;
      if (n) this.pendingEvents.splice(0, n);
    }
  }

  private flagSlots(bit: number) {
    let n = 0;
    for (const f of this.map?.flags ?? []) if (this.carryBit(f.i) === bit) n++;
    return n;
  }
  /* (the snapshot's word: a ball other than `id` holds a flag of this one's kind, and every flag of that kind is held) */
  private flagTaken(flag: number, id: number, snap: Snap) {
    const bit = this.carryBit(flag);
    let n = 0, other = false;
    for (const [bid, sb] of snap.balls) if (bid !== EGG_ID && sb.flags & BF_ALIVE && sb.flags & bit) { n++; if (bid !== id) other = true; }
    return other && n >= this.flagSlots(bit);
  }
  /* (false: as before, any snapshot showing the old carrier with the flag ends a guessed handover; for tests) */
  handKeep = true;
  /* Invariant: a flag handed on by a guessed tag stands exactly as long as that guessed pop does. A snapshot from before
     the guessed tick (ack < seq + 2, the pop's own limit) that still shows the popped carrier holding it refutes nothing. */
  private handStands(g: { flag: number; from?: number; seq?: number }, snap: Snap) {
    if (!this.handKeep || g.from === undefined || g.seq === undefined || snap.ack >= g.seq + 2) return false;
    const sb = snap.balls.get(g.from);
    if (!sb || !(sb.flags & BF_ALIVE) || !(sb.flags & this.carryBit(g.flag))) return false;
    return g.from === this.you ? !!this.predPop?.tag && this.predPop.seq === g.seq : this.predOthers.get(g.from)?.seq === g.seq;
  }
  private oneHolder(out: BallView[]) {
    const snap = this.snaps[this.snaps.length - 1];
    this.contested = 0;
    for (const bit of CARRY_BITS) {
      let n = 0;
      for (const v of out) if (v.flags & bit) n++;
      if (n <= 1 || n <= this.flagSlots(bit)) continue;
      this.contested |= bit;
      for (const v of out) if (v.flags & bit && !((snap?.balls.get(v.id)?.flags ?? 0) & bit)) v.flags &= ~bit;
    }
  }
  /* kinds of flag (carry bits) whose guesses waited in the last frame drawn */
  private contested = 0;

  private carryBit(flag: number) {
    const t = this.map?.features[flag]?.team;
    return t === TEAM_RED ? BF_RED_FLAG : t === TEAM_BLUE ? BF_BLUE_FLAG : BF_NEUTRAL_FLAG;
  }

  teamOf(id: number): Team {
    return this.players.get(id)?.team ?? 0;
  }
}

/* a `state` message that says Ranked line game, read from its text before it is parsed (Add ping, simRanked). A rated
   Quick Play verdict is not one: Add ping is allowed there */
function simPeekRanked(d: string): boolean {
  return d.startsWith('{"t":"state"') && d.includes('"ranked":true');
}
