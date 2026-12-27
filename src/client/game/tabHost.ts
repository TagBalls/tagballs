/* The room side of a game in this tab, with no DOM: the room (game/localCore.ts), the page's scenario on it (the
 sandbox, the tutorial, the editor's Play here, the Fitting room), and its players. It runs in a Web Worker
 (game/inTab.worker.ts) so the page's main thread only reads input, predicts and draws; without workers the page
 runs the same TabHost itself (game/inTab.ts). Either way it speaks only TabIn / TabOut messages, so both paths are
 the same code. Players get the same strings and binary frames a WebSocket carries (the protocol of online play). */
import type { ConnHandlers, UserLite } from '../../server/hostTypes';
import { LocalCore, type LocalCoreOpts } from './localCore';
import { SandboxCore, sandboxGate, type SandboxInit } from './sandboxCore';
import { TutorialCore, type TutorialInit, type TutorialOut } from './tutorialCore';
import { EditorPlayCore, type EditorPlayInit } from './editorPlayCore';

import { CourseCore, type CourseInit, type CourseOut } from './courseCore';
import { setRustBots } from '../../shared/rustBotsLive';
import { devRsHandle } from './devRsTest';

/* What runs on the room, by the page that asked: `out` sends the scenario's own messages to the page. */
const SCENARIOS = {
  /* just the game: the dev server's test game (dev/LocalGame.tsx, /dev/local-game) */
  plain: (_core: LocalCore, _init: Record<string, never>, _out: (m: never) => void) => ({}),
  sandbox: (core: LocalCore, init: SandboxInit, _out: (m: never) => void) => new SandboxCore(core, init),
  tutorial: (core: LocalCore, init: TutorialInit, out: (m: TutorialOut) => void) => new TutorialCore(core, init, out),
  editor: (core: LocalCore, init: EditorPlayInit, _out: (m: never) => void) => new EditorPlayCore(core, init),
  /* Play alone on a course (pages/CoursePlay.tsx): the plain game the page pauses */
  course: (core: LocalCore, init: CourseInit, out: (m: CourseOut) => void) => new CourseCore(core, init, out),
};
export type ScenarioKind = keyof typeof SCENARIOS;
export type ScenarioOf<K extends ScenarioKind> = ReturnType<(typeof SCENARIOS)[K]>;
export type InitOf<K extends ScenarioKind> = Parameters<(typeof SCENARIOS)[K]>[1];
export type OutOf<K extends ScenarioKind> = Parameters<Parameters<(typeof SCENARIOS)[K]>[2]>[0];
/* the scenario's calls the page may make: its methods, with their arguments */
export type CallOf<K extends ScenarioKind> = {
  [M in keyof ScenarioOf<K>]: ScenarioOf<K>[M] extends (...a: infer A) => unknown ? { m: M; a: A } : never;
}[keyof ScenarioOf<K>];

/* page to room */
export type TabIn =
  /* (rustBots: the page's shared/rustBotsLive.ts choice; a worker has no storage of its own) */
  | { t: 'init'; kind: ScenarioKind; core: LocalCoreOpts; init: unknown; rustBots?: boolean }
  | { t: 'self-open'; sid: number }
  | { t: 'self-msg'; sid: number; data: string | ArrayBuffer }
  | { t: 'self-close'; sid: number }
  /* the page handed a player its last batch: the next may go */
  | { t: 'ack'; sid: number }
  /* a scenario call (its return value only reaches an in-page caller) */
  | { t: 'call'; m: string; a: unknown[] }
  /* the page's answer to an ask */
  | { t: 'answer'; rid: number; v: unknown }
  /* development builds: run `fn` (source) on the room's test handle (null unless window.__TB_RS_TEST asked for it), the
     scenario and the core (its Rust room), for browser test scripts */
  | { t: 'peek'; rid: number; fn: string; arg: unknown }
  | { t: 'close' };
/* room to page */
export type TabOut =
  | { t: 'ready' }
  /* a player's messages in order: one tick's, or every tick's since the page took the last batch */
  | { t: 'msgs'; sid: number; list: (string | ArrayBuffer)[] }
  | { t: 'self-drop'; sid: number }
  /* the room needs something only the page has (who you are, the API): answered with `answer` */
  | { t: 'ask'; rid: number; q: 'user' }
  | { t: 'out'; m: unknown }
  | { t: 'peek-res'; rid: number; v?: unknown; err?: string }
  | { t: 'closed' };

type Post = (m: TabOut, transfer?: Transferable[]) => void;

const DEV = !!(import.meta as { env?: { DEV?: boolean } }).env?.DEV;

export class TabHost {
  core: LocalCore | null = null;
  scenario: Record<string, unknown> | null = null;
  private selves = new Map<number, ConnHandlers>();
  private asks = new Map<number, (v: unknown) => void>();
  private rid = 0;
  /* Each player's messages not sent yet. One batch per player is out at a time: the page acks it once its client has
     taken it. A page that keeps up acks well before the next tick, so each tick goes at once; a busy page (a slow
     machine, a long frame) gets every tick since in one batch, where a snapshot with a newer one behind it is `stale`
     (local.ts deliverBatch) and the client replays its prediction once, not once per tick. Sent one by one, the
     snapshots queued up behind a slow frame and each replayed the world: the page fell further behind every frame. */
  private outbox = new Map<number, (string | ArrayBuffer)[]>();
  private out = new Set<number>();
  private flushing = false;

  constructor(private post: Post) {}

  private ask<T>(m: { q: 'user' }): Promise<T> {
    const rid = ++this.rid;
    return new Promise<T>((done) => {
      this.asks.set(rid, done as (v: unknown) => void);
      this.post({ t: 'ask', rid, ...m } as TabOut);
    });
  }

  private flush = () => {
    this.flushing = false;
    for (const sid of [...this.outbox.keys()]) if (!this.out.has(sid)) this.send(sid);
  };
  private send(sid: number) {
    const list = this.outbox.get(sid);
    if (!list) return;
    this.outbox.delete(sid);
    this.out.add(sid);
    const transfer = list.filter((x): x is ArrayBuffer => typeof x !== 'string');
    this.post({ t: 'msgs', sid, list }, transfer);
  }
  private soon() {
    if (this.flushing) return;
    this.flushing = true;
    queueMicrotask(this.flush);
  }

  /* Handles one message from the page. Returns a scenario call's result (seen only by an in-page caller). */
  onMessage(m: TabIn): unknown {
    if (m.t === 'init') {
      setRustBots(m.rustBots);
      /* (every game here is on the Rust room: game/localCore.ts) */
      const core = (this.core = new LocalCore({ ...m.core, rsGate: m.kind === 'sandbox' ? sandboxGate() : undefined }, {
        user: () => this.ask<UserLite>({ q: 'user' }),
      }));
      const make = SCENARIOS[m.kind] as (core: LocalCore, init: unknown, out: (x: unknown) => void) => object;
      this.scenario = make(core, m.init, (x) => this.post({ t: 'out', m: x })) as Record<string, unknown>;
      return;
    }
    if (m.t === 'answer') {
      const done = this.asks.get(m.rid);
      this.asks.delete(m.rid);
      done?.(m.v);
      return;
    }
    const core = this.core;
    if (!core) return;
    if (m.t === 'self-open') {
      const sid = m.sid;
      this.selves.set(
        sid,
        core.connectSelf({
          deliver: (data) => {
            /* binary in its own ArrayBuffer (the room may reuse its buffer), handed over rather than copied twice */
            const d = typeof data === 'string' ? data : (data.slice().buffer as ArrayBuffer);
            const box = this.outbox.get(sid);
            if (box) box.push(d);
            else this.outbox.set(sid, [d]);
            if (!this.out.has(sid)) this.soon();
          },
          drop: () => {
            this.selves.delete(sid);
            /* after anything still waiting for this player (the reason they were let go) */
            queueMicrotask(() => {
              this.send(sid);
              this.out.delete(sid);
              this.post({ t: 'self-drop', sid });
            });
          },
        }),
      );
    } else if (m.t === 'ack') {
      this.out.delete(m.sid);
      if (this.outbox.has(m.sid)) this.soon();
    } else if (m.t === 'self-msg') this.selves.get(m.sid)?.onMessage(m.data);
    else if (m.t === 'self-close') {
      this.selves.get(m.sid)?.onClose();
      this.selves.delete(m.sid);
    } else if (m.t === 'call') {
      const s = this.scenario;
      const fn = s?.[m.m];
      /* the scenario's own methods only */
      if (typeof fn !== 'function' || m.m.startsWith('_') || m.m === 'constructor' || !(m.m in Object.getPrototypeOf(s))) return;
      return (fn as (...a: unknown[]) => unknown).apply(s, m.a);
    } else if (m.t === 'peek') {
      if (!DEV) return this.post({ t: 'peek-res', rid: m.rid, err: 'Development builds only.' });
      try {
        const f = new Function('room', 'scenario', 'arg', 'core', `return (${m.fn})(room, scenario, arg, core);`) as (...a: unknown[]) => unknown;
        const v = f(devRsHandle(core.rs) ?? null, this.scenario, m.arg, core);
        this.post({ t: 'peek-res', rid: m.rid, v: v === undefined ? undefined : JSON.parse(JSON.stringify(v)) });
      } catch (e) {
        this.post({ t: 'peek-res', rid: m.rid, err: String((e as Error)?.message ?? e) });
      }
    } else if (m.t === 'close') {
      core.close();
      this.selves.clear();
      this.post({ t: 'closed' });
    }
  }
}
