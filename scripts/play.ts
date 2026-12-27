export {};
/* npm run play: the whole game on this machine. The website runs in a local copy of the Workers runtime, with its data
   in data/play, and one game server (server-rs, tb-rooms) plays the online games. Nothing leaves this machine and no
   key is needed. Ctrl-C stops everything it started. Settings: PORT (the site's port, 8787), LINES (which kinds of public
   game the server plays, ctf,gravity,mini,knock,egg). */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { mapsExport } from './maps-export';
import { startRustDev } from './lib/rustDev';

const ROOT = new URL('..', import.meta.url).pathname, out = join(ROOT, 'data/play');
const bin = process.env.TB_ROOMS ?? join(process.env.CARGO_TARGET_DIR ?? join(ROOT, 'server-rs/target'), 'release/tb-rooms');
if (!existsSync(bin) || !existsSync(join(ROOT, 'dist/client/index.html'))) {
  console.error('Run `npm run setup` first: the page or the game server is not built yet.');
  process.exit(2);
}
mkdirSync(out, { recursive: true });
const maps = join(out, 'maps.json');
writeFileSync(maps, JSON.stringify(mapsExport()));
/* one process for each kind of public game, each with its own list of maps */
const lines: Record<string, string> = {};
for (const line of (process.env.LINES ?? 'ctf').split(',')) {
  lines[line] = join(out, `${line}.json`);
  writeFileSync(lines[line], execFileSync(bin, ['base', line, maps], { maxBuffer: 1 << 28 }));
}
const dev = await startRustDev({ root: ROOT, out, bin, base: lines.ctf, lines, port: Number(process.env.PORT ?? 8787), readyS: 120 });
const bye = () => (dev.stop(), process.exit(0));
process.on('SIGINT', bye);
process.on('SIGTERM', bye);
console.log(`\nOpen ${dev.site} and press Play. Ctrl-C stops it. Logs: ${out}`);
setInterval(() => {}, 1 << 30);
