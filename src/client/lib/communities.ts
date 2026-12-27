/* The page's side of communities: World's answers,
   kept a minute in memory, and the [TAG] beside names on lists, asked for in one request per list (names gathered in
   a tick). Nothing here asks anything while COMMUNITIES_ON is off. */
import { useEffect, useSyncExternalStore } from 'react';
import { api } from './api';
import { COMMUNITIES_ON } from '../../shared/communitiesLive';
import type { CommunityPost, PostFeed, React, ReplyPage } from '../../shared/communityPosts';
import type { CommunityChatData, CommunityChatLine, CommunityList, CommunityTag, CommunityView, MemberPage, MyCommunity } from '../../shared/communities';

export { COMMUNITIES_ON };
const KEEP_MS = 60_000;

/* ---------- lists, kept a minute ---------- */
const lists = new Map<string, { at: number; p: Promise<CommunityList> }>();
export function listPage(qs: string): Promise<CommunityList> {
  const hit = lists.get(qs);
  if (hit && Date.now() - hit.at < KEEP_MS) return hit.p;
  const p = api<CommunityList>(`/communities${qs ? `?${qs}` : ''}`);
  p.catch(() => lists.delete(qs));
  lists.set(qs, { at: Date.now(), p });
  return p;
}
const dropLists = () => lists.clear();

/* ---------- your community (the nav's link, the list's buttons) ---------- */
let mine: MyCommunity | null = null;
let mineAt = 0;
let mineLoad: Promise<MyCommunity> | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
export function loadMine(force = false): Promise<MyCommunity | null> {
  if (!COMMUNITIES_ON) return Promise.resolve(null);
  if (!force && mine && Date.now() - mineAt < KEEP_MS) return Promise.resolve(mine);
  mineLoad ??= api<MyCommunity>('/communities/mine')
    .then((m) => {
      mine = m;
      mineAt = Date.now();
      emit();
      return m;
    })
    .finally(() => {
      mineLoad = null;
    });
  return mineLoad;
}
export function useMyCommunity(signedIn: boolean): MyCommunity | null {
  const v = useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => mine);
  useEffect(() => {
    if (COMMUNITIES_ON && signedIn) void loadMine().catch(() => {});
  }, [signedIn]);
  return signedIn ? v : null;
}

/* one community's page, and a change to it (each answers the page again) */
export const getCommunity = (id: number) => api<{ community: CommunityView }>(`/communities/${id}`).then((r) => r.community);
export async function act(id: number, action: string, body: Record<string, unknown> = {}): Promise<CommunityView | null> {
  const r = await api<{ community: CommunityView | null }>(`/communities/${id}/${action}`, { method: 'POST', body });
  dropLists();
  tagCache.clear();
  void loadMine(true).catch(() => {});
  return r.community;
}
export async function makeCommunity(body: Record<string, unknown>): Promise<number> {
  const r = await api<{ id: number }>('/communities', { method: 'POST', body });
  dropLists();
  tagCache.clear();
  void loadMine(true).catch(() => {});
  return r.id;
}
/* the member list a page: `after` is the page before's `next` (a cursor: the next page costs what the first does); a
   page number alone jumps; q: names starting so */
export function getMembers(id: number, page: number, after?: string, q?: string): Promise<MemberPage> {
  const p = new URLSearchParams({ page: String(page) });
  if (after) p.set('after', after);
  if (q) p.set('q', q);
  return api<MemberPage>(`/communities/${id}/members?${p}`, { fresh: true });
}
/* a community's id by its name (/community/<name>: shared/communityPath.ts) */
export const communityIdNamed = (name: string) => api<{ id: number }>(`/communities/named?name=${encodeURIComponent(name)}`).then((r) => r.id);
export interface OfficerLogEntry { id: number; at: number; action: string; by: string | null; who: string | null; ref: number; text: string }
export const officerLogPage = (id: number, before?: number) => api<{ entries: OfficerLogEntry[]; next?: number }>(`/communities/${id}/log${before ? `?before=${before}` : ''}`, { fresh: true });
export const reportCommunity = (id: number, reason: string) => api<{ ok: true }>(`/communities/${id}/report`, { method: 'POST', body: { reason } });

/* ---------- the chat (server/communityChat.ts) ---------- */
/* lines after `after`; an unchanged rev answers { rev, same } from World's memory */
export type ChatAnswer = CommunityChatData | { rev: number; same: true };
export const chatCheck = (id: number, after: number, rev: number, close = false) => api<ChatAnswer>(`/communities/${id}/chat?after=${after}&rev=${rev}${close ? '&close=1' : ''}`, { fresh: true });
export const chatSay = (id: number, text: string, after: number, rev: number) => api<CommunityChatData & { id: number }>(`/communities/${id}/chat`, { method: 'POST', body: { text, after, rev } });
export const chatRemove = (id: number, line: number) => api<{ ok: true }>(`/communities/${id}/chat/${line}/remove`, { method: 'POST', body: {} });
/* officers: one member's recent lines, a page before `before` */
export const chatBy = (id: number, name: string, before?: number) =>
  api<{ lines: CommunityChatLine[]; before?: number }>(`/communities/${id}/chat/by?name=${encodeURIComponent(name)}${before ? `&before=${before}` : ''}`, { fresh: true });
export const chatMute = (id: number, name: string, minutes: number) => api<{ ok: true; until: number }>(`/communities/${id}/mute`, { method: 'POST', body: { name, minutes } });

/* ---------- posts (server/communityPosts.ts, while COMMUNITY_HOME_ON) ---------- */
export const postFeed = (id: number, before?: number) => api<PostFeed>(`/communities/${id}/posts${before ? `?before=${before}` : ''}`, { fresh: true });
export const postReplies = (id: number, post: number, after?: number) => api<ReplyPage>(`/communities/${id}/posts/${post}/replies${after ? `?after=${after}` : ''}`, { fresh: true });
export const postSay = (id: number, body: { text: string; link?: string; news?: boolean }) => api<{ ok: true; id: number }>(`/communities/${id}/posts`, { method: 'POST', body });
export const postReply = (id: number, post: number, text: string) => api<{ ok: true; id: number }>(`/communities/${id}/posts/${post}/reply`, { method: 'POST', body: { text } });
export const postReact = (id: number, post: number, react: string) => api<{ ok: true; reacts: CommunityPost['reacts']; mine?: React }>(`/communities/${id}/posts/${post}/react`, { method: 'POST', body: { react } });
export const postAct = (id: number, post: number, action: 'pin' | 'delete' | 'report', body: Record<string, unknown> = {}) => api<{ ok: true }>(`/communities/${id}/posts/${post}/${action}`, { method: 'POST', body });

/* ---------- the [TAG] beside names ---------- */
const tagCache = new Map<string, { at: number; tag: CommunityTag | null }>();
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
    api<{ tags: Record<string, CommunityTag> }>(`/communities/tags?names=${part.map(encodeURIComponent).join(',')}`).then(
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
/* the tag for this account name (null: none, undefined: not known yet; asked for with the others in this tick) */
export function useCommunityTag(name: string | null | undefined): CommunityTag | null | undefined {
  useSyncExternalStore((f) => (tagSubs.add(f), () => void tagSubs.delete(f)), () => tagVersion);
  const key = (name ?? '').toLowerCase();
  const hit = key ? tagCache.get(key) : undefined;
  useEffect(() => {
    if (!COMMUNITIES_ON || !key || (hit && Date.now() - hit.at < KEEP_MS)) return;
    wanted.add(name!);
    timer ??= setTimeout(flush, 0);
  }, [key, hit?.at]);
  return hit?.tag;
}
