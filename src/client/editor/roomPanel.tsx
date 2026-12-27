/* Room for maps (server/mapRoom.ts): what uses the account's room, so the player picks what to delete. Drafts go from
 My maps; published maps themselves stay (their row counts); each map's versions (a draft's, a published map's, a deleted map's) open here and go one at a time. The live
 version of a published map and the one public games play can't be deleted. Nothing is deleted without a click. */
import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { IconTrash } from '../ui/icons';
import { sizeText } from '../lib/sizeText';
import './draftLinks.css';

interface RoomMap { key: string; name: string; bytes: number; n: number; deleted?: true }
interface Room { max: number; total: number; drafts: number; templates: number; published?: number; versions: number; maps: RoomMap[] }
interface Version { id: number; at: number; by: string; note: string; size?: number; current?: boolean; pinned?: boolean }

const day = (t: number) => (t ? new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'Before versions');
/* any of your maps' versions: a draft's, a published map's, a deleted map's (server/drafts.ts) */
const listPath = (key: string) => `/drafts/room/${key}`;

export function RoomPanel({ onMyMaps }: { onMyMaps(): void }) {
  const [room, setRoom] = useState<Room | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [vers, setVers] = useState<Version[] | null>(null);
  const [busy, setBusy] = useState(0);
  const [err, setErr] = useState('');
  const load = () =>
    api<{ room: Room }>('/drafts/room', { fresh: true })
      .then((r) => setRoom(r.room))
      .catch((e) => setErr((e as Error).message));
  const loadVers = (key: string) =>
    api<{ versions: Version[] }>(listPath(key), { fresh: true })
      .then((r) => setVers(r.versions))
      .catch((e) => setErr((e as Error).message));
  useEffect(() => {
    void load();
  }, []);
  const toggle = (key: string) => {
    setErr('');
    setVers(null);
    if (open === key) return setOpen(null);
    setOpen(key);
    void loadVers(key);
  };
  const del = async (key: string, v: Version) => {
    setBusy(v.id);
    setErr('');
    try {
      await api(`${listPath(key)}/${v.id}`, { method: 'DELETE' });
      await Promise.all([load(), loadVers(key)]);
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(0);
  };
  return (
    <div className="dh-panel" data-testid="map-room">
      <h2>Room for maps</h2>
      {!room ? (
        <div className="skel tbe-row-skel" />
      ) : (
        <>
          <p className={room.total > room.max ? 'form-err' : 'muted small'} data-testid="map-room-used">
            {sizeText(room.total)} of {sizeText(room.max)} used
          </p>
          <ul className="dh-list">
            <li>
              <span className="dh-who">
                <b>Drafts</b>
                <small className="muted">{sizeText(room.drafts)}{room.templates ? ` · templates ${sizeText(room.templates)}` : ''}</small>
              </span>
              <span className="dh-acts">
                <button className="btn sm ghost" onClick={onMyMaps} data-tip="My maps: delete drafts there, then for good from the Trash">My maps</button>
              </span>
            </li>
            {!!room.published && (
              <li data-testid="map-room-published">
                <span className="dh-who">
                  <b>Published maps</b>
                  <small className="muted">{sizeText(room.published)}</small>
                </span>
              </li>
            )}
            {room.maps.map((m) => (
              <li key={m.key} className="rm-map" data-testid="map-room-map">
                <span className="dh-who">
                  <b>{m.name}{m.deleted ? ' (deleted)' : ''}</b>
                  <small className="muted">{m.n === 1 ? '1 version' : `${m.n} versions`} · {sizeText(m.bytes)}</small>
                </span>
                <span className="dh-acts">
                  <button className="btn sm ghost" onClick={() => toggle(m.key)} aria-expanded={open === m.key} data-testid="map-room-open">{open === m.key ? 'Hide' : 'Versions'}</button>
                </span>
                {open === m.key && (
                  <ul className="dh-list rm-vers">
                    {!vers ? (
                      <li><div className="skel tbe-row-skel" /></li>
                    ) : (
                      vers.map((v) => (
                        <li key={v.id} data-testid="map-room-version">
                          <span className="dh-who">
                            <b>{v.note || 'Version'}</b>
                            <small className="muted">{v.by || 'Unknown'} · {day(v.at)}{v.size ? ` · ${sizeText(v.size)}` : ''}</small>
                          </span>
                          <span className="dh-acts">
                            {v.current ? (
                              <span className="pill green">Live</span>
                            ) : v.pinned ? (
                              <span className="pill blue">In rotation</span>
                            ) : (
                              <button className="btn sm ghost" disabled={!!busy} onClick={() => void del(m.key, v)} aria-label="Delete version" data-testid="map-room-delete" data-tip="Delete this version for good"><IconTrash size={14} />{busy === v.id ? 'Deleting' : 'Delete'}</button>
                            )}
                          </span>
                        </li>
                      ))
                    )}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {err && <p className="form-err">{err}</p>}
    </div>
  );
}
