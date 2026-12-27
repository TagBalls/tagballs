import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { REGION_LABEL, setSettings, useSettings } from '../lib/settings';
import { usePulse, usePulseNeed } from '../lib/pulse';
import type { WaitView } from '../../shared/waiting';
import { countLine, liveGames, onlyYou, playCounts, waitClock, type LineCount, type PlayRoom } from '../lib/playCounts';
import { keptPings, measurePings } from '../lib/regionPing';
import { joinerPatch, joinerSet, tickRegion } from '../lib/regionSet';
import { useMe } from '../lib/me';
import { playOrAsk } from './firstPlay';
import { playLine } from '../lib/playLine';
import { joinReady, leaveLine, playBotsNow, useWaitLine } from '../lib/waitLine';
import { JOINER2_ON } from '../../shared/joinerLive';
import { ALONE_LINE, joinerCardOf } from '../lib/joinerCard';
import { joinRankedGo, leaveRanked, useRanked } from '../lib/rankedLine';
import { rkBlock, rkIn } from '../lib/rankedRules';
import { rankedOn } from '../lib/rankedOn';
import { fmtCount } from '../../shared/compactCount';
import { prefetchRoute } from '../lib/lazyPage';
import { navigate } from '../lib/router';
import { JOINER_PATH, joinerHref, joinerPageOn } from '../../shared/joinerPageLive';
import { IconChevronDown, IconEye, IconPlay, IconShield } from './icons';
import { Link } from './bits';
import { lazyPart } from './lazyPart';
import './playCards.css';

/* (the Ranked card's Options: the game choice and Match sizes, ui/rankedPanel.tsx, loaded on first open) */
const RankedOptions = lazyPart(() => import('./rankedPanel').then((m) => m.RankedOptions), <i className="pc-wait" aria-hidden />);

const REGIONS = Object.keys(REGION_LABEL);
const plural = (n: number, w: string) => `${Math.max(1, n)} ${w}${Math.max(1, n) === 1 ? '' : 's'}`;

export function PlayCards({ rooms }: { rooms: readonly PlayRoom[] | null }) {
  /* (the line's numbers on the page's own poll: the rooms list is already asked for every 5 s, lists=wait rides with it) */
  usePulseNeed({ lists: ['wait'], every: 5000 });
  const wait = usePulse<WaitView>('wait');
  const c = playCounts(rooms, wait, REGIONS);
  const ranked = rankedOn();
  /* (one tick a second while you wait in a line, for the time waited) */
  const w = useWaitLine();
  const rk = useRanked();
  const casualIn = w.want && !!w.view?.you;
  /* (the Casual joiner: in the pool, or a game found and counting down) */
  const found = JOINER2_ON && w.ready?.look ? w.ready : null;
  const rankedIn = rkIn(rk);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!casualIn && !rankedIn && !found) return;
    const iv = setInterval(() => setNow(Date.now()), found ? 250 : 1000);
    return () => clearInterval(iv);
  }, [casualIn, rankedIn, !!found]);
  const live = liveGames(rooms);
  return (
    <section className="pc" data-testid="games-play" aria-label="Play">
      <div className={`pc-two${ranked ? '' : ' one'}`}>
        {JOINER2_ON ? <JoinerCard count={c.casual} by={c.by} alone={onlyYou(c, 1)} now={now} /> : <CasualCard count={c.casual} by={c.by} inLine={casualIn} since={w.view?.you?.since ?? now} now={now} />}
        {ranked && <RankedCard count={c.ranked} by={c.by} now={now} />}
      </div>
      <Link to="/watch" className="panel pc-watch" data-testid="games-watch">
        <span className="pc-ico sm" aria-hidden><IconEye size={18} /></span>
        <span className="pc-text">
          <b className="pc-name">Watch</b>
          <span className="pc-line">Watch live games</span>
        </span>
        <span className="pc-count" data-testid="games-watch-count">{live === null ? <i className="pc-wait" aria-hidden /> : live ? `${fmtCount(live)} live ${live === 1 ? 'game' : 'games'}` : 'No live games right now'}</span>
      </Link>
    </section>
  );
}

/* one card's frame: the press (a button, or a link for a guest's Ranked), the live line, the Regions expander and, on
   Ranked, Options (which games, Match sizes: the press joins with what is saved there) */
function Card({ kind, icon, name, line, act, count, by, cls = '', options, press, note, extra }: { kind: 'casual' | 'ranked'; icon: ReactNode; name: string; line: ReactNode; act: { go: () => void; word: string } | { to: string; word: string }; count: LineCount; by: ReturnType<typeof playCounts>['by']; cls?: string; options?: ReactNode; press?: RefObject<HTMLButtonElement>; note?: string | null; extra?: ReactNode }) {
  const [open, setOpen] = useState<'regions' | 'options' | null>(null);
  const flip = (k: 'regions' | 'options') => setOpen((o) => (o === k ? null : k));
  /* (the Casual joiner, alone in the pool: what happens next instead of the counts) */
  const text = note ?? countLine(count);
  const inner = (
    <>
      <span className="pc-ico" aria-hidden>{icon}</span>
      <span className="pc-text">
        <b className="pc-name">{name}</b>
        <span className="pc-line" data-testid={`games-${kind}-line`}>{line}</span>
      </span>
      <span className="pc-go">{act.word}</span>
    </>
  );
  /* (the joiner page first, with it on: shared/joinerPageLive.ts) */
  const warm = () => {
    if (joinerPageOn()) prefetchRoute(JOINER_PATH);
    prefetchRoute('/play');
  };
  return (
    <div className={`panel pc-card pc-${kind}${cls ? ` ${cls}` : ''}`} data-testid={`games-${kind}`}>
      {'to' in act ? (
        <Link to={act.to} className="pc-main" data-testid={`games-${kind}-go`}>{inner}</Link>
      ) : (
        <button type="button" ref={press} className="pc-main" data-testid={kind === 'casual' ? 'games-play-now' : 'games-ranked-go'} onPointerEnter={warm} onFocus={warm} onClick={act.go}>{inner}</button>
      )}
      <div className="pc-foot">
        <span className="pc-count" data-testid={`games-${kind}-count`}>{text ?? <i className="pc-wait" aria-hidden />}</span>
        <span className="pc-mores">
          {extra}
          {options && (
            <button type="button" className="pc-more" aria-expanded={open === 'options'} data-testid={`games-${kind}-options`} onClick={() => flip('options')}>
              Options
              <IconChevronDown size={14} />
            </button>
          )}
          <button type="button" className="pc-more" aria-expanded={open === 'regions'} data-testid={`games-${kind}-regions`} onClick={() => flip('regions')}>
            Regions
            <IconChevronDown size={14} />
          </button>
        </span>
      </div>
      {open === 'regions' && <Regions kind={kind} by={by} />}
      {open === 'options' && options && <div className="pc-opts">{options}</div>}
    </div>
  );
}

/* each region's numbers for this card, and the ticks of Joiner settings (Automatic: every region, yours first) */
function Regions({ kind, by }: { kind: 'casual' | 'ranked'; by: ReturnType<typeof playCounts>['by'] }) {
  const s = useSettings();
  const set = joinerSet(s);
  const auto = !set.length && !s.regionHome;
  const [pings, setPings] = useState(keptPings);
  useEffect(() => void measurePings().then((m) => m && setPings(m)), []);
  const n = (v: number | null) => (v === null ? '' : fmtCount(v));
  return (
    <div className="pc-regions" data-testid={`games-${kind}-region-list`}>
      <div className="pc-row pc-head" aria-hidden>
        <span />
        <span>Region</span>
        <span>Playing</span>
        <span>In line</span>
        <span>Ping</span>
      </div>
      <label className="pc-row">
        <input type="checkbox" checked={auto} onChange={() => setSettings(joinerPatch([]))} />
        <span>Automatic</span>
      </label>
      {REGIONS.map((r) => (
        <label key={r} className="pc-row" data-testid={`games-${kind}-region-${r}`}>
          <input type="checkbox" checked={set.includes(r)} data-region={r} onChange={() => setSettings(joinerPatch(tickRegion(set, r)))} />
          <span>{REGION_LABEL[r]}</span>
          <span>{n(by[r]?.[kind].playing ?? null)}</span>
          <span>{n(by[r]?.[kind].inLine ?? null)}</span>
          <span>{pings?.[r] !== undefined ? `${pings[r]} ms` : ''}</span>
        </label>
      ))}
    </div>
  );
}

function CasualCard({ count, by, inLine, since, now }: { count: LineCount; by: ReturnType<typeof playCounts>['by']; inLine: boolean; since: number; now: number }) {
  const me = useMe();
  /* (the page's first press: Casual takes the focus when the page opens with nothing focused or from the top bar's Play,
     so Play again after a game left is one Enter or Space, or one click) */
  const press = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const a = document.activeElement;
    if (!a || a === document.body || a.closest('header.nav')) press.current?.focus({ preventScroll: true });
  }, []);
  return (
    <Card
      kind="casual"
      icon={<IconPlay size={26} />}
      name="Casual"
      line={inLine ? `In line · ${waitClock(now - since)}` : 'Jump into a game'}
      /* (in line too, Play plays: a game in your regions now, as Play now did. The line is often one you did not start
         by hand: a game left keeps the joiner looking, and a new region restarts it, so a press that left it read as
         a dead Play. Stop looking stays on the looking circle, ui/lookDock.tsx) */
      act={{ go: () => playOrAsk(() => playLine('ctf'), me), word: 'Play' }}
      count={count}
      by={by}
      cls={inLine ? 'in' : ''}
      press={press}
    />
  );
}

/* The Casual joiner's card (JOINER2_LIVE): Play puts you in the pool and you stay on this page (lib/playLine.ts
   startCasual, no corner panel here); in the pool the card says how long you have waited and the latest start under the
   rules (World's you.by), and its press leaves; a game found counts down here ("Game found · 5", Go now, Leave) and the
   line takes you there at zero (lib/waitLine.ts). Its focus on arrival is the Casual card's. */
function JoinerCard({ count, by, alone, now }: { count: LineCount; by: ReturnType<typeof playCounts>['by']; alone: boolean; now: number }) {
  const me = useMe();
  const w = useWaitLine();
  const press = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const a = document.activeElement;
    if (!a || a === document.body || a.closest('header.nav')) press.current?.focus({ preventScroll: true });
  }, []);
  /* (what it says and does: lib/joinerCard.ts; a failed join shows its error here and Play tries again) */
  const k = joinerCardOf(w, now);
  const stop = () => void leaveLine({ stop: true });
  /* (Play with the joiner page on: that page at once, which joins the pool; shared/joinerPageLive.ts) */
  const play = () => playOrAsk(() => (joinerPageOn() ? navigate(joinerHref('casual')) : playLine('ctf')), me);
  const act = k.act === 'go' ? { go: joinReady, word: 'Go now' } : k.act === 'leave' ? { go: stop, word: 'Leave' } : { go: play, word: 'Play' };
  return (
    <Card
      kind="casual"
      icon={<IconPlay size={26} />}
      name="Casual"
      line={<span data-testid="games-casual-state" data-state={k.state} role={k.state === 'error' ? 'alert' : undefined}>{k.line}</span>}
      act={act}
      count={count}
      by={by}
      cls={k.state === 'found' || k.state === 'line' ? 'in' : ''}
      press={press}
      note={k.state === 'line' && alone ? ALONE_LINE : null}
      extra={k.state === 'found' ? <button type="button" className="pc-more" data-testid="games-casual-leave" onClick={stop}>Leave</button> : k.bots ? <button type="button" className="pc-more" data-testid="games-casual-bots" onClick={() => void playBotsNow()}>Play with bots</button> : null}
    />
  );
}

function RankedCard({ count, by, now }: { count: LineCount; by: ReturnType<typeof playCounts>['by']; now: number }) {
  const me = useMe();
  const s = useRanked();
  const inLine = rkIn(s);
  const block = inLine ? null : rkBlock(me, s.need, now);
  const at = s.rk?.s === 'line' ? s.rk.at : null;
  const line = inLine ? (at ? `In line · ${waitClock(now - at)}` : 'In line') : block?.k === 'guest' ? 'Needs an account' : block ? (block.k === 'age' ? `Opens in ${plural(block.of - block.n, 'day')}` : `Opens after ${plural(block.of - block.n, 'more game')}`) : s.err || 'Play for rating';
  const act = inLine
    ? { go: () => void leaveRanked(), word: 'Leave' }
    : block?.k === 'guest'
      ? { to: '/account', word: 'Sign in' }
      : block
        ? { to: '/ranked', word: 'How it works' }
        /* (straight into the line, as the ranked page's button: never the first game's tutorial offer, which would
           stand in front of the join for an account with no XP yet) */
        /* (the joiner page on: that page at once, which joins the line; shared/joinerPageLive.ts) */
        : { go: () => (joinerPageOn() ? navigate(joinerHref('ranked')) : void joinRankedGo()), word: 'Play' };
  return <Card kind="ranked" icon={<IconShield size={26} />} name="Ranked" line={line} act={act} count={count} by={by} cls={inLine ? 'in' : ''} options={block ? undefined : <RankedOptions />} />;
}
