/* Records the match you're in (playing or watching) from the countdown to the end, into this browser's replays.
 Each message and snapshot is appended to a small in-memory buffer as it arrives (a few microseconds); in idle time
 the buffer goes into a gzip CompressionStream, which the browser runs natively. When the match ends the compressed
 chunks become one .tbreplay file in IndexedDB (replay.ts). Nothing leaves the browser. Each message is written as every
 player in the game saw it (shared/replayPrivacy.ts publicMsg): never your own end result or a private room's code. */
import { useEffect, useReducer, useRef } from 'react';
import { TEAM_SPEC, TICK_RATE } from '../../shared/constants';
import type { BallSnap, EndResult, GameState, PlayerInfo, ServerMsg } from '../../shared/protocol';
import { ratedQueueOf, type RatedQueue } from '../../shared/ranks';
import type { RatedResult, RatedVerdict } from '../../shared/rated';
import { getSettings, useSettings } from '../lib/settings';
import { physicsName } from '../../shared/rules';
import type { GameClient } from './client';
import { recordsRoom } from './recordsRoom';
import { RecordWriter, saveReplay, type ReplayHeader, type ReplayResult } from './replay';
import { abCapped, abOntoBalls } from './replayAbil';
import { publicMsg } from '../../shared/replayPrivacy';

const LIVE = new Set(['countdown', 'playing', 'overtime']);
const FRAME_TICKS = 2; /* 30 frames a second */
const TAIL = Math.round(1.5 * TICK_RATE); /* keep going a moment after the end, for the last cap's celebration */
const FLUSH_BYTES = 32 * 1024;
const FLUSH_MS = 2000;
/* a match you left is kept if it ran at least this long */
const MIN_PARTIAL = 30 * TICK_RATE;

type RecState = 'off' | 'rec' | 'saving' | 'saved';

/* a public game's ranked facts for the replay header: the queue (from your saved result, else what the room said,
   else the mode) and, when your result is known, whether it counted */
function rankedOf(rated: RatedResult | undefined, said: RatedQueue | null | undefined, mode: string, gravity: boolean): { queue: RatedQueue | null; ranked?: boolean } {
  const queue = rated?.queue ?? (said !== undefined ? said : ratedQueueOf({ mode, gravity }));
  return { queue, ...(rated ? { ranked: !!rated.counts } : {}) };
}

/* Casual or Ranked for the replay header (replay.ts replayKind): a private game is casual; a ranked match's room
   (GameState.ranked) or a room whose last word was "ranked" is ranked; a room that said "not ranked" is casual, and so
   is a public room that never said either way (no badge showed, so nobody saw it as ranked). A verdict still pending
   at the end (rare: the game ended before the room decided) gets no kind. */
function kindOf(o: { private: boolean; rankedRoom?: boolean; verdict?: Pick<RatedVerdict, 'rated' | 'code'> | null }): ReplayHeader['kind'] {
  if (o.private) return 'casual';
  if (o.rankedRoom || o.verdict?.rated) return 'ranked';
  if (o.verdict?.code === 'pending') return undefined;
  return 'casual';
}

const idle: (fn: () => void) => void =
  typeof requestIdleCallback === 'function' ? (fn) => void requestIdleCallback(fn, { timeout: 1000 }) : (fn) => void setTimeout(fn, 0);

export class MatchRecorder {
  state: RecState = 'off';
  savedId = '';
  /* for tests and the report: time spent in the hooks, and bytes so far */
  costMs = 0;
  hookCalls = 0;
  rawBytes = 0;
  gzBytes = 0;
  /* the last saved file, bytes */
  lastSize = 0;
  /* (the stream, in the newest format, which it stamps on the file: shared/replayFrame.ts) */
  private w = new RecordWriter();
  /* each ball's last rope end this stream (replayAbil.ts abOntoBalls) */
  private ropes = new Map<number, number[]>();
  /* the ability state stopped (AB_STOP) */
  private abCap = { stopped: false };
  private lastFrame = 0;
  private stream: CompressionStream | null = null;
  private writer: WritableStreamDefaultWriter<Uint8Array> | null = null;
  private chunks: Uint8Array[] = [];
  private reading: Promise<void> | null = null;
  private flushQueued = false;
  private lastFlush = 0;
  /* this match */
  private date = 0;
  private startTick = 0;
  private playedFrom = 0;
  private endTick = 0;
  private end: EndResult | null = null;
  private lastState: GameState | null = null;
  private players = new Map<number, PlayerInfo>();
  /* the ranked queue the room said this game plays for (undefined: it hasn't said) */
  private queue: RatedQueue | null | undefined = undefined;
  /* the room's last ranked verdict for the game (null: none yet), for the replay's Casual or Ranked */
  private verdict: RatedVerdict | null = null;
  /* stopped by hand: wait for the next match */
  private skip = false;
  /* spectating: recording waits for the Record button, then keeps going until stopped */
  armed = false;
  private closed = false;

  constructor(private client: GameClient, private enabled: () => boolean, private onChange: () => void) {
    client.tap = (msg) => this.onMsg(msg);
    client.tapSnap = (tick, balls, ab, arrows) => this.onSnap(tick, balls, ab, arrows);
    /* (the scoreboard on demand: rows every 10 s while recording, for the replay's board; none while the rows reach
       this recorder as changes, which it does not keep (it keeps whole `stats` only: a page whose client.ts turns each
       `statsd` back into whole rows before tap gets them; before that they are no use here) */
    client.sbRec = () => this.recording && !this.rowsAsChanges;
    /* disconnected: keep what we have */
    this.unsub = client.subscribe(() => {
      if (client.closed && this.recording) void this.finish();
    });
  }
  private unsub: () => void;

  get recording() {
    return this.state === 'rec';
  }

  private rowsAsChanges = false;
  private onMsg(msg: ServerMsg) {
    const t0 = performance.now();
    if (msg.t === 'statsd') this.rowsAsChanges = true;
    /* the ranked queue this game plays for, as the room says (shared/rated.ts RatedVerdict), for the Type filter */
    if (msg.t === 'rated') {
      this.queue = msg.game.queue ?? null;
      this.verdict = msg.game;
    }
    if (msg.t === 'init') {
      /* a new map (or a rejoin): this recording is over */
      this.queue = undefined;
      this.verdict = null;
      if (this.recording) void this.finish();
      this.skip = false;
    } else if (msg.t === 'state' && !LIVE.has(msg.state.phase) && !this.recording) {
      this.skip = false;
    } else if (this.recording) {
      const tick = msg.t === 'ev' ? msg.tick : this.client.lastSnapTick + 1;
      switch (msg.t) {
        case 'players':
          this.players = new Map(msg.players.map((p) => [p.id, p]));
          break;
        case 'state':
          this.lastState = msg.state;
          if (!this.playedFrom && (msg.state.phase === 'playing' || msg.state.phase === 'overtime')) this.playedFrom = tick;
          break;
        case 'end':
          if (!this.end) {
            this.end = msg.result;
            this.endTick = tick;
          }
          break;
        case 'chat':
          /* whispers are only for the two people, never in a replay */
          if (msg.whisper) return;
          break;
        case 'ev': case 'stats': case 'room':
          break;
        default:
          return;
      }
      /* (the end screen reads this same message: publicMsg copies, never changes it) */
      this.w.msg(tick, JSON.stringify(publicMsg(msg)));
      /* back to the lobby without an end (a cancelled start) */
      if (msg.t === 'state' && msg.state.phase === 'warmup') void this.finish();
    }
    this.costMs += performance.now() - t0;
    this.hookCalls++;
  }

  /* `ab`, `arrows`: the snapshot's ability and arrows blocks, kept on each ball as the frame's ability extras
     (replayAbil.ts abOntoBalls) */
  private onSnap(tick: number, balls: BallSnap[], ab?: Uint8Array, arrows?: Uint8Array) {
    const t0 = performance.now();
    if (!this.recording) {
      const c = this.client;
      if (!this.closed && !this.skip && c.map && c.mapDef && c.room && LIVE.has(c.state.phase) && this.enabled()) this.start(tick);
      else return;
    }
    if (tick - this.lastFrame >= FRAME_TICKS || tick < this.lastFrame) {
      this.w.frame(Math.max(0, tick - this.lastFrame), abCapped(this.w, this.abCap, tick, balls, () => abOntoBalls(balls, ab, arrows, this.ropes)));
      this.lastFrame = tick;
    }
    const now = performance.now();
    if (this.w.n > FLUSH_BYTES || now - this.lastFlush > FLUSH_MS) this.queueFlush();
    if (this.endTick && tick >= this.endTick + TAIL) void this.finish();
    this.costMs += performance.now() - t0;
    this.hookCalls++;
  }

  private start(tick: number) {
    const c = this.client;
    this.state = 'rec';
    this.savedId = '';
    this.date = Date.now();
    this.startTick = tick;
    this.lastFrame = 0;
    this.w.restart();
    this.ropes.clear();
    this.abCap.stopped = false;
    this.chunks = [];
    this.rawBytes = 0;
    this.gzBytes = 0;
    this.end = null;
    this.endTick = 0;
    this.lastState = c.state;
    this.players = new Map(c.players);
    this.playedFrom = c.state.phase === 'countdown' ? 0 : tick;
    this.lastFlush = performance.now();
    const stream = new CompressionStream('gzip');
    this.stream = stream;
    this.writer = stream.writable.getWriter() as WritableStreamDefaultWriter<Uint8Array>;
    const reader = stream.readable.getReader();
    const chunks = this.chunks;
    this.reading = (async () => {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        this.gzBytes += value.byteLength;
      }
    })().catch(() => {});
    /* the state at the start, in the shape of the server's init */
    const init: ServerMsg = {
      t: 'init', you: c.you, tick, room: c.room!, map: c.mapDef!, players: [...c.players.values()], state: c.state,
      feats: c.featsLatest.map((f, i) => ({ i, s: f.s, u: f.u || undefined })),
    };
    this.w.msg(tick, JSON.stringify(publicMsg(init)));
    this.onChange();
  }

  private queueFlush() {
    if (this.flushQueued) return;
    this.flushQueued = true;
    idle(() => {
      this.flushQueued = false;
      this.flush();
    });
  }

  private flush() {
    if (!this.writer || !this.w.n) return;
    const chunk = this.w.take();
    this.rawBytes += chunk.byteLength;
    this.lastFlush = performance.now();
    this.writer.write(chunk).catch(() => {});
  }

  /* stop now and throw this match away */
  /* spectating: start recording from now (or as soon as a game is live) */
  arm() {
    this.armed = true;
    this.skip = false;
    this.onChange();
  }

  discard(waitForNext = true) {
    this.armed = false;
    if (this.state !== 'rec') return;
    this.state = 'off';
    if (waitForNext) this.skip = true;
    void this.writer?.abort().catch(() => {});
    this.writer = null;
    this.stream = null;
    this.chunks = [];
    this.w.n = 0;
    this.onChange();
  }

  private async finish() {
    if (this.state !== 'rec') return;
    const writer = this.writer!, reading = this.reading!, chunks = this.chunks;
    this.flush();
    this.state = 'saving';
    this.writer = null;
    this.stream = null;
    const endTick = this.endTick || this.lastFrame;
    const played = this.playedFrom ? endTick - this.playedFrom : 0;
    /* a game you left before the end: dropped when it's too short, or when you only keep games you finish */
    if (!this.end && (played < MIN_PARTIAL || getSettings().recordFinishedOnly)) {
      void writer.abort().catch(() => {});
      this.state = 'off';
      this.onChange();
      return;
    }
    /* everything about this match now, before a new one can start */
    const c = this.client;
    const me = this.players.get(c.you) ?? c.players.get(c.you);
    const team = me?.team ?? TEAM_SPEC;
    const room = c.room!, mapDef = c.mapDef!;
    const score = this.end?.score ?? this.lastState?.score ?? [0, 0];
    let result: ReplayResult = 'left';
    if (this.end) result = team === TEAM_SPEC ? 'watch' : this.end.winner === 0 ? 'draw' : this.end.winner === team ? 'win' : 'loss';
    const head: Omit<ReplayHeader, 'v'> = {
      mapId: mapDef.id, mapName: mapDef.name, mode: room.mode, gravity: room.gravity,
      date: this.date, ticks: Math.max(0, played), score: [score[0], score[1]],
      you: c.you, team, result, room: room.name, private: room.private,
      players: [...this.players.values()].filter((p) => p.team !== TEAM_SPEC && !p.spare).map((p) => ({ name: p.name, team: p.team, bot: p.bot })),
      physics: physicsName(room.private ? room.settings.rules : undefined),
      /* public games: the queue it played for and whether it counted as ranked for you (the saved end result says;
         otherwise the room's ranked badge) */
      ...(room.private ? {} : rankedOf(c.end?.rated ?? this.end?.rated, this.queue, room.mode, room.gravity)),
    };
    const kind = kindOf({ private: room.private, rankedRoom: !!(this.lastState?.ranked || c.state.ranked), verdict: this.verdict });
    if (kind) head.kind = kind;
    this.onChange();
    try {
      await writer.close();
      await reading;
      let n = 0;
      for (const ch of chunks) n += ch.byteLength;
      const gz = new Uint8Array(n);
      let o = 0;
      for (const ch of chunks) {
        gz.set(ch, o);
        o += ch.byteLength;
      }
      const { file, header } = this.w.pack(head, gz);
      const meta = await saveReplay(file, header, mapDef, getSettings().keepReplays ?? 25);
      this.lastSize = file.byteLength;
      if (this.state === 'saving') {
        this.savedId = meta.id;
        this.state = 'saved';
      }
    } catch (e) {
      console.warn('replay not saved', e);
      if (this.state === 'saving') this.state = 'off';
    }
    this.onChange();
  }

  /* the page is going: keep what's worth keeping */
  close() {
    this.closed = true;
    this.unsub();
    if (this.client.tap) this.client.tap = null;
    if (this.client.tapSnap) this.client.tapSnap = null;
    if (this.client.sbRec) this.client.sbRec = null;
    void this.finish();
  }
}

/* Play's recorder: on while the setting is (and the page allows it), off and discarded the moment it's switched off. */
export function useMatchRecorder(client: GameClient | null, allowed: boolean) {
  const [, force] = useReducer((n: number) => n + 1, 0);
  const ref = useRef<MatchRecorder | null>(null);
  const s = useSettings();
  useEffect(() => {
    if (!client || !allowed || typeof CompressionStream === 'undefined' || typeof indexedDB === 'undefined') return;
    /* games you play record by themselves; watching records only once you press Record */
    const r: MatchRecorder = new MatchRecorder(client, () => getSettings().recordMatches !== false && recordsRoom(client.room, client.inTab, getSettings()) && (client.me?.team !== TEAM_SPEC || r.armed), force);
    ref.current = r;
    force();
    /* dev only: lets scripts/replay-test.mjs read the recorder */
    if (import.meta.env.DEV) (window as unknown as { __rec?: unknown }).__rec = r;
    return () => {
      r.close();
      ref.current = null;
    };
  }, [client, allowed]);
  useEffect(() => {
    if (s.recordMatches === false) ref.current?.discard(false);
  }, [s.recordMatches]);
  /* switched off mid private game: that game is dropped too */
  useEffect(() => {
    if (client && !recordsRoom(client.room, client.inTab, s)) ref.current?.discard(false);
  }, [s.recordPrivate]);
  return ref.current;
}
