import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import { TEAM_BLUE, TEAM_RED, teamName, type Team } from '../../shared/constants';
import { rankedFlairId } from '../../shared/rankedFlairs';
import type { MatchupRow } from '../../shared/rankedMatch';
import type { MapDef } from '../../shared/map';
import { RW } from '../lib/rankedWords';
import { edgeLine, edgeShare, formDots, rowFor, rowStat, signed, stakesLine, useMatchup } from './rankedMatchup';
import type { PlayerInfo } from '../../shared/protocol';
import { QUEUE_LABEL, type Queue } from '../../shared/maps/queues';
import { rankedTierInfo } from '../../shared/rankedTiers';
import { t } from '../../i18n/t/game';
import { LookBall } from '../ui/lookBall';
import { Flair } from '../ui/bits';
import { BotTag, FlairSlot } from '../ui/botTag';

import { MapPreview } from '../ui/MapPreview';
import type { GameClient } from './client';
import type { LineupRow } from './eggUi';
import { footTier, introFoot, introKind, introMode, introSides, muHideAt, muLen, muVisible, type Seat, type Shown } from './matchIntro';
import { sfx } from './sound';
import { teamColor } from './render';
import './eggLineup.css';

const tierOf = (id: string | null) => (id ? rankedTierInfo(id) : undefined);

function Row({ r, tier, intro, mx }: { r: LineupRow; tier?: string; intro?: boolean; mx?: MatchupRow }) {
  const tr = tier ? tierOf(tier) : undefined;
  const st = rowStat(mx);
  const dots = formDots(mx?.form);
  const stTier = st?.k === 'rated' ? tierOf(st.tier) : undefined;
  return (
    <li className={`egg-lu-row${r.you ? ' me' : ''}`} data-you={r.you ? '1' : undefined} data-bot={r.bot ? '1' : undefined}>
      <LookBall skin={r.skin} team={r.team as Team} size={28} />
      <FlairSlot p={r} size={18}>{r.flair && <Flair id={r.flair} size={18} still />}</FlairSlot>
      <span className="egg-lu-name">
        <span className="egg-lu-nm">
          {r.tt && <span className="mu-tag" style={{ color: r.tt.color }}>{r.tt.tag}</span>}
          {r.name}
        </span>
        {r.title && null}
      </span>
      {r.level != null && <span className="mu-lvl" data-testid="mu-lvl">{r.level}°</span>}
      {tr && <span className="mi-tier" style={{ ['--tier' as string]: tr.color } as CSSProperties} data-testid="mi-tier">{tr.name}</span>}
      {mx?.came ? <span className="mi-came">{RW.came}</span> : null}
      {(st || dots.length > 0) && (
        <span className="mi-rk" data-testid="mi-rk" style={stTier ? ({ ['--tier' as string]: stTier.color } as CSSProperties) : undefined}>
          {st?.k === 'rated' && <>{st.tier && <Flair id={rankedFlairId(st.tier)} size={18} still />}<b className="mi-rating" title={st.tier ? stTier?.name : t('game.rankedPanel.settlingHint')}>{st.rating.toLocaleString()}</b></>}
          {st?.k === 'placement' && <span className="mi-pl">{RW.placement(st.n, st.of)}</span>}
          {dots.length > 0 && <span className="mi-form" data-testid="mi-form">{dots.map((d, i) => <i key={i} className={`mi-dot ${d}`} />)}</span>}
        </span>
      )}
      {r.bot && <BotTag p={r} short />}
      {r.you && <span className="egg-lu-you">{t('game.lineup.you')}</span>}
    </li>
  );
}

/* a team's average rating, only when every person on it shows one (bots have none and are left out) */
function sideAvg(seats: Seat[], mu: Parameters<typeof rowFor>[0] | undefined): number | null {
  if (!mu) return null;
  const people = seats.flatMap((s) => (s.k === 'p' && !s.r.bot ? [s.r] : []));
  if (!people.length) return null;
  const rs = people.map((r) => rowStat(rowFor(mu, r)));
  if (!rs.every((x) => x?.k === 'rated')) return null;
  return Math.round(rs.reduce((a, x) => a + (x?.k === 'rated' ? x.rating : 0), 0) / rs.length);
}

function Side({ team, seats, more, intro, mu }: { team: number; seats: Seat[]; more: number; intro?: boolean; mu?: Parameters<typeof rowFor>[0] }) {
  const k = team === TEAM_RED ? 'red' : 'blue';
  const avg = sideAvg(seats, mu);
  return (
    <div className={`mu-col ${k}`} style={{ ['--lu' as string]: teamColor(team) } as CSSProperties}>
      <div className="mu-team">
        <span className="mu-team-nm">{teamName(team as Team)}</span>
        {avg != null && <span className="mu-avg" data-testid="mu-avg">{t('game.lineup.avg', { n: avg.toLocaleString() })}</span>}
      </div>
      <ol className={`egg-lu-side ${k}`} data-testid={`${intro ? 'mi' : 'egg-lineup'}-${k}`}>
        {seats.map((s) =>
          s.k === 'p' ? <Row key={s.r.id} r={s.r} tier={s.tier} intro={intro} mx={rowFor(mu ?? null, s.r)} /> : (
            <li key={s.key} className="egg-lu-row mi-open" data-testid="mi-open"><span className="mi-seat" aria-hidden="true" /><span className="egg-lu-name">{t('game.matchIntro.open')}</span></li>
          ),
        )}
        {more > 0 && <li className="egg-lu-more">{t('game.lineup.more', { n: more })}</li>}
      </ol>
    </div>
  );
}

/* what both cards read: the roster and the room's few settings (a game client or a replay's moment) */
interface LineupData {
  players: Iterable<PlayerInfo>;
  you: number;
  mapName?: string;
  /* the map itself, for its small picture in the header (absent: no picture) */
  mapDef?: MapDef;
  mode?: string;
  settings?: { capLimit?: number; timeLimitMin?: number; teamSize?: number };
}
export const lineupOf = (c: GameClient): LineupData => ({ players: c.players.values(), you: c.you, mapName: c.mapDef?.name, mapDef: c.mapDef ?? undefined, mode: c.room?.mode, settings: c.room?.settings });

/* html.mu-up while a panel is up and not leaving (eggLineup.css moves the countdown's other lines out of its way) */
function useMuUp(on: boolean) {
  useEffect(() => {
    if (!on) return;
    const root = document.documentElement;
    root.classList.add('mu-up');
    return () => root.classList.remove('mu-up');
  }, [on]);
}

/* the win rule and length: "First to 10 · 6 min" */
const ruleLine = (s: LineupData['settings']) => [s?.capLimit ? t('game.lineup.firstTo', { n: s.capLimit }) : '', s?.timeLimitMin ? t('game.lineup.minutes', { n: s.timeLimitMin }) : ''].filter(Boolean);

/* the header: the map's picture and name, then one meta line */
function Head({ d, cls, kick, kickId, metaRest }: { d: LineupData; cls: string; kick: ReactNode; kickId?: string; metaRest: string[] }) {
  return (
    <div className={`mu-head ${cls}`}>
      {d.mapDef && <span className="mu-thumb" aria-hidden="true"><MapPreview def={d.mapDef} maxW={84} maxH={48} eager keep /></span>}
      <span className="mu-head-txt">
        {d.mapName && <span className="mi-map" data-testid={kickId ? 'mi-map' : undefined}>{d.mapName}</span>}
        <span className="mu-meta">
          {kick && <span className="mi-kick" data-testid={kickId}>{kick}</span>}
          {metaRest.map((x, i) => <span key={i} className="mu-meta-x">{x}</span>)}
        </span>
      </span>
    </div>
  );
}

function Lineup({ d, intro, leaving, wait, still }: { d: LineupData; intro?: IntroOpts; leaving?: boolean; wait?: ReactNode; still?: boolean }) {
  if (intro) return <IntroCard d={d} o={intro} />;
  return <CasualCard d={d} leaving={leaving} wait={wait} still={still} />;
}

function CasualCard({ d, leaving, wait, still }: { d: LineupData; leaving?: boolean; wait?: ReactNode; still?: boolean }) {
  const list = useMemo(() => [...d.players], [d]);
  const sides = introSides(list, d.you, d.settings?.teamSize, null);
  useMuUp(!leaving && sides.size > 0);
  if (!sides.size) return null;
  const n = sides.size;
  const mode = modeName(d.mode);
  return (
    <div className={`mu egg-lineup${still ? ' still' : ''}${sides.dense ? ' dense' : ''}${leaving ? ' leaving' : ''}`} role="status" aria-label={t('game.lineup.label')} data-testid="egg-lineup">
      <Head d={d} cls="egg-lu-head" kick={null} metaRest={[mode, t('game.lineup.size', { n }), ...ruleLine(d.settings)].filter(Boolean)} />
      <div className="mu-band">
        <Side team={TEAM_RED} seats={sides.red} more={sides.more[0]} />
        <div className="mi-mid" aria-hidden="true">{t('game.lineup.vs')}</div>
        <Side team={TEAM_BLUE} seats={sides.blue} more={sides.more[1]} />
      </div>
      {wait && <div className="mu-foot">{wait}</div>}
    </div>
  );
}

/* the intro's own inputs: your last ranked read (null: watching, a replay, or none on the page), whether it moves (not
   on Low; reduced motion is the CSS's), and whether it plays its sound (not in replays) */
/* (kind: the ranked game of your match, lib/rankedLine.ts rankedKindNow: a Duel's header says Duel) */
interface IntroOpts { shown: Shown | null; still: boolean; quiet?: boolean; leaving?: boolean; kind?: string }

const modeName = (mode: string | undefined, kind?: string) => {
  const m = introMode(mode, kind);
  return m === 'capture' ? t('game.matchIntro.modeCapture') : m === 'egg' ? t('game.matchIntro.modeEggball') : m === 'duel' ? t('game.matchIntro.modeDuel') : (QUEUE_LABEL[mode as Queue] ?? mode ?? '');
};

function IntroCard({ d, o }: { d: LineupData; o: IntroOpts }) {
  /* (d.players may be a one-pass iterator, lineupOf: kept per `d`, so the card's own re-render, when the matchup
     arrives or it closes, draws the same roster) */
  const list = useMemo(() => [...d.players], [d]);
  const me = list.find((p) => p.id === d.you);
  const playing = !!me && (me.team === TEAM_RED || me.team === TEAM_BLUE) && !me.queued;
  const shown = playing ? o.shown : null;
  const rk = useMatchup(playing && !o.quiet);
  const mu = rk.mu;
  const sides = introSides(list, d.you, d.settings?.teamSize, mu ? null : footTier(shown));
  const foot = introFoot({ playing, shown });
  useEffect(() => {
    if (!o.quiet) sfx.matchIntro();
  }, []);
  /* (with a matchup: Esc closes it; the game keeps the key) */
  useEffect(() => {
    if (!mu || rk.closed) return;
    const down = (e: KeyboardEvent) => e.key === 'Escape' && rk.close();
    addEventListener('keydown', down);
    return () => removeEventListener('keydown', down);
  }, [mu, rk.closed]);
  useMuUp(!o.leaving && !!sides.size && !rk.closed);
  if (!sides.size || rk.closed) return null;
  const n = sides.size;
  const ft = foot?.k === 'rated' ? tierOf(foot.tier) : undefined;
  const edge = mu ? edgeLine(mu.edge) : null;
  const stake = stakesLine(mu?.mine);
  return (
    <div className={`mu match-intro${o.still ? ' still' : ''}${o.leaving ? ' leaving' : ''}${sides.dense ? ' dense' : ''}${mu ? ' has-mu' : ''}`} role="status" aria-label={t('game.matchIntro.label')} data-testid="match-intro"
      onPointerDown={mu ? rk.close : undefined}>
      <Head d={d} cls="mi-head" kick={t('game.matchIntro.head', { mode: modeName(d.mode, o.kind), n })} kickId="mi-head" metaRest={ruleLine(d.settings)} />
      <div className="mu-band mi-band">
        <Side team={TEAM_RED} seats={sides.red} more={sides.more[0]} intro mu={mu} />
        <div className="mi-mid" aria-hidden="true">{t('game.lineup.vs')}</div>
        <Side team={TEAM_BLUE} seats={sides.blue} more={sides.more[1]} intro mu={mu} />
      </div>
      {((mu?.edge && edge) || stake || (foot && !mu)) && (
        <div className="mu-foot">
          {mu?.edge && edge && (
            <div className="mi-edge" data-testid="mi-edge">
              <span className="mi-bar" aria-hidden="true" style={{ ['--red' as string]: teamColor(TEAM_RED), ['--blue' as string]: teamColor(TEAM_BLUE), ['--share' as string]: `${edgeShare(mu.edge)}%` } as CSSProperties} />
              <b data-testid="mi-edge-text" style={edge.k === 'fav' ? { color: teamColor(edge.side === 1 ? TEAM_RED : TEAM_BLUE) } : undefined}>
                {edge.k === 'even' ? RW.even : RW.fav(teamName(edge.side === 1 ? TEAM_RED : TEAM_BLUE), edge.n)}
              </b>
            </div>
          )}
          {stake && (
            <div className="mi-stakes" data-testid="mi-stakes" data-k={stake.k}>
              {stake.k === 'stakes' && <><span className="mi-win" data-testid="mi-win">{RW.win(signed(stake.win))}</span><span className="mi-sep">·</span><span className="mi-loss" data-testid="mi-loss">{RW.lose(signed(stake.loss))}</span></>}
              {stake.k === 'capped' && <><span data-testid="mi-capped">{stake.n ? RW.capped(stake.n) : RW.cappedNet}</span><span className="mi-sep">·</span>{stake.covered ? <span data-testid="mi-covered">{RW.covered}</span> : <span className="mi-loss" data-testid="mi-loss">{RW.lose(signed(stake.loss))}</span>}</>}
              {stake.k === 'covered' && <><span className="mi-win" data-testid="mi-win">{RW.win(signed(stake.win))}</span><span className="mi-sep">·</span><span>{RW.covered}</span></>}
            </div>
          )}
          {foot && !mu && (
            <div className="mi-foot" data-testid="mi-foot" data-k={foot.k} title={foot.k === 'rated' && !foot.tier ? t('game.rankedPanel.settlingHint') : undefined} style={ft ? ({ ['--tier' as string]: ft.color } as CSSProperties) : undefined}>
              {foot.k === 'placement' ? t('game.matchIntro.placement', { n: foot.n, of: foot.of }) : foot.tier ? t('game.rankedPanel.rating', { tier: ft?.name ?? foot.tier, n: foot.rating }) : t('game.rankedPanel.settlingRating', { n: foot.rating })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* the panel's time is up in this countdown (or it never showed): the page's waiting line goes back to the score's stack
   (Play.tsx EmptyGameTip); false again once the gate is gone */
let muGone = false;
const muSubs = new Set<() => void>();
const setMuGone = (v: boolean) => {
  if (muGone === v) return;
  muGone = v;
  muSubs.forEach((f) => f());
};
const muSub = (f: () => void) => {
  muSubs.add(f);
  return () => void muSubs.delete(f);
};
export const useMuGone = () => useSyncExternalStore(muSub, () => muGone, () => muGone);
/* (tests: the panel through the whole countdown, for layout checks that take longer than its few seconds) */
const muKeep = () => !!(globalThis as { __TB_MU_KEEP?: boolean }).__TB_MU_KEEP;
const reducedMotion = () => {
  try {
    return matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
};

/* the page's gate (Play.tsx, ReplayView.tsx): mounted through the countdown only; picks the card, shows it for the
   countdown's first seconds (matchIntro.ts muVisible, from the time left when this page first saw this countdown), then
   lets it leave with its short fade (a plain cut when still or with reduced motion). leftMs: the time left to kickoff
   now. wait: the casual card's waiting line */
export function LineupGate({ d, ranked, phase, leftMs, intro, wait }: { d: LineupData; ranked: boolean; phase?: string; leftMs: () => number | null; intro: Omit<IntroOpts, 'leaving'>; wait?: ReactNode }) {
  const seen = useRef<number | null>(null);
  const left = phase === 'countdown' ? leftMs() : null;
  /* (a countdown started again under the page, a public room's restart: a new countdown, counted from now) */
  if (left != null && (seen.current == null || left > seen.current + 1000)) seen.current = left;
  const len = muLen(seen.current ?? 0);
  const keep = muKeep();
  const show = left != null && (keep || muVisible(left, len, seen.current ?? 0));
  const kind = show ? introKind({ ranked, mode: d.mode, phase }) : null;
  const still = intro.still || reducedMotion();
  const prev = useRef(kind), leaveUntil = useRef(0), leftKind = useRef<typeof kind>(null);
  if (prev.current && kind !== prev.current && !still) {
    leaveUntil.current = performance.now() + LEAVE_MS;
    leftKind.current = prev.current;
  }
  prev.current = kind;
  const out = !kind && performance.now() < leaveUntil.current;
  const [, bump] = useState(0);
  /* a render when its time is up, and after the fade (kept up for a test: a look every 250 ms, for the switch going off) */
  const wake = show && left != null ? (keep ? 250 : Math.max(0, left - muHideAt(len, seen.current ?? 0)) + 30) : out ? LEAVE_MS + 20 : -1;
  useEffect(() => {
    if (wake < 0) return;
    const id = setTimeout(() => bump((x) => x + 1), wake);
    return () => clearTimeout(id);
  });
  useEffect(() => setMuGone(!show), [show]);
  useEffect(() => () => setMuGone(false), []);
  if (kind === 'lineup') return <Lineup d={d} wait={wait} still={intro.still} />;
  if (kind === 'intro') return <Lineup d={d} intro={{ ...intro, leaving: false }} />;
  if (out) return leftKind.current === 'intro' ? <Lineup d={d} intro={{ ...intro, leaving: true }} /> : <Lineup d={d} leaving still={intro.still} />;
  return null;
}
/* the fade when its time is up (eggLineup.css mu-out) */
const LEAVE_MS = 180;
