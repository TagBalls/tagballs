/* Deploys that let running games finish.

   Durable Objects defer a code update while they're busy (wrangler.jsonc durable_objects.code_update_strategy:
   deferred, up to max_delay): a running game room keeps its old code, and a room that isn't running starts on the new
   code. So after a deploy, new games start on the new version while the games already going carry on on the old one.
   Two rules finish the move:
   - World (home base) is one object every page needs, so it moves at once: the first time the Worker, running another
     version, reaches it with a page's request (/api/..., /healthz). Rooms still on the old version don't count (their
     calls are /__internal/), and nor does a Worker on another version in the first 20 s of World's life (a deploy's
     last old isolates), so it never restarts back and forth. The same for a rollback: it's "another version", not
     "newer".
   - A room on another version than World's restarts itself at a calm moment: nobody in it, or between games (warmup,
     the countdown before the next game), or any time in rooms without a real game (sandbox, free play, Hangout). Its
     players' pages see the socket close (1012, "update") and rejoin on the new version in a second or two
     (ui/deployNotice.tsx GameDrop). It waits until it has seen World on another version for 10 s, so a room that started
     in the moment before World moved doesn't restart for nothing.
   Rooms whose game outlasts max_delay are restarted by Cloudflare then (best effort), mid-game, as every deploy did
   before. Plain code, no Workers imports, so scripts/deploy-handoff-test.ts runs it in Node. */

const WORLD_SETTLE_MS = 20_000;
const ROOM_SEEN_MS = 10_000;

/* World: restart onto the version the Worker runs? (ids: CF_VERSION_METADATA.id; without them, the build numbers) */
export function worldShouldRestart(o: { path: string; theirVer: string | null; myVer: string | undefined; theirBuild: number; myBuild: number; upMs: number }): boolean {
  if (o.path.startsWith('/__internal/')) return false;
  if (o.theirVer && o.myVer) return o.theirVer !== o.myVer && o.upMs > WORLD_SETTLE_MS;
  return o.theirBuild > o.myBuild;
}

/* A room's view of World's version, from the x-tb-ver header on World's answers. */
export class RoomHandoff {
  private otherSince = 0;
  constructor(private mine: string | undefined) {}
  /* each answer from World */
  world(ver: string | null, now: number) {
    if (!ver || !this.mine || ver === this.mine) this.otherSince = 0;
    else if (!this.otherSince) this.otherSince = now;
  }
  /* World runs another version: a deploy is under way (roomCarry.ts keeps a checkpoint from now) */
  pending() {
    return this.otherSince > 0;
  }
  /* World has been on another version long enough: restart at the next calm moment */
  due(now: number) {
    return this.otherSince > 0 && now - this.otherSince >= ROOM_SEEN_MS;
  }
}
