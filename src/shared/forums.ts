import type { PageInfo } from './paging';
import type { PostAuthor } from './devComments';

export interface ForumSection {
  id: string;
  name: string;
  /* one line under the name */
  blurb: string;
  /* only staff start threads here (everyone can reply unless the thread's replies are off) */
  staffOnly?: boolean;
  /* a subforum: its parent section (one level deep) */
  parent?: string | null;
  /* new threads here start with replies off (staff may allow them when posting) */
  repliesOff?: boolean;
  /* a subforum pinned to the top of its parent */
  pinned?: boolean;
  /* archived: off the forum home, no new threads; its threads still open by link */
  archived?: boolean;
}

export const FORUM_SECTIONS: readonly ForumSection[] = [
  { id: 'announcements', name: 'Announcements', blurb: 'News from the TagBalls team.', staffOnly: true, repliesOff: true },
  { id: 'news', parent: 'announcements', name: 'News', blurb: 'Updates and events.', staffOnly: true, repliesOff: true },
  { id: 'devblog-talk', parent: 'announcements', name: 'Dev Blog talk', blurb: 'Talk about Dev Blog posts.' },
  { id: 'general', name: 'General', blurb: 'Anything about TagBalls.' },
  { id: 'introductions', parent: 'general', name: 'Introductions', blurb: 'Say hello.' },
  { id: 'off-topic', parent: 'general', name: 'Off topic', blurb: 'Anything else.' },
  { id: 'feedback', name: 'Feedback', blurb: 'Ideas and what could be better.' },
  { id: 'bugs', parent: 'feedback', name: 'Bugs', blurb: 'Something broken? Tell us.' },
  { id: 'ideas', parent: 'feedback', name: 'Ideas', blurb: 'What would make it better.' },
  { id: 'balance', parent: 'feedback', name: 'Balance and feel', blurb: 'How it plays.' },
  { id: 'maps', name: 'Maps', blurb: 'Making, testing and asking for maps.' },
  { id: 'map-testers', parent: 'maps', name: 'Map testers wanted', blurb: 'Post your map, find testers.' },
  { id: 'map-feedback', parent: 'maps', name: 'Map feedback', blurb: 'What works on a map and what doesn’t.' },
  { id: 'map-requests', parent: 'maps', name: 'Map requests', blurb: 'Maps you want made or added.' },
  { id: 'editor-help', parent: 'maps', name: 'Editor help', blurb: 'Questions about the map editor.' },
  { id: 'competitive', name: 'Competitive', blurb: 'Ranked, teams and cups.' },
  { id: 'lft', parent: 'competitive', name: 'Looking for team', blurb: 'Find a team or players.' },
  { id: 'cups-scrims', parent: 'competitive', name: 'Cups and scrims', blurb: 'Set up matches.' },
  { id: 'strategy', parent: 'competitive', name: 'Strategy', blurb: 'How to win.' },
  { id: 'bots', name: 'Bots', blurb: 'The Bot League and bots you make.' },
  { id: 'bot-league', parent: 'bots', name: 'Bot League', blurb: 'Writing bots, in any language.' },
  { id: 'bot-showcase', parent: 'bots', name: 'Bot showcase', blurb: 'Show what your bot does.' },
  ({ id: 'trading', name: 'Trading', blurb: 'The market and trades.' }),
  ({ id: 'market-talk', parent: 'trading', name: 'Market talk', blurb: 'Items can’t be traded for money.' }),
  { id: 'help', name: 'Help', blurb: 'Questions about playing, accounts and the editor.' },
  { id: 'help-accounts', parent: 'help', name: 'Accounts', blurb: 'Signing in, names and settings.' },
  { id: 'help-playing', parent: 'help', name: 'Playing', blurb: 'How the game works.' },
  { id: 'help-technical', parent: 'help', name: 'Technical', blurb: 'Lag, sound and your browser.' },
];

export const FORUM_TITLE_MIN = 3;
export const FORUM_TITLE_MAX = 100;
export const FORUM_POST_MAX = 5000;
export const FORUM_POST_LINES = 200;
/* your own post (and a thread's title, by its starter) can be edited for this long; deleted any time */
export const FORUM_EDIT_MS = 10 * 60_000;
export const FORUM_THREADS_PER = 25;
export const FORUM_POSTS_PER = 20;
/* a visit to a section starts a new "since" mark when the last one was this long ago */
export const FORUM_VISIT_GAP_MS = 30 * 60_000;

/* what the forums say instead of content */
export const FORUM_MSG = {
  signIn: 'Sign in to see the forums.',
  kid: 'Forums are off on this account.',
  down: 'The forums can’t be reached right now.',
  locked: 'Replies are off.',
  staffOnly: 'Only staff start threads here.',
} as const;

/* the system account that posted the welcome thread (server/forum.ts seed): shown as TagBalls, marked staff */
export const FORUM_SYSTEM_ID = 0;

export type ForumAuthor = PostAuthor;

export interface ForumSectionRow extends ForumSection {
  /* threads and posts here (a parent: with its subforums') */
  threads: number;
  posts: number;
  /* the latest post's time (ms), 0 for none */
  lastAt: number;
  /* something new since you last opened it */
  fresh?: boolean;
  /* a parent's subforums, pinned first, then in order */
  children?: ForumSectionRow[];
}

export interface ForumThreadRow {
  id: number;
  section: string;
  title: string;
  author: ForumAuthor | null;
  /* the author is someone you blocked or ignore (author is null): shown as "Hidden" */
  authorHidden?: true;
  at: number;
  replies: number;
  /* Thanks on its shown posts */
  thanks?: number;
  lastAt: number;
  lastBy: ForumAuthor | null;
  pinned?: boolean;
  locked?: boolean;
  /* staff view: hidden from everyone else */
  hidden?: boolean;
  /* new since your last visit to the section */
  fresh?: boolean;
}

/* a section's list: latest activity (the default), newest threads, or most thanked */
export type ForumSort = 'latest' | 'newest' | 'thanked';
export const FORUM_SORTS: readonly [ForumSort, string][] = [['latest', 'Latest'], ['newest', 'Newest'], ['thanked', 'Most thanked']];

/* GET /api/forum/featured: the index's Featured in one read (server/forum.ts featured; never a visit) */
export interface ForumFeatured {
  threads: (ForumThreadRow & { sectionName: string; staffOnly?: true })[];
}

export interface ForumSectionPage extends PageInfo {
  sort?: ForumSort;
  section: ForumSection;
  /* a subforum's parent (the breadcrumb), and a parent's subforums (links above its threads) */
  parentSection?: { id: string; name: string } | null;
  children?: { id: string; name: string }[];
  threads: ForumThreadRow[];
  q: string;
  canStart: boolean;
  why?: string;
  staff?: boolean;
}

export interface ForumPost {
  id: number;
  at: number;
  edited?: number;
  /* null: deleted, taken down, erased with its account, or from someone you blocked */
  text: string | null;
  author: ForumAuthor | null;
  gone?: 'deleted' | 'removed' | 'blocked';
  thanks: number;
  thanked?: boolean;
  mine?: boolean;
  /* yours, editable until then (ms) */
  editUntil?: number;
  manage?: true;
  postedBy?: string;
  hidden?: boolean;
  /* the thread's opening post */
  first?: boolean;
  /* the post this answers: who and a few words; gone (deleted or taken down) or hidden (someone you blocked) say only so */
  replyTo?: { id: number; name: string | null; snippet: string; gone?: true; hidden?: true };
  /* the images it names (shared/forumImages.ts), with their sizes; removed: by staff */
  images?: { id: string; w: number; h: number; removed?: true }[];
}

export interface ForumThreadPage extends PageInfo {
  thread: ForumThreadRow & { sectionName: string; sectionStaffOnly?: true; parentSection?: { id: string; name: string } | null };
  posts: ForumPost[];
  /* you follow it (new posts ring your bell), and the thread's posters for @ names */
  following?: boolean;
  participants?: string[];
  canReply: boolean;
  why?: string;
  staff?: boolean;
}

const FORUM_REPORT_BASE = 3_000_000_000_000;
export const forumReportId = (postId: number) => -(FORUM_REPORT_BASE + postId);

/* staff actions on a thread and on a post (each with a reason, in the staff log as "forum <act>") */
export const FORUM_THREAD_ACTS = ['pin', 'unpin', 'lock', 'unlock', 'move', 'hide', 'unhide', 'delete'] as const;
export type ForumThreadAct = (typeof FORUM_THREAD_ACTS)[number];
export const FORUM_POST_ACTS = ['hide', 'unhide', 'delete'] as const;
export type ForumPostAct = (typeof FORUM_POST_ACTS)[number];

/* the staff Sections panel (server/forum.ts sectionAdmin): each with a reason in the staff log */
export const SECTION_ACTS = ['create', 'edit', 'move', 'order', 'pin', 'unpin', 'archive', 'unarchive', 'replies-off-all'] as const;
export type SectionAct = (typeof SECTION_ACTS)[number];

/* search across the forums (server/forumSearch.ts): posts best first, a few words around the match marked with \u0001
   and \u0002 (the page draws them as highlights) */
export interface ForumSearchPage extends PageInfo {
  q: string;
  section: string;
  author: string;
  results: { post: number; thread: number; title: string; sectionName: string; author: ForumAuthor | null; at: number; snippet: string; first?: true }[];
}
