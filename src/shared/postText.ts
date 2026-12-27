/* keepSpaces (forum posts, whose code blocks and lists need their indents): a line keeps its spaces, a tab is four,
   only the end of a line is trimmed */
export function cleanPostText(v: unknown, maxLines: number, keepSpaces = false): string {
  const lines = String(v ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/\t/g, keepSpaces ? '    ' : ' ')
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f​-‏‪-‮⁦-⁩﻿]/g, ' ')
    .split('\n')
    .map((l) => (keepSpaces ? l.trimEnd() : l.replace(/\s+/g, ' ').trim()));
  const out: string[] = [];
  for (const l of lines) if (l || (out.length && out[out.length - 1])) out.push(l);
  while (out.length && !out[out.length - 1]) out.pop();
  return out.slice(0, maxLines).join('\n');
}

/* a short line of it, for staff logs, reports and notifications */
export const postLine = (text: string, n = 120) => {
  const t = text.replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
