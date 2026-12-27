import { PUBLIC_STUN, type IceServer } from '../shared/voice';

export interface IceConfig {
  turnKeyId?: string;
  turnToken?: string;
  iceJson?: string;
  /* how long the iceJson list's credentials last (s), when they run out (the Node server's test relay,
     VOICE_TEST_TURN_REST: index.ts); told to the page as ttl, so it asks again in time (shared/voice.ts iceRefreshMs) */
  iceTtl?: number;
}

const TURN_TTL = 2 * 3600;

const urlList = (u: unknown): string[] => (typeof u === 'string' ? [u] : Array.isArray(u) ? u.filter((x): x is string => typeof x === 'string') : []);
const okUrl = (u: string) => /^(stun|turn|turns):[^\s]{1,200}$/.test(u);

/* one ICE server from config or an API answer, cleaned; browsers block port 53, so those addresses are left out */
function cleanServer(o: unknown): IceServer | null {
  if (!o || typeof o !== 'object') return null;
  const r = o as Record<string, unknown>;
  const urls = urlList(r.urls).filter((u) => okUrl(u) && !/:53(\?|$)/.test(u));
  if (!urls.length) return null;
  const out: IceServer = { urls };
  if (typeof r.username === 'string') out.username = r.username;
  if (typeof r.credential === 'string') out.credential = r.credential;
  return out;
}
const cleanList = (v: unknown): IceServer[] => (Array.isArray(v) ? v : v ? [v] : []).map(cleanServer).filter((x): x is IceServer => !!x).slice(0, 8);

export const turnConfigured = (cfg: IceConfig) => !!((cfg.turnKeyId && cfg.turnToken) || cfg.iceJson);

/* the list for one browser; turn: whether it holds a TURN relay; ttl: how long its credentials last (s), when they run
   out (the page asks again before: shared/voice.ts iceRefreshMs) */
export async function iceServers(cfg: IceConfig, fetchFn: typeof fetch = fetch): Promise<{ iceServers: IceServer[]; turn: boolean; ttl?: number }> {
  if (cfg.turnKeyId && cfg.turnToken) {
    try {
      /* the current endpoint answers { iceServers: [...] }, the older /credentials/generate one { iceServers: {...} } */
      const res = await fetchFn(`https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(cfg.turnKeyId)}/credentials/generate-ice-servers`, {
        method: 'POST',
        headers: { authorization: `Bearer ${cfg.turnToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ ttl: TURN_TTL }),
      });
      if (res.ok) {
        const body = (await res.json()) as { iceServers?: unknown };
        const list = cleanList(body.iceServers);
        if (list.some((s) => urlList(s.urls).some((u) => u.startsWith('turn')))) return { iceServers: [...list, ...PUBLIC_STUN], turn: true, ttl: TURN_TTL };
      }
      console.warn(`voice: TURN credentials failed (${res.status})`);
    } catch {
      console.warn('voice: TURN credentials failed');
    }
  }
  if (cfg.iceJson) {
    try {
      const list = cleanList(JSON.parse(cfg.iceJson));
      const turn = list.some((s) => urlList(s.urls).some((u) => u.startsWith('turn')));
      if (list.length) return { iceServers: [...list, ...PUBLIC_STUN], turn, ...(turn && cfg.iceTtl ? { ttl: cfg.iceTtl } : {}) };
    } catch {
      console.warn('voice: VOICE_ICE is not valid JSON');
    }
  }
  return { iceServers: PUBLIC_STUN, turn: false };
}
