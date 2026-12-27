import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { useMe } from '../lib/me';

interface Activity { forum?: { posts: number; thanks: number }; devComments?: number; onlyYou?: true }

export function ProfileActivity({ name, preview }: { name: string; preview?: boolean }) {
  const me = useMe();
  const [a, setA] = useState<Activity | null>(null);
  useEffect(() => {
    setA(null);
    if (!me || me.kid) return;
    let live = true;
    api<Activity>(`/profile/${encodeURIComponent(name)}/activity`, { fresh: true }).then((r) => live && setA(r)).catch(() => {});
    return () => void (live = false);
  }, [name, me?.id]);
  /* "See as others do": what others see, so nothing they don't */
  if (!a || (preview && a.onlyYou)) return null;
  const f = a.forum && (a.forum.posts > 0 || a.forum.thanks > 0) ? a.forum : null;
  const d = a.devComments ?? 0;
  if (!f && !d) return null;
  return (
    <>
      {f && <span data-testid="profile-forum">Forum posts {f.posts.toLocaleString()}</span>}
      {f && <span>Thanks {f.thanks.toLocaleString()}</span>}
      {d > 0 && <span data-testid="profile-devcomments">Dev Blog comments {d.toLocaleString()}</span>}
      {a.onlyYou && <span className="muted" data-testid="profile-only-you">Only you see this</span>}
    </>
  );
}
