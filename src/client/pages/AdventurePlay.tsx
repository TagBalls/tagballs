/* /adventure/<id>/play?n=<node>: one course of an adventure, played in this tab (the room as WebAssembly, game/inTab.ts,
   as Play alone does, pages/CoursePlay.tsx). Signed in: the try token comes first (World's seed and clock for the room,
   server/adventureRuns.ts), the room records the keys it played, and at the finish the log goes to World, which replays
   it and answers with the hearts; leaving sends the log so far (replayed in part) or the token alone. A guest: the same
   room on a seed of its own, the try counted here (lib/adventureRun.ts guestStep), nothing sent.
   The bar: your hearts as they stand (each pop and counted Restart takes one at once, game/courseCore.ts counts them as
   the replay does), Pause, Leave. The cost is said once, at the first heart lost. At 0 the course stops and the run
   ends. After a try the map (pages/Adventure.tsx) shows what happened and the next choice. &test=1: the maker's test
   run of the draft, the same way (its map is /adventure/<id>?test=1). The Play-alone lines under the stage (records,
   best, "nobody has cleared it") are left out: the run's own numbers are on the bar (GameClient.runPlain). */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { MapDef } from '../../shared/map';
import { soloRoomOpts, type SoloSubmit } from '../../shared/soloLog';
import { logCovers, type TryEnd } from '../../shared/adventure';
import { mapHash } from '../../shared/runs';
import { t, useAdventureCopy } from '../../i18n/t/adventure';
import { t as th } from '../../i18n/t/home';
import { localUser } from '../game/localBits';
import { InTab } from '../game/inTab';
import type { GameClient } from '../game/client';
import type { CourseOut } from '../game/courseCore';
import { useMe } from '../lib/me';
import { navigate } from '../lib/router';
import { soloBuild } from '../lib/soloSubmit';
import { pauseAway, pauseBack, pauseBeat, pauseHeld, pauseResume, pauseStart, pauseTick, pauseToggle, type PauseState } from '../lib/coursePause';
import { setMusicHeld } from '../game/music';
import { askTry, costSeen, fromServer, guestRun, guestStep, keepTry, keptTry, leaveAsPageGoes, loadAdventure, loadStage, runOf, sendDone, sendLeft, setTryNote, triedOf, type AdvView, type PageRun, type TryAnswer, type TryNote, type TryToken } from '../lib/adventureRun';
import { Hearts, playGraph } from './Adventure';
import Play, { type LocalPlay } from './Play';
import './courses.css';
import './adventures.css';

type Graph = { hearts: number; start: number; goal: number; nodes: { n: number }[]; links: [number, number][] };
type Setup = { def: MapDef; node: number; name: string; names: Map<number, string>; run: PageRun; g: Graph; ver: number; tok: TryToken | null; seed: number; t0: number; back: string };
type Part = Extract<CourseOut, { t: 'part' }>;

const mapUrl = (id: string, test = false) => `/adventure/${id}${test ? '?test=1' : ''}`;

function Course({ id, s }: { id: string; s: Setup }) {
  const me = useMe();
  const meRef = useRef(me);
  meRef.current = me;
  const outRef = useRef<(m: CourseOut) => void>(() => {});
  const game = useMemo(
    () => new InTab({ kind: 'course', core: { map: s.def, ...soloRoomOpts(s.def), rsSeed: s.seed, rsT0: s.t0 }, init: { record: { seed: s.seed, t0: s.t0 }, count: true }, user: () => localUser(meRef.current), onOut: (m) => outRef.current(m) }),
    [s],
  );
  useEffect(() => () => game.close(), [game]);
  const clientRef = useRef<GameClient | null>(null);
  /* this try's pops and counted restarts, as the room told them */
  const [lost, setLost] = useState(0);
  const lostRef = useRef(0);
  const [cost, setCost] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  /* another build ended the try: the hearts World left */
  const [old, setOld] = useState<number | null>(null);
  const sent = useRef(false);
  /* the log so far, asked of the room each second and at each heart lost: what a try left by a closed page sends */
  const lastPart = useRef<Part | null>(null);
  const counts = useRef({ pops: 0, restarts: 0 });
  const partWait = useRef<((p: Part | null) => void) | null>(null);
  /* the pause (lib/coursePause.ts), as Play alone has it */
  const [pz, setPz] = useState<PauseState>(pauseStart);
  const pzRef = useRef(pz);
  pzRef.current = pz;
  const goPause = useRef(0);
  const held = pauseHeld(pz);
  const [now, setNow] = useState(0);
  useEffect(() => {
    game.call({ m: 'pause', a: [held] });
    clientRef.current?.holdLocal(held);
    setMusicHeld(held);
  }, [game, held]);
  useEffect(() => () => setMusicHeld(false), []);
  useEffect(() => {
    if (pz.s !== 'count') return;
    const iv = setInterval(() => {
      const n = performance.now();
      setNow(n);
      setPz((p) => pauseTick(p, n));
    }, 50);
    return () => clearInterval(iv);
  }, [pz.s]);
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
  const hearts = Math.max(0, s.run.hearts - lost);

  /* the try's end: World's answer (signed in) or the guest's count, then the map */
  const land = (a: TryAnswer | null, guest: { run: PageRun; note: TryNote } | null) => {
    keepTry(id, null);
    if (guest) setTryNote(guest.note);
    else if (a) setTryNote({ adv: id, node: s.node, lost: a.try?.lost ?? 0, back: a.try?.back ?? 0, cleared: !!a.try?.cleared, flat: a.try?.flat, covered: a.try?.covered, state: a.run.state, held: a.run.held, run: fromServer(a.run, s.g.hearts) });
    navigate(s.back, true);
  };
  const sub = (m: { seed: number; t0: number; ticks: number; log: string }, done: number): SoloSubmit => ({
    token: s.tok!.token, build: soloBuild(), map: s.tok!.map, hash: s.tok!.hash, gf: clientRef.current?.room?.gf ?? 0, seed: m.seed, t0: m.t0, ticks: m.ticks, done,
    pauses: pzRef.current.n, pauseMs: Math.round(pzRef.current.ms), runPauses: Math.max(0, pzRef.current.n - goPause.current), log: m.log,
  });
  /* (a refusal: the try's token is spent, so the course is not sent again. One that ended the try says what it cost on
     the map; another build: this page is old, so the map is loaded fresh) */
  const fail = (e: unknown) => {
    setBusy(false);
    const done = triedOf(e);
    if (done?.build) {
      keepTry(id, null);
      return setOld(done.run.hearts);
    }
    if (done) return land(done, null);
    const r = runOf(e);
    if (r && r.state !== 'on') return land({ run: r, try: null }, null);
    setErr((e as Error)?.message || t('adventure.error'));
  };
  const finish = async (m: Extract<CourseOut, { t: 'log' }>) => {
    if (sent.current) return;
    sent.current = true;
    setBusy(true);
    const c = counts.current;
    if (!s.tok) return land(null, guestStep(id, s.ver, s.g, s.node, { kind: 'done', pops: c.pops, restarts: c.restarts, ticks: m.done, covered: logCovers(m.ticks, Date.now() - s.t0) }));
    try {
      land(await sendDone(s.tok.run.id, sub(m, m.done)), null);
    } catch (e) {
      fail(e);
    }
  };
  /* left before the goal (Leave, Back, out of hearts): the log so far */
  const leave = async () => {
    if (sent.current) return;
    sent.current = true;
    setBusy(true);
    const p = await new Promise<Part | null>((res) => {
      partWait.current = res;
      game.call({ m: 'part', a: [] });
      setTimeout(() => res(null), 1500);
    });
    partWait.current = null;
    const c = counts.current;
    if (!s.tok) {
      const end: TryEnd = { kind: 'left', pops: c.pops, restarts: c.restarts, ticks: p?.ticks ?? 0 };
      return land(null, guestStep(id, s.ver, s.g, s.node, end));
    }
    try {
      land(await sendLeft(s.tok.run.id, p && p.ticks > 0 && !p.over ? sub(p, 0) : { token: s.tok.token }), null);
    } catch (e) {
      fail(e);
    }
  };
  const leaveRef = useRef(leave);
  leaveRef.current = leave;
  /* what a try left without Leave sends: the log so far, or the token alone */
  const leftBody = () => {
    const p = lastPart.current;
    return p && p.ticks > 0 && !p.over ? sub(p, 0) : { token: s.tok!.token };
  };
  useEffect(() => {
    if (!s.tok) return;
    const tok = s.tok;
    const ask = setInterval(() => !sent.current && game.call({ m: 'part', a: [] }), 1000);
    /* the page going (reload, tab closed): the try left in a request that outlives it, and kept in this tab so the map
       can send it again when that request didn't arrive (lib/adventureRun.ts settleTry); never a prompt */
    const going = () => {
      if (sent.current) return;
      const body = leftBody();
      keepTry(id, { rid: tok.run.id, node: s.node, hearts: tok.run.hearts, token: tok.token, ...('log' in body ? { body } : {}) });
      leaveAsPageGoes(tok.run.id, body);
    };
    /* (back from the browser's page cache after that: the try is World's to settle, on the map) */
    const back = (e: PageTransitionEvent) => e.persisted && location.replace(s.back);
    addEventListener('pagehide', going);
    addEventListener('pageshow', back);
    return () => {
      clearInterval(ask);
      removeEventListener('pagehide', going);
      removeEventListener('pageshow', back);
      /* (Back or another page before the try ended: World closes it on what it played) */
      if (!sent.current) {
        sent.current = true;
        void sendLeft(tok.run.id, leftBody()).then(() => keepTry(id, null), () => {});
      }
    };
  }, [s, game]); // eslint-disable-line react-hooks/exhaustive-deps
  const lose = () => {
    game.call({ m: 'part', a: [] });
    lostRef.current += 1;
    setLost(lostRef.current);
    if (lostRef.current === 1 && !costSeen()) setCost(true);
    if (s.run.hearts - lostRef.current <= 0) void leaveRef.current();
  };
  outRef.current = (m) => {
    if (m.t === 'go') return void (goPause.current = pzRef.current.n);
    if (m.t === 'pop') {
      counts.current.pops++;
      return lose();
    }
    if (m.t === 'restart') {
      if (!m.counted) return;
      counts.current.restarts++;
      return lose();
    }
    if (m.t === 'part') {
      lastPart.current = m;
      return partWait.current?.(m);
    }
    if (m.t === 'log' && m.done > 0 && !m.over) void finish(m);
  };
  const local = useMemo<LocalPlay>(() => ({
    connect: () => {
      const c: GameClient = game.connect();
      clientRef.current = c;
      c.localPause = { toggle: () => setPz((p) => pauseToggle(p, performance.now())) };
      c.runPlain = true;
      if (pauseHeld(pzRef.current)) c.holdLocal(true);
      return c;
    },
    exitTo: s.back,
  }), [game]); // eslint-disable-line react-hooks/exhaustive-deps
  const resume = () => setPz((p) => pauseResume(p, performance.now()));
  const restart = () => {
    clientRef.current?.send({ t: 'runRestart' });
    resume();
  };
  return (
    <>
      <Play local={local} onExit={() => void leaveRef.current()} />
      {held && (
        <div className="cp-pause" role="dialog" aria-label={th('home.courses.paused')} data-testid="course-paused">
          {pz.s === 'count' ? <b className="cp-pause-count">{pauseBeat(pz, now || performance.now())}</b> : (
            <>
              <b>{th('home.courses.paused')}</b>
              <div className="cp-pause-btns">
                <button type="button" className="btn primary" autoFocus onClick={resume}>{th('home.courses.resume')}</button>
                <button type="button" className="btn" onClick={restart}>{th('home.courses.restart')}</button>
                <button type="button" className="btn ghost" data-testid="adv-paused-leave" onClick={() => void leave()}>{t('adventure.leave')}</button>
              </div>
            </>
          )}
        </div>
      )}
      <div className="cp-bar avn-bar" data-testid="adv-bar" role="status">
        <Hearts n={old ?? hearts} max={s.run.max} />
        <span className="avn-bar-name">{s.name}</span>
        {s.tok?.closed && !cost && <span className="avn-cost" data-testid="adv-closed">{t('adventure.left', { name: s.names.get(s.tok.closed.node) ?? t('adventure.course') })} · {t('adventure.lost', { n: s.tok.closed.lost })}</span>}
        {cost && <span className="avn-cost" data-testid="adv-cost">{t('adventure.cost')}</span>}
        {old !== null && <span className="cp-bar-time" role="alert" data-testid="adv-old">{t('adventure.updated')}</span>}
        {old !== null && <button type="button" className="btn primary sm" onClick={() => location.replace(s.back)}>{t('adventure.reload')}</button>}
        {busy && !err && old === null && <span className="cp-bar-time" data-testid="adv-checking">{th('home.courses.checking')}</span>}
        {err && <span className="cp-bar-time" data-testid="adv-play-error">{err}</span>}
        {err && <button type="button" className="btn sm" onClick={() => navigate(s.back, true)}>{t('adventure.backMap')}</button>}
        {!held && !busy && !err && old === null && <button type="button" className="btn sm" data-testid="adv-pause" onClick={() => setPz((p) => pauseToggle(p, performance.now()))}>{th('home.courses.pause')}</button>}
        {!busy && !err && old === null && <button type="button" className="btn ghost sm" data-testid="adv-leave" onClick={() => void leave()}>{t('adventure.leave')}</button>}
      </div>
    </>
  );
}

/* the try: World's token and the stage (signed in), or the guest's run and the stage */
export default function AdventurePlay({ id }: { id: string }) {
  useAdventureCopy();
  const me = useMe();
  const who = me === undefined ? -1 : me?.id ?? 0;
  const [s, setS] = useState<Setup | null>(null);
  const [err, setErr] = useState('');
  const asked = useRef(false);
  useEffect(() => {
    if (who < 0 || asked.current) return;
    asked.current = true;
    const qs = new URLSearchParams(location.search);
    const node = Number(qs.get('n'));
    const test = qs.get('test') === '1';
    const back = mapUrl(id, test);
    void (async () => {
      const v: AdvView = await loadAdventure(id);
      const pg = playGraph(v, test);
      if (!pg || (!test && v.state !== 'live') || (test && (!v.mine || who === 0))) throw new Error(t('adventure.closed'));
      const g: Graph = { hearts: pg.hearts, start: pg.start, goal: pg.goal, nodes: pg.nodes, links: pg.links };
      const info = pg.nodes.find((x) => x.n === node);
      if (!info) throw new Error(t('adventure.notFound'));
      const name = info.name ?? t('adventure.course');
      const names = new Map(pg.nodes.flatMap((x) => (x.name ? [[x.n, x.name] as const] : [])));
      if (who === 0) {
        const run = guestRun(id, pg.ver, g);
        if (!run || !run.open.includes(node)) return navigate(back, true);
        const def = await loadStage(info.stage);
        return setS({ def, node, name, names, run, g, ver: pg.ver, tok: null, seed: (Math.random() * 2 ** 31) | 0, t0: Date.now(), back });
      }
      const open = test ? v.you?.test : v.you?.run;
      /* (a try from a page that went, kept in this tab or still open on World: the map settles it first, World saying
         what it cost; a reload here never starts a new try by itself) */
      if (!open || open.state !== 'on' || !open.open.includes(node) || open.trying !== undefined || keptTry(id)) return navigate(back, true);
      /* (the course first, then the token: the try's clock starts with the token, and the room is made at once on it) */
      const def0 = await loadStage(info.stage);
      /* The map played is the one the token's hash names, the one World replays the keys on. The copy held here can be
         an older one (a built-in changed by an update stays in the browser's cache for an hour): then the map is asked
         by that hash. When World has changed it again since the token, the try is closed (World charges nothing for a
         course it changed) and one more token asked. */
      let tok!: TryToken, def!: MapDef;
      for (let i = 0; ; i++) {
        tok = await askTry(open.id, node);
        const held = tok.stage === info.stage ? def0 : await loadStage(tok.stage);
        const exact = mapHash(held) === tok.hash ? held : await loadStage(`${tok.stage}?h=${tok.hash}`).catch((e: { data?: { code?: string } }) => {
          /* (only World's "not that map any more"; any other failure is the page's error) */
          if (e?.data?.code !== 'hash') throw e;
          return null;
        });
        if (exact) {
          def = exact;
          break;
        }
        await sendLeft(tok.run.id, { token: tok.token }).catch(() => {});
        if (i >= 1) throw new Error(t('adventure.error'));
      }
      keepTry(id, { rid: tok.run.id, node, hearts: tok.run.hearts, token: tok.token });
      setS({ def, node, name, names, run: fromServer(tok.run, g.hearts), g, ver: pg.ver, tok, seed: tok.seed, t0: tok.t0, back });
    })().catch((e: Error) => {
      const r = runOf(e);
      if (r) return navigate(back, true);
      setErr(e.message || t('adventure.error'));
    });
  }, [id, who]);
  if (err) {
    return (
      <div className="page narrow center-page">
        <div className="panel avn-empty" role="alert"><p>{err}</p><button type="button" className="btn" onClick={() => navigate(mapUrl(id, new URLSearchParams(location.search).get('test') === '1'), true)}>{t('adventure.backMap')}</button></div>
      </div>
    );
  }
  if (!s) return <div className="page narrow center-page" aria-busy="true" />;
  return <Course id={id} s={s} />;
}
