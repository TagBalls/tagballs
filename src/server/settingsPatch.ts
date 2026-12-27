/* PUT /api/me { settingsPatch: { set?: { key: value }, unset?: [key] } }: only the settings keys that changed, applied
   in SQLite (json_set / json_remove) instead of the page sending and World parsing the whole object (3 to 32 KB) on
   every change. Top-level keys only; a set value replaces that key whole, so the result is what a full save of the same
   object would store. The full { settings } save still works (sign-up, older pages). */
import type { Db } from './db';

const SETTINGS_MAX = 32000;
const KEY = /^[A-Za-z0-9_]{1,64}$/;
const MAX_KEYS = 400;
/* Durable Object SQLite binds at most 100 parameters a statement (live, 5e8f561: a 136-key first save failed with "too
   many SQL variables") */
const MAX_VARS = 100;

/* 'ok', 'bad' (malformed) or 'big' (over SETTINGS_MAX after the patch: nothing written). storedLen: the stored
   value's length (the session's row has it), so the length guard runs only when the patch could pass the cap. */
export function patchSettings(db: Db, userId: number, patch: unknown, storedLen = SETTINGS_MAX): 'ok' | 'bad' | 'big' {
  const p = patch as { set?: unknown; unset?: unknown };
  const set = p.set && typeof p.set === 'object' && !Array.isArray(p.set) ? Object.entries(p.set as Record<string, unknown>).filter(([, v]) => v !== undefined) : [];
  const unset = Array.isArray(p.unset) ? p.unset : [];
  if (set.length + unset.length > MAX_KEYS) return 'bad';
  if (set.some(([k]) => !KEY.test(k)) || unset.some((k) => typeof k !== 'string' || !KEY.test(k))) return 'bad';
  if (!set.length && !unset.length) return 'ok';
  const args: unknown[] = [];
  for (const [k, v] of set) args.push(`$."${k}"`, JSON.stringify(v));
  for (const k of unset as string[]) args.push(`$."${k}"`);
  const grow = args.reduce<number>((n, a) => n + String(a).length + 2, 0);
  /* past the bound-parameter cap (a first save after sign-in, a preset): merged here and saved whole, one parameter */
  const guarded = storedLen + grow > SETTINGS_MAX;
  if ((guarded ? 2 * args.length : args.length) + 1 > MAX_VARS) return mergeWhole(db, userId, set, unset as string[]);
  const write = (base: string) => {
    let expr = base;
    if (set.length) expr = `json_set(${expr}${', ?, json(?)'.repeat(set.length)})`;
    if (unset.length) expr = `json_remove(${expr}${', ?'.repeat(unset.length)})`;
    /* one row written. Under the cap whatever it replaces: no guard (it would make json_set read the value twice more) */
    if (storedLen + grow <= SETTINGS_MAX) return db.sql.run(`UPDATE users SET settings = ${expr} WHERE id = ?`, ...args, userId).changes ? 'ok' : 'bad';
    return db.sql.run(`UPDATE users SET settings = ${expr} WHERE id = ? AND length(${expr}) <= ${SETTINGS_MAX}`, ...args, userId, ...args).changes ? 'ok' : 'big';
  };
  try {
    return write("COALESCE(NULLIF(settings, ''), '{}')");
  } catch {
    /* a stored value that isn't JSON (an old sign-up's cut-off save) starts again from {}, as a full save replaces it */
    return write("CASE WHEN json_valid(settings) THEN settings ELSE '{}' END");
  }
}

/* the same result as the json_set / json_remove write, worked out in JS and stored in one statement */
function mergeWhole(db: Db, userId: number, set: [string, unknown][], unset: string[]): 'ok' | 'big' {
  const row = db.sql.get<{ settings: string }>('SELECT settings FROM users WHERE id = ?', userId);
  let cur: Record<string, unknown> = {};
  try {
    const v = JSON.parse(row?.settings || '{}');
    if (v && typeof v === 'object' && !Array.isArray(v)) cur = v as Record<string, unknown>;
  } catch {
    /* not JSON: starts again from {}, as the SQL path does */
  }
  for (const [k, v] of set) cur[k] = JSON.parse(JSON.stringify(v));
  for (const k of unset) delete cur[k];
  const s = JSON.stringify(cur);
  if (s.length > SETTINGS_MAX) return 'big';
  if (s !== row?.settings) db.sql.run('UPDATE users SET settings = ? WHERE id = ?', s, userId);
  return 'ok';
}
