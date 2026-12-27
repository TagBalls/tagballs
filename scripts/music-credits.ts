#!/usr/bin/env -S npx tsx
/* Writes public/music/CREDITS.md from src/shared/musicTracks.ts; --check: exit 1 when the file differs.
   Usage: npx tsx scripts/music-credits.ts [--check] */
import { readFileSync, writeFileSync } from 'node:fs';
import { musicCreditsMd } from './lib/musicCredits';

const file = new URL('../public/music/CREDITS.md', import.meta.url);
const want = musicCreditsMd();
if (process.argv.includes('--check')) {
  const ok = readFileSync(file, 'utf8') === want;
  console.log(ok ? 'music credits: up to date' : 'music credits: stale, run npx tsx scripts/music-credits.ts');
  process.exit(ok ? 0 : 1);
}
writeFileSync(file, want);
console.log('music credits: written');
