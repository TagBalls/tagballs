import { DurableObject } from 'cloudflare:workers';
import { PROTOCOL_VERSION } from '../shared/protocol';
import type { WorkerVersion } from './cfCommon';
import { doSql } from './doSql';
import { ForumCore, type WhoAnswer } from './forum';
import { originsFrom } from './originCheck';

interface Env {
  WORLD: DurableObjectNamespace;
  BUILD?: string;
  /* development and the deploy chain's lanes only (originCheck.ts originsFrom) */
  PAGE_ORIGINS?: string;
  GIT?: string;
  CF_VERSION_METADATA?: { id: string; tag: string; timestamp?: string };
}

const world = (env: Env) => env.WORLD.get(env.WORLD.idFromName('world'), { locationHint: 'wnam' });

export class Forum extends DurableObject<Env> {
  private core: ForumCore;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const post = async (path: string, body: unknown) =>
      (await world(env).fetch(`https://world/__internal/${path}`, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(8000) })).ok;
    this.core = new ForumCore(doSql(ctx.storage.sql), {
      origins: originsFrom(env.PAGE_ORIGINS),
      who: async (cookie) => {
        const r = await world(env).fetch('https://world/__internal/forum-who', { headers: { cookie }, signal: AbortSignal.timeout(8000) });
        if (!r.ok) throw new Error(`World answered ${r.status}`);
        return (await r.json()) as WhoAnswer;
      },
      report: (r) => post('forum-report', r),
      log: (e) => post('forum-log', e),
      notify: (n) => post('forum-notify', n),
      unnotify: (u) => post('forum-unnotify', u),
    });
  }

  override async fetch(req: Request): Promise<Response> {
    return this.core.handle(req);
  }
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    if (new URL(req.url).pathname === '/__version') {
      const v: WorkerVersion = { ver: env.CF_VERSION_METADATA?.id ?? null, proto: PROTOCOL_VERSION, git: env.GIT ?? null, build: env.BUILD ?? null };
      return Response.json(v, { headers: { 'cache-control': 'no-store' } });
    }
    return new Response('Not found.', { status: 404 });
  },
};
