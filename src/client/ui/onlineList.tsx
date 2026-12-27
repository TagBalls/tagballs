/* Who's on: the list the top bar's "N online" and the home line open (ui/online.tsx loads it when opened). */
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation } from '../lib/router';
import type { OnlineData } from '../../shared/social';
import { Link } from './bits';
import { PlusMark } from './storebits';
import { Avatar, PresenceLine, shown } from './social';
import { lastGameTip } from './lastSeen';
import { PagedList } from './pager';
import { PER } from '../../shared/paging';
import { fetchOnline, onlineLine } from './online';
import { setPulsePiece } from '../lib/pulse';

export function OnlineList({ signedIn, onClose }: { signedIn: boolean; onClose: () => void }) {
  const [d, setD] = useState<OnlineData | null>(null);
  const [err, setErr] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const path = useLocation();
  useEffect(() => {
    let live = true;
    /* the same fresh numbers go to the top bar and the home line, so they always match this list */
    const load = () =>
      fetchOnline(signedIn, true)
        .then((r) => {
          if (!live) return;
          setD(r);
          setErr('');
          setPulsePiece('online', { ...r, players: undefined, hidden: undefined, offline: undefined });
        })
        .catch((e) => live && setErr(e.message));
    void load();
    const t = setInterval(() => !document.hidden && load(), 15_000);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', esc);
    box.current?.focus();
    return () => {
      live = false;
      clearInterval(t);
      window.removeEventListener('keydown', esc);
    };
  }, []);
  const first = useRef(path);
  useEffect(() => {
    if (path !== first.current) onClose();
  }, [path]);
  const players = d?.players ?? [];
  const offline = d?.offline ?? [];
  const registered = d?.registered ?? 0;
  return createPortal(
    <div className="ol-scrim" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="panel ol-box" role="dialog" aria-label="Online now" tabIndex={-1} ref={box}>
        <div className="ol-head">
          <div>
            <h2>Online now</h2>
            {d && <span className="muted small">{onlineLine(d)}</span>}
          </div>
          <button className="pcard-x" onClick={onClose} aria-label="Close">
            <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden><path d="M6 6l12 12M18 6 6 18" /></svg>
          </button>
        </div>
        <div className="ol-list">
          {err && <p className="form-err">{err}</p>}
          {d && (
            /* everyone is counted; only friends are named */
            <div className="ol-counts">
              <div><b>{registered}</b><span>{registered === 1 ? 'Registered player' : 'Registered players'}</span></div>
              <div><b>{d.guests}</b><span>{d.guests === 1 ? 'Guest' : 'Guests'}</span></div>
            </div>
          )}
          {d && <h3 className="ol-sub">Friends online</h3>}
          {!d ? (
            <div className="skel" style={{ height: 120, margin: 6 }} />
          ) : players.length === 0 ? (
            <p className="ol-empty muted">{signedIn ? 'No friends online right now.' : 'Sign in to see which friends are on.'}</p>
          ) : (
            <PagedList items={players} per={PER.popover} param={false} keyOf={(p) => p.name} label="Online friend pages" className="tight" testId="ol-pager" render={(p) => (
              <div className="fr-row ol-row">
                <Avatar u={p} />
                <div className="fr-who">
                  <Link to={`/u/${encodeURIComponent(p.name)}`} className="fr-name">
                    {p.plus && <PlusMark />}
                    <b>{shown(p)}</b>
                    <span className="lvl-chip">{p.level}°</span>
                  </Link>
                  <span className="fr-sub"><PresenceLine p={p.presence} /></span>
                </div>
                <div className="fr-actions">
                  {p.presence.state === 'game' && p.presence.watch && <Link to={p.presence.watch} className="btn sm ghost">Spectate</Link>}
                  {p.presence.state === 'game' && p.presence.join && <Link to={p.presence.join} className="btn sm primary">Join</Link>}
                </div>
              </div>
            )} />
          )}
          {offline.length > 0 && (
            <>
              <h3 className="ol-sub ol-off">Offline</h3>
              <PagedList items={offline} per={PER.popover} param={false} keyOf={(p) => p.name} label="Offline friend pages" className="tight" testId="ol-off-pager" render={(p) => (
                <div className="fr-row ol-row">
                  <Avatar u={p} />
                  <div className="fr-who">
                    <Link to={`/u/${encodeURIComponent(p.name)}`} className="fr-name">
                      {p.plus && <PlusMark />}
                      <b>{shown(p)}</b>
                      <span className="lvl-chip">{p.level}°</span>
                    </Link>
                    <span className="fr-sub"><PresenceLine p={{ state: 'offline' }} lastOn={p.lastOn} tip={lastGameTip(p.lastGame)} /></span>
                  </div>
                </div>
              )} />
              {(d?.offlineMore ?? 0) > 0 && <Link to="/friends" className="ol-more">All friends</Link>}
            </>
          )}
        </div>

      </div>
    </div>,
    document.body,
  );
}
