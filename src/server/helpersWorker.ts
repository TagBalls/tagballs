import { DurableObject } from 'cloudflare:workers';
import { PROTOCOL_VERSION } from '../shared/protocol';
import type { WorkerVersion } from './cfCommon';
import { mapCheckFetch } from './mapCheck';
import { dailyRoomRs, setDailyRoomRs } from './dailyRs';
import { setSolverRoomRs } from './runSolverRs';
import { verifySolo } from './soloVerify';
import type { MapDef } from '../shared/map';
import type { SoloSubmit } from '../shared/soloLog';
import { ADVENTURE_LIVE } from '../shared/adventureLive';
import { CLEAR_FIRST_LIVE } from '../shared/clearFirstLive';

interface Env {
  WORLD: DurableObjectNamespace;
  MAP_CHECK?: DurableObjectNamespace;
  /* local tests only (unset everywhere else): /__test/map-check reaches a MapCheck object, /__test/league the League */
  HELPERS_TEST?: string;
  /* (staging) '1': the solo replay answers with SOLO_VERIFY_LIVE off */
  SOLO_VERIFY?: string;
  BUILD?: string;
  GIT?: string;
  CF_VERSION_METADATA?: { id: string; tag: string; timestamp?: string };
}

/* World's map checks, off World and off the rooms */
export class MapCheck extends DurableObject<Env> {
  override async fetch(req: Request): Promise<Response> {
    /* (the daily lap and the course solver play on the Rust room, dailyRs.ts and runSolverRs.ts: its module, imported
       at the first check. If it doesn't load, the checks fail and the day takes the precomputed list: dailyGen.ts) */
    if (!dailyRoomRs()) {
      const mod = await import('./roomRsWorker').then((m) => m.roomRsWorkerModule(), (e) => {
        console.error('the daily check: the Rust room (room_rs.wasm) didn’t load: its track and course steps fail', e);
        return null;
      });
      setDailyRoomRs(mod);
      setSolverRoomRs(mod);
    }
    return (await mapCheckFetch(new URL(req.url), req, this.ctx.storage.sql)) ?? new Response('Not found.', { status: 404 });
  }
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const u = new URL(req.url);
    /* (local tests only, HELPERS_TEST set: a MapCheck's path, /__test/map-check/__internal/..., as World asks it;
       scripts/daily-rs-e2e.ts) */
    if (env.HELPERS_TEST !== undefined && env.MAP_CHECK && u.pathname.startsWith('/__test/map-check/')) {
      return env.MAP_CHECK.get(env.MAP_CHECK.idFromName('daily-check')).fetch(new Request(`https://room/${u.pathname.slice('/__test/map-check/'.length)}${u.search}`, { method: 'POST' }));
    }
    /* a verified solo run's replay (soloVerify.ts), asked by World over the HELPERS service binding: stateless, so
       replays spread over isolates; the build is this Worker's module (roomRsWorker.ts and its stamp) */
    if (u.pathname === '/solo-verify' && req.method === 'POST') {
      /* (and a maker's clear run, clearFirst.ts, and an adventure's try, adventureRuns.ts, which replay the same way;
         `partial`: a try left before its goal, played to its log's end) */
      if (!CLEAR_FIRST_LIVE && !ADVENTURE_LIVE && env.HELPERS_TEST === undefined && env.SOLO_VERIFY !== '1') return Response.json({ ok: false, code: 'off', why: 'Not on.', ms: 0 });
      const got = (await req.json().catch(() => null)) as { def?: MapDef; sub?: SoloSubmit; partial?: unknown } | null;
      if (!got?.def || !got.sub) return Response.json({ ok: false, code: 'fields', why: 'Bad run.', ms: 0 });
      const m = await import('./roomRsWorker').catch(() => null);
      return Response.json(verifySolo(m?.roomRsWorkerModule() ?? null, m?.roomRsWorkerBuild() ?? '', got.def, got.sub, { partial: got.partial === true }));
    }
    if (u.pathname === '/__version') {
      const v: WorkerVersion = { ver: env.CF_VERSION_METADATA?.id ?? null, proto: PROTOCOL_VERSION, git: env.GIT ?? null, build: env.BUILD ?? null };
      return Response.json(v, { headers: { 'cache-control': 'no-store' } });
    }
    return new Response('Not found.', { status: 404 });
  },
};
