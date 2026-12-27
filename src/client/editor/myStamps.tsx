/* The Stamps tab's own stamps and Community stamps (server/stamps.ts). A selection or the clipboard can be saved as a
 stamp: to the account when signed in, or to this device. Any of your stamps can be shared; shared ones are listed in
 Community for everyone to search, sort, like and place. Picking one floats it on the map like a built-in stamp. */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { api, type Me } from '../lib/api';
import { Link } from '../ui/bits';
import { IconGlobe, IconHeart, IconPencil, IconSearch, IconTrash } from '../ui/icons';
import { STAMPS_PER_PLAYER, STAMP_NAME_MAX, checkStampClip, cleanStampName, type StampSort } from '../../shared/stamps';
import type { Clip } from './ops';
import type { CadNode } from '../../shared/cad';
import { PER, pageOf } from '../../shared/paging';
import { Pager, usePage, usePaged } from '../ui/pager';
import './myStamps.css';
import { confirmUi } from '../ui/confirmUi';

export interface StampItem {
  id: string;
  name: string;
  clip: Clip;
  shared: boolean;
  removed: boolean;
  uses: number;
  likes: number;
  liked: boolean;
  mine: boolean;
  maker: { name: string; displayName: string | null } | null;
  created: number;
  sharedAt: number | null;
}
type Say = (text: string, err?: boolean) => void;
type Preview = (c: Clip) => React.ReactNode;

/* ---------- hooks for the editor: saving a selection, and counting a placed Community stamp ---------- */

let asking: Clip | null = null;
const subs = new Set<() => void>();
const ping = () => subs.forEach((f) => f());
const useAsking = () => useSyncExternalStore((cb) => (subs.add(cb), () => void subs.delete(cb)), () => asking);
/* opens the name form in My stamps for this clip */
export function saveAsStamp(c: Clip) {
  asking = c;
  ping();
}

/* The clip last handed to the editor from a shared stamp. startPaste tells us what it floated (stampPicked); a drop
   of that float counts one use (stampPlaced). Anything else floated in between disarms it. */
let handed: { clip: Clip; id: string } | null = null;
let armed: string | null = null;
export function stampPicked(c: Clip | null) {
  armed = handed && c && handed.clip === c ? handed.id : null;
}
export function stampPlaced() {
  const id = armed;
  armed = null;
  if (id) void api(`/stamps/${id}/use`, { method: 'POST' }).catch(() => {});
}

/* ---------- this device's stamps, for players who aren't signed in ---------- */

const LOCAL_KEY = 'tb-stamps-local';
function readLocal(): StampItem[] {
  try {
    const v = JSON.parse(localStorage.getItem(LOCAL_KEY) || '[]');
    return Array.isArray(v) ? v.filter((s) => s && typeof s.id === 'string' && typeof checkStampClip(s.clip) !== 'string') : [];
  } catch {
    return [];
  }
}
function writeLocal(list: StampItem[]) {
  try {
    localStorage.setItem(LOCAL_KEY, JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}
const localItem = (name: string, clip: Clip): StampItem => ({
  id: `local-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, name, clip, shared: false, removed: false, uses: 0, likes: 0, liked: false, mine: true, maker: null, created: Date.now(), sharedAt: null,
});

/* ---------- shape stamps: the Draw wall tool's My shapes, kept with the account's stamps ---------- */

const isShapeStamp = (s: StampItem) => Array.isArray((s.clip as Clip & { cad?: unknown }).cad);
/* your shape stamps: from the account when signed in, else this device's */
export async function listShapeStamps(signedIn: boolean): Promise<StampItem[]> {
  if (!signedIn) return readLocal().filter(isShapeStamp);
  const r = await api<{ stamps: StampItem[] }>('/stamps');
  return r.stamps.filter(isShapeStamp);
}
/* keeps CAD shapes (positions from the stamp's top left, w × h tiles) as a shape stamp; the stamp, or why not */
export async function saveShapeStamp(signedIn: boolean, name: string, cad: CadNode[], w: number, h: number): Promise<StampItem | string> {
  const W = Math.max(1, Math.min(40, Math.ceil(w))), H = Math.max(1, Math.min(40, Math.ceil(h)));
  const clip = { w: W, h: H, tiles: [...Array(H)].map(() => '_'.repeat(W)), links: [], portals: [], oneWay: [], zones: [], rest: [], cad };
  const n = cleanStampName(name);
  if (!n) return 'Name it first.';
  const ok = checkStampClip(clip);
  if (typeof ok === 'string') return ok;
  if (!signedIn) {
    const local = readLocal();
    if (local.length >= STAMPS_PER_PLAYER) return `You have ${STAMPS_PER_PLAYER} stamps. Delete one first.`;
    const item = localItem(n, ok as unknown as Clip);
    if (!writeLocal([item, ...local])) return 'No room left on this device.';
    return item;
  }
  try {
    const r = await api<{ stamp: StampItem }>('/stamps', { method: 'POST', body: { name: n, clip: ok } });
    return r.stamp;
  } catch (e) {
    return (e as Error).message;
  }
}
export async function deleteShapeStamp(s: StampItem): Promise<string | null> {
  if (s.id.startsWith('local-')) { writeLocal(readLocal().filter((x) => x.id !== s.id)); return null; }
  try { await api(`/stamps/${s.id}`, { method: 'DELETE' }); return null; } catch (e) { return (e as Error).message; }
}

/* ---------- My stamps ---------- */

export function MyStamps(props: { me: Me | null | undefined; editable: boolean; source: () => Clip | null; onPick: (c: Clip) => void; preview: Preview; say: Say }) {
  const { me, editable, preview, say } = props;
  const [list, setList] = useState<StampItem[] | null>(null);
  const [local, setLocal] = useState<StampItem[]>(readLocal);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const pending = useAsking();
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!me) return setList(null);
    let live = true;
    api<{ stamps: StampItem[] }>('/stamps').then((r) => live && setList(r.stamps), (e) => live && say(e.message, true));
    return () => {
      live = false;
    };
  }, [me?.id]);
  useEffect(() => {
    if (pending) {
      setName('');
      requestAnimationFrame(() => nameRef.current?.focus());
    }
  }, [pending]);

  /* (shape stamps are the Draw wall tool's My shapes, not tile stamps) */
  const shown = (me ? list ?? [] : local).filter((s) => !isShapeStamp(s));
  /* up to 100 stamps, a page of 48 at a time (a panel: no page in the URL) */
  const paged = usePaged(shown, PER.tiles, { param: false });
  const ask = () => {
    const c = props.source();
    if (!c) return say('Select an area or copy one first.');
    saveAsStamp(c);
  };
  const close = () => {
    asking = null;
    ping();
  };
  const save = async () => {
    const clip = asking;
    const n = cleanStampName(name);
    if (!clip) return;
    if (!n) return nameRef.current?.focus();
    const bad = checkStampClip(clip);
    if (typeof bad === 'string') return say(bad, true);
    if (!me) {
      if (local.length >= STAMPS_PER_PLAYER) return say(`You have ${STAMPS_PER_PLAYER} stamps. Delete one first.`, true);
      const next = [localItem(n, bad as Clip), ...local];
      if (!writeLocal(next)) return say('No room left on this device.', true);
      setLocal(next);
      close();
      return say(`Saved ${n} on this device. Sign in to keep it.`);
    }
    setBusy(true);
    try {
      const r = await api<{ stamp: StampItem }>('/stamps', { method: 'POST', body: { name: n, clip: bad } });
      setList((l) => [r.stamp, ...(l ?? [])]);
      close();
      say(`Saved ${r.stamp.name}.`);
    } catch (e) {
      say((e as Error).message, true);
    } finally {
      setBusy(false);
    }
  };
  const patch = async (s: StampItem, body: { name?: string; shared?: boolean }) => {
    if (s.id.startsWith('local-')) {
      const next = local.map((x) => (x.id === s.id ? { ...x, ...body } : x));
      writeLocal(next);
      return setLocal(next);
    }
    try {
      const r = await api<{ stamp: StampItem }>(`/stamps/${s.id}`, { method: 'PATCH', body });
      setList((l) => (l ?? []).map((x) => (x.id === s.id ? r.stamp : x)));
      if (body.shared !== undefined) say(body.shared ? `${s.name} is in Community.` : `${s.name} is no longer shared.`);
    } catch (e) {
      say((e as Error).message, true);
    }
  };
  const remove = async (s: StampItem) => {
    if (!(await confirmUi(`Delete ${s.name}?`, { ok: 'Delete', danger: true }))) return;
    if (s.id.startsWith('local-')) {
      const next = local.filter((x) => x.id !== s.id);
      writeLocal(next);
      return setLocal(next);
    }
    try {
      await api(`/stamps/${s.id}`, { method: 'DELETE' });
      setList((l) => (l ?? []).filter((x) => x.id !== s.id));
    } catch (e) {
      say((e as Error).message, true);
    }
  };
  /* signed in with stamps still on this device: move them to the account */
  const moveLocal = async () => {
    setBusy(true);
    let moved = 0;
    let left = [...local];
    for (const s of [...local].reverse()) {
      try {
        const r = await api<{ stamp: StampItem }>('/stamps', { method: 'POST', body: { name: s.name, clip: s.clip } });
        setList((l) => [r.stamp, ...(l ?? [])]);
        left = left.filter((x) => x.id !== s.id);
        moved++;
      } catch (e) {
        say((e as Error).message, true);
        break;
      }
    }
    writeLocal(left);
    setLocal(left);
    setBusy(false);
    if (moved) say(`Moved ${moved} ${moved === 1 ? 'stamp' : 'stamps'} to your account.`);
  };
  const pick = (s: StampItem) => {
    if (s.shared) handed = { clip: s.clip, id: s.id };
    props.onPick(s.clip);
  };

  return (
    <div className="tbs">
      <div className="tbs-head">
        <h3>My stamps</h3>
        {!pending && (
          <button className="btn sm ghost" data-tip="Save as stamp: keeps the picked area, or your last copy, as a stamp to place again on any map" onClick={ask}>Save as stamp</button>
        )}
      </div>
      {pending && (
        <form className="tbs-save" onSubmit={(e) => { e.preventDefault(); void save(); }} onKeyDown={(e) => e.key === 'Escape' && close()}>
          <div className="tbs-save-art">{preview(pending)}<span className="muted small">{pending.w}×{pending.h}</span></div>
          <input ref={nameRef} aria-label="Stamp name" data-tip="Name: what the stamp is called in your list, and in Community if you share it" placeholder="Name" maxLength={STAMP_NAME_MAX} value={name} onChange={(e) => setName(e.target.value)} />
          <div className="tbs-save-btns">
            <button type="submit" className="btn sm primary" disabled={busy || !cleanStampName(name)}>Save</button>
            <button type="button" className="btn sm ghost" onClick={close}>Cancel</button>
          </div>
        </form>
      )}
      {me && local.length > 0 && (
        <button className="btn sm ghost wide tbs-move" disabled={busy} data-tip="Moves the stamps saved on this device to your account, so you have them anywhere" onClick={moveLocal}>Move {local.length} from this device</button>
      )}
      {shown.length > 0 && (
        <div className="tbs-grid">
          {paged.shown.map((s) => (
            <div key={s.id} className={`tbs-card${s.shared ? ' shared' : ''}`}>
              <button className="tbs-art" disabled={!editable} onClick={() => pick(s)} aria-label={`Place ${s.name}`} data-tip={`${s.name}: click, then click the map to place it`}>{preview(s.clip)}</button>
              {renaming === s.id ? (
                <input
                  className="tbs-rename" aria-label="New name" data-tip="New name: Enter keeps it, Esc cancels" autoFocus maxLength={STAMP_NAME_MAX} defaultValue={s.name}
                  onBlur={(e) => { const n = cleanStampName(e.target.value); setRenaming(null); if (n && n !== s.name) void patch(s, { name: n }); }}
                  onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setRenaming(null); }}
                />
              ) : (
                <b className="tbs-name" title={s.name}>{s.name}</b>
              )}
              <span className={`tbs-by${s.removed ? ' bad' : ''}`}>
                {s.removed ? 'Removed by staff' : s.shared ? <><IconHeart size={11} filled />{s.likes}<i>·</i>{s.uses} {s.uses === 1 ? 'use' : 'uses'}</> : s.id.startsWith('local-') ? 'This device' : 'Private'}
              </span>
              <div className="tbs-acts">
                <span className="tbs-gap" />
                <button className="tbs-ibtn" aria-label={`Rename ${s.name}`} data-tip="Rename this stamp" onClick={() => setRenaming(s.id)}><IconPencil size={14} /></button>
                {!s.id.startsWith('local-') && !s.removed && (
                  <button className={`tbs-ibtn${s.shared ? ' on' : ''}`} aria-pressed={s.shared} aria-label={s.shared ? `Stop sharing ${s.name}` : `Share ${s.name}`} data-tip={s.shared ? 'Shared in Community for everyone to find and place. Click to stop sharing.' : 'Share: lists this stamp in Community for everyone to find and place'} onClick={() => patch(s, { shared: !s.shared })}><IconGlobe size={14} /></button>
                )}
                <button className="tbs-ibtn" aria-label={`Delete ${s.name}`} data-tip="Delete this stamp" onClick={() => remove(s)}><IconTrash size={14} /></button>
              </div>
            </div>
          ))}
        </div>
      )}
      <Pager info={paged.info} onPage={paged.setPage} label="Stamp pages" className="tight" />
      {me && list && !list.length && !pending && <p className="muted small">None yet.</p>}
      {!me && <p className="muted small">{local.length ? 'On this device only. ' : ''}<Link to="/account">Sign in</Link> to keep and share stamps.</p>}
    </div>
  );
}

/* ---------- Community ---------- */

const SORTS: [StampSort, string][] = [['top', 'Top'], ['new', 'New'], ['used', 'Most used']];
const SORT_TIPS: Record<StampSort, string> = { top: 'Top: most liked first', new: 'New: newest first', used: 'Most used: placed most often first' };

export function CommunityStamps(props: { me: Me | null | undefined; editable: boolean; onPick: (c: Clip) => void; preview: Preview; say: Say }) {
  const { me, editable, preview, say } = props;
  const staff = undefined;
  const [sort, setSort] = useState<StampSort>('top');
  const [q, setQ] = useState('');
  const [data, setData] = useState<{ key: string; stamps: StampItem[]; total: number; page: number; per: number } | null>(null);
  const [loading, setLoading] = useState(false);
  const key = `${sort}|${q.trim()}`;
  /* numbered pages from the server, 48 a page; a new search or sort starts at page 1 (a panel: no page in the URL) */
  const [page, setPage] = usePage({ param: false, reset: key });

  const load = async (n: number) => {
    setLoading(true);
    try {
      const r = await api<{ stamps: StampItem[]; total: number; page: number; per: number }>(`/stamps?list=community&sort=${sort}&q=${encodeURIComponent(q.trim())}&page=${n}`);
      setData({ key, stamps: r.stamps, total: r.total, page: r.page, per: r.per });
    } catch (e) {
      say((e as Error).message, true);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    const t = setTimeout(() => void load(page), q ? 250 : 0);
    return () => clearTimeout(t);
  }, [key, me?.id, page]);

  const update = (id: string, f: (s: StampItem) => StampItem) => setData((d) => d && { ...d, stamps: d.stamps.map((s) => (s.id === id ? f(s) : s)) });
  const like = async (s: StampItem) => {
    if (!me) return say('Sign in to like stamps.');
    update(s.id, (x) => ({ ...x, liked: !x.liked, likes: x.likes + (x.liked ? -1 : 1) }));
    try {
      const r = await api<{ liked: boolean; likes: number }>(`/stamps/${s.id}/like`, { method: 'POST', body: { on: !s.liked } });
      update(s.id, (x) => ({ ...x, liked: r.liked, likes: r.likes }));
    } catch (e) {
      update(s.id, () => s);
      say((e as Error).message, true);
    }
  };
  const takeDown = async (s: StampItem) => {
    if (!(await confirmUi(`Remove ${s.name} from Community?`, { ok: 'Remove', danger: true }))) return;
    try {
      await api(`/stamps/${s.id}`, { method: 'DELETE' });
      setData((d) => d && { ...d, stamps: d.stamps.filter((x) => x.id !== s.id) });
      say(`${s.name} removed.`);
    } catch (e) {
      say((e as Error).message, true);
    }
  };
  const pick = (s: StampItem) => {
    handed = { clip: s.clip, id: s.id };
    props.onPick(s.clip);
  };
  const stamps = data?.stamps ?? [];

  return (
    <div className="tbs tbs-community">
      <h3>Community</h3>
      <label className="tbs-search">
        <IconSearch size={15} />
        <input type="search" aria-label="Search stamps" data-tip="Search Community stamps by name or by who made them" placeholder="Name or maker" value={q} maxLength={40} onChange={(e) => setQ(e.target.value)} />
      </label>
      <div className="seg tbs-sorts" role="group" aria-label="Sort">
        {SORTS.map(([k, label]) => (
          <button key={k} className={sort === k ? 'on' : ''} aria-pressed={sort === k} data-tip={SORT_TIPS[k]} onClick={() => setSort(k)}>{label}</button>
        ))}
      </div>
      {stamps.length > 0 && (
        <div className="tbs-grid">
          {stamps.map((s) => (
            <div key={s.id} className="tbs-card">
              <button className="tbs-art" disabled={!editable} onClick={() => pick(s)} aria-label={`Place ${s.name}`} data-tip={`${s.name}: click, then click the map to place it`}>{preview(s.clip)}</button>
              <b className="tbs-name" title={s.name}>{s.name}</b>
              {s.maker && <span className="tbs-by">by <Link to={`/u/${encodeURIComponent(s.maker.name)}`}>{s.maker.displayName || s.maker.name}</Link></span>}
              <div className="tbs-acts">
                <button className={`tbs-like${s.liked ? ' on' : ''}`} aria-pressed={s.liked} aria-label={`Like ${s.name}`} disabled={s.mine} data-tip={s.mine ? 'Your stamp: likes from others show here' : s.liked ? 'You like this. Click to take it back.' : 'Like: helps good stamps rise in Top'} onClick={() => like(s)}>
                  <IconHeart size={13} filled={s.liked} />{s.likes}
                </button>
                <span className="tbs-meta">{s.uses} {s.uses === 1 ? 'use' : 'uses'}</span>
                <span className="tbs-gap" />
                
              </div>
            </div>
          ))}
        </div>
      )}
      {data?.key === key && !stamps.length && !loading && <p className="muted small">{q.trim() ? 'No stamps match.' : 'No shared stamps yet.'}</p>}
      {data && data.key === key && <Pager info={pageOf(data.total, data.page, data.per)} onPage={setPage} label="Community stamp pages" className="tight" />}
    </div>
  );
}
