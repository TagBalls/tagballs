/* The last picture and flair seen for each player name (ui/avatar.tsx), so a place that only knows a name (a group
   voice peer) can still show their picture. Fed by every picture drawn with a known look. */
const looks = new Map<string, { av?: string; flair?: string | null }>();
export function rememberLook(name: string, av?: string | null, flair?: string | null) {
  if (!name || (!av && !flair)) return;
  if (looks.size > 500) looks.delete(looks.keys().next().value!);
  looks.set(name.toLowerCase(), { av: av ?? undefined, flair: flair ?? null });
}
export const lookOf = (name: string) => looks.get(name.toLowerCase()) ?? {};
