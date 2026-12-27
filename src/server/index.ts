/* Node entry: local development and self-hosting of the site and its API. Cloudflare uses worker.ts instead. Games are
   not played here: every game plays on the game servers (tb-rooms, the Rust room; TS-OFF stage 8), so a game socket
   is told "Games play on the game servers." and closed, a champion challenge "Champion challenges play on the game
   servers.", and no game is listed. Online games locally: `npm run dev:rust` (scripts/dev-rust.ts: the Workers under
   wrangler dev with tb-rooms as the Dedicated server). */
import { limit } from './limits';
import { pathToFileURL } from 'node:url';
import { backupTick, type BackupStore } from './mapBackup';
import { memoryReplayStore } from './replaysAll';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { verifySolo } from './soloVerify';
import { roomRsBuild } from './roomRsBuild';
import { roomRsModule } from './rsRoomSource';

import { RelayCount, guestVoiceOn, relayDailyOf } from './voiceRelay';
import { callsOn } from './calls';
import type { IceConfig } from './voiceIce';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createHmac } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { mkdirSync } from 'node:fs';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { WebSocketServer } from 'ws';
import { makeDb, type Sql } from './db';
import { roomConfigsSchema } from './roomWrites';
import { limited } from './auth';
import { Api } from './api';
import type { MapDef } from '../shared/map';
import { Ops } from './ops';
import { GAMES_ON_SERVERS, nodeCreateRoom } from './nodeGames';
import { ensureDaily } from './dailyGen';
import { runLeaderAwards } from './leaderAwards';

import { rankJob } from './mapScores';
import { playStyleTick } from './playStyle';
import { pushKeysFrom } from './webpush';
import { BUSY_EVERY_MS, nextBusySample } from './busy';
import { DOC_GONE_MSG, EDIT_MAX_MESSAGE, EditSession, isEditCode, isEditDoc, REVOKED_MSG, type PushMap } from './cowork';
import { cleanHostViews } from '../shared/hostsView';
import { RelayCore, ipTag, relayQuery } from './relay';
import { HOSTED_LIMITS, isHostedCode } from '../shared/hosted';

import { notify } from './notify';

import { rankedSeasonTick } from './rankedSeasonEnd';
import { guardParams } from './sqlChunks';
import { HotCache } from './hotCache';

import { roomHosts } from './hostTicket';
import { StatusCore, alertChannels, statusParts } from './status';
import { REGIONS } from './regions';
import { STATUS_ALERTS_LIVE, STATUS_LIVE } from '../shared/statusLive';
import { ForumCore } from './forum';
import { FORUMS_LIVE } from '../shared/forumsLive';
import { networkOf } from '../shared/network';
import { originsFrom } from './originCheck';
import { looksLikeFile } from './assetMiss';
import { decodeParam } from './decodeParam';

const PORT = Number(process.env.PORT ?? 8795);
const PROD = process.env.NODE_ENV === 'production';
const STATIC = resolve(process.env.STATIC_DIR ?? 'dist/client');
const DB_FILE = process.env.DB_FILE ?? 'data/tagballs.db';

mkdirSync(dirname(DB_FILE), { recursive: true });
const sqlite = new DatabaseSync(DB_FILE);
sqlite.exec('PRAGMA journal_mode = WAL;');
const cache = new Map<string, StatementSync>();
const prep = (q: string) => {
  let s = cache.get(q);
  if (!s) cache.set(q, (s = sqlite.prepare(q)));
  return s;
};
/* (guardParams: throws over 100 bound parameters, as Cloudflare does, so local runs catch it too) */
const sql: Sql = guardParams({
  exec: (q) => sqlite.exec(q),
  get: (q, ...p) => prep(q).get(...(p as never[])) as never,
  all: (q, ...p) => prep(q).all(...(p as never[])) as never,
  run: (q, ...p) => {
    const r = prep(q).run(...(p as never[]));
    return { changes: Number(r.changes), lastId: Number(r.lastInsertRowid) };
  },
});
const db = makeDb(sql);
/* World's room_configs, from the one shared schema (roomWrites.ts), so room posts and clip saves read it here as there */
roomConfigsSchema(sql);
/* (tests: TB_TEST_MAP=<file with { def }>: that map in the dev database as a published one, if not there yet;
   scripts/solo-verify-e2e.mjs plays scripts/fixtures/solo-run.json's course) */
if (process.env.TB_TEST_MAP) {
  const def = (JSON.parse(readFileSync(process.env.TB_TEST_MAP, 'utf8')) as { def: { id: string; name: string } }).def;
  if (!sql.get('SELECT 1 FROM maps WHERE id = ?', def.id)) db.insertMap(def.id, def.name, 0, 'TagBalls', JSON.stringify(def), Date.now(), Date.now());
}
/* the status checker, off unless STATUS_CHECK=1: every STATUS_EVERY_MS (60 s) it checks
   STATUS_ORIGIN (this server; a Vite server in front of it for the website row) and ROOM_HOSTS' boxes; alerts go to
   OPS_ALERT_WEBHOOK and NTFY_URL when set, like the Worker */
const STATUS_CHECK = STATUS_LIVE && process.env.STATUS_CHECK === '1';
const statusChannels = () => {
  return alertChannels({ discord: process.env.OPS_ALERT_WEBHOOK, ntfy: process.env.NTFY_URL, ntfyToken: process.env.NTFY_TOKEN });
};
const statusCore = new StatusCore(sql, {
  parts: () => (STATUS_CHECK ? statusParts({ origin: process.env.STATUS_ORIGIN || `http://127.0.0.1:${PORT}`, regions: REGIONS, hosts: roomHosts(process.env.ROOM_HOSTS).regions }) : []),
  send: (m) => statusChannels().send(m),
  alerts: STATUS_ALERTS_LIVE,
});
/* hot reads kept in memory a few seconds, as World does (hotCache.ts) */
db.hot = new HotCache();
function fileSql(file: string): Sql {
  mkdirSync(dirname(file), { recursive: true });
  const d = new DatabaseSync(file);
  d.exec('PRAGMA journal_mode = WAL;');
  const c = new Map<string, StatementSync>();
  const p = (q: string) => c.get(q) ?? (c.set(q, d.prepare(q)), c.get(q)!);
  return guardParams({
    exec: (q) => d.exec(q),
    get: (q, ...a) => p(q).get(...(a as never[])) as never,
    all: (q, ...a) => p(q).all(...(a as never[])) as never,
    run: (q, ...a) => {
      const r = p(q).run(...(a as never[]));
      return { changes: Number(r.changes), lastId: Number(r.lastInsertRowid) };
    },
  });
}
/* The forums (forum.ts): on Cloudflare their own Worker and Durable Object; here in this process, on their own database
   file (FORUM_DB_FILE), asking this process's accounts who is signed in the way the forum Worker asks World. */
/* the page's origin for cookie writes (originCheck.ts): this is the development server only (never deployed); PAGE_ORIGINS,
   else the Vite page this server sits behind (TB_DEV_PORT, default 5197, as npm run dev and the chain's lanes run it) */
const PAGE_ORIGINS = originsFrom(process.env.PAGE_ORIGINS ?? `http://localhost:${process.env.TB_DEV_PORT ?? 5197}`);
const forum = new ForumCore(fileSql(process.env.FORUM_DB_FILE ?? join(dirname(DB_FILE), 'forum.db')), {
  who: async (cookie) => api.forumWho(new Headers({ cookie })),
  origins: PAGE_ORIGINS,
  report: async (r) => api.forumReport(r),
  log: async (e) => api.forumLog(e),
  notify: async (n) => (api.forumNotify(n), true),
  unnotify: async (u) => (api.forumUnnotify(u), true),
});
/* team voice's ICE config (voiceIce.ts); VOICE_TEST_TURN=1 (local tests only: scripts/voice-e2e.mjs) starts a small
   TURN relay on a free port of 127.0.0.1 (devTurn.ts) and hands it out, as the site hands out Cloudflare's */
const voiceIce: IceConfig = { turnKeyId: process.env.TURN_KEY_ID || undefined, turnToken: process.env.TURN_KEY_API_TOKEN || undefined, iceJson: process.env.VOICE_ICE || undefined };
if (process.env.VOICE_TEST_TURN === '1') {
  void import('./devTurn').then(async ({ startDevTurn }) => {
    const t = await startDevTurn();
    voiceIce.iceJson = JSON.stringify([{ urls: `turn:127.0.0.1:${t.port}?transport=udp`, username: 'tb-test', credential: 'tb-test' }]);
    console.log(`voice: test TURN relay on udp 127.0.0.1:${t.port}`);
  });
}
/* VOICE_TEST_TURN_REST (local tests only, scripts/voice-renew-e2e.mjs; never on the site):
   '{"urls":"turn:127.0.0.1:<port>?transport=udp","secret":"<test secret>","ttl":<s>}'. Each ask gets credentials made
   the TURN REST way (username "<expiry>:tb", credential base64 HMAC-SHA1 of it with the secret) that run out after ttl
   seconds, which the test's relay checks and then ends the allocation (devTurn.ts secret), as Cloudflare's does, and
   the answer says ttl, so a test can see a relayed connection outlive two lifetimes in under a minute. */
if (process.env.VOICE_TEST_TURN_REST) {
  const t = JSON.parse(process.env.VOICE_TEST_TURN_REST) as { urls: string; secret: string; ttl: number };
  voiceIce.iceTtl = t.ttl;
  Object.defineProperty(voiceIce, 'iceJson', {
    enumerable: true,
    get: () => {
      const username = `${Math.floor(Date.now() / 1000) + t.ttl}:tb`;
      return JSON.stringify([{ urls: t.urls, username, credential: createHmac('sha1', t.secret).update(username).digest('base64') }]);
    },
  });
}
/* voice relay credentials, counted a day at a time (voiceRelay.ts): VOICE_RELAY_DAILY, 0 or unset for no limit */
const voiceRelay = new RelayCount(sql, relayDailyOf(process.env.VOICE_RELAY_DAILY));

const backupDir = process.env.MAP_BACKUPS_DIR ? resolve(process.env.MAP_BACKUPS_DIR) : null;
const backupStore: BackupStore | null = backupDir
  ? {
      put: async (k, b) => {
        mkdirSync(dirname(join(backupDir, k)), { recursive: true });
        writeFileSync(join(backupDir, k), b);
      },
      get: async (k) => {
        try {
          return new Uint8Array(readFileSync(join(backupDir, k)));
        } catch {
          return null;
        }
      },
      list: async (prefix) => {
        try {
          return (readdirSync(backupDir, { recursive: true, withFileTypes: true }) as { name: string; parentPath: string; isFile(): boolean }[]).filter((d) => d.isFile()).map((d) => join(d.parentPath, d.name).slice(backupDir.length + 1).split('\\').join('/')).filter((k) => k.startsWith(prefix)).sort();
        } catch {
          return [];
        }
      },
    }
  : null;
let backupBusy = false;
const devBackupTick = async (start: 'full' | 'daily' | null) => {
  if (backupBusy) return { busy: true };
  backupBusy = true;
  try {
    return await backupTick(sql, backupStore, start ? { start } : {});
  } catch (e) {
    return { error: String((e as Error)?.message ?? e).slice(0, 200) };
  } finally {
    backupBusy = false;
  }
};
if (backupStore) setInterval(() => void devBackupTick(null), 5 * 60_000).unref();
/* every game's kept replay (replaysAll.ts): in memory here (tests and local dev; REPLAYS_ALL_LIVE decides) */
const devReplays = memoryReplayStore();
const api: Api = new Api(db, {
  backups: { store: () => backupStore, tick: (start) => devBackupTick(start) },
  replays: { store: () => devReplays },
  /* verified solo runs (soloRuns.ts): TB_SOLO_VERIFY=1 turns them on here (tests, e2e); the replay runs in this process
     on the module beside the server (soloVerify.ts) */
  ...(process.env.TB_SOLO_VERIFY === '1' ? { soloOn: true } : {}),
  soloVerify: async (def, sub, opts) => verifySolo(roomRsModule(), roomRsBuild(), def, sub, opts),
  /* bot API sockets of an account (or one key) end now: a revoke, a ban, a deletion (botLink.ts) */
  secureCookies: process.env.SECURE_COOKIES === '1',
  allowedOrigins: PAGE_ORIGINS,
  forum: { erase: async (uid) => (forum.erase(uid), true), export: async (uid) => forum.exportOf(uid), forget: async (uid) => forum.forget(uid), stats: async (uid) => forum.statsOf(uid) },
  /* no games here (nodeGames.ts): nothing listed, nobody in a game */
  rooms: () => [],
  roomWho: () => null,
  /* no room boxes here; TB_HOSTS (tests and local runs only): a JSON list of shared/hostsView.ts rows to show */
  hosts: () => cleanHostViews((() => { try { return JSON.parse(process.env.TB_HOSTS ?? '[]'); } catch { return []; } })()),
  /* site update notices (updates.ts): DEPLOY_KEY lets scripts/deploy-safe.mjs schedule them against a local server */
  deployKey: process.env.DEPLOY_KEY || undefined,
  status: { read: async () => statusCore.read(), deploy: (ok, why, build) => statusCore.deploy(ok, why, build), test: () => statusCore.test(statusChannels()) },
  /* the standalone ops site's key (ops.ts opsKeyOk) */
  opsKey: process.env.OPS_KEY || undefined,
  hubDocs: process.env.HUB_DOCS_FILE ? ((await import(pathToFileURL(process.env.HUB_DOCS_FILE).href)) as { DOCS_JSON: string }).DOCS_JSON : undefined,
  build: process.env.BUILD,
  /* the site notice (shared/siteBanner.ts), as SITE_BANNER does on Cloudflare */
  banner: process.env.SITE_BANNER || undefined,
  spotsOff: process.env.SPOTS_OFF || undefined,
  allRooms: () => [],
  /* a custom game, Hangout, group, cup, scrim, place, Endless run, playtest or champion challenge: refused plainly */
  createRoom: (_def, _name, _req, extra) => nodeCreateRoom(extra),
  health: () => ({ rooms: 0 }),
  googleClientId: process.env.GOOGLE_CLIENT_ID || undefined,
  adminIds: process.env.ADMIN_IDS,
  /* hosted games: this server runs the relay itself (relayUpgrade below) */
  relayReady: true,
  stripeKey: process.env.STRIPE_SECRET_KEY || undefined,
  /* Web Push for reminders (webpush.ts): VAPID_PUBLIC_KEY and VAPID_PRIVATE_JWK, like the Worker */
  push: pushKeysFrom(process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_JWK),
  stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET || undefined,
  /* refused payments (payRefused.ts) to the same channels as the status checker's alerts */
  payAlert: (text) => void statusChannels().send({ kind: 'alert', key: 'pay', text }).then((r) => { if (!r.some((c) => c.ok)) console.error(`pay alert not delivered: ${r.map((c) => `${c.channel} ${c.why ?? c.status}`).join(', ') || 'no channel set'}`); }, () => {}),
  boxRegions: () => Object.keys(roomHosts(process.env.ROOM_HOSTS).regions),
  /* team voice chat (voiceIce.ts): TURN when set, public STUN otherwise */
  ice: voiceIce,
  /* voice relay credentials counted (voiceRelay.ts), VOICE_RELAY_DAILY as the Worker's */
  relay: voiceRelay,
  /* guests listen through the relay unless VOICE_GUESTS says off (voiceRelay.ts guestVoiceOn), as the Worker's */
  guestVoice: () => guestVoiceOn(process.env.VOICE_GUESTS),
  callsOn: () => callsOn(process.env.VOICE_CALLS),
  callRelayOn: () => callsOn(process.env.VOICE_CALL_RELAY),
  presence: () => [],
  kick: () => false,
  /* waiting room: a new public room for the people a line just matched (no open room fits), dropped if nobody comes */
  /* the waiting line makes no room here */
  waiting: { freshRoom: () => null, busiest: () => 0 },
  mute: () => {},
  /* shared drafts' live sessions (cowork.ts): a change of someone's access takes effect at once */
  editAccess: (doc, userId, role) => docSessions.get(doc)?.s.setAccess(userId, role, userId === null ? DOC_GONE_MSG : REVOKED_MSG),
  /* a draft link turned off or reset (draftLinks.ts): out go those in only through it */
  editLink: (doc, kind, guestsOnly, msg) => docSessions.get(doc)?.s.dropLink(kind, guestsOnly, msg),
  cups: { roomState: () => null },
  teams: { roomState: () => null },
  groups: { publicRoom: () => null, roomState: () => null, switchMap: () => false, setQueue: () => false, setSettings: () => null, setCoHosts: () => false },
});

/* Every limit and ban by network counts on this address. A header is believed only with TRUST_PROXY=1, for a server
   that is reached through your own proxy alone, and then the last address it added; else the connection's own */
const TRUST_PROXY = process.env.TRUST_PROXY === '1';
const ip = (req: IncomingMessage) =>
  (TRUST_PROXY ? String(req.headers['x-forwarded-for'] ?? '').split(',').pop()?.trim() : '') || req.socket.remoteAddress || '';

function toHeaders(req: IncomingMessage) {
  const h = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (Array.isArray(v)) v.forEach((x) => h.append(k, x));
    else if (v !== undefined) h.set(k, v);
  }
  /* the same header Cloudflare sets, so per-network rules (bans in private games) work here too */
  h.set('cf-connecting-ip', ip(req));
  return h;
}

async function readBody(req: IncomingMessage, max = 16_000_000) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > max) throw new Error('too large');
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks);
}

async function sendResponse(res: ServerResponse, r: Response) {
  const headers: Record<string, string> = {};
  r.headers.forEach((v, k) => (headers[k] = v));
  res.writeHead(r.status, headers);
  res.end(Buffer.from(await r.arrayBuffer()));
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.ico': 'image/x-icon', '.json': 'application/json', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain',
};

async function serveStatic(res: ServerResponse, path: string) {
  const part = decodeParam(path);
  if (part === null) return res.writeHead(400).end('Bad path');
  let file = normalize(join(STATIC, part));
  if (!file.startsWith(STATIC)) return res.writeHead(400).end('Bad path');
  try {
    if ((await stat(file)).isDirectory()) file = join(file, 'index.html');
  } catch {
    /* a missing file is a 404, never the page under its name (assetMiss.ts) */
    if (looksLikeFile(path)) return res.writeHead(404, { 'content-type': 'text/plain', 'cache-control': 'no-store' }).end('Not found');
    file = join(STATIC, 'index.html');
  }
  try {
    const data = await readFile(file);
    res.writeHead(200, {
      'content-type': MIME[extname(file)] ?? 'application/octet-stream',
      'cache-control': file.includes(`${STATIC}/assets/`) ? 'public, max-age=31536000, immutable' : 'no-cache',
      'x-content-type-options': 'nosniff',
    });
    res.end(data);
  } catch {
    res.writeHead(404).end('Not found');
  }
}

const server = createServer(async (req, res) => {
  const path = (req.url ?? '/').split('?')[0];
  try {
    if (path.startsWith('/api/') || path === '/healthz') {
      const method = req.method ?? 'GET';
      const body = method === 'GET' || method === 'HEAD' ? undefined : await readBody(req);
      const request = new Request(`http://${req.headers.host ?? 'localhost'}${req.url}`, { method, headers: toHeaders(req), body });
      /* the forums: their own core and database, as their own Worker on Cloudflare (off: shared/forumsLive.ts) */
      if (path === '/api/forum' || path.startsWith('/api/forum/')) return await sendResponse(res, FORUMS_LIVE ? await forum.handle(request) : Response.json({ error: 'Not found.' }, { status: 404 }));
      return await sendResponse(res, await ops.request(request, () => api.handle(request, ip(req))));
    }
    if (!PROD) return res.writeHead(404, { 'content-type': 'text/plain' }).end('In development, open the Vite server.');
    return await serveStatic(res, path);
  } catch (e) {
    console.error(e);
    if (!res.headersSent) res.writeHead(500).end('Server error');
  }
});

const wss = new WebSocketServer({ noServer: true, maxPayload: 4096, perMessageDeflate: false });
/* live co-editing sessions (cowork.ts), by invite code; kept 15 minutes after the last person leaves, so a
   group can test the map and come back */
const editSessions = new Map<string, { s: EditSession; timer?: ReturnType<typeof setTimeout> }>();
const wssEdit = new WebSocketServer({ noServer: true, maxPayload: EDIT_MAX_MESSAGE, perMessageDeflate: false });
/* shared drafts' sessions (?doc=<draft id>, mapShares.ts): only its people get in, and the session saves the draft
   a moment after each edit and when the last person leaves */
const docSessions = new Map<string, { s: EditSession; save: () => void; timer?: ReturnType<typeof setTimeout> }>();
/* a group playtest's push (cowork.ts): no playtest room here (nodeGames.ts) */
const pushPlaytest: PushMap = async () => false;
function docSession(doc: string, map: MapDef) {
  let e = docSessions.get(doc);
  if (e) return e;
  const s = new EditSession(map, doc);
  s.id = doc;
  s.onPush = pushPlaytest;
  let t: ReturnType<typeof setTimeout> | undefined;
  const save = () => {
    clearTimeout(t);
    t = undefined;
    const editors = s.takeEdited();
    /* (refused, out of room: everyone in the session is told, cowork.ts notSaved) */
    if (s.def) s.afterSave(api.editSave(doc, s.def, editors, s.saveFrom()), editors);
  };
  s.onChange = () => {
    if (!t) t = setTimeout(save, 1500);
  };
  const entry = { s, save };
  s.onEmpty = () => {
    if (t) save();
    if (docSessions.get(doc) === entry) docSessions.delete(doc);
  };
  docSessions.set(doc, (e = entry));
  return e;
}
/* games hosted on players' computers (relay.ts): the same relay the Worker runs, one per hosted game */
const relays = new Map<string, RelayCore>();
const wssRelay = new WebSocketServer({ noServer: true, maxPayload: HOSTED_LIMITS.hostMsgMax, perMessageDeflate: false });
function relayUpgrade(req: IncomingMessage, socket: import('node:stream').Duplex, head: Buffer, code: string) {
  if (!isHostedCode(code) || limited(`ws:${networkOf(ip(req))}`, limit('index.ws.count'), limit('index.ws.ms'))) return socket.destroy();
  const url = new URL(req.url ?? '/', 'http://x');
  const role = url.searchParams.get('role') === 'host' ? 'host' : 'player';
  const a = api.hosted.auth({ code, role, headers: toHeaders(req), gid: url.searchParams.get('gid') ?? '', group: url.searchParams.get('group') ?? '' });
  void ipTag(ip(req), code).then((tag) => wssRelay.handleUpgrade(req, socket, head, (ws) => {
    if ('error' in a) {
      ws.send(JSON.stringify({ t: 'error', msg: a.error }));
      return ws.close(1000, 'no');
    }
    let core = relays.get(code);
    if (!core || (core.ended && role === 'host'))
      relays.set(code, (core = new RelayCore(code, {
        /* the game is over: gone from the registry too */
        onEnd: () => {
          api.hosted.drop(code);
          setTimeout(() => relays.get(code) === core && relays.delete(code), 60_000).unref();
        },
        /* the host left or gave it away: the registry's host changes */
        onPass: (u) => api.hosted.pass(code, u),
      })));
    const sock = { send: (d: string | Uint8Array) => ws.send(d), close: (c?: number, r?: string) => ws.close(c ?? 1000, r) };
    const h = role === 'host' ? core.openHost(sock, a.user) : core.openPlayer(sock, { user: a.user, seat: a.seat, q: relayQuery(url), tag });
    if (!h) return;
    ws.on('message', (data, isBinary) => {
      const buf = data as Buffer;
      h.onMessage(isBinary ? new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength) : buf.toString('utf8'));
    });
    ws.on('close', h.onClose);
    ws.on('error', h.onClose);
  }));
}

server.on('upgrade', (req, socket, head) => {
  const relayAt = /^\/relay\/([a-z0-9]{1,12})(?:\?|$)/.exec(req.url ?? '');
  if (relayAt) return relayUpgrade(req, socket, head, relayAt[1]);
  if ((req.url ?? '').startsWith('/ws/edit')) {
    const doc = new URL(req.url ?? '/', 'http://x').searchParams.get('doc');
    /* a draft link's token (draftLinks.ts) */
    const linkKey = new URL(req.url ?? '/', 'http://x').searchParams.get('k');
    if (doc !== null) {
      if (!isEditDoc(doc) || limited(`ws:${networkOf(ip(req))}`, limit('index.ws.count.2'), limit('index.ws.ms.2'))) return socket.destroy();
      return wssEdit.handleUpgrade(req, socket, head, (ws) => {
        const conn = { send: (d: string | Uint8Array) => ws.send(d), isOpen: () => ws.readyState === 1, close: () => ws.close() };
        const open = api.editOpen(doc, toHeaders(req), linkKey);
        if ('error' in open) {
          conn.send(JSON.stringify({ t: 'error', msg: open.error }));
          return conn.close();
        }
        const h = docSession(doc, open.map).s.join(conn, { name: open.name, userId: open.userId, role: open.role, via: open.via, kid: open.kid === true });
        if (!h) return;
        ws.on('message', (data, isBinary) => {
          if (!isBinary) h.onMessage((data as Buffer).toString('utf8'));
        });
        ws.on('close', h.onClose);
        ws.on('error', h.onClose);
      });
    }
    const code = new URL(req.url ?? '/', 'http://x').searchParams.get('code');
    if (!isEditCode(code) || limited(`ws:${networkOf(ip(req))}`, limit('index.ws.count.3'), limit('index.ws.ms.3'))) return socket.destroy();
    return wssEdit.handleUpgrade(req, socket, head, (ws) => {
      let e = editSessions.get(code);
      if (!e) {
        const s = new EditSession();
        s.id = code;
        s.onPush = pushPlaytest;
        editSessions.set(code, (e = { s }));
      }
      clearTimeout(e.timer);
      const entry = e;
      entry.s.onEmpty = () => {
        entry.timer = setTimeout(() => editSessions.delete(code), 15 * 60_000);
      };
      const u = api.userLite(toHeaders(req));
      const conn = { send: (d: string | Uint8Array) => ws.send(d), isOpen: () => ws.readyState === 1, close: () => ws.close() };
      const h = entry.s.join(conn, u && !u.banned ? { name: u.display || u.name, userId: u.id, kid: u.kid === true } : null);
      if (!h) return;
      ws.on('message', (data, isBinary) => {
        if (!isBinary) h.onMessage((data as Buffer).toString('utf8'));
      });
      ws.on('close', h.onClose);
      ws.on('error', h.onClose);
    });
  }
  if (!(req.url ?? '').startsWith('/ws')) return socket.destroy();
  if (limited(`ws:${networkOf(ip(req))}`, limit('index.ws.count.4'), limit('index.ws.ms.4'))) return socket.destroy();
  wss.handleUpgrade(req, socket, head, (ws) => {
    ws.send(JSON.stringify({ t: 'error', msg: GAMES_ON_SERVERS }));
    ws.close(1000, 'games on servers');
  });
});

/* leaderboard rewards: a period that ended gets paid (once) within a minute, and missed ones on start */
runLeaderAwards(db);
setInterval(() => runLeaderAwards(db), 60_000).unref();

setInterval(() => undefined, 60_000).unref();
/* the day's generated maps (dailyGen.ts), checked once each at the day boundary */
setInterval(() => { try { ensureDaily(db); } catch (e) { console.error('daily maps', e); } }, 60_000).unref();
/* busy times: how many are online, on every 5-minute mark */
setTimeout(() => {
  api.sampleBusy();
  setInterval(() => api.sampleBusy(), BUSY_EVERY_MS).unref();
  /* accounts past deletion's undo window (privacy.ts), then the forum told (forumHome.ts) */
  setInterval(() => {
    void api.sweepDeletions();
    void api.flushErase();
    void api.replaysTick();
  }, BUSY_EVERY_MS).unref();
}, nextBusySample() - Date.now()).unref();

/* communities: the members-on-this-week numbers, a bounded step every 5 minutes (as World's alarm does) */
setInterval(() => void api.communitiesActive(), 5 * 60_000).unref();

/* the Maps views' scores (mapScores.ts): every 5 minutes, off the request path */
setInterval(() => rankJob(db), 5 * 60_000).unref();

/* the play style standings (playStyle.ts): a slice of the rollup each second while one is due or under way */
setInterval(() => {
  try {
    playStyleTick(db);
  } catch (e) {
    console.error('play style', e);
  }
}, 1000).unref();

/* cups: check-ins, starts, match rooms and no-shows */
setInterval(() => void api.playerLeagues.tick(), 5000).unref();

rankedSeasonTick(db);
setInterval(() => rankedSeasonTick(db), 60_000).unref();

/* reminders for league days, cups, the season and the weekly maps (reminders.ts); Workers use World's alarm */


/* the admin Deploys view's log (deployLog.ts): BUILD, GIT and DEPLOY from the environment when set */
const ops = new Ops();

server.listen(PORT, () => console.log(`tagballs server on :${PORT}${PROD ? '' : ' (dev)'}; games: none here, they play on the game servers (online games locally: npm run dev:rust)`));
if (STATUS_CHECK) {
  const every = Math.max(1000, Number(process.env.STATUS_EVERY_MS) || 60_000);
  setTimeout(() => void statusCore.tick().catch((e) => console.error('status check', e)), 1500).unref();
  setInterval(() => void statusCore.tick().catch((e) => console.error('status check', e)), every).unref();
}

function shutdown() {
  server.close();
  sqlite.close();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
