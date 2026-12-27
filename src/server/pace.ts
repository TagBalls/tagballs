import { limit } from './limits';

/* how often an account, a network and a region may post, join and ask (limits.json: example values, set your own) */
export const FORUM_PACE = { gapMs: limit('pace.FORUM_PACE.gapMs'), perHour: limit('pace.FORUM_PACE.perHour'), newPerHour: limit('pace.FORUM_PACE.newPerHour') };
export const POST_GAP_MS = limit('pace.POST_GAP_MS');
export const POSTS_PER_HOUR = limit('pace.POSTS_PER_HOUR');
export const REPLY_GAP_MS = limit('pace.REPLY_GAP_MS');
export const REPLIES_PER_HOUR = limit('pace.REPLIES_PER_HOUR');
export const REACTS_PER_MIN = limit('pace.REACTS_PER_MIN');
export const COMMUNITY_POSTS_PER_HOUR = limit('pace.COMMUNITY_POSTS_PER_HOUR');
export const COMMUNITY_REPLIES_PER_HOUR = limit('pace.COMMUNITY_REPLIES_PER_HOUR');
export const NEW_POSTS_PER_HOUR = limit('pace.NEW_POSTS_PER_HOUR');
export const NEW_REPLIES_PER_HOUR = limit('pace.NEW_REPLIES_PER_HOUR');
export const COMMUNITY_NEW_POSTS_PER_HOUR = limit('pace.COMMUNITY_NEW_POSTS_PER_HOUR');
export const COMMUNITY_NEW_REPLIES_PER_HOUR = limit('pace.COMMUNITY_NEW_REPLIES_PER_HOUR');
export const FORUM_THREADS_PER_HOUR = limit('pace.FORUM_THREADS_PER_HOUR');
export const FORUM_NEW_THREADS_PER_HOUR = limit('pace.FORUM_NEW_THREADS_PER_HOUR');
export const PLACE_COPIES_MAX = limit('pace.PLACE_COPIES_MAX');
export const PLACE_JOINS_MIN = limit('pace.PLACE_JOINS_MIN');
export const PLACE_GUEST_JOINS_MIN = limit('pace.PLACE_GUEST_JOINS_MIN');
export const PLACE_NET_JOINS_MIN = limit('pace.PLACE_NET_JOINS_MIN');
export const HANGOUTS_ASKS_MIN = limit('pace.HANGOUTS_ASKS_MIN');
export const HANGOUTS_NET_ASKS_MIN = limit('pace.HANGOUTS_NET_ASKS_MIN');
export const PLACE_UNREACHED_MAX = limit('pace.PLACE_UNREACHED_MAX');
export const PLACE_MAKES_PER_KEY = limit('pace.PLACE_MAKES_PER_KEY');
export const PLACE_MAKES_WINDOW_MS = limit('pace.PLACE_MAKES_WINDOW_MS');
export const PLACE_MAKES_REGION_MIN = limit('pace.PLACE_MAKES_REGION_MIN');
