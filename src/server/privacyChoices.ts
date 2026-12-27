import type { Sql, UserRow } from './db';
import { KID_BAND } from '../shared/age';
import { KID_LIMITS_LIVE } from '../shared/privacyLive';
import { choiceOf, CHOICE_STORED_KEYS, WS_CHARS, type ChoiceKey, type Who } from '../shared/privacyChoices';

const parsed = new WeakMap<object, { raw: string; v: Record<string, unknown> }>();

/* the account's settings object, parsed once per row (a row's settings string is the cache key, so an edit is seen) */
export function settingsOf(u: UserRow): Record<string, unknown> {
  const raw = u.settings || '{}';
  const hit = parsed.get(u);
  if (hit && hit.raw === raw) return hit.v;
  let v: Record<string, unknown> = {};
  try {
    const p = JSON.parse(raw);
    if (p && typeof p === 'object' && !Array.isArray(p)) v = p as Record<string, unknown>;
  } catch {
    /* a broken string reads as no settings: today's defaults */
  }
  parsed.set(u, { raw, v });
  return v;
}

/* privacy.ts isKid, here without importing privacy.ts (which imports communities.ts, which imports this: no cycle) */
const isKid = (u: UserRow) => KID_LIMITS_LIVE && (u as UserRow & { age_band?: string | null }).age_band === KID_BAND;

/* the account's choice (under 13 forced) */
export const choice = (u: UserRow, key: ChoiceKey): Who => choiceOf(settingsOf(u), key, isKid(u));

export const areFriends = (sql: Sql, a: number, b: number) => !!sql.get('SELECT 1 FROM friends WHERE user_id = ? AND friend_id = ?', a, b);

export function allows(sql: Sql, owner: UserRow, viewer: UserRow | null | undefined, key: ChoiceKey, staff: boolean | (() => boolean) = false): boolean {
  if (viewer && viewer.id === owner.id) return true;
  const who = choice(owner, key);
  if (who === 'everyone') return true;
  if (who === 'friends' && viewer && areFriends(sql, owner.id, viewer.id)) return true;
  return typeof staff === 'function' ? staff() : staff;
}

const WS_SQL = `char(${[...WS_CHARS].map((c) => c.charCodeAt(0)).join(', ')})`;
const word = (path: string) => `lower(trim(json_extract(u.settings, '${path}'), ${WS_SQL}))`;
export const ONLINE_EVERYONE_SQL =
  `(CASE WHEN NOT json_valid(u.settings) THEN 1 ELSE NOT COALESCE(` +
  `json_type(u.settings, '$.showOnline') = 'false' ` +
  `OR (json_type(u.settings, '$.showOnline') IN ('integer', 'real') AND json_extract(u.settings, '$.showOnline') = 0) ` +
  `OR (json_type(u.settings, '$.showOnline') = 'text' AND ${word('$.showOnline')} = 'false') ` +
  `OR (json_type(u.settings, '$.onlineWho') = 'text' AND ${word('$.onlineWho')} IN ('friends', 'nobody')), 0) END)`;

/* A staff view of something the account's choice hides from others (GET /api/users/<name>/seen for an account that
   chose Nobody or Friends): true once an hour per staff member and account, when the caller writes a staff log row
   (as raceSeries.ts staffNote for a private game's table) */
const staffSeen = new Map<string, number>();
export function staffViewNote(staffId: number, ownerId: number, now = Date.now()): boolean {
  const k = `${staffId}:${ownerId}`;
  const at = staffSeen.get(k);
  if (at !== undefined && now - at < 3_600_000) return false;
  if (staffSeen.size >= 1000) staffSeen.delete(staffSeen.keys().next().value!);
  staffSeen.set(k, now);
  return true;
}

export function privacySave(
  b: { settings?: unknown; settingsPatch?: unknown; expect?: unknown },
  stored: Record<string, unknown>,
): { stale: string[] } | { settings?: Record<string, unknown>; settingsPatch?: { set?: Record<string, unknown>; unset?: unknown[] } } {
  const expect = b.expect && typeof b.expect === 'object' && !Array.isArray(b.expect) ? (b.expect as Record<string, unknown>) : {};
  const same = (k: string) => k in expect && JSON.stringify(stored[k] ?? null) === JSON.stringify(expect[k] ?? null);
  const stale: string[] = [];
  if (b.settings && typeof b.settings === 'object' && !Array.isArray(b.settings)) {
    const out = { ...(b.settings as Record<string, unknown>) };
    for (const k of CHOICE_STORED_KEYS) {
      if (k in expect) {
        if (!same(k)) stale.push(k);
        continue;
      }
      if (k in stored) out[k] = stored[k];
      else delete out[k];
    }
    return stale.length ? { stale } : { settings: out };
  }
  if (b.settingsPatch && typeof b.settingsPatch === 'object' && !Array.isArray(b.settingsPatch)) {
    const p = b.settingsPatch as { set?: unknown; unset?: unknown };
    const set = p.set && typeof p.set === 'object' && !Array.isArray(p.set) ? (p.set as Record<string, unknown>) : undefined;
    const unset = Array.isArray(p.unset) ? p.unset : undefined;
    for (const k of CHOICE_STORED_KEYS) if (((set && k in set && set[k] !== undefined) || unset?.includes(k)) && !same(k)) stale.push(k);
    return stale.length ? { stale } : { settingsPatch: p as { set?: Record<string, unknown>; unset?: unknown[] } };
  }
  return {};
}
