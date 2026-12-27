import { useSyncExternalStore } from 'react';
import { FEEDBACK_ERROR_LEN, FEEDBACK_ERRORS_KEPT, type FeedbackDetail, type FeedbackType } from '../../shared/feedback';
import { FEEDBACK_LIVE } from '../../shared/feedbackLive';
import { MODE_LABEL } from '../../shared/mapModes';
import { TEAM_BLUE, TEAM_RED, TEAM_SPEC } from '../../shared/constants';
import type { MadeClip } from '../game/clipBuffer';
import type { GameClient } from '../game/client';
import { REGION_LABEL, getSettings } from './settings';

/* ---------- recent console errors ---------- */

const errors: string[] = [];
function keepError(msg: string) {
  const line = msg.replace(/\s+\n/g, '\n').trim().slice(0, FEEDBACK_ERROR_LEN);
  if (!line) return;
  const t = new Date();
  const at = `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}:${String(t.getSeconds()).padStart(2, '0')}`;
  errors.push(`${at} ${line}`);
  if (errors.length > FEEDBACK_ERRORS_KEPT) errors.shift();
}
const say = (v: unknown) => (v instanceof Error ? `${v.name}: ${v.message}${v.stack ? `\n${v.stack.split('\n').slice(1, 3).join('\n')}` : ''}` : typeof v === 'string' ? v : (() => { try { return JSON.stringify(v); } catch { return String(v); } })());
if (FEEDBACK_LIVE && typeof window !== 'undefined') {
  window.addEventListener('error', (e) => keepError(e.error ? say(e.error) : `${e.message}${e.filename ? ` (${e.filename.split('/').pop()}:${e.lineno})` : ''}`));
  window.addEventListener('unhandledrejection', (e) => keepError(`Unhandled: ${say(e.reason)}`));
  const orig = console.error.bind(console);
  console.error = (...a: unknown[]) => {
    try {
      keepError(a.map(say).join(' '));
    } catch {
      /* never let the capture break logging */
    }
    orig(...a);
  };
}
const recentErrors = () => [...errors];

/* ---------- the game on screen ---------- */

interface FeedbackGame {
  /* what the game is doing now, as label and value pairs */
  details(): FeedbackDetail[];
  /* the last 15 s as a clip, or null when there's nothing to clip */
  clip(): Promise<MadeClip | null>;
}
let game: FeedbackGame | null = null;
/* a game page registers itself; the returned function takes it off again */
export function setFeedbackGame(g: FeedbackGame) {
  game = g;
  return () => {
    if (game === g) game = null;
  };
}

/* the ranked pre-game lobby on screen (ui/rankedLobby.tsx): its id and the lines the sender saw, in any report opened
   while it is up (the F key, the menu, the chat panel), kept only in that report as a game's details are */
let lobby: (() => FeedbackDetail[]) | null = null;
export function setFeedbackLobby(f: () => FeedbackDetail[]) {
  lobby = f;
  return () => {
    if (lobby === f) lobby = null;
  };
}

/* ---------- what every report carries ---------- */

function browserLine(ua = navigator.userAgent) {
  const v = (re: RegExp) => re.exec(ua)?.[1];
  const name = /Edg\//.test(ua) ? `Edge ${v(/Edg\/(\d+)/)}` : /OPR\//.test(ua) ? `Opera ${v(/OPR\/(\d+)/)}` : /Firefox\//.test(ua) ? `Firefox ${v(/Firefox\/(\d+)/)}`
    : /Chrome\//.test(ua) ? `Chrome ${v(/Chrome\/(\d+)/)}` : /Safari\//.test(ua) ? `Safari ${v(/Version\/(\d+(?:\.\d+)?)/) ?? ''}`.trim() : 'Other browser';
  const os = /Windows/.test(ua) ? 'Windows' : /iPhone|iPad|iPod/.test(ua) ? 'iOS' : /Mac OS X/.test(ua) ? 'macOS' : /Android/.test(ua) ? 'Android' : /CrOS/.test(ua) ? 'ChromeOS' : /Linux/.test(ua) ? 'Linux' : 'other system';
  const app = (window as unknown as { tagballsDesktop?: { version: string } }).tagballsDesktop;
  return `${name} on ${os}${app ? `, desktop app ${app.version}` : ''}`;
}

const VIEW_NAME: Record<string, string> = { '2d': '2D', top: '3D top-down', tilted: '3D tilted', chase: '3D third person', first: '3D first person', manual: '3D free camera' };
const viewName = (v: string | undefined) => VIEW_NAME[v ?? '2d'] ?? v ?? '2D';

/* what a game on screen reports (pages/Play.tsx): `kind` is Online, Sandbox, Tutorial, In tab or Hosted */
export function gameDetails(c: GameClient, o: { fps: number; autoQuality: string; kind: string }): FeedbackDetail[] {
  const s = getSettings();
  const r = c.room;
  const me = c.me;
  const ps = [...c.players.values()];
  const bots = ps.filter((p) => p.bot).length;
  const out: FeedbackDetail[] = [];
  const room = r && r.name !== o.kind ? `, ${r.name}${r.private && o.kind === 'Online' ? ' (custom)' : ''}` : '';
  out.push(['Game', `${o.kind}${room}${r?.region && o.kind === 'Online' ? `, ${REGION_LABEL[r.region] ?? r.region}` : ''}`]);
  if (c.mapDef) out.push(['Map', `${c.mapDef.name} (${c.mapDef.id})`]);
  if (r) out.push(['Mode', `${MODE_LABEL[r.mode] ?? r.mode}${r.gravity ? ', gravity' : ''}, ${c.state.phase}, score ${c.state.score[0]}–${c.state.score[1]}`]);
  out.push(['Tick', String(c.lastSnapTick)]);
  out.push(['Players', `${ps.length - bots} ${ps.length - bots === 1 ? 'player' : 'players'}${bots ? ` and ${bots} ${bots === 1 ? 'bot' : 'bots'}` : ''}; you ${!me ? 'not in yet' : me.team === TEAM_RED ? 'red' : me.team === TEAM_BLUE ? 'blue' : me.team === TEAM_SPEC ? 'watching' : `team ${me.team}`}`]);
  out.push(['FPS', String(o.fps)]);
  if (o.kind === 'Online' || o.kind === 'Hosted') out.push(['Ping', `${c.ping} ms (last ${c.pingHistory.slice(-5).join(', ') || '–'})`]);
  out.push(['Quality', (s.quality ?? 'auto') === 'auto' ? `auto (now ${o.autoQuality})` : String(s.quality)]);
  out.push(['View', viewName(s.view3d)]);
  out.push(['Settings', `netcode ${s.netcode}, smoothing ${s.interpMs} ms, zoom ${Math.round((s.zoom ?? 1) * 100)}%, reduce effects ${s.reduceEffects ? 'on' : 'off'}`]);
  return out;
}

/* the details shown in the form and sent with it */
function collectDetails(inGame: FeedbackDetail[] | null): FeedbackDetail[] {
  const s = getSettings();
  const out: FeedbackDetail[] = [
    ['Page', `${location.pathname}${location.search}`],
    ['Build', `${new Date(__BUILD_TIME__).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} (${__BUILD_TIME__.slice(0, 16)}Z)`],
    ['Browser', browserLine()],
    ['Screen', `${screen.width}×${screen.height}, window ${innerWidth}×${innerHeight}, ${Math.round(devicePixelRatio * 100) / 100}x`],
  ];
  if (lobby) {
    try {
      out.push(...lobby());
    } catch {
      /* the lobby's details are a help, never a reason the form fails */
    }
  }
  if (inGame) out.push(...inGame);
  else out.push(['Settings', `quality ${s.quality ?? 'auto'}, view ${viewName(s.view3d)}, netcode ${s.netcode}`]);
  const errs = recentErrors();
  if (errs.length) out.push(['Errors', errs.join('\n')]);
  return out;
}

/* ---------- the form ---------- */

export interface FeedbackForm {
  type: FeedbackType;
  /* opened from a game: the bug box and its clip */
  inGame: boolean;
  clip: MadeClip | null;
  details: FeedbackDetail[];
}
let form: FeedbackForm | null = null;
let opening = false;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

export function useFeedbackForm() {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => void subs.delete(f);
    },
    () => form,
  );
}

/* Opens the form. In a game the clip is cut now, before anything else happens. */
export async function openFeedback(o: { type?: FeedbackType } = {}) {
  if (!FEEDBACK_LIVE || form || opening) return;
  opening = true;
  try {
    /* (mouse look's pointer lock would keep the cursor away from the form) */
    if (document.pointerLockElement) document.exitPointerLock?.();
    const g = game;
    let clip: MadeClip | null = null;
    let gameDetails: FeedbackDetail[] | null = null;
    if (g) {
      try {
        gameDetails = g.details();
      } catch {
        gameDetails = [];
      }
      clip = await g.clip().catch(() => null);
      /* (a staff test game keeps no clip: the report goes without it; World drops it too, roomWrites.ts PAGE_POSTS) */
      if (clip?.test) clip = null;
    }
    form = { type: o.type ?? (g ? 'bug' : 'idea'), inGame: !!g, clip, details: collectDetails(gameDetails) };
  } finally {
    opening = false;
  }
  emit();
}

export function closeFeedback() {
  form = null;
  emit();
}

function base64(u8: Uint8Array) {
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
  return btoa(s);
}

export async function sendFeedback(o: { type: FeedbackType; text: string; contact: boolean; clip: MadeClip | null; details: FeedbackDetail[]; website: string }) {
  const res = await fetch('/api/feedback', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({
      type: o.type, text: o.text, contact: o.contact, details: o.details, website: o.website,
      build: __BUILD_TIME__, page: `${location.pathname}${location.search}`,
      ...(o.clip ? { clip: base64(o.clip.file), room: o.clip.room ?? null } : {}),
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `Couldn’t send (${res.status}).`);
  return data as { ok: true; id: number; clip: 'kept' | 'dropped' | null };
}

