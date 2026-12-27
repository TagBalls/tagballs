/* My maps as a small file manager (server: src/server/mapFiles.ts): Drafts, Published, Shared with me and Trash,
 your own folders (one level of subfolders), search, sort, grid or list, and picking several to move, trash or
 restore. Drag maps onto a folder on desktop, or use Move. Import many and Export all (ui/mapBatch.tsx, loaded on
 the click). Used by the editor's My maps dialog and /maps/mine. */
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api';
import { TRASH_MS, ROLE_LABEL, type FileItem, type FilesList, type Folder } from '../../shared/mapFiles';
import { VISIBILITY_INFO } from '../../shared/mapVisibility';
import { VisibilityBadge } from './visibility';
import { IconCheck, IconDownload, IconGlobe, IconGrid, IconList, IconPlus, IconSearch, IconTrash, IconUpload, IconUsers, IconX } from './icons';
import * as EI from '../editor/icons';
import './mapFiles.css';
import { MAP_PIN_ON } from '../../shared/mapPinLive';
import { Pager, usePaged } from './pager';
import { confirmUi } from './confirmUi';

import { UndoBar, delWords, deleteMany, deleteOne, namesLine, restoreOne, type DelKind } from './mapDelete';
import { t } from '../../i18n/t/site';

const MapBatch = lazy(() => import('./mapBatch'));

/* published maps are for good (server/mapPins.ts): no trash for them */
const canTrash = (it: FileItem) => !(MAP_PIN_ON && it.kind === 'map');

type Section = 'all' | 'drafts' | 'published' | 'shared' | 'archived' | 'trash';
type Sort = 'edited' | 'name' | 'plays';
const SECTIONS: [Section, string][] = [['all', 'All maps'], ['drafts', 'Drafts'], ['published', 'Published'], ['shared', 'Shared with me'], ['archived', 'Archived'], ['trash', 'Trash']];
const MODE: Record<string, string> = { ctf: 'Capture the flag', nf: 'Neutral flag', rally: 'Rally', egg: 'Eggball' };
const VIEW_KEY = 'tb.files.view';

const ago = (t: number) => {
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  if (s < 30 * 86400) return `${Math.round(s / 86400)} d ago`;
  return new Date(t).toLocaleDateString();
};
const daysLeft = (t: number) => Math.max(0, Math.ceil((t + TRASH_MS - Date.now()) / 86_400_000));

/* tile colors for thumbnails, close to the game's default look */
const COLOR: Record<string, string> = {
  '#': '#56607a', '=': '#7a6a9a', '7': '#56607a', '9': '#56607a', '1': '#56607a', '3': '#56607a',
  '.': '#1d2436', i: '#5fa8c8', u: '#6b5233', '*': '#c9c9c9', '@': '#ff7a59',
  R: '#ff4d6d', B: '#3fa7ff', Y: '#ffd23f', Q: '#ffd23f', e: '#f3e7c4', r: '#5b2633', b: '#203e5e',
  '(': '#a0364c', ')': '#2a6aa8', '±': '#9a8428', '[': '#7a2639', ']': '#1f4f7f', o: '#ffe27a', m: '#ff9fb1', n: '#9fd4ff', p: '#b48cff',
  '>': '#3a4560', '<': '#3a4560', '^': '#3a4560', v: '#3a4560', A: '#3a4560', F: '#3a4560', Z: '#3a4560', X: '#3a4560', '%': '#3ee6c4', x: '#ffe27a', g: '#4f8a5b', k: '#4f8a5b', h: '#8a3a4b', j: '#2f5d8a',
  '~': '#2f7a74', O: '#ff4fa3', G: '#120a1e', w: '#dff3ff', t: '#b07a2a', T: '#b07a2a', '8': '#2a3040', '2': '#2a3040', '4': '#2a3040', '6': '#2a3040', f: '#2a3040', y: '#2a3040', l: '#2a3040', a: '#2a3040',
  N: '#3f8f9a', S: '#3f8f9a', E: '#3f8f9a', W: '#3f8f9a', H: '#3f8f9a', L: '#3f8f9a', M: '#3f8f9a', C: '#3f8f9a', c: '#9aa3b5', '&': '#c7741a', $: '#d9a65a', P: '#6b5a9a', d: '#7a6a4a', D: '#4a5a4a', U: '#4f8a5b', I: '#4f8a5b', J: '#4f8a5b', K: '#4f8a5b',
};

export function Thumb({ rows }: { rows: string[] }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const h = rows.length, w = Math.max(1, ...rows.map((r) => r.length));
    c.width = w;
    c.height = Math.max(1, h);
    const g = c.getContext('2d');
    if (!g) return;
    g.clearRect(0, 0, w, h);
    for (let y = 0; y < h; y++) {
      const r = rows[y];
      for (let x = 0; x < r.length; x++) {
        const col = COLOR[r[x]];
        if (!col) continue;
        g.fillStyle = col;
        g.fillRect(x, y, 1, 1);
      }
    }
  }, [rows]);
  return <span className="mf-thumb">{rows.length ? <canvas ref={ref} aria-hidden /> : <EI.IFolder size={22} />}</span>;
}

function VisPill({ v }: { v?: string }) {
  if (v === 'private' || v === 'unlisted') return <VisibilityBadge v={v} />;
  return (
    <span className="pill gray vis-badge public" title={VISIBILITY_INFO.public.desc}>
      <IconGlobe size={12} />Public
    </span>
  );
}

export function MapFiles(props: {
  /* the draft open in the editor, marked Open */
  current?: string | null;
  onOpen(item: FileItem): void;
  /* something moved, went to the trash or came back (the editor reloads its list) */
  onChanged?(): void;
  onNew?(): void;
  /* a published map's page (/map/<id>): adds Map page to the menu of published maps and their drafts */
  onView?(mapId: string): void;
  /* full page (/maps/mine) instead of the editor's dialog */
  page?: boolean;
}) {
  const [data, setData] = useState<FilesList | null>(null);
  const [err, setErr] = useState('');
  const [section, setSection] = useState<Section>('all');
  const [folder, setFolder] = useState<number | null>(null);
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<Sort>('edited');
  const [grid, setGrid] = useState(() => {
    try {
      return localStorage.getItem(VIEW_KEY) !== 'list';
    } catch {
      return true;
    }
  });
  const [picked, setPicked] = useState<Set<string>>(new Set());
  /* Select: every card's tick shows (they also show on hover, on touch and once one is ticked) */
  const [selMode, setSelMode] = useState(false);
  const [menu, setMenu] = useState<string | null>(null);
  const [moving, setMoving] = useState<string[] | null>(null);
  const [naming, setNaming] = useState<{ id: number | null; parent: number | null; name: string } | null>(null);
  const [dropOn, setDropOn] = useState<number | 'top' | null>(null);
  const [busy, setBusy] = useState(false);
  /* Import many (a panel in place of the list) or Export all (a line over it) */
  const [batch, setBatch] = useState<'import' | 'export' | null>(null);
  /* the last Delete, for Undo: published maps put back (server/mapDelete.ts UNDO_MS), drafts and shared maps out of the Trash */
  const [undo, setUndo] = useState<{ text: string; pubs: string[]; trashed: string[]; n: number } | null>(null);

  const load = async () => {
    try {
      setData(await api<FilesList>('/files'));
      setErr('');
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  useEffect(() => {
    void load();
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem(VIEW_KEY, grid ? 'grid' : 'list');
    } catch {
      /* private mode */
    }
  }, [grid]);
  /* menus close on a click elsewhere or Escape */
  useEffect(() => {
    if (!menu && !moving) return;
    const close = (e: PointerEvent) => !(e.target as Element).closest?.('.mf-menu, .mf-more, .mf-move') && (setMenu(null), setMoving(null));
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && (e.stopPropagation(), setMenu(null), setMoving(null));
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', esc, true);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', esc, true);
    };
  }, [menu, moving]);

  const folders = data?.folders ?? [];
  const byId = useMemo(() => new Map(folders.map((f) => [f.id, f])), [folders]);
  const top = folders.filter((f) => f.parent === null);
  const kids = (id: number) => folders.filter((f) => f.parent === id);
  const cur = folder !== null ? byId.get(folder) ?? null : null;

  const items = useMemo(() => {
    const all = data?.items ?? [];
    const query = q.trim().toLowerCase();
    let list = all.filter((it) => {
      if (section === 'trash') return !!it.trashed;
      if (it.trashed) return false;
      /* maps staff archived list here and nowhere else */
      if (section === 'archived') return !!it.archived;
      if (it.archived) return false;
      if (section === 'drafts') return it.kind === 'draft';
      if (section === 'published') return it.kind === 'map';
      if (section === 'shared') return it.kind === 'shared';
      /* all maps: the folder you're in, or everything when searching */
      return query ? true : it.folder === folder;
    });
    if (query) list = list.filter((it) => it.name.toLowerCase().includes(query) || (it.owner ?? '').toLowerCase().includes(query));
    const by: Record<Sort, (a: FileItem, b: FileItem) => number> = {
      edited: (a, b) => (section === 'trash' ? (b.trashed ?? 0) - (a.trashed ?? 0) : b.updated - a.updated),
      name: (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }),
      plays: (a, b) => b.plays - a.plays || b.updated - a.updated,
    };
    return list.sort(by[sort]);
  }, [data, section, folder, q, sort]);
  const shownFolders = section === 'all' && !q.trim() ? (folder === null ? top : kids(folder)) : [];
  /* maps a page (folders always show); the page is in the URL on /maps/mine, not in the editor's dialog */
  const listTop = useRef<HTMLDivElement>(null);
  const paged = usePaged(items, 48, { param: props.page ? 'page' : false, reset: `${section}|${folder}|${q.trim()}|${sort}`, anchor: listTop });
  const counts = useMemo(() => {
    const all = data?.items ?? [];
    const kept = all.filter((i) => !i.trashed), live = kept.filter((i) => !i.archived);
    return { archived: kept.length - live.length, all: live.length, drafts: live.filter((i) => i.kind === 'draft').length, published: live.filter((i) => i.kind === 'map').length, shared: live.filter((i) => i.kind === 'shared').length, trash: all.length - kept.length };
  }, [data]);

  const go = (s: Section, f: number | null = null) => {
    setSection(s);
    setFolder(f);
    setPicked(new Set());
    setMenu(null);
  };
  const run = async (path: string, body: unknown, done?: string) => {
    setBusy(true);
    try {
      const r = await api<FilesList>(path, { method: 'POST', body });
      setData(r);
      /* (published maps left out of a trash: the server says why) */
      setErr((r as FilesList & { note?: string }).note ?? done ?? '');
      setPicked(new Set());
      props.onChanged?.();
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(false);
  };
  const move = (keys: string[], to: number | null) => run('/files/move', { keys, folder: to });
  const trash = (keys: string[]) => run('/files/trash', { keys });
  const restore = (keys: string[]) => run('/files/restore', { keys });
  const destroy = async (keys: string[]) => {
    if (!(await confirmUi(keys.length === 1 ? 'Delete this for good? This can’t be undone.' : `Delete ${keys.length} for good? This can’t be undone.`, { ok: 'Delete', danger: true }))) return;
    void run('/files/delete', { keys });
  };
  const deleteKeys = async (keys: string[]) => {
    const its = keys.map((k) => data?.items.find((i) => i.key === k)).filter((i): i is FileItem => !!i && !i.trashed);
    if (!its.length) return;
    const pubs = its.filter((i) => i.kind === 'map'), rest = its.filter((i) => i.kind !== 'map');
    const kinds: DelKind[] = [];
    if (pubs.length) kinds.push('own');
    if (rest.some((i) => i.kind === 'draft')) kinds.push('draft');
    if (rest.some((i) => i.kind === 'shared')) kinds.push('shared');
    const ask = its.length === 1 ? t('site.mapDelete.askOne', { name: its[0].name }) : `${t('site.mapDelete.askMany', { n: its.length })} ${namesLine(its.map((i) => i.name))}.`;
    if (!(await confirmUi(`${ask} ${kinds.map(delWords).join(' ')}`, { ok: t('site.mapDelete.delete'), danger: true }))) return;
    setBusy(true);
    setErr('');
    const done: string[] = [], refused: { id: string; error: string }[] = [];
    try {
      if (pubs.length === 1) {
        await deleteOne(pubs[0].key).then(() => done.push(pubs[0].key), (e: Error) => refused.push({ id: pubs[0].key, error: e.message }));
      } else {
        for (let i = 0; i < pubs.length; i += 50) {
          const r = await deleteMany(pubs.slice(i, i + 50).map((p) => p.key));
          done.push(...r.deleted);
          refused.push(...r.refused);
        }
      }
      if (rest.length) await api('/files/trash', { method: 'POST', body: { keys: rest.map((i) => i.key) } });
    } catch (e) {
      setErr((e as Error).message);
    }
    /* gone from the list at once, then the list as the server has it */
    const out = new Set([...done, ...rest.map((i) => i.key)]);
    setData((d) => d && { ...d, items: d.items.filter((i) => !out.has(i.key)) });
    setPicked(new Set());
    if (refused.length) {
      const name = (id: string) => its.find((i) => i.key === id)?.name ?? id;
      setErr(`${t('site.mapDelete.notDeleted', { names: namesLine(refused.map((r) => name(r.id))) })} ${refused[0].error}`);
    }
    if (out.size) setUndo({ text: out.size === 1 ? t('site.mapDelete.deleted', { name: its.find((i) => out.has(i.key))!.name }) : t('site.mapDelete.deletedMany', { n: out.size }), pubs: done, trashed: rest.map((i) => i.key), n: Date.now() });
    setBusy(false);
    await load();
    props.onChanged?.();
  };
  const undoDelete = async () => {
    const u = undo;
    if (!u) return;
    for (const id of u.pubs) await restoreOne(id);
    if (u.trashed.length) await api('/files/restore', { method: 'POST', body: { keys: u.trashed } });
    await load();
    props.onChanged?.();
  };
  const saveFolder = async () => {
    const n = naming;
    if (!n || !n.name.trim()) return setNaming(null);
    setBusy(true);
    try {
      const r = n.id === null
        ? await api<FilesList>('/files/folders', { method: 'POST', body: { name: n.name, parent: n.parent } })
        : await api<FilesList>(`/files/folders/${n.id}`, { method: 'POST', body: { name: n.name } });
      setData(r);
      setNaming(null);
      setErr('');
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(false);
  };
  const dropFolder = async (f: Folder) => {
    if (!(await confirmUi(`Delete the folder ${f.name}? The maps in it move up one level.`, { ok: 'Delete', danger: true }))) return;
    setBusy(true);
    try {
      const r = await api<FilesList>(`/files/folders/${f.id}`, { method: 'DELETE' });
      setData(r);
      if (folder === f.id || byId.get(folder ?? -1)?.parent === f.id) setFolder(f.parent);
      props.onChanged?.();
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(false);
  };
  const answer = async (doc: string, yes: boolean) => {
    try {
      await api(`/shares/${doc}/${yes ? 'accept' : 'decline'}`, { method: 'POST' });
      await load();
      if (yes) go('shared');
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const copyLink = async (key: string) => {
    const url = `${location.origin}/map/${encodeURIComponent(key)}`;
    const ok = await navigator.clipboard?.writeText(url).then(() => true, () => false);
    setErr(ok ? 'Link copied.' : url);
  };
  const toggle = (key: string) => {
    const n = new Set(picked);
    if (n.has(key)) n.delete(key);
    else n.add(key);
    setPicked(n);
  };

  /* drag and drop (desktop): maps onto a folder, or onto My maps for the top level */
  const dragKeys = useRef<string[]>([]);
  const onDragStart = (e: React.DragEvent, key: string) => {
    dragKeys.current = picked.has(key) ? [...picked] : [key];
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', dragKeys.current.join(','));
  };
  const dropProps = (target: number | 'top') => ({
    onDragOver: (e: React.DragEvent) => {
      if (!dragKeys.current.length) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      if (dropOn !== target) setDropOn(target);
    },
    onDragLeave: () => setDropOn((d) => (d === target ? null : d)),
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      setDropOn(null);
      const keys = dragKeys.current;
      dragKeys.current = [];
      if (keys.length) void move(keys, target === 'top' ? null : target);
    },
  });

  const pickedList = [...picked].filter((k) => items.some((i) => i.key === k));
  const inTrash = section === 'trash';
  const title = section === 'all' ? (cur ? cur.name : 'My maps') : SECTIONS.find((s) => s[0] === section)![1];
  const invites = data?.invites ?? [];

  const meta = (it: FileItem) => {
    const size = it.w && it.h ? `${it.w}×${it.h}` : '';
    if (it.trashed) return [`${daysLeft(it.trashed)} days left`, it.kind === 'map' ? 'Published' : it.kind === 'shared' ? `From ${it.owner}` : 'Draft'];
    if (it.kind === 'shared') return [`From ${it.owner}`, ROLE_LABEL[it.role ?? 'viewer'], `edited ${ago(it.updated)}`];
    /* a draft of a published map reads Published: it's the copy you edit and update the map from */
    return [it.kind === 'map' || it.published ? 'Published' : 'Draft', MODE[it.mode] ?? '', size, it.kind === 'map' && it.plays ? `${it.plays} plays` : '', `edited ${ago(it.updated)}`].filter(Boolean);
  };

  const itemMenu = (it: FileItem) => (
    <div className="mf-menu" role="menu">
      {!it.trashed && <button role="menuitem" onClick={() => { setMenu(null); props.onOpen(it); }}>Open</button>}
      {!it.trashed && props.onView && (it.kind === 'map' || it.published) && <button role="menuitem" onClick={() => { setMenu(null); props.onView!(it.kind === 'map' ? it.key : it.published!); }}>Map page</button>}
      {!it.trashed && <button role="menuitem" onClick={() => { setMenu(null); setMoving([it.key]); }}>Move to…</button>}
      {!it.trashed && it.kind === 'map' && <button role="menuitem" onClick={() => { setMenu(null); void copyLink(it.key); }}>Copy link</button>}
      {!it.trashed && canTrash(it) && <button role="menuitem" className="danger" onClick={() => { setMenu(null); void trash([it.key]); }}>{it.kind === 'shared' ? 'Remove' : 'Move to trash'}</button>}
      {!it.trashed && it.kind === 'map' && <button role="menuitem" className="danger" data-testid="mf-delete" onClick={() => { setMenu(null); void deleteKeys([it.key]); }}>{t('site.mapDelete.deleteMenu')}</button>}
      {it.trashed && <button role="menuitem" onClick={() => { setMenu(null); void restore([it.key]); }}>Restore</button>}
      {it.trashed && <button role="menuitem" className="danger" onClick={() => { setMenu(null); void destroy([it.key]); }}>Delete for good</button>}
    </div>
  );

  const folderRow = (f: Folder, depth: number) => (
    <li key={f.id}>
      <button
        className={`mf-nav-btn${section === 'all' && folder === f.id ? ' on' : ''}${dropOn === f.id ? ' drop' : ''}`}
        style={{ paddingLeft: 10 + depth * 16 }}
        onClick={() => go('all', f.id)}
        {...dropProps(f.id)}
      >
        <EI.IFolder size={15} />
        <span>{f.name}</span>
      </button>
    </li>
  );

  return (
    <div className={`mf${props.page ? ' page' : ''}${selMode || picked.size ? ' selecting' : ''}`} data-testid="map-files">
      <div className="mf-head">
        <h2>My maps</h2>
        <div className="mf-head-actions">
          {section === 'all' && (folder === null || cur?.parent === null) && (
            <button className="btn sm ghost" disabled={busy} onClick={() => setNaming({ id: null, parent: folder, name: '' })}><EI.IFolder size={15} />New folder</button>
          )}
          <button className="btn sm ghost" data-testid="import-many" disabled={batch === 'import'} onClick={() => setBatch('import')}><IconUpload size={15} />Import many</button>
          <button className="btn sm ghost" data-testid="export-all" disabled={batch === 'export' || !data?.items.some((i) => !i.trashed && i.kind !== 'shared')} onClick={() => setBatch('export')}><IconDownload size={15} />Export all</button>
          {props.onNew && <button className="btn sm primary" onClick={props.onNew}><IconPlus size={15} />New map</button>}
        </div>
      </div>

      {batch && (
        <Suspense fallback={<div className="skel mf-skel" />}>
          <MapBatch
            mode={batch}
            data={data}
            onClose={() => setBatch(null)}
            onChanged={() => { void load(); props.onChanged?.(); }}
            onOpenFolder={(id) => { setBatch(null); setQ(''); go('all', id); }}
          />
        </Suspense>
      )}

      {undo && <UndoBar key={undo.n} text={undo.text} onUndo={undo.pubs.length || undo.trashed.length ? undoDelete : undefined} onDone={() => setUndo(null)} />}
      {batch !== 'import' && <div className="mf-body">
        <nav className="mf-nav" aria-label="Sections">
          <ul>
            {SECTIONS.filter(([s]) => s !== 'archived' || counts.archived > 0 || section === 'archived').map(([s, label]) => (
              <li key={s}>
                <button className={`mf-nav-btn${section === s && (s !== 'all' || folder === null) ? ' on' : ''}${s === 'all' && dropOn === 'top' ? ' drop' : ''}`} data-testid={`mf-nav-${s}`} onClick={() => go(s)} {...(s === 'all' ? dropProps('top') : {})}>
                  {s === 'trash' ? <IconTrash size={15} /> : s === 'archived' ? <EI.IFolder size={15} /> : s === 'shared' ? <IconUsers size={15} /> : s === 'published' ? <IconGlobe size={15} /> : s === 'drafts' ? <EI.IPaint size={15} /> : <EI.IFolder size={15} />}
                  <span>{label}</span>
                  <small>{counts[s] || ''}{s === 'shared' && invites.length ? <i className="mf-dot" title={`${invites.length} invites`} /> : null}</small>
                </button>
              </li>
            ))}
          </ul>
          {top.length > 0 && (
            <>
              <div className="mf-nav-label">Folders</div>
              <ul className="mf-tree">{top.map((f) => [folderRow(f, 0), ...kids(f.id).map((k) => folderRow(k, 1))])}</ul>
            </>
          )}
          {data && <p className="muted small mf-quota">{data.drafts.count} of {data.drafts.max} drafts </p>}
        </nav>

        <section className="mf-main">
          <div className="mf-bar">
            <label className="mf-search">
              <IconSearch size={15} />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" aria-label="Search your maps" />
              {q && <button className="tbe-ibtn" aria-label="Clear search" onClick={() => setQ('')}><IconX size={13} /></button>}
            </label>
            <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="Sort">
              <option value="edited">{inTrash ? 'Trashed' : 'Edited'}</option>
              <option value="name">Name</option>
              <option value="plays">Plays</option>
            </select>
            <button type="button" className={`btn sm ghost${selMode ? ' on' : ''}`} aria-pressed={selMode} data-testid="mf-select" onClick={() => { if (selMode) setPicked(new Set()); setSelMode(!selMode); }}><IconCheck size={14} />{selMode ? t('site.mapDelete.done') : t('site.mapDelete.select')}</button>
            <div className="seg mf-views" role="group" aria-label="View">
              <button className={grid ? 'on' : ''} aria-label="Grid view" aria-pressed={grid} onClick={() => setGrid(true)}><IconGrid size={15} /></button>
              <button className={!grid ? 'on' : ''} aria-label="List view" aria-pressed={!grid} onClick={() => setGrid(false)}><IconList size={15} /></button>
            </div>
          </div>

          <div className="mf-crumbs" aria-label="Where you are">
            {section === 'all' ? (
              <>
                <button className={`link${dropOn === 'top' ? ' drop' : ''}`} onClick={() => go('all')} {...dropProps('top')}>My maps</button>
                {cur?.parent != null && byId.get(cur.parent) && (
                  <>
                    <span aria-hidden>›</span>
                    <button className={`link${dropOn === cur.parent ? ' drop' : ''}`} onClick={() => go('all', cur.parent)} {...dropProps(cur.parent)}>{byId.get(cur.parent)!.name}</button>
                  </>
                )}
                {cur && (
                  <>
                    <span aria-hidden>›</span>
                    <b>{cur.name}</b>
                    <button className="mf-more sm" aria-label={`Folder ${cur.name} options`} onClick={() => setMenu(menu === `f${cur.id}` ? null : `f${cur.id}`)}>⋯</button>
                    {menu === `f${cur.id}` && (
                      <div className="mf-menu" role="menu">
                        <button role="menuitem" onClick={() => { setMenu(null); setNaming({ id: cur.id, parent: cur.parent, name: cur.name }); }}>Rename</button>
                        <button role="menuitem" className="danger" onClick={() => { setMenu(null); void dropFolder(cur); }}>Delete folder</button>
                      </div>
                    )}
                  </>
                )}
                {q.trim() && <span className="muted">· searching everything</span>}
              </>
            ) : (
              <b>{title}</b>
            )}
            {inTrash && <span className="muted small">Kept 30 days, then deleted.</span>}
            {section === 'archived' && <span className="muted small" data-testid="mf-archived-note">Staff archived these. Only you and staff can open them.</span>}
          </div>

          {naming && (
            <form className="mf-name" onSubmit={(e) => { e.preventDefault(); void saveFolder(); }}>
              <EI.IFolder size={16} />
              <input autoFocus value={naming.name} maxLength={40} placeholder="Folder name" aria-label="Folder name" onChange={(e) => setNaming({ ...naming, name: e.target.value })} />
              <button className="btn sm primary" disabled={busy || !naming.name.trim()}>{naming.id === null ? 'Create' : 'Rename'}</button>
              <button type="button" className="btn sm ghost" onClick={() => setNaming(null)}>Cancel</button>
            </form>
          )}

          {pickedList.length > 0 && (
            <div className="mf-select" role="toolbar" aria-label="Selected maps">
              <b>{pickedList.length} selected</b>
              {!inTrash && <button className="btn sm ghost" disabled={busy} onClick={() => setMoving(pickedList)}>Move to…</button>}
              {!inTrash && <button className="btn sm ghost" disabled={busy} onClick={() => void trash(pickedList)}><IconTrash size={14} />Trash</button>}
              {!inTrash && <button className="btn sm ghost danger" disabled={busy} data-testid="mf-delete-many" onClick={() => void deleteKeys(pickedList)}><IconTrash size={14} />{t('site.mapDelete.deleteMany', { n: pickedList.length })}</button>}
              {inTrash && <button className="btn sm ghost" disabled={busy} onClick={() => void restore(pickedList)}>Restore</button>}
              {inTrash && <button className="btn sm ghost danger" disabled={busy} onClick={() => void destroy(pickedList)}>Delete for good</button>}
              <button className="link" onClick={() => setPicked(new Set())}>Clear</button>
            </div>
          )}

          {moving && (
            <div className="mf-move" role="dialog" aria-label="Move to">
              <b>Move {moving.length === 1 ? 'it' : `${moving.length} maps`} to</b>
              <button className="mf-nav-btn" onClick={() => { const k = moving; setMoving(null); void move(k, null); }}><EI.IFolder size={15} /><span>My maps (top level)</span></button>
              {top.map((f) => (
                <div key={f.id}>
                  <button className="mf-nav-btn" onClick={() => { const k = moving; setMoving(null); void move(k, f.id); }}><EI.IFolder size={15} /><span>{f.name}</span></button>
                  {kids(f.id).map((c) => (
                    <button key={c.id} className="mf-nav-btn" style={{ paddingLeft: 26 }} onClick={() => { const k = moving; setMoving(null); void move(k, c.id); }}><EI.IFolder size={15} /><span>{c.name}</span></button>
                  ))}
                </div>
              ))}
              {!top.length && <p className="muted small">No folders yet. Make one with New folder.</p>}
              <button className="btn sm ghost" onClick={() => setMoving(null)}>Cancel</button>
            </div>
          )}

          {err && <p className={/copied|^https?:/.test(err) ? 'muted small' : 'form-err'}>{err}</p>}

          {(section === 'shared' || (section === 'all' && folder === null && !q)) && invites.length > 0 && (
            <ul className="mf-invites">
              {invites.map((v) => (
                <li key={v.doc}>
                  <IconUsers size={16} />
                  <span><b>{v.owner}</b> invited you to <b>{v.name}</b> · {ROLE_LABEL[v.role].toLowerCase()}</span>
                  <button className="btn sm primary" onClick={() => void answer(v.doc, true)}>Accept</button>
                  <button className="btn sm ghost" onClick={() => void answer(v.doc, false)}>Decline</button>
                </li>
              ))}
            </ul>
          )}

          {!data ? (
            <div className={grid ? 'mf-grid' : 'mf-list'}>{[0, 1, 2, 3].map((i) => <div key={i} className="skel mf-skel" />)}</div>
          ) : shownFolders.length === 0 && items.length === 0 ? (
            <div className="mf-empty">
              {inTrash ? <IconTrash size={26} /> : section === 'shared' ? <IconUsers size={26} /> : <EI.IFolder size={26} />}
              <b>{q.trim() ? 'Nothing matches' : inTrash ? 'Trash is empty' : section === 'shared' ? 'Nothing shared with you yet' : section === 'published' ? 'Nothing published yet' : cur ? 'This folder is empty' : 'No maps yet'}</b>
              <p className="muted small">
                {q.trim() ? 'Try another name.' : inTrash ? 'Maps you trash stay here 30 days.' : section === 'shared' ? 'Maps people invite you to show up here.' : cur ? 'Drag maps here, or use Move.' : 'Anything you make in the editor saves here.'}
              </p>
            </div>
          ) : (
            <>
            <div className={grid ? 'mf-grid' : 'mf-list'} role="list" ref={listTop}>
              {paged.info.page === 1 && shownFolders.map((f) => (
                <div key={`f${f.id}`} role="listitem" className={`mf-card folder${dropOn === f.id ? ' drop' : ''}`} {...dropProps(f.id)}>
                  <button className="mf-open" onClick={() => go('all', f.id)} aria-label={`Open folder ${f.name}`}>
                    <span className="mf-thumb folder"><EI.IFolder size={grid ? 34 : 20} /></span>
                    <span className="mf-text">
                      <b>{f.name}</b>
                      <small className="muted">{(() => {
                        const n = data.items.filter((i) => !i.trashed && i.folder === f.id).length + kids(f.id).length;
                        return n ? `${n} ${n === 1 ? 'item' : 'items'}` : 'Empty';
                      })()}</small>
                    </span>
                  </button>
                  <button className="mf-more" aria-label={`Folder ${f.name} options`} onClick={() => setMenu(menu === `f${f.id}` ? null : `f${f.id}`)}>⋯</button>
                  {menu === `f${f.id}` && (
                    <div className="mf-menu" role="menu">
                      <button role="menuitem" onClick={() => { setMenu(null); setNaming({ id: f.id, parent: f.parent, name: f.name }); }}>Rename</button>
                      <button role="menuitem" className="danger" onClick={() => { setMenu(null); void dropFolder(f); }}>Delete folder</button>
                    </div>
                  )}
                </div>
              ))}
              {paged.shown.map((it) => (
                <div
                  key={it.key}
                  role="listitem"
                  className={`mf-card${picked.has(it.key) ? ' picked' : ''}${it.key === props.current ? ' current' : ''}`}
                  draggable={!it.trashed}
                  onDragStart={(e) => onDragStart(e, it.key)}
                  onDragEnd={() => { dragKeys.current = []; setDropOn(null); }}
                  data-key={it.key}
                >
                  <label className="mf-check" title="Select">
                    <input type="checkbox" checked={picked.has(it.key)} onChange={() => toggle(it.key)} aria-label={`Select ${it.name}`} />
                    <i><IconCheck size={12} /></i>
                  </label>
                  <button className="mf-open" disabled={!!it.trashed} onClick={() => props.onOpen(it)} onDoubleClick={() => props.onOpen(it)} title={it.trashed ? 'Restore it to open it' : `Open ${it.name}`}>
                    <Thumb rows={it.thumb} />
                    <span className="mf-text">
                      <b>{it.name}</b>
                      <small className="muted">{meta(it).join(' · ')}</small>
                      <span className="mf-tags">
                        {it.kind === 'map' && <VisPill v={it.visibility} />}
                        {it.kind === 'draft' && it.published && <span className="pill gray">Working copy</span>}
                        {(it.people ?? 0) > 0 && <span className="pill gray"><IconUsers size={11} />{it.people}</span>}
                        {it.key === props.current && <span className="pill">Open</span>}
                        {section !== 'all' && it.folder !== null && byId.get(it.folder) && <span className="pill gray"><EI.IFolder size={11} />{byId.get(it.folder)!.name}</span>}
                      </span>
                    </span>
                  </button>
                  {!it.trashed && canTrash(it) && (
                    <button className="mf-trash" aria-label={it.kind === 'shared' ? `Remove ${it.name}` : `Move ${it.name} to the trash`} title={it.kind === 'shared' ? 'Remove from my maps' : 'Move to trash (30 days to restore)'} onClick={() => void trash([it.key])}>
                      <IconTrash size={15} />
                    </button>
                  )}
                  <button className="mf-more" aria-label={`${it.name} options`} onClick={() => setMenu(menu === it.key ? null : it.key)}>⋯</button>
                  {menu === it.key && itemMenu(it)}
                </div>
              ))}
            </div>
            <Pager info={paged.info} onPage={paged.setPage} label="Map pages" className="tight" testId="mf-pager" />
            </>
          )}
        </section>
      </div>}
    </div>
  );
}

/* The bell's answer buttons for a share invite (Bell.tsx); accepting opens the map in the editor. */
export function ShareNoteActions({ share, go }: { share: { doc: string; pending: boolean; active?: boolean }; go: (to: string) => void }) {
  const [state, setState] = useState<'open' | 'busy' | 'declined' | 'error'>(share.pending ? 'open' : 'declined');
  if (!share.pending && share.active) return <button className="btn sm" onClick={(e) => { e.stopPropagation(); go(`/editor?draft=${share.doc}`); }}>Open</button>;
  if (!share.pending && state === 'declined') return <span className="muted small">No longer open</span>;
  if (state === 'declined') return <span className="muted small">Declined</span>;
  const answer = async (yes: boolean) => {
    setState('busy');
    try {
      await api(`/shares/${share.doc}/${yes ? 'accept' : 'decline'}`, { method: 'POST' });
      if (yes) go(`/editor?draft=${share.doc}`);
      else setState('declined');
    } catch {
      setState('error');
    }
  };
  return (
    <>
      <button className="btn sm primary" disabled={state === 'busy'} onClick={(e) => { e.stopPropagation(); void answer(true); }}>Accept</button>
      <button className="btn sm ghost" disabled={state === 'busy'} onClick={(e) => { e.stopPropagation(); void answer(false); }}>Decline</button>
      {state === 'error' && <span className="form-err small">That invite is gone.</span>}
    </>
  );
}
