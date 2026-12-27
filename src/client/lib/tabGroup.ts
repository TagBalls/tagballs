/* ?group=<code> on a game in this tab: the group it came from (Back goes to its lobby). lib/hostedDefault.ts
   re-exports it. */
export function tabGroup(): string | null {
  const g = new URLSearchParams(location.search).get('group');
  return g && /^[a-z0-9]{6}$/.test(g) ? g : null;
}
