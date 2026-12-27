
/* a post's text, its line breaks, a reply's text */
export const POST_MAX = 500;
export const POST_LINES = 8;
export const REPLY_MAX = 300;
/* a page of the feed, of a post's replies; replies a post holds at most */
export const POSTS_PER = 20;
export const REPLIES_PER = 50;
export const REPLIES_MAX = 200;
/* a member who joined under this ago is new: fewer posts and replies (server/pace.ts) */
export const NEW_MEMBER_MS = 24 * 3_600_000;

/* the five fixed reactions, in the order the page shows them (stored as one count column each) */
export const REACTS = ['like', 'love', 'laugh', 'fire', 'gg'] as const;
export type React = (typeof REACTS)[number];
export const isReact = (v: unknown): v is React => typeof v === 'string' && (REACTS as readonly string[]).includes(v);
export const REACT_FACE: Record<React, string> = { like: '\u{1F44D}', love: '\u2764\ufe0f', laugh: '\u{1F602}', fire: '\u{1F525}', gg: 'GG' };

/* a link to one of ours, shown as a card: a map, a course, a shared replay, a home-page clip */
type CardKind = 'map' | 'course' | 'replay' | 'clip';
export interface PostCard {
  kind: CardKind;
  id: string;
  title: string;
  /* the map whose picture the card draws */
  map: string;
}
const KIND_OF: Record<string, CardKind> = { map: 'map', course: 'course', r: 'replay', hc: 'clip' };
const HREF_OF: Record<CardKind, string> = { map: 'map', course: 'course', replay: 'r', clip: 'hc' };
export const cardHref = (c: Pick<PostCard, 'kind' | 'id'>) => `/${HREF_OF[c.kind]}/${encodeURIComponent(c.id)}`;
/* the kind and id a link names, or null: a path (/map/<id>) or an address on one of `hosts` (the site's own); anything
   else (another site, a query, a fragment, an odd character) is null */
export function parseCardLink(v: string, hosts: readonly string[]): { kind: CardKind; id: string } | null {
  let s = v.trim().normalize('NFKC');
  if (!s || s.length > 200) return null;
  const m = /^(?:https?:\/\/)?([a-z0-9.-]+)(\/.*)$/i.exec(s);
  if (m && !s.startsWith('/')) {
    if (!hosts.includes(m[1].toLowerCase())) return null;
    s = m[2];
  }
  const p = /^\/(map|course|r|hc)\/([A-Za-z0-9_-]{1,64})\/?$/.exec(s);
  return p ? { kind: KIND_OF[p[1]], id: p[2] } : null;
}

export interface PostAuthor {
  user: string;
  name: string;
  level: number;
  av?: string | null;
  flair?: string | null;
  role?: 'owner' | 'officer' | 'member' | null;
  plus?: true;
  banned?: true;
}
export interface CommunityPost {
  id: number;
  at: number;
  text: string;
  by: PostAuthor;
  card?: PostCard;
  news?: true;
  pinned?: true;
  replies: number;
  reacts: Partial<Record<React, number>>;
  /* the viewer's own reaction */
  mine?: React;
  /* the viewer wrote it / may delete it */
  own?: true;
  canDelete?: true;
}
export interface PostReply {
  id: number;
  at: number;
  text: string;
  by: PostAuthor;
  own?: true;
  canDelete?: true;
}
export interface PostFeed {
  posts: CommunityPost[];
  pinned?: CommunityPost;
  /* the next page: before=<next> */
  next?: number;
  /* may this viewer post here (members not muted), reply and react (members), and post an announcement (officers) */
  canPost: boolean;
  canNews?: true;
  why?: 'kid' | 'muted' | 'chatMuted' | 'out';
  /* an under-13 reader of a public community: no posts at all */
  hidden?: true;
}
export interface ReplyPage {
  replies: PostReply[];
  next?: number;
}
