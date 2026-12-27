import { PROTOCOL_VERSION } from '../shared/protocol';
import { markGameWorker, type WorkerVersion } from './cfCommon';
export { GameRoom, BotBrain } from './gameRoom';
import './leagueQuickjsWorker';

markGameWorker();

interface Env {
  BUILD?: string;
  GIT?: string;
  CF_VERSION_METADATA?: { id: string; tag: string; timestamp?: string };
}

function versionAnswer(env: Env): Response {
  const v: WorkerVersion = { ver: env.CF_VERSION_METADATA?.id ?? null, proto: PROTOCOL_VERSION, git: env.GIT ?? null, build: env.BUILD ?? null };
  return Response.json(v, { headers: { 'cache-control': 'no-store' } });
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const u = new URL(req.url);
    if (u.pathname === '/__version') return versionAnswer(env);
    return new Response('Not found.', { status: 404 });
  },
};
