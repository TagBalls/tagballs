/* /course/<map id>: a course played alone in this tab (the picker's Play alone, pages/Courses.tsx). The same in-tab game
 as the tutorial and the sandbox (game/inTab.ts: the Rust room as WebAssembly, no server, nothing sent), on the map
 with no bots. The room still times the run and tells the page ('run' done), so a finish is kept here as your best on
 this device (lib/coursePick.ts), never on a board: only a server room's time is a record (shared/runs.ts).
 The bar shows the course's level when the picker listed it (lib/coursePick.ts levelOf). A run of courses back to back shows its clears, Skip and End run; after a finish, Next course. Leaving goes back to
 the picker, which restores where you were. */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { MapDef } from '../../shared/map';
import { fmtRunTime } from '../../shared/runs';
import { levelKey, nextCourse } from '../../shared/courses';
import { t } from '../../i18n/t/home';
import { localUser } from '../game/localBits';
import { InTab } from '../game/inTab';
import type { GameClient } from '../game/client';
import { api } from '../lib/api';
import { loadBuiltinMap } from '../lib/builtinMap';
import { useMe } from '../lib/me';
import { navigate } from '../lib/router';
import { NotFoundCard } from '../ui/notFound';
import { IconFlag } from '../ui/icons';
import { courseRun, levelOf, localBests, markFrom, saveLocalBest, saveRun, type CourseRun } from '../lib/coursePick';
import { pauseAway, pauseBack, pauseBeat, pauseHeld, pauseResume, pauseStart, pauseTick, pauseToggle, type PauseState } from '../lib/coursePause';
import { setMusicHeld } from '../game/music';
import { mapHash } from '../../shared/runs';
import { fmtClear } from '../../shared/mapPin';
import { soloRoomOpts, tokenFresh, type SoloSubmit } from '../../shared/soloLog';
import type { CourseOut } from '../game/courseCore';
import { clearSession, keepSolo, markCleared, retrySolo, sendClear, sendSolo, soloBuild, soloOn, soloSession, takeClearHand, type ClearSession, type SoloAnswer, type SoloSession } from '../lib/soloSubmit';

/* a verified run's state on the course bar (lib/soloSubmit.ts) */
type Check = { s: 'checking' } | { s: 'ok'; a: Extract<SoloAnswer, { ok: true }> } | { s: 'no'; why: string } | { s: 'offer'; sub: SoloSubmit } | { s: 'cleared'; ticks: number };
/* World's refusal codes (server/soloRuns.ts, soloVerify.ts) in the player's words */
const whyOf = (code: string) =>
  code === 'build' ? t('home.courses.vUpdate')
  : code === 'token' || code === 'young' || code === 'expired' || code === 'used' || code === 'again' ? t('home.courses.vRestart')
  : code === 'limit' || code === 'day' ? t('home.courses.vLimit')
  : code === 'map' || code === 'hash' ? t('home.courses.vMap')
  : code === 'size' || code === 'long' ? t('home.courses.vLong')
  : code === 'engine' || code === 'off' ? t('home.courses.vLater')
  : code === 'paused' ? t('home.courses.vPaused')
  : t('home.courses.vNoMatch');
import Play, { type LocalPlay } from './Play';
import './courses.css';

async function loadDef(id: string): Promise<MapDef> {
  const b = await loadBuiltinMap(id).catch(() => null);
  if (b) return b;
  return (await api<{ map: MapDef }>(`/maps/${encodeURIComponent(id)}`)).map;
}

/* the run's next course after `id` (null: none left at all) */
function advance(r: CourseRun, id: string, cleared: boolean): CourseRun {
  const played = r.played.includes(id) ? r.played : [...r.played, id];
  const done = new Set(Object.keys(localBests()));
  const n = nextCourse(r.ids, new Set(played), done, r.tab === 'todo', Math.random, id);
  return { ...r, played: n?.lap ? [] : played, clears: r.clears + (cleared ? 1 : 0), next: n?.id ?? null, finished: cleared ? id : null };
}

/* `clear`: a maker's clear run (lib/soloSubmit.ts clearSession, server/clearFirst.ts): the map the editor handed over,
   as the server cleaned it, on its first token; every finish is sent; a clear goes back to the editor to publish */
type ClearRun = { back: string; first: ClearSession };
function Game({ def, clear }: { def: MapDef; clear?: ClearRun }) {
  const me = useMe();
  const meRef = useRef(me);
  meRef.current = me;
  const [done, setDone] = useState<{ ticks: number; best: boolean } | null>(null);
  const [run, setRun] = useState<CourseRun | null>(() => courseRun());
  const [lap, setLap] = useState(false);
  /* a verified run (shared/soloLog.ts, behind SOLO_VERIFY_LIVE): the room's token comes first (the server's seed and
     clock start for the room, lib/soloSubmit.ts soloSession), then the room is made on them and keeps the keys it
     played. A token is used once: after a run is sent, the next restart makes a new room on a new token. A guest, no
     answer or the switch off: the room as before, nothing kept or sent. undefined: waiting for the token */
  const [sess, setSess] = useState<SoloSession | null | undefined>(() => (clear ? clear.first : soloOn() && me !== null ? undefined : null));
  const ask = (): Promise<SoloSession | null> => (clear ? clearSession(def) : soloSession(def.id));
  const exitTo = clear ? clear.back : '/courses';
  /* (who: still loading waits up to 3 s, then plays unchecked and stays so; a guest plays unchecked at once) */
  const who = me === undefined ? -1 : me?.id ?? 0;
  const gaveUp = useRef('');
  useEffect(() => {
    if (clear || !soloOn() || gaveUp.current === def.id) return;
    if (who === 0) return setSess(null);
    if (who < 0) {
      const t = setTimeout(() => {
        gaveUp.current = def.id;
        setSess((x) => (x === undefined ? null : x));
      }, 3000);
      return () => clearTimeout(t);
    }
    let on = true;
    setSess(undefined);
    void soloSession(def.id).then((x) => on && setSess(x));
    return () => void (on = false);
  }, [def, who]);
  const rec = useMemo(() => (sess ? { seed: sess.seed, t0: sess.t0 } : undefined), [sess]);
  /* (?race=3: a gravity race against 3 bots in this tab, for testing, while the race switch or its dev override is on) */
  const race = useMemo(() => {
    const n = Number(new URLSearchParams(typeof location !== 'undefined' ? location.search : '').get('race'));
    return 0;
  }, []);
  const outRef = useRef<(m: CourseOut) => void>(() => {});
  const game = useMemo(
    () => (sess === undefined ? null : race ? new InTab({ kind: 'course', core: { map: def, ...soloRoomOpts(def) }, init: { race }, user: () => localUser(meRef.current), onOut: (m) => outRef.current(m) })
      : new InTab({ kind: 'course', core: { map: def, ...soloRoomOpts(def), ...(rec ? { rsSeed: rec.seed, rsT0: rec.t0 } : {}) }, init: { record: rec }, user: () => localUser(meRef.current), onOut: (m) => outRef.current(m) })),
    [def, sess, rec, race],
  );
  const [check, setCheck] = useState<Check | null>(null);
  /* this room's token sent (spent), the next room's token (asked when it was, and when it came), the pauses before
     this room, and before the attempt now running (only a pause from its first move to its finish holds a run) */
  const spent = useRef(false);
  const nextSess = useRef<{ p: Promise<SoloSession | null>; at: number } | null>(null);
  const roomPause = useRef({ n: 0, ms: 0 });
  const goPause = useRef(0);
  useEffect(() => void (clear || retrySolo()), []); // eslint-disable-line react-hooks/exhaustive-deps
  const send = async (sub: SoloSubmit) => {
    if (sub.token === sess?.token) {
      spent.current = true;
      if (!nextSess.current) {
        const x = { p: ask(), at: 0 };
        void x.p.then(() => void (x.at = Date.now()));
        nextSess.current = x;
      }
    }
    setCheck({ s: 'checking' });
    if (clear) {
      const c = await sendClear(sub, def);
      if (c?.ok) markCleared(true);
      return setCheck(c?.ok ? { s: 'cleared', ticks: c.ticks } : { s: 'no', why: c ? whyOf(c.code) : t('home.courses.vLater') });
    }
    const a = await sendSolo(sub);
    /* (not there, or the checker's own failure: kept and sent once more on the next visit) */
    if (!a || (!a.ok && (a.code === 'engine' || a.code === 'trap'))) {
      keepSolo(sub);
      return setCheck({ s: 'no', why: t('home.courses.vLater') });
    }
    setCheck(a.ok ? { s: 'ok', a } : { s: 'no', why: whyOf(a.code) });
  };
  useEffect(() => () => game?.close(), [game]);
  /* the pause (lib/coursePause.ts): held, the room takes no step and the field freezes; the music waits */
  const [pz, setPz] = useState<PauseState>(pauseStart);
  const pzRef = useRef(pz);
  pzRef.current = pz;
  const clientRef = useRef<GameClient | null>(null);
  const held = pauseHeld(pz);
  const [now, setNow] = useState(0);
  useEffect(() => {
    spent.current = false;
    nextSess.current = null;
    roomPause.current = { n: pzRef.current.n, ms: pzRef.current.ms };
    goPause.current = pzRef.current.n;
  }, [game]);
  useEffect(() => {
    game?.call({ m: 'pause', a: [held] });
    clientRef.current?.holdLocal(held);
    setMusicHeld(held);
  }, [game, held]);
  useEffect(() => () => setMusicHeld(false), []);
  /* the count's beats, then play */
  useEffect(() => {
    if (pz.s !== 'count') return;
    const t = setInterval(() => {
      const n = performance.now();
      setNow(n);
      setPz((p) => pauseTick(p, n));
    }, 50);
    return () => clearInterval(t);
  }, [pz.s]);
  /* the tab hidden holds the game (once it is on), the room and the run's clock together; shown again, play goes on by
     itself (lib/coursePause.ts pauseAway, pauseBack). Focus alone lost (another window over a visible tab) no longer
     pauses: the game still shows and runs. */
  useEffect(() => {
    const vis = () => {
      const c = clientRef.current, n = performance.now();
      if (document.hidden) {
        if (c?.map) setPz((p) => pauseAway(p, n, c.mySpeed() > 0.5));
      } else setPz((p) => pauseBack(p, n));
    };
    document.addEventListener('visibilitychange', vis);
    return () => document.removeEventListener('visibilitychange', vis);
  }, []);
  /* the room's word: a run began; a restart (a new room on the next token once this one's is spent); a run's log at
     its finish (sent when it is your first clear here or your best, else offered; with the token spent, only timed
     here). Pauses: the session's (every pause since the room was made: the slow window) and the attempt's (since its
     'go': the hold). The next room's token is used if it came under TOKEN_FRESH_MS ago, else a new one is asked, so
     time on the result card is not in the next room's clock */
  outRef.current = (m) => {
    if (!sess || !meRef.current) return;
    if (m.t === 'go') {
      goPause.current = pzRef.current.n;
      return setCheck(null);
    }
    if (m.t === 'restart') {
      const n = spent.current ? nextSess.current : null;
      nextSess.current = null;
      if (n) void (tokenFresh(n.at, Date.now()) ? n.p : ask()).then((x) => x && setSess(x));
      return;
    }
    if (m.t !== 'log' || spent.current) return;
    if (m.over) return setCheck({ s: 'no', why: t('home.courses.vLong') });
    const sub: SoloSubmit = { token: sess.token, build: soloBuild(), map: clear ? (sess as ClearSession).map : def.id, hash: mapHash(def), gf: clientRef.current?.room?.gf ?? 0, seed: m.seed, t0: m.t0, ticks: m.ticks, done: m.done, pauses: pzRef.current.n - roomPause.current.n, pauseMs: Math.round(pzRef.current.ms - roomPause.current.ms), runPauses: Math.max(0, pzRef.current.n - Math.max(goPause.current, roomPause.current.n)), log: m.log };
    const prev = clear ? undefined : localBests()[def.id];
    if (!prev || m.done <= prev.ticks) void send(sub);
    else setCheck({ s: 'offer', sub });
  };
  const toggle = () => setPz((p) => pauseToggle(p, performance.now()));
  const resume = () => setPz((p) => pauseResume(p, performance.now()));
  const restart = () => {
    clientRef.current?.send({ t: 'runRestart' });
    resume();
  };
  useEffect(() => void (clear || markFrom(def.id)), [def.id]); // eslint-disable-line react-hooks/exhaustive-deps
  /* a finish the room timed: your best here, and the run's clear and next course */
  const finish = (ticks: number) => {
    if (clear) return setDone({ ticks, best: false });
    const best = saveLocalBest(def.id, ticks);
    setDone({ ticks, best });
    const r = courseRun();
    /* (the first finish here counts: going again on the same course is not another clear) */
    if (r && r.finished !== def.id) {
      const nx = advance(r, def.id, true);
      setLap(!!r.played.length && !nx.played.length);
      saveRun(nx);
      setRun(nx);
    }
  };
  const finishRef = useRef(finish);
  finishRef.current = finish;
  /* (dev server only: browser tests finish a course without steering a ball there, scripts/grav-pick-e2e.mjs) */
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const w = window as unknown as { __courseFinish?: (ticks: number) => void };
    w.__courseFinish = (ticks) => finishRef.current(ticks);
    return () => void delete w.__courseFinish;
  }, []);
  const local = useMemo<LocalPlay | null>(() => (game ? {
    connect: () => {
      const c: GameClient = game.connect();
      clientRef.current = c;
      c.localPause = { toggle: () => setPz((p) => pauseToggle(p, performance.now())) };
      if (pauseHeld(pzRef.current)) c.holdLocal(true);
      c.onRoomMsg((m) => {
        if (m.t === 'run' && m.done !== undefined) finishRef.current(m.done);
      });
      return c;
    },
    exitTo,
  } : null), [game, def.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const go = (to: string | null) => navigate(to ? `/course/${encodeURIComponent(to)}` : '/courses');
  const skip = () => {
    const r = courseRun();
    if (!r) return;
    const nx = r.finished === def.id ? r : advance(r, def.id, false);
    saveRun(nx);
    go(nx.next);
  };
  const lv = useMemo(() => levelOf(def.id), [def.id]);
  const end = () => {
    saveRun(null);
    navigate('/courses');
  };
  return (
    <>
      {local && <Play key={sess?.token ?? 'plain'} local={local} />}
      {held && (
        <div className="cp-pause" role="dialog" aria-label={t('home.courses.paused')} data-testid="course-paused">
          {pz.s === 'count' ? (
            <b className="cp-pause-count" data-testid="course-count">{pauseBeat(pz, now || performance.now())}</b>
          ) : (
            <>
              <b>{t('home.courses.paused')}</b>
              {def.gravity ? <span className="muted" data-testid="course-tip-fall">{t('home.courses.tipFall')}</span> : null}
              <div className="cp-pause-btns">
                <button type="button" className="btn primary" data-testid="course-resume" autoFocus onClick={resume}>{t('home.courses.resume')}</button>
                <button type="button" className="btn" data-testid="course-restart" onClick={restart}>{t('home.courses.restart')}</button>
                <button type="button" className="btn ghost" data-testid="course-paused-back" onClick={() => navigate(exitTo)}>{clear ? t('home.courses.backEditor') : t('home.courses.back')}</button>
              </div>
            </>
          )}
        </div>
      )}
      {clear && (
        <div className="cp-bar" data-testid="clear-bar" role="status">
          <span className="cp-bar-count">{t('home.courses.clearRun')}</span>
          {check?.s === 'checking' && <span className="cp-bar-time" data-testid="solo-checking">{t('home.courses.checking')}</span>}
          {check?.s === 'cleared' && <span className="cp-bar-time" data-testid="clear-done">{t('home.courses.clearedIn', { t: fmtClear(check.ticks) })}</span>}
          {check?.s === 'no' && <span className="cp-bar-time" data-testid="clear-refused">{t('home.courses.notCleared', { why: check.why })}</span>}
          {check?.s === 'cleared' && <button type="button" className="btn primary sm" data-testid="clear-publish" onClick={() => navigate(clear.back)}>{t('home.courses.clearPublish')}</button>}
          {!held && <button type="button" className="btn sm" data-testid="course-pause" onClick={toggle}>{t('home.courses.pause')}</button>}
          {check?.s !== 'cleared' && <button type="button" className="btn ghost sm" data-testid="clear-back" onClick={() => navigate(clear.back)}>{t('home.courses.backEditor')}</button>}
        </div>
      )}
      {!clear && (
        <div className="cp-bar" data-testid="course-bar" role="status">
          {lv && <span className={`cp-lv lv-${lv}`} data-testid="course-bar-level" data-level={lv}>{t('home.courses.level', { l: levelKey(lv) })}</span>}
          {check?.s === 'checking' && <span className="cp-bar-time" data-testid="solo-checking">{t('home.courses.checking')}</span>}
          {check?.s === 'ok' && <span className="cp-bar-time" data-testid="solo-verified">{check.a.pb ? t('home.courses.verifiedBest', { t: fmtRunTime(check.a.ticks) }) : t('home.courses.verified', { t: fmtRunTime(check.a.ticks) })}{check.a.held && <span className="muted"> · {t('home.courses.vHeld')}</span>}</span>}
          {check?.s === 'no' && <span className="cp-bar-time" data-testid="solo-refused">{t('home.courses.notVerified', { why: check.why })}</span>}
          {check?.s === 'offer' && <button type="button" className="btn sm" data-testid="solo-submit" onClick={() => void send(check.sub)}>{t('home.courses.submit')}</button>}
          {done && !check && <span className="cp-bar-time" data-testid="course-done">{t('home.courses.finished', { t: fmtRunTime(done.ticks) })}{done.best ? <b> · {t('home.courses.newBest')}</b> : null}</span>}
          {run && <span className="cp-bar-count" data-testid="course-clears">{t('home.courses.clears', { n: run.clears })}</span>}
          {lap && <span className="muted">{t('home.courses.runAll')}</span>}
          {run && done && run.next && <button type="button" className="btn primary sm" data-testid="course-next" onClick={skip}>{t('home.courses.next')}</button>}
          {!held && <button type="button" className="btn sm" data-testid="course-pause" onClick={toggle}>{t('home.courses.pause')}</button>}
          {run && !done && <button type="button" className="btn sm" data-testid="course-skip" onClick={skip}>{t('home.courses.skip')}</button>}
          {run && <button type="button" className="btn ghost sm" data-testid="course-end" onClick={end}>{t('home.courses.end')}</button>}
          {!run && <button type="button" className="btn ghost sm" data-testid="course-back" onClick={() => navigate('/courses')}>{t('home.courses.back')}</button>}
        </div>
      )}
    </>
  );
}

/* /course/clear: a maker's clear run of the map the editor handed over (lib/soloSubmit.ts handClear), or of one of
   their published maps (?map=<id>); the first token's answer carries the map as the server cleaned it, which is what
   the room plays and the replay checks */
function ClearPlay() {
  const [run, setRun] = useState<{ def: MapDef; clear: ClearRun } | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    let live = true;
    const id = new URLSearchParams(location.search).get('map');
    const hand = id ? null : takeClearHand();
    const src: Promise<{ def: MapDef; back: string } | null> = id ? loadDef(id).then((d) => ({ def: d, back: `/map/${encodeURIComponent(id)}` }), () => null) : Promise.resolve(hand);
    void src.then(async (h) => {
      const first = h ? await clearSession(h.def) : null;
      if (!live) return;
      if (!h || !first?.def) return setErr(t('home.courses.error'));
      markCleared(false);
      setRun({ def: first.def, clear: { back: h.back, first } });
    });
    return () => void (live = false);
  }, []);
  if (err) {
    return (
      <div className="page narrow center-page">
        <div className="panel"><p>{err}</p><button type="button" className="btn" onClick={() => history.back()}>{t('home.courses.backEditor')}</button></div>
      </div>
    );
  }
  if (!run) return <div className="page narrow center-page" aria-busy="true" />;
  return <Game def={run.def} clear={run.clear} />;
}

export default function CoursePlay({ id }: { id: string }) {
  if (id === 'clear') return <ClearPlay />;
  return <CourseById id={id} />;
}
function CourseById({ id }: { id: string }) {
  const [def, setDef] = useState<MapDef | null>(null);
  const [err, setErr] = useState('');
  const [gone, setGone] = useState(false);
  useEffect(() => {
    let live = true;
    loadDef(id).then((d) => live && setDef(d), (e) => {
      if (!live) return;
      /* (no such map: the site's not-found card, as every page has) */
      if ((e as { status?: number }).status === 404) setGone(true);
      else setErr(t('home.courses.error'));
    });
    return () => {
      live = false;
    };
  }, [id]);
  if (gone) return <NotFoundCard icon={<IconFlag size={26} />} title="No such course" line="It may have been deleted." to="/courses" label="Courses" />;
  if (err) {
    return (
      <div className="page narrow center-page">
        <div className="panel"><p>{err}</p><button type="button" className="btn" onClick={() => navigate('/courses')}>{t('home.courses.back')}</button></div>
      </div>
    );
  }
  if (!def) return <div className="page narrow center-page" aria-busy="true" />;
  return <Game key={def.id} def={def} />;
}
