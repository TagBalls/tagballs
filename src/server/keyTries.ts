/* (site only: the Worker's key routes, never a room's bundle) */
import { limit } from './limits';
import { hostKeyOk } from './hostTicket';
import { TrySketch } from './trySketch';

const KEY_TRIES = limit('keyTries.KEY_TRIES');
const tries = new TrySketch([KEY_TRIES, 3 * KEY_TRIES, 10 * KEY_TRIES]);
export const keyTriesPath = (p: string) => p.startsWith('/api/__host/') || (p.startsWith('/api/__box/') && p !== '/api/__box/hello' && p !== '/api/__box/failed' && p !== '/api/__box/mode');
const keyKindOf = (p: string, method: string): 'host' | 'deploy' =>
  p === '/api/__box/list' || (p === '/api/__box/bundle' && method === 'PUT') ? 'deploy' : 'host';
type Keys = { ROOM_HOST_KEY?: string; DEPLOY_KEY?: string };
const DEPLOY_KEY_MIN = limit('keyTries.DEPLOY_KEY_MIN');
const deployKeyRight = (given: string | null, real: string | undefined) => !!real && real.length >= DEPLOY_KEY_MIN && hostKeyOk(given, real);
const keyRight = (req: Request, env: Keys, kind: 'host' | 'deploy') =>
  kind === 'deploy' ? deployKeyRight(req.headers.get('x-deploy-key'), env.DEPLOY_KEY) : hostKeyOk(req.headers.get('x-tb-host-key'), env.ROOM_HOST_KEY);
/* check and count in one step: null to go on (the route's right key; or not, now counted, under the limit), or the 429 */
export function keyGate(req: Request, env: Keys, ip: string, now = Date.now(), pathname = new URL(req.url).pathname): Response | null {
  if (keyRight(req, env, keyKindOf(pathname, req.method))) return null;
  if (tries.over(ip, now)) return Response.json({ error: 'Too many wrong keys. Wait a few minutes.' }, { status: 429, headers: { 'cache-control': 'no-store' } });
  tries.add(ip, now);
  return null;
}
