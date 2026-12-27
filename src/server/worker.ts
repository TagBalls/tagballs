/* Cloudflare entry.
   - World (one Durable Object): accounts, maps, stats, the live games directory and matchmaking.
   - GameRoom (one Durable Object per game): created in the region nearest its first player, runs that room's
     60 Hz loop, and reports to World every few seconds. Rooms appear when people play and disappear when they
     leave, so capacity follows players and an idle site costs almost nothing.
   - The Worker serves the site and routes /ws to the right room in the right region. */
import { limit } from './limits';
import type { SoloVerdict, SoloVerifyOpts } from './soloVerify';
import { editSaveAnswer } from './mapShares';
import { forumForward, socketOriginRefusal } from './originCheck';
import { withSecurityHeaders } from './securityHeaders';

import { originsFrom } from './originCheck';
import { acmeChallenge } from './acmeDns';
import type { AutoMuteNote } from './chatGuard';
import { nameIndexPending, nameIndexStep, setNameSearch } from './nameSearch';
import { boardPeriodPrune, boardTotalsPending, boardTotalsStep } from './boardTotals';
import { DurableObject } from 'cloudflare:workers';
import { MAINTENANCE_MSG, callWorld, regionOfCode, type WorkerVersion } from './cfCommon';
import { capBody } from './bodyCap';
import { dbLevel } from './dbGuard';
import { makeDb, type Sql } from './db';
import { doSql } from './doSql';
import { COOKIE, limited, randomToken, tokenFrom } from './auth';
import { WhoGate, attachWho, newWhoKey, whoStale } from './who';
import { Api, json, type StatusNotesHooks } from './api';
import { NO_GAME_MSG as HANG_NO_GAME_MSG } from './hangPrivate';
import type { ForumLog, ForumNotify, ForumReport, ForumUnnotify } from './forum';
import { FORUMS_LIVE } from '../shared/forumsLive';
import type { RoomSummary, UserLite } from './hostTypes';
import { testPool, testResult } from './maptests';
import { recordGame, type RecordPayload } from './records';
import { noWriteMarked, roomConfigsSchema, roomMayWrite, roomPostOf } from './roomWrites';
import { RANKED_LIVE } from '../shared/ranked';
import { RANKED_QUEUE } from '../shared/rankedQueue';
import { saveRun } from './runs';
import { saveClear, type ClearReport } from './mapClears';
import { raceClear, tallyFinish } from './clearFirst';

import { rustEndlessNeeds } from './rustEndless';

import { ensureDailyVia, type StepCheck } from './dailyGen';
import { seedBuiltinQuality, warmBuiltinQuality } from './mapQuality';
import type { RunPayload } from '../shared/runs';

import { rankedSeasonTick } from './rankedSeasonEnd';

import { giveThumb, type ThumbGive } from './thumbs';

import { BUILTIN_BY_ID, isQueue, lineOf, queueOf, queueTeamSize, rotationFor, startsIn, type Queue } from '../shared/maps';
import { lineTeamSize } from '../shared/lineTeamSize';
import { JOINER_BOTS_FEAT, isJoinerRoom, type JMode, type JRoom } from '../shared/joinerRules';
import { MINI_SHOWN } from '../shared/minis';
import { playQueue } from '../shared/featured';
import { loadOverrides } from './mapOverrides';
import { recordSkip } from './builtinRemoved';
import { removedBuiltinIds } from '../shared/maps';
import { nextAwardCheck, runLeaderAwards } from './leaderAwards';

import { rankJob } from './mapScores';
import { playStyleTick } from './playStyle';
import { pushKeysFrom } from './webpush';
import { emailConfigFrom } from './emailSend';
import { BUSY_EVERY_MS, nextBusySample } from './busy';
import type { MapDef } from '../shared/map';
import { isEditCode, isEditDoc } from './cowork';
import { PROTOCOL_VERSION } from '../shared/protocol';
import type { PresenceRoom } from './social';
import type { GroupSeat } from '../shared/groups';
import { isFallbackPage, isSeoPage, seoLookup, servePage, serveSitemap } from './seo';
import { isWasmAddress, serveAsset, serveWasm } from './assetMiss';

import type { RoomStaffAction } from './moderation';
import { JOINER_FULL_MSG, JOINER_GONE_MSG, JOINER_TAKEN_MSG, type JSeat, type OpenSeat } from './waiting';
import type { RoomCall } from './staff';
import { RelayCore, ipTag, relayQuery } from './relay';
import { notify } from './notify';
import { Ops, rustGitsOf } from './ops';
import { backupTick, backupWatch, r2Store, type BackupStore } from './mapBackup';
import { r2ReplayStore, storeFrames } from './replaysAll';
import { RelayCount, guestVoiceOn, relayDailyOf } from './voiceRelay';
import { GuestNets } from './voiceGuestNet';
import { voiceSeatedNow } from './voiceSeat';
import { callsOn } from './calls';
import { MERGE_REST_MS, planMerge } from './merge';
export { StatusWatch } from './statusWatch';
import { statusOriginOk } from './statusWatch';
import { alertChannels, healthResponse, statusResponse } from './status';
import { STATUS_LIVE } from '../shared/statusLive';
import { statusMove } from './statusMove';
import type { StatusData } from '../shared/status';

import { isHostedCode, type HostedUser } from '../shared/hosted';

import { queueRating, queueRatingsOf } from './ranks';
import { ipBan, IP_BANNED_MSG } from './ipLinks';
import { isRatedQueue, type RatedQueue } from '../shared/ranks';
import { REGIONS, REGION_LETTER, isRegion, choosePublic, regionPing, parsePings, parseRegionSet, pickRoom, setWhere, whereFrom, whereOfParams, whereParams, type Geo, type Region, type Where, type Pings } from './regions';
import { cachedGet, cacheRule, bust, cachedFile, isCachedFile, bustFile } from './edgeCache';

import { HotCache } from './hotCache';

import { PROC_ROOMS_MAX, procRoomLimit, roomCap, roomFitsN, worldMaxRooms } from './roomCap';
import { RoomDir, summaryWhy } from './roomDir';
import { HEALTH_LOOK_MS, HealthPace } from './healthPace';
import { ROOM_HOLD_MS, admitWhy, ageOf, genNext, procNow, verdict, whoIs, type Gen } from './roomLife';
import { REPORT_BEAT_MS, ROOM_BEAT_MS, ROOM_STALE_MS } from './reportPace';
import { sweepPending } from './rankedStore';
import { sweepRqLog } from './rankedQueueLog';
import { PLAY_PHASES, casualOpen, noteLeave, noteLeaves, recordCame, roomNowOf, specsOf, sweepCasualLeft } from './casualLeft';
import { isPlaceRoom, rankedUnderWay, reportDrops, seatRooms, seatsStale, strayGames, takeSeat, type SeatKind, type Seats } from './seatKinds';
import { TWO_SEATS_LIVE } from '../shared/twoSeatsLive';
/* World's own reads of every box's and Rust process's /healthz: HOSTS_HOT_MS while busy, HOSTS_IDLE_MS while nothing
   is happening (hostsTick); the Dedicated processes' sweep keeps their answers under a placement's line (procSweep,
   placeFreshAt: placeFresh.ts) */
import { HOSTS_HOT_MS, HOSTS_IDLE_MS, placeFreshAt, placeHoldQuick, procSweep, type HoldAsk } from './placeFresh';
import { PlaceRefusals, dedReasonOf, staleWhy, type DedReason, type NodeReason } from './placeRefusals';
/* why a new room did not go to a Backup place while the Backup path holds MAX_ROOMS (worker.ts backupRoom) */
const BACKUP_FULL_WHY = 'the Backup path holds MAX_ROOMS rooms';
/* the most rooms one report call is read for: a server's most (PROC_ROOMS_MAX) twice over; what reports may hold in
   the directory is bounded by roomLife.ts admitWhy, whatever a call carries */
const REPORTS_MAX = 2048;
import { directOk, mintDirect } from './directGo';
import type { DirectGo } from '../shared/joinDirect';
/* the per-network join limit's words (the Worker's JOIN_LIMIT and World's exact one, joinAdmit) */
const JOIN_LIMIT_MSG = 'Too many joins from your network. Wait a minute.';
import { hostKeyOk, hostPathOk, procHostOk, retryProof, roomHosts, signJoin, type RoomHostConfig } from './hostTicket';
import { ROOM_LOCK_FEAT, ROOM_LOCK_MSG } from './roomLock';
import { HEALTH_FRESH_MS, HostPicker, httpOf, type HostHealth } from './hostPick';
import { CAPACITY_DEFAULTS, CapacityBrake, capacityConf, type CapacityConf } from '../shared/capacity';
import { HOST_ONCE_HEADER, ONCE_PATHS, hostOnceSchema, onceGet, onceKeeps, onceName, oncePut } from './hostOnce';
import { RUST_BACK_MS, RUST_COUNT_PATHS, RUST_FIRST_READ_MS, RUST_GRACE_MS, RUST_REPORT_WAIT_MS, RUST_START_WAIT_MS, RUST_TRUST_MS, RustSent, rustAllProcs, rustProcByBase, rustChoose, rustMissing, rustMissingWhy, rustProcBase, rustProcOf, rustProcOpsId, rustProcs, rustProcKey, rustRoomsConf, rustRoomsSet, rustShare, rustStagedRead, joinMemo, rustTakes, rustLineMode, rustMapAsk, rustMiniAsk, rustWithAuto, RUST_FEAT_GROUP_LIVE, RUST_FEAT_PLAYTEST, type RustProc, type RustRoomsConf } from './rustRooms';
import { OnceLog, RUST_FINAL_FIELD, RUST_HOST_PATHS, RUST_REFUSED_WHY, RUST_ROOM_STALE_MS, rustBase, rustCallRefused, rustHealthWhy, rustMay, rustOpsId, rustPick, rustPortOf, rustTestPort, rustRefusal, rustReport, rustTestConf, type RustRoom, type RustTestConf } from './rustTest';
import { isRustRoom, rustMarkOf, RUST_MSG } from '../shared/rustTest';

import { isRoomCode, RUST_FEAT_RANKED_MATCH, RUST_FEAT_RANKED_MODES, RUST_FEAT_RANKED_OT, RUST_FEAT_RANKED_LEAD, rustCustomMapWhy, rustCustomNeeds, rustRankedNeeds, RUST_FEAT_SOFT_LIMITS, rustHangNeeds, rustMapRefusal, rustSandboxNeeds, rustFloorGap, FLOOR_GAP_COPY, floorGapRefusal, rustSandboxOn, RUST_CUSTOM_PLAYS, type CustomCodeKind, RUST_FEAT_STOMP, RUST_DEGRADE, degradeLine } from './rustCustom';
import { mapLimitProblem, portalsOver, trimToLimits } from '../shared/mapLimits';
import { Fleet } from './fleet';
import { farHome } from './farFirst';
import { MOVED_KEEP_MS, MOVE_REST_MS, moveNow, moveRoom, moveTarget, privateStays } from './backupMove';
import { CONFIG_KEEP_MS, CUSTOM_KEEP, configsToDrop, liveCodes, customOnServer, customOrderFor, kindOfQueue, placeKeep, placeShare, type PlaceKind } from './roomPlace';
import { containerFetch, containerRoute, type ContainerEnv } from './roomContainers';
import { isId } from './roomContainerPlaces';
import { TsTally, tsRefusal, tsWhy } from './tsRoomTally';
import { BACKUP_MAP_ASK, BACKUP_ELSEWHERE } from '../shared/tsRoomOffLive';
import { REGIONS_OUT_MSG } from '../shared/regionsOut';
import { chooseInSet } from './regionPick';
import { BACKUP_ACTIVE_MS, BACKUP_AWAKE_MS, BACKUP_FIRST_UP_MS, BACKUP_LINE_HEARD, backupChoose, backupOrder, backupSkips, backupKindOf, backupKinds, backupMay, backupPathOf, backupPlaceOf, backupPlaceOfHost, backupProcFor, backupProcOfPath, backupProcSelf, backupProcs, backupWs, withBackup, worldDownPlace, type BackupKind } from './rustBackup';
export { RoomHostContainer } from './roomContainers';

import { ChatCore, NO_CHAT, chatCall, remoteChatStore, type PublicChat } from './chatCore';
import { legacyChatLines } from './chat';
import { PRESENCE_SHARDS, PresenceShard, SYNC_MS, presenceCall, shardOf, type PulseIn, type PulseOut } from './presence';
import { setSocialSink } from './socialBump';
import { isRankedRoom, mergePresence, onlineCounts, type SyncAccount, type SyncGuest } from './social';
import { hasPeople } from '../shared/gamesShown';
import { cleanWho } from './gamesWho';
import { seriesSeat } from './raceSeries';

import { keyGate, keyTriesPath } from './keyTries';
import { decodeParam } from './decodeParam';
import type { PulseData } from '../shared/pulse';
import { RoomHandoff, worldShouldRestart } from './deployHandoff';
import { hostJoinQuery } from './hostJoin';
import { namedBack } from './namedBack';
import { NAMED_ASK_MS, NamedAsks, askHolder, holderRank } from './namedAsk';
import { networkOf, wakeNetOf } from '../shared/network';
import type { Waker } from '../shared/regionWake';
import { directFor, directOn, directRetryOk } from '../shared/directTls';
/* (14a's map options and a group lobby's queued maps: the degrade's rows) */
import { RUST_DEGRADE_MAP_OPTS, rustMapFeats } from './rustCustom';
/* (room-14b, big maps: a room's limits by what it reports; in their own lines for the same reason) */
import { RUST_FEAT_BIG_MAPS } from './rustCustom';

import { voiceHold, type VoiceWait } from './worldVoice';
import { capGateOpt, capHealth } from './worldCapacity';
import { lockGate, lockOn, roomOpen, takeLock } from './worldLocks';
import { evictFrom, rankedAlone, seatKindOf, seatOlder, seatRanked } from './worldSeats';
import { LIMITS, V1 } from '../shared/mapLimits';
import { hangSideFor } from '../shared/world';

/* (ROOM_CONTAINER, RUST_BACKUP, RUST_BACKUP_SIZE, RUST_BACKUP_WARM, RUST_BACKUP_SITE: Backup rooms on the Rust room in
   Cloudflare Containers, roomContainers.ts, rustBackup.ts) */
interface Env extends ContainerEnv {
  ASSETS: { fetch(req: Request): Promise<Response> };
  WORLD: DurableObjectNamespace;
  ROOMS: DurableObjectNamespace;
  /* the relay for games hosted on players' computers (relay.ts), one object per hosted game */
  RELAY?: DurableObjectNamespace;
  /* a Dedicated room's champion challenge (champObject.ts), one object per challenge room, named champ:<code> */
  CHAMP?: DurableObjectNamespace;
  /* Three Workers only: World's map checks (mapCheck.ts) in the helpers Worker; unset, GameRooms by those names */
  MAP_CHECK?: DurableObjectNamespace;
  /* Three Workers only: the game Worker itself (service binding); World reads its /__version, the version rooms run */
  GAME?: Fetcher;
  /* Three Workers only: the helpers Worker (service binding), for the cutover's checks (splitAdmin.ts) */
  HELPERS?: Fetcher;
  /* (staging) '1': verified solo runs on with SOLO_VERIFY_LIVE off (soloRuns.ts) */
  SOLO_VERIFY?: string;
  /* the forums (forum.ts, forumWorker.ts): the forum Worker's one object, "forum". The router sends /api/forum/* there
     (shared/forumsLive.ts on); World sends it account erasures and asks it for the data export (forumHome.ts) */
  FORUM?: DurableObjectNamespace;
  /* most hosted games at once (hosted.ts); default HOSTED_LIMITS.maxGames */
  MAX_HOSTED?: string;
  JOIN_LIMIT: RateLimit;
  API_LIMIT: RateLimit;
  /* most game rooms allowed at once; past it, players fill existing games and new ones wait */
  MAX_ROOMS?: string;
  /* the most of MAX_ROOMS custom and private games may hold, 0 to 1 (roomCap.ts; default 0.6) */
  MAX_PRIVATE_SHARE?: string;
  /* World's own ceiling on rooms in its directory, whatever the servers hold (roomCap.ts; default 20,000) */
  WORLD_MAX_ROOMS?: string;
  /* tagballs' own Google OAuth client ID; Google sign-in turns on when it's set */
  GOOGLE_CLIENT_ID?: string;
  ADMIN_IDS?: string;
  /* one-deploy account fix, see the World constructor */
  LINK_GOOGLE?: string;
  /* emergency off switch: "1" closes every game and shows a maintenance page (the Stripe webhook keeps working).
     Set it in the dashboard (Worker → Settings → Variables) or `wrangler.jsonc`; remove it to come back. */
  MAINTENANCE?: string;
  /* extra page origins for cookie calls and sockets (originCheck.ts originsFrom): development and the deploy chain's
     lanes only, never set in wrangler.jsonc */
  PAGE_ORIGINS?: string;
  SITE_BANNER?: string;
  /* local runs only (npm run dev:rust, scripts/league-rewards-e2e.ts), never in a deployed config: "1" makes champion
     challenges first to one cap, given to red a few seconds in (leagueChallenge.ts; tb-rooms plays the plan's test) */
  CHALLENGE_TEST?: string;
  SALES_OFF?: string;
  /* the feature spotlights off without a deploy (shared/updateNotice.ts spotsOffList): "end", "wait", "empty", "all" */
  SPOTS_OFF?: string;
  ROTATION_OFF?: string;
  DEALS_OFF?: string;
  /* deploy time, set by `npm run deploy`; lets home base notice it is running older code than the caller */
  BUILD?: string;
  /* the store (store.ts): a restricted Stripe key and the webhook signing secret, both secrets */
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  KIT_ANALYTICS_SALT?: string;
  PLUS_TIERS_STAGING?: string;
  /* desktop app builds and their latest*.yml (R2 bucket, filled by desktop/scripts/upload.sh); unset until R2 is enabled */
  DESKTOP?: R2Bucket;
  MAP_BACKUPS?: R2Bucket;
  REPLAYS?: R2Bucket;
  /* rooms on our own Node boxes: {"wnam": "wss://rooms-west.tagballs.example"} (a variable)
     puts that region's public rooms there; ROOM_HOST_KEY (a secret, the same as the box's) signs joins and lets the box
     call World. Either missing: every room on Cloudflare, as before. */
  ROOM_HOSTS?: string;
  /* the Rust test room: one tb-rooms process, reached only through a
     marked link; a variable, JSON, {"url":"wss://rooms-west.tagballs.example","port":8890,"region":"wnam","code":"..."}.
     Unset: off. Needs ROOM_HOST_KEY. */
  RUST_TEST_ROOM?: string;
  RUST_ROOMS?: string;
  CAPACITY_WEIGHTED?: string;
  /* the measured brake under the weighted rule (shared/capacity.ts CapacityBrake): unset or anything but "0" / "off": on,
     each Rust process stops taking new rooms while its own CPU or ticks late (window means) say so; "0": the count alone */
  CAPACITY_MEASURED?: string;
  ROOM_HOST_KEY?: string;
  CF_DNS_TOKEN?: string;
  CF_DNS_ZONE?: string;
  /* "1": player search from the suffix index (nameSearch.ts); World fills it in the background the first time */
  TAGBALLS_NAME_SEARCH?: string;
  GIT?: string;
  RUST_GITS?: string;
  /* the deploy note (`npm run deploy` sets it, scripts/lib/deployNote.mjs): the admin Deploys view (deployLog.ts) */
  DEPLOY?: string;
  /* team voice chat: Cloudflare Realtime TURN's key id and API token (secrets), or
     VOICE_ICE, a JSON list of other TURN servers (a secret). Without them voice uses public STUN only. */
  TURN_KEY_ID?: string;
  TURN_KEY_API_TOKEN?: string;
  VOICE_ICE?: string;
  /* the voice relay's daily budget in credentials (voiceRelay.ts relayDailyOf; a var in wrangler.jsonc: 5000, staging
     500): past it public STUN only; unset or 0 is no limit */
  VOICE_RELAY_DAILY?: string;
  /* guests listen to game voice through the relay (voiceRelay.ts guestVoiceOn, api.ts guestIce; a var, changed without
     a deploy): unset is on; "off" stops new guests from listening */
  VOICE_GUESTS?: string;
  /* voice calls with chosen friends (calls.ts callsOn; a var, changed without a deploy): unset is on; "off" turns them off */
  VOICE_CALLS?: string;
  /* the relay for group calls of 3 to 5 (calls.ts; a var, changed without a deploy): unset is on; "off" leaves group
     calls to the pairs that connect directly (a call of two never uses the relay, whatever this says) */
  VOICE_CALL_RELAY?: string;
  /* Web Push for reminders (webpush.ts): the VAPID public key and the private key as a JWK (secrets); both are
     made and stored by scripts/vapid-setup.mjs. Without them reminders reach the bell only. */
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_JWK?: string;
  SES_REGION?: string;
  SES_ACCESS_KEY_ID?: string;
  SES_SECRET_ACCESS_KEY?: string;
  SES_CONFIG_SET?: string;
  SES_SNS_TOPIC?: string;
  RESEND_API_KEY?: string;
  RESEND_WEBHOOK_SECRET?: string;
  EMAIL_FROM?: string;
  EMAIL_POSTAL?: string;
  EMAIL_REPLY_TO?: string;
  EMAIL_UNSUB_MAILTO?: string;
  /* the running version's id and tag (wrangler.jsonc version_metadata); ops.ts notes each deploy */
  CF_VERSION_METADATA?: { id: string; tag: string; timestamp?: string };
  STAGING?: string;
  /* the deploy script's key for scheduling update notices (updates.ts); a secret: `wrangler secret put DEPLOY_KEY` */
  DEPLOY_KEY?: string;
  OPS_KEY?: string;
  SUMMARY_TOKEN?: string;
  OPS_ALERT_WEBHOOK?: string;
  /* the status checker: one object, its alarm every minute; GET /api/status reads it */
  STATUS?: DurableObjectNamespace;
  STATUS_NOTES?: StatusNotesHooks;
  /* its alerts (status.ts alertChannels): OPS_ALERT_WEBHOOK above (Discord) and an ntfy topic's URL, with NTFY_TOKEN when
     the topic needs one; secrets, each optional */
  NTFY_URL?: string;
  NTFY_TOKEN?: string;
  /* presence off World (presence.ts): PRESENCE_SHARDS objects answering the combined poll */
  PRESENCE?: DurableObjectNamespace;
  /* global chat's lines (chatCore.ts): one object */
  CHAT?: DurableObjectNamespace;
}

/* Answers a WebSocket with one error message and closes it, so the game can show why. */
const MAINTENANCE_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>TagBalls</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0b0f1a;color:#eef2fa;font:16px/1.5 system-ui,sans-serif;text-align:center;padding:24px}
.b{display:flex;gap:6px;justify-content:center;margin-bottom:18px}.b i{width:26px;height:26px;border-radius:50%;background:#ff4d6d}.b i+i{background:#3fa7ff}
h1{margin:0 0 6px;font-size:26px}p{margin:0;color:#9aa6bb}</style></head>
<body><div><div class="b"><i></i><i></i></div><h1>Down for maintenance</h1><p>TagBalls is back soon.</p></div></body></html>`;

/* A join for a region whose public rooms run on our own box (hostTicket.ts): one {t:'goto'} message with the box's
   address and a signed ticket for the room World picked, then the socket closes and the page connects there. */
/* (boot: a Backup place starting for this join, rustBackup.ts: the page says "Starting a Backup Server" until the room's
   first message, game/joinWait.tsx; `at`, the room's region, for the line under it while that region's Dedicated server
   boots) */
/* (note: a degraded game's one line for the page, World's degrade) */
/* (proc: the process World placed it on, its answer's `proc`, hostTicket.ts ticketProc: the ticket names it, or the port
   alone from the address, so a server refuses a ticket meant for another process: ROLL-FIX W1) */
async function gotoRoomHost(env: Env, req: Request, url: URL, base: string, room: string, region: string, matched: boolean, far?: { home: Region; starting: boolean; eta: number }, boot = false, note?: string, proc?: unknown, direct?: unknown, retryOk = false) {
  const cookie = req.headers.get('cookie');
  const user = cookie
    ? (((await callWorld(env, `https://world/__internal/user?room=${encodeURIComponent(room)}&base=${encodeURIComponent(base)}`, { headers: { cookie } }).then((r) => (r.ok ? r.json() : null)).catch(() => null)) as { user?: UserLite | null } | null)?.user ?? null)
    : null;
  /* (one use, and the network it was asked from: the box refuses a copy, hostTicket.ts nonce and net) */
  const { t: ticket, nonce } = await signJoin(env.ROOM_HOST_KEY!, { room, region, user, matched, ip: req.headers.get('cf-connecting-ip'), proc, base }, Date.now());
  /* (the page's join words, spectate among them: hostJoin.ts) */
  const q = hostJoinQuery(url, ticket);
  const pair = new WebSocketPair();
  const server = pair[1];
  server.accept();
  /* (its own TLS port or its gate name on the same server: directOn) */
  const via = directOn(direct, base) ? `${direct}/ws?${q}` : undefined;
  if (!via && /^wss:\/\/[a-z0-9.-]+(:\d+)?\/p\/\d{2,5}$/.test(base)) {
    server.send(JSON.stringify({ t: 'error', msg: 'That server is not taking players right now. Try again.' }));
    server.close(1013, 'busy');
    return new Response(null, { status: 101, webSocket: pair[0] });
  }
  /* (retry: the ticket's retry proof, hostTicket.ts retryProof, beside the address and never in it: the page sends it on
     its second dial of the same address after a first that did not open; only for a process that takes it on its TLS
     port, shared/directTls.ts TLS_RETRY_FEAT: an older one refuses that dial, and the page goes back to World) */
  const retry = via && retryOk ? await retryProof(env.ROOM_HOST_KEY!, nonce) : undefined;
  server.send(JSON.stringify({ t: 'goto', url: via ?? `${base}/ws?${q}`, ...(retry ? { retry } : {}), ...(far ? { far: { ...far, at: region } } : {}), ...(boot ? { boot: true, at: region } : {}), ...(note ? { note: note.slice(0, 320) } : {}) }));
  server.close(1000, 'goto');
  return new Response(null, { status: 101, webSocket: pair[0] });
}

/* (the Rust test room's refused calls, each path logged once per isolate: rustTest.ts rustRefusal) */
const rustRefusedLog = new OnceLog();
/* A room box calling World (hostTicket.ts HOST_PATHS), with the shared key */
async function hostCall(req: Request, env: Env, path: string, search: string) {
  /* (a Rust room is told retrying can't help, rustTest.ts RUST_FINAL_FIELD; a Node room reads only the status) */
  if (!hostKeyOk(req.headers.get('x-tb-host-key'), env.ROOM_HOST_KEY) || !hostPathOk(path)) {
    /* (a wrong key may be a key rotation in progress: not final; a path no room may call: final) */
    const keyOk = hostKeyOk(req.headers.get('x-tb-host-key'), env.ROOM_HOST_KEY);
    return req.headers.get('x-tb-runs') === 'rust' ? Response.json({ refused: 'host', why: keyOk ? RUST_REFUSED_WHY.path : RUST_REFUSED_WHY.key, ...(keyOk ? { [RUST_FINAL_FIELD]: true } : {}) }, { status: 403, headers: { 'cache-control': 'no-store' } }) : new Response('Not allowed.', { status: 403 });
  }
  /* the Rust test room's calls, marked by tb-rooms (server-rs worldcalls.rs): the rooms list, ops minutes, seats and
     the saved rotation only, and World told they're its (rustTest.ts RUST_HOST_PATHS); anything else is refused here,
     before World, with why (rustRefusal), logged once a path */
  const rust = req.headers.get('x-tb-runs') === 'rust';
  /* (every game server says so: a call without it would pass the checks below unasked) */
  if (!rust) return new Response('Not allowed.', { status: 403 });
  /* (a write from a Rust room World placed for real, rustRooms.ts: naming its room, to World, which takes it only when
     that room's process records and rates games, rustCountWhy; a test room's never) */
  const room = rust && RUST_COUNT_PATHS.has(path) ? new URLSearchParams(search).get('room') ?? '' : '';
  /* (a public room's name, or a custom game's code: rustCustom.ts) */
  const named = !!room && (/^pub-[a-z]+-[a-z0-9]+-[a-z0-9_-]{1,60}$/.test(room) || isRoomCode(room));
  /* (RUST_ROOMS readable, or a Backup place on: rustBackup.ts, its rooms World's Rust rooms too) */
  const placed = rustRoomsSet(env.RUST_ROOMS) || backupProcs(env.RUST_BACKUP, !!env.ROOM_CONTAINER).length > 0;
  const counted = named && !isRustRoom(room) && placed;
  /* (and the reads a Rust room World placed makes: a custom game's setup, a map by id, a group member's seat) */
  const staged = rust && rustStagedRead(path) && placed;
  if (rust && !RUST_HOST_PATHS.has(path) && !counted && !staged) {
    /* which, and whether a retry can help (rustTest.ts RUST_FINAL_FIELD): a test room's write, a write that never
       counts, any write while RUST_ROOMS isn't set (then the only Rust process is the unrated test room: rollback is
       share 0, never deleting the setting), or one naming no public room: never (final); a public room's counted
       write while RUST_ROOMS is set but unreadable: once it's fixed (not final) */
    const no = !RUST_COUNT_PATHS.has(path) || (room && isRustRoom(room)) || (!env.RUST_ROOMS && !placed) ? rustRefusal(path)
      : !named ? rustRefusal(path, RUST_REFUSED_WHY.noRoom)
      : rustRefusal(path, RUST_REFUSED_WHY.unreadable, false);
    rustRefusedLog.note(no.body.refused as string, no.log);
    return Response.json(no.body, { status: no.status, headers: { 'cache-control': 'no-store' } });
  }
  /* (a game's frames file, replaysAll.ts: binary, at most GAME_REPLAY_MAX_BYTES, refused here while REPLAYS_ALL_LIVE is off) */
  if (path === 'replay') {
    return Response.json({ ok: false, why: 'off' }, { headers: { 'cache-control': 'no-store' } });
  }
  const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : await req.text();
  /* (a write the room named to be saved once, hostOnce.ts: the name goes on to World) */
  const once = onceName(req.headers.get(HOST_ONCE_HEADER));
  return callWorld(env, `https://world/__internal/${path}${search}`, { method: req.method, body, headers: { 'content-type': 'application/json', ...(rust ? { 'x-tb-rust': '1' } : {}), ...(once ? { [HOST_ONCE_HEADER]: once } : {}) } });
}

/* A join with the Rust test room's marker (?rust=, shared/rustTest.ts): World says which of its rooms (rust-join), or
   why not, and the page goes there with a ticket; never a normal game under the marker. cf=1: the page couldn't reach
   it (or it closed before its first message: full, maintenance), so the page is told, not sent to Cloud. */
async function rustJoin(env: Env, req: Request, url: URL, ip: string, mark: string | null) {
  if (!env.ROOM_HOST_KEY || !rustTestConf(env.RUST_TEST_ROOM)) return refuse(RUST_MSG.off);
  if (!mark) return refuse(RUST_MSG.invite);
  if (url.searchParams.get('cf') === '1') {
    const why = url.searchParams.get('cfwhy');
    return refuse(why && /^[\w .()-]{1,60}$/.test(why) ? `${RUST_MSG.unreached.slice(0, -1)} (${why.trim()}).` : RUST_MSG.unreached);
  }
  const q = new URLSearchParams({ ip, rust: mark });
  const asked = url.searchParams.get('room');
  if (asked && isRustRoom(asked)) q.set('room', asked);
  const cookie = req.headers.get('cookie');
  const m = (await callWorld(env, `https://world/__internal/rust-join?${q}`, { headers: cookie ? { cookie } : {} })
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null)) as { room?: string; host?: string; region?: string; refused?: string; proc?: unknown; direct?: string; retryOk?: boolean } | null;
  if (!m) return refuse('Could not reach the server. Try again.');
  if (m.refused) return refuse(m.refused);
  if (!m.room || !isRustRoom(m.room) || !m.host || !/^wss?:\/\/[a-z0-9.-]+(:\d+)?\/p\/\d{2,5}$/.test(m.host) || !isRegion(m.region)) return refuse(RUST_MSG.down);
  return gotoRoomHost(env, req, url, m.host, m.room, m.region, false, undefined, false, undefined, m.proc, m.direct, m.retryOk === true);
}

/* a challenge's plan as config/<code> gives it: a Rust room's copy without the champion's code (it thinks on the
   site, champRunner.ts, which reads this same answer without the mark) */
function challengeCfg(raw: string, rust: boolean) {
  const p = JSON.parse(raw) as Record<string, unknown>;
  if (rust) delete p.code;
  return p;
}

function hostState(req: Request, env: Env) {
  if (!hostKeyOk(req.headers.get('x-tb-host-key'), env.ROOM_HOST_KEY)) return new Response('Not allowed.', { status: 403 });
  return Response.json({ maintenance: env.MAINTENANCE === '1', msg: MAINTENANCE_MSG, git: env.GIT ?? null, proto: PROTOCOL_VERSION }, { headers: { 'cache-control': 'no-store' } });
}

/* A map as a Rust room gets it by id (World's map/<id>, and the gate's checks of a group's list, ticked maps and queue):
   one published before the map limits (shared/mapLimits.ts) over a hard limit is Harbor, as the Node room played it;
   over the portal limits, the extra pieces left out (trimToLimits); over another soft limit, whole for a build that
   plays it (soft: map/<id>?soft=1, server-rs custom-soft-limits), else the extra pieces left out, its name ending
   "(fewer pieces)" (tsoff8c-94b). Judged by the limits the asking room holds: the raised ones for a build that says
   big=1 (server-rs big-maps), else the ones before it (mapLimits.ts V1), and over any of those never whole, soft=1 or
   not: such a build took a map over V1's soft limits whole, and one the raised limits allow stalled it */
function servedMap<T>(def: T, soft: boolean, big = false): T {
  const d = def as unknown as MapDef | null;
  if (!d || typeof d !== 'object' || BUILTIN_BY_ID[d.id]) return def;
  const lim = big ? LIMITS : V1;
  const p = mapLimitProblem(d, lim);
  if (!p) return def;
  if (p.hard) return (BUILTIN_BY_ID.harbor as unknown as T) ?? def;
  if (big && soft && !portalsOver(d, lim)) return def;
  /* (its name says so wherever the room shows it, a lobby's list or vote too: no hidden change) */
  const t = trimToLimits(d, lim);
  return { ...t, name: `${String(d.name ?? '').slice(0, 25)} (fewer pieces)` } as unknown as T;
}
/* a code with no game (World's answer, TS-OFF stage 8; the relay's own words) */
const NO_GAME_MSG = HANG_NO_GAME_MSG;
/* a game no server or place could take (the router's own last word; World's tsRefusal says why when it answers) */
const NO_SERVER_MSG = 'No server could take this game right now. Try again in a minute.';
/* a game by code while World doesn't answer (its setup is World's) */
const WORLD_DOWN_MSG = 'Could not reach the server. Try again in a minute.';
function refuse(msg: string, more?: { need: string }) {
  const pair = new WebSocketPair();
  const server = pair[1];
  server.accept();
  server.send(JSON.stringify({ t: 'error', msg, ...more }));
  server.close(1013, 'busy');
  return new Response(null, { status: 101, webSocket: pair[0] });
}

/* ---------- regions ---------- */

const LETTER = REGION_LETTER;
const regionOfRoom = (name: string): Region => {
  const r = name.split('-')[1];
  return isRegion(r) ? r : 'wnam';
};

/* changes and lastId as node:sqlite gives them (doSql.ts) */
const NO_BOXES: readonly never[] = Object.freeze([]);
const sqlFor = (ctx: DurableObjectState): Sql => doSql(ctx.storage.sql, (fn) => ctx.storage.transactionSync(fn));

/* a Casual joiner room's first map (JOINER2_LIVE): one of its line's rotation, or on Capture's line (the flag lines
   folded into one, shared/maps lineOf) a neutral flag map of the nf rotation, which the line's base carries in its
   catalog (every mode: server-rs/tools/move-check.ts) */
const joinerMapOk = (line: string, id: string) => rustMapAsk(line, id) || (line === 'ctf' && (rotationFor('nf') as readonly string[]).includes(id));

/* ---------- World: accounts, directory, matchmaking ---------- */

interface DirEntry extends RoomSummary {
  at: number;
  /* the room host it reports from (roomHost.ts HOST_ID), 'new' for a room match just named; unset: a Durable Object */
  host?: string;
  /* on a room box: the process it runs in (its port, the /p/<port> of its address) and whether that process is finishing
     its games for a rolling deploy (Quick Play doesn't send people there) */
  port?: number;
  drain?: boolean;
  /* placed on a Rust process (rustRooms.ts): its address from RUST_ROOMS, Quick Play fills it only while its line's
     share there is above 0, and its writes count only once its process records and rates games */
  rust?: true;
  backup?: true;
  /* its host and port are the ones its process reported for it (a report, or a roll's `moved` from that process), not
     only where World placed it: a join ticket may name them (ROLL-FIX W1), and a lock holds while it's open (W3) */
  heard?: true;
  /* (memory only, roomLife.ts) handed: a roll's `moved` report put it on the pair's other port, whose process has not
     reported it yet; boot: the run of its process its report named (server-rs feat reports-boot; absent before it) */
  handed?: number;
  boot?: string;
}

export class World extends DurableObject<Env> {
  api: Api;
  sql: Sql;
  /* (indexed for Quick Play and the room ceiling, roomDir.ts: the rooms a join may take by line, the counts, the stale
     heap; the bucket test is the part of match's filter that does not change in place) */
  dir = RoomDir.make<DirEntry>({
    /* (what may enter, whatever writes it: roomLife.ts admitWhy) */
    admit: (a) => admitWhy({ ...a, worldMax: worldMaxRooms(this.env.WORLD_MAX_ROOMS), procLimit: a.owner === null ? 0 : this.procLimitOf(a.owner) }),
    /* (the server a room is on, for what one server's reports may add and for the rooms of a run that ended: procAnswer) */
    owner: (e) => (typeof e.host === 'string' && e.host !== 'new' ? `${e.host}:${typeof e.port === 'number' ? e.port : ''}` : null),
    open: (e) => !e.custom && !isJoinerRoom(e.id) && e.v === PROTOCOL_VERSION && e.phase !== 'ended' && e.humans < e.teamSize * 2,
    cloud: (e) => e.backup === true,
  });
  /* which accounts are in which room, for friends' presence; from the same reports */
  seats = new Map<string, PresenceRoom & { at: number }>();
  /* the ranked queue (shared/rankedQueue.ts, only when on): each ranked room's phase and when it ends, from its last
     report; at: when World heard it; endedAt: when World first heard it at its end screen. Dropped once World no longer
     holds the room; a report older than RANKED_QUEUE.clockStaleMs is never read and is pruned. Memory only, at most
     about one entry a ranked game (256); empty after a restart: no holds until rooms report again */
  private rkClock = new Map<string, { phase?: string; ends?: number; at: number; endedAt?: number }>();
  /* the rooms each account joined last, one of each kind (seatKinds.ts: a place and a game): `at` its room's stamp (that
     server's clock), `got` when World heard it */
  lastSeat = new Map<number, Seats>();
  /* the network each guest browser id joined from (voiceGuestNet.ts: voice relay credentials only from there) */
  private guestNets = new GuestNets();
  joinTickets = new Map<number, Map<string, { seq: number; base: string }>>();
  private ticketSeq = 0;

  /* World's map checks (mapCheck.ts): the helpers Worker's MapCheck objects, or (one Worker) GameRooms by those names */
  private mapCheck(name: 'daily-check' | 'quality-check') {
    const ns = this.env.MAP_CHECK ?? this.env.ROOMS;
    return ns.get(ns.idFromName(name));
  }

  /* The game Worker's version (three Workers: its /__version through the GAME service binding), read at most every
     10 s while rooms call. World answers a game room's calls with it (x-tb-ver), so rooms hand off when the game Worker
     is deployed and never when only the site is (deployHandoff.ts). Unknown (no answer yet): no version is sent, and
     rooms keep running. */
  private game: (WorkerVersion & { at: number }) | null = null;
  private gameAsked = 0;
  private gameVersion(): WorkerVersion | null {
    const g = this.env.GAME;
    if (g && Date.now() - this.gameAsked >= 10_000) {
      this.gameAsked = Date.now();
      void g.fetch('https://game/__version', { signal: AbortSignal.timeout(5000) })
        .then((r) => (r.ok ? (r.json() as Promise<WorkerVersion>) : null))
        .then((v) => {
          if (!v || typeof v.ver !== 'string') return;
          this.game = { ...v, at: Date.now() };
          /* (the Deploys view: a memory check unless the game Worker's build changed) */
          try {
          } catch {
            /* never breaks a call */
          }
        })
        .catch(() => {});
    }
    /* (an answer older than a minute: not trusted) */
    return this.game && Date.now() - this.game.at < 60_000 ? this.game : null;
  }

  
  private hostRaw: string | undefined = undefined;
  private hostConf: RoomHostConfig = roomHosts(undefined);
  private hostCfg() {
    if (this.hostRaw !== this.env.ROOM_HOSTS) {
      this.hostRaw = this.env.ROOM_HOSTS;
      this.hostConf = roomHosts(this.env.ROOM_HOSTS);
    }
    return this.fleet.regions(this.hostConf);
  }
  private ctlFetch = (u: string, i: RequestInit = {}) => this.fleet.fetch(u, i, (a, b) => containerFetch(this.env, a, b));
  private hosts = new HostPicker((u, i) => this.ctlFetch(u, i), Date.now, (h) => {
    this.ops.hostHealth(h, { git: this.gameVersion()?.git ?? this.env.GIT, proto: PROTOCOL_VERSION }, isId(h.id) ? 'backup' : 'dedicated');
    this.deployRoom(h);
  });
  private fleet = new Fleet();
  private hostsAskedAt = 0;
  /* Where players are (whereStats.ts recordPeak): when the most-at-once was last noted */
  private peakAt = 0;
  /* new rooms whose box World is picking: joins to them wait for it (match) */
  private placing = new Map<string, Promise<void>>();
  private hostsHotAt = 0;
  /* (the staged Rust processes' reads, each at its own phase of the sweep under its own time limit: healthPace.ts) */
  private hostsPace = new HealthPace();
  private hostsLookAt = 0;
  private hostsTick() {
    if (!this.env.ROOM_HOST_KEY) return;
    const now = Date.now();
    if (now - this.hostsLookAt < HEALTH_LOOK_MS) return;
    this.hostsLookAt = now;
    const hot = now - this.hostsHotAt <= 120_000 || this.placing.size > 0 || this.peopleIn(now);
    const sweep = hot ? HOSTS_HOT_MS : HOSTS_IDLE_MS;
    const swept = now - this.hostsAskedAt >= sweep;
    if (swept) {
      this.hostsAskedAt = now;
      void this.hosts.checkAll(this.hostCfg().regions, 8_000).catch(() => {});
      const rc = this.rustCfg();
      if (rc) for (const port of rc.ports) void this.rustHosts.check(rustBase(rc, port), rc.region, 8_000).catch(() => {});
    }
    /* (and the staged Rust processes, rustRooms.ts) */
    /* (kept warm for placing: a read allowed a far front's cold TLS, rustHealthFor) */
    const active = this.backupActive();
    const paced = new Map<string, { p: RustProc; region: string }>();
    const known = swept ? new Set<string>() : null;
    for (const p of rustAllProcs(this.rustRoomsCfg())) {
      /* (when each was last in RUST_ROOMS: its rooms keep counting RUST_GRACE_MS after it's taken out, rustCountWhy) */
      this.rustSeen.set(`${p.id}:${p.port}`, { p, at: now });
      known?.add(`${p.id}:${p.port}`);
      if (p.backup && !active.has(p.id)) continue;
      if (p.backup) {
        if (swept) void this.rustProcHosts.check(rustProcBase(p), p.region, 8_000, RUST_FIRST_READ_MS).catch(() => {});
      } else if (!paced.has(rustProcBase(p))) paced.set(rustProcBase(p), { p, region: p.region ?? 'wnam' });
    }
    /* (a process taken out of RUST_ROOMS leaves the last-report map with it: roomHold reads it only for listed ones) */
    if (known) for (const k of this.procHeard.keys()) if (!known.has(k)) this.procHeard.delete(k);
    /* (each read at its own phase under its own time limit, healthPace.ts: none waits behind another; every answer goes
       through procAnswer, which takes the rooms of a run that ended out) */
    /* (their sweep keeps every answering process under a placement's line, idle too: placeFresh.ts procSweep) */
    this.hostsPace.look([...paced.keys()], now, procSweep(hot), (base, ms, again) => this.rustProcHosts.check(base, paced.get(base)!.region, again ? 0 : HEALTH_FRESH_MS, ms));
  }
  /* is anyone in a room heard in the last ROOM_STALE_MS (the sweep's 10 s pace while so): a walk of the directory at most
     every 10 s, not on every look */
  private peopleAt = 0;
  private peopleWas = false;
  private peopleIn(now: number) {
    if (now - this.peopleAt < 10_000 && now >= this.peopleAt) return this.peopleWas;
    this.peopleAt = now;
    this.peopleWas = false;
    for (const e of this.dir.values()) if (e.humans > 0 && now - e.at <= ROOM_STALE_MS) return (this.peopleWas = true);
    return false;
  }
  /* Each listed process's run, from its /healthz answers alone (roomLife.ts genNext), and on every good answer the
     rooms World holds for it that are proven of an earlier run leave the directory at once (whoIs 'old': the process
     restarted; never by a room count, an uptime or a drain). Called for every answer, paced or a placement's own read. */
  private procGen = new Map<string, Gen>();
  private oldDropped = 0;
  private procAnswer(p: RustProc, h: HostHealth) {
    const key = `${p.id}:${p.port}`;
    const g = genNext(this.procGen.get(key), h);
    if (g) this.procGen.set(key, g);
    else this.procGen.delete(key);
    if (g && h.ok) this.dropOld(key);
  }
  private dropOld(key: string) {
    const g = this.procGen.get(key);
    if (!g) return;
    let n = 0;
    for (const id of this.dir.ownedIds(key)) {
      const e = this.dir.get(id);
      if (!e?.rust || whoIs(e, g) !== 'old') continue;
      this.dropRoom(id);
      n++;
    }
    if (!n) return;
    this.oldDropped += n;
    this.rustNote(`old-run:${key}`, `${n} rooms of ${key} left the rooms list: the process restarted since it reported them (${this.oldDropped} since World started)`);
  }
  /* a room out of the directory that sent no gone report: its seats and its joiner holds with it */
  private dropRoom(id: string) {
    this.dir.delete(id);
    this.seats.delete(id);
    if (isJoinerRoom(id)) this.api.waiting.jClosed(id);
  }
  /* a room's verdict now (roomLife.ts verdict: the state table), for a Rust room on a listed process; null otherwise */
  private lifeOf(e: DirEntry, p: RustProc | null | undefined, now: number) {
    if (!p || !e.rust || typeof e.host !== 'string' || typeof e.port !== 'number') return null;
    const key = `${e.host}:${e.port}`;
    return verdict(whoIs(e, this.procGen.get(key)), procNow(this.rustProcHosts.get(rustProcBase(p)), p.drain === true, now), ageOf(e, this.procHeard.get(key), now));
  }
  /* the most rooms a server's reports may hold here (roomCap.ts procRoomLimit, from its last good answer's max) */
  private procLimitOf(owner: string): number {
    const i = owner.lastIndexOf(':');
    const p = i > 0 ? rustProcOf(this.rustRoomsCfg(), owner.slice(0, i), Number(owner.slice(i + 1))) : null;
    return procRoomLimit(p ? this.rustProcHosts.lastGood(rustProcBase(p))?.max ?? null : null);
  }
  private rustRaw: string | undefined = undefined;
  private rustConf: RustTestConf | null = null;
  private rustCfg(): RustTestConf | null {
    if (!this.env.ROOM_HOST_KEY) return null;
    if (this.rustRaw !== this.env.RUST_TEST_ROOM) {
      this.rustRaw = this.env.RUST_TEST_ROOM;
      this.rustConf = rustTestConf(this.env.RUST_TEST_ROOM);
    }
    return this.rustConf;
  }
  private rustHosts = new HostPicker((u, i) => fetch(u, i), Date.now, (h) => {
    const rc = this.rustConf;
    if (rc && h.ok) this.ops.hostHealth({ ...h, id: rustOpsId(rc, rustPortOf(h.url) ?? rc.port) }, { git: this.gameVersion()?.git ?? this.env.GIT, proto: PROTOCOL_VERSION, gits: rustGitsOf(this.env.RUST_GITS) }, 'dedicated' /* a tb-rooms process on our own rented box (a wss URL, never a container place) */);
    if (rc && h.ok) this.deployRoom({ ...h, runsOn: 'rust' }, rustOpsId(rc, rustPortOf(h.url) ?? rc.port));
  });
  private rustDir = new Map<string, RustRoom>();
  private rustSeq = 0;
  /* (World's refusals to the test room, each logged once a run: rustTest.ts) */
  private rustRefused = new OnceLog();
  private rustRoomsRaw: string | undefined = undefined;
  private rustRoomsBase: RustRoomsConf | null = null;
  private rustRoomsConf: RustRoomsConf | null = null;
  private rustAutoKey: string | null = null;
  rustRoomsCfg(): RustRoomsConf | null {
    if (this.cfgHold) return this.cfgHold;
    if (!this.env.ROOM_HOST_KEY) return null;
    if (this.rustRoomsRaw !== this.env.RUST_ROOMS) {
      this.rustRoomsRaw = this.env.RUST_ROOMS;
      this.rustRoomsBase = rustRoomsConf(this.env.RUST_ROOMS);
      this.rustRoomsAuto = !!this.rustRoomsBase && Object.values(this.rustRoomsBase.regions).some((v) => v?.auto);
      this.rustAutoKey = null;
      this.rustAutoBoxes = null;
      if (this.env.RUST_ROOMS && !this.rustRoomsBase) this.ops.hostNote('RUST_ROOMS is set but unreadable: every new room goes to Node');
      else if (this.rustRoomsBase?.waiting.length) this.ops.hostNote(`RUST_ROOMS kinds not taken until their stage: ${this.rustRoomsBase.waiting.join(', ')}`);
    }
    const base = this.rustRoomsBase;
    const auto = !joinMemo() ? !!base && Object.values(base.regions).some((v) => v?.auto) : this.rustRoomsAuto;
    const boxes = NO_BOXES;
    /* (and the Backup places' processes, rustBackup.ts: RUST_BACKUP with the binding) */
    const bk = this.env.ROOM_CONTAINER ? this.env.RUST_BACKUP ?? '' : '';
    if (boxes !== this.rustAutoBoxes || bk !== this.rustAutoBk) {
      this.rustAutoBoxes = boxes;
      this.rustAutoBk = bk;
      const key = JSON.stringify([boxes, bk]);
      if (key !== this.rustAutoKey) {
        this.rustAutoKey = key;
        this.rustRoomsConf = withBackup(base ? rustWithAuto(base, boxes) : null, backupProcs(bk, !!bk));
      }
    }
    return this.rustRoomsConf;
  }
  private rustAutoBoxes: readonly unknown[] | null = null;
  private rustRoomsAuto = false;
  private rustAutoBk: string | null = null;
  rustProcHosts = new HostPicker((u, i) => this.ctlFetch(u, i), Date.now, (h) => {
    const p = rustProcByBase(this.rustRoomsConf, h.url);
    if (p && h.ok) this.ops.hostHealth({ ...h, id: rustProcOpsId(p) }, { git: this.gameVersion()?.git ?? this.env.GIT, proto: PROTOCOL_VERSION, gits: rustGitsOf(this.env.RUST_GITS) }, p.backup ? 'backup' : 'dedicated');
    if (p && h.ok) this.deployRoom({ ...h, runsOn: 'rust' }, rustProcOpsId(p));
    /* (each answer of a Dedicated process feeds its measured brake, shared/capacity.ts CapacityBrake) */
    if (p && h.ok && !p.backup) this.capBrake.note(h.url, capHealth(this, p.id, h), this.capConf() ?? CAPACITY_DEFAULTS);
    if (p && !p.backup) (this.procAnswer(p, h), this.holdKick());
  });
  /* each Dedicated Rust process's measured brake (CAPACITY_MEASURED), keyed by its address */
  capBrake = new CapacityBrake();
  private rustSent = new RustSent();
  /* what no Rust room could take and why: the reason noted for a room or code while this join placed it (tsNote), read once when the answer has no
     room address (tsSeen) */
  private tsTally = new TsTally();
  private placeTally = new PlaceRefusals();
    private rustNowWhy: DedReason = 'other';
  private boxNowWhy: NodeReason = 'off';
  private tsWhyOf = new Map<string, string>();
  private tsNote(id: string, why: string) {
    if (this.tsWhyOf.size > 500) this.tsWhyOf.clear();
    this.tsWhyOf.set(id, why);
  }
  /* (the plain refusal, the room never listed: the TypeScript Backup room is gone, TS-OFF stage 8) */
  private tsSeen<T extends Record<string, unknown>>(res: T, dflt: string): T | { refused: string } {
    if (typeof res.room !== 'string' || res.refused || res.full) return res;
    if (res.host) return this.withNote(res, res.room);
    const why = this.tsWhyOf.get(res.room) ?? dflt;
    this.tsWhyOf.delete(res.room);
    const reason = this.tsTally.count(why, res.room.startsWith('pub-') ? res.room.split('-')[1] ?? '?' : regionOfCode(res.room));
    /* (a code with no game: told so, as the room would; not a game, so never a room: TS-OFF stage 8) */
    if (reason === 'no-game') return { refused: NO_GAME_MSG };
    const e = this.dir.get(res.room);
    if (e && (!e.host || e.host === 'new') && !e.rust) this.dir.delete(res.room);
    return { refused: tsRefusal(reason) };
  }
  private degraded = new Map<string, { note: string; at: number }>();
  private degrade(code: string, note: string) {
    if (this.degraded.size >= 500) this.degraded.delete(this.degraded.keys().next().value!);
    /* (a second change to the same game in this placing, e.g. Harbor and then a far server: both lines, once each) */
    const prev = this.degraded.get(code);
    const both = prev && Date.now() - prev.at < 60_000 && !prev.note.includes(note) ? `${prev.note} ${note}` : prev && Date.now() - prev.at < 60_000 ? prev.note : note;
    this.degraded.set(code, { note: both, at: Date.now() });
    this.rustNote(`degrade:${code}`, `${code} opened on a Rust room with a setting changed: ${note}`);
  }
  private withNote<T extends Record<string, unknown>>(res: T, code: string): T {
    const d = this.degraded.get(code);
    if (!d) return res;
    if (Date.now() - d.at > 3_600_000) return (this.degraded.delete(code), res);
    return { ...res, note: d.note };
  }
  /* a room World made for the waiting line, bot games gathered or a group that no Rust room could take: counted, not
     made (null: the caller's "no room") */
  private tsMade(id: string, why: string, region: string): string | null {
    this.tsTally.count(why, region);
    this.dir.delete(id);
    return null;
  }
  private rustNoteAt = new Map<string, number>();
  rustNote(key: string, text: string) {
    const now = Date.now();
    if (now - (this.rustNoteAt.get(key) ?? -Infinity) < 60_000) return;
    if (this.rustNoteAt.size > 100) this.rustNoteAt.clear();
    this.rustNoteAt.set(key, now);
    this.ops.hostNote(text);
  }
  /* a new public room's Rust processes when this join's room may go there (kind, line, region, share, the player's
     draw), else null: synchronous, so a join that won't go to Rust takes exactly the path it took before */
  private rustLineFor(queue: Queue): Queue {
    return queue === 'any' ? 'ctf' : queue;
  }
  /* (Joiner settings' regions, match: whether a Dedicated Rust process in `region` plays this line and answered lately;
     quiet, unlike rustWants, as it is asked of every ticked region) */
  private rustLikely(region: Region, queue: Queue): boolean {
    const c = this.rustRoomsCfg();
    const line = this.rustLineFor(queue);
    if (!c || !(rustShare(c, region, line) > 0)) return false;
    return rustProcs(c, region, line).some((p) => {
      const good = !p.backup && this.rustProcHosts.lastGood(rustProcBase(p));
      /* (the freshness rule placement goes by, rustNow: placeFresh.ts placeFreshAt) */
      return !!good && placeFreshAt(good.at, Date.now());
    });
  }
  private rustWants(region: string, queue: string, kind: PlaceKind, o: { nobox: boolean; spec: boolean; wantMap: string; who: string }): RustProc[] | null {
    const c = this.rustRoomsCfg();
    if (!c) return null;
    const on = Object.values(c.regions[region as Region]?.share ?? {}).some((x) => x > 0);
    const skip = (why: string) => {
      if (on) this.rustNote(`skip:${region}:${why}`, `a new ${queue} room in ${region} went to Node, not Rust, because ${why}`);
      return null;
    };
    /* (a Mini-games join, kind "mini" for the boxes' spare room, is a public room of the Mini-games line on Rust) */
    /* (a Duel join, kind "ranked" for the boxes' rule, is a public room of the Duel line on Rust, as a place takes it:
       rustBackup.ts backupKindOf) */
    if (!(kind === 'public' || (kind === 'mini' && queue === 'mini') || (kind === 'ranked' && queue === 'duel')) || !c.kinds.includes('public')) return skip(`its kind (${kind}) is not one Rust takes`);
    if (o.nobox) return skip('the page could not reach its server');
    /* (a spectate-any join takes a new Rust room too: the room seats a page asking spectate=1 as a spectator, net.rs,
       as the Node room host does, host.ts) */
    /* (an asked game on the Mini-games line: the Rust room opens on it when tb-rooms plays it, rustMiniAsk) */
    if (o.wantMap && !(queue === 'mini' && rustMiniAsk(o.wantMap))) return skip('a map was asked for');
    const share = rustShare(c, region, queue);
    if (!(share > 0)) return skip(`its line (${queue}) has no Rust share`);
    const procs = rustProcs(c, region, queue);
    if (!procs.length) return skip(`no Rust process plays ${queue} there`);
    return rustTakes(share, o.who, region, queue, Date.now()) ? procs : null;
  }
  /* the new room on the Rust process with the fewest rooms that passes the gate (rustRooms.ts rustChoose), listed at
     once; null: none may take it (noted), and the room is placed as before */
  /* a Rust process's health for a new room: its last good answer up to RUST_PLACE_FRESH_MS old (read again in the
     background once past HEALTH_FRESH_MS) unless a read since failed outright (refused, an error: down; a slow answer
     doesn't count), else a read allowed RUST_FIRST_READ_MS (a far front's cold TLS) */
  /* CAPACITY_WEIGHTED (shared/capacity.ts): the weights, or null while off */
  private capRaw: string | undefined = undefined;
  private capParsed: CapacityConf | null = null;
  capConf(): CapacityConf | null {
    const raw = `${this.env.CAPACITY_WEIGHTED ?? ''}\n${this.env.CAPACITY_MEASURED ?? ''}`;
    if (this.capRaw !== raw) {
      this.capRaw = raw;
      this.capParsed = capacityConf(this.env.CAPACITY_WEIGHTED, this.env.CAPACITY_MEASURED);
    }
    return this.capParsed;
  }
    async rustHealthFor(p: RustProc, region: string): Promise<HostHealth> {
    const base = rustProcBase(p);
    const good = this.rustProcHosts.lastGood(base);
    const age = good ? Date.now() - good.at : Infinity;
    /* (a later read that failed outright, not by a slow answer: the process is down, its good answer no longer holds) */
    const last = this.rustProcHosts.list().find((h) => h.url === base);
    const down = !!last && !last.ok && !!good && last.at > good.at && !/^no answer in /.test(last.err ?? '');
    if (good && placeFreshAt(good.at, Date.now()) && !down) {
      if (age > HEALTH_FRESH_MS) void this.rustProcHosts.check(base, region, HEALTH_FRESH_MS, RUST_FIRST_READ_MS).catch(() => {});
      return good;
    }
    return this.rustProcHosts.check(base, region, HEALTH_FRESH_MS, RUST_FIRST_READ_MS);
  }
  /* may a group's seats go into this Rust room: RUST_ROOMS names "group" and Quick Play may fill it (rustOpen) */
  private rustTakesGroups(e: DirEntry): boolean {
    return !!(e.backup ? this.placeKinds().includes('group') : this.rustRoomsCfg()?.kinds.includes('group')) && this.rustOpen(e);
  }
  /* is a line or joiner game worth holding (placeFresh.ts, "An idle site"): rustNow found no fresh answer among the
     Dedicated processes of its region and line, and a read of one of them is out that should land within the hold
     (the sweep or rustNow started it). No state: the hold itself is the players' (waiting.ts heldAt), so no other
     placement, in this region or another, can end or restart it */
  private rustHold(c: RustRoomsConf, region: Region, line: Queue): boolean {
    for (const p of rustProcs(c, region, line)) {
      const base = rustProcBase(p);
      if (this.rustProcHosts.pending(base) && placeHoldQuick(this.hostsPace.lastMs(base))) return true;
    }
    return false;
  }
  /* a Dedicated process's read landed (good or not) while a player in line is held: one pass of the line, in its own
     task, after the read is off the picker's list and the pace has its time (both happen in the read's own
     microtasks). One timer however many reads land in a turn; none while nobody is held */
  private holdKickT: ReturnType<typeof setTimeout> | null = null;
  private holdKick() {
    if (this.holdKickT !== null || !this.api?.waiting.holding()) return;
    this.holdKickT = setTimeout(() => {
      this.holdKickT = null;
      this.api.waiting.kick();
    }, 0);
  }
  private rustNow(region: Region, queue: Queue, kind: 'ranked' | 'merge' | 'group', id: string, hold?: HoldAsk): { p: RustProc; line: Queue } | null {
    const c = this.rustRoomsCfg();
    const line = this.rustLineFor(queue);
    const share = c ? rustShare(c, region, line) : 0;
    const on = Object.values(c?.regions[region]?.share ?? {}).some((x) => x > 0);
    const skip = (why: string, as?: DedReason) => {
      this.rustNowWhy = as ?? dedReasonOf(why);
      if (on) this.rustNote(`now:${kind}:${region}:${why}`, `a new ${kind} ${queue} room in ${region} went to Node, not Rust, because ${why}`);
      return null;
    };
    this.rustNowWhy = 'off';
    if (!c) return null;
    if (!c.kinds.includes(kind)) return skip(`RUST_ROOMS kinds does not name ${kind}`, 'kind');
    if (!(share > 0)) return skip(`its line (${line}) has no Rust share`, 'no-share');
    const procs = rustProcs(c, region, line);
    if (!procs.length) return skip(`no Rust process plays ${line} there`, 'no-server');
    if (!rustTakes(share, id, region, line, Date.now())) return ((this.rustNowWhy = 'share-skip'), null);
    const cands: { p: RustProc; h: HostHealth }[] = [];
    /* (no wait here: the sweep keeps an answering process under the line, placeFresh.ts; a stale one gets the background
       read as before, under RUST_FIRST_READ_MS, and takes the next placement once it lands) */
    let why: DedReason | null = null;
    for (const p of procs) {
      const base = rustProcBase(p);
      const h = this.rustProcHosts.lastGood(base);
      if (!h || Date.now() - h.at > HEALTH_FRESH_MS) void this.rustProcHosts.check(base, region, HEALTH_FRESH_MS, RUST_FIRST_READ_MS).catch(() => {});
      if (h && placeFreshAt(h.at, Date.now())) cands.push({ p, h });
      else why = staleWhy(why, this.rustProcHosts.get(base));
    }
    if (!cands.length) {
      /* (held, not refused: no note and no count; the hold's end asks again) */
      if (hold && (why === null || why === 'stale' || why === 'slow') && this.rustHold(c, region, line)) return ((hold.held = true), (this.rustNowWhy = why ?? 'stale'), null);
      return skip('no Rust process answered in the last 20 s', why ?? 'stale');
    }
    const r = rustChoose(cands, PROTOCOL_VERSION, this.rustSent, capGateOpt(this));
    if ('why' in r) return skip(r.why);
    return { p: r.p, line };
  }
  /* (wantMap: a Mini-games join's asked game, the room's map until its first report, as placeRoom lists it) */
  private async placeRust(id: string, region: Region, queue: Queue, procs: RustProc[], wantMap = ''): Promise<Record<string, unknown> | null> {
    const cands = await Promise.all(procs.map(async (p) => ({ p, h: await this.rustHealthFor(p, region) })));
    const r = rustChoose(cands, PROTOCOL_VERSION, this.rustSent, capGateOpt(this));
    if ('why' in r) {
      this.rustNote(`place:${region}:${r.why}`, `a new ${queue} room in ${region} went to Node, not Rust, because ${r.why}`);
      return null;
    }
    this.dir.set(id, {
      id, name: 'Public game', custom: false, code: null, map: wantMap ? BUILTIN_BY_ID[wantMap].name : '', mapId: wantMap, mode: rustLineMode(queue), phase: 'countdown', humans: 1, bots: 0,
      teamSize: queueTeamSize(queue), score: [0, 0], region, v: PROTOCOL_VERSION, queue, at: Date.now(), host: r.p.id, port: r.p.port, rust: true,
    });
    return { room: id, host: rustProcBase(r.p) };
  }
  /* Degrade, don't refuse (TS-OFF stage 8): the regions with a Dedicated Rust process other than these, nearest to
     `from` first (regions.ts regionPing): the last resort for a game no near server or place took */
  private rustFarRegions(from: Region, not: readonly string[]): Region[] {
    const rs = [...new Set(rustAllProcs(this.rustRoomsCfg()).filter((p) => !p.backup).map((p) => p.region))].filter((r) => r !== from && !not.includes(r));
    return rs.sort((a, b) => regionPing(from, a) - regionPing(from, b));
  }
  /* a new public room on the nearest far Dedicated Rust process that takes it, renamed for its region, the page told */
  /* (not: regions never used, a page's own that it could not reach) */
  private async rustFar(id: string, region: Region, queue: Queue, kind: PlaceKind, o: { spec: boolean; wantMap: string; who: string; not?: readonly string[] }): Promise<Record<string, unknown> | null> {
    const line = this.rustLineFor(queue);
    for (const r of this.rustFarRegions(region, o.not ?? [])) {
      const procs = this.rustWants(r, line, kind, { ...o, nobox: false });
      if (!procs) continue;
      const rid = id.replace(`pub-${region}-${queue}-`, `pub-${r}-${line}-`);
      const got = await this.placeRust(rid, r, line, procs, o.wantMap);
      if (got) {
        this.degrade(rid, 'No nearby server was free, so this game plays on a far one.');
        this.rustNote(`far:${region}:${r}`, `a new ${queue} room from ${region} went to ${r}'s Dedicated server: no nearby server or place took it`);
        return this.withNote({ ...got, region: r, farDed: true }, rid);
      }
    }
    return null;
  }
  /* A new public room (Quick Play, a room asked by name that is gone, a page back from one it could not reach): the
     region's Dedicated Rust process when it takes it (a page that could not reach a Backup place may still use one,
     cfrc=1), else placeRoom (its boxes and places), else the nearest far Dedicated server (rustFar), else placeRoom's
     answer for tsSeen to tell */
  /* (keep: Joiner settings' regions, match: a far Dedicated server only among them) */
  private async placeFresh(id: string, region: Region, queue: Queue, kind: PlaceKind, o: { nobox: boolean; cfrc: string | null; noboxWhy: string; skip: readonly string[]; spec: boolean; wantMap: string; who: string; conf: RoomHostConfig | null; not?: readonly string[]; keep?: readonly Region[] | null; waker?: Waker | null }): Promise<Record<string, unknown>> {
    const dedNobox = o.nobox && o.cfrc !== '1';
    const line = this.rustLineFor(queue);
    const to = this.rustWants(region, line, kind, { nobox: dedNobox, spec: o.spec, wantMap: o.wantMap, who: o.who });
    const on = to ? await this.placeRust(line === queue ? id : id.replace(`-${queue}-`, `-${line}-`), region, line, to, o.wantMap) : null;
    if (on) return on;
    const placed = await this.placeRoom(id, region, queue, o.wantMap, kind, o.nobox, o.conf, o.noboxWhy, o.cfrc, { skip: o.skip, fresh: true, waker: o.waker ?? null });
    if (typeof placed.room === 'string' && !placed.host && !placed.refused && !placed.full) {
      const e = this.dir.get(placed.room);
      /* (a page that could not reach a Dedicated server: never its region's, o.not) */
      const not = [...(dedNobox ? (o.not ?? []) : []), ...(o.keep ? REGIONS.filter((r) => !o.keep!.includes(r)) : [])];
      const farRoom = await this.rustFar(id, region, queue, kind, { spec: o.spec, wantMap: o.wantMap, who: o.who, not });
      if (farRoom) {
        if (e && (!e.host || e.host === 'new') && !e.rust) this.dir.delete(placed.room);
        return farRoom;
      }
    }
    return placed;
  }
  private rustGone = new Map<string, { region: Region; queue: Queue; at: number }>();
  private rustGoneNote(id: string, region: Region, queue: Queue) {
    const now = Date.now();
    for (const [k, g] of this.rustGone) if (now - g.at > RUST_BACK_MS) this.rustGone.delete(k);
    if (this.rustGone.size >= 500) return;
    this.rustGone.set(id, { region, queue, at: now });
  }
  /* A gone Rust room asked for by name: the same name on the Rust process with the fewest rooms that passes the gate
     (the finishing port fails it: draining), whatever this player's draw (rustTakes), so its people stay together;
     joins to it meanwhile wait (placing). null: not a Rust room gone lately, or no Rust process may take it now (its
     share is 0, none answers): placed as before, on Node, with an Ops note saying why. */
  private namedAsks = new NamedAsks<DirEntry | undefined>();
  private async namedFound(id: string, region: Region): Promise<DirEntry | undefined> {
    const key = this.env.ROOM_HOST_KEY;
    const procs = key ? rustAllProcs(this.rustRoomsCfg()).filter((p) => p.region === region && !p.backup).sort(holderRank) : [];
    if (!procs.length) return undefined;
    const p = await askHolder(procs, (p) =>
      this.ctlFetch(`${httpOf(rustProcBase(p))}/__host/carry?room=${encodeURIComponent(id)}`, { method: 'POST', headers: { 'x-tb-host-key': key! }, signal: AbortSignal.timeout(NAMED_ASK_MS) })
        .then((r) => (r.ok ? r.json() : (void r.body?.cancel().catch(() => {}), null))));
    /* (a report or another join placed it meanwhile: that one stands) */
    const now = this.dir.get(id);
    if (now || !p) return now;
    const q = id.split('-')[2];
    const line: Queue = isQueue(q) ? q : 'ctf';
    const ts = queueTeamSize(line);
    const no = this.dir.put(id, { id, name: 'Public game', custom: false, code: null, map: '', mapId: '', mode: rustLineMode(line), phase: 'playing', humans: ts * 2, bots: 0, teamSize: ts, score: [0, 0], region, v: PROTOCOL_VERSION, queue: line, at: Date.now(), host: p.id, port: p.port, rust: true, runsOn: 'dedicated' }, 'report');
    if (no) return undefined;
    this.ops.hostNote(`${id}: asked by name before its report (World just started); ${rustProcOpsId(p)} holds it`);
    return this.dir.get(id);
  }
  private async rustBack(id: string, region: Region): Promise<Record<string, unknown> | null> {
    const g = this.rustGone.get(id);
    if (!g || Date.now() - g.at > RUST_BACK_MS || g.region !== region) return null;
    this.rustGone.delete(id);
    const c = this.rustRoomsCfg();
    const line = this.rustLineFor(g.queue);
    const procs = c?.kinds.includes('public') && rustShare(c, region, line) > 0 ? rustProcs(c, region, line) : [];
    if (!procs.length) {
      this.rustNote(`back:${region}:${line}`, `a Rust room in ${region} closed for its deploy reopened on Node, because no Rust process plays ${line} there now`);
      return null;
    }
    let out: Record<string, unknown> | null = null;
    const placing = (async () => {
      out = await this.placeRust(id, region, line, procs);
    })().finally(() => this.placing.delete(id));
    this.placing.set(id, placing);
    await placing;
    if (!out) this.rustNote(`back:${region}:${line}:none`, `a Rust room in ${region} closed for its deploy reopened on Node, because no Rust process could take it`);
    return out;
  }
  /* may Quick Play send a join into this Rust room: its line's share there is above 0 and its process answers and isn't
     finishing its games (marked drain in RUST_ROOMS, or its /healthz says draining, as a Node room's report does: share
     0, the setting gone or draining: no new joins, its people finish their games). Its own port's answer, so two Rust
     ports on one server (a rolling deploy) are told apart. */
  private rustOpen(e: DirEntry): boolean {
    const c = this.rustRoomsCfg();
    const p = c ? rustProcOf(c, e.host, e.port) : null;
    if (!c || !p || p.drain || (!p.backup && (!c.kinds.includes('public') || rustShare(c, e.region, e.queue) <= 0))) return false;
    const kept = this.passProc?.get(p);
    if (kept?.hOk !== undefined) return kept.hOk && whoIs(e, kept.gen) !== 'old';
    const h = this.rustProcHosts.get(rustProcBase(p));
    if (this.passProc) {
      const k = kept ?? { seen: NaN };
      k.hOk = !h || (h.ok && !h.draining);
      k.gen = this.procGen.get(rustProcKey(p));
      if (!kept) this.passProc.set(p, k);
      return k.hOk && whoIs(e, k.gen) !== 'old';
    }
    /* (and never a room of a run of its process that ended, roomLife.ts: out of Quick Play before it leaves the list) */
    return (!h || (h.ok && !h.draining)) && whoIs(e, this.procGen.get(rustProcKey(p))) !== 'old';
  }
  private rustSeen = new Map<string, { p: RustProc & { region: Region }; at: number }>();
  rustProcFor(e: DirEntry): (RustProc & { region: Region }) | null {
    const now = Date.now();
    const live = rustProcOf(this.rustRoomsCfg(), e.host, e.port);
    if (live) {
      const kept = this.passProc?.get(live);
      if (kept?.seen === now) return live;
      if (this.passProc) kept ? (kept.seen = now) : this.passProc.set(live, { seen: now });
      const k = rustProcKey(live);
      const seen = !joinMemo() ? undefined : this.rustSeen.get(k);
      if (seen && seen.p === live) seen.at = now;
      else this.rustSeen.set(k, { p: live, at: now });
      return live;
    }
    const was = this.rustSeen.get(`${e.host}:${e.port}`);
    return was && now - was.at <= RUST_GRACE_MS ? was.p : null;
  }
  /* a room's first report after a World start, waited for (rustCountWhy) */
  private reportWait = new Map<string, (() => void)[]>();
  private waitReport(room: string, ms: number): Promise<void> {
    return new Promise((done) => {
      const t = setTimeout(done, ms);
      const l = this.reportWait.get(room) ?? [];
      if (!this.reportWait.has(room) && this.reportWait.size > 500) return done();
      l.push(() => (clearTimeout(t), done()));
      this.reportWait.set(room, l);
    });
  }
  /* (each reason with whether time can cure it: final, retrying can't help, rustTest.ts RUST_FINAL_FIELD)
       not a Rust room World placed ............ final (World holds its entry, and it isn't a Rust room: a Node room,
                                                  a stray port's)
       not known to World right now ............ not final (no entry: its reports stopped over 20 s, a stalled room,
                                                  or a World restart; its next report brings it back; a World just
                                                  started waits for that report first)
       its process is not in RUST_ROOMS ........ final (not in it, nor in the last 30 minutes)
       has not answered since World started .... not final (a health answer may come)
       has not answered for N minutes .......... not final (the process may answer again)
       does not record / rate games (m7, m8) ... final (the process says so: a build that doesn't count) */
  private async rustCountWhy(room: string | null): Promise<{ why: string; final: boolean } | null> {
    let e = room ? this.dir.get(room) : undefined;
    if (!e && room && Date.now() - this.born < RUST_START_WAIT_MS) {
      await this.waitReport(room, RUST_REPORT_WAIT_MS);
      e = this.dir.get(room);
    }
    if (!e) return { why: 'World does not know this room right now (no report in the last 20 s)', final: false };
    if (!e.rust) return { why: 'not a Rust room World placed', final: true };
    const p = this.rustProcFor(e);
    if (!p) return { why: `its process is not in RUST_ROOMS (nor was it in the last ${RUST_GRACE_MS / 60_000} minutes)`, final: true };
    const base = rustProcBase(p);
    const fresh = (h: HostHealth | undefined) => !!h && Date.now() - h.at <= RUST_TRUST_MS;
    let h = this.rustProcHosts.lastGood(base);
    if (!fresh(h)) {
      await this.rustProcHosts.check(base, p.region).catch(() => undefined);
      h = this.rustProcHosts.lastGood(base);
    }
    if (!h) return { why: 'its process has not answered since World started', final: false };
    if (!fresh(h)) return { why: `its process has not answered for ${Math.round((Date.now() - h.at) / 60_000)} minutes`, final: false };
    const missing = rustMissing(h);
    return missing.length ? { why: rustMissingWhy(missing), final: true } : null;
  }
  /* a room's address on the box it runs on, or null for a Durable Object (or a container); the box known by its
     configured address too, so a just-restarted World (no answers yet) never takes a box room for a Cloudflare one */
  boxUrl(e: DirEntry | undefined) {
    const rp = e?.rust ? this.rustProcFor(e) : null;
    if (rp) return rustProcBase(rp);
    return e?.host && e.host !== 'new' ? this.hosts.roomUrl(e.host, e.port, [...Object.values(this.hostCfg().regions).flat()]) : null;
  }
  private procOf(e: DirEntry | undefined): { host: string; port: number } | null {
    if (!e?.rust || !procHostOk(e.host) || e.host === 'new' || !Number.isInteger(e.port) || !(e.port! >= 1 && e.port! <= 65535)) return null;
    const own = { host: e.host, port: e.port! };
    if (e.heard) return own;
    const p = this.rustProcFor(e);
    if (!p) return null;
    if (p.backup) return backupProcSelf(p) ? own : null;
    const h = this.rustProcHosts.lastGood(rustProcBase(p));
    return h?.idSaid && h.id === e.host && h.port === e.port ? own : null;
  }
  /* A custom game's lock (roomLock.ts; room_configs lock, lock_at): its row, read each time a join or a room asks
     (config/<code>, the gate: one read by key), and for the reports a copy kept in memory, so a report beat writes
     nothing unless the lock changes or its minute is up */
  lockKept = new Map<string, { lock: string; at: number } | null>();
  /* a match answer with a Rust room's address: its process named for the ticket when World can prove it (W1) */
  /* (and its process's own TLS port, shared/directTls.ts directFor, with whether it takes the retry proof there) */
  private withProc(o: Record<string, unknown>): Record<string, unknown> {
    if (typeof o.room !== 'string' || typeof o.host !== 'string' || o.refused) return o;
    const e = this.dir.get(o.room);
    const proc = this.procOf(e);
    const own = this.boxUrl(e) === o.host;
    const direct = own ? this.directOf(e, o.host) : undefined;
    return { ...o, ...(proc && own ? { proc } : {}), ...(direct ? { direct, ...(this.directRetryOf(e) ? { retryOk: true } : {}) } : {}) };
  }
  /* a match answer for a Rust room whose process's latest /healthz gives it no TLS address: that process read again
     now, at once when the room reported from it after that answer (a swap's other port that came up since its last
     read), else as any read (HEALTH_FRESH_MS), so the page is not refused for a stale answer (gotoRoomHost) */
  private async directRead(o: Record<string, unknown>): Promise<Record<string, unknown>> {
    if (typeof o.room !== 'string' || typeof o.host !== 'string' || o.refused) return o;
    const e = this.dir.get(o.room);
    if (!e?.rust || this.boxUrl(e) !== o.host || this.directOf(e, o.host)) return o;
    const p = this.rustProcFor(e);
    if (!p) return o;
    const base = rustProcBase(p);
    const last = this.rustProcHosts.list().find((h) => h.url === base);
    const fresh = last && !last.ok && e.at > last.at ? 0 : HEALTH_FRESH_MS;
    await this.rustProcHosts.check(base, p.region, fresh, RUST_FIRST_READ_MS).catch(() => undefined);
    return o;
  }
  private gateOk = (_name: string) => true;
  /* a Rust room's address on its process's own TLS port, from that process's latest /healthz answer */
  private directOf(e: DirEntry | undefined, host: string): string | undefined {
    if (!e) return undefined;
    const p = this.rustProcFor(e);
    if (!p) return undefined;
    const base = rustProcBase(p);
    return directFor(host, this.rustProcHosts.list().find((h) => h.url === base), Date.now(), this.gateOk);
  }
  /* whether that process takes World's retry proof on its TLS port (shared/directTls.ts TLS_RETRY_FEAT) */
  private directRetryOf(e: DirEntry | undefined): boolean {
    const p = e ? this.rustProcFor(e) : undefined;
    if (!p) return false;
    const base = rustProcBase(p);
    return directRetryOk(this.rustProcHosts.list().find((h) => h.url === base));
  }
  /* a new public room's box in a region from the boxes' last answers, or undefined (Cloudflare); for World's
     synchronous paths (merges, groups, the waiting line) */
  private boxNow(region: string, kind: PlaceKind, wakers: readonly Waker[] = []): { host: string; port: number } | undefined {
    const urls = this.env.ROOM_HOST_KEY ? this.hostCfg().regions[region] : undefined;
    this.boxNowWhy = 'off';
    if (!urls?.length || !placeShare(kind)) return undefined;
    const r = this.hosts.pickNow(urls, PROTOCOL_VERSION, placeShare(kind));
    if ('why' in r) {
      this.boxNowWhy = r.rustOnly ? 'rust-only' : 'none';
      if (placeShare(kind) === 1) console.log(`room host fallback ${region}: ${r.why}`);
      this.ops.hostNote(`a ${kind} room in ${region} placed on Cloud because ${r.why}`);
      /* (a box with Node off isn't missing: no new server for a room only Backup plays, hostPick.ts rustOnly) */
      return undefined;
    }
    return { host: r.host.id, port: r.host.port! };
  }
  /* A new public room listed and placed: the region's box with the fewest rooms (hostPick.ts) when the rule lets this
     kind of room have one (roomPlace.ts), else Cloudflare, with the reason for the Worker's log; a region without boxes
     stays as before ('new': a container may take it, roomContainers.ts). Listed at once, before the box is picked, so
     joins in the same moment land together; they wait for the pick. The answer is match's. */
  /* A custom game, cup match or scrim by its code (roomPlace.ts): its first join places it, once (later joins go where
     it is). null: leave it to the usual path (running already, a kind or a host's pick that stays on Cloud, unknown) */
  /* (pings: the first joiner's measured pings, Find a game's, when the page sent them: roomPlace.ts customOrder) */
  /* (skip: the places the page could not reach, cfat: BACKUP_ELSEWHERE tries the others, nearest first) */
  /* (placesOnly: a page back from a Dedicated server its game never opened on: the places only) */
  private async placeCustom(code: string, conf: RoomHostConfig, pings: Pings | null, skip: readonly string[] = [], po: { placesOnly?: boolean; farExcept?: readonly string[] } = {}): Promise<Record<string, unknown> | null> {
    const busy = this.placing.get(code);
    if (busy) {
      await busy;
      return null;
    }
    if (this.dir.has(code)) return null;
    const row = this.sql.get<{ def: string; name: string; created: number; playtest: string | null; endless: string | null; hangout: number | string | null; challenge: string | null; runs: string | null; trial: string | null }>(
      'SELECT def, name, created, playtest, endless, hangout, challenge, runs, trial FROM room_configs WHERE code = ?', code,
    );
    /* (Home's Hangout rooms and places: a Rust process when RUST_ROOMS names "hang" and one plays it, else Backup as
       always, never a Node server: placeRustCustom) */
    const hang = !!row?.hangout && !row.playtest && !row.endless && !row.challenge;
    /* (a group playtest from the editor: a Rust process when RUST_ROOMS names "playtest" and one plays its draft, else
       Backup as always, never a Node server: placeRustCustom, server-rs playtest.rs) */
    const pt = !!row?.playtest && !row.hangout && !row.endless && !row.challenge;
    /* (an Endless run: a Rust process when RUST_ROOMS names "endless" and one plays every map of its plan, else Backup
       as always, never a Node server: placeRustCustom, rustEndless.ts, server-rs endless.rs) */
    const en = !!row?.endless && !row.hangout && !row.playtest && !row.challenge;
    if (!row) return (this.tsNote(code, tsWhy('no-game')), null);
    /* (a map the floor engine cannot play yet, rustFloorGap: refused before anyone joins, never put on another room
       kind; port plan section 0 item 12, off until the 3D objects milestone M6) */
    if (this.floorGapOf(code, row.def)) {
      this.rustNote(`floor-gap:${code}`, `${code} was refused: its map needs an engine piece the floor does not have yet`);
      return { refused: FLOOR_GAP_COPY };
    }
    const special = hang || pt || en;
    /* (a game whose lock holds: only a Rust process naming room-lock, placeRustCustom; never a Node server or Cloud,
       which would open it with no password: refused instead, roomLock.ts, ROLL-FIX W4) */
    const locked = lockOn(this, code);
    const rustCfg = special ? this.rustRoomsCfg() : null;
    /* (a Dedicated server: a custom game the host didn't put on Backup, or one of the four kinds above RUST_ROOMS names;
       a playtest the host put on Backup never goes to one) */
    /* (a Hangouts copy past its region's Dedicated share, world.ts hangoutJoin PLACE_DEDICATED_MAX: put on Backup the same
       way, never refused: no Backup place takes it, a Dedicated server does) */
    const dedicated = special ? !!rustCfg?.kinds.includes(hang ? 'hang' : pt ? 'playtest' : en ? 'endless' : 'challenge') && !((pt || hang) && row.runs === 'cloud') : customOnServer(row);
    /* (else, or when none takes it, the code's region's Backup place on the Rust room, every kind alike: placeRustCustom
       on the place, rustBackup.ts; the host's pick of Backup is still Backup there) */
    const bkRegion = this.backupOn(regionOfCode(code)) ? regionOfCode(code) : null;
    /* (BACKUP_ELSEWHERE, shared/tsRoomOffLive.ts: then the other regions' places, nearest first, each only while awake) */
    const bkRegions = BACKUP_ELSEWHERE && isRegion(regionOfCode(code)) ? backupOrder(regionOfCode(code) as Region, this.backupRegions()).filter((r) => this.backupOn(r)) : bkRegion ? [bkRegion as Region] : [];
    /* (Degrade, don't refuse: a game the host put on Backup that no place takes plays on a Dedicated server, the page told;
       the TypeScript Backup room that took it is gone, TS-OFF stage 8) */
    const backupPick = row.runs === 'cloud' && (!special || ((pt || hang) && !!rustCfg?.kinds.includes(pt ? 'playtest' : 'hang')));
    if (!dedicated && !bkRegions.length && !backupPick) return (this.tsNote(code, tsWhy('no-place')), null);
    /* a game made before World started may be running (on Cloud or a server) and reports within REPORT_BEAT_MS: wait
       for that first; one made since can't be running yet */
    if (row.created < this.born) {
      const until = this.born + Math.max(REPORT_BEAT_MS, ROOM_BEAT_MS) + 4000;
      while (!this.dir.has(code) && Date.now() < until) await new Promise((r) => setTimeout(r, 250));
      if (this.dir.has(code)) return null;
    }
    const serverRegions = special ? Object.keys(rustCfg!.regions) : [...new Set([...Object.keys(conf.regions), ...rustAllProcs(this.rustRoomsCfg()).filter((p) => !p.backup).map((p) => p.region)])];
    const serverOrder = po.placesOnly ? [] : customOrderFor(regionOfCode(code), serverRegions, pings, false);
    const order = dedicated ? serverOrder : [];
    const after = backupPick ? serverOrder : [];
    if (!order.length && !bkRegions.length && !after.length) return (this.tsNote(code, tsWhy('no-place')), null);
    let out: Record<string, unknown> | null = null;
    const placing = (async () => {
      const whys: string[] = [];
      /* the Dedicated servers of these regions in turn: true once one took it (out) */
      const servers = async (regions: readonly Region[]) => {
        for (const region of regions) {
          /* (on a Rust process when RUST_ROOMS names "custom" and the Rust room plays this game: placeRustCustom) */
          const rust = await this.placeRustCustom(code, row, region);
          if (rust) {
            out = rust;
            return true;
          }
          /* (a Hangout room or place, a playtest, an Endless run, a challenge: Rust or Backup, by the usual path) */
          if (hang || pt || en || locked) continue;
          const urls = conf.regions[region] ?? [];
          const r = urls.length ? await this.hosts.pick(urls, region, PROTOCOL_VERSION, placeShare('custom'), CUSTOM_KEEP) : { why: 'no server' };
          if ('host' in r) {
            const e: DirEntry = {
              id: code, name: row.name, custom: true, code, map: '', mapId: '', mode: 'ctf', phase: 'countdown', humans: 0, bots: 0, teamSize: 4, score: [0, 0], queue: 'any',
              region, v: PROTOCOL_VERSION, at: Date.now(), host: r.host.id, port: r.host.port!,
            };
            this.dir.set(code, e);
            const box = this.boxUrl(e);
            if (box) {
              out = { room: code, host: box, region };
              return true;
            }
            this.dir.delete(code);
          }
          whys.push(`${region}: ${'why' in r ? r.why : 'no address'}`);
        }
        return false;
      };
      if (await servers(order)) return;
      /* (no Dedicated server took it: the code's region's Backup place on the Rust room, when one is on; then, with
         BACKUP_ELSEWHERE, the nearest other region's awake place) */
      /* (and last, the other regions' places asleep too, nearest first: woken and waited for, as its own region's is,
         rather than the TypeScript room, TS-OFF stage 8) */
      const tries: [Region, boolean][] = [...bkRegions.map((r): [Region, boolean] => [r, r !== regionOfCode(code)]), ...bkRegions.filter((r) => r !== regionOfCode(code)).map((r): [Region, boolean] => [r, false])];
      for (const [r, awake] of tries) {
        const bk = await this.placeRustCustom(code, row, r, true, { skip, awake });
        if (bk) {
          if (r !== regionOfCode(code)) this.rustNote(`backup-far:custom:${code}`, `custom game ${code} went to ${r}'s Backup place, because its own region's could not take it`);
          out = bk;
          return;
        }
      }
      /* (the host's pick of Backup, no place took it: a Dedicated server, said in one line; none: the places' reason
         stands, so an outage still reads as one) */
      if (after.length) {
        const why = this.tsWhyOf.get(code);
        if (await servers(after)) {
          this.degrade(code, 'No Backup server was free, so this game plays on a Dedicated server.');
          return;
        }
        if (why !== undefined) this.tsNote(code, why);
      }
      /* (none near took it: the nearest far region's Dedicated server, the page told; TS-OFF stage 8) */
      /* (a page back from a Dedicated server it could not reach, placesOnly: another region's, never that one, farExcept) */
      if ((dedicated || backupPick) && (!po.placesOnly || po.farExcept)) {
        const why = this.tsWhyOf.get(code);
        const farOrder = this.rustFarRegions(isRegion(regionOfCode(code)) ? (regionOfCode(code) as Region) : 'wnam', [...serverOrder, ...(po.farExcept ?? [])]);
        if (farOrder.length && (await servers(farOrder))) {
          this.degrade(code, 'No nearby server was free, so this game plays on a far one.');
          return;
        }
        if (why !== undefined) this.tsNote(code, why);
      }
      /* (a Hangout room or place, a playtest, an Endless run, a challenge, a game the host put on Backup, no Rust process
         took: Backup by the usual path, as before) */
      if (special || !dedicated || locked) return;
      /* Cloud: listed here at once so a second join before its first report doesn't go to a server */
      this.dir.set(code, { id: code, name: row.name, custom: true, code, map: '', mapId: '', mode: 'ctf', phase: 'countdown', humans: 0, bots: 0, teamSize: 4, score: [0, 0], queue: 'any', region: regionOfCode(code), v: PROTOCOL_VERSION, at: Date.now() });
      this.ops.hostNote(`${code} (custom) placed on Cloud because ${whys.join('; ')}`);
      out = { room: code, cf: true };
    })().finally(() => this.placing.delete(code));
    this.placing.set(code, placing);
    await placing;
    if (!out && locked) {
      this.rustNote(`lock:${code}`, `${code} has a password and no server that keeps locks took it`);
      return { refused: ROOM_LOCK_MSG };
    }
    return out;
  }

  /* (codes a Rust room closed with 1013 "map ...": never Rust again, so a redial or a later join never flaps between
     Rust and Backup; kept while World runs, the newest 2,000) */
  private rustCustomBack = new Map<string, { why: string; at: number }>();
  /* (a group game's listed maps over a hard map limit, put as Harbor in its settings, by its code: their line waits for
     the game's server, tsoff8c-94b) */
  private listHard = new Map<string, string[]>();
  /* (codes placed on Rust whose room hasn't reported yet: a page back from there means the room never opened) */
  private rustCustomNew = new Set<string>();
  private customKindOf(code: string): CustomCodeKind {
    /* (a player league game's room is scrim-seated: a scrim to the servers, playerLeague/) */
    if (this.api.teams.holdsScrim(code) || this.api.playerLeagues.holds(code)) return 'scrim';
    return this.api.groups.privateOf(code) ? 'group' : 'custom';
  }
  /* (onPlace: the region's Backup place instead of its Dedicated Rust processes, rustBackup.ts: the same gate and feats,
     no share or draw (it takes what would go to the TypeScript Backup room), the kinds a place takes (backupKinds), its
     process read through its object and woken when asleep: placeBackupProc) */
  /* (at: on a place, the places the page could not reach, and awake: another region's place, only while its last good
     answer is fresh, never woken and waited for) */
  /* (the game's map, or a map in its group's queue, that rustFloorGap names) */
  private floorGapOf(code: string, def: string): boolean {
    try {
      if (rustFloorGap(JSON.parse(def))) return true;
    } catch {}
    const q = (this.api.groups.privateOf(code) as unknown as { queue?: { maps?: { mapId?: unknown }[] } } | null)?.queue;
    for (const e of Array.isArray(q?.maps) ? q.maps.slice(0, 50) : []) {
      if (typeof e?.mapId === 'string' && rustFloorGap(servedMap(this.api.resolveMap(e.mapId), false) as never)) return true;
    }
    return false;
  }
  private async placeRustCustom(code: string, row: { def: string; name: string; hangout?: number | string | null; playtest?: string | null; endless?: string | null; challenge?: string | null; trial?: string | null }, region: Region, onPlace = false, at: { skip?: readonly string[]; awake?: boolean } = {}): Promise<Record<string, unknown> | null> {
    const c = this.rustRoomsCfg();
    if (!c) return null;
    const kinds: readonly string[] = onPlace ? this.placeKinds() : c.kinds;
    const line: Queue = 'ctf';
    const hang = !!row.hangout;
    /* (a group playtest: kind "playtest", its draft through the custom game's gate, on a process naming playtest) */
    const pt = !hang && !!row.playtest;
    /* (an Endless run: kind "endless", every map of its plan through the custom game's gate, rustEndless.ts) */
    const en = !hang && !pt && !!row.endless;
    const on = onPlace || Object.values(c.regions[region]?.share ?? {}).some((x) => x > 0);
    const skip = (why: string) => {
      this.tsNote(code, why);
      if (onPlace) this.rustNote(`backup:custom:${region}:${why}`, `a new ${hang ? 'Hangout room or place' : pt ? 'playtest' : en ? 'Endless run' : 'custom game'} (${code}) in ${region} went to the TypeScript Backup room, not a Rust one, because ${why}`);
      else if (on) this.rustNote(`${hang ? 'hang' : pt ? 'playtest' : en ? 'endless' : 'custom'}:${region}:${why}`, hang ? `a new Hangout room or place (${code}) in ${region} went to Backup, not Rust, because ${why}` : pt ? `a new playtest (${code}) in ${region} went to Backup, not Rust, because ${why}` : en ? `a new Endless run (${code}) in ${region} went to Backup, not Rust, because ${why}` : `a new custom game (${code}) in ${region} went to Node, not Rust, because ${why}`);
      return null;
    };
    const ownKind = hang ? 'hang' : pt ? 'playtest' : en ? 'endless' : 'custom';
    if (!kinds.includes(ownKind)) return skip(`RUST_ROOMS kinds does not name ${ownKind}`);
    const back = this.rustCustomBack.get(code);
    if (back) return skip(`a Rust room refused it before (${back.why})`);
    const kind = hang || pt || en ? 'custom' : this.customKindOf(code);
    /* (a cup match and a scrim: each its own kind in RUST_ROOMS) */
    if ((kind === 'cup' || kind === 'scrim') && !kinds.includes(kind)) return skip(`RUST_ROOMS kinds does not name ${kind} (it is a ${kind === 'cup' ? 'cup match' : 'scrim'})`);
    /* (a group's custom game with Sandbox on: its own kind in RUST_ROOMS too, server-rs sandbox.rs) */
    let settings = kind === 'group' ? (this.api.groups.privateOf(code) as unknown as Record<string, unknown>) : null;
    const sandbox = rustSandboxOn(settings as never);
    if (sandbox && !kinds.includes('sandbox')) return skip('RUST_ROOMS kinds does not name sandbox (it is a sandbox)');
    let map: unknown = null;
    try {
      map = JSON.parse(row.def);
    } catch {}
    const place = typeof row.hangout === 'string' && row.hangout.startsWith('{');
    /* (a group's custom game with group-lobby named: on a process naming group-live, its map queue too, each queued map
       one the Rust room plays; server-rs grouplive.rs) */
    const lobby = !pt && kind === 'group' && kinds.includes('group-lobby');
    let plan: unknown = null;
    try {
      plan = en ? JSON.parse(row.endless!) : null;
    } catch {}
    const plays = lobby ? { ...RUST_CUSTOM_PLAYS, queue: RUST_FEAT_GROUP_LIVE } : RUST_CUSTOM_PLAYS;
    /* (a group's list, ticked maps and queue: each map as a Rust room will get it, servedMap, so one over a map limit
       never keeps the game off Rust; its line said once, and a map over a hard limit put as Harbor in the group's
       settings so they show what plays, tsoff8c-94b) */
    const hardListed: string[] = [], portListed: string[] = [], softListed: string[] = [];
    /* (big-maps: a listed map over V1, the limits a room before it holds, within the raised ones; such a build gets it
       from map/<id> as Harbor over a V1 hard limit, else trimmed to V1: servedMap) */
    const bigHard: string[] = [], bigSoft: string[] = [];
    if (kind === 'group' && settings) {
      const ids = new Set<string>();
      const list = settings.list as { maps?: unknown[] } | null | undefined;
      for (const x of [...(Array.isArray(list?.maps) ? list!.maps : []), ...(Array.isArray(settings.pool) ? (settings.pool as unknown[]) : []), ...(Array.isArray((settings.queue as { maps?: { mapId?: unknown }[] } | undefined)?.maps) ? (settings.queue as { maps: { mapId?: unknown }[] }).maps.map((e) => e?.mapId) : [])]) if (typeof x === 'string') ids.add(x);
      const hard: string[] = [];
      for (const id of [...ids].slice(0, 200)) {
        const d = BUILTIN_BY_ID[id] ? null : this.api.resolveMap(id);
        const p = d ? mapLimitProblem(d) : null;
        const p1 = d ? mapLimitProblem(d, V1) : null;
        if (!d || !p1) continue;
        if (p?.hard) (hard.push(id), hardListed.push(d.name));
        else {
          if (p) (portalsOver(d) ? portListed : softListed).push(d.name);
          (p1.hard ? bigHard : bigSoft).push(d.name);
        }
      }
      if (hard.length && this.api.groups.limitMaps(code, hard, 'harbor')) {
        settings = this.api.groups.privateOf(code) as unknown as Record<string, unknown>;
        /* (kept for the line until a server takes the game: a later try of this placing sees Harbor in the list) */
        if (this.listHard.size >= 500) this.listHard.clear();
        this.listHard.set(code, [...(this.listHard.get(code) ?? []), ...hardListed]);
      }
      hardListed.splice(0, hardListed.length, ...(this.listHard.get(code) ?? []));
    }
    /* (said once the game has its server, in one line: a listed map over another soft limit plays trimmed only on a
       build without custom-soft-limits) */
    /* (and on a build without big-maps, the listed maps over V1: Harbor or trimmed to V1, said as a server update's) */
    const softListNote = (feats: readonly string[] | undefined) => {
      const names = (xs: string[]) => (xs.length > 3 ? `${xs.slice(0, 3).join(', ')} and ${xs.length - 3} more` : xs.join(', '));
      const big = !!feats?.includes(RUST_FEAT_BIG_MAPS);
      const trimmed = big ? [...portListed, ...(feats?.includes(RUST_FEAT_SOFT_LIMITS) ? [] : softListed)] : [];
      const parts = [
        hardListed.length ? `Too big for the servers, Harbor plays instead: ${names(hardListed)}.` : '',
        trimmed.length ? `Over the map limits, the extra pieces are left out: ${names(trimmed)}.` : '',
        !big && bigHard.length ? `Too big for this server until its update, Harbor plays instead: ${names(bigHard)}.` : '',
        !big && bigSoft.length ? `Over this server's map limits until its update, the extra pieces are left out: ${names(bigSoft)}.` : '',
      ].filter(Boolean);
      if (parts.length) this.degrade(code, parts.join(' '));
      this.listHard.delete(code);
    };
    const customNeeds = (m: unknown, s: Record<string, unknown> | null) => (sandbox ? rustSandboxNeeds : rustCustomNeeds)({ kind, map: m as never, settings: s as never, resolve: (id) => servedMap(this.api.resolveMap(id), false) }, plays);
    /* (an Endless run's community maps: judged as a room before big-maps gets them, map/<id> without big=1, servedMap;
       one over V1 asks big-maps below, as a group's listed maps do) */
    if (en && plan && typeof plan === 'object' && Array.isArray((plan as { tiers?: unknown }).tiers)) {
      for (const id of ((plan as { tiers: unknown[] }).tiers.flat() as unknown[]).slice(0, 400)) {
        const d = typeof id === 'string' && !BUILTIN_BY_ID[id] ? this.api.resolveMap(id) : null;
        const p1 = d ? mapLimitProblem(d, V1) : null;
        if (d && p1) (p1.hard ? bigHard : bigSoft).push(d.name);
      }
    }
    let needs = en
      ? rustEndlessNeeds(plan, (id) => servedMap(this.api.resolveMap(id), false))
      : hang
      ? rustHangNeeds({ map, place, resolve: (id) => this.api.resolveMap(id) })
      : customNeeds(map, settings);
    /* (a ranked match's room: on a process naming ranked-match, server-rs rankedmatch.rs) */
    if (this.api.ranked.holds(code)) needs = rustRankedNeeds(needs, this.api.ranked.gameOf(code));
    
    /* (a map over a map limit, shared/mapLimits.ts, a map published before the limits: over a hard one the game plays
       Harbor, as the Node room did; over the portal limits, which no Rust room plays, with the extra pieces left out
       (trimToLimits). Stored on the game so its lobby shows what plays, the page told: tsoff8c-94) */
    const setMap = (m: Record<string, unknown>, note: string) => {
      this.sql.run('UPDATE room_configs SET def = ? WHERE code = ?', JSON.stringify(m), code);
      row.def = JSON.stringify(m);
      map = m;
      this.degrade(code, note);
    };
    const lim = !hang && !en && map && typeof map === 'object' ? mapLimitProblem(map as never) : null;
    if (lim?.hard && BUILTIN_BY_ID.harbor) {
      const h = BUILTIN_BY_ID.harbor as unknown as Record<string, unknown>;
      setMap(h, `${lim.msg} Playing Harbor instead.`);
      needs = customNeeds(h, settings);
    } else if (lim && 'why' in needs && portalsOver(map as never)) {
      const t = trimToLimits(map as never) as unknown as Record<string, unknown>;
      const n3 = customNeeds(t, settings);
      if (!('why' in n3)) {
        setMap(t, `${lim.msg} The extra ones are left out here.`);
        needs = n3;
      }
    }
    /* (the game with bots off, when that is one the Rust room plays: its map and needs; null when bots off is no help) */
    const offOf = () => {
      if (hang || en || !map || typeof map !== 'object') return null;
      const m0 = map as Record<string, unknown>;
      const offMap = { ...m0, game: { ...(m0.game && typeof m0.game === 'object' ? (m0.game as Record<string, unknown>) : {}), bots: false } };
      const n2 = customNeeds(offMap, settings ? { ...settings, bots: false } : null);
      return 'why' in n2 ? null : { offMap, n2 };
    };
    /* (bots off stored on the game, and for a group's game in its settings too, so its lobby shows what plays; the page
       told. The stored map says it as well for a group's game: the room checks World's config/<code> map before any
       seat brings the group's settings, and an older build closes a map whose bots it can't seat with 1013 "map mode",
       server-rs custom.rs map_problem) */
    const botsOff = (offMap: Record<string, unknown>) => {
      if (kind === 'group' && !this.api.groups.botsOff(code)) return false;
      this.sql.run('UPDATE room_configs SET def = ? WHERE code = ?', JSON.stringify(offMap), code);
      row.def = JSON.stringify(offMap);
      map = offMap;
      this.degrade(code, 'Bots are off: the servers don’t play bots on this map yet.');
      return true;
    };
    if ('why' in needs) {
      const o = offOf();
      if (o && botsOff(o.offMap)) needs = o.n2;
    }
    if ('why' in needs) return skip(needs.why);
    /* (and a map over a soft limit on a build without custom-soft-limits: the same map within the limits, the extra
       pieces left out, told; tsoff8c-94) */
    const alts: { feats: string[]; apply: () => boolean }[] = [];
    const botsOnly = offOf();
    if (botsOnly && needs.feats.some((f) => !botsOnly.n2.feats.includes(f))) alts.push({ feats: [...botsOnly.n2.feats], apply: () => botsOff(botsOnly.offMap) });
    if (lim && !lim.hard && needs.feats.includes(RUST_FEAT_SOFT_LIMITS)) {
      const t = trimToLimits(map as never) as unknown as Record<string, unknown>;
      const n3 = customNeeds(t, settings);
      if (!('why' in n3)) alts.push({ feats: [...n3.feats], apply: () => (setMap(t, `${lim.msg} The extra ones are left out here.`), true) });
    }
    /* (a map only the raised limits hold, big-maps, on a build without it: the extra pieces left out to the limits it
       holds, mapLimits.ts V1, or over one of its hard limits Harbor, told) */
    /* (a custom game, cup match, scrim, group's game, playtest or champion challenge; a Hangout's and an Endless run's maps
       are not its stored map: built-ins and places, and the run's listed below) */
    const v1 = !hang && !en && needs.feats.includes(RUST_FEAT_BIG_MAPS) && map && typeof map === 'object' ? mapLimitProblem(map as never, V1) : null;
    if (v1) {
      const m1 = v1.hard ? (BUILTIN_BY_ID.harbor as unknown as Record<string, unknown> | undefined) : (trimToLimits(map as never, V1) as unknown as Record<string, unknown>);
      const n5 = !m1 ? null : customNeeds(m1, settings);
      if (m1 && n5 && !('why' in n5)) alts.push({ feats: [...n5.feats], apply: () => (setMap(m1, v1.hard ? `${v1.msg} Playing Harbor instead (needs a server update).` : `${v1.msg} The extra ones are left out here (needs a server update).`), true) });
    }
    /* (Stomp on a build without it: the game without Stomp, told; the map stored without its default, and the rule, which
       such a build drops on its own, left in the settings: RUST_DEGRADE's stomp row, the same strip the in-page room uses) */
    const stD = RUST_DEGRADE[RUST_FEAT_STOMP];
    const st = needs.feats.includes(RUST_FEAT_STOMP) && map && typeof map === 'object' ? stD.strip({ map: map as never, settings: (settings ?? {}) as never }) : null;
    if (st) {
      const n4 = customNeeds(st.map as Record<string, unknown>, settings ? (st.settings as Record<string, unknown>) : null);
      if (!('why' in n4)) alts.push({ feats: [...n4.feats], apply: () => (setMap(st.map as Record<string, unknown>, degradeLine(stD.what)), true) });
    }
    /* (a jump count or instant pads on a build without them: the game without them, 2 jumps and pads on their timers, told;
       each alone, then both: RUST_DEGRADE's rows, degrade don't refuse) */
    const optF = map && typeof map === 'object' ? RUST_DEGRADE_MAP_OPTS.filter((f) => needs.feats.includes(f)) : [];
    const optSets: string[][] = optF.length > 1 ? [...optF.map((f) => [f]), optF] : optF.length ? [optF] : [];
    for (const fs of optSets) {
      type Su = Parameters<(typeof RUST_DEGRADE)[string]['strip']>[0];
      const so = fs.reduce<Su>((s, f) => RUST_DEGRADE[f].strip(s), { map: map as Su['map'], settings: (settings ?? {}) as Su['settings'] });
      const n5 = customNeeds(so.map as Record<string, unknown>, settings);
      if (!('why' in n5)) alts.push({ feats: [...n5.feats], apply: () => (setMap(so.map as Record<string, unknown>, degradeLine(fs.map((f) => RUST_DEGRADE[f].what).join(' and '))), true) });
    }
    const extra: string[] = [];
    /* (its lock holds: a process that opens it locked from config/<code>, roomLock.ts) */
    if (lockOn(this, code)) extra.push(ROOM_LOCK_FEAT);
    if (pt) extra.push(RUST_FEAT_PLAYTEST);
    if (lobby) extra.push(RUST_FEAT_GROUP_LIVE);
    needs.feats.push(...extra);
    for (const a of alts) a.feats.push(...extra);
    /* (a group's listed maps or an Endless run's over V1: a server with big-maps first, which plays them whole; else
       one without, the maps as servedMap gives such a build, said in softListNote's line) */
    if ((bigHard.length || bigSoft.length) && !needs.feats.includes(RUST_FEAT_BIG_MAPS)) {
      alts.unshift({ feats: [...needs.feats], apply: () => true });
      needs.feats.push(RUST_FEAT_BIG_MAPS);
    }
    const qFeats = new Set<string>();
    if (lobby) {
      const q = settings?.queue as { maps?: { mapId?: unknown }[] } | undefined;
      for (const e of Array.isArray(q?.maps) ? q.maps.slice(0, 50) : []) {
        const def = typeof e?.mapId === 'string' ? servedMap(this.api.resolveMap(e.mapId), false) : null;
        const why = def ? rustCustomMapWhy(def as never) : null;
        if (why) return skip(`a map in its queue (${String(e.mapId).slice(0, 40)}) is one the Rust room can't play (${why})`);
        for (const f of def ? rustMapFeats(def as never) : []) if (RUST_DEGRADE[f] && !needs.feats.includes(f)) qFeats.add(f);
      }
      /* (its queued maps' features asked for too, so a server that has them plays the lobby; on one without, the lobby
         goes there as before, told: such a build skips those maps or plays them without the feature) */
      if (qFeats.size) {
        const base = [...needs.feats];
        alts.unshift({ feats: base, apply: () => (this.degrade(code, `Queued maps with ${[...qFeats].map((f) => RUST_DEGRADE[f].what).join(' or ')} may be skipped (needs a server update)`), true) });
        needs.feats.push(...qFeats);
      }
    }
    if (onPlace) {
      const p = backupProcFor(c, region, line);
      if (!p) return skip(`no Backup place plays ${line} there`);
      const pl = backupPlaceOf(p);
      if (pl && at.skip?.includes(pl)) return skip('the page could not reach its Backup place');
      if (at.awake) {
        const g = this.rustProcHosts.lastGood(rustProcBase(p));
        if (!g || Date.now() - g.at > BACKUP_AWAKE_MS) return skip(`its place is not awake (another region's place is used only while awake)`);
      }
      let r = await this.placeBackupProc(p, region, { keep: CUSTOM_KEEP, feats: needs.feats });
      for (const a of alts) {
        if (!('why' in r) || !/does not play/.test(r.why)) break;
        const r2 = await this.placeBackupProc(p, region, { keep: CUSTOM_KEEP, feats: a.feats });
        if (!('why' in r2) && a.apply()) r = r2;
      }
      if ('why' in r) return skip(r.why);
      if (!this.backupRoom(code)) return skip(BACKUP_FULL_WHY);
      softListNote(this.rustProcHosts.lastGood(rustProcBase(p))?.feats);
      this.dir.set(code, {
        id: code, name: row.name, custom: true, code, map: '', mapId: '', mode: 'ctf', phase: 'countdown', humans: 0, bots: 0, teamSize: 4, score: [0, 0], queue: 'any',
        region, v: PROTOCOL_VERSION, at: Date.now(), host: p.id, port: p.port, rust: true, backup: true, runsOn: 'cloud',
      });
      if (this.rustCustomNew.size >= 2000) this.rustCustomNew.delete(this.rustCustomNew.values().next().value!);
      this.rustCustomNew.add(code);
      return { room: code, host: rustProcBase(p), region, backup: true, ...(r.boot ? { boot: true } : {}) };
    }
    const share = rustShare(c, region, line);
    if (!(share > 0)) return skip(`its line (${line}) has no Rust share`);
    const procs = rustProcs(c, region, line);
    if (!procs.length) return skip(`no Rust process plays ${line} there`);
    /* (a trial room, tick rate or keys ahead, needs a feature no Backup place has: never drawn by the share, only a
       share of 0 keeps it off Rust, as for every game) */
    if (!rustTakes(share, code, region, line, Date.now())) {
      this.rustNote(`share:${code}`, `a new custom game (${code}) in ${region} went to Node, not Rust, because the ${line} share (${share}) did not draw it`);
      return null;
    }
    const cands = await Promise.all(procs.map(async (p) => ({ p, h: await this.rustHealthFor(p, region) })));
    let r = rustChoose(cands, PROTOCOL_VERSION, this.rustSent, { keep: CUSTOM_KEEP, feats: needs.feats, ...(hang ? { hang } : {}), ...capGateOpt(this) });
    for (const a of alts) {
      if (!('why' in r)) break;
      const r2 = rustChoose(cands, PROTOCOL_VERSION, this.rustSent, { keep: CUSTOM_KEEP, feats: a.feats, ...(hang ? { hang } : {}), ...capGateOpt(this) });
      if (!('why' in r2) && a.apply()) r = r2;
    }
    if ('why' in r) return skip(r.why);
    softListNote(r.h.feats);
    this.dir.set(code, {
      id: code, name: row.name, custom: true, code, map: '', mapId: '', mode: 'ctf', phase: 'countdown', humans: 0, bots: 0, teamSize: 4, score: [0, 0], queue: 'any',
      region, v: PROTOCOL_VERSION, at: Date.now(), host: r.p.id, port: r.p.port, rust: true, runsOn: 'dedicated',
    });
    if (this.rustCustomNew.size >= 2000) this.rustCustomNew.delete(this.rustCustomNew.values().next().value!);
    this.rustCustomNew.add(code);
    return { room: code, host: rustProcBase(r.p), region };
  }
  /* A page back from a Rust room it couldn't join (cf=1: it closed before any message) for a custom game World put there
     and whose room never opened (no report yet, or a 1013 "map ..." refusal): the game plays on Backup now, so World
     holds the code as a Backup game at once (every later join and redial goes there, never to the Rust process again for
     this room), with a note naming the reason. A 1013 "map ..." (the Rust room can't play its map, server-rs custom.rs)
     also keeps the code off Rust for good (rustCustomBack). A room already open there keeps its place: one page's own
     failed connection doesn't move a game its players are in. */
  private rustCustomFell(code: string, cfwhy: string) {
    const e = this.dir.get(code);
    if (!e?.rust || !e.custom) return;
    const map = rustMapRefusal(cfwhy);
    if (!map && !this.rustCustomNew.has(code)) return;
    this.rustCustomNew.delete(code);
    if (map) {
      if (this.rustCustomBack.size >= 2000) this.rustCustomBack.delete(this.rustCustomBack.keys().next().value!);
      this.rustCustomBack.set(code, { why: map, at: Date.now() });
    }
    const was = rustProcOf(this.rustRoomsCfg(), e.host, e.port);
    const d: DirEntry = { ...e, runsOn: 'cloud', at: Date.now() };
    delete d.host;
    delete d.port;
    delete d.heard;
    delete d.rust;
    delete d.backup;
    this.dir.set(code, d);
    this.rustNote(`fell:${code}`, `custom game ${code} went to Backup: its Rust room${was ? ` (${rustProcOpsId(was)})` : ''} ${map ? `can't play it (${map})` : `closed before the game (${cfwhy.slice(0, 60) || 'no reason'})`}`);
  }

  private farSeat(home: Region, waker: Waker): { home: Region; starting: boolean; eta: number } | null {
    const w = this.fleet.wakeView().find((x) => x.region === home);
    if (!w) return null;
    const may = this.fleet.wakeAdmit(home, waker);
    return { home, starting: w.booting || (w.starting && may), eta: w.eta };
  }

  /* (cfrc: the page's say on a join back after it couldn't reach where it was sent, rustBackup.ts NoBox) */
  /* (cf: the places the page could not reach, cfat, while it may try another, and whether this is a new room no join
     named, which may go to another region's place: placeBackup) */
  private async placeRoom(id: string, region: Region, queue: Queue, wantMap: string, kind: PlaceKind, nobox: boolean, conf: RoomHostConfig | null, noboxWhy = '', cfrc: string | null = null, cf: { skip: readonly string[]; fresh: boolean; waker?: Waker | null } = { skip: [], fresh: false }): Promise<Record<string, unknown>> {
    const urls = conf?.regions[region];
    const e: DirEntry = {
      id, name: 'Public game', custom: false, code: null, map: wantMap ? BUILTIN_BY_ID[wantMap].name : '', mapId: wantMap, mode: 'ctf', phase: 'countdown', humans: 1, bots: 0,
      teamSize: queueTeamSize(queue), score: [0, 0], region, v: PROTOCOL_VERSION, queue, at: Date.now(), host: 'new',
    };
    this.dir.set(id, e);
    let backup: Record<string, unknown> | null = null;
    const toBackup = async () => {
      backup = await this.placeBackup(id, region, queue, kind, { wantMap, nobox, cfrc, skip: cf.skip, fresh: cf.fresh });
    };
    if (!urls?.length) {
      if (!this.backupAny(region, id, cf.fresh)) return (this.tsNote(id, tsWhy('no-place')), { room: id });
      const placing = toBackup().finally(() => this.placing.delete(id));
      this.placing.set(id, placing);
      await placing;
      return backup ?? { room: id };
    }
    let fallback: string | undefined;
    const placing = (async () => {
      const r = nobox ? { why: `the page could not reach its box${noboxWhy ? ` (closed ${noboxWhy})` : ''}` } : !placeShare(kind) ? { why: 'this kind of room plays on Cloud' } : await this.hosts.pick(urls, region, PROTOCOL_VERSION, placeShare(kind), placeKeep(kind));
      if (r && 'host' in r) {
        e.host = r.host.id;
        e.port = r.host.port!;
      } else {
        delete e.host;
        /* (a mini-game on Cloud while the servers have no spare room is the rule, not a fallback) */
        fallback = placeShare(kind) === 1 ? r?.why : undefined;
        this.ops.hostNote(`${id} placed on Cloud because ${r?.why ?? 'no box answered'}`);
        if (this.backupAny(region, id, cf.fresh)) {
          e.host = 'new';
          await toBackup();
          if (!backup) delete e.host;
        } else this.tsNote(id, tsWhy('no-place'));
      }
    })().finally(() => this.placing.delete(id));
    this.placing.set(id, placing);
    await placing;
    if (backup) return backup;
    const box = this.boxUrl(e);
    return { room: id, ...(box ? { host: box } : { cf: true, ...(fallback ? { fallback } : {}) }) };
  }

  /* the kinds a Backup place takes: every ready kind (rustBackup.ts backupKinds) */
  private placeKinds(): readonly BackupKind[] {
    this.rustRoomsCfg();
    return backupKinds(this.rustRoomsBase);
  }
  private async placeBackupProc(p: RustProc, region: Region, o: { keep?: number; feats?: readonly string[] } = {}): Promise<{ boot: boolean } | { why: string }> {
    const base = rustProcBase(p);
    const read = async () => {
      await this.rustProcHosts.check(base, region, 0, RUST_FIRST_READ_MS).catch(() => undefined);
      return this.rustProcHosts.lastGood(base);
    };
    let good = this.rustProcHosts.lastGood(base);
    if (!good || Date.now() - good.at > HEALTH_FRESH_MS) good = await read();
    const heard = BACKUP_LINE_HEARD.includes(p.line);
    if (!good && (o.feats?.length || heard)) {
      const st = await this.wakePlace(p);
      if ('why' in st) return st;
      const sib = heard ? (this.rustRoomsCfg()?.regions[region]?.procs ?? []).find((x) => x.backup && x.id === p.id && x.line === 'ctf') : undefined;
      let sibUp = false;
      for (let i = 0; !good && i < BACKUP_FIRST_UP_MS / 300; i++) {
        await new Promise((r) => setTimeout(r, 300));
        good = await read();
        if (good || !sib) continue;
        /* (its Capture the flag process answered a read ago and this one still says nothing) */
        if (sibUp) break;
        const sb = rustProcBase(sib);
        await this.rustProcHosts.check(sb, region, 0, RUST_FIRST_READ_MS).catch(() => undefined);
        const sg = this.rustProcHosts.lastGood(sb);
        sibUp = !!sg && Date.now() - sg.at < 2_000;
      }
    }
    const r = backupChoose(p, good, good ? Date.now() - good.at : Infinity, PROTOCOL_VERSION, good ? this.rustSent.of(good) : 0, o);
    if ('why' in r) return r;
    let boot = r.boot;
    if (boot) {
      const st = await this.wakePlace(p);
      if ('why' in st) return st;
      boot = st.state !== 'up';
    } else if (good) this.rustSent.add(good);
    this.backupUsed.set(p.id, Date.now());
    return { boot };
  }
  /* a place woken (its object's /status: up, starting or sleeping, woken now), or why not */
  private async wakePlace(p: RustProc): Promise<{ state: string } | { why: string }> {
    const st = (await containerFetch(this.env, `${p.url}/status`, { signal: AbortSignal.timeout(3000) }).then((x) => (x.ok ? x.json() : null)).catch(() => null)) as { state?: string; msg?: string } | null;
    if (!st) return { why: 'its place did not answer' };
    if (st.state === 'failing') return { why: `its place is failing${st.msg ? ` (${st.msg})` : ''}` };
    return { state: String(st.state) };
  }
  /* A fresh room World makes without a join to wait on (the waiting line's games, bot games gathered, a group's public
     game: freshRoom, groupRoom) on the region's Backup place, when no Dedicated server took it: synchronous, from the
     process's last good answer (rustBackup.ts backupChoose: awake and passing the gate, or asleep with an answer that
     could take it, or none heard yet; woken now without waiting, its pages wait for it at the join). Its line: the
     room's own, or Capture the flag for "any". null: the TypeScript Backup room, noted. */
  /* (the last reason backupNow gave, for the count of rooms left on the TypeScript room: tsRoomTally.ts) */
  private backupNowWhy = '';
  private backupNow(region: Region, queue: Queue, kind: BackupKind): { p: RustProc; line: Queue; region: Region } | null {
    this.backupNowWhy = tsWhy('no-place');
    if (!this.backupAny(region, undefined, true)) return null;
    if (BACKUP_ELSEWHERE) {
      let first: string | null = null;
      for (const r of backupOrder(region, this.backupRegions())) {
        const got = this.backupNowAt(r, queue, kind);
        if (got) {
          if (r !== region) this.rustNote(`backup-far:${kind}:${region}:${r}`, `a new ${kind} ${queue} room in ${region} went to ${r}'s Backup place, because its own ${first ?? 'could not take it'}`);
          return { ...got, region: r };
        }
        first ??= this.backupNowWhy;
      }
      if (first) this.backupNowWhy = first;
      return null;
    }
    const got = this.backupNowAt(region, queue, kind);
    return got ? { ...got, region } : null;
  }
  private backupNowAt(region: Region, queue: Queue, kind: BackupKind): { p: RustProc; line: Queue } | null {
    if (!this.backupOn(region)) return (this.backupNowWhy = tsWhy('no-place')), null;
    const line = this.rustLineFor(queue);
    const note = (why: string) => ((this.backupNowWhy = why), this.rustNote(`backup:${kind}:${region}:${why}`, `a new ${kind} ${queue} room in ${region} went to the TypeScript Backup room, not a Rust one, because ${why}`), null);
    const may = backupMay({ kind, line, wantMap: '', spec: false, nobox: false, cfrc: null, kinds: this.placeKinds() });
    if (may) return note(may);
    const p = backupProcFor(this.rustRoomsCfg(), region, line);
    if (!p) return note(`no Backup place plays ${line} there`);
    const base = rustProcBase(p);
    const good = this.rustProcHosts.lastGood(base);
    const age = good ? Date.now() - good.at : Infinity;
    if (age > HEALTH_FRESH_MS) void this.rustProcHosts.check(base, region, HEALTH_FRESH_MS, RUST_FIRST_READ_MS).catch(() => {});
    const r = backupChoose(p, good, age, PROTOCOL_VERSION, good ? this.rustSent.of(good) : 0);
    if ('why' in r) return note(r.why);
    if (r.boot) void this.wakePlace(p);
    else if (good) this.rustSent.add(good);
    this.backupUsed.set(p.id, Date.now());
    return { p, line: line as Queue };
  }
  /* Backup on the Rust room (rustBackup.ts, roomContainers.ts): is a place on for this region */
  /* (id: the room being placed, never counted against itself) */
  private backupOn(region: string, id?: string): boolean {
    if (!rustAllProcs(this.rustRoomsCfg()).some((p) => p.backup && p.region === region)) return false;
    return this.backupRoom(id);
  }
  /* MAX_ROOMS guards the Backup path's bill (roomCap.ts `cloud`, never raised by what Dedicated servers say): may one
     more room go on a Backup place, in any region. Asked by every path before it tries a place and again where it writes
     the room (placeBackup, placeRustCustom, backupNow), so rooms placed at the same moment can't pass it together */
  private backupHeld = new Set<string>();
  private backupRoom(id?: string): boolean {
    const cap = this.cap();
    let n = this.dir.cloudCount - (id !== undefined && this.dir.cloudHas(id) ? 1 : 0);
    for (const h of this.backupHeld) if (h !== id && !this.dir.cloudHas(h)) n++;
    if (n < cap.cloud) return true;
    this.rustNote('backup-cap', `the Backup path holds ${n} rooms, MAX_ROOMS is ${cap.cloud}: no new room there until one closes`);
    return false;
  }
  /* may a new room go to a Backup place: its region's, or with BACKUP_ELSEWHERE and a new room no join named (fresh)
     another region's; MAX_ROOMS first either way */
  private backupAny(region: string, id: string | undefined, fresh: boolean): boolean {
    if (!this.backupRoom(id)) return false;
    return this.backupOn(region, id) || (BACKUP_ELSEWHERE && fresh && this.backupRegions().length > 0);
  }
  /* when World last placed a room on each place (its processes are read while it has rooms or took one lately) */
  private backupUsed = new Map<string, number>();
  private backupActive(): Set<string> {
    const now = Date.now();
    const out = new Set<string>();
    for (const [host, at] of this.backupUsed) if (now - at < BACKUP_ACTIVE_MS) out.add(host);
    for (const e of this.dir.values()) if (e.backup && e.host && now - e.at < ROOM_STALE_MS) out.add(e.host);
    return out;
  }
  private async placeBackup(id: string, region: Region, queue: Queue, kind: PlaceKind, o: { wantMap: string; nobox: boolean; cfrc: string | null; skip?: readonly string[]; fresh?: boolean }): Promise<Record<string, unknown> | null> {
    const c = this.rustRoomsCfg();
    const line = this.rustLineFor(queue);
    const note = (why: string) => {
      this.tsNote(id, why);
      this.rustNote(`backup:${region}:${why}`, `a new ${queue} room in ${region} went to the TypeScript Backup room, not a Rust one, because ${why}`);
      return null;
    };
    const skip = BACKUP_ELSEWHERE ? o.skip ?? [] : [];
    const mapOk = BACKUP_MAP_ASK && !!o.wantMap && rustMapAsk(line, o.wantMap);
    const may = backupMay({ kind: backupKindOf(kind), label: kind, line, wantMap: o.wantMap, spec: false, nobox: o.nobox, cfrc: o.cfrc, kinds: this.placeKinds(), mapOk, retry: skip.length > 0 });
    if (may) return note(may);
    if (!this.backupRoom(id)) return note(BACKUP_FULL_WHY);
    const order = BACKUP_ELSEWHERE && o.fresh ? backupOrder(region, this.backupRegions()) : [region];
    let first = '';
    const held = !this.backupHeld.has(id);
    this.backupHeld.add(id);
    try {
      for (const r of order) {
        const p = backupProcFor(c, r, line);
        const place = p ? backupPlaceOf(p) : null;
        const res = !p || !place ? { why: `no Backup place plays ${line} there` } : skip.includes(place) ? { why: 'the page could not reach its Backup place' } : await this.placeBackupProc(p, r);
        if ('why' in res) {
          first ||= res.why;
          continue;
        }
        const boot = res.boot;
        /* (another region's place: the room named for it; a join waiting on this placement holds the entry, so it moves) */
        const rid = r === region ? id : id.replace(`pub-${region}-`, `pub-${r}-`);
        if (r !== region) this.rustNote(`backup-far:${region}:${r}`, `a new ${queue} room in ${region} went to ${r}'s Backup place, because its own ${first || 'could not take it'}`);
        /* (the entry match listed is changed in place: a join in the same moment waiting on this placement holds it) */
        /* (the count again where the room is written: another placement may have taken the last room while this one waited) */
        if (!this.backupRoom(id)) return note(BACKUP_FULL_WHY);
        const was = this.dir.get(id);
        const e: DirEntry = {
          id: rid, name: 'Public game', custom: false, code: null, map: mapOk ? BUILTIN_BY_ID[o.wantMap].name : '', mapId: mapOk ? o.wantMap : '', mode: rustLineMode(line), phase: 'countdown', humans: was?.humans ?? 1, bots: 0,
          teamSize: queueTeamSize(line), score: [0, 0], region: r, v: PROTOCOL_VERSION, queue: line === queue ? queue : (line as Queue), at: Date.now(), host: p!.id, port: p!.port, rust: true, backup: true, runsOn: 'cloud',
        };
        if (was) Object.assign(was, e);
        if (rid !== id) this.dir.delete(id);
        this.dir.set(rid, was ?? e);
        return { room: rid, host: rustProcBase(p!), backup: true, ...(rid !== id ? { region: r } : {}), ...(boot ? { boot: true } : {}) };
      }
      return note(first);
    } finally {
      if (held) this.backupHeld.delete(id);
    }
  }
  /* the regions with a Backup place on */
  private backupRegions(): string[] {
    return [...new Set(rustAllProcs(this.rustRoomsCfg()).filter((p) => p.backup && p.region).map((p) => p.region as string))];
  }

  /* World telling a room something (evict, mute, move): its Durable Object, or its box with the shared key */
  roomCall(room: string, pathAndQuery: string, init: RequestInit = { method: 'POST' }, ms = 5000): Promise<Response> {
    /* (a Rust test room's: its process, rustTest.ts; never a move, which only Node rooms take: rustCallRefused) */
    const rc = this.rustDir.has(room) ? this.rustCfg() : null;
    if (rc && rustCallRefused(pathAndQuery)) {
      if (this.rustRefused.note('move', `move to ${room} refused: ${RUST_REFUSED_WHY.move}`)) this.ops.hostNote(`a move to the Rust test room refused: ${RUST_REFUSED_WHY.move}`);
      return Promise.resolve(Response.json({ refused: 'move', why: RUST_REFUSED_WHY.move }, { status: 403 }));
    }
    /* (its own port of the pair) */
    const box = rc ? rustBase(rc, this.rustDir.get(room)?.port) : this.boxUrl(this.dir.get(room));
    if (box && this.env.ROOM_HOST_KEY) {
      const headers = new Headers(init.headers);
      headers.set('x-tb-host-key', this.env.ROOM_HOST_KEY);
      return this.ctlFetch(`${httpOf(box)}/__host/${pathAndQuery}${pathAndQuery.includes('?') ? '&' : '?'}room=${encodeURIComponent(room)}`, { ...init, headers, signal: AbortSignal.timeout(ms) });
    }
    return this.env.ROOMS.get(this.env.ROOMS.idFromName(room)).fetch(`https://room/__internal/${pathAndQuery}`, init);
  }

  /* World's live call on a group's custom game (groups.ts hooks: the leader's map, map queue, settings, co-leaders): to
     its Rust process when it runs there (/__host/<path> with the host key, server-rs grouplive.rs; a build without it
     answers 404, which the group reads as the Durable Object's 409), else to its Durable Object as before */
  private groupCall(code: string, path: 'group-map' | 'group-queue' | 'group-settings' | 'group-cohosts', body: unknown): Promise<Response> {
    const e = this.dir.get(code);
    const base = e?.rust && this.env.ROOM_HOST_KEY ? this.boxUrl(e) : null;
    if (base) return this.ctlFetch(`${httpOf(base)}/__host/${path}?room=${encodeURIComponent(code)}`, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', 'x-tb-host-key': this.env.ROOM_HOST_KEY! }, signal: AbortSignal.timeout(5000) });
    return this.env.ROOMS.get(this.env.ROOMS.idFromName(code)).fetch(`https://room/__internal/${path}`, { method: 'POST', body: JSON.stringify(body) });
  }

  /* the rooms an account is in, from the reports and its seats (a place and a game: seatKinds.ts) */
  private roomsOf(user: number) {
    const out = new Set<string>();
    for (const [id, e] of this.seats) if (e.users.includes(user)) out.add(id);
    for (const r of seatRooms(this.lastSeat.get(user), Date.now())) out.add(r);
    return out;
  }
  /* the accounts in a room, from its reports and the seats since (World's seat): its last report's list, or, before
     its first report, those whose last seat is there */
  membersOf(room: string): number[] {
    const e = this.seats.get(room);
    if (e) return e.users;
    const out: number[] = [];
    const now = Date.now();
    for (const [u, s] of this.lastSeat) if (seatRooms(s, now).includes(room)) out.push(u);
    return out;
  }
  voiceHoldMs = 1500;
  voiceRetryMs = [0, 2_000, 10_000, 30_000, 90_000];
  voiceRetryWaitMs = 5000;
  voiceWaiting = new Map<string, VoiceWait>();
  /* (waiting pairs per joiner, `u <id>`, and per room, `r <id>`) */
  voiceWaitEach = new Map<string, number>();
  /* one queue for every background call, World-wide (S4): at most VOICE_HOLD_CALLS in flight, the rest wait their turn */
  voiceBgRun = 0;
  voiceBgWait: (() => void)[] = [];
  /* the rooms and who's in them, from the reports of the last ROOM_STALE_MS */
  private presenceRooms() {
    const now = Date.now();
    /* (a race series' record outlives a late report: raceSeries.ts keeps the room's last member list) */
    for (const [id, e] of this.seats) if (now - e.at > ROOM_STALE_MS) this.seats.delete(id);
    this.api.raceSeries.sweep(now);
    return [...this.seats.values()];
  }
  private colo: string | undefined;
  /* World's data center for healthz, looked up in the background at start ('?' until it's known) */
  private lookupColo() {
    this.colo = '?';
    void fetch('https://www.cloudflare.com/cdn-cgi/trace').then((r) => r.text()).then((t) => (this.colo = /colo=(\w+)/.exec(t)?.[1] ?? '?')).catch(() => (this.colo = undefined));
  }
  /* when room_configs last had its old rows taken out (createRoom) */
  private configsCleaned = 0;
  private seq = 0;
  private born = Date.now();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const sql = sqlFor(ctx);
    this.sql = sql;
    /* (before the database opens: its schema adds the index's triggers when it's on) */
    setNameSearch(env.TAGBALLS_NAME_SEARCH);
    
    
    
    
    const db = makeDb(sql);
    /* hot reads kept in memory a few seconds (hotCache.ts) */
    db.hot = new HotCache();
    roomConfigsSchema(sql);
    /* rooms' writes saved once (hostOnce.ts) */
    hostOnceSchema(sql);
    /* One-off account fix, set for a single deploy with `--var LINK_GOOGLE:<new account>><old account>`: moves the
       Google login from a just-made account onto an older one (keeping the older one's progress) and deletes the
       new one. Runs once per value: it's recorded in site_settings. */
    const link = env.LINK_GOOGLE;
    if (link && link.includes('>') && !db.setting(`link:${link}`)) {
      const [fromName, toName] = link.split('>');
      const from = db.userByName(fromName), to = db.userByName(toName);
      if (from?.google_sub && to && from.id !== to.id && !to.google_sub) {
        const sub = from.google_sub;
        db.deleteUser(from.id);
        db.setGoogle(sub, to.id);
        console.log(`linked the Google login of ${fromName} to ${toName}`);
      } else console.log(`LINK_GOOGLE ${link}: nothing to do`);
      db.setSetting(`link:${link}`, String(Date.now()));
    }
    /* global chat lives in its own object (chatCore.ts): its lines move there once from the old table */
    const chatStub = () => env.CHAT!.get(env.CHAT!.idFromName('chat'), { locationHint: 'wnam' });
    const chat = env.CHAT ? remoteChatStore(chatStub) : undefined;
    if (env.CHAT && !db.setting('chat-moved')) {
      const lines = legacyChatLines(sql);
      void chatStub()
        .fetch('https://chat/import', { method: 'POST', body: JSON.stringify({ lines }) })
        .then((r) => r.ok && db.setSetting('chat-moved', String(Date.now())))
        .catch((e) => console.error('chat move', e));
    }
    /* social polls that changed: every presence object hears it within a quarter second (socialBump.ts, presence.ts) */
    if (env.PRESENCE) {
      const pending = new Set<number>();
      let timer: ReturnType<typeof setTimeout> | null = null;
      setSocialSink((uids) => {
        for (const u of uids) pending.add(u);
        timer ??= setTimeout(() => {
          timer = null;
          const body = JSON.stringify({ uids: [...pending] });
          pending.clear();
          for (let k = 0; k < PRESENCE_SHARDS; k++)
            void env.PRESENCE!.get(env.PRESENCE!.idFromName(`presence-${k}`), { locationHint: 'wnam' })
              .fetch('https://presence/bump', { method: 'POST', body })
              .catch(() => {});
        }, 250);
      });
    }
    this.api = new Api(db, {
      chat,
      secureCookies: true,
      /* verified solo runs (soloRuns.ts): the replay in the helpers Worker (its stateless /solo-verify, one request a
         run, its own CPU); SOLO_VERIFY '1' (staging) turns them on with SOLO_VERIFY_LIVE off */
      ...(env.SOLO_VERIFY === '1' ? { soloOn: true } : {}),
      soloVerify: async (def, sub, opts?: SoloVerifyOpts) => {
        if (!env.HELPERS) return { ok: false, code: 'engine', why: 'The checker is not ready.', ms: 0 };
        const r = await env.HELPERS.fetch('https://helpers/solo-verify', { method: 'POST', body: JSON.stringify({ def, sub, ...(opts?.partial ? { partial: true } : {}) }), headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(20_000) });
        return (await r.json()) as SoloVerdict;
      },
      allowedOrigins: originsFrom(env.PAGE_ORIGINS),
      /* the database size guard */
      dbBytes: () => this.dbBytes(),
      /* map backups (mapBackup.ts): the bucket while bound, and a run started now by an admin */
      /* every game's kept replay (replaysAll.ts): the bucket while bound */
      replays: { store: () => (this.env.REPLAYS ? r2ReplayStore(this.env.REPLAYS) : null) },
      backups: {
        store: () => this.backupStore(),
        tick: (start) => this.backupTick(start),
      },
      /* the forum Worker (forumHome.ts): erasures and the export; it keeps its own storage */
      forum: env.FORUM ? {
        erase: async (uid) => (await forumStub(env.FORUM!).fetch(`https://forum/__internal/erase?uid=${uid}`, { method: 'POST', signal: AbortSignal.timeout(3000) })).ok,
        stats: async (uid) => {
          const r = await forumStub(env.FORUM!).fetch(`https://forum/__internal/stats?uid=${uid}`, { signal: AbortSignal.timeout(1500) });
          if (!r.ok) throw new Error(`forum ${r.status}`);
          return r.json();
        },
        forget: (uid) => forumStub(env.FORUM!).fetch(`https://forum/__internal/forget?uid=${uid}`, { method: 'POST', signal: AbortSignal.timeout(3000) }).then((r) => r.body?.cancel()),
        export: async (uid) => {
          const r = await forumStub(env.FORUM!).fetch(`https://forum/__internal/export?uid=${uid}`, { signal: AbortSignal.timeout(10_000) });
          if (!r.ok) throw new Error(`forum ${r.status}`);
          return r.json();
        },
      } : undefined,
      googleClientId: env.GOOGLE_CLIENT_ID || undefined,
      /* site update notices (updates.ts) */
      deployKey: env.DEPLOY_KEY || undefined,
      opsKey: env.OPS_KEY || undefined,
      /* the summary feed's read token (adminSummary.ts) */
      summaryToken: env.SUMMARY_TOKEN || undefined,
      /* the Access page's set or not set (adminAccess.ts): presence only, never the value or its length */
      envHas: (name: string) => {
        const v = (env as unknown as Record<string, unknown>)[name];
        return typeof v === 'string' && v.length > 0;
      },
      versionId: env.CF_VERSION_METADATA?.id || env.BUILD || undefined,
      joinLimitProbe: () => this.joinLimitProbe(),
      build: env.BUILD,
      bannerOverride: env.SITE_BANNER || undefined,
      challengeTest: env.CHALLENGE_TEST === '1',
      status: env.STATUS ? statusHooks(env.STATUS) : undefined,
      statusNotes: env.STATUS_NOTES,
      hubAlerts: { discord: !!env.OPS_ALERT_WEBHOOK, ntfy: !!env.NTFY_URL, relay: false },
      hubStaging: env.STAGING === '1',
      allRooms: () => this.liveRooms(true),
      adminIds: env.ADMIN_IDS,
      payAlert: (text) => {
        const sent = alertChannels({ discord: env.OPS_ALERT_WEBHOOK, ntfy: env.NTFY_URL, ntfyToken: env.NTFY_TOKEN })
          .send({ kind: 'alert', key: 'pay', text })
          .then((r) => {
            if (!r.some((c) => c.ok)) console.error(`pay alert not delivered: ${r.map((c) => `${c.channel} ${c.why ?? c.status}`).join(', ') || 'no channel set'}`);
          }, () => {});
        ctx.waitUntil(sent);
      },
      /* Where players are (whereStats.ts): regions with a Dedicated server */
      boxRegions: () => Object.keys(this.hostCfg().regions),
      /* (bot seats in a ranked 2 v 2 only where a Dedicated process names ranked-match: rankedLine.ts) */
      rankedMatchIn: (region) => rustAllProcs(this.rustRoomsCfg()).some((p) => p.region === region && !p.backup && !p.drain && !!this.rustProcHosts.lastGood(rustProcBase(p))?.feats?.includes(RUST_FEAT_RANKED_MATCH)),
      rankedModesIn: (region) => rustAllProcs(this.rustRoomsCfg()).some((p) => p.region === region && !p.backup && !p.drain && !!this.rustProcHosts.lastGood(rustProcBase(p))?.feats?.includes(RUST_FEAT_RANKED_MODES)),
      /* (plain overtime in a ranked match where the region's Dedicated servers name ranked-ot: rankedLine.ts plainOtIn) */
      rankedOtIn: (region) => rustAllProcs(this.rustRoomsCfg()).some((p) => p.region === region && !p.backup && !p.drain && !!this.rustProcHosts.lastGood(rustProcBase(p))?.feats?.includes(RUST_FEAT_RANKED_OT)),
      /* (ranked Capture ends at a lead of 5 where the region's Dedicated servers name ranked-lead: rankedLine.ts leadIn) */
      rankedLeadIn: (region) => rustAllProcs(this.rustRoomsCfg()).some((p) => p.region === region && !p.backup && !p.drain && !!this.rustProcHosts.lastGood(rustProcBase(p))?.feats?.includes(RUST_FEAT_RANKED_LEAD)),
      /* (a ranked room's phase and who is in it now, from its own reports: the matchup opens once its game started) */
      rankedRoomNow: (code) => roomNowOf(this.seats.get(code), Date.now(), this.born),
      /* (the ranked queue: a ranked room's phase and its end, from its own last report; memory only) */
      rankedRoomClock: (code) => { const c = this.rkClock.get(code); return c && Date.now() - c.at <= RANKED_QUEUE.clockStaleMs ? c : null; },
      /* (a casual game this account left during play has not sent its record: casualLeft.ts) */
      rankedCasualOpen: (user) => casualOpen(this.sql, user, Date.now()),
      ice: { turnKeyId: env.TURN_KEY_ID || undefined, turnToken: env.TURN_KEY_API_TOKEN || undefined, iceJson: env.VOICE_ICE || undefined },
      relay: this.relay,
      guestVoice: () => guestVoiceOn(env.VOICE_GUESTS),
      callsOn: () => callsOn(env.VOICE_CALLS),
      callRelayOn: () => callsOn(env.VOICE_CALL_RELAY),
      push: pushKeysFrom(env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_JWK),
      email: emailConfigFrom(env as unknown as Record<string, string | undefined>),
      maxHosted: Number(env.MAX_HOSTED) || undefined,
      /* World sees the same bindings as the router: no RELAY, no hosting offered */
      relayReady: !!env.RELAY,
      /* seated in a game or a place now (voice relay credentials, api.ts voiceSeatRefusal; voiceSeat.ts): a fresh room
         report lists the account or guest, or World seated the account in either kind in the last 2 minutes */
      voiceSeated: (who) => voiceSeatedNow(who, this.seats.values(), 'user' in who ? this.lastSeat.get(who.user) : undefined, Date.now(), ROOM_STALE_MS),
      guestFrom: (gid, ip) => this.guestNets.from(gid, ip),
      rooms: () => this.liveRooms().filter((r) => r.mapId),
      /* who is in a game, as its room last reported it (gamesWho.ts): the Games list's hover card */
      roomWho: (id) => {
        const e = this.dir.get(id), s = this.seats.get(id);
        return e && Date.now() - e.at <= ROOM_STALE_MS ? { summary: e, who: s?.who } : null;
      },
      /* a race series' writer and readers (raceSeries.ts): the room's last report, under a minute old (older: the store's) */
      roomSeat: (id) => {
        const s = this.seats.get(id);
        return s && Date.now() - s.at <= ROOM_STALE_MS ? seriesSeat(s, this.dir.get(id)?.people) : null;
      },
      /* room boxes by region (shared/hostsView.ts): the last health answers; the 30 s check keeps them fresh */
      hosts: () => {
        this.hostsHotAt = Date.now();
        this.hostsTick();
        return this.env.ROOM_HOST_KEY ? this.hosts.regionViews(this.hostCfg().regions) : [];
      },
      wake: () => this.fleet.wakeView(),
      /* (wake: this caller's, starting only when it is booting or this caller may wake it, as farSeat: GET /api/hosts
         is region-wide and cached for everyone) */
      wakeNote: (region, who) => {
        const w = this.fleet.wakeView().find((x) => x.region === region) ?? null;
        const may = !!w && this.fleet.wakeAdmit(region, who);
        return { wake: w && { ...w, starting: !!w.booting || (w.starting && may) }, woke: false };
      },
      evict: (room, user, why) => evictFrom(this, room, user, why),
      kick: async (user, why) => {
        const reported = [...this.seats.values()].some((e) => e.users.includes(user));
        const rooms = this.roomsOf(user);
        for (const e of this.seats.values()) e.users = e.users.filter((u) => u !== user);
        this.lastSeat.delete(user);
        await Promise.all([...rooms].map((id) => evictFrom(this, id, user, why)));
        return reported;
      },
      mute: async (user, until) => {
        await Promise.all(
          [...this.roomsOf(user)].map((id) =>
            this.roomCall(id, `mute?user=${user}&until=${until}`).catch(() => {}),
          ),
        );
      },
      /* a block made or lifted: each room both are in links them neither way in voice from now (server-rs voice.rs
         voice-block; a room on older code answers 404, and its own join-time list still holds) */
      /* (every room the blocker is in, the other there or not: its own list there names the other, so a later join by
         the other stays apart, beside World's call at that join, voiceHold; a lift reaches the same rooms) */
      voiceBlock: async (user, other, on) => {
        await Promise.all(
          [...this.roomsOf(user)].map((id) =>
            this.roomCall(id, `voice-block?user=${user}&other=${other}&on=${on ? 1 : 0}`).then((r) => void r.body?.cancel().catch(() => {}), () => {}),
          ),
        );
      },
      hideOnline: async (user, hide, at) => {
        await Promise.all(
          [...this.roomsOf(user)].map((id) =>
            this.roomCall(id, `hide-online?user=${user}&on=${hide ? 1 : 0}&at=${at}`).then((r) => void r.body?.cancel().catch(() => {}), () => {}),
          ),
        );
      },
      /* a shared draft's live session (cowork.ts) runs in its own GameRoom, edit-<draft id>: tell it at once */
      editAccess: async (doc, userId, role) => {
        await this.env.ROOMS.get(this.env.ROOMS.idFromName(`edit-${doc}`))
          .fetch('https://room/__internal/edit-access', { method: 'POST', body: JSON.stringify({ user: userId, role }) })
          .catch(() => {});
      },
      /* a draft link turned off or reset (draftLinks.ts): the same session puts out those in only through it */
      editLink: async (doc, kind, guestsOnly, msg) => {
        await this.env.ROOMS.get(this.env.ROOMS.idFromName(`edit-${doc}`))
          .fetch('https://room/__internal/edit-access', { method: 'POST', body: JSON.stringify({ link: kind, guestsOnly, msg }) })
          .catch(() => {});
      },
      presence: () => this.presenceRooms(),
      createRoom: (def, name, req, extra) => {
        /* custom and private games get at most their share of the ceiling (roomCap.ts) */
        if (!this.fits('private')) throw new Error('Servers are busy right now. Try again in a minute.');
        const r = req.headers.get('x-region');
        const region: Region = isRegion(r) ? r : 'wnam';
        /* (a code no kept setup has: a random repeat of a live code replaced its setup, and with it its lock, roomLock.ts) */
        const fresh = () => LETTER[region] + randomToken(8).replace(/[^a-z0-9]/gi, '').slice(0, 5).toLowerCase().padEnd(5, 'x');
        let code = fresh();
        /* (nor a code a test room had: its mark says no durable writes for 90 days, roomWrites.ts no_write_rooms) */
        const taken = (c: string) => !!sql.get('SELECT 1 AS x FROM room_configs WHERE code = ?', c) || noWriteMarked(sql, c);
        for (let i = 0; i < 8 && taken(code); i++) code = fresh();
        if (taken(code)) throw new Error('Servers are busy right now. Try again in a minute.');
        this.lockKept.delete(code);
        if (extra?.challenge) {
          const react = undefined;
          
        }
        sql.run('INSERT OR REPLACE INTO room_configs (code, def, name, created, playtest, endless, hangout, challenge, runs, trial) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', code, JSON.stringify(def), name, Date.now(), extra?.playtest ?? null, extra?.endless ? JSON.stringify(extra.endless) : null, extra?.place ? JSON.stringify(extra.place) : extra?.hangout ? 1 : null, extra?.challenge ? JSON.stringify(extra.challenge) : null, extra?.runs === 'cloud' ? 'cloud' : null, null);
        /* (a test room's durable record, never dropped with its config: roomWrites.ts roomMayWrite) */
        /* (a day's rooms kept, and any older one whose room still runs: roomPlace.ts configsToDrop; the cleanup at
           most every 10 minutes, by the index, and only once every room has reported since World started) */
        const now = Date.now();
        const warm = now - this.born > Math.max(REPORT_BEAT_MS, ROOM_BEAT_MS) + 4000;
        if (warm && now - this.configsCleaned > 600_000) {
          this.configsCleaned = now;
          const old = sql.all<{ code: string; created: number }>('SELECT code, created FROM room_configs WHERE created < ?', now - CONFIG_KEEP_MS);
          const live = liveCodes(this.liveRooms(true));
          for (const c of configsToDrop(old, live, now, warm)) sql.run('DELETE FROM room_configs WHERE code = ?', c);
        }
        return code;
      },
      waiting: { freshRoom: (o) => this.freshRoom(o), busiest: () => this.busiestNow(), joinerRoom: (o) => this.joinerRoom(o), joinerRooms: () => this.joinerRooms(), planSkip: (region, why) => this.placeTally.planSkip(region, why), playing: () => this.playingByRegion(), secret: () => this.env.ROOM_HOST_KEY, jSeat: (room) => this.jSeat(room), jGoto: (o) => this.jGoto(o) },
      /* (every running room has reported since World started: the wait placeCustom gives a game made before then) */
      roomsHeard: () => Date.now() - this.born > Math.max(REPORT_BEAT_MS, ROOM_BEAT_MS) + 4000,
      cups: {
        roomState: (code: string) => {
          const e = this.dir.get(code);
          return e && Date.now() - e.at < ROOM_STALE_MS ? { phase: e.phase, people: e.people ?? [] } : null;
        },
        wake: (at: number) => {
          /* (World's jobs run at the alarm only once due: runAlarm jobsAt) */
          this.jobsAt = Math.min(this.jobsAt, at);
          void ctx.storage.getAlarm().then((cur) => (cur === null || at < cur ? ctx.storage.setAlarm(at) : undefined)).catch(() => {});
        },
      },
      /* teams (teams.ts): a scrim room's phase, from the room reports (its code is kept in seats even when unlisted) */
      teams: {
        roomState: (code) => {
          const now = Date.now();
          const e = [...this.seats.values()].find((x) => x.code === code && now - x.at < ROOM_STALE_MS);
          const d = e ? this.dir.get(e.id) : undefined;
          return e ? { phase: d?.phase ?? 'warmup' } : null;
        },
      },
      groups: {
        publicRoom: (o) => this.groupRoom(o),
        roomState: (id) => {
          const e = this.dir.get(id);
          return e && Date.now() - e.at < ROOM_STALE_MS ? { phase: e.phase, map: e.map, queueSpot: e.queueSpot, applied: e.groupApplied ?? 0 } : null;
        },
        /* the leader tried a suggested map: the custom game's room (named by its code) switches its lobby */
        switchMap: (code, def, by) =>
          this.groupCall(code, 'group-map', { code, def, by })
            .then((r) => r.ok)
            .catch(() => false),
        /* the leader changed the map queue: the custom game's room plays it */
        setQueue: (code, queue) =>
          this.groupCall(code, 'group-queue', { code, queue })
            .then((r) => r.ok)
            .catch(() => false),
        /* the leader changed settings mid-game: the custom game's room applies them now or next game (groupNext.ts) */
        setSettings: (code, patch) =>
          this.groupCall(code, 'group-settings', { code, patch })
            .then((r) => (r.ok ? (r.json() as Promise<{ pending: string[]; applied: number }>) : null))
            .catch(() => null),
        /* the leader changed the co-leaders: the custom game's room gives them the host's controls */
        setCoHosts: (code, keys) =>
          this.groupCall(code, 'group-cohosts', { code, keys })
            .then((r) => r.ok)
            .catch(() => false),
      },
      /* a generated map asked for before today's check ran: start it (a helper does the work, runDaily) */
      daily: () => void this.runDaily(),
      /* (from memory: the data center is looked up once in the background, '?' until then; healthz waited on that
         lookup, up to 150 ms, on its first call after each start) */
      health: async () => {
        if (this.colo === undefined) this.lookupColo();
        const byRegion: Record<string, number> = {};
        for (const r of this.liveRooms(true)) byRegion[r.region] = (byRegion[r.region] ?? 0) + 1;
        return { home: this.colo, rooms: byRegion };
      },
    });
    this.lookupColo();
    /* The map list's scores for built-in maps: worked out by a helper object (a GameRoom named quality-check, given
       World's edits to built-in maps), not here. Scoring them all is ~2.4 s of CPU; done here a map at a time, the
       timers ran inside whatever requests were in flight, so after each restart some calls (a social poll, the rooms
       list) took 100 ms to 1 s. If the helper can't answer, the old way, with gaps so no call gets more than one map. */
    void this.mapCheck('quality-check')
      .fetch('https://room/__internal/builtin-quality', { method: 'POST', body: JSON.stringify({ overrides: loadOverrides(sql) }) })
      .then((r) => (r.ok ? (r.json() as Promise<{ scores: Record<string, number>; scored?: number; kept?: number }>) : Promise.reject(new Error(`quality-check ${r.status}`))))
      .then((r) => {
        seedBuiltinQuality(r.scores);
        console.log(`builtin quality: ${r.scored ?? '?'} maps scored, ${r.kept ?? 0} kept`);
      })
      .catch((e) => {
        console.error('builtin quality', e);
        warmBuiltinQuality((f) => void setTimeout(f, 250));
      });
    /* leaderboard rewards: pay any period that ended while asleep, then wake just after the next UTC midnight (or
       the next busy-times sample, whichever is first) */
    void ctx.blockConcurrencyWhile(async () => {
      runLeaderAwards(db);
      try {
        
      } catch (e) {
        console.error('seasons', e);
      }
      /* a ranked season's end, paged (rankedSeasonEnd.ts; off until RANKED_LIVE) */
      const rankedWake = rankedSeasonTick(db);
      const want = Math.min(nextAwardCheck(), nextBusySample(), this.api.playerLeagues.nextWake(), Infinity, rankedWake, nameIndexPending(sql) || boardTotalsPending(sql) ? Date.now() + 30_000 : Infinity);
      const cur = await ctx.storage.getAlarm();
      if (cur === null || want < cur) await ctx.storage.setAlarm(want);
    });
  }

  /* World's only alarm, every 5 minutes: a busy-times sample (busy.ts) and the leaderboard rewards check
     (leaderAwards.ts, pays once a period has ended, so checking often costs nothing). Just started (a deploy):
     wait for rooms to report first, so the sample isn't short. */
  /* (a room server's build, for the Deploys view's rolls: a memory check unless it changed) */
  private deployRoom(h: { id: string; region: string; ok: boolean; build: string | null; runsOn?: string | null }, id = h.id) {
    if (!h.ok) return;
    try {
    } catch {
      /* never breaks a health ask */
    }
  }
  private ops = new Ops();
  private backupBusy: Promise<unknown> | null = null;
  private backupCheckedAt = 0;
  private backupStore(): BackupStore | null {
    return this.env.MAP_BACKUPS ? r2Store(this.env.MAP_BACKUPS) : null;
  }
  private async backupTick(start: 'full' | 'daily' | null): Promise<unknown> {
    if (this.backupBusy) return { busy: true };
    const run = backupTick(this.api.db.sql, this.backupStore(), start ? { start } : {}).catch((e) => ({ error: String((e as Error)?.message ?? e).slice(0, 200) }));
    this.backupBusy = run;
    try {
      return await run;
    } finally {
      this.backupBusy = null;
      this.backupCheckedAt = 0;
      this.backupWatch();
    }
  }
  private backupWatch() {
    const now = Date.now();
    if (now - this.backupCheckedAt < 600_000) return;
    this.backupCheckedAt = now;
    try {
      const text = backupWatch(this.api.db.sql, now, !!this.env.MAP_BACKUPS);
      const hook = this.env.OPS_ALERT_WEBHOOK;
      if (text && hook && /^https:\/\//.test(hook)) this.ctx.waitUntil(fetch(hook, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ content: text }) }).then((r) => void r.body?.cancel(), () => {}));
    } catch {
      /* never breaks a request */
    }
  }
  /* voice relay credentials handed out, counted a day at a time (voiceRelay.ts), past VOICE_RELAY_DAILY public STUN
     only (wrangler.jsonc vars: 5000; staging 500) */
  private relay = new RelayCount(sqlFor(this.ctx), relayDailyOf(this.env.VOICE_RELAY_DAILY));
  override async alarm() {
    return this.ops.job('alarm', () => this.runJobs());
  }
  /* the platform's own size of this object's SQLite database, bytes (dbGuard.ts); null if it can't be read */
  private dbBytes(): number | null {
    try {
      const b = this.ctx.storage.sql.databaseSize;
      return typeof b === 'number' && Number.isFinite(b) && b >= 0 ? b : null;
    } catch {
      return null;
    }
  }
  private async runJobs() {
    /* player search's index, filled in the background when first turned on (nameSearch.ts): one step of NAME_STEP
       accounts, then back in 0.2 s so requests run between steps; the rest of the alarm once it's done */
    try {
      if (nameIndexStep(this.api.db.sql)) return void (await this.ctx.storage.setAlarm(Date.now() + 200));
      /* (the all-time boards' totals, built for the games already saved: boardTotals.ts) */
      if (boardTotalsStep(this.api.db.sql)) return void (await this.ctx.storage.setAlarm(Date.now() + 200));
      /* (periods long over taken out of the period boards' totals, a slice at a time: boardTotals.ts) */
      if (boardPeriodPrune(this.api.db.sql)) return void (await this.ctx.storage.setAlarm(Date.now() + 200));
    } catch (e) {
      console.error('name index', e);
    }
    /* the course ranking's scoring (courseRecords.ts), a budget of statements a step, then back in 0.2 s while courses
       wait (the first start's pass, a burst of runs) */
    try {
      if (this.api.recordsStep()) return void (await this.ctx.storage.setAlarm(Date.now() + 200));
    } catch (e) {
      console.error('records', e);
    }
    /* the play style standings (playStyle.ts): when due (every few hours) or under way, a slice of at most 40 ms, then
       back in a second until the rollup is done, so calls get in between */
    let styleSoon = Infinity;
    try {
      if (playStyleTick(this.api.db)) styleSoon = Date.now() + 1000;
    } catch (e) {
      console.error('play style', e);
    }
    if (Date.now() < this.jobsAt) return void (await this.ctx.storage.setAlarm(Math.min(this.jobsAt, styleSoon)));
    const up = Date.now() - this.born;
    /* (every room has reported by then: reportPace.ts ROOM_BEAT_MS) */
    const settle = Math.max(20_000, ROOM_BEAT_MS + 4000);
    if (up < settle) await new Promise((r) => setTimeout(r, settle - up));
    const mark = Math.floor(Date.now() / BUSY_EVERY_MS) * BUSY_EVERY_MS;
    let flush = false;
    if (mark > this.sampled && Date.now() - mark < 120_000) {
      this.sampled = mark;
      this.api.sampleBusy();
      /* accounts past deletion's undo window (privacy.ts) */
      void this.api.sweepDeletions();
      
      /* refused payments held back from the phone, as one count (payRefused.ts) */
      /* (a failed reading too: the card shows it and an alert fires after 30 minutes without one, ops.ts dbSize) */
      this.ops.dbSize(this.dbBytes());
      flush = true;
      runLeaderAwards(this.api.db);
      
      /* the Maps views' scores (mapScores.ts), off the request path */
      rankJob(this.api.db);
      /* communities: the members-on-this-week numbers, a bounded step off every request path (communities.ts) */
      this.api.communitiesActive();
      /* ranked: casual leaves past their hour (casualLeft.ts), pending records of rooms gone a day (rankedStore.ts
         sweepPending) and the ranked queue's measurement rows past their keep (rankedQueueLog.ts), each a bounded batch */
      try {
        sweepCasualLeft(this.sql, Date.now());
        const gone = sweepPending(this.sql, Date.now(), (room) => !!roomNowOf(this.seats.get(room), Date.now(), this.born));
        if (gone) console.log(`ranked: ${gone} pending record(s) of rooms gone a day dropped`);
      } catch (e) {
        console.error('ranked sweep', e);
      }
      /* (the ranked queue's measurement past 90 days or 20,000 rows, rankedQueueLog.ts: its own try, so a sweep above
         that throws every time cannot leave the log unpruned) */
      try {
        sweepRqLog(this.sql, Date.now());
      } catch (e) {
        console.error('ranked queue log sweep', e);
      }
      try {
        
        
        
        
        
      } catch (e) {
        console.error('econ', e);
      }
    }
    await this.api.playerLeagues.tick().catch((e) => console.error('player leagues', e));
    /* reminders for league days, cups, the season and the weekly maps (reminders.ts): whatever is due, once each */
    /* the day's generated maps (dailyGen.ts): checked once each, soon after midnight UTC, by a helper (never here) */
    void this.runDaily();
    let seasonWake = Infinity;
    try {
      
      seasonWake = Math.min(Infinity, rankedSeasonTick(this.api.db));
    } catch (e) {
      console.error('seasons', e);
    }
    let cupWake = Infinity;
    try {
      cupWake = this.api.playerLeagues.nextWake();
    } catch (e) {
      console.error('cups', e);
    }
    this.jobsAt = Math.min(nextAwardCheck(), nextBusySample(), cupWake, seasonWake);
    await this.ctx.storage.setAlarm(Math.min(this.jobsAt, styleSoon));
    /* last, after every other job and the next alarm: the forum Worker told of deletions it hasn't confirmed
       (forumHome.ts flushErase: at most about 3 s, stops at the first failure and backs off) */
    if (flush) await this.api.flushErase();
    /* kept replays (replaysAll.ts): expired ones and deleted accounts' lines; nothing while off */
    if (flush) await this.api.replaysTick();
  }
  private sampled = 0;
  /* when World's own alarm jobs (above) are next due; 0 after a start, so the first alarm runs them */
  private jobsAt = 0;

  /* Today's generated maps, decided with their checks run in a helper Durable Object one step at a time (dailyGen.ts
     ensureDailyVia): a check can take seconds of CPU, and World answers every API call, so it never runs here. */
  private dailyRun: Promise<unknown> | null = null;
  private runDaily() {
    const helper = () => this.mapCheck('daily-check');
    const check = (id: string, r: number) =>
      helper()
        .fetch(`https://room/__internal/daily-check?id=${encodeURIComponent(id)}&r=${r}`, { method: 'POST' })
        .then((res) => (res.ok ? (res.json() as Promise<StepCheck>) : { ok: false }));
    this.dailyRun ??= ensureDailyVia(this.api.db, check)
      .catch((e) => console.error('daily maps', e))
      .finally(() => (this.dailyRun = null));
    return this.dailyRun;
  }

  /* Waiting room: a new public room for the people a line just matched, listed at once (holding their seats) so
     other joins in the region fill it after them. */
  /* (the waiting line's games are ranked, bot games gathered (merges) public: a server with room takes either,
     roomPlace.ts) */
  /* (j: a Casual joiner game, JOINER2_LIVE: its stamp starts with j (shared/joinerRules.ts isJoinerRoom, World's `once`)
     and its first map, when the line's rotation has it, is in its name as a group's is) */
  /* (j.bots: a short joiner game; on a process whose /healthz names JOINER_BOTS_FEAT its stamp starts jb, and the room
     fills its empty seats with bots itself, server-rs net.rs; else j, and the pages vote bots on as before) */

  private freshRoom(o: { region: string; queue: Queue; n: number; wakers?: readonly Waker[]; hold?: HoldAsk }, kind: 'line' | 'merge' = 'line', j?: { map?: string; bots?: boolean }): string | null {
    const region: Region = isRegion(o.region) ? o.region : 'wnam';
    /* (a folded line's rooms gather into the line's own: shared/maps lineOf) */
    const queue: Queue = isQueue(lineOf(o.queue)) ? lineOf(o.queue) : 'any';
    if (!this.fits('public')) return (this.placeTally.worldCap(region), null);
    const stamp = `${j ? 'j' : ''}${Date.now().toString(36)}${(++this.seq).toString(36)}`;
    const jMap = j?.map && BUILTIN_BY_ID[j.map] && joinerMapOk(this.rustLineFor(queue), j.map) ? j.map : '';
    const sfx = jMap ? `_${jMap.replace(/-/g, '_')}` : '';
    /* (on Rust when RUST_ROOMS names this kind, rustNow: a room of the line Rust plays, named for it) */
    /* (an idle site's first request: every Dedicated answer stale and a read out: the players stay in line, held, at
       most PLACE_HOLD_MS from their first hold, placeFresh.ts; only a line or joiner game asked with `hold`) */
    const rust = this.rustNow(region, queue, kind === 'line' ? 'ranked' : 'merge', `pub-${region}-${queue}-${stamp}`, kind === 'line' ? o.hold : undefined);
    if (!rust && o.hold?.held) return null;
    if (rust) {
      const rid = `pub-${region}-${rust.line}-${this.jbStamp(stamp, j, rust.p)}${sfx}`;
      this.dir.set(rid, {
        id: rid, name: 'Public game', custom: false, code: null, map: jMap ? BUILTIN_BY_ID[jMap].name : '', mapId: jMap, mode: rustLineMode(rust.line), phase: 'countdown', humans: Math.max(1, Math.min(8, o.n)), bots: 0,
        teamSize: queueTeamSize(rust.line), score: [0, 0], region, v: PROTOCOL_VERSION, queue: rust.line, at: Date.now(), host: rust.p.id, port: rust.p.port, rust: true, runsOn: 'dedicated',
      });
      return rid;
    }
    const id = `pub-${region}-${queue}-${stamp}`;
    /* (a Capture wait's game is a ranked kind of room; casual Eggball's goes where Eggball rooms go, a public one) */
    const box = this.boxNow(region, kind === 'line' && queue !== 'egg' ? 'ranked' : kindOfQueue(queue), o.wakers);
    /* (no Dedicated server: the region's Backup place on the Rust room, backupNow; else the TypeScript Backup room) */
    const bk = box ? null : this.backupNow(region, queue, kind === 'line' ? 'ranked' : 'merge');
    if (bk) {
      const rid = `pub-${bk.region}-${bk.line}-${this.jbStamp(stamp, j, bk.p)}${sfx}`;
      this.dir.set(rid, {
        id: rid, name: 'Public game', custom: false, code: null, map: jMap ? BUILTIN_BY_ID[jMap].name : '', mapId: jMap, mode: rustLineMode(bk.line), phase: 'countdown', humans: Math.max(1, Math.min(8, o.n)), bots: 0,
        teamSize: queueTeamSize(bk.line), score: [0, 0], region: bk.region, v: PROTOCOL_VERSION, queue: bk.line, at: Date.now(), host: bk.p.id, port: bk.p.port, rust: true, backup: true, runsOn: 'cloud',
      });
      return rid;
    }
    this.dir.set(id, {
      id, name: 'Public game', custom: false, code: null, map: '', mapId: '', mode: 'ctf', phase: 'countdown', humans: Math.max(1, Math.min(8, o.n)), bots: 0,
      teamSize: queueTeamSize(queue), score: [0, 0], region, v: PROTOCOL_VERSION, queue, at: Date.now(), ...box,
    });
    if (!box) this.placeTally.failedTry(region, this.rustNowWhy, this.boxNowWhy, this.backupNowWhy);
    return box ? id : this.tsMade(id, this.backupNowWhy, region);
  }

  /* ---------- the Casual joiner (JOINER2_LIVE, server/waiting.ts joinerPass, shared/joinerRules.ts) ---------- */
  /* a short joiner game's stamp on a process that fills joiner rooms with bots (its /healthz names JOINER_BOTS_FEAT):
     jb..., else as made (the pages' vote then) */
  private jbStamp(stamp: string, j: { bots?: boolean } | undefined, p: RustProc): string {
    if (!j?.bots || !stamp.startsWith('j')) return stamp;
    return this.rustProcHosts.lastGood(rustProcBase(p))?.feats?.includes(JOINER_BOTS_FEAT) ? `jb${stamp.slice(1)}` : stamp;
  }
  /* joiner rooms whose one game ended (`once`: never offered again by the pool, Quick Play, groups or the lists), from
     their reports; memory only, pruned by age */
  private jSpent = new Map<string, number>();
  private jLastMap = new Map<string, string>();
  /* a fresh joiner room: Capture's line, its first map of the mode's flag kind from the line's rotation (never the
     region's last), named `pub-<region>-<line>-j<stamp>_<map>` */
  /* a join ticket about to be signed for this account and room (the `user` path, and jGoto): World's order of joins,
     seatOlder */
  private noteTicket(id: number, room: string, base: string) {
    const tk = this.joinTickets.get(id) ?? new Map<string, { seq: number; base: string }>();
    tk.delete(room);
    tk.set(room, { seq: ++this.ticketSeq, base });
    if (tk.size > 6) tk.delete(tk.keys().next().value!);
    this.joinTickets.delete(id);
    this.joinTickets.set(id, tk);
    if (this.joinTickets.size > 20_000) this.joinTickets.delete(this.joinTickets.keys().next().value!);
  }
  async joinLimitProbe(): Promise<{ bound: boolean; success: boolean | null; threw: string | null; ms: number }> {
    const t = Date.now();
    if (!this.env.JOIN_LIMIT) return { bound: false, success: null, threw: null, ms: 0 };
    try {
      const r = await this.env.JOIN_LIMIT.limit({ key: `probe:${crypto.randomUUID()}` });
      return { bound: true, success: !!r?.success, threw: null, ms: Date.now() - t };
    } catch (e) {
      return { bound: true, success: null, threw: String(e).slice(0, 160), ms: Date.now() - t };
    }
  }
  private async joinAdmit(o: { ip: string; gid: string | null; room: string | null; edge: boolean }): Promise<string | null> {
    const net = o.ip ? networkOf(o.ip) : '';
    if (o.edge && net && !(await Promise.resolve(this.env.JOIN_LIMIT?.limit({ key: net })).catch(() => null))?.success) return JOIN_LIMIT_MSG;
    if (net && limited(`join:${net}`, limit('worker.join.count'), limit('worker.join.ms'))) return JOIN_LIMIT_MSG;
    if (o.ip && ipBan(this.sql, o.ip)) return IP_BANNED_MSG;
    this.guestNets.joined(o.gid, o.ip);
    if (o.room && isRustRoom(o.room)) return RUST_MSG.marker;
    return null;
  }
  /* a Casual joiner game's seat for a join by name, the hop's joinerNo and jGoto alike (F1, N1, N4, N7): in only with a
     seat World held for this key, back in its own seat, or a free one nobody holds (server/waiting.ts jAdmit, which
     takes or renews the hold); 'ok' or jAdmit's refusal */
  private jSeatAdmit(key: string | null, room: string, e: DirEntry, who: UserLite | null, gid: string, sock: boolean, ip: string) {
    const st = this.seats.get(room);
    const inRoom = !!key && !!st?.people?.some((p) => !p.spec && (who ? p.u === who.id : p.g === gid));
    const live = this.jLive(room, e);
    return this.api.waiting.jAdmit(key, room, { seated: st ? e.humans : 0, teamSize: e.teamSize ?? 4, open: live && e.phase !== 'overtime', live, inRoom, sock, net: networkOf(ip) });
  }
  private jLive = (room: string, e: DirEntry) => !this.spentJ(room) && (e.phase === 'countdown' || e.phase === 'playing' || e.phase === 'overtime');
  /* a join ticket about to be signed for this account and room, the hop (World `user`, before gotoRoomHost signs) and
     jGoto alike: World's order of joins (seatOlder), then the room told which of its members blocked this account
     (voiceHold; never for a banned account) */
  private async ticketNote(user: UserLite, room: string, base: string) {
    if (/^[A-Za-z0-9_-]{1,80}$/.test(room)) this.noteTicket(user.id, room, base.slice(0, 200));
    if (!user.banned) await voiceHold(this, room, user.id, this.membersOf(room));
  }
  /* JOIN_DIRECT (shared/joinDirect.ts, server/directGo.ts): the found answer's goto for `key`, whose seat in this joiner
     room the pool holds (waiting.ts withDirect checked the hold and the network). Every step is the hop's own for a join
     by name, through the same functions: joinAdmit (with the Worker's JOIN_LIMIT), the room known and its one game on,
     jSeatAdmit (jAdmit takes and renews this hold as the hop's does), its process's address (boxUrl), TLS address and
     process (directRead, withProc), ticketNote, the degrade note (withNote), then signed by the hop's signer
     (hostTicket.ts signJoin). Only a Dedicated server's room with its own TLS address; any refusal or anything else
     null, and the page takes the hop, which decides and says why */
  private async jGoto(o: { key: string; room: string; ip: string; headers: Headers; gid: string | null }): Promise<Omit<DirectGo, 'age'> | null> {
    const secret = this.env.ROOM_HOST_KEY;
    if (!secret || !isJoinerRoom(o.room) || !this.api.waiting.j2On) return null;
    const who = this.api.userLite(o.headers);
    /* (the pool's key is this request's own: an account's, or this browser's id with no account) */
    if (who ? o.key !== `u:${who.id}` : !o.key.startsWith('g:')) return null;
    /* (the browser id the page sent, as the hop's Worker passes it: an account's page sends one too) */
    const gid = who ? o.gid : o.key.slice(2);
    if (await this.joinAdmit({ ip: o.ip, gid, room: o.room, edge: true })) return null;
    await this.placing.get(o.room);
    const e = this.dir.get(o.room);
    if (!e?.rust || e.backup || !this.jLive(o.room, e)) return null;
    if (this.jSeatAdmit(o.key, o.room, e, who, gid ?? '', true, o.ip) !== 'ok') return null;
    const base = this.boxUrl(e);
    if (!base) return null;
    const m = this.withProc(await this.directRead({ room: o.room, host: base, ...(e.region ? { region: e.region } : {}) }));
    if (!directOk(base, m.direct)) return null;
    if (who) await this.ticketNote(who, o.room, base);
    const note = this.withNote<{ note?: string }>({}, o.room).note;
    return mintDirect(secret, { room: o.room, region: regionOfRoom(o.room), user: who, ip: o.ip, base, direct: m.direct, proc: m.proc, retryOk: m.retryOk === true, ...(typeof note === 'string' ? { note } : {}) }, Date.now());
  }
  private joinerRoom(o: { region: string; mode: JMode; n: number; bots?: boolean; wakers?: readonly Waker[]; hold?: HoldAsk }): string | null {
    const line = this.rustLineFor('ctf');
    const rot = this.api.liveRotation();
    const live = [...(rot?.['ctf'] ?? []), ...(rot?.['nf'] ?? [])];
    const base = [...new Set(live.length ? live : [...rotationFor('ctf'), ...rotationFor('nf')])].filter((id) => BUILTIN_BY_ID[id]?.mode === o.mode && joinerMapOk(line, id));
    const fresh = base.filter((id) => id !== this.jLastMap.get(o.region));
    const from = fresh.length ? fresh : base;
    const map = from[Math.floor(Math.random() * from.length)] ?? '';
    const id = this.freshRoom({ region: o.region, queue: 'ctf', n: o.n, wakers: o.wakers, hold: o.hold }, 'line', { map, bots: !!o.bots });
    if (id && map) this.jLastMap.set(o.region, map);
    return id;
  }
  /* the live joiner rooms for rule 2: people on each side from the report, `spent` once its game ended */
  private joinerRooms(): JRoom[] {
    const out: JRoom[] = [];
    for (const e of this.liveRooms(true)) {
      if (e.custom || !isJoinerRoom(e.id)) continue;
      const on = (t: number) => (e.people ?? []).filter((p) => p.team === t).length;
      /* (seated: the room's own report; before its first, 0: everyone sent there is held, server/waiting.ts jHold, so the
         placeholder's count is never added to the holds) */
      out.push({ id: e.id, region: e.region, humans: this.seats.has(e.id) ? e.humans : 0, bots: e.bots, teamSize: e.teamSize, phase: e.phase, ...(typeof e.ends === 'number' ? { ends: e.ends } : {}), spent: this.jSpent.has(e.id), ...(e.people ? { sides: [on(1), on(2)] as [number, number] } : {}) });
    }
    return out;
  }
  /* (N4) a joiner room's seats as World's join check reads them (match), for a watcher there asking for a seat */
  private jSeat(room: string): JSeat | null {
    const e = this.dir.get(room);
    const st = this.seats.get(room);
    if (!e || !st || Date.now() - e.at > ROOM_STALE_MS) return null;
    const live = !this.spentJ(room) && (e.phase === 'countdown' || e.phase === 'playing' || e.phase === 'overtime');
    return { seated: e.humans, teamSize: e.teamSize, open: live && e.phase !== 'overtime', live, people: st.people ?? [] };
  }
  /* people seated in live games by region (the joiner panel's Playing): teams only, no spectators, no bots, no Hangouts */
  /* the most people in one public game going now (the waiting line's auto open), every poll reads it: worked out at most
     once a second while the Casual joiner is on, F7 */
  private busiestMemo: { at: number; n: number } | null = null;
  private busiestNow(): number {
    const now = Date.now();
    if (this.api.waiting.j2On && this.busiestMemo && now - this.busiestMemo.at < 1000 && now >= this.busiestMemo.at) return this.busiestMemo.n;
    const n = Math.max(0, ...this.liveRooms(true).filter((e) => !e.custom && e.phase !== 'ended').map((e) => e.humans));
    this.busiestMemo = { at: now, n };
    return n;
  }
  private playingMemo: { at: number; by: Record<string, number> } | null = null;
  private playingByRegion(): Record<string, number> {
    /* (every poll reads it: worked out at most once a second, F7) */
    const now = Date.now();
    if (this.playingMemo && now - this.playingMemo.at < 1000 && now >= this.playingMemo.at) return this.playingMemo.by;
    const by: Record<string, number> = {};
    for (const e of this.liveRooms(true)) {
      if (e.hang || e.place || (e.phase !== 'countdown' && e.phase !== 'playing' && e.phase !== 'overtime')) continue;
      /* (a joiner room not reported yet has nobody seated: its placeholder's count is the people sent, held by the pool
         until they sit and gone when they leave the line; counted here it kept a lone player who left a found game off
         the 3 s game for 60 s, JOINER_SOLO_FAST) */
      if (isJoinerRoom(e.id) && !this.seats.has(e.id)) continue;
      const n = e.people ? e.people.filter((p) => p.team === 1 || p.team === 2).length : e.humans;
      if (n > 0) by[e.region] = (by[e.region] ?? 0) + n;
    }
    this.playingMemo = { at: now, by };
    return by;
  }
  private spentJ(id: string) {
    return this.jSpent.has(id);
  }

  /* Bot games gathered (merge.ts, shared/findGameLive.ts): public rooms in one region and line where bots outnumber the
     few people in them are pulled into one fresh room, listed at once; each is told to move its people there (a 10 s
     notice, room.ts moveTo). Rooms gathered lately rest. */
  private mergeAt = 0;
  private merged = new Map<string, number>();
  private mergeSoon() {
    const now = Date.now();
    if (now - this.mergeAt < 5000) return;
    this.mergeAt = now;
    for (const [id, at] of this.merged) if (now - at > MERGE_REST_MS) this.merged.delete(id);
    /* (never a Casual joiner game: its people go back to the joiner at its end, not into a merged room) */
    for (const plan of planMerge(this.liveRooms(true).filter((e) => e.v === PROTOCOL_VERSION && !isJoinerRoom(e.id)), (id) => this.merged.has(id))) {
      const to = this.freshRoom({ region: plan.region, queue: isQueue(plan.queue) ? plan.queue : 'any', n: plan.humans }, 'merge');
      if (!to) continue;
      this.merged.set(to, now);
      for (const id of plan.rooms) {
        this.merged.set(id, now);
        void this.roomCall(id, 'move', { method: 'POST', body: JSON.stringify({ to, n: plan.humans }) }).catch(() => {});
      }
    }
  }

  private moving = new Set<string>();
  private moveTried = new Map<string, number>();
  private movedFrom = new Map<string, { host: string; port: number | undefined; at: number }>();
  private async backupMove(id: string): Promise<void> {
    const e = this.dir.get(id);
    const now = Date.now();
    if (!this.env.ROOM_HOST_KEY || !moveNow(e) || this.moving.has(id) || now - (this.moveTried.get(id) ?? -Infinity) < MOVE_REST_MS || !e?.host) return;
    const c = this.rustRoomsCfg();
    const src = rustProcOf(c, e.host, e.port);
    if (!c || !src?.backup || !isRegion(e.region)) return;
    /* (a custom game: its kind and setup first, then the ctf line's processes with CUSTOM_KEEP left, as placeRustCustom) */
    const custom = !!e.custom;
    if (custom) {
      this.moveTried.set(id, now);
      const row = this.sql.get<{ playtest: string | null; endless: string | null; hangout: number | string | null; challenge: string | null; runs: string | null }>('SELECT playtest, endless, hangout, challenge, runs FROM room_configs WHERE code = ?', id);
      const why = privateStays(row, this.customKindOf(id), c.kinds);
      if (why) return this.rustNote(`move:custom:${e.region}:${why}`, `a custom game on Backup in ${e.region} stays there: ${why}`);
      if (!(rustShare(c, e.region, 'ctf') > 0)) return;
    }
    const line = custom ? 'ctf' : this.rustLineFor(isQueue(e.queue) ? e.queue : 'ctf');
    const procs = rustProcs(c, e.region, line);
    if (!procs.length) return;
    this.moving.add(id);
    /* (it counts as a Backup room until the move ends either way: backupRoom) */
    this.backupHeld.add(id);
    this.moveTried.set(id, now);
    if (this.moveTried.size > 2000) for (const [k, t] of this.moveTried) if (now - t > MOVE_REST_MS) this.moveTried.delete(k);
    try {
      const cands = await Promise.all(procs.map(async (p) => ({ p, h: await this.rustHealthFor(p, e.region) })));
      const t = moveTarget(this.rustProcHosts.lastGood(rustProcBase(src)), cands, PROTOCOL_VERSION, this.rustSent, custom ? CUSTOM_KEEP : undefined, custom && lockOn(this, id) ? [ROOM_LOCK_FEAT] : [], capGateOpt(this).gate);
      if ('why' in t) return this.rustNote(`move:${e.region}:${t.why}`, `a Backup ${custom ? 'custom game' : 'room'} in ${e.region} stays on Backup: ${t.why}`);
      const key = this.env.ROOM_HOST_KEY;
      const call = async (base: string, path: string, body?: string) => {
        const r = await this.ctlFetch(`${httpOf(base)}/__host/${path}?room=${encodeURIComponent(id)}`, { method: 'POST', ...(body ? { body } : {}), headers: { 'content-type': 'application/json', 'x-tb-host-key': key }, signal: AbortSignal.timeout(5000) });
        return r.ok ? ((await r.json().catch(() => null)) as Record<string, unknown> | null) : (void r.body?.cancel().catch(() => {}), null);
      };
      const old = this.dir.get(id);
      const r = await moveRoom({
        call, src: rustProcBase(src), dst: rustProcBase(t.p),
        repoint: () => {
          const cur = this.dir.get(id);
          if (!cur) return;
          const d: DirEntry = { ...cur, host: t.p.id, port: t.p.port, rust: true, runsOn: 'dedicated', at: Date.now() };
          delete d.backup;
          /* (where World put it, not yet what that process reported: procOf proves it by the process's own answer) */
          delete d.heard;
          this.dir.set(id, d);
          /* (a custom game: a page back from there before any message falls back as a new Rust custom game's does,
             rustCustomFell) */
          if (custom) {
            if (this.rustCustomNew.size >= 2000) this.rustCustomNew.delete(this.rustCustomNew.values().next().value!);
            this.rustCustomNew.add(id);
          }
          this.movedFrom.set(id, { host: src.id, port: src.port, at: Date.now() });
          if (this.movedFrom.size > 500) for (const [k, m] of this.movedFrom) if (Date.now() - m.at > MOVED_KEEP_MS) this.movedFrom.delete(k);
        },
        restore: () => {
          this.movedFrom.delete(id);
          this.rustCustomNew.delete(id);
          if (old) this.dir.set(id, { ...old, at: Date.now() });
        },
      });
      if (r.moved) this.ops.hostNote(`${id} moved from Backup to ${rustProcOpsId(t.p)} between games`);
      else if (!/mid-game/.test(r.why)) this.rustNote(`move:${id}`, `${id} stays on Backup for now: ${r.why}`);
    } finally {
      this.moving.delete(id);
      this.backupHeld.delete(id);
    }
  }

  /* Live games: everything reported in the last 20 s. Private games show only when their host listed them. */
  /* the room ceiling and the custom games' share of it (roomCap.ts) */
  private cap() {
    return roomCap(this.env.MAX_ROOMS, this.env.MAX_PRIVATE_SHARE, { dedicated: this.dedicatedRooms(), safety: this.env.WORLD_MAX_ROOMS });
  }
  private dedAt = 0;
  private dedN = 0;
  private dedicatedRooms() {
    const now = Date.now();
    if (now - this.dedAt < 1000) return this.dedN;
    let n = 0;
    const seen = new Set<string>();
    for (const p of rustAllProcs(this.rustRoomsCfg())) {
      const base = rustProcBase(p);
      if (p.backup || seen.has(base)) continue;
      seen.add(base);
      const h = this.rustProcHosts.lastGood(base);
      if (h && h.ok && !h.draining && h.max !== null && now - h.at <= 60_000) n += Math.min(h.max, PROC_ROOMS_MAX);
    }
    for (const h of this.hosts.list()) if (h.ok && h.runsOn !== 'rust' && !h.draining && h.max !== null && now - h.at <= 60_000) n += Math.min(h.max, PROC_ROOMS_MAX);
    this.dedAt = now;
    this.dedN = n;
    return n;
  }
  
  /* One room's report (the 'report' and 'reports' calls): the rooms list, seats, presence, where players are */
  private reportsBad = 0;
  /* when World last took a report from each process (`host:port`), for the stale hold (roomHold) */
  private procHeard = new Map<string, number>();
  private reportsCut = 0;
  /* (a room a report or a handover could not put in the directory, roomLife.ts admitWhy: counted, noted) */
  private reportsRefused = 0;
  private refusedNote(id: string, why: string) {
    this.reportsRefused++;
    this.rustNote('reports-refused', `a room's report left out (${String(id).slice(0, 40)}): ${why}; ${this.reportsRefused} since World started`);
  }
  private testRoom(code: string): boolean {
    /* (fails closed: a config row the cleanup dropped still has its no-write mark, and a lookup that throws is a test room
       for this report; a normal room has a row with no trial, or no row and no mark, and stays listed) */
    try {
      const row = this.sql.get<{ trial: string | null }>('SELECT trial FROM room_configs WHERE code = ?', code);
      return row ? false : noWriteMarked(this.sql, code);
    } catch {
      return true;
    }
  }
  private reportOne(b: { id: string; summary: RoomSummary | null; listed?: boolean; users?: number[]; guests?: number; gids?: string[]; people?: unknown; who?: unknown; host?: unknown; port?: unknown; drain?: unknown; moved?: unknown; lock?: unknown; boot?: unknown }, viaRust: boolean): void {
    const { id, summary, listed: asked, users, guests, gids, people, who, host, port, drain } = b as { id: string; summary: RoomSummary | null; listed?: boolean; users?: number[]; guests?: number; gids?: string[]; people?: unknown; who?: unknown; host?: unknown; port?: unknown; drain?: unknown };
    /* (a room whose summary has the wrong types is left out, that room alone, counted: roomDir.ts summaryWhy) */
    const bad = admitWhy({ id, how: 'report', isNew: false, size: 0, worldMax: 1, owner: null, owned: 0, procLimit: 0 }) ? 'id' : summary ? summaryWhy(summary) : null;
    if (bad) {
      this.reportsBad++;
      this.rustNote('report-bad', `a room report with a wrong ${bad} was left out (${String(id).slice(0, 40)}): ${this.reportsBad} since World started`);
      return;
    }
    /* the Rust test room's rooms (rustTest.ts rustReport): kept apart, for its own joins only; nothing else here sees
       them (the rooms list, Quick Play, presence, where players are) */
    /* (only for a process in RUST_ROOMS: a report naming any other host adds nothing here) */
    if (typeof host === 'string' && typeof port === 'number' && rustProcOf(this.rustRoomsCfg(), host, port)) this.procHeard.set(`${host}:${port}`, Date.now());
    const rc = this.rustCfg();
    /* (a Rust room World placed for real, rustRooms.ts: from a process in RUST_ROOMS, or a room it already holds as
       one; a public room like any other from here on, shown to players as Dedicated) */
    /* (a custom game World placed on Rust, by its code: from its process, marked as a Rust room's report) */
    const staged = typeof id === 'string' && !isRustRoom(id) && (/^pub-/.test(id) || (isRoomCode(id) && viaRust)) && (!!rustProcOf(this.rustRoomsCfg(), host, port) || this.dir.get(id)?.rust === true);
    if (typeof id === 'string' && !staged && rustReport(rc, { id, host, port, summary }, viaRust)) {
      if (summary && rc && isRustRoom(id)) this.rustDir.set(id, { id, humans: Math.max(0, Number(summary.humans) || 0), teamSize: Math.max(1, Number(summary.teamSize) || 4), phase: String(summary.phase), v: Number(summary.v) || 0, at: Date.now(), ...(typeof port === 'number' && rc.ports.includes(port) ? { port } : this.rustDir.get(id)?.port ? { port: this.rustDir.get(id)!.port } : {}) });
      else this.rustDir.delete(id);
      /* (answered as a Node room's report: the next site update for its hold, server-rs updatehold.rs, and the
         removed built-in maps; nothing here writes stats, XP, ratings, records, finds or economy rows) */
      return;
    }
    /* (a room box's rooms also say which of its processes they run in, and whether it's finishing its games) */
    const box = typeof host === 'string' && /^[a-z0-9-]{1,16}$/.test(host) ? { host, ...(Number.isInteger(port) && (port as number) > 0 && (port as number) < 65536 ? { port: port as number } : {}), ...(drain === true ? { drain: true } : {}) } : {};
    /* (a room that moved off its Backup place, backupMove: a report from there in flight would put its name back) */
    const moved = typeof id === 'string' ? this.movedFrom.get(id) : undefined;
    if (moved && Date.now() - moved.at < MOVED_KEEP_MS && moved.host === host && moved.port === port) return;
    /* (a room closing for its server's roll whose next process takes it, server-rs net.rs gone_body: `moved` to the pair's
       other port on the same server, where its carry file is. Kept there, so its people's redial lands on it and never on
       another server's fresh room with its teams reshuffled; only from the server and port World holds it on, to that
       pair's other port; anything else is gone as before) */
    const to = !summary && b.moved && typeof b.moved === 'object' ? (b.moved as { port?: unknown }).port : undefined;
    const held = typeof id === 'string' && to !== undefined ? this.dir.get(id) : undefined;
    if (held && held.host && held.host !== 'new' && held.host === host && Number.isInteger(port) && held.port === port && Number.isInteger(to) && ((to as number) ^ 1) === port) {
      /* (handed: no run to compare until that process reports it, so it is kept for its people, roomLife.ts; refused
         only past that server's limit, then gone as any other close) */
      const next: DirEntry = { ...held, port: to as number, drain: undefined, at: Date.now(), handed: Date.now() };
      delete next.boot;
      const why = this.dir.put(id, next, 'handover');
      if (!why) return;
      this.refusedNote(id, why);
    }
    const listed = !!asked && !(summary?.custom && summary.code && this.testRoom(summary.code));
    /* (what this report would list, asked of the directory before anything else is touched: a new room past its server's
       limit or WORLD_MAX_ROOMS, or one changing to a server at its limit, is left out, counted: roomLife.ts admitWhy.
       heard: the host and port are the ones its process reported, ROLL-FIX W1; boot: the run it named, if it names one) */
    const entry: DirEntry | null = summary
      ? {
          ...summary, code: summary.custom && !listed ? null : summary.code, at: Date.now(), ...box,
          ...(staged ? { runsOn: backupPlaceOfHost(host) ? ('cloud' as const) : ('dedicated' as const), rust: true as const } : {}),
          ...(staged && backupPlaceOfHost(host) ? { backup: true as const } : {}),
          ...(staged && 'host' in box && 'port' in box ? { heard: true as const, ...(typeof b.boot === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(b.boot) ? { boot: b.boot } : {}) } : {}),
        }
      : null;
    const refused = entry ? this.dir.why(id, entry, 'report') : null;
    if (refused) return this.refusedNote(id, refused);
    /* (a custom game's lock, the keyed hash of its password, from its Rust process: kept with its setup, roomLock.ts,
       before this report moves World's entry; a gone report never changes it) */
    if (summary && viaRust && staged && isRoomCode(id) && summary.custom && b.lock !== undefined) takeLock(this, id, b.lock, host, port, Math.max(0, Number(summary.humans) || 0));
    /* (a Rust room gone, its deploy's close: its people dial it again by name, and it opens again on Rust, rustBack) */
    const was = summary ? undefined : this.dir.get(id);
    if (was?.rust && isRegion(was.region) && isQueue(was.queue)) this.rustGoneNote(id, was.region, was.queue);
    const onBackup = staged && !!backupPlaceOfHost(host);
    if (onBackup) this.backupUsed.set(host as string, Date.now());
    /* (heard: the host and port are the ones its process reported, ROLL-FIX W1) */
    /* (a Casual joiner game's one game ended: never offered again, World's `once`) */
    if (summary && summary.phase === 'ended' && isJoinerRoom(id) && !this.jSpent.has(id)) {
      this.jSpent.set(id, Date.now());
      if (this.jSpent.size > 4000) for (const [k, at] of this.jSpent) if (Date.now() - at > 2 * 3600_000 || !this.dir.has(k)) this.jSpent.delete(k);
    }
    /* (a joiner room's people: a seat the pool held for someone now seated is done; watching or late, back to the line,
       server/waiting.ts jReport) */
    if (typeof id === 'string' && isJoinerRoom(id)) {
      if (summary) this.api.waiting.jReport(id, undefined, summary.phase, undefined, (Number(summary.teamSize) || 4) * 2, Number(summary.bots) || 0);
      else this.api.waiting.jClosed(id);
    }
    if (entry) this.dir.put(id, entry, 'report');
    else this.dir.delete(id);
    /* (a Backup room between games in a region whose Dedicated server can take it: it moves there, backupMove) */
    if (summary && onBackup) void this.backupMove(id).catch(() => {});
    /* (a custom game's Rust room is open: rustCustomFell) */
    if (staged) this.rustCustomNew.delete(id);
    /* (a Rust room's write that came before this report, after a World start: rustCountWhy) */
    const waiting = typeof id === 'string' ? this.reportWait.get(id) : undefined;
    if (waiting) {
      this.reportWait.delete(id);
      for (const f of waiting) f();
    }
    /* (who left a casual game during play: its record can move a first ranked game's seed, casualLeft.ts) */
    if (typeof id === 'string' && !this.api.ranked.holds(id)) {
      try {
        const was = this.seats.get(id);
        noteLeaves(this.sql, id, was && { phase: was.phase, users: was.users, specs: specsOf(was.people) }, summary ? { phase: summary.phase, users: Array.isArray(users) ? users : [] } : null, Date.now());
      } catch (e) {
        console.error('casual left', e);
      }
    }
    
    /* (seats only for a room the directory holds: bounded with it) */
    if (summary && this.dir.has(id)) {
      const wasSeat = this.seats.get(id);
      const seated = Array.isArray(users) ? users.filter((n) => Number.isInteger(n)).slice(0, 64) : [];
      /* (a private hangout world's copy, hangPrivate.ts: never listed or counted, friends' Join only for those World lets in) */
      const priv = !!summary.hang && this.api.isPrivateCopy(summary.code);
      this.seats.set(id, { id, code: summary.code, custom: summary.custom, listed: !!listed && !priv, ...(priv ? { priv: true } : {}), map: summary.map, users: seated, guests: Math.min(64, Math.max(0, Math.floor(Number(guests) || 0))), gids: Array.isArray(gids) ? gids.filter((g) => typeof g === 'string' && g.length <= 40).slice(0, 64) : [], name: summary.name, mode: summary.mode, phase: summary.phase, region: summary.region, people: undefined, full: (!summary.custom && !summary.hang && summary.humans >= summary.teamSize * 2) || undefined, specFull: summary.specFull || undefined, ...(isRankedRoom(summary, (c) => this.api.ranked.holds(c)) ? { ranked: true } : {}), place: summary.place, ...(summary.hang ? { hang: true } : {}), shown: (!summary.custom || !!listed) && !priv && hasPeople(summary), who: cleanWho(who), at: Date.now() });
      /* (a race series' record keeps the room's last member list: raceSeries.ts, only while the room has records) */
      const st = this.seats.get(id)!;
      this.api.raceSeries.heard(id, seriesSeat(st, summary.people));
      /* (and evicts whoever World no longer lets into that copy, on every report: api.ts privReport) */
      if (priv) void this.api.privReport(summary.code, summary.people);
      /* (ranked is alone, seatKinds.ts: a game that is ranked now and newly lists someone World holds a place for) */
      rankedAlone(this, id, wasSeat, st);
    } else (this.seats.delete(id), this.api.raceSeries.drop(id));
    /* (the next scheduled site update, for the room's hold: updates.ts, updateHold.ts) */
    /* (and the removed built-in maps, so a running room stops picking one: builtinRemoved.ts) */
    /* Where players are (whereStats.ts): the most in public games at once, every 30 s at most */
    if (Date.now() - this.peakAt >= 30_000) {
      this.peakAt = Date.now();
      try {
        
      } catch (err) {
        console.error('where stats: peak', err);
      }
    }
  }
  private answerMemo: { at: number; maint: string | undefined; v: Record<string, unknown> } | null = null;
  private reportAnswer() {
    const now = Date.now();
    const m = this.answerMemo;
    if (m && now - m.at < 1000 && now >= m.at && m.maint === this.env.MAINTENANCE) return m.v;
    const v = { ok: true, update: null, removed: removedBuiltinIds(), ...(this.env.MAINTENANCE === '1' ? { maint: 1 } : {}), beat: ROOM_BEAT_MS, gc: this.api.guestChat(), rv: this.rotationVer() };
    this.answerMemo = { at: now, maint: this.env.MAINTENANCE, v };
    return v;
  }
  /* the saved rotation as rooms read it ('rotation'), and its version (FNV-1a of it), made at most every 30 s */
  private rotationMemo: { at: number; body: string; ver: string } | null = null;
  private rotationRead() {
    const now = Date.now();
    if (!this.rotationMemo || now - this.rotationMemo.at > 30_000) {
      const body = JSON.stringify({ rotation: this.api.liveRotation(), hidden: [...this.api.hiddenMaps()], tests: testPool(this.api.db), overrides: loadOverrides(this.sql), /* built-in maps an admin removed (builtinRemoved.ts) */ removed: removedBuiltinIds(), /* the weekly rotation's next Monday (0: off) */ weekEnds: this.api.weekEnds() });
      let h = 0x811c9dc5;
      for (let i = 0; i < body.length; i++) h = Math.imul(h ^ body.charCodeAt(i), 0x01000193);
      this.rotationMemo = { at: now, body, ver: (h >>> 0).toString(36) };
    }
    return this.rotationMemo;
  }
  private rotationVer() {
    return this.rotationRead().ver;
  }
  /* every room silent for over ROOM_STALE_MS leaves the directory (roomDir.ts: only the stale ones are read) */
  private pruneDir(now = Date.now()) {
    /* (a joiner room World stopped hearing: its holds and sends go, those people keep their wait, N2) */
    this.dir.prune(
      now,
      (id) => {
        if (isJoinerRoom(id)) this.api.waiting.jClosed(id);
      },
      (_id, e, t) => this.roomHold(e, t),
    );
  }
  /* Shed by stale data, not lost rooms: a Rust room past ROOM_STALE_MS stays listed only when the state
     table says hold (roomLife.ts verdict): proven of its process's current run, that process answering now and not
     draining, and World took no report at all from it for ROOM_STALE_MS (the path or World is behind, not this room
     closed), up to ROOM_HOLD_MS past its last report; a time to look again, 0 to let it go. */
  private roomHold(e: DirEntry, now: number): number {
    if (!e.rust || typeof e.host !== 'string' || typeof e.port !== 'number') return 0;
    if (this.lifeOf(e, rustProcOf(this.rustRoomsCfg(), e.host, e.port), now)?.keep !== 'hold') return 0;
    this.roomsHeld++;
    this.rustNote(`held:${e.host}:${e.port}`, `rooms of ${e.host}:${e.port} kept listed past ${ROOM_STALE_MS / 1000} s: its reports stopped reaching World while its /healthz answers (${this.roomsHeld} holds since World started)`);
    return Math.min(e.at + ROOM_HOLD_MS + 1, now + 5_000);
  }
  private roomsHeld = 0;
  /* may another room of this kind start (roomCap.ts), from the directory's counts after the stale rooms left */
  private fits(kind: 'public' | 'private') {
    this.pruneDir();
    return roomFitsN(this.dir.size, this.dir.customCount, this.cap(), kind);
  }
  private quickRooms(queue: Queue, ok: (e: DirEntry) => boolean, scan = false, line?: (q: string, h: string) => boolean): DirEntry[] {
    const held = this.cfgHold;
    if (!held) this.cfgHold = this.rustRoomsCfg() ?? undefined;
    if (!held && joinMemo()) this.passProc = new Map();
    try {
      if (scan || this.quickScan) return (this.liveRooms(true) as DirEntry[]).filter(ok);
      this.pruneDir();
      return this.dir.open(line ?? ((q, h) => startsIn(q, h, queue))).filter(ok);
    } finally {
      if (!held) (this.cfgHold = undefined), (this.passProc = null);
    }
  }
  private cfgHold: RustRoomsConf | undefined;
  private passProc: Map<RustProc, { seen: number; hOk?: boolean; gen?: Gen }> | null = null;
  /* (every pick by the scan: scripts/world-scale-test.ts runs two Worlds, one each way, and compares every answer) */
  private quickScan = false;
  private liveRooms(all = false): RoomSummary[] {
    this.pruneDir();
    const out: RoomSummary[] = [];
    let held: Map<string, number> | undefined;
    for (const [id, e] of this.dir) {
      /* (a Casual joiner game whose game ended is in no list: World's `once`) */
      if (all) out.push(e);
      else if ((!e.custom || e.code) && !this.spentJ(id)) {
        /* (a joiner room in a list: seats held for people on their way count as taken, server/waiting.ts jHold; before
           its first report its placeholder already counts them) */
        if (isJoinerRoom(id) && this.seats.has(id)) {
          held ??= this.api.waiting.heldNow();
          const h = held.get(id) ?? 0;
          out.push(h ? { ...e, humans: Math.min(e.teamSize * 2, e.humans + h) } : e);
        } else if (isJoinerRoom(id)) {
          held ??= this.api.waiting.heldNow();
          const h = held.get(id) ?? 0;
          if (h) out.push({ ...e, humans: Math.min(e.teamSize * 2, h) });
        } else out.push(e);
      }
    }
    return out;
  }

  /* Groups: the fullest open public room in the region with seats for both sides of the group ([n, 0]: all on one
     team), else a new room. The seats are counted as taken at once, so other joins don't fill them first. */

  private groupRoom(o: { region: string; queue: Queue; map: string; sides: [number, number]; where?: Where }): { room: string; free: [number, number] } | null {
    const region: Region = isRegion(o.region) ? o.region : 'wnam';
    const where: Where = o.where ?? { region, picked: false };
    const queue: Queue = isQueue(lineOf(o.queue)) ? lineOf(o.queue) : 'any';
    const wantMap = BUILTIN_BY_ID[o.map] && (queue === 'any' || lineOf(queueOf(BUILTIN_BY_ID[o.map])) === queue) ? o.map : '';
    const free = (e: RoomSummary): [number, number] => {
      const on = (t: number) => (e.people ?? []).filter((p) => p.team === t).length;
      return [Math.max(0, e.teamSize - on(1)), Math.max(0, e.teamSize - on(2))];
    };
    const [a, b] = o.sides;
    const fits = (f: [number, number]) => (f[0] >= a && f[1] >= b) || (f[1] >= a && f[0] >= b);
    /* the leader's region, or on auto a near enough one with people (regions.ts pickRoom) */
    const pick = pickRoom(
      /* (never a Casual joiner game: its seats are the pool's, F2) */
      this.quickRooms(queue, (e) => !e.custom && !e.rankedLock && !isJoinerRoom(e.id) && e.queue === queue && e.v === PROTOCOL_VERSION && e.phase !== 'ended' && (!wantMap || e.mapId === wantMap) && e.humans + a + b <= e.teamSize * 2 && fits(free(e)) && !e.drain && (!e.rust || this.rustTakesGroups(e)), a + b < 1, (q) => q === queue),
      where,
    );
    if (pick) {
      const e = this.dir.get(pick.id)!;
      const f = free(e);
      e.humans += a + b;
      return { room: e.id, free: f };
    }
    if (!this.fits('public')) return (this.placeTally.worldCap(region), null);
    const stamp = `${Date.now().toString(36)}${(++this.seq).toString(36)}`;
    /* (on Rust when RUST_ROOMS names "group", rustNow; a group asking for a map stays on Node: a Rust room plays its
       rotation) */
    const groupsOn = !!this.rustRoomsCfg()?.kinds.includes('group');
    /* (a map asked for: a Rust room opens on it when it is in its line's rotation, BACKUP_MAP_ASK, the room named for it) */
    /* (a map off it, degrade, don't refuse (TS-OFF stage 8): a Rust room too, named for the map, which tb-rooms opens on
       when its line's catalog has it and else on one of the line's own, net.rs; listed with no map until its first
       report says. No caller asks for one today: groups.ts publicRoom asks for none) */
    const mapRs = !wantMap || (BACKUP_MAP_ASK && rustMapAsk(this.rustLineFor(queue), wantMap));
    const sfx = wantMap ? `_${wantMap.replace(/-/g, '_')}` : '';
    const listedMap = mapRs ? wantMap : '';
    if (!mapRs && groupsOn) this.rustNote(`now:group:${region}:map`, `a new group ${queue} room in ${region} asked for ${wantMap.slice(0, 40)}, off its line's rotation: a Rust room plays it if its line's maps have it, else one of the line's own`);
    const rust = this.rustNow(region, queue, 'group', `pub-${region}-${queue}-${stamp}`);
    if (rust) {
      const rid = `pub-${region}-${rust.line}-${stamp}${sfx}`;
      this.dir.set(rid, {
        id: rid, name: 'Public game', custom: false, code: null, map: listedMap ? BUILTIN_BY_ID[listedMap].name : '', mapId: listedMap, mode: rustLineMode(rust.line), phase: 'countdown', humans: a + b, bots: 0,
        teamSize: queueTeamSize(rust.line), score: [0, 0], region, v: PROTOCOL_VERSION, queue: rust.line, at: Date.now(), host: rust.p.id, port: rust.p.port, rust: true, runsOn: 'dedicated',
      });
      /* (the line's own size a side: the mini-games line is 2, group-third) */
      return { room: rid, free: [lineTeamSize(rust.line), lineTeamSize(rust.line)] };
    }
    const id = `pub-${region}-${queue}-${stamp}${wantMap ? `_${wantMap.replace(/-/g, '_')}` : ''}`;
    /* (a group's public game is a public game: a server with room takes it, roomPlace.ts) */
    const box = this.boxNow(region, kindOfQueue(queue));
    /* (no Dedicated server: the region's Backup place on the Rust room, backupNow) */
    const bk = box ? null : this.backupNow(region, queue, 'group');
    if (bk) {
      const rid = `pub-${bk.region}-${bk.line}-${stamp}${sfx}`;
      this.dir.set(rid, {
        id: rid, name: 'Public game', custom: false, code: null, map: listedMap ? BUILTIN_BY_ID[listedMap].name : '', mapId: listedMap, mode: rustLineMode(bk.line), phase: 'countdown', humans: a + b, bots: 0,
        teamSize: queueTeamSize(bk.line), score: [0, 0], region: bk.region, v: PROTOCOL_VERSION, queue: bk.line, at: Date.now(), host: bk.p.id, port: bk.p.port, rust: true, backup: true, runsOn: 'cloud',
      });
      return { room: rid, free: [lineTeamSize(bk.line), lineTeamSize(bk.line)] };
    }
    this.dir.set(id, {
      id, name: 'Public game', custom: false, code: null, map: wantMap ? BUILTIN_BY_ID[wantMap].name : '', mapId: wantMap, mode: 'ctf', phase: 'countdown', humans: a + b, bots: 0,
      teamSize: queueTeamSize(queue), score: [0, 0], region, v: PROTOCOL_VERSION, queue, at: Date.now(), ...box,
    });
    if (!box) this.placeTally.failedTry(region, this.rustNowWhy, this.boxNowWhy, this.backupNowWhy);
    if (!box && !this.tsMade(id, this.backupNowWhy, region)) return null;
    return { room: id, free: [queueTeamSize(queue), queueTeamSize(queue)] };
  }

  override async fetch(req: Request): Promise<Response> {
    return this.ops.request(req, () => this.serve(req));
  }
  private async serve(req: Request): Promise<Response> {
    /* A Durable Object keeps running old code while it stays busy. Home base is always busy (rooms report every
       2 s), so after a deploy or a rollback it restarts itself the first time the Worker, on another version, reaches
       it with a page's request (deployHandoff.ts). */
    const url = new URL(req.url);
    const myVer = this.env.CF_VERSION_METADATA?.id;
    if (worldShouldRestart({ path: url.pathname, theirVer: req.headers.get('x-tb-ver'), myVer, theirBuild: Number(req.headers.get('x-tb-build') ?? 0), myBuild: Number(this.env.BUILD ?? 0), upMs: Date.now() - this.born })) {
      /* (the buffered join counts first: whereStats.ts) */
      this.ctx.abort('another version deployed');
    }
    if (url.pathname === '/__internal/match' || url.pathname === '/__internal/rust-join') this.hostsHotAt = Date.now();
    this.hostsTick();
    /* map backups: the Worker's cron, every 5 minutes (worker.ts scheduled); no route forwards here */
    if (url.pathname === '/__backup/tick' && req.method === 'POST') return Response.json(await this.backupTick(null), { headers: { 'cache-control': 'no-store' } });
    this.backupWatch();
    if (url.pathname.startsWith('/__internal/')) {
      const capped = await capBody(req, url.pathname);
      if (capped instanceof Response) return capped;
      req = capped.req;
      const res = await this.internal(url, req);
      /* which version home base runs, so a room on another one restarts at its next calm moment; a room in the game
         Worker (three Workers) gets that Worker's version instead, or none while it isn't known */
      const ver = req.headers.get('x-tb-from') === 'game' ? (this.env.GAME ? this.gameVersion()?.ver ?? null : null) : myVer;
      try {
        if (ver) res.headers.set('x-tb-ver', ver);
        else res.headers.delete('x-tb-ver');
      } catch { /* (immutable headers: no note) */ }
      return res;
    }
    const res = await this.api.handle(req, req.headers.get('cf-connecting-ip') ?? '');
    return this.withWho(req, res);
  }

  /* The Worker's signed note of who's asking (who.ts): minted when the Worker says the one sent is missing or old
     (x-tb-who-need), cleared when the session cookie changes (sign in, sign out). */
  private whoSecret(): string {
    const db = this.api.db;
    let k = db.setting('who-key');
    if (!k) {
      k = newWhoKey();
      db.setSetting('who-key', k);
    }
    return k;
  }
  private withWho(req: Request, res: Response): Promise<Response> {
    return attachWho(req, res, { session: (t) => this.api.db.session(t), secret: () => this.whoSecret(), sessionCookie: COOKIE, secure: true });
  }

  /* a room's write named to be saved once (hostOnce.ts): the first answer that isn't a refusal is kept and given back
     to a repeat (after a restart too); a copy that comes while the first is still running shares its answer */
  private onceBusy = new Map<string, Promise<{ status: number; body: string; headers: Headers }>>();
  private async internal(url: URL, req: Request): Promise<Response> {
    const path = url.pathname.slice('/__internal/'.length);
    const name = req.method === 'POST' && ONCE_PATHS.has(path) ? onceName(req.headers.get(HOST_ONCE_HEADER)) : null;
    if (!name) return this.internalRun(url, req);
    const key = `${path}:${name}`;
    const answer = (r: { status: number; body: string; headers?: Headers }, repeat: boolean) => {
      const h = new Headers(r.headers ?? { 'content-type': 'application/json' });
      if (repeat) h.set(HOST_ONCE_HEADER, 'repeat');
      return new Response(r.body, { status: r.status, headers: h });
    };
    const had = onceGet(this.sql, key);
    if (had) return answer(had, true);
    const busy = this.onceBusy.get(key);
    if (busy) return answer(await busy, true);
    const run = this.internalRun(url, req).then(async (res) => ({ status: res.status, body: await res.text(), headers: new Headers(res.headers) }));
    this.onceBusy.set(key, run);
    try {
      const r = await run;
      if (onceKeeps(r.status, r.body)) oncePut(this.sql, key, r.status, r.body);
      return answer(r, false);
    } finally {
      this.onceBusy.delete(key);
    }
  }

  private async internalRun(url: URL, req: Request): Promise<Response> {
    const path = url.pathname.slice('/__internal/'.length);
    /* (round 3: the durable record no_write_rooms and the room's own `test` mark, either one says test; a post naming
       no room is refused for good; a store error is refused with a retryable answer, so nothing is paid to a room
       that may be a test room and a normal game's record is sent again by the room, worldcalls.rs) */
    const post = roomPostOf(path);
    if (post?.durable) {
      const room = url.searchParams.get('room');
      if (!room) return json(403, { refused: path, why: 'no room', final: true });
      let may: boolean;
      try {
        may = roomMayWrite(this.sql, room, url.searchParams.get('test'));
      } catch (e) {
        console.error(`room write check failed (${path}): ${(e as Error)?.message ?? e}`);
        return json(503, { refused: path, why: 'store' });
      }
      if (!may) return json(200, post.quiet!(await req.json().catch(() => null), this.api.db, this.sql, room));
    }
    /* a write from a Rust room (the Worker let it through naming its room): only when that game counts (rustCountWhy),
       else refused with why, noted once a minute per reason */
    if (req.headers.get('x-tb-rust') === '1' && RUST_COUNT_PATHS.has(path)) {
      const room = url.searchParams.get('room');
      const no_ = await this.rustCountWhy(room);
      if (no_) {
        const { why, final } = no_;
        const no = rustRefusal(path, why, final);
        /* every refusal, one line in the Worker's logs (wrangler tail world / Workers Logs: search "rust count refused");
           " final" when retrying can't help */
        console.log(`rust count refused: ${path} room=${String(room ?? '-').slice(0, 80)} why=${why}${final ? ' final' : ''}`);
        this.rustNote(`count:${path}:${why}`, `a Rust room's ${path} refused: ${why}`);
        return json(no.status, no.body);
      }
    }
    if (path === 'user') {
      const user = this.api.userLite(req.headers);
      /* (the Worker about to sign a join ticket for this room: World's order of joins, seatOlder) */
      const room = url.searchParams.get('room');
      if (user && room) await this.ticketNote(user, room, url.searchParams.get('base') ?? '');
      return json(200, { user });
    }
    /* the key the Worker checks tb_who notes with (who.ts WhoGate); internal paths are never routed from outside */
    if (path === 'who-key') return json(200, { key: this.whoSecret() });
    /* the forum Worker's session check, reports and staff log lines (forumHome.ts): it has no storage of World's */
    if (path === 'forum-who') return json(200, this.api.forumWho(req.headers));
    if (path === 'forum-report' && req.method === 'POST') return json(this.api.forumReport((await req.json()) as ForumReport) ? 200 : 400, {});
    if (path === 'forum-log' && req.method === 'POST') return json(this.api.forumLog((await req.json()) as ForumLog) ? 200 : 403, {});
    if (path === 'forum-notify' && req.method === 'POST') return json(200, { sent: this.api.forumNotify((await req.json()) as ForumNotify) });
    if (path === 'forum-unnotify' && req.method === 'POST') return json(200, { dropped: this.api.forumUnnotify((await req.json()) as ForumUnnotify) });
    /* a presence object's sync (presence.ts): who was on since its last one; answered with the online numbers */
    if (path === 'presence-sync' && req.method === 'POST') {
      const b = (await req.json().catch(() => ({}))) as { accounts?: SyncAccount[]; guests?: SyncGuest[] };
      mergePresence(this.sql, Array.isArray(b.accounts) ? b.accounts : [], Array.isArray(b.guests) ? b.guests : []);
      return json(200, { online: onlineCounts({ db: this.api.db, user: null, isAdmin: () => false, presence: () => this.presenceRooms() }) });
    }
    if (path === 'league-notes' && req.method === 'POST') {
      const notes = (await req.json().catch(() => [])) as { userId: number; text: string; link: string }[];
      for (const n of Array.isArray(notes) ? notes.slice(0, 2000) : []) if (Number.isInteger(n.userId)) notify(this.sql, n.userId, 'notice', null, { text: String(n.text).slice(0, 300), join: String(n.link).slice(0, 80) });
      return json(200, { ok: true });
    }
    /* the relay router: may this socket host or join hosted game ?code= (hosted.ts), who it is, and where to run */
    /* the relay passed a hosted game to its next host, or ended it (relay.ts onPass, onEnd) */
    if (path === 'hosted-pass' && req.method === 'POST') {
      const u = (await req.json().catch(() => null)) as HostedUser | null;
      const ok = !!u && typeof u.id === 'number' && typeof u.name === 'string' && this.api.hosted.pass(url.searchParams.get('code') ?? '', u);
      return json(ok ? 200 : 404, { ok });
    }
    if (path === 'hosted-drop' && req.method === 'POST') {
      this.api.hosted.drop(url.searchParams.get('code') ?? '');
      return json(200, { ok: true });
    }
    if (path === 'hosted-auth') {
      const role = url.searchParams.get('role') === 'host' ? 'host' : 'player';
      return json(200, this.api.hosted.auth({ code: url.searchParams.get('code') ?? '', role, headers: req.headers, gid: url.searchParams.get('gid') ?? '', group: url.searchParams.get('group') ?? '' }));
    }
    /* a map's or player's public facts for page titles and previews, or the sitemap's pages (seo.ts) */
    /* (a game's link: only a custom game its host listed keeps its code in the directory, liveRooms) */
    if (path === 'seo')
      return json(200, seoLookup(this.api.db, this.api.hiddenMaps(), (id) => this.api.resolveMap(id), url, (code) => this.api.groups.linkInfo(code), (code) => {
        const r = this.liveRooms().find((x) => x.custom && x.code === code && !(x.hang && this.api.isPrivateCopy(code)));
        return r ? { code, name: r.name, map: r.map, mode: r.mode, playing: r.humans ?? 0 } : null;
      }));
    /* the admin-set Quick Play rotation per queue, or null if never saved; an empty list means that queue's default */
    /* (made fresh for a direct read, as before; its version, x-tb-rv, is the one report answers carry) */
    if (path === 'rotation') {
      this.rotationMemo = null;
      const r = this.rotationRead();
      return new Response(r.body, { headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-tb-rv': r.ver } });
    }
    /* a public room skipped a map under test */
    if (path === 'staff-action') {
      await this.api.roomStaff((await req.json()) as RoomStaffAction);
      return json(200, { ok: true });
    }
    if (path === 'mod-call') return json(200, { error: this.api.roomCall((await req.json()) as RoomCall) });
    /* from a room: the guest chat setting, and an auto-mute for repeated slurs (chatGuard.ts) */
    if (path === 'guest-chat') return json(200, { mode: this.api.guestChat() });
    if (path === 'auto-mute' && req.method === 'POST') {
      const n = (await req.json().catch(() => null)) as AutoMuteNote | null;
      if (n && n.target && n.room) this.api.autoMuteNote(n);
      return json(200, { ok: true });
    }
    /* from a room: a released ranked seat, for the ranked waiting line (waiting.ts offerSeat) */
    if (path === 'wait-seat') return json(200, { ok: this.api.waiting.offerSeat((await req.json().catch(() => ({}))) as OpenSeat) });
    /* from a room: the golden ball's credits, once a day per account (goldenGrant.ts) */
    if (path === 'golden' && req.method === 'POST') {
      const b = (await req.json().catch(() => ({}))) as { user?: number };
      if (!Number.isInteger(b.user)) return json(400, { error: 'bad user' });
      return json(200, { result: null });
    }
    /* from a room: a thumbs-up on the end screen, checked there, saved here (thumbs.ts) */
    if (path === 'thumb' && req.method === 'POST') {
      const b = (await req.json().catch(() => ({}))) as ThumbGive;
      return json(200, { error: giveThumb(this.sql, { ref: String(b?.ref ?? ''), from: Number(b?.from), to: Number(b?.to) }) });
    }
    if (path === 'clap' && req.method === 'POST') {
      const b = (await req.json().catch(() => ({}))) as any;
      return json(200, { result: null });
    }
    /* from a room: Party mode's community maps (partyMaps.ts) */
    if (path === 'party-maps') return json(200, { maps: [] });
    if (path === 'test-skip') {
      const b = (await req.json().catch(() => ({}))) as { map?: string };
      if (typeof b.map === 'string') testResult(this.api.db, b.map, 'skipped');
      /* (every public skip comes here: built-in maps' skip rate, builtinRemoved.ts) */
      if (typeof b.map === 'string') recordSkip(this.api.db, b.map);
      return json(200, { ok: true });
    }
    /* a shared draft's live session (cowork.ts): who's joining (their cookie) and the map, then its autosaves */
    if (path === 'edit-open') return json(200, this.api.editOpen(url.searchParams.get('doc') ?? '', req.headers, url.searchParams.get('k')));
    if (path === 'edit-save') {
      const b = (await req.json().catch(() => ({}))) as { doc?: string; def?: MapDef; editors?: number[]; session?: string; by?: unknown[] };
      /* (a refusal in its own field, which an older room ignores: mapShares.ts editSaveAnswer) */
      return json(200, editSaveAnswer(typeof b.doc === 'string' && b.def ? this.api.editSave(b.doc, b.def, Array.isArray(b.editors) ? b.editors : [], { session: b.session, by: b.by }) : null));
    }
    if (path === 'name-taken') return json(200, { taken: !!this.api.db.userByName(url.searchParams.get('name') ?? '') });
    /* (?soft=1: a build that plays a map over a soft limit; ?big=1: one that holds the raised limits, big-maps; any map
       over a limit is served as servedMap says) */
    if (path.startsWith('map/') && decodeParam(path.slice(4)) === null) return json(400, { error: 'That map id is not valid.' });
    if (path.startsWith('map/')) return json(200, { map: servedMap(this.api.roomMap(decodeParam(path.slice(4))!, Number(url.searchParams.get('u')) || null), url.searchParams.get('soft') === '1', url.searchParams.get('big') === '1') });
    /* published maps for a public room's rotation, many at once: ?ids=a,b,c; missing ones are left out */
    if (path === 'mapdefs') return json(200, { maps: this.api.publishedDefs((url.searchParams.get('ids') ?? '').split(',').filter(Boolean)) });
    /* groups: where a member goes in a game its group started (host.ts asks when the join has ?group=) */
    if (path === 'group-seat') {
      /* (hold: the room holds its lines for a member sent to watch, server-rs group-hold; only then is `wait` sent) */
      const b = (await req.json().catch(() => ({}))) as { code?: string; key?: string; room?: string; hold?: unknown };
      return json(200, { seat: this.api.groups.seat(String(b.code ?? ''), String(b.key ?? ''), String(b.room ?? ''), b.hold === 1) });
    }
    /* from a room: a timed run on a course map (runTrack.ts), checked and saved (runs.ts) */
    if (path === 'endless' && req.method === 'POST') {
      const p = (await req.json().catch(() => null)) as any | null;
      return json(200, { result: null });
    }
    /* from a room: a clear for publishing (mapClears.ts) */
    /* a group playtest's draft from its editing session's object (gameRoom.ts pushPlaytest, cowork.ts): to its room, on
       its Rust process (/__host/playtest-map with the host key, server-rs playtest.rs) or its Durable Object as before
       (which makes the room again from its setup if it closed); a World just started waits for the room's first report
       first, so a room running on Rust never gets a second one on Backup */
    if (path === 'playtest-push' && req.method === 'POST') {
      const body = await req.text();
      let code = '';
      try {
        code = String((JSON.parse(body) as { code?: unknown }).code ?? '');
      } catch {
        /* not JSON */
      }
      if (!/^[a-z0-9]{3,12}$/.test(code)) return json(400, { error: 'no such game' });
      const until = this.born + Math.max(REPORT_BEAT_MS, ROOM_BEAT_MS) + 4000;
      while (!this.dir.has(code) && Date.now() < until) await new Promise((r) => setTimeout(r, 250));
      const e = this.dir.get(code);
      const base = e?.rust && this.env.ROOM_HOST_KEY ? this.boxUrl(e) : null;
      const r = base
        ? await this.ctlFetch(`${httpOf(base)}/__host/playtest-map?room=${encodeURIComponent(code)}`, { method: 'POST', body, headers: { 'content-type': 'application/json', 'x-tb-host-key': this.env.ROOM_HOST_KEY! }, signal: AbortSignal.timeout(5000) }).catch(() => null)
        : await this.env.ROOMS.get(this.env.ROOMS.idFromName(code), { locationHint: regionOfCode(code) }).fetch('https://room/__internal/playtest-map', { method: 'POST', body }).catch(() => null);
      return new Response(r?.ok ? 'ok' : 'no', { status: r?.ok ? 200 : 409 });
    }
    if (path === 'clear' && req.method === 'POST') {
      const c = (await req.json().catch(() => null)) as ClearReport | null;
      /* (and a Race map's finish in its editor test game, by its room's code: clearFirst.ts raceClear) */
      if (c) raceClear(this.api.db, c, url.searchParams.get('room'));
      return json(200, { ok: !!c && saveClear(this.api.db, c) });
    }
    if (path === 'run' && req.method === 'POST') {
      const p = (await req.json().catch(() => null)) as RunPayload | null;
      const result = p ? saveRun(this.api.db, p, (id) => this.api.mapFor(id, null)) : null;
      /* (a finish by anyone but the maker, counted for a clear rate later: clearFirst.ts) */
      if (result?.ok && p && typeof p.mapId === 'string' && Array.isArray(p.members)) tallyFinish(this.api.db.sql, p.mapId, p.members);
      return json(200, { result });
    }
    if (path === 'record') {
      const p = (await req.json()) as RecordPayload;
      if ((p as { exp?: unknown }).exp !== undefined) return json(200, { results: {}, test: true });
      /* left this casual game to accept a ranked match: no leave penalty (rankedLine.ts excuse) */
      if (RANKED_LIVE) this.api.ranked.excuse(p);
      const results = recordGame(this.api.db, p);
      /* (the game anyone who left it during play left is recorded now: casualLeft.ts) */
      const recRoom = url.searchParams.get('room');
      if (recRoom) {
        try {
          recordCame(this.sql, recRoom);
        } catch (e) {
          console.error('casual left', e);
        }
      }
      /* a ranked match formed by World: its Glicko-2 ratings, once per match id (rankedStore.ts) */
      let rankedMatch = false;
      if (RANKED_LIVE) {
        try {
          rankedMatch = !!(await this.api.ranked.onRecord(url.searchParams.get('room'), p, undefined, Object.values(results).find((x) => x.game)?.game))?.length;
        } catch (e) {
          console.error('ranked record', e);
        }
      }
      
      /* a player league game's result, by this room host's own room code (playerLeague/ report) */
      try {
        const why = this.api.playerLeagues.report(recRoom, p);
        if (why !== 'ok' && why !== 'off' && why !== 'not this room’s match record' && why !== 'not a league room') console.log(`player leagues: record for ${recRoom} refused: ${why}`);
      } catch (e) {
        console.error('player leagues report', e);
      }
      /* a scrim's result goes to both teams */
      try {
        this.api.teams.report(p);
      } catch (e) {
        console.error('teams report', e);
      }
      /* a group's past games (groups.ts) */
      try {
        this.api.groups.report(p, results);
      } catch (e) {
        console.error('groups report', e);
      }
      return json(200, { results });
    }
    /* a game's frames file from its room (replaysAll.ts storeFrames; REPLAYS_ALL_LIVE): ?room=&key= (the record's replayKey) */
    if (path === 'replay' && req.method === 'POST') {
      /* (past the database line a frames file is bulk: refused as the store refuses one over its own total, dbGuard.ts) */
      if (dbLevel(this.dbBytes()) === 'full') return json(200, { ok: false, why: 'full' });
      const file = new Uint8Array(await req.arrayBuffer());
      const r = await storeFrames(this.api.db.sql, this.api.replayStore(), file, { room: url.searchParams.get('room') ?? '', key: url.searchParams.get('key') ?? '' });
      return json(r.ok || r.why === 'off' || r.why === 'full' ? 200 : 400, r);
    }
    /* scrims: who goes where in a private room (host.ts asks on joins until it knows), and a side that didn't show */
    if (path === 'scrim-seat') {
      const b = (await req.json().catch(() => ({}))) as { code?: string; user?: number | null };
      const code = String(b.code ?? ''), who = Number.isInteger(b.user) ? b.user! : null;
      /* (a ranked match's room, rankedLine.ts: Red and Blue by World's split; null while RANKED_LIVE is off; a player
         league game's room, playerLeague/: null while PLAYER_LEAGUES_ON is off) */
      return json(200, { seat: this.api.teams.seat(code, who) ?? this.api.ranked.seat(code, who) ?? this.api.playerLeagues.seat(code, who) });
    }
    if (path === 'ranked-sub' && req.method === 'POST') {
      const b = (await req.json().catch(() => ({}))) as { code?: string; user?: number };
      return json(200, { ok: Number.isInteger(b.user) && this.api.ranked.seekSub(String(b.code ?? ''), b.user!) });
    }
    if (path === 'scrim-noshow') {
      const b = (await req.json().catch(() => ({}))) as { code?: string; missing?: [boolean, boolean] };
      if (Array.isArray(b.missing)) {
        this.api.teams.noShow(String(b.code ?? ''), [!!b.missing[0], !!b.missing[1]]);
        this.api.ranked.noShow(String(b.code ?? ''), [!!b.missing[0], !!b.missing[1]]);
        this.api.playerLeagues.noShow(String(b.code ?? ''), [!!b.missing[0], !!b.missing[1]]);
      }
      return json(200, { ok: true });
    }
    if (path.startsWith('config/')) {
      const code = path.slice(7);
      const row = this.sql.get<{ def: string; name: string; playtest: string | null; endless: string | null; hangout: number | string | null; challenge: string | null; lock: string | null; lock_at: number | null; trial: string | null }>('SELECT def, name, playtest, endless, hangout, challenge, lock, lock_at, trial FROM room_configs WHERE code = ?', code);
      /* (lock: the game's password as its room keeps it, while it holds, so a room made for the code anywhere opens
         locked: roomLock.ts, ROLL-FIX W3; an older tb-rooms ignores it) */
      const map = row ? JSON.parse(row.def) : null;
      return row ? json(200, { map, name: row.name, ...(row.playtest ? { playtest: row.playtest } : {}), ...(row.endless ? { endless: JSON.parse(row.endless) } : {}), ...(row.hangout ? { hangout: true, hangSide: hangSideFor(map) } : {}), ...(typeof row.hangout === 'string' && row.hangout.startsWith('{') ? { place: JSON.parse(row.hangout) } : {}), ...(row.challenge ? { challenge: challengeCfg(row.challenge, req.headers.get('x-tb-rust') === '1') } : {}), ...(lockOn(this, code, row) ? { lock: row.lock } : {}), ...(({})) }) : json(404, { error: 'no such game' });
    }
    if (path === 'seat') {
      const body = (await req.json().catch(() => null)) as { user?: unknown; room?: unknown; at?: unknown } | null;
      const { user, room, at } = (body && typeof body === 'object' ? body : {}) as { user: number; room: string; at: number };
      if (!Number.isInteger(user) || typeof room !== 'string' || !room || room.length > 64) return json(400, { error: 'bad seat' });
      const now = Date.now();
      const kind = seatKindOf(this, room);
      const ranked = kind === 'game' && seatRanked(this, room);
      const had = this.lastSeat.get(user);
      /* the other rooms whose last report lists them, with World's word on each (TWO_SEATS_LIVE off: all games) */
      const listed: { id: string; e: PresenceRoom & { at: number }; k: SeatKind; ranked: boolean }[] = [];
      for (const [id, e] of this.seats) if (id !== room && e.users.includes(user)) listed.push({ id, e, k: TWO_SEATS_LIVE && isPlaceRoom(e) ? 'place' : seatKindOf(this, id), ranked: !!e.ranked || this.api.ranked.holds(id) });
      const g = had?.game && had.game.room !== room ? had.game : undefined;
      const rankedLive = kind === 'place' && rankedUnderWay(listed.filter((x) => x.k === 'game').map((x) => ({ at: x.e.at, phase: x.e.phase, ranked: x.ranked, player: !specsOf(x.e.people).includes(user) })), g, g && this.seats.get(g.room)?.at, now, ROOM_STALE_MS);
      const step = takeSeat(had, { kind, room, at: Number(at) || now, now, ranked, rankedLive }, (held) => seatOlder(this, user, room, Number(at) || 0, held));
      if (step.lost) {
        void evictFrom(this, room, user);
        return json(200, { ok: true });
      }
      const prev = new Set(step.drop);
      const seatHere = this.seats.get(room);
      if (seatHere && !seatHere.users.includes(user)) seatHere.users.push(user);
      /* (a room's report still lists them, World's seats lost in a restart or the report first: the same rules; and a
         place seat after a restart with two unranked games listed, strayGames) */
      const stray = new Set(kind === 'place' ? strayGames(had?.game?.room, listed.filter((x) => x.k === 'game' && !x.ranked).map((x) => x.id)) : []);
      for (const { id, e, k } of listed) {
        if (!prev.has(id) && !stray.has(id) && !reportDrops(kind, ranked, k)) continue;
        prev.add(id);
        e.users = e.users.filter((u) => u !== user);
        /* (a game in play left for another: casualLeft.ts; never a place) */
        if (k === 'game' && PLAY_PHASES.has(e.phase ?? '') && !specsOf(e.people).includes(user) && !this.api.ranked.holds(id)) noteLeave(this.sql, user, id, now);
      }
      this.lastSeat.set(user, step.seats);
      if (this.lastSeat.size > 20_000) for (const [u, s] of this.lastSeat) if (seatsStale(s, now)) this.lastSeat.delete(u);
      for (const id of prev) void evictFrom(this, id, user);
      return json(200, { ok: true });
    }
    if (path === 'report') {
      /* (bot games gathered, merge.ts: checked on the reports, every few seconds at most) */
      this.mergeSoon();
      const one = (await req.json()) as Parameters<World['reportOne']>[0];
      /* (a room's own report with no server: a TypeScript Backup room, gameRoom.ts; tsRoomTally.ts) */
      if (one && typeof one.id === 'string' && one.host === undefined && one.summary && req.headers.get('x-tb-rust') !== '1') this.tsTally.heardRoom(one.id);
      this.reportOne(one, req.headers.get('x-tb-rust') === '1');
      return json(200, this.reportAnswer());
    }
    if (path === 'reports' && req.method === 'POST') {
      this.mergeSoon();
      const b = (await req.json().catch(() => null)) as { reports?: unknown } | null;
      const all = Array.isArray(b?.reports) ? b.reports : [];
      const list = all.length > REPORTS_MAX ? all.slice(0, REPORTS_MAX) : all;
      if (all.length > list.length) {
        this.reportsCut += all.length - list.length;
        this.rustNote('reports-cut', `a report call carried ${all.length} rooms, World takes ${REPORTS_MAX} a call: ${this.reportsCut} cut since World started`);
      }
      const viaRust = req.headers.get('x-tb-rust') === '1';
      for (const r of list) if (r && typeof r === 'object') this.reportOne(r as never, viaRust);
      return json(200, this.reportAnswer());
    }
    /* a join with the Rust test room's marker (worker.ts rustJoin, rustTest.ts): who may go, its health, which room */
    if (path === 'rust-join') {
      const ip = url.searchParams.get('ip') ?? '';
      if (ip && limited(`join:${networkOf(ip)}`, limit('worker.join.count.2'), limit('worker.join.ms.2'))) return json(200, { refused: 'Too many joins from your network. Wait a minute.' });
      if (ip && ipBan(this.sql, ip)) return json(200, { refused: IP_BANNED_MSG });
      const rc = this.rustCfg();
      if (!rc) return json(200, { refused: RUST_MSG.off });
      const no = rustMay(rc, rustMarkOf(url.search), this.api.userLite(req.headers));
      if (no) return json(200, { refused: no });
      const now = Date.now();
      for (const [id, e] of this.rustDir) if (now - e.at >= RUST_ROOM_STALE_MS) this.rustDir.delete(id);
      /* each port of the deploy pair (rustTest.ts): the one answering healthy and not finishing its games, the newer
         build when both do; a redial by name goes back to its room's own port while that answers, finishing or not */
      const hs = await Promise.all(rc.ports.map((port) => this.rustHosts.check(rustBase(rc, port), rc.region)));
      /* (the process for the ticket, as its own /healthz names it, ROLL-FIX W1) */
      const testProc = (h: HostHealth, port: number) => (h.ok && h.idSaid && procHostOk(h.id) && h.port === port ? { proc: { host: h.id, port } } : {});
      /* (the room's address on that process's own TLS port, shared/directTls.ts directFor: a test room's goto too goes
         there and never to the front, worker.ts gotoRoomHost) */
      const testDirect = (h: HostHealth, port: number) => {
        const direct = directFor(rustBase(rc, port), h, now, this.gateOk);
        return direct ? { direct, ...(directRetryOk(h) ? { retryOk: true } : {}) } : {};
      };
      const refuse = (bad: { msg: string; log: string } | null, h?: HostHealth) => {
        this.ops.hostNote(`a Rust test room join refused because ${bad?.log ?? `region ${h?.region}`}`);
        return json(200, { refused: bad?.msg ?? RUST_MSG.down });
      };
      const asked = rustPick(this.rustDir.values(), url.searchParams.get('room'), PROTOCOL_VERSION, now);
      const askedRoom = asked && asked === url.searchParams.get('room') ? this.rustDir.get(asked) : undefined;
      if (askedRoom) {
        const port = askedRoom.port ?? rc.port;
        const h = hs[rc.ports.indexOf(port)] ?? hs[0];
        const bad = rustHealthWhy({ ...h, draining: false }, rc, PROTOCOL_VERSION, false, port);
        if (bad || !isRegion(h.region)) return refuse(bad, h);
        askedRoom.humans++;
        return json(200, { room: askedRoom.id, host: rustBase(rc, port), region: h.region, ...testProc(h, port), ...testDirect(h, port) });
      }
      const chosen = rustTestPort(rc, hs, PROTOCOL_VERSION);
      if ('why' in chosen) return refuse(chosen.why);
      const { port, h } = chosen;
      const pick = rustPick(this.rustDir.values(), null, PROTOCOL_VERSION, now, port);
      const bad = rustHealthWhy(h, rc, PROTOCOL_VERSION, !pick, port);
      if (bad || !isRegion(h.region)) return refuse(bad, h);
      const room = pick ?? `pub-${h.region}-rust-${now.toString(36)}${(++this.rustSeq).toString(36)}`;
      const e = this.rustDir.get(room);
      if (e) e.humans++;
      else this.rustDir.set(room, { id: room, humans: 1, teamSize: 4, phase: 'countdown', v: PROTOCOL_VERSION, at: now, port });
      return json(200, { room, host: rustBase(rc, e?.port ?? port), region: h.region, ...(e?.port === undefined || e.port === port ? { ...testProc(h, port), ...testDirect(h, port) } : {}) });
    }
    if (path === 'match') {
      /* (every answer with a room: the lock gate, then the process for the ticket, ROLL-FIX W1 and W4) */
      const answer = async (o: Record<string, unknown>) => json(200, this.withProc(await this.directRead(await lockGate(this, o))));
      /* Every join passes through here or jGoto, and both through joinAdmit first (the Worker counted JOIN_LIMIT before) */
      const ip = url.searchParams.get('ip') ?? '';
      const waker = (): Waker => ({ net: wakeNetOf(ip), user: this.api.userLite(req.headers)?.id ?? null, near: whereOfParams(url.searchParams).near ?? null });
      const asked = url.searchParams.get('room');
      const admitNo = await this.joinAdmit({ ip, gid: url.searchParams.get('gid'), room: asked, edge: false });
      if (admitNo) return json(200, { refused: admitNo });
      /* a Hangouts place copy: its caps, here where every join passes (api.ts hangoutGate; null for any other code) */
      const placeNo = asked && !asked.startsWith('pub-') ? await this.api.hangoutGate(asked, req.headers, ip, { gid: url.searchParams.get('gid') }) : null;
      if (placeNo) return json(200, { refused: placeNo });
      /* rooms on our own boxes: `host`, the address of the box process a room runs in; nobox: the
         page couldn't reach the box it was sent to, so this join plays on Cloudflare */
      const nobox = url.searchParams.get('nobox') === '1';
      const conf = this.env.ROOM_HOST_KEY ? this.hostCfg() : null;
      /* (cf: the room runs in a Durable Object now, so the join stays there even when its region has a room host) */
      /* a custom game, cup match or scrim by its code, not running yet: a Dedicated server when one has room
         (roomPlace.ts customOrder, CUSTOM_KEEP), else Cloud */
      if (asked && !asked.startsWith('pub-') && conf && !nobox) {
        const placed = await this.placeCustom(asked, conf, parsePings(url.searchParams.get('pings')));
        if (placed) return answer(this.tsSeen(placed, 'no Dedicated server or Backup place took it'));
      }
      /* (the places the page could not reach, cfat: another one, nearest first, on its second try too, cf2, which names
         both; none left: as below) */
      const cfSkip = BACKUP_ELSEWHERE && nobox && url.searchParams.get('cfrc') === '1' ? backupSkips(url.searchParams.get('cfat')) : [];
      /* (a page back from a Rust room that closed before the game: the code is a Backup game from now on; with
         BACKUP_ELSEWHERE, a code whose place never opened its room tries another region's place first) */
      if (asked && nobox && isRoomCode(asked)) {
        await this.placing.get(asked);
        const was = this.dir.get(asked);
        const cfwhy = url.searchParams.get('noboxwhy') ?? '';
        /* (its Rust room refused the map at creation for a piece the floor engine lacks, "1013 map engine", custom.rs
           floor_gap: the game is refused with the one line, never moved to Backup or another room kind; port plan section
           0 item 12. The site's rustFloorGap refuses a superset first, so this is the room's word when the two differ) */
        if (floorGapRefusal(was, cfwhy)) {
          this.dir.delete(asked);
          this.rustCustomNew.delete(asked);
          this.rustNote(`floor-gap:${asked}`, `${asked} was refused by its Rust room: its map needs an engine piece the floor does not have yet`);
          return answer({ refused: FLOOR_GAP_COPY });
        }
        const unopened = !!was?.rust && was.custom && this.rustCustomNew.has(asked) && !rustMapRefusal(cfwhy);
        /* (its room never opened: the places now, leaving out those the page named; a Dedicated server's game, every
           place: TS-OFF stage 8, so a code never lands on the TypeScript room for one page's failed connection) */
        if (BACKUP_ELSEWHERE && conf && unopened && (!was!.backup || cfSkip.length)) {
          this.dir.delete(asked);
          /* (a page back from a place: Dedicated servers too; from a Dedicated server: the places only) */
          const again = await this.placeCustom(asked, conf, parsePings(url.searchParams.get('pings')), was!.backup ? cfSkip : [], { placesOnly: !was!.backup, ...(was!.backup ? {} : { farExcept: [was!.region ?? regionOfCode(asked)] }) });
          if (again && again.host) return answer(this.withNote(again, asked));
          if (!this.dir.has(asked)) this.dir.set(asked, was!);
        }
        /* (its room is open, its players in it: the same address again, never a second room of that code; the page's
           own close if that fails too, joinBack.ts) */
        if (was?.rust && !unopened && !rustMapRefusal(cfwhy) && !this.rustCustomNew.has(asked)) {
          const box = this.boxUrl(was);
          if (box) return answer({ room: asked, host: box, ...(was.region ? { region: was.region } : {}), ...(was.backup ? { backup: true } : {}) });
        }
        this.rustCustomFell(asked, cfwhy);
      }
      if (asked) {
        await this.placing.get(asked);
        let e = this.dir.get(asked);
        const askedRegion = asked.split('-')[1];
        const joinerNo = (e: DirEntry | undefined): Response | null => {
          if (!isJoinerRoom(asked) || !this.api.waiting.j2On) return null;
          const who = this.api.userLite(req.headers);
          const gq = url.searchParams.get('gid') ?? '';
          const key = who ? `u:${who.id}` : /^[A-Za-z0-9_-]{8,40}$/.test(gq) ? `g:${gq}` : null;
          if (url.searchParams.get('aspec') === '1') return (this.api.waiting.jWatch(key, asked), null);
          /* (gone: whatever the pool held there for this one goes, someone it sent back to the line with the wait kept, N2) */
          if (!e) return json(200, { refused: this.api.waiting.jUnknown(key, asked) ? JOINER_FULL_MSG : JOINER_GONE_MSG, need: 'joiner' });
          const a = this.jSeatAdmit(key, asked, e, who, gq, url.searchParams.get('sock') === '1', ip);
          return a === 'ok' ? null : json(200, { refused: a === 'back' ? JOINER_FULL_MSG : JOINER_TAKEN_MSG, need: 'joiner' });
        };
        if (nobox) {
          const no = joinerNo(e);
          if (no) return no;
        }
        const back = nobox && asked.startsWith('pub-') ? namedBack({ someone: roomOpen(this, asked) && !!e && hasPeople(e), box: this.boxUrl(e), second: url.searchParams.get('cf2') === '1' }) : null;
        if (back) {
          this.ops.hostNote(`${asked}: a page could not reach it${url.searchParams.get('noboxwhy') ? ` (closed ${url.searchParams.get('noboxwhy')})` : ''}; ${'refused' in back ? 'told so' : 'sent to its server again'}`);
          return answer('refused' in back ? back : { room: asked, host: back.host, again: true, ...(e?.region ? { region: e.region } : {}), ...(e?.backup ? { backup: true } : {}) });
        }
        /* (a page back from a public room nobody is in that it could not reach, by name: a new room of that line it can
           reach, the places it named left out; never a room of that name on the TypeScript room beside the real one,
           TS-OFF stage 8. The router takes World's name for it) */
        if (nobox && asked.startsWith('pub-') && isRegion(askedRegion) && conf) {
          const q = asked.split('-')[2];
          const aq: Queue = isQueue(q) ? q : 'any';
          const fresh = `pub-${askedRegion}-${aq}-${Date.now().toString(36)}${(++this.seq).toString(36)}`;
          return answer(this.tsSeen(await this.placeFresh(fresh, askedRegion, aq, kindOfQueue(aq), { nobox, cfrc: url.searchParams.get('cfrc'), noboxWhy: url.searchParams.get('noboxwhy') ?? '', skip: cfSkip, spec: false, wantMap: '', who: `ip:${req.headers.get('cf-connecting-ip') ?? ''}`, conf, not: [askedRegion, url.searchParams.get('region') ?? ''], waker: waker() }), tsWhy('unreached-asked')));
        }
        const boxedAsk = asked.startsWith('pub-') && !nobox && (!!conf?.regions[askedRegion]?.length || this.backupOn(askedRegion)) && isRegion(askedRegion);
        if (!e && boxedAsk) {
          const until = this.born + Math.max(REPORT_BEAT_MS, ROOM_BEAT_MS) + 4000;
          if (Date.now() >= until) this.namedAsks.size && this.namedAsks.clear();
          let ask = Date.now() < until && !this.placing.has(asked) && (!isJoinerRoom(asked) || url.searchParams.get('aspec') === '1') ? this.namedAsks.get(asked, ip, () => this.namedFound(asked, askedRegion as Region).catch(() => undefined)) : null;
          /* (the old wait's ticks exactly as on origin/main, join + 250 ms each: the ask only ends a tick early when it
             finds the room; a miss leaves that same tick to run out, never a new one from the miss) */
          while (!e && Date.now() < until) {
            const tick = new Promise<'tick'>((r) => setTimeout(() => r('tick'), 250));
            const got = ask ? await Promise.race([ask, tick]) : await tick;
            if (got !== 'tick') {
              ask = null;
              /* (found: the directory's entry as it is now, which the room's own report may have replaced since) */
              e = got ? this.dir.get(asked) : undefined;
              if (e) break;
              await tick;
            }
            e = this.dir.get(asked);
          }
          /* (another join placing it meanwhile, rustBack: this one goes where that one put it) */
          if (!e && this.placing.has(asked)) {
            await this.placing.get(asked);
            e = this.dir.get(asked);
          }
          if (!e) {
            const q = asked.split('-')[2];
            const aq: Queue = isQueue(q) ? q : 'any';
            const back = await this.rustBack(asked, askedRegion as Region);
            if (back) return answer(back);
            /* (a Casual joiner game World does not know: never made again under its name; whatever the pool held there for
               this one goes, and someone it sent goes back to the line with the wait kept, N2) */
            const no = joinerNo(undefined);
            if (no) return no;
            if (conf) await this.hosts.checkAll(conf.regions).catch(() => {});
            /* (fresh: its region's place can't take it, the nearest other one, the room named for that region) */
            return answer(this.tsSeen(await this.placeFresh(asked, askedRegion as Region, aq, kindOfQueue(aq), { nobox, cfrc: url.searchParams.get('cfrc'), noboxWhy: url.searchParams.get('noboxwhy') ?? '', skip: [], spec: false, wantMap: '', who: `ip:${req.headers.get('cf-connecting-ip') ?? ''}`, conf, waker: waker() }), 'no Backup place took it'));
          }
        }
        if (!nobox) {
          const no = joinerNo(e);
          if (no) return no;
        }
        const box = nobox ? null : this.boxUrl(e);
        /* (a custom game on a server in another region than its code's letter says: the ticket names the server's) */
        return answer(this.tsSeen(await lockGate(this, { room: asked, ...(box ? { host: box, ...(e?.region ? { region: e.region } : {}) } : e && (!e.host || (nobox && e.host !== 'new')) ? { cf: true } : {}) }), tsWhy(nobox ? 'unreached-asked' : e ? 'running' : asked.startsWith('pub-') ? 'asked-unboxed' : conf ? 'no-game' : 'no-key')));
      }
      /* the boxes' health, asked again when older than 3 s (1.5 s to answer), before picking; a page that couldn't reach
         its box has them all asked again now, so the next joins skip one that went down */
      if (conf && Object.keys(conf.regions).length) {
        if (!nobox) await this.hosts.checkAll(conf.regions).catch(() => {});
        else void this.hosts.checkAll(conf.regions, 0).catch(() => {});
      }
      /* The fullest open public room in the region, or a new one. A new room is listed at once, so a burst of
         players lands together. On auto, a room in a near enough region when it's the only one with people
         (regions.ts pickRoom); a picked Server: only that region. */
      const where = whereOfParams(url.searchParams);
      const region: Region = where.region;
      const mq = url.searchParams.get('mode');
      const queue: Queue = playQueue(mq, isQueue);
      /* the end screen's New players: any room but the one they're leaving */
      const notRoom = url.searchParams.get('not') ?? '';
      /* players can't pick a public map: ?map= is ignored, except the mini-games line's mini-game */
      const askedMap = url.searchParams.get('map') ?? '';
      /* (or any shown mini-game's own map, from the Mini-games page: Skate rink and Boostball aren't in the rotation) */
      const wantMap: string = queue === 'mini' && BUILTIN_BY_ID[askedMap] && (rotationFor('mini').includes(askedMap) || MINI_SHOWN.some((m) => (m.maps ?? [m.map]).includes(askedMap))) ? askedMap : '';
      /* One pool for casual and ranked (a public game counts once it qualifies, shared/rated.ts). Signed-in players lean
         toward rooms of signed-in players near their rating, guests toward guests; only among rooms with people. */
      const me = this.api.userLite(req.headers);
      const rq: RatedQueue = isRatedQueue(queue) ? queue : 'ctf';
      const mine = me ? queueRating(this.sql, me.id, rq) : null;
      /* (once per room for this join: the pick calls it inside its sorts, and each call read every seated player's
         rating, a statement a player per comparison; now a room's ratings are one statement, the first time it's asked) */
      const alikeOf = new Map<string, number>();
      const alike = (e: RoomSummary) => {
        const kept = alikeOf.get(e.id);
        if (kept !== undefined) return kept;
        const s = this.seats.get(e.id);
        const u = s?.users.length ?? 0, g = s?.guests ?? 0;
        let v: number;
        if (!(u + g)) v = 0.5;
        else if (!mine?.rated || !u) v = (me ? u : g) / (u + g);
        else {
          const r = queueRatingsOf(this.sql, s!.users, rq);
          const avg = s!.users.reduce((t, id) => t + r.get(id)!, 0) / u;
          v = ((me ? u : g) / (u + g) + Math.max(0, 1 - Math.abs(mine.rating - avg) / 400)) / 2;
        }
        alikeOf.set(e.id, v);
        return v;
      };
      /* (a room on a box: not while its process finishes its games, nor when the box stopped answering) */
      /* (a Rust room only while its line's share there is above 0 and its process answers: rustOpen) */
      const boxOk = (e: DirEntry) => (!e.host || e.host === 'new' || (!e.drain && !nobox && (!this.boxUrl(e) || this.hosts.up(e.host) !== false))) && (!e.rust || this.rustOpen(e));
      /* (crossed-over rooms by the mode they play now, shared/maps startsIn: a mode pick only says where you start) */
      /* (spec: a page that spectates, so a game with a spectator place: shared/spectators.ts) */
      const spec = url.searchParams.get('spec') === '1';
      /* (never a Casual joiner game: its seats are the pool's, F2) */
      /* (from the directory's index, roomDir.ts: the same rooms in the same order as a scan of every room) */
      const open = this.quickRooms(queue, (e) => e.id !== notRoom && !(spec && e.specFull) && !e.custom && !isJoinerRoom(e.id) && startsIn(e.queue, e.homeMode ?? e.queue, queue) && e.v === PROTOCOL_VERSION && e.phase !== 'ended' && e.humans < e.teamSize * 2 && (!wantMap || e.mapId === wantMap) && boxOk(e));
      const pings = parsePings(url.searchParams.get('pings'));
      /* Where players are (whereStats.ts): this public game, by country (the Worker's cc), region and server kind */
      const counted = (res: Record<string, unknown>, at: string) => {
        if (typeof res.room === 'string') {
          try {
            
          } catch (err) {
            console.error('where stats', err);
          } finally {
            /* (a join is buffered before any write that can throw: its alarm is set whatever the writes did) */
          }
        }
        return res;
      };
      /* (Joiner settings: Automatic, or the regions the player ticked; regions.ts choosePublic) */
      /* (box regions taking new rooms now: a far region without a box may be sent there; home=1: My region only) */
      /* (only boxes this kind of room may use, roomPlace.ts: a mini-game needs spare room) */
      const kind = kindOfQueue(queue);
      const share = placeShare(kind);
      const boxes = this.env.ROOM_HOST_KEY && share > 0 ? this.hosts.regionViews(this.hostCfg().regions).filter((h) => h.up && !h.full && (h.limit === null || h.rooms < Math.max(1, Math.floor(h.limit * share)))).map((h) => h.region).filter(isRegion) : [];
      const homeOnly = url.searchParams.get('home') === '1';
      /* (the regions this join stays in: the ticked set, an older page's one Server, My region only; a new game in the
         lowest-ping one whose Dedicated server takes it, regionPick.ts chooseInSet; Automatic: regions.ts choosePublic) */
      const asked0 = parseRegionSet(url.searchParams.get('regions'));
      const wk: Waker = { net: wakeNetOf(ip), user: me?.id ?? null, near: where.near ?? null };
      const asleep = new Set(this.fleet.wakeView().filter((x) => !x.booting).map((x) => x.region));
      const mayPick = (r: Region) => r === where.near || !asleep.has(r) || this.fleet.wakeAdmit(r, wk);
      const pickedSet = asked0 ?? (where.picked ? [where.region] : null);
      const unpick = !!pickedSet && isRegion(where.near) && !pickedSet.some(mayPick);
      const set = asked0 && !unpick ? asked0.filter(mayPick) : null;
      const whereP: Where = unpick ? { ...where, region: where.near as Region, picked: false } : where;
      const keep = set ?? (whereP.picked || homeOnly ? [whereP.region] : null);
      const takes = keep && !spec ? keep.filter((r) => boxes.includes(r) || this.rustLikely(r, queue)) : undefined;
      const chosen = keep ? chooseInSet(open, { where: whereP, set: keep, pings: whereP.picked || homeOnly ? null : pings, alike, boxes, takes }) : choosePublic(open, { where: whereP, pings, set: null, alike, boxes, homeOnly });
      const pick = chosen.room;
      const newRegion: Region = chosen.region;
      const asleepNote = unpick ? { note: 'That server is asleep, so this game plays on another one.' } : {};
      const farFrom = farHome(whereP, newRegion, boxes, { homeOnly: homeOnly || !!set, spec, nobox, share });
      const far = farFrom ? this.farSeat(farFrom, wk) : null;
      if (pick) {
        const e = this.dir.get(pick.id)!;
        e.humans++;
        await this.placing.get(e.id);
        const box = this.boxUrl(e);
        return answer(counted(this.tsSeen({ room: e.id, ...(box ? { host: box } : e.host ? {} : { cf: true }), ...(far ? { far } : {}), ...asleepNote }, tsWhy('running')), e.region ?? newRegion));
      }
      if (!this.fits('public')) return json(200, { full: true });
      const id = `pub-${newRegion}-${queue}-${Date.now().toString(36)}${(++this.seq).toString(36)}${wantMap ? `_${wantMap.replace(/-/g, '_')}` : ''}`;
      /* (a share of new public rooms on Rust, rustRooms.ts; none when RUST_ROOMS is unset or its share here is 0; an
         "any" join's room on Rust plays Capture the flag, named for it) */
      /* (a page back from a Backup place it could not reach, cfrc=1: a Dedicated server is another server, so it may
         take the room; then the boxes and places; then a far Dedicated server, the page told: placeFresh) */
      const placed = await this.placeFresh(id, newRegion, queue, kind, { nobox, cfrc: url.searchParams.get('cfrc'), noboxWhy: url.searchParams.get('noboxwhy') ?? '', skip: cfSkip, spec, wantMap, who: me ? `u${me.id}` : `ip:${ip}`, conf, not: [url.searchParams.get('region') ?? ''], keep, waker: wk });
      /* (nothing in the regions this join stays in took it: the page says so, with Any region, never a game far away
         unasked; a Backup place elsewhere that took it is let go) */
      if (keep && typeof placed.room === 'string' && !placed.refused && !placed.full) {
        const at = isRegion(placed.region as string) ? (placed.region as Region) : regionOfRoom(placed.room);
        if (!placed.host || !keep.includes(at)) {
          const e = this.dir.get(placed.room);
          if (e && (!e.host || e.host === 'new' || !keep.includes(at))) this.dir.delete(placed.room);
          this.tsWhyOf.delete(placed.room);
          this.rustNote(`regions-out:${keep.join(',')}`, `a new ${queue} room for regions ${keep.join(',')} found no server or place there: the page was told, with Any region`);
          return json(200, { regionsOut: true });
        }
      }
      if (placed.farDed) return answer(counted({ ...placed, ...asleepNote }, placed.region as Region));
      if (placed.host) return answer(counted({ ...placed, ...(far ? { far } : {}), ...asleepNote }, newRegion));
      return answer(counted(this.tsSeen({ ...placed, ...(far ? { far } : {}), ...asleepNote }, 'no Backup place took it'), newRegion));
    }
    return json(404, { error: 'not found' });
  }
}

/* ---------- GameRoom and BotBrain ----------
   In the game Worker (gameWorker.ts, gameRoom.ts) since the three Workers; World's map checks in the helpers Worker
   (MapCheck, mapCheck.ts). Here only empty stand-ins for the classes this Worker's migrations made (retired.ts). */
export { GameRoom, BotBrain } from './retired';

/* ---------- Relay: one game hosted on a player's computer ----------
   The host app and every player connect here (the router checked who they are and put it in x-relay); RelayCore
   pipes frames between them and enforces the per-game caps. No storage: when the host goes, the game is over. */

export class Relay extends DurableObject<Env> {
  private core: RelayCore | null = null;

  override async fetch(req: Request): Promise<Response> {
    if (req.headers.get('upgrade')?.toLowerCase() !== 'websocket') return new Response('Expected a WebSocket.', { status: 426 });
    const url = new URL(req.url);
    const code = req.headers.get('x-relay-code') ?? '';
    let who: { role: 'host' | 'player'; user: HostedUser | null; seat: GroupSeat | null } | null = null;
    try {
      who = JSON.parse(decodeURIComponent(req.headers.get('x-relay') ?? ''));
    } catch {
      who = null;
    }
    if (!who || !isHostedCode(code)) return new Response('Bad relay request.', { status: 400 });
    /* an ended game stays ended for players (they hear why); only its host can start the relay again */
    if (!this.core || (this.core.ended && who.role === 'host'))
      this.core = new RelayCore(code, {
        /* the host left or gave it away: home base makes the next host this game's host */
        onPass: (u) =>
          callWorld(this.env, `https://world/__internal/hosted-pass?code=${code}`, { method: 'POST', body: JSON.stringify(u) }).then((r) => r.ok, () => false),
        /* over: gone from the registry too */
        onEnd: () => void callWorld(this.env, `https://world/__internal/hosted-drop?code=${code}`, { method: 'POST' }).catch(() => {}),
      });
    const core = this.core;
    const tag = who.role === 'host' ? '' : await ipTag(req.headers.get('cf-connecting-ip') ?? '', code);
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    server.accept();
    
    (server as unknown as { binaryType: string }).binaryType = 'arraybuffer';
    const sock = {
      send: (d: string | Uint8Array) => server.send(d),
      close: (c?: number, r?: string) => {
        try {
          server.close(c ?? 1000, r ?? 'bye');
        } catch {
          /* already closed */
        }
      },
    };
    const h = who.role === 'host'
      ? core.openHost(sock, who.user)
      : core.openPlayer(sock, { user: who.user, seat: who.seat, q: relayQuery(url), tag });
    if (h) {
      server.addEventListener('message', (e: MessageEvent) => h.onMessage(e.data as string | ArrayBuffer));
      server.addEventListener('close', () => h.onClose());
      server.addEventListener('error', () => h.onClose());
    }
    return new Response(null, { status: 101, webSocket: client });
  }
}

/* ---------- Presence: who's on the site, off World (presence.ts) ----------
   PRESENCE_SHARDS objects (presence-<k>), each answering the combined poll for the sessions and guests that hash to it,
   telling World who's on every SYNC_MS (an alarm, while polls come in) and taking World's change marks (/bump). */

export class Presence extends DurableObject<Env> {
  /* (home base's version on each sync: on another one, this restarts onto it after its next sync, deployHandoff.ts) */
  private handoff = new RoomHandoff(this.env.CF_VERSION_METADATA?.id);
  private shard = new PresenceShard({ world: (url, init) => callWorld(this.env, url, init).then((r) => (this.handoff.world(r.headers.get('x-tb-ver'), Date.now()), r)) });
  private waking = false;

  override async fetch(req: Request): Promise<Response> {
    const res = await presenceCall(this.shard, req);
    if (!this.waking) {
      this.waking = true;
      await this.ctx.storage.setAlarm(Date.now() + SYNC_MS).catch(() => (this.waking = false));
    }
    return res;
  }

  override async alarm() {
    const again = await this.shard.tick();
    this.waking = again;
    if (again) await this.ctx.storage.setAlarm(Date.now() + SYNC_MS);
    /* just synced, so nothing is lost: the next request starts the new version */
    if (this.handoff.due(Date.now())) this.ctx.abort('handoff to the new version');
  }
}

/* ---------- Chat: global chat's lines (chatCore.ts) ----------
   One object with its own SQLite. World posts, reports and deletes through it; the Worker reads the public list
   (GET /public) for its cache. */

export class Chat extends DurableObject<Env> {
  private core: ChatCore;
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.core = new ChatCore(sqlFor(ctx));
  }
  override async fetch(req: Request): Promise<Response> {
    return chatCall(this.core, req);
  }
}

/* ---------- desktop downloads ---------- */

/* /desktop/<file> from the DESKTOP bucket: the installers and the latest*.yml the app's updater reads. Builds are
   ~100 MB, past Workers static assets' 25 MB limit, hence R2. Ranges are passed through (resumed downloads). */
const DESKTOP_TYPES: Record<string, string> = {
  yml: 'text/yaml; charset=utf-8', dmg: 'application/x-apple-diskimage', zip: 'application/zip', exe: 'application/vnd.microsoft.portable-executable',
  AppImage: 'application/octet-stream', blockmap: 'application/octet-stream',
};
async function desktopFile(req: Request, env: Env, key: string): Promise<Response> {
  if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('Method not allowed', { status: 405, headers: { allow: 'GET, HEAD' } });
  if (!env.DESKTOP || !/^[\w.-]+$/.test(key)) return new Response('Not found', { status: 404 });
  const obj = await env.DESKTOP.get(key, { range: req.headers, onlyIf: req.headers });
  if (!obj) return new Response('Not found', { status: 404 });
  const headers = new Headers();
  obj.writeHttpMetadata(headers);
  headers.set('etag', obj.httpEtag);
  headers.set('accept-ranges', 'bytes');
  headers.set('content-type', DESKTOP_TYPES[key.slice(key.lastIndexOf('.') + 1)] ?? 'application/octet-stream');
  /* the yml files say which build is newest, so they're never cached; builds have the version in their name */
  headers.set('cache-control', key.endsWith('.yml') ? 'no-cache' : 'public, max-age=86400');
  if (!/\.(yml|blockmap)$/.test(key)) headers.set('content-disposition', `attachment; filename="${key}"`);
  /* a conditional request that matched (If-None-Match): no body */
  if (!('body' in obj)) return new Response(null, { status: 304, headers });
  const r = obj.range as { offset?: number; length?: number; suffix?: number } | undefined;
  const ranged = req.headers.has('range') && r;
  let start = 0, len = obj.size;
  if (ranged) {
    if (r.suffix !== undefined) {
      len = Math.min(r.suffix, obj.size);
      start = obj.size - len;
    } else {
      start = r.offset ?? 0;
      len = r.length ?? obj.size - start;
    }
    headers.set('content-range', `bytes ${start}-${start + len - 1}/${obj.size}`);
  }
  headers.set('content-length', String(len));
  return new Response(req.method === 'HEAD' ? null : obj.body, { status: ranged ? 206 : 200, headers });
}

/* ---------- router ---------- */

function sharedChat(env: Env, req: Request): Promise<PublicChat> {
  /* off (shared/globalChatLive.ts): no lines for anyone, from here, no Chat object or World call */
  return Promise.resolve(NO_CHAT);
}

/* a public list from the cache (edgeCache.ts), parsed */
function sharedList<T>(env: Env, req: Request, path: string): Promise<T> {
  const url = new URL(path, req.url);
  return cachedGet(new Request(url, { headers: req.headers }), cacheRule('GET', url, false)!, (r) => callWorld(env, r)).then((res) => res.json() as Promise<T>);
}

/* The combined poll (shared/pulse.ts): presence and the social poll from a presence object, chat and the games lists
   from the cache. World only hears of it through the presence objects' syncs and their social polls. */
async function pulseRoute(req: Request, env: Env, url: URL, ip: string): Promise<Response> {
  const q = url.searchParams;
  if (!env.PRESENCE) return sourced(await callWorld(env, req), 'world');
  const token = tokenFrom(req.headers);
  const gid = q.get('g');
  const out: PulseData = {};
  const jobs: Promise<unknown>[] = [];
  if (q.get('touch') === '1' && (token || gid)) {
    const key = token ? `s:${token}` : `g:${gid}`;
    const stub = env.PRESENCE.get(env.PRESENCE.idFromName(`presence-${shardOf(key)}`), { locationHint: 'wnam' });
    const body: PulseIn = {
      token, cookie: token ? req.headers.get('cookie') : null, gid: token ? null : gid, ip, game: q.get('game') === '1',
      page: q.get('p'), auto: q.get('auto') === '1', v: q.get('v'), fresh: q.get('fresh') === '1',
    };
    jobs.push(
      stub.fetch('https://presence/pulse', { method: 'POST', body: JSON.stringify(body) })
        .then((r) => (r.ok ? (r.json() as Promise<PulseOut>) : null))
        .then((r) => {
          if (!r) return;
          if (r.online) out.online = r.online;
          if (r.social) out.social = r.social;
          if (r.v) out.v = r.v;
          if (r.signedOut) out.signedOut = true;
        })
        .catch(() => {}),
    );
  }
  const chat = q.get('chat');
  if (chat !== null)
    jobs.push(sharedChat(env, req).then((c) => (out.chat = c.rev === chat ? { rev: c.rev, same: true } : c)).catch(() => {}));
  const lists = (q.get('lists') ?? '').split(',');
  if (lists.includes('rooms')) jobs.push(sharedList<{ rooms: unknown[] }>(env, req, '/api/rooms').then((r) => (out.rooms = r.rooms)).catch(() => {}));
  if (lists.includes('groups')) jobs.push(sharedList<{ groups: PulseData['groups']; total?: PulseData['groupsTotal'] }>(env, req, '/api/groups').then((r) => ((out.groups = r.groups), r.total && (out.groupsTotal = r.total))).catch(() => {}));
  /* the waiting line for watchers (counts only); people in line poll /api/wait for their place */
  if (lists.includes('wait')) jobs.push(sharedList<NonNullable<PulseData['wait']>>(env, req, '/api/wait/public').then((r) => (out.wait = r)).catch(() => {}));
  await Promise.all(jobs);
  return new Response(JSON.stringify(out), { headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-tb-src': 'pulse' } });
}

/* Who's signed in, from the tb_who note (who.ts): one gate per isolate, its key from World's internal path. */
/* the forum Worker's one object (forumWorker.ts) */
const forumStub = (ns: DurableObjectNamespace) => ns.get(ns.idFromName('forum'), { locationHint: 'wnam' });

let gate: WhoGate | null = null;
function whoGate(env: Env): WhoGate {
  gate ??= new WhoGate(() =>
    callWorld(env, 'https://world/__internal/who-key')
      .then((r) => (r.ok ? (r.json() as Promise<{ key?: string }>) : null))
      .then((r) => (typeof r?.key === 'string' ? r.key : null)),
  );
  return gate;
}

function sourced(res: Response, src: string, ms?: number): Response {
  if (res.status === 101 || res.webSocket) return res;
  const out = new Response(res.body, res);
  out.headers.set('x-tb-src', src);
  if (ms !== undefined) out.headers.append('server-timing', `${src};dur=${ms}`);
  return out;
}

/* ---------- the status checker ---------- */

let statusKicked = false;
const statusStub = (ns: DurableObjectNamespace) => ns.get(ns.idFromName('status'), { locationHint: 'enam' });
function statusHooks(ns: DurableObjectNamespace) {
  const call = (path: string, init?: RequestInit) => statusStub(ns).fetch(`https://status${path}`, init).then((r) => r.json());
  return {
    read: () => call('/read') as Promise<StatusData>,
    deploy: (ok: boolean, why: string, build: string) => call('/deploy', { method: 'POST', body: JSON.stringify({ ok, why, build }) }),
    test: () => call('/test', { method: 'POST' }),
  };
}
/* GET /api/status: the object's answer, kept 15 s by this isolate and the data center (edgeCache.ts) */
const STATUS_RULE = { ttl: 15_000, anyone: true };
async function statusRoute(req: Request, env: Env): Promise<Response> {
  if (!STATUS_LIVE || !env.STATUS) return Response.json({ error: 'Not found.' }, { status: 404 });
  const res = await cachedGet(new Request(new URL('/api/status', req.url)), STATUS_RULE, () => statusStub(env.STATUS!).fetch('https://status/read')).catch(() => null);
  if (!res?.ok) return statusResponse({ error: 'The status checker didn’t answer.' }, 503);
  return statusResponse(await res.json());
}
/* GET /api/health: home base (World) answers its cheap /healthz (no database write), with this deploy's build; with
   ?region=<r>, that region's Cloud room object answers too (the page's ping). 503 when not. */
async function healthRoute(env: Env, url: URL): Promise<Response> {
  const build = env.GIT ?? env.BUILD ?? null;
  const r = url.searchParams.get('region');
  if (r !== null) {
    if (!isRegion(r)) return healthResponse(false, build, { error: 'unknown region' });
    const ok = await env.ROOMS.get(env.ROOMS.idFromName(`ping-${r}`), { locationHint: r }).fetch('https://room/__internal/ping', { signal: AbortSignal.timeout(8000) }).then((x) => (void x.body?.cancel(), x.ok || x.status === 204), () => false);
    return healthResponse(ok, build, { region: r });
  }
  const ok = await callWorld(env, 'https://world/healthz', { signal: AbortSignal.timeout(8000) }).then((x) => (void x.body?.cancel(), x.ok), () => false);
  return healthResponse(ok, build);
}

const siteHandler = {
  async fetch(req: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
    const adminHost = undefined;
    
    /* a WebAssembly module (wrangler.jsonc runs the Worker first for /assets/*.wasm only): its brotli 11 copy, marked
       pre-encoded so withSecurityHeaders sends its bytes as they are (assetMiss.ts serveWasm) */
    if (isWasmAddress(new URL(req.url).pathname)) {
      const w = await serveWasm(req, env.ASSETS);
      if (w) return w;
    }
    if (env.STAGING === '1') {
      const lt = req.headers.get('x-lt-ip');
      if (lt && /^[0-9a-f.:]{3,45}$/i.test(lt) && new URL(req.url).hostname.startsWith('example-staging.')) {
        const h = new Headers(req.headers);
        h.set('cf-connecting-ip', lt);
        req = new Request(req, { headers: h });
      }
    }
    const url = new URL(req.url);
    const { pathname } = url;
    const cf = (req as unknown as { cf?: Geo }).cf;
    /* the player's Server setting (Settings, Network): ?region= on joins, a header on API calls; else the nearest */
    const where = whereFrom(cf, url.searchParams.get('region') ?? req.headers.get('x-tb-region'));
    const region: Region = where.region;

    const ip = req.headers.get('cf-connecting-ip') ?? '';
    /* the status checker: woken once per isolate, so it starts after a deploy and restarts if its alarm was lost */
    if (!statusKicked && env.STATUS && STATUS_LIVE && ctx) {
      statusKicked = true;
      const origin = url.origin.replace(/^http:\/\/(?!localhost|127\.0\.0\.1)/, 'https://');
      if (statusOriginOk(origin)) ctx.waitUntil(statusStub(env.STATUS).fetch(`https://status/kick?origin=${encodeURIComponent(origin)}`).then((r) => void r.body?.cancel(), () => {}));
    }
    /* the status page on its own host once it answers (shared/statusLive.ts STATUS_SITE_LIVE; production only): the old
       address moves there (statusMove.ts: a 302, no-store); else it goes on to the in-site page as before */
    if (pathname === '/status' || pathname === '/status/') {
      const moved = statusMove(url, req.method);
      if (moved) return moved;
    }
    const seoDeps = () => ({ assets: (r: Request) => serveAsset(r, env.ASSETS), world: (q: string) => callWorld(env, `https://world/__internal/seo?${q}`), offline: env.MAINTENANCE === '1' });
    if ((pathname === '/sitemap.xml' || isSeoPage(pathname)) && (req.method === 'GET' || req.method === 'HEAD')) {
      const deps = seoDeps();
      return pathname === '/sitemap.xml' ? serveSitemap(deps) : servePage(req, deps);
    }
    /* a room box's poll (roomHost.ts, every 2 s): the maintenance switch, answered here (never World) and in maintenance
       too, so box rooms end when Cloudflare's do */
    /* (the key routes below and hostCall: the right room host or deploy key always goes on; any other call is counted
       against its network before anything awaits, and past its wrong keys answered 429 here, keyTries.ts) */
    if (keyTriesPath(pathname)) {
      const tooMany = keyGate(req, env, ip, Date.now(), pathname);
      if (tooMany) return tooMany;
    }
    if (pathname === '/api/__host/state') return hostState(req, env);
    /* (a box's certificate: its DNS-01 answer, acmeDns.ts) */
    if (pathname === '/api/__host/acme') return acmeChallenge(req, env);
    /* the three Workers' cutover checks and the League's move (splitAdmin.ts; deploy key), in maintenance too */
    /* emergency off switch: no games, no API (except Stripe's webhook, so payments still record), a short page */
    if (env.MAINTENANCE === '1') {
      if (pathname === '/ws' || pathname.startsWith('/relay/') || pathname.startsWith('/rc/')) return refuse(MAINTENANCE_MSG);
      if (pathname.startsWith('/api/')) return Response.json({ error: MAINTENANCE_MSG }, { status: 503 });
      return new Response(MAINTENANCE_PAGE, { status: 503, headers: { 'content-type': 'text/html; charset=utf-8', 'retry-after': '600' } });
    }
    const sockBad = socketOriginRefusal(req, originsFrom(env.PAGE_ORIGINS));
    if (sockBad) return new Response(sockBad, { status: 403 });
    /* co-editing: one object per invite code (cowork.ts) */
    if (pathname === '/ws/edit') {
      const doc = url.searchParams.get('doc');
      const code = doc ?? url.searchParams.get('code');
      if (doc ? !isEditDoc(doc) : !isEditCode(code)) return refuse('That invite link is broken.');
      if (!(await env.JOIN_LIMIT.limit({ key: networkOf(ip) })).success) return refuse('Too many joins from your network. Wait a minute.');
      const name = `edit-${code}`;
      const stub = env.ROOMS.get(env.ROOMS.idFromName(name), { locationHint: region });
      const headers = new Headers(req.headers);
      headers.set('x-room', name);
      setWhere(headers, where);
      return stub.fetch(new Request(req, { headers }));
    }
    if (pathname === '/ws') {
      if (!(await env.JOIN_LIMIT.limit({ key: networkOf(ip) })).success || limited(`ws:${networkOf(ip)}`, limit('worker.ws.count'), limit('worker.ws.ms'))) return refuse('Too many joins from your network. Wait a minute.');
      /* the Rust test room's marker: there, or the page is told why (rustJoin) */
      if (url.searchParams.has('rust')) return rustJoin(env, req, url, ip, rustMarkOf(url.search));
      const code = url.searchParams.get('code');
      const wanted = url.searchParams.get('room');
      let asked: string | null = null, at: Region = region;
      if (code && /^[a-z0-9]{3,12}$/.test(code)) {
        asked = code;
        at = regionOfCode(code);
      /* (a line's name may end in a digit: Ranked Eggball's rooms are pub-<region>-egg6-...) */
      } else if (wanted && /^pub-[a-z]+(-[a-z][a-z0-9]*)?-[a-z0-9_]+$/.test(wanted)) {
        asked = wanted;
        at = regionOfRoom(wanted);
      }
      /* home base admits every join (exact per-network limit) and picks a public room when none was asked for;
         if it can't answer (say, mid-deploy), joins still work: the asked room, or the region's default room */
      const mode = url.searchParams.get('mode');
      const q = new URLSearchParams({ ip, mode: playQueue(mode, isQueue) });
      whereParams(q, where);
      const wantMap = url.searchParams.get('map');
      if (wantMap && BUILTIN_BY_ID[wantMap]) q.set('map', wantMap);
      if (asked) q.set('room', asked);
      /* the page's browser id (guestId.ts), so World's join check knows a guest across a retry or a reload (api.ts hangoutGate) */
      const gidQ = url.searchParams.get('gid');
      if (gidQ && /^[A-Za-z0-9_-]{8,40}$/.test(gidQ)) q.set('gid', gidQ);
      /* New players (the end screen): Quick Play, but not this room */
      const notRoom = url.searchParams.get('not');
      if (!asked && notRoom && /^pub-[a-z0-9_-]{3,80}$/.test(notRoom)) q.set('not', notRoom);
      /* the page's measured pings to each region's rooms (regions.ts parsePings), for Find a game's pick */
      const pings = url.searchParams.get('pings');
      /* (and a custom game's, cup match's or scrim's join by code: where a Dedicated server is near enough, roomPlace.ts) */
      if ((!asked || !asked.startsWith('pub-')) && pings && pings.length <= 80) q.set('pings', pings);
      /* the regions ticked in Joiner settings (regions.ts parseRegionSet) */
      const regions = url.searchParams.get('regions');
      if (!asked && regions && regions.length <= 40) q.set('regions', regions);
      /* Joiner settings' My region only */
      if (!asked && url.searchParams.get('home') === '1') q.set('home', '1');
      /* Spectate (no room named): a game with a spectator place (shared/spectators.ts) */
      if (!asked && url.searchParams.get('spectate') === '1') q.set('spec', '1');
      /* (a room by name, only to watch: no seat, so World's joiner check passes it, server/waiting.ts jAdmit) */
      if (asked && url.searchParams.get('spectate') === '1') q.set('aspec', '1');
      /* (a real socket join: only these may take a Casual joiner game's seat by name, a plain GET never, N1) */
      if (req.headers.get('upgrade')?.toLowerCase() === 'websocket') q.set('sock', '1');
      /* the page couldn't reach the room box it was sent to (GameClient.gotoHost): this join plays on Cloudflare */
      const nobox = url.searchParams.get('cf') === '1';
      if (nobox) q.set('nobox', '1');
      /* (and which it couldn't reach: a Backup place, cfrc=1, or a Dedicated server, cfrc=0; rustBackup.ts backupMay) */
      const cfrc = url.searchParams.get('cfrc');
      if (nobox && (cfrc === '0' || cfrc === '1')) q.set('cfrc', cfrc);
      /* (the places it could not reach, and whether this is its second try, after a place: rustBackup.ts backupSkips) */
      const cfat = url.searchParams.get('cfat');
      if (nobox && cfat && /^[a-z-]{2,12}(,[a-z-]{2,12}){0,6}$/.test(cfat)) q.set('cfat', cfat);
      if (nobox && url.searchParams.get('cf2') === '1') q.set('cf2', '1');
      const cfwhy = url.searchParams.get('cfwhy');
      if (nobox && cfwhy && /^[\w .()-]{1,60}$/.test(cfwhy)) q.set('noboxwhy', cfwhy);
      const cookie = req.headers.get('cookie');
      type Match = { room?: string; full?: boolean; regionsOut?: boolean; refused?: string; need?: string; cf?: boolean; host?: string; direct?: string; retryOk?: boolean; fallback?: string; region?: string; boot?: boolean; note?: string; farDed?: boolean; again?: boolean; far?: { home?: unknown; starting?: unknown; eta?: unknown }; proc?: unknown };
      const askWorld = () => callWorld(env, `https://world/__internal/match?${q}`, { headers: cookie ? { cookie } : {} })
        .then((r) => (r.ok ? (r.json() as Promise<Match>) : null))
        .catch(() => null);
      let m = await askWorld();
      if (!m) {
        await new Promise((r) => setTimeout(r, 300));
        m = await askWorld();
        if (!m) {
          /* (World down, TS-OFF stage 8: a game by code needs World's setup, so the page is told to try again; Quick
             Play and a room by name go straight to the region's Backup place, the room of that name or the line's
             own, with a ticket, the place started if asleep; rustBackup.ts worldDownPlace) */
          if (asked && !asked.startsWith('pub-')) return refuse(WORLD_DOWN_MSG);
          const wd = env.ROOM_HOST_KEY && env.ROOM_CONTAINER ? worldDownPlace(env.RUST_BACKUP, asked ? regionOfRoom(asked) : region, asked ?? null, playQueue(mode, isQueue)) : null;
          console.log(`ts room: world-down ${region}: world match: no answer twice, the join ${wd ? `goes to ${wd.room} on its Backup place` : 'is told to try again'}`);
          if (wd) return gotoRoomHost(env, req, url, backupWs(wd.path, url), wd.room, wd.region, !asked, undefined, true, undefined, backupProcOfPath(wd.path));
          /* (no place to send it to: the page is told, never a room on Cloudflare, TS-OFF stage 8) */
          return refuse(WORLD_DOWN_MSG);
        }
      }
      /* (a Casual joiner game's seat World did not hold: the page goes back to the line, need 'joiner', game/client.ts) */
      if (m?.refused) return refuse(m.refused, m.need === 'joiner' ? { need: 'joiner' } : undefined);
      /* (a Rust test room by name, World not answering: never a Cloud room of that name) */
      if (asked && isRustRoom(asked)) return refuse(RUST_MSG.marker);
      if (m?.regionsOut) return refuse(REGIONS_OUT_MSG, { need: 'regions' });
      if (m?.full) return refuse('Servers are busy right now. Try again in a minute.');
      const queue = playQueue(mode, isQueue);
      /* the pick must be a public room of the asked mode (an older home base may not know modes yet); it may be in a
         near region other than yours (regions.ts pickRoom), so it runs where its name says */
      const fits = (r: string) => /^pub-[a-z]+(-[a-z][a-z0-9]*)?-[a-z0-9_]+$/.test(r) && (queue === 'any' || r.startsWith(`pub-${regionOfRoom(r)}-${queue}-`));
      /* (a room asked for by name that World placed under another name: gone and opened at another region's place,
         renamed for it, or a page back from it given a room it can reach; World's call, TS-OFF stage 8) */
      const renamed = !!asked && asked.startsWith('pub-') && !!m?.host && !!m.room && m.room !== asked && /^pub-[a-z]+(-[a-z][a-z0-9]*)?-[a-z0-9_]+$/.test(m.room);
      const name = renamed ? m!.room! : asked ?? (m?.room && fits(m.room) && m.room !== notRoom ? m.room : `pub-${region}-${queue}-${notRoom === `pub-${region}-${queue}-main` ? 'main2' : 'main'}`);
      if (!asked || renamed) at = regionOfRoom(name);
      const onCf = m?.cf === true && name === m.room;
      const boxed = !!env.ROOM_HOST_KEY && !!roomHosts(env.ROOM_HOSTS).regions[at];
      if (m?.fallback || (boxed && nobox)) console.log(`room host fallback ${at}: ${m?.fallback ?? 'the page could not reach its box'}`);
      const box = m?.host && name === m.room && /^wss?:\/\/[a-z0-9.-]+(:\d+)?\/p\/\d{2,5}$/.test(m.host) ? m.host : undefined;
      /* (World put it on a Backup place, after a page that couldn't reach a Dedicated server too: World's call) */
      const place = m?.host && name === m.room && name.startsWith('pub-') && env.ROOM_HOST_KEY && !onCf && backupPathOf(m.host) ? backupWs(m.host, url) : undefined;
      /* (a page back from a Backup place it could not reach, cfrc=1, may go to a Dedicated server World picked; a page
         back from the game it named, the same game's server once more, again: namedBack.ts) */
      const roomHost = place ?? (name.startsWith('pub-') && env.ROOM_HOST_KEY && !onCf && (!nobox || url.searchParams.get('cfrc') === '1' || m?.farDed === true || m?.again === true) ? box : undefined);
      /* (farther server first: the page says where it plays and that a nearer server is starting, game/client.ts far) */
      const far = m?.far && isRegion(m.far.home as string) ? { home: m.far.home as Region, starting: m.far.starting === true, eta: typeof m.far.eta === 'number' ? Math.max(1, Math.min(30, Math.round(m.far.eta))) : 6 } : undefined;
      if (roomHost) return gotoRoomHost(env, req, url, roomHost, name, at, !asked, far, !!place && m?.boot === true, m?.note, m?.proc, roomHost === box ? m?.direct : undefined, roomHost === box && m?.retryOk === true);
      /* a custom game, cup match or scrim World put on a Dedicated server (roomPlace.ts), maybe in a near region */
      /* (a page back from it too: World answers the same server again only while its room is open, TS-OFF stage 8) */
      if (asked && !asked.startsWith('pub-') && box && env.ROOM_HOST_KEY) return gotoRoomHost(env, req, url, box, name, isRegion(m?.region) ? m!.region : at, false, undefined, false, m?.note, m?.proc, m?.direct, m?.retryOk === true);
      /* (or on its region's Backup place, any kind by code: the page waits while a sleeping one starts, rustBackup.ts; a
         page back from a place, too, when World sent it to another: BACKUP_ELSEWHERE, World's call, as for a public room) */
      const codePlace = asked && !asked.startsWith('pub-') && m?.host && name === m.room && env.ROOM_HOST_KEY && !onCf && backupPathOf(m.host) ? backupWs(m.host, url) : undefined;
      if (codePlace) return gotoRoomHost(env, req, url, codePlace, name, isRegion(m?.region) ? m!.region : at, false, undefined, m?.boot === true, m?.note, m?.proc);
      /* (no server or place for it: the TypeScript Backup room that played it on Cloudflare is gone, TS-OFF stage 8;
         World counted why, tsRoomTally.ts) */
      console.log(`ts room: none ${at}: ${name} had no Rust room, refused`);
      return refuse(NO_SERVER_MSG);
    }
    /* a game hosted on a player's computer (relay.ts, hosted.ts): home base says who may host or join it, and the
       relay object runs near the host */
    const relayAt = /^\/relay\/([a-z0-9]{1,12})$/.exec(pathname);
    if (relayAt) {
      if (req.headers.get('upgrade')?.toLowerCase() !== 'websocket') return new Response('Expected a WebSocket.', { status: 426 });
      const code = relayAt[1];
      /* no RELAY binding (wrangler.jsonc) yet: hosting over the internet is off */
      if (!env.RELAY || !isHostedCode(code)) return refuse('That game has ended or the link is wrong.');
      if (!(await env.JOIN_LIMIT.limit({ key: networkOf(ip) })).success || limited(`relay:${networkOf(ip)}`, limit('worker.relay.count'), limit('worker.relay.ms'))) return refuse('Too many joins from your network. Wait a minute.');
      const role = url.searchParams.get('role') === 'host' ? 'host' : 'player';
      const q = new URLSearchParams({ code, role, gid: url.searchParams.get('gid') ?? '', group: url.searchParams.get('group') ?? '' });
      const cookie = req.headers.get('cookie');
      const a = (await callWorld(env, `https://world/__internal/hosted-auth?${q}`, { headers: cookie ? { cookie } : {} })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null)) as { error?: string; region?: string; user?: HostedUser | null; seat?: GroupSeat | null } | null;
      if (!a) return refuse('Could not reach the server. Try again.');
      if (a.error) return refuse(a.error);
      const stub = env.RELAY.get(env.RELAY.idFromName(code), { locationHint: isRegion(a.region) ? a.region : region });
      const headers = new Headers(req.headers);
      headers.set('x-relay-code', code);
      headers.set('x-relay', encodeURIComponent(JSON.stringify({ role, user: a.user ?? null, seat: a.seat ?? null })));
      return stub.fetch(new Request(req, { headers }));
    }
    if (pathname.startsWith('/desktop/')) return desktopFile(req, env, pathname.slice(9));
    if (pathname.startsWith('/api/__host/')) return hostCall(req, env, pathname.slice(12), url.search);
    if (pathname.startsWith('/rc/')) {
      if (limited(`rc:${networkOf(ip)}`, limit('worker.rc.count'), limit('worker.rc.ms'))) return refuse('Too many joins from your network. Wait a minute.');
      return (await containerRoute(req, env, url, refuse)) ?? new Response('Not found.', { status: 404 });
    }
    if (pathname.startsWith('/api/') || pathname === '/healthz') {
      /* the group page polls every 2 s, a call's page every second while it sets up; home base's exact limits still cover them */
      const groupPoll = req.method === 'GET' && (pathname.startsWith('/api/groups/') || pathname === '/api/wait' || pathname === '/api/call');
      const opsCall = false;
      if (!groupPoll && !(await env.API_LIMIT.limit({ key: networkOf(ip) })).success) return Response.json({ error: 'Too many requests. Slow down a little.' }, { status: 429 });
      /* the status page's data (statusWatch.ts) and outside monitors' health check, answered here so
         they say the truth while World is in trouble; neither sets a cookie */
      if (pathname === '/api/status' && req.method === 'GET') return statusRoute(req, env);
      if (pathname === '/api/health' && req.method === 'GET') return healthRoute(env, url);
      /* the forums: their own Worker and storage (forum.ts); off with shared/forumsLive.ts */
      if (pathname === '/api/forum' || pathname.startsWith('/api/forum/')) {
        if (!FORUMS_LIVE || !env.FORUM) return Response.json({ error: 'Not found.' }, { status: 404 });
        return forumForward(req, (r) => forumStub(env.FORUM!).fetch(r), originsFrom(env.PAGE_ORIGINS));
      }
      /* the region nearest you (the in-game "play nearer" hint), straight from here: no home base call */
      if (pathname === '/api/near') return Response.json({ near: whereFrom(cf, null).region, colo: cf?.colo ?? null }, { headers: { 'cache-control': 'private, max-age=300' } });
      /* a ping to a region's rooms (lib/regionPing.ts): a tiny object placed in that region answers at once, so the
         page's round trip is its ping to games there (Find a game picks the region by it, regions.ts pickByPing) */
      if (pathname === '/api/ping') {
        const r = url.searchParams.get('region');
        if (!isRegion(r)) return new Response(null, { status: 400 });
        return env.ROOMS.get(env.ROOMS.idFromName(`ping-${r}`), { locationHint: r }).fetch('https://room/__internal/ping').then(() => new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } }), () => new Response(null, { status: 503 }));
      }
      /* the combined poll: presence objects and caches, not World */
      if (pathname === '/api/pulse' && req.method === 'GET') return pulseRoute(req, env, url, ip);
      const headers = new Headers(req.headers);
      setWhere(headers, where);
      /* global chat for everyone (?v=2): the cache, compared against the page's rev */
      if (pathname === '/api/chat' && req.method === 'GET' && url.searchParams.get('v') === '2') {
        const c = await sharedChat(env, req);
        const same = url.searchParams.get('rev') === c.rev;
        return new Response(JSON.stringify(same ? { rev: c.rev, same: true } : c), { headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-tb-src': 'chat' } });
      }
      /* map photos: bytes that never change under their id, from the data center's cache (edgeCache.ts cachedFile) */
      if (isCachedFile(req.method, pathname)) return cachedFile(new Request(req, { headers }), (r) => callWorld(env, r));
      /* public, read-mostly answers (edgeCache.ts): the same for everyone, or for everyone signed out */
      const token = tokenFrom(req.headers);
      const rule = cacheRule(req.method, url, !!token);
      if (rule) {
        const fresh = false;
        if (fresh) url.searchParams.delete('fresh');
        const res = cachedGet(fresh ? new Request(url.href, { headers }) : new Request(req, { headers }), rule, (r) => callWorld(env, r), Date.now(), fresh);
        /* (the site notice rides on the update poll every page makes, read here so a change shows at once) */
        return res;
      }
      /* World mints a fresh tb_who note on this call when the page's is missing or old (who.ts); never the page's say */
      headers.delete('x-tb-who-need');
      if (token && whoStale(await whoGate(env).of(req, token))) headers.set('x-tb-who-need', '1');
      const t0 = Date.now();
      const res = sourced(await callWorld(env, new Request(req, { headers })), 'world', Date.now() - t0);
      /* a new chat line shows at once on this isolate's next poll (others within the cache's 2 s) */
      if (pathname.startsWith('/api/chat') && req.method !== 'GET' && res.ok) bust('/api/chat');
      
      
      /* a photo staff removed: gone from this data center at once, from the others within FILE_TTL */
      const photo = /^\/api\/admin\/map-images\/([A-Za-z0-9_-]+)$/.exec(pathname);
      if (photo && req.method === 'POST' && res.ok) await bustFile(new URL(`/api/map-images/${photo[1]}`, url.origin));
      
      return res;
    }
    /* an address the app has no page for: its page as a 404 saying "Page not found", noindex; a page naming one thing
       by its id (a team, a list): a neutral title and noindex (seo.ts isFallbackPage; no lookup) */
    if (isFallbackPage(pathname) && (req.method === 'GET' || req.method === 'HEAD')) return servePage(req, seoDeps());
    /* a file, or the page for an app address; a missing file is a 404 nobody keeps (assetMiss.ts) */
    return serveAsset(req, env.ASSETS);
  },
};

/* every answer goes out with the site's security headers */
export default {
  async fetch(req: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
    return withSecurityHeaders(req, await siteHandler.fetch(req, env, ctx));
  },
  async scheduled(_c: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(callWorld(env, 'https://world/__backup/tick', { method: 'POST' }).then((r) => void r.body?.cancel(), () => {}));
  },
};
