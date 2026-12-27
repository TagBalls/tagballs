import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { t } from '../../i18n/t/game';
import { useLocation, navigate } from '../lib/router';
import { getSettings } from '../lib/settings';
import { declineRanked, rankedGoNow, rankedMe, rankedPulling, readyRanked, useRanked, type RankedMe } from '../lib/rankedLine';
import { breakNow } from '../lib/gameBreak';
import { notifyAway } from '../lib/gameRemind';
import { quietTab } from '../lib/waitLine';
import { FLAG_KIND_NAME } from '../../shared/captureLive';
import { NOTE_MS, clock, keyLabel, readyKey, rkView, type RkView } from '../lib/rankedRules';
import { RANKED, RANKED_LOBBY_LIVE } from '../../shared/ranked';
import { RankedLinePanel } from './rankedLinePanel';
import { panelShown } from '../lib/rankedPanelRules';
import { builtinInfo } from '../lib/builtinIndex';
import './rankedDock.css';
import { RankedRest } from './rankedRest';
import { placementRec, recText, seasonRec } from '../lib/rankedRecord';
import { RW } from '../lib/rankedWords';
import { hangBack } from '../lib/hangBack';
import { goHangBack } from '../lib/hangJoin';

const mapName = (id: string) => builtinInfo(id)?.name ?? id;
/* the pre-game lobby (ui/rankedLobby.tsx), its own chunk: fetched while in line, so it is here when a match pops */
const lobbyChunk = () => import('./rankedLobby');
const RankedLobbyCard = lazy(lobbyChunk);
const noFocus = (e: React.PointerEvent) => e.preventDefault();

export function RankedDock() {
  const s = useRanked();
  const path = useLocation();
  const v = rkView(s, Date.now());
  const key = useReadyKey();
  /* a ready check or a seat offer: where it shows (useCardSpot), and nothing of it while it waits out an end replay */
  const offer = v.k === 'check' || v.k === 'sub' ? v : null;
  const spot = useCardSpot(offer, path);
  const shown = offer && !spot.hold ? offer : null;
  useCardSignals(shown);
  const result = useResult(s.played, v);
  /* (inside the ranked room itself the room's own screen says it all) */
  const inRoom = v.k === 'play' && path === `/g/${v.room}`;
  useEffect(() => {
    if (v.k === 'line') void lobbyChunk().catch(() => {});
  }, [v.k]);
  const card = shown && (shown.k === 'check' ? (shown.carry ? <Carry v={shown} /> : shown.lobby ? <Lobby v={shown as LobbyV} keyCode={key} /> : <Card v={shown} keyCode={key} />) : <Sub v={shown} keyCode={key} />);
  return (
    <>
    {card && spot.at !== 'end' && (
      <div className="rk-found" data-at={spot.at} data-testid="rk-found" style={spot.bottom ? ({ '--rk-found-b': `${spot.bottom}px` } as React.CSSProperties) : undefined}>{card}</div>
    )}
    <div className="rk-dock" data-testid="rk-dock">
      {result && <Result r={result.r} onClose={result.close} />}
      {card && spot.at === 'end' && card}
      {/* (the line itself and a lockout are in the joiner's circle and its panel, ui/lookDock.tsx; here only World's
          one-off notes and the start of a lockout, each for NOTE_MS) */}
      {v.k === 'line' && NOTES[v.note] && <div className="rk-chip rk-notechip" data-testid="rk-note">{NOTES[v.note]()}</div>}
      {v.k === 'out' && v.lock > 0 && <LockNote v={v} />}
      {v.k === 'play' && !inRoom && (rankedPulling() ? <PullChip /> : (
        <div className="rk-chip" data-testid="rk-chip-play">
          <span className="rk-dot" /><b>{t('game.rankedDock.playing')}</b>
          <button type="button" className="btn sm" onPointerDown={noFocus} onClick={() => navigate(`/g/${encodeURIComponent(v.room)}`)}>{t('game.rankedDock.goBack')}</button>
        </div>
      ))}
      {/* (the ranked pull: in the ranked room, who is still on their way from a Casual game) */}
      {v.k === 'play' && inRoom && v.wait?.map((w, i) => (
        <div key={i} className="rk-chip rk-notechip" data-testid="rk-chip-wait">{w.ot ? t('game.rankedLobby.overtime', { name: w.name }) : t('game.rankedDock.waitingFor', { name: w.name, time: clock(w.s) })}</div>
      ))}
      {/* (the short break after a ranked game: its own chip, ui/rankedRest.tsx) */}
      {v.k === 'line' && v.rest > 0 && <RankedRest />}
      {/* (the line's panel, RANKED_PANEL_LIVE: bottom-most, a Ready card takes over while one is up) */}
      {panelShown(false, v.k, !!card) && v.k === 'line' && <RankedLinePanel v={v} rk={s.rk} path={path} />}
    </div>
    </>
  );
}

/* The ranked pull (shared/rankedBreak.ts): the ranked room is made and this page moves from its Casual game at the next
   break; Go now goes at once (a bot takes the ball in place, as at the latest move) */
function PullChip() {
  const b = breakNow();
  return (
    <div className="rk-chip" data-testid="rk-chip-pull">
      <span className="rk-dot" /><b>{t('game.rankedDock.pullReady')}</b>
      {b && b.mo !== 'ot' && <span>{b.mo === 'carry' ? t('game.rankedLobby.moveAfterFlag') : t('game.rankedLobby.moveAtBreak')}</span>}
      <button type="button" className="btn sm" onPointerDown={noFocus} onClick={rankedGoNow} data-testid="rk-pull-go">{t('game.rankedDock.goNow')}</button>
    </div>
  );
}

const HOLD_MAX_MS = 15_000;
type Spot = { at: 'page' | 'game' | 'end'; hold: boolean; bottom: number };
function spotNow(mayHold: boolean): Spot {
  const stack = document.querySelector<HTMLElement>('.play:not(.rv) > .hud-top');
  const end = !!document.querySelector('.end-screen');
  const hold = mayHold && !document.hidden && !!document.querySelector('[data-testid=replay-skip]');
  if (!stack || end) return { at: end ? 'end' : 'page', hold, bottom: 0 };
  const r = stack.getBoundingClientRect();
  const low = !!stack.parentElement?.classList.contains('score-low') && r.height > 0 && r.top > innerHeight / 2;
  return { at: 'game', hold, bottom: low ? Math.round(innerHeight - r.top + 12) : 0 };
}
function useCardSpot(offer: Extract<RkView, { k: 'check' | 'sub' }> | null, path: string): Spot {
  const id = offer?.id ?? '';
  /* (a lobby never waits out an end replay: its time is short and the vote is part of it) */
  const check = offer?.k === 'check' && !offer.lobby;
  const [spot, setSpot] = useState<Spot & { id: string; at0: number }>({ id: '', at0: 0, at: 'page', hold: false, bottom: 0 });
  /* (a new card: its spot worked out before its first frame, so it never shows once in the wrong place) */
  const cur = id && spot.id !== id ? { id, at0: Date.now(), ...spotNow(check) } : spot;
  useEffect(() => {
    if (!id) return;
    const at0 = cur.at0;
    const look = () => {
      const n = spotNow(check && Date.now() - at0 < HOLD_MAX_MS);
      setSpot((was) => (was.id === id && was.at === n.at && was.hold === n.hold && was.bottom === n.bottom ? was : { id, at0, ...n }));
    };
    look();
    const iv = setInterval(look, 300);
    return () => clearInterval(iv);
  }, [id, check, path]);
  return cur;
}

/* (the summary's hook and words live in ui/rankedSummary.ts, light, for the joiner's circle too) */
export { countText, moreText, statusLine, summaryText, useRankedSummary, youText } from './rankedSummary';
export type { RkSummaryView } from '../lib/rankedRules';
import { rankedGameName } from './rankedSummary';

const NOTES: Record<string, () => string> = {
  back: () => t('game.rankedDock.noteBack'),
  restart: () => t('game.rankedDock.noteRestart'),
  busy: () => t('game.rankedDock.noteBusy'),
  done: () => t('game.rankedDock.noteDone', { n: RANKED.backToBack }),
  left: () => t('game.rankedDock.noteLeft'),
  nojoin: () => t('game.rankedDock.noteNojoin'),
};

/* a lockout's start, once: "Out of ranked for 4:32" and why, for NOTE_MS (the circle's panel keeps it after) */
function LockNote({ v }: { v: Extract<RkView, { k: 'out' }> }) {
  const [first] = useState(() => Date.now());
  const [, tick] = useState(0);
  const shown = Date.now() - first < NOTE_MS;
  useEffect(() => {
    if (!shown) return;
    const iv = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(iv);
  }, [shown]);
  if (!shown) return null;
  const left = Math.max(0, Math.ceil((v.lock - Date.now()) / 1000));
  return (
    <div className="rk-chip rk-notechip out" data-testid="rk-chip-lock">
      <b>{t('game.rankedDock.outLock', { time: clock(left) })}</b>
      {v.why && <span className="rk-note">{v.why === 'dodge' ? (RANKED_LOBBY_LIVE ? t('game.rankedDock.whyNojoin') : t('game.rankedDock.whyDodge')) : t('game.rankedDock.whyLeft')}</span>}
    </div>
  );
}

function Bar({ left, of = RANKED.readyMs }: { left: number; of?: number }) {
  return <div className="rk-bar" style={{ transform: `scaleX(${Math.min(1, left / (of / 1000))})` }} />;
}

/* the match as it will play: the true size with its bot seats ("3 v 3" for a 2 v 2 with a bot a side), then the flag
   map's kind and who fills the seats ("Neutral flag · 1 bot a side"); World's words, none it did not say */
const checkWhat = (v: Extract<RkView, { k: 'check' }>) =>
  `${v.kind && rankedGameName(v.kind) !== mapName(v.map) ? `${rankedGameName(v.kind)} · ` : ''}${t('game.rankedDock.what', { map: mapName(v.map), n: v.side + v.bots })}`;
const checkFill = (v: Extract<RkView, { k: 'check' }>) =>
  [v.flag ? FLAG_KIND_NAME[v.flag] : '', v.bots > 0 ? t('game.rankedDock.botsSide', { n: v.bots }) : ''].filter(Boolean).join(' · ');

function Left({ left }: { left: number }) {
  return <span className="rk-left" data-testid="rk-card-left" aria-label={t('game.rankedDock.leftLabel', { n: left })}>{left}<small>s</small></span>;
}

function Card({ v, keyCode }: { v: Extract<RkView, { k: 'check' }>; keyCode: string }) {
  const k = keyLabel(keyCode);
  useKey(keyCode, !v.me, () => void readyRanked(v.id));
  const fill = checkFill(v);
  return (
    <div className="rk-card rk-offer" role="alertdialog" aria-live="assertive" data-testid="rk-card">
      <div className="rk-head">
        <div className="rk-text">
          <b>{v.game > 1 ? t('game.rankedDock.nextGame', { n: v.game, of: RANKED.backToBack }) : t('game.rankedDock.found')}</b>
          <span className="rk-what" data-testid="rk-card-what">{checkWhat(v)}</span>
          {fill && <span data-testid="rk-card-fill">{fill}</span>}
        </div>
        <Left left={v.left} />
      </div>
      <div className="rk-foot">
        <span className="rk-count" data-testid="rk-card-ready">{t('game.rankedDock.readyCount', { n: v.ready, of: v.of })}</span>
        {v.waited !== null && <span className="rk-count" data-testid="rk-card-waited">{t('game.rankedDock.waited', { time: clock(v.waited) })}</span>}
      </div>
      {v.me ? (
        <span className="rk-wait-note" data-testid="rk-card-waiting">{t('game.rankedDock.waitingOthers')}</span>
      ) : (
        <div className="rk-acts">
          <button type="button" className="btn primary" onPointerDown={noFocus} onClick={() => void readyRanked(v.id)} data-testid="rk-ready">{t('game.rankedDock.readyKey', { key: k })}</button>
          <button type="button" className="btn ghost" onPointerDown={noFocus} onClick={() => void declineRanked(v.id)} data-testid="rk-decline">{t('game.rankedDock.notNow')}</button>
        </div>
      )}
      <Bar left={v.left} />
    </div>
  );
}

/* Accept carried over (RANKED_CARRY_LIVE): a Ready pressed in the match before counts for this one. "Match found",
   going in once World's cancel window ends (RANKED_CARRY.cancelMs); Cancel backs out with no lock (out of the line).
   After the window the usual card or lobby shows, already ready */
function Carry({ v }: { v: Extract<RkView, { k: 'check' }> }) {
  return (
    <div className="rk-card rk-offer rk-carry" role="alertdialog" aria-live="assertive" data-testid="rk-carry">
      <div className="rk-head">
        <div className="rk-text">
          <b>{t('game.rankedLine.carryTitle')}</b>
          <span data-testid="rk-carry-text">{t('game.rankedLine.carryText')}</span>
        </div>
        <Left left={v.carry ?? 0} />
      </div>
      <div className="rk-acts">
        <button type="button" className="btn ghost" onPointerDown={noFocus} onClick={() => void declineRanked(v.id)} data-testid="rk-carry-cancel">{t('game.rankedLine.cancel')}</button>
      </div>
    </div>
  );
}

/* the pre-game lobby in the ready card's place: the same key, sound and title; its own card (ui/rankedLobby.tsx) */
type LobbyV = Extract<RkView, { k: 'check' }> & { lobby: NonNullable<Extract<RkView, { k: 'check' }>['lobby']> };
function Lobby({ v, keyCode }: { v: LobbyV; keyCode: string }) {
  useKey(keyCode, !v.me, () => void readyRanked(v.id));
  const title = v.game > 1 ? t('game.rankedDock.nextGame', { n: v.game, of: RANKED.backToBack }) : t('game.rankedDock.found');
  const what = `${rankedGameName(v.kind ?? 'capture')} · ${t('game.rankedDock.size', { n: v.side + v.bots })}`;
  return <Suspense fallback={null}><RankedLobbyCard v={v} keyCode={keyCode} title={title} what={what} /></Suspense>;
}

function Sub({ v, keyCode }: { v: Extract<RkView, { k: 'sub' }>; keyCode: string }) {
  const k = keyLabel(keyCode);
  useKey(keyCode, !v.answered, () => void readyRanked(v.id));
  return (
    <div className="rk-card rk-offer" role="alertdialog" aria-live="assertive" data-testid="rk-sub">
      <div className="rk-head">
        <div className="rk-text">
          <b>{t('game.rankedDock.subTitle')}</b>
          <span>{v.bot ? t('game.rankedDock.botText') : t('game.rankedDock.subText')}</span>
        </div>
        <Left left={v.left} />
      </div>
      <div className="rk-acts">
        <button type="button" className="btn primary" disabled={v.answered} onPointerDown={noFocus} onClick={() => void readyRanked(v.id)} data-testid="rk-sub-take">{t('game.rankedDock.take', { key: k })}</button>
        <button type="button" className="btn ghost" onPointerDown={noFocus} onClick={() => void declineRanked(v.id)} data-testid="rk-sub-no">{t('game.rankedDock.noThanks')}</button>
      </div>
      <Bar left={v.left} of={RANKED.offerMs} />
    </div>
  );
}

function Result({ r, onClose }: { r: RankedMe; onClose: () => void }) {
  const last = r.last!;
  /* (the match was found while in a Hangouts place: back to a copy of it, still in the line; R8, lib/hangBack.ts) */
  const [back] = useState(hangBack);
  const [going, setGoing] = useState(false);
  /* (the game just played: its own game's rating and counts, World's read after the match was recorded; Capture's
     without a kind) */
  const gv = (last.kind && r.views?.[last.kind]) || r.view;
  const sh = gv.shown;
  const d = Math.round(last.delta);
  const place = placementRec(gv);
  const rec = place ? (place.n > 0 ? recText(place) : '') : t('game.rankedDock.recSeason', { rec: recText(seasonRec(gv)) });
  /* why it moved that much, in World's numbers: your side's expected chance, and a held change's reason */
  const held = last.capped !== undefined ? (typeof last.capped === 'number' ? RW.capped(last.capped) : RW.cappedNet) : last.covered ? RW.covered : '';
  const why = [last.exp !== undefined ? RW.why(last.exp) : '', held].filter(Boolean).join(' ');
  return (
    <div className="rk-card result" data-testid="rk-result">
      <div className="rk-text">
        <b>{t('game.rankedDock.result')}{last.size ? <span data-testid="rk-result-size"> {t('game.rankedDock.size', { n: last.size })}</span> : null} · {last.result > 0 ? t('game.rankedDock.win') : last.result < 0 ? t('game.rankedDock.loss') : t('game.rankedDock.tie')}</b>
        {last.bots ? <small className="rk-recline" data-testid="rk-result-bots">{t('game.rankedDock.botsSide', { n: last.bots })}</small> : null}
        {'placement' in sh ? (
          <span data-testid="rk-result-placement">{t('game.rankedDock.placement', { n: sh.placement.played, of: sh.placement.of })}{rec && <> · <span className="rk-recline" data-testid="rk-result-rec">{rec}</span></>}</span>
        ) : (
          <span data-testid="rk-result-move">
            <span className="rk-recline">{t('game.rankedDock.ratingMove', { before: sh.rating - d, after: sh.rating })}{' '}
            <b className={d >= 0 ? 'rk-up' : 'rk-down'} data-testid="rk-result-delta">{d >= 0 ? `+${d}` : `${d}`}</b></span>
            {rec && <> · <span className="rk-recline" data-testid="rk-result-rec">{rec}</span></>}
          </span>
        )}
        {why && <span className="rk-why" data-testid="rk-result-why">{why}</span>}
      </div>
      {last.game ? <button type="button" className="btn ghost sm" onPointerDown={noFocus} onClick={() => { navigate(`/m/${last.game}`); onClose(); }} data-testid="rk-result-match">{RW.match}</button> : null}
      {back && <button type="button" className="btn ghost sm" onPointerDown={noFocus} disabled={going} onClick={() => { setGoing(true); void goHangBack(back).then((why) => (why ? setGoing(false) : onClose())); }} data-testid="rk-result-back">{`Back to ${back.name}`}</button>}
      <button type="button" className="btn ghost sm" onPointerDown={noFocus} onClick={onClose} data-testid="rk-result-close">{t('game.rankedDock.close')}</button>
    </div>
  );
}

/* the Ready key: the first of R, N, U, L, F2 none of the player's own keys use; pressed anywhere, the game keeps it too
   (never preventDefault, never in a text field) */
function useReadyKey() {
  const [k] = useState(() => readyKey(Object.values(getSettings().keys ?? {}).flat()));
  return k;
}
function useKey(code: string, on: boolean, f: () => void) {
  const fn = useRef(f);
  fn.current = f;
  useEffect(() => {
    if (!on) return;
    const down = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (e.code !== code || e.repeat || e.ctrlKey || e.metaKey || e.altKey || el?.closest?.('input, textarea, [contenteditable=true]')) return;
      fn.current();
    };
    addEventListener('keydown', down);
    return () => removeEventListener('keydown', down);
  }, [code, on]);
}

/* a new check or offer, once it shows: the game-found sound (the site's sound and mute rule it), the tab's title until
   it closes, and with the tab away the browser's notification (Notify me on and permission already given; never asked
   here: lib/gameRemind.ts notifyAway) */
const TITLE = () => t('game.rankedDock.tabTitle');
function useCardSignals(v: Extract<RkView, { k: 'check' | 'sub' }> | null) {
  const id = v?.id ?? '';
  const note = v ? (v.k === 'check' ? { title: v.game > 1 ? t('game.rankedDock.nextGame', { n: v.game, of: RANKED.backToBack }) : t('game.rankedDock.found'), body: v.lobby ? t('game.rankedDock.size', { n: v.side + v.bots }) : [checkWhat(v), checkFill(v)].filter(Boolean).join(' · ') } : { title: t('game.rankedDock.subTitle'), body: v.bot ? t('game.rankedDock.botText') : t('game.rankedDock.subText') }) : null;
  const noteRef = useRef(note);
  const isCheck = useRef(false);
  const was = useRef('');
  noteRef.current = note;
  isCheck.current = v?.k === 'check';
  useEffect(() => {
    if (!id) return;
    /* (desktop alerts, RANKED_NOTIFY_LIVE: a Ready card raises "Ranked match ready" when the tab is hidden or the window
       not focused; a seat offer keeps Notify me's rule) */
    if (noteRef.current) {
      notifyAway({ id: `rk-${id}`, ...noteRef.current });
    }
    /* (with several tabs: from the tab that polls or one in view, not every hidden one at once) */
    if (!quietTab()) void import('../game/sound').then(({ siteSound, sfx }) => {
      try {
        siteSound(() => sfx.gameFound());
      } catch {
        /* no audio */
      }
    });
    was.current = document.title;
    document.title = TITLE();
    return () => {
      if (document.title === TITLE()) document.title = was.current;
    };
  }, [id]);
  /* (a lobby: kept while it is up, so a page that sets its own title after the pop, a slow route in a background tab,
     never hides it; the page's newer title comes back when it closes) */
  const lobby = !!(v && v.k === 'check' && v.lobby);
  useEffect(() => {
    if (!id || !lobby || document.title === TITLE()) return;
    was.current = document.title;
    document.title = TITLE();
  });
}

/* after a ranked game (World's status moves on from play): one read of the result, shown until closed */
function useResult(played: string, v: RkView) {
  const [r, setR] = useState<RankedMe | null>(null);
  const [shownFor, setShownFor] = useState('');
  const playing = v.k === 'play';
  useEffect(() => {
    if (!played || playing || shownFor === played) return;
    setShownFor(played);
    rankedMe().then((x) => x.last && x.last.room === played && setR(x)).catch(() => {});
  }, [played, playing, shownFor]);
  return r ? { r, close: () => setR(null) } : null;
}
