import { useEffect, useSyncExternalStore } from 'react';
import { api } from './api';

let owned = new Set<string>();
let forUser: number | null = null;
let loading: Promise<void> | null = null;
const subs = new Set<() => void>();

function setOwned(ids: string[]) {
  owned = new Set(ids);
  subs.forEach((s) => s());
}

/* What's known now; starts a load when the account changed. */
export function ownedNow(userId: number | null | undefined) {
  const id = userId ?? null;
  if (id !== forUser) {
    forUser = id;
    if (id === null) setOwned([]);
    else {
      /* kept on the device too, so the locker preview works offline (ui/offline.tsx OfflineLocker) */
      const key = `tb:owned:${id}`;
      const p = (loading = api<{ owned: string[] }>('/store')
        .then((r) => {
          if (loading !== p) return;
          setOwned(r.owned ?? []);
          try {
            localStorage.setItem(key, JSON.stringify(r.owned ?? []));
          } catch {}
        })
        .catch(() => {
          if (loading !== p || navigator.onLine !== false) return;
          try {
            const l = JSON.parse(localStorage.getItem(key) ?? '[]');
            if (Array.isArray(l)) setOwned(l);
          } catch {}
        }));
    }
  }
  return owned;
}

export function useOwned(userId: number | null | undefined) {
  useEffect(() => void ownedNow(userId), [userId]);
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => void subs.delete(cb);
    },
    () => owned,
  );
}

/* Load again (a buy in another tab): the game menu shows it unlocked. */
export function reloadOwned(userId: number | null | undefined) {
  if (userId == null || userId !== forUser) return void ownedNow(userId);
  const p = (loading = api<{ owned: string[] }>('/store')
    .then((r) => {
      if (loading === p) setOwned(r.owned ?? []);
    })
    .catch(() => {}));
}
