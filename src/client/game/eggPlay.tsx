/* Eggball on the game page: throwing (click or tap toward a spot, or the action key along your way), the status
 line under the score, what the egg events say and sound like, and what the renderer needs to draw it. */
import { useEffect, useReducer, useRef, type ReactNode } from 'react';
import { KEY_DOWN, KEY_LEFT, KEY_RIGHT, KEY_UP, TEAM_SPEC, TICK_RATE, teamName } from '../../shared/constants';
import { goalZoneTeam } from '../../shared/map';
import { t } from '../../i18n/t/game';
import type { GameEvent } from '../../shared/protocol';
import { DISC, EGG, discGrabbable, eggBankLive, eggThrowEase, unit } from '../../shared/simData/eggball';
import { discStallTicks } from '../../shared/modes';
import type { BallView, GameClient } from './client';
import { setBallLook, type EggDraw } from './eggArt';
import { teamColor } from './render';
import { sfx } from './sound';
import { isTouch } from '../lib/device';
import { answerMark, raptorBoat, type Quality } from './eggAnswer';
import { getSettings, keyLabel } from '../lib/settings';
import './modes/modes.css';

type Pos = { x: number; y: number };
const THREW_KEY = 'tb.eggThrew';

/* (Frisbee rides on the same code: shared/eggball.ts DISC) */
const isEgg = (c: GameClient) => (c.room?.mode === 'egg' || c.room?.mode === 'disc' || c.room?.mode === 'mini') && !!c.state.egg;

/* you hold the egg and may throw it now */
function eggInHand(c: GameClient) {
  const e = c.state.egg;
  return isEgg(c) && !!e && e.holder === c.you && e.phase === 'play' && c.state.phase !== 'countdown' && c.state.phase !== 'ended' && c.me?.team !== TEAM_SPEC;
}

export function eggInHandSeen(c: GameClient) {
  const e = c.state.egg;
  return isEgg(c) && !!e && e.phase === 'play' && c.eggPred.holder(c.state, c.you) === c.you && c.state.phase !== 'countdown' && c.state.phase !== 'ended' && c.me?.team !== TEAM_SPEC;
}

function send(c: GameClient, me: BallView, d: [number, number]) {
  c.send({ t: 'throw', x: d[0], y: d[1], seq: c.eggThrew() });
  c.eggPred.throwLocal(c.you, me, d);
  sfx.launch();
  try {
    localStorage.setItem(THREW_KEY, '1');
  } catch {
    /* no storage: the hint just keeps showing */
  }
}

/* Click or tap on the field: throw toward that spot. True when it was a throw (so the click does nothing else). */
export function eggThrowAt(c: GameClient, me: BallView | undefined, at: Pos) {
  if (!me || !eggInHand(c)) return false;
  const d = unit(at.x - me.x, at.y - me.y);
  if (!d) return false;
  send(c, me, d);
  return true;
}

/* Eggball's halves (server egg.rs egg_half_time): in the second half each side scores in the end zone the other did */
const eggGoalTeam = (c: GameClient, team: number) => {
  const g = c.map ? goalZoneTeam(c.map.def, team as 1 | 2) : 3 - team;
  return c.state.egg?.half === 2 ? 3 - g : g;
};
export const eggHalfLabel = (half: 1 | 2) => (half === 2 ? t('game.eggHalf.second') : t('game.eggHalf.first'));
/* how long the banner and the end zone tag stay after the switch (or after you arrive in the second half) */
const EGG_HALF_MS = 8000;
/* what this page saw of the halves: the half and your side last seen, when the tag went up, and whether it was the switch
   itself (the banner and its sound) or arriving in the second half (the tag only) */
const halfSeen = { half: 0, team: -1, room: '', at: -1e9, banner: false };
function eggHalfNow(c: GameClient, now: number): { banner: boolean; tag: boolean; at: number } {
  const h = c.state.egg?.half ?? 0;
  const team = c.me?.team ?? TEAM_SPEC;
  const room = c.room?.id ?? '';
  if (h === 2 && (halfSeen.half !== 2 || halfSeen.team !== team || halfSeen.room !== room)) {
    halfSeen.banner = halfSeen.half === 1 && halfSeen.room === room;
    halfSeen.at = now;
  }
  if (h !== 2) halfSeen.banner = false;
  Object.assign(halfSeen, { half: h, team, room });
  const on = h === 2 && now - halfSeen.at < EGG_HALF_MS;
  return { banner: on && halfSeen.banner, tag: on, at: halfSeen.at };
}
/* the end zone tags: yours ("Score here"), or both for a spectator */
function eggGoalTags(c: GameClient): EggDraw['goals'] {
  if (!c.map || !eggHalfNow(c, performance.now()).tag) return undefined;
  const mine = c.me?.team === 1 || c.me?.team === 2 ? [c.me.team] : [1, 2];
  return mine.map((team) => {
    const zt = eggGoalTeam(c, team);
    const zs = c.map!.features.filter((f) => f.type === 'endzone' && f.team === zt);
    if (!zs.length) return null;
    const x = zs.reduce((a, f) => a + f.cx, 0) / zs.length, y = Math.min(...zs.map((f) => f.cy)) - 0.5;
    return { x, y, team, text: mine.length === 1 ? t('game.eggHalf.scoreHere') : t('game.eggHalf.scoresHere', { team: teamName(team as 1 | 2) }) };
  }).filter((g): g is NonNullable<typeof g> => !!g);
}

/* The action key or button: along the way you're pressing, else the way you're rolling, else toward your end zone. */
export function eggThrowKey(c: GameClient, me: BallView | undefined, keys: number) {
  if (!me || !eggInHand(c)) return false;
  const kx = (keys & KEY_RIGHT ? 1 : 0) - (keys & KEY_LEFT ? 1 : 0), ky = (keys & KEY_DOWN ? 1 : 0) - (keys & KEY_UP ? 1 : 0);
  /* Basketball (shared/eggball.ts HOOP): a shot 45° up the way you're going (pressing, else rolling, else at the hoop) */
  if (c.state.egg?.hoop) {
    const sx = kx || Math.sign(me.vx) || (c.map ? Math.sign((c.map.features.find((f) => f.type === 'endzone')?.cx ?? me.x) - me.x) : 0) || 1;
    send(c, me, [sx * Math.SQRT1_2, -Math.SQRT1_2]);
    return true;
  }
  let d = unit(kx, ky) ?? (Math.hypot(me.vx, me.vy) > 1 ? unit(me.vx, me.vy) : null);
  if (!d && c.map && c.me) {
    const want = eggGoalTeam(c, c.me.team);
    const zs = c.map.features.filter((f) => f.type === 'endzone' && f.team === want);
    if (zs.length) d = unit(zs.reduce((a, f) => a + f.cx, 0) / zs.length - me.x, zs.reduce((a, f) => a + f.cy, 0) / zs.length - me.y);
  }
  if (!d) return false;
  send(c, me, d);
  return true;
}

/* For the renderer: who to draw holding it, the thrower's color while an interception would pop them, and a bank shot
   on (the throw just came off a wall). */
export function eggDraw(c: GameClient, renderTick: number): EggDraw | undefined {
  const e = c.state.egg;
  if (!isEgg(c) || !e) return undefined;
  setBallLook(!!e.hoop);
  const holder = c.eggPred.holder(c.state, c.you);
  const live = !holder && e.thrower && renderTick - e.thrownAt < EGG.interceptTicks;
  /* the thrower's slow: yours as your ball moves now, anyone else's as they're drawn */
  const mine = c.eggNow();
  const slowMine = eggThrowEase(mine.egg, c.you, mine.tick);
  const slowOther = e.thrower && e.thrower !== c.you ? eggThrowEase(e, e.thrower, renderTick) : null;
  const slow = slowMine !== null ? { id: c.you, k: slowMine } : slowOther !== null ? { id: e.thrower, k: slowOther } : undefined;
  const bank = holder ? null : eggBankLive(e, renderTick);
  /* Frisbee: the holder's time left to throw, and whose a loose disc is */
  if (e.disc) {
    const stall = holder && e.stall ? Math.max(0, Math.min(1, (e.stall - renderTick) / discStallTicks(c.room?.private ? c.room.settings.rules : undefined))) : 0;
    const flying = !holder && e.thrower && renderTick - e.thrownAt < DISC.flightTicks;
    /* (locked: a loose disc after a turnover your team can't pick up; spectators see only the ring) */
    const myTeam = c.me?.team ?? TEAM_SPEC;
    const locked = !holder && !flying && myTeam !== TEAM_SPEC && !discGrabbable(e, myTeam);
    return { holder, hot: flying ? teamColor(c.teamOf(e.thrower)) : '', disc: { stall, side: !holder && e.side ? teamColor(e.side) : '', ...(locked ? { locked: true } : {}) } };
  }
  /* (overtime's answer: the end zone to catch a Raptor Boat in, eggAnswer.tsx) */
  const answer = answerMark(c);
  const goals = eggGoalTags(c);
  return { holder, hot: live ? teamColor(c.teamOf(e.thrower)) : '', slow, bank: bank ?? 0, ...(answer ? { answer } : {}), ...(goals?.length ? { goals } : {}) };
}

/* What an egg event sounds like and says. `toast` gets text and player ids (shown as names in their colors). */
export function eggEvent(c: GameClient, ev: Extract<GameEvent, { k: 'egg' }>, h: { toast: (parts: (string | { id: number })[], team: number, kind?: 'pops', event?: boolean) => void; callout: (text: string, id: number, by?: number) => void; quality?: Quality; at?: (id: number) => { x: number; y: number } | undefined; took?: (id: number) => void }) {
  const myTeam = c.me?.team ?? 0;
  const team = c.teamOf(ev.id);
  const ours = myTeam === TEAM_SPEC || team === myTeam;
  switch (ev.how) {
    case 'throw':
      if (ev.id !== c.you) sfx.launch();
      break;
    case 'catch':
    case 'pass':
      /* (a catch of the other side's throw: the new holder, for the drawn change of hands, eggHandoff.ts) */
      if (ev.how === 'catch' && ev.by && c.teamOf(ev.by) !== team) h.took?.(ev.id);
      if (ev.id === c.you || ours) sfx.grab();
      else sfx.enemyGrab();
      break;
    case 'intercept':
      h.took?.(ev.id);
      ours ? sfx.grab() : sfx.enemyGrab();
      if (ev.by) h.toast([{ id: ev.id }, ' picked off ', { id: ev.by }], team, 'pops', true);
      break;
    case 'tackle':
      /* (the egg drawn going to the tagger: eggHandoff.ts) */
      h.took?.(ev.id);
      if (ev.by) h.toast([{ id: ev.id }, ' tackled ', { id: ev.by }], team, 'pops', true);
      break;
    case 'bank':
      raptorBoat(c, ev, h, h.quality ?? 'high', h.at?.(ev.id));
      break;
    case 'stall':
      if (ev.by) h.toast([{ id: ev.by }, ' held too long. Turnover to ', { id: ev.id }], team, undefined, true);
      break;
    case 'drop': {
      /* Frisbee: a pass that fell (or a holder popped): say whose it is now, and that the other team can't grab it */
      const e = c.state.egg;
      if (e?.disc && e.side && !e.holder && myTeam !== TEAM_SPEC) h.toast(e.side === myTeam ? ['Turnover. Your disc: grab it.'] : ['Turnover. Their disc: you can’t grab it.'], e.side);
      break;
    }
    case 'kickoff':
      break;
  }
}

/* The line under the score: who has it, or the kickoff count. */
export function EggStatus({ client }: { client: GameClient }) {
  const [, tick] = useReducer((n: number) => n + 1, 0);
  const e = client.state.egg;
  const counting = !!e && (e.phase === 'goal' || e.phase === 'kickoff');
  useEffect(() => {
    if (!counting) return;
    const id = setInterval(tick, 200);
    return () => clearInterval(id);
  }, [counting]);
  /* a beep each second of the kickoff count, and a go */
  const left = e && counting ? Math.max(0, Math.ceil((e.until - client.serverTickNow(performance.now())) / TICK_RATE)) : 0;
  useEffect(() => {
    if (e?.phase === 'kickoff' && left > 0 && left <= 3) sfx.tick();
  }, [e?.phase, left]);
  /* half time: the banner over the status line while it's up, and one sound when it goes up (game/sound.ts, mute kept) */
  const half = eggHalfNow(client, performance.now());
  useEffect(() => {
    if (half.banner) sfx.go();
  }, [half.banner, half.at]);
  const was = useRef(e?.phase);
  useEffect(() => {
    if (was.current === 'kickoff' && e?.phase === 'play') sfx.go();
    was.current = e?.phase;
  }, [e?.phase]);
  if (!e) return null;
  const holder = client.eggPred.holder(client.state, client.you);
  const p = holder ? client.players.get(holder) : undefined;
  let threw = false;
  try {
    threw = localStorage.getItem(THREW_KEY) === '1';
  } catch {
    /* no storage */
  }
  if (e.disc) return <DiscStatus client={client} holder={holder} left={left} threw={threw} />;
  return (
    <>
    {half.banner && (
      <div className="egg-half-banner" role="status" data-testid="egg-half-banner">
        <b>{t('game.eggHalf.banner')}</b>
        <span><i className="t1">{client.state.score[0]}</i> - <i className="t2">{client.state.score[1]}</i></span>
      </div>
    )}
    <div className="nf-status egg-status">
      <BallChip state={holder ? 'taken' : e.phase === 'play' ? 'loose' : 'home'} ring={p ? teamColor(p.team) : undefined}><EggIcon /></BallChip>
      {e.phase === 'goal' ? (
        <span>Kickoff in {left + Math.ceil(EGG.kickoffTicks / TICK_RATE)}</span>
      ) : e.phase === 'kickoff' ? (
        <span>{p ? <><b style={{ color: teamColor(p.team) }}>{holder === client.you ? 'You' : p.name}</b> kick{holder === client.you ? '' : 's'} off in {left}</> : `Kickoff in ${left}`}</span>
      ) : holder === client.you ? (
        <span>You have the egg{threw ? '' : isTouch() ? ' · tap to throw' : ` · ${throwKeyName()} or click to throw`}</span>
      ) : p ? (
        <span><b style={{ color: teamColor(p.team) }}>{p.name}</b> has the egg</span>
      ) : (
        <span>The egg is loose</span>
      )}
    </div>
    </>
  );
}

/* Frisbee's line under the score: who has the disc and how long they have, or whose it is after a turnover. */
function DiscStatus({ client, holder, left, threw }: { client: GameClient; holder: number; left: number; threw: boolean }) {
  const e = client.state.egg!;
  const p = holder ? client.players.get(holder) : undefined;
  const now = client.serverTickNow(performance.now());
  const secs = e.stall && holder ? Math.max(0, (e.stall - now) / TICK_RATE) : 0;
  const side = !holder && e.side ? e.side : 0;
  return (
    <div className="nf-status egg-status disc-status" data-testid="disc-status">
      <BallChip state={holder ? 'taken' : e.phase === 'play' ? 'loose' : 'home'} ring={p ? teamColor(p.team) : side ? teamColor(side) : undefined}><DiscIcon /></BallChip>
      {e.phase === 'goal' ? (
        <span>Pull in {left + Math.ceil(EGG.kickoffTicks / TICK_RATE)}</span>
      ) : e.phase === 'kickoff' ? (
        <span>{p ? <><b style={{ color: teamColor(p.team) }}>{holder === client.you ? 'You' : p.name}</b> start{holder === client.you ? '' : 's'} in {left}</> : `Start in ${left}`}</span>
      ) : holder === client.you ? (
        <span>Throw in <b className={secs < 1.2 ? 'disc-hurry' : ''}>{secs.toFixed(1)}</b>{threw ? '' : isTouch() ? ' · tap to throw' : ` · ${throwKeyName()} or click to throw`}</span>
      ) : p ? (
        <span><b style={{ color: teamColor(p.team) }}>{p.name}</b> has it · {secs.toFixed(1)}</span>
      ) : side ? (
        <span>Turnover · <b style={{ color: teamColor(side) }}>{side === client.me?.team ? 'yours' : 'theirs'}</b></span>
      ) : e.thrower && now - e.thrownAt < DISC.flightTicks ? (
        <span><b style={{ color: teamColor(client.teamOf(e.thrower)) }}>{e.thrower === client.you ? 'Your' : `${client.players.get(e.thrower)?.name ?? 'Their'}’s`}</b> throw is in the air</span>
      ) : (
        <span>The disc is loose</span>
      )}
    </div>
  );
}

function DiscIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
      <circle cx="7" cy="7" r="6" fill="#f0a020" />
      <circle cx="7" cy="7" r="4.8" fill="#ffe066" />
      <circle cx="7" cy="7" r="2.8" fill="none" stroke="rgba(176,104,10,.6)" strokeWidth="1" />
    </svg>
  );
}

/* the Throw key as the settings name it (default F) */
const throwKeyName = () => keyLabel(getSettings().keys.throw?.[0] ?? 'KeyF');

/* the egg or disc in the status line, in the score bar's flag look (game.css .flag-chip): home through the kickoff,
   ringed in the holder's team color, outlined while it's loose */
function BallChip({ state, ring, children }: { state: 'home' | 'taken' | 'loose'; ring?: string; children: ReactNode }) {
  return <span className={`flag-chip ball-chip ${state}`} style={{ ['--flag' as string]: '#fbf1da', ['--ring' as string]: ring ?? '#e9eef7' }}>{children}</span>;
}

function EggIcon() {
  return (
    <svg width="12" height="14" viewBox="0 0 12 14" aria-hidden="true">
      <path d="M6 .8C3.2.8 1 5 1 8.4 1 11.3 3.2 13.2 6 13.2s5-1.9 5-4.8C11 5 8.8.8 6 .8Z" fill="#fbf1da" stroke="rgba(58,40,22,.6)" strokeWidth=".8" />
      <path d="M1.4 7.6 3 6.6l1.5 1 1.5-1 1.5 1 1.5-1 1.6 1" fill="none" stroke="#f08a3c" strokeWidth="1.2" />
    </svg>
  );
}
