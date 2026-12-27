export const COOKIELESS_LIVE = true;
export const DELETE_UNDO_LIVE = true;
export const DELETE_UNDO_DAYS = 7;
export const ERASE_ALL_LIVE = true;
export const NAME_HOLD_DAYS = 180;
export const EXPORT_LIVE = true;
const AGE_ASK_LIVE = true;
export const KID_LIMITS_LIVE = true;
const AGE_13_PLUS_DEFAULT = true;
const g = globalThis as { __TB_AGE_13_PLUS?: boolean; process?: { env?: Record<string, string | undefined> } };
export const AGE_13_PLUS_LIVE: boolean = g.__TB_AGE_13_PLUS ?? (g.process?.env?.TB_AGE_13_PLUS === '1' ? true : g.process?.env?.TB_AGE_13_PLUS === '0' ? false : AGE_13_PLUS_DEFAULT);
/* the age question is asked (its modal, Account's field, POST /api/me/age): never once accounts are 13 and over only */
export const AGE_ASKED = AGE_ASK_LIVE && !AGE_13_PLUS_LIVE;
