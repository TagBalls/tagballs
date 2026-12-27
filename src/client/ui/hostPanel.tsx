import { useEffect, useState } from 'react';
import type { GameClient } from '../game/client';
import type { RoomSettings } from '../../shared/protocol';
import type { Rules } from '../../shared/rules';
import { api } from '../lib/api';
import { useMe } from '../lib/me';
import { useSettings } from '../lib/settings';
import { lazyPart } from './lazyPart';
import { queueOf } from '../../shared/maps/queues';
/* the map picker: its own chunk, loaded when opened */
const MapBrowser = lazyPart(() => import('./MapBrowser').then((m) => m.MapBrowser));
import { AdvancedRules } from './rules';
import { customTeamMax } from '../../shared/bigRoomsLive';
import { teamCountFor } from '../../shared/fourTeams';
import { IconGear, IconX } from './icons';
import './hostPanel.css';

const RECENT_KEY = 'tagballs.hostRecent';
function recent(): { id: string; name: string }[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x) => x && typeof x.id === 'string' && typeof x.name === 'string').slice(0, 6) : [];
  } catch {
    return [];
  }
}
function remember(id: string, name: string) {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify([{ id, name }, ...recent().filter((x) => x.id !== id)].slice(0, 6)));
  } catch {
    /* private window */
  }
}

type Draft = Pick<RoomSettings, 'timeLimitMin' | 'capLimit' | 'mercy' | 'teamSize' | 'bots' | 'botLevel'> & { rules?: Rules };
const draftOf = (s: RoomSettings): Draft => ({ timeLimitMin: s.timeLimitMin, capLimit: s.capLimit, mercy: s.mercy, teamSize: s.teamSize, bots: s.bots, botLevel: s.botLevel, rules: s.rules });

export function HostPanel({ client }: { client: GameClient }) {
  const room = client.room;
  const me = useMe();
  const showStaff = useSettings().showStaffTools !== false;
  const [open, setOpen] = useState(false);
  const [browse, setBrowse] = useState(false);
  const [mapPick, setMapPick] = useState<{ id: string; name: string } | null>(null);
  const [keep, setKeep] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [favs, setFavs] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => {
    if (!open || !me) return;
    api<{ maps: { id: string; name: string }[] }>('/favorites').then((r) => setFavs(r.maps.slice(0, 8).map((m) => ({ id: m.id, name: m.name })))).catch(() => {});
  }, [open, me?.id]);
  useEffect(() => {
    if (open && room) setDraft(draftOf(room.settings));
  }, [open]);
  if (!room || room.cup || room.scrim || room.sandbox) return null;
  const hosts = room.private && !!(client.me?.host || client.me?.cohost);
  const admin = undefined;
  if (!hosts) return null;
  const phase = client.state.phase;
  if (phase !== 'countdown' && phase !== 'playing' && phase !== 'overtime') return null;
  const tag = undefined;
  if (!open) {
    return (
      <button className="host-pill" data-testid="host-pill" title="Change the map or settings now" onClick={() => setOpen(true)}>
        <IconGear size={16} /> Host
      </button>
    );
  }
  const d = draft ?? draftOf(room.settings);
  const changed = (Object.keys(d) as (keyof Draft)[]).filter((k) => JSON.stringify(d[k] ?? null) !== JSON.stringify(room.settings[k] ?? null));
  const settingsPatch = changed.length ? Object.fromEntries(changed.map((k) => [k, k === 'rules' ? d.rules ?? {} : d[k]])) as Partial<RoomSettings> : undefined;
  const send = (restart: boolean) => {
    const mapId = mapPick && mapPick.id !== room.mapId ? mapPick.id : undefined;
    if (mapId) remember(mapPick!.id, mapPick!.name);
    client.send({ t: 'live', ...(mapId ? { mapId } : {}), ...(settingsPatch ? { settings: settingsPatch } : {}), ...(restart ? { restart: true } : {}), ...(keep && mapId && !restart ? { keepScore: true } : {}) });
    setMapPick(null);
    setOpen(false);
  };
  const queue = (room.settings.queue?.maps ?? []).map((m) => ({ id: m.mapId, name: m.name }));
  const picks: [string, { id: string; name: string }[]][] = [['Queue', queue], ['Favorites', favs], ['Recent', recent()]];
  const num = (k: 'timeLimitMin' | 'capLimit' | 'mercy' | 'teamSize', label: string, min: number, max: number, unit = '') => (
    <label className="hp-f">
      <span>{label}</span>
      <select value={d[k]} onChange={(e) => setDraft({ ...d, [k]: Number(e.target.value) })}>
        {Array.from({ length: max - min + 1 }, (_, i) => min + i).map((v) => <option key={v} value={v}>{k !== 'teamSize' && v === 0 ? 'None' : `${v}${unit}`}</option>)}
      </select>
    </label>
  );
  return (
    <div className="host-panel" data-testid="host-panel" onKeyDown={(e) => e.stopPropagation()}>
      <div className="hp-top">
        <h3>Host</h3>
        <button className="icon-btn" aria-label="Close" onClick={() => setOpen(false)}><IconX size={16} /></button>
      </div>
      <section className="hp-sec">
        <span className="hp-k">Map</span>
        <div className="hp-map">
          <b>{mapPick?.name ?? room.mapName}</b>
          {mapPick && mapPick.id !== room.mapId && <span className="muted small">next, from {room.mapName}</span>}
          <button className="btn sm" onClick={() => setBrowse(true)}>Any map</button>
        </div>
        {picks.filter(([, l]) => l.length).map(([label, list]) => (
          <div key={label} className="hp-picks">
            <span className="muted small">{label}</span>
            {list.map((m) => (
              <button key={label + m.id} type="button" className={`mtag${mapPick?.id === m.id ? ' on' : ''}`} onClick={() => setMapPick(m)}>{m.name}</button>
            ))}
          </div>
        ))}
        <label className="check small"><input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} /> Keep the score on a new map</label>
      </section>
      <section className="hp-sec">
        <span className="hp-k">Settings</span>
        <div className="hp-grid">
          {num('timeLimitMin', 'Time', 1, 30, ' min')}
          {num('capLimit', 'Caps to win', 0, 20)}
          {num('mercy', 'Mercy lead', 0, 10)}
          {room.private && num('teamSize', 'Team size', 1, customTeamMax(teamCountFor(client.mapDef ?? undefined, d.rules)))}
          {room.private && <label className="hp-f">
            <span>Bots</span>
            <select value={d.bots ? d.botLevel : 'off'} onChange={(e) => setDraft({ ...d, bots: e.target.value !== 'off', ...(e.target.value !== 'off' ? { botLevel: e.target.value as Draft['botLevel'] } : {}) })}>
              <option value="off">Off</option>
              <option value="rookie">Rookie</option>
              <option value="regular">Regular</option>
              <option value="elite">Elite</option>
              <option value="expert">Expert</option>
            </select>
          </label>}
        </div>
        {room.private && <AdvancedRules rules={d.rules} isHost onChange={(rules) => setDraft({ ...d, rules })} def={client.mapDef} />}
      </section>
      <div className="hp-actions">
        <button className="btn primary" data-testid="hp-apply" disabled={!settingsPatch && !(mapPick && mapPick.id !== room.mapId)} onClick={() => send(false)}>Apply now</button>
        <button className="btn" data-testid="hp-apply-restart" onClick={() => send(true)}>{settingsPatch || mapPick ? 'Apply and restart' : 'Restart game'}</button>
      </div>
      {browse && (
        <MapBrowser current={room.mapId} currentName={room.mapName} canPick mode={client.map?.def ? queueOf(client.map.def) : undefined} onClose={() => setBrowse(false)}
          onPick={(id) => { setMapPick({ id, name: id === room.mapId ? room.mapName : id }); setBrowse(false); void api<{ map: { name: string } }>(`/maps/${encodeURIComponent(id)}`).then((r) => setMapPick({ id, name: r.map.name })).catch(() => {}); }} />
      )}
    </div>
  );
}
