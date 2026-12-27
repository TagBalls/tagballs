/* Watch a saved match with the game's own renderer: play, pause, seek, speed, follow anyone or move freely, zoom,
 the scoreboard and chat as they were at that moment. Everything comes from the replay in this browser. */
import { BotTag } from '../ui/botTag';
import { Fragment, useCallback, useEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from 'react';
import { PHYS, PUCK_ID, TEAM_BLUE, TEAM_RED, TEAM_SPEC, TICK_RATE, teamName, type Team } from '../../shared/constants';
import { stateTeams, teamIds, teamScore } from '../../shared/fourTeams';
import { BF_ALIVE, BF_INVIS, usesReservedName, type GameEvent, type PlayerInfo } from '../../shared/protocol';
import { MODE_LABEL } from '../../shared/map';
import type { BallView } from '../game/client';
import { COLORS, Renderer, setBackdrop, setPack, teamColor } from '../game/render';
import { setMapDeco } from '../game/wallDeco';
import { crowdSfx, isMuted, overtimeStart, playHorn, preloadClips, replayBus, sfx, soundCanPlay, soundRunning, soundStream } from '../game/sound';
import { ReplayCursor, hasSound, playCall, soundOf, type SoundCall, type SoundEnv, type SoundOut } from '../game/replaySound';
import { capFeel } from '../game/capCheer';
import { VideoRecorder, canExportVideoFast, canSaveVideo, saveBlob, videoName, type Overlay } from '../game/replayVideo';
import type { FastExport } from '../game/videoExport';
import { LineupGate } from '../game/eggLineup';
import { Replay, ReplayError, getReplayFile, getReplayMeta, replayKind, type ReplayMeta } from '../game/replay';
import { DECODE_OWN } from '../../shared/replayFrame';
import { padView } from '../../shared/simData/items';
import { WhatsThis } from '../game/whatsThis';
import { physFor, powerupsFor, timingFor } from '../../shared/rules';
import { flagMarksOn } from '../../shared/flagMarks';
import { timersShown } from '../game/respawnTimers';
import { routeHinter } from '../game/portalRoute';
import { lifeSpotsShown } from '../../shared/lives';
import { tiltDraw } from '../game/tiltArt';
import { replayFxPrefs } from '../lib/replayFxPrefs';
import type { ReplayParity } from '../game/replayParity';
import { replayAbView } from '../game/replayAbil';
import { resetAbilityArt } from '../game/abilityArt';
import { itemPadsOf, readHeld } from '../../shared/simData/items';
import { getSettings, labelScaleOf, setSettings, useSettings } from '../lib/settings';
import { useMe } from '../lib/me';
import { ownedNow } from '../lib/owned';
import { drawnPack } from '../lib/packOpen';
import { navigate } from '../lib/router';
import { isHiddenPlayer, useIgnores } from '../lib/ignore';

import { tossSeed } from '../game/eggToss';
import { layerView } from '../../shared/mapLayers';
import { sizeOf } from '../../shared/simData/powers';
import { isHornMuted } from '../lib/hornMute';
import { Flair, fmtDuration, Link } from '../ui/bits';
import { PlusMark } from '../ui/storebits';
import { StatsTable } from '../ui/statsTable';
import { statCols } from '../game/statCols';
import { eggLiveCell } from '../game/eggStats';
import { ShareReplay } from '../ui/replayShare';
import { fxOff, hoverInfoOn, othersPetsMode, viewSettings } from '../lib/visualToggles';
import { QuickLine, foldQuick, quickOf } from '../ui/quickChat';
import type { QuickLineLike } from '../../shared/quickChat';
import '../game/game.css';
import '../game/replay.css';
import { VIEW_LABEL, VIEW_ORDER, VIEW_SHORT, VIEW_TINY, View3DHost, type ViewSetting } from '../game/view3d/host';
import { EscHint, cursorHidden } from '../game/escHint';
import { Heading } from '../game/view3d/heading';
import { CamInput, camParams, orbit, panWorld } from '../game/view3d/orbit';
import { CAM3D_MORE_LIVE } from '../game/view3d/cam3dLive';
import { MouseLook, SmoothFollow, chaseLookPitch, lookOn, lookTiltAngle } from '../game/view3d/cam3dMore';
import { CamWidget } from '../game/view3d/CamWidget';
import type { View3DMode } from '../game/view3d/view3d';
import { Clean } from '../lib/cleanText';
import { ghostsAt, lookPlayers, playRange, respawnSpans, type ReplayPlay } from '../game/replayExtras';
import { dragRange, lastRange } from '../game/replayCut';

import type { MadeClip } from '../game/clipBuffer';

import { puckView, replayEggDraw } from '../game/replayModes';
import { markPortalEntry } from '../game/portalTimer';
import { fxEvents, isDerived } from '../game/replayTrips';
import { finiteEv, replayEventFx } from '../game/replayFx';
import { clearRangeFlashes } from '../game/rangeRings';

import { ReplayPaths, getPathMode, nextPathMode, onPathMode, pathTicks, setPathMode, type PathMode, type PathsInput } from '../game/replayPaths';
import { t as tr } from '../../i18n/t/game';
import { placeDock } from '../lib/cornerDock';
import { FX_MAX_SPEED, SKIP_LONG, SKIP_SHORT, SPEEDS, frameStep, nextSpeed, skipTo, speedLabel } from '../game/replayTools';
import { PEN_WIDTHS, ReplayPen, type PenAnchor, type PenTool, type PenView } from '../game/replayPen';
import { fullScreenOk, isFullScreen, leaveFullScreen, toggleFullScreen, useFullScreen } from '../lib/fullScreen';

/* the pen's colours: both teams' (as this pack draws them), white and yellow */
type PenColor = 'red' | 'blue' | 'white' | 'yellow';
const PEN_COLORS: PenColor[] = ['red', 'blue', 'white', 'yellow'];
const penColor = (k: PenColor) => (k === 'red' ? teamColor(TEAM_RED) : k === 'blue' ? teamColor(TEAM_BLUE) : k === 'white' ? '#ffffff' : COLORS.yellow);
/* what a recorded event's sound plays on (game/replaySound.ts playCall) */
const SOUND_OUT: SoundOut = { sfx, crowdSfx, playHorn, overtimeStart, emote: (near) => sfx.emote(near), funSound: undefined, spray: (near) => undefined, egg: (part, near) => void undefined };
/* a clip (pages/ClipView.tsx) loops: its last frame held this long, then from the start */
const LOOP_HOLD_MS = 1000;
/* a clip's own mute, this browser's (the Sound chip; the game's volume and mute apply as well) */
const CLIP_MUTE_KEY = 'tb:clip-muted';
const clipMutedSaved = () => {
  try {
    return localStorage.getItem(CLIP_MUTE_KEY) === '1';
  } catch {
    return false;
  }
};
const ZOOM_MIN = 0.3, ZOOM_MAX = 2.6;
/* Save video: the default range is this long, before the point you're at */
const CLIP = 30 * TICK_RATE;

/* an export drawn faster than real time (game/videoExport.ts): the range, how far it is, and a way to stop it */
interface ExportJob {
  from: number;
  to: number;
  cancelled: boolean;
  /* Paths as they were when the export began: the video keeps them, on or off, whatever is pressed meanwhile */
  paths: PathMode;
}
/* the export's frame rate: the game's own */
const EXPORT_FPS = 60;

/* a video being recorded: playback runs from `from` to `to` in real time */
interface VideoJob {
  from: number;
  to: number;
  rec: VideoRecorder;
  /* recording has started (after the jump to `from` is drawn) */
  live: boolean;
  sound: { stop: () => void } | null;
  /* the speed to go back to */
  speed: number;
  /* Paths as they were when recording began */
  paths: PathMode;
}

/* the score and clock for the video, as the HTML score bar shows them */
function overlayAt(st: ReturnType<Replay['stateAt']>, t: number): Overlay {
  const remaining = st.phaseEnds ? st.phaseEnds - t : 0;
  const clock = st.phase === 'playing' && st.clutch ? 'Clutch time' : st.phase === 'playing' ? fmtDuration(remaining) : st.phase === 'overtime' ? 'Overtime' : st.phase === 'countdown' ? 'Starting' : st.phase === 'warmup' ? 'Warmup' : st.phase === 'ended' ? 'Final' : '';
  return { red: st.score[0], blue: st.score[1], clock, hurry: st.phase === 'playing' && remaining <= 10 * TICK_RATE, colors: { red: COLORS.red, blue: COLORS.blue } };
}

export default function ReplayView({ id }: { id: string }) {
  const [data, setData] = useState<{ replay: Replay; meta: ReplayMeta } | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    let dead = false;
    (async () => {
      try {
        const [meta, file] = await Promise.all([getReplayMeta(id), getReplayFile(id)]);
        if (!meta || !file) throw new ReplayError('This replay isn’t saved in this browser.');
        /* (the player's own list: their own long games open; imports were held to the file cap when they came in) */
        const replay = await Replay.open(file, DECODE_OWN);
        if (!dead) setData({ replay, meta });
      } catch (e) {
        if (!dead) setErr(e instanceof ReplayError ? e.message : 'This replay couldn’t be opened.');
      }
    })();
    return () => {
      dead = true;
    };
  }, [id]);
  if (err || !data) {
    return (
      <div className="play rv">
        <div className="rv-msg">
          {err ? <p>{err}</p> : <p className="muted">Loading replay</p>}
          {err && <Link to="/replays" className="btn">Replays</Link>}
        </div>
      </div>
    );
  }
  return <Viewer replay={data.replay} meta={data.meta} />;
}

/* players on a team at a moment, red then blue: the side list, number keys and [ ] go in this order */
const lineup = (players: Map<number, PlayerInfo>) =>
  [...players.values()].filter((p) => p.team > 0 && !p.spare).sort((a, b) => a.team - b.team || a.id - b.id);

interface Ctl {
  t: number;
  playing: boolean;
  speed: number;
  /* the next frame jumps here without effects or sounds */
  seekTo: number | null;
  follow: number;
  free: boolean;
  fit: boolean;
  zoom: number;
  names: boolean;
  cam: { x: number; y: number };
  /* camera and scale as last drawn, for clicks; flat: drawn in 2D (the pen keeps strokes on the map only then) */
  drawn: { x: number; y: number; S: number };
  flat: boolean;
}

/* also shows shared replays (CloudReplay.tsx): back, sub and actions replace the ✕ target, the word Replay and Share;
   onClose, when given, is what the ✕ does instead of going to `back` (pages/ClipView.tsx). clip: a clip (ClipView), which
   loops, opens silent until the browser allows sound (Sound on) and has a Sound chip of its own */
export function Viewer({ replay, meta, back = '/replays', sub = 'Replay', actions, startSpeed = 1, onClose, clip = false }: { replay: Replay; meta: ReplayMeta; back?: string; sub?: string; actions?: React.ReactNode; startSpeed?: number; onClose?: () => void; clip?: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const headRef = useRef<HTMLDivElement>(null);
  const timeRef = useRef<HTMLSpanElement>(null);
  const settings = useSettings();
  /* full screen (lib/fullScreen.ts, for this visit only): the control at the top left, Shift+F, Esc leaves it; off when
     the viewer closes */
  const fs = useFullScreen();
  useEffect(() => () => leaveFullScreen(), []);
  const me = useMe();
  const meRef = useRef(me);
  meRef.current = me;
  const [, force] = useReducer((n: number) => n + 1, 0);
  const [board, setBoard] = useState(false);
  /* Paths (game/replayPaths.ts): off, short or long, this browser's choice */
  const pathMode = useSyncExternalStore(onPathMode, getPathMode, getPathMode);
  /* more 3D camera controls (CAM3D_MORE_LIVE): the view drawing now (the camera widget), mouse look, the heading */
  const [cam3dMode, setCam3dMode] = useState<View3DMode | null>(null);
  const [mouseLook] = useState(() => new MouseLook());
  const headingRef = useRef<Heading | null>(null);
  const camHeading = useCallback(() => headingRef.current?.angle ?? 0, []);
  const camLook = useCallback(() => mouseLook, [mouseLook]);
  /* the view picked here (the View chip, B): this replay only, your game's view stays as set; null follows Settings */
  const [viewPick, setViewPick] = useState<ViewSetting | null>(null);
  const viewPickRef = useRef(viewPick);
  viewPickRef.current = viewPick;
  const [viewOpen, setViewOpen] = useState(false);
  useIgnores();
  /* Save video: the range being picked, the recording, and what happened to the last one */
  const canVideo = useMemo(() => canSaveVideo() || canExportVideoFast(), []);
  /* Export draws only the range, faster than real time; Sound (or a browser without WebCodecs) records in real time */
  const fastOk = useMemo(canExportVideoFast, []);
  const [withSound, setWithSound] = useState(false);
  const xJob = useRef<ExportJob | null>(null);
  const [xProg, setXProg] = useState<{ done: number; total: number } | null>(null);
  const runExportRef = useRef<((x: ExportJob, sink: FastExport, fps: number, onProg: (done: number, total: number) => void) => Promise<Blob>) | null>(null);
  const [vid, setVid] = useState<{ from: number; to: number; at: number } | null>(null);
  const vidJob = useRef<VideoJob | null>(null);
  const [vidMsg, setVidMsg] = useState<'' | 'saving' | 'error'>('');
  /* seconds per frame lately, for 60 or 30 fps */
  const frameDt = useRef(1 / 60);
  /* Clip (CLIPS_MORE_LIVE): the stretch being picked, its title, and the save once made (Share uses it; a change to
     the range or title makes a new one) */
  const [cut, setCut] = useState<{ from: number; to: number; title: string } | null>(null);
  const [cutDone, setCutDone] = useState<{ id: string; made: MadeClip | null; text: string; ok: boolean; sig: string } | null>(null);
  const [cutBusy, setCutBusy] = useState(false);
  /* a clip's sound: whether the browser lets this page play it (its autoplay rule: a click or key on the page first;
     'unknown' until the audio context says, a moment), this browser's mute, and whether the clip has anything to hear */
  const [snd, setSnd] = useState<'ok' | 'locked' | 'unknown'>(() => (!clip || soundRunning() ? 'ok' : 'unknown'));
  const soundOkRef = useRef(snd === 'ok');
  soundOkRef.current = snd === 'ok';
  const [clipMuted, setClipMuted] = useState(() => clip && clipMutedSaved());
  const clipMutedRef = useRef(clipMuted);
  clipMutedRef.current = clipMuted;
  const audible = useMemo(() => hasSound(replay.events, replay.states), [replay]);
  const [bus] = useState(replayBus);

  const ctl = useRef<Ctl | null>(null);
  if (!ctl.current) {
    const first = lineup(replay.playersAt(replay.start));
    const you = first.find((p) => p.id === replay.header.you);
    const follow = (you ?? first[0])?.id ?? 0;
    const b0 = replay.frames[0].balls.get(follow);
    ctl.current = {
      t: replay.start, playing: true, speed: startSpeed, seekTo: null, follow, free: false, fit: false,
      zoom: getSettings().zoom, names: getSettings().showNames,
      cam: { x: b0?.x ?? replay.map.w / 2, y: b0?.y ?? replay.map.h / 2 }, drawn: { x: 0, y: 0, S: 40 }, flat: true,
    };
  }
  const c = ctl.current;
  const len = Math.max(1, replay.last - replay.start);
  /* REPLAY_PLUS_LIVE: respawn outlines and the game's highlights, worked out from the recording (game/replayExtras.ts) */
  const spans = useMemo(() => respawnSpans(replay.events, replay.last), [replay]);
  const plays = useMemo(() => ([]), [replay]);
  const [looksOpen, setLooksOpen] = useState(false);
  /* the Effects menu's own switches (lib/replayFxPrefs.ts), and what the live game shows that the file carries
     (game/replayParity.tsx, loaded on demand: its banners render below) */
  const [fxPrefs, setFxPrefs] = useState(replayFxPrefs);
  const [parityMod, setParityMod] = useState<{ Banners: typeof import('../game/replayParity').ReplayBanners; parity: ReplayParity } | null>(null);
  /* the speed menu, the keys card, and the pen (game/replayPen.ts: its own layer over the game, mounted only while it's
     on or has strokes; strokes stay on this page, never saved or sent) */
  const [speedOpen, setSpeedOpen] = useState(false);
  const [keysOpen, setKeysOpen] = useState(false);
  const [pen] = useState(() => new ReplayPen());
  pen.onChange = force;
  const [penOn, setPenOn] = useState(false);
  const [penMore, setPenMore] = useState(false);
  const [penOpt, setPenOpt] = useState<{ tool: PenTool; color: PenColor; width: number; anchor: PenAnchor; keep: boolean }>({ tool: 'pen', color: 'yellow', width: PEN_WIDTHS[0], anchor: 'map', keep: false });
  const penLayer = useCallback((el: HTMLCanvasElement | null) => pen.attach(el), [pen]);
  const togglePen = () => {
    setPenOn((on) => !on);
    setPenMore(false);
  };
  const toggleKeys = () => setKeysOpen((o) => !o);
  /* (the pen's tools make the bar taller: the corner's button moves above it now, not at its next check) */
  useEffect(() => {
    placeDock();
  }, [penOn]);
  const speedBy = (dir: 1 | -1) => {
    c.speed = nextSpeed(c.speed, dir);
    force();
  };
  /* , and . : one recorded frame back or on, paused */
  const stepFrame = (dir: 1 | -1) => {
    c.playing = false;
    seek(frameStep(replay.frames, c.t, dir));
  };

  const seek = (t: number) => {
    c.seekTo = Math.max(replay.start, Math.min(replay.last, t));
    c.t = c.seekTo;
    force();
  };
  const togglePlay = () => {
    if (!c.playing && c.t >= replay.last) seek(replay.start);
    c.playing = !c.playing;
    force();
  };
  /* a clip's Sound on: the click lets the browser play sound; the clip starts over with it */
  const soundOn = () => {
    sfx.unlock();
    setSnd('ok');
    soundOkRef.current = true;
    c.speed = 1;
    c.playing = true;
    seek(replay.start);
  };
  const setClipMute = (m: boolean) => {
    clipMutedRef.current = m;
    setClipMuted(m);
    try {
      if (m) localStorage.setItem(CLIP_MUTE_KEY, '1');
      else localStorage.removeItem(CLIP_MUTE_KEY);
    } catch {
      /* (storage off: this visit only) */
    }
  };
  const follow = (id: number) => {
    c.follow = id;
    c.free = false;
    c.fit = false;
    force();
  };
  const cycle = (dir: number) => {
    const ids = lineup(replay.playersAt(c.t)).map((p) => p.id);
    if (!ids.length) return;
    const i = ids.indexOf(c.follow);
    follow(ids[(i + dir + ids.length) % ids.length]);
  };
  const zoomBy = (k: number) => {
    if (c.fit) {
      c.fit = false;
      c.zoom = fitZoom.current;
    }
    c.zoom = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, c.zoom * k));
    force();
  };
  const toggleFit = () => {
    c.fit = !c.fit;
    force();
  };
  /* the view now, and a pick: third and first person ride the followed ball, so a free or whole-map camera follows again */
  const viewNow = (): ViewSetting => (replay.map.gravity ? '2d' : viewPickRef.current ?? getSettings().view3d ?? '2d');
  const pickView = (v: ViewSetting) => {
    viewPickRef.current = v;
    setViewPick(v);
    if ((v === 'chase' || v === 'first') && (c.free || c.fit)) {
      c.free = false;
      c.fit = false;
    }
    force();
  };
  const fitZoom = useRef(1);

  /* Save video */
  const lastClip = (at: number) => {
    let from = Math.max(replay.start, at - CLIP), to = at;
    if (to - from < TICK_RATE) to = Math.min(replay.last, from + CLIP);
    return { from, to, at };
  };
  const openCut = () => {
    c.playing = false;
    setVid(null);
    setCutDone(null);
    setCut({ ...lastRange(c.t, replay.start, replay.last), title: '' });
  };
  /* Clip this (a highlight): the handles around the play, its title */
  const clipPlay = (p: ReplayPlay) => {
    c.playing = false;
    setVid(null);
    setCutDone(null);
    const r = playRange(p, replay.start, replay.last);
    setCut({ ...r, title: p.title });
    seek(r.from);
  };
  const cutSig = (k: { from: number; to: number; title: string }) => `${Math.round(k.from)} ${Math.round(k.to)} ${k.title.trim()}`;
  /* saves the clip (once per range and title) and says where it went */
  const saveCut = async (): Promise<{ id: string; made: MadeClip } | null> => null;
  const cutEdge = (edge: 'from' | 'to') => ({
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      e.stopPropagation();
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
      if (!e.currentTarget.hasPointerCapture(e.pointerId) || !cut) return;
      const r = e.currentTarget.parentElement!.getBoundingClientRect();
      const tk = replay.start + Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * len;
      const next = { ...cut, ...dragRange(cut, edge, tk, replay.start, replay.last) };
      setCut(next);
      seek(edge === 'from' ? next.from : next.to);
    },
  });
  const openVideo = () => {
    setCut(null);
    c.playing = false;
    setVidMsg('');
    setVid(lastClip(c.t));
  };
  /* Export: only the range, drawn as fast as the encoder takes it, then saved; the real-time recorder where it can't */
  const startExport = async () => {
    if (!vid || vidJob.current || xJob.current) return;
    const range = vid;
    const x: ExportJob = { from: range.from, to: range.to, cancelled: false, paths: getPathMode() };
    xJob.current = x;
    const was = { t: c.t, speed: c.speed };
    c.playing = false;
    setVid(null);
    setVidMsg('');
    setXProg({ done: 0, total: 1 });
    let sink: FastExport | null = null;
    try {
      const m = await import('../game/videoExport');
      const canvas = canvasRef.current!;
      sink = await m.fastExport(canvas.width, canvas.height, EXPORT_FPS);
      if (!sink || !runExportRef.current) {
        /* no encoder for this browser after all: the real-time recorder */
        xJob.current = null;
        setXProg(null);
        if (canSaveVideo()) startVideo(range);
        else setVidMsg('error');
        return;
      }
      const blob = await runExportRef.current(x, sink, EXPORT_FPS, (done, total) => setXProg({ done, total }));
      if (!x.cancelled) saveBlob(blob, videoName(meta.mapName, meta.date, sink.ext));
    } catch {
      sink?.cancel();
      if (!x.cancelled) setVidMsg('error');
    } finally {
      if (xJob.current === x) {
        xJob.current = null;
        setXProg(null);
        /* back where the playhead was */
        c.speed = was.speed;
        c.playing = false;
        seek(was.t);
      }
    }
  };
  const cancelExport = () => {
    const x = xJob.current;
    if (x) x.cancelled = true;
  };
  const startVideo = (range = vid) => {
    if (!range || vidJob.current) return;
    const vid = range;
    const sound = soundStream();
    let rec: VideoRecorder;
    try {
      rec = new VideoRecorder(canvasRef.current!, frameDt.current < 1 / 50 ? 60 : 30, sound?.stream ?? null);
    } catch {
      sound?.stop();
      setVid(null);
      setVidMsg('error');
      return;
    }
    vidJob.current = { from: vid.from, to: vid.to, rec, live: false, sound, speed: c.speed, paths: getPathMode() };
    c.speed = 1;
    c.playing = true;
    setVid(null);
    seek(vid.from);
  };
  const endVideo = (save: boolean) => {
    const j = vidJob.current;
    if (!j) return;
    vidJob.current = null;
    j.sound?.stop();
    c.playing = false;
    c.speed = j.speed;
    force();
    if (!save) {
      j.rec.cancel();
      return;
    }
    setVidMsg('saving');
    j.rec.stop().then(
      (blob) => {
        if (!blob.size) throw new Error('empty');
        saveBlob(blob, videoName(meta.mapName, meta.date, j.rec.format.ext));
        setVidMsg('');
      },
      () => setVidMsg('error'),
    ).catch(() => setVidMsg('error'));
  };
  const dragEdge = (edge: 'from' | 'to') => ({
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      e.stopPropagation();
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
      if (!e.currentTarget.hasPointerCapture(e.pointerId) || !vid) return;
      const r = e.currentTarget.parentElement!.getBoundingClientRect();
      const tk = replay.start + Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * len;
      const next = edge === 'from' ? { ...vid, from: Math.min(tk, vid.to - TICK_RATE) } : { ...vid, to: Math.max(tk, vid.from + TICK_RATE) };
      next.from = Math.max(replay.start, next.from);
      next.to = Math.min(replay.last, next.to);
      setVid(next);
      seek(edge === 'from' ? next.from : next.to);
    },
  });

  /* C: the Clip panel open or shut */
  const toggleCut = () => (cut ? setCut(null) : openCut());
  const ctlFns = useRef({ seek, togglePlay, follow, cycle, zoomBy, toggleFit, endVideo, toggleCut, cutOpen: !!cut, cancelExport, togglePen, penOn, toggleKeys, keysOpen, speedBy, stepFrame, speedOpen, closeSpeed: () => setSpeedOpen(false) });
  ctlFns.current = { seek, togglePlay, follow, cycle, zoomBy, toggleFit, endVideo, toggleCut, cutOpen: !!cut, cancelExport, togglePen, penOn, toggleKeys, keysOpen, speedBy, stepFrame, speedOpen, closeSpeed: () => setSpeedOpen(false) };

  /* the render loop, input */
  useEffect(() => {
    const canvas = canvasRef.current!;
    const renderer = new Renderer(canvas);
    renderer.setMap(replay.map);
    /* 3D views (game/view3d; Settings > Display > View, or the View chip here): Third person and First person ride the ball
       you follow (the free and whole-map cameras use Tilted for them); Free camera orbits the ball you follow or the free
       spot; side-view maps and saving a video stay 2D */
    const v3 = new View3DHost(canvas, renderer, () => {});
    /* the live game's looks and banners the viewer adds from the file (game/replayParity.tsx), once it has loaded */
    let parity: ReplayParity | null = null, gone = false;
    void import('../game/replayParity').then((m) => {
      if (gone) return;
      parity = new m.ReplayParity({
        replay, renderer, host: () => canvas.parentElement, players: () => playersNow(), teamOf: (id) => teamOf(id), pov: () => pov() ?? TEAM_SPEC,
        follow: () => (c.free ? -1 : c.follow), emotes: () => replayFxPrefs().emotes, banners: () => replayFxPrefs().banners,
      });
      parity.jump(c.t);
      setParityMod({ Banners: m.ReplayBanners, parity });
    }, () => {});
    /* the room's hole reach (rules.ts physFor), kept per room */
    let reachOf: unknown = null, holeReach: number | undefined;
    /* portal picks (render.ts routeHint), as the live page draws them */
    const routeHintFor = routeHinter();
    /* (dev: the last frame's draw input, for scripts/replay-parity-e2e.mjs) */
    let lastDin: unknown = null;
    /* What's this on hover (game/whatsThis.ts): the games' switch (Settings > Screen) */
    const whatsThis = new WhatsThis(canvas, renderer, { you: () => (c.free ? -1 : c.follow), timing: () => timingFor(replay.roomAt(c.t).settings.rules) }, () => hoverInfoOn(getSettings(), false));
    const heading = new Heading();
    headingRef.current = heading;
    let headFor = -1;
    /* Tilted's smooth follow that leads a little (CAM3D_MORE_LIVE, cam3dMore.ts), and whether it drove the last frame */
    const smooth = new SmoothFollow();
    let smoothOn = false;
    let shown3d: View3DMode | null = null;
    /* the 3D view drawing now; right or middle drag turns the free camera (orbit) and looks round in third person */
    let active3d: 'top' | 'tilted' | 'chase' | 'first' | 'manual' | null = null;
    const camInput = new CamInput(canvas, { mode: () => active3d });
    /* css px per tile at zoom 1, for this window */
    let base = 40;
    /* the canvas's size in CSS px (the pen's layer covers the same box) */
    let cssW = 0, cssH = 0;
    const onResize = () => {
      renderer.zoom = 1;
      renderer.resize();
      base = renderer.scale;
      const r = canvas.getBoundingClientRect();
      cssW = r.width;
      cssH = r.height;
      fitZoom.current = Math.min(r.width / (replay.map.w * base), r.height / (replay.map.h * base)) * 0.94;
    };
    onResize();
    const ro = new ResizeObserver(onResize);
    ro.observe(canvas);
    preloadClips();

    let raf = 0;
    let last = performance.now();
    /* the events as the playhead moves, each once (game/replaySound.ts) */
    /* (the file's events; a file with no portal event, the trips its frames show too: game/replayTrips.ts) */
    const cursor = new ReplayCursor(fxEvents(replay), (t) => replay.stateAt(t));
    cursor.jump(c.t);
    let lastUi = 0;
    /* a clip's loop: when its last frame was reached (0: not there) */
    let endAt = 0;
    let balls: BallView[] = [];
    let byId = new Map<number, BallView>();
    /* the playhead at the last frame (Replay.dashesBetween) */
    let dashT = c.t;
    const lastSeen = new Map<number, BallView>();
    const keys = new Set<string>();

    const playersNow = () => {
      const p = replay.playersAt(c.t);
      const st = getSettings(), pets = othersPetsMode(st) === 'always', you = replay.header.you;
      return lookPlayers(p, { skins: true, trails: true, pets, you });
    };
    /* respawn outlines from the recording, set each frame (REPLAY_PLUS_LIVE): right at any speed, paused and after a seek */
    const shownGhosts = new Set<number>();
    const syncGhosts = () => {
      const now = new Set<number>();
      for (const g of ghostsAt(spans, c.t)) {
        now.add(g.id);
        renderer.ghostAt(g.id, g.x, g.y, teamOf(g.id), g.l, ((c.t - g.from) / TICK_RATE) * 1000);
      }
      for (const id of shownGhosts) if (!now.has(id)) renderer.clearGhost(id);
      shownGhosts.clear();
      for (const id of now) shownGhosts.add(id);
    };
    const teamOf = (id: number) => playersNow().get(id)?.team ?? 0;
    const fxShown = (id: number) => getSettings().showEmotes !== false && !isHiddenPlayer(playersNow().get(id));
    const tauntFx = (id: number) => fxShown(id) && (id === replay.header.you || getSettings().showTaunts !== false);
    const near = (x: number, y: number) => Math.max(0.15, Math.min(1, 1 - Math.hypot(x - c.drawn.x, y - c.drawn.y) / 22));
    const pov = () => (c.follow && teamOf(c.follow)) || replay.header.team;
    /* what the sounds need to know (game/replaySound.ts soundOf) */
    const env: SoundEnv = {
      near, teamOf, pov: () => pov() ?? TEAM_SPEC, you: () => (c.free ? replay.header.you : c.follow),
      ball: (id, orLast) => byId.get(id) ?? (orLast ? lastSeen.get(id) : undefined),
      feature: (i) => replay.map.features[i],
      player: (id) => playersNow().get(id),
      hidden: (id) => isHiddenPlayer(playersNow().get(id)) || isHornMuted(playersNow().get(id)),
      emotes: fxShown,
      taunts: tauntFx,
    };
    /* (dev: scripts/clip-sound-e2e.mjs reads what was played) */
    const heard: { tick: number; k: SoundCall['k'] }[] = [];
    const hear = (call: SoundCall | null, tick: number) => {
      if (!call) return;
      bus.play(() => playCall(call, SOUND_OUT));
      if (import.meta.env.DEV) heard.push({ tick, k: call.k });
    };
    renderer.eggs.onLand = (x, y) => hear({ k: 'egg', part: 'splat', near: near(x, y) }, Math.round(c.t));
    /* after a jump: no effects in flight, and the respawn outlines that should be showing now */
    /* a respawn outline's wait in real ms (the server gives it for a long overtime respawn), at this speed */
    const ghostWait = (ev: Extract<GameEvent, { k: 'spawnAt' }>) => (ev.at ? ((ev.at - c.t) / TICK_RATE) * 1000 / Math.max(0.1, c.speed || 1) : undefined);
    const resync = () => {
      renderer.clearEffects();
      parity?.jump(c.t);
      /* (the ropes and snaps the ability art keeps: game/abilityArt.ts) */
      resetAbilityArt();
      /* (and the portal puffs and reach flashes in flight) */
      renderer.clouds.list.length = 0;
      clearRangeFlashes();
      for (const p of replay.playersAt(c.t).keys()) renderer.clearGhost(p);
      /* (back far enough for a long overtime respawn's outline) */
      const from = replay.eventAfter(c.t - 30 * TICK_RATE);
      const ghosts = new Map<number, { g: Extract<GameEvent, { k: 'spawnAt' }>; tick: number }>();
      for (let i = from; i < replay.events.length && replay.events[i].tick <= c.t; i++) {
        const ev = replay.events[i].ev;
        if (ev.k === 'spawnAt') ghosts.set(ev.id, { g: ev, tick: replay.events[i].tick });
        else if (ev.k === 'spawn') ghosts.delete(ev.id);
      }
      for (const { g, tick } of ghosts.values()) {
        /* (one from longer ago than a usual respawn only when the server said the wait is longer) */
        if (g.at ? g.at <= c.t : c.t - tick > 3 * TICK_RATE) continue;
        renderer.ghost(g.id, g.x, g.y, teamOf(g.id), g.l, ghostWait(g));
      }
      cursor.jump(c.t);
      /* (nothing from before the jump rings on) */
      bus.cut();
    };

    const apply = (ev: GameEvent, sound: boolean, tick: number) => {
      const reduce = viewSettings(getSettings()).reduceEffects;
      const players = playersNow();
      /* (a file's event with no real spot: nothing, seen or heard) */
      if (!finiteEv(ev)) return;
      /* (a trip worked out from the frames is seen, not heard) */
      if (sound && !isDerived(ev)) hear(soundOf(ev, env), tick);
      /* (what events build up: oil, checkpoints, take counts, cap counts; at any speed) */
      parity?.state(ev, tick);
      if (c.playing && c.speed > FX_MAX_SPEED && ev.k !== 'spawnAt' && ev.k !== 'spray' && ev.k !== 'portal') {
        if (ev.k === 'spawn') renderer.clearGhost(ev.id);
        return;
      }
      /* (Effects > Emotes and horns) */
      const emotesOn = replayFxPrefs().emotes;
      parity?.event(ev, tick, reduce);
      switch (ev.k) {
        case 'spawnAt':
          renderer.ghost(ev.id, ev.x, ev.y, teamOf(ev.id), ev.l, ghostWait(ev));
          break;
        case 'spawn':
          renderer.clearGhost(ev.id);
          renderer.spawned(ev.id, players.get(ev.id)?.spawn, reduce);
          break;
        case 'spray':
          break;
        case 'pop': {
          const b = byId.get(ev.id) ?? lastSeen.get(ev.id);
          if (b) {
            renderer.splat(b.x, b.y, teamColor(teamOf(ev.id)), reduce, players.get(ev.id)?.pop, players.get(ev.id)?.splat, b.vx, b.vy);
          }
          break;
        }
        case 'grab': {
          const f = replay.map.features[ev.flag];
          const ft = f?.team ?? 0;
          if (f && !reduce) renderer.ring(f.cx, f.cy, 1.6, ft ? (ft === TEAM_RED ? COLORS.red : COLORS.blue) : COLORS.yellow, 0.5, 0.1);
          break;
        }
        case 'cap': {
          const b = byId.get(ev.id);
          /* (as in play, from the team the replay is watched for: game/capCheer.ts) */
          const feel = capFeel({ id: ev.id, team: ev.team, you: -1, myTeam: pov() ?? TEAM_SPEC, noTeams: false });
          if (b && !reduce && feel.celebrate) renderer.celebrate(b.x, b.y, ev.team, players.get(ev.id)?.celeb ?? 'confetti', ev.id);
          break;
        }
        case 'boost':
          renderer.trail(ev.id, 500, performance.now());
          break;
        case 'kick':
          /* a kick of the big ball (shared/kick.ts), as in play */
          renderer.ring(ev.bx, ev.by, (byId.get(PUCK_ID)?.r ?? PHYS.puckRadius) + 0.45 + 0.4 * ev.s, '#ffffff', 0.3, 0.09);
          if (!reduce) renderer.burst(ev.x, ev.y, '#f2efe6', 10 + Math.round(10 * ev.s), 3 + 4 * ev.s);
          break;
        case 'horn':
          if (!emotesOn || isHiddenPlayer(players.get(ev.id))) break;
          renderer.honk(ev.id);
          break;
        case 'emote':
          if (emotesOn && fxShown(ev.id)) renderer.emote(ev.id, ev.e);
          break;
        case 'fun':
          /* (a file can come from anyone: only a known key, a number for the target) */
          break;
        case 'eggToss': {
          /* the egg toss (shared/eggToss.ts) as in play: its flight worked out from the event, leaving at its tick */
          if (!tauntFx(ev.id) || !emotesOn || ![ev.x, ev.y, ev.a, ev.at].every(Number.isFinite)) break;
          const eb = byId.get(ev.id);
          const wait = Math.max(0, Math.min(300, (((ev.at - c.t) / TICK_RATE) * 1000) / Math.max(0.1, c.speed || 1)));
          renderer.eggs.toss(layerView(replay.map, eb?.fl ?? 0), ev.id, ev.x, ev.y, ev.a, performance.now() + wait, tossSeed(ev.id, ev.at), PHYS.ballRadius * (eb ? sizeOf(eb.flags) : 1));
          break;
        }
        case 'portal':
          markPortalEntry(ev.from, ev.to);
          /* (the puffs: not above 4x, as the other bursts) */
          if (!(c.playing && c.speed > FX_MAX_SPEED)) fxOf(ev, tick, reduce);
          break;
        default:
          /* the game's other one-off looks: blasts at their reach, powerups' moments, swaps (game/replayFx.ts) */
          fxOf(ev, tick, reduce);
      }
    };
    const fxOf = (ev: GameEvent, tick: number, reduce: boolean) =>
      replayEventFx(ev, {
        renderer, map: replay.map, reduce, teamOf, puWords: getSettings().puWords !== false,
        ball: (id) => byId.get(id),
        before: (id) => replay.ballsAt(Math.max(replay.start, tick - 1)).find((b) => b.id === id),
      });

    /* an export is drawing its own frames (runExport below): the screen's loop waits */
    let exporting = false;
    /* Paths: one drawer and one input for the replay's life, refilled each frame (nothing made per frame) */
    const paths = new ReplayPaths();
    let exportPaths: PathMode = 'off';
    let pathPlayers = replay.playersAt(c.t);
    const pathIn: PathsInput = {
      frames: replay.frames, t: c.t, window: 0, balls: [], radius: PHYS.ballRadius,
      color: (id) => {
        const p = pathPlayers.get(id);
        return p && p.team > 0 ? teamColor(p.team) : null;
      },
    };
    const drawPaths = (ctx: CanvasRenderingContext2D) => paths.draw(ctx, pathIn);
    /* (the mode the last frame drew with, for scripts/replay-paths-e2e.mjs) */
    let pathsDrawn: PathMode = 'off';
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      if (exporting) return;
      frameDt.current += (dt - frameDt.current) * 0.05;
      step(now, dt, false);
    };
    /* one frame at `now`, `dt` seconds after the last; `quiet`: an export's (no sounds, no page updates) */
    const step = (now: number, dt: number, quiet: boolean) => {
      let jumped = false;
      if (c.seekTo !== null) {
        c.t = c.seekTo;
        c.seekTo = null;
        jumped = true;
      } else if (c.playing) {
        c.t += dt * TICK_RATE * c.speed;
        if (c.t >= replay.last) {
          c.t = replay.last;
          /* a clip loops (not while a video records or exports): its last frame a moment, then a clean jump to the start */
          if (clip && !quiet && !vidJob.current) {
            if (!endAt) endAt = now;
            else if (now - endAt >= LOOP_HOLD_MS) {
              endAt = 0;
              c.t = replay.start;
              jumped = true;
            }
          } else {
            c.playing = false;
            lastUi = 0;
          }
        }
      }
      if (c.t < replay.last) endAt = 0;
      /* (the rally ball at its map's size: game/replayModes.ts) */
      balls = replay.ballsAt(c.t).map((b) => puckView(b, replay.map.def));
      byId = new Map(balls.map((b) => [b.id, b]));
      for (const b of balls) if (b.flags & BF_ALIVE) lastSeen.set(b.id, b);
      /* a clip: silent until the browser allows sound, and while muted here (a video recording with Sound hears it) */
      const clipHears = !clip || (soundOkRef.current && (!clipMutedRef.current || !!vidJob.current?.sound));
      bus.setOn(clipHears);
      if (jumped) resync();
      else {
        const sound = !quiet && c.playing && c.speed === 1 && !document.hidden && clipHears;
        cursor.advance(c.t, (ev, tick) => apply(ev, sound, tick), (cue) => sound && hear(cue, c.t));
        /* each Dash played through, as the game draws it (dashFx.ts; a format 2 file's dash rests) */
        replay.dashesBetween(dashT, c.t);
      }
      dashT = c.t;

      /* camera; what's drawn is your settings with Fast mode on top (lib/visualToggles.ts viewSettings) */
      const s = viewSettings(getSettings());
      renderer.setFast(!!s.fastMode);
      renderer.setMapArt(s.showMapArt !== false);
      renderer.setMapHints(s.showMapHints !== false);
      if (keys.size) {
        const sp = (18 / Math.max(0.5, c.zoom)) * dt;
        /* (the manual camera pans the way it faces) */
        const w = panWorld(((keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0)) * sp, ((keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0)) * sp, active3d === 'manual' ? orbit.yaw : -Math.PI / 2);
        c.cam.x += w.x;
        c.cam.y += w.y;
      }
      const smoothNow = CAM3D_MORE_LIVE && active3d === 'tilted' && !c.free && !c.fit;
      if (smoothNow && !smoothOn) smooth.snap(c.cam.x, c.cam.y);
      smoothOn = smoothNow;
      if (!c.free && !c.fit) {
        const tb = byId.get(c.follow);
        if (tb && tb.flags & BF_ALIVE) {
          if (jumped) {
            c.cam = { x: tb.x, y: tb.y };
            smooth.snap(tb.x, tb.y);
          } else if (smoothNow) {
            smooth.step(tb.x, tb.y, tb.vx, tb.vy, dt * Math.max(1, c.playing ? c.speed : 1));
            c.cam = { x: smooth.x, y: smooth.y };
          } else {
            const k = Math.min(1, dt * 6 * Math.max(1, c.playing ? c.speed : 1));
            c.cam = { x: c.cam.x + (tb.x - c.cam.x) * k, y: c.cam.y + (tb.y - c.cam.y) * k };
          }
        }
      }
      c.cam.x = Math.max(0, Math.min(replay.map.w, c.cam.x));
      c.cam.y = Math.max(0, Math.min(replay.map.h, c.cam.y));
      const zoom = c.fit ? fitZoom.current : c.zoom;
      /* straight to the new zoom: easing would redraw the map layer on every frame of the ease */
      const scaleNow = base * zoom;
      renderer.zoom = zoom;
      renderer.scale = scaleNow;
      const camera = c.fit ? { x: replay.map.w / 2, y: replay.map.h / 2 } : c.cam;
      c.drawn = { x: camera.x, y: camera.y, S: scaleNow };

      const st = replay.stateAt(c.t);
      const room = replay.roomAt(c.t);
      const carriers = new Map<number, number>();
      for (const f of st.flags) if (f.carrier) carriers.set(f.i, f.carrier);
      const q = s.quality ?? 'auto';
      renderer.setQuality(q === 'auto' ? 'high' : q);
      setPack(drawnPack(s.pack, meRef.current, ownedNow(meRef.current?.id)));
      setBackdrop('');
      setMapDeco({ styles: s.mapWallStyles !== false, borders: !!s.mapBorders, decor: s.showDecor !== false });
      renderer.fxOff = fxOff(s);
      
      const showKeys = s.replayKeys === true;
      /* Paths: an export or a recording keeps what was on when it began */
      const pm = exporting ? exportPaths : vidJob.current ? vidJob.current.paths : getPathMode();
      pathIn.window = pathTicks(pm);
      pathsDrawn = pm;
      if (pathIn.window) {
        pathIn.t = c.t;
        pathIn.balls = balls;
        pathPlayers = playersNow();
        pathIn.light = COLORS.light;
      }
      const view = viewNow();
      const tb3 = !c.free && !c.fit ? byId.get(c.follow) : undefined;
      if (tb3 && tb3.flags & BF_ALIVE) {
        if (tb3.id !== headFor) heading.set(Math.atan2(replay.map.h / 2 - tb3.y, replay.map.w / 2 - tb3.x));
        headFor = tb3.id;
        heading.update(tb3.vx, tb3.vy, dt * (c.playing ? Math.min(c.speed, 2) : 1));
      }
      const mode3d = view === '2d' || replay.map.gravity || vidJob.current || exporting ? null : view === 'manual' ? 'manual' : view === 'top' ? 'top' : view === 'chase' && tb3 ? 'chase' : view === 'first' && tb3 ? 'first' : 'tilted';
      orbit.tick(dt);
      /* (the live game's looks and banners from the file: take counts, shatters, chat bubbles, showboat clocks, oil) */
      const px = parity?.frame(c.t, balls, !(c.playing && c.speed > FX_MAX_SPEED), !!s.reduceEffects);
      const rules = room.settings.rules;
      if (reachOf !== room) [reachOf, holeReach] = [room, physFor(rules).holeRadius];
      const din: Parameters<Renderer['draw']>[0] = (
        {
          balls, renderTick: c.t, you: c.free ? replay.header.you : c.follow, players: playersNow(), feats: replay.featsAt(c.t), carriers, camera,
          showNames: c.names, showFlairs: s.showFlairs, showLevels: s.labelDegrees !== false, showTitles: s.labelTitles === true, showPlus: false, labelSide: s.nameSide !== false, labelScale: labelScaleOf(s), reduceEffects: s.reduceEffects, showEmotes: s.showEmotes !== false, now,
          nameAlpha: s.nameOpacity ?? 1, myNameAlpha: s.myNameOpacity ?? 1,
          flagLock: st.flagLock, flagLockSecs: room.settings.flagReset ?? 5,
          /* item pads and who holds what (shared/items.ts), from the game state */
          itemPads: st.itemPads ? padView(itemPadsOf(replay.map.def), st.itemPads, c.t) : undefined,
          itemsHeld: st.items ? readHeld(st.items) : undefined,
          /* what the room's state carries and the game draws from it: mines, sitters, tethers, hooks, guards and slings */
          mines: st.mines, sitters: st.sitters, tethers: st.tethers,
          team: st.hooks || st.guards || st.slings || st.shuffleAt ? { hooks: st.hooks, guards: st.guards, slings: st.slings, shuffleAt: st.shuffleAt } : undefined,
          /* Eggball and Frisbee: who holds it, from the recorded state (game/replayModes.ts) */
          egg: replayEggDraw(st.egg, room.mode, room.private ? room.settings.rules : undefined, c.t, teamOf, (t) => teamColor(t)),
          paths: pathIn.window ? drawPaths : undefined,
          flagMarks: flagMarksOn(rules, true),
          tilt: tiltDraw(st.tiltSw, replay.map.def),
          viewLayer: tb3 && tb3.flags & BF_ALIVE ? tb3.fl ?? 0 : undefined,
          puNext: s.puPreview !== false ? st.puNext : undefined,
          /* respawn timers (game/respawnTimers.ts): your switch, unless the game's host turned them off */
          respawnTimers: timersShown(s, rules),
          puAllowed: powerupsFor(rules, !!replay.map.gravity, replay.map.def.powerups),
          /* portal picks at a routed portal's exits, as the game showed them: team rings and turn numbers
             (game/portalRoute.ts routeHinter) */
          routeHint: routeHintFor(replay.map, rules),
          timing: timingFor(rules),
          holeReach,
          lifeOrbs: st.lives && replay.map.def.marks?.length ? lifeSpotsShown(replay.map.def, st.lives) : undefined,
          oil: px?.oil,
          showboat: px?.showboat,
          puRings: s.puRings,
          /* (your Display settings, as in play: a plain backdrop, balls turning flat) */
          plainBackdrop: !!s.plainBackground, flatSpin: s.ballSpin3d === false,
          petsStart: othersPetsMode(s) === 'start',
          hang: room.mode === 'hang' || undefined,
          phase: st.phase,
          /* abilities */
          abil: replayAbView(replay, c.t, c.free ? -1 : c.follow),
        }
      );
      if (import.meta.env.DEV) lastDin = din;
      active3d = v3.ready(mode3d) ? mode3d : null;
      c.flat = !active3d;
      /* (Show keys in 3D: the view draws them on its overlay, under each ball where it stands) */
      if (CAM3D_MORE_LIVE) {
        if (active3d !== shown3d) setCam3dMode((shown3d = active3d));
        /* mouse look lets go in another view or while saving a video */
        if (mouseLook.locked && !lookWanted()) lookFree();
      }
      /* (mouse look holding the mouse: its tilt, and no look-around on top) */
      const look3: { lookYaw?: number; lookPitch?: number } = mouseLook.locked ? { lookYaw: 0, lookPitch: mouseLook.pitch } : {};
      const cp3 = active3d ? camParams(s, active3d, replay.map, pov()) : null;
      /* (a held tilt in third person, cam3dMore.ts lookTiltAngle: the preset's elevation; the free camera here is the replay's own) */
      const tilt3 = active3d === 'chase' && cp3 ? lookTiltAngle(s, active3d) : null;
      if (tilt3 != null && cp3) look3.lookPitch = chaseLookPitch(tilt3, cp3.chaseDist, cp3.chaseUp);
      if (active3d && cp3) v3.frame(din, dt * (c.playing ? Math.min(c.speed, 2) : 1), { mode: active3d, map: replay.map, follow: tb3, heading: heading.angle, spectating: true, zoom: c.fit ? 1 : c.zoom, overview: c.fit, quality: renderer.quality, fast: !!s.fastMode, ...cp3, ...look3, ...(showKeys ? { keys: replay.keysAt(c.t) } : {}) });
      else renderer.draw(din, dt * (c.playing ? Math.min(c.speed, 2) : 1));
      whatsThis.frame(now, din, replay.map);
      /* Show keys: each ball's arrows, pressed ones lit (cloaked balls stay hidden) */
      if (showKeys && !active3d) {
        const held = replay.keysAt(c.t);
        renderer.drawKeys(balls.filter((b) => b.flags & BF_ALIVE && !(b.flags & BF_INVIS)).map((b) => ({ x: b.x, y: b.y, keys: held.get(b.id) ?? 0 })));
      }
      /* the pen's layer, only while it has strokes; it redraws only when they change, fade or the camera moves */
      if (pen.busy && !quiet) pen.frame({ x: c.drawn.x, y: c.drawn.y, S: c.drawn.S, w: cssW, h: cssH, flat: c.flat }, c.playing ? dt : 0);

      /* Save video: this frame, with the score and clock drawn on */
      const job = vidJob.current;
      if (job) {
        if (!job.live && jumped) {
          job.live = true;
          job.rec.start();
        }
        if (job.live) {
          job.rec.frame(overlayAt(st, c.t));
          if (c.t >= job.to || !c.playing) ctlFns.current.endVideo(true);
        }
      }

      /* the playhead every frame; the rest of the page a few times a second */
      const k = (c.t - replay.start) / len;
      if (headRef.current) headRef.current.style.left = `${k * 100}%`;
      if (timeRef.current) timeRef.current.textContent = `${fmtDuration(c.t - replay.start)} / ${fmtDuration(len)}`;
      if (!quiet && now - lastUi > 150) {
        lastUi = now;
        force();
      }
    };
    raf = requestAnimationFrame(frame);

    /* Export (game/videoExport.ts): every frame of the range on the export's own clock, one after another, as fast as
       the encoder takes them; a replay holds every snapshot, so each moment is drawn straight from it and nothing
       before the range is played. The renderer times its effects (splats, confetti, flags) by performance.now, so
       during each frame that clock reads the frame's own time and the effects last as long as in the game. */
    const realNow = performance.now.bind(performance);
    const atClock = (v: number | null) => {
      if (v === null) delete (performance as { now?: unknown }).now;
      else Object.defineProperty(performance, 'now', { value: () => v, configurable: true, writable: true });
    };
    runExportRef.current = async (x, sink, fps, onProg) => {
      const total = Math.max(1, Math.round(((x.to - x.from) / TICK_RATE) * fps));
      exporting = true;
      exportPaths = x.paths;
      const t0 = realNow();
      c.playing = true;
      c.speed = 1;
      c.seekTo = x.from;
      renderer.clearEffects();
      try {
        for (let k = 0; k < total;) {
          if (x.cancelled) throw new Error('cancelled');
          const slice = realNow();
          while (k < total && realNow() - slice < 30 && sink.backlog <= 8) {
            const vnow = t0 + (k * 1000) / fps;
            atClock(vnow);
            try {
              step(vnow, k === 0 ? 0 : 1 / fps, true);
            } finally {
              atClock(null);
            }
            sink.frame(canvas, overlayAt(replay.stateAt(c.t), c.t), k);
            k++;
          }
          onProg(k, total);
          await sink.drain();
          /* (the page and the progress get a turn) */
          await new Promise((r) => setTimeout(r, 0));
        }
        if (x.cancelled) throw new Error('cancelled');
        return await sink.finish();
      } finally {
        exporting = false;
        renderer.clearEffects();
        last = realNow();
      }
    };

    /* keys */
    /* when mouse look last let go (Esc frees it in the browser; that press doesn't also open the scoreboard) */
    let lookOffAt = 0;
    const onKeyDown = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      sfx.unlock();
      const f = ctlFns.current;
      const code = e.code;
      /* (a focused switch takes Space and Enter itself: the Effects menu from the keyboard) */
      if ((code === 'Space' || code === 'Enter') && el?.closest?.('[role=switch]')) return;
      /* (F is the free camera: Shift+F; Esc leaves full screen before anything else, as the browser's own Esc does) */
      if (code === 'KeyF' && e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) { if (!e.repeat && fullScreenOk()) toggleFullScreen(false); return; }
      if (code === 'Escape' && isFullScreen()) { toggleFullScreen(false); return; }
      /* recording a video: playback can't be paused or moved, Esc cancels */
      if (xJob.current) {
        if (code === 'Escape') { f.cancelExport(); return; }
        if (code === 'Space' || code === 'ArrowLeft' || code === 'ArrowRight' || code === 'Comma' || code === 'Period') { e.preventDefault(); return; }
      }
      if (vidJob.current) {
        if (code === 'Escape') { f.endVideo(false); return; }
        if (code === 'Space' || code === 'ArrowLeft' || code === 'ArrowRight' || code === 'Comma' || code === 'Period') { e.preventDefault(); return; }
      }
      if (code === 'Space') { e.preventDefault(); if (!e.repeat) f.togglePlay(); return; }
      /* Left/Right 5 s, with Shift 15 s; , and . a frame (paused), with Shift slower and faster; ? the keys card; E the pen */
      if ((code === 'ArrowLeft' || code === 'ArrowRight') && !e.altKey && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        f.seek(skipTo(c.t, (code === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? SKIP_LONG : SKIP_SHORT), replay.start, replay.last));
        return;
      }
      if ((code === 'Comma' || code === 'Period') && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        if (e.shiftKey) f.speedBy(code === 'Period' ? 1 : -1);
        else f.stepFrame(code === 'Period' ? 1 : -1);
        return;
      }
      if (code === 'Slash' && e.shiftKey && !e.repeat) { e.preventDefault(); f.toggleKeys(); return; }
      if (code === 'KeyE' && !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey) { f.togglePen(); return; }
      if (code === 'KeyZ' && (e.ctrlKey || e.metaKey) && !e.shiftKey) {
        if (pen.strokes.length) { e.preventDefault(); pen.undo(); }
        return;
      }
      if (getSettings().keys.scoreboard.includes(code)) { e.preventDefault(); setBoard(true); return; }
      if (code === 'Tab') { e.preventDefault(); return; }
      if (code === 'BracketLeft') { f.cycle(-1); return; }
      if (code === 'BracketRight') { f.cycle(1); return; }
      if (code === 'Equal' || code === 'NumpadAdd') { f.zoomBy(1.2); return; }
      if (code === 'Minus' || code === 'NumpadSubtract') { f.zoomBy(1 / 1.2); return; }
      if (code === 'KeyM' && !e.repeat) { f.toggleFit(); return; }
      if (code === 'KeyF' && !e.repeat) { c.free = !c.free; c.fit = false; force(); return; }
      if (code === 'KeyK' && !e.repeat) { setSettings({ replayKeys: !getSettings().replayKeys }); return; }
      if (code === 'KeyP' && !e.repeat && !e.metaKey && !e.ctrlKey) { setPathMode(nextPathMode(getPathMode())); return; }
      
      
      if (code === 'Escape' && f.keysOpen) { f.toggleKeys(); return; }
      if (code === 'Escape' && f.speedOpen) { f.closeSpeed(); return; }
      if (code === 'Escape' && f.penOn) { f.togglePen(); return; }
      if (code === 'Escape' && c.fit) { f.toggleFit(); return; }
      /* Esc otherwise: the scoreboard, and again to close it (not the press that just freed mouse look) */
      if (code === 'Escape' && !e.repeat && !mouseLook.locked && performance.now() - lookOffAt > 250) { setBoard((b) => !b); return; }
      const digit = /^(?:Digit|Numpad)([1-9])$/.exec(code);
      if (digit) {
        const p = lineup(replay.playersAt(c.t))[Number(digit[1]) - 1];
        if (p) f.follow(p.id);
        return;
      }
      if (code === 'KeyW' || code === 'KeyA' || code === 'KeyS' || code === 'KeyD') {
        if (!c.free || c.fit) {
          c.free = true;
          c.fit = false;
          force();
        }
        keys.add(code);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      keys.delete(e.code);
      if (getSettings().keys.scoreboard.includes(e.code)) setBoard(false);
    };
    const onBlur = () => {
      keys.clear();
      setBoard(false);
    };
    const onVisible = () => vidJob.current?.rec.hold(document.hidden);

    /* mouse and touch: drag to move the camera, click or tap a ball to follow it, wheel or pinch to zoom */
    const ptrs = new Map<number, { x: number; y: number }>();
    /* Mouse look in replays (CAM3D_MORE_LIVE, cam3dMore.ts): turns the camera only; Esc (the browser's) frees it */
    let lookAsked = 0;
    /* (not the free camera: its left drag pans and a click follows a ball) */
    const lookWanted = () => CAM3D_MORE_LIVE && active3d !== 'manual' && lookOn(getSettings().mouseLook, active3d) && !vidJob.current;
    const setLook = (on: boolean) => {
      if (mouseLook.locked === on) return;
      mouseLook.locked = on;
      heading.manual = on;
      if (on) {
        /* ("Esc shows your cursor", once a session: game/escHint.tsx) */
        cursorHidden();
        heading.turn(orbit.lookYaw);
        orbit.lookYaw = 0;
        mouseLook.pitch = orbit.lookPitch;
        mouseLook.usedAt = performance.now();
      } else {
        orbit.lookPitch = mouseLook.pitch;
        mouseLook.pitch = 0;
      }
    };
    const lookLock = () => {
      lookAsked++;
      try {
        (canvas.requestPointerLock() as unknown as Promise<void> | undefined)?.catch?.(() => {});
      } catch {
        /* (no pointer lock here) */
      }
    };
    const lookFree = () => {
      if (document.pointerLockElement === canvas) document.exitPointerLock();
      setLook(false);
    };
    const onLockChange = () => {
      if (document.pointerLockElement !== canvas) lookOffAt = performance.now();
      setLook(document.pointerLockElement === canvas);
    };
    const lookMove = (dx: number, dy: number) => {
      /* (a held tilt, lookTilt: the mouse only turns) */
      if (mouseLook.locked) heading.turn(mouseLook.move(dx, lookTiltAngle(getSettings(), active3d) != null ? 0 : dy, getSettings()));
    };
    const onLookMove = (e: MouseEvent) => {
      if (document.pointerLockElement === canvas) lookMove(e.movementX, e.movementY);
    };
    let drag: { x: number; y: number; cam: { x: number; y: number }; moved: boolean } | null = null;
    let pinch: { d: number; zoom: number } | null = null;
    const world = (px: number, py: number) => {
      if (renderer.pick3d) return renderer.pick3d(px, py);
      const r = canvas.getBoundingClientRect();
      return { x: c.drawn.x + (px - r.left - r.width / 2) / c.drawn.S, y: c.drawn.y + (py - r.top - r.height / 2) / c.drawn.S };
    };
    const onDown = (e: PointerEvent) => {
      sfx.unlock();
      /* (the right and middle buttons turn the 3D free camera or look round in third person, game/view3d/orbit.ts) */
      if (e.button !== 0 && camInput.owns()) return;
      /* mouse look (3D first person, and third person when set): a click takes the mouse; while it holds it, clicks do nothing */
      if (e.button === 0 && (mouseLook.locked || lookWanted())) {
        if (!mouseLook.locked) lookLock();
        return;
      }
      canvas.setPointerCapture(e.pointerId);
      ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (ptrs.size === 1) drag = { x: e.clientX, y: e.clientY, cam: { ...c.drawn }, moved: false };
      if (ptrs.size === 2) {
        const [a, b] = [...ptrs.values()];
        pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), zoom: c.fit ? fitZoom.current : c.zoom };
        drag = null;
      }
    };
    const onMove = (e: PointerEvent) => {
      if (!ptrs.has(e.pointerId)) return;
      ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && ptrs.size >= 2) {
        const [a, b] = [...ptrs.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        c.fit = false;
        c.zoom = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, pinch.zoom * (d / Math.max(1, pinch.d))));
        return;
      }
      if (!drag) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) > 6) {
        drag.moved = true;
        c.free = true;
        if (c.fit) {
          c.fit = false;
          c.zoom = fitZoom.current;
        }
        force();
      }
      if (drag.moved) {
        /* (the manual camera drags the way it faces) */
        const w = active3d === 'manual' ? panWorld(-dx / c.drawn.S, dy / c.drawn.S, orbit.yaw) : { x: -dx / c.drawn.S, y: -dy / c.drawn.S };
        c.cam = { x: drag.cam.x + w.x, y: drag.cam.y + w.y };
      }
    };
    const onUp = (e: PointerEvent) => {
      ptrs.delete(e.pointerId);
      if (ptrs.size < 2) pinch = null;
      if (drag && !drag.moved && ptrs.size === 0) {
        /* a click: the nearest ball under it */
        const w = world(e.clientX, e.clientY);
        let best: BallView | null = null, bd = 1.3;
        for (const b of balls) {
          if (!(b.flags & BF_ALIVE) || !playersNow().has(b.id)) continue;
          const d = Math.hypot(b.x - w.x, b.y - w.y);
          if (d < bd) {
            bd = d;
            best = b;
          }
        }
        if (best) ctlFns.current.follow(best.id);
      }
      if (ptrs.size === 0) drag = null;
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      ctlFns.current.zoomBy(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)));
    };
    if (CAM3D_MORE_LIVE) {
      document.addEventListener('pointerlockchange', onLockChange);
      document.addEventListener('mousemove', onLookMove);
    }
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onUp);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    document.addEventListener('visibilitychange', onVisible);
    /* dev only: lets scripts/replay-test.mjs drive the viewer */
    if (import.meta.env.DEV) (window as unknown as { __replay?: unknown }).__replay = { ctl: c, replay, renderer, parity: () => parity, din: () => lastDin, pen, heard, bus, heading: () => heading.angle, look: { state: () => ({ locked: mouseLook.locked, asked: lookAsked, wanted: lookWanted() }), hold: (on: boolean) => (on ? setLook(true) : lookFree()), move: lookMove }, cam: () => ({ ...c.cam }), mode: () => active3d, paths: () => ({ mode: pathsDrawn, strokes: paths.strokes }) };
    return () => {
      gone = true;
      parity?.dispose();
      cancelAnimationFrame(raf);
      /* (leaving the viewer stops an export) */
      if (xJob.current) xJob.current.cancelled = true;
      runExportRef.current = null;
      v3.dispose();
      camInput.dispose();
      lookFree();
      document.removeEventListener('pointerlockchange', onLockChange);
      document.removeEventListener('mousemove', onLookMove);
      whatsThis.dispose();
      ro.disconnect();
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onUp);
      canvas.removeEventListener('wheel', onWheel);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('visibilitychange', onVisible);
      ctlFns.current.endVideo(false);
      bus.cut();
    };
  }, [replay]);

  /* a clip: does the browser let this page play sound (no click on it yet: a clip opened in a new tab); then any click
     or key on the page lets it from then on (Sound on also starts the clip over) */
  useEffect(() => {
    if (!clip || snd === 'ok') return;
    let dead = false;
    const check = () => void soundCanPlay(300).then((ok) => !dead && setSnd((s) => (ok ? 'ok' : s === 'unknown' ? 'locked' : s)));
    if (snd === 'unknown') check();
    const onGesture = () => {
      sfx.unlock();
      check();
    };
    window.addEventListener('click', onGesture);
    window.addEventListener('keydown', onGesture);
    return () => {
      dead = true;
      window.removeEventListener('click', onGesture);
      window.removeEventListener('keydown', onGesture);
    };
  }, [clip, snd]);

  /* the seek bar's marks: caps, grabs and pops */
  const marks = useMemo(() => {
    const out: { key: number; tick: number; kind: 'cap' | 'grab' | 'pop'; team: Team; title: string }[] = [];
    replay.events.forEach((e, i) => {
      const ev = e.ev;
      if (ev.k !== 'cap' && ev.k !== 'grab' && ev.k !== 'pop') return;
      const players = replay.playersAt(e.tick);
      const who = players.get(ev.id);
      const name = who?.name ?? 'Someone';
      const at = fmtDuration(e.tick - replay.start);
      const team = (ev.k === 'cap' ? ev.team : who?.team ?? 0) as Team;
      const title = ev.k === 'cap' ? `${name} scored · ${at}` : ev.k === 'grab' ? `${name} took the flag · ${at}` : `${name} popped · ${at}`;
      out.push({ key: i, tick: e.tick, kind: ev.k, team, title });
    });
    return out;
  }, [replay]);

  const seekFromBar = (el: HTMLElement, clientX: number) => {
    const r = el.getBoundingClientRect();
    seek(replay.start + Math.max(0, Math.min(1, (clientX - r.left) / r.width)) * len);
  };

  const t = c.t;
  const st = replay.stateAt(t);
  const room = replay.roomAt(t);
  const players = replay.playersAt(t);
  const list = lineup(players);
  const stats = replay.statsAt(t);
  const carrierIds = new Set(st.flags.map((f) => f.carrier).filter(Boolean));
  const quickName = (q: QuickLineLike & { bot?: boolean }) => (
    <>
      <span className={`chat-name t${q.team}`}>{q.name}</span>
      {q.bot && <BotTag p={{ bot: true, botLevel: players.get(q.id)?.botLevel }} />}
    </>
  );
  const remaining = st.phaseEnds ? st.phaseEnds - t : 0;
  /* Game chat (Settings): Team only keeps team lines (the recorder's team), Off keeps system lines */
  const chatShow = settings.chatShow ?? 'all';
  const chat = replay.chatUntil(t).filter((l) => t - l.tick < 12 * TICK_RATE && !(l.id && !l.system && isHiddenPlayer({ id: l.id, user: players.get(l.id)?.user })) && (chatShow === 'all' || l.system || (chatShow === 'team' && l.toTeam)) && !(l.bot && settings.botChat === false)).slice(-7);
  const title = meta.title || meta.mapName;
  const job = vidJob.current;
  /* (an export hides the controls as recording does) */
  const busyVideo = !!job || !!xProg;
  const penViewOf = (r: DOMRect): PenView => ({ x: c.drawn.x, y: c.drawn.y, S: c.drawn.S, w: r.width, h: r.height, flat: c.flat });
  /* the keys card (? or its button): every key the viewer has */
  const kSpace = tr('game.replayView.kSpace'), kShift = tr('game.replayView.kShift'), kCtrl = tr('game.replayView.kCtrl');
  const keyRows: [string[], string][] = keysOpen ? [
    [[kSpace], tr('game.replayView.kPlay')],
    [['←', '→'], tr('game.replayView.kSkip', { n: 5 })],
    [[kShift, '←', '→'], tr('game.replayView.kSkip', { n: 15 })],
    [[',', '.'], tr('game.replayView.kFrame')],
    [[kShift, ',', '.'], tr('game.replayView.kSpeed')],
    [['E'], tr('game.replayView.draw')],
    [[kCtrl, 'Z'], tr('game.replayView.kUndo')],
    [['[', ']'], tr('game.replayView.kPlayers')],
    [['1-9'], tr('game.replayView.kFollow')],
    [['F'], tr('game.replayView.kFree')],
    ...(fullScreenOk() ? [[[kShift, 'F'], tr('game.replayView.full')] as [string[], string]] : []),
    [['W', 'A', 'S', 'D'], tr('game.replayView.kMove')],
    [['M'], tr('game.replayView.kWhole')],
    [['+', '−'], tr('game.replayView.kZoom')],
    [['K'], tr('game.replayView.kKeys')],
    [['P'], tr('game.replayView.kPaths')],
    ...([]),
    [['Esc'], tr('game.replayView.kScores')],
  ] : [];
  const pct = (tick: number) => `${((tick - replay.start) / len) * 100}%`;

  return (
    /* a clicked button lets go of focus, so Space plays and pauses instead of pressing it again */
    <div className={`play rv${busyVideo ? ' rv-recording' : ''}`} onPointerUp={(e) => (e.target as HTMLElement).closest('button')?.blur()}>
      <canvas ref={canvasRef} className="game-canvas rv-canvas" />
      {parityMod && <parityMod.Banners parity={parityMod.parity} calm={!!viewSettings(settings).reduceEffects} />}
      {(penOn || pen.strokes.length > 0) && (
        <canvas
          ref={penLayer}
          className={`rv-pen${penOn ? ' on' : ''}`}
          data-testid="rv-pen-layer"
          onPointerDown={(e) => {
            if (!penOn || !e.isPrimary || e.button !== 0) return;
            e.preventDefault();
            try {
              e.currentTarget.setPointerCapture(e.pointerId);
            } catch {
              /* (a pointer the browser doesn't know, as from a test) */
            }
            const r = e.currentTarget.getBoundingClientRect();
            pen.begin(e.clientX - r.left, e.clientY - r.top, penViewOf(r), { ...penOpt, color: penColor(penOpt.color) });
          }}
          onPointerMove={(e) => {
            if (!pen.drawing || !e.isPrimary) return;
            const r = e.currentTarget.getBoundingClientRect();
            pen.move(e.clientX - r.left, e.clientY - r.top, penViewOf(r));
          }}
          onPointerUp={() => pen.end()}
          onPointerCancel={() => pen.end()}
        />
      )}
      {keysOpen && (
        <div className="panel rv-keys-card" role="dialog" aria-label={tr('game.replayView.shortcuts')} data-testid="rv-keys-card">
          <b>{tr('game.replayView.shortcuts')}</b>
          <dl>
            {keyRows.map(([k, label]) => (
              <Fragment key={label}>
                <dt>{k.map((g) => <kbd key={g}>{g}</kbd>)}</dt>
                <dd>{label}</dd>
              </Fragment>
            ))}
          </dl>
        </div>
      )}
      <EscHint />
      {/* the 3D camera's widget and hints (game/view3d/CamWidget.tsx; the , . keys are the game's, not the viewer's) */}
      {CAM3D_MORE_LIVE && <CamWidget mode={busyVideo ? null : cam3dMode} heading={camHeading} look={camLook} keys={false} manualLook={false} />}

      <div className="rv-top">
        <button className="icon-btn" onClick={() => (onClose ? onClose() : navigate(back))} title="Replays" aria-label="Back to replays" data-testid="rv-close">✕</button>
        <div className="rv-title">
          <b>{title}</b>
          <span>{new Date(meta.date).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })} · {sub}{!clip && replayKind(meta) ? ` · ${replayKind(meta) === 'ranked' ? 'Ranked' : 'Casual'}` : ''}{replay.header.abOff ? ' · Without abilities' : replay.abCut !== undefined ? ` · Abilities until ${fmtDuration(replay.abCut - replay.start)}` : ''}</span>
        </div>
        {actions ?? <ShareReplay meta={meta} chip />}
        <button className={`icon-btn rv-keys-btn${keysOpen ? ' on' : ''}`} onClick={toggleKeys} aria-expanded={keysOpen} aria-label={tr('game.replayView.shortcuts')} title={`${tr('game.replayView.shortcuts')} (?)`} data-testid="rv-shortcuts">?</button>
        {/* full screen (lib/fullScreen.ts): beside the keys card's button (the bar's row is full at 1440 px) */}
        {fullScreenOk() && (
          <button
            className={`icon-btn rv-fs${fs ? ' on' : ''}`}
            onClick={() => toggleFullScreen(false)}
            aria-pressed={fs}
            aria-label={fs ? tr('game.replayView.fullLeave') : tr('game.replayView.full')}
            title={fs ? `${tr('game.replayView.fullLeave')} (Esc)` : `${tr('game.replayView.full')} (Shift+F)`}
            data-testid="rv-fs"
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d={fs ? 'M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5' : 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5'} />
            </svg>
          </button>
        )}
      </div>

      {/* a ranked match's intro in its countdown's first seconds, as players saw it (game/eggLineup.tsx; no rating of anyone, no sound) */}
      {st.ranked && st.phase === 'countdown' && (
        <LineupGate d={{ players: players.values(), you: replay.header.you, mapName: replay.header.mapName, mode: room?.mode, settings: room?.settings }} ranked phase={st.phase}
          leftMs={() => ((st.phaseEnds - t) / TICK_RATE) * 1000} intro={{ shown: null, still: settings.quality === 'low', quiet: true }} />
      )}
      <div className="hud-top">
        <div className="hud-score">
          <span className="score red">{st.score[0]}</span>
          <div className="hud-clock">
            {st.phase === 'playing' && !st.clutch && <span className="time">{fmtDuration(remaining)}</span>}
            {st.phase === 'playing' && !!st.clutch && <span className="time ot">Clutch time</span>}
            {st.phase === 'overtime' && <span className="time ot">Overtime</span>}
            {st.phase === 'countdown' && <span className="time">Starting</span>}
            {st.phase === 'warmup' && <span className="time dim">Warmup</span>}
            {st.phase === 'ended' && <span className="time dim">Final</span>}
            <span className="sub">{room.mapName}{room.mode !== 'ctf' ? ` · ${MODE_LABEL[room.mode]}` : ''}{room.gravity ? ' · Gravity' : ''}</span>
          </div>
          <span className="score blue">{st.score[1]}</span>
          {/* 4-team games (shared/fourTeams.ts): green's and gold's points */}
          {stateTeams(st) > 2 && teamIds(stateTeams(st)).slice(2).map((t) => <span key={t} className="score" style={{ color: `var(--team${t})` }}>{teamScore(st, t)}</span>)}
        </div>
      </div>

      <div className="rv-players" role="list" aria-label="Players">
        {list.map((p, i) => (
          <button
            key={p.id}
            role="listitem"
            className={`rv-player t${p.team}${!c.free && !c.fit && c.follow === p.id ? ' on' : ''}`}
            onClick={() => follow(p.id)}
            title={`Follow ${p.name} (${i + 1})`}
          >
            <span className="rv-num">{i < 9 ? i + 1 : ''}</span>
            <Flair id={p.flair} size={14} />
            <span className={`rv-name${usesReservedName(p) ? ' reserved' : ''}`}>{p.name}</span>
            <BotTag p={p} />
            {carrierIds.has(p.id) && <span className={`rv-flag t${p.team}`} aria-label="Has the flag" />}
          </button>
        ))}
      </div>

      <div className="chat rv-chat">
        <div className="chat-lines">
          {foldQuick(chat, (l) => (l.tick * 1000) / TICK_RATE).map((l) => quickOf(l) && !l.system ? <QuickLine key={l.key} line={l} nameOf={quickName} /> : (
            <div key={l.key} className={`chat-line${l.system ? ' sys' : ''}${l.toTeam ? ` team t${l.team}` : ''}${l.spec ? ' spec' : ''}`}>
              {l.spec && <span className="spec-tag">SPEC</span>}
              {!l.system && players.get(l.id)?.plus && <PlusMark />}
              {!l.system && <span className={`chat-name t${l.team}`}>{l.name}</span>}
              {l.bot && <BotTag p={{ bot: true, botLevel: players.get(l.id)?.botLevel }} />}
              <span className="chat-text"><Clean text={l.text} /></span>
            </div>
          ))}
        </div>
      </div>

      {/* the player you follow is popped: when they're back (REPLAY_PLUS_LIVE, from the recording) */}
      

      {board && <ReplayBoard players={players} stats={stats} score={st.score} score34={st.score34} follow={c.follow} mode={room?.mode} />}

      {(job || xProg || vidMsg) && (
        <div className="rv-vid-status" role="status" data-testid="rv-vid-status">
          {xProg ? (
            <>
              <span>Exporting</span>
              <span className="rv-x-bar" role="progressbar" aria-label="Export" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((xProg.done / xProg.total) * 100)} data-testid="rv-export-bar">
                <i style={{ width: `${(xProg.done / xProg.total) * 100}%` }} />
              </span>
              <span className="rv-x-pct">{Math.round((xProg.done / xProg.total) * 100)}%</span>
              <button className="chip" onClick={cancelExport} data-testid="rv-export-cancel">Cancel</button>
            </>
          ) : job ? (
            <>
              <i className="rv-vid-dot" />
              <span>Recording {fmtDuration(Math.max(0, Math.min(t, job.to) - job.from))} of {fmtDuration(job.to - job.from)}</span>
              <button className="chip" onClick={() => endVideo(false)}>Cancel</button>
            </>
          ) : vidMsg === 'saving' ? (
            <span>Saving video</span>
          ) : (
            <>
              <span>Couldn’t save the video</span>
              <button className="chip" onClick={() => setVidMsg('')}>OK</button>
            </>
          )}
        </div>
      )}

      <div className="rv-bar">
        
        {vid && (
          <div className="rv-vid">
            <button className={`chip${vid.from === lastClip(vid.at).from && vid.to === lastClip(vid.at).to ? ' on' : ''}`} onClick={() => setVid(lastClip(vid.at))}>Last 30 s</button>
            <button className={`chip${vid.from === replay.start && vid.to === replay.last ? ' on' : ''}`} onClick={() => setVid({ ...vid, from: replay.start, to: replay.last })}>Whole match</button>
            <span className="rv-vid-len">{fmtDuration(vid.from - replay.start)} to {fmtDuration(vid.to - replay.start)}</span>
            <span className="rv-gap" />
            {/* (sound only comes with the real-time recorder) */}
            {fastOk && canSaveVideo() && (
              <button className={`chip${withSound ? ' on' : ''}`} aria-pressed={withSound} onClick={() => setWithSound(!withSound)} title="Sound records in real time" data-testid="rv-vid-sound">Sound</button>
            )}
            <button className="chip" onClick={() => setVid(null)}>Cancel</button>
            {fastOk && !withSound ? (
              <button className="chip rv-vid-go" onClick={() => void startExport()} data-testid="rv-vid-go">Export {fmtDuration(vid.to - vid.from)}</button>
            ) : (
              <button className="chip rv-vid-go" onClick={() => startVideo()} data-testid="rv-vid-go">Record {fmtDuration(vid.to - vid.from)}</button>
            )}
          </div>
        )}
        <div
          className="rv-seek"
          onPointerDown={(e) => {
            if ((e.target as HTMLElement).closest('.rv-mark, .rv-range-h, .rv-hl-mark')) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            seekFromBar(e.currentTarget, e.clientX);
          }}
          onPointerMove={(e) => {
            if (e.currentTarget.hasPointerCapture(e.pointerId)) seekFromBar(e.currentTarget, e.clientX);
          }}
          role="slider"
          aria-label="Seek"
          aria-valuemin={0}
          aria-valuemax={Math.round(len / TICK_RATE)}
          aria-valuenow={Math.round((t - replay.start) / TICK_RATE)}
          tabIndex={-1}
        >
          <div className="rv-track"><div className="rv-fill" style={{ width: `${((t - replay.start) / len) * 100}%` }} /></div>
          {marks.map((m) => (
            <button
              key={m.key}
              className={`rv-mark ${m.kind} t${m.team}`}
              style={{ left: `${((m.tick - replay.start) / len) * 100}%` }}
              title={m.title}
              aria-label={m.title}
              onClick={() => seek(m.tick - (m.kind === 'cap' ? 3 : 1.5) * TICK_RATE)}
            />
          ))}
          {vid && (
            <>
              <div className="rv-range" style={{ left: pct(vid.from), width: `${((vid.to - vid.from) / len) * 100}%` }} />
              <div className="rv-range-h" style={{ left: pct(vid.from) }} {...dragEdge('from')} role="slider" aria-label="Video start" aria-valuenow={Math.round((vid.from - replay.start) / TICK_RATE)} />
              <div className="rv-range-h" style={{ left: pct(vid.to) }} {...dragEdge('to')} role="slider" aria-label="Video end" aria-valuenow={Math.round((vid.to - replay.start) / TICK_RATE)} />
            </>
          )}
          
          <div className="rv-head" ref={headRef} style={{ left: `${((t - replay.start) / len) * 100}%` }} />
        </div>
        {penOn && (
          <div className="rv-pen-tools" role="toolbar" aria-label={tr('game.replayView.penTools')} data-testid="rv-pen-tools">
            {PEN_COLORS.map((k) => (
              <button key={k} className={`rv-pen-sw${penOpt.color === k ? ' on' : ''}`} style={{ background: penColor(k) }} aria-pressed={penOpt.color === k} aria-label={tr('game.replayView.penColor', { c: k })} title={tr('game.replayView.penColor', { c: k })} onClick={() => setPenOpt((o) => ({ ...o, color: k }))} data-testid={`rv-pen-${k}`} />
            ))}
            {PEN_WIDTHS.map((w, i) => (
              <button key={w} className={`icon-btn rv-pen-w${penOpt.width === w ? ' on' : ''}`} aria-pressed={penOpt.width === w} aria-label={tr('game.replayView.penWidth', { w: i ? 'thick' : 'thin' })} title={tr('game.replayView.penWidth', { w: i ? 'thick' : 'thin' })} onClick={() => setPenOpt((o) => ({ ...o, width: w }))}>
                <i style={{ width: w + 3, height: w + 3 }} />
              </button>
            ))}
            {(['pen', 'arrow', 'circle'] as const).map((k) => (
              <button key={k} className={`chip${penOpt.tool === k ? ' on' : ''}`} aria-pressed={penOpt.tool === k} onClick={() => setPenOpt((o) => ({ ...o, tool: k }))} data-testid={`rv-pen-${k}`}>{tr('game.replayView.penTool', { k })}</button>
            ))}
            <button className="chip" onClick={() => pen.undo()} disabled={!pen.strokes.length} title={tr('game.replayView.undoTitle')} data-testid="rv-pen-undo">{tr('game.replayView.undo')}</button>
            <button className="chip" onClick={() => pen.clear()} disabled={!pen.strokes.length} data-testid="rv-pen-clear">{tr('game.replayView.clear')}</button>
            <span className="rv-looks-wrap">
              <button className={`chip${penMore ? ' on' : ''}`} onClick={() => setPenMore((m) => !m)} aria-expanded={penMore} data-testid="rv-pen-more">{tr('game.replayView.more')}</button>
              {penMore && (
                <span className="panel rv-looks rv-pen-more" role="group" aria-label={tr('game.replayView.more')}>
                  <button className={`chip${penOpt.keep ? ' on' : ''}`} aria-pressed={penOpt.keep} onClick={() => { pen.setKeep(!penOpt.keep); setPenOpt((o) => ({ ...o, keep: !o.keep })); }} data-testid="rv-pen-keep">{tr('game.replayView.keep')}</button>
                  <button className={`chip${penOpt.anchor === 'screen' ? ' on' : ''}`} aria-pressed={penOpt.anchor === 'screen'} onClick={() => setPenOpt((o) => ({ ...o, anchor: o.anchor === 'map' ? 'screen' : 'map' }))} data-testid="rv-pen-screen">{tr('game.replayView.onScreen')}</button>
                </span>
              )}
            </span>
          </div>
        )}
        <div className="rv-controls">
          <button className="icon-btn rv-play" onClick={togglePlay} title={c.playing ? 'Pause (Space)' : 'Play (Space)'} aria-label={c.playing ? 'Pause' : 'Play'}>
            {c.playing ? (
              <svg width="14" height="14" viewBox="0 0 14 14"><rect x="2.5" y="2" width="3.2" height="10" rx="1" fill="currentColor" /><rect x="8.3" y="2" width="3.2" height="10" rx="1" fill="currentColor" /></svg>
            ) : (
              <svg width="14" height="14" viewBox="0 0 14 14"><path d="M3.5 2v10l8.5-5z" fill="currentColor" /></svg>
            )}
          </button>
          {([[-SKIP_LONG, 'Shift+←', 'b15'], [-SKIP_SHORT, '←', 'b5'], [SKIP_SHORT, '→', 'f5'], [SKIP_LONG, 'Shift+→', 'f15']] as const).map(([d, key, id]) => {
            const n = Math.abs(d) / TICK_RATE, label = d < 0 ? tr('game.replayView.back', { n }) : tr('game.replayView.forward', { n });
            return (
              <button key={id} className="icon-btn rv-skip" onClick={() => seek(skipTo(c.t, d, replay.start, replay.last))} title={`${label} (${key})`} aria-label={label} data-testid={`rv-skip-${id}`}>
                {d < 0 ? '−' : '+'}{Math.abs(d) / TICK_RATE}
              </button>
            );
          })}
          <span className="rv-time" ref={timeRef}>{fmtDuration(t - replay.start)} / {fmtDuration(len)}</span>
          {clip && (
            <ClipSound
              audible={audible}
              allowed={snd !== 'locked'}
              muted={clipMuted}
              onSoundOn={soundOn}
              onMute={(m) => {
                setClipMute(m);
                /* (its click lets the browser play sound) */
                if (!m) setSnd('ok');
              }}
            />
          )}
          <span className="rv-looks-wrap">
            <button className={`chip rv-speed-btn${speedOpen ? ' on' : ''}`} onClick={() => setSpeedOpen((o) => !o)} aria-expanded={speedOpen} aria-haspopup="menu" aria-label={tr('game.replayView.speedNow', { s: speedLabel(c.speed) })} title={tr('game.replayView.speedTitle')} data-testid="rv-speed">
              {speedLabel(c.speed)}
            </button>
            {speedOpen && (
              <span className="panel rv-looks rv-speed-menu" role="menu" aria-label={tr('game.replayView.speed')}>
                {SPEEDS.map((v) => (
                  <button key={v} role="menuitemradio" aria-checked={c.speed === v} className={`chip${c.speed === v ? ' on' : ''}`} onClick={() => { c.speed = v; setSpeedOpen(false); force(); }}>
                    {speedLabel(v)}
                  </button>
                ))}
              </span>
            )}
          </span>
          <button className={`chip rv-pen-btn${penOn ? ' on' : ''}`} onClick={togglePen} aria-pressed={penOn} title={tr('game.replayView.drawTitle')} data-testid="rv-pen">
            <svg width={12} height={12} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" /></svg>
            {tr('game.replayView.draw')}
          </button>
          <span className="rv-gap" />
          {/* the view to watch from: 2D or any 3D view (this replay only); not on side-view maps or while recording */}
          {!replay.map.gravity && !job && (
            <span className="rv-looks-wrap">
              <button className={`chip rv-view-btn${viewOpen ? ' on' : ''}`} onClick={() => setViewOpen((o) => !o)} aria-expanded={viewOpen} aria-label={`View: ${VIEW_LABEL[viewNow()]}`} title={`View: ${VIEW_LABEL[viewNow()]}`} data-testid="rv-view">
                <svg width={13} height={13} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M23 7 16 12l7 5V7z" /><rect x="1" y="5" width="15" height="14" rx="2" /></svg>
                {/* (the fewest words: the bar is full; the pick shows the full names. Not "Free": that's the chip beside it) */}
                {viewNow() === 'manual' ? 'Free cam' : VIEW_TINY[viewNow()]}
              </button>
              {viewOpen && (
                <span className="panel rv-looks rv-views" role="radiogroup" aria-label="View">
                  {VIEW_ORDER.map((m) => (
                    <button key={m} role="radio" className={`chip${viewNow() === m ? ' on' : ''}`} aria-checked={viewNow() === m} title={VIEW_LABEL[m]} onClick={() => pickView(m)} data-testid={`rv-view-${m}`}>{VIEW_SHORT[m]}</button>
                  ))}
                </span>
              )}
            </span>
          )}
          <button className={`chip${c.free && !c.fit ? ' on' : ''}`} onClick={() => { c.free = !c.free; c.fit = false; force(); }} title="Free camera (F, drag or WASD)">Free</button>
          <button className={`chip${c.fit ? ' on' : ''}`} onClick={toggleFit} title="Whole map (M)">Whole map</button>
          <button className="icon-btn rv-zoom" onClick={() => zoomBy(1 / 1.2)} title="Zoom out (−)" aria-label="Zoom out">−</button>
          <button className="icon-btn rv-zoom" onClick={() => zoomBy(1.2)} title="Zoom in (+)" aria-label="Zoom in">+</button>
          <button className={`chip${c.names ? ' on' : ''}`} onClick={() => { c.names = !c.names; force(); }} aria-pressed={c.names}>Names</button>
          <button className={`chip${board ? ' on' : ''}`} onClick={() => setBoard((b) => !b)} title="Scoreboard (Esc)" aria-pressed={board}>Scores</button>
          <button className={`chip${settings.replayKeys ? ' on' : ''}`} onClick={() => setSettings({ replayKeys: !settings.replayKeys })} title="Show each ball's keys (K)" aria-pressed={!!settings.replayKeys} data-testid="rv-keys">Keys</button>
          <button className={`chip${pathMode !== 'off' ? ' on' : ''}`} onClick={() => setPathMode(nextPathMode(pathMode))} title={tr('game.replayView.pathsTitle')} aria-pressed={pathMode !== 'off'} data-testid="rv-paths" data-mode={pathMode}>{tr('game.replayView.paths', { mode: pathMode })}</button>
          
          
          
          {canVideo && (
            <button className={`chip rv-vid-btn${vid ? ' on' : ''}`} onClick={() => (vid ? setVid(null) : openVideo())} aria-pressed={!!vid}>
              <span className="rv-vid-long">Save video</span><span className="rv-vid-short">Video</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/* A clip's sound: Sound on until the browser allows sound (it starts the clip over with it), then a switch this browser
   remembers (muted here, it shows muted from the start); greyed out when the clip has nothing to hear */
function ClipSound({ audible, allowed, muted, onSoundOn, onMute }: { audible: boolean; allowed: boolean; muted: boolean; onSoundOn: () => void; onMute: (m: boolean) => void }) {
  if (!audible) {
    return (
      <button className="chip rv-snd" aria-disabled="true" title="No sound in this clip" data-testid="rv-sound" data-state="none">
        <SpeakerIcon off />
        Sound
      </button>
    );
  }
  if (!allowed && !muted) {
    return (
      <button className="chip rv-snd rv-snd-go" onClick={onSoundOn} title="Play with sound from the start" data-testid="rv-sound" data-state="locked">
        <SpeakerIcon />
        Sound on
      </button>
    );
  }
  return (
    <button
      className={`chip rv-snd${muted ? '' : ' on'}`}
      aria-pressed={!muted}
      onClick={() => {
        /* (the click lets the browser play sound too) */
        sfx.unlock();
        onMute(!muted);
      }}
      title={isMuted() ? 'Game sound is muted' : muted ? 'Sound off' : 'Sound on'}
      data-testid="rv-sound"
      data-state={muted ? 'muted' : 'on'}
    >
      <SpeakerIcon off={muted} />
      Sound
    </button>
  );
}
function SpeakerIcon({ off = false }: { off?: boolean }) {
  return (
    <svg width={13} height={13} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M11 5 6 9H2v6h4l5 4V5z" fill="currentColor" />
      {off ? <path d="m23 9-6 6M17 9l6 6" /> : <path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14" />}
    </svg>
  );
}

/* The scoreboard as it stood at this moment (the live board the server sent once a second): the game's stats table
   (ui/statsTable.tsx), the player you follow marked as yours. */
function ReplayBoard({ players, stats, score, score34, follow, mode }: { players: Map<number, PlayerInfo>; stats: Map<number, number[]>; score: [number, number]; score34?: [number, number]; follow: number; mode?: string }) {
  const list = [...players.values()].filter((p) => p.team !== TEAM_SPEC && !p.spare);
  const egg = mode === 'egg';
  const val = (id: number, i: number) => eggLiveCell(stats.get(id), i, egg);
  const teams = teamIds(Math.max(2, ...list.map((p) => p.team)));
  return (
    <div className="scoreboard one rv-board" data-testid="rv-board">
      <div className="sb-score rv-board-score" aria-label="Score">
        {teams.map((team) => <span key={team} className={`t${team}`}>{teamName(team)} <b>{teamScore({ score, score34 }, team)}</b></span>)}
      </div>
      <StatsTable
        players={list}
        val={val}
        cols={statCols(mode, 'live').filter((c) => c.key !== 'ping')}
        you={follow}
        name={(p) => (
          <span className="sb-who-in">
            <Flair id={p.flair} size={15} />
            <span className="sb-name-col"><span className={`sb-name${usesReservedName(p) ? ' reserved' : ''}`}>{p.name}</span></span>
            {p.plus && <PlusMark />}
            <BotTag p={p} />
          </span>
        )}
      />
    </div>
  );
}
