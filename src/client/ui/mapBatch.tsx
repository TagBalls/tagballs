import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api';
import { BATCH_LIMITS, cleanImportName, duplicateOf, exportEntries, scanBatch, type BatchFile, type BatchMap, type BatchSkip } from '../../shared/mapBatch';
import { zipList, zipRead, zipStore } from '../../shared/zip';
import { thumbRows, type FilesList } from '../../shared/mapFiles';
import { MODE_LABEL } from '../../shared/mapModes';
import type { MapDef } from '../../shared/map';
import { Thumb } from './mapFiles';
import { IconDownload, IconUpload, IconX } from './icons';
import * as EI from '../editor/icons';
import './mapBatch.css';

const MB = 1024 * 1024;
/* a save at most this often (POST /api/drafts allows 90 a minute, shared with the editor's autosave) */
const PACE_MS = 700;
/* after "Saving too often": wait, then the same map again */
const WAIT_MS = 15_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const n = (x: number) => x.toLocaleString('en-US');
const plural = (k: number, one: string, many = `${one}s`) => `${n(k)} ${k === 1 ? one : many}`;

/* ---------- reading what was picked ---------- */

type Picked = { files: BatchFile[]; note: string };

async function fromZip(file: File): Promise<Picked> {
  if (file.size > BATCH_LIMITS.archiveBytes) throw new Error(`Zips can be ${BATCH_LIMITS.archiveBytes / MB} MB at most.`);
  const buf = new Uint8Array(await file.arrayBuffer());
  const { items, more } = zipList(buf, BATCH_LIMITS.entries);
  const files = items.filter((it) => !it.dir).map((it): BatchFile => ({
    path: it.name,
    size: it.size,
    read: () => (it.symlink ? Promise.reject(new Error('Symbolic links aren’t read')) : zipRead(buf, it, BATCH_LIMITS.fileBytes).catch((e: Error) => {
      throw new Error(e.message === 'too big' ? `Over ${BATCH_LIMITS.fileBytes / MB} MB` : e.message === 'damaged' ? 'Damaged in the zip' : `Not read: ${e.message}`);
    })),
  }));
  return { files, note: more ? `Only the first ${n(BATCH_LIMITS.entries)} files were read.` : '' };
}

const fileOf = (f: File, path: string): BatchFile => ({ path, size: f.size, read: async () => new Uint8Array(await f.arrayBuffer()) });

function fromList(list: File[]): Picked {
  const files = list.slice(0, BATCH_LIMITS.entries).map((f) => fileOf(f, (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name));
  return { files, note: list.length > BATCH_LIMITS.entries ? `Only the first ${n(BATCH_LIMITS.entries)} files were read.` : '' };
}

/* a dropped folder: walked through the browser's file entries (never more than the entry cap) */
async function fromDrop(entries: FileSystemEntry[]): Promise<Picked> {
  const files: BatchFile[] = [];
  let seen = 0, more = false;
  const walk = async (e: FileSystemEntry): Promise<void> => {
    if (seen >= BATCH_LIMITS.entries) { more = true; return; }
    seen++;
    if (e.isFile) {
      const f = await new Promise<File>((ok, no) => (e as FileSystemFileEntry).file(ok, no));
      files.push(fileOf(f, e.fullPath.replace(/^\/+/, '')));
    } else if (e.isDirectory) {
      const r = (e as FileSystemDirectoryEntry).createReader();
      for (;;) {
        const batch = await new Promise<FileSystemEntry[]>((ok, no) => r.readEntries(ok, no));
        if (!batch.length) break;
        for (const c of batch) await walk(c);
        if (seen >= BATCH_LIMITS.entries) { more = true; break; }
      }
    }
  };
  for (const e of entries) await walk(e);
  return { files, note: more ? `Only the first ${n(BATCH_LIMITS.entries)} files were read.` : '' };
}

/* ---------- the panel ---------- */

interface Row { m: BatchMap; on: boolean; name: string; dupe?: string }
type Result = { ok: true; key: string } | { ok: false; why: string };
type Phase = 'pick' | 'reading' | 'review' | 'saving' | 'done';

export default function MapBatch(props: { mode: 'import' | 'export'; data: FilesList | null; onClose(): void; onChanged(): void; onOpenFolder(id: number): void }) {
  return props.mode === 'export' ? <ExportAll {...props} /> : <ImportMany {...props} />;
}

function ImportMany(props: { data: FilesList | null; onClose(): void; onChanged(): void; onOpenFolder(id: number): void }) {
  const [phase, setPhase] = useState<Phase>('pick');
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const [prog, setProg] = useState<[number, number]>([0, 0]);
  const [rows, setRows] = useState<Row[]>([]);
  const [skipped, setSkipped] = useState<BatchSkip[]>([]);
  const [room, setRoom] = useState(0);
  const [over, setOver] = useState(false);
  const [results, setResults] = useState<Map<number, Result>>(new Map());
  const [waiting, setWaiting] = useState(false);
  const [folders, setFolders] = useState<Map<string, number>>(new Map());
  const [drop, setDrop] = useState(false);
  const stop = useRef(false);

  const read = async (get: () => Promise<Picked>) => {
    setErr('');
    setPhase('reading');
    setProg([0, 0]);
    try {
      const picked = await get();
      setNote(picked.note);
      stop.current = false;
      const r = await scanBatch(picked.files, { onProgress: (d, t) => setProg([d, t]), stop: () => stop.current });
      if (stop.current) return setPhase('pick');
      /* the account as it is now: its drafts room, and its maps' content for duplicates */
      const [files, hashes] = await Promise.all([api<FilesList>('/files', { fresh: true }), api<{ hashes: Record<string, string> }>('/files/hashes', { fresh: true }).catch(() => ({ hashes: {} as Record<string, string> }))]);
      const names = new Map(files.items.map((i) => [i.key, i.name]));
      const have = new Map(Object.entries(hashes.hashes).map(([k, h]) => [h, names.get(k) ?? 'a map']));
      const dupes = duplicateOf(r.maps, have);
      setRows(r.maps.map((m) => ({ m, name: m.name, dupe: dupes.get(m.n), on: !m.blocked && !dupes.has(m.n) })));
      setSkipped(r.skipped);
      setRoom(Math.max(0, files.drafts.max - files.drafts.count));
      setFolders(new Map(files.folders.filter((f) => f.parent === null).map((f) => [f.name.toLowerCase(), f.id])));
      setOver(false);
      setPhase('review');
    } catch (e) {
      setErr((e as Error).message);
      setPhase('pick');
    }
  };

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDrop(false);
    const items = [...e.dataTransfer.items].filter((i) => i.kind === 'file');
    const entries = items.map((i) => i.webkitGetAsEntry?.()).filter((x): x is FileSystemEntry => !!x);
    const one = e.dataTransfer.files.length === 1 ? e.dataTransfer.files[0] : null;
    if (one && /\.zip$/i.test(one.name) && entries[0]?.isFile) return void read(() => fromZip(one));
    if (entries.length) return void read(() => fromDrop(entries));
    if (e.dataTransfer.files.length) void read(async () => fromList([...e.dataTransfer.files]));
  };

  const ticked = rows.filter((r) => r.on && !r.m.blocked);
  const tooMany = ticked.length > room;

  const save = async () => {
    const list = ticked;
    if (!list.length || tooMany) return;
    stop.current = false;
    setPhase('saving');
    const res = new Map<number, Result>();
    const ids = new Map(folders);
    const put = (k: number, r: Result) => { res.set(k, r); setResults(new Map(res)); };
    let last = 0;
    const folderFor = async (name: string): Promise<number | null> => {
      const k = name.toLowerCase();
      if (ids.has(k)) return ids.get(k)!;
      try {
        const r = await api<{ folder: { id: number } }>('/files/folders', { method: 'POST', body: { name } });
        ids.set(k, r.folder.id);
      } catch {
        /* made meanwhile (another tab), or no room for folders: look again, else the top level */
        const f = await api<FilesList>('/files', { fresh: true }).catch(() => null);
        const got = f?.folders.find((x) => x.parent === null && x.name.toLowerCase() === k);
        ids.set(k, got ? got.id : -1);
      }
      setFolders(new Map(ids));
      return ids.get(k)! >= 0 ? ids.get(k)! : null;
    };
    let full = false;
    for (const row of list) {
      if (stop.current || full) { put(row.m.n, { ok: false, why: full ? 'No room for more drafts' : 'Stopped' }); continue; }
      const folder = row.m.folder ? await folderFor(row.m.folder) : null;
      const map: MapDef = { ...row.m.def!, id: 'new', name: cleanImportName(row.name) || row.m.name };
      let done: Result | null = null;
      for (let tries = 0; !done; tries++) {
        await sleep(Math.max(0, last + PACE_MS - Date.now()));
        last = Date.now();
        try {
          const r = await api<{ draft: { id: string } }>('/drafts', { method: 'POST', body: { map, ...(folder !== null ? { folder } : {}) } });
          done = { ok: true, key: r.draft.id };
        } catch (e) {
          const status = (e as { status?: number }).status;
          if (status === 429 && tries < 8 && !stop.current) {
            setWaiting(true);
            await sleep(WAIT_MS);
            setWaiting(false);
          } else if (status === undefined && tries < 2 && !stop.current) {
            await sleep(2000);
          } else {
            if (status === 409) full = true;
            done = { ok: false, why: (e as Error).message.replace(/\.$/, '') };
          }
        }
      }
      put(row.m.n, done);
    }
    setWaiting(false);
    setPhase('done');
    props.onChanged();
  };

  if (phase === 'pick' || phase === 'reading') {
    return (
      <div className="mbt" data-testid="batch-import">
        <div className="mb-top">
          <h3>Import many</h3>
          <button className="mb-x" aria-label="Close" onClick={props.onClose}><IconX size={15} /></button>
        </div>
        {phase === 'reading' ? (
          <div className="mb-drop busy" aria-live="polite">
            <b>Reading{prog[1] ? ` ${n(prog[0])} of ${n(prog[1])}` : ''}</b>
            <Bar v={prog[1] ? prog[0] / prog[1] : 0} />
            <button className="btn sm ghost" onClick={() => { stop.current = true; }}>Stop</button>
          </div>
        ) : (
          <div
            className={`mb-drop${drop ? ' on' : ''}`}
            onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; setDrop(true); }}
            onDragLeave={() => setDrop(false)}
            onDrop={onDrop}
          >
            <IconUpload size={26} />
            <b>Drop a folder or a .zip</b>
            <div className="mb-pick">
              <label className="btn sm primary">
                <EI.IFolder size={15} />Choose folder
                <input type="file" hidden multiple {...({ webkitdirectory: '' } as object)} onChange={(e) => { const l = [...(e.target.files ?? [])]; e.target.value = ''; if (l.length) void read(async () => fromList(l)); }} />
              </label>
              <label className="btn sm">
                <IconUpload size={15} />Choose .zip
                <input type="file" hidden accept=".zip,application/zip" data-testid="batch-zip" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void read(() => fromZip(f)); }} />
              </label>
            </div>
          </div>
        )}
        {err && <p className="form-err" role="alert">{err}</p>}
        <div className="mb-help" data-testid="batch-help">
          <b>What it reads</b>
          <ul>
            <li>Classic maps: <code>name.png</code> and <code>name.json</code> side by side, in any folder.</li>
            <li>TagBalls maps: <code>name.json</code>, as Export all saves them.</li>
            <li>A map’s folder becomes a folder in My maps. Maps at the top of a zip stay at the top.</li>
            <li>Names come from the JSON, else the file name.</li>
            <li>Other files are listed as skipped.</li>
          </ul>
          <p className="muted small">Read on this device, nothing uploaded until you import. Up to {BATCH_LIMITS.archiveBytes / MB} MB a zip, {n(BATCH_LIMITS.entries)} files, {BATCH_LIMITS.fileBytes / MB} MB a file, 1000 tiles a side. Imports are private drafts.</p>
        </div>
      </div>
    );
  }

  if (phase === 'review') {
    const blocked = rows.filter((r) => r.m.blocked).length;
    const dupes = rows.filter((r) => r.dupe).length;
    const all = rows.filter((r) => !r.m.blocked);
    const setRow = (k: number, p: Partial<Row>) => setRows((rs) => rs.map((r) => (r.m.n === k ? { ...r, ...p } : r)));
    return (
      <div className="mbt" data-testid="batch-review">
        <div className="mb-top">
          <h3>Review</h3>
          <button className="mb-x" aria-label="Close" onClick={props.onClose}><IconX size={15} /></button>
        </div>
        <p className="mb-totals" data-testid="batch-totals">
          <b>{plural(rows.length, 'map')} found</b>
          <span>{n(ticked.length)} ticked</span>
          {dupes > 0 && <span>{plural(dupes, 'duplicate')}</span>}
          {blocked > 0 && <span>{n(blocked)} can’t import</span>}
          {skipped.length > 0 && <span>{plural(skipped.length, 'file')} skipped</span>}
          <span>Room for {plural(room, 'draft')}</span>
        </p>
        {note && <p className="muted small">{note}</p>}
        {tooMany && (
          <div className="mb-warn" role="status">
            <span>Only {n(room)} fit in your drafts.</span>
            {room > 0 && <button className="btn sm" onClick={() => { let k = 0; setRows((rs) => rs.map((r) => (r.on && !r.m.blocked ? { ...r, on: k++ < room } : r))); setOver(true); }}>Keep the first {n(room)}</button>}
          </div>
        )}
        {over && !tooMany && <p className="muted small">Kept the first {n(room)}.</p>}
        {rows.length > 0 ? (
          <div className="mb-table-wrap">
            <table className="mb-table">
              <thead>
                <tr>
                  <th className="c-tick"><input type="checkbox" aria-label="Tick all" checked={all.length > 0 && all.every((r) => r.on)} onChange={(e) => { const v = e.target.checked; setRows((rs) => rs.map((r) => (r.m.blocked ? r : { ...r, on: v }))); }} /></th>
                  <th className="c-pre"><span className="sr">Preview</span></th>
                  <th>Name</th>
                  <th>Size</th>
                  <th>Mode</th>
                  <th>Folder</th>
                  <th>Notes</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => <ReviewRow key={r.m.n} r={r} onTick={(on) => setRow(r.m.n, { on })} onName={(name) => setRow(r.m.n, { name })} />)}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="mb-none">No maps found.</p>
        )}
        {skipped.length > 0 && (
          <details className="mb-skipped">
            <summary>{plural(skipped.length, 'file')} skipped</summary>
            <ul>{skipped.slice(0, 500).map((s, i) => <li key={i}><code>{s.path}</code> <span className="muted">{s.reason}</span></li>)}</ul>
            {skipped.length > 500 && <p className="muted small">And {n(skipped.length - 500)} more.</p>}
          </details>
        )}
        <div className="mb-actions">
          <button className="btn primary" data-testid="batch-go" disabled={!ticked.length || tooMany} onClick={() => void save()}>Import {plural(ticked.length, 'map')}</button>
          <button className="btn ghost" onClick={() => { setRows([]); setPhase('pick'); }}>Back</button>
        </div>
      </div>
    );
  }

  const list = rows.filter((r) => results.has(r.m.n) || (r.on && !r.m.blocked));
  const ok = list.filter((r) => results.get(r.m.n)?.ok);
  const bad = list.filter((r) => { const x = results.get(r.m.n); return x && !x.ok; });
  const left = rows.length - list.length + skipped.length;
  const done = results.size;
  if (phase === 'saving') {
    const cur = list[done];
    return (
      <div className="mbt" data-testid="batch-saving">
        <div className="mb-top"><h3>Importing</h3></div>
        <div className="mb-drop busy" aria-live="polite">
          <b>Saving {n(Math.min(done + 1, list.length))} of {n(list.length)}</b>
          <Bar v={list.length ? done / list.length : 0} />
          <span className="muted small">{waiting ? 'Waiting for the server' : cur ? cur.name : ''}</span>
          <button className="btn sm ghost" onClick={() => { stop.current = true; }}>Stop</button>
        </div>
      </div>
    );
  }

  /* the report */
  const used = [...new Set(ok.map((r) => r.m.folder).filter((f): f is string => !!f))].map((f) => [f, folders.get(f.toLowerCase())] as const).filter(([, id]) => id !== undefined && id >= 0) as [string, number][];
  return (
    <div className="mbt" data-testid="batch-report">
      <div className="mb-top">
        <h3>Import done</h3>
        <button className="mb-x" aria-label="Close" onClick={props.onClose}><IconX size={15} /></button>
      </div>
      <p className="mb-totals" data-testid="batch-result">
        <b className="ok">{n(ok.length)} imported</b>
        <span>{n(left)} skipped</span>
        <span className={bad.length ? 'bad' : ''}>{n(bad.length)} failed</span>
      </p>
      {ok.length > 0 && <p className="muted small">Saved as private drafts. Publish each from the editor when it’s ready.</p>}
      {used.length > 0 && (
        <div className="mb-links">
          {used.map(([f, id]) => <button key={id} className="btn sm" onClick={() => props.onOpenFolder(id)}><EI.IFolder size={15} />Open {f}</button>)}
        </div>
      )}
      {bad.length > 0 && (
        <ul className="mb-failed">
          {bad.map((r) => <li key={r.m.n}><b>{r.name}</b> <span className="muted">{(results.get(r.m.n) as { why: string }).why}</span></li>)}
        </ul>
      )}
      <div className="mb-actions">
        <button className="btn primary" onClick={props.onClose}>Done</button>
        <button className="btn ghost" onClick={() => { setRows([]); setResults(new Map()); setSkipped([]); setPhase('pick'); }}>Import more</button>
      </div>
    </div>
  );
}

function ReviewRow({ r, onTick, onName }: { r: Row; onTick(on: boolean): void; onName(name: string): void }) {
  const thumb = useMemo(() => (r.m.def ? thumbRows(r.m.def.tiles, 40, 24) : []), [r.m.def]);
  const notes: [string, string][] = [];
  if (r.m.blocked) notes.push(['bad', r.m.blocked]);
  if (r.dupe) notes.push(['dupe', r.dupe]);
  if (r.m.problems.length) notes.push(['warn', `Won’t publish yet: ${r.m.problems[0].replace(/\.$/, '')}${r.m.problems.length > 1 ? ` (+${r.m.problems.length - 1})` : ''}`]);
  for (const w of r.m.warnings) notes.push(['muted', w]);
  return (
    <tr className={`${r.on && !r.m.blocked ? 'on' : ''}${r.m.blocked ? ' blocked' : ''}`}>
      <td className="c-tick"><input type="checkbox" aria-label={`Import ${r.name}`} checked={r.on && !r.m.blocked} disabled={!!r.m.blocked} onChange={(e) => onTick(e.target.checked)} /></td>
      <td className="c-pre">{r.m.def ? <Thumb rows={thumb} /> : <span className="mf-thumb" />}</td>
      <td className="c-name">
        <input value={r.name} maxLength={40} aria-label="Map name" disabled={!!r.m.blocked} onChange={(e) => onName(e.target.value)} onBlur={() => onName(cleanImportName(r.name) || r.m.name)} />
        <small className="muted" title={r.m.files.join('\n')}>{r.m.files[0]}{r.m.files.length > 1 ? ' + .json' : ''}</small>
      </td>
      <td className="c-size">{r.m.w}×{r.m.h}</td>
      <td className="c-mode">{r.m.def ? MODE_LABEL[r.m.def.mode] ?? r.m.def.mode : ''}</td>
      <td className="c-folder">{r.m.folder ? <span className="mb-folder"><EI.IFolder size={13} />{r.m.folder}</span> : <span className="muted">Top</span>}</td>
      <td className="c-notes">{notes.length ? notes.map(([k, t], i) => <span key={i} className={`mb-note ${k}`} title={k === 'warn' ? r.m.problems.join('\n') : undefined}>{t}</span>) : <span className="mb-note ok">Ready</span>}</td>
    </tr>
  );
}

function Bar({ v }: { v: number }) {
  return <span className="mbt-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(v * 100)}><i style={{ width: `${Math.round(Math.max(0, Math.min(1, v)) * 100)}%` }} /></span>;
}

/* ---------- Export all ---------- */

function ExportAll(props: { data: FilesList | null; onClose(): void }) {
  const [state, setState] = useState<{ done: number; total: number; fails: string[]; file?: string; err?: string }>({ done: 0, total: 0, fails: [] });
  const started = useRef(false);
  useEffect(() => {
    /* once (a ref, so a development double mount doesn't export twice) */
    if (started.current) return;
    started.current = true;
    void (async () => {
      try {
        const files = await api<FilesList>('/files', { fresh: true });
        const byId = new Map(files.folders.map((f) => [f.id, f.name]));
        const working = new Set(files.items.filter((i) => i.kind === 'draft' && i.published).map((i) => i.published!));
        const items = files.items.filter((i) => !i.trashed && (i.kind === 'draft' || (i.kind === 'map' && !working.has(i.key))));
        setState({ done: 0, total: items.length, fails: [] });
        if (!items.length) return setState({ done: 0, total: 0, fails: [], err: 'No maps to export yet.' });
        const out: { def: MapDef; folder: string | null }[] = new Array(items.length);
        const fails: string[] = [];
        let next = 0, done = 0;
        const worker = async () => {
          while (next < items.length) {
            const i = next++, it = items[i];
            try {
              const def = it.kind === 'draft'
                ? (await api<{ draft: { map: MapDef } }>(`/drafts/${it.key}`, { fresh: true })).draft.map
                : (await api<{ map: MapDef }>(`/maps/${encodeURIComponent(it.key)}`, { fresh: true })).map;
              out[i] = { def, folder: it.folder !== null ? byId.get(it.folder) ?? null : null };
            } catch (e) {
              fails.push(`${it.name}: ${(e as Error).message.replace(/\.$/, '')}`);
            }
            setState({ done: ++done, total: items.length, fails: [...fails] });
          }
        };
        await Promise.all([worker(), worker(), worker()]);
        const zip = zipStore(exportEntries(out.filter(Boolean)));
        const name = 'tagballs-maps.zip';
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([zip as BlobPart], { type: 'application/zip' }));
        a.download = name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
        setState({ done, total: items.length, fails, file: name });
      } catch (e) {
        setState((s) => ({ ...s, err: (e as Error).message }));
      }
    })();
  }, []);
  const { done, total, fails, file, err } = state;
  return (
    <div className="mb mb-strip" data-testid="batch-export" aria-live="polite">
      <IconDownload size={16} />
      {err ? <span className="form-err">{err}</span> : file ? <span><b>Saved {file}</b> <span className="muted">{plural(done - fails.length, 'map')}</span></span> : <span>Exporting {total ? `${n(done)} of ${n(total)}` : ''}</span>}
      {!file && !err && <Bar v={total ? done / total : 0} />}
      {fails.length > 0 && <span className="form-err small" title={fails.join('\n')}>{plural(fails.length, 'map')} not exported</span>}
      <button className="mb-x" aria-label="Close" onClick={props.onClose}><IconX size={15} /></button>
    </div>
  );
}
