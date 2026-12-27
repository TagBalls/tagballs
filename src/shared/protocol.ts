import type { Team, PowerupKind } from './constants';
import type { MapDef, MapMode } from './map';
import type { Rules } from './rules';
import type { EggState } from './simData/eggball';
import type { QpXpView } from './qpXpRule';
import type { WatchWhy } from './watchWhy';
import type { PlayerVerdict, RatedResult, RatedVerdict } from './rated';
import type { ScrimRoomInfo, TeamTagInfo } from './teams';
import type { RoomStaffMove } from './staff';
import type { MapQueueView } from './mapQueue';
import type { SandboxAction, SandboxView } from './sandbox';
import type { HangMapState, HangMapsInfo } from './hangMaps';

import type { ModeResult, ModeState } from './modes';
import type { PartyView } from './minis/types';
import type { RunResult } from './runs';
import type { LivesState } from './lives';

import type { RtcSignal, VoiceChannel, VoicePeer } from './voice';

/* ---------- Binary frames ---------- */

/* Bumped whenever client and room must match; matchmaking only joins rooms on the current version. */
/* 15: the Sitter powerup (a new kind and action code, GameState.sitters), rotating powerup spots, Nimble gravity and
   picking a checkpoint on respawn */
/* 16: the new modes (shared/modes.ts): Race, Hangout, Infection, Light trails and Frisbee (map modes, GameState.mode,
   EndResult.mode, the 'mode' messages, EggState's disc fields); also run records (shared/runs.ts): the 'run' message and
   the runRestart key; and matchmaking and ranked: the 'concede' vote (GameState.concede), OFM's hold-time win, the ranked
   season on results; groups' minimum ping (pong.hold) and co-hosts */
/* 17: team voice chat (shared/voice.ts): the 'voice' and 'rtc' messages both ways; abilities (shared/abilities.ts): two
   ability key bits in the input's keys byte and an aim (u16) after it, the per-ball ability block after the snapshot's
   balls, GameState.arrows */
/* 17 also: Jumping (MapDef.jump, shared/air.ts HOP: a hop on the action key, low wall tiles '_'), so older clients would
   mispredict hops on those maps */
/* 18: the gravity powerups (Triple Jump, Wall Jump, Glide, Ground Pound, Jet Burst: new kinds and action code 11, and
   BallSnap.gp after a ball's piece block) */
/* 18 also: Lives (GameState.lives, the 'lives' rule, extra life marks) and Endless runs (GameState.endless,
   EndResult.endless); older clients just don't show them */
/* 19: the Jump key and Boost: the input's keys grow past a byte (KEY_JUMP 128 in the low byte; KEY_BOOST 256 and
   KEY_SPLIT 512 in a byte after it: 7 bytes, 9 with an aim), and a ball's keys from 128 up ride in the snapshot's
   extra keys block (SNAP_XK_MARK) after the abilities' block */
/* 20: Boost and Boostball live (older clients don't predict boost) */
/* 21: arenas with a ceiling (MapDef.shell, shared/shell.ts: Boostball's Skyvault): balls ride the walls and the
   ceiling and fly, every ball's surface, height and climb in a tagged block (SNAP_SHELL_MARK 0xB9); older clients
   would predict balls through the walls */
/* 22: Slow-mo (a new powerup kind, action code 12 ACT_SLOW, the 'slowmo' event, and the snapshot's Slow-mo block
   SNAP_SLOW_MARK 0xB3); older clients would mispredict slowed balls and don't know the kind */
/* 23: Heavy (a new powerup kind, action code 13 ACT_HEAVY, and the snapshot's Heavy block SNAP_HEAVY_MARK 0xB4); older
   clients would mispredict heavy balls and don't know the kind. Replays from before have no Heavy block and play as before. */
/* 24: cannons turn with Left and Right (shared/cannonSpinLive.ts) and hold you up to 10 s, with the snapshot's cannon
   block (SNAP_CANNON_MARK 0xB6: ticks inside past a byte, the turn's ramp, keys held since rolling in); older clients
   would mispredict the barrel. Replays don't carry piece state, so old ones play as before. */
/* 25: Box2D's early hit takes the ball's real path (shared/physFixLive.ts CORNER_PASS, TOI_TOUCH: a pass round a corner
   is no hit; a real one bounces along the normal where it touches, its point there); older pages would predict the old
   bounces off corners and posts. Snapshots and replays are unchanged. */
export const PROTOCOL_VERSION = 25;
export const ONESPACE_PROTO_ADD = 1000;
/* the line a page whose room module lacks the 3D engine shows for such a room */
export const ONESPACE_LINE = 'This room needs the new engine. Reload to play.';

const BIN_INPUT = 1;
const BIN_SNAPSHOT = 2;

export const BF_ALIVE = 1;
export const BF_RED_FLAG = 2;
export const BF_BLUE_FLAG = 4;
export const BF_NEUTRAL_FLAG = 8;
export const BF_GRIP = 16;
export const BF_BLAST = 32;
export const BF_HUNTER = 64;
/* in the air off a ramp: the ball carries 8 more bytes, height z and its speed vz (f32) */
export const BF_AIR = 128;
/* High bit of a ball's keys byte: a carrier who just grabbed and can't be tagged yet. */
export const BK_SHIELD = 0x80;
/* Next bit of the keys byte: the ball carries 7 more bytes (SNAP_EXT): the flags from bit 8 up (u32), then its
   paralysis (stun), shock floor lock and dash rest in ticks (u8 each). Only balls with any of them set send it. The
   flags only fill the u32's low 3 bytes, so its top byte carries the ticks still frozen solid (older clients drop it),
   and a shock lock never passes 63, so the lock byte's top 2 bits carry the Oil charges left. A lock and a dash or blink
   rest never pass 31, so their bytes' bit 5 and bits 5 to 7 carry the oily counter (BallSnap.oily: dash rest byte the
   low 3 bits, lock byte the top one). */
const BK_EXT = 0x40;
/* Next bit down: the ball carries SNAP_PIECE more bytes for the motion pieces (pieces.ts PieceState, layers.ts): its
   layer, the cannon it's in, aim, charge, ticks inside, cannon rest and the cannon that rest is for (u8 each). Only
   balls with any of them set send it, so maps without loops or cannons send exactly what they did. */
const BK_PIECE = 0x20;
/* Flags from bit 8 up (in BallSnap.flags; a single byte on the wire otherwise). */
/* paralyzed: the shock floor (keys off, gliding as on ice) */
export const BF_STUN = 1 << 8;
/* holding a Freeze Bomb (sent with BF_BLAST too: it saves you and gets you through a gate just like a Rolling Bomb) */
export const BF_FREEZE = 1 << 9;
export const BF_INVIS = 1 << 10;
export const BF_SHRINK = 1 << 11;
export const BF_GROW = 1 << 12;
export const BF_LIGHT = 1 << 13;
export const BF_DASH = 1 << 14;
export const BF_MAGNET = 1 << 15;
export const BF_REPEL = 1 << 16;
export const BF_BOUNCY = 1 << 17;
export const BF_BRAKE = 1 << 18;
export const BF_OIL = 1 << 19;
/* holding a Mine (not yet dropped) */
export const BF_MINE = 1 << 20;
export const BF_BLINK = 1 << 21;
/* Dash and Blink charges left (2 bits each), and what the action key does (3 bits: physics.ts ACT_*) */
export const BF_DASH_SHIFT = 22;
export const BF_BLINK_SHIFT = 24;
export const BF_ACT_SHIFT = 26;
/* holding a Swap (custom games only, shared/swap.ts); above the action bits, so older clients just ignore it */
export const BF_SWAP = 1 << 29;
/* frozen solid by a Freeze Bomb (the ticks left ride in the extra block: BallSnap.frozen) */
export const BF_FROZEN = 1 << 30;
export const dashCharges = (flags: number) => (flags >>> BF_DASH_SHIFT) & 3;
export const blinkCharges = (flags: number) => (flags >>> BF_BLINK_SHIFT) & 3;
/* the action code's fourth bit (Grapple is 8, physics.ts ACT_GRAPPLE): the top bit of the flags, so codes 0 to 7 send
   exactly what they did and older clients read a Grapple as no action */
export const BF_ACT_HI = 1 << 31;
export const actionOf = (flags: number) => ((flags >>> BF_ACT_SHIFT) & 7) | ((flags >>> 28) & 8);

/* An input: seq, keys (bits 0-4 the move and action keys, 5-6 the ability keys: shared/abilities.ts KEY_AB1/KEY_AB2,
   7 the Jump key: constants.ts KEY_JUMP) and, when there is one, the aim (u16: 1 + a 4096th of a turn toward the
   pointer; abilities only), then, when any key past the first byte is held (KEY_BOOST, KEY_SPLIT), a byte of them
   (keys >> 8). 6 bytes with neither, 7 with the high byte, 8 with the aim, 9 with both. */
export function encodeInput(seq: number, keys: number, aim = 0) {
  const hi = (keys >>> 8) & 0xff;
  const b = new ArrayBuffer(6 + (aim ? 2 : 0) + (hi ? 1 : 0));
  const v = new DataView(b);
  v.setUint8(0, BIN_INPUT);
  v.setUint32(1, seq >>> 0, true);
  v.setUint8(5, keys & 0xff);
  if (aim) v.setUint16(6, aim, true);
  if (hi) v.setUint8(aim ? 8 : 6, hi);
  return b;
}

/* every key bit an input may carry (constants.ts KEY_UP..KEY_ITEM, and abilitySets.ts KEY_AB3) */
export const INPUT_KEYS = 0xfff;

export interface BallSnap {
  id: number;
  flags: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  /* the keys this player held this tick, so others can be predicted with what they really press */
  keys?: number;
  /* spin (radians a second): balls roll, and spin changes how they come off walls and each other */
  w?: number;
  z?: number;
  vz?: number;
  /* the air jumps its 3D engine flight has used (SNAP_AJ_MARK): 1 listed, 0 another BF_AIR ball; undefined without the block */
  aj?: number;
  /* ticks still paralyzed, ticks before a shock floor can paralyze it again, ticks before it can dash again */
  stun?: number;
  /* ticks still frozen solid (a Freeze Bomb) */
  frozen?: number;
  /* Oil charges left (0 to 3; on the wire the top 2 bits of the lock byte: a lock never passes 63) */
  oilc?: number;
  /* oily tracks: steps of POWER.oilyStep ticks still oily (0 to 15; on the wire in the lock and dash rest bytes) */
  oily?: number;
  lock?: number;
  dcd?: number;
  /* motion pieces (BK_PIECE): layer, cannon, aim, charge, ticks inside, rest, rest's cannon */
  layer?: number;
  can?: number;
  aim?: number;
  chg?: number;
  cin?: number;
  crest?: number;
  cfrom?: number;
  /* the gravity powerups (powers.ts gpWire): held, Jet Burst charges, a Ground Pound under way, Triple Jump's air jumps
     left. On the wire after the piece block (BK_PIECE, its layer byte's top bit says it's there), 2 bytes */
  gp?: number;
  /* the keys it held from KEY_JUMP up (keys >> 7: 1 Jump, 2 Boost, 4 Jump on its own key), in the extra keys block */
  xk?: number;
  /* a ball shape (shared/shapes.ts): its shape and angle, from the shape block (SNAP_SHAPE_MARK); not in the ball's bytes */
  sh?: number;
  a?: number;
  /* Slow-mo (SNAP_SLOW_MARK): ticks still slowed, and 1 while it holds a Slow-mo; not in the ball's bytes */
  slow?: number;
  slh?: number;
  /* Heavy (SNAP_HEAVY_MARK): ticks of heavy left to spend, and 1 while heavy now; not in the ball's bytes */
  hvy?: number;
  hvo?: number;
  /* Rocket and Spin dash (SNAP_SR_MARK): gauge | charge << 8 | bits << 16; not in the ball's bytes */
  sr?: number;
  /* a ball in a cannon (SNAP_CANNON_MARK): the barrel's turn ramp (pieces.ts PieceState.cturn) and the keys held since
     rolling in (ck0); its ticks inside (cin) ride there in full when past a byte; not in the ball's bytes */
  cturn?: number;
  ck0?: number;
}

/* Header: type u8, tick u32, ack u32, count u8, input buffer u8. Ball: id u8, flags u8, x y vx vy f32, keys u8, spin f32 = 23 bytes.
 The input buffer byte is per client: bit 7 set when the server ran out of that client's inputs this tick, the low
 7 bits how many of its inputs are still queued. Clients use it to send inputs just early enough. */
const SNAP_HEADER = 11;
const SNAP_STARVED = 0x80;
const SNAP_BALL = 23;
const SNAP_AIR = 8;
const SNAP_EXT = 7;
const SNAP_PIECE = 7;
/* the piece block's layer byte's top bit: 2 bytes of gravity powerups (BallSnap.gp) follow the block */
const PIECE_GP = 0x80;

/* props: the contraptions' block (shared/contraptions.ts ctSnapBytes: 0xC7, or 0xC8 on wire 3 with float32 states, a count, then each changed prop's record),
   after the balls. Additive: a decoder that doesn't know it reads its balls and stops, and a map without contraptions
   never has one. ab: the abilities' per-ball block (shared/abilities.ts abSnapBlock), between the balls and the props:
   SNAP_AB_MARK, its length (u16), then the block. Only games with abilities send one. */
const SNAP_AB_MARK = 0xab;
/* Tagged blocks (protocol 19): after the abilities' block, any number of blocks each a mark from 0xB0 to 0xBF, a length
   (u16) and that many bytes; a decoder skips the marks it doesn't know, so new ones are additive. The extra keys block
   (SNAP_XK_MARK): (id u8, xk u8) for each ball holding a key from KEY_JUMP up (BallSnap.xk). Extra blocks the caller
   hands over (`tagged`, already marked and sized: tagBlock) go after it. */
/* the air jumps block (j3aj, server-rs room.rs SNAP_AJ_MARK): the ids of the balls in a 3D engine flight whose air jump
   is used; sent with the Jump 3D rule on and a ball in an engine flight, even empty (then every BF_AIR ball's `aj` is 0) */
const SNAP_AJ_MARK = 0xb1;
const SNAP_XK_MARK = 0xb7;
/* The Slow-mo block (protocol 22): (id u8, ticks still slowed u8, bits u8: 1 holds a Slow-mo) for each ball slowed or
   holding one (BallSnap.slow, BallSnap.slh). Older clients skip it. */
const SNAP_SLOW_MARK = 0xb3;
/* The Heavy block (protocol 23): (id u8, ticks of heavy left u8, bits u8: 1 heavy now) for each ball holding a Heavy or
   heavy now (BallSnap.hvy, BallSnap.hvo). Older clients skip it. */
const SNAP_HEAVY_MARK = 0xb4;
/* The cannon block (protocol 24): (id u8, ticks inside u16, turn ramp i8, keys held since rolling in u8) for each ball
   in a cannon with a ramp, held keys or more than 255 ticks inside (BallSnap.cin, cturn, ck0). Older clients skip it. */
const SNAP_CANNON_MARK = 0xb6;
/* The cannon aim block (server-rs cannon.rs, cannon-keep): (cannon n u8, kept aim u8) for each cannon whose kept aim (the
   aim it was last fired at this game) is not its first; none while every cannon is on its first aim. Older clients
   skip it and draw an empty barrel at its first aim. */
export const SNAP_CANNON_AIM_MARK = 0xb2;
const NO_AIMS: ReadonlyMap<number, number> = new Map();
/* the cannon aim block's kept aims by cannon number (empty without one) */
export function readCannonAims(b: Uint8Array | undefined): ReadonlyMap<number, number> {
  if (!b || b.length < 2) return NO_AIMS;
  const m = new Map<number, number>();
  for (let k = 0; k + 1 < b.length; k += 2) m.set(b[k], b[k + 1]);
  return m;
}
/* The Rocket and Spin dash block (server-rs spinrocket.rs SNAP_SR_MARK): (id u8, Rocket's gauge u8, the charge u8 with
   128 for a spin to the left, bits u8: launches left 0 to 3, 4 thrusting, rest ticks << 3) for each ball holding
   either (BallSnap.sr, packed gauge | charge << 8 | bits << 16). Older clients skip it. */
const SNAP_SR_MARK = 0xba;
const isTag = (b: number) => b >= 0xb0 && b <= 0xbf;

export function decodeSnapshot(buf: ArrayBuffer) {
  const v = new DataView(buf);
  if (v.getUint8(0) !== BIN_SNAPSHOT) return null;
  const tick = v.getUint32(1, true);
  const ack = v.getUint32(5, true);
  const n = v.getUint8(9);
  const buffer = v.getUint8(10);
  const balls: BallSnap[] = [];
  let o = SNAP_HEADER;
  for (let i = 0; i < n; i++) {
    const s: BallSnap = {
      id: v.getUint8(o),
      flags: v.getUint8(o + 1),
      x: v.getFloat32(o + 2, true),
      y: v.getFloat32(o + 6, true),
      vx: v.getFloat32(o + 10, true),
      vy: v.getFloat32(o + 14, true),
      keys: v.getUint8(o + 18),
      w: v.getFloat32(o + 19, true),
      z: 0,
      vz: 0,
    };
    o += SNAP_BALL;
    if (s.flags & BF_AIR) {
      s.z = v.getFloat32(o, true);
      s.vz = v.getFloat32(o + 4, true);
      o += SNAP_AIR;
    }
    if (s.keys! & BK_EXT) {
      s.keys = s.keys! & ~BK_EXT;
      s.flags |= v.getUint32(o, true) << 8;
      if (v.getUint8(o + 3)) s.frozen = v.getUint8(o + 3);
      s.stun = v.getUint8(o + 4);
      const lk = v.getUint8(o + 5);
      s.lock = lk & 31;
      if (lk >> 6) s.oilc = lk >> 6;
      const dc = v.getUint8(o + 6);
      s.dcd = dc & 31;
      const oily = (dc >> 5) | (((lk >> 5) & 1) << 3);
      if (oily) s.oily = oily;
      o += SNAP_EXT;
    }
    if (s.keys! & BK_PIECE) {
      s.keys = s.keys! & ~BK_PIECE;
      const lb = v.getUint8(o);
      s.layer = lb & 0x7f;
      s.can = v.getUint8(o + 1);
      s.aim = v.getUint8(o + 2);
      s.chg = v.getUint8(o + 3);
      s.cin = v.getUint8(o + 4);
      s.crest = v.getUint8(o + 5);
      s.cfrom = v.getUint8(o + 6);
      o += SNAP_PIECE;
      if (lb & PIECE_GP) {
        s.gp = v.getUint16(o, true);
        o += 2;
      }
    }
    balls.push(s);
  }
  /* the abilities' block, if any (shared/abilities.ts readAbBlock) */
  let ab: Uint8Array | undefined;
  if (o + 3 <= buf.byteLength && v.getUint8(o) === SNAP_AB_MARK) {
    const len = v.getUint16(o + 1, true);
    ab = new Uint8Array(buf, o + 3, Math.min(len, buf.byteLength - o - 3));
    o += 3 + len;
  }
  /* tagged blocks (protocol 19): the extra keys, and any others (skipped here unless known; `tags` has them by mark) */
  const tags = new Map<number, Uint8Array>();
  while (o + 3 <= buf.byteLength && isTag(v.getUint8(o))) {
    const mark = v.getUint8(o), len = v.getUint16(o + 1, true);
    const body = new Uint8Array(buf, o + 3, Math.min(len, buf.byteLength - o - 3));
    tags.set(mark, body);
    if (mark === SNAP_XK_MARK) for (let k = 0; k + 1 < body.length; k += 2) {
      const ball = balls.find((x) => x.id === body[k]);
      if (ball) ball.xk = body[k + 1];
    }
    if (mark === SNAP_SLOW_MARK) for (let k = 0; k + 2 < body.length; k += 3) {
      const ball = balls.find((x) => x.id === body[k]);
      if (!ball) continue;
      if (body[k + 1]) ball.slow = body[k + 1];
      if (body[k + 2] & 1) ball.slh = 1;
    }
    if (mark === SNAP_HEAVY_MARK) for (let k = 0; k + 2 < body.length; k += 3) {
      const ball = balls.find((x) => x.id === body[k]);
      if (!ball) continue;
      if (body[k + 1]) ball.hvy = body[k + 1];
      if (body[k + 2] & 1) ball.hvo = 1;
    }
    if (mark === SNAP_SR_MARK) for (let k = 0; k + 3 < body.length; k += 4) {
      const ball = balls.find((x) => x.id === body[k]);
      if (ball) ball.sr = body[k + 1] | (body[k + 2] << 8) | (body[k + 3] << 16);
    }
    if (mark === SNAP_AJ_MARK) for (const ball of balls) if (ball.flags & BF_AIR) ball.aj = body.includes(ball.id) ? 1 : 0;
    if (mark === SNAP_CANNON_MARK) for (let k = 0; k + 4 < body.length; k += 5) {
      const ball = balls.find((x) => x.id === body[k]);
      if (!ball) continue;
      ball.cin = body[k + 1] | (body[k + 2] << 8);
      const ct = (body[k + 3] << 24) >> 24;
      if (ct) ball.cturn = ct;
      if (body[k + 4]) ball.ck0 = body[k + 4];
    }
    o += 3 + len;
  }
  /* the contraptions' props block, if any (shared/contraptions.ts ctTakeBlock reads it) */
  const props = o < buf.byteLength ? new Uint8Array(buf, o) : undefined;
  return { tick, ack, balls, queued: buffer & 0x7f, starved: (buffer & SNAP_STARVED) !== 0, props, ab, tags };
}

/* ---------- JSON messages ---------- */

export interface RoomSettings {
  timeLimitMin: number;
  capLimit: number;
  /* end early when a team leads by this many caps; 0 = off */
  mercy: number;
  teamSize: number;
  bots: boolean;
  mapId: string;
  /* private games only: shown in the custom games list for anyone to join */
  listed: boolean;
  title: string;
  botLevel: 'trainee' | 'rookie' | 'regular' | 'elite' | 'expert';
  /* custom games: the bots step down a level for the rest of a game when the server falls behind (server/roomHeal.ts);
     public rooms always may. Missing: off */
  botEase?: boolean;
  specFull?: boolean;
  /* neutral flag, private games: seconds after a cap before the flag can be taken again (0 = right away) */
  flagReset?: number;
  /* gravity maps: 'classic' (the default: plus a jump in the air near the top of a jump) or 'new' (one jump) */
  gravityStyle?: 'new' | 'classic';
  /* private games: the host sends a password to set it ('' removes it); everyone only ever sees `locked` */
  password?: string;
  locked?: boolean;
  /* private games: play through a map list; when a game ends the next map in it loads. The host sends the list with
     `maps` (null turns it off); everyone gets it back without `maps`, with `n` maps, `at` (1-based place of the
     current map, 0 if it isn't in the list) and `next` (the next map's name, once known). */
  list?: RoomList | null;
  /* private games: maps the host ticked in the map browser, played one per game like a list (up to POOL_MAX; the
     room checks each is a map custom games can play). The host sends the ids (null clears it; with them, a `list`
     without `maps` sets the order); everyone gets them back, and `list` shows the place in them with `pool: true`.
     Picking a single map clears it. */
  pool?: string[] | null;
  /* private games: the host's advanced settings, only the ones changed from the default (shared/rules.ts) */
  rules?: Rules;
  /* private games: switching teams mid-game, 'fair' (only to help: see shared/teamSwitch.ts, the default), 'any', 'off'.
     Public games are always 'fair'. */
  switching?: 'fair' | 'any' | 'off';
  /* a group's custom game: its map queue (shared/mapQueue.ts), set by the group (never by a client's settings) and
     shown to everyone; when it has a next map, that map loads after a game ends */
  queue?: MapQueueView;
  /* private games: a sandbox (shared/sandbox.ts): no clock, no score limit, tools in a panel, nothing recorded. Set
     before the game starts (the group's settings, or the host in warmup); it stays on for the room's life */
  sandbox?: boolean;
  /* private games: Minimum ping (ms, 0 to 300 in 10s; none: off). The room holds a faster player's inputs by the
     difference, so everyone plays at this ping or more (room.ts holdTick); each player's hold comes in `pong` */
  minPing?: number;
  /* private games: Party mode (server/party.ts): a random mini-game every round, points across `rounds` rounds;
     null turns it off */
  party?: { rounds: number; games?: string[] } | null;
}

export interface RoomList {
  id: string;
  name: string;
  shuffle?: boolean;
  maps?: string[];
  n?: number;
  at?: number;
  next?: string;
  /* the host's ticked maps (RoomSettings.pool), not a saved list */
  pool?: boolean;
}

/* the most maps a host can tick for one game's run (RoomSettings.pool) */
export const POOL_MAX = 50;

export type BotLevel = 'trainee' | 'rookie' | 'regular' | 'elite' | 'expert';
export const BOT_LEVEL_LABEL: Record<BotLevel, string> = { trainee: 'Trainee', rookie: 'Rookie', regular: 'Regular', elite: 'Elite', expert: 'Expert' };
/* "Elite bot" (a bot's tag on its ball, the scoreboard and lists); "Bot" when the level isn't known (old replays) */
export const botTagText = (p: Pick<PlayerInfo, 'botLevel'>) => (p.botLevel && BOT_LEVEL_LABEL[p.botLevel] ? `${BOT_LEVEL_LABEL[p.botLevel]} bot` : 'Bot');

export interface PlayerInfo {
  id: number;
  name: string;
  team: Team;
  bot: boolean;
  /* a bot's difficulty */
  botLevel?: BotLevel;
  /* a spectator waiting to join when a spot opens: their place in line, 1 first */
  queued?: number;
  registered: boolean;
  level: number;
  flair: string | null;
  host?: boolean;
  /* a group's co-leader in its custom game: the host's settings, start and kick (not the password or Make host) */
  cohost?: boolean;
  skin: string;
  celeb: string;
  trail?: string;
  /* store name color key (NAME_COLORS in store.ts) */
  color?: string;
  /* pop effect (POPS in unlocks.ts, or a store pop) */
  pop?: string;
  /* spawn effect (SPAWNS in unlocks.ts, or a store spawn) */
  spawn?: string;
  /* splat design: the floor mark when this ball pops (SPLATS in unlocks.ts, or a store splat) */
  splat?: string;
  /* ground tag (shared/groundMarks.ts): the mark this player sprays with the Spray key ('none': no mark), and its
     tint (MARK_TINTS; absent: their team's color); older clients ignore both */
  mark?: string;
  markTint?: string;
  pet?: string;
  petLv?: number;
  petHappy?: 1;
  /* its color in games without teams (shared/ffaColors.ts FFA_PALETTE index, picked by the room: ffaAssign); older
     clients ignore it */
  fc?: number;
  look?: number;
  /* a picked profile picture (shared/avatars.ts preset id), absent for their ball; older clients ignore it */
  av?: string;
  petName?: string;
  title?: string;
  plus?: boolean;
  /* the account name (profile /u/<user>), registered players only: for Add friend and the player card */
  user?: string;
  /* the player hides their degree (level is then 0) */
  hideLevel?: boolean;
  /* times they prestiged (server/prestige.ts): a badge with the count next to the degree */
  prestige?: number;
  /* last week's board title (shared/boardTitles.ts): 'o' Offense master, 'd' Defense god, 'od' O/D god; older clients ignore it */
  board?: 'o' | 'd' | 'od';
  /* the profile flag they picked (shared/countries.ts), the Tab list shows it by the name; older clients ignore it */
  flag?: string;
  golden?: boolean;
  /* the chat box is open (a bubble by the ball) */
  typing?: boolean;
  /* hasn't touched a key for a while in a live game */
  afk?: boolean;
  inGame?: boolean;
  /* a moderator or admin spectating (players see "Moderator watching") */
  watching?: boolean;
  /* came in with a group (groups.ts): `n` tells this game's groups apart; a public group also gives its name and
     code (/group/<code>), a private one neither */
  group?: { n: number; name?: string; code?: string };
  /* scrims only: the player's team tag (teams.ts) */
  tt?: TeamTagInfo;
  /* ranked leaves (shared/rated.ts): a bot holding the seat of `standFor` who left; a person who took over the seat
     of `forName`; on the end screen, someone who left and wasn't back in time */
  standFor?: string;
  forName?: string;
  left?: boolean;
  /* on the same network or browser as someone else in this game: the game is unranked (never says which network) */
  sameNet?: boolean;
  /* a spare ball (shared/spares.ts): nobody drives it; anyone on its team can take it over */
  spare?: boolean;
}

export const usesReservedName = (p: Pick<PlayerInfo, 'bot' | 'registered' | 'user' | 'name'>) => !p.bot && p.registered && !!p.user && p.name === p.user;

export type Phase = 'warmup' | 'countdown' | 'playing' | 'overtime' | 'ended';

export interface GameState {
  phase: Phase;
  /* the bots play at most this level for the rest of this game (server/roomHeal.ts); pages then call late updates
     "Server catching up" */
  eased?: BotLevel;
  score: [number, number]; /* red, blue */
  /* 4-team games (shared/fourTeams.ts): how many teams play (3 or 4; missing: 2), and green's and gold's points */
  teams?: number;
  score34?: [number, number];
  /* tick when the current phase ends (countdown / playing / end screen), or 0 */
  phaseEnds: number;
  /* clutch time (shared/clutch.ts): play goes on past the buzzer while the team one behind holds the flag; the tick it
     stops at the latest (missing: not on) */
  clutch?: number;
  /* flag index → carrier player id (or 0 when home) */
  flags: { i: number; carrier: number }[];
  /* neutral flag: it can't be taken before this tick (0 = it can) */
  flagLock?: number;
  /* public games: votes to skip this map, and how many it takes */
  skip?: { votes: number[]; need: number };
  /* public games: a vote to kick going on (shared/voteKick.ts): who, who voted, how many it takes, until when (ms) */
  kick?: { id: number; name: string; votes: number[]; need: number; until: number };
  /* public games: how bots are used ('backfill': only for players who leave a 3v3 or bigger game; 'fill': every
     empty seat), and the votes to switch */
  bots?: { mode: 'backfill' | 'fill'; votes: number[]; need: number };
  /* public games, the last seconds of the end screen: the map that won the vote (rematch: this map again, same
     teams, sides swapped) */
  /* (fun: a "For fun" pick, shared/funVote.ts, played once) */
  nextUp?: { id: string; name: string; mode: string; rematch?: boolean; fun?: boolean };
  /* public games, on the end screen: "Stay and chat". votes: who voted to stay; on: it passed, so the next game waits
     (phaseEnds is then the cap) until more than `need` minus one are ready; offered: false after two in a row;
     voteCloses: the tick the map vote closes while staying */
  /* (shared/chatBreakLive.ts, while staying: go: enough are ready; revote / more: who voted Revote and More time;
     revotes: revotes used; capAt: the tick the break can be stretched to at most; vote: the choices after a revote,
     which replace EndResult.vote; step: the room has longer stays, shared/chatBreakLive.ts STAY_TOTAL) */
  chill?: { votes: number[]; ready: number[]; need: number; on: boolean; offered: boolean; voteCloses: number; go?: boolean; revote?: number[]; revotes?: number; more?: number[]; capAt?: number; step?: number; vote?: NonNullable<EndResult['vote']> };
  /* public games, on the end screen (shared/skipWait.ts): votes to start the next game now, how many it takes, and
     whether it passed */
  wait?: { votes: number[]; need: number; go: boolean };
  /* eggball: who has the egg, the last throw, and the goal pause or kickoff (Frisbee too: EggState.disc) */
  egg?: EggState;
  /* the new modes (shared/modes.ts): Race, Infection and Light trails' own state (and a mini-game's) */
  mode?: ModeState;
  /* Lives (shared/lives.ts): lives left per player, the extra life pieces taken; missing when lives are off */
  lives?: LivesState;
  /* Boost (shared/boost.ts): the tick each boost pad is back (0: up), in the map's pad order; missing without Boost */
  boostPads?: number[];
  /* item pads (shared/items.ts): the tick each pad is back (0: up), in the map's pad order, and who holds what
     ([id, item, uses, ...]); missing in a game without pads */
  itemPads?: number[];
  items?: number[];
  /* Tilt switches and the Tilt item (shared/tiltSwitch.ts TiltNow): the floor's tilt, the way, push, start and end ticks;
     missing while it's level. Prediction pushes the same (physics.ts setTiltSwitch). */
  tiltSw?: { x: number; y: number; a: number; from: number; to: number; pad: number; by: number; px?: number; py?: number; pa?: number; pto?: number };
  endless?: any;
  /* Party mode (server/party.ts): this round of how many, and the game */
  party?: { round: number; rounds: number; game: string };
  /* Mines on the floor (everyone sees them): n tells them apart; the tick it arms, and the tick it goes off by itself */
  mines?: { n: number; team: Team; x: number; y: number; arm: number; die: number; l?: number }[];
  /* Sitter blocks (shared/sitter.ts): n tells them apart, id dropped it, the tick it goes; and each holder's blocks
     left to drop, [id, left, id, left, ...], so prediction drops your own at once */
  sitters?: { n: number; id: number; team: number; x: number; y: number; die: number; l?: number }[];
  sitC?: number[];
  /* "Show next powerup" (rules.ts puPreview): each empty orb's next powerup, feature index → kind (1 + POWERUPS index) */
  puNext?: Record<number, number>;
  /* Tethers (shared/tether.ts): the roped pairs as ball ids, two at a time [a, b, a, b, ...]; missing when there are none.
     Prediction ropes the same balls together, so the pull on your ball matches the server's. */
  tethers?: number[];
  /* Team mechanics (shared/teamMech.ts). Grapples: every ball holding one, its hooks left (n) and the hook out (h: x, y,
     rope length, the tick it lets go); prediction sets the same hooks (physics.ts setHooks). */
  hooks?: { id: number; n: number; h?: number[] }[];
  /* Abilities' arrows (shared/abilities.ts arrowsWire), sent when the list changes; prediction flies them (setArrows) */
  arrows?: number[][];
  /* team slings on their way: ball `id` (slung by `by`) is launched along (nx, ny) at tick `at`, here and in prediction */
  slings?: { id: number; by: number; at: number; nx: number; ny: number }[];
  /* Bodyguards: [carrier, guard, carrier, guard, ...]; the next tag on a carrier here pops its guard instead */
  guards?: number[];
  /* Shuffle storm: the tick of the next shuffle, once its warning is on */
  shuffleAt?: number;
  /* ranked games (shared/concede.ts): `team` may concede now; who on it voted yes and how many it takes (all of them) */
  /* (ranked: a ranked match's forfeit vote, from minute 3 or a person short 60 s: server-rs rankedmatch.rs) */
  concede?: { team: number; votes: number[]; need: number; ranked?: boolean };
  /* a ranked match's room (World's ranked line: server-rs rankedmatch.rs) */
  ranked?: boolean;
  /* custom games (Room.pause*): the host paused. by: who; go: ms until play resumes (the 3-2-1, or the auto-resume's);
     auto: ms until it resumes by itself (PAUSE_AUTO_MS). While it's here the room doesn't step: clock, timers and balls
     hold still, and the browser freezes its prediction (client.ts freeze). hold: an admin holds it with no time limit
     (no auto, no countdown) until they resume it; staff: an admin is connected and this room takes their +2 min and
     Hold (shared/pause.ts). Times are as of the pause's last change. */
  pause?: { by: string; go?: number; auto?: number; hold?: true; staff?: true };
  /* the game is over (phase 'ended'): from tick `at` every ball holds still where it is; finale: it ended on a cap and
     its slow motion plays first (shared/endHold.ts) */
  endHold?: { at: number; finale?: 1 };
  /* map scripts (shared/mapScript.ts, server/mapScriptRoom.ts): the script's HUD rows and its latest banners; missing on
     maps without a script (no protocol change: older clients skip it) */
  script?: ScriptView;
  /* Home's shared Hangout rooms (shared/hangMaps.ts): the map vote going on and when a changed map goes back (missing
     elsewhere; no protocol change: older pages skip it and see the chat lines) */
  hangMap?: HangMapState;
}
/* rows: [label, value] in the order shown; msgs: the newest banners, n counting up (team: for that team only) */
interface ScriptView { rows?: [string, string][]; msgs?: { n: number; text: string; team?: number }[] }

/* Play of the game: a few seconds of snapshots (base64 of the binary frames) at 30 a second, with their events.
 Frames with `feats` carry every gate, boost and powerup state, so playback can start there. */
interface ClipFrame {
  tick: number;
  snap: string;
  ev?: GameEvent[];
  feats?: { s: number; u: number }[];
  /* the score, phase and clock, on keyframes and when they change (missing from older servers) */
  st?: ClipState;
}
interface ClipState {
  phase: Phase;
  score: [number, number];
  phaseEnds: number;
  /* eggball: the egg's state (who holds it), so the clip draws it on its holder (older servers leave it out) */
  egg?: EggState;
}
export interface Clip {
  title: string;
  /* what kind of play ("Flying cap", "Clutch return"; missing from older servers) */
  kind?: string;
  star: number;
  mapId: string;
  players: PlayerInfo[];
  frames: ClipFrame[];
}

interface FeatState {
  i: number;
  s: number; /* availability, gate state (0 off, 1 all, 2 red, 3 blue), powerup kind (1 + POWERUPS index, 0 none; PU_HIDDEN in a Mystery game, shared/puMystery.ts) */
  u?: number; /* respawn tick */
  c?: [number, number][]; /* portal-route: a Turn portal's counts, [ball id, count] for each ball with one (server-rs portalroute.rs turns_wire; client/game/portalRoute.ts) */
}

export interface RoomInfo {
  id: string;
  code: string | null; /* private rooms */
  name: string;
  private: boolean;
  mapId: string;
  mapName: string;
  mode: MapMode;
  gravity: boolean;
  settings: RoomSettings;
  /* the server region it runs in (a REGION_LABEL key, or 'local' in development) */
  region?: string;
  /* where it runs: Dedicated or Cloud (shared/roomRuns.ts) */
  runsOn?: 'dedicated' | 'cloud';
  /* the server's PROTOCOL_VERSION: a page on another one loads the site again (game/client.ts, after a deploy) */
  proto?: number;
  /* public games: this map is a community map being tested in Quick Play */
  testing?: boolean;
  keysAhead?: boolean;
  exp?: string;
  onespace?: 'lock';
  tickRate?: number;
  tickSubs?: number;
  tickSnaps?: number;
  tickSolver?: 'same' | 'full';
  cup?: string;
  /* a scrim's room (teams.ts): the two teams' tags, the size and the no-show deadline */
  scrim?: ScrimRoomInfo;
  /* a sandbox room (shared/sandbox.ts): its speed, physics, bots and who can use tools */
  sandbox?: SandboxView;
  /* the gravity feel the room plays (server-rs gravfeel.rs, constants.ts GRAV_FEEL2): 2, or none from a server that
     plays the first. The page's predictor plays the same */
  gf?: number;
  /* the Thrusters feel the room plays on a gravity map with Thrusters (server-rs thrustfeel.rs): 2, the keys say where
     the push goes; none from a server that plays the first (or a room without them). The page's predictor plays the same */
  tf?: number;
  /* Switch game (server-rs adminset.rs, feat switch-game): 1 from a server whose room takes adminSet's `sw`, any map in a
     public game; none elsewhere (ui/switchGame.tsx offers it in a public game only then) */
  sw?: number;
  /* rubber-soft (server-rs softbounce.rs): 1 on a map with rubber or a moving bouncy wall when the room bounces their
     slow hits; none from a server before it (or a map without them). The page's predictor plays the same */
  rs?: number;
  /* bouncy-level (server-rs softbounce.rs): 1 on a map with a bouncy wall when a bouncy hit straight back from a facing
     bouncy or rubber wall bounces level (no gain); 2 with bouncy-box (a straight-back hit from any face the ball touched
     in the last 3 s, so a closed box of bouncy walls no longer pumps a ball); none from a server before it (or a map
     without one). The page's predictor plays the same (phys.bouncyLevel = bl) */
  bl?: number;
  /* grapple-jump (server-rs abilities.rs): 1 on a gravity map with Grapple when a rope caught above the ball gives back its
     air jump; none from a server before it (or a map without Grapple). The page's predictor plays the same
     (phys.grappleJump = gj) */
  gj?: number;
  /* portal-shove-4 (server-rs room.rs portal_shove_room): 1 in a room with a portal whose exits shove (the Classic set:
     4 tiles, 5.5, constants.ts PHYS_CLASSIC); none from a server before it, which shoves PORTAL_SHOVE_BEFORE (1.5 tiles,
     5.44). The page's predictor plays what the room says */
  ps?: number;
  /* portal-sit's version (server-rs portalsit.rs, said where `ps` is): 2, a trip onto an exit another ball covers comes out
     beside it with no speed toward that ball (portal-sit-2); the page guesses its own trip so (client/game/portalSit.ts).
     None from a room before it: the page guesses the exit's middle and the snapshot corrects it */
  sit?: number;
  /* bomb-reach-5 (server-rs room.rs rolling_bomb_room): 1 in a game that gives the Rolling Bomb, which reaches the set's
     blastRadius (5 tiles, constants.ts ROLLING_BOMB_RADIUS); none from a server before it, which reaches
     ROLLING_BOMB_BEFORE (4.25). The page's predictor and range rings use what the room says */
  br?: number;
  /* leave-to (server-rs leaveto.rs): 1 in a Hangout room on a server that says where a leaver went when their `leave`
     names it (game/client.ts abandon sends `to` only then); none elsewhere */
  lt?: number;
  /* go-to (server-rs hang.rs go_to_ball): 1 in a Hangout or the Sandbox on a server that takes "go to a player"
     ({t:'goTo', id}, the Sandbox's tool goTo); none elsewhere or from a server before it (lib/goTo.ts) */
  gt?: number;
  /* Boostball's goal shockwave (server-rs boostball.rs score-blast): 1 from a room that throws every ball out from the
     net, which the page's predictor then plays too; none from a server before it (its shockwave reaches the page in the
     snapshots) */
  sb?: number;
  /* blast-air (server-rs boostball.rs): 1 from a Boostball room with air whose goal shockwave throws the balls up too,
     which the page's predictor then plays; none from a server before it (along the floor only) */
  ba?: number;
  engine?: 'b3';
  /* Home's shared Hangout rooms (shared/hangMaps.ts): the maps anyone can suggest, and the room's own (missing elsewhere;
     no protocol change: older pages skip it) */
  hangMaps?: HangMapsInfo;
  /* wall jump is on in this game (shared/wallJump.ts; missing: off). The room says so, so a page predicts exactly what
     its room plays, whichever build runs it (a room from before wall jump sends nothing and plays without it) */
  wj?: true;
  /* Eggball: the ticks a throw flies before its thrower may catch it (server-rs egg.rs SELF_PASS_TICKS, egg-self-pass);
     missing: a room from before it (out of their reach or off a wall). The page guesses catches by what its room says */
  sp?: number;
  /* tag-met (server-rs room.rs touch_met): 1 from a room on a map with a flag where a tag counted while the two balls
     still touch from an earlier step (a carrier's grab shield running out on a toucher) pushes the popper as a tag on the
     step they met would have; missing: a room from before it (the pop's whole push on top). The page guesses the same */
  tm?: number;
}

export interface PlayerStats {
  score: number;
  tags: number;
  pops: number;
  grabs: number;
  drops: number;
  holdTicks: number;
  captures: number;
  returns: number;
  preventTicks: number;
  powerups: number;
  bombs: number;
  playTicks: number;
  /* the game's rating (see shared/rating.ts): offense and defense; `score` is the overall */
  off?: number;
  def?: number;
  /* support (shared/rating.ts), beside offense and defense */
  sup?: number;
  /* eggball bank shots you threw or caught (live only; not saved with the game) */
  banks?: number;
  takeaways?: number;
  turnovers?: number;
  teamHoldTicks?: number;
  /* the deeper stats (shared/matchStats.ts has the rules; server/statTrack.ts counts them); missing = 0 */
  assists?: number;
  handoffs?: number;
  goodHandoffs?: number;
  flaccids?: number;
  kept?: number;
  supportTicks?: number;
  blocks?: number;
}

export interface EndResult {
  winner: Team;
  score: [number, number];
  /* 4-team games (shared/fourTeams.ts): how many teams played, and green's and gold's points */
  teams?: number;
  score34?: [number, number];
  players: (PlayerInfo & { stats: PlayerStats })[];
  /* only for the receiving player */
  xp?: number;
  /* where it came from: [what, xp] lines */
  xpParts?: [string, number][];
  /* total XP after this game, for the progress bar */
  xpTotal?: number;
  levelBefore?: number;
  levelAfter?: number;
  newFlairs?: string[];
  /* store credits earned this game */
  credits?: number;
  /* the rested bonus paid with this game (server/records.ts RESTED): its XP (also an xpParts line) and credits (in
     `credits`) */
  rested?: { xp: number; credits: number };
  /* a break now earns the rested bonus: 'new' when this game made the session long enough */
  restReady?: 'new' | 'still';
  season?: { n: number; xp: number; total: number; tierBefore: number; tier: number; done: { text: string; xp: number }[] };
  /* rated for you or not (shared/rated.ts), with the rating before and after */
  rated?: RatedResult;
  /* your win streak after this public game (server/streaks.ts): wins in a row, the best ever, and the streak this
     game ended (2 or more). Only ever sent to you. */
  streak?: { now: number; best: number; ended?: number };
  pet?: { key: string; gain: number; xp: number; lv: number; lvBefore: number; happy?: boolean; bonus?: number };
  drop?: { item: string; rarity: 'common' | 'rare' | 'epic' | 'legendary'; landed: 'locker' | 'stash'; id?: number };
  nextMapName?: string;
  /* public games: the maps up for the next game; everyone votes and the most votes wins */
  /* the next map, by vote: each choice's mode (picking a map picks its mode), maker, and whether it's under test */
  /* rematch: the REMATCH_VOTE choice (this map again, same teams, sides swapped), always last */
  /* fun: the one "For fun" choice (shared/funVote.ts), a mini-game or another mode, played once */
  vote?: { id: string; name: string; mode?: string; author?: string; editors?: string[]; testing?: boolean; rematch?: boolean; fun?: boolean }[];
  /* ranked games, once saved: each counted player's rating change (d, rounded) and what scaled it ("played 40%") */
  rates?: { id: number; d: number; n?: string }[];
  /* thumbs-up (server/thumbs.ts): the players you can give this game's 👍 to (signed in, not bots); missing when the
     game can't take them (too short, practice, a browser-hosted game, an older server) */
  thumbs?: number[];
  claps?: number[];
  /* the saved game's id, for its match page (/m/<id>); sent once the game is saved */
  game?: number;
  /* the new modes (shared/modes.ts): race times, who survived, rounds won */
  mode?: ModeResult;
  /* Party mode (server/party.ts): the standings after this round (final: the last round) */
  party?: PartyView;
  endless?: any;
}

export type GameEvent =
  /* the bots were eased for the rest of this game (server/roomHeal.ts): everyone gets a toast */
  | { k: 'eased'; level: BotLevel }
  /* (the hazards pack, shared/traps.ts: a laser, a spike trap, a saw, a crusher or platform, a broken floor's hole) */
  | { k: 'pop'; id: number; by?: number; cause: 'tag' | 'spike' | 'gate' | 'hunter' | 'blast' | 'leave' | 'laser' | 'trap' | 'saw' | 'crush' | 'fall' | 'shock' | 'time' | 'self' | 'stomp' }
  /* q: one of everyone put back at a game's start (no spawn flash) */
  | { k: 'spawn'; id: number; q?: 1 }
  /* where a popped ball will come back, shortly before it does */
  /* to: optional routing (own team or the other team); none = everyone. Respawn spots now go to everyone */
  /* at: the server tick it comes back; why: 'rejoin' when it's the wait after stepping off and back on */
  | { k: 'spawnAt'; id: number; x: number; y: number; to?: 'own' | 'foe'; at?: number; why?: 'rejoin'; l?: number }
  /* (hand: the page's own guess of a neutral flag handed on by a tag, client.ts nfHandTo; never sent by a room) */
  | { k: 'grab'; id: number; flag: number; hand?: 1 }
  /* (guess: the page's own guess of the cap, ahead of the server's word; client only, game/capMoment.ts) */
  | { k: 'cap'; id: number; team: Team; guess?: boolean }
  | { k: 'ret'; flag: number; by?: number }
  /* two flag carriers touched and both popped */
  | { k: 'kiss'; a: number; b: number }
  | { k: 'boost'; id: number; f: number }
  | { k: 'bomb'; f: number; x: number; y: number }
  | { k: 'blast'; id: number; x: number; y: number }
  /* Boostball: a goal's shockwave from the net's middle (x, y), its reach r, in the scoring team's colour (shared/boostballRules.ts) */
  | { k: 'bbBlast'; x: number; y: number; r: number; team: number }
  /* a Freeze Bomb went off: enemies near (x, y) are frozen solid (their freeze rides in the snapshot) */
  | { k: 'freeze'; id: number; x: number; y: number }
  /* a Shock went off: enemies near (x, y) are paralyzed (their paralysis rides in the snapshot); hit: the balls it
     caught, for the arcs */
  | { k: 'shock'; id: number; x: number; y: number; hit: number[] }
  /* a Slow-mo went off: enemies near (x, y) are slowed (their slow rides in the snapshot); hit: the balls it caught */
  | { k: 'slowmo'; id: number; x: number; y: number; hit: number[] }
  /* a Blink: the ball jumped from (x0, y0) to (x1, y1) (for the warp effect; the snapshot moves the ball) */
  | { k: 'blink'; id: number; x0: number; y0: number; x1: number; y1: number }
  /* Oil: tile (x, y) is slick until tick `until` (`id` laid it); t: the team it spares (the dropper's; 0 or none:
     it slides everyone); tr: an oily ball's trail (it lasts POWER.trailTicks and makes nobody oily) */
  | { k: 'oil'; id: number; x: number; y: number; until: number; tr?: 1; t?: number }
  /* rep: the powerups this one replaced (constants.ts POWER_GROUPS), for the "Grow replaced Shrink" toast */
  | { k: 'pu'; id: number; kind: PowerupKind; rep?: PowerupKind[] }
  | { k: 'puEnd'; id: number; kind: PowerupKind }
  | { k: 'portal'; id: number; from: number; to: number; /* a routed portal's exit (portal-route) */ x?: number }
  /* Swap: ball `id` and ball `to` traded places; (ax, ay) is where `id` landed, (bx, by) where `to` did */
  | { k: 'swapped'; id: number; to: number; ax: number; ay: number; bx: number; by: number }
  | { k: 'swapMiss'; id: number }
  /* Tethers: a and b were roped together (on) or let go; miss: a pressed the Tether key with no free teammate near */
  | { k: 'tether'; a: number; b: number; on: boolean }
  | { k: 'tetherMiss'; id: number }
  /* Spare balls (shared/spares.ts): player `id` took over spare `from`'s ball and now drives it at (x, y); `from` has
     the ball `id` left. pu: that ball's powerups, ticks left (for the driver's powerup bar). miss: the Switch ball key
     with no spare to take */
  | { k: 'spare'; id: number; from: number; x: number; y: number; pu?: Partial<Record<PowerupKind, number>> }
  | { k: 'spareMiss'; id: number }
  /* join-count (server-rs joincount.rs): ball `id` changes hands at the room's tick `until` (0: called off); h: it holds
     still till then. Every page shows 3 2 1 on it (game/takeCount.ts) */
  | { k: 'takeCount'; id: number; until: number; h?: 1 }
  /* a Sitter block dropped by `id` at (x, y) (shared/sitter.ts): the drop's sound; the block itself is in GameState.sitters */
  | { k: 'sitter'; id: number; x: number; y: number }
  /* a gravity powerup's moment (physics.ts GpFx): an air jump, a wall kick, a jet, a Ground Pound landing at (x, y) */
  | { k: 'gpu'; id: number; what: 'air' | 'wall' | 'jet' | 'pound'; x: number; y: number }
  /* Grapple: ball `id`'s hook caught at (x, y) */
  | { k: 'hook'; id: number; x: number; y: number }
  /* Team sling: `id` slings teammate `to`, who launches at tick `at`; miss: nobody touching `id` to sling */
  | { k: 'sling'; id: number; to: number; at: number }
  | { k: 'slingMiss'; id: number }
  /* Bodyguards: `by` guards carrier `id` (on) or no longer does; save: the guard popped instead of the carrier */
  | { k: 'guard'; id: number; by: number; on: boolean }
  /* Stomp (server-rs stomp.rs): `by` landed on `id`'s head; pop: it popped (else a squash and a stun) */
  | { k: 'stomp'; id: number; by: number; pop: boolean }
  | { k: 'guardSave'; id: number; by: number; x: number; y: number }
  /* Shuffle storm: the warning (the shuffle comes at tick `at`), then the shuffle: [id, from x, from y, to x, to y] each */
  | { k: 'shuffleWarn'; at: number }
  | { k: 'shuffle'; moves: number[][] }
  /* Swap pads: balls a and b traded places (a landed at ax, ay; b at bx, by); pads: the two pad features */
  | { k: 'swapPad'; a: number; b: number; ax: number; ay: number; bx: number; by: number; pads: [number, number] }
  | { k: 'feat'; i: number; s: number; u?: number }
  /* gravity maps: your unlocked checkpoints (feature indices, oldest first; the last is where you respawn). Sent only
     to you, when it changes. */
  | { k: 'cp'; id: number; list: number[] }
  | { k: 'horn'; id: number; horn: string }
  | { k: 'spray'; id: number; x: number; y: number; mark: string; tint?: string }
  /* a kick of the big ball (shared/kick.ts): who, where it was struck, the big ball's middle then, how hard (0 to 1) */
  | { k: 'kick'; id: number; x: number; y: number; bx: number; by: number; s: number }
  /* an emote over a ball (EMOTE_ART id in emotes.ts) */
  | { k: 'emote'; id: number; e: string }
  /* the egg toss (shared/eggToss.ts): `id` threw an egg from (x, y) at angle a (radians) on tick `at`; for show only */
  | { k: 'eggToss'; id: number; x: number; y: number; a: number; at: number }
  | { k: 'petted'; id: number; by: number }
  | { k: 'fetched'; id: number; by: number; x: number; y: number }
  | { k: 'golden'; id: number; cr?: number; test?: true }
  | { k: 'fun'; id: number; f: string; to?: number }
  /* a player switched teams mid-game; help: to the smaller or losing side (bonus XP, no loss) */
  | { k: 'switch'; id: number; team: Team; help?: boolean }
  /* eggball: what just happened to the egg. id: who has it now (or who let it go); by: the other player involved
     (the thrower for a catch, the holder for a tackle). bank: a two-point catch off a wall */
  | { k: 'egg'; how: 'throw' | 'catch' | 'pass' | 'intercept' | 'tackle' | 'drop' | 'kickoff' | 'bank' | 'stall' | 'score'; id: number; by?: number }
  /* the new modes (shared/modes.ts). Race: 'cp' a checkpoint, 'lap' a lap done (n: its ticks), 'finish' (n: place).
     Infection: 'turn' (by: the zombie). Light trails: 'round' (n: the winning team), 'crash' (by: whose trail). */
  /* (Reach the goal, shared/goal.ts: 'finish' with n its time in ticks, 'coin' a coin taken, n its index) */
  | { k: 'mode'; what: 'cp' | 'lap' | 'finish' | 'turn' | 'round' | 'crash' | 'coin'; id: number; by?: number; n?: number }
  /* Builder run (server-rs builder.rs; its kinds: shared/minis/builder.ts BuildEvent) */
  | { k: 'build'; e: string; [key: string]: unknown };

type ChatNote = 'join' | 'pop' | 'fun';
export interface ChatVote { k: 'bots'; r: number; to: 'on' | 'off'; n: number; need: number; names?: string[]; end?: 'passed' | 'lapsed' }
export type ServerMsg =
  /* wire 2 is on for this socket from the next tick (shared/wire.ts) */
  /* a Dedicated server's WebTransport handover key: the page's session names its join by it (roomHost.ts wtKeyFor) */
  | { t: 'wtk'; k?: string; /* adapt-02: the answer to {t:'wtmk'}: a move key (1, with k) or none (0) */ mv?: number;   why?: string; in?: number }
  /* adapt-03: a move key's second secret, sent just before its {t:'wtk'}; the page says it back as the session's first message */
  | { t: 'wts'; s: string }
  | { t: 'wire'; v: number; /* shared/lossyLive.ts: the room reads input bundles; acked deltas on */ r?: 1; ack?: 1; /* shared/transportLive.ts: this room's WebTransport */ wt?: { port: number; hash?: number[]; /* it gives move keys (FEATS wt-move-key) */ mk?: number; /* and takes a move back to a WebSocket by one (FEATS wt-move-back) */ mb?: number }; /* shared/wireSizeLive.ts PING_SLOW: one ping a second is enough here */ beat?: 1000; /* shared/teamAim.ts: this room takes your aims and sends teammates' */ ta?: 1; /* client/game/keysAhead.ts: a keys ahead test room sends you others' key changes (BIN_KEYS_AHEAD) */ ka?: 1; /* shared/wireSizeLive.ts SB_DEMAND: this room sends the scoreboard at the rate you say */ sb?: 1 }
  | { t: 'init'; you: number; tick: number; room: RoomInfo; map: MapDef; players: PlayerInfo[]; state: GameState; feats: FeatState[] }
  | { t: 'players'; players: PlayerInfo[] }
  /* the players list as changes, for a page that said `pd: 1` (shared/playersWire.ts) */
  | { t: 'pd'; ids?: number[]; s?: [number, Record<string, unknown>][]; u?: [number, string[]][] }
  | { t: 'state'; state: GameState }
  | { t: 'ev'; tick: number; ev: GameEvent[] }
  /* spec: said by a spectator (during a live game only other spectators get it). quick: a quick chat phrase's id
     (shared/quickChat.ts); text is then that phrase. whisper (shared/whisper.ts): only the two people get it; 'from'
     is the one it was sent to, 'to' the sender's own copy. id, name and team stay the sender's; peer and peerName
     are the other person (old clients show it as a normal line) */
  /* (bot: a bot's line, server/botChat.ts; every chat view shows the bot tag beside the name) */
  | { t: 'chat'; id: number; name: string; team: Team; text: string; toTeam: boolean; system?: boolean; spec?: boolean; quick?: string; whisper?: 'to' | 'from'; peer?: number; peerName?: string; note?: ChatNote; fun?: string; funTo?: string; bot?: boolean; vote?: ChatVote }
  /* `at`: the server's own clock (Date.now()) when it answered, so a probe can tell its tick clock from real time */
  | { t: 'pong'; c: number; tick: number; at?: number; /* echo `at` at once ({ t: 'pq', at }): the room measures the round trip */ q?: 1; /* Minimum ping: ticks the room holds your inputs (none: 0) */ hold?: number; /* shared/leadLive.ts LEAD_FRAC: the least spare of your inputs since the last counted ping, ms */ sp?: number;
      /* how long this ping may have waited in the room, stopped (ms; shared/pingSplitLive.ts) */
      w?: number;
      /* the room's own CPU per tick, for a ping that asked (server/loadMeter.ts; scripts/tick-probe.ts) */
      load?: { ms: number; base: number; max: number; maxN: number; slow: number; runs: number } }
  | { t: 'room'; room: RoomInfo }
  | { t: 'yournet'; ids: number[] }
  | { t: 'end'; result: EndResult }
  /* the game's top plays, worst first: the last is the play of the game */
  | { t: 'potg'; clips: Clip[] }
  /* the map vote so far: map id → votes */
  /* who: each choice's voters by player id (the end screen shows them under the choice; optional, no protocol bump) */
  | { t: 'votes'; counts: Record<string, number>; who?: Record<string, number[]> }
  /* live scoreboard, once a second: [id, score, captures, grabs, tags, pops, returns, holdSec, preventSec, off, def, ping ms (-1 for bots),
     drops, powerups, playSec, eggball bank shots] */
  | { t: 'stats'; s: number[][] }
  /* (shared/wireSizeLive.ts STATS_DIFF: the rows' ids in order, and each changed row's id then index, value pairs) */
  | { t: 'statsd'; o: number[]; d: number[][] }
  /* (`sp`, shared/statsWire.ts statsSecsApply) statsd with the seconds played counted by the page, the ids only on change */
  | { t: 'statsp'; /* scoreboard-01: seconds since the last rows, when not 1 */ g?: number; o?: number[]; d: number[][] }
  /* rated or not (shared/rated.ts): the game, and you (not while watching); sent to each person only when it changes */
  /* hold: leaving now holds your ranked seat this many seconds (shared/rated.ts HOLD_TICKS); missing: leaving costs nothing */
  /* leave: leaving now counts as a leave, a loss or one of today's free ones (shared/leaveLoss.ts); missing: it doesn't */
  /* qp: the Quick Play XP bonus this game pays now (shared/qpXpRule.ts); missing: none */
  | { t: 'rated'; game: RatedVerdict; you?: PlayerVerdict; hold?: number; leave?: 1; qp?: QpXpView }
  | { t: 'sitOut'; on: false }
  /* need: what would let them in (a password) */
  /* a thumbs-up on the end screen (server/thumbs.ts): to the giver (saved, or err) and to the one who got it */
  | { t: 'thumb'; from: number; to: number; err?: string }
  /* (cr: credits that clap paid you, sent only to the one clapped for: shared/clapCreditsLive.ts) */
  /* (free: to or from a guest, never saved: server/clapRoom.ts; n only when the guest's count this game went up) */
  | { t: 'clap'; from: number; to: number; n?: number; left?: number; day?: number; err?: string; cr?: number; free?: true }
  /* the new modes (shared/modes.ts): Light trails' points so far this round, each ball's [x, y, tick, break] flat
     (sent on joining and when asked: the browser builds them from snapshots otherwise) */
  | { t: 'mode'; trails?: { round: number; pts: Record<number, number[]> } }
  /* run records (server/runTrack.ts, shared/runs.ts), on maps with a course goal: s, your run started at that server
     tick (-1: waiting at the start; off: why it won't be saved); done, it finished in that many ticks, and res is what
     home base said (a personal best, a record, your place) */
  | { t: 'run'; s?: number; off?: string; done?: number; res?: RunResult }
  | { t: 'look'; note: string }
  /* team voice chat (shared/voice.ts, server/voice.ts): you're in voice (k: your session, tx: you may talk, why: why
     not, peers: your teammates in voice now) or not (err: why it was refused) */
  | { t: 'voice'; on: boolean; k?: number; tx?: boolean; why?: string; peers?: VoicePeer[]; err?: string; /* the room's channel is Nearby (a Hangout or place), and you may turn it on or off */ nb?: boolean; nbo?: boolean; /* someone in voice here is out of reach: no relay on one side (shared/voice.ts VOICE_MSG.friendsOnly) */ fo?: boolean }
  /* a teammate's WebRTC setup message (from: their id, k: their voice session) */
  | { t: 'rtc'; from: number; k: number; d: RtcSignal }
  /* bot games gathered (server/merge.ts): a fresh game with n people starts in `room`; you move there in secs unless
     you choose to stay */
  | { t: 'move'; room: string; n: number; secs: number }
  /* you're watching, not by your own choice: why (shared/watchWhy.ts), and the team you were on; the page's banner */
  | { t: 'watching'; why: WatchWhy; team?: Team }
  /* no input for a while (server-rs idle.rs): s seconds until the move (s 0: back, the warning goes); out 1: away's
     warning, a public game takes you out at the end (a room with away-out), else the AFK move to watching */
  | { t: 'afk'; s: number; out?: 1 }
  /* c: the line's code (src/i18n/en/server.ts): away.out, away.closed (the room put you out: the page goes to Play) */
  | { t: 'error'; msg: string; need?: 'password'; c?: string };

/* the scoreboard rate a page asks for: seconds between sends, 0 never (shared/wireSizeLive.ts SB_DEMAND) */
export type SbRate = 0 | 1 | 10;

export type GameTick = number & { readonly __unit: 'tick' };
export type InputNum = number & { readonly __unit: 'num' };

export type ClientMsg =
  /* the wire versions this page reads (shared/wire.ts WIRE_VERSION); a room that knows one answers in kind */
  | { t: 'wire'; v: number; /* a frame was lost: send a key frame next */ key?: 1; /* shared/lossyLive.ts: deltas on the acknowledged snapshot */ ack?: 1; /* shared/wireSizeLive.ts: reads frames predicted over the base's age */ age?: 1; /* shared/wireSizeLive.ts: snapshots every second tick (2) or as needed (auto) */ rate?: 2 | 'auto'; /* shared/wireSizeLive.ts STATS_DIFF: the scoreboard as changes */ sd?: 1; /* shared/wireSizeLive.ts SECS_PAGE: with sd, the seconds played counted by the page (statsp) */ sp?: 1; /* shared/wireSizeLive.ts WIRE5: reads the physics' predictor and frames without indices */ w5?: 1; /* shared/wireSizeLive.ts WIRE6: reads wire 6 (shared/wire.ts W6), and on a WebSocket short heads (BIN_SNAP_S) */ w6?: 1; /* shared/wireSizeLive.ts WIRE7: reads wire 7 (shared/wire.ts W7, SIDE); with w6 only */ w7?: 1; sh?: 1; /* shared/wireSizeLive.ts HEAD2: with sh, the shorter head (shared/wire.ts BIN_SNAP_S2) */ s2?: 1; /* shared/wireSizeLive.ts PLAYERS_DIFF: the players list as changes */ pd?: 1; /* shared/leadLive.ts LEAD_FRAC: wants its inputs' spare in pongs */ lf?: 1; /* shared/teamAim.ts TEAM_AIM: reads teammates' aims (SNAP_TEAM_AIM_MARK) */ ta?: 1; /* client/game/keysAhead.ts: in a keys ahead test room (RoomInfo.keysAhead), wants others' key changes as the room hears them */ ka?: 1;   tt?: 1; /* shared/wireSizeLive.ts SB_DEMAND: says its scoreboard rate, `se` the seconds between sends now (0 never) */ sb?: 1; se?: SbRate; /* shared/transportLive.ts: this browser can dial WebTransport */ wt?: 1 }
  /* shared/wireSizeLive.ts SB_DEMAND: the scoreboard rate changed (to a room whose answer said `sb: 1`) */
  | { t: 'sb'; e: SbRate }
  | { t: 'chat'; text: string; toTeam: boolean }
  /* a quick chat phrase by id (shared/quickChat.ts); team phrases go to your team only */
  | { t: 'quick'; id: string }
  /* rtt: your last measured round trip in ms, shared so the scoreboard can show everyone's ping */
  | { t: 'ping'; c: number; rtt?: number; /* a probe asking for the room's CPU per tick (pong.load) */ load?: 1 }
  /* a pong's `at`, echoed the moment it came (pong.q): the room's own round-trip measure (server/room.ts srtts) */
  | { t: 'pq'; at: number }
  /* the page is hidden or shown again (shared/seatHoldLive.ts: a hidden page's dropped connection keeps its seat longer) */
  | { t: 'vis'; hidden: boolean }
  /* adapt-02: a move key for this seat, asked on the live socket before a move onto WebTransport (server-rs ticket.rs MoveKeys) */
  | { t: 'wtmk' }
  /* adapt-03: a session that came by a move key: its first message, the key's second secret */
  | { t: 'wts'; s: string }
  /* leaving on purpose: the connection's close lets the seat go at once (seatHoldLive.ts) */
  | { t: 'bye' }
  | { t: 'team'; team: Team }
  | { t: 'settings'; settings: Partial<RoomSettings> }
  | { t: 'start' }
  /* host of a private game: stop the game now and show the results */
  | { t: 'endGame' }
  | { t: 'bot'; team: Team; add: boolean }
  | { t: 'horn' }
  | { t: 'spray' }
  /* the Tether key (shared/tether.ts, Optional tethers): rope to the nearest free teammate, or let go */
  | { t: 'tether' }
  /* the Sling key (shared/teamMech.ts, games with Team sling): launch the teammate you're touching */
  | { t: 'sling' }
  /* the Switch ball key (games with spare balls, shared/spares.ts): take over spare `id` on your team, or the next one */
  | { t: 'spare'; id?: number }
  /* pop your own ball (custom rule selfPop, shared/selfPop.ts) */
  | { t: 'selfPop' }
  /* maps with "Pick on respawn" checkpoints, while popped: come back at checkpoint feature `i` (one you've reached) */
  | { t: 'cpPick'; i: number }
  /* games with Choose your spawn (rules.ts spawnPick), while popped: come back at your team's spawn feature `i` */
  | { t: 'spawnPick'; i: number }
  /* public games: vote to skip this map (on), or take the vote back */
  | { t: 'skip'; on: boolean }
  /* ranked games: vote to concede for your team (on), or take it back (shared/concede.ts) */
  | { t: 'concede'; on: boolean }
  /* custom games, the host or a co-host, any time (Room.liveChange): switch to map `mapId` now (keepScore: the score,
     stats and clock carry on), change `settings` now, or restart (with the settings, on this map or `mapId`) */
  | { t: 'live'; mapId?: string; settings?: Partial<RoomSettings>; restart?: boolean; keepScore?: boolean }
  | any
  /* custom games, the host or a co-host, while the game is on: pause (on) or resume with a 3-2-1 (off). Room.pauseMsg */
  | { t: 'pause'; on: boolean; now?: boolean; extend?: boolean; hold?: boolean }
  /* public games: vote to kick player `id` (starts the vote if none is going; shared/voteKick.ts) */
  | { t: 'voteKick'; id: number; name?: string }
  /* the end screen: give player `id` this game's thumbs-up (server/thumbs.ts) */
  | { t: 'thumb'; id: number }
  | { t: 'clap'; id: number }
  /* public games: vote to switch bots on (fill every seat) or off (only stand in for leavers), or take it back */
  /* force: bots off at once, no vote (a group's leader in a public game, or an admin: room.ts) */
  | { t: 'bots'; on: boolean; force?: boolean }
  /* you're about to be moved into a forming game (the page's move offer: a mini-game or watching while you
     waited): the room says "<name> is joining a game" to the people you leave behind (room.ts) */
  | { t: 'moving' }
  /* spectators: join the first team with an open spot, when one opens (Room.joinQueue) */
  | { t: 'queue'; on: boolean }
  /* signed-in players: show this name in the match (empty = the reserved account name) */
  | { t: 'rename'; name: string }
  /* the chat box opened (on) or closed */
  | { t: 'typing'; on: boolean }
  /* left on purpose (a Leave button): the seat goes at once, no bot keeps it, no coming back to it (room.ts) */
  /* (for: 'ranked': leaving for a ranked match, so the game keeps their row for the time played: server-rs rankedmatch.rs) */
  | { t: 'leave'; for?: 'ranked'; to?: { place: string } | { game: true } }
  /* the emote on key 1 to 9 (slot 0 to 8) of your loadout; `id` is the emote that key shows you (newer clients): the room
     plays that one when it's yours to play, so what pops is what you picked even when the room's idea of your keys
     differs (another build's defaults, a loadout changed mid-game). Older clients send the slot alone. */
  | { t: 'emote'; slot: number; id?: string }
  /* the Egg emote (shared/eggToss.ts): throw an egg at angle a (radians; none: the way you're going) */
  | { t: 'eggToss'; a?: number }
  /* your color in games without teams (shared/ffaColors.ts FFA_PALETTE index; -1: none) */
  | { t: 'ffaPick'; c: number }
  | { t: 'petPet'; id: number }
  /* go-to: your ball beside player id's, in a Hangout (RoomInfo.gt; the Sandbox's is its tool goTo) */
  | { t: 'goTo'; id: number }
  | { t: 'petFetch'; id: number; x: number; y: number }
  | { t: 'fun'; item: string; to?: number }
  /* signed-in players: your look changed (emotes, a buy); the server reads it again from your account */
  | { t: 'cosmetics' }
  /* public games, on the end screen: your pick for the next map (or REMATCH_VOTE) */
  /* staff: show or hide the "Moderator watching" note while spectating */
  | { t: 'watchBadge'; on: boolean }
  /* approval vote: pick as many choices as you like; on false takes one back (none: add) */
  | { t: 'vote'; mapId: string; on?: boolean }
  /* host of a private game, on the end screen: this map again, same teams, sides swapped */
  | { t: 'rematch' }
  /* host of a group's custom game: pass over the queue's next map to the one after it */
  | { t: 'queueSkip' }
  /* public games, on the end screen: vote to stay and chat (the next game waits), then say you're ready */
  | { t: 'chill'; on: boolean }
  | { t: 'ready'; on: boolean }
  /* public games, on the end screen: vote to skip the wait and start the next game now (shared/skipWait.ts) */
  | { t: 'skipWait'; on: boolean }
  /* staying to chat (shared/chatBreakLive.ts): vote to reopen the map vote, and to chat for longer */
  | { t: 'revote'; on: boolean }
  | { t: 'more'; on: boolean }
  /* "Don't auto-join next game": watch the next game instead of keeping your seat (remembered per tab) */
  | { t: 'sitOut'; on: boolean }
  /* host of a private game: remove a player (ban: and keep them out of this game) */
  | { t: 'kick'; id: number; ban?: boolean }
  /* eggball: throw the egg you hold this way (any length; only the direction counts) */
  | { t: 'throw'; x: number; y: number; seq?: InputNum }
  /* Builder run, the Builder: cast a piece (k its kind, x y its middle, a degrees, p its pins [pin, x, y]) or cancel
     (server-rs builder.rs builder_msg) */
  | { t: 'build'; k: string; x?: number; y?: number; a?: number; p?: [string, number, number][] }
  /* the new modes: Light trails asks for its points again (a snapshot went missing) */
  | { t: 'mode'; ask: 'trails' }
  /* signed-in players: call a moderator about a player here who's hacking or cheating (once per game) */
  /* `name`: who the caller means (player numbers are reused, so the room checks it's still them) */
  | { t: 'callMod'; id: number; note?: string; name?: string }
  | { t: 'mod'; id: number; action: 'kick' | 'mute' | 'ban'; minutes?: number; days?: number; reason?: string; name?: string; block?: boolean }
  | { t: 'staff'; action: RoomStaffMove; id?: number; name?: string; reason?: string }
  /* a sandbox room's tools (shared/sandbox.ts SandboxAction); ignored anywhere else */
  /* maps with a course goal (shared/runs.ts): back to the start for a fresh run (your checkpoints clear) */
  | { t: 'runRestart' }
  /* voice chat (shared/voice.ts): turn it on or off, with the channel you talk on (Team or All) and Hear All channel
     (ha, missing: on), sent again when either changes; a WebRTC setup message for player `to` in voice session k */
  | { t: 'voice'; on: boolean; ch?: VoiceChannel; ha?: boolean; /* the browser holds TURN relay servers and asks for relay only (server/voice.ts) */ r?: boolean }
  | { t: 'voiceNearby'; on: boolean }
  | { t: 'rtc'; to: number; k: number; d: RtcSignal }
  | ({ t: 'sandbox' } & SandboxAction);

export const MAX_DEGREE = 360;
export function xpForLevel(n: number) {
  return n <= 0 ? 0 : Math.round(100 * n + 4 * n * n + 0.54 * n ** 2.5);
}
/* the v2 curve, only for moving accounts over */
export function xpForLevelV2(n: number) {
  return n <= 0 ? 0 : Math.round(100 * n + 4 * n * n);
}
/* the old curve, only for moving accounts over */
export function xpForLevelV1(n: number) {
  return n <= 0 ? 0 : Math.round(40 * n + 0.6 * n * n);
}
export function levelForXp(xp: number) {
  let n = 0;
  while (n < MAX_DEGREE && xpForLevel(n + 1) <= xp) n++;
  return n;
}
