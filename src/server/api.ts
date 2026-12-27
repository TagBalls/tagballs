import { HANGOUTS_ASKS_MIN, HANGOUTS_NET_ASKS_MIN, PLACE_GUEST_JOINS_MIN, PLACE_JOINS_MIN, PLACE_NET_JOINS_MIN } from './pace';
/* The HTTP API: accounts, profiles, leaderboards, maps, imports and the games list. Everything that needs the
 database lives here; running games lives in host.ts. */
import { limit } from './limits';
import { MAP_BYTES_LIMIT } from '../shared/mapLimits';
import { isAvatar } from '../shared/avatars';
import { FFA_PALETTE, ffaFree, ffaIndex } from '../shared/ffaColors';
import { withObjects } from '../shared/objects';
import { decodeParam } from './decodeParam';
import { keyOk } from './updates';
import { healthResponse, statusResponse } from './status';
import type { StatusData } from '../shared/status';
import { STATUS_LIVE } from '../shared/statusLive';
import { cleanMapGame } from '../shared/mapGame';
import { isEditCode, isEditDoc } from './cowork';
import { withContraptions } from '../shared/simData/contraptions';
import { withArt, cleanDecor } from '../shared/mapArt';
import { withTraps } from '../shared/traps';
import { hintsProblem } from '../shared/mapHints';
import { BUMPER_KICKS, CONVEYOR_SPEEDS, cleanHoles, cleanPresets, cleanSigns, cleanTileTeam, cleanSling, cleanClassic, cleanBouncy, cleanTether, cleanWallMat, cleanWeights, cleanRoutes, validateMap, type MapDef } from '../shared/map';
import { cleanTags } from '../shared/mapTags';
import { cleanCollisions, cleanTagging, hasMapBalls, isMiniGameMap } from '../shared/ballRules';
import { cleanPuMystery } from '../shared/puMystery';
import { cleanMapPowerups, cleanPuReroll } from '../shared/mapPowerups';
import { cleanMinimap } from '../shared/minimap';
import { cleanChatBubbles } from '../shared/chatBubbles';
import { cleanPieceOpts } from '../shared/simData/pieces';
import { cleanLayers } from '../shared/mapLayers';
import { cleanDrawn, cleanShapes, cleanStyle, cleanWallStyle } from '../shared/wallShapes';
import { blockedText as signBlocked } from './wordfilter';
import { GUEST_CHAT_KEY, isGuestChat, type GuestChat } from '../shared/chatRules';
import type { AutoMuteNote } from './chatGuard';
import { cleanName, displayProblem, GUESTY_RE, STAFFY_MSG, staffyName } from '../shared/names';
import { BUILTIN_BY_ID, LISTED_MAPS, QUEUES, builtinAdded, isRemovedBuiltin, poolOk, removedBuiltinIds, rotationFor, type PoolDef, type Queue } from '../shared/maps';
import { SANDBOX_GRAVITY_MAP, SANDBOX_MAP } from '../shared/maps/sandbox';
import { CONTRAPTIONS_GRAVITY_MAP, CONTRAPTIONS_MAP } from '../shared/maps/contraptions';
import { SANDPIT_GRAVITY_MAP, SANDPIT_MAP } from '../shared/maps/sandpit';
import { LAB_BY_ID } from '../shared/maps/lab';
import { parseMap } from '../shared/map';
import { mapBodyProblem } from '../shared/mapGate';
import { PROTOCOL_VERSION, levelForXp, xpForLevel } from '../shared/protocol';
import { HANGOUT_MAP_ID } from '../shared/maps/hangout';
import { PLACE_MAPS, isWorldMap } from '../shared/worldMaps';
import { PLACE_BUSY_MSG, WorldFresh, gidOf, hangoutAdmit, hangoutJoin, hangoutsView, placeCopies, placeCounts, placeFriends, placeIndex, worldDoor, worldStart, type PlaceHooks, type WorldHooks } from './world';
import { HANGOUTS_LIVE } from '../shared/hangoutsLive';
import { HANGOUTS_KEEP_MS, PLACE_BY_ID, PLACE_BY_MAP, copyName, type PlaceCount } from '../shared/hangoutPlaces';
import { PlaceSeats, type SeatCopy } from './placeSeats';
import { PRIVATE_EVICT_FLOOR_MS, PrivWorlds, privAccess, reportGone, strangersIn, worldMembers, type PrivCtx } from './hangPrivate';
import { ShownFriends } from './hangoutFriends';
import { FriendsKept } from './friendsShown';

import { FLAIR_BY_ID } from '../shared/flairs';

import { bannedFrom, checkPassword, clearCookie, hashPassword, limited, limitedAll, NAME_RE, newSession, randomToken, sessionCookie, tokenFrom, userFrom } from './auth';
import { desktopDeleteOk, desktopRoute } from './desktopAuth';
import { originRefusal } from './originCheck';
import type { OpsAlert } from '../shared/ops';
import { hashOldSessions, isLeaderStat, type Db, type Sql, type UserRow } from './db';
import { grantFlair, restedFrom } from './records';
import { verifyGoogleToken } from './google';
import { signInTypeRefusal } from './originCheck';
import { pruneSessions } from './db';
import { cleanCosmetics } from '../shared/unlocks';
import type { RoomSummary, UserLite } from './hostTypes';
import type { HostRegionView } from '../shared/hostsView';
import type { RegionWake, Waker } from '../shared/regionWake';

import { emptyRating, isMapSort, publicRating, rank, ratingOf } from './mapRank';
import { rankedFor, ratingsFor } from './mapScores';
import { STATS_COLS, listStatsOf, placesOf, type StatsRow } from './mapPlaces';
import { draftsRoute } from './drafts';
import { streakOf } from './streaks';
import { lastResults } from './statsQuick';
import { resultsCode } from '../shared/winTarget';
import { mapsByPage, titleTakenBy } from './paged';
import { dupeTitleMsg } from '../shared/mapTitles';
import { parsePage } from '../shared/paging';
import { errLine } from '../i18n/server';
import { PAGING_LIVE } from '../shared/pagingLive';
import { listsRoute } from './lists';
import { stampsRoute } from './stamps';
import { templatesRoute } from './mapTemplates';
import { CLASSICGAME_NAME_MSG, classicgameNameOwner, classicgameOf, classicgameRoute } from './classicgame';

import { TP_LEGACY_LIVE } from '../shared/tpLegacyLive';
import { mapOverridesRoute } from './mapOverrides';
import { DELETED_MSG, isDeletedBuiltin, noDeletedRooms } from './builtinRemoved';

import { historyRoute, rankedRecent, ratingSeries, statTables } from './history';
import { PAIR_LIMIT, pairRoute } from './pairStats';
import { profileDaysOf, profileDaysPub, daysFor, daysShown, maskWindows, totalsBefore, recentBefore, hiddenRows } from './profileDays';
import { asOfDay, showsDays } from '../shared/profileDays';
import { PLAY_TIME_ON } from '../shared/playTime';
import { playStyleOf } from './playStyle';
import { recentRoute } from './recentPlays';
import { leavesRoute } from './leaveLoss';
import { PROGRESS_LIVE } from '../shared/progressLive';
import { boardYou, matchStatsRoute } from './matchStats';
import { runsRoute } from './runs';
import { soloRoute } from './soloRuns';
import { clearMarkRoute, clearRule, firstOn, noteClearRoom, pageClear, ruleOn, setClearCleaner, stampLabel } from './clearFirst';
import type { SoloVerdict, SoloVerifyOpts } from './soloVerify';
import type { SoloSubmit } from '../shared/soloLog';
import { courseRoute, courseSchema } from './courseClears';
import { adventureReportName, adventuresRoute } from './adventures';
import { adventureRunsRoute, isRunPath } from './adventureRuns';
import { adventuresReady } from './adventureSchema';
import { courseLevel } from '../shared/maps/courses';
import { cleanTimedRuns, mapHash } from '../shared/runs';
import { chosen, ensureDaily, generatedMap, isGeneratedId, isSavedKind, todaysIds } from './dailyGen';
import { prestige, prestigeOf } from './prestige';
import { thumbsOf } from './thumbs';

import { leaderAwardsRoute } from './leaderAwards';
import { periodStart, type AwardPeriod } from '../shared/leaderAwards';
import { boardMinOf } from '../shared/boardMin';
import { mapReportsRoute } from './mapReports';
import { mapDeleted, mapVersionsRoute, recordFirstPublish, recordMapSave } from './mapVersions';
import { MapRoomFull, publishDone, publishFull, roomBody, roomStatus, withMapRoom } from './mapRoom';
import { withQuality } from './mapQuality';
import { rotationQueues, rotationView, searchCatalog, searchOpts, topTags } from './mapSearch';
import { courseListRoute } from './courseList';
import { builtinCourses, recordsRoute, recordsStep, scoreMaps } from './courseRecords';
import { homeMaps } from './homeMaps';
import { TOP50, askedPage, boardPage, pagedJson, type At } from './boardPages';
import { last300Board, last300You } from './last300';
import { isLast300Line, type Last300Line } from '../shared/last300';
import { withLooks } from './boardLooks';

import { unlockLevel, unlocksAllById } from './adminUnlock';
import { patchSettings } from './settingsPatch';
import { choice, privacySave, settingsOf } from './privacyChoices';
import { badChoiceValue, signupSettings } from '../shared/privacyChoices';
import { cacheRule, isMapAnswer, keyOf, worldTtl } from './edgeCache';
import { safeDecode } from '../shared/seo';

import { changeCredits, isPlus, ownedIds, wallet } from './store';

/* DELETE /api/me when Stripe can't stop Plus billing (store.ts cancelSubsForDeletion) */
const DELETE_BILLING_MSG = 'Plus billing couldn’t be stopped, so nothing was deleted. Try again in a few minutes.';

import type { EmailConfig } from './emailSend';

import type { PushKeys } from './webpush';
import { liveCounts, presenceInGroup, pulsePresence, socialRoute, type PresenceRoom } from './social';
import { chatRoute, legacyChatLines, noChatFor, setChatPurge } from './chat';
import { ChatCore, NO_CHAT, localChatStore, publicMessage, type ChatStore } from './chatCore';
import type { PulseData } from '../shared/pulse';
import { BANNED_MSG, isBanned, moderationRoute } from './moderation';
import { bioOf, bioRoute } from './bio';
import { callRoute, callSwitch } from './calls';
import { kidMayRead } from './kidText';

import { flushErase, forumLogIn, forumNotifyIn, forumReportIn, forumUnnotifyIn, forumWhoOf, profileActivity } from './forumHome';
import { forumForget, setForumForget } from './forumForget';
import type { ForumLog, ForumNotify, ForumReport, ForumUnnotify, WhoAnswer } from './forum';
import { bodyTypeRefusal } from './bodyTypes';
import { HELD_MSG, holdNameForGood, isKid, markOver13, meExtras, nameHeld, over13Refusal, privacyRefusal, privacyRoute, requestDeletion, dueDeletions, eraseScanStep, ERASE_SCAN_STEPS } from './privacy';
import { trafficOrphanStep, trafficRoute } from './traffic';
import { fortunateRoute } from './fortunate';
import { can as staffCan, fileCall, flagAdmins, isAdminUser, logStaff, rotationDiff, staffMe, staffRoute, rolesOf, watchPath, type RoomCall } from './staff';
import { roomStaffAction, type RoomStaffAction } from './moderation';
import { seenRecently, ticketBlocks } from './social';
import { QUEUE_LABEL } from '../shared/maps';
import { siteStats } from './sitestats';
import { logActivity, recentActivity } from './activity';

import { editorsFor, markEdited, reindexUser } from './coEditors';
import { addComment, commentCount, listComments, removeComment, reportComment } from './comments';
import { creditView, linkCredit } from './mapCredit';
import { allTests, enrollHot, fillSlots, finishTest, hotRateInfo, hotRotation, hotVote, mapTest, netKey, setTesting, setVeto, testEligibility, testPool } from './maptests';

import { Groups, type GroupHooks } from './groups';
import { busyRoute, sampleBusy } from './busy';
import { Waiting, type WaitHooks } from './waiting';
import { RankedLine } from './rankedLine';

import { guestKey, ipBan, ipLinksRoute, IP_BANNED_MSG, seenIp } from './ipLinks';
import { playerCountsRoute } from './playerCounts';

import { PlayerLeagues } from './playerLeague';
import { replaySharesRoute } from './replayShares';
import { flushReplayScrub, replayChatExport, sweepReplays, type ReplayStore } from './replaysAll';

import { feedbackRoute, isFeedbackPath } from './feedback';
import { pagePostGate } from './roomWrites';
import { liveImages, mapImagesRoute } from './mapImages';
import { imageIdsOf } from '../shared/mapImages';
import { maskPrivate, mayOpen, openFilter, setVisibility, unlistedMaps, visibilityOf, visibilityRoute, type Unlisted, type Viewer } from './mapVisibility';
import { isVisibility, type MapVisibility } from '../shared/mapVisibility';
import { queueRanks, rankInfo } from './ranks';
import { cleanPhase3 } from '../shared/puRotate';
import { cleanModeFields } from '../shared/modes';
import { partyCandidates, setPartyVeto } from './partyMaps';
import { showboatTotals } from './showboatStats';
import { RATED_QUEUES, isRatedQueue } from '../shared/ranks';
import { rankedSeasonNow, seasonBoard } from './rankedSeasons';
import { Teams, type TeamHooks } from './teams';
import { activeStep, communitiesRoute, communityNameChanged } from './communities';
import { postRecordsStep } from './communityPostKept';
import { clanNameChanged, clansRoute } from './clans';
import { draftLinksRoute, liveLinks } from './draftLinks';
import type { LinkKind } from '../shared/draftLinks';
import { activeOn, docOwner, editOpen, editSave, mapCollaborators, collaboratesOn, roleOn, sharesRoute, dropDocShares, type EditFrom } from './mapShares';
import { dropOrphans, filesRoute } from './mapFiles';
import { Hosted } from './hosted';
import { HOSTED_LIMITS } from '../shared/hosted';
import type { DocRole } from '../shared/mapFiles';
import { iceServers, turnConfigured, type IceConfig } from './voiceIce';
import { msToUtcDay, relayNote, type RelayCount } from './voiceRelay';
import { PUBLIC_STUN, type IceServer } from '../shared/voice';
import { nomRoute } from './mapNoms';
import { pinnedIn, thisWeek, weekRoute } from './weeklyRotation';
import { WEEKLY_ON } from '../shared/weeklyRotationLive';
import { weekOf, weekStart } from '../shared/weeklyRotation';
import { GROUP_NOM_ON } from '../shared/groupNomLive';
import { PERMANENT_MSG, isTakenDown, mapPinRoute, pinOf, pinView, pinnedDef, pinCurrent, syncPins, takeDown, versionDef } from './mapPins';
import { MAP_PIN_ON } from '../shared/mapPinLive';
import { clearKindOf, type MapClear } from '../shared/mapPin';
import { clearBy, clearers, stampClear, versionClear } from './mapClears';
import { HOT_MAPS_TAG, MAP_ROWS_TAG, MAPS_TAG, userTag } from './hotCache';
import { deletionOf, mapDeleteRoute, offListIds } from './mapDelete';
import { type BackupStore } from './mapBackup';
import { boardTitleOf } from './boardTitles';
import { titleShown } from '../shared/boardTitles';

import { flagOf, flagRoute } from './profileFlag';
import { profileGroups } from './profileGroups';
import { groupsShown } from '../shared/profileGroups';
import { isCountry } from '../shared/countries';

/* the account has a password it can sign in with (Google-only accounts hold '!google'; Account's hasPassword) */
const hasPasswordOf = (u: Pick<UserRow, 'pass'>) => u.pass.startsWith('pbkdf2$');
/* the account can still sign in on this deployment without Google: Disconnect Google is offered (/api/me
   canUnlinkGoogle) and done (/api/google/unlink) only then. The one other way today is the name and password
   sign-in, on only while no Google client ID is set (the switch /api/login and /api/register read); the desktop
   sign-in needs a signed-in browser, so it is not a way of its own. */
const signsInWithoutGoogle = (u: Pick<UserRow, 'pass'>, googleClientId: string | undefined) => !googleClientId && hasPasswordOf(u);
/* Account's flag picker: the country the account was last seen from (whereStats.ts users.country), offered as a
   suggestion only while no flag is picked; never shown to anyone else and never set without their click */
const flagHint = (u: UserRow) => {
  const c = (u as { country?: string | null }).country;
  return !flagOf(u) && !isKid(u) && isCountry(c) ? { flagHint: c } : {};
};

import { estPing, isRegion, whereOf } from './regions';
import { gamesShown } from '../shared/gamesShown';
import { whoView, type WhoIn } from './gamesWho';
import { RaceSeriesStore, type SeriesSeat } from './raceSeries';
import { ownMapId } from './draftOwn';
import { networkOf, wakeNetOf } from '../shared/network';
import { readCapped } from './readCapped';
import { capBody } from './bodyCap';
import { dbFull, dbLevel, isBulkWrite } from './dbGuard';

const MAP_WRITES = /^\/api\/(maps|map-|drafts|files|shares|admin\/)/;
/* World's copies of guest adventure answers (adventures.ts): dropped by any adventure write */
const ADVENTURES_TAG = 'adventures';
/* the kept guest map lists, parsed once for laying a signed-in viewer's votes on them */
type ListedMap = { id: string; myVote?: number; myFav?: boolean } & Record<string, unknown>;
const parsedLists = new WeakMap<object, ListedMap[]>();
/* a kept map list: its answer, when it was built and the last vote or favorite it has (Api.keptList) */
type KeptList = { status: number; body: string; at: number; seq: number };
const LIST_TTL = 15_000;
/* sorts whose order uses live vote or favorite counts (mapRank.ts rank): a vote rebuilds these; the rest are patched */
const VOTE_SORTS = new Set(['top', 'hotnew', 'likes', 'ratio', 'favs']);
/* the card fields a vote or favorite moves (mapRank.ts publicRating, in its order) */
const RATING_KEYS = ['up', 'down', 'score', 'myVote', 'plays', 'featured', 'favs', 'myFav', 'week'];
/* map writes that leave the maps' own rows as they were (db.ts mapsListed keeps those) */
const ROW_KEEPS = /^\/api\/maps\/[^/]+\/(vote|fav)$/;

/* the parameters a map search reads (server/mapSearch.ts searchOpts) */
const SEARCH_KEYS = ['limit', 'cursor', 'q', 'sort', 'dir', 'filter', 'mode', 'view'] as const;
/* a cookie-less GET the Worker's edge cache keeps: World's own copy's key, time and tags (edgeCache.ts worldTtl) */
function edgeCopy(req: Request) {
  const url = new URL(req.url);
  const rule = cacheRule('GET', url, false);
  const ttl = rule ? worldTtl(rule) : 0;
  /* the guest map list is built from sort and lite only: key on those, so a junk ?x= parameter can't make a fresh
     copy each time (each is ~100 KB). Other cached routes keep their full key; the cache's byte budget bounds them. */
  const sp = url.searchParams;
  /* the tags with their counts read no parameter: one copy (mapSearch.ts topTags) */
  const k = url.pathname === '/api/maps/tags' ? url.pathname
    : url.pathname !== '/api/maps' ? keyOf(url)
    : sp.has('limit') ? `/api/maps?${SEARCH_KEYS.map((n) => `${n}=${encodeURIComponent(sp.get(n) ?? '')}`).join('&')}`
    : `/api/maps?sort=${sp.get('sort') ?? ''}&lite=${sp.get('lite') === '1' ? 1 : 0}`;
  /* (adventure answers go on any map or staff write, which can close one, and on any adventure write) */
  return ttl ? { key: `e2:${k}`, ttl, tags: isMapAnswer(url.pathname) ? [MAPS_TAG] : url.pathname.startsWith('/api/adventures') ? [MAPS_TAG, ADVENTURES_TAG] : [] } : null;
}

const PERIOD_MS: Record<string, number> = { day: 864e5, week: 7 * 864e5, month: 30 * 864e5, all: Infinity };

export const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers } });

/* the status checker as the API reaches it (status.ts; ApiOptions.status) */
interface StatusHooks {
  read(): Promise<StatusData>;
  deploy(ok: boolean, why: string, build: string): Promise<unknown>;
  test(): Promise<unknown>;
}
/* the public status page's notes (status-site/ StatusNotes, over the site Worker's STATUS_NOTES service binding): the
   status Worker checks each note's fields and answers { error } when one is wrong */
export interface StatusNotesHooks {
  list(): Promise<unknown>;
  post(input: Record<string, unknown>): Promise<unknown>;
  update(id: number, input: Record<string, unknown>): Promise<unknown>;
}

interface ApiOptions {
  secureCookies: boolean;
  /* World's database size in bytes (dbGuard.ts: World's ctx.storage.sql.databaseSize); none on Node: no guard */
  dbBytes?(): number | null;
  /* verified solo runs (soloRuns.ts): on over SOLO_VERIFY_LIVE (the Node dev server's TB_SOLO_VERIFY=1, tests), and the
     replay (the helpers Worker's /solo-verify; Node: in process); adventures' tries replay through it too, partial for a
     try left before its goal (adventureRuns.ts) */
  soloOn?: boolean;
  soloVerify?: (def: MapDef, s: SoloSubmit, opts?: SoloVerifyOpts) => Promise<SoloVerdict>;
  /* map backups (mapBackup.ts): World's MAP_BACKUPS bucket (null while it isn't bound: the routes say backups are off)
     and a run started now */
  backups?: { store(): BackupStore | null; tick?(start: 'full' | 'daily'): Promise<unknown> };
  /* every game's kept replay (replaysAll.ts): World's REPLAYS bucket (null while it isn't bound: nothing is kept) */
  replays?: { store(): ReplayStore | null };
  /* the forum Worker (forum.ts), for the data export and account erasures (forumHome.ts); unset, neither is asked */
  forum?: { erase(userId: number): Promise<boolean>; export(userId: number): Promise<unknown>; forget?(userId: number): Promise<unknown>; stats?(userId: number): Promise<{ posts: number; thanks: number }> };
  /* live games, from wherever they run */
  rooms(): Promise<RoomSummary[]> | RoomSummary[];
  /* room boxes by region for players (shared/hostsView.ts): World's last health answers; none on the Node server */
  hosts?(): HostRegionView[];
  wake?(): RegionWake[];
  wakeNote?(region: string, who: Waker): { wake: RegionWake | null; woke: boolean };
  /* sets up a private game and returns its join code; `playtest`: the editing session it's for (cowork.ts), which may
     push new drafts into it */
  /* (`endless`: an Endless run's plan, server/endlessRun.ts) */
  /* (`hangout`: Home's Hangout room, room.ts makeHangout) */
  /* (`runs`: 'cloud' when the host picked Cloud; else a custom game goes to a Dedicated server with room, roomPlace.ts) */
  createRoom(def: MapDef, name: string, req: Request, extra?: { playtest?: string; endless?: any; hangout?: boolean; challenge?: any; place?: any; lazy?: boolean; runs?: 'dedicated' | 'cloud'; exp?: string }): Promise<string> | string;
  health?(): Promise<Record<string, unknown>> | Record<string, unknown>;
  /* Workers: today's generated maps are decided off World (dailyGen.ts ensureDailyVia); a map asked for before then
     starts that and shows its default step, instead of checking it here and holding up every other call */
  daily?(): void;
  /* Google sign-in turns on when this is set (its own OAuth client) */
  googleClientId?: string;
  admins?: string;
  /* the ADMIN_IDS secret: account ids, comma separated; each gets users.admin on every start */
  adminIds?: string;
  stripeKey?: string;
  /* origins besides the request's own that may make cookie calls (originCheck.ts; default the site's names) */
  allowedOrigins?: readonly string[];
  stripeWebhookSecret?: string;
  /* staging only (worker.ts paySetup): the test billing tool's switch and what it shows; unset on production */
  payTest?: any;
  payAlert?: (text: string) => void;
  /* every room with the accounts in it, for friends' presence (social.ts) */
  presence?(): PresenceRoom[];
  /* admin moderation (moderation.ts): drop an account from every room it's in (true if it was in one), and tell
     its rooms about a new mute */
  kick?(userId: number, why: 'kick' | 'ban' | 'block'): Promise<boolean> | boolean;
  /* drop an account from one room (worker.ts evictFrom: the room's own evict): a private hangout world's copy holding
     someone World no longer lets in (hangPrivate.ts) */
  evict?(room: string, userId: number, why: 'kick' | 'block'): Promise<boolean> | boolean;
  mute?(userId: number, until: number): Promise<void> | void;
  /* a block made or lifted (social.ts): the rooms both accounts are in stop (or may again) link them in voice */
  voiceBlock?(userId: number, otherId: number, on: boolean): Promise<void> | void;
  hideOnline?(userId: number, hide: boolean, at: number): Promise<void> | void;
  /* groups (groups.ts): public room picks for a whole group, and whether a group's game is still running */
  groups?: Pick<GroupHooks, 'publicRoom' | 'roomState'> & Partial<Pick<GroupHooks, 'switchMap' | 'setQueue' | 'setCoHosts' | 'setSettings'>>;
  /* the waiting room (waiting.ts): a fresh public room for the people a line just matched */
  waiting?: WaitHooks;
  cups?: Pick<any, 'roomState'> & Partial<Pick<any, 'createRoom' | 'wake'>>;
  /* teams (teams.ts): a running private room's phase by code; createRoom for scrim rooms (default: createRoom above) */
  teams?: Pick<TeamHooks, 'roomState'> & Partial<Pick<TeamHooks, 'createRoom'>>;
  roomsHeard?(): boolean;
  /* live co-editing (cowork.ts): someone's access to a shared draft's session changed (a new role, or null to put
     them out; userId null: everyone, the draft is gone) */
  editAccess?(doc: string, userId: number | null, role: DocRole | null): Promise<void> | void;
  /* a draft link was turned off or reset (draftLinks.ts): put out those in its live session only through it */
  editLink?(doc: string, kind: LinkKind, guestsOnly: boolean, msg: string): Promise<void> | void;
  /* games hosted on players' computers (hosted.ts): most at once (the MAX_HOSTED var), default HOSTED_LIMITS.maxGames */
  maxHosted?: number;
  /* the relay for hosted games is set up (the RELAY binding; always on Node): GET /api/hosted/status */
  relayReady?: boolean;
  league?(req: Request, who: any | null): Promise<Response>;
  /* a live game's summary and its players as the room reported them (gamesWho.ts), or null */
  roomWho?(id: string): { summary: RoomSummary; who: WhoIn[] | undefined } | null;
  /* a room as World last heard it, for a race series' record (raceSeries.ts): custom or not, accounts, guest ids, players */
  roomSeat?(id: string): SeriesSeat | null;
  /* bot API sockets (botLink.ts) of an account, or one key, end now: a revoke, a ban, a deletion (best effort; the
     League checks keys again before each match and every 30 s anyway) */
  botDrop?(o: { user: number; key?: number }): void;
  /* CHALLENGE_TEST (local runs only: wrangler dev's variable, worker.ts): champion challenges are first to one cap, given to red */
  challengeTest?: boolean;
  /* who is seated in a game now, from World's own records (worker.ts: the rooms' last reports and the seats since): an
     account, or a guest by its browser id. Voice relay credentials go only to them and to group members
     (voiceSeatRefusal); unset (the Node server, tests): no check */
  voiceSeated?: (who: { user: number } | { gid: string }) => boolean;
  /* a guest's browser id asking from this address: the network it joined from (voiceGuestNet.ts, World's join route);
     unset (the Node server, tests): no check */
  guestFrom?: (gid: string, ip: string) => boolean;
  /* team voice chat (voiceIce.ts): TURN for networks that can't connect peer to peer; public STUN without it */
  ice?: IceConfig;
  /* voice relay credentials counted, an optional daily budget and a per-account hourly limit (voiceRelay.ts) */
  relay?: RelayCount;
  /* guests listen to game voice through the relay (guestIce): the VOICE_GUESTS switch, read on every ask (on unless it
     says off: voiceRelay.ts guestVoiceOn) */
  guestVoice?: () => boolean;
  /* voice calls with chosen friends (calls.ts): the VOICE_CALLS switch, read on every ask (on unless it says off) */
  callsOn?: () => boolean;
  /* the relay for group calls (calls.ts; VOICE_CALL_RELAY, read on every ask: on unless it says off) */
  callRelayOn?: () => boolean;
  /* Web Push (webpush.ts, reminders.ts): the VAPID keys; without them reminders go to the bell only */
  push?: PushKeys | null;
  email?: EmailConfig | null;
  emailWake?(at: number): void;
  /* global chat's lines (chatCore.ts): the Chat Durable Object on Cloudflare; without it, the main database (Node) */
  chat?: ChatStore;
  /* site update notices (updates.ts): the deploy script's key (the DEPLOY_KEY secret), this deploy's BUILD, and every
     room with its phase, private ones too (only counts leave) */
  deployKey?: string;
  build?: string;
  /* the site notice (shared/siteBanner.ts) on the Node server: SITE_BANNER from its environment (on Cloudflare the
     router adds it, server/siteBanner.ts) */
  banner?: string;
  bannerOverride?: string;
  /* SPOTS_OFF on the Node server (shared/updateNotice.ts spotsOffList; on Cloudflare the router adds it) */
  spotsOff?: string;
  /* the status checker (status.ts): the StatusWatch Durable Object on Cloudflare, the Node server's own StatusCore */
  status?: StatusHooks;
  statusNotes?: StatusNotesHooks;
  allRooms?(): RoomSummary[];
  opsKey?: string;
  joinLimitProbe?(): Promise<{ bound: boolean; success: boolean | null; threw: string | null; ms: number }>;
  hubAlerts?: { discord: boolean; ntfy: boolean; relay: boolean };
  hubStaging?: boolean;
  hubDocs?: string | null;
  summaryToken?: string;
  /* the Access page (adminAccess.ts): whether World's environment has this name, presence only (worker.ts: a non-empty
     string); asked only for the site's names in docs/setup/keys.json, never a value or a length */
  envHas?: (name: string) => boolean;
  /* the running site version's id (CF_VERSION_METADATA, else BUILD: what ops.ts notes in ops_deploys), and the
     collector's alerts of the last hour (Ops.query) for the summary feed and the hub's Alerts tile */
  versionId?: string;
  opsAlerts?(): OpsAlert[];
  boxes?(): number;
  /* Where players are (whereStats.ts): regions with a Dedicated server (ROOM_HOSTS), and the dev server's sample
     numbers (WHERE_SAMPLE=1, Node only) */
  boxRegions?(): string[];
  /* a Dedicated server in the region names the FEATS ranked-match (bot seats in a ranked 2 v 2: rankedLine.ts) */
  rankedMatchIn?(region: string): boolean;
  /* ... and ranked-modes (Eggball and Duel ranked rooms: rankedLine.ts modesIn) */
  rankedModesIn?(region: string): boolean;
  /* ... and ranked-ot (plain overtime in ranked matches: rankedLine.ts plainOtIn) */
  rankedOtIn?(region: string): boolean;
  /* ... and ranked-lead (ranked Capture ends at a lead of 5: rankedLine.ts leadIn) */
  rankedLeadIn?(region: string): boolean;
  /* a room's phase and the accounts in it now, from its reports (rankedLine.ts roomNow) */
  rankedRoomNow?(code: string): { phase?: string; users: readonly number[] } | null;
  /* a ranked room's phase and when it ends, from its reports, when World heard it and first heard it ended (rankedLine.ts
     roomClock, the ranked queue) */
  rankedRoomClock?(code: string): { phase?: string; ends?: number; at?: number; endedAt?: number } | null;
  /* a casual game the account left during play has not sent its record (casualLeft.ts) */
  rankedCasualOpen?(user: number): boolean;
  whereSample?: boolean;
}

/* Saved Quick Play rotation, per queue. An empty list means that queue uses its default. */
type Rotation = Record<Queue, string[]>;
const ROTATION_KEY = 'rotation';
/* a body over its cap: 413 with a plain message (Api.handle) */
class TooLarge extends Error {
  constructor(max: number) {
    super(`That's too big to send: ${Math.round(max / 100_000) / 10} MB at most.`);
  }
}
/* a map endpoint's body at most (shared/mapLimits.ts: Sirenamap, the largest built-in, is 606 KB) */
const MAP_BODY_MAX = MAP_BYTES_LIMIT;
const MAP_PUBLISH_HOUR = limit('api.MAP_PUBLISH_HOUR');
const MAP_PUBLISH_DAY = limit('api.MAP_PUBLISH_DAY');
/* publish tries per account an hour, refused ones too (in memory, before the body is read): a refused publish (room,
   rules) is checked again on every try, so tries are paced on their own; N leaves an honest maker room to fix and resend */
const MAP_PUBLISH_TRIES_HOUR = limit('api.MAP_PUBLISH_TRIES_HOUR');
/* A built-in map that belongs in that queue ('any' takes every built-in map but Duel's and OFM's). */
/* (each queue only its own kind of map, shared/maps poolOk: Duel its duel maps, OFM hold-time maps; before, Duel took any
   capture the flag map and OFM any neutral flag one) */
const fitsQueue = (q: Queue, id: string) => !!BUILTIN_BY_ID[id] && poolOk(q, id, BUILTIN_BY_ID[id]);
/* ids of published maps, as made in POST /api/maps */
const isPublishedId = (id: string) => /^u-[a-z0-9]{1,16}$/.test(id);

/* Names. The reserved name (users.name) is unique and is the profile link, /u/<name>. The display name is optional,
 not unique, and is what games, scoreboards and chat show. Same characters as reserved names, but 1 to 16 long.
 "Some Ball" is kept for guests (host.ts names them "Some Ball 42"), so nobody can pass as one. */
const NAME_ERR = 'Names are 3 to 16 letters, numbers, spaces, dots, dashes or underscores.';
/* your free-for-all color for rooms (shared/ffaColors.ts): the pick if it's free or owned, and the Ball colors owned */
function ffaOf(key: unknown, owned: readonly string[]): { ffaWant?: number; ffaOk?: number[] } {
  const ok = FFA_PALETTE.map((c, i) => (c.store && owned.includes(`ballcolor.${c.key}`) ? i : -1)).filter((i) => i >= 0);
  const i = ffaIndex(key);
  return { ...(i >= 0 && (ffaFree(i) || ok.includes(i)) ? { ffaWant: i } : {}), ...(ok.length ? { ffaOk: ok } : {}) };
}
/* DISPLAY_RE, GUESTY_RE, cleanName and displayProblem live in shared/names.ts (rooms use them too) */
/* how often the reserved name can change */
const NAME_CHANGE_MS = 7 * 86_400_000;
/* most friends a room is told of per player (userLite): whispers and voice (server/voice.ts voiceClose) */
const FRIENDS_TO_ROOMS = 1000;
function nameProblem(name: string) {
  if (!NAME_RE.test(name)) return NAME_ERR;
  if (GUESTY_RE.test(name)) return '“Some Ball” names are for guests. Pick another.';
  if (signBlocked(name)) return NAME_BLOCKED;
  if (staffyName(name)) return STAFFY_MSG;
  return null;
}
/* names with a slur (shared/slurs.ts) are refused on save, never renamed quietly */
const NAME_BLOCKED = 'That name can’t be used. Pick another.';
/* What a player is called in games: the display name if set, otherwise the reserved name. */
const shownName = (u: UserRow) => u.display_name || u.name;
/* The flair a player wears: the Plus flair only while they're a member. */
const wornFlair = (u: UserRow) => (u.flair === 'plus' && !isPlus(u) ? null : u.flair);

/* the course ranking's built-in courses (courseRecords.ts): built-in maps on offer, not removed by staff */
builtinCourses((id) => !!BUILTIN_BY_ID[id] && !isRemovedBuiltin(id));

const nextBarHook = (ranked: () => { isMember(u: number): boolean } | undefined, groups: () => { memberGroup(key: string): unknown } | undefined): Pick<WaitHooks, 'nextBar'> => ({
  nextBar: (key) => (key.startsWith('u:') && ranked()?.isMember(Number(key.slice(2))) ? 'next-ranked' : groups()?.memberGroup(key) ? 'next-group' : null),
});

export class Api {
  /* world maps' rooms just opened, until the room list holds them (world.ts WorldFresh) */
  private readonly worldFresh = new WorldFresh();
  /* friends lists kept between World's door presses (friendsShown.ts FriendsKept: bounded by entries, age and bytes) */
  private readonly friendsKept = new FriendsKept();
  /* Hangouts (world.ts, placeSeats.ts, hangoutFriends.ts): every place copy, its number and its seats; the friends each
     account may see, a few seconds; and the counts World keeps HANGOUTS_KEEP_MS with who is in which place */
  private readonly placeSeats = new PlaceSeats();
  /* (public: other Hangouts cards that name people use it with hangoutFriends.ts shownFaces) */
  readonly shownFriends = new ShownFriends(this.friendsKept);
  private hangoutsKept: { at: number; counts: PlaceCount[]; where: Map<string, string> } | null = null;
  /* private hangout worlds (hangPrivate.ts): World's record of private copies and each world's setting, made on first use */
  private privW: PrivWorlds | null = null;
  private get privWorlds(): PrivWorlds {
    if (!this.privW) {
      this.privW = new PrivWorlds(this.db.sql);
      this.placeSeats.privOf = (code) => this.privW!.worldOf(code);
    }
    return this.privW;
  }
  private privCtx(): PrivCtx {
    return { worlds: this.privWorlds, groupOf: (k) => this.groups.memberGroup(k), leaderOf: (c) => this.groups.leaderAccount(c), leads: (c, k) => this.groups.leads(c, k), memberNames: (c) => this.groups.memberNames(c), memberGids: (c) => this.groups.memberGids(c), guestNames: (c) => this.groups.guestNames(c), userById: (id) => this.db.userById(id), userByName: (n) => this.db.userByName(n) };
  }
  privDone: Promise<unknown> = Promise.resolve();
  /* (evictions asked by copy and account: when, and whether the call is still out) */
  private privAsk = new Map<string, { at: number; busy: boolean }>();
  private privEvict(code: string, name: string, now = Date.now(), sweep = false): Promise<unknown> | null {
    const k = `${code}:${name}`;
    const a = this.privAsk.get(k);
    if (a && (a.busy ? now - a.at < PRIVATE_EVICT_FLOOR_MS * 3 : !sweep && now - a.at < PRIVATE_EVICT_FLOOR_MS)) return null;
    const u = this.db.userByName(name);
    if (!u || !this.opts.evict) return null;
    if (this.privAsk.size > 4000) for (const [x, v] of this.privAsk) if (now - v.at > PRIVATE_EVICT_FLOOR_MS * 3) this.privAsk.delete(x);
    if (this.privAsk.size > 4000) this.privAsk.clear();
    const mine = { at: now, busy: true };
    this.privAsk.set(k, mine);
    return Promise.resolve()
      .then(() => this.opts.evict!(code, u.id, 'kick'))
      .catch(() => false)
      .then((ok) => {
        mine.busy = false;
        /* (failed: the next report asks again, whatever the floor) */
        if (ok === false) mine.at = 0;
      });
  }
  private privSweep(worlds: readonly string[], pair?: { names: string[]; by?: string; out?: string }) {
    if (!this.privW && !pair) return;
    const run = async () => {
      const S = this.placeSeats, h = this.placeHooks('');
      S.sync(await this.opts.rooms(), PROTOCOL_VERSION, Date.now(), h.nameOf, h.gidsOf);
      const ctx = this.privCtx(), now = Date.now(), out: Promise<unknown>[] = [];
      const want = new Set(worlds);
      /* (each copy's accounts: reported, and on their way, whose seat goes too) */
      const names = (c: SeatCopy) => [...new Set([...c.users, ...c.entries.flatMap((e) => (e.user && e.left === undefined ? [e.user] : []))])];
      if (pair) for (const c of S.copies()) if (c.priv && pair.names.some((n) => names(c).includes(n))) want.add(c.priv);
      for (const c of S.copies()) {
        if (!c.priv || !c.code || !want.has(c.priv)) continue;
        /* (and those let in within PRIVATE_LETIN_MS: the friends path's under-13 rule counts them, Q1) */
        const all = [...new Set([...names(c), ...this.privWorlds.recent(c.code, now)])];
        const gone = new Set(strangersIn(this.db.sql, ctx, this.shownFriends, c.priv, { users: all, gids: [], unknown: 0 }, now).names);
        if (pair?.by && pair.out && all.includes(pair.by) && all.includes(pair.out)) {
          const m = worldMembers(ctx, c.priv).names;
          const byM = m.has(pair.by), outM = m.has(pair.out);
          if (!outM) gone.add(pair.out);
          else if (!byM) gone.add(pair.by);
        }
        for (const n of gone) {
          c.entries = c.entries.filter((e) => e.user !== n);
          if (!c.users.includes(n)) continue;
          const p = this.privEvict(c.code, n, now, true);
          if (p) out.push(p);
        }
      }
      await Promise.all(out);
    };
    this.privDone = this.privDone.then(run, run).catch((e) => console.error('private world sweep', e instanceof Error ? e.message : String(e)));
  }
  privReport(code: string | null | undefined, people: readonly { user?: string }[] | undefined): Promise<unknown> {
    try {
      const w = code ? this.privWorlds.worldOf(code) : undefined;
      if (!w || !code) return Promise.resolve();
      const names = [...new Set((people ?? []).flatMap((p) => (typeof p.user === 'string' && p.user ? [p.user] : [])))].slice(0, 64);
      if (!names.length) return Promise.resolve();
      const now = Date.now();
      const gone = reportGone(this.db.sql, this.privCtx(), this.shownFriends, w, names, this.privWorlds.recent(code, now), now);
      if (!gone.length) return Promise.resolve();
      const c = this.placeSeats.get(code);
      if (c) c.entries = c.entries.filter((e) => !e.user || !gone.includes(e.user));
      return Promise.all(gone.map((n) => this.privEvict(code, n, now)));
    } catch (e) {
      console.error('private world report check', e instanceof Error ? e.message : String(e));
      return Promise.resolve();
    }
  }
  /* social.ts: a block or an unfriending between two accounts (Friends can join reads friends and blocks) */
  privPeople(by: UserRow, other: UserRow, block: boolean) {
    if (!this.privW) return;
    this.privSweep([], { names: [by.name, other.name], ...(block ? { by: by.name, out: other.name } : {}) });
  }
  /* a private world's copy (worker.ts keeps it off link previews and friends' Join; the lists here leave it out) */
  isPrivateCopy(code: string | null | undefined): boolean {
    return !!code && !!this.privWorlds.worldOf(code);
  }
  /* the public view of the room list: no private world's copy */
  private publicRooms<T extends { hang?: boolean; code?: string | null }>(rooms: readonly T[]): T[] {
    return rooms.filter((r) => !(r.hang && this.isPrivateCopy(r.code)));
  }
  /* may this account come into this private copy (social.ts: a friend's Join, a game invite) */
  privMay(code: string, viewer: UserRow | null): boolean {
    const w = this.privWorlds.worldOf(code);
    if (!w || !viewer) return false;
    return !!privAccess(this.db.sql, this.privCtx(), this.shownFriends, w, viewer, undefined, this.placeSeats.get(code)?.users ?? []);
  }
  /* race series' records by room (raceSeries.ts; World drops a room's when it closes) */
  readonly raceSeries = new RaceSeriesStore();
  readonly groups: Groups;
  readonly waiting: Waiting;
  /* player leagues (playerLeague/; nothing answers while PLAYER_LEAGUES_ON is off) */
  readonly playerLeagues: PlayerLeagues;
  readonly teams: Teams;
  readonly ranked: RankedLine;
  /* games hosted on players' computers: the registry the relay asks (hosted.ts) */
  readonly hosted: Hosted;
  /* global chat's lines (chatCore.ts) */
  readonly chat: ChatStore;
  
  

  /* an account's ICE servers (GET /api/voice/ice, and a group call's POST /api/call/<id>/ice): past the day's relay
     budget or this account's hourly limit public STUN only, as with no TURN set up (friends and the group connect
     directly, everyone else shows voice unavailable; voiceRelay.ts); else the relay's credentials, counted */
  private async relayIce(user: UserRow): Promise<{ iceServers: IceServer[]; turn: boolean; note?: string; retry?: number; ttl?: number }> {
    const cfg = this.opts.ice ?? {}, relay = this.opts.relay;
    const no = relay && turnConfigured(cfg) ? relay.check(user.id) : null;
    if (relay && no) return { iceServers: PUBLIC_STUN, turn: false, ...relayNote(no, relay.retryIn(user.id)) };
    const ice = await iceServers(cfg);
    if (ice.turn) relay?.add();
    return ice;
  }
  private async guestIce(ip: string): Promise<Response> {
    const cfg = this.opts.ice ?? {}, relay = this.opts.relay;
    if (!this.opts.guestVoice?.() || !turnConfigured(cfg)) return json(401, { error: 'Sign in to use voice.' });
    const net = networkOf(ip) || 'none';
    if (limited(`ice-guest:${net}`, limit('api.ice-guest.count'), limit('api.ice-guest.ms'))) return json(429, { error: 'Slow down a little.' });
    const no = relay ? relay.checkGuest(net) : null;
    if (relay && no) return json(200, { iceServers: [], turn: false, guest: true, ...relayNote(no === 'budget' ? 'budget' : 'net', no === 'day' ? msToUtcDay(Date.now()) : relay.retryInGuest(net), true) });
    const ice = await iceServers(cfg);
    /* (the relay's own URLs only: Cloudflare's entry lists a STUN URL beside its TURN ones) */
    const turnOnly = ice.iceServers.map((s) => ({ ...s, urls: (typeof s.urls === 'string' ? [s.urls] : s.urls).filter((u) => /^turns?:/.test(u)) })).filter((s) => s.urls.length > 0);
    if (!ice.turn || !turnOnly.length) return json(200, { iceServers: [], turn: false, guest: true, ...relayNote('down', 0, true) });
    relay?.add(true);
    return json(200, { iceServers: turnOnly, turn: true, guest: true, ...(ice.ttl ? { ttl: ice.ttl } : {}) });
  }

  /* GET /api/voice/ice from someone World has seated nowhere: an account in no game and no group gets public STUN, a guest
     (by its browser id, ?g=) in no game gets nothing; seat: false says a page that just joined to ask again in a moment
     (World hears of a seat within a few seconds: the room's report). A seated guest id asked from another network than
     it joined from gets no relay. null: seated, go on. A credential's bytes are still not bounded by World:
     only its lifetime (voiceIce.ts TURN_TTL) and the daily counts (voiceRelay.ts). */
  private voiceSeatRefusal(user: UserRow | null, url: URL, ip: string): Record<string, unknown> | null {
    const seated = this.opts.voiceSeated;
    if (!seated || !turnConfigured(this.opts.ice ?? {})) return null;
    if (user) return seated({ user: user.id }) || this.groups.groupOfUser(user.id) ? null : { iceServers: PUBLIC_STUN, turn: false, seat: false };
    if (!this.opts.guestVoice?.()) return null;
    const gid = url.searchParams.get('g') ?? '';
    if (!/^[A-Za-z0-9_-]{8,40}$/.test(gid) || !seated({ gid })) return { iceServers: [], turn: false, guest: true, seat: false };
    return !this.opts.guestFrom || this.opts.guestFrom(gid, ip) ? null : { iceServers: [], turn: false, guest: true };
  }

  constructor(readonly db: Db, private opts: ApiOptions) {
    /* (clear it first hashes every map cleaned as publishing cleans it: clearFirst.ts) */
    setClearCleaner((d) => this.cleanPublished(d, typeof d.id === 'string' && d.id.startsWith('u-') ? d.id : 'probe', typeof d.author === 'string' ? d.author : ''));
    /* no game starts on a deleted built-in map, whoever asks (builtinRemoved.ts) */
    opts = this.opts = { ...opts, createRoom: noDeletedRooms(opts.createRoom) };
    /* a course's first clear and places (courseClears.ts): its tables and run_times triggers, made once */
    courseSchema(db.sql);
    /* adventures' tables (adventureSchema.ts): made once, safe to run again; an error is logged and leaves the feature
       off, it never stops World starting */
    adventuresReady(db.sql);
    /* account changes the forum Worker should see at once (forumForget.ts: ban, sign-out, deletion) */
    setForumForget(opts.forum?.forget ? (uid) => void opts.forum!.forget!(uid).catch(() => {}) : null);
    /* chat: the Chat object's store, or the main database (moving the old table's lines over once) */
    if (opts.chat) this.chat = opts.chat;
    else {
      const core = new ChatCore(db.sql);
      if (!db.setting('chat-moved')) {
        core.importLines(legacyChatLines(db.sql));
        db.setSetting('chat-moved', String(Date.now()));
      }
      this.chat = localChatStore(core);
    }
    setChatPurge((uid) => void this.chat.purge(uid).catch(() => {}));
    flagAdmins(db.sql, opts.adminIds);
    this.groups = new Groups(db, {
      changed: (code, leader) => {
        const w = `grp:${code}`;
        if (leader && this.privWorlds.friends(w)) this.privWorlds.setFriends(w, false);
        if (this.privWorlds.has(w)) this.privSweep([w]);
      },
      mayFollow: (room, m, L) => {
        const user = m.userId !== null ? this.db.userById(m.userId) : null;
        const w = this.privWorlds.worldOf(room);
        if (w) return false;
        if (!user || L.userId === null) return true;
        return !this.db.sql.get('SELECT 1 FROM blocks WHERE (user_id = ? AND blocked_id = ?) OR (user_id = ? AND blocked_id = ?)', user.id, L.userId, L.userId, user.id);
      },
      seatedIn: (room, m) => {
        const gid = m.userId === null && m.key.startsWith('g:') ? m.key.slice(2) : '';
        return (opts.presence?.() ?? []).some((r) => (r.id === room || r.code === room) && (m.userId !== null ? r.users.includes(m.userId) : !!gid && !!r.gids?.includes(gid)));
      },
      /* the People sheet: where a member's group mates are, as they may see them (social.ts presenceInGroup) */
      membersAt: (viewerId, userIds) => {
        const viewer = (viewerId !== null ? this.db.userById(viewerId) : null) ?? null;
        const users = userIds.flatMap((id) => this.db.userById(id) ?? []);
        return presenceInGroup({ db: this.db, user: viewer, isAdmin: (u) => this.isAdmin(u), presence: () => opts.presence?.() ?? [], privMay: (code, v) => this.privMay(code, v) }, viewer, users);
      },
      /* (a group's Start: the room may be built after the answer, index.ts) */
      createRoom: (def, name, req) => opts.createRoom(def, name, req, { lazy: true }),
      /* a champion challenge for the group (leagueChallenge.ts) */
      challengeRoom: undefined,
      resolveMap: (id, userId) => this.mapFor(id, userId ?? null),
      publicRoom: (o) => opts.groups?.publicRoom(o) ?? null,
      /* a group's game hosted on the leader's computer is live while its host checks in */
      roomState: (id) => this.hosted.roomState(id) ?? opts.groups?.roomState(id) ?? null,
      switchMap: (room, def, by) => opts.groups?.switchMap?.(room, def, by) ?? false,
      setQueue: (room, queue) => opts.groups?.setQueue?.(room, queue) ?? false,
      setCoHosts: (room, keys) => opts.groups?.setCoHosts?.(room, keys) ?? false,
      setSettings: (room, patch) => opts.groups?.setSettings?.(room, patch) ?? null,
      hostedGame: (code, userId) => this.hosted.mineFor(code, userId),
    });
    this.hosted = new Hosted({
      userLite: (h) => this.userLite(h),
      seat: (group, key, room) => this.groups.seat(group, key, room),
      max: () => opts.maxHosted || HOSTED_LIMITS.maxGames,
      relay: () => !!opts.relayReady,
      sql: this.db.sql,
    });
    this.waiting = new Waiting({
      freshRoom: (o) => opts.waiting?.freshRoom(o) ?? null,
      busiest: () => opts.waiting?.busiest?.() ?? 0,
      /* (the Casual joiner, JOINER2_LIVE: World's joiner rooms, worker.ts) */
      joinerRoom: (o) => (opts.waiting?.joinerRoom ? opts.waiting.joinerRoom(o) : opts.waiting?.freshRoom({ region: o.region, queue: o.mode, n: o.n, wakers: o.wakers, hold: o.hold }) ?? null),
      joinerRooms: () => opts.waiting?.joinerRooms?.() ?? [],
      /* (a lone player the joiner's plan skipped: World's placeRefusals.ts) */
      planSkip: (region, why) => opts.waiting?.planSkip?.(region, why),
      playing: () => opts.waiting?.playing?.() ?? {},
      jSeat: (room) => opts.waiting?.jSeat?.(room) ?? null,
      /* (JOIN_DIRECT, shared/joinDirect.ts: the found answer's goto, World's jGoto) */
      jGoto: async (o) => (await opts.waiting?.jGoto?.(o)) ?? null,
      setting: () => this.db.setting('wait-room'),
      setSetting: (v, by) => {
        const was = this.db.setting('wait-room') ?? 'auto';
        this.db.setSetting('wait-room', v);
        if (by && was !== v) logStaff(this.db.sql, by, 'wait line', { kind: 'site', name: 'Waiting line' }, { before: was, after: v }, 'admin');
      },
      isAdmin: (u) => this.isAdmin(u),
      /* (Next game's refusals from World's own state: the Ranked queue, a group by its member key, guests too) */
      ...nextBarHook(() => this.ranked, () => this.groups),
      /* (the ranked summary by region: only while ranked is on, rankedLine.ts summary) */
      publicMore: () => { const rs = this.ranked?.summary(); const rsg = rs ? this.ranked.summaryGames() : null; return rs ? { rs, ...(rsg ? { rsg } : {}) } : null; },
    });
    /* (league game rooms: made like a cup match's, in the league's room region; their phase from the same reports) */
    this.playerLeagues = new PlayerLeagues(db, {
      createRoom: (def, name, region) => opts.createRoom(def, name, new Request('https://leagues.invalid/', { headers: { 'x-region': region } })),
      roomState: (code) => opts.cups?.roomState(code) ?? null,
      wake: (at) => opts.cups?.wake?.(at),
    });
    this.teams = new Teams(db, {
      createRoom: (def, name, req) => (opts.teams?.createRoom ? opts.teams.createRoom(def, name, req) : opts.createRoom(def, name, req)),
      roomState: (code) => opts.teams?.roomState(code) ?? null,
      presence: () => opts.presence?.() ?? [],
      isAdmin: (u) => this.isAdmin(u),
    });
    this.ranked = new RankedLine(db, {
      createRoom: (def, name, region) => opts.createRoom(def, name, new Request('https://ranked.invalid/', { headers: { 'x-region': region } })),
      regions: () => opts.boxRegions?.() ?? [],
      rankedBots: (region) => !!opts.rankedMatchIn?.(region),
      modesIn: (region) => !!opts.rankedModesIn?.(region),
      plainOtIn: (region) => !!opts.rankedOtIn?.(region),
      leadIn: (region) => !!opts.rankedLeadIn?.(region),
      roomNow: (code) => opts.rankedRoomNow?.(code) ?? null,
      roomClock: (code) => opts.rankedRoomClock?.(code) ?? null,
      casualOpen: (user) => !!opts.rankedCasualOpen?.(user),
      /* (P1b, shared/rankedBreak.ts: an overtime sub from the Casual joiner's pool) */
      subFor: (room, team, now, user) => this.waiting.jSubFor(room, team, now, user),
      subSent: (ticket, now) => this.waiting.jSubSent(ticket, now),
    });
  }

  /* ---------- live co-editing on shared drafts (cowork.ts, mapShares.ts) ---------- */
  /* tell the draft's live session (wherever it runs) about a change of access */
  readonly push = (doc: string, userId: number | null, role: DocRole | null) => {
    try {
      void Promise.resolve(this.opts.editAccess?.(doc, userId, role)).catch(() => {});
    } catch (e) {
      console.error('edit access', e);
    }
  };
  readonly draftAccess = {
    role: (doc: string, userId: number) => roleOn(this.db.sql, doc, userId),
    owner: (doc: string) => docOwner(this.db.sql, doc),
    /* (a draft with a link on counts: it opens in its live session, draftLinks.ts) */
    shared: (doc: string) => activeOn(this.db.sql, doc) + liveLinks(this.db.sql, doc),
    deleted: (doc: string) => {
      dropDocShares(this.db.sql, doc);
      dropOrphans(this.db.sql);
      this.push(doc, null, null);
    },
    edited: (doc: string, userId: number) => this.coEdited(doc, [userId]),
  };
  readonly coEdited = (doc: string, userIds: number[]) => {
    const fresh = markEdited(this.db.sql, doc, userIds);
    if (fresh.length) {}
  };
  /* a session opening on a shared draft: the person's role and the map, or why not */
  editOpen(doc: string, headers: Headers, key?: string | null) {
    return editOpen(this.db, doc, userFrom(this.db, headers), key);
  }
  /* a session's autosave over the draft; when it saved, why not (out of room: mapShares.ts EditSaved), or null.
     editors: accounts whose edits it holds; from: the session and who made the edits (mapShares.ts EditFrom) */
  editSave(doc: string, def: MapDef, editors: number[] = [], from: EditFrom = {}) {
    const at = editSave(this.db, doc, def, from);
    if (typeof at === 'number' && editors.length) this.coEdited(doc, editors);
    return at;
  }

  /* busy times (busy.ts): one sample of how many are online, every 5 minutes from a timer */
  /* refused payments held back from the phone, sent as one count once their hour is over (payRefused.ts; World's alarm,
     index.ts's timer, every 5 minutes) */
  /* communities: the members-on-this-week numbers, one bounded step (communities.ts activeStep; World's alarm at its
     5-minute mark, index.ts's timer), so no list read counts members */
  communitiesActive() {
    try {
      /* (and the words moderation kept of deleted accounts' posts, past their time: communityPosts.ts, hourly) */
      postRecordsStep(this.db.sql, Date.now());
      return activeStep(this.db.sql, Date.now());
    } catch (e) {
      console.error('communities active', e);
      return 0;
    }
  }

  /* privacy.ts: accounts whose undo window is over (World's alarm, index.ts's timer) */
  async sweepDeletions(now = Date.now()): Promise<number[]> {
    /* (sessions from before tokens were hashed: a batch at a time until none are left, db.ts hashOldSessions) */
    try {
      hashOldSessions(this.db.sql);
      /* and those past their time (db.ts pruneSessions, at most hourly) */
      pruneSessions(this.db.sql, now);
    } catch (e) {
      console.error('session hashing', e);
    }
    const gone: number[] = [];
    let held = 0;
    for (const id of dueDeletions(this.db, now)) {
      try {
        const u = this.db.userById(id);
        if (!u) continue;
        if ((await 'ok') !== 'ok') {
          held++;
          continue;
        }
        this.db.deleteUser(id);
        gone.push(id);
      } catch (e) {
        console.error('deletions', e);
      }
    }
    if (held) {
      console.error(`deletions: ${held} accounts kept for the next sweep, Plus billing could not be stopped`);
      
    }
    try {
      for (let k = 0; k < ERASE_SCAN_STEPS && eraseScanStep(this.db.sql) > 0; k++) await new Promise((r) => setTimeout(r, 0));
    } catch (e) {
      console.error('erase scan', e);
    }
    /* traffic rows of accounts already gone, once (traffic.ts trafficOrphanStep: a slice a sweep until done) */
    try {
      trafficOrphanStep(this.db.sql);
    } catch (e) {
      console.error('traffic clean-up', e);
    }
    return gone;
  }

  /* ---------- the forum Worker's questions (forumHome.ts) ---------- */
  forumWho(headers: Headers): WhoAnswer {
    return forumWhoOf(this.db, headers);
  }
  forumReport(r: ForumReport) {
    return forumReportIn(this.db, r);
  }
  forumLog(e: ForumLog) {
    return forumLogIn(this.db, e);
  }
  forumNotify(n: ForumNotify) {
    return forumNotifyIn(this.db, n);
  }
  forumUnnotify(u: ForumUnnotify) {
    return forumUnnotifyIn(this.db, u);
  }
  /* a player's forum numbers for their profile: kept a minute (a few hundred bytes a player), asked for at most
     1.5 s (no answer: null, the line goes without them); a failed ask is kept 30 s so a down forum isn't asked on
     every profile view */
  private statsKept = new Map<number, { v: { posts: number; thanks: number } | null; at: number }>();
  async forumStats(uid: number): Promise<{ posts: number; thanks: number } | null> {
    const now = Date.now();
    const k = this.statsKept.get(uid);
    if (k && now - k.at < (k.v ? 60_000 : 30_000)) return k.v;
    const v = await Promise.race([
      this.opts.forum!.stats!(uid).then((x) => ({ posts: Number(x.posts) || 0, thanks: Number(x.thanks) || 0 })),
      new Promise<null>((r) => setTimeout(() => r(null), 1500)),
    ]).catch(() => null);
    if (this.statsKept.size > 2000) this.statsKept.clear();
    this.statsKept.set(uid, { v, at: now });
    return v;
  }

  /* kept replays (replaysAll.ts): expired ones deleted, deleted accounts' lines taken out of chat files (World's
     alarm, index.ts's timer); nothing while REPLAYS_ALL_LIVE is off or no bucket is bound */
  replayStore(): ReplayStore | null {
    return null;
  }
  async replaysTick(now = Date.now()) {
    const store = this.replayStore();
    if (!store) return { swept: 0, scrubbed: 0 };
    try {
      return { swept: await sweepReplays(this.db.sql, store, now), scrubbed: await flushReplayScrub(this.db.sql, store) };
    } catch (e) {
      console.error('replays tick', e);
      return { swept: 0, scrubbed: 0 };
    }
  }

  /* deleted accounts the forum hasn't confirmed erasing yet (World's alarm, index.ts's timer) */
  async flushErase() {
    try {
      const r = await flushErase(this.db.sql, this.opts.forum ? (uid) => this.opts.forum!.erase(uid) : undefined);
      
      return r;
    } catch (e) {
      console.error('forum erase', e);
      return { sent: 0, left: -1, stuck: 0 };
    }
  }

  sampleBusy() {
    try {
      sampleBusy(this.db.sql, liveCounts({ db: this.db, user: null, isAdmin: (u) => this.isAdmin(u), presence: () => this.opts.presence?.() ?? [] }).online);
    } catch (e) {
      console.error('busy sample', e);
    }
    
  }

  isAdmin(u: UserRow) {
    return isAdminUser(u);
  }

  can(u: UserRow | null | undefined, power: 'maps' | 'moderate' | 'leagues' | 'admin' | 'staff') {
    return staffCan(this.db.sql, u, power);
  }

  /* from a game room (host.ts): a moderator's action there, made to last and logged; and cheating calls */
  roomStaff(a: RoomStaffAction) {
    return roomStaffAction({ db: this.db, can: (u, p) => this.can(u, p), kick: (id, why) => this.opts.kick?.(id, why) ?? false, mute: (id, until) => this.opts.mute?.(id, until) }, a);
  }
  roomCall(c: RoomCall) {
    return fileCall({ db: this.db, presence: () => this.opts.presence?.() ?? [], onSite: seenRecently }, c);
  }

  /* The saved rotation with any map that is no longer built in dropped, or null if none was ever saved. */
  savedRotation(): Rotation | null {
    const raw = this.db.setting(ROTATION_KEY);
    if (!raw) return null;
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return null;
    }
    const out = {} as Rotation;
    const fits = this.fitter();
    for (const q of QUEUES) {
      const list = parsed?.[q];
      out[q] = Array.isArray(list) ? list.filter((id): id is string => typeof id === 'string' && fits(q, id)) : [];
    }
    return out;
  }

  /* Whether a map may be in a queue's rotation: a built-in or published one of that queue's own kind (shared/maps poolOk;
     'any' takes every map but Duel's and OFM's). Published maps are looked up once per fitter. */
  private fitter() {
    const modes = new Map<string, PoolDef | null>();
    return (q: Queue, id: string) => {
      if (BUILTIN_BY_ID[id]) return fitsQueue(q, id);
      if (!isPublishedId(id)) return false;
      if (!modes.has(id)) {
        const row = this.db.mapMode(id);
        /* only public maps go in a rotation (mapVisibility.ts) */
        /* nor mini-game maps (shared/ballRules.ts): public games always collide and tag */
        let mini = !!row && isMiniGameMap({ collisions: (row.collisions ?? undefined) as MapDef['collisions'], tagging: row.tagging === 0 ? false : undefined });
        /* (hold time on: an OFM map, poolOk) */
        let hold: MapDef['holdWin'];
        /* nor maps with map balls (custom games only) */
        if (row && !mini) {
          try {
            const def = JSON.parse(this.db.mapById(id)?.def ?? '{}') as MapDef;
            mini = hasMapBalls(def);
            hold = def.holdWin;
          } catch {
            /* unreadable: left to the other checks */
          }
        }
        modes.set(id, row && row.visibility === 'public' && !mini ? { mode: row.mode as MapDef['mode'], gravity: row.gravity ?? undefined, holdWin: hold } : null);
      }
      return poolOk(q, id, modes.get(id));
    };
  }

  /* Published maps by id (built-in ones are skipped, the rooms have those); missing ones are left out, and so are
     unlisted and private ones: this loads the Quick Play rotation and tests, which play public maps only. */
  publishedDefs(ids: string[]): Record<string, MapDef> {
    const out: Record<string, MapDef> = {};
    for (const id of ids.slice(0, 200)) {
      if (BUILTIN_BY_ID[id] || !isPublishedId(id) || out[id]) continue;
      const row = this.db.mapById(id);
      if (row && row.visibility === 'public') out[id] = (MAP_PIN_ON ? this.pinnedForPlay(id) : null) ?? (JSON.parse(row.def) as MapDef);
    }
    for (const [id, editors] of editorsFor(this.db.sql, Object.keys(out))) out[id] = { ...out[id], editors } as MapDef;
    return out;
  }

  /* A map for a room: a published one with its credited co-editors (coEditors.ts), so games say "by Ann with Bo" */
  roomMap(id: string, who: UserRow | number | null): MapDef | null {
    const def = this.mapFor(id, who);
    const editors = def && isPublishedId(id) ? editorsFor(this.db.sql, [id]).get(id) : undefined;
    return def && editors ? ({ ...def, editors } as MapDef) : def;
  }

  /* Rotation versions (mapPins.ts): a map loaded for public play plays its pinned version, pinned now if it wasn't. */
  private pinnedForPlay(id: string): MapDef | null {
    try {
      pinCurrent(this.db, id);
      return pinnedDef(this.db, id);
    } catch (e) {
      console.error('map pin', e);
      return null;
    }
  }

  /* Pins follow the maps in public play (rotation, hot maps, trials): joined ones pinned, gone ones unpinned. At most
     once a minute unless forced (an admin changed the rotation or the trials). The first run is the migration. */
  private pinAt = 0;
  /* hide-online's last save time sent: the next is later even within one millisecond */
  private hideAt = 0;
  pinSync(force = false, rot?: Rotation | null) {
    if (!MAP_PIN_ON) return;
    const now = Date.now();
    if (!force && now - this.pinAt < 60_000) return;
    this.pinAt = now;
    try {
      const live = rot === undefined ? this.rotationNow() : rot;
      const ids = new Set<string>([...Object.values(live ?? {}).flat(), ...Object.values(testPool(this.db)).flat()]);
      /* (weekly rotation: the whole pool stays locked whatever week it is, and maps pinned in for a week too) */
      if (WEEKLY_ON) for (const id of pinnedIn(this.db, now)) ids.add(id);
      syncPins(this.db, [...ids].filter((id) => isPublishedId(id) && this.db.mapById(id)?.visibility === 'public'), now);
    } catch (e) {
      console.error('map pin sync', e);
    }
  }

  /* World's alarm: one step of the course ranking's background scoring (courseRecords.ts); true while courses wait */
  recordsStep(): boolean {
    return recordsStep(this.db, (id) => this.publicMap(id));
  }

  /* a map as public games and its records board see it: the pinned version when it has one (mapPins.ts) */
  publicMap(id: string): MapDef | null {
    const def = this.mapFor(id, null);
    return def && MAP_PIN_ON && isPublishedId(id) ? pinnedDef(this.db, id) ?? def : def;
  }

  /* The rotation Quick Play plays: the saved one (or the default where a queue has none) plus the hot maps of each
     mode (maptests.ts hotRotation; 'any' gets them all). With no hot maps, just the saved one (null: the default).
     Rooms read it when they open, so a hot map joins or leaves with the next new room. */
  liveRotation(): Rotation | null {
    const out = this.rotationNow();
    /* (rotation versions: pins follow it, mapPins.ts) */
    this.pinSync(false, out);
    /* weekly rotation (server/weeklyRotation.ts): this week's capture the flag maps; versions stay pinned for the pool */
    return WEEKLY_ON ? this.weekRotation(out) : out;
  }
  /* the whole rotation (the pool, hot maps added), for "In rotation" on the Maps page; versions follow it */
  rotationPool(): Rotation | null {
    const out = this.rotationNow();
    this.pinSync(false, out);
    return out;
  }
  /* The capture the flag pool the weekly rotation picks from: the queue's saved rotation (or the default), less hidden
     maps. Hot maps aren't in it: they join on top every week. */
  weekPool(): string[] {
    const saved = this.savedRotation();
    const hidden = this.hiddenMaps();
    return (saved?.ctf?.length ? saved.ctf : rotationFor('ctf')).filter((id) => !hidden.has(id));
  }
  /* `full` (saved or default per queue, hot maps on top) with the pool's capture the flag maps not on this week left out
     of 'ctf' and 'any', and maps pinned in for the week added. Every other queue, and every hot map, stays. Always a
     full object: rooms read null as the default rotation. */
  private weekRotation(full: Rotation | null): Rotation {
    const pool = this.weekPool();
    const fits = this.fitter();
    const week = thisWeek(this.db, pool, { fits: (id) => fits('ctf', id) });
    const on = new Set(week.maps), inPool = new Set(pool), hidden = this.hiddenMaps();
    const out = {} as Rotation;
    for (const q of QUEUES) {
      const list = full?.[q]?.length ? full[q] : rotationFor(q);
      if (q !== 'ctf' && q !== 'any') {
        out[q] = list;
        continue;
      }
      const kept = list.filter((id) => !hidden.has(id) && (!(inPool.has(id) || week.out.has(id)) || on.has(id)));
      out[q] = [...kept, ...[...week.pinned].filter((id) => !kept.includes(id) && !hidden.has(id))];
    }
    return out;
  }
  /* when this week's rotation ends (rooms read the rotation again then) */
  weekEnds(now = Date.now()) {
    return WEEKLY_ON ? weekStart(weekOf(now) + 1) : 0;
  }
  /* The rotation now, kept by World while nothing it's built from changes: dropped by any map write (MAP_ROWS_TAG:
     the saved rotation, visibility, hidden maps are all map routes) and by the hot maps' status writes
     (HOT_MAPS_TAG); 15 s at most, as the hot maps' order moves with their plays. Each time it comes out different,
     the pinned versions follow it at once (pinSync), so a room never opens a map whose version isn't pinned yet. */
  private lastRotation = '';
  private rotationNow(): Rotation | null {
    if (!this.db.hot) return this.rotationBuilt();
    return this.db.hot.get('rotationNow', 15_000, () => {
      const r = this.rotationBuilt();
      const k = JSON.stringify(r);
      if (k !== this.lastRotation) {
        this.lastRotation = k;
        this.pinSync(true, r);
      }
      return r;
    }, [MAP_ROWS_TAG, HOT_MAPS_TAG]);
  }
  private rotationBuilt(): Rotation | null {
    const saved = this.savedRotation();
    const hot = hotRotation(this.db);
    const all = Object.values(hot).flat();
    if (!all.length) return saved;
    const fits = this.fitter();
    const out = {} as Rotation;
    for (const q of QUEUES) {
      const base = saved?.[q]?.length ? saved[q] : rotationFor(q);
      const add = (q === 'any' ? all : (hot as Record<string, string[] | undefined>)[q] ?? []).filter((id) => !base.includes(id) && fits(q, id));
      out[q] = [...base, ...add];
    }
    return out;
  }

    
    /* in Quick Play's rotation now (saved, default or hot) */
  inRotation(id: string): boolean {
    const rot = this.rotationNow();
    return Object.values(rot ?? Object.fromEntries(QUEUES.map((q) => [q, rotationFor(q)]))).some((l) => (l as string[]).includes(id));
  }

  /* an approved nomination (mapNoms.ts, which pinned its version): into its mode's rotation and Any, as "Add to
     rotation" from the trials does, its trial marked added (the nomination sends its own notice) */
  private nominatedIn(id: string, queue: string, by: UserRow) {
    const db = this.db;
    const defaults = Object.fromEntries(QUEUES.map((q) => [q, rotationFor(q)])) as Rotation;
    const before = this.savedRotation();
    /* (an empty saved list means the default one) */
    const rotation = Object.fromEntries(QUEUES.map((q) => [q, before?.[q]?.length ? before[q] : defaults[q]])) as Rotation;
    for (const q of [queue, 'any'] as Queue[]) if (rotation[q] && !rotation[q].includes(id)) rotation[q] = [...rotation[q], id];
    db.setSetting(ROTATION_KEY, JSON.stringify(rotation));
    logStaff(db.sql, by, 'rotation', { kind: 'site', name: 'Quick Play rotation' }, rotationDiff(before ?? (Object.fromEntries(QUEUES.map((q) => [q, []])) as unknown as Rotation), rotation, QUEUE_LABEL, (x) => this.resolveMap(x)?.name ?? x));
    
    db.sql.run("UPDATE map_tests SET status = 'added', ended = ? WHERE map_id = ?", Date.now(), id);
    db.hot?.bump(HOT_MAPS_TAG);
    fillSlots(db);
    this.pinSync(true);
  }

  
  hiddenMaps(): Set<string> {
    return new Set([...this.hiddenSetting(), ...removedBuiltinIds(), ...offListIds(this.db.sql)]);
  }
  private hiddenSetting(): Set<string> {
    try {
      const v = JSON.parse(this.db.setting('hidden-maps') ?? '[]');
      return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
    } catch {
      return new Set();
    }
  }

  /* Maps as the Maps page lists them (the map, when it was added, its rating), in the order given. For favorites and
     map lists; missing maps are left out. */
  mapEntries(ids: string[], userId: number | null) {
    const ratings = ratingsFor(this.db, ids.filter((id) => BUILTIN_BY_ID[id] || isPublishedId(id)), userId);
    const out: Record<string, unknown>[] = [];
    /* a private map someone else saved before it went private is left out (mapVisibility.ts) */
    const may = this.mayOpenFor(userId);
    const hidden = this.unlisted();
    /* hidden and archived maps leave favorites and map lists too (the rows stay: they come back on restore) */
    const off = this.hiddenMaps();
    const editors = editorsFor(this.db.sql, ids.filter(isPublishedId));
    for (const id of ids) {
      if (!may(id) || off.has(id)) continue;
      if (BUILTIN_BY_ID[id]) {
        out.push({ ...BUILTIN_BY_ID[id], created: builtinAdded(id), builtin: true, ...(ratings.get(id) ?? emptyRating()) });
        continue;
      }
      const row = isPublishedId(id) ? (this.db.mapById(id) as { def: string; created: number; updated: number } | undefined) : undefined;
      if (row) out.push({ ...(JSON.parse(row.def) as MapDef), created: row.created, updated: row.updated, builtin: false, ...(ratings.get(id) ?? emptyRating()), ...(hidden.has(id) ? { visibility: hidden.get(id)!.visibility } : {}), ...(editors.has(id) ? { editors: editors.get(id) } : {}) });
    }
    return out;
  }

  /* who's asking, for map visibility: an account (or its id) and whether it's an admin */
  /* Kept map lists and votes. A vote or favorite changes only that map's numbers on a list (and the order only for
     VOTE_SORTS), so instead of dropping every kept list (4,000 votes an hour rebuilt them about every second: ~30
     statements, a sort and 100 KB of JSON each) it's noted here with a sequence number, and a list older than it gets
     that map's card fields (publicRating, from the same rankedFor) laid on when next read. Map writes other than votes
     and favorites still drop the lists (MAP_ROWS_TAG); plays and scores catch up by the TTL as before. */
  private listSeq = 0;
  private listDirty = new Map<string, number>();
  private listVoted(mapId: string) {
    this.listDirty.set(mapId, ++this.listSeq);
    /* (bounded: past 2,000 maps the lists are built again) */
    if (this.listDirty.size > 2000) {
      this.listDirty.clear();
      this.db.hot?.bump(MAP_ROWS_TAG);
    }
  }
  /* the guest list for this query, kept LIST_TTL from its build, with votes since laid on */
  private keptList(url: URL): KeptList {
    const hot = this.db.hot!;
    /* key on what the guest list is built from (sort, lite) only, never the raw query: a junk ?x= parameter must not
       make a fresh entry (each is ~100 KB; a flood of them would fill the cache). An unknown sort builds a 400, kept
       under its own key. */
    const sort = url.searchParams.get('sort');
    const key = `maps:${isMapSort(sort) ? sort : sort === null ? '' : 'bad'}:${url.searchParams.get('lite') === '1' ? 1 : 0}`;
    const build = (): KeptList => ({ ...this.mapsListText(url, null), at: Date.now(), seq: this.listSeq });
    const text = hot.get(key, LIST_TTL, build, [MAP_ROWS_TAG]);
    if (text.status !== 200 || text.seq === this.listSeq) return text;
    const ttl = text.at + LIST_TTL - Date.now();
    const keep = (t: KeptList) => (hot.put(key, t, Math.max(1, ttl), [MAP_ROWS_TAG]), t);
    let list = parsedLists.get(text);
    if (!list) parsedLists.set(text, (list = (JSON.parse(text.body) as { maps: ListedMap[] }).maps));
    const listed = new Set(list.map((m) => m.id));
    const ids = [...this.listDirty].filter(([id, n]) => n > text.seq && listed.has(id)).map(([id]) => id);
    if (!ids.length) return keep({ ...text, seq: this.listSeq });
    if (VOTE_SORTS.has(url.searchParams.get('sort') ?? '')) return keep({ ...build(), at: text.at });
    const live = rankedFor(this.db, ids, null);
    const maps = list.map((m) => {
      if (!live.has(m.id)) return m;
      const rest: ListedMap = { id: m.id };
      for (const [k, v] of Object.entries(m)) if (!RATING_KEYS.includes(k)) rest[k] = v;
      return { ...rest, ...publicRating(live.get(m.id)) };
    });
    const out: KeptList = { status: 200, body: JSON.stringify({ maps }), at: text.at, seq: this.listSeq };
    parsedLists.set(out, maps);
    return keep(out);
  }

  /* every published map that isn't public (mapVisibility.ts unlistedMaps, a walk of the maps index): profiles, history,
     recent plays and map lists filter by it on every request, so World keeps it while no map write lands (the visibility
     and maker writes are all map routes: MAP_WRITES drops MAP_ROWS_TAG), 30 s at most */
  private unlisted = (): Unlisted => (this.db.hot ? this.db.hot.get('unlisted', 30_000, () => unlistedMaps(this.db.sql), [MAP_ROWS_TAG]) : unlistedMaps(this.db.sql));
  /* openFilter on that copy */
  private mayOpenFor = (u: UserRow | number | null | undefined) => openFilter(this.db.sql, this.viewer(u), this.unlisted);

  viewer(u: UserRow | number | null | undefined): Viewer | null {
    const row = typeof u === 'number' ? this.db.userById(u) : u;
    return row ? { id: row.id, admin: this.isAdmin(row) } : null;
  }

  mapFor(id: string, who: UserRow | number | null): MapDef | null {
    if (isPublishedId(id) && !mayOpen(this.db.sql, id, this.viewer(who))) return null;
    /* the sandbox's showcase (every map piece) and, like a private map, your own drafts (d-…) when they're playable */
    if (id === SANDBOX_MAP.id) return SANDBOX_MAP;
    if (id === SANDBOX_GRAVITY_MAP.id) return SANDBOX_GRAVITY_MAP;
    /* the contraption showcases (shared/maps/contraptions.ts) */
    if (id === CONTRAPTIONS_MAP.id) return CONTRAPTIONS_MAP;
    if (id === CONTRAPTIONS_GRAVITY_MAP.id) return CONTRAPTIONS_GRAVITY_MAP;
    /* the sand and ball pit showcases (shared/maps/sandpit.ts) */
    if (id === SANDPIT_MAP.id) return SANDPIT_MAP;
    if (id === SANDPIT_GRAVITY_MAP.id) return SANDPIT_GRAVITY_MAP;
    /* the Sandbox's test lab (shared/maps/lab.ts) */
    if (LAB_BY_ID[id]) return LAB_BY_ID[id];
    /* generated maps (dailyGen.ts): the daily course, the weekly Gauntlet, the race track and arena, random courses.
       One of today's not decided yet is decided now (a short budget, else the fallback) so its board stays on it. */
    if (isGeneratedId(id)) {
      if (isSavedKind(id) && Object.values(todaysIds()).includes(id) && !chosen(this.db.sql, id)) {
        if (this.opts.daily) this.opts.daily();
        else ensureDaily(this.db, Date.now(), 6000, [id], true);
      }
      return generatedMap(this.db.sql, id);
    }
    if (/^d-[a-z0-9]{6,16}$/.test(id)) {
      const uid = typeof who === 'number' ? who : who?.id;
      const row = uid ? this.db.draftById(id, uid) : undefined;
      if (!row) return null;
      try {
        const def = { ...(JSON.parse(row.def) as MapDef), id, name: row.name || 'Untitled' };
        /* (drafts are saved with only their sides checked before the map gate: shared/mapGate.ts) */
        if (mapBodyProblem(def)) return null;
        parseMap(def);
        return def;
      } catch {
        return null;
      }
    }
    return this.resolveMap(id);
  }

  resolveMap(id: string): MapDef | null {
    if (BUILTIN_BY_ID[id]) return BUILTIN_BY_ID[id];
    if (!id.startsWith('u-')) return null;
    const row = this.db.mapById(id);
    return row ? (JSON.parse(row.def) as MapDef) : null;
  }

  /* Hangouts: what World's picker and join check share (world.ts PlaceHooks) */
  private placeHooks(net: string): Omit<PlaceHooks, 'create' | 'region'> {
    return {
      rooms: async () => this.opts.rooms(),
      proto: PROTOCOL_VERSION,
      seats: this.placeSeats,
      friends: this.shownFriends,
      net,
      /* (a copy's setup, room_configs in World's own storage: one read by key) */
      nameOf: (code) => {
        try {
          return this.db.sql.get<{ name: string }>('SELECT name FROM room_configs WHERE code = ?', code)?.name ?? null;
        } catch {
          return null;
        }
      },
      mapOf: (code) => this.placeMapOf(code),
      current: (code) => this.placeCurrent(code),
      gidsOf: this.placeGids(),
      priv: this.privCtx(),
    };
  }
  private goLimited(user: UserRow | null, net: string): boolean {
    if (limited(`hangout-net:${net}`, PLACE_NET_JOINS_MIN, limit('api.hangout-net.ms'))) return true;
    return user ? limited(`hangout-join:u${user.id}`, PLACE_JOINS_MIN, limit('api.hangout-join-u.ms')) : limited(`hangout-guest:${net}`, PLACE_GUEST_JOINS_MIN, limit('api.hangout-guest.ms'));
  }
  /* (b: the join's or door's body, for the Joiner settings it carries: home, regions) */
  private goHooks(req: Request, net: string, b?: Record<string, unknown>): PlaceHooks {
    return {
      ...this.placeHooks(net),
      create: async (def: MapDef, o?: { name?: string; runs?: 'cloud' }) => {
        if (limited(`room:${net}`, limit('api.room.count'), limit('api.room.ms'))) throw new Error('room limit');
        return this.opts.createRoom(def, o?.name ?? def.name, req, { hangout: true, ...(o?.runs ? { runs: o.runs } : {}) });
      },
      region: req.headers.get('x-region'),
      ...(() => {
        const w = whereOf(req.headers);
        const set = typeof b?.regions === 'string' && b.regions.length <= 60 ? b.regions.split(',').filter(isRegion) : [];
        if (w.picked || (b?.home === true && !set.length)) return {};
        return { pingTo: (r: string) => (isRegion(r) && (!set.length || set.includes(r)) ? estPing(w, r) : null) };
      })(),
    };
  }
  /* the browser ids of each room's guests, from World's room reports (worker.ts seats, presence): built once per call */
  private placeGids(): (code: string) => readonly string[] | undefined {
    let by: Map<string, readonly string[]> | null = null;
    return (code) => {
      by ??= new Map((this.opts.presence?.() ?? []).flatMap((r) => (r.code && r.gids?.length ? [[r.code, r.gids] as const] : [])));
      return by.get(code);
    };
  }
  /* a Hangout room's map id from its setup, when it is one (room_configs by key; the map is read only for those rows) */
  private placeMapOf(code: string): string | null {
    return this.db.sql.get<{ map: string | null }>("SELECT json_extract(def, '$.id') AS map FROM room_configs WHERE code = ? AND hangout = 1", code)?.map ?? null;
  }
  private placeNow = new Map<string, boolean>();
  private placeCurrent(code: string): boolean {
    const kept = this.placeNow.get(code);
    if (kept !== undefined) return kept;
    let ok = true;
    try {
      const r = this.db.sql.get<{ map: string | null; doors: string | null }>("SELECT json_extract(def, '$.id') AS map, json_extract(def, '$.doors') AS doors FROM room_configs WHERE code = ? AND hangout = 1", code);
      const want = r?.map ? PLACE_MAPS[r.map]?.doors : undefined;
      if (r?.doors && want) ok = ((JSON.parse(r.doors ?? '[]') as { id?: string }[]).map((d) => d.id).sort().join() === want.map((d) => d.id).sort().join());
    } catch {
      return true;
    }
    if (this.placeNow.size > 2000) this.placeNow.clear();
    this.placeNow.set(code, ok);
    return ok;
  }
  /* the Games list names a Hangouts place copy by World's name for it ("Skate rink 2"); its room reports "Hangout" until
     the room keeps its setup's name. Only copies World's record holds; off: the list as it is */
  private placeTitles(all: readonly RoomSummary[], list: RoomSummary[]): RoomSummary[] {
    if (!HANGOUTS_LIVE) return list;
    const h = this.placeHooks('');
    this.placeSeats.sync(all, PROTOCOL_VERSION, Date.now(), h.nameOf, h.gidsOf);
    return list.map((r) => {
      const c = r.code ? this.placeSeats.get(r.code) : undefined;
      return c ? { ...r, name: copyName(PLACE_BY_ID[c.place].name, c.n) } : r;
    });
  }
  /* World's join check for a Hangouts place copy (worker.ts match, before the room is placed): why a join by this code
     may not go in, or null (not a place copy, the switch off, or room for them: world.ts hangoutAdmit). gid: the page's
     browser id, forwarded by the edge. */
  async hangoutGate(code: string, headers: Headers, ip: string, o: { gid?: string | null } = {}): Promise<string | null> {
    if (!code) return null;
    try {
      const shut = undefined;
      
    } catch (e) {
      console.error('place join check failed', e instanceof Error ? e.message : String(e));
      return PLACE_BUSY_MSG;
    }
    if (!HANGOUTS_LIVE) return null;
    try {
      /* (World's private record first: a live private copy whose setup row is gone is still one, P7b) */
      if (!this.placeSeats.get(code) && !this.privWorlds.worldOf(code) && !PLACE_BY_MAP[this.placeMapOf(code) ?? '']) return null;
      const u = userFrom(this.db, headers);
      return await hangoutAdmit(this.db.sql, u, code, this.placeHooks(networkOf(ip) || 'none'), o.gid ?? undefined);
    } catch (e) {
      console.error('hangout join check failed', e instanceof Error ? e.message : String(e));
      return PLACE_BUSY_MSG;
    }
  }
  userLite(headers: Headers): UserLite | null {
    const u = userFrom(this.db, headers);
    if (!u) {
      /* rooms refuse a banned account with the reason */
      const b = bannedFrom(this.db, headers);
      return b ? { id: b.id, name: b.name, xp: 0, flair: null, banned: true } : null;
    }
    const owned = ownedIds(this.db, u.id), plus = isPlus(u);
    let st: { showDegree?: unknown; saveStats?: unknown } = {};
    try {
      st = JSON.parse(u.settings || '{}');
    } catch {}
    return {
      id: u.id, name: u.name, display: u.display_name || null, xp: u.xp, flair: wornFlair(u), cosmetics: cleanCosmetics(JSON.parse(u.cosmetics || '{}'), unlockLevel(u, levelForXp(u.xp)), owned), owned, plus, admin: this.isAdmin(u), unlockLevel: (prestigeOf(u) ? unlockLevel(u, levelForXp(u.xp)) : undefined), prestige: prestigeOf(u) || undefined,
      /* last week's board title (boardTitles.ts), unless they hide it (Settings showTitle) */
      board: titleShown(st as { showTitle?: unknown }) ? boardTitleOf(this.db.sql, u.id) : undefined,
      mod: this.can(u, 'moderate'), staff: rolesOf(this.db.sql, u.id).length > 0,
      hideDegree: st.showDegree === false, statsOff: st.saveStats === false, hideWatching: (st as { showWatching?: unknown }).showWatching === false,
      ...(choice(u, 'onlineWho') !== 'everyone' ? { hideOnline: true } : {}),
      mutedUntil: (u.muted_until ?? 0) > Date.now() ? u.muted_until : 0,
      /* privacy.ts: under 13: quick chat only, no voice (room.ts) */
      ...(isKid(u) ? { kid: true } : {}),
      /* the profile flag they picked (profileFlag.ts), for the Tab list */
      ...(flagOf(u) ? { flag: flagOf(u)! } : {}),
      /* chatGuard.ts: new accounts send no links, and whisper friends only for their first minutes */
      created: u.created,
      /* rating per ranked queue (fresh teams in public games mix by it, shared/remix.ts) */
      ratings: Object.fromEntries(this.db.sql.all<{ queue: string; rating: number }>('SELECT queue, rating FROM queue_ratings WHERE user_id = ?', u.id).map((r) => [r.queue, Math.round(r.rating)])),
      petLvs: undefined,
      petHappy: undefined,
      /* your color in games without teams (shared/ffaColors.ts): the pick (a free one or a Ball color you own) */
      ...ffaOf((st as { ffaColor?: unknown }).ffaColor, owned),
      /* their picked profile picture (shared/avatars.ts), shown small by their name (PlayerInfo.av) */
      ...(isAvatar((st as { avatar?: unknown }).avatar) ? { avatar: (st as { avatar: string }).avatar } : {}),
      /* friends (newest first, capped): new accounts whisper only them (chatGuard.ts), and voice connects friends
         directly, anyone else only through a relay (server/voice.ts voiceClose) */
      ...(() => { const f = this.db.sql.all<{ f: number }>('SELECT friend_id f FROM friends WHERE user_id = ? ORDER BY since DESC LIMIT ?', u.id, FRIENDS_TO_ROOMS).map((r) => r.f); return f.length ? { friends: f } : {}; })(),
      ...(() => { const b = ticketBlocks(this.db.sql, u.id, FRIENDS_TO_ROOMS); return b.length ? { blocks: b } : {}; })(),
    };
  }

  /* ---------- chat in games (chatGuard.ts) ---------- */
  /* the staff's guest chat setting: full chat, quick chat only, or no chat in public games */
  guestChat(): GuestChat {
    const v = this.db.setting(GUEST_CHAT_KEY);
    return isGuestChat(v) ? v : 'full';
  }
    /* a game auto-muted someone for repeated slurs: a line in the staff log (not public), by the word filter */
  autoMuteNote(n: AutoMuteNote) {
    const t = n.target;
    const u = t.userId !== null ? this.db.userById(t.userId) : undefined;
    const target = u ? { kind: 'user' as const, ref: u.name, name: u.name, userId: u.id } : { kind: 'room' as const, ref: String(n.room.id).slice(0, 80), name: String(t.name).slice(0, 40) };
    const map = String(n.room.map ?? '').slice(0, 60);
    logStaff(this.db.sql, { id: 0, admin: 0, name: 'Word filter' }, 'auto mute', target, {
      detail: [u ? '' : 'guest', 'for 2 min in that game, 3 slurs in 10 min'].filter(Boolean).join(', '),
      until: Number(n.until) || null, game: { name: map || (n.room.private ? 'a private game' : 'a public game'), ref: watchPath(n.room) },
    }, 'mod');
  }

  private publicUser(u: UserRow, tp?: ReturnType<typeof classicgameOf>) {
    const earned = this.db.flairsOf(u.id);
    const owned = ownedIds(this.db, u.id), plus = isPlus(u);
    const link = tp !== undefined ? tp : classicgameOf(this.db.sql, u.id);
    const thumbs = thumbsOf(this.db.sql, u.id);
    const queues = queueRanks(this.db, u.id);
    const ctf = queues.find((q) => q.queue === 'ctf');
    /* earned flairs, store flairs they own, and the Plus flair while a member */
    const flairs = [
      ...earned,
      ...this.db.sql.all<{ flair: string; earned: number }>("SELECT substr(item_id, 7) flair, at earned FROM owned_items WHERE user_id = ? AND item_id LIKE 'flair.%'", u.id),
      ...(plus ? [{ flair: 'plus', earned: u.plus_until }] : []),
    ].filter((f) => FLAIR_BY_ID[f.flair]);
    const level = levelForXp(u.xp);
    return {
      id: u.id, name: u.name, displayName: u.display_name || null, flair: wornFlair(u), xp: u.xp, level, plus,
      /* the profile flag they picked, or null (profileFlag.ts) */
      flag: flagOf(u),
      classicgame: ((t) => (t ? { id: t.id, name: t.name, verifiedName: t.verifiedName, verified: t.verified } : null))(link),
      ...(TP_LEGACY_LIVE ? { tpLegacy: undefined } : {}),
      levelXp: xpForLevel(level), nextLevelXp: xpForLevel(level + 1), created: u.created, flairs, bio: bioOf(u),
      /* times prestiged (prestige.ts) and thumbs-up from other players' end screens (thumbs.ts) */
      prestige: prestigeOf(u), thumbs,
      ...(({})),
      cosmetics: cleanCosmetics(JSON.parse(u.cosmetics || '{}'), unlockLevel(u, level), owned),
      google: !!u.google_sub,
      hasPassword: hasPasswordOf(u),
      /* Account shows Disconnect Google only when the account can still sign in without it (only sent with Google on) */
      ...(u.google_sub ? { canUnlinkGoogle: signsInWithoutGoogle(u, this.opts.googleClientId) } : {}),
      /* rated games: Elo, and the rolling win rate over the last 300 */
      rating: Math.round(u.rating ?? 1000),
      rated: u.rated ?? 0,
      /* tier and Rating board place (shared/ranks.ts); tier and rank are null before placement */
      rank: ctf ? { rating: ctf.rating, rated: ctf.rated, tier: ctf.tier, rank: ctf.rank, queue: ctf.queue } : rankInfo(this.db, u.id, 'ctf'),
      rolling: this.db.rolling(u.id),
      /* each ranked queue: rating, tier, board place and its own rolling record (ranks.ts) */
      queues,
      /* retired (nothing is limited or numbered any more): always empty, kept for old clients */
    };
  }

  
  async handle(req: Request, ip: string): Promise<Response> {
    /* a region ping (lib/regionPing.ts; on Node every region is here) */
    if (new URL(req.url).pathname === '/api/ping') return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
    /* the API runs in one place, so this per-network limit is exact */
    if (ip && limited(`api:${networkOf(ip)}`, limit('api.api.count'), limit('api.api.ms'))) return json(429, { error: 'Too many requests. Slow down a little.' });
    /* a body: its route's cap, by its length before any of it is read and counted while
       read, then held as bytes for the route; past World's database line a bulk write is refused unread (dbGuard.ts, F-3) */
    let release = () => {};
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const p = new URL(req.url).pathname;
      if (isBulkWrite(req.method, p) && dbLevel(this.dbBytes()) === 'full') {
        void req.body?.cancel().catch(() => {});
        return dbFull();
      }
      /* (its network's share keyed as the site Worker's API_LIMIT keys it: networkOf the address) */
      const capped = await capBody(req, p, { ip });
      if (capped instanceof Response) return capped;
      req = capped.req;
      release = capped.release;
      const gate = await pagePostGate(this.db.sql, req, p);
      if (gate instanceof Response) {
        release();
        return gate;
      }
      if (gate) req = gate;
    }
    try {
      /* a guest answer the Worker's edge cache keeps (its refills come without a cookie): World keeps one copy too, so
         misses from many data centers within worldTtl cost one build (edgeCache.ts) */
      const e2 = this.db.hot && req.method === 'GET' && !tokenFrom(req.headers) ? edgeCopy(req) : null;
      if (e2) {
        const kept = this.db.hot!.peek<{ body: string; type: string; cc: string | null }>(e2.key);
        if (kept) return new Response(kept.body, { status: 200, headers: { 'content-type': kept.type, ...(kept.cc ? { 'cache-control': kept.cc } : {}) } });
      }
      /* (VOICE_CALLS, read on every request: off ends every call at once and the social poll says so, calls.ts) */
      callSwitch(this.db.sql, this.opts.callsOn?.() ?? true);
      const res = await this.route(req, ip);
      if (e2 && res.status === 200 && this.db.hot) {
        const body = await res.text();
        const type = res.headers.get('content-type') ?? 'application/json', cc = res.headers.get('cache-control');
        /* a player's pages also go when their next game is saved (records.ts bumps userTag) */
        const who = /^\/api\/(?:profile|rank|bio|claps|history)\/([^/]+)/.exec(new URL(req.url).pathname)?.[1];
        const uid = who ? this.db.sql.get<{ id: number }>('SELECT id FROM users WHERE name = ?', safeDecode(who))?.id : undefined;
        this.db.hot.put(e2.key, { body, type, cc }, e2.ttl, uid ? [...e2.tags, userTag(uid)] : e2.tags);
        return new Response(body, { status: 200, headers: res.headers });
      }
      /* a write that can change the map list: World's cached copies of it go (hotCache.ts) */
      if (this.db.hot && req.method !== 'GET' && req.method !== 'HEAD') {
        const p = new URL(req.url).pathname;
        /* (a run's start or try changes no guest answer but the counts and board, which their 30 s cover) */
        if (p.startsWith('/api/adventures') && !isRunPath(p)) this.db.hot.bump(ADVENTURES_TAG);
        if (MAP_WRITES.test(p)) {
          this.db.hot.bump(MAPS_TAG);
          if (!ROW_KEEPS.test(p)) this.db.hot.bump(MAP_ROWS_TAG);
          /* a vote or favorite: the kept map lists patch that map's numbers when next read (keptList) */
          else if (res.ok) this.listVoted(safeDecode(p.split('/')[3]));
        }
      }
      return res;
    } catch (e) {
      /* a body over its cap (body below): refused in plain words, not counted as a server error */
      if (e instanceof TooLarge) return json(413, { error: e.message });
      
      console.error(e);
      return json(500, { error: 'Server error.' });
    } finally {
      /* (the body's share of this isolate's budget, bodyCap.ts HELD_MAX) */
      release();
    }
  }

  /* World's database size now (dbGuard.ts), null when unknown */
  dbBytes(): number | null {
    try {
      const b = this.opts.dbBytes?.();
      return typeof b === 'number' && Number.isFinite(b) && b >= 0 ? b : null;
    } catch {
      return null;
    }
  }

  /* a request's JSON body, `max` bytes at most (map endpoints: MAP_BODY_MAX, shared/mapLimits.ts): refused by its
     declared length before any of it is read, and read with a cap otherwise, so an oversized body never sits in World's
     memory whole */
  private async body(req: Request, max = 400_000): Promise<any> {
    const text = await readCapped(req, max, () => new TooLarge(max));
    try {
      return JSON.parse(text || '{}');
    } catch {
      return {};
    }
  }

  private async route(req: Request, ip: string): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname;
    const method = req.method;
    const db = this.db;
    const secure = this.opts.secureCookies;
    /* a state-changing call with the session cookie from another site */
    const foreign = originRefusal(req, this.opts.allowedOrigins);
    if (foreign) return json(403, { error: foreign });
    /* sign-in calls take JSON only (originCheck.ts signInTypeRefusal: no form or text/plain post from another site) */
    const notJson = signInTypeRefusal(req);
    if (notJson) return json(415, { error: notJson });
    const signedIn = path.startsWith('/api/') ? userFrom(db, req.headers) : null;
    const user = signedIn;
    /* the country an account uses the site from (whereStats.ts; the Worker's x-cc, never the IP); not under 13 */
    if (user) {}
    if (ip && path.startsWith('/api/')) seenIp(db.sql, user ? `u:${user.id}` : guestKey(url.searchParams.get('g')), ip);
    /* a banned network can't sign in or make an account */
    if (method === 'POST' && (path === '/api/login' || path === '/api/register' || path === '/api/google' || path === '/api/desktop/claim') && ipBan(db.sql, ip)) return json(403, { error: IP_BANNED_MSG });
    /* privacy.ts: accounts under 13 (no typed chat, voice or purchases), hidden profiles */
    if (path.startsWith('/api/')) {
      const badType = await bodyTypeRefusal(req, path);
      if (badType) return json(400, { error: badType });
      /* (whether you're staff only matters for a hidden profile: asked then, not on every call) */
      const no = await privacyRefusal(db, user, req, path, () => this.can(user, 'moderate'));
      if (no) return json(no.status, { error: no.error });
      const p = await privacyRoute({ db, user, limited, secure, forumExport: this.opts.forum ? (uid) => this.opts.forum!.export(uid) : undefined, replayChatExport: undefined }, req, path);
      if (p) return p;
      /* profile flags (profileFlag.ts) */
      const fl = await flagRoute(db, user, req, path);
      if (fl) return fl;
    }
    /* voice relay credentials only for someone in a game or a group now */
    if (path === '/api/voice/ice' && method === 'GET') {
      const seat = this.voiceSeatRefusal(user, url, ip);
      if (seat) return json(200, seat);
    }
    
    const keys = undefined;
    if (keys) return keys;
    
    
    if (path === '/api/status' && method === 'GET') return STATUS_LIVE && this.opts.status ? statusResponse(await this.opts.status.read()) : json(404, { error: 'Not found.' });
    if (path === '/api/health' && method === 'GET') return healthResponse(true, this.opts.build ?? null);
    if (path === '/api/status/deploy' && method === 'POST') {
      if (limited(`deploy-key:${networkOf(ip)}`, limit('api.deploy-key.count'), limit('api.deploy-key.ms'))) return json(429, { error: 'Too many tries. Wait a few minutes.' });
      if (!(await keyOk(req.headers.get('x-deploy-key'), this.opts.deployKey))) return json(403, { error: 'Deploy key only.' });
      const b = await this.body(req, 2000);
      if (typeof b.ok !== 'boolean') return json(400, { error: 'ok must be true or false.' });
      return json(200, (await this.opts.status?.deploy(b.ok, typeof b.why === 'string' ? b.why : '', typeof b.build === 'string' ? b.build : '')) ?? { ok: false });
    }
    
    
    
    
    
    
    
    
    
    
    
    
    
    
    
    
    
    
    
    
    
    
    
    
    
    
    
    
    
    
    
    
    if (path.startsWith('/api/desktop/')) return (await desktopRoute({ db, user, secure, ip, googleClientId: this.opts.googleClientId }, req, path, url)) ?? json(404, { error: 'Not found.' });
    
    if (path.startsWith('/api/loadouts')) return json(404, { error: 'Not found.' });
    if (path.startsWith('/api/drafts')) return (await draftsRoute(db, user, req, path, this.draftAccess)) ?? json(404, { error: 'Not found.' });
    /* collaborators (mapShares.ts) and My maps folders and trash (mapFiles.ts) */
    if (path.startsWith('/api/shares/')) return (await sharesRoute({ db, user, push: this.push, edited: this.coEdited }, req, path)) ?? json(404, { error: 'Not found.' });
    /* sharing a draft by link (draftLinks.ts) */
    if (path.startsWith('/api/draft-links/')) {
      const drop = (doc: string, kind: LinkKind, guestsOnly: boolean, msg: string) => void Promise.resolve(this.opts.editLink?.(doc, kind, guestsOnly, msg)).catch(() => {});
      return (await draftLinksRoute({ db, user, ip, drop, push: this.push }, req, path)) ?? json(404, { error: 'Not found.' });
    }
    if (path === '/api/files' || path.startsWith('/api/files/')) {
      const setVis = (id: string, vis: MapVisibility, by: UserRow) => setVisibility({ db, user, isAdmin: (u) => this.isAdmin(u), onPublic: (mid, name, author) => this.announceMap(mid, name, author) }, id, vis, by);
      return (await filesRoute({ db, user, push: this.push, setVisibility: setVis }, req, path)) ?? json(404, { error: 'Not found.' });
    }
    if (path === '/api/classicgame/legacy' || path.startsWith('/api/classicgame/legacy/')) return json(404, { error: 'Not found.' });
    if (path === '/api/classicgame' || path.startsWith('/api/classicgame/')) return (await classicgameRoute({ db, user }, req, path)) ?? json(404, { error: 'Not found.' });
    
    if (path.startsWith('/api/history/')) return (await historyRoute({ db, user, mayOpen: this.mayOpenFor(user) }, req, path, url)) ?? json(404, { error: 'Not found.' });
    /* teammates, rivals and head-to-head records (pairStats.ts, shared/pairStatsLive.ts): both routes PAIR_LIMIT a
       minute together, per account or per network signed out */
    if (path.startsWith('/api/pairs/') || path.startsWith('/api/compare/')) return pairRoute({ db, user, over: () => limited(`pairs:${user ? `u${user.id}` : networkOf(ip) || 'none'}`, PAIR_LIMIT, limit('api.pairs-networkOf-ip-none.ms')) }, req, path) ?? json(404, { error: 'Not found.' });
    /* Recently played (recentPlays.ts, shared/progressLive.ts): your last games' maps */
    /* free leaves left today, for the leave question (leaveLoss.ts) */
    if (path === '/api/leaves') return leavesRoute(db, user, req, path) ?? json(404, { error: 'Not found.' });
    if (PROGRESS_LIVE && path === '/api/recent') return (await recentRoute({ db, user, mayOpen: this.mayOpenFor(user) }, req, path)) ?? json(404, { error: 'Not found.' });
    
    
    
    if (path.startsWith('/api/records/')) return (await recordsRoute({ db, user, mapFor: (id) => this.publicMap(id) }, req, path, url)) ?? json(404, { error: 'Not found.' });
    if (path.startsWith('/api/course/')) return (await courseRoute({ db, user, mapFor: (id) => this.publicMap(id), staff: (u) => this.isAdmin(u) || this.can(u, 'moderate') }, req, path, url)) ?? json(404, { error: 'Not found.' });
    /* adventures: courses linked into a map (adventures.ts; 404 while ADVENTURE_LIVE is off) */
    if (path === '/api/adventures' || path.startsWith('/api/adventures/')) {
      const builtin = (id: string) => (!isPublishedId(id) && courseLevel(id) !== undefined ? this.mapFor(id, null) : null);
      /* (runs and tries: adventureRuns.ts, the replay the helpers Worker's, as verified runs) */
      if (isRunPath(path)) {
        const verify = this.opts.soloVerify ?? (async () => ({ ok: false as const, code: 'engine', why: 'The checker is not ready.', ms: 0 }));
        return (await adventureRunsRoute({ db, user, ip, staff: (u) => this.isAdmin(u) || this.can(u, 'moderate'), builtin, verify }, req, path)) ?? json(404, { error: 'Not found.' });
      }
      return (await adventuresRoute({ db, user, ip, staff: (u) => this.isAdmin(u) || this.can(u, 'moderate'), builtin }, req, path, url)) ?? json(404, { error: 'Not found.' });
    }
    /* verified solo runs: the run token and the replay (soloRuns.ts, behind SOLO_VERIFY_LIVE) */
    if (path.startsWith('/api/solo/')) {
      const verify = this.opts.soloVerify ?? (async () => ({ ok: false as const, code: 'engine', why: 'The checker is not ready.', ms: 0 }));
      /* (a maker's clear run, clearFirst.ts: the map the page sent, checked and cleaned exactly as publishing does) */
      const clearDef = (raw: unknown, u: UserRow): MapDef | null => {
        const d = raw as MapDef;
        if (!d || typeof d !== 'object' || mapBodyProblem(d) || validateMap(d).length) return null;
        return this.cleanPublished(d, typeof d.id === 'string' && d.id.startsWith('u-') ? d.id : 'probe', u.name);
      };
      return (await soloRoute({ db, user, ip, on: this.opts.soloOn ?? false, mapFor: (id) => this.publicMap(id), verify, isAdmin: (u) => this.isAdmin(u), clearOn: firstOn(), clearDef }, req, path)) ?? json(404, { error: 'Not found.' });
    }
    if (path.startsWith('/api/runs/')) return (await runsRoute({ db, user, mapFor: (id) => this.publicMap(id), isAdmin: (u) => this.isAdmin(u) }, req, path, url)) ?? json(404, { error: 'Not found.' });
    if (path.startsWith('/api/match/') || path.startsWith('/api/stats/')) return matchStatsRoute({ db, user, mayOpen: this.mayOpenFor(user) }, req, path, url) ?? json(404, { error: 'Not found.' });
    if (path === '/api/leaders/awards') return (await leaderAwardsRoute({ db }, req, path)) ?? json(404, { error: 'Not found.' });
    /* staff mark a course cleared or not (clearFirst.ts) */
    if (path.endsWith('/clear-mark')) {
      const r = await clearMarkRoute({ db, user, staff: (u) => this.isAdmin(u) || this.can(u, 'maps') }, req, path);
      if (r) return r;
    }
    const visPath = await visibilityRoute({ db, user, isAdmin: (u) => this.isAdmin(u), onPublic: (id, name, author) => this.announceMap(id, name, author) }, req, path);
    if (visPath) return visPath;
    const delPath = await mapDeleteRoute({ db, user, staff: (u) => this.can(u, 'maps') || this.can(u, 'moderate'), isAdmin: (u) => this.isAdmin(u), limited }, req, path);
    if (delPath) return delPath;
    /* (the id as the routes below read it, decoded, so this check and they mean the same map) */
    const mapSeg = /^\/api\/maps\/([^/]+)(?:\/|$)/.exec(path);
    const mapSegId = mapSeg ? decodeParam(mapSeg[1]) : null;
    if (mapSeg && mapSegId === null) return json(400, { error: 'That map id is not valid.' });
    const perMap = mapSegId?.startsWith('u-') ? mapSeg : null;
    const perMapId = perMap ? mapSegId : null;
    if (perMap && !(user && this.isAdmin(user)) && deletionOf(db.sql, perMapId!)) return json(410, { error: DELETED_MSG, deleted: true });
    if (perMap && !/\/(versions|author)(\/|$)/.test(path) && !(method === 'DELETE' && path === `/api/maps/${perMap[1]}`)) {
      const id = perMapId!;
      if (visibilityOf(db.sql, id) === 'private' && !mayOpen(db.sql, id, this.viewer(user))) return json(403, { error: 'This map is private.', private: true });
    }
    if (/^\/api\/maps\/[^/]+\/report$/.test(path)) return (await mapReportsRoute({ db, user, /* map editors handle map reports */ isAdmin: (u) => this.can(u, 'maps'), mapName: (id) => (id.startsWith('adv:') ? adventureReportName(db.sql, id) : this.mapFor(id, user)?.name ?? null), images: (id) => liveImages(db.sql, imageIdsOf(this.mapFor(id, user)?.art)) }, req, path)) ?? json(404, { error: 'Not found.' });
    /* rotation versions: map editors promote one (mapPins.ts) */
    if (MAP_PIN_ON && /^\/api\/maps\/u-[^/]+\/pin$/.test(path)) return (await mapPinRoute({ db, user, canMaps: (u) => this.can(u, 'maps') }, req, path)) ?? json(404, { error: 'Not found.' });
    /* the weekly rotation: this week, next week and when each map is back (weeklyRotation.ts) */
    if (path === '/api/rotation/week') {
      const fits = this.fitter();
      return (
        (await weekRoute({
          db, user, canMaps: (u) => this.can(u, 'maps'), pool: () => this.weekPool(), fits: (id) => fits('ctf', id), changed: () => this.pinSync(true),
          info: (id) => {
            const d = this.resolveMap(id);
            /* (a removed built-in map never shows: builtinRemoved.ts) */
            return d && !isRemovedBuiltin(id) ? { name: d.name, author: d.author || undefined, editors: editorsFor(db.sql, [id]).get(id), mode: d.mode } : null;
          },
        }, req, path)) ?? json(405, { error: 'GET or POST.' })
      );
    }
    /* nominations for the rotation (mapNoms.ts, behind GROUP_NOM_ON) */
    if (GROUP_NOM_ON && (/^\/api\/maps\/u-[^/]+\/nominate$/.test(path))) {
      return (await nomRoute({ db, user, canMaps: (u) => this.can(u, 'maps'), inRotation: (id) => this.inRotation(id), addToRotation: (id, q, by) => this.nominatedIn(id, q, by) }, req, path)) ?? json(404, { error: 'Not found.' });
    }
    if (/^\/api\/maps\/[^/]+\/(versions|author)(\/|$)/.test(path)) return (await mapVersionsRoute({ db, user, isAdmin: (u) => this.isAdmin(u) }, req, path)) ?? json(404, { error: 'Not found.' });
    
    /* shared replays, public links (replayShares.ts) */
    if (path === '/api/shared-replays' || path.startsWith('/api/shared-replays/')) return (await replaySharesRoute({ db, user, ip }, req, path)) ?? json(404, { error: 'Not found.' });
    
    
    if (isFeedbackPath(path)) return (await feedbackRoute({ db, user, ip }, req, path, url)) ?? json(404, { error: 'Not found.' });
    /* photos in map art (mapImages.ts) */
    if (path === '/api/map-images' || path.startsWith('/api/map-images/')) return (await mapImagesRoute({ db, user, ip, mapName: (id) => this.mapFor(id, user)?.name ?? null }, req, path, url)) ?? json(404, { error: 'Not found.' });
    if (path === '/api/map-overrides') {
      /* map editors edit built-in maps */
      const r = await mapOverridesRoute({ sql: db.sql, user, isAdmin: (u) => this.can(u, 'maps') }, req, path);
      if (r) return r;
    }
    /* the editor's player stamps (stamps.ts); map editors and moderators take shared ones off Community */
    if (path === '/api/stamps' || path.startsWith('/api/stamps/')) return (await stampsRoute({ db, user, ip, isStaff: (u) => this.can(u, 'maps') || this.can(u, 'moderate') }, req, path, url))!;
    /* the editor's own map templates (mapTemplates.ts): private starting copies */
    if (path === '/api/templates' || path.startsWith('/api/templates/')) return (await templatesRoute(db, user, req, path))!;
    const lists = await listsRoute(
      {
        db, user, ip,
        mapExists: (id) => !!BUILTIN_BY_ID[id] || (isPublishedId(id) && !!db.mapMode(id) && mayOpen(db.sql, id, this.viewer(user))),
        entries: (ids, uid) => this.mapEntries(ids, uid), def: (id) => this.mapFor(id, user),
        canSee: ((may, hide: () => Set<string>) => {
          let off: Set<string> | null = null;
          return (id: string) => may(id) && !(off ??= hide()).has(id);
        })(this.mayOpenFor(user), () => this.hiddenMaps()),
      },
      req, path, url,
    );
    if (lists) return lists;
    const presence = () => this.opts.presence?.() ?? [];
    const isAdmin = (u: UserRow) => this.isAdmin(u);
    /* the combined poll (shared/pulse.ts). On Cloudflare the Worker answers it (presence.ts, its caches) and only
       comes here without the presence objects; on Node this is it. */
    if (path === '/api/pulse' && method === 'GET') {
      const q = url.searchParams;
      const out: PulseData = {};
      if (q.get('touch') === '1') Object.assign(out, pulsePresence({ db, user, isAdmin, presence }, req, url));
      const chatRev = q.get('chat');
      if (chatRev !== null) {
        /* (none while global chat is off or for an account under 13: chat.ts noChatFor) */
        const l = noChatFor(db.sql, user) ? { rev: NO_CHAT.rev, lines: [] } : await this.chat.list();
        out.chat = l.rev === chatRev ? { rev: l.rev, same: true } : { rev: l.rev, messages: l.lines.map(publicMessage) };
      }
      const lists = (q.get('lists') ?? '').split(',');
      /* (only games with someone in them: shared/gamesShown.ts) */
      if (lists.includes('rooms')) out.rooms = gamesShown(this.publicRooms(await this.opts.rooms()));
      if (lists.includes('groups')) {
        out.groups = this.groups.list();
        out.groupsTotal = this.groups.totals();
      }
      if (lists.includes('wait')) out.wait = this.waiting.publicView();
      return json(200, out);
    }
    
    
    /* finishing the tutorial: the Graduate flair and 100 credits, once per account (the tutorial runs in the browser,
       so this only trusts the claim; the reward is small and can't repeat) */
    if (path === '/api/tutorial/complete' && method === 'POST') {
      if (!user) return json(401, { error: 'Sign in to claim it.' });
      const newFlair = grantFlair(db, user.id, 'square');
      const credits = changeCredits(db, user.id, 100, 'tutorial', `tutorial:${user.id}`) ?? 0;
      return json(200, { flair: newFlair ? 'square' : null, credits });
    }
    if (path === '/api/activity' && method === 'GET') return json(200, { rows: recentActivity(db, 30, Date.now(), this.unlisted()) });
    /* public site numbers for Home (sitestats.ts) */
    if (path === '/api/stats' && method === 'GET') return json(200, siteStats(db, liveCounts({ db, user, isAdmin, presence }), this.hiddenMaps()));
    if (path === '/api/hello') return (await trafficRoute({ db, user, isAdmin, ip, secure }, req, path, url)) ?? json(404, { error: 'Not found.' });
    
    
    
    const linksR = await ipLinksRoute({ db, user, ip }, req, path, url);
    if (linksR) return linksR;
    const countsR = playerCountsRoute({ db, user }, req, path);
    if (countsR) return countsR;
    const kitR = undefined;
    
    const viewR = undefined;
    
    const staffR = await staffRoute({ db, user, presence, onSite: seenRecently }, req, path, url);
    if (staffR) return staffR;
    /* socialRoute's isAdmin only gates message reports, which moderators handle */
    const social = await socialRoute({ db, user, isAdmin: (u) => this.can(u, 'moderate'), presence, chatLive: (ids) => this.chat.live(ids), groupOf: (id) => this.groups.groupOfUser(id), privMay: (code, viewer) => this.privMay(code, viewer), privPeople: (a, b, block) => this.privPeople(a, b, block), voiceBlock: (a, b, on) => void this.opts.voiceBlock?.(a.id, b.id, on) }, req, path, url);
    if (social) return social;
    const group = await this.groups.route(req, path, url, user, ip);
    if (group) return group;
    const hosted = await this.hosted.route(req, path, user, ip, req.headers.get('x-region') ?? 'wnam');
    if (hosted) return hosted;
    /* communities (communities.ts; nothing answers while COMMUNITIES_ON is off) */
    const communities = await communitiesRoute({ db, user, ip, presence, isAdmin: (u) => this.can(u, 'moderate') }, req, path, url);
    if (communities) return communities;
    /* clans (clans.ts; nothing answers while CLANS_ON is off) */
    const clans = await clansRoute({ db, user, ip, presence, isAdmin: (u) => this.can(u, 'moderate') }, req, path, url);
    if (clans) return clans;
    const teams = await this.teams.route(req, path, user, ip);
    if (teams) return teams;
    const ranked = this.ranked.live ? await this.ranked.route(req, path, user, ip, whereOf(req.headers)) : null;
    if (ranked) return ranked;
    const wait = await this.waiting.route(req, path, url, user, ip, () => this.ranked.pollFor(user, url));
    if (wait) return wait;
    const leagues = await this.playerLeagues.route(req, path, user, req.headers.get('x-region') ?? 'wnam');
    if (leagues) return leagues;
    const busy = busyRoute(db.sql, req, url, () => liveCounts({ db, user, isAdmin, presence }).online);
    if (busy) return busy;
    /* chatRoute's isAdmin only gates deleting a message, which moderators do */
    const chat = await chatRoute({ db, user, isAdmin: (u) => this.can(u, 'moderate'), store: this.chat }, req, path, url);
    if (chat) return chat;
    /* profile bios (bio.ts) */
    const bio = await bioRoute(db, user, req, path);
    if (bio) return bio;
    const wall = undefined;
    
    const mod = await moderationRoute(
      /* (a ban also ends the account's bot API sockets) */
      { db, user, isAdmin, can: (u, p) => this.can(u, p), presence, kick: (id, why) => (why === 'ban' && this.opts.botDrop?.({ user: id }), this.opts.kick?.(id, why) ?? false), mute: (id, until) => this.opts.mute?.(id, until), ip },
      req, path, url,
    );
    if (mod) return mod;

    if (path === '/healthz') return json(200, { ok: true, ...(await this.opts.health?.()) });

    if (path === '/api/me' && method === 'GET') {
      if (!user && bannedFrom(db, req.headers)) return json(200, { user: null, banned: true });
      const tp = user ? classicgameOf(db.sql, user.id) : null;
      if (TP_LEGACY_LIVE && user) {}
      if (user) {}
      return json(200, {
        user: user
          ? { ...this.publicUser(user, tp), ...flagHint(user), settings: JSON.parse(user.settings || '{}'), admin: this.isAdmin(user), unlockAll: false, staff: staffMe(db.sql, user), nameChangeAt: (user.name_changed ?? 0) ? user.name_changed + NAME_CHANGE_MS : 0,   ...wallet(db, user), plusUntil: user.plus_until ?? 0, mutedUntil: (user.muted_until ?? 0) > Date.now() ? user.muted_until : 0, /* the nav's Rested chip shows from then (ms; 0 = not rested) */ restedFrom: restedFrom(user), /* privacy.ts: the age question, a kid account, deletion's undo window */ ...meExtras(user),   welcome: undefined }
          : null,
      });
    }
    
    
    const pickPath = /^\/api\/admin\/maps\/([^/]+)\/feature$/.exec(path);
    if (pickPath && method === 'POST') {
      if (!user || !this.can(user, 'maps')) return json(403, { error: 'Map editors only.' });
      const id = decodeParam(pickPath[1]);
      if (id === null) return json(400, { error: 'That map id is not valid.' });
      if (!BUILTIN_BY_ID[id] && !(isPublishedId(id) && db.mapMode(id))) return json(404, { error: 'No such map.' });
      const b = await this.body(req);
      if (b.featured !== false && visibilityOf(db.sql, id) !== 'public') return json(400, { error: 'Only public maps can be picks.' });
      const featured = typeof b.featured === 'boolean' ? b.featured : !db.picks().some((p) => p.map_id === id);
      const had = db.picks().some((p) => p.map_id === id);
      db.setPick(id, featured, Date.now());
      if (had !== featured) logStaff(db.sql, user, featured ? 'pick' : 'unpick', { kind: 'map', ref: id, name: this.resolveMap(id)?.name ?? id }, { before: had ? 'pick' : 'not a pick', after: featured ? 'pick' : 'not a pick' });
      if (featured) {}
      return json(200, { featured });
    }
    if ((path === '/api/register' || path === '/api/login') && method === 'POST') {
      /* Accounts are Google only once a Google client ID is configured. TEMPORARY: until then, name and password
         sign-in keeps working so nobody is locked out before Google sign-in is set up. Remove this endpoint (and the
         password form in Account.tsx) once GOOGLE_CLIENT_ID is live. */
      if (this.opts.googleClientId) return json(403, { error: 'Sign in with Google. Name and password accounts are turned off.' });
      if (limited(`auth:${networkOf(ip)}`, limit('api.auth.count'), limit('api.auth.ms'))) return json(429, { error: 'Too many tries. Wait a few minutes.' });
      const b = await this.body(req);
      const password = String(b.password ?? '');
      if (path === '/api/register') {
        /* 13 and over only (privacy.ts over13Refusal): no account without the tick; first, before any other await */
        const no13 = await over13Refusal(db.sql, b, req.headers);
        if (no13) return json(400, { error: no13 });
        const name = cleanName(b.name);
        const bad = nameProblem(name);
        if (bad) return json(400, { error: bad });
        if (password.length < 8 || password.length > 200) return json(400, { error: 'Use a password of at least 8 characters.' });
        if (db.userByName(name) || nameHeld(db.sql, name)) return json(409, { error: 'That name is taken.' });
        if (classicgameNameOwner(db.sql, name) !== null) return json(409, { error: CLASSICGAME_NAME_MSG });
        const id = db.insertUser(name, await hashPassword(password), Date.now());
        markOver13(db.sql, id);
        grantFlair(db, id, 'disc');
        db.setFlair('disc', id);
        if (b.settings && typeof b.settings === 'object' && !Array.isArray(b.settings)) db.setSettings(JSON.stringify(signupSettings(b.settings as Record<string, unknown>)).slice(0, 8000), id);
        return json(200, { ok: true }, { 'set-cookie': sessionCookie(newSession(db, id), secure) });
      }
      const u = db.userByName(String(b.name ?? '').trim());
      if (!u || !(await checkPassword(password, u.pass))) return json(401, { error: 'Wrong name or password.' });
      if (isBanned(u)) return json(403, { error: BANNED_MSG });
      
      return json(200, { ok: true }, { 'set-cookie': sessionCookie(newSession(db, u.id), secure) });
    }
    if (path === '/api/me' && method === 'DELETE') {
      if (!user) return json(401, { error: 'Sign in first.' });
      if (limited(`auth:${networkOf(ip)}`, limit('api.auth.count.2'), limit('api.auth.ms.2'))) return json(429, { error: 'Too many tries. Wait a few minutes.' });
      const b = await this.body(req);
      /* confirm with the password, or with a fresh Google sign-in when Google is connected (either, with both) */
      let confirmed = !!b.password && (await checkPassword(String(b.password), user.pass));
      /* or, in the desktop app, the Google confirm done in the browser (desktopAuth.ts) */
      if (!confirmed && b.desktop) {
        if (!desktopDeleteOk(b.desktop, b.secret, user.id)) return json(401, { error: 'That confirm expired. Try again.' });
        confirmed = true;
      }
      const viaGoogle = !confirmed && !!b.credential && !!this.opts.googleClientId && !!user.google_sub;
      let googleSaid = '';
      if (viaGoogle) {
        const g = await verifyGoogleToken(String(b.credential), this.opts.googleClientId!).catch((e: Error) => e);
        if (g instanceof Error) googleSaid = g.message;
        else confirmed = g.sub === user.google_sub;
      }
      if (!confirmed) return json(401, { error: viaGoogle ? googleSaid || 'Use the Google account you sign in with.' : user.google_sub && !user.pass.startsWith('pbkdf2$') ? 'Confirm with Google to delete.' : 'Wrong password.' });
      /* Plus billing ends first (store.ts cancelSubsForDeletion); if Stripe can't, nothing is deleted */
      if ((await 'ok') !== 'ok') return json(502, { error: DELETE_BILLING_MSG });
      /* in DELETE_UNDO_DAYS (privacy.ts), or at once with the switch off */
      const deleteAt = requestDeletion(db, user.id);
      /* (its bot API sockets end now) */
      this.opts.botDrop?.({ user: user.id });
      return json(200, { ok: true, deleteAt }, { 'set-cookie': clearCookie(secure) });
    }
    if (path === '/api/config' && method === 'GET') return json(200, { googleClientId: this.opts.googleClientId ?? null });
    /* voice calls with chosen friends (calls.ts) */
    if (path === '/api/call' || path.startsWith('/api/call/')) return (await callRoute({ sql: db.sql, user, userByName: (n) => db.userByName(n), on: this.opts.callsOn?.() ?? true, relay: this.opts.callRelayOn?.() ?? true, ice: (u) => this.relayIce(u) }, req, path))!;
    /* team voice chat: the ICE servers for this player's browser (TURN costs money: accounts, and guests to listen) */
    if (path === '/api/voice/ice' && method === 'GET') {
      if (!user) return this.guestIce(ip);
      if (limited(`ice:${user.id}`, limit('api.ice.count'), limit('api.ice.ms'))) return json(429, { error: 'Slow down a little.' });
      return json(200, await this.relayIce(user));
    }
    if (path === '/api/google' && method === 'POST') {
      if (!this.opts.googleClientId) return json(404, { error: 'Google sign-in is not set up.' });
      if (limited(`auth:${networkOf(ip)}`, limit('api.auth.count.3'), limit('api.auth.ms.3'))) return json(429, { error: 'Too many tries. Wait a few minutes.' });
      const b = await this.body(req);
      let g;
      try {
        g = await verifyGoogleToken(String(b.credential ?? ''), this.opts.googleClientId);
      } catch (e) {
        return json(401, { error: (e as Error).message });
      }
      /* signed in already: connect Google to this account */
      if (user && b.link) {
        /* the first Google on an account with a password needs that password in this request, so a borrowed session
           can't add its own Google and keep signing in. An account that signs in only with Google
           has none to ask for. (Checked before the rows are read: nothing awaits between the reads and the write.) */
        const pwOk = hasPasswordOf(user) && !!b.password && (await checkPassword(String(b.password), user.pass));
        const other = db.userByGoogle(g.sub);
        if (other && other.id !== user.id) return json(409, { error: 'That Google account is connected to another player.' });
        const row = db.userById(user.id);
        const had = row?.google_sub ?? null;
        if (had && had !== g.sub) return json(409, { error: 'This account is connected to a different Google account.' });
        if (!had && row && hasPasswordOf(row) && !pwOk) return json(403, { error: b.password ? 'Wrong password.' : 'Enter your password.' });
        db.setGoogle(g.sub, user.id);
        return json(200, { ok: true });
      }
      const existing = db.userByGoogle(g.sub);
      if (existing && isBanned(existing)) return json(403, { error: BANNED_MSG });
      if (existing) {
        
        return json(200, { ok: true }, { 'set-cookie': sessionCookie(newSession(db, existing.id), secure) });
      }
      /* first time: they pick a TagBalls name, the reserved one for /u/<name>; we suggest a free one from Google's */
      const name = cleanName(b.name);
      if (!name) return json(200, { needsName: true, suggestion: this.suggestName(g.given_name ?? g.name ?? '') });
      /* 13 and over only (privacy.ts over13Refusal): the name step carries the tick; no account without it */
      const no13 = await over13Refusal(db.sql, b, req.headers);
      if (no13) return json(400, { error: no13 });
      const bad = nameProblem(name);
      if (bad) return json(400, { error: bad });
      if (db.userByName(name) || nameHeld(db.sql, name)) return json(409, { error: 'That name is taken.' });
      if (classicgameNameOwner(db.sql, name) !== null) return json(409, { error: CLASSICGAME_NAME_MSG });
      const id = db.insertUser(name, '!google', Date.now());
      markOver13(db.sql, id);
      db.setGoogle(g.sub, id);
      grantFlair(db, id, 'disc');
      db.setFlair('disc', id);
      if (b.settings && typeof b.settings === 'object' && !Array.isArray(b.settings)) db.setSettings(JSON.stringify(signupSettings(b.settings as Record<string, unknown>)).slice(0, 8000), id);
      return json(200, { ok: true }, { 'set-cookie': sessionCookie(newSession(db, id), secure) });
    }
    /* Account's Disconnect Google: only on an account with a password, with that password, and only while it can still
       sign in without Google on this deployment (signsInWithoutGoogle: with password sign-in off it never could again) */
    if (path === '/api/google/unlink' && method === 'POST') {
      if (!user) return json(401, { error: 'Sign in first.' });
      if (limited(`auth:${networkOf(ip)}`, limit('api.auth.count.4'), limit('api.auth.ms.4'))) return json(429, { error: 'Too many tries. Wait a few minutes.' });
      if (!hasPasswordOf(user)) return json(403, { error: 'Google is how this account signs in.' });
      if (!signsInWithoutGoogle(user, this.opts.googleClientId)) return json(409, { error: 'Turn on another way to sign in first.' });
      const b = await this.body(req, 2000);
      if (!(await checkPassword(String(b.password ?? ''), user.pass))) return json(403, { error: b.password ? 'Wrong password.' : 'Enter your password.' });
      db.setGoogle(null, user.id);
      return json(200, { ok: true });
    }
    if (path === '/api/logout' && method === 'POST') {
      const t = tokenFrom(req.headers);
      if (t) db.deleteSession(t);
      /* (the forum Worker drops its kept answer for this account: forumForget.ts) */
      if (user) forumForget(user.id);
      return json(200, { ok: true }, { 'set-cookie': clearCookie(secure) });
    }
    /* "Sign out other devices" (Account): every other session of the account ends; this one stays */
    if (path === '/api/logout/others' && method === 'POST') {
      const t = tokenFrom(req.headers);
      if (!user || !t) return json(401, { error: 'Sign in first.' });
      const ended = db.deleteOtherSessions(user.id, t);
      /* (the forum Worker asks again about every session of the account: forumForget.ts) */
      forumForget(user.id);
      return json(200, { ok: true, ended });
    }
    /* Prestige at 360° (prestige.ts): the degree starts again at 1, everything owned stays, a badge counts it */
    if (path === '/api/prestige' && method === 'POST') {
      if (!user) return json(401, { error: 'Sign in first.' });
      const b = await this.body(req);
      if (b?.confirm !== true) return json(400, { error: 'Confirm first.' });
      const r = prestige(db.sql, user.id);
      if ('error' in r) return json(400, r);
      logActivity(db, user.id, 'level', { level: 1, prestige: r.prestige });
      return json(200, r);
    }
    if (path === '/api/me' && method === 'PUT') {
      if (!user) return json(401, { error: 'Sign in first.' });
      const b = await this.body(req);
      const stored = db.userById(user.id);
      if (!stored) return json(401, { error: 'Sign in first.' });
      Object.assign(user, stored);
      /* privacy choices change only through a save that names them with the value the page had (privacyChoices.ts
         privacySave): a full save keeps the stored ones it does not name; an older page copy loses with 409,
         before anything else in the save is written */
      const ps0 = privacySave(b, settingsOf(user));
      if ('stale' in ps0) return json(409, { error: 'Settings changed elsewhere.', stale: ps0.stale });
      if (ps0.settings) b.settings = ps0.settings;
      if (b.name !== undefined && cleanName(b.name) !== user.name) {
        const name = cleanName(b.name);
        const bad = nameProblem(name);
        if (bad && !(bad === STAFFY_MSG && this.can(user, 'moderate'))) return json(400, { error: bad });
        const wait = (user.name_changed ?? 0) + NAME_CHANGE_MS - Date.now();
        if (wait > 0) return json(429, { error: `You can change your name again in ${Math.ceil(wait / 86_400_000)} day${wait > 86_400_000 ? 's' : ''}.` });
        const other = db.userByName(name);
        if ((other && other.id !== user.id) || nameHeld(db.sql, name)) return json(409, { error: HELD_MSG });
        const holder = classicgameNameOwner(db.sql, name);
        if (holder !== null && holder !== user.id) return json(409, { error: CLASSICGAME_NAME_MSG });
        /* staff (an admin, any role): the old name stays theirs for good, so nobody takes it and passes as staff */
        if (this.can(user, 'staff')) holdNameForGood(db.sql, user.name);
        db.sql.run('UPDATE users SET name = ?, name_changed = ? WHERE id = ?', name, Date.now(), user.id);
        /* (their place in a community's member list: communities.ts) */
        communityNameChanged(db.sql, user.id);
        clanNameChanged(db.sql, user.id);
        db.sql.run("UPDATE maps SET author = ?, def = json_set(def, '$.author', ?) WHERE author_id = ?", name, name, user.id);
        /* (World's kept map rows and lists name the maker: db.ts mapsListed) */
        db.hot?.bump(MAP_ROWS_TAG);
        /* and the maps they co-edited (search finds them by name: coEditors.ts) */
        reindexUser(db.sql, user.id);
      }
      /* display name: a string sets it, null or '' clears it (games then show the reserved name) */
      if (b.displayName !== undefined) {
        const display = b.displayName === null ? '' : cleanName(b.displayName);
        if (display) {
          const bad = displayProblem(display) ?? (signBlocked(display) ? NAME_BLOCKED : null);
          if (bad && !(bad === STAFFY_MSG && this.can(user, 'moderate'))) return json(400, { error: bad });
          /* another player's account name (any case) can't be your display name */
          const owner = db.userByName(display);
          if (owner && owner.id !== user.id) return json(400, { error: 'That’s another player’s name. Pick another.' });
          const holder = classicgameNameOwner(db.sql, display);
          if (holder !== null && holder !== user.id) return json(400, { error: CLASSICGAME_NAME_MSG });
        }
        db.setDisplayName(display || null, user.id);
        communityNameChanged(db.sql, user.id);
        clanNameChanged(db.sql, user.id);
        reindexUser(db.sql, user.id);
      }
      if (b.cosmetics && typeof b.cosmetics === 'object') {
        const clean = cleanCosmetics({ ...JSON.parse(user.cosmetics || '{}'), ...b.cosmetics }, unlockLevel(user, levelForXp(user.xp)), ownedIds(db, user.id));
        /* a title asked for but not kept (not theirs): say so, as with flairs */
        /* (only when it changed: a page re-saving the same look writes nothing) */
        const cj = JSON.stringify(clean);
        if (cj !== user.cosmetics) db.setCosmetics(cj, user.id);
      }
      if (b.flair !== undefined) {
        
        const owned = db.flairsOf(user.id).some((f) => f.flair === b.flair) || ownedIds(db, user.id).includes(`flair.${b.flair}`) || (b.flair === 'plus' && isPlus(user));
        if (b.flair !== null && !owned) return json(400, { error: 'You have not earned that flair.' });
        db.setFlair(b.flair, user.id);
      }
      /* a profile picture is one of the set (shared/avatars.ts), or none */
      const avIn = (b.settings && typeof b.settings === 'object' ? (b.settings as { avatar?: unknown }).avatar : undefined) ?? (b.settingsPatch && typeof b.settingsPatch === 'object' ? (b.settingsPatch as { set?: { avatar?: unknown } }).set?.avatar : undefined);
      if (avIn !== undefined && avIn !== null && !isAvatar(avIn)) return json(400, { error: 'Pick a picture from the set.' });
      /* privacy choices (shared/privacyChoices.ts): only their options; a value already saved goes through unchanged */
      const choicesIn = b.settings && typeof b.settings === 'object' ? (b.settings as Record<string, unknown>) : b.settingsPatch && typeof b.settingsPatch === 'object' ? (b.settingsPatch as { set?: Record<string, unknown> }).set : undefined;
      if (choicesIn && typeof choicesIn === 'object' && !Array.isArray(choicesIn) && badChoiceValue(choicesIn, settingsOf(user))) return json(400, { error: 'Bad settings.' });
      if (b.settings && typeof b.settings === 'object') {
        const s = JSON.stringify(b.settings);
        /* room for saved private-game setups (lib/setup.ts in the client), each up to 50 picked maps */
        if (s.length > 32000) return json(400, { error: 'Settings too large.' });
        const unlockWas = false;
        /* (up to 32 KB, saved whole: only when it changed, so a page re-saving the same settings writes nothing) */
        if (s !== user.settings) db.setSettings(s, user.id);
        const unlockNow = false;
        if (this.isAdmin(user) && unlockWas !== unlockNow) logStaff(db.sql, user, 'unlock all', { kind: 'site', name: 'Unlock everything (their own account)' }, { before: unlockWas ? 'on' : 'off', after: unlockNow ? 'on' : 'off' }, 'admin');
      } else if (b.settingsPatch && typeof b.settingsPatch === 'object') {
        /* only the changed top-level keys (client lib/settings.ts): set replaces a key's value whole, unset removes it */
        const r = patchSettings(db, user.id, b.settingsPatch, (user.settings ?? '').length);
        if (r === 'bad') return json(400, { error: 'Bad settings.' });
        if (r === 'big') return json(400, { error: 'Settings too large.' });
        const unlockWas = false;
        const ps = b.settingsPatch as { set?: Record<string, unknown>; unset?: unknown };
        if (this.isAdmin(user) && ((ps.set && 'adminUnlockAll' in ps.set) || (Array.isArray(ps.unset) && ps.unset.includes('adminUnlockAll')))) {
          const unlockNow = unlocksAllById(db.sql, user.id);
          if (unlockWas !== unlockNow) logStaff(db.sql, user, 'unlock all', { kind: 'site', name: 'Unlock everything (their own account)' }, { before: unlockWas ? 'on' : 'off', after: unlockNow ? 'on' : 'off' }, 'admin');
        }
      }
      /* Show my activity switched: World's copies of their pages go at once (records.ts drops them the same way after a
         game); guests' copies in the Worker's edge cache within its 30 s (edgeCache.ts) */
      if (db.hot) {
        /* (and Who can see when I'm online, which profileDays.ts daysShown reads too; and Show my clan, communities and
           teams, profileGroups.ts) */
        const after = db.userById(user.id);
        if (after && (showsDays(user.settings) !== showsDays(after.settings) || choice(user, 'onlineWho') !== choice(after, 'onlineWho') || groupsShown(settingsOf(user)) !== groupsShown(settingsOf(after)))) db.hot.bump(userTag(user.id));
      }
      if (this.opts.hideOnline) {
        const after = db.userById(user.id);
        const hide = after ? choice(after, 'onlineWho') !== 'everyone' : false;
        if (after && hide !== (choice(user, 'onlineWho') !== 'everyone')) {
          this.hideAt = Math.max(Date.now(), this.hideAt + 1);
          void this.opts.hideOnline(user.id, hide, this.hideAt);
        }
      }
      return json(200, { ok: true });
    }
    /* the player card: rating, tier and board place, one row and one count */
    if (path.startsWith('/api/rank/') && method === 'GET') {
      const rankName = decodeParam(path.slice('/api/rank/'.length));
      if (rankName === null) return json(400, { error: 'That name is not valid.' });
      const u = db.userByName(rankName);
      const q = url.searchParams.get('queue');
      /* (and the profile flag they picked, for the player card: profileFlag.ts) */
      return u ? json(200, { ...rankInfo(db, u.id, isRatedQueue(q) ? q : 'ctf'), flag: flagOf(u) }) : json(404, { error: 'No player by that name.' });
    }
    const act = /^\/api\/profile\/([^/]+)\/activity$/.exec(path);
    if (act && method === 'GET') {
      const actName = decodeParam(act[1]);
      if (actName === null) return json(400, { error: 'That name is not valid.' });
      const u = db.userByName(actName);
      if (!u) return json(404, { error: 'No player by that name.' });
      return json(200, await profileActivity(db, user, u, this.opts.forum?.stats ? (uid) => this.forumStats(uid) : null));
    }
    if (path.startsWith('/api/profile/') && method === 'GET') {
      const name = decodeParam(path.slice('/api/profile/'.length));
      if (name === null) return json(400, { error: 'That name is not valid.' });
      const u = db.userByName(name);
      if (!u) return json(404, { error: 'No player by that name.' });
      /* the stats half: the same whoever looks, so World keeps it in memory a minute (hotCache.ts), dropped when the
         player's next game is saved (records.ts). ~90 ms for a player with 15k games. Masking private games and
         the account itself are worked out per request below. */
      const stats = () => {
        const windows = statTables(db.sql, u.id, 'all').windows;
        /* the play style card (playStyle.ts): their last 300 ranked games per mode (an indexed read each, 900 rows at
           most), placed on the standings World works out every few hours; left out with no ranked games in those modes */
        const playStyle = playStyleOf(db, u.id);
        /* ranked on the profile: the rating graph (last 200 rated games) and the last 20 results, per queue (history.ts);
           the older 60-point histories are the graph's last 60 (the same rows, so not read again) */
        const ratingGraph = Object.fromEntries(RATED_QUEUES.map((q) => [q, ratingSeries(db.sql, u.id, q)]));
        const ratingHistories = Object.fromEntries(RATED_QUEUES.map((q) => [q, ratingGraph[q].slice(-60)]));
        /* (career totals: World keeps them between games, db.ts careerTotals) */
        return { totals: db.careerTotals(u.id), recent: db.recent(u.id), ratingHistory: ratingHistories.ctf, ratingHistories, windows, showboat: showboatTotals(db.sql, u.id),
          ratingGraph,
          rankedRecent: Object.fromEntries(RATED_QUEUES.map((q) => [q, rankedRecent(db.sql, u.id, q)])), ...(playStyle ? { playStyle } : {}),
          /* the Stats switch and the 30-day bars as others see them (UTC days, saved games: profileDays.ts
             profileDaysPub); the player's own calendar is read per request, for them only */
          ...(PLAY_TIME_ON ? { days: profileDaysPub(db, u.id, db.careerTotals(u.id)) } : {}) };
      };
      /* (the day is in the key: "today" starts again at midnight UTC) */
      const st = db.hot ? db.hot.get(`profile:${u.id}:${Math.floor(Date.now() / 86_400_000)}`, 60_000, stats, [userTag(u.id)]) : stats();
      const plusSince = undefined;
      /* day-level numbers only where the player lets this viewer see them (profileDays.ts daysShown). A viewer they
         keep it from gets the profile as of the start of the UTC day, without a time or game number anywhere (its own
         copy, kept up to 10 minutes: the games it reads are all before the cut); the rating, rated count and level
         stay live, as on the public boards */
      const shown = daysShown(db.sql, u, user);
      const self = !!user && user.id === u.id;
      const { days, windows, ...rest } = shown ? st : (() => {
        const cut = asOfDay();
        const hid = () => ({
          totals: totalsBefore(db.sql, u.id, st.totals, cut),
          windows: statTables(db.sql, u.id, 'all', Date.now(), cut).windows,
          recent: recentBefore(db.sql, u.id, cut),
        });
        const h = db.hot ? db.hot.get(`profile:${u.id}:h${cut}`, 600_000, hid, [userTag(u.id)]) : hid();
        const { showboat: _sb, ...open } = st;
        return {
          ...open, ...h,
          ratingGraph: Object.fromEntries(Object.entries(st.ratingGraph).map(([q, v]) => [q, hiddenRows(v)])),
          ratingHistories: Object.fromEntries(Object.entries(st.ratingHistories).map(([q, v]) => [q, hiddenRows(v)])),
          ratingHistory: hiddenRows(st.ratingHistory),
          rankedRecent: Object.fromEntries(Object.entries(st.rankedRecent).map(([q, v]) => [q, hiddenRows(v)])),
        };
      })();
      /* (an under-13 viewer reads no one else's bio: kidText.ts) */
      return json(200, { user: { ...this.publicUser(u), ...(user && !kidMayRead(db.sql, user, u.id, 'text') ? { bio: '' } : {}), ...(({})), }, ...rest, windows: maskWindows(windows, shown), ...(days ? { days: daysFor(() => profileDaysOf(db, u.id), days, self ? 'self' : shown ? 'shown' : 'hidden') } : {}), recent: maskPrivate(rest.recent as typeof st.recent, this.viewer(user), db.sql, 'map_id', 'map_name', this.unlisted),
        /* your win streak (streaks.ts): only on your own profile, never anyone else's */
        ...(PAGING_LIVE && user?.id === u.id ? { streak: streakOf(db.sql, u.id) } : {}),
        /* your last 300 results, newest first, for wins to your target (shared/winTarget.ts): only on your own profile */
        ...(user?.id === u.id ? { last: resultsCode(lastResults(db.sql, u.id)) } : {}),
        /* the clan, community and teams (profileGroups.ts: per viewer, one indexed read a kind; none where the rules hide them) */
        ...(() => {
          const groups = profileGroups(db.sql, u, user, () => this.can(user, 'moderate'));
          return groups ? { groups } : {};
        })() });
    }
    if (path === '/api/leaders' && method === 'GET') {
      const period = url.searchParams.get('period') ?? 'week';
      const stat = url.searchParams.get('stat') ?? 'score';
      if (!(period in PERIOD_MS) || !isLeaderStat(stat)) return json(400, { error: 'Bad query.' });
      /* calendar periods in UTC (today, the week from Monday, the month), the ones leaderAwards.ts pays when they end */
      const since = period === 'all' ? 0 : periodStart(period as AwardPeriod, Date.now());
      /* ?page=: one page of the board with its size (boardPages.ts, 50 a page); without it, the top 50 as before */
      const page = askedPage(url.searchParams);
      const board0 = (run: (at: At) => unknown[]) => {
        const read = run as (at: At) => { total_n?: number }[];
        /* (each row with the player's ball: boardLooks.ts) */
        if (page === null) return { rows: withLooks(db.sql, read(TOP50).map(({ total_n: _t, ...r }) => r as unknown as { name: string })) };
        const p = pagedJson(boardPage(read, page));
        return { ...p, rows: withLooks(db.sql, p.rows as unknown as { name: string }[]) };
      };
      /* World's memory cache (hotCache.ts): the same board for everyone (your own place is added after), kept 30 s,
         all-time boards and Win rate 5 minutes (each is a sum over every rated game: 100 to 300 ms at 500k records) */
      const board = (run: (at: At) => unknown[]) =>
        db.hot
          ? db.hot.get(`board:${stat}:${period}:${since}:${url.searchParams.get('queue') ?? ''}:${url.searchParams.get('season') ?? ''}:${url.searchParams.get('line') ?? ''}:${page ?? ''}`, period === 'all' || stat === 'winrate' ? 300_000 : 30_000, () => board0(run))
          : board0(run);
      /* the Rating board is per ranked queue (?queue=ctf, nf or duel), with your own place on it */
      if (stat === 'rating') {
        const q = url.searchParams.get('queue');
        const queue = isRatedQueue(q) ? q : 'ctf';
        /* ?season=1: this ranked season's board (rankedSeasons.ts) instead of the all-time ratings */
        if (url.searchParams.get('season') === '1') {
          const n = rankedSeasonNow(db);
          return json(200, { ...board((at) => seasonBoard(db.sql, queue, n, at)), queue, season: n, you: user ? rankInfo(db, user.id, queue) : null });
        }
        return json(200, { ...board((at) => db.leaders(stat, since, queue, at)), queue, you: user ? rankInfo(db, user.id, queue) : null });
      }
      /* Last 300 (last300.ts): ?line=casual (the default) or ranked; your own line: games to place, or your place */
      if (stat === 'winrate') {
        const ln = url.searchParams.get('line');
        const line: Last300Line = isLast300Line(ln) ? ln : 'casual';
        return json(200, { ...board((at) => last300Board(db.sql, line, at, !!db.hot)), line, ...last300You(db.sql, user, line, !!db.hot) });
      }
      /* (Win rate and the all-time boards take BOARD_MIN games, shared/boardMin.ts: under it, your own line says how many more) */
      return json(200, { ...board((at) => db.leaders(stat, since, 'ctf', at)), ...boardYou(db.sql, user, boardMinOf(stat, period)) });
    }
    /* the Games list: only games with someone in them, a player, a spectator or a held seat (shared/gamesShown.ts) */
    if (path === '/api/rooms' && method === 'GET') {
      const all = await this.opts.rooms();
      return json(200, { rooms: this.placeTitles(all, gamesShown(this.publicRooms(all))) });
    }
    /* who is in a game (the Games list's hover card, gamesWho.ts): only a game this viewer's list shows (a custom game
       its host listed; staff: any), names hidden where this viewer may not see them */
    const whoAt = /^\/api\/rooms\/([A-Za-z0-9_-]{1,80})\/who$/.exec(path);
    if (whoAt && method === 'GET') {
      if (ip && limited(`who:${networkOf(ip)}`, limit('api.who.count'), limit('api.who.ms'))) return json(429, { error: 'Too many requests. Slow down a little.' });
      const staff = !!user && this.can(user, 'moderate');
      const r = this.opts.roomWho?.(whoAt[1]) ?? null;
      const listed = r && gamesShown(this.publicRooms(await this.opts.rooms())).some((x) => x.id === whoAt[1]);
      if (!r || (!listed && !staff)) return json(404, { error: 'Not found.' });
      /* (a room on older code doesn't say who: the card says names aren't shown, never "nobody") */
      return json(200, r.who ? whoView(db, user, staff, r.who) : { teams: [], specs: 0, friends: 0, known: false });
    }
    /* a race series' record (raceSeries.ts): the host's page writes it, the room's pages read it */
    const seriesAt = /^\/api\/rooms\/([A-Za-z0-9_-]{1,80})\/series$/.exec(path);
    if (seriesAt) {
      /* (off: as if there were no such route; the switch, sign-in and the size cap all come before the body is read) */
      return json(404, { error: 'Not found.' });
    }
    /* room boxes' capacity by region (Joiner settings, the Games page): from memory, no box is asked for it */
    if (path === '/api/hosts' && method === 'GET') return json(200, { hosts: this.opts.hosts?.() ?? [], wake: this.opts.wake?.() ?? [] });
    if (path === '/api/wake' && method === 'POST') {
      const net = networkOf(ip) || 'none';
      if (limited(`wake:${net}`, limit('api.wake.count'), limit('api.wake.ms'))) return json(429, { error: 'Slow down a little.' });
      const near = whereOf(req.headers).near;
      if (!near || !this.opts.wakeNote) return json(200, { wake: null });
      const r = this.opts.wakeNote(near, { net: wakeNetOf(ip), user: null, near });
      return json(200, { wake: r.wake });
    }
    /* Home's Hangout button: the fullest listed Hangout room with space (this region first), else a new one. No group,
       no lobby: the room is on from the start (room.ts makeHangout). */
    if (path === '/api/hangout' && method === 'POST') {
      const region = req.headers.get('x-region');
      const open = (await this.opts.rooms())
        .filter((r) => r.hang && r.code && r.v === PROTOCOL_VERSION && !r.locked && r.humans < r.teamSize * 2 && !isWorldMap(r.mapId))
        .sort((a, b) => Number(b.region === region) - Number(a.region === region) || b.humans - a.humans);
      if (open[0]) return json(200, { code: open[0].code });
      if (limited(`room:${networkOf(ip)}`, limit('api.room.count.4'), limit('api.room.ms.4'))) return json(429, { error: 'You’ve made a lot of games. Wait a few minutes.' });
      const def = this.resolveMap(HANGOUT_MAP_ID);
      if (!def) return json(404, { error: 'No such map.' });
      try {
        return json(200, { code: await this.opts.createRoom(def, 'Hangout', req, { hangout: true }) });
      } catch (e) {
        return json(503, { error: (e as Error).message });
      }
    }
    if ((path === '/api/world/door' || path === '/api/world/start') && method === 'POST') {
      const b = path === '/api/world/door' ? await this.body(req, 2048) : {};
      const net = networkOf(ip) || 'none';
      
      if (limited(`world:${networkOf(ip)}`, limit('api.world.count'), limit('api.world.ms'))) return json(429, { error: 'Slow down a little.' });
      const gkey = user ? `u:${user.id}` : gidOf(b.gid) ? `g:${gidOf(b.gid)}` : '';
      const hooks: WorldHooks = {
        rooms: async () => this.opts.rooms(),
        fresh: this.worldFresh,
        friends: this.friendsKept,
        create: async (def) => {
          if (limited(`room:${networkOf(ip)}`, limit('api.room.count.5'), limit('api.room.ms.5'))) throw new Error('You’ve made a lot of games. Wait a few minutes.');
          return this.opts.createRoom(def, def.name, req, { hangout: true });
        },
        proto: PROTOCOL_VERSION,
        region: req.headers.get('x-region'),
        ...(({})),
      };
      try {
        const r = path === '/api/world/door' ? await worldDoor(db.sql, user, b, hooks) : await worldStart(db.sql, user, hooks);
        return json(r.status, r.body);
      } catch (e) {
        /* (a place door: nothing of the error echoed, as Go) */
        return json(503, { error: (e as Error).message });
      }
    }
    if (HANGOUTS_LIVE && path === '/api/hangouts' && method === 'GET') {
      if (limited(`hangouts:${networkOf(ip)}`, HANGOUTS_NET_ASKS_MIN, limit('api.hangouts.ms')) || (user && limited(`hangouts-u:${user.id}`, HANGOUTS_ASKS_MIN, limit('api.hangouts-u.ms')))) return json(429, { error: 'Slow down a little.' });
      const now = Date.now();
      if (!this.hangoutsKept || now - this.hangoutsKept.at > HANGOUTS_KEEP_MS) {
        const copies = placeCopies(await this.opts.rooms(), PROTOCOL_VERSION, undefined, now, (code) => this.isPrivateCopy(code));
        this.hangoutsKept = { at: now, counts: placeCounts(copies), where: placeIndex(copies) };
      }
      const k = this.hangoutsKept;
      return json(200, hangoutsView(k.counts, user ? placeFriends(db.sql, this.shownFriends, user, k.where, now) : undefined));
    }
    if (HANGOUTS_LIVE && path === '/api/hangouts/home' && method === 'GET') {
      if (!user) return json(401, { error: 'Sign in first.' });
      if (limited(`hangouts-home:${user.id}`, limit('api.hangouts-home.count'), limit('api.hangouts-home.ms'))) return json(429, { error: 'Slow down a little.' });
      return json(200, undefined, { 'cache-control': 'no-store' });
    }
    /* the places' maps, for the cards' pictures (the page draws them; the maps stay out of the page's files) */
    if (HANGOUTS_LIVE && path === '/api/hangouts/maps' && method === 'GET') return json(200, { maps: PLACE_MAPS }, { 'cache-control': 'public, max-age=300' });
    
    const placeAt = HANGOUTS_LIVE && method === 'POST' ? /^\/api\/hangouts\/([a-z0-9-]{1,32})\/join$/.exec(path) : null;
    if (placeAt) {
      const net = networkOf(ip) || 'none';
      if (this.goLimited(user, net)) return json(429, { error: 'Slow down a little.' });
      const text = await readCapped(req, 1024, () => new TooLarge(1024));
      let b: unknown;
      try {
        b = JSON.parse(text || '{}');
      } catch {
        b = null;
      }
      if (!b || typeof b !== 'object' || Array.isArray(b)) return json(400, { error: 'Bad request.' });
      /* (a group member following the leader's Public or Private pick, `with`: the group's own walk record, as a door's;
         or Back to group into the leader's place copy: the leader's own poll, groups.ts leaderAt) */
      const gk = user ? `u:${user.id}` : gidOf((b as { gid?: unknown }).gid) ? `g:${gidOf((b as { gid?: unknown }).gid)}` : '';
      const hooks: PlaceHooks = { ...this.goHooks(req, net, b as Record<string, unknown>), ...(gk ? { walked: (code: string) => this.groups.leaderAt(gk, code) } : {}) };
      try {
        const r = await hangoutJoin(db.sql, user, placeAt[1], b as Record<string, unknown>, hooks);
        return json(r.status, r.body);
      } catch {
        return json(503, { error: 'Busy right now. Try again in a minute.' });
      }
    }
    if (path === '/api/rooms' && method === 'POST') {
      if (limited(`room:${networkOf(ip)}`, limit('api.room.count.6'), limit('api.room.ms.6'))) return json(429, { error: 'You’ve made a lot of games. Wait a few minutes.' });
      const b = await this.body(req, MAP_BODY_MAX);
      const region = isRegion(req.headers.get('x-region')) ? req.headers.get('x-region')! : 'wnam';
      const offNow = () => undefined;
      let def: MapDef | null;
      let playtest: string | undefined;
      if (b.map && typeof b.map === 'object') {
        /* (bounded before any parse: shared/mapGate.ts) */
        const gate = mapBodyProblem(b.map);
        if (gate) return json(400, { error: gate });
        const errs = validateMap(b.map);
        /* (map hints' caps, shared/mapHints.ts) */
        const hp = hintsProblem((b.map as MapDef).art);
        if (hp) errs.push(hp);
        if (errs.length) return json(400, { error: errs.join(' ') });
        /* (map art cleaned: everyone in the game draws it) */
        const testId = `test-${randomToken(4).toLowerCase().replace(/[^a-z0-9]/g, 'x')}`;
        /* with MAP_PIN_ON cleaned as publishing cleans it, so a clear here is a clear of what gets published (mapClears.ts) */
        def = MAP_PIN_ON ? this.cleanPublished(b.map, testId, user?.name ?? '') : withArt(b.map, { ...b.map, id: testId });
        /* a group playtest from the editor: the session (its invite code or shared draft) may push drafts into it */
        if (typeof b.playtest === 'string') {
          if (!isEditCode(b.playtest) && !isEditDoc(b.playtest)) return json(400, { error: 'That editing session is broken.' });
          playtest = b.playtest;
        }
      } else {
        const mapId = String(b.mapId ?? 'harbor');
        def = this.mapFor(mapId, user);
        /* someone else's private map (mapVisibility.ts) */
        if (!def && this.resolveMap(mapId)) return json(403, { error: 'This map is private.' });
        if (def && MAP_PIN_ON && b.version !== undefined && isPublishedId(mapId)) {
          const row = db.mapById(mapId);
          if (!Number.isInteger(b.version)) return json(400, { error: 'Bad version.' });
          if (!pinOf(db.sql, mapId) && !(user && (row?.author_id === user.id || this.isAdmin(user)))) return json(403, { error: 'Only its maker can play its versions.' });
          def = versionDef(db, mapId, b.version as number, !!user && (row?.author_id === user.id || this.isAdmin(user)));
          if (!def) return json(404, { error: 'No such version.' });
        }
      }
      if (!def) return json(404, { error: 'No such map.' });
      try {
        /* the host's Server pick (lib/setup.ts runs): Cloud, or the default, Dedicated when a server has room */
        const runs = b.runs === 'cloud' ? 'cloud' as const : undefined;
        const extra = playtest ? { playtest } : runs ? { runs } : undefined;
        const code = await this.opts.createRoom(def, playtest ? `${def.name.slice(0, 24)} playtest` : user ? `${shownName(user)}’s game` : 'Custom game', req, extra);
        /* (an editor test game of a Race map: its finishes can clear it, clearFirst.ts raceClear) */
        if (b.map && typeof b.map === 'object' && user && !playtest) noteClearRoom(db.sql, code, def, user.id);
        return json(200, { code });
      } catch (e) {
        return json(503, { error: (e as Error).message });
      }
    }
    /* Home's row of maps (homeMaps.ts): the same for everyone, never reads the session (edgeCache.ts keeps it) */
    if (path === '/api/home/maps' && method === 'GET') {
      return json(200, homeMaps(db, () => {
        const hidden = this.hiddenMaps();
        return { userId: null, rotation: new Set<string>(), queues: rotationQueues(this.liveRotation(), hidden), hidden, seeHidden: false };
      }));
    }
    /* the Maps page's In rotation tab: each Quick Play queue's maps, as cards (mapSearch.ts rotationView) */
    if (path === '/api/maps/rotation' && method === 'GET') {
      /* what Quick Play plays now: this week's capture the flag maps, hot maps on top */
      const live = this.liveRotation();
      const hidden = this.hiddenMaps();
      const ctx = { userId: user?.id ?? null, rotation: new Set<string>(), queues: rotationQueues(live, hidden), hidden, seeHidden: false };
      return json(200, { ...rotationView(db, ctx, live), weekEnds: this.weekEnds() });
    }
    /* the tags with their map counts (mapSearch.ts topTags) */
    if (path === '/api/maps/tags' && method === 'GET') return json(200, topTags(db, this.hiddenMaps()));
    /* the course picker's page of gravity maps with their numbers (courseList.ts) */
    if (path === '/api/courses' && method === 'GET') {
      const hidden = this.hiddenMaps();
      /* (Uncleared reads each course's current board from courseRecords.ts rec_board: the courses marked since are
         scored first, within a read's budget) */
      if (url.searchParams.get('tab') === 'uncleared') scoreMaps(db, (id) => this.publicMap(id));
      const r = courseListRoute(db, { userId: user?.id ?? null, rotation: new Set<string>(), hidden, seeHidden: false }, url);
      return new Response(r.body, { status: r.status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
    }
    /* ?limit=…: one page of a search, filtered and sorted here (mapSearch.ts); without it, the whole list as before */
    if (path === '/api/maps' && method === 'GET' && url.searchParams.has('limit')) {
      const o = searchOpts(url.searchParams);
      if (typeof o === 'string') return json(400, { error: o });
      const saved = this.rotationPool();
      const rotation = new Set(QUEUES.flatMap((q) => (saved?.[q]?.length ? saved[q] : rotationFor(q))));
      const hidden = this.hiddenMaps();
      for (const id of hidden) rotation.delete(id);
      return json(200, searchCatalog(db, { userId: user?.id ?? null, rotation, queues: rotationQueues(this.liveRotation(), hidden), hidden, seeHidden: false }, o));
    }
    /* the whole list for guests, from World's memory cache (hotCache.ts) for 15 s, dropped by map writes but votes (handle):
       ~40 ms and 3 MB of JSON at 5k published maps, the same for every guest */
    if (path === '/api/maps' && method === 'GET' && !user && db.hot) {
      const text = this.keptList(url);
      return new Response(text.body, { status: text.status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
    }
    /* signed in, not staff and no maps of your own: the guest list (kept above) with your own votes and favorites laid
       on it. The same answer the full build gives you (its only per-viewer parts are those two, your own maps and
       staff marks), from two indexed lookups instead of ~30 statements and a sort per request (db-bench --mix: the
       signed-in map list was 39% of World's time) */
    if (path === '/api/maps' && method === 'GET' && user && db.hot && !this.can(user, 'maps') && !db.sql.get('SELECT 1 FROM maps WHERE author_id = ? LIMIT 1', user.id)) {
      const text = this.keptList(url);
      if (text.status !== 200) return new Response(text.body, { status: text.status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
      const votes = db.sql.all<{ map_id: string; vote: number }>('SELECT map_id, vote FROM map_votes WHERE user_id = ?', user.id);
      const favs = db.sql.all<{ map_id: string }>('SELECT map_id FROM map_favs WHERE user_id = ?', user.id);
      let body = text.body;
      if (votes.length || favs.length) {
        const mv = new Map(votes.map((v) => [v.map_id, v.vote > 0 ? 1 : v.vote < 0 ? -1 : 2]));
        const mf = new Set(favs.map((f) => f.map_id));
        let list = parsedLists.get(text);
        if (!list) parsedLists.set(text, (list = (JSON.parse(body) as { maps: ListedMap[] }).maps));
        if (list.some((m) => mv.has(m.id) || mf.has(m.id))) body = JSON.stringify({ maps: list.map((m) => (mv.has(m.id) || mf.has(m.id) ? { ...m, myVote: mv.get(m.id) ?? 0, myFav: mf.has(m.id) } : m)) });
      }
      return new Response(body, { status: 200, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
    }
    if (path === '/api/maps' && method === 'GET') {
      const r = this.mapsListText(url, user);
      return new Response(r.body, { status: r.status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
    }
    /* a map's rating, and voting on it: { vote: 1 | -1 | 0 }, 0 clears it */
    const votePath = /^\/api\/maps\/([^/]+)\/vote$/.exec(path);
    if (votePath && (method === 'GET' || method === 'POST')) {
      const id = decodeParam(votePath[1]);
      if (id === null) return json(400, { error: 'That map id is not valid.' });
      const published = isPublishedId(id) ? db.mapMode(id) : undefined;
      if (!BUILTIN_BY_ID[id] && !published) return json(404, { error: 'No such map.' });
      const own = !!user && !!published && published.author_id === user.id;
      let coins = 0;
      if (method === 'POST') {
        if (!user) return json(401, { error: 'Sign in to vote.' });
        if (limited(`vote:${user.id}`, limit('api.vote.count'), limit('api.vote.ms')) || limited(`vote-ip:${networkOf(ip)}`, limit('api.vote-ip.count'), limit('api.vote-ip.ms'))) return json(429, { error: 'Too many votes. Wait a minute.' });
        if (own) return json(403, { error: 'You can’t rate your own map.' });
        const b = await this.body(req);
        const vote = b.vote;
        if (vote !== 1 && vote !== -1 && vote !== 0 && vote !== 2) return json(400, { error: 'Send { vote: 1, -1, 2 (meh) or 0 }.' });
        const net = published ? await netKey(db, ip) : '';
        coins = (db.setVote(id, user.id, vote, Date.now()), 0);
        if (published && vote === 1) {}
        /* a trial or hot map (maptests.ts): counted too when they played it in full */
        if (published) hotVote(db, id, user, net, vote);
      }
      /* trial and hot maps say whether your rating counts (the end screen offers it only then) */
      const trial = published ? hotRateInfo(db, id, user) : null;
      return json(200, { ...ratingOf(db, id, user?.id ?? null), own, ...(trial ? { trial } : {}), ...(coins ? { coins } : {}) });
    }
    /* one player's published maps, a page at a time (the profile's Maps tab; numbered pages, shared/paging.ts): public
       ones for everyone, their unlisted and private ones too for themselves; maps an admin hid only for map staff */
    const byPath = /^\/api\/maps-by\/([^/]{1,40})$/.exec(path);
    if (byPath && method === 'GET') {
      /* (a malformed escape, /api/maps-by/%E0: 400, decodeParam) */
      const name = decodeParam(byPath[1]);
      if (name === null) return json(400, { error: 'That name is not valid.' });
      const who = db.userByName(name);
      if (!who) return json(404, { error: 'No player by that name.' });
      const self = user?.id === who.id;
      /* (archived and hidden maps left out for everyone, their maker and staff too: hiddenMaps) */
      const hidden = [...this.hiddenMaps()];
      return json(200, mapsByPage(db, who.id, { self, hidden, page: parsePage(url.searchParams.get('page')) }));
    }
    /* a few maps at a glance (the end-of-game vote): plays, likes, when added, and whether it's being tested */
    if (path === '/api/maps/brief' && method === 'GET') {
      const ids = (url.searchParams.get('ids') ?? '').split(',').filter(Boolean).slice(0, 12);
      const maps: Record<string, { up: number; down: number; plays: number; created: number | null; testing: boolean }> = {};
      for (const id of ids) {
        if (!this.mapFor(id, user)) continue;
        const t = db.voteTotal(id);
        const test = mapTest(db, id);
        const created = BUILTIN_BY_ID[id] ? builtinAdded(id) : (db.mapById(id) as { created?: number } | undefined)?.created ?? null;
        maps[id] = { up: t.up, down: t.down, plays: db.mapStat(id)?.plays ?? 0, created, testing: test?.status === 'testing' && !test.veto };
      }
      return json(200, { maps });
    }
    
    if (path.startsWith('/api/maps/') && path.endsWith('/stats') && method === 'GET') {
      const id = path.slice('/api/maps/'.length, -'/stats'.length);
      /* (the map once: its JSON parsed for the 404 check and the trial rules, its version for the cached quality) */
      const row = id.startsWith('u-') ? db.mapById(id) as { def: string; updated: number } | undefined : undefined;
      const def = BUILTIN_BY_ID[id] ?? (row ? (JSON.parse(row.def) as MapDef) : null);
      if (!def) return json(404, { error: 'No such map.' });
      const st = db.mapStat(id), g = db.mapGames(id);
      const mine = user ? db.mapMine(id, user.id) : null;
      /* the Maps page's numbers for it (mapPlaces.ts): this week and last, players, heat, its place in each list and its
         badges, from its map_rank row and the places kept in memory */
      const now = Date.now();
      const rk = db.sql.get<StatsRow & { week: number; created: number; updated: number }>(`SELECT week, created, updated, ${STATS_COLS} FROM map_rank WHERE id = ?`, id);
      const placeSet = placesOf(db, this.hiddenMaps(), now);
      const places = placeSet.places.get(id);
      return json(200, {
        ...listStatsOf(id, rk, placeSet, now),
        week: rk?.week ?? 0,
        ...(places ? { places } : {}),
        ...(rk?.updated && !BUILTIN_BY_ID[id] ? { updated: rk.updated } : {}),
        plays: st?.plays ?? 0,
        lastPlayed: st?.last_played || null,
        games: g.games,
        avgSeconds: g.ticks ? Math.round(g.ticks / 60) : 0,
        redWins: g.red ?? 0,
        blueWins: g.blue ?? 0,
        ties: g.ties ?? 0,
        avgCaps: g.caps ? Math.round(g.caps * 10) / 10 : 0,
        leaders: db.mapLeaders(id),
        mine: mine && mine.games ? { games: mine.games, wins: mine.wins ?? 0, caps: mine.caps ?? 0, returns: mine.returns ?? 0 } : null,
        test: mapTest(db, id),
        eligible: id.startsWith('u-') ? testEligibility(db, id, def, row?.updated) : undefined,
        favs: db.sql.get<{ n: number }>('SELECT COUNT(*) n FROM map_favs WHERE map_id = ?', id)?.n ?? 0,
        lists: db.sql.get<{ n: number }>('SELECT COUNT(DISTINCT list_id) n FROM map_list_items WHERE map_id = ?', id)?.n ?? 0,
        comments: commentCount(db.sql, id),
      });
    }
    const commentsPath = /^\/api\/maps\/([^/]+)\/comments(?:\/(\d+)(\/report)?)?$/.exec(path);
    if (commentsPath) {
      const id = decodeParam(commentsPath[1]);
      if (id === null) return json(400, { error: 'That map id is not valid.' });
      const def = this.resolveMap(id);
      if (!def) return json(404, { error: 'No such map.' });
      const makerOf = (mid: string) => (mid.startsWith('u-') ? db.mapById(mid)?.author_id ?? null : null);
      /* map editors and moderators may remove any comment (logged) */
      const staffComments = !!user && (this.can(user, 'maps') || this.can(user, 'moderate'));
      const canModerate = !!user && (staffComments || makerOf(id) === user.id);
      if (method === 'GET' && !commentsPath[2]) return json(200, { comments: listComments(db.sql, id, user, canModerate) });
      if (!user) return json(401, { error: 'Sign in to comment.' });
      if (commentsPath[3]) {
        if (method !== 'POST') return json(405, { error: 'Not allowed.' });
        const b = await this.body(req);
        const err = reportComment(db.sql, id, Number(commentsPath[2]), user, b.reason);
        return err ? json(err.status, { error: err.error }) : json(200, { ok: true });
      }
      if (method === 'POST' && !commentsPath[2]) {
        const b = await this.body(req);
        const r = addComment(db.sql, id, def.name, makerOf(id), user, b.body);
        return typeof r === 'string' ? json(400, { error: r }) : json(200, { comments: listComments(db.sql, id, user, canModerate) });
      }
      if (method === 'DELETE' && commentsPath[2]) {
        const c = db.sql.get<{ user_id: number; body: string }>('SELECT user_id, body FROM map_comments WHERE id = ?', Number(commentsPath[2]));
        const ok = removeComment(db.sql, Number(commentsPath[2]), user, makerOf, staffComments);
        if (ok && c && c.user_id !== user.id && makerOf(id) !== user.id) logStaff(db.sql, user, 'delete comment', { kind: 'map', ref: id, name: def.name }, `by ${db.userById(c.user_id)?.name ?? 'someone'}: ${c.body}`, this.can(user, 'admin') ? 'admin' : this.can(user, 'moderate') ? 'mod' : 'maps');
        return ok ? json(200, { comments: listComments(db.sql, id, user, canModerate) }) : json(403, { error: 'You can’t remove that.' });
      }
    }
    /* the maker (or an admin) puts a published map up for testing in Quick Play, or takes it out: { on } */
    const testPath = /^\/api\/maps\/(u-[^/]+)\/test$/.exec(path);
    if (testPath && method === 'POST') {
      if (!user) return json(401, { error: 'Sign in first.' });
      const id = decodeParam(testPath[1]);
      if (id === null) return json(400, { error: 'That map id is not valid.' });
      const row = db.mapById(id);
      if (!row) return json(404, { error: 'No such map.' });
      if (row.author_id !== user.id && !this.can(user, 'maps')) return json(403, { error: 'Only its maker can do that.' });
      const b = await this.body(req);
      if (b.on && row.visibility !== 'public') return json(400, { error: 'Make it public to test it in Quick Play.' });
      const bad = setTesting(db, id, row.author_id, JSON.parse(row.def) as MapDef, !!b.on);
      if (!bad && row.author_id !== user.id) logStaff(db.sql, user, b.on ? 'test on' : 'test off', { kind: 'map', ref: id, name: this.resolveMap(id)?.name ?? id });
      return bad ? json(400, { error: bad }) : json(200, { test: mapTest(db, id) });
    }
    
    const partyVeto = /^\/api\/admin\/party-maps\/([^/]+)$/.exec(path);
    if (partyVeto && method === 'POST') {
      if (!user || !this.can(user, 'maps')) return json(403, { error: 'Map editors only.' });
      const b = await this.body(req);
      if (typeof b.veto !== 'boolean') return json(400, { error: 'Say veto true or false.' });
      const vetoId = decodeParam(partyVeto[1]);
      if (vetoId === null) return json(400, { error: 'That map id is not valid.' });
      if (!setPartyVeto(db, user, vetoId, b.veto)) return json(404, { error: 'No such map.' });
      return json(200, { maps: partyCandidates(db) });
    }
    
    const adminTest = /^\/api\/admin\/map-tests\/([^/]+)$/.exec(path);
    if (adminTest && method === 'POST') {
      if (!user || !this.can(user, 'maps')) return json(403, { error: 'Map editors only.' });
      const id = decodeParam(adminTest[1]);
      if (id === null) return json(400, { error: 'That map id is not valid.' });
      const b = await this.body(req);
      /* { veto }: out of trials and the rotation for good, or back (maptests.ts setVeto) */
      if (typeof b.veto === 'boolean') {
        if (!isPublishedId(id) || !db.mapById(id)) return json(404, { error: 'No such map.' });
        const was = mapTest(db, id);
        if (!setVeto(db, id, b.veto)) return json(404, { error: 'That map isn’t in the trials.' });
        logStaff(db.sql, user, b.veto ? 'hot veto' : 'hot unveto', { kind: 'map', ref: id, name: this.resolveMap(id)?.name ?? id }, was ? `was ${was.status}` : '');
        this.pinSync(true);
        return json(200, { tests: allTests(db) });
      }
      const t = mapTest(db, id);
      if (!t) return json(404, { error: 'That map isn’t being tested.' });
      if (b.add) {
        const defaults = Object.fromEntries(QUEUES.map((q) => [q, rotationFor(q)])) as Rotation;
        /* (an empty saved list means the default one, so it's kept, not replaced by this one map) */
        const savedRot = this.savedRotation();
        const rotation = Object.fromEntries(QUEUES.map((q) => [q, savedRot?.[q]?.length ? savedRot[q] : defaults[q]])) as Rotation;
        for (const q of [t.queue, 'any'] as Queue[]) if (!rotation[q].includes(id)) rotation[q] = [...rotation[q], id];
        db.setSetting(ROTATION_KEY, JSON.stringify(rotation));
        
      }
      finishTest(db, id, !!b.add);
      logStaff(db.sql, user, b.add ? 'test added' : 'test ended', { kind: 'map', ref: id, name: this.resolveMap(id)?.name ?? id }, b.add ? `into ${QUEUE_LABEL[t.queue as Queue] ?? t.queue}` : '');
      this.pinSync(true);
      return json(200, { tests: allTests(db) });
    }
    const creditPath = /^\/api\/admin\/map-credit\/(u-[^/]+)$/.exec(path);
    if (creditPath && method === 'POST') {
      if (!user || !this.can(user, 'maps')) return json(403, { error: 'Map editors only.' });
      const id = decodeParam(creditPath[1]);
      if (id === null) return json(400, { error: 'That map id is not valid.' });
      const b = await this.body(req);
      const to = typeof b.user === 'string' && b.user.trim() ? db.userByName(b.user.trim()) : null;
      if (typeof b.user === 'string' && b.user.trim() && !to) return json(404, { error: 'No player by that name.' });
      const bad = linkCredit(db, id, to?.id ?? null);
      if (bad) return json(400, { error: bad });
      logStaff(db.sql, user, 'map credit', { kind: 'map', ref: id, name: this.resolveMap(id)?.name ?? id }, to ? `to ${to.name}` : 'cleared');
      return json(200, { credit: creditView(db, id) });
    }
    if (path.startsWith('/api/maps/') && method === 'GET') {
      const id = path.slice('/api/maps/'.length);
      /* a deleted built-in map: gone, its page says so (builtinRemoved.ts) */
      if (isDeletedBuiltin(id)) return json(410, { error: DELETED_MSG, deleted: true });
      let def = this.mapFor(id, user);
      const row = BUILTIN_BY_ID[id] ? undefined : (db.mapById(id) as { created?: number; author_id?: number | null; visibility?: string } | undefined);
      let pinned: ReturnType<typeof pinView> = null, shown: number | null = null;
      if (MAP_PIN_ON && def && row) {
        const own = !!user && (row.author_id === user.id || this.isAdmin(user));
        pinned = pinView(db, id, own);
        const v = url.searchParams.get('v');
        if (v === 'rotation' && pinned) {
          def = pinnedDef(db, id) ?? def;
          shown = pinned.pin.version;
        } else if (v && /^\d+$/.test(v)) {
          if (!pinned && !(user && (row.author_id === user.id || this.isAdmin(user)))) return json(403, { error: 'Only its maker can see its versions.' });
          def = versionDef(db, id, Number(v), own);
          if (!def) return json(404, { error: 'No such version.' });
          shown = Number(v);
        }
      }
      const created = BUILTIN_BY_ID[id] ? builtinAdded(id) : row?.created ?? null;
      const vis = row ? { visibility: isVisibility(row.visibility) ? row.visibility : 'public', own: !!user && row.author_id === user.id } : {};
      /* collaborators (mapShares.ts): the editors, for "With ..." in its byline, and whether you are one */
      const people = row ? { with: mapCollaborators(db.sql, id), ...(user && row.author_id !== user.id && collaboratesOn(db.sql, id, user.id) ? { collaborator: true } : {}) } : {};
      /* a map that credits someone else: the royalty split and whether they claimed it (mapCredit.ts) */
      const credit = row && def ? creditView(db, id) : null;
      const earned = null;
      const gone = row ? deletionOf(db.sql, id) : undefined;
      return def ? json(200, { map: def, created, ...vis, ...people, ...(credit ? { credit } : {}), ...(earned ? { earned } : {}), ...ratingOf(db, id, user?.id ?? null), ...(pinned ? { pin: pinned.pin, versions: pinned.versions } : {}), ...(shown !== null ? { shown } : {}), ...(MAP_PIN_ON && row && isTakenDown(db.sql, id) ? { takenDown: true } : {}), ...(MAP_PIN_ON && row ? clearOfShown(db.sql, id, shown) : {}), ...(firstOn() && MAP_PIN_ON && row && def ? pageClear(db, id, def, clearOfShown(db.sql, id, shown).cleared, row.author_id ?? null) : {}), ...(isRemovedBuiltin(id) ? { archived: true } : {}), ...(gone ? { deleted: { by: gone.by_name, at: gone.at } } : {}) }) : json(404, { error: 'No such map.' });
    }
    /* the editor's Publish: does this map need a clear, and who cleared it (mapClears.ts). Reads only. */
    if (MAP_PIN_ON && path === '/api/maps/clear-check' && method === 'POST') {
      if (!user) return json(401, { error: 'Sign in first.' });
      const b = await this.body(req, MAP_BODY_MAX);
      const def = b.map as MapDef;
      const gate = def ? mapBodyProblem(def) : null;
      if (gate) return json(400, { error: gate });
      if (!def || validateMap(def).length) return json(400, { error: 'Send { map }.' });
      const kind = clearKindOf(def);
      const existing = typeof def.id === 'string' && def.id.startsWith('u-') ? db.mapById(def.id) : undefined;
      if (!kind || (existing && existing.author_id !== user.id && b.asAdmin === true && this.can(user, 'maps'))) return json(200, { need: null, cleared: null });
      const fromDoc = typeof b.draft === 'string' ? b.draft : null;
      const probe = this.cleanPublished(def, 'probe', user.name);
      /* (clear it first, clearFirst.ts clearRule: the same rule POST /api/maps runs, for each visibility; `gates` says
         where it would be refused now, `run` whether the page can clear it alone; the switches off: as before) */
      if (ruleOn()) {
        const who = clearers(db.sql, user.id, [fromDoc, existing?.id]);
        const mine = existing && existing.author_id === user.id ? existing : undefined;
        const before = mine ? { def: this.cleanPublished(JSON.parse(mine.def) as MapDef, 'probe', user.name), vis: visibilityOf(db.sql, mine.id) ?? 'public', mapId: mine.id } : null;
        const at = (vis: MapVisibility) => clearRule(db, { def: probe, vis, who, path: 'publish', before });
        const pub = at('public'), unl = at('unlisted'), pri = at('private');
        return json(200, { need: kind, kind: pub.kind, cleared: pub.cleared, gate: pub.refuse, gates: { public: pub.refuse, unlisted: unl.refuse, private: pri.refuse }, run: pub.run });
      }
      return json(200, { need: kind, cleared: clearBy(db, mapHash(probe), clearers(db.sql, user.id, [fromDoc, existing?.id])) });
    }
    if (path === '/api/maps' && method === 'POST') {
      if (!user) return json(401, { error: 'Sign in to publish maps.' });
      /* every try counts, before the body is read or checked (MAP_PUBLISH_TRIES_HOUR) */
      const tries = limitedAll([[`map:${user.id}`, MAP_PUBLISH_TRIES_HOUR, 60 * 60_000]]);
      if (tries) return json(429, { error: `Too many tries. Try again in ${Math.max(1, Math.ceil(tries.ms / 60_000))} min.` });
      /* MAP_PUBLISH_HOUR and MAP_PUBLISH_DAY, kept in the database so a restart of World does not reset them
         (mapRoom.ts publishFull; each publish that went through counts) */
      const full = publishFull(db.sql, user.id, MAP_PUBLISH_HOUR, MAP_PUBLISH_DAY);
      if (full) {
        const e = full.i === 0 ? errLine('map.publishHour', { max: MAP_PUBLISH_HOUR, n: Math.max(1, Math.ceil(full.ms / 60_000)) }) : errLine('map.publishDay', { max: MAP_PUBLISH_DAY, n: Math.max(1, Math.ceil(full.ms / 3_600_000)) });
        return json(429, { error: e.msg, code: e.c, params: e.p });
      }
      const b = await this.body(req, MAP_BODY_MAX);
      const def = b.map as MapDef;
      /* (bounded before any parse: shared/mapGate.ts) */
      const gate = mapBodyProblem(def);
      if (gate) return json(400, { error: gate });
      const errs = validateMap(def);
      /* map hints' caps (shared/mapHints.ts; the editor's Check tab shows the same) */
      { const hp = hintsProblem(def?.art); if (hp) errs.push(hp); }
      /* signs are public text: the word filter applies */
      if ([def.signs, ...(Array.isArray(def.layers) ? def.layers.map((L) => L?.signs) : [])].some((g) => Object.values(cleanSigns(g) ?? {}).some((t) => signBlocked(t)))) errs.push('A sign has words that can’t be used.');
      if ((cleanDecor((def.art as { decor?: unknown } | undefined)?.decor)?.items ?? []).some((it) => it[7] && signBlocked(it[7]))) errs.push('A decoration sign has words that can’t be used.');
      /* the name and description are public too */
      if (signBlocked(String(def?.name ?? '')) || (typeof def?.description === 'string' && signBlocked(def.description))) errs.push('The name or description has words that can’t be used.');
      if (errs.length) return json(400, { error: errs.join(' ') });
      const now = Date.now();
      const clean = (d: MapDef, id: string): MapDef => this.cleanPublished(d, id, user.name);
      const existing = typeof def.id === 'string' && def.id.startsWith('u-') ? db.mapById(def.id) : undefined;
      const fromDoc = typeof b.draft === 'string' ? b.draft : null;
      if ((fromDoc && /^d-/.test(fromDoc) && docOwner(db.sql, fromDoc) !== null && docOwner(db.sql, fromDoc) !== user.id) || (existing && existing.author_id !== user.id && collaboratesOn(db.sql, existing.id, user.id) && b.asAdmin !== true)) {
        return json(403, { error: 'Only the owner can publish this map.' });
      }
      /* its maker updates it; an admin may too (asAdmin), and it keeps its maker's name */
      /* { visibility }: public (the default), unlisted or private (mapVisibility.ts); an update without it keeps it */
      const visibility = isVisibility(b.visibility) ? b.visibility : undefined;
      /* one title per map per author (shared/mapTitles.ts): an update that keeps its title always saves */
      if (PAGING_LIVE) {
        const updating = !!existing && (existing.author_id === user.id || (b.asAdmin === true && this.can(user, 'maps')));
        const clash = titleTakenBy(db.sql, updating ? existing!.author_id : user.id, String(def.name ?? ''), updating ? existing!.id : null, updating ? (existing as { name?: string }).name ?? null : null);
        if (clash) return json(409, { error: dupeTitleMsg(String(def.name ?? '')), title: true });
      }
      /* clears (mapClears.ts): a version is published once the publisher or a co-editor cleared that exact map in a
         game on a server; staff edits of someone else's map and modes with no clear are exempt */
      let cleared: MapClear | null = null;
      const staffEdit = !!(existing && existing.author_id !== user.id && b.asAdmin === true && this.can(user, 'maps'));
      {
        const probe = clean(def, 'probe');
        const upd = existing && (existing.author_id === user.id || staffEdit) ? existing : undefined;
        const before = upd ? { def: clean(JSON.parse(upd.def) as MapDef, 'probe'), vis: visibilityOf(db.sql, upd.id) ?? 'public', mapId: upd.id } : null;
        const v = clearRule(db, { def: probe, vis: visibility ?? before?.vis ?? 'public', who: clearers(db.sql, user.id, [fromDoc, existing?.id]), path: 'publish', before, staff: staffEdit });
        if (v.refuse) return json(400, v.body);
        cleared = v.cleared;
      }
      /* the map and its new version row count in its maker's room for maps (mapRoom.ts): a publish that would grow
         it past the room is refused and keeps nothing; one that does not grow it (an account over its room from
         before) still goes */
      const inRoom = (maker: UserRow | undefined, fn: () => void): Response | null => {
        try {
          if (maker) withMapRoom(db.sql, maker, fn);
          else fn();
          return null;
        } catch (e) {
          if (e instanceof MapRoomFull) return json(roomStatus(e), roomBody(e, maker?.id === user.id, maker ? maker.display_name || maker.name : ''));
          throw e;
        }
      };
      if (existing && (existing.author_id === user.id || (b.asAdmin === true && this.can(user, 'maps')))) {
        const d = { ...clean(def, def.id), author: existing.author_id === user.id ? user.name : ((existing as { author?: string }).author ?? user.name) };
        const no = inRoom(existing.author_id === user.id ? user : existing.author_id !== null ? db.userById(existing.author_id) : undefined, () => {
          db.updateMap(d.name, JSON.stringify(d), now, d.id);
          recordMapSave(db.sql, existing as never, d, user, b.note);
        });
        if (no) return no;
        publishDone(db.sql, user.id, now);
        if (cleared) stampClear(db.sql, d.id, cleared);
        if (!staffEdit) stampLabel(db.sql, d.id, d, cleared);
        if (existing.author_id !== user.id) logStaff(db.sql, user, 'edit map', { kind: 'map', ref: d.id, name: d.name }, `by ${d.author}`);
        if (visibility) setVisibility({ db, user, isAdmin: (u) => this.isAdmin(u), onPublic: (mid, name, author) => this.announceMap(mid, name, author) }, d.id, visibility, user);
        /* a save may have made it good enough for the hot maps trials (maptests.ts; nothing if it's known there) */
        enrollHot(db, d.id, now);
        return json(200, { map: d, visibility: visibilityOf(db.sql, d.id) });
      }
      const id = `u-${randomToken(8).replace(/[^a-z0-9]/gi, '').slice(0, 10).toLowerCase()}`;
      const d = clean(def, id);
      const no = inRoom(user, () => {
        db.insertMap(id, d.name, user.id, user.name, JSON.stringify(d), now, now);
        recordFirstPublish(db.sql, d, user, b.note);
        /* published from a draft: the draft now updates this map (a shared draft's session saves keep it) */
        if (fromDoc && /^d-/.test(fromDoc) && ownMapId(db.sql, user.id, id)) db.sql.run("UPDATE map_drafts SET published = ?, def = json_set(def, '$.id', ?) WHERE id = ? AND user_id = ?", id, id, fromDoc, user.id);
      });
      if (no) return no;
      publishDone(db.sql, user.id, now);
      if (cleared) stampClear(db.sql, id, cleared);
      stampLabel(db.sql, id, d, cleared);
      if (visibility && visibility !== 'public') db.sql.run('UPDATE maps SET visibility = ? WHERE id = ?', visibility, id);
      
      /* its editors who already changed it are credited now (coEditors.ts) */
      if (fromDoc && /^d-/.test(fromDoc)) {}
      /* the feed hears about public maps only; an unlisted or private one is news when it goes public */
      if (!visibility || visibility === 'public') logActivity(db, user.id, 'map', { map: d.name, id }, now);
      /* new public maps join the hot maps waiting line by themselves (maptests.ts) */
      enrollHot(db, id, now);
      return json(200, { map: d, visibility: visibility ?? 'public' });
    }
    /* import by link from Fortunate Maps (fortunate.ts): one map, kept an hour, a few per player */
    if (path.startsWith('/api/import/fortunate/')) return (await fortunateRoute(req, path, user ? `u:${user.id}` : `ip:${ip}`)) ?? json(404, { error: 'Not found.' });
    if (path.startsWith('/api/maps/') && method === 'DELETE') {
      if (!user) return json(401, { error: 'Sign in first.' });
      const id = path.slice('/api/maps/'.length);
      const row = db.mapById(id);
      if (!row) return json(404, { error: 'No such map.' });
      /* published maps are for good (mapPins.ts): the maker can't delete one; staff (map editors, moderators) take it
         down instead, which hides it and is logged */
      if (MAP_PIN_ON) {
        if (!this.can(user, 'maps') && !this.can(user, 'moderate')) return json(403, { error: row.author_id === user.id ? PERMANENT_MSG : 'Not your map.' });
        takeDown(db, id, user, () => setVisibility({ db, user, isAdmin: (u) => this.isAdmin(u) }, id, 'private', null));
        return json(200, { ok: true, takenDown: true });
      }
      if (row.author_id !== user.id && !this.can(user, 'maps')) return json(403, { error: 'Not your map.' });
      db.deleteMap(id);
      mapDeleted(db, user, row as never);
      return json(200, { ok: true });
    }
    return json(404, { error: 'Not found.' });
  }

  /* A map as publishing saves it: known fields only, each cleaned (POST /api/maps; with MAP_PIN_ON the editor's test
     games too, so a clear's hash is the hash of what gets published: mapClears.ts). */
  /* GET /api/maps's answer as JSON text (route; guests' copy is kept in World's memory, hotCache.ts) */
  private mapsListText(url: URL, user: UserRow | null): { status: number; body: string } {
    const db = this.db;
    /* ?sort=hot|top|new|plays|picks ranks the list (none keeps built-in maps first, then the latest published);
       ?lite=1 leaves out the maps themselves, for re-sorting a list the page already has */
    const sort = url.searchParams.get('sort');
    if (sort !== null && !isMapSort(sort)) return { status: 400, body: JSON.stringify({ error: 'Unknown sort.' }) };
    const lite = url.searchParams.get('lite') === '1';
    type Entry = { id: string; created?: number } & Record<string, unknown>;
    let maps: Entry[] = lite
      ? [
        ...LISTED_MAPS.map((m) => ({ id: m.id, name: m.name, author: m.author, mode: m.mode, gravity: m.gravity, created: builtinAdded(m.id), builtin: true })),
        ...db.mapsLite(user?.id).map((r) => ({ id: r.id, name: r.name, author: r.author, mode: r.mode, gravity: r.gravity ?? undefined, created: r.created, updated: r.updated, builtin: false, ...(r.visibility !== 'public' ? { visibility: r.visibility } : {}) })),
      ]
      : [
        ...LISTED_MAPS.map((m) => ({ ...m, created: builtinAdded(m.id), builtin: true })),
        ...db.mapsList(user?.id).map((r) => ({ ...(JSON.parse(r.def) as MapDef), created: r.created, updated: r.updated, builtin: false, ...(r.visibility !== 'public' ? { visibility: r.visibility } : {}) })),
      ];
    /* public maps for everyone; your own unlisted and private ones come too, marked `visibility`, for "Mine" */
    const saved = this.rotationPool();
    const rotation = new Set(QUEUES.flatMap((q) => (saved?.[q]?.length ? saved[q] : rotationFor(q))));
    const hidden = this.hiddenMaps();
    if (hidden.size) maps = maps.filter((m) => !hidden.has(m.id));
    for (const id of hidden) rotation.delete(id);
    /* (the listed maps' numbers only: mapScores.ts) */
    const ratings = rankedFor(db, maps.map((m) => m.id), user?.id ?? null);
    if (sort) maps = rank(maps, ratings, sort, rotation);
    /* hot and top leave out draft-quality maps, except your own: what you just published lists for you at once */
    const own = user ? new Set(db.sql.all<{ id: string }>('SELECT id FROM maps WHERE author_id = ?', user.id).map((r) => r.id)) : undefined;
    maps = withQuality(db, maps, sort, own);
    return { status: 200, body: JSON.stringify({ maps: maps.map((m) => ({ ...m, ...publicRating(ratings.get(m.id)) })) }) };
  }

  /* map-gate: called after validateMap on a gated body, or on a stored published map (validated when published) */
  cleanPublished(d: MapDef, id: string, author: string): MapDef {
    return withArt(d, withContraptions(d, withTraps(d, withObjects(d, {
        id, name: d.name.trim().slice(0, 40), author, mode: d.mode, gravity: d.gravity || undefined,
        description: typeof d.description === 'string' ? d.description.slice(0, 280) : undefined,
        tiles: d.tiles, links: d.links ?? [], portals: d.portals ?? [], oneWay: d.oneWay ?? [], spawnZones: d.spawnZones, scoreIn: d.scoreIn === 'own' ? 'own' : undefined, portalRest: d.portalRest, tileRest: d.tileRest, puPick: d.puPick, puPickAll: d.puPickAll, buttonHold: d.buttonHold, buttonHoldAll: d.buttonHoldAll, spawnOpts: d.spawnOpts, spawnAll: d.spawnAll, portalRestAll: d.portalRestAll,
        checkpoints: d.checkpoints === 'team' ? 'team' : undefined, holdWin: d.holdWin === 1 || d.holdWin === 2 ? d.holdWin : undefined, tags: cleanTags(d.tags).tags.length ? cleanTags(d.tags).tags : undefined, ...cleanPhase3(d), timedRuns: cleanTimedRuns(d.timedRuns, d.mode), ...cleanModeFields(d), oneWayWeight: cleanWeights(d.oneWayWeight), portalRoute: cleanRoutes(d.portalRoute), holes: cleanHoles(d.holes), wallMat: cleanWallMat(d.wallMat), shapes: cleanShapes(d.shapes), drawn: cleanDrawn(d.drawn, d.tiles), wallStyle: cleanWallStyle(d.wallStyle),
        conveyorSpeed: cleanPresets(d.conveyorSpeed, CONVEYOR_SPEEDS), tileTeam: cleanTileTeam(d.tileTeam), bumperKick: cleanPresets(d.bumperKick, BUMPER_KICKS), signs: cleanSigns(d.signs), tether: cleanTether(d.tether), classic: cleanClassic(d.classic), bouncy: cleanBouncy(d.bouncy), sling: cleanSling(d.sling), collisions: cleanCollisions(d.collisions), tagging: cleanTagging(d.tagging), puMystery: cleanPuMystery(d.puMystery), powerups: cleanMapPowerups(d.powerups, !!d.gravity), puReroll: cleanPuReroll(d.puReroll), minimap: cleanMinimap(d.minimap), chatBubbles: cleanChatBubbles(d.chatBubbles), pieceOpts: cleanPieceOpts(d.pieceOpts), layers: cleanLayers(d.layers, d.tiles), game: cleanMapGame(d.game, d),
        source: d.source && typeof d.source.author === 'string'
          ? { from: String(d.source.from ?? '').slice(0, 60), author: d.source.author.slice(0, 60), url: typeof d.source.url === 'string' && /^https:\/\//.test(d.source.url) ? d.source.url.slice(0, 200) : undefined }
          : undefined,
      })), cleanStyle));
  }

  /* A map became public after being published unlisted or private: the activity feed hears about it then, once. */
  private announceMap(id: string, name: string, authorId: number | null) {
    if (authorId === null) return;
    /* and it can try out for the rotation now (maptests.ts) */
    enrollHot(this.db, id);
    if (this.db.sql.get("SELECT 1 FROM activity WHERE kind = 'map' AND json_extract(data, '$.id') = ? LIMIT 1", id)) return;
    logActivity(this.db, authorId, 'map', { map: name, id });
  }

  /* A free reserved name from a Google name: cleaned, at least 3 long, with a number added if it's taken. */
  private suggestName(raw: string) {
    let base = cleanName(raw.replace(/[^A-Za-z0-9_ .-]/g, '')).replace(/^[ .-]+|[ -]+$/g, '').slice(0, 16).trim();
    if (GUESTY_RE.test(base)) base = '';
    if (base.length < 3) base = `${base || 'Ball'}${base ? ' Ball' : ''}`.slice(0, 16);
    const free = (n: string) => !nameProblem(n) && !this.db.userByName(n) && classicgameNameOwner(this.db.sql, n) === null;
    if (free(base)) return base;
    for (let i = 0; i < 20; i++) {
      const n = String(Math.floor(10 + Math.random() * (i < 10 ? 90 : 9990)));
      const pick = `${base.slice(0, 15 - n.length).trim()} ${n}`;
      if (free(pick)) return pick;
    }
    return '';
  }
}

/* the clear a map page shows (mapClears.ts): the shown version's, else the newest version's */
function clearOfShown(sql: Sql, id: string, shown: number | null): { cleared?: MapClear } {
  const vid = shown ?? sql.get<{ id: number }>('SELECT id FROM map_versions WHERE map_id = ? ORDER BY id DESC LIMIT 1', id)?.id;
  const c = vid ? versionClear(sql, vid) : null;
  return c ? { cleared: c } : {};
}
