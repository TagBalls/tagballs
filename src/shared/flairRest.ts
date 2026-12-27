export function flairRest(svg: string): string {
  return svg
    .replace(/@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)/g, '@media all')
    .replace(/<(animate\w*|set)\b[^>]*\/>/g, '')
    .replace(/<(animate\w*|set)\b[^>]*>[\s\S]*?<\/\1>/g, '')
    .replace(/animation(-[a-z-]+)?\s*:[^;}"]*;?/g, '');
}
/* moves on its own (SMIL or a CSS animation) */
export const flairMoves = (svg: string) => /<(animate\w*|set)\b|animation(-name)?\s*:\s*(?!none)/.test(svg);
