import { WORLD_LIVE } from '../../shared/worldLive';
import { HANG_DOORS_LIVE } from '../../shared/hangDoorsLive';
import { LEFT_BEHIND_KEY } from '../../shared/hangPrivateLive';
import { PLACE_BY_ID, PLACE_BY_MAP } from '../../shared/hangoutPlaces';
import { guestId } from '../lib/guestId';
import { DOOR_FADE_MS, doorAt, dwellStep, isHomeMap, type Door, type Dwell } from '../../shared/world';
import { getSettings, keyLabel } from '../lib/settings';
import { typingKey } from '../lib/gameKeys';
import { placeRegionBody } from '../lib/regionSet';
import { currentMe } from '../lib/me';
import { mayShowWhere, noteGoingTo } from '../lib/leaveTo';
import { savedPrivate } from '../lib/hangMode';
import { doorBody, doorBoardText, homeWalkOf, isUseKey, lastMoveAt, placeDoor, tripsFrom, walkDoor } from './doorTrip';
import { api } from '../lib/api';
import { askLeaveFirst, leavePending, navigate } from '../lib/router';
import { groupAction, groupLeaderLeft, groupRoomNow, groupState, setGroupPlace, setGroupWalk } from '../lib/group';

import { t } from '../../i18n/t/game';
import type { GameClient } from './client';
import type { Renderer } from './render';
import { doorHop } from '../lib/playWindow';
import { doorLabelSize, placeDoorLabel, doorPointerAt, type Rect } from './doorLabels';
import type { MapDef } from '../../shared/map';
/* the page's buttons over the field's corners: a touch screen's Chat (pages/Play.tsx), the site's chat button, the
   looking-for-players circle, full screen */
const CORNER_BUTTONS = '.touch-chat, [data-testid="pw-bubble"], [data-testid="look-dock"], [data-testid="pw-fs"]';

let placeDoors: Record<string, Door[]> | null = null;
let placeDoorsAsked = false;
const staleDoors = (def: MapDef | null | undefined) => !!def && HANG_DOORS_LIVE && !!PLACE_BY_MAP[def.id] && (def.doors?.length ?? 0) < 2;
function askPlaceDoors() {
  if (placeDoorsAsked) return;
  placeDoorsAsked = true;
  void api<{ maps?: Record<string, MapDef> }>('/hangouts/maps').then(
    (r) => (placeDoors = Object.fromEntries(Object.entries(r.maps ?? {}).map(([k, m]) => [k, (m.doors ?? []) as Door[]]))),
    () => (placeDoorsAsked = false),
  );
}
let memo: { src: MapDef | null; out: MapDef | null } = { src: null, out: null };
function doorMap(def: MapDef | null): MapDef | null {
  if (!staleDoors(def)) return def;
  const now = placeDoors?.[def!.id];
  if (!now) {
    askPlaceDoors();
    return def;
  }
  if (memo.src !== def) memo = { src: def, out: { ...def!, doors: now } };
  return memo.out;
}

/* a door that answered "full" looks closed this long (then it is asked again by walking in) */
const FULL_SHOW_MS = 30_000;

/* the door to arrive at, for the join to this code (game/doorKeep.ts doorFor reads it), and when the walk began */
function keepDoor(code: string, door: string, t0: number) {
  try {
    sessionStorage.setItem(`door:${code}`, JSON.stringify({ door, at: Date.now() }));
    sessionStorage.setItem('world:t0', String(t0));
  } catch {
    /* storage off: you arrive at a spawn */
  }
}

/* the fade: black over the page (150 ms each way, one opacity change of one element: the same on every quality),
   kept across the route change so the next room fades in. The words sit on their own dark plate in the middle of the
   page and show at full strength at once (not faded with the black: half-faded letters over the game were hard to read). */
function veil(): { box: HTMLDivElement; bg: HTMLDivElement; words: HTMLDivElement } {
  let v = document.getElementById('world-veil') as HTMLDivElement | null;
  if (!v) {
    v = document.createElement('div');
    v.id = 'world-veil';
    v.setAttribute('data-testid', 'world-veil');
    Object.assign(v.style, { position: 'fixed', inset: '0', pointerEvents: 'none', zIndex: '60', display: 'flex', alignItems: 'center', justifyContent: 'center' });
    const bg = document.createElement('div');
    bg.id = 'world-veil-bg';
    Object.assign(bg.style, { position: 'absolute', inset: '0', background: '#000', opacity: '0', transition: `opacity ${DOOR_FADE_MS}ms ease` });
    const words = document.createElement('div');
    words.id = 'world-veil-words';
    words.setAttribute('role', 'status');
    Object.assign(words.style, { position: 'relative', display: 'none', maxWidth: 'min(80vw, 420px)', padding: '10px 18px', borderRadius: '12px', background: 'rgba(0,0,0,.78)', color: '#fff', font: '600 17px/1.3 var(--body, sans-serif)', textAlign: 'center' });
    v.append(bg, words);
    document.body.appendChild(v);
  }
  return { box: v, bg: v.firstElementChild as HTMLDivElement, words: v.lastElementChild as HTMLDivElement };
}
const fade = (on: boolean, text = '') => {
  const v = veil();
  v.words.textContent = text;
  v.words.style.display = text ? 'block' : 'none';
  v.bg.style.opacity = on ? '1' : '0';
};
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/* the group's guests who stayed in public when you picked Private (the answer's `left`): one line only you see in the
   next room's chat, no instructions */
function keepLeftBehind(left: unknown) {
  try {
    if (Array.isArray(left) && left.length) sessionStorage.setItem(LEFT_BEHIND_KEY, left.filter((n) => typeof n === 'string').slice(0, 12).join(', '));
  } catch {
    /* (storage off: no line) */
  }
}

/* the "where am I" label */
function label(name: string | null) {
  let l = document.getElementById('world-here');
  if (!name) return void l?.remove();
  if (!l) {
    l = document.createElement('div');
    l.id = 'world-here';
    l.setAttribute('data-testid', 'world-here');
    Object.assign(l.style, { position: 'fixed', top: '8px', left: '50%', transform: 'translateX(-50%)', padding: '2px 10px', borderRadius: '10px', background: 'rgba(0,0,0,.45)', color: '#fff', font: '600 13px var(--body, sans-serif)', zIndex: '40', pointerEvents: 'none' });
    document.body.appendChild(l);
  }
  l.textContent = name;
}

/* the doors' names (see the top): one board a door, and a closed cover over a full door's tile */
interface Board { el: HTMLDivElement; cover: HTMLDivElement; text: string; w: number; font: number; at: string; shown: boolean }
function doorBoards(client: GameClient, renderer: () => Renderer | null, fullNow: (id: string) => boolean, standing: () => { id: string; p: number } | null) {
  let layer: HTMLDivElement | null = null;
  /* the ring on the door you stand on: one SVG circle whose stroke fills (created on the first stand, hidden off a door) */
  let ring: { svg: SVGSVGElement; arc: SVGCircleElement; at: string } | null = null;
  let pointer: { el: HTMLDivElement; arrow: HTMLSpanElement; text: HTMLSpanElement; at: string } | null = null;
  const boards = new Map<string, Board>();
  let raf = 0, mapId = '', rect: DOMRect | null = null, rectAt = 0;
  /* the page's corner buttons over the field, in the layer's px (a board under one goes to its door's other side),
     read with the layer's box, twice a second, never per frame */
  let avoid: Rect[] = [];
  const clear = () => {
    layer?.remove();
    layer = null;
    pointer = null;
    ring = null;
    boards.clear();
    mapId = '';
  };
  const showPointer = (r: Renderer, def: MapDef, view: DOMRect) => {
    const me = client.myTile();
    if (!me || !layer) return hidePointer();
    let best: Door | null = null, bd = Infinity;
    for (const d of def.doors ?? []) {
      if (!d.label) continue;
      const dd = (d.at[0] + 0.5 - me[0]) ** 2 + (d.at[1] + 0.5 - me[1]) ** 2;
      if (dd < bd) (bd = dd), (best = d);
    }
    if (!best) return hidePointer();
    if (!pointer) {
      const el = document.createElement('div');
      el.setAttribute('data-testid', 'door-pointer');
      Object.assign(el.style, { position: 'absolute', left: '0', top: '0', display: 'flex', alignItems: 'center', gap: '5px', boxSizing: 'border-box', height: '22px', padding: '0 7px 0 5px', borderRadius: '4px', border: '1.5px solid #6b4a2b', background: '#f3e3b5', color: '#4a2f17', font: '700 12px/19px var(--body, sans-serif)', whiteSpace: 'nowrap', willChange: 'transform' });
      const arrow = document.createElement('span');
      Object.assign(arrow.style, { display: 'inline-block', width: '0', height: '0', borderTop: '5px solid transparent', borderBottom: '5px solid transparent', borderLeft: '8px solid #6b4a2b' });
      const text = document.createElement('span');
      el.append(arrow, text);
      layer.append(el);
      pointer = { el, arrow, text, at: '' };
    }
    const mine = r.toScreen(me[0], me[1]), s = r.toScreen(best.at[0] + 0.5, best.at[1] + 0.5);
    const from = mine ? { x: mine.x - view.left, y: mine.y - view.top } : { x: view.width / 2, y: view.height / 2 };
    const dir = s && mine ? { x: s.x - mine.x, y: s.y - mine.y } : { x: best.at[0] + 0.5 - me[0], y: best.at[1] + 0.5 - me[1] };
    if (pointer.text.textContent !== best.label) pointer.text.textContent = best.label!;
    pointer.el.dataset.door = best.id;
    pointer.el.style.display = 'flex';
    const box = doorPointerAt(from, dir, { w: pointer.el.offsetWidth, h: 22 }, { w: view.width, h: view.height }, avoid);
    const at = `${Math.round(box.x)},${Math.round(box.y)},${Math.round(box.deg)}`;
    if (at === pointer.at) return;
    pointer.at = at;
    pointer.el.style.transform = `translate(${Math.round(box.x)}px,${Math.round(box.y)}px)`;
    pointer.arrow.style.transform = `rotate(${Math.round(box.deg)}deg)`;
  };
  const hidePointer = () => {
    if (pointer && pointer.el.style.display !== 'none') {
      pointer.el.style.display = 'none';
      pointer.at = '';
    }
  };
  const draw = () => {
    raf = requestAnimationFrame(draw);
    const r = renderer(), def = doorMap(client.mapDef);
    if (!r || !def?.doors?.length) return;
    if (def.id !== mapId) {
      clear();
      mapId = def.id;
    }
    if (!layer || !layer.isConnected) {
      /* (right after the canvas, inside the game's own box: over the field, under every HUD row) */
      boards.clear();
      layer = document.createElement('div');
      layer.id = 'world-door-labels';
      layer.setAttribute('aria-hidden', 'true');
      Object.assign(layer.style, { position: 'absolute', inset: '0', overflow: 'hidden', pointerEvents: 'none' });
      r.canvas.after(layer);
      rect = null;
    }
    const now = performance.now();
    if (!rect || now - rectAt > 500) {
      rect = layer.getBoundingClientRect();
      rectAt = now;
      const r0 = rect;
      avoid = [...document.querySelectorAll(CORNER_BUTTONS)].flatMap((e) => {
        const b = e.getBoundingClientRect();
        return b.width > 2 && b.height > 2 && getComputedStyle(e).visibility !== 'hidden' ? [{ x: b.left - r0.left - 4, y: b.top - r0.top - 4, w: b.width + 8, h: b.height + 8 }] : [];
      });
    }
    let inView = false;
    const st = standing();
    const item = getSettings().keys.item;
    for (const d of def.doors) {
      if (!d.label) continue;
      let b = boards.get(d.id);
      if (!b) {
        const el = document.createElement('div');
        el.setAttribute('data-testid', 'door-label');
        el.dataset.door = d.id;
        Object.assign(el.style, { position: 'absolute', left: '0', top: '0', display: 'none', boxSizing: 'border-box', padding: '0 6px', borderRadius: '4px', border: '1.5px solid #6b4a2b', background: '#f3e3b5', color: '#4a2f17', fontFamily: 'var(--body, sans-serif)', fontWeight: '700', whiteSpace: 'nowrap', willChange: 'transform' });
        const cover = document.createElement('div');
        cover.setAttribute('data-testid', 'door-closed');
        cover.dataset.door = d.id;
        Object.assign(cover.style, { position: 'absolute', left: '0', top: '0', display: 'none', boxSizing: 'border-box', borderRadius: '50%', border: '2px solid #6b4a2b', background: 'linear-gradient(#3a2a1c 0 42%, #c9b98f 42% 58%, #3a2a1c 58%)' });
        layer.append(cover, el);
        b = { el, cover, text: '', w: 0, font: 0, at: '', shown: false };
        boards.set(d.id, b);
      }
      const s = r.toScreen(d.at[0] + 0.5, d.at[1] + 0.5);
      const full = fullNow(d.id);
      const text = full ? `${d.label} · ${t('game.world.full')}` : doorBoardText(d.label, st?.id === d.id, item, keyLabel);
      const size = s ? doorLabelSize(s.k) : null;
      /* (out of sight, or the view not drawn yet: nothing shown, nothing measured) */
      const x = s ? s.x - rect.left : 0, y = s ? s.y - rect.top : 0;
      const seen = !!s && !!size && s.k > 0 && x > -200 && x < rect.width + 200 && y > -40 && y < rect.height + 40;
      if (seen && x >= 0 && x <= rect.width && y >= 0 && y <= rect.height) inView = true;
      if (!seen) {
        if (b.shown) {
          b.el.style.display = b.cover.style.display = 'none';
          b.shown = false;
          b.at = '';
        }
        continue;
      }
      if (text !== b.text || size!.font !== b.font || !b.shown) {
        b.el.textContent = b.text = text;
        b.font = size!.font;
        Object.assign(b.el.style, { display: 'block', height: `${size!.h}px`, lineHeight: `${size!.h - 3}px`, fontSize: `${size!.font}px`, background: full ? '#bdb5a4' : '#f3e3b5', color: full ? '#514739' : '#4a2f17' });
        b.el.dataset.full = full ? '1' : '';
        b.w = b.el.offsetWidth;
        b.shown = true;
        b.at = '';
      }
      const box = placeDoorLabel(d.out, { x, y, k: s!.k }, b.w, size!.h, { w: rect.width, h: rect.height }, avoid);
      const c = Math.round(s!.k * 0.76);
      const at = `${Math.round(box.x)},${Math.round(box.y)},${full ? c : 0},${Math.round(x)},${Math.round(y)}`;
      if (at === b.at) continue;
      b.at = at;
      b.el.style.transform = `translate(${Math.round(box.x)}px,${Math.round(box.y)}px)`;
      b.cover.style.display = full ? 'block' : 'none';
      if (full) Object.assign(b.cover.style, { width: `${c}px`, height: `${c}px`, transform: `translate(${Math.round(x - c / 2)}px,${Math.round(y - c / 2)}px)` });
    }
    if (inView) hidePointer();
    else showPointer(r, def, rect);
    drawRing(r, def, st, rect);
  };
  const drawRing = (r: Renderer, def: MapDef, st: { id: string; p: number } | null, view: DOMRect) => {
    const d = st ? def.doors?.find((x) => x.id === st.id) : undefined;
    const s = d ? r.toScreen(d.at[0] + 0.5, d.at[1] + 0.5) : null;
    if (!st || !d || !s || !layer) {
      if (ring && ring.svg.style.display !== 'none') {
        ring.svg.style.display = 'none';
        ring.at = '';
      }
      return;
    }
    if (!ring) {
      const NS = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(NS, 'svg');
      svg.setAttribute('data-testid', 'door-ring');
      svg.setAttribute('viewBox', '0 0 40 40');
      Object.assign(svg.style, { position: 'absolute', left: '0', top: '0', overflow: 'visible', willChange: 'transform' });
      const arc = document.createElementNS(NS, 'circle');
      for (const [k, v] of [['cx', '20'], ['cy', '20'], ['r', '17'], ['fill', 'none'], ['stroke', '#f3e3b5'], ['stroke-width', '3'], ['stroke-linecap', 'round'], ['pathLength', '100'], ['stroke-dasharray', '100'], ['transform', 'rotate(-90 20 20)']]) arc.setAttribute(k, v);
      svg.append(arc);
      layer.append(svg);
      ring = { svg, arc, at: '' };
    }
    /* (round the ball standing there, a little wider than it, so the arc reads on any ball's colour) */
    const size = Math.max(20, Math.round(s.k * 1.35));
    const at = `${Math.round(s.x - view.left - size / 2)},${Math.round(s.y - view.top - size / 2)},${size},${Math.round(st.p * 50)}`;
    if (at === ring.at) return;
    ring.at = at;
    Object.assign(ring.svg.style, { display: 'block', width: `${size}px`, height: `${size}px`, transform: `translate(${Math.round(s.x - view.left - size / 2)}px,${Math.round(s.y - view.top - size / 2)}px)` });
    ring.svg.dataset.door = st.id;
    ring.svg.dataset.p = st.p.toFixed(2);
    ring.arc.setAttribute('stroke-dashoffset', String(Math.round(100 - st.p * 100)));
  };
  return {
    /* (the frame loop runs only on a map with doors that are walked) */
    run(on: boolean) {
      if (on && !raf) raf = requestAnimationFrame(draw);
      else if (!on && raf) {
        cancelAnimationFrame(raf);
        raf = 0;
        clear();
      }
    },
  };
}

type Jump = 'ok' | 'here' | 'off' | 'busy';
let jumper: ((id: string) => Jump) | null = null;
let fullNowOf: ((id: string) => boolean) | null = null;
let moder: ((priv: boolean) => Jump) | null = null;
/* Back to group (ui/groupChip.tsx): into the leader's copy of place `place` (Go `with` the leader's copy; World follows
   by the group's record, server/groups.ts leaderAt), with the same fade; off outside a game */
let follower: ((place: string, room: string) => Jump) | null = null;
export const followLeader = (place: string, room: string): Jump => follower?.(place, room) ?? 'off';

export function startWorldDoors(client: GameClient, renderer: () => Renderer | null = () => null): () => void {
  if (!WORLD_LIVE && !HANG_DOORS_LIVE) return () => {};
  /* doors are walked on this map: any world map with WORLD_LIVE, a Hangouts place or your own place with HANG_DOORS_LIVE */
  const live = (id: string) => WORLD_LIVE || tripsFrom(id, HANG_DOORS_LIVE);
  let busy = false, refused = '', stopped = false, arrived = false;
  /* standing on a door (shared/world.ts dwellStep): which, since when, how full its ring is */
  let dwell: Dwell | null = null, ringP = 0, onDoor: Door | null = null;
  const standing = () => (onDoor && dwell && !busy ? { id: onDoor.id, p: ringP } : null);
  const mapId = () => client.mapDef?.id ?? '';
  /* doors that answered "full", until when */
  const fullTill = new Map<string, number>();
  const boards = doorBoards(client, renderer, (id) => (fullTill.get(id) ?? 0) > Date.now(), standing);
  const unpend = (to?: string) => {
    const p = leavePending();
    if (!p || (to !== undefined && p !== to)) return false;
    fade(false);
    doorHop(false);
    busy = false;
    return true;
  };
  const go = async (d: Door, withCode?: string) => {
    if (busy || stopped) return;
    busy = true;
    /* (the door time runs from the step onto the door: world-door-e2e reads it) */
    const t0 = performance.now() + performance.timeOrigin;
    const map = mapId();
    /* (a door's sign names where it leads; the world maps themselves stay out of the game's files: shared/worldMaps.ts
       builds the Hangouts places from built-in maps) */
    const to = d.label;
    fade(true, to ? t('game.world.going', { place: to }) : '');
    const from = groupRoomNow();
    let why = '';
    try {
      /* (a place: the browser id as on Go, and the room this page is in, for a private world's doors; your own place:
         Public or Private as the Hangouts page last said, unless following the leader's copy) */
      const body = { ...doorBody({ map, door: d.id, withCode, gid: guestId(), room: client.room?.code ?? undefined, privLive: false, privPref: isHomeMap(map) && savedPrivate() }), ...placeRegionBody(getSettings()) };
      const [r] = await Promise.all([api<{ code?: string; door?: string; home?: string; priv?: boolean }>('/world/door', { method: 'POST', body }), wait(DOOR_FADE_MS)]);
      const g = groupState().view;
      const lead = !!g && g.leader === g.you && !withCode;
      fullTill.delete(d.id);
      if (r.code) {
        keepDoor(r.code, r.door ?? '', t0);
        doorHop(true);
        /* (leave-to: the room here says "<name> went to <place>." when the copy is public and the account may say so;
           not on a follow into the leader's copy: lib/leaveTo.ts) */
        noteGoingTo(withCode ? undefined : PLACE_BY_ID[d.id]?.id, !!r.priv, mayShowWhere(currentMe(), getSettings()));
        navigate(`/g/${r.code}`);
        if (unpend(`/g/${r.code}`)) return;
        if (lead && from) void groupAction('walk', { room: from, map, door: d.id, to: r.code }).catch(() => {});
        return;
      }
      if (r.home) {
        try {
          sessionStorage.setItem('world:t0', String(t0));
        } catch {
          /* (no timing) */
        }
        if (lead && from) void groupAction('walk', { room: from, map, door: d.id, to: '' }).catch(() => {});
        doorHop(true);
        why = '';
        if (!why) return void unpend();
        doorHop(false);
      }
    } catch (e) {
      why = e instanceof Error ? e.message : '';
      if ((e as { data?: { full?: boolean } } | null)?.data?.full) fullTill.set(d.id, Date.now() + FULL_SHOW_MS);
    }
    /* refused: say why, then back to the room; the door rests until the ball leaves it */
    refused = d.id;
    fade(true, why || t('game.world.closed'));
    await wait(1200);
    fade(false);
    busy = false;
  };
  /* Public or Private for this place (priv), or following the leader's pick into their copy (withCode): Go's own request,
     answered by World's rules; the same fade, and a refusal (Private worlds are full right now) keeps you here */
  /* (to: Back to group's follow into the leader's copy of another place, `with` the leader's copy and `back`: that copy
     or nowhere; never walked. asked: the leave question was answered Leave already, so the page goes without asking) */
  const goMode = async (priv: boolean, withCode?: string, to?: string, asked = false) => {
    const map = mapId(), here = to ? PLACE_BY_ID[to] : PLACE_BY_MAP[map];
    if (busy || stopped || !here) return;
    busy = true;
    const t0 = performance.now() + performance.timeOrigin;
    fade(true, t('game.world.going', { place: here.name }));
    const from = groupRoomNow();
    let why = '';
    try {
      const [r] = await Promise.all([api<{ code?: string; left?: string[] }>(`/hangouts/${here.id}/join`, { method: 'POST', body: { gid: guestId(), ...(priv ? { private: true } : {}), ...(withCode ? { with: withCode } : {}), ...(to ? { back: true } : {}), ...placeRegionBody(getSettings()) } }), wait(DOOR_FADE_MS)]);
      keepLeftBehind(r.left);
      const g = groupState().view;
      const lead = !!g && g.leader === g.you && !withCode;
      /* (Back to group: the leader's copy or nowhere, never another copy of the place) */
      if (r.code && (!to || r.code === withCode)) {
        try {
          sessionStorage.setItem('world:t0', String(t0));
        } catch {
          /* (no timing) */
        }
        doorHop(true);
        navigate(`/g/${r.code}`, false, asked);
        if (unpend(`/g/${r.code}`)) return;
        if (lead && from) void groupAction('walk', { room: from, map, door: here.id, to: r.code }).catch(() => {});
        return;
      }
    } catch (e) {
      why = e instanceof Error ? e.message : '';
    }
    fade(true, why || t('game.world.closed'));
    await wait(1200);
    fade(false);
    busy = false;
  };
  const goHomeOf = async (name: string) => {
    if (busy || stopped) return;
    busy = true;
    fade(true, '');
    await wait(DOOR_FADE_MS);
    doorHop(true);
    const why = '';
    if (!why) return void unpend();
    doorHop(false);
    fade(true, why || t('game.world.closed'));
    await wait(1200);
    fade(false);
    busy = false;
  };
  /* the group's leader left this room (through a door or Back to group): ask the group at once, not at the next 4 s poll */
  let leaderHere = false;
  const watchLeader = () => {
    const g = groupState().view;
    const lead = g && g.leader !== g.you ? g.members.find((m) => m.id === g.leader)?.name : undefined;
    const here = !!lead && [...client.players.values()].some((p) => !p.bot && p.name === lead);
    if (leaderHere && !here) groupLeaderLeft();
    leaderHere = here;
  };
  const tick = () => {
    watchLeader();
    /* (the group hears which place this is: a member's Back to group may follow the leader here) */
    setGroupPlace(PLACE_BY_MAP[mapId()]?.id ?? '');
    const def = doorMap(client.mapDef);
    const doors = def?.doors;
    /* (a first-party world map: shared/worldMaps.ts names every one world-*, the Hangouts places too) */
    const on = !!def && live(def.id);
    label(on && def.id.startsWith('world-') && !!def.doors?.length ? def.name : null);
    /* in the room: fade in, and note how long the door took (world-door-e2e reads it) */
    if (!arrived && client.me) {
      arrived = true;
      try {
        const t0 = Number(sessionStorage.getItem('world:t0') ?? 0);
        if (t0) (window as { __worldDoorMs?: number }).__worldDoorMs = Math.round(performance.now() + performance.timeOrigin - t0);
        sessionStorage.removeItem('world:t0');
      } catch {
        /* (no timing) */
      }
      fade(false);
      
    }
    boards.run(on && !!doors?.length);
    if (!on || !doors?.length || busy) {
      dwell = onDoor = null;
      ringP = 0;
      return;
    }
    const p = client.myTile();
    const d = p ? doorAt(def, p[0], p[1]) : null;
    if (!d) refused = '';
    /* (a second on the door takes you; off it, the ring empties; a door just refused rests until the ball leaves it) */
    /* (only under the player's own input: a ball bumped or carried onto a door, or idle on one, waits for a key) */
    const now = performance.now();
    const st = dwellStep(dwell, d?.id ?? null, now, refused, lastMoveAt(now));
    dwell = st.dwell;
    ringP = st.p;
    onDoor = st.dwell ? d : null;
    if (st.go && d) {
      dwell = onDoor = null;
      ringP = 0;
      void go(d);
    }
  };
  /* the Use key on a door: at once (the door under the ball now, not at the last check: a key pressed the moment the
     ball reaches it counts) */
  const onKey = (e: KeyboardEvent) => {
    if (e.repeat || busy || stopped || e.ctrlKey || e.metaKey || e.altKey) return;
    if (typingKey(e)) return;
    if (!isUseKey(e.code, getSettings().keys.item)) return;
    const def = doorMap(client.mapDef), p = client.myTile();
    const d = def && live(def.id) && p ? doorAt(def, p[0], p[1]) : null;
    if (!d || d.id === refused) return;
    dwell = onDoor = null;
    ringP = 0;
    void go(d);
  };
  addEventListener('keydown', onKey);
  const timer = setInterval(tick, 50);
  const myFull = (id: string) => (fullTill.get(id) ?? 0) > Date.now();
  const myJump = (id: string): Jump => {
    const def = doorMap(client.mapDef), here = def ? PLACE_BY_MAP[def.id] : undefined, to = PLACE_BY_ID[id];
    /* (a place, or your own place: no door there but the Plaza's; World answers any place by its id) */
    if (!def || (!here && !isHomeMap(def.id)) || !to || !live(def.id)) return 'off';
    if (here?.id === id) return 'here';
    if (busy) return 'busy';
    const d = placeDoor(def, id);
    if (!d) return 'off';
    void go(d);
    return 'ok';
  };
  const myMode = (priv: boolean): Jump => {
    const def = client.mapDef;
    return 'off';
  };
  /* (the newest game's; a room change may clean the last one up after the next one started) */
  jumper = myJump;
  const myFollow = (place: string, room: string): Jump => {
    if (!PLACE_BY_ID[place] || !room) return 'off';
    if (busy) return 'busy';
    if (askLeaveFirst(`/g/${room}`, () => void goMode(false, room, place, true))) return 'ok';
    void goMode(false, room, place);
    return 'ok';
  };
  follower = myFollow;
  fullNowOf = myFull;
  moder = myMode;
  /* a follow wins over the ball's own wait on a door: the wait is dropped before the follow starts */
  const dropWait = () => {
    dwell = onDoor = null;
    ringP = 0;
  };
  setGroupWalk((w) => {
    const here = PLACE_BY_MAP[mapId()];
    
    /* (a Home door walk: only on a Hangouts place with that door, never a game map, F3) */
    const home = live(w.map) && w.map === mapId() ? homeWalkOf(doorMap(client.mapDef), w) : null;
    if (home) return void (dropWait(), goHomeOf(home));
    const d = live(w.map) ? walkDoor(doorMap(client.mapDef), w) : null;
    if (d) void (dropWait(), go(d, w.to || undefined));
  });
  return () => {
    stopped = true;
    clearInterval(timer);
    removeEventListener('keydown', onKey);
    if (jumper === myJump) jumper = null;
    if (follower === myFollow) follower = null;
    if (fullNowOf === myFull) fullNowOf = null;
    if (moder === myMode) moder = null;
    setGroupWalk(null);
    boards.run(false);
    label(null);
  };
}
