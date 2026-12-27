
export type FeedbackType = 'bug' | 'idea' | 'other';
export const FEEDBACK_TYPES: readonly (readonly [FeedbackType, string])[] = [['bug', 'Bug'], ['idea', 'Idea'], ['other', 'Other']];
export const isFeedbackType = (v: unknown): v is FeedbackType => FEEDBACK_TYPES.some(([id]) => id === v);

export type FeedbackStatus = 'new' | 'seen' | 'planned' | 'fixed' | 'wontfix';
const FEEDBACK_STATUSES: readonly (readonly [FeedbackStatus, string])[] = [['new', 'New'], ['seen', 'Seen'], ['planned', 'Planned'], ['fixed', 'Fixed'], ['wontfix', 'Won’t fix']];
export const isFeedbackStatus = (v: unknown): v is FeedbackStatus => FEEDBACK_STATUSES.some(([id]) => id === v);
export const FEEDBACK_TYPE_LABEL = Object.fromEntries(FEEDBACK_TYPES) as Record<FeedbackType, string>;

/* the text box, characters */
export const FEEDBACK_TEXT_MAX = 2000;
export const FEEDBACK_TEXT_MIN = 3;
export const FEEDBACK_NOTE_MAX = 1000;
export const FEEDBACK_REPLY_MAX = 300;
/* the technical details: label and value pairs, shown to the reporter before sending */
export const FEEDBACK_DETAILS_MAX = 40;
export const FEEDBACK_LABEL_MAX = 40;
export const FEEDBACK_VALUE_MAX = 400;
/* recent console errors kept in the browser for a report, and how long each may be */
export const FEEDBACK_ERRORS_KEPT = 5;
export const FEEDBACK_ERROR_LEN = 240;

/* How many a person may send. Guests by network (a hash of the IP, never the IP itself), accounts by account; both
   counted from the database, so a restart doesn't reset them. */
export const FEEDBACK_LIMITS = {
  guest: { hour: 3, day: 10 },
  user: { hour: 10, day: 30 },
} as const;

/* kept this long, then deleted with its clip, unless an admin marked it Keep */
export const FEEDBACK_KEEP_DAYS = 90;
/* every feedback clip kept, bytes; past it, new reports go without their clip */
export const FEEDBACK_CLIPS_MAX_BYTES = 300_000_000;

export const FEEDBACK_THANKS = 'Thanks. We read every report.';

export type FeedbackDetail = [label: string, value: string];

export interface FeedbackItem {
  id: number;
  type: FeedbackType;
  text: string;
  status: FeedbackStatus;
  note: string;
  /* marked Keep: never pruned */
  kept: boolean;
  at: number;
  /* the account that sent it; null for a guest (or a deleted account) */
  by: { name: string; displayName: string | null } | null;
  /* signed in and ticked "You can contact me": Reply can reach their bell */
  contact: boolean;
  build: string;
  page: string;
  details: FeedbackDetail[];
  /* the attached clip: its size and length, or why it isn't there */
  clip: { size: number; ticks: number; mapName: string } | null;
  clipNote: string;
  /* the last reply sent, and when */
  reply: string;
  repliedAt: number | null;
}

export interface MyFeedbackItem {
  id: number;
  type: FeedbackType;
  text: string;
  status: FeedbackStatus;
  at: number;
  /* sent with a clip of the game */
  clip: boolean;
  /* the staff's reply, if any, and when */
  reply: string;
  repliedAt: number | null;
}
/* the status in the sender's words (New: nobody has opened it yet) */
export const MY_FEEDBACK_STATUS_LABEL: Record<FeedbackStatus, string> = { new: 'Sent', seen: 'Read', planned: 'Planned', fixed: 'Fixed', wontfix: 'Won’t fix' };
/* Your feedback, a page */
export const MY_FEEDBACK_PER = 20;

/* the reply as it shows in the reporter's bell */
export const feedbackReplyText = (type: FeedbackType, reply: string) =>
  `Reply to your ${type === 'bug' ? 'bug report' : type === 'idea' ? 'idea' : 'feedback'}: ${reply}`;
