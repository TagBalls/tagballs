/* Hangout maps (shared/hangMaps.ts, server/hangMaps.ts): Change map in the Tab board and the Esc menu opens the list
 with thumbnails; a pick is a suggestion (the room's 'vote' message). The vote shows to everyone as one quiet line at
 the top left with Yes and No, the count and the seconds left. */
import { useEffect, useState } from 'react';
import type { GameClient } from '../game/client';
import { useClientSel } from '../game/useClient';
/* (the list's maps, each loaded alone: lib/builtinMap.ts) */
import { useBuiltinMapDefs } from '../lib/builtinMap';
import { TICK_RATE } from '../../shared/constants';
import { MapPreview } from './MapPreview';
import { IconMap } from './icons';
import './hangMaps.css';

const js = (v: unknown) => JSON.stringify(v ?? null);
const secsTo = (client: GameClient, tick: number) => Math.max(0, Math.ceil((tick - client.serverTickNow(performance.now())) / TICK_RATE));
/* (re-render once a second for a clock) */
function useSecond(on: boolean) {
  const [, set] = useState(0);
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => set((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [on]);
}

/* the vote going on: "Ana suggests Cave  Yes 1/2  No  24 s" */
export function HangVoteLine({ client }: { client: GameClient }) {
  useClientSel(client, (c) => [js(c.state.hangMap?.vote), c.you]);
  const v = client.state.hangMap?.vote;
  useSecond(!!v);
  if (!v) return null;
  const mine = v.yes.includes(client.you) ? 'yes' : v.no.includes(client.you) ? 'no' : null;
  const say = (on: boolean) => client.send({ t: 'vote', mapId: v.map, on });
  return (
    <div className="empty-tip hang-vote" role="status" data-testid="hang-vote">
      <IconMap size={15} />
      <span className="hv-what">{v.by} {v.keep ? 'wants to keep' : 'suggests'} <b>{v.name}</b></span>
      <button className={`btn sm${mine === 'yes' ? ' on' : ' primary'}`} aria-pressed={mine === 'yes'} data-testid="hang-yes" onClick={() => say(true)}>
        Yes <span className="hv-n">{v.yes.length}/{v.need}</span>
      </button>
      <button className={`btn sm${mine === 'no' ? ' on' : ' ghost'}`} aria-pressed={mine === 'no'} data-testid="hang-no" onClick={() => say(false)}>
        No{v.no.length > 0 && <span className="hv-n">{v.no.length}</span>}
      </button>
      <span className="hv-left">{secsTo(client, v.until)} s</span>
    </div>
  );
}

/* the board's Change map: the list of Hangout maps; a pick starts a vote (alone: changes it) */
export function HangMapPick({ client }: { client: GameClient }) {
  useClientSel(client, (c) => [js(c.room?.hangMaps), c.room?.mapId, js(c.state.hangMap)]);
  const [open, setOpen] = useState(false);
  const info = client.room?.hangMaps;
  const B = useBuiltinMapDefs(info ? [info.home, ...info.ids] : []);
  const hm = client.state.hangMap;
  useSecond(open && !!hm?.back);
  if (!info) return null;
  const here = client.room?.mapId;
  const home = B[info.home];
  const pick = (id: string) => {
    client.send({ t: 'vote', mapId: id });
    setOpen(false);
  };
  const backMin = hm?.back ? Math.max(1, Math.ceil(secsTo(client, hm.back) / 60)) : 0;
  return (
    <>
      <button className={`btn sm${open ? ' on' : ' ghost'}`} aria-expanded={open} data-testid="hang-change" onClick={() => setOpen(!open)}>
        <IconMap size={14} />
        Change map
      </button>
      {open && (
        <div className="hang-maps" data-testid="hang-maps">
          <div className="hm-head">
            <b>Hangout maps</b>
            <span className="muted">
              {hm?.vote ? `Voting on ${hm.vote.name}` : backMin && home ? `Back to ${home.name} in ${backMin} min` : 'Pick one to start a vote'}
            </span>
          </div>
          <div className="hm-grid">
            {info.ids.map((id) => {
              const def = B[id];
              const now = id === here;
              const keep = now && id !== info.home;
              const off = !!hm?.vote || (now && !keep);
              return (
                <button key={id} className={`map-vote-card hm-card${now ? ' on' : ''}`} disabled={off} data-testid={`hang-pick-${id}`} title={keep ? 'Vote to keep it' : undefined} onClick={() => pick(id)}>
                  <span className="map-vote-art">
                    {def ? <MapPreview def={def} maxW={130} maxH={58} /> : <span className="map-vote-noart">{id.slice(0, 1)}</span>}
                    {(now || id === info.home) && (
                      <span className="map-vote-badges" aria-hidden>
                        {now && <span className="hm-badge now">Now</span>}
                        {id === info.home && <span className="hm-badge">Default</span>}
                      </span>
                    )}
                  </span>
                  <b className="map-vote-name">{def?.name ?? id}</b>
                  <span className="map-vote-mode">{keep ? 'Vote to keep it' : def?.gravity ? 'Side view' : 'Top-down'}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </>
  );
}
