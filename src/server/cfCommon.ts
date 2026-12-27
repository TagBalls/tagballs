/* Cloudflare glue the three Workers share: the site (worker.ts), the game
   (gameWorker.ts: GameRoom, Champion) and the helpers (helpersWorker.ts: League, MapCheck). Each entry bundles what it
   imports, so this file stays small and imports nothing heavy. */
import { HELD_HEADER, capBody } from './bodyCap';
import { REGIONS, REGION_LETTER, type Region } from './regions';

/* what a caller of World needs (World's binding is the site's own class, or script_name tagballs elsewhere) */
export interface WorldCallerEnv {
  WORLD: DurableObjectNamespace;
  /* deploy time, set by the deploy; lets home base notice it is running older code than the caller */
  BUILD?: string;
  /* the running version's id (wrangler config version_metadata) */
  CF_VERSION_METADATA?: { id: string; tag: string; timestamp?: string };
}

/* Which Worker this isolate is. 'site' unless the game entry says otherwise at import (gameWorker.ts): World answers a
   game room's calls with the game Worker's version instead of its own, so a site deploy never hands rooms off
   (deployHandoff.ts). One Worker (before the split): everything is the site. */
let role: 'site' | 'game' = 'site';
export const markGameWorker = () => void (role = 'game');

/* What the game and helpers Workers answer on /__version (the only path their fetch handlers answer; they have no
   route, only bindings reach them). World reads the game Worker's through its GAME service binding. */
export interface WorkerVersion {
  ver: string | null;
  proto: number;
  git: string | null;
  build: string | null;
}

/* Calls home base, saying which build we are. If home base is older it restarts itself onto the new code, which
   fails that one call before anything ran, so it is retried once. (Only a page's request can restart it:
   deployHandoff.ts worldShouldRestart; a room's /__internal/ calls never do.) */
export async function callWorld(env: WorldCallerEnv, req: Request | string, init?: RequestInit): Promise<Response> {
  /* a page's body (a Request passed on whole): read here under its route's cap, so an
     oversized one is refused with a 413 before World is called and the retry's copy below holds at most the cap */
  let release = () => {};
  let marked = false;
  if (typeof req !== 'string' && req.method !== 'GET' && req.method !== 'HEAD' && req.body) {
    /* (marked, so World reading it again in this same isolate counts it against its network once: bodyCap.ts HELD_HEADER) */
    const capped = await capBody(req, undefined, { passOn: true });
    if (capped instanceof Response) return capped;
    req = capped.req;
    release = capped.release;
    marked = capped.req.headers.has(HELD_HEADER);
  }
  const r0 = req;
  const stub = () => env.WORLD.get(env.WORLD.idFromName('world'), { locationHint: 'wnam' });
  const build = env.BUILD ?? '0';
  const make = () => {
    const r = typeof r0 === 'string' ? new Request(r0, init) : r0.clone();
    const h = new Headers(r.headers);
    h.set('x-tb-build', build);
    /* (only this call's own mark: one a page sent is never passed on) */
    if (!marked) h.delete(HELD_HEADER);
    /* (and the version: home base moves onto the Worker's, deployHandoff.ts) */
    if (env.CF_VERSION_METADATA?.id) h.set('x-tb-ver', env.CF_VERSION_METADATA.id);
    /* a game room in the game Worker: World answers with that Worker's version (x-tb-ver), not its own */
    if (role === 'game') h.set('x-tb-from', 'game');
    
    return new Request(r, { headers: h });
  };
  try {
    return await stub().fetch(make());
  } catch {
    return await stub().fetch(make());
  } finally {
    release();
  }
}

export const MAINTENANCE_MSG = 'TagBalls is down for maintenance. Back soon.';

/* a custom game's region, from its code's first letter */
export const regionOfCode = (code: string): Region => REGIONS.find((r) => REGION_LETTER[r] === code[0]) ?? 'wnam';
