/* Credit on imports (server/mapCredit.ts): the share of royalty plays the person who published a credited map keeps;
   the original author gets the rest once they claim it. Shared so the publish box says the same numbers. */
export const IMPORTER_SHARE = 0.2;
/* "80%" and "20%" for copy */
export const AUTHOR_PCT = Math.round((1 - IMPORTER_SHARE) * 100);
export const IMPORTER_PCT = Math.round(IMPORTER_SHARE * 100);

/* A map's credited co-editors after its maker (server/coEditors.ts), short for cards and game lines: "with Bo",
   "with Bo, Cy", "with Bo +2" ('' for none) */
export function withEditors(names: readonly string[] | null | undefined) {
  const n = Array.isArray(names) ? names.filter((x) => typeof x === 'string' && x) : [];
  if (!n.length) return '';
  return n.length <= 2 ? `with ${n.join(', ')}` : `with ${n[0]} +${n.length - 1}`;
}
