export {};
/* npm run dev:rust: the site's Workers under wrangler dev with `tb-rooms serve` as the Dedicated Rust process, so online
   games play on the Rust room locally (scripts/lib/rustDev.ts). Runs until Ctrl-C, which stops everything it started.
   The page: the site's built client (npm run build first; dist/client), at the address printed.
   Usage: npm run dev:rust -- <tb-rooms> <base.game.shapes.json>   (TB_ROOMS and TB_BASE instead of the arguments;
   PORT for the site's port) */
import { join } from 'node:path';
import { startRustDev } from './lib/rustDev';

const ROOT = new URL('..', import.meta.url).pathname;
const bin = process.argv[2] ?? process.env.TB_ROOMS ?? '';
const base = process.argv[3] ?? process.env.TB_BASE ?? '';
if (!bin || !base) {
  console.log('usage: npm run dev:rust -- <tb-rooms> <base.game.shapes.json>  (a base: server-rs/deploy/rust-room.sh prepare)');
  process.exit(2);
}
const dev = await startRustDev({ root: ROOT, out: join(ROOT, 'data/rust-dev'), bin, base, port: process.env.PORT ? Number(process.env.PORT) : undefined,
  /* the Vite page's origin for cookie calls and sockets (src/server/originCheck.ts originsFrom) */
  vars: { PAGE_ORIGINS: process.env.PAGE_ORIGINS ?? `http://localhost:${process.env.TB_DEV_PORT ?? 5197}` } });
const bye = () => (dev.stop(), process.exit(0));
process.on('SIGINT', bye);
process.on('SIGTERM', bye);
console.log(`site ${dev.site} (online games on tb-rooms, port ${dev.tbPort}); logs ${dev.logs.site}, ${dev.logs.rooms}; Ctrl-C stops all (pids ${dev.pids.join(' ')})`);
setInterval(() => {}, 1 << 30);
