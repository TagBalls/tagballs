/* The sandbox (/sandbox): free play on any map in this tab, with a side panel (game/sandbox.ts runs the game; the
 panel is ui/SandboxPanel.tsx, shared with online sandboxes). Built-in maps, the showcase (shared/maps/sandbox.ts,
 the default), published maps, your drafts and this device's editor draft. No clock, no score limit, nothing saved.
 The panel's choices are remembered on this device. "Play with friends" makes a group in sandbox mode, opens its
 game and copies the group's invite link. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { TEAM_BLUE, TEAM_RED, type Team } from '../../shared/constants';
import type { MapDef } from '../../shared/map';
/* (a built-in map loads alone when it's asked for, not all of them and not with the page: lib/builtinMap.ts) */
import { builtinMapNow, loadBuiltinMap } from '../lib/builtinMap';
/* (the index of them comes with the page: the map is asked for at once) */
import { isBuiltinId } from '../lib/builtinIndex';
import { SANDBOX_GRAVITY_MAP, SANDBOX_MAP } from '../../shared/maps/sandbox';
import { CONTRAPTIONS_GRAVITY_MAP, CONTRAPTIONS_MAP } from '../../shared/maps/contraptions';
import { SANDPIT_GRAVITY_MAP, SANDPIT_MAP } from '../../shared/maps/sandpit';
import { LAB_BY_ID } from '../../shared/maps/lab';
import { TRY_ITEMS, tryPoint, type TryItem } from '../../shared/tryNew';
import type { BotLevel } from '../../shared/protocol';
import { SANDBOX_BOT_MODES, SANDBOX_DEFAULT_BOTS, SANDBOX_LEVELS, SANDBOX_MAX_BOTS, SANDBOX_PHYSICS, SANDBOX_SPEEDS, type SandboxBotMode, type SandboxBots } from '../../shared/sandbox';
import type { GroupView } from '../../shared/groups';
import { localUser } from '../game/localBits';
import { SandboxGame } from '../game/sandbox';
import { api } from '../lib/api';
import { offlineMap, offlineMapDef } from '../lib/offlineMaps';
import { queuedDraft } from '../lib/offlineDrafts';
import { isOnline } from '../lib/net';
import { makeGroup } from '../lib/group';
import { useMe } from '../lib/me';
import { navigate } from '../lib/router';
import { IconUsers } from '../ui/icons';
import { guestId } from '../ui/online';
import { deviceDraft, playable, SandboxPanel, serverMapId, useSandboxMaps } from '../ui/SandboxPanel';
import { useFrameGame } from '../lib/playWindow';
import Play, { type LocalPlay } from './Play';
import { LoadWait, Spin } from '../ui/loadWait';
import { GroupGrew } from '../ui/groupGrew';
import { tabGroup } from '../lib/tabGroup';
import './sandbox.css';



const KEY = 'tb:sandbox';

interface Saved {
  open: boolean;
  /* 'sandbox' (the showcase), a built-in id, 'device', 'pub:<id>' or 'draft:<id>' */
  map: string;
  team: Team;
  physics: number;
  bots: SandboxBots;
  speed: number;
  invincible: boolean;
}

/* a saved choice is kept; anything missing gets the first-time default (bots on, 2 Elite a side, playing) */
function clean(v: Partial<Saved> | null): Saved {
  const b = (v?.bots ?? {}) as Partial<SandboxBots>;
  const d = SANDBOX_DEFAULT_BOTS;
  const n = (x: unknown, dv: number) => (typeof x === 'number' && x >= 0 && x <= SANDBOX_MAX_BOTS ? Math.round(x) : dv);
  return {
    open: v?.open !== false,
    map: typeof v?.map === 'string' && v.map ? v.map : 'sandbox',
    team: v?.team === TEAM_BLUE ? TEAM_BLUE : TEAM_RED,
    /* Classic physics unless you picked TagBalls */
    physics: v?.physics === 0 || v?.physics === 1 ? v.physics : SANDBOX_PHYSICS,
    bots: {
      on: typeof b.on === 'boolean' ? b.on : d.on, red: n(b.red, d.red), blue: n(b.blue, d.blue),
      level: SANDBOX_LEVELS.includes(b.level as BotLevel) ? (b.level as BotLevel) : d.level,
      mode: SANDBOX_BOT_MODES.includes(b.mode as SandboxBotMode) ? b.mode : 'play',
    },
    speed: (SANDBOX_SPEEDS as readonly number[]).includes(v?.speed as number) ? (v!.speed as number) : 1,
    invincible: !!v?.invincible,
  };
}
function load(): Saved {
  try {
    return clean(JSON.parse(localStorage.getItem(KEY) ?? 'null'));
  } catch {
    return clean(null);
  }
}
function save(s: Saved) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* not remembered */
  }
}
/* the map for a choice, if it's here already (not one to fetch) */
function localDef(id: string): MapDef | null {
  if (id === 'sandbox') return SANDBOX_MAP;
  if (id === SANDBOX_GRAVITY_MAP.id) return SANDBOX_GRAVITY_MAP;
  if (id === CONTRAPTIONS_MAP.id) return CONTRAPTIONS_MAP;
  if (id === CONTRAPTIONS_GRAVITY_MAP.id) return CONTRAPTIONS_GRAVITY_MAP;
  if (id === SANDPIT_MAP.id) return SANDPIT_MAP;
  if (id === SANDPIT_GRAVITY_MAP.id) return SANDPIT_GRAVITY_MAP;
  if (LAB_BY_ID[id]) return LAB_BY_ID[id];
  if (id === 'device') return playable(deviceDraft());
  /* offline mode: a map kept on this device (once loaded), a draft waiting to sync */
  if (id.startsWith('off:')) return playable(offlineMap(id.slice(4))?.def);
  if (id.startsWith('queued:')) return playable(queuedDraft(id.slice(7))?.map);
  return builtinMapNow(id);
}
async function fetchDef(id: string): Promise<MapDef | null> {
  if (id.startsWith('off:')) return playable((await offlineMapDef(id.slice(4)))?.def);
  /* offline: your draft from what this device has (edits waiting to sync, or the copy kept offline) */
  if (id.startsWith('draft:') && !isOnline()) return playable(queuedDraft(id.slice(6))?.map ?? (await offlineMapDef(id.slice(6)))?.def);
  if (id.startsWith('pub:')) return playable((await api<{ map: MapDef }>(`/maps/${encodeURIComponent(id.slice(4))}`)).map);
  if (id.startsWith('draft:')) return playable((await api<{ draft: { map: MapDef } }>(`/drafts/${encodeURIComponent(id.slice(6))}`)).draft.map);
  /* a built-in map */
  return isBuiltinId(id) ? loadBuiltinMap(id) : null;
}

function linkedTry(): TryItem | null {
  const id = new URLSearchParams(location.search).get('try');
  return (id && TRY_ITEMS.find((it) => it.id === id)) || null;
}
/* the saved choices with a linked row's map, physics and bots on top, so its map is the first one loaded; or
   ?map=<choice> (a group's sandbox opened in this tab, lib/hostedDefault.ts) */
function loadWith(it: TryItem | null): Saved {
  const v = load();
  const asked = new URLSearchParams(location.search).get('map');
  if (!it && asked && /^[\w:@.-]{1,80}$/.test(asked) && asked !== v.map) {
    const next = { ...v, map: asked };
    save(next);
    return next;
  }
  if (!it) return v;
  const next = { ...v, map: it.map, physics: it.physics ?? v.physics, bots: it.bots ? { ...v.bots, ...it.bots } : v.bots };
  save(next);
  return next;
}

export default function Sandbox() {
  const me = useMe();
  const meRef = useRef(me);
  meRef.current = me;
  const [linked] = useState(linkedTry);
  const [s, setS] = useState(() => loadWith(linked));
  const sRef = useRef(s);
  sRef.current = s;
  const set = (p: Partial<Saved>) => {
    const next = { ...sRef.current, ...p };
    sRef.current = next;
    setS(next);
    save(next);
  };
  const [def, setDef] = useState<MapDef | null>(() => localDef(s.map));
  const [msg, setMsg] = useState('');

  /* a published map or a draft from last time: fetch it, or fall back to the showcase (offline, gone) */
  useEffect(() => {
    if (def) return;
    let live = true;
    fetchDef(sRef.current.map)
      .catch(() => null)
      .then((d) => {
        if (!live) return;
        if (!d) set({ map: 'sandbox' });
        setDef(d ?? SANDBOX_MAP);
      });
    return () => {
      live = false;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const options = useSandboxMaps(me, false);
  /* the game shown (this sandbox's, once Play is up): the panel's powerups follow its room */
  const frame = useFrameGame();

  const pickMap = async (id: string) => {
    if (id === sRef.current.map) return;
    setMsg('');
    let d = localDef(id);
    if (!d) d = await fetchDef(id).catch(() => null);
    if (!d) return setMsg('That map didn’t load.');
    set({ map: id });
    setDef(d);
  };

  /* the game: a new one for each map; everything else changes it live */
  const round = useRef(0);
  const game = useMemo(() => {
    if (!def) return null;
    round.current++;
    const c = sRef.current;
    return new SandboxGame({ map: def, user: () => localUser(meRef.current), team: c.team, physics: c.physics, bots: c.bots, speed: c.speed, invincible: c.invincible });
  }, [def]);
  useEffect(() => {
    if (!game) return;
    /* development builds: the sandbox, for browser test scripts (scripts/sandbox-e2e.mjs) */
    if (import.meta.env.DEV) (window as unknown as { __sandbox?: SandboxGame }).__sandbox = game;
    return () => game.close();
  }, [game]);
  /* Try new stuff (shared/tryNew.ts): the row's map (a new game when it's another map), its settings, then your ball
     by the feature once it's on the field */
  const pendingTry = useRef<TryItem | null>(linked);
  const applyTry = (g: SandboxGame, it: TryItem) => {
    const d = localDef(it.map);
    const at = d ? tryPoint(it, d) : null;
    g.setExtraRules(it.rules ?? {});
    /* the room puts you there once your ball is on the field (a newer row replaces it) */
    pendingTry.current = null;
    g.placeSoon(at ? [at[0], at[1], at[2]] : null);
  };
  useEffect(() => {
    if (game && pendingTry.current?.map === sRef.current.map) applyTry(game, pendingTry.current);
  }, [game]); // eslint-disable-line react-hooks/exhaustive-deps
  const tryIt = (it: TryItem) => {
    setMsg('');
    pendingTry.current = it;
    const c = sRef.current;
    if (it.physics !== undefined && it.physics !== c.physics) set({ physics: it.physics });
    if (it.bots) set({ bots: { ...c.bots, ...it.bots } });
    if (it.map !== c.map) return void pickMap(it.map);
    if (!game) return;
    if (it.physics !== undefined) game.setPhysics(sRef.current.physics);
    if (it.bots) game.setBots(sRef.current.bots);
    applyTry(game, it);
  };
  const view = useRef<{ toWorld(x: number, y: number): { x: number; y: number } } | null>(null);
  /* opened from a group's Start (lib/hostedDefault.ts): Back and leaving go to its lobby */
  const [group] = useState(tabGroup);
  useEffect(() => {
    if (group) {
      
      return;
    }
    
    return () => {
      
      
    };
  }, []);
  const local = useMemo<LocalPlay | null>(
    () => (game ? { connect: () => game.connect(), exitTo: group ? `/group/${group}` : '/', endScreen: false, onRenderer: (r) => void (view.current = r), sandbox: true } : null),
    [game],
  );

  /* Play with friends: a group in sandbox mode on this map (a device-only draft can't go: the showcase instead), its
     game opened, and the group's invite link copied */
  const [busy, setBusy] = useState(false);
  const withFriends = async () => {
    setBusy(true);
    setMsg('');
    const c = sRef.current;
    const mapId = c.map === 'device' ? 'sandbox' : serverMapId(c.map);
    try {
      const code = await makeGroup({ mode: 'private', priv: { mapId, sandbox: true, botLevel: c.bots.level } });
      const r = await api<{ group?: GroupView }>(`/groups/${code}/start`, { method: 'POST', body: { gid: guestId(), kind: 'warmup' } });
      const link = `${location.origin}/group/${code}`;
      await navigator.clipboard?.writeText(link).catch(() => {});
      navigate(r.group?.game?.join ?? `/group/${code}`);
    } catch (e) {
      setMsg((e as Error).message);
      setBusy(false);
    }
  };

  if (!game || !local) return <LoadWait variant="full" step="Loading map" steps={['Loading map', 'Setting up the room', 'Starting']} back={group ? `/group/${group}` : '/'} />;

  const bots = (p: Partial<SandboxBots>) => {
    const b = { ...sRef.current.bots, ...p };
    set({ bots: b });
    game.setBots(b);
  };

  return (
    <Play key={round.current} local={local}>
      <GroupGrew code={group} />
      {!group && null}
      <SandboxPanel
        open={s.open}
        onToggle={() => set({ open: !s.open })}
        state={s}
        act={{
          pickMap: (id) => void pickMap(id),
          team: (t) => { set({ team: t }); game.setTeam(t); },
          respawn: () => game.respawn(),
          reset: () => game.reset(),
          teleport: (x, y) => game.teleport(x, y),
          bots,
          give: (k) => game.give(k),
          physics: (i) => { set({ physics: i }); game.setPhysics(i); },
          speed: (k) => { set({ speed: k }); game.setSpeed(k); },
          invincible: (v) => { set({ invincible: v }); game.setInvincible(v); },
        }}
        maps={options}
        onTry={tryIt}
        current={def ? { id: s.map, name: def.name, def } : null}
        client={frame}
        msg={msg}
        host
        tools
        toWorld={() => (view.current ? (x, y) => view.current!.toWorld(x, y) : null)}
        foot={
          <section className="sb-foot">
            <button className="btn sm primary" data-testid="sb-friends" disabled={busy} onClick={() => void withFriends()}>
              {busy ? <Spin /> : <IconUsers size={15} />}
              {busy ? 'Setting up the room' : 'Play with friends'}
            </button>
            {s.map === 'device' && <span className="muted small">Your editor draft stays here; friends get the Showcase.</span>}
          </section>
        }
      />
    </Play>
  );
}
