/* Display names: what games, scoreboards and chat show. Not unique; 1 to 16 letters, numbers, spaces, dots, dashes
   or underscores. "Some Ball" is kept for guests (they're named "Some Ball 42"), so nobody can pass as one. Shared by
   the account API and by game rooms (renaming yourself in a match). */
const DISPLAY_RE = /^[A-Za-z0-9_](?:[A-Za-z0-9_ .-]{0,14}[A-Za-z0-9_.])?$/;
export const GUESTY_RE = /^some\s*ball\b/i;
export const cleanName = (v: unknown) => String(v ?? '').trim().replace(/\s+/g, ' ');
export function displayProblem(display: string) {
  if (!DISPLAY_RE.test(display)) return 'Display names are 1 to 16 letters, numbers, spaces, dots, dashes or underscores.';
  if (GUESTY_RE.test(display)) return '“Some Ball” names are for guests. Pick another.';
  if (staffyName(display)) return STAFFY_MSG;
  return null;
}

const STAFFY_WORDS = new Set(['admin', 'admins', 'administrator', 'mod', 'mods', 'moderator', 'moderators', 'staff', 'official', 'support', 'system', 'tagballs', 'developer', 'developers', 'owner', 'server']);
const LOOKS: [RegExp, string][] = [[/0/g, 'o'], [/3/g, 'e'], [/4/g, 'a'], [/5/g, 's'], [/7/g, 't'], [/8/g, 'b']];
/* letters that look alike in most fonts read as one: I, l and 1 (as l), "rn" as m */
const fold = (s: string) => s.replace(/rn/g, 'm').replace(/[il1]/g, 'l');
const readAs = (s: string) => {
  let t = s.toLowerCase();
  for (const [re, c] of LOOKS) t = t.replace(re, c);
  /* 1 reads as i or l; and every name is also read with look-alike letters folded (TagBaIIs, Adrnin, Admln) */
  return [t.replace(/1/g, 'i'), t.replace(/1/g, 'l'), fold(t)];
};
const FOLDED_WORDS = new Set([...STAFFY_WORDS].map(fold));
/* the long words are also refused one letter off (Moderatar, Tagball, Oficial): short ones aren't, so Moddy passes */
const LONG_WORDS = [...FOLDED_WORDS].filter((w) => w.length >= 8);
const oneOff = (a: string, b: string) => {
  if (Math.abs(a.length - b.length) > 1 || a === b) return false;
  let i = 0, j = 0, d = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++d > 1) return false;
    if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else { i++; j++; }
  }
  return d + (a.length - i) + (b.length - j) <= 1;
};
const staffyWord = (r: string) => STAFFY_WORDS.has(r) || FOLDED_WORDS.has(r) || (r.length >= 7 && LONG_WORDS.some((w) => oneOff(fold(r), w)));
/* TagBalls' short forms for staff, as one name: TBMod, TB_Admin, tbstaff */
const TB_STAFF = /^tb(?:mod|mods|admln|admlns|staff|support|team|offlclal|dev|devs)$/;
/* whole names kept for the site's own use, any case and spacing: "Deleted player" credits a deleted account's maps
   (server/db.ts deleteUser, shared/mapPin.ts DELETED_MAKER) */
const RESERVED_WHOLE = new Set(['deletedplayer']);
export const STAFFY_MSG = 'Names that look like staff or TagBalls are reserved. Pick another.';
export function staffyName(name: string): boolean {
  const parts = name.replace(/([a-z])([A-Z])/g, '$1 $2').split(/[\s._-]+/).filter(Boolean);
  if (parts.some((w) => readAs(w).some(staffyWord))) return true;
  return readAs(name.replace(/[\s._-]+/g, '')).some((c) => staffyWord(c) || RESERVED_WHOLE.has(c) || TB_STAFF.test(fold(c)) || /tagballs|administrator|moderator/.test(c) || /tagballs|admlnlstrator|moderator/.test(fold(c)));
}
