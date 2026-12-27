/* Profile bios: a short plain-text description a player writes about themselves (server/bio.ts, client ui/bio.tsx).
   Line breaks are kept; links are shown as text, never as links. */
export const BIO_MAX = 200;
const BIO_LINES = 6;

/* Bio text as it's saved: no control or direction characters, \r\n to \n, spaces squeezed, at most two line breaks
   in a row and at most BIO_LINES lines, trimmed. Length is checked after (BIO_MAX). */
/* characters that show nothing or turn text around: controls (but the line break), every format mark (zero widths,
   direction marks, soft hyphen, tag characters), the grapheme joiner and the Hangul fillers. Bios and community about
   lines (shared/communities.ts cleanAbout) both drop them with dropInvisible, which keeps two kinds of format mark
   only where they build an emoji: the zero-width joiner between two emoji (family, rainbow flag, skin tone ones) and
   the tag letters of a subdivision flag (England, Scotland, Wales: black flag, 3 to 5 tag letters, cancel tag).
   Variation selectors, keycaps and skin tones are not format marks and are kept as they are. */
/* the first pass: every one of them but the joiner and the tag characters */
const INVISIBLE_BUT_EMOJI_RE = /(?![\u200d\u{e0020}-\u{e007f}])[\u0000-\u0009\u000b-\u001f\u007f-\u009f\p{Cf}\u034f\u115f\u1160\u3164\uffa0]/gu;
/* the second: a whole emoji sequence is kept (group 1); a joiner or tag character outside one goes */
const EMOJI_PART = '\\p{Extended_Pictographic}[\\ufe0e\\ufe0f\\u{1f3fb}-\\u{1f3ff}]*';
const EMOJI_JOIN_RE = new RegExp(
  `(\\u{1f3f4}[\\u{e0061}-\\u{e007a}]{2}[\\u{e0030}-\\u{e0039}\\u{e0061}-\\u{e007a}]{1,3}\\u{e007f}|${EMOJI_PART}(?:\\u200d${EMOJI_PART})+)|[\\u200d\\u{e0020}-\\u{e007f}]`,
  'gu',
);
export const dropInvisible = (s: string) =>
  s.replace(INVISIBLE_BUT_EMOJI_RE, '').replace(EMOJI_JOIN_RE, (_m, keep?: string) => keep ?? '');

/* at most MARKS_MAX combining marks on one letter: a tall stack draws over the lines around it (chat lines; accents
   and the marks of scripts that stack two or three stay as typed) */
const MARKS_MAX = 3;
const MARK_STACK_RE = new RegExp(`([\\p{Mn}\\p{Me}]{${MARKS_MAX}})[\\p{Mn}\\p{Me}]+`, 'gu');
export const capMarks = (s: string) => s.replace(MARK_STACK_RE, '$1');

export function cleanBio(v: unknown): string {
  const lines = dropInvisible(String(v ?? '').replace(/\r\n?/g, '\n'))
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim());
  const kept = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim().split('\n');
  /* past the last line, the rest runs on in it */
  if (kept.length > BIO_LINES) kept.splice(BIO_LINES - 1, kept.length, kept.slice(BIO_LINES - 1).filter(Boolean).join(' '));
  return kept.join('\n').trim();
}
