
type AvatarKind = 'shape' | 'creature' | 'badge';
export interface AvatarPreset { id: string; name: string; kind: AvatarKind; bg: readonly [string, string]; fg: string }
const A = (id: string, name: string, kind: AvatarKind, bg: [string, string], fg = '#ffffff'): AvatarPreset => ({ id, name, kind, bg, fg });
export const AVATARS: readonly AvatarPreset[] = [
  A('round', 'Round', 'shape', ['#6fa8dc', '#2f5f8f']), A('box', 'Box', 'shape', ['#8fc98f', '#3f7f3f']), A('peak', 'Peak', 'shape', ['#d8a86a', '#8a5f2a']),
];
const AVATAR_BY_ID: Readonly<Record<string, AvatarPreset>> = Object.fromEntries(AVATARS.map((a) => [a.id, a]));
export const isAvatar = (v: unknown): v is string => typeof v === 'string' && Object.prototype.hasOwnProperty.call(AVATAR_BY_ID, v);

/* a player's picture as one string, from their account setting `avatar`, their worn skin and their Ball color key */
export function avatarOf(o: { avatar?: unknown; skin?: unknown; color?: unknown }): string {
  if (isAvatar(o.avatar)) return `p:${o.avatar}`;
  const skin = typeof o.skin === 'string' && /^[a-z0-9-]{1,40}$/.test(o.skin) ? o.skin : 'classic';
  const color = typeof o.color === 'string' && /^[a-z0-9-]{1,24}$/.test(o.color) ? o.color : '';
  return `b:${skin}:${color}`;
}
/* the same from a user row's JSON columns (settings: avatar and ffaColor; cosmetics: skin) */
export function avatarOfRow(u: { settings?: string | null; cosmetics?: string | null }): string {
  let st: Record<string, unknown> = {}, cos: Record<string, unknown> = {};
  try {
    st = JSON.parse(u.settings || '{}');
  } catch { /* empty */ }
  try {
    cos = JSON.parse(u.cosmetics || '{}');
  } catch { /* empty */ }
  return avatarOf({ avatar: st.avatar, skin: cos.skin, color: st.ffaColor });
}
type AvatarSrc = { k: 'pic'; preset: AvatarPreset } | { k: 'ball'; skin: string; color: string } | { k: 'letter' };
export function parseAvatar(av: string | null | undefined): AvatarSrc {
  if (av?.startsWith('p:') && isAvatar(av.slice(2))) return { k: 'pic', preset: AVATAR_BY_ID[av.slice(2)] };
  if (av?.startsWith('b:')) {
    const [, skin, color] = av.split(':');
    return { k: 'ball', skin: skin || 'classic', color: color ?? '' };
  }
  return { k: 'letter' };
}
/* the letter's background: a color from the name, the same every time */
export function letterColor(name: string) {
  let h = 0;
  for (const ch of name.toLowerCase()) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return `hsl(${h % 360}deg 55% 42%)`;
}
