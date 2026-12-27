import { useEffect, useRef, useState } from 'react';
import { navigate, useLocation } from '../lib/router';
import { api } from '../lib/api';
import { LOOK_SECS, clearLookErr, joinReady, leaveGameTo, leaveLine, startLook, useWaitLine, inCasual } from '../lib/waitLine';
import { LOOK_GAMES, LOOK_GAME_LABEL, funName, funRooms, gameOfMode, lineOfGame, lookGameOf, lookModeOf, whilePath, type LookGame, type PublicRoom } from '../lib/joiner';
import { REGION_LABEL, getSettings, setSettings, useSettings } from '../lib/settings';
import { usePulse } from '../lib/pulse';
import { lookButtonOf, lookButtonTip } from '../lib/lookButton';
import { lastLine, lastLineLabel, onPlayPage } from '../lib/playLine';
import { keptPings } from '../lib/regionPing';
import { JoinerSheet } from './joinerSheet';
import { JOINER2_ON } from '../../shared/joinerLive';
import { CasualTop } from './joinerPanel';
import { lookClock as jClock } from '../lib/lookAlive';
import { GameNotesToggle } from './gameNotes';
import { aliveOf, lookClock, lookWords, useElapsed } from '../lib/lookAlive';
import { IconUsers, IconX } from './icons';
import { WAIT_MIN } from '../../shared/waiting';
import { cornerOpened, onCornerOpened, onLookPanelAsked, takeEarlyLookAsk } from '../lib/cornerPanel';
import { useClickAway } from '../lib/clickAway';
import { t } from '../../i18n/t/game';
import { joinRanked, joinRankedGo, leaveRanked, rankedOn, useRanked } from '../lib/rankedLine';
import { clock, rkView } from '../lib/rankedRules';
import { moreText, rankedGameName, statusLine, summaryText, useRankedSummary, youText } from './rankedSummary';
import { RankedAddOne, RankedSizesPick } from './rankedSizes';
import { rankedChoice, rankedGamesOnPage, rankedOfLook } from '../lib/rankedGames';
import { RANKED_LOBBY_LIVE, type RankedFamily } from '../../shared/ranked';
import { Link } from './bits';
import './lookDock.css';

/* this wait only (the saved order stays): from spectating to a mini-game or to bots ("... instead"); bots skip the
   order's spectating and mini-game this time and join as usual (lib/waitPlan.ts skipOf), on the look's own game */
async function goInstead(p: 'mini' | 'bots', game: LookGame) {
  if (p === 'bots') return leaveGameTo(`/play?mode=${lineOfGame(game)}&lookskip=watch,mini`, true);
  const line = game === 'egg' ? 'egg' : 'any';
  const rooms = await api<{ rooms: PublicRoom[] }>('/rooms').then((r) => r.rooms ?? [], () => []);
  leaveGameTo(whilePath('mini', rooms, line, getSettings()) ?? '/play?mode=mini', true);
}

export function LookDock() {
  const path = useLocation();
  const w = useWaitLine();
  const s = useSettings();
  const [open, setOpen] = useState(false);
  /* a click from off: on its way (the look's first answer) */
  const [starting, setStarting] = useState(false);
  const [, tick] = useState(0);
  const r = w.ready?.look ? w.ready : null;
  const looking = w.want && w.look;
  /* the ranked line (lib/rankedLine.ts): in it, or out for a while (a lockout, or dropped), else nothing here */
  const rks = useRanked();
  const rv = rankedOn() ? rkView(rks, Date.now()) : null;
  const rkLine = rv?.k === 'line' ? rv : null;
  const rkOut = rv?.k === 'out' && (rv.lock > Date.now() || rv.why === 'gone') ? rv : null;
  const rkOn = !!(rkLine || rkOut);
  /* (its estimate rides the combined poll only while in line; the clock ticks each second then, nothing else) */
  /* (in line, or the panel open with ranked on: its row says how busy it is) */
  /* (Eggball or Duel on: the ranked row follows the game picked here, its line and its status; Capture's otherwise, as
     before: lib/rankedGames.ts) */
  const rkPick = rankedOfLook(lookGameOf(s));
  const rkGame: RankedFamily = rankedChoice() && rankedGamesOnPage().includes(rkPick) ? rkPick : 'capture';
  const rkSum = useRankedSummary(15_000, !!rkLine || (open && !!rv), rks.rk, rkGame);
  /* (Match sizes are Capture's: shown while Capture is the game here, or in line for it) */
  const rkCap = rkGame === 'capture' && (rks.rk?.s !== 'line' || !rks.rk.g || rks.rk.g.includes('capture'));
  const [, rkTick] = useState(0);
  useEffect(() => {
    if (!rkOn) return;
    const iv = setInterval(() => rkTick((n) => n + 1), 1000);
    return () => clearInterval(iv);
  }, [rkOn]);
  /* the countdown */
  useEffect(() => {
    if (!r?.at) return;
    const t = setInterval(() => tick((n) => n + 1), 250);
    return () => clearInterval(t);
  }, [r?.at]);
  /* new regions while looking: the look takes them */
  const regionsKey = `${(s.regions ?? []).join(',')}|${s.region ?? ''}|${s.regionHome ? 1 : 0}`;
  const [lastKey, setLastKey] = useState(regionsKey);
  useEffect(() => {
    if (regionsKey === lastKey) return;
    setLastKey(regionsKey);
    if (looking) void startLook(w.mode, { j2: inCasual() });
  }, [regionsKey]); // eslint-disable-line react-hooks/exhaustive-deps
  /* (a look that ends, by Stop or a game found, closes the panel; opened while off, it stays: "Change regions") */
  const wasLooking = useRef(looking);
  useEffect(() => {
    if (wasLooking.current && !looking) setOpen(false);
    wasLooking.current = looking;
  }, [looking]);
  /* the panel: closed after navigation (nothing sticky); one panel open at a time with the chat's (lib/cornerPanel.ts) */
  /* (asked open, lib/playLine.ts: at once, or on the page it's going to) */
  const openOn = useRef<string | null>(null);
  useEffect(() => {
    const o = openOn.current === path;
    setOpen(o);
    if (o) cornerOpened('look');
    openOn.current = null;
  }, [path]);
  useEffect(() => onCornerOpened('look', () => setOpen(false)), []);
  /* a click or tap outside, or Esc: the panel closes, as the chat's does (lib/clickAway.ts); the look goes on. The
     circle itself is inside: its click toggles. */
  const ballRef = useRef<HTMLButtonElement>(null);
  useClickAway(open, () => [ballRef.current, document.querySelector('[data-testid=look-sheet]'), ...document.querySelectorAll('[data-opens=look]')], () => setOpen(false));
  useEffect(() => {
    const off = onLookPanelAsked((at) => {
      openOn.current = at;
      if (at !== location.pathname) return;
      setOpen(true);
      cornerOpened('look');
    });
    /* (asked while this code was still loading: Home's Server chip on a fresh page) */
    if (takeEarlyLookAsk(location.pathname)) {
      setOpen(true);
      cornerOpened('look');
    }
    return off;
  }, []);
  const { spot, docked } = useCornerSpot(path, looking || !!r || rkOn);
  /* (where the game forms: the last region the look heard, kept for "Game found") */
  const lastWhere = useRef<string | undefined>(undefined);
  if (w.view?.you?.at) lastWhere.current = REGION_LABEL[w.view.you.at];
  /* its sign of life (lib/lookAlive.ts): live while truly looking, still and "Reconnecting…" while the poll fails,
     gone once a game is found; the time looking, from the line's own join time */
  const alive = aliveOf({ looking, found: !!r, lost: w.lost });
  const elapsed = useElapsed(w.view?.you?.since, alive !== 'off');
  const you = w.view?.you;
  const min = w.view?.min ?? WAIT_MIN;
  const n = you ? (you.with ?? Math.max(1, min - you.need)) : 1;
  const where = you?.at ? REGION_LABEL[you.at] : r ? lastWhere.current : undefined;
  /* the game: the look's own while looking or found, else the one the circle would look for */
  const game: LookGame = looking || r ? gameOfMode(r?.mode ?? w.mode) : lookGameOf(s);
  const gameName = LOOK_GAME_LABEL[game];
  const line = lookWords({ alive, elapsedMs: elapsed, n, min, where, game: gameName });
  /* For fun: open games to hop into (the rooms list, while the panel's open: the sheet keeps it fresh) */
  const rooms = usePulse<PublicRoom[]>('rooms');
  const fun = open && rooms ? funRooms(rooms, s) : [];
  /* the circle's spot, and what opens from it: upward, its right edge on the circle's (moved in to stay on screen) */
  /* (the corner dock places the circle by its CSS variables, lookDock.css; without it, its measured spot) */
  const ball = docked ? undefined : { right: spot.right, bottom: spot.bottom };
  const fitRight = (w: number) => Math.max(8, Math.min(spot.right, fixedEdge().W - w - 8));
  const above = { right: spot.right, bottom: docked ? docked.above : spot.bottom + BALL + 10 };
  const sheetAt = { ...above, right: fitRight(Math.min(380, innerWidth - 24)) };
  const cardAt = { ...above, right: fitRight(Math.min(440, innerWidth - 32)) };
  const toggle = () => {
    const o = !open;
    setOpen(o);
    if (o) cornerOpened('look');
  };
  const block = w.block ?? '';
  const btn = lookButtonOf({ looking, found: !!r, err: !!w.lookErr, starting, block, oneClick: !!s.lookOneClick });
  const casualTip = lookButtonTip(btn.state, { block, line, game: gameName, stopped: !!w.stopped, play: { line: lastLine(), label: lastLineLabel() } });
  /* in the ranked line, from World's summary: you counted ("just you in line", "you and 2 others in line"), the match
     forming or the wait, and what the next match needs ("1 more for a 1 v 1"); a count from before you joined (none
     yet) says just you and leaves the need out until the next answer */
  const rkWho = rkSum ? youText(rkSum) : null;
  const rkLead = rkSum && (rkSum.k === 'wait' || rkSum.k === 'need' || rkSum.k === 'form' || rkSum.k === 'fill') ? summaryText(rkSum) : null;
  const rkMore = rkSum?.inLine ? moreText(rkSum) : null;
  const rkEst = [rkLead, rkMore].filter(Boolean).join(' · ');
  /* the ranked line in words: "Ranked · you and 2 others in line · 1:24 · 1 v 1 forming · 1 more for a 2 v 2" (or
     alone, or out for a while) */
  const rkWords = rkLine
    ? [t('game.rankedDock.title'), rkWho ?? (rkLine.alone ? t('game.rankedDock.alone') : rkLine.n > 1 ? t('game.rankedDock.inLine', { n: rkLine.n }) : t('game.rankedDock.looking')), clock(rkLine.waited), ...(rkEst ? [rkEst] : [])].join(' · ')
    : rkOut
      ? rkOut.why === 'gone' ? t('game.rankedDock.gone') : t('game.rankedDock.outLock', { time: clock(Math.max(0, Math.ceil((rkOut.lock - Date.now()) / 1000))) })
      : '';
  /* (casual off with ranked on: the tip is ranked's; both: both) */
  const tip = rkWords ? (looking || r ? `${casualTip}\n${rkWords}` : rkWords) : casualTip;
  /* off: start looking for the game picked (your Joiner settings), staying where you are; the error: try again */
  const start = async (g: LookGame = lookGameOf(getSettings())) => {
    setStarting(true);
    try {
      /* (the Casual joiner on, JOINER2_LIVE: the circle starts Casual) */
      await startLook(lookModeOf(g), { j2: JOINER2_ON && lookModeOf(g) === 'any' });
    } finally {
      setStarting(false);
    }
  };
  /* one click to switch the game: remembered; while looking, the look moves to it (its time in line kept) */
  const pickGame = (g: LookGame) => {
    if (g !== lookGameOf(getSettings())) setSettings({ lookGame: g });
    if (looking && g !== game) void startLook(lookModeOf(g));
  };
  /* the X while looking (lib/lookButton.ts cancel): Stop looking's own path, the panel closed with it */
  const cancel = () => {
    setOpen(false);
    void leaveLine({ stop: true });
  };
  /* the X: casual looking first (both on: ranked stays); ranked only: leave the ranked line */
  const xCasual = !!btn.cancel;
  const x1 = () => (xCasual ? cancel() : rkLine ? (setOpen(false), void leaveRanked()) : undefined);
  const click = () => {
    /* (in the ranked line or out of it for a while, the circle opens the panel rather than starting a casual look) */
    if (btn.click === 'panel' || (rkOn && !r && (btn.click === 'start' || !btn.click))) toggle();
    else if (btn.click === 'start' || btn.click === 'retry') void start();
  };
  /* the panel open while not looking: Enter starts (a focused button or field keeps its own Enter), Esc closes (the
     sheet's own) */
  const idleOpen = open && !looking && !r && btn.state === 'off';
  useEffect(() => {
    if (!idleOpen) return;
    const down = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (e.key !== 'Enter' || e.repeat || el?.closest?.('button, a, input, select, textarea, [contenteditable=true]')) return;
      e.preventDefault();
      setOpen(false);
      void start(game);
    };
    addEventListener('keydown', down);
    return () => removeEventListener('keydown', down);
  }, [idleOpen, game]); // eslint-disable-line react-hooks/exhaustive-deps
  const left = r?.at ? Math.max(0, Math.ceil((r.at - Date.now()) / 1000)) : 0;
  /* spectating because of the look (/watch?wait=, lib/waitPlan.ts planWait) */
  const spectating = path === '/watch' && new URLSearchParams(location.search).has('wait');
  const button = (
      <button
        ref={ballRef}
        type="button"
        className={`ld-ball${open ? ' on' : ''}${r ? ' found' : ''}`}
        style={ball}
        data-testid="look-dock"
        data-state={btn.state}
        data-tip={tip}
        aria-label={tip}
        aria-expanded={looking || rkOn ? open : undefined}
        aria-disabled={btn.click || rkOn ? undefined : true}
        onMouseDown={(e) => e.preventDefault()}
        onClick={click}
        onKeyDown={(e) => {
          /* Esc on the circle stops looking; with the panel open, Esc closes the panel first (lib/clickAway.ts) */
          if (e.key === 'Escape' && (xCasual || rkLine) && !open && !e.defaultPrevented) { e.preventDefault(); x1(); }
        }}
      >
        <IconUsers size={19} />
        {alive !== 'off' && <span className={`ld-pulse${alive === 'live' ? ' on' : ''}`} data-testid="look-pulse" data-alive={alive} aria-hidden />}
        {(btn.state === 'looking' || btn.state === 'found' || btn.state === 'error') && <span className="count-badge ld-badge" data-testid="look-n">{r ? (r.at ? Math.max(1, left) : '!') : looking ? (JOINER2_ON ? jClock(elapsed) : `${n}/${min}`) : '!'}</span>}
        {/* the ranked line's badge: the time waited, or the lockout's time left */}
        {rkOn && <span className={`ld-rk${rkOut ? ' out' : ''}`} data-testid="look-rk" data-k={rkLine ? 'line' : 'out'}>{rkLine ? clock(rkLine.waited) : rkOut!.why === 'gone' ? '!' : clock(Math.max(0, Math.ceil((rkOut!.lock - Date.now()) / 1000)))}</span>}
      </button>
  );
  const xTip = xCasual ? t('game.lookDock.cancel') : t('game.rankedDock.leaveTip');
  const x = xCasual || rkLine ? (
      <button
        type="button"
        className="ld-cancel"
        style={ball ? { right: ball.right + BALL - 22, bottom: ball.bottom + BALL - 24 } : undefined}
        data-testid="look-cancel"
        data-for={xCasual ? 'casual' : 'ranked'}
        aria-label={xTip}
        title={xTip}
        onMouseDown={(e) => e.preventDefault()}
        onClick={x1}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); x1(); } }}
      >
        <span aria-hidden><IconX size={12} /></span>
      </button>
  ) : null;
  /* (the Casual joiner, JOINER2_LIVE: on the Play page its Casual and Ranked cards show the lines, ui/playCards.tsx) */
  if (JOINER2_ON && onPlayPage(path)) return null;
  return (
    <>
      {button}
      {x}
      {r && (
        <div className="ld-card found" style={cardAt} role="alertdialog" aria-label="Game found" data-testid="look-found">
          <div className="ld-text">
            {JOINER2_ON ? <b>Game found{r.at ? <> · <em data-testid="look-left">{Math.max(1, left)}</em></> : null}</b> : <b>Game found · {gameName}{r.at ? <> · joining in <em data-testid="look-left">{Math.max(1, left)}</em></> : null}</b>}
            <span>{r.n} players{where ? ` · ${where}` : ''}</span>
          </div>
          <div className="ld-acts">
            <button className="btn ghost sm" data-testid="look-stay" onClick={() => void leaveLine({ stop: true })}>Stay here</button>
            <button className="btn primary sm" data-testid="look-go" onClick={joinReady}>{r.at ? 'Go now' : 'Join'}</button>
          </div>
          {r.at > 0 && <i className="ld-bar" style={{ transform: `scaleX(${Math.min(1, Math.max(0, (r.at - Date.now()) / (LOOK_SECS * 1000)))})` }} />}
        </div>
      )}
      {!r && !looking && w.lookErr && (
        <div className="ld-card err" style={cardAt} role="alert" data-testid="look-error">
          <div className="ld-text">
            <b>Couldn’t look for {gameName}</b>
            <span>{w.lookErr}</span>
          </div>
          <div className="ld-acts">
            <button className="btn sm" data-testid="look-retry" onClick={() => void start()}>Try again</button>
            <button className="btn ghost sm ld-x" aria-label="Close" onClick={clearLookErr}><IconX size={14} /></button>
          </div>
        </div>
      )}
      {!r && open && (looking || rkOn || btn.state === 'off' || btn.state === 'na' || btn.state === 'starting') && (
        <JoinerSheet
          pings={keptPings()}
          at={{ ...sheetAt, maxHeight: innerHeight - above.bottom - 72 }}
          testid="look-sheet"
          onClose={() => setOpen(false)}
          j2={JOINER2_ON}
          top={
            <>
            {/* the two games to wait for: one click to switch (the Casual joiner: no pick, Capture only) */}
            {!JOINER2_ON && <div className="ld-games" role="radiogroup" aria-label="Wait for" data-testid="look-games">
              {LOOK_GAMES.map((g) => (
                <button key={g} type="button" role="radio" aria-checked={g === game} className={`ld-game${g === game ? ' on' : ''}`} data-testid={`look-game-${g}`} onClick={() => pickGame(g)}>{LOOK_GAME_LABEL[g]}</button>
              ))}
            </div>}
            {/* the ranked line's row, above the casual one: where it stands, its own stop, how it works */}
            {rv && !rkOn && (
              <section className="ld-top ld-rkrow" aria-label={t('game.rankedDock.title')} data-testid="look-rk-row">
                <div>
                  <b data-game={rkGame}><Link to="/ranked" className="ld-rk-page" data-testid="look-rk-page">{t('game.rankedDock.title')}</Link>{rkGame !== 'capture' && ` · ${rankedGameName(rkGame)}`}{rkSum && <span className="ld-time" data-testid="look-rk-est"> · {statusLine(rkSum)}</span>}</b>
                  {rks.err ? <span className="ld-rk-err" role="alert">{rks.err}</span> : null}
                  {rkGame === 'capture' && <RankedSizesPick />}
                  <Link to="/learn" className="ld-rk-how" data-testid="look-rk-how">{t('game.rankedPanel.how')}</Link>
                </div>
                <button className="btn sm" data-testid="look-rk-join" disabled={rks.busy} onClick={() => void joinRankedGo(rkGame !== 'capture' ? [rkGame] : undefined)}>{t('game.lookDock.rankedJoin')}</button>
              </section>
            )}
            {rkOn && (
              <section className={`ld-top ld-rkrow${rkOut ? ' out' : ''}`} aria-label={t('game.rankedDock.title')} data-testid="look-rk-row">
                <div>
                  {rkLine ? (<>
                    <b>
                      <span className="ld-pulse ld-pulse-in on" aria-hidden />
                      <Link to="/ranked" className="ld-rk-page" data-testid="look-rk-page">{t('game.rankedDock.title')}</Link> · <span data-testid="rk-chip-n">{rkWho ?? (rkLine.alone ? t('game.rankedDock.looking') : rkLine.n > 1 ? t('game.rankedDock.inLine', { n: rkLine.n }) : t('game.rankedDock.looking'))}</span>{' '}
                      <span className="ld-time" data-testid="rk-chip-time">{clock(rkLine.waited)}</span>
                    </b>
                    <span data-testid="look-rk-est">{rkEst || (rkLine.alone ? t('game.rankedDock.alone') : rkSum ? summaryText(rkSum) : rkLine.wide ? t('game.rankedDock.wide') : '')}</span>
                    {rkCap && <RankedAddOne sum={rkSum} />}
                    {rkCap && <RankedSizesPick />}
                  </>) : rkOut!.why === 'gone' ? (
                    <b data-testid="look-rk-gone">{t('game.rankedDock.gone')}</b>
                  ) : (<>
                    <b data-testid="look-rk-lock">{t('game.rankedDock.outLock', { time: clock(Math.max(0, Math.ceil((rkOut!.lock - Date.now()) / 1000))) })}</b>
                    {rkOut!.why && <span>{rkOut!.why === 'dodge' ? (RANKED_LOBBY_LIVE ? t('game.rankedDock.whyNojoin') : t('game.rankedDock.whyDodge')) : t('game.rankedDock.whyLeft')}</span>}
                  </>)}
                  <Link to="/learn" className="ld-rk-how" data-testid="look-rk-how">{t('game.rankedPanel.how')}</Link>
                </div>
                {rkLine && <button className="btn sm" data-testid="rk-leave" disabled={rks.busy} onClick={() => void leaveRanked()}>{t('game.rankedPanel.leave')}</button>}
                {/* (desktop alerts off or refused: one line by Leave, lib/rankedNotify.ts) */}
                
                {rkOut?.why === 'gone' && <button className="btn sm" disabled={rks.busy} onClick={() => void joinRanked()}>{t('game.rankedDock.joinAgain')}</button>}
              </section>
            )}
            {/* the Casual joiner (JOINER2_LIVE): Casual's line, Play or Leave; no While you wait, no For fun */}
            {JOINER2_ON && <CasualTop onPlay={() => { setOpen(false); void start('ctf'); }} onLeave={() => { setOpen(false); void leaveLine({ stop: true }); }} />}
            {!JOINER2_ON && <section className="ld-top" aria-label={`Looking for ${gameName}`}>
              {looking ? (<>
              <div>
                <b data-testid="look-count">
                  {alive !== 'off' && <span className={`ld-pulse ld-pulse-in${alive === 'live' ? ' on' : ''}`} data-testid="look-pulse-line" data-alive={alive} aria-hidden />}
                  {n} of {min} looking for {gameName} <span className="ld-time" data-testid="look-time">{alive === 'lost' ? 'Reconnecting…' : lookClock(elapsed)}</span>
                </b>
                <span>A game starts when {min} are looking{where ? ` in ${where}` : ''}.</span>
              </div>
              {/* (the panel's main button: one click to stop; the game you're in, bots and all, stays) */}
              <button className="btn primary sm" data-testid="look-stop" onClick={() => { setOpen(false); void leaveLine({ stop: true }); }}>Stop looking</button>
              </>) : (<>
              {/* (opened while not looking, from the game corner's Change regions: the same panel, a button to start) */}
              <div>
                <b data-testid="look-count">{w.stopped ? 'Stopped looking' : 'Not looking'} · <span data-testid="look-would">{gameName}</span></b>
                <span>{btn.state === 'na' ? lookButtonTip('na', { block, line }) : `A game starts when ${min} are looking.`}</span>
              </div>
              <button className="btn primary sm" data-testid="look-start" disabled={btn.state !== 'off'} onClick={() => { setOpen(false); void start(game); }}>{t('game.lookDock.start')}</button>
              {/* (the one-click start back, for who wants it: remembered) */}
              <label className="ld-oneclick" data-testid="look-oneclick">
                <input type="checkbox" checked={!!s.lookOneClick} onChange={(e) => setSettings({ lookOneClick: e.target.checked })} />
                <span>{t('game.lookDock.oneClick')}</span>
              </label>
              </>)}
              {/* (a game found while this tab is away: a browser notification, lib/gameRemind.ts) */}
              <span className="ld-notify"><GameNotesToggle testid="look-notify" /></span>
              {/* spectating for the wait: the other two, for this wait only */}
              {spectating && (
                <span className="ld-instead">
                  <button className="btn sm ghost" data-testid="look-instead-bots" onClick={() => void goInstead('bots', game)}>Play with bots instead</button>
                  <button className="btn sm ghost" data-testid="look-instead-mini" onClick={() => void goInstead('mini', game)}>Play a mini-game instead</button>
                </span>
              )}
            </section>}
            {/* For fun: no wait, join what's open (they pay XP like any game) */}
            {!JOINER2_ON && <section className="ld-fun" aria-label="For fun" data-testid="look-fun">
              <div className="ld-fun-head">
                <b>For fun</b>
                <span>No wait. Join any time, XP as usual.</span>
              </div>
              {fun.map((f) => (
                <button key={f.id} type="button" className="ld-fun-row" data-testid="look-fun-room" data-queue={f.queue} onClick={() => { setOpen(false); navigate(`/play?room=${encodeURIComponent(f.id)}`); }}>
                  <span className="ld-fun-name">{funName(f.queue)}</span>
                  <span className="ld-fun-n">{f.humans} playing{REGION_LABEL[f.region] ? ` · ${REGION_LABEL[f.region]}` : ''}</span>
                  <b>Join</b>
                </button>
              ))}
              <span className="ld-fun-links">
                <button type="button" className="btn sm ghost" data-testid="look-fun-minis" onClick={() => { setOpen(false); navigate('/minis'); }}>Mini-games</button>
                <button type="button" className="btn sm ghost" data-testid="look-fun-gravity" onClick={() => { setOpen(false); navigate('/courses'); }}>Gravity games</button>
              </span>
            </section>}
            </>
          }
        />
      )}
    </>
  );
}

/* The circle's spot without the corner dock (dockVars below): just left of the chat button's corner (the
   chat button, and in a game the window's corner buttons beside it, ui/playFrame.tsx), vertically centred on them; no
   chat button (a guest, the game window's own chat column): the chat button's own spot. Measured on navigation, a
   resize, the game window's size and a click anywhere (one rectangle read each, never per frame), and every couple
   of seconds only while looking (nothing ticks while it's off). */
const BALL = 44;
/* where right: 0 and bottom: 0 land for a fixed box (the page keeps a gutter for its scrollbar, styles.css
   scrollbar-gutter): a tiny probe, measured instead of guessed */
let probe: HTMLElement | null = null;
function fixedEdge(): { W: number; H: number } {
  if (!probe || !probe.isConnected) {
    probe = document.createElement('div');
    probe.setAttribute('aria-hidden', 'true');
    probe.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;pointer-events:none;visibility:hidden';
    document.body.appendChild(probe);
  }
  const r = probe.getBoundingClientRect();
  return { W: r.right || innerWidth, H: r.bottom || innerHeight };
}
function cornerSpot(): { right: number; bottom: number } {
  const { W, H } = fixedEdge();
  const tab = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--tabbar-h')) || 0;
  let left = Infinity;
  let mid = -1;
  for (const el of document.querySelectorAll<HTMLElement>('[data-testid=pw-bubble], .pw-fs')) {
    const q = el.getBoundingClientRect();
    if (q.width < 8 || q.height < 8 || H - q.bottom > 80 + tab || W - q.right > 240 || getComputedStyle(el).visibility === 'hidden') continue;
    if (q.left < left) left = q.left;
    if (el.dataset.testid === 'pw-bubble' || mid < 0) mid = H - (q.top + q.bottom) / 2;
  }
  const spot = left === Infinity ? { right: 16, bottom: 12 + tab } : { right: Math.round(W - left + 10), bottom: Math.round(mid - BALL / 2) };
  /* never on the game's own bottom: its score and clock, the spectate bar (a narrow window): above them, in the corner */
  const box = { l: W - spot.right - BALL, r: W - spot.right, t: H - spot.bottom - BALL, b: H - spot.bottom };
  for (const el of document.querySelectorAll<HTMLElement>('.hud-top, .watch-bar')) {
    const q = el.getBoundingClientRect();
    if (q.width < 8 || q.height < 8 || q.left >= box.r || q.right <= box.l || q.top >= box.b || q.bottom <= box.t) continue;
    /* (a narrow window: the corner itself, above them, clear of the game's chat on the left) */
    spot.bottom = Math.max(spot.bottom, Math.round(H - q.top + 8));
    spot.right = 16;
  }
  return spot;
}
/* The corner dock (ui/cornerDock.css, lib/cornerDock.ts) owns that corner's layout: it sets --dock-look-right and
   --dock-look-bottom (this circle's bottom-right corner) and --dock-above (where panels open upward from) on the page
   root, and the circle is placed by them (lookDock.css). Without the dock (those unset), the circle measures its own
   spot (cornerSpot). */
function dockVars(): { right: number; bottom: number; above: number } | null {
  const cs = getComputedStyle(document.documentElement);
  const v = (k: string) => parseFloat(cs.getPropertyValue(k));
  const right = v('--dock-look-right'), bottom = v('--dock-look-bottom'), above = v('--dock-above');
  return Number.isFinite(right) && Number.isFinite(bottom) ? { right, bottom, above: Number.isFinite(above) ? above : bottom + BALL + 10 } : null;
}
function useCornerSpot(path: string, active: boolean) {
  const [at, setAt] = useState(() => {
    if (typeof document === 'undefined') return { spot: { right: 16, bottom: 12 }, docked: null as ReturnType<typeof dockVars> };
    const docked = dockVars();
    return { spot: docked ?? cornerSpot(), docked };
  });
  useEffect(() => {
    const again = () => setAt((s) => {
      const docked = dockVars();
      const n = docked ? { right: docked.right, bottom: docked.bottom } : cornerSpot();
      return n.right === s.spot.right && n.bottom === s.spot.bottom && docked?.above === s.docked?.above ? s : { spot: n, docked };
    });
    again();
    /* (a game page draws its corner a moment after the address changes) */
    const late = [setTimeout(again, 300), setTimeout(again, 1500)];
    const t = active ? setInterval(again, 2000) : 0;
    /* (a click: the full screen button, a chat bubble; measured after the page has drawn it) */
    const onClick = () => requestAnimationFrame(again);
    addEventListener('resize', again);
    addEventListener('click', onClick, true);
    document.addEventListener('fullscreenchange', again);
    const off = onCornerOpened('look', again);
    return () => {
      late.forEach(clearTimeout);
      if (t) clearInterval(t);
      removeEventListener('resize', again);
      removeEventListener('click', onClick, true);
      document.removeEventListener('fullscreenchange', again);
      off();
    };
  }, [path, active]);
  return at;
}
