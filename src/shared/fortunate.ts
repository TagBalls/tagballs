/* Fortunate Maps (fortunatemaps.herokuapp.com), the community site for classic maps: its links, shared by the editor's
   import, the Maps page, /editor?import=<link> and the server's fetch (server/fortunate.ts). */

export const FM_BASE = 'https://fortunatemaps.herokuapp.com';
const FM_HOST = 'fortunatemaps.herokuapp.com';

/* A map's id from what a player pasted: a map page link (/map/79800, /preview/79800, /test/79800, /png/79800.png,
   /json/79800.json, /editor?mapid=79800) or just the number. null when it isn't one. */
export function fortunateId(input: string): string | null {
  const s = input.trim();
  if (/^#?\d{1,8}$/.test(s)) return s.replace('#', '');
  let u: URL;
  try {
    u = new URL(/^[a-z]+:\/\//i.test(s) ? s : `https://${s}`);
  } catch {
    return null;
  }
  if (u.hostname.toLowerCase() !== FM_HOST) return null;
  const q = u.searchParams.get('mapid');
  if (q && /^\d{1,8}$/.test(q)) return q;
  const m = /^\/(?:map|preview|test|png|json)\/(\d{1,8})(?:\.(?:png|json))?\/?$/i.exec(u.pathname);
  return m ? m[1] : null;
}

export const fortunatePage = (id: string) => `${FM_BASE}/map/${id}`;
