import type { ChatMessage, OnlineData, SocialPoll } from './social';
import type { GroupListing, GroupTotals } from './groups';
import type { WaitView } from './waiting';

export interface PulseData {
  /* touch=1: the online numbers */
  online?: OnlineData;
  /* signed in, touch=1: the social poll, when it changed since v (or fresh=1, or it's been PULSE_REFRESH_MS) */
  social?: SocialPoll;
  /* the mark to send back as v */
  v?: string;
  /* the session's cookie no longer signs in: the page should check who it is */
  signedOut?: boolean;
  chat?: { rev: string; same?: boolean; messages?: ChatMessage[] };
  rooms?: unknown[];
  groups?: GroupListing[];
  /* lists=groups: every group with someone in it and the people in them (server/groups.ts totals) */
  groupsTotal?: GroupTotals;
  /* lists=wait: the line's public view (server/waiting.ts publicView) */
  wait?: WaitView;
}


/* presence: how often a visible tab marks itself online (the online numbers come with it) */
export const PULSE_TOUCH_MS = 15_000;
/* a hidden or idle tab's whole poll */
export const PULSE_QUIET_MS = 60_000;
/* the social poll is asked for again at least this often even with no change mark (a write that forgot to mark it
   shows by then). Was 2 minutes; at 6,000 online those safety-net polls were the largest share of World's calls
, and every write that changes a poll marks it (socialBump.ts), so 10 minutes. */
export const PULSE_REFRESH_MS = 10 * 60_000;
/* no key or pointer for this long: the tab counts as idle (slower polls) */
export const IDLE_AFTER_MS = 3 * 60_000;
