import { useSyncExternalStore } from 'react';
import { PUCK_ID, TEAM_RED, TEAM_BLUE, TEAM_SPEC, TICK_RATE, teamName, type Team } from '../../shared/constants';
import { BF_ALIVE, BF_FROZEN, type GameEvent, type PlayerInfo } from '../../shared/protocol';
import { PU_HIDDEN } from '../../shared/puMystery';
import { puCode } from '../../shared/puInfo';
import { goalClock } from '../../shared/goal';
import { chatBubblesOn } from '../../shared/chatBubbles';
import { ruleOn } from '../../shared/rules';
import { LinePicker } from '../../shared/showboatLines';
import { getSettings } from '../lib/settings';
import { chatHidden, toastShown, type NoteKind } from '../lib/visualToggles';
import { isHiddenPlayer } from '../lib/ignore';
import { t } from '../../i18n/t/game';
import { CALLOUT, Callouts, SHOWBOAT_TIERS, Streaks, pri, showboatTier, streakText, type CalloutItem, type CalloutShown } from './callouts';
import { capCallout, capsAreCaps } from './capNames';
import { capFeel } from './capCheer';
import { SHOWBOAT, Showboats, fmtShowboat } from './showboat';
import { SplitMoves, splitText } from './splitMove';
import { TakeCounts } from './takeCount';
import { goalBanner, goalBurst, goalShake, ramBurst } from './minis/bbGoalFx';
import { startRaptorFx } from './eggBoatArt';
import { teamColor, type Renderer } from './render';
import type { BallView } from './client';
import type { Replay } from './replay';
import { ToastGlyph, type ToastIcon } from './toastGlyph';

type ToastPart = string | { text: string; team: number };
interface ReplayToast { key: number; text: ToastPart[]; team: number; icon?: ToastIcon }
type Oil = { x: number; y: number; until: number; tr?: 1; t?: number };

/* what the viewer hands this */
interface ParityEnv {
  replay: Replay;
  renderer: Renderer;
  /* the field's element: Boostball's goal banner and shake */
  host: () => HTMLElement | null;
  players: () => Map<number, PlayerInfo>;
  teamOf: (id: number) => number;
  /* the team the replay is watched for (capCheer.ts), and the ball followed (-1: none) */
  pov: () => number;
  follow: () => number;
  /* the Effects menu's switches (lib/replayFxPrefs.ts): Emotes and horns, Banners */
  emotes: () => boolean;
  banners: () => boolean;
}

/* the banners now on screen, for the React side (one store, read with useSyncExternalStore) */
class BannerStore {
  toasts: ReplayToast[] = [];
  callout: CalloutShown | null = null;
  private subs = new Set<() => void>();
  private snap = { toasts: this.toasts, callout: this.callout };
  subscribe = (f: () => void) => {
    this.subs.add(f);
    return () => void this.subs.delete(f);
  };
  get = () => this.snap;
  changed() {
    this.snap = { toasts: this.toasts, callout: this.callout };
    for (const f of this.subs) f();
  }
}

const TOAST_MS = 3200;
const GOOD_POP = new Set(['tag', 'hunter', 'gate', 'stomp']);
/* a game-time ms (the streak and showboat clocks run on the game's clock, so a streak counts at any speed) */
const gameMs = (tick: number) => (tick * 1000) / TICK_RATE;

export class ReplayParity {
  readonly banners = new BannerStore();
  private streaks = new Streaks();
  private callouts = new Callouts();
  private showboats = new Showboats();
  private splits = new SplitMoves();
  private takes = new TakeCounts();
  private sbLines = new LinePicker();
  private boatRun = { id: 0, since: 0 };
  private oil = new Map<number, Oil>();
  private cps = new Map<number, number[]>();
  private caps = new Map<number, number>();
  private frozen = new Set<number>();
  private kiss: { at: number; ids: Set<number> } | null = null;
  private prev: GameEvent | null = null;
  private prevTick = -1;
  private chatAt = 0;
  private toastKey = 0;
  private toastTimers = new Set<ReturnType<typeof setTimeout>>();
  constructor(private env: ParityEnv) {}

  private nameOf = (id: number | undefined) => {
    const p = id ? this.env.players().get(id) : undefined;
    return p ? `${p.bot ? '🤖 ' : ''}${p.name}` : 'Someone';
  };
  private who = (id: number | undefined): ToastPart => ({ text: this.nameOf(id), team: id ? this.env.teamOf(id) : 0 });
  private flagPart = (team: number): ToastPart => ({ text: `${team === TEAM_RED ? 'red' : team === TEAM_BLUE ? 'blue' : 'neutral'} flag`, team: team || 3 });
  private flagTeam = (i: number) => this.env.replay.map.features[i]?.team ?? 0;
  /* yours (the followed ball's team), or anyone's while the replay is watched for no team */
  private ours = (id: number) => {
    const pov = this.env.pov();
    return !pov || pov === TEAM_SPEC || this.env.teamOf(id) === pov;
  };
  private scoreSeed = (tick: number) => this.env.replay.stateAt(tick).score.join('-');

  /* a toast as the game shows it (Play.tsx toast): by your Notifications settings and the room's event messages rule */
  private toast(tick: number, text: string | ToastPart[], team = 0, icon?: ToastIcon, kind?: NoteKind, event = false) {
    if (!this.env.banners()) return;
    if (!toastShown(getSettings(), kind, event, ruleOn(this.env.replay.roomAt(tick).settings.rules, 'eventMsgs'))) return;
    const item: ReplayToast = { key: ++this.toastKey, text: typeof text === 'string' ? [text] : text, team, icon };
    this.banners.toasts = [...this.banners.toasts.slice(-3), item];
    this.banners.changed();
    const h = setTimeout(() => {
      this.toastTimers.delete(h);
      this.banners.toasts = this.banners.toasts.filter((x) => x.key !== item.key);
      this.banners.changed();
    }, TOAST_MS);
    this.toastTimers.add(h);
  }
  private push(item: CalloutItem) {
    if (!this.env.banners()) return;
    this.callouts.push(item, performance.now());
  }
  private calloutsOn = () => {
    const s = getSettings();
    return this.env.banners() && !s.competitive && s.showCallouts !== false;
  };
  private streak(kind: 'pop' | 'ret', by: number, tick: number) {
    const n = this.streaks.hit(kind, by, gameMs(tick));
    const text = streakText(kind, n);
    if (!text || !this.calloutsOn() || (!this.ours(by) && n < CALLOUT.enemyMin)) return;
    this.push({ id: `${kind}:${by}:${n}:${tick}`, text, name: this.nameOf(by), team: this.env.teamOf(by), size: 'small', who: by, pri: pri.streak(kind, n) });
  }
  private showboatLost(flag: number, by: number, tick: number) {
    const sb = this.showboats.lost(flag, gameMs(tick));
    if (!sb || getSettings().showShowboat === false || this.env.teamOf(by) === this.env.teamOf(sb.id)) return;
    const seed = `${sb.id}:${by}:${this.scoreSeed(tick)}`;
    this.toast(tick, `Showboat over: ${fmtShowboat(sb.ms)}`, this.env.teamOf(by), 'return', undefined, true);
    if (this.calloutsOn()) this.push({ id: `sbden:${sb.id}:${tick}`, text: 'SHOWBOAT DENIED', name: this.nameOf(by), sub: fmtShowboat(sb.ms), team: this.env.teamOf(by), size: 'big', pri: pri.showboatDenied(sb.ms) });
  }

  /* What an event builds up, at any speed (above 4x too): oil, checkpoints, the take counts, the caps per player */
  state(ev: GameEvent, tick: number): void {
    switch (ev.k) {
      case 'oil':
        this.oil.set(ev.y * 10000 + ev.x, { x: ev.x, y: ev.y, until: ev.until, ...(ev.tr ? { tr: 1 as const } : {}), ...(ev.t ? { t: ev.t } : {}) });
        break;
      case 'cp':
        if (Array.isArray(ev.list)) this.cps.set(ev.id, [...ev.list]);
        break;
      case 'takeCount':
        this.takes.on(ev);
        break;
      case 'cap':
        this.caps.set(ev.id, (this.caps.get(ev.id) ?? 0) + 1);
        break;
    }
  }

  /* The looks and banners of one event (up to 4x: the viewer leaves one-off looks out above it). `reduce`: Fewer
     effects. Call after state(). */
  event(ev: GameEvent, tick: number, reduce: boolean): void {
    const { renderer: r, replay } = this.env;
    const prev = this.prevTick === tick ? this.prev : null;
    this.prev = ev;
    this.prevTick = tick;
    const ball = (id: number) => replay.ballsAt(tick).find((b) => b.id === id);
    switch (ev.k) {
      case 'feat': {
        /* the mystery orb's reveal: its 'feat' going empty right after a 'pu' (client.ts orbOf) */
        if (!ev.s && prev?.k === 'pu' && replay.featsAt(tick - 1)[ev.i]?.s === PU_HIDDEN) {
          const orb = replay.map.features[ev.i];
          if (orb) r.puReveal(orb.cx, orb.cy, puCode(prev.kind));
        }
        break;
      }
      case 'petted':
        if (this.env.emotes()) r.petted(ev.id);
        break;
      case 'spare':
        r.clearGhost(ev.id);
        r.clearGhost(ev.from);
        r.jumped(ev.id);
        r.jumped(ev.from);
        if (!reduce) r.ring(ev.x, ev.y, 1, teamColor(this.env.teamOf(ev.id) as Team), 0.3, 0.1);
        break;
      case 'mode': {
        const m = replay.stateAt(tick).mode;
        if (ev.what === 'finish' && m?.k === 'goal' && ev.n !== undefined) {
          const b = ball(ev.id), team = this.env.teamOf(ev.id);
          if (b && !reduce && capFeel({ id: ev.id, team, you: -1, myTeam: this.env.pov() || TEAM_SPEC, noTeams: true }).celebrate) r.celebrate(b.x, b.y, team as Team, this.env.players().get(ev.id)?.celeb ?? 'confetti', ev.id);
          this.toast(tick, [this.who(ev.id), ` finished in ${goalClock(ev.n)}`], team, 'cap', undefined, true);
        }
        break;
      }
      case 'egg': {
        const team = this.env.teamOf(ev.id);
        const took = () => r.eggHand.took(ev.id, performance.now());
        if (ev.how === 'catch' && ev.by && this.env.teamOf(ev.by) !== team) took();
        else if (ev.how === 'intercept') {
          took();
          if (ev.by) this.toast(tick, [this.who(ev.id), ' picked off ', this.who(ev.by)], team, undefined, 'pops', true);
        } else if (ev.how === 'tackle') {
          took();
          if (ev.by) this.toast(tick, [this.who(ev.id), ' tackled ', this.who(ev.by)], team, undefined, 'pops', true);
        } else if (ev.how === 'stall' && ev.by) this.toast(tick, [this.who(ev.by), ' held too long. Turnover to ', this.who(ev.id)], team, undefined, undefined, true);
        else if (ev.how === 'bank') {
          /* the raptor boat (eggAnswer.tsx raptorBoat): its callout, and its look on High */
          const ot = replay.stateAt(tick).phase === 'overtime';
          if (this.calloutsOn()) this.push({ id: `egg:bank:${ev.id}:${tick}`, text: ot ? t('game.eggOt.calloutOt') : t('game.eggOt.callout'), name: ev.by !== undefined && ev.by !== ev.id ? `${this.nameOf(ev.by)} to ${this.nameOf(ev.id)}` : this.nameOf(ev.id), team, size: 'big', pri: pri.egg });
          const at = ball(ev.id);
          if (r.quality === 'high' && !reduce && at) startRaptorFx(at, teamColor(team as Team), performance.now());
        }
        break;
      }
      case 'pop': {
        const team = this.env.teamOf(ev.id);
        this.streaks.end(ev.id);
        if (ev.by && GOOD_POP.has(ev.cause ?? '') && this.env.teamOf(ev.by) !== team) this.streak('pop', ev.by, tick);
        if (ev.by && ev.cause === 'tag' && this.boostball(tick)) {
          const b = ball(ev.id);
          if (b && !reduce) ramBurst(r, b.x, b.y, this.env.teamOf(ev.by) as Team);
          this.toast(tick, [this.who(ev.by), ' rammed ', this.who(ev.id)], this.env.teamOf(ev.by), undefined, 'pops', true);
        }
        break;
      }
      case 'cap': {
        if (this.boostball(tick)) {
          /* Boostball's goal (minis/bbGoalFx.ts boostballGoal): the burst and shake with Celebrations, its banner with Banners */
          const at = replay.ballsAt(tick).find((b) => b.id === PUCK_ID);
          const team = ev.team as Team;
          if (at && !reduce && !r.fxOff.celebrations) goalBurst(r, at.x, at.y, team);
          if (!reduce && !r.fxOff.celebrations) goalShake(this.env.host(), team);
          if (this.env.banners()) {
            const m = replay.stateAt(tick).mode;
            const d = (m?.k === 'mini' ? m.data ?? {} : {}) as { by?: number; as?: number };
            let title = `${teamName(team)} scored`, sub = '';
            if (ev.id) {
              title = `${this.nameOf(ev.id)} scored`;
              if (d.as) sub = `Assist by ${this.nameOf(d.as)}`;
            } else if (d.by && this.env.teamOf(d.by) !== team) sub = `Own goal by ${this.nameOf(d.by)}`;
            goalBanner(this.env.host(), title, sub, team, reduce);
          }
        }
        this.toast(tick, [this.who(ev.id), ' scored for ', { text: teamName(ev.team as Team).toLowerCase(), team: ev.team }], ev.team, 'cap', 'flags', true);
        const sb = this.showboats.capped(ev.id, gameMs(tick));
        if (sb !== null && getSettings().showShowboat !== false) {
          const seed = `${ev.id}:${this.scoreSeed(tick - 1)}`;
          this.toast(tick, [this.who(ev.id), ` showboated ${fmtShowboat(sb)}, then capped`], ev.team, 'cap', undefined, true);
          if (this.calloutsOn()) this.push({ id: `sbcap:${ev.id}:${tick}`, text: `SHOWBOAT CAP ${fmtShowboat(sb)}`, ...(({})), name: this.nameOf(ev.id), team: ev.team, size: 'big', pri: pri.showboatCap(sb) });
        }
        const n = this.caps.get(ev.id) ?? 1;
        const text = capCallout(n);
        if (text && capsAreCaps(replay.roomAt(tick).mode) && this.calloutsOn()) this.push({ id: `caps:${ev.id}:${n}:${tick}`, text, name: this.nameOf(ev.id), team: ev.team, size: 'big', pri: pri.caps(n), group: `caps:${ev.id}` });
        break;
      }
      case 'grab':
        this.toast(tick, [this.who(ev.id), ' took the ', this.flagPart(this.flagTeam(ev.flag))], this.env.teamOf(ev.id), 'grab', 'flags', true);
        this.showboatLost(ev.flag, ev.id, tick);
        break;
      case 'kiss':
        this.kiss = { at: tick, ids: new Set([ev.a, ev.b]) };
        this.toast(tick, [this.who(ev.a), ' and ', this.who(ev.b), ' kissed'], 0, 'kiss', 'flags', true);
        break;
      case 'ret':
        if (ev.by && !(this.kiss && tick - this.kiss.at < TICK_RATE / 2 && this.kiss.ids.has(ev.by))) {
          this.toast(tick, [this.who(ev.by), ' returned the ', this.flagPart(this.flagTeam(ev.flag))], this.env.teamOf(ev.by), 'return', 'flags', true);
          this.streak('ret', ev.by, tick);
        }
        if (ev.by) this.showboatLost(ev.flag, ev.by, tick);
        break;
      case 'switch':
        this.toast(tick, [this.who(ev.id), ' switched to ', { text: teamName(ev.team as Team).toLowerCase(), team: ev.team }], ev.team, undefined, 'joins');
        break;
      case 'shuffleWarn':
        this.toast(tick, 'Shuffle storm');
        break;
    }
  }

  private boostball(tick: number) {
    const m = this.env.replay.stateAt(tick).mode;
    return m?.k === 'mini' && m.id === 'boostball';
  }

  /* Each drawn frame (any speed): the take counts, a frozen ball's shatter, chat bubbles since the last frame, the
     showboat clocks and SPLIT, and the callout up now. Returns what the renderer draws from it. `fx`: one-off looks and
     banners now (not above 4x). */
  frame(tick: number, balls: readonly BallView[], fx: boolean, reduce: boolean): { oil?: Oil[]; showboat?: Map<number, number> } {
    const { renderer: r, replay } = this.env;
    if (this.takes.size) this.takes.frame(tick, (id, d) => r.puWord(id, String(d), '#ffffff'));
    for (const b of balls) {
      const ice = (b.flags & (BF_ALIVE | BF_FROZEN)) === (BF_ALIVE | BF_FROZEN);
      if (ice) this.frozen.add(b.id);
      else if (this.frozen.delete(b.id) && b.flags & BF_ALIVE && fx && !reduce) r.shatter(b.x, b.y);
    }
    /* chat bubbles (Play.tsx bubbleShown): players' own lines, by Game chat and Bot chat, never a hidden player's */
    const chat = replay.chat;
    while (this.chatAt < chat.length && chat[this.chatAt].tick <= tick) {
      const c = chat[this.chatAt++];
      if (!fx || !this.env.emotes() || c.system || c.whisper || c.spec || !(c.id > 0)) continue;
      const s = getSettings();
      if (s.competitive || (c.bot && s.botChat === false) || chatHidden(s.chatShow, c, -1, this.env.pov() || -1)) continue;
      if (!chatBubblesOn(replay.roomAt(c.tick).settings.rules, replay.map.def) || isHiddenPlayer({ id: c.id, user: this.env.players().get(c.id)?.user })) continue;
      r.chatBubble(c.id, c.text, c.toTeam ? c.team : undefined);
    }
    /* checkpoints: the followed ball's (the race's lit ones) */
    const f = this.env.follow();
    const cp = this.cps.get(f);
    if (cp) r.checkpoints = new Set(cp);
    else if (r.checkpoints.size) r.checkpoints = new Set();
    /* oil still on the floor */
    let oil: Oil[] | undefined;
    if (this.oil.size) {
      oil = [];
      for (const [k, o] of this.oil) if (o.until > tick) oil.push(o);
      else this.oil.delete(k);
    }
    /* showboat clocks and SPLIT, in game time */
    const st = replay.stateAt(tick);
    const live = st.phase === 'playing' || st.phase === 'overtime';
    const carriers = new Map<number, number>();
    for (const fl of st.flags) if (fl.carrier) carriers.set(fl.i, fl.carrier);
    const sbOn = getSettings().showShowboat !== false;
    const ms = gameMs(tick);
    this.showboats.update({ now: ms, map: replay.map, live: sbOn && live, balls, carriers, teamOf: this.env.teamOf });
    const showboat = sbOn ? this.showboats.view(ms) : undefined;
    const splits = this.splits.update({ now: ms, live: live && fx, balls, carriers, teamOf: this.env.teamOf });
    if (splits.length && this.calloutsOn()) for (const sp of splits) this.push({ id: `split:${sp.id}:${Math.round(sp.chain)}:${sp.n}`, text: splitText(sp.n), name: this.nameOf(sp.id), team: this.env.teamOf(sp.id), size: 'small', who: sp.id, pri: pri.split(sp.n), group: `split:${sp.id}:${Math.round(sp.chain)}` });
    /* the center callout: the longest showboat going on, or a one-off moment */
    let liveItem: CalloutItem | null = null;
    if (fx && this.calloutsOn()) {
      let best = 0, bestMs = -1;
      for (const [id, v] of showboat ?? []) if (v >= SHOWBOAT.counts && v > bestMs) [best, bestMs] = [id, v];
      if (best !== this.boatRun.id) this.boatRun = { id: best, since: ms - bestMs };
      if (best) {
        const tier = showboatTier(bestMs);
        const liveId = `sb:${best}:${Math.round(this.boatRun.since)}:${tier}`;
        const text = SHOWBOAT_TIERS[tier].text;
        liveItem = { id: liveId, text, name: this.nameOf(best), sub: fmtShowboat(bestMs), team: this.env.teamOf(best), size: 'boat', pri: pri.showboat(bestMs) };
      }
    }
    const shown = this.env.banners() ? this.callouts.tick(performance.now(), liveItem) : null;
    if ((shown?.key ?? null) !== (this.banners.callout?.key ?? null) || shown?.out !== this.banners.callout?.out) {
      this.banners.callout = shown;
      this.banners.changed();
    }
    return { oil, showboat };
  }

  /* After a seek: nothing in flight, and the state as of `tick` (oil, checkpoints, cap counts) from the events */
  jump(tick: number) {
    const { replay } = this.env;
    this.streaks.clear();
    this.callouts.clear();
    this.showboats.clear();
    this.splits = new SplitMoves();
    this.takes = new TakeCounts();
    this.boatRun = { id: 0, since: 0 };
    this.frozen.clear();
    this.kiss = null;
    this.prev = null;
    this.prevTick = -1;
    this.oil.clear();
    this.cps.clear();
    this.caps.clear();
    for (const e of replay.events) {
      if (e.tick > tick) break;
      this.state(e.ev, e.tick);
    }
    let lo = 0, hi = replay.chat.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (replay.chat[mid].tick <= tick) lo = mid + 1;
      else hi = mid;
    }
    this.chatAt = lo;
    for (const h of this.toastTimers) clearTimeout(h);
    this.toastTimers.clear();
    this.banners.toasts = [];
    this.banners.callout = null;
    this.banners.changed();
  }

  dispose() {
    for (const h of this.toastTimers) clearTimeout(h);
    this.toastTimers.clear();
  }
}

/* The viewer's toasts and callout, drawn with the game's own classes (game.css .toasts, .callout) */
export function ReplayBanners({ parity, calm }: { parity: ReplayParity; calm: boolean }) {
  const { toasts, callout } = useSyncExternalStore(parity.banners.subscribe, parity.banners.get);
  return (
    <>
      {toasts.length > 0 && (
        <div className="toasts rv-toasts" role="status" aria-live="polite" data-testid="rv-toasts">
          {toasts.map((x) => (
            <div key={x.key} className={`toast t${x.team}${x.icon ? ` i-${x.icon}` : ''}`}>
              <ToastGlyph icon={x.icon} />
              <span>{x.text.map((part, i) => (typeof part === 'string' ? part : <b key={i} className={`tc${part.team}`}>{part.text}</b>))}</span>
            </div>
          ))}
        </div>
      )}
      {callout && (
        <div key={callout.key} className={`callout rv-callout t${callout.team} c-${callout.size}${callout.out ? ' out' : ''}${calm ? ' calm' : ''}`} data-testid="rv-callout">
          <b>{callout.text}</b>
          <span>
            {callout.name}
            {callout.sub && <i> · {callout.sub}</i>}
          </span>
        </div>
      )}
    </>
  );
}
