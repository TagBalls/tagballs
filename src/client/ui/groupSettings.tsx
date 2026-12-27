/* A group's game settings (server/groups.ts): Quick Play together's mode, and the custom game's map, rules and the
   rest. On the group page (pages/Group.tsx) and, while the group's game is on, in the game (ui/groupLive.tsx). Everyone
   sees them; the leader and co-leaders change them.

   While a game is on (shared/groupNext.ts, behind GROUP_NOM_ON) each setting is tagged: Now (bots, team switching,
   the games list, Minimum ping, timing rules) or Next game (the map, mode, time, team size, physics and the rest).
   Changes waiting for the next game fill their tag and add up in the chip ("2 changes next game"). In the lobby
   everything applies at once, so there are no tags. */
import { useEffect, useMemo, useState } from 'react';
import { api, type ListSummary, type MapEntry, type MapList } from '../lib/api';
import { useMe } from '../lib/me';
import { PICK_QUEUES, QUEUE_LABEL, lineLabel, lineOf, queueOf, type Queue } from '../../shared/maps/queues';
/* (the built-in maps load on first use: lib/builtinMaps.ts) */
import { MapsReady, builtinMaps } from '../lib/builtinMaps';
import { isRemovedBuiltin } from '../../shared/removedMaps';
import type { GroupPrivate, GroupView } from '../../shared/groups';
import { SANDBOX_MAP } from '../../shared/maps/sandbox';
import { MapSearch } from './MapSearch';
import { MinPingSelect } from './groupExtras';
import { AdvancedRules } from './rules';
import { GROUP_NOM_ON } from '../../shared/groupNomLive';
import { NEXT_LABEL, appliesNow, nextChip, type GroupNextKey } from '../../shared/groupNext';
import '../pages/group.css';
import './groupSettings.css';
import { LOBBY_UNIFY_ON } from '../../shared/lobbyUnifyLive';
import { GroupSetupForm } from './lobby/groupForm';

type Act = (a: string, b?: Record<string, unknown>) => Promise<unknown>;

/* A game on (not its lobby): when each setting applies. Quick Play together: all next game. null: no tags. */
export function whenOf(view: GroupView): ((k: string) => 'now' | 'next') | null {
  const g = view.game;
  if (!GROUP_NOM_ON || !g || g.warmup) return null;
  if (g.kind === 'public' || g.hosted || view.mode !== 'private') return () => 'next';
  return (k) => (appliesNow(k) ? 'now' : 'next');
}

/* the tag on one setting's label */
export function When({ view, k }: { view: GroupView; k: string }) {
  const w = whenOf(view);
  if (!w) return null;
  const now = w(k) === 'now';
  const waiting = !now && !!view.next?.includes(k);
  return (
    <span className={`gs-when${now ? ' now' : ''}${waiting ? ' wait' : ''}`} title={now ? 'Applies now' : waiting ? 'Changed: applies next game' : 'Applies next game'} data-when={now ? 'now' : 'next'}>
      {now ? 'Now' : 'Next game'}
    </span>
  );
}
const Lab = ({ view, k, children }: { view: GroupView; k: string; children: React.ReactNode }) => (
  <span className="gs-lab">{children}<When view={view} k={k} /></span>
);

/* "2 changes next game", naming them on hover */
export function NextChip({ view }: { view: GroupView }) {
  const n = view.next?.length ?? 0;
  if (!GROUP_NOM_ON || !n) return null;
  const names = view.next!.map((k) => NEXT_LABEL[k as GroupNextKey] ?? k).join(', ');
  return <span className="gs-chip" data-testid="gs-next-chip" title={names}>{nextChip(n)}</span>;
}

export function PublicSettings({ view, lead, both, act }: { view: GroupView; lead: boolean; both: boolean; act: Act }) {
  /* Quick Play joins whatever public game is going: the mode only, never the map */
  /* (a group saved before the merge: its pick is capture the flag's, shared/maps lineOf) */
  const q = lineOf(view.pub.queue);
  return (
    <div className="form-grid grp-form">
      <label>
        <Lab view={view} k="pub">Mode</Lab>
        <select disabled={!lead} value={q} onChange={(e) => void act('settings', { pub: { queue: e.target.value, map: '' } })}>
          {PICK_QUEUES.filter((x) => x !== 'duel').map((x) => <option key={x} value={x}>{lineLabel(x)}</option>)}
        </select>
      </label>
      {(both || view.vs) && (
        <label>
          <Lab view={view} k="vs">Red and Blue</Lab>
          <select disabled={!lead} value={view.vs ?? ''} onChange={(e) => void act('settings', { vs: e.target.value || null })}>
            <option value="">Ask</option>
            <option value="same">Same team</option>
            <option value="against">Against each other</option>
          </select>
        </label>
      )}
    </div>
  );
}

export function PrivateSettings({ view, lead, act }: { view: GroupView; lead: boolean; act: Act }) {
  /* the one lobby's form (shared/lobbyUnifyLive.ts), here and in a game's group settings (ui/groupLive.tsx) */
  if (LOBBY_UNIFY_ON) return <GroupSetupForm view={view} lead={lead} act={act} />;
  return <MapsReady><PrivateSettingsOld view={view} lead={lead} act={act} /></MapsReady>;
}
function PrivateSettingsOld({ view, lead, act }: { view: GroupView; lead: boolean; act: Act }) {
  /* (here: MapsReady) */
  const { BUILTIN_BY_ID, rotationFor } = builtinMaps()!;
  const me = useMe();
  const s = view.priv;
  const set = (patch: Partial<GroupPrivate>) => void act('settings', { priv: patch });
  const [maps, setMaps] = useState<MapEntry[]>([]);
  useEffect(() => {
    api<{ maps: MapEntry[] }>('/maps').then((r) => setMaps(r.maps)).catch(() => {});
  }, []);
  const [lists, setLists] = useState<ListSummary[] | null>(null);
  const [listErr, setListErr] = useState('');
  useEffect(() => {
    if (lead && me) api<{ lists: ListSummary[] }>('/lists').then((r) => setLists(r.lists)).catch(() => setLists([]));
  }, [lead, me?.id]);
  const current = maps.find((m) => m.id === s.mapId) ?? BUILTIN_BY_ID[s.mapId] ?? (s.mapId === SANDBOX_MAP.id ? (SANDBOX_MAP as MapEntry) : undefined);
  const mode: Queue = current ? queueOf(current) : 'ctf';
  const options = useMemo(() => {
    const list = maps.filter((m) => queueOf(m) === mode && /* (not removed by an admin) */ !isRemovedBuiltin(m.id)).map((m) => ({ id: m.id, name: m.name + (m.builtin ? '' : ` (by ${m.author})`), def: m }));
    list.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }));
    /* a sandbox can play the showcase (every map piece) */
    if (s.sandbox && mode === 'ctf' && !list.some((m) => m.id === SANDBOX_MAP.id)) list.unshift({ id: SANDBOX_MAP.id, name: `${SANDBOX_MAP.name} (every piece)`, def: SANDBOX_MAP as MapEntry });
    if (!list.some((m) => m.id === s.mapId)) list.unshift({ id: s.mapId, name: current?.name ?? (s.mapId.startsWith('d-') ? 'Your draft' : s.mapId), def: current as MapEntry });
    return list;
  }, [maps, mode, s.mapId, s.sandbox]);
  const pickMode = (q: Queue) => {
    const first = rotationFor(q).find((id) => queueOf(BUILTIN_BY_ID[id]) === q) ?? maps.find((m) => queueOf(m) === q)?.id;
    if (first) set({ mapId: first });
  };
  const pickList = async (id: string) => {
    setListErr('');
    if (!id) return set({ list: null });
    try {
      const r = await api<{ list: MapList }>(`/lists/${encodeURIComponent(id)}?lite=1`);
      if (!r.list.ids.length) return setListErr('That list is empty.');
      set({ list: { id, name: r.list.name, shuffle: !!s.list?.shuffle, maps: r.list.ids } });
    } catch (e) {
      setListErr((e as Error).message);
    }
  };
  const listOptions = [...(lists ?? []).map((l) => ({ id: l.id, name: l.name })), ...(s.list && !lists?.some((l) => l.id === s.list!.id) ? [{ id: s.list.id, name: s.list.name }] : [])];
  const tagged = !!whenOf(view);
  return (
    <div className="form-grid grp-form">
      <label>
        <Lab view={view} k="mapId">Mode</Lab>
        <select disabled={!lead} value={mode} onChange={(e) => pickMode(e.target.value as Queue)}>
          {(['ctf', 'nf', 'rally', 'egg', 'gravity'] as Queue[]).map((q) => <option key={q} value={q}>{QUEUE_LABEL[q]}</option>)}
        </select>
      </label>
      <label>
        <Lab view={view} k="mapId">Map</Lab>
        <MapSearch disabled={!lead} value={s.mapId} options={options} onPick={(id) => set({ mapId: id })} />
      </label>
      {/* a sandbox (shared/sandbox.ts): no clock, bots and tools in a panel, nothing recorded */}
      <label className="check grp-span">
        <input type="checkbox" disabled={!lead} checked={!!s.sandbox} data-testid="grp-sandbox" onChange={(e) => set({ sandbox: e.target.checked })} />
        Sandbox: no clock, bots and tools to test with<When view={view} k="sandbox" />
      </label>
      {!s.sandbox && <>
      {(s.list || (lead && me)) && (
        <label>
          <Lab view={view} k="list">Map list</Lab>
          <select disabled={!lead} value={s.list?.id ?? ''} onChange={(e) => void pickList(e.target.value)}>
            <option value="">Off</option>
            {listOptions.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </label>
      )}
      {s.list && (
        <label>
          <Lab view={view} k="list">Order</Lab>
          <select disabled={!lead} value={s.list.shuffle ? 'shuffle' : 'order'} onChange={(e) => set({ list: { id: s.list!.id, name: s.list!.name, shuffle: e.target.value === 'shuffle' } })}>
            <option value="order">In order</option>
            <option value="shuffle">Shuffled</option>
          </select>
        </label>
      )}
      {listErr && <p className="err small grp-span">{listErr}</p>}
      <label>
        <Lab view={view} k="timeLimitMin">Time</Lab>
        <select disabled={!lead} value={s.timeLimitMin} onChange={(e) => set({ timeLimitMin: Number(e.target.value) })}>
          {[1, 2, 3, 5, 6, 8, 10, 12, 15, 20, 30].map((n) => <option key={n} value={n}>{n} min</option>)}
        </select>
      </label>
      <label>
        <Lab view={view} k="capLimit">Win at</Lab>
        <select disabled={!lead} value={s.capLimit} onChange={(e) => set({ capLimit: Number(e.target.value) })}>
          <option value={0}>No limit</option>
          {[1, 2, 3, 4, 5, 7, 10].map((n) => <option key={n} value={n}>{n} caps</option>)}
        </select>
      </label>
      {mode === 'gravity' && (
        <label>
          <Lab view={view} k="gravityStyle">Gravity</Lab>
          <select disabled={!lead} value={s.gravityStyle} onChange={(e) => set({ gravityStyle: e.target.value as GroupPrivate['gravityStyle'] })}>
            <option value="new">New</option>
            <option value="classic">Classic, with double jump</option>
          </select>
        </label>
      )}
      {mode === 'nf' && (
        <label>
          <Lab view={view} k="flagReset">Flag reset</Lab>
          <select disabled={!lead} value={s.flagReset} onChange={(e) => set({ flagReset: Number(e.target.value) })}>
            <option value={0}>Right away</option>
            {[3, 5, 8, 10, 15].map((n) => <option key={n} value={n}>{n} s after a cap</option>)}
          </select>
        </label>
      )}
      <label>
        <Lab view={view} k="mercy">Mercy</Lab>
        <select disabled={!lead} value={s.mercy} onChange={(e) => set({ mercy: Number(e.target.value) })}>
          <option value={0}>Off</option>
          {[2, 3, 4, 5].map((n) => <option key={n} value={n}>{n} cap lead</option>)}
        </select>
      </label>
      <label>
        <Lab view={view} k="teamSize">Team size</Lab>
        <select disabled={!lead} value={s.teamSize} onChange={(e) => set({ teamSize: Number(e.target.value) })}>
          {[1, 2, 3, 4, 5, 6, 7, 8, 10, 12].map((n) => <option key={n} value={n}>{n} v {n}</option>)}
        </select>
      </label>
      </>}
      {!s.sandbox && (
        <label>
          <Lab view={view} k="minPing">Minimum ping</Lab>
          <MinPingSelect value={s.minPing} disabled={!lead} onPick={(ms) => set({ minPing: ms })} />
        </label>
      )}
      <label>
        <Lab view={view} k="botLevel">Bots</Lab>
        <select disabled={!lead} value={s.botLevel} onChange={(e) => set({ botLevel: e.target.value as GroupPrivate['botLevel'] })}>
          <option value="rookie">Rookie</option>
          <option value="regular">Regular</option>
          <option value="elite">Elite</option>
          <option value="expert">Expert</option>
        </select>
      </label>
      {!s.sandbox && GROUP_NOM_ON && (
        <label>
          <Lab view={view} k="switching">Team switching</Lab>
          <select disabled={!lead} value={s.switching ?? 'fair'} data-testid="grp-switching" onChange={(e) => set({ switching: (e.target.value === 'fair' ? null : e.target.value) as GroupPrivate['switching'] })}>
            <option value="fair">To even teams</option>
            <option value="any">Any time</option>
            <option value="off">Off</option>
          </select>
        </label>
      )}
      {!s.sandbox && <>
      <label className="check">
        <input type="checkbox" disabled={!lead} checked={s.bots} onChange={(e) => set({ bots: e.target.checked })} />
        Fill empty seats with bots<When view={view} k="bots" />
      </label>
      <label className="check">
        <input type="checkbox" disabled={!lead} checked={s.listed} onChange={(e) => set({ listed: e.target.checked })} />
        Show in the games list<When view={view} k="listed" />
      </label>
      <div className="grp-span grp-adv">
        {tagged && <p className="gs-rules-note muted small">Advanced rules: respawn, powerup and boost timings and overtime apply now, the rest next game.{view.next?.includes('rules') ? <span className="gs-when wait">Changed</span> : null}</p>}
        <AdvancedRules rules={s.rules} isHost={lead} onChange={(rules) => set({ rules })} />
      </div>
      </>}
    </div>
  );
}
