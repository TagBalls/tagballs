const AGE_BANDS = [
  { id: 'u13', label: 'Under 13' },
  { id: '13+', label: '13 or older' },
] as const;
export type AgeBand = (typeof AGE_BANDS)[number]['id'];
export const KID_BAND: AgeBand = 'u13';
export const isAgeBand = (v: unknown): v is AgeBand => AGE_BANDS.some((b) => b.id === v);
/* "Skip" in the modal: stored in age_band too, so it isn't asked again; it changes nothing (no limits) and the
   question stays open in Account */
export const AGE_SKIPPED = 'skipped';

/* a range can't tell when a child turns 13: an Under 13 answer is asked again a year after it was given */
export const REASK_KID_MS = 365 * 86_400_000;
/* after an answer, this browser keeps a signed note (the tb_age cookie) so a new account made here in the next day
   gets the same answer instead of a fresh try */
export const AGE_MARK_MS = 86_400_000;

/* the range an old birth month and year ('YYYY-MM', the first version of the question) falls in, counting a birthday
   only once its month is over */
export function bandOfBirth(birth: string | null | undefined, now = Date.now()): AgeBand | null {
  const m = /^(\d{4})-(\d{2})$/.exec(birth ?? '');
  if (!m) return null;
  const d = new Date(now);
  let age = d.getUTCFullYear() - Number(m[1]);
  if (d.getUTCMonth() + 1 <= Number(m[2])) age--;
  return age < 13 ? 'u13' : '13+';
}

/* what an account under 13 is told when it tries something that's off (server/privacy.ts, room.ts, voice.ts) */
export const KID_MSG = {
  chat: 'Quick chat only on this account.',
  voice: 'Voice is off on this account.',
  buy: 'Purchases are off on this account.',
  note: 'Notes are off on this account.',
  theirs: 'They can’t get messages.',
  private: 'No player by that name.',
  trade: 'Trading is off on this account.',
};
