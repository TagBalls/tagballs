/* The offline mode's pieces of UI:
   - NavOffline, worksOffline and OfflineNote are in ui/offlineNav.tsx (the top bar's, so they load with every page).
   - OfflineSync (once per page, main.tsx): back online, it asks who's signed in again, sends the editor drafts saved
     offline (lib/offlineDrafts.ts) with "Back online, syncing N drafts", refreshes the maps kept offline
     (lib/offlineMaps.ts), and asks keep mine / keep theirs / save as a copy for a draft that changed elsewhere.
   - OfflineMapList: the maps kept on this device, on the offline note.
   - OfflineLocker: your locker from the last time online, to look through.
   - SaveOfflineButton, OfflineSettings (Settings › Offline). */
import { useEffect, useRef, useState } from 'react';
import type { MapDef } from '../../shared/map';
import { useOnline, onOnlineChange, isOnline } from '../lib/net';
import { refreshMe, useMe } from '../lib/me';
import { queuedDrafts, resolveConflict, syncDrafts, useQueuedDrafts, useSyncStatus, type QueuedDraft } from '../lib/offlineDrafts';
import { clearOfflineMaps, dropMapOffline, keepMapOffline, storageUsed, syncOfflineMaps, setOfflinePrefs, useOfflineMaps, useOfflinePrefs, downloadTbmap } from '../lib/offlineMaps';
import { Link } from './bits';
import { IconBrush, IconCheck, IconDownload, IconPlay, IconTrash } from './icons';
import { lazyPart } from './lazyPart';
const MapPreview = lazyPart(() => import('./MapPreview').then((m) => m.MapPreview));
import './offline.css';
export { NavOffline, OfflineNote, offlineWhat, worksOffline } from './offlineNav';
import { confirmUi } from './confirmUi';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/* the toast, the sync on reconnect, and the conflict choice */
export function OfflineSync() {
  const me = useMe();
  const st = useSyncStatus();
  const queue = useQueuedDrafts();
  const [toast, setToast] = useState<string>('');
  const timer = useRef(0);
  const say = (t: string, ms = 5000) => {
    setToast(t);
    clearTimeout(timer.current);
    if (t) timer.current = window.setTimeout(() => setToast(''), ms);
  };

  /* back online: who's signed in (the session may have ended), then the drafts, then the kept maps */
  useEffect(() => {
    const go = async () => {
      if (!isOnline()) {
        say('');
        return;
      }
      const u = await refreshMe();
      const n = u ? queuedDrafts(u.id).filter((e) => !e.conflict).length : 0;
      if (n) say(`Back online, syncing ${plural(n, 'draft')}`, 60_000);
      else say('Back online', 3000);
      if (u) await syncDrafts(u.id);
      void syncOfflineMaps(u?.id);
    };
    return onOnlineChange(() => void go());
  }, []);
  /* on load (online): anything left from last time */
  useEffect(() => {
    if (!me || !isOnline()) return;
    const n = queuedDrafts(me.id).filter((e) => !e.conflict).length;
    if (n) say(`Syncing ${plural(n, 'draft')} saved offline`, 60_000);
    void syncDrafts(me.id);
    const t = setTimeout(() => void syncOfflineMaps(me.id), 4000);
    return () => clearTimeout(t);
  }, [me?.id]);
  /* how it went */
  const was = useRef(false);
  useEffect(() => {
    if (st.syncing) was.current = true;
    else if (was.current) {
      was.current = false;
      /* (a draft that changed elsewhere asks in its own dialog) */
      if (st.error) say(`Couldn’t sync: ${st.error}`, 8000);
      else if (st.done) say(`Synced ${plural(st.done, 'draft')}`, 4000);
      else say('');
    }
  }, [st.syncing]);

  const conflicts = me ? queue.filter((e) => e.account === me.id && e.conflict) : [];
  return (
    <>
      {toast && <div className="offline-toast" role="status" data-testid="offline-toast">{toast}</div>}
      {conflicts[0] && isOnline() && <ConflictDialog key={conflicts[0].key} e={conflicts[0]} left={conflicts.length} />}
    </>
  );
}

const when = (t: number) => new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

function ConflictDialog({ e, left }: { e: QueuedDraft; left: number }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const c = e.conflict!;
  const pick = async (choice: 'mine' | 'theirs' | 'copy') => {
    setBusy(true);
    setErr(await resolveConflict(e.key, choice));
    setBusy(false);
  };
  return (
    <div className="leave-scrim">
      <div className="panel leave-box offline-conflict" role="alertdialog" aria-label="This draft changed elsewhere" data-testid="draft-conflict">
        <h2>{e.map.name || 'Untitled'} changed elsewhere</h2>
        <p className="muted">You edited it offline, and it was saved from another device or tab meanwhile ({when(c.updated)}).{left > 1 ? ` ${left - 1} more after this.` : ''}</p>
        <div className="offline-sides">
          <figure>
            <MapPreview def={e.map} maxW={220} maxH={130} />
            <figcaption>Yours <span className="muted">· edited {when(e.at)}</span></figcaption>
          </figure>
          <figure>
            <MapPreview def={c.map} maxW={220} maxH={130} />
            <figcaption>Theirs <span className="muted">· {c.name}</span></figcaption>
          </figure>
        </div>
        {err && <div className="form-err">{err}</div>}
        <div className="leave-actions">
          <button className="btn" disabled={busy} data-testid="conflict-theirs" onClick={() => void pick('theirs')}>Keep theirs</button>
          <button className="btn" disabled={busy} data-testid="conflict-copy" onClick={() => void pick('copy')}>Save as a copy</button>
          <button className="btn primary" disabled={busy} data-testid="conflict-mine" onClick={() => void pick('mine')}>Keep mine</button>
        </div>
      </div>
    </div>
  );
}

/* the kept maps on the offline note (ui/offlineNav.tsx OfflineNote loads this part when it shows) */
export function OfflineMapList() {
  const maps = useOfflineMaps();
  if (!maps.length) return null;
  return (
    <div className="offline-maplist">
      <h2>Maps on this device</h2>
      <OfflineMapRows />
    </div>
  );
}

/* the kept maps, each with Play, Edit and Remove */
function OfflineMapRows({ remove }: { remove?: boolean }) {
  const maps = useOfflineMaps();
  if (!maps.length) return <p className="muted small">None yet. Use Save offline on a map, or keep your own maps below.</p>;
  return (
    <ul className="offline-rows" data-testid="offline-maps">
      {maps.map((m) => (
        <li key={m.id} data-offline-map={m.id}>
          <MapPreview def={m.def} maxW={72} maxH={44} />
          <span className="offline-row-name">
            <b>{m.name}</b>
            <span className="muted small">{m.author ? `by ${m.author} · ` : ''}{m.why.map((w) => (w === 'saved' ? 'Saved' : w === 'mine' ? 'Yours' : 'Favorite')).join(', ')} · {fmtBytes(m.bytes)}</span>
          </span>
          <span className="offline-row-acts">
            <Link to={`/sandbox?map=${encodeURIComponent(`off:${m.id}`)}`} className="btn sm" aria-label={`Play ${m.name}`}><IconPlay size={13} /></Link>
            <Link to={`/editor?${m.mine && m.id.startsWith('d-') ? 'draft' : 'from'}=${encodeURIComponent(m.id)}`} className="btn sm" aria-label={`Edit ${m.name}`}><IconBrush size={14} /></Link>
            {remove && <button className="btn ghost sm" aria-label={`Remove ${m.name}`} data-testid="offline-remove" onClick={() => void dropMapOffline(m.id)}><IconTrash size={14} /></button>}
          </span>
        </li>
      ))}
    </ul>
  );
}

const fmtBytes = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB` : `${(n / 1048576).toFixed(1)} MB`);

/* Save offline on a map card or map page: anyone's published map you can open, for the sandbox and the
   editor with no connection. Built-in maps are always offline. */
export function SaveOfflineButton({ def, mine, compact }: { def: MapDef; mine?: boolean; compact?: boolean }) {
  const maps = useOfflineMaps();
  const online = useOnline();
  const me = useMe();
  const kept = maps.find((m) => m.id === def.id);
  const saved = !!kept?.why.includes('saved');
  const [busy, setBusy] = useState(false);
  const toggle = async () => {
    setBusy(true);
    try {
      if (saved) await dropMapOffline(def.id, 'saved');
      else await keepMapOffline(def, { why: 'saved', mine: !!mine, account: mine ? me?.id ?? null : null });
    } catch {
      /* storage off: nothing kept */
    }
    setBusy(false);
  };
  const label = saved ? 'Saved offline' : kept ? 'On this device' : 'Save offline';
  return (
    <button
      type="button"
      className={`btn sm${saved || kept ? ' ghost on' : ''} save-offline`}
      disabled={busy || (!online && !saved)}
      aria-pressed={saved}
      data-testid="save-offline"
      data-tip={saved ? 'Kept on this device for offline play. Click to remove.' : kept ? 'Kept with your maps or favorites (Settings, Offline)' : 'Keep it on this device to play offline vs bots and open in the editor'}
      onClick={() => void toggle()}
    >
      {saved || kept ? <IconCheck size={14} /> : <IconDownload size={14} />}
      {!compact && label}
    </button>
  );
}
export function DownloadTbmapButton({ def, label = '.tbmap' }: { def: MapDef; label?: string }) {
  return (
    <button type="button" className="btn sm ghost" data-testid="download-tbmap" data-tip="A .tbmap file to keep. Import it in the editor (File, Import)." onClick={() => downloadTbmap(def)}>
      <IconDownload size={14} />{label}
    </button>
  );
}

/* Settings › Offline */
export function OfflineSettings({ Toggle }: { Toggle: (p: { label: string; value: boolean; set: (v: boolean) => void; first?: boolean; hint?: string }) => JSX.Element }) {
  const me = useMe();
  const prefs = useOfflinePrefs();
  const maps = useOfflineMaps();
  const queue = useQueuedDrafts();
  const online = useOnline();
  const [used, setUsed] = useState<{ maps: number; total: number | null; quota: number | null } | null>(null);
  useEffect(() => void storageUsed().then(setUsed), [maps]);
  const set = (p: { mine?: boolean; favs?: boolean }) => {
    setOfflinePrefs(p);
    void syncOfflineMaps(me?.id);
  };
  const waiting = me ? queue.filter((e) => e.account === me.id).length : 0;
  return (
    <>
      <section className="panel set-card" data-testid="offline-settings">
        <div className="set-head"><h2>Offline</h2></div>
        <p className="muted small" style={{ margin: 0 }}>The editor, the sandbox, the tutorial and How to play work with no connection. Drafts edited offline sync when you’re back.</p>
        <Toggle first label="Keep my maps offline" hint={me ? 'Your drafts and published maps' : 'Sign in to keep your drafts and maps'} value={prefs.mine} set={(v) => set({ mine: v })} />
        <Toggle label="Keep favorites offline" hint="Maps you favorited" value={prefs.favs} set={(v) => set({ favs: v })} />
        <div className="offline-used">
          <span>
            <b>{fmtBytes(used?.maps ?? 0)}</b> in {plural(maps.length, 'map')}
            {used?.total != null && <span className="muted"> · {fmtBytes(used.total)} for the whole game on this device</span>}
            {waiting > 0 && <span className="muted"> · {plural(waiting, 'draft')} waiting to sync</span>}
          </span>
          <button className="btn sm ghost" disabled={!maps.length} data-testid="offline-clear" onClick={async () => { if (await confirmUi('Remove every map kept offline? Built-in maps and drafts waiting to sync stay.', { ok: 'Remove', danger: true })) void clearOfflineMaps(); }}>Clear</button>
        </div>
        {!online && <p className="muted small" style={{ margin: 0 }}>Offline now: changes here apply when you’re back.</p>}
      </section>
      <section className="panel set-card">
        <div className="set-head"><h2>Maps on this device</h2></div>
        <OfflineMapRows remove />
      </section>
    </>
  );
}

