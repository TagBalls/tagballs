/* public/music/CREDITS.md, made from the music record (src/shared/musicTracks.ts): npx tsx scripts/music-credits.ts
   writes it, --check fails when it differs (scripts/music-tracks-test.ts) */
import { MUSIC_TRACKS } from '../../src/shared/musicTracks';

const cell = (s: string) => s.replace(/\|/g, '\\|');

export function musicCreditsMd(): string {
  const rows = MUSIC_TRACKS.map((t) => `| ${t.file} | ${cell(t.title)} | ${cell(t.artist)} | ${t.genre} | ${t.source} | ${t.licence} (${t.licenceUrl}) | ${cell(t.credit || 'none asked')} | ${t.streamSafe}${t.streamSafeUrl ? ` (${t.streamSafeUrl})` : ''} | ${t.fetched} |`);
  return [
    '# Music credits',
    '',
    'Generated from src/shared/musicTracks.ts (npx tsx scripts/music-credits.ts). Do not edit by hand.',
    '',
    'Each licence was read on the track\'s own page on the date fetched. Stream safe: "yes" only where the page says the',
    'music is not in Content ID or is welcome on streams.',
    '',
    '| File | Title | Artist | Genre | Source | Licence | Credit | Stream safe | Fetched |',
    '|---|---|---|---|---|---|---|---|---|',
    ...rows,
    '',
    'Downloads:',
    '',
    ...MUSIC_TRACKS.map((t) => `- ${t.file}: ${t.download}`),
    '',
    'Processing: stereo, loudness normalized to about -18 LUFS, -2 dBTP (two-pass `loudnorm=I=-18:TP=-2:LRA=11`, linear),',
    'metadata stripped. MP3s (2026-11-09): 128 kbps, silence trimmed. WebM (2026-12-07): Opus 48 to 72 kbps, 48 kHz, under',
    '1.5 MB a file.',
    '',
  ].join('\n');
}
