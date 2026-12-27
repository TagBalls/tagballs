/* Text size (Settings > Accessibility): every page's text, menus, chat, the HUD and the scoreboard grow together. The
   stylesheets' font sizes are rem once built (scripts/textRem.ts), so <html>'s font size moves them all: the browser's
   own font size setting, times this one (a percentage, so the browser's stays in it). Names over balls grow by the same
   amount on top of Name size (Play.tsx labelScale). Largest is the size checked for clipping and sideways scroll. */
export type TextSize = 'normal' | 'large' | 'largest';
export const TEXT_SIZES: { key: TextSize; label: string; scale: number }[] = [
  { key: 'normal', label: 'Normal', scale: 1 },
  { key: 'large', label: 'Large', scale: 1.15 },
  { key: 'largest', label: 'Largest', scale: 1.3 },
];
export const textScaleOf = (s: { textSize?: TextSize }) => TEXT_SIZES.find((t) => t.key === s.textSize)?.scale ?? 1;

let applied = -1;
export function applyTextSize(scale: number) {
  if (typeof document === 'undefined' || scale === applied) return;
  applied = scale;
  const st = document.documentElement.style;
  if (scale === 1) st.removeProperty('font-size');
  else st.setProperty('font-size', `${Math.round(scale * 1000) / 10}%`);
}
