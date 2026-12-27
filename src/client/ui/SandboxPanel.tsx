/* The sandbox's side panel, offline (pages/Sandbox.tsx, the game in this tab) and online (a private game in sandbox
 mode, shown by Play.tsx). One panel: offline its actions call the local game; online they're {t: 'sandbox'}
 messages the room checks (server/sandboxRoom.ts). Online the host sees everything plus who may use tools and
 "can't pop" for everyone or one player; others see team and respawn, and teleport, powerups and their own can't pop
 while the host lets everyone use tools. */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { puInfo } from '../../shared/puInfo';
import { POWERUPS, TEAM_BLUE, TEAM_RED, TEAM_SPEC, type PowerupKind, type Team } from '../../shared/constants';
import { parseMap, type MapDef } from '../../shared/map';
import { QUEUE_LABEL, queueOf } from '../../shared/maps/queues';
/* (the built-in maps load on first use; the list takes them in when they come: lib/builtinMaps.ts) */
import { builtinListsShown, useShownBuiltins } from '../lib/builtinMaps';
import { builtinList, isBuiltinId } from '../lib/builtinIndex';
import { isRemovedBuiltin } from '../../shared/removedMaps';
import { SANDBOX_GRAVITY_MAP, SANDBOX_MAP } from '../../shared/maps/sandbox';
import { CONTRAPTIONS_GRAVITY_MAP, CONTRAPTIONS_MAP } from '../../shared/maps/contraptions';
import { SANDPIT_GRAVITY_MAP, SANDPIT_MAP } from '../../shared/maps/sandpit';
import { LAB_MAPS } from '../../shared/maps/lab';
import { TRY_GROUPS, TRY_ITEMS, TRY_LINKS, type TryItem } from '../../shared/tryNew';
import { navigate } from '../lib/router';
import { BOT_LEVEL_LABEL } from '../../shared/protocol';
import { PHYSICS_NAMES, powerupsFor } from '../../shared/rules';
import { BOT_MODE_LABEL, SANDBOX_BOT_MODES, SANDBOX_LEVELS, SANDBOX_MAX_BOTS, SANDBOX_SPEEDS, speedLabel, type SandboxAction, type SandboxBots } from '../../shared/sandbox';
import type { GameClient } from '../game/client';
import { drawPowerup } from '../game/render';
import { api, type Me } from '../lib/api';
import { useMe } from '../lib/me';
import { useOfflineMaps } from '../lib/offlineMaps';
import { queuedDrafts } from '../lib/offlineDrafts';
import { IconBot, IconCopy, IconCube } from './icons';
import { MapSearch, type MapOption } from './MapSearch';
import '../pages/sandbox.css';
import { EDITOR_TABS_LIVE } from '../editor/tabsLive';
import { newestDocDef } from '../editor/docs';

/* the editor's draft on this device (pages/Editor.tsx DRAFT_KEY): offline only */
const DEVICE_DRAFT = 'tagballs.editorDraft';

export function deviceDraft(): MapDef | null {
  /* several maps at once (editor/docs.ts): the newest map on this device */
  if (EDITOR_TABS_LIVE) return newestDocDef();
  try {
    const d = JSON.parse(localStorage.getItem(DEVICE_DRAFT) ?? 'null') as MapDef | null;
    return d && Array.isArray(d.tiles) && d.tiles.length ? d : null;
  } catch {
    return null;
  }
}
/* a map that loads, or null */
export function playable(d: MapDef | null | undefined) {
  if (!d) return null;
  try {
    parseMap(d);
    return d;
  } catch {
    return null;
  }
}
/* Map choices are 'sandbox' (the showcase), a built-in id, 'device', 'pub:<id>' or 'draft:<id>'. A server room knows
   them by the map's own id: the showcase, built-ins, published 'u-…' and drafts 'd-…' (the device draft can't go). */
export const serverMapId = (choice: string) => (choice.startsWith('pub:') ? choice.slice(4) : choice.startsWith('draft:') ? choice.slice(6) : choice);
const choiceOf = (mapId: string) => (mapId.startsWith('u-') ? `pub:${mapId}` : mapId.startsWith('d-') ? `draft:${mapId}` : mapId);

/* The maps to pick: the showcase (always), the built-in maps once loaded, this device's editor draft (offline), then
   your drafts and published maps once the server answers. */
export function useSandboxMaps(me: Me | null | undefined, online: boolean): MapOption[] {
  /* (the built-in maps by name from the index, with their pictures and features once the picker has been shown and
     every list is made: never mid-game, lib/builtinMaps.ts) */
  const B = useShownBuiltins();
  const [remote, setRemote] = useState<MapOption[]>([]);
  useEffect(() => {
    let live = true;
    const pubs = api<{ maps: { id: string; name: string; author: string; builtin: boolean }[] }>('/maps?lite=1')
      .then((r) => r.maps.filter((m) => !m.builtin).map((m) => ({ id: `pub:${m.id}`, name: m.name, tag: `by ${m.author}` })))
      .catch(() => [] as MapOption[]);
    const drafts = me
      ? api<{ drafts: { id: string; name: string }[] }>('/drafts').then((r) => r.drafts.map((d) => ({ id: `draft:${d.id}`, name: d.name || 'Untitled', tag: 'Your draft' }))).catch(() => [] as MapOption[])
      : Promise.resolve([] as MapOption[]);
    void Promise.all([drafts, pubs]).then(([d, p]) => live && setRemote([...d, ...p]));
    return () => {
      live = false;
    };
  }, [me?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  /* offline mode: maps kept on this device and drafts waiting to sync ('off:<id>', 'queued:<key>'; this tab only) */
  const kept = useOfflineMaps();
  return useMemo<MapOption[]>(() => {
    const dev = online ? null : playable(deviceDraft());
    const onDevice: MapOption[] = online
      ? []
      : [
          ...queuedDrafts().flatMap((q) => (playable(q.map) ? [{ id: `queued:${q.key}`, name: q.map.name || 'Untitled', def: q.map, tag: 'Offline · draft to sync' }] : [])),
          ...kept.flatMap((m) => (playable(m.def) ? [{ id: `off:${m.id}`, name: m.name, def: m.def, tag: `Offline${m.author ? ` · by ${m.author}` : ''}` }] : [])),
        ];
    return [
      { id: 'sandbox', name: SANDBOX_MAP.name, def: SANDBOX_MAP, tag: 'Every piece' },
      { id: SANDBOX_GRAVITY_MAP.id, name: SANDBOX_GRAVITY_MAP.name, def: SANDBOX_GRAVITY_MAP, tag: 'Every gravity piece' },
      { id: CONTRAPTIONS_MAP.id, name: CONTRAPTIONS_MAP.name, def: CONTRAPTIONS_MAP, tag: 'Every contraption' },
      { id: CONTRAPTIONS_GRAVITY_MAP.id, name: CONTRAPTIONS_GRAVITY_MAP.name, def: CONTRAPTIONS_GRAVITY_MAP, tag: 'Gravity contraptions' },
      { id: SANDPIT_MAP.id, name: SANDPIT_MAP.name, def: SANDPIT_MAP, tag: 'Sand and a ball pit' },
      { id: SANDPIT_GRAVITY_MAP.id, name: SANDPIT_GRAVITY_MAP.name, def: SANDPIT_GRAVITY_MAP, tag: 'Gravity sand and pit' },
      /* the test lab (shared/maps/lab.ts): big CTF maps with the newer features */
      ...LAB_MAPS.map((m) => ({ id: m.id, name: m.name, def: m, tag: 'Test lab' })),
      ...(dev ? [{ id: 'device', name: dev.name || 'Untitled', def: dev, tag: 'Editor draft' }] : []),
      ...onDevice,
      ...remote.filter((o) => o.id.startsWith('draft:')),
      ...(B ? B.BUILTIN_MAPS.map((m) => ({ id: m.id, name: m.name, def: m as MapDef | undefined, tag: QUEUE_LABEL[queueOf(m)] })) : builtinList().map((r) => ({ id: r.id, name: r.name, def: undefined, tag: QUEUE_LABEL[r.gravity ? 'gravity' : r.mode] })))
        .filter((m) => /* (not removed by an admin) */ !isRemovedBuiltin(m.id)),
      /* (a built-in map is listed once, above) */
      ...remote.filter((o) => o.id.startsWith('pub:') && !(B ? B.BUILTIN_BY_ID[o.id.slice(4)] : isBuiltinId(o.id.slice(4)))),
    ];
  }, [remote, online, kept, B]);
}

/* The powerup's map icon, drawn by the game itself (as on the Learn page). */
const PU_CODE = Object.fromEntries(POWERUPS.map((k, i) => [k, i + 1])) as Record<PowerupKind, number>;
function PuIcon({ kind, size = 24 }: { kind: PowerupKind; size?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const px = size * Math.min(window.devicePixelRatio || 1, 2);
    c.width = c.height = px;
    const g = c.getContext('2d')!;
    g.setTransform(px, 0, 0, px, px / 2, px / 2);
    drawPowerup(g, 0, 0, PU_CODE[kind], 0, 0);
  }, [kind, size]);
  return <canvas ref={ref} style={{ width: size, height: size }} aria-hidden />;
}

/* The powerups this game gives, by the room's own rule (shared/rules.ts powerupsFor, as Room.puKinds: the game's rules,
   whether the map has gravity, the map's own pool), read from the game shown: the gravity powerups only on a gravity
   map. Every powerup until the game is up. */
function usePuKinds(client: GameClient | null | undefined): readonly PowerupKind[] {
  const sub = useMemo(() => (l: () => void) => client?.subscribe(l) ?? (() => {}), [client]);
  const room = useSyncExternalStore(sub, () => client?.room ?? null);
  const map = useSyncExternalStore(sub, () => client?.map ?? null);
  return useMemo(() => (room ? powerupsFor(room.settings.rules, !!map?.gravity, map?.def.powerups) : POWERUPS), [room, map]);
}

interface PanelState {
  /* the map choice (see serverMapId) */
  map: string;
  team: Team;
  physics: number;
  bots: SandboxBots;
  speed: number;
  /* you can't pop */
  invincible: boolean;
}

interface PanelActions {
  pickMap(id: string): void;
  team(t: Team): void;
  respawn(): void;
  reset(): void;
  teleport(x: number, y: number): void;
  bots(b: Partial<SandboxBots>): void;
  give(k: PowerupKind): void;
  physics(i: number): void;
  speed(k: number): void;
  invincible(v: boolean): void;
}

/* online only: the host's room-wide switches, and the people here for "can't pop" one by one */
interface OnlineBits {
  tools: boolean;
  safeAll: boolean;
  people: { id: number; name: string; team: Team; safe: boolean; you: boolean }[];
  setTools(v: boolean): void;
  setSafeAll(v: boolean): void;
  setSafe(id: number, v: boolean): void;
}

export function SandboxPanel(props: {
  open: boolean;
  onToggle(): void;
  state: PanelState;
  act: PanelActions;
  maps: MapOption[];
  /* the current map, if it isn't in `maps` yet */
  current?: { id: string; name: string; def?: MapDef } | null;
  msg?: string;
  /* the host's tools (offline: always), and whether you may use the personal tools */
  host: boolean;
  tools: boolean;
  online?: OnlineBits;
  /* who hosts, for the others' panel */
  hostName?: string;
  /* the drawn field: clicks there teleport while it's on */
  toWorld: () => ((x: number, y: number) => { x: number; y: number }) | null;
  /* below everything: Play with friends (offline), the invite link (online) */
  foot?: ReactNode;
  /* Try new stuff (shared/tryNew.ts): a row loads its map and puts your ball by the feature (offline) */
  onTry?: (item: TryItem) => void;
  /* the game it drives: its powerups are the buttons (usePuKinds) */
  client?: GameClient | null;
}) {
  const { open, state: s, act, host, tools, online } = props;
  const puKinds = usePuKinds(props.client);
  const panelScroll = useKeptScroll('panel');
  const [tele, setTele] = useState(false);
  const teleOn = tele && tools;
  const actRef = useRef(act);
  actRef.current = act;
  const worldRef = useRef(props.toWorld);
  worldRef.current = props.toWorld;
  /* teleport: a click on the field puts you there (the game's own clicks wait while it's on) */
  useEffect(() => {
    if (!teleOn) return;
    const down = (e: PointerEvent) => {
      if (e.button !== 0 || !(e.target as Element).closest?.('.game-canvas')) return;
      const w = worldRef.current()?.(e.clientX, e.clientY);
      if (!w) return;
      e.stopPropagation();
      e.preventDefault();
      actRef.current.teleport(w.x, w.y);
    };
    window.addEventListener('pointerdown', down, true);
    return () => window.removeEventListener('pointerdown', down, true);
  }, [teleOn]);

  const shown = props.maps.some((o) => o.id === s.map) || !props.current ? props.maps : [props.current, ...props.maps];
  /* + and - count from what was last asked until the room's answer comes; 2 s on, or once the room has it, from the
     room's count again */
  const asked = useRef<Record<'red' | 'blue', { n: number; at: number } | null>>({ red: null, blue: null });
  const step = (team: 'red' | 'blue', d: number) => {
    const a = asked.current[team], now = performance.now();
    const from = a && a.n !== s.bots[team] && now - a.at < 2000 ? a.n : s.bots[team];
    const n = Math.max(0, Math.min(SANDBOX_MAX_BOTS, from + d));
    asked.current[team] = { n, at: now };
    act.bots({ on: true, [team]: n });
  };
  const pick = (id: string) => {
    /* the keys go back to the game */
    (document.activeElement as HTMLElement | null)?.blur?.();
    if (id !== s.map) act.pickMap(id);
  };
  const mode = s.bots.mode ?? 'play';

  return (
    /* buttons never keep the focus: Space is the game's action key, not "press it again" */
    <aside ref={panelScroll.ref} onScroll={panelScroll.onScroll} className={`sb-panel${open ? '' : ' closed'}`} data-teleport={teleOn ? 1 : 0} data-testid="sb-panel" data-online={online ? 1 : 0} data-host={host ? 1 : 0} onMouseDown={(e) => (e.target as Element).closest('button, label') && e.preventDefault()}>
      <button className="sb-head" aria-expanded={open} data-testid="sb-toggle" onClick={props.onToggle}>
        <IconCube size={16} />
        <span>Sandbox{online && !host && props.hostName ? <small className="sb-hosts"> · {props.hostName} hosts</small> : null}</span>
        <i className="sb-chev" aria-hidden />
      </button>
      {open && (
        <div className="sb-body">
          {host ? (
            /* (the built-in lists are made only while the picker has the focus: lib/builtinMaps.ts) */
            <div className="sb-map" onFocus={() => builtinListsShown(true)} onBlur={() => builtinListsShown(false)}>
              <MapSearch value={s.map} options={shown} onPick={pick} />
              {props.msg && <span className="sb-msg">{props.msg}</span>}
            </div>
          ) : (
            props.current && <div className="sb-mapname">{props.current.name}</div>
          )}
          {host && props.onTry && <TryNew maps={props.maps} onTry={props.onTry} />}

          <div className="sb-row">
            <div className="sb-seg sb-team" role="radiogroup" aria-label="Team">
              {([TEAM_RED, TEAM_BLUE] as Team[]).map((t) => (
                <button key={t} role="radio" aria-checked={s.team === t} className={`${t === TEAM_RED ? 'red' : 'blue'}${s.team === t ? ' on' : ''}`} onClick={() => act.team(t)}>
                  {t === TEAM_RED ? 'Red' : 'Blue'}
                </button>
              ))}
            </div>
            <button className="btn sm" data-testid="sb-respawn" onClick={() => act.respawn()}>Respawn</button>
            {host && <button className="btn sm ghost" data-testid="sb-reset" onClick={() => act.reset()}>Reset</button>}
          </div>
          {tools && (
            <label className="toggle sb-tog">
              <span>Click to teleport</span>
              <input type="checkbox" checked={tele} data-testid="sb-tele" onChange={(e) => setTele(e.target.checked)} />
              <i />
            </label>
          )}

          {host && (
            <section>
              <label className="toggle sb-tog">
                <span><IconBot size={15} /> Bots</span>
                <input type="checkbox" checked={s.bots.on} data-testid="sb-bots" onChange={(e) => act.bots({ on: e.target.checked })} />
                <i />
              </label>
              <div className={`sb-bots${s.bots.on ? '' : ' off'}`}>
                {(['red', 'blue'] as const).map((t) => (
                  <span key={t} className={`sb-count ${t}`}>
                    <button aria-label={`Fewer ${t} bots`} data-testid={`sb-less-${t}`} onClick={() => step(t, -1)}>−</button>
                    <b data-testid={`sb-n-${t}`}>{s.bots[t]}</b>
                    <button aria-label={`More ${t} bots`} data-testid={`sb-more-${t}`} onClick={() => step(t, 1)}>+</button>
                  </span>
                ))}
              </div>
              <div className="mode-chips sb-chips" role="radiogroup" aria-label="Bot level">
                {SANDBOX_LEVELS.map((l) => (
                  <button key={l} role="radio" aria-checked={s.bots.level === l} className={s.bots.level === l ? 'on' : ''} onClick={() => act.bots({ level: l })}>{BOT_LEVEL_LABEL[l]}</button>
                ))}
              </div>
              <div className="mode-chips sb-chips" role="radiogroup" aria-label="What bots do" data-testid="sb-botmode">
                {SANDBOX_BOT_MODES.map((m) => (
                  <button key={m} role="radio" aria-checked={mode === m} data-mode={m} className={mode === m ? 'on' : ''} onClick={() => act.bots({ mode: m })}>{BOT_MODE_LABEL[m]}</button>
                ))}
              </div>
            </section>
          )}

          {tools && (
            <section>
              <h4>Powerup</h4>
              <div className="sb-pu" data-testid="sb-pu">
                {puKinds.map((k) => (
                  <button key={k} data-tip={puInfo(k).name} aria-label={puInfo(k).name} data-pu={k} onClick={() => act.give(k)}>
                    <PuIcon kind={k} />
                  </button>
                ))}
              </div>
            </section>
          )}

          {host && (
            <section className="sb-two">
              <div>
                <h4>Physics</h4>
                <div className="mode-chips sb-chips" role="radiogroup" aria-label="Physics">
                  {PHYSICS_NAMES.map((n, i) => (
                    <button key={n} role="radio" aria-checked={s.physics === i} className={s.physics === i ? 'on' : ''} onClick={() => act.physics(i)}>{n}</button>
                  ))}
                </div>
              </div>
              <div>
                <h4>Speed</h4>
                <div className="mode-chips sb-chips" role="radiogroup" aria-label="Speed">
                  {SANDBOX_SPEEDS.map((k) => (
                    <button key={k} role="radio" aria-checked={s.speed === k} data-speed={k} className={s.speed === k ? 'on' : ''} onClick={() => act.speed(k)}>{speedLabel(k)}</button>
                  ))}
                </div>
              </div>
            </section>
          )}
          {!host && online && s.speed !== 1 && <div className="sb-note">Speed {speedLabel(s.speed)}</div>}
          {tools && (
            <label className="toggle sb-tog">
              <span>Can’t pop</span>
              <input type="checkbox" checked={s.invincible} disabled={!!online?.safeAll} data-testid="sb-invincible" onChange={(e) => act.invincible(e.target.checked)} />
              <i />
            </label>
          )}
          {!tools && <div className="sb-note">{props.hostName ?? 'The host'} has the tools.</div>}

          {host && online && (
            <section data-testid="sb-host">
              <label className="toggle sb-tog">
                <span>Everyone can use tools</span>
                <input type="checkbox" checked={online.tools} data-testid="sb-tools" onChange={(e) => online.setTools(e.target.checked)} />
                <i />
              </label>
              <h4>Can’t pop</h4>
              <div className="sb-people" aria-label="Can’t pop">
                <button className={`sb-person all${online.safeAll ? ' on' : ''}`} aria-pressed={online.safeAll} data-testid="sb-safeall" onClick={() => online.setSafeAll(!online.safeAll)}>Everyone</button>
                {!online.safeAll && online.people.filter((p) => !p.you).map((p) => (
                  <button key={p.id} className={`sb-person t${p.team}${p.safe ? ' on' : ''}`} aria-pressed={p.safe} onClick={() => online.setSafe(p.id, !p.safe)}>
                    {p.name}
                  </button>
                ))}
              </div>
            </section>
          )}
          {props.foot}
        </div>
      )}
    </aside>
  );
}

const keptScroll = new Map<string, number>();
function useKeptScroll(key: string) {
  const ref = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const el = ref.current, want = keptScroll.get(key) ?? 0;
    if (el && want && Math.abs(el.scrollTop - want) > 1) el.scrollTop = want;
  });
  return {
    ref: (el: HTMLElement | null) => void (ref.current = el),
    onScroll: (e: { currentTarget: HTMLElement }) => void keptScroll.set(key, e.currentTarget.scrollTop),
  };
}

/* Try new stuff (shared/tryNew.ts): the rows whose map is here and has the feature, by group; a click loads the map
   and puts your ball by it. Open or shut is remembered on this device. */
const TRY_KEY = 'tb:sandbox-try-open';
function TryNew({ maps, onTry }: { maps: MapOption[]; onTry: (item: TryItem) => void }) {
  const listScroll = useKeptScroll('try');
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem(TRY_KEY) !== '0';
    } catch {
      return true;
    }
  });
  const rows = useMemo(() => {
    const byId = new Map(maps.map((m) => [m.id, m]));
    return TRY_ITEMS.flatMap((it) => {
      const m = byId.get(it.map);
      /* (a built-in map listed by name only, until its lists are made, is taken to have it) */
      return m && (m.def ? !it.has || it.has(m.def) : isBuiltinId(m.id)) ? [{ it, map: m.name }] : [];
    });
  }, [maps]);
  const toggle = (v: boolean) => {
    setOpen(v);
    try {
      localStorage.setItem(TRY_KEY, v ? '1' : '0');
    } catch {
      /* not remembered */
    }
  };
  if (!rows.length) return null;
  return (
    <details className="sb-try" open={open} data-testid="sb-try" onToggle={(e) => toggle((e.target as HTMLDetailsElement).open)}>
      <summary>Try new stuff <small>{rows.length + TRY_LINKS.length}</small></summary>
      <div className="sb-try-list" ref={listScroll.ref} onScroll={listScroll.onScroll}>
        {TRY_GROUPS.map((g) => {
          const here = rows.filter((r) => r.it.group === g);
          const links = TRY_LINKS.filter((l) => l.group === g);
          if (!here.length && !links.length) return null;
          return (
            <div key={g} className="sb-try-group">
              <h5>{g}</h5>
              {here.map(({ it, map }) => (
                <button key={it.id} data-try={it.id} title={it.tip ?? it.name} onClick={() => onTry(it)}>
                  <span>{it.name}</span>
                  <small>{map}</small>
                </button>
              ))}
              {links.map((l) => (
                <button key={l.id} data-try-link={l.id} title={l.tip ?? l.name} onClick={() => navigate(l.link)}>
                  <span>{l.name}</span>
                  <small>Opens a page</small>
                </button>
              ))}
            </div>
          );
        })}
      </div>
    </details>
  );
}

/* ---------- online: the panel in a sandbox room (Play.tsx) ---------- */

const OPEN_KEY = 'tb:sandbox-online-open';
function readOpen() {
  try {
    return localStorage.getItem(OPEN_KEY) !== '0';
  } catch {
    return true;
  }
}

export function OnlineSandbox({ client, toWorld }: { client: GameClient; toWorld: () => ((x: number, y: number) => { x: number; y: number }) | null }) {
  const me = useMe();
  const maps = useSandboxMaps(me, true);
  const [open, setOpen] = useState(readOpen);
  const [copied, setCopied] = useState(false);
  const room = client.room;
  const sb = room?.sandbox;
  if (!room || !sb) return null;
  const you = client.players.get(client.you);
  const host = !!you?.host;
  const tools = host || sb.tools;
  const send = (a: SandboxAction) => client.send({ t: 'sandbox', ...a });
  const hostP = [...client.players.values()].find((p) => p.host);
  const team = you?.team === TEAM_BLUE ? TEAM_BLUE : TEAM_RED;
  const state: PanelState = {
    map: choiceOf(room.mapId), team, physics: sb.physics, bots: sb.bots, speed: sb.speed,
    invincible: sb.safeAll || sb.safe.includes(client.you),
  };
  const act: PanelActions = {
    pickMap: (id) => send({ a: 'map', mapId: serverMapId(id) }),
    team: (t) => send({ a: 'team', team: t }),
    respawn: () => send({ a: 'respawn' }),
    reset: () => send({ a: 'reset' }),
    teleport: (x, y) => send({ a: 'teleport', x, y }),
    bots: (b) => send({ a: 'bots', ...b }),
    give: (k) => send({ a: 'give', kind: k }),
    physics: (i) => send({ a: 'physics', set: i }),
    speed: (k) => send({ a: 'speed', k }),
    invincible: (v) => send({ a: 'safe', on: v }),
  };
  const people = [...client.players.values()].filter((p) => !p.bot && !p.spare && p.team !== TEAM_SPEC).map((p) => ({ id: p.id, name: p.name, team: p.team, safe: sb.safe.includes(p.id), you: p.id === client.you }));
  const online: OnlineBits = {
    tools: sb.tools, safeAll: sb.safeAll, people,
    setTools: (v) => send({ a: 'tools', on: v }),
    setSafeAll: (v) => send({ a: 'safeAll', on: v }),
    setSafe: (id, v) => send({ a: 'safe', on: v, id }),
  };
  /* the invite: the group's page if this game came from one, else the game's own link */
  const group = new URLSearchParams(location.search).get('group');
  const link = group ? `${location.origin}/group/${group}` : `${location.origin}/g/${room.code ?? ''}`;
  const foot = (
    <section className="sb-foot">
      <button
        className="btn sm"
        data-testid="sb-invite"
        onClick={() => void navigator.clipboard?.writeText(link).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }).catch(() => {})}
      >
        <IconCopy size={14} />
        {copied ? 'Copied' : 'Copy invite link'}
      </button>
    </section>
  );
  return (
    <SandboxPanel
      open={open}
      onToggle={() => {
        setOpen(!open);
        try {
          localStorage.setItem(OPEN_KEY, open ? '0' : '1');
        } catch {
          /* not remembered */
        }
      }}
      state={state}
      act={act}
      maps={maps}
      current={{ id: choiceOf(room.mapId), name: room.mapName }}
      host={host}
      tools={tools}
      online={online}
      hostName={hostP?.name}
      toWorld={toWorld}
      foot={foot}
      client={client}
    />
  );
}

