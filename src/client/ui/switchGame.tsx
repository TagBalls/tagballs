import { useState } from 'react';
import type { GameClient } from '../game/client';
import { ModeGrid, ModeSheet, MAIN_MODES, type ModePick } from './modeGrid';
import { lazyPart } from './lazyPart';
import { BUILTIN_BY_ID, QUEUE_LABEL, queueOf, rotationFor, type Queue } from '../../shared/maps';
import { builtinNamed } from './switchMap';
import { MINI_BY_ID, MINIS } from '../../shared/minis';
import { MODE_LABEL, type MapMode } from '../../shared/mapModes';
import { t } from '../../i18n/t/game';
/* the map picker: its own chunk, loaded when opened */
const MapBrowser = lazyPart(() => import('./MapBrowser').then((m) => m.MapBrowser));

type Pick = { mode: MapMode } | { mapId: string };

/* a mode card's ask: the room picks a map of a mode it knows; Gravity (capture the flag on a gravity map) names one of
   its rotation, not the one playing */
function pickOf(p: ModePick, now?: string): Pick | null {
  if (p.kind === 'map') return { mapId: p.id };
  if (p.kind === 'mini') return MINI_BY_ID[p.id] ? { mapId: MINI_BY_ID[p.id].map } : null;
  if (p.kind !== 'mode') return null;
  if (p.mode in MODE_LABEL) return { mode: p.mode as MapMode };
  const ids = rotationFor(p.mode).filter((id) => BUILTIN_BY_ID[id] && queueOf(BUILTIN_BY_ID[id]) === p.mode);
  const pool = ids.filter((id) => id !== now);
  const from = pool.length ? pool : ids;
  return from.length ? { mapId: from[Math.floor(Math.random() * from.length)] } : null;
}

/* a line in the game's chat that only you see */
function sayToMe(client: GameClient, text: string) {
  const line = { id: -1, name: '', team: 0, text, toTeam: false, system: true, at: performance.now(), key: 1e9 + Math.floor(performance.now()) } as GameClient['chat'][number];
  client.chat = [...client.chat.slice(-60), line];
  client.onChat?.(line);
}
/* /switch from someone who may not */
export const switchRefused = (client: GameClient) => sayToMe(client, t('game.switch.only'));

function sendSwitch(client: GameClient, pick: Pick) {
  client.send({ t: 'adminSet', ...pick, now: true, sw: true });
}

/* /switch <name>: a mode (Rally, Capture the flag), a style (Sumo), a mini-game or a built-in map, by its name or id */
export function switchByName(client: GameClient, name: string) {
  const w = name.trim().toLowerCase();
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const n = norm(w);
  const style = MAIN_MODES.find((x) => norm(x.label ?? QUEUE_LABEL[x.mode]) === n);
  const mode = style ?? (Object.keys(QUEUE_LABEL) as Queue[]).map((q) => ({ mode: q })).find((x) => x.mode === w || norm(QUEUE_LABEL[x.mode]) === n);
  let pick: Pick | null = null;
  if (style?.map) pick = { mapId: style.map };
  else if (mode && (mode.mode in MODE_LABEL || mode.mode === 'gravity')) pick = pickOf({ kind: 'mode', mode: mode.mode }, client.room?.mapId);
  else {
    const mini = MINIS.find((m) => m.id === w || norm(m.name) === n);
    const map = builtinNamed(name);
    pick = mini ? { mapId: mini.map } : map ? { mapId: map.id } : null;
  }
  if (!pick) return sayToMe(client, t('game.switch.none', { name: name.slice(0, 32) }));
  sendSwitch(client, pick);
}

export function SwitchGame({ client, onClose }: { client: GameClient; onClose: () => void }) {
  const [maps, setMaps] = useState(false);
  const room = client.room;
  if (!room) return null;
  const go = (p: Pick | null) => {
    if (!p) return;
    sendSwitch(client, p);
    onClose();
  };
  const def = client.mapDef ?? undefined;
  if (maps) {
    return <MapBrowser current={room.mapId} currentName={room.mapName} canPick onClose={() => setMaps(false)} onPick={(id) => go({ mapId: id })} />;
  }
  return (
    <ModeSheet title={t('game.switch.title')} onClose={onClose}>
      <div className="sw-sheet" data-testid="switch-game" onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') onClose(); }} onKeyUp={(e) => e.stopPropagation()}>
        <button type="button" className="btn primary sw-maps" data-testid="switch-maps" onClick={() => setMaps(true)}>{t('game.switch.pickMap')}</button>
        <ModeGrid pick={(p) => go(pickOf(p, room.mapId))} party={false} selected={{ mode: def ? queueOf(def) : undefined, mini: def?.mini, sumo: !!def?.sumo || !!def?.rallyBall }} testid="switch-modes" />
      </div>
    </ModeSheet>
  );
}
