import { useEffect, useMemo, useState } from 'react';
import { api } from '../lib/api';
import { useFriends } from '../lib/social';
import { Avatar } from '../ui/social';
import { IconCheck, IconClock, IconX } from '../ui/icons';
import { ROLE_LABEL, type DocRole, type SharePerson, type ShareRole } from '../../shared/mapFiles';
import type { MapDef } from '../../shared/map';
import * as I from './icons';
import { LinkShare } from './linkShare';
import { DRAFT_LINKS_ON } from '../../shared/draftLinksLive';
import { confirmUi } from '../ui/confirmUi';

interface Version { id: number; by: string; at: number; note: string }

const ago = (t: number) => {
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(t).toLocaleDateString();
};

export function SharePanel(props: {
  doc: string;
  me: number;
  canEdit: boolean;
  /* someone was added (the draft goes live) */
  onAdded(): void;
  onSaveVersion(note: string): Promise<void>;
  onOpenVersion(map: MapDef): void;
  /* you left a map someone shared with you */
  onLeft(): void;
  /* a guest link (a code session), when not already sharing with people */
  onCopyLink?: () => void;
}) {
  const [doc, setDoc] = useState(props.doc);
  const [role, setRole] = useState<DocRole | null>(null);
  const [people, setPeople] = useState<SharePerson[] | null>(null);
  const [versions, setVersions] = useState<Version[] | null>(null);
  const [name, setName] = useState('');
  const [newRole, setNewRole] = useState<ShareRole>('editor');
  const [found, setFound] = useState<{ name: string; displayName: string | null; flair: string | null; level: number }[]>([]);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const friends = useFriends();

  const load = async () => {
    try {
      const r = await api<{ role: DocRole; people: SharePerson[] }>(`/shares/${doc}`);
      setRole(r.role);
      setPeople(r.people);
    } catch {
      setRole('owner');
      setPeople([]);
    }
    api<{ versions: Version[] }>(`/shares/${doc}/versions`).then((r) => setVersions(r.versions)).catch(() => setVersions([]));
  };
  useEffect(() => {
    void load();
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [doc]);

  /* any player by name, as you type; friends first */
  useEffect(() => {
    const q = name.trim();
    if (q.length < 2) return setFound([]);
    const t = setTimeout(() => {
      api<{ users: { name: string; displayName: string | null; flair: string | null; level: number }[] }>(`/users/search?q=${encodeURIComponent(q)}`)
        .then((r) => setFound(r.users.slice(0, 6)))
        .catch(() => setFound([]));
    }, 200);
    return () => clearTimeout(t);
  }, [name]);
  const onIt = useMemo(() => new Set((people ?? []).map((p) => p.name.toLowerCase())), [people]);
  const picks = useMemo(() => {
    const q = name.trim().toLowerCase();
    const fr = (friends?.friends ?? []).filter((f) => !onIt.has(f.name.toLowerCase()) && (!q || f.name.toLowerCase().includes(q) || (f.displayName ?? '').toLowerCase().includes(q)));
    const seen = new Set(fr.map((f) => f.name.toLowerCase()));
    const rest = found.filter((u) => !seen.has(u.name.toLowerCase()) && !onIt.has(u.name.toLowerCase()));
    return [...fr.slice(0, 6).map((f) => ({ ...f, friend: true })), ...rest.map((u) => ({ ...u, friend: false }))].slice(0, 8);
  }, [friends, found, name, onIt]);

  const owner = role === 'owner';
  const add = async (who: string) => {
    if (!who.trim()) return;
    setBusy(true);
    setErr('');
    try {
      const r = await api<{ doc: string; people: SharePerson[] }>(`/shares/${doc}`, { method: 'POST', body: { name: who.trim(), role: newRole } });
      setDoc(r.doc);
      setPeople(r.people);
      setName('');
      props.onAdded();
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(false);
  };
  const change = async (p: SharePerson, r: ShareRole) => {
    try {
      setPeople((await api<{ people: SharePerson[] }>(`/shares/${doc}/people/${p.id}`, { method: 'POST', body: { role: r } })).people);
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const remove = async (p: SharePerson) => {
    const self = p.id === props.me;
    if (!(await confirmUi(self ? 'Leave this map? You lose access until the owner adds you again.' : `Remove ${p.display || p.name}? They lose access right away.`, { ok: self ? 'Leave' : 'Remove', danger: true }))) return;
    try {
      const r = await api<{ people: SharePerson[] }>(`/shares/${doc}/people/${p.id}`, { method: 'DELETE' });
      if (self) return props.onLeft();
      setPeople(r.people);
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const save = async () => {
    setBusy(true);
    await props.onSaveVersion(note);
    setNote('');
    setBusy(false);
    api<{ versions: Version[] }>(`/shares/${doc}/versions`).then((r) => setVersions(r.versions)).catch(() => {});
  };
  const open = async (v: Version) => {
    try {
      const r = await api<{ map: MapDef }>(`/shares/${doc}/versions/${v.id}`);
      props.onOpenVersion(r.map);
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  return (
    <div className="tbe-people-panel">
      <h2>People</h2>
      <p className="muted small">{owner ? 'They edit with you live. Only you can publish, change who can see it or delete it.' : 'Edits show up for everyone right away.'}</p>
      {owner && (
        <form className="tbe-share-add" onSubmit={(e) => { e.preventDefault(); void add(name); }}>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Player name" aria-label="Player name" data-tip="Player name: who to invite; they see this map in their maps" maxLength={20} autoComplete="off" />
          <select value={newRole} onChange={(e) => setNewRole(e.target.value as ShareRole)} aria-label="Role" data-tip="Role: Can edit changes the map with you live. Can view watches and plays, no editing.">
            <option value="editor">Can edit</option>
            <option value="viewer">Can view</option>
          </select>
          <button className="btn primary sm" disabled={busy || !name.trim()} data-tip="Invite: shares this map with that player">Invite</button>
        </form>
      )}
      {owner && picks.length > 0 && (
        <div className="tbe-share-picks" role="list" aria-label="Suggestions">
          {picks.map((u) => (
            <button key={u.name} type="button" role="listitem" className="tbe-share-pick" disabled={busy} data-tip="Invite this player" onClick={() => void add(u.name)}>
              <Avatar u={u} size={18} />
              <span>{u.displayName || u.name}</span>
              {u.friend && <small className="muted">Friend</small>}
            </button>
          ))}
        </div>
      )}
      {err && <p className="form-err">{err}</p>}
      <ul className="tbe-share-list">
        {!people ? (
          <li className="skel tbe-row-skel" />
        ) : (
          people.map((p) => (
            <li key={p.id}>
              <Avatar u={{ name: p.name, displayName: p.display }} size={22} />
              <span className="tbe-share-who">
                <b>{p.display || p.name}{p.id === props.me ? ' (you)' : ''}</b>
                {p.pending && <small className="muted"><IconClock size={12} /> Invited</small>}
              </span>
              {owner && p.role !== 'owner' ? (
                <>
                  <select value={p.role} onChange={(e) => void change(p, e.target.value as ShareRole)} aria-label={`Role for ${p.name}`} data-tip="Role: Can edit changes the map with you live. Can view watches and plays, no editing.">
                    <option value="editor">Can edit</option>
                    <option value="viewer">Can view</option>
                  </select>
                  <button className="tbe-ibtn" data-tip="Remove: takes this person off the map" aria-label={`Remove ${p.name}`} onClick={() => void remove(p)}><IconX size={15} /></button>
                </>
              ) : (
                <>
                  <span className="pill gray">{ROLE_LABEL[p.role]}</span>
                  {p.id === props.me && p.role !== 'owner' && <button className="btn sm ghost" data-tip="Leave: takes this shared map out of your maps" onClick={() => void remove(p)}>Leave</button>}
                </>
              )}
            </li>
          ))
        )}
      </ul>
      {owner && people && people.length <= 1 && <p className="muted small">Nobody else yet.</p>}
      { }
      {owner && DRAFT_LINKS_ON && <LinkShare doc={doc} onOn={props.onAdded} />}

      <h3>Versions</h3>
      {props.canEdit && (
        <form className="tbe-share-add" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note" aria-label="Version note" data-tip="Note: a few words on what this version is" maxLength={80} />
          <button className="btn sm" disabled={busy} data-tip="Save version: keeps the map as it is now in its version list"><IconCheck size={14} />Save version</button>
        </form>
      )}
      {!versions ? null : versions.length === 0 ? (
        <p className="muted small">No saved versions yet.</p>
      ) : (
        <ul className="tbe-share-list versions">
          {versions.slice(0, 12).map((v) => (
            <li key={v.id}>
              <span className="tbe-share-who">
                <b>{v.note || 'Saved version'}</b>
                <small className="muted">{v.by} · {ago(v.at)}</small>
              </span>
              {props.canEdit && <button className="btn sm ghost" data-tip="Open: loads this version into the editor" onClick={() => void open(v)}>Open</button>}
            </li>
          ))}
        </ul>
      )}
      {props.onCopyLink && (
        <p className="muted small tbe-share-guest">
          No account? <button className="link" data-tip="Copies a link anyone can use to edit with you, no account needed" onClick={props.onCopyLink}><I.IShare size={13} /> Copy a guest link</button> anyone can use to edit a copy with you.
        </p>
      )}
    </div>
  );
}
