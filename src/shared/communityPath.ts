export const COMMUNITIES_PATH = '/communities';
export const communityHref = (c: { id: number; name: string }) => (/^\d+$/.test(c.name) ? `/communities/${c.id}` : `/community/${encodeURIComponent(c.name.replace(/ /g, '_'))}`);
/* what /community/<x> names (as it is in the address, escapes and all): an id (digits only) or a name */
export function communityOfSlug(slug: string): { id: number } | { name: string } {
  let s = slug;
  try {
    s = decodeURIComponent(slug);
  } catch {
    /* (a broken escape: looked up as written, and not found) */
  }
  return /^\d{1,15}$/.test(s) ? { id: Number(s) } : { name: s.replace(/_/g, ' ') };
}
