/* The page's side of clans: World's answers, your clan kept a minute,
   and the [TAG] beside names on lists and profiles, asked for in one request per list (names gathered in a tick).
   Nothing here asks anything while CLANS_ON is off. */
import { useEffect, useSyncExternalStore } from 'react';
import { api } from './api';
import { CLANS_ON } from '../../shared/clansLive';
import type { ClanList, ClanMemberPage, ClanTag, ClanView, MyClan } from '../../shared/clans';

const KEEP_MS = 60_000;

export const listClans = (q: string, page: number) => {
  const s = new URLSearchParams();
  if (q.length >= 2) s.set('q', q);
  if (page > 1) s.set('page', String(page));
  return api<ClanList>(`/clans${s.size ? `?${s}` : ''}`);
};

/* ---------- your clan ---------- */
let mine: MyClan | null = null;
let mineAt = 0;
let mineLoad: Promise<MyClan> | null = null;
const subs = new Set<() => void>();
function loadMyClan(force = false): Promise<MyClan | null> {
  if (!CLANS_ON) return Promise.resolve(null);
  if (!force && mine && Date.now() - mineAt < KEEP_MS) return Promise.resolve(mine);
  mineLoad ??= api<MyClan>('/clans/mine', { fresh: true })
    .then((m) => {
      mine = m;
      mineAt = Date.now();
      subs.forEach((f) => f());
      return m;
    })
    .finally(() => {
      mineLoad = null;
    });
  return mineLoad;
}
export function useMyClan(signedIn: boolean): MyClan | null {
  const v = useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => mine);
  useEffect(() => {
    if (CLANS_ON && signedIn) void loadMyClan().catch(() => {});
  }, [signedIn]);
  return signedIn ? v : null;
}

/* one clan's page (by its address), and a change to it (each answers the page again) */
export const getClan = (slug: string) => api<{ clan: ClanView }>(`/clans/n/${slug}`, { fresh: true }).then((r) => r.clan);
export async function clanAct(id: number, action: string, body: Record<string, unknown> = {}): Promise<ClanView | null> {
  const r = await api<{ clan: ClanView | null }>(`/clans/${id}/${action}`, { method: 'POST', body });
  tagCache.clear();
  void loadMyClan(true).catch(() => {});
  return r.clan;
}
export async function makeClan(body: Record<string, unknown>): Promise<{ id: number; name: string }> {
  const r = await api<{ id: number; name: string }>('/clans', { method: 'POST', body });
  tagCache.clear();
  void loadMyClan(true).catch(() => {});
  return r;
}
export const clanMembers = (id: number, page: number) => api<ClanMemberPage>(`/clans/${id}/members?page=${page}`, { fresh: true });
export const reportClan = (id: number, reason: string) => api<{ ok: true }>(`/clans/${id}/report`, { method: 'POST', body: { reason } });
export const staffClan = (id: number, body: Record<string, unknown>) => api<{ clan: ClanView | null }>(`/admin/clans/${id}`, { method: 'POST', body });

/* ---------- the [TAG] beside names ---------- */
const tagCache = new Map<string, { at: number; tag: ClanTag | null }>();
const tagSubs = new Set<() => void>();
let wanted = new Set<string>();
let timer: ReturnType<typeof setTimeout> | null = null;
let tagVersion = 0;
function flush() {
  timer = null;
  const names = [...wanted];
  wanted = new Set();
  for (let i = 0; i < names.length; i += 50) {
    const part = names.slice(i, i + 50);
    api<{ tags: Record<string, ClanTag> }>(`/clans/tags?names=${part.map(encodeURIComponent).join(',')}`).then(
      (r) => {
        const now = Date.now();
        const got = new Map(Object.entries(r.tags).map(([k, v]) => [k.toLowerCase(), v]));
        for (const n of part) tagCache.set(n.toLowerCase(), { at: now, tag: got.get(n.toLowerCase()) ?? null });
        tagVersion++;
        tagSubs.forEach((f) => f());
      },
      () => {},
    );
  }
}
/* the clan tag for this account name (null: none, undefined: not known yet) */
export function useClanTag(name: string | null | undefined): ClanTag | null | undefined {
  useSyncExternalStore((f) => (tagSubs.add(f), () => void tagSubs.delete(f)), () => tagVersion);
  const key = (name ?? '').toLowerCase();
  const hit = key ? tagCache.get(key) : undefined;
  useEffect(() => {
    if (!CLANS_ON || !key || (hit && Date.now() - hit.at < KEEP_MS)) return;
    wanted.add(name!);
    timer ??= setTimeout(flush, 0);
  }, [key, hit?.at]);
  return hit?.tag;
}
