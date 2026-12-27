import { useEffect, useMemo, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { MapDef } from '../../shared/map';
import { classicgameCompat } from '../../shared/classicgameCompat';
import { hasArt } from '../../shared/mapArt';
import { IconDownload } from '../ui/icons';
import { ClassicGameBadge } from '../ui/ClassicGameBadge';
import { download, pictureFile, tagballsFile, tagballsZip, classicgameFiles, classicgameZip, type ExportFile } from './exportMap';
import { IClose } from './icons';
import './exportMenu.css';

const FORTUNATE_MAPS = 'https://fortunatemaps.herokuapp.com/editor';
const LAST_KEY = 'tb.editor.export';

type Fmt = 'tagballs' | 'classicgame';
type Kind = 'zip' | 'json' | 'png';
const FMTS: { id: Fmt; name: string; note: string }[] = [
  { id: 'tagballs', name: 'TagBalls', note: 'Everything in the map. Opens here again.' },
  { id: 'classicgame', name: 'ClassicGame classic', note: 'Tiles and settings for ClassicGame and its map sites.' },
];
const FILES: Record<Fmt, { id: Kind; name: string; note: string }[]> = {
  tagballs: [
    { id: 'zip', name: 'Both as .zip', note: 'The map and its picture' },
    { id: 'json', name: '.json', note: 'The map, to import here again' },
    { id: 'png', name: '.png', note: 'A picture of the whole map' },
  ],
  classicgame: [
    { id: 'zip', name: 'Both as .zip', note: 'Ready for ClassicGame' },
    { id: 'json', name: '.json', note: 'ClassicGame’s map settings' },
    { id: 'png', name: '.png', note: 'ClassicGame’s tile picture' },
  ],
};
const readLast = (): { fmt: Fmt; kind: Kind } => {
  try {
    const v = JSON.parse(localStorage.getItem(LAST_KEY) ?? '{}');
    return { fmt: v.fmt === 'classicgame' ? 'classicgame' : 'tagballs', kind: v.kind === 'json' || v.kind === 'png' ? v.kind : 'zip' };
  } catch { return { fmt: 'tagballs', kind: 'zip' }; }
};

/* File > Export: a row in the File menu that opens the Export dialog. The dialog has a root of its own, so it outlives
   the menu closing behind it. */
let root: Root | null = null;
let host: HTMLDivElement | null = null;
function closeExport() {
  root?.unmount();
  host?.remove();
  root = null;
  host = null;
}
function openExport(def: MapDef) {
  closeExport();
  host = document.createElement('div');
  host.className = 'tbx-host';
  document.body.appendChild(host);
  root = createRoot(host);
  root.render(<ExportDialog def={def} onClose={closeExport} />);
}
export function ExportMenu({ def }: { def: MapDef; item?: boolean }) {
  return (
    <button role="menuitem" className="tbe-menu-item" data-close data-testid="export-open" data-tip="Export: download this map as a TagBalls file or picture, or as ClassicGame classic files" onClick={() => openExport(def)}>
      <IconDownload size={15} /><span>Export…</span>
    </button>
  );
}

function ExportDialog({ def, onClose }: { def: MapDef; onClose(): void }) {
  /* a classic compatible map (MapDef.classic) opens on the classic files */
  const [pick, setPick] = useState(() => { const l = readLast(); return def.classic && l.fmt !== 'classicgame' ? { fmt: 'classicgame' as Fmt, kind: 'zip' as Kind } : l; });
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [fmNote, setFmNote] = useState(false);
  const compat = useMemo(() => classicgameCompat(def), [def]);
  const tpOff = !compat.ok;
  const fmt: Fmt = pick.fmt === 'classicgame' && tpOff ? 'tagballs' : pick.fmt;
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', esc, true);
    return () => window.removeEventListener('keydown', esc, true);
  }, [onClose]);
  const choose = (p: { fmt: Fmt; kind: Kind }) => {
    setPick(p);
    try { localStorage.setItem(LAST_KEY, JSON.stringify(p)); } catch { /* private mode: not remembered */ }
  };
  const run = async (what: string, make: () => ExportFile | Promise<ExportFile>) => {
    setBusy(what);
    setErr('');
    try {
      download(await make());
    } catch (e) {
      setErr((e as Error).message || 'Export failed.');
    }
    setBusy('');
  };
  const go = () => {
    const what = `${fmt}-${pick.kind}`;
    const make: Record<string, () => ExportFile | Promise<ExportFile>> = {
      'tagballs-png': () => pictureFile(def),
      'tagballs-json': () => tagballsFile(def),
      'tagballs-zip': () => tagballsZip(def),
      'classicgame-png': async () => (await classicgameFiles(def)).png,
      'classicgame-json': async () => (await classicgameFiles(def)).json,
      'classicgame-zip': () => classicgameZip(def),
    };
    void run(what, make[what]);
  };
  const toAnalytics = async () => {
    setBusy('analytics');
    setErr('');
    try {
      const tp = await classicgameFiles(def);
      let bin = '';
      for (let i = 0; i < tp.png.data.length; i += 0x8000) bin += String.fromCharCode(...tp.png.data.subarray(i, i + 0x8000));
      const form = document.createElement('form');
      form.method = 'POST';
      form.action = 'https://classicgame.eu/';
      form.target = '_blank';
      for (const [name, value] of [['logic', new TextDecoder().decode(tp.json.data)], ['layout', btoa(bin)]]) {
        const input = document.createElement('input');
        input.type = 'hidden';
        input.name = name;
        input.value = value;
        form.appendChild(input);
      }
      document.body.appendChild(form);
      form.submit();
      form.remove();
    } catch (e) {
      setErr((e as Error).message || 'Could not send the map.');
    }
    setBusy('');
  };
  /* Fortunate Maps: its upload (/upload_map) needs a token only its own pages can read (a cookie sent back as a
     header), so no other site can upload for you. Open its editor first (inside the click, so it isn't blocked), save
     the pair, and say the two clicks that put it on a map page there. */
  const toFortunate = () => {
    window.open(FORTUNATE_MAPS, '_blank', 'noopener');
    setFmNote(true);
    void run('fortunate', async () => {
      const tp = await classicgameFiles(def);
      download(tp.png);
      return tp.json;
    });
  };

  return (
    <div className="tbe-modal-back tbx-back tbe-tips-scope" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="tbe-modal panel tbx-dialog" role="dialog" aria-modal="true" aria-labelledby="tbx-title" data-testid="export-dialog">
        <h2 id="tbx-title">Export</h2>
        <p className="muted tbx-sub">{def.name || 'Untitled'}</p>

        <div className="tbx-fmts" role="radiogroup" aria-label="Format">
          {FMTS.map((f) => {
            const off = f.id === 'classicgame' && tpOff;
            return (
              <button
                key={f.id} type="button" role="radio" aria-checked={fmt === f.id} disabled={off}
                className={`tbx-fmt${fmt === f.id ? ' on' : ''}`} data-fmt={f.id} data-tip={off ? 'This map uses things ClassicGame doesn\'t have; see the list below' : `${f.name}: ${f.note}`}
                onClick={() => choose({ ...pick, fmt: f.id })}
              >
                <b>{f.name}</b>
                <span>{f.note}</span>
              </button>
            );
          })}
        </div>
        <div className="tbx-badge"><ClassicGameBadge def={def} /></div>
        {tpOff && (
          <div className="tbx-incompat" data-testid="classicgame-incompat">
            <b>Not compatible with ClassicGame</b>
            <ul>{compat.issues.map((i) => <li key={i.kind}>{i.kind === 'layers' ? i.note : i.label}</li>)}</ul>
          </div>
        )}
        {fmt === 'classicgame' && hasArt(def) && <p className="small muted tbx-note" data-testid="classicgame-art-note">Map art is left out of ClassicGame files.</p>}

        <div className="tbx-files" role="radiogroup" aria-label="File">
          {FILES[fmt].map((k) => (
            <label key={k.id} className={`tbx-file${pick.kind === k.id ? ' on' : ''}`} data-tip={`${k.name}: ${k.note.startsWith('ClassicGame') ? k.note : k.note[0].toLowerCase() + k.note.slice(1)}`}>
              <input type="radio" name="tbx-file" checked={pick.kind === k.id} onChange={() => choose({ fmt, kind: k.id })} data-kind={k.id} />
              <b>{k.name}</b>
              <span>{k.note}</span>
            </label>
          ))}
        </div>

        {fmNote && !err && (
          <p className="small muted tbx-note" data-testid="fm-note">
            Fortunate Maps only takes uploads from its own editor. There: <b>Import › PNG/JSON files</b>, pick both, then <b>Export › Fortunate Maps</b>.
          </p>
        )}
        {err && <p className="err small tbx-err">{err}</p>}

        <div className="tbx-foot">
          {fmt === 'classicgame' && (
            <div className="tbx-sites">
              <button className="btn sm ghost" data-export="analytics" disabled={!!busy} data-tip="ClassicGame Analytics: opens classicgame.eu with this map" onClick={() => void toAnalytics()}>
                {busy === 'analytics' ? 'Sending' : 'ClassicGame Analytics'}<span aria-hidden>↗</span>
              </button>
              <button className="btn sm ghost" data-export="fortunate" disabled={!!busy} data-tip="Fortunate Maps: saves the ClassicGame .png and .json, then opens the Fortunate Maps editor to upload them" onClick={toFortunate}>
                {busy === 'fortunate' ? 'Saving' : 'Fortunate Maps'}<span aria-hidden>↗</span>
              </button>
            </div>
          )}
          <span className="tbx-grow" />
          <button className="btn sm ghost" data-tip="Cancel: close without saving a file" onClick={onClose}>Cancel</button>
          <button className="btn primary sm" data-tip="Export: saves the file you picked to your downloads" data-export={`${fmt}-${pick.kind}`} data-testid="export-go" disabled={!!busy} onClick={go}>
            <IconDownload size={15} />{busy && busy !== 'analytics' && busy !== 'fortunate' ? 'Saving' : 'Export'}
          </button>
        </div>
        <button className="tbe-close" aria-label="Close" onClick={onClose}><IClose size={18} /></button>
      </div>
    </div>
  );
}
