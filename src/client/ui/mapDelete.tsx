import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../lib/api';
import { navigate } from '../lib/router';
import { confirmUi } from './confirmUi';
import { t } from '../../i18n/t/site';
import './mapDelete.css';

type Me = { id: number; name: string } | null | undefined;
export type DelKind = 'own' | 'draft' | 'shared' | 'staff';

/* what a delete does, by who you are to the map */
export function delWords(kind: DelKind): string {
  if (kind === 'own') return t('site.mapDelete.ownPublished');
  if (kind === 'draft') return t('site.mapDelete.ownDraft');
  if (kind === 'shared') return t('site.mapDelete.shared');
  return t('site.mapDelete.staffDelete');
}

/* names for one confirm: the first 5, then "+N more" */
export function namesLine(names: string[]): string {
  const head = names.slice(0, 5).join(', ');
  return names.length > 5 ? `${head} ${t('site.mapDelete.more', { n: names.length - 5 })}` : head;
}

export const deleteOne = (id: string) => api(`/maps/${encodeURIComponent(id)}/delete`, { method: 'POST' });
export const restoreOne = (id: string) => api(`/maps/${encodeURIComponent(id)}/restore`, { method: 'POST' });
interface BulkAnswer { deleted: string[]; refused: { id: string; error: string }[] }
export const deleteMany = (ids: string[]) => api<BulkAnswer>('/maps/delete', { method: 'POST', body: { ids } });

export function cardPowers(m: { id: string; author?: string }, me: Me): { own: boolean; staff: boolean } | null {
  if (!me || !m.id.startsWith('u-')) return null;
  const own = !!m.author && m.author === (me as { name?: string }).name;
  const staff = false as boolean;
  return own || staff ? { own, staff } : null;
}

/* the ⋯ on a card: Open in editor (yours), Copy link, Delete…; for staff on someone else's map, Archive and Delete marked
   as staff actions. A popover over the card, so nothing moves when it opens; arrow keys move, Escape closes. */
export function MapCardMenu({ m, me, onGone }: {
  m: { id: string; name: string; author?: string };
  me: Me;
  /* it left the list: how it went, so the list can offer Undo */
  onGone(how: 'deleted' | 'archived'): void;
}) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const may = cardPowers(m, me);
  useEffect(() => {
    if (!open) return;
    /* (no scroll: the page stays where it is) */
    box.current?.querySelector<HTMLButtonElement>('[role=menuitem]')?.focus({ preventScroll: true });
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener('pointerdown', away);
    return () => window.removeEventListener('pointerdown', away);
  }, [open]);
  if (!may) return null;
  const close = () => {
    setOpen(false);
    btn.current?.focus({ preventScroll: true });
  };
  const keys = (e: React.KeyboardEvent) => {
    const items = [...(box.current?.querySelectorAll<HTMLButtonElement>('[role=menuitem]') ?? [])];
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus({ preventScroll: true });
    } else if (e.key === 'Tab') setOpen(false);
  };
  const copy = async () => {
    close();
    const url = `${location.origin}/map/${encodeURIComponent(m.id)}`;
    const ok = await navigator.clipboard?.writeText(url).then(() => true, () => false);
    setNote(ok ? t('site.mapDelete.copied') : url);
    setTimeout(() => setNote(''), 2500);
  };
  const del = async () => {
    close();
    const words = may.own ? delWords('own') : delWords('staff');
    if (!(await confirmUi(`${t('site.mapDelete.askOne', { name: m.name })} ${words}`, { ok: t('site.mapDelete.delete'), danger: true }))) return;
    try {
      await deleteOne(m.id);
      onGone('deleted');
    } catch (e) {
      setNote((e as Error).message);
    }
  };
  const archive = async () => {
    close();
    if (!(await confirmUi(`${t('site.mapDelete.askArchive', { name: m.name })} ${t('site.mapDelete.staffArchive')}`, { ok: t('site.mapDelete.archive'), danger: true }))) return;
    try {
      await api(`/maps/${encodeURIComponent(m.id)}`, { method: 'DELETE' });
      onGone('archived');
    } catch (e) {
      setNote((e as Error).message);
    }
  };
  return (
    <div className="mdm" ref={box} onKeyDown={open ? keys : undefined}>
      <button ref={btn} type="button" className="mdm-btn" aria-haspopup="menu" aria-expanded={open} aria-label={t('site.mapDelete.options', { name: m.name })} data-testid="map-card-more" onClick={() => setOpen(!open)}>⋯</button>
      {open && (
        <div className="mdm-menu" role="menu" aria-label={t('site.mapDelete.options', { name: m.name })} data-testid="map-card-menu">
          {may.own && <button type="button" role="menuitem" onClick={() => { close(); navigate(`/editor?map=${encodeURIComponent(m.id)}`); }}>{t('site.mapDelete.openEditor')}</button>}
          <button type="button" role="menuitem" onClick={() => void copy()}>{t('site.mapDelete.copyLink')}</button>
          {may.staff && <button type="button" role="menuitem" className="danger" data-testid="map-card-archive" onClick={() => void archive()}>{t('site.mapDelete.archiveStaff')}</button>}
          <button type="button" role="menuitem" className="danger" data-testid="map-card-delete" onClick={() => void del()}>{may.own ? t('site.mapDelete.deleteMenu') : t('site.mapDelete.deleteStaff')}</button>
        </div>
      )}
      {note && <span className="mdm-note" role="status">{note}</span>}
    </div>
  );
}

/* "Deleted <name>. Undo" for 10 s, fixed at the bottom so nothing in the list moves (on the body: a page box with its
   own stacking would put the site footer over it); Undo calls back */
export function UndoBar({ text, onUndo, onDone, ms = 10_000 }: { text: string; onUndo?: () => Promise<void> | void; onDone(): void; ms?: number }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => {
    const id = setTimeout(onDone, ms);
    return () => clearTimeout(id);
  }, [text]);
  return createPortal(
    <div className="mdm-undo" role="status" aria-live="polite" data-testid="map-undo">
      <span>{err || text}</span>
      {onUndo && !err && (
        <button type="button" className="link" disabled={busy} data-testid="map-undo-btn" onClick={async () => {
          setBusy(true);
          try {
            await onUndo();
            onDone();
          } catch (e) {
            setErr((e as Error).message);
            setBusy(false);
          }
        }}>{t('site.mapDelete.undo')}</button>
      )}
      <button type="button" className="mdm-x" aria-label={t('site.mapDelete.dismiss')} onClick={onDone}>×</button>
    </div>,
    document.body,
  );
}
