/* The bell in the nav: friend requests (answer right there), accepts, messages grouped by sender, game invites and
 site notices. Opening it marks everything read. Server: src/server/notify.ts. */
import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { useMe } from '../lib/me';
import { navigate } from '../lib/router';
import { setSettings, useSettings } from '../lib/settings';
import { askDesktopNotes, clearNotes, friendAction, useSocial } from '../lib/social';
import type { Note } from '../../shared/social';
import './bell.css';
import { lazyPart } from './lazyPart';
import { PagedList } from './pager';
import { PER } from '../../shared/paging';

export const IconBell = ({ size = 18 }: { size?: number }) => (
  <svg className="ico" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15z" />
    <path d="M10 20.5a2.2 2.2 0 0 0 4 0" />
  </svg>
);


export function Bell() {
  const me = useMe();
  const { poll } = useSocial();
  const [open, setOpen] = useState(false);
  const [notes, setNotes] = useState<(Note & { answered?: 'accept' | 'decline' })[] | null>(null);
  const [err, setErr] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const count = poll?.notes ?? 0;

  const load = async () => {
    try {
      const r = await api<{ notifications: Note[]; unread: number }>('/notifications');
      setNotes(r.notifications);
      setErr('');
      /* opening marks everything read; the rows keep their highlight until the panel closes */
      if (r.unread) {
        await api('/notifications/read', { method: 'POST' });
        clearNotes();
      }
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  useEffect(() => {
    if (!open) return;
    /* (the rows' code alongside the list) */
    void import('./bellRow');
    void load();
    const close = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', esc);
    };
  }, [open]);
  /* something new while it's open */
  useEffect(() => {
    if (open && count > 0) void load();
  }, [count]);

  if (!me) return null;
  const go = (to: string) => {
    setOpen(false);
    navigate(to);
  };
  const markAll = async () => {
    await api('/notifications/read', { method: 'POST' }).catch(() => {});
    clearNotes();
    setNotes((l) => l?.map((n) => ({ ...n, read: true })) ?? null);
  };
  const answer = async (n: Note, action: 'accept' | 'decline') => {
    try {
      await friendAction(action, n.actor!.name);
      setNotes((l) => l?.map((x) => (x.id === n.id ? { ...x, pending: false, answered: action } : x)) ?? null);
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const unreadShown = notes?.some((n) => !n.read) ?? false;

  return (
    <div className="bell-box" ref={box}>
      <button className={`bell${open ? ' open' : ''}`} onClick={() => setOpen((o) => !o)} aria-haspopup="dialog" aria-expanded={open} aria-label={count ? `Notifications, ${count} new` : 'Notifications'} data-tip={count ? `Notifications: ${count} new` : "Notifications: friend requests, messages and more"}>
        <IconBell />
        {count > 0 && <span className="bell-count">{count > 99 ? '99+' : count}</span>}
      </button>
      {open && (
        <div className="bell-panel" role="dialog" aria-label="Notifications">
          <div className="bell-head">
            <b>Notifications</b>
            <button className="link" disabled={!unreadShown} onClick={markAll}>Mark all read</button>
          </div>
          <div className="bell-list">
            {err && <p className="form-err bell-err">{err}</p>}
            {!notes ? (
              <div className="bell-empty muted">Loading</div>
            ) : notes.length === 0 ? (
              <div className="bell-empty muted">Nothing new</div>
            ) : (
              <PagedList items={notes} per={PER.popover} param={false} keyOf={(n) => n.id} label="Notification pages" className="tight" render={(n) => <Row n={n} go={go} answer={answer} close={() => setOpen(false)} />} />
            )}
          </div>
          <div className="bell-foot">
            <DesktopNotesToggle />
          </div>
        </div>
      )}
    </div>
  );
}

const Row = lazyPart(() => import('./bellRow').then((m) => m.Row));

export function DesktopNotesToggle({ first }: { first?: boolean }) {
  const s = useSettings();
  const [note, setNote] = useState('');
  const supported = typeof Notification !== 'undefined';
  const on = s.desktopNotes && supported && Notification.permission === 'granted';
  return (
    <label className={`toggle${first ? ' first' : ''}`}>
      <span>
        Desktop notifications
        {(note || !supported) && <small>{supported ? note : 'This browser doesn’t support them.'}</small>}
      </span>
      <input
        type="checkbox"
        checked={on}
        disabled={!supported}
        onChange={async (e) => {
          if (!e.target.checked) return setSettings({ desktopNotes: false });
          const ok = await askDesktopNotes();
          setSettings({ desktopNotes: ok });
          setNote(ok ? '' : 'Blocked in your browser settings.');
        }}
      />
      <i />
    </label>
  );
}
