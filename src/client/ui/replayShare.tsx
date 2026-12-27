/* Shared replays: the Share button (replay list rows and the viewer), the "Shared" list on the Replays page, and
 the buttons on a shared replay (/r/<id>). The server side is src/server/replayShares.ts. Which local replay went to
 which link is remembered in this browser, so a row knows it's shared. */
import { useEffect, useRef, useState } from 'react';
import { PagedList } from './pager';
import { PER } from '../../shared/paging';
import { REPLAY_SHARING, SHARE_MAX_BYTES, sharePath, type SharedReplayInfo } from '../../shared/replayShares';
import { api } from '../lib/api';
import { useMe } from '../lib/me';
import { navigate } from '../lib/router';
import { getSettings } from '../lib/settings';
import { getReplayFile, importReplay, type ReplayMeta } from '../game/replay';
import { fmtDuration, Link } from './bits';
import { IconTrash } from './icons';
import './replayShare.css';
import { alertUi, confirmUi } from './confirmUi';

/* the switch (shared/replayShares.ts); a dev build can turn it on with localStorage tagballs-replay-sharing = 1 */
export const sharingOn = () => {
  if (REPLAY_SHARING) return true;
  try {
    return import.meta.env.DEV && localStorage.getItem('tagballs-replay-sharing') === '1';
  } catch {
    return false;
  }
};

/* ---------- this browser: local replay id → share id ---------- */

const KEY = 'tagballs-shared-replays';
function links(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(KEY) || '{}') ?? {};
  } catch {
    return {};
  }
}
function setLink(localId: string, shareId: string | null) {
  const all = links();
  if (shareId) all[localId] = shareId;
  else delete all[localId];
  try {
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {}
}
const localOf = (shareId: string) => Object.entries(links()).find(([, s]) => s === shareId)?.[0] ?? null;

const shareUrl = (id: string) => `${location.origin}${sharePath(id)}`;

/* ---------- your shares, from the server ---------- */

let mine: { shares: SharedReplayInfo[]; max: number } | null = null;
let mineFor: number | null = null;
let loading: Promise<void> | null = null;
const subs = new Set<() => void>();
const changed = () => subs.forEach((f) => f());

function loadMine(userId: number) {
  mineFor = userId;
  loading ??= api<{ shares: SharedReplayInfo[]; max: number }>('/shared-replays/mine')
    .then((r) => {
      if (mineFor === userId) mine = r;
    })
    .catch(() => {})
    .finally(() => {
      loading = null;
      changed();
    });
  return loading;
}

function useMyShares() {
  const me = useMe();
  const [, tick] = useState(0);
  useEffect(() => {
    const f = () => tick((n) => n + 1);
    subs.add(f);
    return () => void subs.delete(f);
  }, []);
  useEffect(() => {
    if (me && mineFor !== me.id) void loadMine(me.id);
    if (!me && mine) {
      mine = null;
      mineFor = null;
    }
  }, [me?.id]);
  return me && mineFor === me.id ? mine : null;
}

async function upload(file: ArrayBuffer) {
  const res = await fetch('/api/shared-replays', { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: file, credentials: 'same-origin' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? 'That didn’t work. Try again.');
  return data as { id: string; mine: boolean; existed: boolean };
}

async function unshareId(id: string, userId: number) {
  await api(`/shared-replays/${id}`, { method: 'DELETE' });
  const local = localOf(id);
  if (local) setLink(local, null);
  await loadMine(userId);
}

async function copy(text: string, input?: HTMLInputElement | null) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    input?.select();
    try {
      return document.execCommand('copy');
    } catch {
      return false;
    }
  }
}

function CopyButton({ text, input, className = 'btn sm', short }: { text: string; input?: React.RefObject<HTMLInputElement | null>; className?: string; short?: boolean }) {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setDone(false), 1600);
    return () => clearTimeout(t);
  }, [done]);
  return (
    <button className={className} onClick={async () => setDone(await copy(text, input?.current))}>
      {done ? 'Copied' : short ? <><span className="rs-long">Copy link</span><span className="rs-short">Copy</span></> : 'Copy link'}
    </button>
  );
}

const ShareIcon = ({ size = 16 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 15V4" /><path d="m7.5 8.5 4.5-4.5 4.5 4.5" /><path d="M5 13v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5" />
  </svg>
);

/* ---------- the Share button ---------- */

export function ShareReplay(p: { meta: ReplayMeta; chip?: boolean; getFile?: () => Promise<ArrayBuffer | null | undefined> }) {
  return sharingOn() ? <ShareButton {...p} /> : null;
}

function ShareButton({ meta, chip, getFile }: { meta: ReplayMeta; chip?: boolean; getFile?: () => Promise<ArrayBuffer | null | undefined> }) {
  const me = useMe();
  const shares = useMyShares();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  /* the link just made; someone else's when they shared the same file first */
  const [made, setMade] = useState<{ id: string; mine: boolean } | null>(null);
  const box = useRef<HTMLSpanElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const linked = links()[meta.id];
  const known = linked && shares?.shares.some((s) => s.id === linked) ? linked : null;
  const link = made ?? (known ? { id: known, mine: true } : null);

  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('pointerdown', down);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('pointerdown', down);
      window.removeEventListener('keydown', key);
    };
  }, [open]);

  const share = async () => {
    if (!me || busy) return;
    setErr('');
    setBusy(true);
    try {
      const file = await (getFile ? getFile() : getReplayFile(meta.id));
      if (!file) throw new Error('This replay isn’t saved in this browser.');
      /* (without its ability state when that alone makes it too big: game/replayStrip.ts, loaded on demand) */
      const out = (await (await import('../game/replayStrip')).outgoingReplay(new Uint8Array(file))).file;
      if (out.byteLength > SHARE_MAX_BYTES) throw new Error('That replay is too big to share.');
      const r = await upload(out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength) as ArrayBuffer);
      setLink(meta.id, r.id);
      setMade({ id: r.id, mine: r.mine });
      void loadMine(me.id);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'That didn’t work. Try again.');
    } finally {
      setBusy(false);
    }
  };
  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (next && me && !link) void share();
  };
  const unshare = async () => {
    if (!me || !link) return;
    setBusy(true);
    try {
      await unshareId(link.id, me.id);
      setMade(null);
      setOpen(false);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'That didn’t work. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <span className={`rs-wrap${chip ? ' rs-in-viewer' : ''}`} ref={box}>
      {chip ? (
        <button className={`chip rs-chip${link ? ' rs-on' : ''}`} onClick={toggle} aria-expanded={open}><ShareIcon size={14} />{link ? 'Shared' : 'Share'}</button>
      ) : (
        <button className={`icon-btn${link ? ' rs-on' : ''}`} onClick={toggle} title={link ? 'Shared' : 'Share'} aria-label={link ? 'Shared' : 'Share'} aria-expanded={open}><ShareIcon /></button>
      )}
      {open && (
        <div className="panel rs-pop" role="dialog" aria-label="Share replay">
          {!me ? (
            <>
              <p className="muted">Sign in to share replays.</p>
              <Link to="/account" className="btn sm primary">Sign in</Link>
            </>
          ) : busy && !link ? (
            <p className="muted">Sharing</p>
          ) : err && !link ? (
            <>
              <p className="rs-err">{err}</p>
              <button className="btn sm" onClick={share}>Try again</button>
            </>
          ) : link ? (
            <>
              <div className="rs-link">
                <input ref={input} readOnly value={shareUrl(link.id)} aria-label="Link" onFocus={(e) => e.target.select()} />
                <CopyButton text={shareUrl(link.id)} input={input} className="btn sm primary" />
              </div>
              <div className="rs-foot">
                <span className="muted small">Anyone with the link can watch.</span>
                {link.mine && <button className="btn sm ghost danger" disabled={busy} onClick={unshare}>Unshare</button>}
              </div>
              {err && <p className="rs-err">{err}</p>}
            </>
          ) : null}
        </div>
      )}
    </span>
  );
}

/* ---------- the Replays page: what you've shared ---------- */

const fmtDay = (ms: number) => new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: new Date(ms).getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });

export function SharedReplays() {
  return sharingOn() ? <SharedList /> : null;
}

function SharedList() {
  const me = useMe();
  const s = useMyShares();
  if (!me || !s || !s.shares.length) return null;
  return (
    <section className="rs-shared">
      <div className="rs-shared-head">
        <h2>Shared</h2>
        <span className="muted small">{s.shares.length} of {s.max}</span>
      </div>
      <div className="rs-list">
        <PagedList items={s.shares} per={PER.rows} param="shpage" keyOf={(r) => r.id} label="Shared replay pages" className="tight" testId="shared-replays-pager" render={(r) => <SharedRow r={r} userId={me.id} />} />
      </div>
    </section>
  );
}

function SharedRow({ r, userId }: { r: SharedReplayInfo; userId: number }) {
  const [busy, setBusy] = useState(false);
  return (
    <div className="panel rs-row">
      <Link to={sharePath(r.id)} className="rs-name"><b>{r.mapName}</b></Link>
      <span className="rs-meta">
        <span>{fmtDay(r.date)}</span>
        <span className="rs-score"><span className="red">{r.score[0]}</span>–<span className="blue">{r.score[1]}</span></span>
        <span>{fmtDuration(r.ticks)}</span>
        <span>{r.views} {r.views === 1 ? 'view' : 'views'}</span>
      </span>
      <span className="rs-acts">
        <CopyButton text={shareUrl(r.id)} className="btn sm ghost" />
        <button
          className="icon-btn danger"
          disabled={busy}
          title="Unshare"
          aria-label="Unshare"
          onClick={async () => {
            if (!(await confirmUi(`Unshare this replay of ${r.mapName}? The link stops working.`, { ok: 'Unshare', danger: true }))) return;
            setBusy(true);
            await unshareId(r.id, userId).catch(() => {});
            setBusy(false);
          }}
        >
          <IconTrash size={16} />
        </button>
      </span>
    </div>
  );
}

/* ---------- a shared replay's buttons (/r/<id>) ---------- */

export function CloudReplayActions({ id, file, mine, canRemove, mapName }: { id: string; file: ArrayBuffer; mine: boolean; canRemove: boolean; mapName: string }) {
  const me = useMe();
  const [saved, setSaved] = useState<string | null>(() => localOf(id));
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (saved) return navigate(`/replays/${saved}`);
    setBusy(true);
    try {
      const local = await importReplay(file.slice(0), getSettings().keepReplays ?? 25);
      setLink(local, id);
      setSaved(local);
    } catch {
      void alertUi('This browser isn’t letting TagBalls save replays.');
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!me || !(await confirmUi(mine ? `Unshare this replay of ${mapName}? The link stops working.` : `Remove this shared replay of ${mapName}? It goes in the staff log.`, { ok: mine ? 'Unshare' : 'Remove', danger: true }))) return;
    setBusy(true);
    try {
      await unshareId(id, me.id);
      navigate(mine ? '/replays' : '/');
    } catch (e) {
      void alertUi(e instanceof Error ? e.message : 'That didn’t work.');
      setBusy(false);
    }
  };
  return (
    <span className="rs-cloud">
      <button className={`chip${saved ? ' rs-on' : ''}`} disabled={busy} onClick={save} title={saved ? 'Open in my replays' : undefined}>
        {saved ? 'Saved' : <><span className="rs-long">Save to my replays</span><span className="rs-short">Save</span></>}
      </button>
      <CopyButton text={shareUrl(id)} className="chip" short />
      {canRemove && <button className="chip" disabled={busy} onClick={remove}>{mine ? 'Unshare' : 'Remove'}</button>}
    </span>
  );
}

