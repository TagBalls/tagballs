/* Profile bios (server/bio.ts, shared/bio.ts): plain text, line breaks kept, links shown as text. Your own is edited
   in place on your profile's Overview; the player card shows a few lines. Moderators can clear one. */
import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { useMe } from '../lib/me';
import { BIO_MAX } from '../../shared/bio';
import './bio.css';
import { confirmUi } from './confirmUi';

/* bios already fetched, for the card (a minute; your own save updates it) */
const cache = new Map<string, { at: number; bio: string }>();
const key = (name: string) => name.toLowerCase();

/* the card's few lines; nothing when there's no bio */
export function CardBio({ user }: { user: string }) {
  const hit = cache.get(key(user));
  const [bio, setBio] = useState(hit && Date.now() - hit.at < 60_000 ? hit.bio : '');
  useEffect(() => {
    const c = cache.get(key(user));
    if (c && Date.now() - c.at < 60_000) return setBio(c.bio);
    let live = true;
    api<{ bio: string }>(`/bio/${encodeURIComponent(user)}`)
      .then((r) => {
        cache.set(key(user), { at: Date.now(), bio: r.bio });
        if (live) setBio(r.bio);
      })
      .catch(() => {});
    return () => void (live = false);
  }, [user]);
  if (!bio) return null;
  return <p className="bio-card">{bio}</p>;
}

/* The profile's bio: yours with Edit (or Add a bio), anyone's for moderators with Clear. */
export function ProfileBio({ name, bio: initial, mine }: { name: string; bio: string; mine: boolean }) {
  const me = useMe();
  const [bio, setBio] = useState(initial);
  const [draft, setDraft] = useState<string | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setBio(initial);
    setDraft(null);
    setErr('');
  }, [name, initial]);
  const mod = undefined;
  if (!bio && !mine) return null;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (draft === null) return;
    setBusy(true);
    setErr('');
    try {
      const r = await api<{ bio: string }>('/bio', { method: 'POST', body: { bio: draft } });
      setBio(r.bio);
      cache.set(key(name), { at: Date.now(), bio: r.bio });
      setDraft(null);
    } catch (x) {
      setErr((x as Error).message);
    }
    setBusy(false);
  };
  const clear = async () => {
    if (!(await confirmUi(`Clear ${name}’s bio?`, { ok: 'Clear', danger: true }))) return;
    setErr('');
    try {
      await api(`/bio/${encodeURIComponent(name)}/clear`, { method: 'POST' });
      setBio('');
      cache.delete(key(name));
    } catch (x) {
      setErr((x as Error).message);
    }
  };

  if (draft !== null) {
    return (
      <form className="panel bio bio-edit" onSubmit={save}>
        <textarea
          autoFocus
          value={draft}
          maxLength={BIO_MAX}
          rows={4}
          placeholder="About you"
          aria-label="Bio"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setDraft(null);
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void save(e);
          }}
        />
        <div className="bio-bar">
          <span className={`bio-count${draft.length > BIO_MAX - 20 ? ' near' : ''}`}>{draft.length}/{BIO_MAX}</span>
          {err && <span className="err small">{err}</span>}
          <span className="bio-fill" />
          <button type="button" className="btn sm ghost" onClick={() => (setDraft(null), setErr(''))}>Cancel</button>
          <button className="btn sm primary" disabled={busy || draft === bio}>Save</button>
        </div>
      </form>
    );
  }
  if (!bio) {
    return (
      <div className="bio-add">
        <button type="button" className="btn sm ghost" onClick={() => setDraft('')}>Add a bio</button>
      </div>
    );
  }
  return (
    <section className="panel bio">
      <p className="bio-text">{bio}</p>
      {(mine) && (
        <div className="bio-acts">
          {mine && <button type="button" className="btn sm ghost" onClick={() => setDraft(bio)}>Edit</button>}
          
          {err && <span className="err small">{err}</span>}
        </div>
      )}
    </section>
  );
}
