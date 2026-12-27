import { StatsEndLine } from '../ui/statsQuick';
import { FRAME_TIMES, INPUT_NOW, LOW_LATENCY_CANVAS, SUBPIXEL_CAMERA } from '../../shared/frameLive';
import { PaceMeter } from '../game/framePacing';

import { CourseBack, CourseEndFoot, courseBackOf, courseTripOf } from '../game/courseEnd';
import { SpotSlot } from '../ui/spotSlot';
import { YourNetMark } from '../ui/yourNet';
import { RankedCountQuiet, RankedJoining, RankedMatchBadge, forfeitAsk, forfeitButton, forfeitOffer, isRankedGame } from '../ui/rankedBadge';
import { FLAG_KIND_NAME, FLAG_KIND_SHORT } from '../../shared/captureLive';
import { lineLabel } from '../../shared/maps/queues';
import { lineOf } from '../../shared/maps/queues';
import { RegionNote } from '../ui/regionNote';

import { BACKUP_NOTE, RUNS_SHORT, regionRuns, type RoomRuns } from '../../shared/roomRuns';
import { RUST_LABEL, RUST_NOT_HERE, RUST_NOTE, RUST_NOTE_TITLE, rustMarkOf, rustRoomRegion, rustShown } from '../../shared/rustTest';
import { DEDICATED_CITY } from '../../shared/status';
import { chipCarrier, flagCue, flagCueLabel } from '../game/flagCue';
import { AUTO_FAST, AUTO_FAST_SHARE, AUTO_OLD_OFF, CROWD_AUTO, FLOOR_AHEAD, FLOOR_AIM, FLOOR_WARM, FPS_FLOOR, START_LIGHT } from '../../shared/clientPerfLive';
import { AUTO_SLOW_FRAMES, HUD_MEMO, HUD_FINE, HUD_SPLIT, NETSTAT_CANVAS, REACT_QUIET, REACT_TRANSITIONS, SLOW_START, slowDevice, GC_PAGE, GC_FINALE } from '../../shared/clientPerfLive';
import { FinaleRing } from '../game/finaleRing';
import { isMeta, letGoAll, metaLetGo } from '../game/heldKeys';
import { TakeCounts } from '../game/takeCount';
import { TakeoverPan } from '../game/takeoverPan';
import { LIGHT_NET_ON } from '../../shared/lightNetLive';
import { HudTicks, useHudTicks } from '../game/hudTicks';
import { liveTitleTick } from '../game/tabTitleLive';
import { HudStore, useClientSel, useClientTick, useClientTickEvery, useHudStore } from '../game/useClient';
import { useSbBoard } from '../game/sbDemand';
import { GPU_LINE, PROBE_MID_STEPS, PROBE_START, PROBE_UP_MS, PU_MEMO, SOFT_NO_BLUR } from '../../shared/clientPerfLive';
import { AUTO2, AUTO3, AUTO_CALM, AUTO_LIGHT, AUTO_LIGHT_ANY, AUTO_LIGHT_ANY_SHARE, AUTO_LIGHT_EARLY, AUTO_LIGHT_PRED, AUTO_SKIP_NOOP, BANNER_TRIM, HUD_SEL } from '../../shared/clientPerfLive';
import { setPageFx, resetPageFx } from '../game/pageFx';
import { lagGate, lagShow } from '../game/lagGate';
import { badFrames, crowdSteps, judgeFrames, withCrowd, floorFor, floorJudge, floorEnough, floorOrder, floorTake, floorUpFor, loadFloor, saveFloor, bigRoomNext, floorEventSteps, floorEvKey, floorStart, loadFloorEv, loadFloorRec, saveFloorEv, floorWarm, FLOOR_WARM_MS, floorAimFor, floorAimed, FLOOR_AIM_AFTER_MS, FLOOR_EV_HOLD_MS, type FloorEvent, FLOOR_AUTO_GRACE_MS, FLOOR_UP_MAX_MS, FLOOR_UP_MS } from '../game/autoNotch';
import { autoLevel, AUTO3_ORDER, AUTO_MAX, MISS_LINE, autoNote, autoPlain, noteAutoStep, autoCalm, autoEvent, autoQuiet, inQuiet, autoClass, autoFlags, autoFullAsk, autoLine, autoNotch, followNote, autoStep, isFloorStep, loadAuto3, nextStep, visitSteps, saveAuto3, saveNotch, softStart, savedNotch, setCanvasFx, stepFlags, stepHelped, stepsLine, type AutoStep } from '../game/autoNotch';
import { softwareCanvas } from '../game/backdropCull';

import { LOW_PAGEFX } from '../game/fxTiers';
import { DrawnCount, framePick, frameRate } from '../game/frameRate';
import { probeResult } from '../lib/perfProbe';

import { FfaColorPick } from '../ui/ffaPick';
import { kickOn } from '../../shared/simData/kick';
import { GameDrop } from '../ui/deployNotice';
import { SEAT_HOLD } from '../../shared/seatHoldLive';
import { objIndexOf, objSignAt } from '../../shared/objects';
import { memo, startTransition, useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { BotTag, FlairSlot } from '../ui/botTag';
import { ThumbButton, ThumbNote } from '../ui/thumbs';

import { PrestigeMark } from '../ui/prestige';
import { isTouch } from '../lib/device';
import { GameSound } from '../ui/muteButton';
import { gameJoinUrl, joinGameKind, keepLastGame, waitsFirst } from '../game/joinUrl';
import { clearPresses } from '../game/tryAgain';
import { takeEarlySocket } from '../game/earlySocket';
import { joinHold } from '../game/joinHold';
import { markGameReady } from '../lib/pageReady';
import { CLIPS_AFTER_FRAME_LIVE, MINIS_LATE_LIVE, PLAY_PARTS_LATE_LIVE } from '../../shared/loadingLive';
import { useFrameWait } from '../game/frameWait';
import { gameAwards } from '../game/awards';
import { capCallout, capsAreCaps } from '../game/capNames';
import { stateTeams, teamCountFor, teamIds, teamScore, teamsRanked } from '../../shared/fourTeams';
import { customTeamMax } from '../../shared/bigRoomsLive';
import { EndScoreN, TeamRanks } from '../game/fourTeamsUi';
import { WALL_STICK } from '../../shared/wallJump';
import { KEY_ACTION, KEY_BOOST, KEY_DOWN, KEY_ITEM, KEY_JUMP, KEY_LEFT, KEY_RIGHT, KEY_UP, PHYS, POWER, PUCK_ID, isBigBall, TEAM_BLUE, TEAM_RED, TEAM_SPEC, TIMING, TICK_RATE, spaceOrder, teamName, type PowerupKind, type Team } from '../../shared/constants';
import { puCode, puInfo, puName } from '../../shared/puInfo';
import { PAUSE_EXTEND_TIP, PAUSE_HOLD_TIP } from '../../shared/pause';
import { BF_ALIVE, BF_BLAST, BF_BLUE_FLAG, BF_FROZEN, BF_NEUTRAL_FLAG, BF_RED_FLAG, MAX_DEGREE, actionOf, blinkCharges, dashCharges, levelForXp, usesReservedName, xpForLevel, type Clip, type EndResult, type GameEvent, type PlayerInfo } from '../../shared/protocol';
import { TEST_GAME_LINE, testGameEnd } from '../../shared/testGame';
import { MODE_LABEL, layerLabel, type MapDef, type ParsedMap } from '../../shared/map';
import { IconFloors, floorsLabel, floorsOf, floorsTip } from '../ui/floors';
import { QUEUE_LABEL, isQueue, queueOf, type Queue } from '../../shared/maps/queues';
/* (the built-in maps load when a part that lists them is shown, not with this page's code: lib/builtinMaps.ts; the map vote
   loads its cards' maps alone, and which ids are built-in maps comes in a small index once the game is up:
   lib/builtinMap.ts) */
import { useBuiltinMaps } from '../lib/builtinMaps';
import { builtinIndexNow, loadBuiltinIndex, useBuiltinIndex, useBuiltinMapDefs } from '../lib/builtinMap';
import { isRemovedBuiltin } from '../../shared/removedMaps';
import { KNOCK_LIVE } from '../../shared/knockLive';
import { MapPreview } from '../ui/MapPreview';
import { HangMapPick, HangVoteLine } from '../ui/hangMaps';
import { EscPlay, HangLine, watchHangRoom } from '../ui/hangLine';
import { HANG_QUEUE_LIVE } from '../../shared/hangQueueLive';
import { MapSearch } from '../ui/MapSearch';
import type { ModePick } from '../ui/modeGrid';
import { MapPowerupsLine } from '../ui/mapPowerupsLine';
import { AddToList } from '../ui/mapLists';
import { MAP_PU_ON } from '../../shared/mapPuLive';
import { creditLine, mapCredit, mapInfo } from '../lib/mapInfo';
import { withEditors } from '../../shared/mapCredit';
import { setMusicGameMode, setMusicMode } from '../game/music';
import { musicModeFor } from '../lib/musicWhere';
import { BuildStamp } from '../ui/UpdateNotice';
import { GameClient, type BallView, type ChatLine } from '../game/client';
import { SIM } from '../game/simLink';
import { layerView } from '../../shared/mapLayers';
import { sizeOf } from '../../shared/simData/powers';
/* the layer a live ball is on (multi-layer maps), or undefined to keep the last one drawn */
/* a powerup's name and line here: the Wall Jump powerup is a Wall stick while the Wall jump rule is on (shared/wallJump.ts) */
/* (clientPerfLive.ts PU_MEMO) the game's powerups for the draw, worked out again only when the rules, the map's list or
   gravity is another object (a room message brings new ones), not every frame */
let puMemo: { r: unknown; g: boolean; p: unknown; v: PowerupKind[] } | null = null;
const puAllowedFor = (r: Parameters<typeof powerupsFor>[0], g: boolean, p: Parameters<typeof powerupsFor>[2]): PowerupKind[] => {
  if (!PU_MEMO) return powerupsFor(r, g, p);
  if (puMemo && puMemo.r === r && puMemo.g === g && puMemo.p === p) return puMemo.v;
  const v = powerupsFor(r, g, p);
  puMemo = { r, g, p, v };
  return v;
};
const puInfoNow = (c: { wallJumpNow: boolean } | null | undefined, k: PowerupKind): { name: string; desc: string } => (k === 'walljump' && c?.wallJumpNow ? WALL_STICK : puInfo(k));
const viewLayerOf = (b: BallView | undefined) => (b && b.flags & BF_ALIVE ? b.fl ?? 0 : undefined);
import { Renderer, COLORS, currentPack, puColor, setBackdrop, setPack, teamColor } from '../game/render';
import { portalTrip } from '../game/portalTrip';
import { teamMarksOn } from '../lib/colorVision';
import { textScaleOf } from '../lib/textSize';

import { setMapDeco } from '../game/wallDeco';
import { addSwapLine } from '../game/tetherArt';
import { addBlink, addZap } from '../game/zapArt';
import { SLOW_COLOR, addSlowWave } from '../game/slowArt';
import { rangeFlash, rangeOf } from '../game/rangeRings';
import { tetherMode } from '../../shared/tether';
import { slingOn } from '../../shared/teamMech';
import { canSwitchBalls } from '../../shared/spares';
import { selfPopOn } from '../../shared/selfPop';
import { introWanted } from '../game/introPan';
import { teamSfx, hazardSfx, gravPuSfx, ourFlagTaken } from '../game/sound';
import { grabCue, grabOnce } from '../game/grabOnce';
import { tiltDraw } from '../game/tiltArt';
import { ToastGlyph, type ToastIcon } from '../game/toastGlyph';
import { powerupsFor, ruleOn } from '../../shared/rules';
import { flagMarksOn } from '../../shared/flagMarks';
import { setTimersHostOff, timersOffByHost, timersShown } from '../game/respawnTimers';
import { routeHinter } from '../game/portalRoute';
import { BOXY_LIVE, sideZoom, viewZoomFor } from '../../shared/boxy';
import { testZoomOf } from '../editor/testZoom';
import { TrapSounds } from '../game/trapSound';
import { mapSounds } from '../game/mapSound';
import { Footing, onSurface } from '../game/rollContact';
import { powerupTicks, timingFor } from '../../shared/rules';
import { chatBubblesOn } from '../../shared/chatBubbles';
import { EXTRA_PU_COLOR } from '../game/powerArt';
import { springHooks } from '../game/pieceArt';
import { sfx, setVolume, toggleMute, isMuted, playHorn, updateRolling, soundEarly, crowdSfx, clank, boing, metalClank, heavyThud, announce, announceClear, overtimeStart, preloadClips, voiceBusy, seamTick, warmSounds, warmHorns, soundOff, afterEnd, whenEndHit } from '../game/sound';
import { PopSounds } from '../game/popSounds';
import { DeathDrift } from '../game/deathDrift';
import { SPAWN_PAN_MS, type SpawnPan, reducedMotion, spawnHoldMs, spawnPanAt, spawnPanDone, spawnPanMs, spawnWaitMs } from '../game/spawnPan';
import { DEFAULT_EMOTES } from '../../shared/unlocks';
import { Coin, PlusIcon, PlusMark } from '../ui/storebits';
import { BoardTitleMark } from '../ui/boardTitle';
import { CountryFlag, countryName } from '../ui/countryFlag';
import { FriendButton, InviteFriends, PlayerName } from '../ui/socialBits';
import { openCard } from '../lib/social';
import { MutedMark } from '../ui/IgnoreButton';
import { PlayerMenuName } from '../ui/playerMenu';
import { isHiddenPlayer, setIgnoreRoom, useIgnores } from '../lib/ignore';
import { hornHeard } from '../lib/hornMute';
import { botQuietNow } from '../game/endQuiet';
import { addWhisperHost, messageState, whisperTo, type WhisperTarget } from '../lib/whisper';
import { whisperPrefix } from '../../shared/whisper';

import { ACT_BLINK, ACT_BOMB, ACT_BRAKE, ACT_DASH, ACT_GRAPPLE, ACT_MINE, ACT_OIL, ACT_SHOCK, ACT_SITTER, ACT_SLOW, ACT_SWAP, floorAt } from '../../shared/simData/physics';
import { ACT_HEAVY } from '../../shared/simData/physics';
import { noteGamePlayed, restedNudge } from '../lib/breaks';
import { MACRO_TEXT_MAX, MOUSE_MIDDLE, MOUSE_RIGHT, mouseCode, REGION_LABEL, arrowKeyAim, getSettings, keyLabel, labelScaleOf, setSettings, useSettings, type Action, type Settings } from '../lib/settings';

import { navigate, setLeaveGuard, type LeaveAsk } from '../lib/router';
import { startWorldDoors } from '../game/worldDoors';
import { noteMoveKeys } from '../game/doorTrip';

import { setAwayLine } from '../lib/awayLine';
import { leaveGame } from '../lib/returnTo';
import { plainClick } from '../lib/navClick';
import { FrameTally, recordGame } from '../lib/hostScore';
import { joinable, joinableFor, lookPlan, nearFirst, whereLine, type PublicRoom } from '../lib/joiner';
import { currentLine } from '../lib/playLine';
import { nearWaitPlan, type NearWait } from '../lib/nearWait';
import { FarLine, NearWaitScreen } from '../ui/farSeat';
import { inCasual, joinerBack, setInPeopleGame, setLookBye, waitState } from '../lib/waitLine';
import { cameViaJoiner, joinerRefused, joinerTeamAsk } from '../lib/joinerStray';
import { JOINER2_ON } from '../../shared/joinerLive';
import { isJoinerRoom } from '../../shared/joinerRules';
import { JoinerEnd } from '../ui/joinerEnd';
import { usePulse, usePulseNeed } from '../lib/pulse';
import { FIND_MOVE_SECS, FIND_ON } from '../../shared/findGameLive';
import { PING_SPLIT_LIVE } from '../../shared/pingSplitLive';
import { api, shownName, type ListSummary, type MapEntry, type MapList } from '../lib/api';
import { deletePreset, rememberSetup, savePreset, setupMessage, setupOf, applyPending, type Setup } from '../lib/setup';
import { GameRulesLine, GameRulesToast } from '../ui/gameRules';
import { GameElsewhere } from '../ui/gameElsewhere';
import { holdGameHere, JOINED_AGAIN_MSG } from '../lib/gameTabFind';
import { ModeBanner } from '../ui/modeBanner';
import { currentMe, refreshMe, useMe } from '../lib/me';
import { ownedNow } from '../lib/owned';
import { drawnPack } from '../lib/packOpen';
import { Flair, fmtDuration, Link } from '../ui/bits';

import { IconBot, IconChat, IconEye, IconGear, IconPencil, IconPlay, IconUsers, IconX } from '../ui/icons';
import '../game/game.css';
import '../game/gmsets.css';
import { useMatchRecorder } from '../game/recorder';
import { isTestRoom } from '../game/recordsRoom';
import { RunHud, runGhostView, runsHere, lastRun } from '../game/runHud';
import { CourseCard } from '../game/courseCard';
import { hudStackRef } from '../game/hudStack';
import { ViewSwitch } from '../ui/viewSwitch';
import { goalClock } from '../../shared/goal';

import { ScriptRows, ScriptSays } from '../game/scriptHud';
import { EggStatus, eggDraw, eggEvent, eggHalfLabel, eggThrowAt, eggThrowKey } from '../game/eggPlay';
import { EggAnswerBanner, eggOt } from '../game/eggAnswer';
import { eggLiveCell } from '../game/eggStats';
import { endRow, statCols, type StatCol } from '../game/statCols';
import { StatsTable } from '../ui/statsTable';

import type { EggDraw } from '../game/eggArt';
import { callForPass, callShows, eggUiFrame } from '../game/eggUiPage';
import { MATCHUP_MODES } from '../game/eggUi';
import { LineupGate, lineupOf, useMuGone } from '../game/eggLineup';
import { rankedKindNow, rankedMeKept, rankedPlayRoom, rankedState } from '../lib/rankedLine';
import { MiniCard, ModeEnd, ModeHud, modeHidesScore, modeTips } from '../game/modes/hud';
import { watchable } from '../game/specPick';
import { ballClicks, petClicks, switchButtonShows } from '../game/ballClick';
import { dungeonData } from '../game/minis/dungeonData';
import { StrikeChip, loadMinisAll, minisReady } from '../game/minisLoad';
import { MINI_BY_ID, miniOf, modeNameOf } from '../../shared/minis';
import { modeTeamName, outOfRound, raceTeams } from '../../shared/modes';
import { watchNotice, type WatchReason } from '../lib/watchNotice';
import { useSeatLine } from '../lib/seatLine';
import { seatLineOn } from '../../shared/seatLine';
import { ffaPlayers, noTeamGame } from '../../shared/ffaColors';
import { SHOWBOAT, Showboats, fmtShowboat } from '../game/showboat';
import { SplitMoves, splitText } from '../game/splitMove';
import { OvertimeCue } from '../game/overtimeCue';
import { capFeel } from '../game/capCheer';
import { endSounds, type EndOutcome } from '../game/endSounds';
import { replayLabel, replayLeft } from '../game/replayLeft';
import { CAP_MOMENT, CapMoment, capMayEnd } from '../game/capMoment';
import { AnnouncerCalls, AnnouncerQueue } from '../game/announcer';
import { loadAnnouncer, playAnnouncer } from '../game/announcerVoice';
import { EndCue, END_VOICE_S, StartCue, countCalled, endAfter, minuteCalled } from '../game/startCue';
import { LinePicker } from '../../shared/showboatLines';
import { boostballGoal, isBoostball, ramBurst } from '../game/minis/bbGoalFx';
import { CALLOUT, Callouts, SHOWBOAT_TIERS, Streaks, pri, sameShown, showboatTier, streakText, type CalloutItem, type CalloutShown } from '../game/callouts';
import { EGG_ID } from '../../shared/simData/eggball';
import { RecDot, ReplayLink } from '../ui/replayBits';
import { useChatStick } from '../ui/stickBottom';

import { FEEDBACK_LIVE } from '../../shared/feedbackLive';
import { gameDetails, openFeedback, setFeedbackGame } from '../lib/feedback';
import { backToGroup, enterGroup, groupEnds, groupState, pollGroup, sendGroupChat, setGroupRoom, useGroup, type GroupChatLine } from '../lib/group';
import { groupWaiting, startGroupWait } from '../lib/groupWait';
import { QualityBadge, netName } from '../ui/qualityBadge';
import { hudWake, startHudQuiet } from '../game/hudQuiet';
import { gameAway, holdOnline, isLeaving, keptHref, leavingGame, onGameAway } from '../lib/gameKeep';
import { isParked } from '../lib/placePark';
import { drawHeld, onDrawHold } from '../lib/drawHold';
import { isGamePath } from '../lib/social';
import { CheerButtons } from '../ui/cheer';
import { KeysButton, KeysCard } from '../ui/keysIntro';
import { onMuteChange } from '../game/muteState';
import { defaultChannel, FIN_START_MS, frameGame, holdBarForReplay, pickChannel, replayMay, setChatChannel, watchCanvasSize } from '../lib/playWindow';
import { channelOrder, cycle } from '../lib/chatCycle';
import { useChatLook } from '../lib/chatUnread';
import { signDwellStart, signDwellStep } from '../game/signDwell';
import { GameGroupChip } from '../ui/groupChip';
import { GroupBack } from '../ui/groupBackButton';
import { LOBBY_UNIFY_ON } from '../../shared/lobbyUnifyLive';
import { isGroupRoom } from '../ui/lobby/groupRoom';
import { GROUP_NOM_ON } from '../../shared/groupNomLive';
import { lazyPart, readyPart } from '../ui/lazyPart';
import { openPeople, PeopleLayer } from '../ui/peopleLayer';
import { SwitchTeam, TeamHead, noteSwitched, trySwitch } from '../ui/teamSwitch';
import { EmoteWheel, GameEmotes, GameEmotesEntry, KEY_EMOTE_USED } from '../ui/emotes';
import { EmoteLegend } from '../game/emoteLegendUi';
import { emoteIndex, emoteLegendClose, emoteLegendKey, emoteSlot } from '../lib/emotePage';
import { editable, gameKeyOff, typingKey } from '../lib/gameKeys';
import { createEmoteRelease } from '../lib/emoteRelease';
import { EmoteHoldPreview } from '../ui/emotePreview';

/* (a Mac's Control-click is the browser's right click: pages/Play.tsx onCanvasDown leaves it to the contextmenu) */
const MAC_CTRL_CLICK = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform ?? '');

import { GameKeys, GameKeysSection } from '../ui/keybinds';
import { onCaptureStart } from '../lib/keyBindCapture';
import { EndQuickRow, QuickChatMenu, QuickLine, foldQuick, quickOf } from '../ui/quickChat';

import { foldVotes, lineVote, voteText, VoteChip } from '../ui/voteChip';
import { reloadOwned } from '../lib/owned';

/* the group chip over a game with its Back to group button (none in a ranked game) */
function GameGroup({ client }: { client: GameClient }) {
  return <GameGroupChip back={<GroupBack ranked={useRankedRoom(client)} />} />;
}
function GameModTools({ client }: { client: GameClient }) {
  return null;
}
/* "Moderator watching" over the game while a moderator spectates it */
function ModWatching({ client }: { client: GameClient }) {
  const on = [...client.players.values()].some((p) => p.watching);
  if (!on) return null;
  return <div className="mod-watching" role="status"><IconEye size={13} />Moderator watching</div>;
}
import { EndRating, RankedBadge, leaveCounts, rankedHold, rankedRoom, useRankedRoom } from '../ui/ratedBadge';
import { setGameMoment, setUpdateKeeper } from '../lib/autoUpdate';
import { setBreakProbe } from '../lib/gameBreak';
import { momentOf, pullsFrom } from '../../shared/rankedBreak';
import { keepEnd, keptOf, takeEnd } from '../lib/endKeepRules';
import { SpotCountdown, SpotJoinToggle } from '../game/spotJoinUi';
import { FREE_LEAVES } from '../../shared/leaveLoss';
import { t as tGame } from '../../i18n/t/game';
import { makeAwayCue } from '../game/awayCue';
import { canSwitch, nextFor, openCourses, setNext, useCourseNext } from '../game/courseNext';
import { isCourseMap } from '../../shared/runs';
import { freeLeavesLeft, refreshFreeLeaves } from '../lib/leaveLoss';
import { leaveWarning } from '../../shared/rated';
import { forgetRankedSeat, heldLineRoom, keepRankedSeat, setPlayingRoom } from '../ui/waitDock';
import { GameTeamTag, ScrimLobbyNote, TeamTag, scrimSide } from '../ui/teams';
import { useScrimTeamChat } from '../ui/teamChat';
import { FarServer, regionName, regionShort } from '../ui/serverNear';
import { fitSoon, watchFit } from '../ui/readoutFit';
import { MinPingSelect } from '../ui/minPing';
import { isHostedCode } from '../../shared/hosted';
import { PATH_BACK_ACT, PATH_NOTE, PATH_NOTE_MIN_MS, choiceFor, forcedFor, setChoice, setForced } from '../lib/netPath';
import { CONN_CHOICE } from '../../shared/connChoiceLive';
import { ADAPTIVE } from '../../shared/adaptiveLive';
import { fxOff, groupById, groupChanged, groupReset, lookKey, seenLook, switchValue, viewSettings, chatHidden, hoverInfoOn, othersPetsMode, myPetMode, ffaColorsMode, toastShown, type NoteKind } from '../lib/visualToggles';
import { EMOTE_PAGE, emoteRateOk, emoteShown } from '../../shared/emotes';
import { EGG_BURST, EGG_EMOTE, EGG_GAP_MS, EGG_TOSS_ON, tossFacing } from '../../shared/eggToss';
import { tossSeed } from '../game/eggToss';
import { ChatFilters } from '../ui/chatFilters';
import { activeVoice } from '../game/voice';
import { voiceGame } from '../lib/voiceGame';
import { SpeakingMark, VoiceHud, VoiceList, VoiceMuteButton } from '../ui/voiceHud';
import { HostDock } from '../ui/hostDock';
import { NetServer, READOUT_FADE, type ConnLine } from '../ui/netServer';
import { AbilityHud } from '../ui/abilityHud';
import { ArrowsTiltHud } from '../ui/arrowsTiltHud';
import { BoostHud } from '../ui/boostHud';
import { ItemChip } from '../ui/itemHud';
import { padView } from '../../shared/simData/items';
import type { WhatsThis } from '../game/whatsThis';
import { JoinWait, type JoinKind } from '../game/joinWait';

import { itemPadsOf, readHeld } from '../../shared/simData/items';
import { KEY_AB1, KEY_AB2, KEY_AB3, aimCode } from '../../shared/simData/abilities';
import { SKIP_WAIT_LIVE } from '../../shared/skipWait';
import { CHAT_BREAK_LIVE, CHAT_BREAK_TOTAL, MORE_TICKS, REVOTE_MAX, STAY_TOTAL, moreWhy, revoteWhy } from '../../shared/chatBreakLive';
import { VIEW_LABEL, VIEW_ORDER, VIEW_SHORT, VIEW_TINY, View3DHost, type View3DMode } from '../game/view3d/host';
import { Minimap2D } from '../game/minimap2d';
import { minimap2dLive } from '../../shared/minimapLive';
import { CamRelKeys, Heading, wishOf } from '../game/view3d/heading';
import { ANGLE_ORDER, ANGLE_SHORT, CHASE_DIST_LABEL, CHASE_UP_LABEL, CamInput, camParams, keyYaw, orbit, panWorld } from '../game/view3d/orbit';
import { CAM3D_MORE_LIVE } from '../game/view3d/cam3dLive';
import { CAM_CONTROLS_LABEL, CAM_CONTROLS_ORDER, LOOK_PITCH_MAX, LOOK_PITCH_MIN, LOOK_SENS_MAX, LOOK_SENS_MIN, LOOK_TILT_LABEL, LOOK_TILT_ORDER, MOUSE_LOOK_LABEL, MOUSE_LOOK_ORDER, MOUSE_LOOK_SHORT, MouseLook, chaseLookPitch, finaleMode, finaleTilt, lookAimPoint, lookOn, lookTiltAngle, nextLookTilt } from '../game/view3d/cam3dMore';
import { viewFor, viewPatch } from '../game/view3d/modeView';
import { viewLow, viewLowStart } from '../game/view3d/viewLow';
import { EscHint, cursorHidden } from '../game/escHint';
import { POLISH_LIVE } from '../../shared/polishLive';

import { TwoStep } from '../ui/twoStep';
import { canAdminSet } from '../ui/adminSetCan';
import { canSwitchGame, openSwitch, switchCommand, useSwitchOpen } from '../ui/switchGameCan';
import { SwitchingLine } from '../ui/switchLine';
import { markPortalEntry } from '../game/portalTimer';
import { ChatText } from '../ui/groupEmbed';

/* the lobby's mode sheets and the online sandbox's panel read every built-in map: loaded when shown, with the maps
   (lib/builtinMaps.ts), not with this page */
const ModeGrid = lazyPart(() => import('../ui/modeGrid').then((m) => m.ModeGrid));
/* (PLAY_PARTS_LATE_LIVE) the game page's parts that aren't on screen as a game starts come in their own files, fetched
   once the first frame is up and the page is idle (preloadParts), so opening one later is instant. The ones a game can
   start with on screen (a private room's lobby, the host's panel, the 3D view's camera widget) hold the first frame
   until they're in when the room needs them (EARLY_PARTS, partsWanted). */
const HostPanel = readyPart(() => import('../ui/hostPanel').then((m) => m.HostPanel));
/* Switch game's sheet (ui/switchGame.tsx), opened from the Esc menu or the chat's /switch */
const SwitchGame = readyPart(() => import('../ui/switchGame').then((m) => m.SwitchGame));
function SwitchHost({ client }: { client: GameClient }) {
  const open = useSwitchOpen();
  return open && canSwitchGame(client) ? <SwitchGame client={client} onClose={() => openSwitch(false)} /> : null;
}
/* the host's course panel over the game (game/courseNext.ts), loaded on first open */
const CourseSwitch = lazyPart(() => import('../ui/courseSwitch').then((m) => m.CourseSwitch));
const RoomLobby = readyPart(() => import('../ui/lobby/RoomLobby').then((m) => m.RoomLobby));
const GroupRoomWait = readyPart(() => import('../ui/lobby/RoomLobby').then((m) => m.GroupRoomWait));
const LobbyWhere = readyPart(() => import('../ui/hostedWhere').then((m) => m.LobbyWhere));
const BrowseMaps = readyPart(() => import('../ui/MapBrowser').then((m) => m.BrowseMaps));
const CamWidget = readyPart(() => import('../game/view3d/CamWidget').then((m) => m.CamWidget));

const ReportMapButton = readyPart(() => import('../ui/ReportMap').then((m) => m.ReportMapButton));
const GmQuick = readyPart(() => import('../ui/gmQuick').then((m) => m.GmQuick));

const RateMap = readyPart(() => import('../ui/RateMap').then((m) => m.RateMap));
const QueueList = readyPart(() => import('../ui/mapQueue').then((m) => m.QueueList));
const GroupLivePanel = readyPart(() => import('../ui/groupLive').then((m) => m.GroupLivePanel));
const AdvancedRules = readyPart(() => import('../ui/rules').then((m) => m.AdvancedRules));
const BallRulesTags = readyPart(() => import('../ui/rules').then((m) => m.BallRulesTags));
const PhysicsTag = readyPart(() => import('../ui/rules').then((m) => m.PhysicsTag));
const LookBall = readyPart(() => import('../ui/lookBall').then((m) => m.LookBall));
const GameSettingsFields = readyPart(() => import('../ui/gameSettings').then((m) => m.GameSettingsFields));
const EARLY_PARTS = [HostPanel, RoomLobby, GroupRoomWait, LobbyWhere, BrowseMaps, CamWidget, QueueList, GroupLivePanel, AdvancedRules, BallRulesTags, PhysicsTag, LookBall, GameSettingsFields];
const LATE_PARTS = [ReportMapButton, GmQuick, RateMap];
const preloadParts = (parts = [...EARLY_PARTS, ...LATE_PARTS]) => parts.forEach((p) => void p.preload().catch(() => {}));
/* (off: all of them as the page's code runs, before its first frame) */
if (!PLAY_PARTS_LATE_LIVE) preloadParts();
/* whether this game may start with one of the early parts on screen: a private room (its lobby, the host's panel),
   hosting, a group's game (its panel), a 3D view picked */
const partsWanted = (c: GameClient) => !!c.room?.private || !!c.me?.host || !!c.me?.cohost || !!groupState().code || viewFor(getSettings(), c.map?.def, viewLow(getSettings(), c.map?.def.id)) !== '2d';
/* (the host's panel draws for a private room's hosts and for staff: ui/hostPanel.tsx, which checks the rest) */
const hostPanelMay = (c: GameClient) => (!!c.room?.private && !!(c.me?.host || c.me?.cohost));
const ModeSheet = lazyPart(() => import('../ui/modeGrid').then((m) => m.ModeSheet));
const PartyGames = lazyPart(() => import('../ui/modeGrid').then((m) => m.PartyGames));
const OnlineSandbox = lazyPart(() => import('../ui/SandboxPanel').then((m) => m.OnlineSandbox));
const NO_MAPS: Record<string, MapDef> = {};

/* the Space powerup each action code stands for (ACT_BOMB is the Rolling or the Freeze Bomb: the bar asks which) */
const ACT_KIND: Partial<Record<number, PowerupKind>> = { [ACT_SHOCK]: 'shock', [ACT_DASH]: 'dash', [ACT_BLINK]: 'blink', [ACT_BRAKE]: 'brake', [ACT_MINE]: 'mine', [ACT_OIL]: 'oil', [ACT_SWAP]: 'swap', [ACT_GRAPPLE]: 'grapple', [ACT_SITTER]: 'sitter', [ACT_SLOW]: 'slowmo', [ACT_HEAVY]: 'heavy' };

/* "You were away" (shared/seatHoldLive.ts): back into the same game, a public one by its id (Quick Play's address
   would find any game), a private one by its own address; the room hands back the ball a stand-in bot kept */
function rejoinSame(client: GameClient) {
  const r = client.room;
  if (r && !r.private) location.assign(`/play?room=${encodeURIComponent(r.id)}`);
  else location.reload();
}

/* a toast's text in pieces: plain strings, or words drawn in a team's color (a player's name, a flag) */
type ToastPart = string | { text: string; team: number };
/* spectator zoom: out far enough for the whole map on most screens, in to 160% */
const ZOOM_MIN = 0.25, ZOOM_MAX = 1.6;

interface Toast { key: number; text: ToastPart[]; team: Team; at: number; icon?: ToastIcon; tag?: string }

/* A game running in this tab (game/local.ts) instead of on a server: the tutorial, the Sandbox, the editor's Play here, the Fitting room. */
export interface LocalPlay {
  /* makes a client seated in the local game; Play destroys it when it goes */
  connect: () => GameClient;
  /* a pulsing ring on the field, where the page wants you to go */
  marker?: () => { x: number; y: number } | null;
  /* where the leave button goes (default home) */
  exitTo?: string;
  /* false: the page shows its own ending instead of the end screen */
  endScreen?: boolean;
  /* the drawn field, for the page's own clicks on it (the sandbox's teleport); null when the game goes */
  onRenderer?: (r: { toWorld(clientX: number, clientY: number): { x: number; y: number } } | null) => void;
  /* the offline Sandbox (pages/Sandbox.tsx): What's this on hover uses the Sandbox's own switch */
  sandbox?: boolean;
  /* the editor's Play here only (editor/testZoom.ts): how far the view is zoomed out toward the whole map, 0 to 1 */
  testZoom?: () => number;
}

/* after "Test together" in the editor, the shared map to go back to (editor/collab.ts) */
function collabBack() {
  try {
    return sessionStorage.getItem('tb.collab.back');
  } catch {
    return null;
  }
}

/* A private game hosted on someone's computer (game/hosted.ts, pages/Hosted.tsx): its own client (in-page for the
   host, the relay or the LAN for players), the lobby as usual, never the ranked badge. */
export interface HostedPlay {
  connect: () => GameClient;
  exitTo: string;
  /* the host: leaving ends the game for everyone, so a link away asks this (in the app, never a browser prompt) */
  leaveAsk?: () => LeaveAsk | null;
  /* the host: people who could take the game over, and giving it to one (Make host in the lobby) */
  hostable?: () => Set<number>;
  makeHost?: (id: number) => void;
  /* you host it: its group, and the room's ticks in the last second (lib/hostScore.ts FrameTally) */
  hosting?: { group?: string; hz: () => number | undefined };
}

/* a game shown inside another page (the editor's group playtest, editor/playtest.tsx): Leave calls this instead of
   going to another page */
let playExit: (() => void) | null = null;

/* onRenderer: the drawn field for a page's own clicks on an online game (the editor's live edit in a group playtest) */
/* the keys card stays seen once a game has ended with it up (ui/keysIntro.tsx) */
function SeenKeys() {
  useEffect(() => setSettings({ keysIntro: true }), []);
  return null;
}

const QUALITY_RANK: Record<string, number> = { low: 0, medium: 1, high: 2 };
const QUALITY_WORD: Record<string, string> = { low: 'low', medium: 'medium', high: 'high' };

/* (slow-frames) the 3D view's "Low graphics for this device" toast, once a visit */
let lowSaid3d = false;

export default function Play({ code, spectate, roomId, local, hosted, children, onExit, onRenderer }: { code?: string; spectate?: boolean; roomId?: string; local?: LocalPlay; hosted?: HostedPlay; children?: ReactNode; onExit?: () => void; onRenderer?: LocalPlay['onRenderer'] }) {
  const exitRef = useRef(onExit);
  exitRef.current = onExit;
  useEffect(() => {
    if (!exitRef.current) return;
    const go = () => exitRef.current?.();
    playExit = go;
    return () => {
      if (playExit === go) playExit = null;
    };
  }, []);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const bandsRef = useRef<HTMLDivElement>(null);
  /* touch screens: the on-screen stick's keys, and what the action button does (horn, or set off a Rolling Bomb) */
  const touchKeys = useRef(0);
  const touchAction = useRef<() => void>(() => {});
  /* the egg toss (shared/eggToss.ts): throw one now, toward this screen point (the emote wheel's) or the pointer */
  const tossRef = useRef<(at?: { x: number; y: number }) => void>(() => {});
  /* (aimed: the emote wheel's egg opened by a long press on a touch screen: the Throw pick, aimed by hand at its spot) */
  const throwRef = useRef<(at: { x: number; y: number } | null, aimed?: boolean) => void>(() => {});
  const wheelTouch = useRef(false);
  const funAt = useRef<{ x: number; y: number } | null>(null);
  const chatRef = useRef<HTMLInputElement>(null);
  const [client, setClient] = useState<GameClient | null>(null);
  const [, force] = useReducer((n: number) => n + 1, 0);
  const [chatOpen, setChatOpen] = useState<ChatMode>(null);
  const [board, setBoard] = useState(false);
  /* the plain scoreboard is open (the corner's ☰, or a Scoreboard key of your own: none by default, Tab does nothing) */
  const [boardPinned, setBoardPinned] = useState(false);
  const pinnedRef = useRef(false);
  pinnedRef.current = boardPinned;
  /* a locked private game's password, kept for this game in this tab */
  const [pw, setPw] = useState(() => {
    try {
      return code ? sessionStorage.getItem(`pw:${code}`) ?? '' : '';
    } catch {
      return '';
    }
  });
  /* a plain-words reason when things get choppy, or '' */
  const [lag, setLag] = useState('');
  /* Esc: the scoreboard with the game's actions; the gear: Quick settings (GameMenu) */
  const [menu, setMenu] = useState<EscView | null>(null);
  const menuRef = useRef(menu);
  menuRef.current = menu;
  /* more 3D camera controls (CAM3D_MORE_LIVE): the 3D view drawing now (for the camera widget), mouse look, and the
     chase heading (the widget's dial) */
  const [cam3dMode, setCam3dMode] = useState<View3DMode | null>(null);
  const [mouseLook] = useState(() => new MouseLook());
  const headingRef = useRef<Heading | null>(null);
  const camHeading = useCallback(() => headingRef.current?.angle ?? 0, []);
  const camLook = useCallback(() => mouseLook, [mouseLook]);
  /* spectator camera: who we follow, and how (shown in the watch bar) */
  const [specView, setSpecView] = useState<{ mode: 'auto' | 'follow' | 'free'; id: number }>({ mode: 'auto', id: 0 });
  const specViewRef = useRef(specView);
  specViewRef.current = specView;
  const specControls = useRef<{ next: () => void; prev: () => void; auto: () => void; free: () => void } | null>(null);
  /* the finale's Skip (its button, Space or Esc): this viewer's slow motion and replay end now */
  const finSkip = useRef<(() => void) | null>(null);
  /* the winning cap plays out in slow motion before the end screen */
  const [finale, setFinale] = useState(false);
  /* right-click: the emote wheel, where it opened */
  const [wheel, setWheel] = useState<{ x: number; y: number } | null>(null);
  const pickerRef = useRef(false);
  pickerRef.current = !!wheel;
  /* the end screen waits a moment after the end arrives: the winning cap can still be on its way to the screen */
  const [endReady, setEndReady] = useState(false);
  /* the second half of the finale: the winning cap again, labeled */
  const [replaying, setReplaying] = useState(false);
  /* its seconds to go (game/replayLeft.ts), set once a second from the frame loop */
  const [replaySecs, setReplaySecs] = useState(0);
  const [toasts, setToasts] = useState<Toast[]>([]);
  /* (HUD_SPLIT: the toasts, the center callout and your powerups live in small stores with their own parts: game/useClient.ts) */
  const toastsS = useMemo(() => new HudStore<Toast[]>([]), []);
  /* the adaptive transport's notices (lib/netPath.ts PATH_NOTE): shown with the lag warnings under the corner (LagToasts) */
  const pathNoteS = useMemo(() => new HudStore<PathShown | null>(null), []);
  /* (phones: the lag warnings sit low on the play area, not under the corner, where the top-left rows covered them) */
  const phone = usePhone();
  const calloutS = useMemo(() => new HudStore<CalloutShown | null>(null), []);
  const puS = useMemo(() => new HudStore<Partial<Record<PowerupKind, number>>>({}), []);
  useEffect(() => {
    if (!finale) return;
    const key = (e: KeyboardEvent) => {
      if (gameAway() || chatOpenRef.current || (e.key !== ' ' && e.key !== 'Escape')) return;
      const ks = getSettings().keys;
      if (ks.chat.includes(e.code) || ks.teamChat.includes(e.code) || ks.groupChat?.includes(e.code)) return;
      if (typingKey(e)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      finSkip.current?.();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [finale]);
  /* "Running slow? Try Fast mode", offered once (see the frame-time watch) */
  const [fastAsk, setFastAsk] = useState(false);
  useEffect(() => {
    if (!fastAsk) return;
    const t = setTimeout(() => setFastAsk(false), 15_000);
    return () => clearTimeout(t);
  }, [fastAsk]);
  /* (polish batch, shared/polishLive.ts: in its place, the frame rate suggestion with quality choices) */
  const [fpsAsk, setFpsAsk] = useState<{ unsteady: boolean } | null>(null);
  useEffect(() => {
    if (!fpsAsk) return;
    const t = setTimeout(() => setFpsAsk(null), 30_000);
    return () => clearTimeout(t);
  }, [fpsAsk]);
  /* TRIPLE POP, SHOWBOATING and friends (game/callouts.ts): one at a time, over the upper middle of the screen */
  const [callout, setCallout] = useState<CalloutShown | null>(null);
  /* your powerups: each one's end, as the room's tick (so a pause holds their seconds, client.ts serverTickNow) */
  const [myPu, setMyPu] = useState<Partial<Record<PowerupKind, number>>>({});
  const setPu = useCallback((v: Partial<Record<PowerupKind, number>> | ((p: Partial<Record<PowerupKind, number>>) => Partial<Record<PowerupKind, number>>)) => {
    if (HUD_SPLIT) puS.update((p) => (typeof v === 'function' ? v(p) : v));
    else setMyPu(v);
  }, [puS]);
  /* your ball's flags as last drawn (Dash and Blink charges for the powerup chips) */
  const myFlagsRef = useRef(0);
  const myOilRef = useRef(0);
  /* the balls in the last frame drawn: an enemy on a team with none is cloaked and hidden from you (the HUD says
     "Hidden" for them) */
  const shownRef = useRef<ReadonlyMap<number, unknown>>(new Map());
  /* the sign under your ball (MapDef.signs), shown while you're on it */
  const [signText, setSignText] = useState<string | null>(null);
  const signRef = useRef<string | null>(null);
  const signDwell = useRef(signDwellStart()).current;
  const [fps, setFps] = useState(0);
  /* (REACT_QUIET: the frame rate, Auto's quality and the clock go to their own small parts instead: game/hudTicks.ts) */
  const hudT = useMemo(() => new HudTicks(), []);
  /* (AUTO2) leaving the game page: the page effects back, the canvas filters back */
  useEffect(() => () => { resetPageFx(); setCanvasFx(false); setTimersHostOff(false); }, []);
  /* (SOFT_NO_BLUR) no backdrop blur where the canvas is drawn in software; a fact of the device, so it stays */
  useEffect(() => { if (SOFT_NO_BLUR && softwareCanvas()) document.body.classList.add('soft-noblur'); }, []);
  /* (REACT_QUIET: the page still renders once a second while you hold a powerup, for its chip's seconds) */
  const hasPuRef = useRef(false);
  hasPuRef.current = !HUD_SPLIT && Object.keys(myPu).length > 0;
  /* the quality Auto has picked, shown next to the frame rate when it isn't High */
  const [autoQ, setAutoQ] = useState('high');
  /* multi-layer maps: the floor drawn (FloorTag) */
  const [floorNow, setFloorNow] = useState(0);
  /* Feedback (lib/feedback.ts): what this game is doing and its last 15 s, for a bug report */
  const fpsRef = useRef(0);
  fpsRef.current = fps;
  const autoQRef = useRef('high');
  autoQRef.current = autoQ;
  useEffect(() => {
    if (!client || !FEEDBACK_LIVE) return;
    const kind = hosted ? 'Hosted' : !local ? 'Online' : location.pathname === '/sandbox' ? 'Sandbox' : location.pathname === '/tutorial' ? 'Tutorial' : 'In tab';
    return setFeedbackGame({ details: () => gameDetails(client, { fps: REACT_QUIET ? hudT.fps : fpsRef.current, autoQuality: REACT_QUIET ? hudT.quality : autoQRef.current, kind }), clip: async () => null });
  }, [client]);
  const [muted, setMuted] = useState(isMuted());
  /* (Quick settings' Mute too, ui/gmQuick.tsx) */
  useEffect(() => onMuteChange(setMuted), []);
  /* the whole-map view (M) is open: a hint says how to get back */
  const [overview, setOverview] = useState(false);
  const rendererRef = useRef<Renderer | null>(null);
  /* the join steps held up over a drawn map (looks, early parts, a mini-game's code: useFrameWait below) */
  const frameHeld = useRef(false);
  const [clock, setClock] = useState(0);
  const [away, setAway] = useState(false);
  /* waiting to come back on (after stepping off and on again): when, and why */
  const [backAt, setBackAt] = useState<{ at: number; why?: 'rejoin' } | null>(null);
  /* Pick on respawn: popped on such a map with checkpoints to pick from */
  const [cpTip, setCpTip] = useState<'' | 'cp' | 'spawn'>('');
  const settings = useSettings();
  const me = useMe();
  /* the game loop reads your degree for unlock checks without restarting when the account loads */
  const meRef = useRef(me);
  meRef.current = me;
  /* Generic names: others as Player 1..N in this game (lib/genericNames.ts, game/client.ts) */
  useEffect(() => client?.setGenericNames(settings.genericNames === true), [client, settings.genericNames]);
  const chatOpenRef = useRef(chatOpen);
  chatOpenRef.current = chatOpen;
  /* emote keys send on release, held past a tap they show their ring above your ball (lib/emoteRelease.ts): the game
     loop sends (sendKeyEmote) and says where your ball is (myBallAt) */
  const sendKeyEmote = useRef<(slot: number) => void>(() => {});
  const myBallAt = useRef<() => { x: number; y: number; k: number } | null>(() => null);
  /* (your ball's flags as last drawn, null when not drawn: the ranked pull's moment, lib/gameBreak.ts) */
  const myBallFlags = useRef<() => number | null>(() => null);
  const [emoteRel] = useState(() => createEmoteRelease((slot) => sendKeyEmote.current(slot)));
  const ballAt = useCallback(() => myBallAt.current(), []);
  /* (opening chat, by key or click, drops a held emote key unsent) */
  useEffect(() => { if (chatOpen) emoteRel.cancel(); }, [chatOpen, emoteRel]);

  /* The joiner (lib/joiner.ts lookPlan): a plain Find a game looks first; with nobody to join you start looking and go
     to your While you wait pick (a mini-game, a game to watch), or join as usual into a game of your own with bots
     voted on (botsLook), else it joins as usual (waitLooked) */
  const [waitLooked, setWaitLooked] = useState(false);
  /* (the first join's hold for the Rust room's module ended: game/joinHold.ts) */
  const [joinHeld, setJoinHeld] = useState(0);
  const botsLook = useRef(false);
  /* farther server first (lib/nearWait.ts): your region's server starting and the nearest one past the bar: the waiting
     screen first (near), until Play now or your server is up (nearDone) */
  const [near, setNear] = useState<NearWait | null>(null);
  const [nearDone, setNearDone] = useState(false);
  /* waiting in a mini-game or watching for this Quick Play line (?wait=, WaitGather) */
  const waitParam = new URLSearchParams(location.search).get('wait');
  const waitLine = waitParam && isQueue(waitParam) ? waitParam : null;
  /* connect, once we know whether you're signed in (so the game gets your name without reconnecting) */
  useEffect(() => {
    if (me === undefined) return;
    const via = local ?? hosted;
    if (via) {
      const c = via.connect();
      setClient(c);
      const unsub = c.subscribe(HUD_SPLIT ? coarseForce(c, force) : REACT_TRANSITIONS ? () => startTransition(force) : force);
      return () => {
        unsub();
        c.destroy();
      };
    }
    const s = getSettings();
    {
      /* (game/joinUrl.ts waitsFirst: the early socket skips these too) */
      if (!waitLooked && waitsFirst({ code, roomId, spectate })) {
        if (location.pathname !== '/play') return;
        let live = true;
        void (nearDone ? Promise.resolve(null) : nearWaitPlan(s).catch(() => null)).then((w) => {
          if (!live) return;
          if (w) return void setNear(w);
          return lookPlan(s).then(({ to, bots }) => {
            if (!live) return;
            botsLook.current = bots;
            /* (the same page when it's /play: looked, so the connect runs again on the new address) */
            if (to) navigate(to, true, true);
            setWaitLooked(true);
          });
        });
        return () => {
          live = false;
        };
      }
    }
    const url = gameJoinUrl({ code, pw, spectate, roomId });
    /* (the page's first Quick Play join waits for the Rust room's module while it loads, at most 1.5 s; World places it
       meanwhile: game/joinHold.ts, shared/rustSimLive.ts RP_JOIN_HOLD) */
    const hold = joinHold(url, { code, pw, spectate, roomId });
    if (hold) {
      let live = true;
      void hold.then(() => live && setJoinHeld((n) => n + 1));
      return () => void (live = false);
    }
    /* a game your group started: the group says where you go (a team, or watching) */
    const grp = new URLSearchParams(location.search).get('group');
    if (grp && /^[a-z0-9]{6}$/.test(grp) && groupState().code !== grp) enterGroup(grp);
    /* (the socket the page opened as it started, if it asked for this same game: game/earlySocket.ts) */
    /* (Add ping, game/simLink.ts: off only in a game the Ranked queue sent this player to, known here before any message) */
    const c = new GameClient(takeEarlySocket(url) ?? url, joinGameKind({ code, roomId }, location.search, [rankedPlayRoom(), heldLineRoom()]));
    /* "Join the next game" off in settings: sit out next games (sent with the join, as the end screen's box does) */
    if (getSettings().autoJoinNext === false) {
      c.sitOutAlways = true;
      c.sitOut = true;
    }
    /* guests you ignore are by id in this game, so a new game starts clean */
    setIgnoreRoom(`${url}#${performance.now()}`);
    setClient(c);
    const unsub = c.subscribe(HUD_SPLIT ? coarseForce(c, force) : REACT_TRANSITIONS ? () => startTransition(force) : force);
    /* (a Leave abandons it at once, lib/gameKeep.ts abandonOnline) */
    const release = holdOnline(c);
    return () => {
      release();
      unsub();
      /* (a Hangout place kept behind the game you went to from it lives on without its page: lib/placePark.ts) */
      if (!isParked(c)) c.destroy();
    };
  }, [code, spectate, roomId, pw, me === undefined ? undefined : me?.id ?? 0, local, hosted, waitLooked, nearDone, joinHeld]);
  const localRef = useRef(local);
  const onRendererRef = useRef(onRenderer);
  onRendererRef.current = onRenderer;
  localRef.current = local;
  /* this match, into the browser's replays: online games, and a game in this tab with an end (only the dev server's test
     game, dev/LocalGame.tsx, since Practice went; never the tutorial or the Sandbox) */
  const rec = useMatchRecorder(client, (!local || local.endScreen !== false) && !isTestRoom(client?.room));
  /* the HUD's controls fade when you're not using them (game/hudQuiet.ts; Settings fadeHud) */
  const fadeHud = settings.fadeHud !== false;
  useEffect(() => {
    if (!fadeHud || !client) return;
    /* (the shown game's window: a kept online game's, or an offline one's, which isn't kept and has no .game-keep) */
    return startHudQuiet(() => [...document.querySelectorAll<HTMLElement>('.play')].find((e) => !e.closest('.game-keep.away, .game-keep.leaving') && e.getBoundingClientRect().width > 0) ?? null);
  }, [fadeHud, client]);
  const hudKey = client ? `${client.state.bots?.votes.length ?? 0}|${client.state.skip?.votes?.length ?? 0}|${client.state.hangMap?.vote ? client.state.hangMap.vote.yes.length + client.state.hangMap.vote.no.length : -1}` : '';
  useEffect(() => hudWake(), [hudKey]);
  /* voice chat (game/voice.ts, run by the app: game/voiceHost.ts, while voice is on): our servers' online games, signed
     in or a guest (who listens: server/voice.ts voiceTalks), once we know which. Not in games hosted on a player's
     computer: the host's tab would relay the setup messages, which carry players' addresses (the group channel still
     works there: game/groupVoice.ts) */
  const voiceFor = client && !local && !hosted && me !== undefined ? client : null;
  /* The joiner (lib/waitLine.ts): seated
     in a public Capture game with someone else and no bots filling it, the look ends; the bot game (botsLook): alone in
     your public game, bots are voted on once (they fill the seats; others looking may land there too) */
  /* this tab holds the game: it answers another tab's "Show me that tab" (lib/gameTabFind.ts) */
  useEffect(() => (client ? holdGameHere(() => !!client.room && !client.closed && !client.error) : undefined), [client]);
  /* when this page may load a newer build by itself (lib/autoUpdate.ts): between games, never mid-game */
  /* (the end screen up: the moment before it, its slow motion and replay, isn't one to load at) */
  const endUp = useRef(false);
  endUp.current = !!client?.end && endReady && !finale;
  /* (a leave counts only while the game is played, shared/leaveLoss.ts: the room's last word on it is from the game
     and isn't sent again at the end, so between games it is old) */
  /* the ranked pull (shared/rankedBreak.ts): a public Casual team flag game's moment for the ranked line's poll (pullsFrom:
     a joiner or ordinary public CTF or NF room); duels, Lives, Hangouts, mini-games, custom games, practice, hosting, cups
     and ranked rooms say nothing (their players press Join, and leave at once, as before) */
  useEffect(() => (client && !local && !hosted ? setBreakProbe(() => {
    const r = client.room;
    if (!r || client.closed || !pullsFrom({ id: r.id, mode: r.mode, private: r.private, cup: r.cup, scrim: r.scrim, sandbox: r.sandbox, ranked: rankedRoom(client) || !!rankedHold(client), teamSize: r.settings?.teamSize ?? 0, lives: !!client.state.lives })) return null;
    const me = client.me;
    const team = me?.team === TEAM_RED || me?.team === TEAM_BLUE ? me.team : 0;
    const fl = myBallFlags.current();
    return { mo: momentOf({ phase: client.map ? client.state.phase : null, spec: !team, alive: fl !== null && !!(fl & BF_ALIVE), carry: client.state.flags.some((f) => f.carrier === client.you && f.carrier !== 0) }), room: r.id, team };
  }) : undefined), [client, local, hosted]);
  useEffect(() => (client ? setGameMoment(() => ({ phase: client.map ? client.state.phase : null, inTab: client.inTab || !!local || !!hosted, costs: !!client.room?.cup || !!client.room?.scrim || rankedRoom(client) || !!rankedHold(client) || (leaveCounts(client) && client.state.phase !== 'ended' && client.state.phase !== 'warmup'), closed: client.closed || !!client.error, phaseMs: 0, ending: !!client.end && !endUp.current })) : undefined), [client, local, hosted]);
  /* the end screen comes back after the load, the same (lib/endKeepRules.ts; put back in the frame loop below) */
  /* (and when the page leaves the game between games: back in the same room by link, the same screen, nothing replayed) */
  useEffect(() => {
    if (!client) return;
    const keep = () => { const k = keptOf(client, client.serverTickNow(performance.now()), Date.now()); return !k || keepEnd(endStore(), k); };
    const off = setUpdateKeeper(keep);
    return () => (off?.(), void keep());
  }, [client]);
  /* Queue from a Hangout (R8, ui/hangLine.tsx): a Hangouts place is free for the lines, and the place a found game moves
     you out of is kept for "Back to <place>"; another game the lines did not bring you to forgets it */
  useEffect(() => (client && !local && !hosted && HANG_QUEUE_LIVE ? watchHangRoom(() => {
    const r = client.room;
    if (!r || client.closed || client.error) return null;
    const rk = rankedState().rk;
    return { mode: r.mode, mapId: r.mapId, joiner: isJoinerRoom(r.id), ranked: rankedRoom(client) || isRankedGame(client.state) || (rk?.s === 'play' && rk.room === r.id) };
  }) : undefined), [client, local, hosted]);
  useEffect(() => {
    if (!client || local || hosted) return;
    if (JOINER2_ON) client.teamAsk = (team) => joinerTeamAsk(client, team);
    setLookBye((why) => {
      /* (for a ranked match: the room keeps this player's row for the time played, server-rs rankedmatch.rs) */
      if (why === 'ranked') client.send({ t: 'leave', for: 'ranked' });
      client.sayBye();
    });
    let voted = '';
    /* (a Casual joiner room whose game ended here; a stray seen this many checks in a row) */
    const jEnded = new Set<string>();
    let stray = 0;
    let refused = false;
    const check = () => {
      /* (World refused a joiner game's seat it never held: sent there by the pool, back in the line with the wait kept;
         anyone else keeps World's line on the page, worker.ts jAdmit) */
      if (JOINER2_ON && client.joinerFull && !refused) {
        refused = true;
        if (joinerRefused(new URLSearchParams(location.search).get('room'))) return;
      }
      /* spectating while you look, refused (the game's spectators full, or it's gone): the next While you wait item */
      if (location.pathname === '/watch' && new URLSearchParams(location.search).has('wait') && !client.map && (client.closed || !!client.error) && waitState().look) return navigate('/play?lookskip=watch', true, true);
      const room = client.room;
      const me = client.me;
      if (!room || !me) return setInPeopleGame(false);
      /* (a cup or scrim match: the joiner's circle shows off and disabled, lib/lookButton.ts) */
      if (room.private) return setInPeopleGame(false, !!(room.cup || room.scrim) && me.team !== TEAM_SPEC && me.team > 0);
      const seated = me.team !== TEAM_SPEC && me.team > 0;
      const people = [...client.players.values()].filter((x) => !x.bot && x.team !== TEAM_SPEC && x.team > 0).length;
      /* (a Capture game: classic or neutral flag on a flat map, teams, not a duel, a cup or a scrim) */
      const capture = (room.mode === 'ctf' || room.mode === 'nf') && !room.gravity && !room.cup && !room.scrim && !room.sandbox && (room.settings?.teamSize ?? 0) > 1;
      /* (a Casual joiner game that ended: its people go back to the pool, JoinerEnd; a short one's pages vote bots on
         once, ?jb=1 from World, rules 5 and 6) */
      const jRoom = JOINER2_ON && isJoinerRoom(room.id);
      if (jRoom && client.state.phase === 'ended') jEnded.add(room.id);
      if (jRoom && seated && voted !== room.id && client.state.bots?.mode !== 'fill' && new URLSearchParams(location.search).get('jb') === '1') {
        voted = room.id;
        client.send({ t: 'bots', on: true });
      }
      if (jRoom) {
        /* (sent here by the pool but watching (the room was full), or arrived after its game ended: back in the line at
           once, the wait World kept; twice in a row, so a seat being given is not taken for one. Phones only watch) */
        const late = !seated || (client.state.phase === 'ended' && !client.end);
        stray = late && client.watching?.why !== 'away' && !spectate && !isTouch() && !!client.map && cameViaJoiner(room.id) && !inCasual() && !waitState().ready ? stray + 1 : 0;
        if (stray === 2) joinerBack(0);
        /* (in a joiner game while it plays; once its game ended never again, the room's own next game included) */
        return setInPeopleGame(!jEnded.has(room.id) && client.state.phase !== 'ended' && capture && seated && people >= 2 && client.state.bots?.mode !== 'fill');
      }
      /* (a bot game, bots voted on, is still waiting: people there keep looking) */
      setInPeopleGame(capture && seated && people >= 2 && client.state.bots?.mode !== 'fill');
      if (botsLook.current && capture && seated && people === 1 && voted !== room.id && client.state.bots?.mode !== 'fill' && waitState().look) {
        voted = room.id;
        client.send({ t: 'bots', on: true });
      }
    };
    const t = setInterval(check, 1000);
    return () => {
      clearInterval(t);
      setLookBye(null);
      setInPeopleGame(false);
    };
  }, [client, local, hosted]);
  useEffect(() => (voiceFor ? voiceGame(voiceFor) : undefined), [voiceFor]);

  /* A tab left in the background for 3 minutes lets go of its seat, so it isn't holding a room open. (Off with
     shared/seatHoldLive.ts: the page keeps its seat; the room's own idle rules move an idle player to watching and,
     later, out.) */
  useEffect(() => {
    /* a game in this tab holds no server seat (nor does a hosted one: its host decides) */
    if (!client || local || hosted || SEAT_HOLD.on) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onVis = () => {
      clearTimeout(timer);
      if (document.hidden) {
        timer = setTimeout(() => {
          client.destroy();
          setAway(true);
        }, 3 * 60 * 1000);
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [client]);

  /* Back from another tab (the Store, your profile): the server reads your look again and the menu catches up. */
  useEffect(() => {
    if (!client || local) return;
    let last = 0;
    const onFocus = () => {
      const id = meRef.current?.id;
      if (!id || document.hidden || performance.now() - last < 5000) return;
      last = performance.now();
      client.send({ t: 'cosmetics' });
      void refreshMe();
      reloadOwned(id);
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, [client]);

  /* world doors and the where-am-I label (game/worldDoors.ts; WORLD_LIVE) */
  useEffect(() => (client && !local ? startWorldDoors(client, () => rendererRef.current) : undefined), [client]);
  /* in a group: tell it which game you're in (its id, or its code if private) */
  const roomKey = client?.room ? (client.room.private ? client.room.code ?? client.room.id : client.room.id) : '';
  useEffect(() => {
    if (local) return;
    setGroupRoom(roomKey);
    if (roomKey && groupState().code) void pollGroup();
  }, [roomKey]);
  useEffect(() => () => setGroupRoom(''), []);
  /* watching the group's game for want of a seat: first in its line for the next one (lib/groupWait.ts) */
  useEffect(() => (client && !local ? startGroupWait(client) : undefined), [client]);
  /* the game's side column (ui/playWindow.tsx) reads this game's chat */
  useEffect(() => frameGame(client), [client]);

  /* settings → client */
  useEffect(() => {
    if (!client) return;
    /* Netcode (Settings → Network, or the Esc menu): switches mid-game, the client eases from one to the other */
    client.setNetcode(settings.netcode);
    client.interpMs = settings.interpMs;
    setVolume(settings.volume);
  }, [client, settings.netcode, settings.interpMs, settings.volume]);
  /* Connection (Settings, Network; lib/netPath.ts): read when a game starts; WebTransport always only with Plus */
  const plusHere = !!me?.plus || !!me?.unlockAll;
  useEffect(() => setForced(forcedFor(settings.transport, plusHere)), [settings.transport, plusHere]);
  /* (the choice of two, shared/connChoiceLive.ts: where a game starts) */
  useEffect(() => setChoice(choiceFor(settings.transport, plusHere)), [settings.transport, plusHere]);
  const plusRef = useRef(plusHere);
  plusRef.current = plusHere;

  /* render loop, input, events */
  useEffect(() => {
    if (!client || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const renderer = new Renderer(canvas, { lowLatency: LOW_LATENCY_CANVAS });
    /* (SOUND_EARLY) the audio context made in an idle moment before the first frame, not in it */
    soundEarly();
    /* a slow computer starts Auto one step down (shared/clientPerfLive.ts SLOW_START) */
    if (SLOW_START && !AUTO2 && (getSettings().quality ?? 'auto') === 'auto' && slowDevice()) renderer.fxTrim = true;
    /* the camera moves by sub-pixels while it moves (game/render.ts subpixelShift) */
    renderer.subpixel = SUBPIXEL_CAMERA;
    rendererRef.current = renderer;
    localRef.current?.onRenderer?.(renderer);
    onRendererRef.current?.(renderer);
    /* 3D views (game/view3d, Settings > Display > View): three.js loads the first time one is on; the chase camera's
       heading and its camera-relative keys (up is forward, turned to a world direction before it's sent) */
    const v3 = new View3DHost(canvas, renderer, (text) => toast(text));
    /* (slow-frames) the 3D view's quality. Auto keeps the 2D canvas at High and turns its steps on instead, so here they
       pick one: WebGL drawn in software (no usable GPU) and low detail draw Low from the first frame, 1x pixels, no
       shadows or trimmed effects draw Medium; Auto's size steps shrink the 3D canvas too (view3d.ts resize). Said once a
       visit, in the usual toast, when software drawing is why */
    const quality3d = (q: string | undefined): 'high' | 'medium' | 'low' => {
      if ((q ?? 'auto') !== 'auto') return renderer.quality;
      const a = renderer.auto, soft = softwareCanvas();
      if (soft && !lowSaid3d) {
        lowSaid3d = true;
        toast('Low graphics for this device');
      }
      return soft || a.detail ? 'low' : a.pixels || a.shadows || renderer.fxTrim ? 'medium' : renderer.quality;
    };
    /* the 2D view's minimap (game/minimap2d.ts, MINIMAP2D_LIVE) */
    const mini2d = minimap2dLive() ? new Minimap2D(canvas) : null;
    /* join-count: 3 2 1 on a ball about to change hands, as the room says (game/takeCount.ts) */
    const takeCounts = new TakeCounts();
    /* the camera to the ball you will take over, through its count (game/takeoverPan.ts); tkBall: its drawn ball, reused */
    const takeoverPan = new TakeoverPan();
    const tkBall = { x: 0, y: 0, alive: false };
    /* What's this on hover (game/whatsThis.ts, Settings > Screen): a Sandbox's own switch in a Sandbox */
    /* (PLAY_PARTS_LATE_LIVE: its code comes once the first frame is up and the page is idle) */
    let whatsThis: WhatsThis | null = null, whatsGone = false;
    const makeWhatsThis = () => void import('../game/whatsThis').then((m) => {
      if (!whatsGone && !whatsThis) whatsThis = new m.WhatsThis(canvas, renderer, { you: () => client.you, timing: () => client.timing }, () => hoverInfoOn(getSettings(), !!client.room?.sandbox || !!localRef.current?.sandbox));
    }, () => {});
    if (!PLAY_PARTS_LATE_LIVE) makeWhatsThis();
    const heading = new Heading();
    headingRef.current = heading;
    /* (the finale's chase camera turns with the capper, not with you: CAM3D_MORE_LIVE) */
    const finHeading = new Heading();
    let finHeadPhase = -1;
    const camRel = new CamRelKeys();
    let headFor = -1, headAlive = false, gravNoted = '';
    /* the 3D view the camera widget was last told about */
    let shown3d: View3DMode | null = null;
    /* the 3D view drawing now (null: 2D), for the mouse controls below */
    let active3d: View3DMode | null = null;
    /* (FLOOR_AHEAD) the 50 fps floor's known costs, checked every frame before it is drawn (set with the floor below) */
    let floorAhead = (_now: number) => {};
    const viewMode = (): View3DMode | null => {
      /* (Boostball keeps its own: game/view3d/modeView.ts) */
      const v = viewFor(getSettings(), client.map?.def, viewLow(getSettings(), client.map?.def.id));
      if (v === '2d' || !client.map) return null;
      /* side-view maps always draw in 2D */
      if (client.map.gravity) {
        if (gravNoted !== client.map.def.id) {
          gravNoted = client.map.def.id;
          toast('Side-view maps play in 2D.');
        }
        return null;
      }
      return v;
    };
    /* eggball: a thrown egg hitting a wall hard splats there (eggPredict.ts finds the hit, render.ts draws it) */
    client.eggPred.onSplat = (x, y, nx, ny, sp) => renderer.eggSplat(x, y, nx, ny, sp, viewSettings(getSettings()).reduceEffects);
    let mapId = '';
    /* a new map is up and its first frame's work is still to start (below) */
    let firstDue = false;
    /* the map drawn: a live edit (editor/liveEdit.tsx) keeps the id and changes the map, so the camera stays */
    let mapNow: typeof client.map = null;
    const down = new Set<string>();
    let lastBalls = new Map<number, BallView>();
    
    /* (clientPerfLive.ts GC_PAGE) the frame's by-id map is one of two kept maps, taking turns and refilled, so a new one
       still each frame by identity and last frame's as it was */
    let ballsOther = new Map<number, BallView>();
    /* your egg tosses drawn when thrown, so the room's relay of each is skipped (tossEgg) */
    const eggMine: number[] = [];
    /* Tilt switches (shared/tiltSwitch.ts): the last tilt heard (its sound plays once each, as it starts and as it ends) */
    let tiltHeard = '';
    /* Oil slicks seen (for drawing; prediction keeps its own), and when each Freeze Bomb last showed */
    const oilSlicks = new Map<number, { x: number; y: number; until: number; tr?: 1; t?: number }>();
    const freezeShown = new Map<number, number>();
    /* the balls drawn frozen solid last frame: one that thaws (still in) cracks out of its ice */
    const frozenSeen = new Set<number>();
    /* where each ball was last drawn alive, kept after it disappears: a pop often arrives after the ball is gone */
    const lastSeen = new Map<number, BallView>();
    let cam = { x: 0, y: 0 };
    let specCam: { x: number; y: number } | null = null;
    let raf = 0;
    let last = performance.now();
    const frames = new DrawnCount();
    let fpsAt = last;
    /* the last 10 seconds count in tenths: the clock then refreshes ten times a second */
    let clockAt = 0;
    let clockFrozen = false;
    let toastKey = 0;
    /* the last few seconds as drawn, for the slow-motion finale and its replay */
    /* (with the pads, boosts and flag carriers as they were, so the replay shows them then, not now) */
    const recent: { t: number; tick: number; balls: BallView[]; feats: { s: number; u: number }[]; carriers: Map<number, number>; egg?: EggDraw }[] = [];
    /* (clientPerfLive.ts GC_FINALE: in typed arrays instead, nothing made per frame, game/finaleRing.ts) */
    const ring = GC_FINALE ? new FinaleRing() : null;
    let lastCap: { at: number; id: number; team: Team } | null = null;
    type FinFx = { t: number; id: number; egg?: { x: number; y: number; a: number; seed: number; r: number; fl: number }; fun?: { f: string; team: number; to?: number; near: number; aim?: { a: number; land?: { x: number; y: number } } } };
    const finFx: FinFx[] = [];
    const keepFx = (x: FinFx) => {
      finFx.push(x);
      while (finFx.length && (finFx[0].t < x.t - 8000 || finFx.length > 200)) finFx.shift();
    };
    /* (the replay's clock this far: each kept one shows once) */
    let finFxAt = Infinity;
    /* when the end arrived, and whether this game's finale already ran */
    let endAt = 0, finDone = false;
    let endSeen = false;
    /* (an end screen kept across the page's own update, looked for once the room's state is in) */
    let endKept = false;
    /* (when the map came: the kept end is read a second later, once the room's clock is settled on a loaded machine) */
    let keepFrom = 0;
    let fin: { start: number; cap: number; replayed: boolean; burst: boolean } | null = null;
    let replayShown = 0;
    const finTimers: ReturnType<typeof setTimeout>[] = [];
    finSkip.current = () => {
      if (!fin) return;
      fin = null;
      for (const t of finTimers.splice(0)) clearTimeout(t);
      renderer.clearEffects();
      setFinale(false);
      setReplaying(false);
    };
    let finCam: { x: number; y: number } | null = null;
    let lastCell = -1;
    /* (gravity maps) each ball's last touch of a surface, for the rolling sound (game/rollContact.ts) */
    const footing = new Footing();
    /* which gate button each ball is on, for the click */
    let buttonsMap: unknown = null;
    let buttons: { i: number; cx: number; cy: number }[] = [];
    const onButton = new Map<number, number>();
    /* spectating: follow a player (auto picks flag carriers), or move the camera freely */
    const spec: { mode: 'auto' | 'follow' | 'free'; id: number } = { mode: 'auto', id: 0 };
    let specLabelSent = '';
    const cycleSpec = (dir: number) => {
      /* (not a ball out for the rest of the round: there's nothing to watch) */
      /* (nor a ball popped right now: only living players, game/specPick.ts) */
      const ids = watchable(client.players.values(), (id) => !!((lastBalls.get(id)?.flags ?? 0) & BF_ALIVE), (id) => outOfRound(client.state.mode, id, client.state.lives), TEAM_SPEC);
      if (!ids.length) return;
      const i = ids.indexOf(spec.id);
      spec.id = ids[(i + dir + ids.length) % ids.length];
      spec.mode = 'follow';
    };
    specControls.current = {
      next: () => cycleSpec(1),
      prev: () => cycleSpec(-1),
      auto: () => { spec.mode = spec.mode === 'auto' ? 'follow' : 'auto'; },
      free: () => { spec.mode = spec.mode === 'free' ? 'auto' : 'free'; },
    };
    const hitches: number[] = [];
    /* frame pacing: refreshes skipped a second against the measured refresh, beside the frame rate (game/framePacing.ts) */
    const pace = new PaceMeter();
    pace.onSec = (s) => undefined;
    let mySpawn: { x: number; y: number } | null = null;
    /* gravity maps: the checkpoints you've reached, oldest first ('cp' events); with Pick on respawn, while you're
       popped, each one's number key (and a click on it) brings you back there */
    let myCps: number[] = [];
    let cpPickNow: Map<number, number> | null = null;
    /* portal picks (render.ts routeHint, game/portalRoute.ts routeHinter): none on a map without a routed portal */
    const routeHintFor = routeHinter();
    let cpTipOn: '' | 'cp' | 'spawn' = '';
    const cpPicking = () => {
      const def = client.mapDef;
      if (!def?.gravity || !def.checkpointPick || myCps.length < 2 || !client.me || client.me.team === TEAM_SPEC || client.end) return null;
      if (outOfRound(client.state.mode, client.you, client.state.lives)) return null;
      /* (a popped ball may not be drawn at all) */
      const me = lastBalls.get(client.you);
      if (me && me.flags & BF_ALIVE) return null;
      return new Map(myCps.map((fi, i) => [fi, i + 1] as [number, number]));
    };
    /* Choose your spawn (custom rule spawnPick): while you're popped, each of your team's spawn points has a number key
       (and a click). Not on a mode that places you itself, or while a checkpoint is where you'll come back. The pick
       shows at once; the server's spawnAt moves the spot. */
    let spawnPickNow: Map<number, number> | null = null;
    let spawnPicked: number | null = null;
    const spawnPicking = () => {
      const def = client.mapDef, me = client.me, mode = client.room?.mode;
      if (!def || !client.map || !me || me.team === TEAM_SPEC || me.spare || client.end || !ruleOn(client.room?.settings.rules, 'spawnPick')) return null;
      if (def.mini || mode === 'egg' || mode === 'disc' || mode === 'race' || (def.gravity && myCps.length)) return null;
      /* (out for the rest of the round, or of lives: you don't come back, so no spawn points to pick) */
      if (outOfRound(client.state.mode, client.you, client.state.lives)) return null;
      const spawns = client.map.spawns[me.team] ?? [];
      if (spawns.length < 2) return null;
      const b = lastBalls.get(client.you);
      if (b && b.flags & BF_ALIVE) return null;
      return new Map(spawns.map((f, i) => [f.i, i + 1] as [number, number]));
    };
    const pickSpawnAt = (fi: number) => {
      spawnPicked = fi;
      client.send({ t: 'spawnPick', i: fi });
    };
    /* after a pop, the camera glides from where it is to where you'll come back, landing just before you do (game/spawnPan.ts) */
    let spawnPan: SpawnPan | null = null;
    const deathDrift = new DeathDrift();
    /* (its length, set by the spawnAt; when that came; the drawn ball has been out since: the room sends your spawnAt at
       the pop, so it can arrive while your drawn ball is still in play, and the glide waits for the drawn pop) */
    let spawnPanDur = SPAWN_PAN_MS, mySpawnSince = 0, outSeen = false, spawnHoldUntil = 0, myPopMs = 0;
    let panning = false;
    let fromWatch = false;
    let lastTarget: { x: number; y: number } | null = null;
    /* The winning cap: the moment itself slows right down where it happens (no jump back), then after a beat a
       labeled replay shows the run in, from a second before the cap, at under half speed. */
    /* the replay shows the run in: 3.5 s before the cap to half a second after, at a bit over half speed */
    const FIN_HOLD = 1300, FIN_HOLD_SPEED = 0.25, FIN_PRE = 3500, FIN_POST = 500, FIN_SPEED = 0.55;
    const FIN_MS = FIN_HOLD + (FIN_PRE + FIN_POST) / FIN_SPEED;
    /* (not for the other team's winning cap: game/capCheer.ts) */
    const capBurst = (b: BallView | undefined, team: Team, id: number) => {
      if (!b || viewSettings(getSettings()).reduceEffects || viewSettings(getSettings()).celebrations === false) return;
      if (!capFeel({ id, team, you: client.you, myTeam: client.me?.team ?? TEAM_SPEC, noTeams: noTeamHere() }).celebrate) return;
      const c = teamColor(team);
      renderer.ring(b.x, b.y, 4.5, '#ffffff', 0.7, 0.3);
      renderer.ring(b.x, b.y, 3, c, 0.9, 0.22);
      renderer.burst(b.x, b.y, c, 60, 11);
      renderer.burst(b.x, b.y, '#ffffff', 24, 7);
    };

    /* zoom is for spectators: players all see the same field (side-view maps: the map's zoom, and in custom games your
       own pick, shared/boxy.ts) */
    const gameZoom = () => viewZoomFor({ spectator: client.me?.team === TEAM_SPEC, specZoom: getSettings().zoom, def: client.map?.def, isPrivate: !!client.room?.private, pick: getSettings().sideZoom });
    /* (the editor's Play here: its own zoom out toward the whole map; nothing else passes testZoom) */
    const wantZoom = () => {
      const z = gameZoom(), tz = localRef.current?.testZoom?.(), m = client.map;
      return tz && m ? testZoomOf(z, canvas.clientWidth, canvas.clientHeight, m.w, m.h, tz) : z;
    };
    /* spectators: the mouse wheel zooms, from close up out to the whole map */
    const onWheel = (e: WheelEvent) => {
      /* (3D manual: the wheel zooms its camera, game/view3d/orbit.ts) */
      if (client.me?.team !== TEAM_SPEC || active3d === 'manual') return;
      e.preventDefault();
      const z = getSettings().zoom;
      setSettings({ zoom: Math.round(Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, z * (e.deltaY > 0 ? 0.9 : 1.1))) * 100) / 100 });
    };
    canvasRef.current?.addEventListener('wheel', onWheel, { passive: false });
    const onResize = () => {
      renderer.zoom = wantZoom();
      /* (a player seeing farther on a side-view map: the camera keeps the map in view) */
      renderer.sideFit = (renderer.zoom < 1 || !!localRef.current?.testZoom?.()) && client.me?.team !== TEAM_SPEC;
      renderer.resize();
    };
    onResize();
    window.addEventListener('resize', onResize);
    /* the game's window (ui/playWindow.tsx) changes size without the page doing so */
    const canvasRo = watchCanvasSize(canvas, onResize);
    const ballAt = (e: PointerEvent) => {
      if (!ballClicks({ spectator: !client.me || client.me.team === TEAM_SPEC, outOfRound: outOfRound(client.state.mode, client.you, client.state.lives) })) return null;
      const w = renderer.toWorld(e.clientX, e.clientY);
      let best: PlayerInfo | null = null, bd = (PHYS.ballRadius * 1.6) ** 2;
      for (const b of lastBalls.values()) {
        if (isBigBall(b.id) || !(b.flags & BF_ALIVE)) continue;
        const d = (b.x - w.x) ** 2 + (b.y - w.y) ** 2;
        const p = client.players.get(b.id);
        if (d < bd && p && !p.bot && (p.id !== client.you || !!p.user) && (!p.spare || (p.team === client.me?.team && p.team !== TEAM_SPEC) || (p.team === TEAM_SPEC && !!client.me && client.me.team !== TEAM_SPEC))) {
          bd = d;
          best = p;
        }
      }
      return best;
    };
    const petHere = (e: PointerEvent): number | null => {
      if (client.room?.mode !== 'hang' || mouseLook.locked) return null;
      if (active3d) return v3.view?.petAtScreen(e.clientX, e.clientY) ?? null;
      const w = renderer.toWorld(e.clientX, e.clientY);
      return renderer.petAt(w.x, w.y);
    };
    const myPetHere = (e: PointerEvent): string | null => {
      if (mouseLook.locked || !client.me?.user) return null;
      /* (playing, only in Hangout: game/ballClick.ts) */
      if (!petClicks({ spectator: client.me.team === TEAM_SPEC, outOfRound: outOfRound(client.state.mode, client.you, client.state.lives), hangout: client.room?.mode === 'hang' })) return null;
      const w = renderer.toWorld(e.clientX, e.clientY), id = active3d ? v3.view?.petAtScreen(e.clientX, e.clientY) ?? null : renderer.petAt(w.x, w.y);
      if (id === null) return null;
      if (id === client.you) return client.me.pet ?? null;
      const pl = client.mapDef?.place;
      return id < 0 && pl?.by && pl.by === client.me.user ? pl.pets?.[-1 - id]?.key ?? null : null;
    };
    const onCanvasDown = (e: PointerEvent) => {
      downType = e.pointerType;
      if (e.button !== 0) return;
      /* (a Mac's Control-click, a trackpad's too, is a right click: the contextmenu that follows is it, onCanvasMenu) */
      if (e.ctrlKey && MAC_CTRL_CLICK) return;
      /* mouse look (3D first person; third person and free camera when set): a click takes the mouse, and is only that */
      if (lookWanted() && !mouseLook.locked) return lookLock();
      /* while mouse look holds the mouse, a click means the middle of the screen: the way you look */
      const lockedAt = mouseLook.locked ? lookAim() : null;
      const at = () => lockedAt ?? renderer.toWorld(e.clientX, e.clientY);
      /* Pick on respawn: a click on a checkpoint you can pick */
      if (cpPickNow && client.map) {
        const w = at();
        for (const fi of cpPickNow.keys()) {
          const f = client.map.features[fi];
          if (f && Math.hypot(f.cx - w.x, f.cy - w.y) < 1.1) return client.send({ t: 'cpPick', i: fi });
        }
      }
      /* Choose your spawn: a click on one of your team's spawn points */
      if (spawnPickNow && client.map) {
        const w = at();
        for (const fi of spawnPickNow.keys()) {
          const f = client.map.features[fi];
          if (f && Math.hypot(f.cx - w.x, f.cy - w.y) < 0.9) return pickSpawnAt(fi);
        }
      }
      /* eggball: holding the egg, a click or tap throws it there */
      if (eggThrowAt(client, lastBalls.get(client.you), at())) return;
      /* eggball: a teammate holding the egg, a click calls for a pass (game/eggUiPage.ts) */
      if (callForPass(client)) return;
      /* a mode's own throw (Dodgeball: game/minis/groupE.ts) */
      if (client.modeC?.click?.(at())) return;
      if (client.me && client.me.team !== TEAM_SPEC && client.abilities()?.slot.grapple && e.button === 0) {
        client.grappleMouse = true;
        const up = () => {
          client.grappleMouse = false;
          removeEventListener('pointerup', up);
          removeEventListener('blur', up);
        };
        addEventListener('pointerup', up);
        addEventListener('blur', up);
        return;
      }
      if (shootsHere()) return;
      const mineKey = myPetHere(e);
      if (mineKey) {
        if (client.room?.mode === 'hang') {
          const id = petHere(e) ?? client.you;
          
          return;
        }
        return undefined;
      }
      const petId = petHere(e);
      if (petId !== null) {
        const pl = client.mapDef?.place, who = petId >= 0 ? client.players.get(petId) : null;
        const owner = petId >= 0 ? (who && !who.bot ? who.user : undefined) : pl?.by;
        const pet = petId >= 0 ? who?.pet : pl?.pets?.[-1 - petId]?.key;
        const name = petId >= 0 ? who?.petName : pl?.pets?.[-1 - petId]?.name;
        if (client.me?.user && owner && pet) return undefined;
        return client.send({ t: 'petPet', id: petId });
      }
      /* (a ball's card needs the mouse: not while mouse look holds it) */
      const p = lockedAt ? null : ballAt(e);
      if (p?.spare) client.send({ t: 'spare', id: p.id });
      else if (p?.user) openCard({ ...p, user: p.user }, { clientX: e.clientX, clientY: e.clientY });
      else if (p) whisperTo(p);
    };
    /* a game where the mouse aims or throws (Eggball, Frisbee, Dodgeball, a mode's own click, Grapple, Arrows), while you
       play in it */
    const shootsHere = () =>
      !!client.me && client.me.team !== TEAM_SPEC && (client.room?.mode === 'egg' || client.room?.mode === 'disc' || client.mapDef?.mini === 'dodge' || !!client.modeC?.click || !!client.abilities()?.slot.grapple || !!client.abilities()?.slot.arrows);
    const onCanvasHover = (e: PointerEvent) => {
      canvas.style.cursor = e.pointerType === 'mouse' && !shootsHere() && (ballAt(e) || petHere(e) !== null || myPetHere(e) !== null) ? 'pointer' : client.room?.mode === 'egg' || client.room?.mode === 'disc' || client.mapDef?.mini === 'dodge' || client.abilities()?.slot.grapple || client.abilities()?.slot.arrows ? 'crosshair' : '';
    };
    let downType = 'mouse';
    const openWheel = (x: number, y: number, touch = false) => {
      if (!client.me || client.me.team === TEAM_SPEC || client.end) return;
      wheelTouch.current = touch;
      /* (the emote wheel needs the mouse back) */
      lookFree();
      setWheel({ x, y });
    };
    const mouseHeld = new Set<string>();
    const keyEv = (type: 'keydown' | 'keyup', code: string) => window.dispatchEvent(new KeyboardEvent(type, { code, key: '', bubbles: true, cancelable: true }));
    const mouseBound = (code: string) => {
      const s = getSettings();
      return Object.values(s.keys).some((l) => l?.includes(code)) || (Array.isArray(s.macros) && s.macros.some((m) => m?.key === code));
    };
    const mouseAims = (code: string) => {
      const k = getSettings().keys;
      return !!k.funThrow?.includes(code) || !!k.emoteWheel?.includes(code);
    };
    const mouseKey = (code: string, x: number, y: number, tap = true) => {
      const k = getSettings().keys;
      if (k.emoteWheel?.includes(code)) return openWheel(x, y);
      if (!mouseBound(code) || mouseHeld.has(code)) return;
      keyEv('keydown', code);
      if (tap) setTimeout(() => keyEv('keyup', code), 80);
      else mouseHeld.add(code);
    };
    /* a button let go anywhere (or the window left): its key comes up; a side button on the game never goes back or
       forward a page */
    const onMouseUp = (e: MouseEvent) => {
      const code = mouseCode(e.button);
      if (!code) return;
      const wasHeld = mouseHeld.delete(code);
      if (wasHeld) keyEv('keyup', code);
      if (e.button >= 3 && (wasHeld || e.target === canvas)) e.preventDefault();
    };
    const onMouseBlur = () => {
      for (const code of mouseHeld) keyEv('keyup', code);
      mouseHeld.clear();
    };
    /* the browser's own menu never opens on the game. A right click (a trackpad's two-finger tap, a Mac's Control-click):
       MOUSE_RIGHT's action; 3D free camera, chase and first person turn the camera with a right drag, so there CamInput
       calls it on a click without one. A touch's long press keeps opening the emote wheel (no right button there). */
    const onCanvasMenu = (e: MouseEvent) => {
      e.preventDefault();
      if (camInput.owns()) return;
      if (downType === 'touch' || downType === 'pen') openWheel(e.clientX, e.clientY, true);
      /* (another action on the right button went down with the press: onCanvasMid) */
      else if (mouseAims(MOUSE_RIGHT)) mouseKey(MOUSE_RIGHT, e.clientX, e.clientY);
    };
    /* 3D cameras: right or middle drag orbits (manual) or looks around (chase), the wheel zooms manual, a double right
       click resets it; watching, a left drag pans the manual camera. Left clicks stay the game's. */
    const camInput = new CamInput(canvas, {
      mode: () => active3d,
      wheel: true,
      /* (a right or middle drag turns the camera here, so a click without one is the button's action: mouseKey) */
      onRightClick: (x, y) => mouseKey(MOUSE_RIGHT, x, y),
      onReset: () => setWheel(null),
      onMiddleClick: (x, y) => mouseKey(MOUSE_MIDDLE, x, y),
      onPan: (dx, dy) => {
        const watching = client.me?.team === TEAM_SPEC || outOfRound(client.state.mode, client.you, client.state.lives);
        if (active3d !== 'manual' || !watching || !specCam) return false;
        spec.mode = 'free';
        const S = renderer.scale * orbit.zoom;
        const w = panWorld(-dx / S, dy / S, orbit.yaw);
        specCam = { x: specCam.x + w.x, y: specCam.y + w.y };
        return true;
      },
    });
    let lookFreedByUs = false, lookFreedAt = 0, lookAsked = 0;
    const lookWanted = () => CAM3D_MORE_LIVE && lookOn(getSettings().mouseLook, active3d) && !client.end && !menuRef.current && !chatOpenRef.current;
    const setLook = (on: boolean) => {
      if (mouseLook.locked === on) return;
      mouseLook.locked = on;
      heading.manual = on;
      if (on) {
        /* (the cursor's hidden now: "Esc shows your cursor", once a session, game/escHint.tsx) */
        cursorHidden();
        /* (a look-around in progress becomes where you look) */
        heading.turn(orbit.lookYaw);
        orbit.lookYaw = 0;
        mouseLook.pitch = orbit.lookPitch;
        mouseLook.usedAt = performance.now();
      } else {
        /* the tilt eases back like a let-go look-around */
        orbit.lookPitch = mouseLook.pitch;
        mouseLook.pitch = 0;
      }
    };
    const lookLock = () => {
      lookAsked++;
      try {
        (canvas.requestPointerLock() as unknown as Promise<void> | undefined)?.catch?.(() => {});
      } catch {
        /* (no pointer lock here: the click did nothing) */
      }
    };
    const lookFree = () => {
      if (document.pointerLockElement === canvas) {
        lookFreedByUs = true;
        document.exitPointerLock();
      }
      setLook(false);
    };
    const onLockChange = () => {
      const on = document.pointerLockElement === canvas;
      setLook(on);
      if (on) return;
      /* (freed by the browser's Esc: just freed; the menu waits for the next Esc, which the guard below lets through) */
      if (!lookFreedByUs) lookFreedAt = performance.now();
      lookFreedByUs = false;
    };
    const lookMove = (dx: number, dy: number) => {
      if (!mouseLook.locked) return;
      /* (a held tilt, setting lookTilt: up and down do nothing, the mouse only turns round your ball) */
      const held = lookTiltAngle(getSettings(), active3d) != null;
      if (active3d === 'manual') {
        const d = mouseLook.orbitDelta(dx, dy, getSettings());
        orbit.rotate(d.dYaw, held ? 0 : d.dPitch);
      } else heading.turn(mouseLook.move(dx, held ? 0 : dy, getSettings()));
    };
    const onLookMove = (e: MouseEvent) => {
      if (document.pointerLockElement === canvas) lookMove(e.movementX, e.movementY);
    };
    /* the aim while locked: the middle of the screen, on the floor ahead (cam3dMore.ts lookAimPoint) */
    const lookAim = () => {
      const r = canvas.getBoundingClientRect();
      const mid = renderer.toWorld(r.left + r.width / 2, r.top + r.height / 2);
      const b = lastBalls.get(client.you);
      /* (free camera: the way the orbit looks; its middle is your ball, so the aim lands 8 tiles ahead) */
      return b ? lookAimPoint(b, active3d === 'manual' ? orbit.yaw : heading.angle, mid) : mid;
    };
    if (CAM3D_MORE_LIVE) {
      document.addEventListener('pointerlockchange', onLockChange);
      document.addEventListener('mousemove', onLookMove);
    }
    /* the middle button (the emote wheel by default): never the browser's scroll mode; where a middle drag orbits or looks
       around (CamInput owns it) a click without a drag is its action, else the press is (so the wheel opens under a held
       button and a release on an emote sends it, as the right button's hold did) */
    /* (the right button: Throw and the wheel wait for the contextmenu, which a trackpad's two-finger tap and a Mac's
       Control-click send too; any other action on it is held from the press. The side buttons: the press, in every
       view, and no page navigation) */
    const onCanvasMid = (e: MouseEvent) => {
      const code = mouseCode(e.button);
      if (!code) return;
      if (e.button !== 2) e.preventDefault();
      if (e.button <= 2 && camInput.owns()) return;
      if (e.button === 2 && (mouseAims(code) || downType !== 'mouse')) return;
      mouseKey(code, e.clientX, e.clientY, false);
    };
    canvas.addEventListener('contextmenu', onCanvasMenu);
    canvas.addEventListener('pointerdown', onCanvasDown);
    canvas.addEventListener('mousedown', onCanvasMid);
    window.addEventListener('mouseup', onMouseUp);
    window.addEventListener('auxclick', onMouseUp);
    window.addEventListener('blur', onMouseBlur);
    canvas.addEventListener('pointermove', onCanvasHover);
    /* abilities' aim: the mouse anywhere on the page (over the HUD too); a touch has none */
    const onPointerAim = (e: PointerEvent) => (pointer = e.pointerType === 'mouse' ? { x: e.clientX, y: e.clientY } : null);
    const onCanvasLeave = () => (pointer = null);
    window.addEventListener('pointermove', onPointerAim);
    document.documentElement.addEventListener('pointerleave', onCanvasLeave);
    /* (CLIPS_AFTER_FRAME_LIVE: after the first frame with the map, below; a key press still loads them at once) */
    if (!CLIPS_AFTER_FRAME_LIVE) preloadClips();

    const bound = (a: Action, code: string) => getSettings().keys[a].includes(code);
    const macroSent = new Map<string, number>();
    /* (typing in a text field, an IME composing, or Cmd+key: not the game's key, lib/gameKeys.ts) */
    const typing = (e: KeyboardEvent) => gameKeyOff(e, Object.values(getSettings().keys).some((l) => l?.some(isMeta)));
    /* the action key does something: a bomb powerup, Dash, Brakes, a Mine or Blink, or it charges a cannon you're in
       (pieces.ts) (else the touch button honks; on a keyboard the horn has its own key) */
    const hasBlast = () => actionOf(lastBalls.get(client.you)?.flags ?? 0) !== 0 || !!lastBalls.get(client.you)?.cannon;
    touchAction.current = () => {
      /* (a Space powerup first, as on a keyboard) */
      if (!hasBlast() && eggThrowKey(client, lastBalls.get(client.you), touchKeys.current)) return;
      if (!hasBlast() && client.modeC?.action?.(touchKeys.current)) return;
      /* (beside the big ball in a kick game, the button kicks instead: shared/kick.ts) */
      if (!hasBlast() && !client.kickReady()) client.send({ t: 'horn' });
    };
    /* abilities this game (refreshed each frame) and the mouse over the field (for their aim) */
    let abOn = false;
    let pointer: { x: number; y: number } | null = null;
    const keyMask = () => {
      if (chatOpenRef.current) return 0;
      /* the on-screen stick, plus the action button while it's held (only counts with a Rolling Bomb) */
      let k = touchKeys.current & ~KEY_ACTION;
      if (touchKeys.current & KEY_ACTION && hasBlast()) k |= KEY_ACTION;
      /* (with no action powerup the action button hops, in games with Jump on; in Rally and Hockey it also kicks:
         shared/kick.ts, the server kicks only with the big ball in reach) */
      else if (touchKeys.current & KEY_ACTION) k |= KEY_JUMP | (kickOn(client.mapDef) ? KEY_ACTION : 0);
      
      for (const code of down) {
        if (bound('up', code)) k |= KEY_UP;
        if (bound('down', code)) k |= KEY_DOWN;
        if (bound('action', code) && (hasBlast() || kickOn(client.mapDef))) k |= KEY_ACTION;
        if (bound('jump', code) && !(bound('action', code) && hasBlast())) k |= KEY_JUMP;
        /* Boost (shared/boost.ts), in games that have it */
        if (client.boostP.on && bound('boost', code)) k |= KEY_BOOST;
        /* items (shared/items.ts), on maps with item pads */
        if (client.itemP.on && bound('item', code)) k |= KEY_ITEM;
        if (bound('left', code)) k |= KEY_LEFT;
        if (bound('right', code)) k |= KEY_RIGHT;
        /* abilities (shared/abilities.ts), in games that have them */
        if (abOn && bound('ability1', code)) k |= KEY_AB1;
        if (abOn && bound('ability2', code)) k |= KEY_AB2;
        if (abOn && bound('ability3', code)) k |= KEY_AB3;
      }
      return k;
    };
    /* The egg toss (shared/eggToss.ts): the Egg emote's key, or the egg on the wheel. Drawn at once from your ball (the
       room's relay of it is then skipped, eggMine); the same limits as the room's, none while popped. */
    let eggTimes: number[] | undefined;
    /* (what happened: 'ok' thrown, 'rate' the egg's own limit, 'popped', 'off'. `nearest`, the Throw key's: with no spot
       given, at the nearest ball within the egg's reach rather than wherever the pointer was left) */
    const tossEgg = (at?: { x: number; y: number }, nearest = false): 'ok' | 'rate' | 'popped' | 'off' => {
      const me = lastBalls.get(client.you);
      if (!EGG_TOSS_ON || !client.me || client.me.team === TEAM_SPEC || !client.map) return 'off';
      if (!me || !(me.flags & BF_ALIVE)) return 'popped';
      const now = performance.now();
      const t = emoteRateOk(eggTimes, now, EGG_GAP_MS, EGG_BURST);
      if (!t) return 'rate';
      eggTimes = t;
      const near = () => {
        const id = undefined;
        const b = id !== undefined ? lastBalls.get(id) : undefined;
        return b ? { x: b.x, y: b.y } : null;
      };
      /* toward the wheel's spot or the pointer (mouse look: the middle of the screen), else the keys, else the way you roll */
      const w = at ? renderer.toWorld(at.x, at.y) : mouseLook.locked ? lookAim() : (nearest ? near() : null) ?? (pointer ? renderer.toWorld(pointer.x, pointer.y) : null);
      const k = keyMask(), kx = (k & KEY_RIGHT ? 1 : 0) - (k & KEY_LEFT ? 1 : 0), ky = (k & KEY_DOWN ? 1 : 0) - (k & KEY_UP ? 1 : 0);
      const a = w && Math.hypot(w.x - me.x, w.y - me.y) > 0.3 ? Math.atan2(w.y - me.y, w.x - me.x) : kx || ky ? Math.atan2(ky, kx) : tossFacing(me.vx, me.vy);
      client.send({ t: 'eggToss', a });
      eggMine.push(now);
      const seed = tossSeed(client.you, Math.round(client.serverTickNow(now))), r = PHYS.ballRadius * sizeOf(me.flags);
      renderer.eggs.toss(layerView(client.map, me.fl ?? 0), client.you, me.x, me.y, a, now, seed, r);
      keepFx({ t: now, id: client.you, egg: { x: me.x, y: me.y, a, seed, r, fl: me.fl ?? 0 } });
      
      return 'ok';
    };
    tossRef.current = tossEgg;
    let hintAt = -1e9;
    const throwHint = (text: string) => {
      const now = performance.now();
      if (now - hintAt < 1500) return;
      hintAt = now;
      toast(text, (client.me?.team ?? 0) as Team);
    };
    /* the Throw key and the right button: an egg, toward `at` or the ball nearest you */
    throwRef.current = (at) => {
      if (!client.me || client.end || menuRef.current || chatOpenRef.current || pickerRef.current) return;
      if (client.me.team === TEAM_SPEC) return throwHint('Join a team to throw');
      if (tossEgg(at ?? undefined, true) === 'popped') throwHint('No throws while popped');
    };
    const keyAim = () => {
      if (!pointer || !client.map) return null;
      const el = document.elementFromPoint(pointer.x, pointer.y);
      if (!(el instanceof HTMLCanvasElement) || !el.classList.contains('game-canvas')) return null;
      const w = renderer.toWorld(pointer.x, pointer.y) as { x: number; y: number } | null;
      return w && w.x >= 0 && w.y >= 0 && w.x <= client.map.w && w.y <= client.map.h ? pointer : null;
    };
    /* the Konami code (up up down down left right left right, then Enter): rainbow mode, just for fun. Its own capture
       listener, so the final Enter is seen before anything that opens a chat box on Enter (the game's chat key, the end
       screen's chat), and when it completes the code it goes no further. */
    const onKonami = (e: KeyboardEvent) => {
      if (e.repeat || chatOpenRef.current || typing(e) || gameAway()) return;
      /* arrows or whatever you move with, and either Enter */
      const k = getSettings().keys;
      /* (the classic ending, B then A before Enter, is fine too: with the eight moves in, those two keys are passed
          over, also when A is a move key) */
      if ((e.code === 'KeyB' || e.code === 'KeyA') && konami.join() === KONAMI.slice(0, -1).join()) return;
      const step = e.code === 'NumpadEnter' ? 'Enter' : k.up.includes(e.code) ? 'ArrowUp' : k.down.includes(e.code) ? 'ArrowDown' : k.left.includes(e.code) ? 'ArrowLeft' : k.right.includes(e.code) ? 'ArrowRight' : e.code;
      konami = [...konami, step].slice(-KONAMI.length);
      if (konami.join() !== KONAMI.join()) return;
      konami = [];
      e.preventDefault();
      e.stopImmediatePropagation();
      const me = lastBalls.get(client.you);
      if (me && !viewSettings(getSettings()).reduceEffects) renderer.celebrate(me.x, me.y, (client.me?.team ?? 1) as Team, 'confetti', client.you);
      renderer.rainbowUntil = performance.now() + 20_000;
      sfx.konami();
      toast('Rainbow mode', (client.me?.team ?? 0) as Team);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      /* (Cmd and the keys whose keyup a Mac never sends with it: game/heldKeys.ts) */
      metaKeys(e);
      /* (kept running while another page shows, lib/gameKeep.ts: no keys of the game's) */
      if (gameAway()) return;
      sfx.unlock();
      preloadClips();
      if (chatOpenRef.current) {
        if (e.code === 'Escape') setChatOpen(null);
        return;
      }
      /* (Esc with the emote legend up, lib/emoteLegend.ts: it goes, nothing else; the next Esc opens the menu) */
      if (e.code === 'Escape' && !menuRef.current && emoteLegendClose()) {
        e.preventDefault();
        return;
      }
      /* (Esc with an emote key held: that emote is dropped, nothing else) */
      if (e.code === 'Escape' && emoteRel.cancel()) {
        e.preventDefault();
        return;
      }
      if (e.code === 'Escape' && renderer.showOverview) {
        renderer.showOverview = false;
        setOverview(false);
        return;
      }
      if (e.code === 'Escape') {
        /* (Esc just freed mouse look's hold, or it's still held when the key arrives: that press only frees it) */
        if (performance.now() - lookFreedAt < 250) return;
        if (mouseLook.locked) {
          lookFreedAt = performance.now();
          lookFree();
          return;
        }
        if (menuRef.current) setMenu(null);
        else {
          setMenu('board');
          setBoardPinned(false);
        }
        return;
      }
      /* typing in a text box: the keys are the box's (emotes, macros and movement included) */
      if (typing(e)) {
        emoteRel.cancel();
        return;
      }
      /* in the Esc menu, Enter or Space on a button reached with the keyboard presses it (not chat or the horn); a button
         last clicked with the mouse isn't :focus-visible, so Enter still opens chat then */
      if (menuRef.current && (e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'Space') && e.target instanceof HTMLElement && e.target.matches('button:focus-visible, a[href]:focus-visible')) return;
      if (getSettings().keys.tauntNext?.includes(e.code) && !menuRef.current) {
        e.preventDefault();
      }
      /* watching: ← → switch player (unless moving the camera freely), Space for auto, F for a free camera (and out of
         an elimination round: shared/modes.ts outOfRound) */
      if (client.me?.team === TEAM_SPEC || outOfRound(client.state.mode, client.you, client.state.lives)) {
        const ks = getSettings().keys;
        const ctl = specControls.current;
        if (ctl && !e.repeat) {
          if (e.code === 'KeyF') { ctl.free(); e.preventDefault(); return; }
          if (ks.action.includes(e.code)) { ctl.auto(); e.preventDefault(); return; }
          if (ks.left.includes(e.code) && specViewRef.current.mode !== 'free') { ctl.prev(); e.preventDefault(); return; }
          if (ks.right.includes(e.code) && specViewRef.current.mode !== 'free') { ctl.next(); e.preventDefault(); return; }
        }
      }
      const s = getSettings();
      /* (the emote legend key, Tab by default, only shows the legend: in the Esc menu Tab still moves through its buttons) */
      const legendKey = !!s.keys.emoteKeys?.includes(e.code);
      const isGameKey = Object.entries(s.keys).some(([a, list]) => a !== 'emoteKeys' && list.includes(e.code));
      /* (Tab does nothing in a game, not even moving the focus, unless it's one of your keys; in the Esc menu it moves
         through the menu's buttons) */
      if (isGameKey || e.code === 'Space' || ((e.code === 'Tab' || legendKey) && !menuRef.current)) e.preventDefault();
      /* the emote legend key: your emotes and their keys stay up until it is pressed again, or Esc (lib/emoteLegend.ts) */
      if (legendKey && !e.repeat && !menuRef.current && client.me && client.me.team !== TEAM_SPEC && !client.end) emoteLegendKey();
      if (s.keys.chat.includes(e.code)) {
        /* (the channel last picked or sent on here, in a group or not: lib/playWindow.ts defaultChannel) */
        setChatOpen(defaultChannel(!!groupState().code));
        down.clear();
        return;
      }
      if (s.keys.teamChat.includes(e.code)) {
        setChatOpen('team');
        down.clear();
        return;
      }
      if (s.keys.groupChat?.includes(e.code) && groupState().code) {
        setChatOpen('group');
        down.clear();
        return;
      }
      /* the scoreboard: press to open, press again to close */
      if (s.keys.scoreboard.includes(e.code)) {
        e.preventDefault();
        /* (with the Esc menu open: the plain scoreboard instead of it) */
        if (!e.repeat && menuRef.current) {
          setMenu(null);
          setBoardPinned(true);
          setBoard(false);
        } else if (!e.repeat) {
          setBoardPinned(!pinnedRef.current);
          setBoard(false);
        }
      }
      if (s.keys.map.includes(e.code) && !e.repeat) {
        renderer.showOverview = !renderer.showOverview;
        setOverview(renderer.showOverview);
      }
      if (s.keys.mute.includes(e.code) && !e.repeat) setMuted(toggleMute());
      /* the Tilt key (/): mouse look's tilt, free or held at a preset (third person and free camera) */
      if (CAM3D_MORE_LIVE && s.keys.camTilt?.includes(e.code) && !e.repeat) {
        const next = nextLookTilt(s.lookTilt);
        setSettings({ lookTilt: next });
        const here = active3d === 'chase' || active3d === 'manual';
        toast(`Tilt: ${LOOK_TILT_LABEL[next]}${here && !lookOn(s.mouseLook, active3d) ? ' (mouse look is off)' : ''}`);
      }
      /* the Clip key (none by default): the last 15 s as a clip */
      if (s.keys.clip?.includes(e.code) && !e.repeat) {}
      /* the Pause key (custom games, the host): pause, or resume with a 3-2-1 */
      if (s.keys.pause?.includes(e.code) && !e.repeat) togglePause(client, false);
      if (s.keys.switchTeam?.includes(e.code) && !e.repeat) trySwitch(client);
      /* the Tether key (Optional tethers): rope to the nearest teammate, or let go */
      if (s.keys.tether?.includes(e.code) && !e.repeat && client.me && client.me.team !== TEAM_SPEC && tetherMode(client.room?.private ? client.room.settings.rules : undefined, client.mapDef) === 'optional') client.send({ t: 'tether' });
      /* the Sling key (games with Team sling, shared/teamMech.ts): launch the teammate you're touching */
      if (s.keys.sling?.includes(e.code) && !e.repeat && client.me && client.me.team !== TEAM_SPEC && slingOn(client.room?.private ? client.room.settings.rules : undefined, client.mapDef)) client.send({ t: 'sling' });
      /* the Switch ball key (games with spare balls, shared/spares.ts): take over the next spare on your team */
      /* (and map balls, in any game on a map that has them) */
      if (s.keys.spare?.includes(e.code) && !e.repeat && client.me && client.me.team !== TEAM_SPEC && client.room && canSwitchBalls(client.room.private, client.room.settings.rules, client.mapDef)) client.send({ t: 'spare' });
      /* the Pop yourself key (custom rule selfPop, shared/selfPop.ts) */
      if (s.keys.selfPop?.includes(e.code) && !e.repeat && client.me && client.me.team !== TEAM_SPEC && client.room && selfPopOn(client.room.private, client.room.settings.rules)) client.send({ t: 'selfPop' });
      
      /* the Throw key (default F): throws the egg, disc or ball you hold (Eggball, Frisbee, Basketball, Dodgeball), and
         nothing else */
      if (s.keys.throw?.includes(e.code) && !e.repeat && client.me && client.me.team !== TEAM_SPEC) {
        if (eggThrowKey(client, lastBalls.get(client.you), keyMask()) || client.modeC?.action?.(keyMask())) {
          e.preventDefault();
          return;
        }
        const pl = client.mapDef?.place, me = lastBalls.get(client.you);
        
      }
      /* the Call for pass key (Eggball, default I; game/eggUiPage.ts) */
      if (s.keys.callPass?.includes(e.code) && !e.repeat && callForPass(client)) {
        e.preventDefault();
        return;
      }
      if (s.keys.action.includes(e.code) && !e.repeat && !hasBlast() && (eggThrowKey(client, lastBalls.get(client.you), keyMask()) || client.modeC?.action?.(keyMask()))) {
        down.add(e.code);
        return;
      }
      if (s.keys.horn?.includes(e.code) && !e.repeat && !(s.keys.action.includes(e.code) && (hasBlast() || client.kickReady())) && !(abOn && (s.keys.ability1?.includes(e.code) || s.keys.ability2?.includes(e.code) || s.keys.ability3?.includes(e.code))) && !(client.hopNow && s.keys.jump?.includes(e.code))) client.send({ t: 'horn' });
      if (s.keys.funWheel?.includes(e.code) && !e.repeat && client.me && client.me.team !== TEAM_SPEC && !client.end) {
        setWheel(null);
        funAt.current = pointer;
      }
      if (s.keys.funThrow?.includes(e.code) && !e.repeat && !!client.me) throwRef.current(keyAim());
      if (s.keys.emoteWheel?.includes(e.code) && !e.repeat) {
        const r = canvas.getBoundingClientRect();
        openWheel(pointer?.x ?? r.left + r.width / 2, pointer?.y ?? r.top + r.height / 2);
      }
      /* emote keys and chat macros (never while typing: see above) */
      if (!e.repeat) {
        /* (the Emote page key, held or just tapped, sends page 2: lib/emotePage.ts; a second key while one is held
           keeps the first one's ring) */
        const slot = emoteRel.holding() ? emoteIndex(e.code, s) : emoteSlot(e.code, s);
        if (slot >= 0) {
          /* sent when the key comes up (sendKeyEmote): a tap at once, a hold after the preview */
          emoteRel.down(e.code, slot, performance.now());
          /* (the outer ring with Alt held: no browser menu or Alt+number shortcut on top) */
          if ((emoteRel.holding()?.slot ?? 0) >= EMOTE_PAGE) e.preventDefault();
        }
        const macro = Array.isArray(s.macros) ? s.macros.find((m) => m && m.key === e.code && typeof m.text === 'string' && m.text.trim()) : undefined;
        if (macro) {
          e.preventDefault();
          const now = performance.now();
          /* about one a second per macro, so holding or mashing it doesn't spam (the server's chat limits still apply) */
          if (now - (macroSent.get(e.code) ?? -1e9) > 1000) {
            macroSent.set(e.code, now);
            client.send({ t: 'chat', text: macro.text.slice(0, MACRO_TEXT_MAX), toTeam: !!macro.team });
          }
        }
      }
      down.add(e.code);
      inputNow();
    };
    const onKeyUp = (e: KeyboardEvent) => {
      metaKeys(e);
      down.delete(e.code);
      /* (an emote key up: the last one held sends, lib/emoteRelease.ts) */
      emoteRel.up(e.code);
      inputNow();
    };
    /* a key emote: the one its key shows, sent with it (the room plays that one, protocol.ts) */
    sendKeyEmote.current = (slot) => {
      if (gameAway() || chatOpenRef.current) return;
      const shown = (meRef.current?.cosmetics?.emotes ?? DEFAULT_EMOTES)[slot] ?? '';
      if (!shown) return;
      if (EGG_TOSS_ON && shown === EGG_EMOTE) tossEgg();
      else client.send({ t: 'emote', slot, id: shown });
      /* (a key emote sent: the wheel's first-use line has done its job, ui/emotes.tsx) */
      try { localStorage.setItem(KEY_EMOTE_USED, '1'); } catch { /* private window */ }
    };
    myBallAt.current = () => {
      const b = lastBalls.get(client.you);
      return b ? renderer.toScreen(b.x, b.y) : null;
    };
    myBallFlags.current = () => lastBalls.get(client.you)?.flags ?? null;
    let lastInputMask = -1;
    const inputNow = () => {
      if (!INPUT_NOW || !client.map || document.hidden || chatOpenRef.current) return;
      const raw = keyMask();
      if (raw === lastInputMask) return;
      lastInputMask = raw;
      if (client.me?.team === TEAM_SPEC || outOfRound(client.state.mode, client.you, client.state.lives)) return;
      const kYaw = keyYaw(getSettings(), viewMode(), heading.angle, client.map, client.me?.team ?? 0);
      const inNow = performance.now(), sent = kYaw !== null ? camRel.map(raw, kYaw) : raw;
      noteMoveKeys(sent, inNow);
      client.frame(inNow, sent);
    };
    /* nothing held (the window's blur, the page hidden, the browser's own menu): the release goes out at once */
    const letGo = () => {
      letGoAll(down);
      emoteRel.cancel();
      inputNow();
    };
    const onBlur = letGo;
    /* a text field takes the focus (a click into a chat box with a key held): the held keys go, no ball rolling on */
    const onFocusIn = (e: FocusEvent) => {
      if (editable(e.target)) letGo();
    };
    /* (a key let go while Cmd is held, or pressed with it, sends no keyup on a Mac: those keys go now, game/heldKeys.ts) */
    const metaKeys = (e: KeyboardEvent) => {
      if (!metaLetGo(down, e, Object.values(getSettings().keys).some((l) => l?.some(isMeta)))) return;
      emoteRel.cancel();
      inputNow();
    };
    /* (the browser's own menu, where the game didn't stop it: the keys let go under it never come up here) */
    const onMenu = (e: MouseEvent) => {
      if (!e.defaultPrevented) letGo();
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keydown', onKonami, true);
    /* Pick on respawn: number keys pick a checkpoint while you're popped (before anything else takes them) */
    const onCpKey = (e: KeyboardEvent) => {
      if ((!cpPickNow && !spawnPickNow) || e.repeat || chatOpenRef.current || typing(e) || gameAway()) return;
      const n = /^(?:Digit|Numpad)([1-9])$/.exec(e.code)?.[1];
      if (!n) return;
      for (const [fi, k] of cpPickNow ?? []) if (k === Number(n)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        client.send({ t: 'cpPick', i: fi });
        return;
      }
      /* Choose your spawn, the same way */
      for (const [fi, k] of spawnPickNow ?? []) if (k === Number(n)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        pickSpawnAt(fi);
        return;
      }
    };
    window.addEventListener('keydown', onCpKey, true);
    /* (keyup while capturing: a sheet that stops its keys, the player menu or Switch game, never keeps a key held) */
    window.addEventListener('keyup', onKeyUp, true);
    window.addEventListener('blur', onBlur);
    window.addEventListener('focusin', onFocusIn);
    window.addEventListener('contextmenu', onMenu);
    /* (a key cap starting to listen for a new key, lib/keyBindCapture.ts: nothing stays held under the menu) */
    const unLetGo = onCaptureStart(() => { onMouseBlur(); letGo(); });

    /* kind: its Notifications switch (lib/visualToggles.ts noteOn); none for what always shows. event: a game event
       message (what someone else did), shown only with Game event messages on (toastShown): a hidden one is never
       made, so nothing renders for it. tag: a new toast with the same tag replaces the one on screen (never two) */
    const toast = (text: string | ToastPart[], team: Team = 0, icon?: ToastIcon, kind?: NoteKind, event = false, tag?: string) => {
      if (!toastShown(getSettings(), kind, event, ruleOn(client.room?.settings.rules, 'eventMsgs'))) return;
      const t = { key: ++toastKey, text: typeof text === 'string' ? [text] : text, team, at: performance.now(), icon, tag };
      const add = (list: Toast[]) => [...(tag ? list.filter((x) => x.tag !== tag) : list).slice(-3), t];
      if (HUD_SPLIT) {
        toastsS.update(add);
        setTimeout(() => toastsS.update((list) => list.filter((x) => x.key !== t.key)), 3200);
        return;
      }
      /* (REACT_TRANSITIONS: a toast's render is sliced over frames rather than one long task on a slow computer) */
      const go = (f: () => void) => (REACT_TRANSITIONS ? startTransition(f) : f());
      go(() => setToasts(add));
      setTimeout(() => go(() => setToasts((list) => list.filter((x) => x.key !== t.key))), 3200);
    };
    /* adaptive transport (shared/adaptiveLive.ts): the move's notices, one at a time, each up at least NOTE_MIN_MS
       before the next replaces it (the session opens in about a quarter second: "Switching" would flash) */
    let pathAt = -1e9, pathTimer: ReturnType<typeof setTimeout> | undefined, pathKey = 0;
    client.onPathNote = (n) => {
      clearTimeout(pathTimer);
      /* (a move by hand that happened is the Connection setting from here on: later games start there too) */
      /* (with the automatic rule on, WebTransport as the saved choice is Plus only, lib/netPath.ts forcedFor: without
         Plus the move holds for this game and the setting stays as it was) */
      if (CONN_CHOICE && client.pathWhy === 'hand' && (n === 'moved' || n === 'movedWs') && (!ADAPTIVE || n === 'movedWs' || plusRef.current)) setSettings({ transport: client.transportName });
      /* (with the lag warnings, LagToasts: the connection's own notice, at full while the HUD is faded, off the
         countdown, the score and the field's middle; a top-middle toast sat in the faded strip and under the count) */
      const show = () => {
        pathAt = performance.now();
        /* (after an automatic move: the one-tap way back, a move by hand that pins this game to the WebSocket) */
        pathNoteS.set({ key: ++pathKey, text: PATH_NOTE[n], ...(CONN_CHOICE && n === 'moved' && client.pathWhy === 'loss' && client.connCan().ws ? { act: PATH_BACK_ACT, onAct: () => void client.moveTo('ws') } : null) });
      };
      const wait = pathAt + PATH_NOTE_MIN_MS - performance.now();
      if (wait > 0) pathTimer = setTimeout(show, wait);
      else show();
    };
    /* moving between watching and playing: say so (the feed line is easy to miss); red/blue switches have their own */
    let lastTeam: number | null = null;
    /* joining mid-game also comes as a 'switch' event: one note, not two (see case 'switch') */
    let joinedAt = -1e9, selfSwitchAt = -1e9;
    const unTeam = client.subscribe(() => {
      /* watchers aren't in the player list: connected but not listed is watching */
      const t = client.me?.team ?? (client.you ? TEAM_SPEC : undefined);
      if (t === undefined || t === lastTeam) return;
      const was = lastTeam;
      lastTeam = t;
      if (was === null || client.end) return;
      if (was === TEAM_SPEC && t !== TEAM_SPEC) {
        joinedAt = performance.now();
        setTimeout(() => performance.now() - selfSwitchAt > 1500 && toast(['You’re playing for ', { text: teamName(t as Team), team: t as Team }, '.'], t as Team), 250);
      } else if (t === TEAM_SPEC && was !== TEAM_SPEC) toast('You’re watching now.');
    });
    /* pops and returns in a row, and the one callout on screen (game/callouts.ts) */
    const streaks = new Streaks();
    const callouts = new Callouts();
    /* the showboat lines (shared/showboatLines.ts), never the same twice in a row; seeded by the score so everyone watching mostly sees the same */
    const sbLines = new LinePicker();
    const scoreSeed = () => client.state.score.join('-');
    if (import.meta.env.DEV) (window as unknown as { __callouts?: Callouts }).__callouts = callouts;
    let shownCallout: CalloutShown | null = null;
    /* the showboat on the callout and when it started, so its callout keeps one id while the clock runs */
    let boatRun = { id: 0, since: 0 };
    /* caps per player this game, for the cap name callouts; a new game (countdown) starts over */
    const capsThisGame = new Map<number, number>();
    let seenPhase = '';
    let kiss: { at: number; ids: Set<number>; sounded?: boolean } | null = null;
    /* a bot's name has a robot first, so "scored for blue" says whether it was a bot */
    const nameOf = (id: number | undefined) => {
      const p = id ? client.players.get(id) : undefined;
      return p ? `${p.bot ? '🤖 ' : ''}${p.name}` : 'Someone';
    };
    /* a player's name in their team color */
    const who = (id: number | undefined): ToastPart => ({ text: nameOf(id), team: id ? client.teamOf(id) : 0 });
    /* a cloaked enemy hidden from you is named "Hidden" */
    const whoSeen = (id: number): ToastPart => (hiddenFromMe(client, id, lastBalls) ? { text: 'Hidden', team: client.teamOf(id) } : who(id));
    const flagPart = (team: number): ToastPart => ({ text: `${team === TEAM_RED ? 'red' : team === TEAM_BLUE ? 'blue' : 'neutral'} flag`, team: team || 3 });
    const near = (x: number, y: number) => Math.max(0.15, Math.min(1, 1 - Math.hypot(x - cam.x, y - cam.y) / 22));
    /* a Dash's whoosh where it starts (dashFx.ts), yours at full */
    renderer.dash.onStart = (id, x, y) => sfx.dash(id === client.you ? 1 : near(x, y));
    renderer.eggs.onLand = (x, y) => void undefined;
    const trapSounds = new TrapSounds();
    const flagTeam = (i: number) => client.map?.features[i]?.team ?? 0;
    /* `look(id)` is the player as you see them: Plain other players, others' skins, trails and name colors, and
       your own trail and effects (lib/visualToggles.ts) */
    const look = (id: number) => {
      const p = client.players.get(id);
      return p && seenLook(p, id === client.you, getSettings());
    };
    let seenFrom: Map<number, PlayerInfo> | null = null, seenYou = -1, seenKey = '', seenMap = new Map<number, PlayerInfo>();
    const playersSeen = (s: Settings) => {
      const key = lookKey(s);
      if (key === '000000') return client.players;
      if (seenFrom !== client.players || seenYou !== client.you || seenKey !== key) {
        seenFrom = client.players;
        seenYou = client.you;
        seenKey = key;
        seenMap = new Map([...client.players].map(([id, p]) => [id, seenLook(p, id === client.you, s)]));
      }
      return seenMap;
    };
    /* a game without teams (shared/ffaColors.ts noTeamGame: the one rule, the room uses it too) */
    const noTeamHere = () => noTeamGame({ mode: client.state.mode, def: client.mapDef, rules: client.room?.settings.rules, isPrivate: !!client.room?.private, sandbox: !!client.room?.sandbox || !!localRef.current?.sandbox, miniTeams: miniOf(client.mapDef)?.teams });
    /* in a game played everyone for themselves, each ball its own color or all one (Settings ffaColors, shared/ffaColors.ts) */
    let lookFrom: Map<number, PlayerInfo> | null = null, lookMap = new Map<number, PlayerInfo>();
    const ffaSeen = (s: Settings) => {
      const seen = playersSeen(s);
      const on = noTeamHere();
      if (on) return ffaPlayers(seen, ffaColorsMode(s) === 'same');
      if (s.skinLook !== 'designed') return seen;
      if (lookFrom !== seen) {
        lookFrom = seen;
        lookMap = new Map([...seen].map(([id, p]) => {
          const look = p.team;
          return [id, look === p.team ? p : { ...p, look }];
        }));
      }
      return lookMap;
    };
    /* effects off for everyone (Celebrations, Pops, Spawns, Splats), passed on when the settings change */
    let fxFrom: Settings | null = null;
    const flagWord = (team: number) => (team === TEAM_RED ? 'red' : team === TEAM_BLUE ? 'blue' : 'neutral');
    /* a one-off callout, unless the game is over */
    const pushCallout = (item: CalloutItem) => {
      if (!client.end) callouts.push(item, performance.now());
    };
    /* yours, your team's (or anyone's when you watch) */
    const ours = (id: number) => id === client.you || (client.me?.team ?? TEAM_SPEC) === TEAM_SPEC || client.teamOf(id) === client.me?.team;
    const bonus = (id: number) => (id === client.you ? CALLOUT.mine : 0);
    /* TRIPLE POP and up: big when it's yours, smaller for the rest, the other team's from CALLOUT.enemyMin up */
    const streakCallout = (kind: 'pop' | 'ret', by: number) => {
      const n = streaks.hit(kind, by, performance.now());
      const text = streakText(kind, n);
      const s = getSettings();
      if (!text || s.competitive || s.showCallouts === false || (!ours(by) && n < CALLOUT.enemyMin)) return;
      const good = ours(by);
      pushCallout({ id: `${kind}:${by}:${n}:${Math.round(performance.now())}`, text, name: nameOf(by), team: client.teamOf(by), size: by === client.you ? 'big' : 'small', who: by, pri: pri.streak(kind, n) + bonus(by), sting: () => sfx.multiKill(Math.min(5, n), good) });
    };
    /* showboat clocks (game/showboat.ts): the toasts and callouts when one ends in a cap, or with the flag going back */
    const showboats = new Showboats();
    /* SPLIT: a flag carrier getting past enemies, DOUBLE and TRIPLE for two and three (game/splitMove.ts) */
    const splitMoves = new SplitMoves();
    if (import.meta.env.DEV) (window as unknown as { __showboats?: Showboats }).__showboats = showboats;
    const showboatLost = (flag: number, by: number) => {
      const sb = showboats.lost(flag, performance.now());
      if (sb && getSettings().showShowboat !== false && client.teamOf(by) !== client.teamOf(sb.id)) {
        const seed = `${sb.id}:${by}:${scoreSeed()}`;
        toast(`Showboat over: ${fmtShowboat(sb.ms)}`, client.teamOf(by), 'return', undefined, true);
        pushCallout({ id: `sbden:${sb.id}:${Math.round(performance.now())}`, text: 'SHOWBOAT DENIED', name: nameOf(by), sub: fmtShowboat(sb.ms), team: client.teamOf(by), size: 'big', pri: pri.showboatDenied(sb.ms) + bonus(by), sting: () => sfx.showboatDenied() });
      }
    };

    /* the announcer reading the score (game/announcer.ts): two-team capture games, not on pages that show their own
       ending (the editor's Play here, the tutorial, the Sandbox, the Fitting room) or the editor's group test. With it
       on, its "One minute left." and "Red wins." stand in for the Voice's minute and result lines. */
    const annCalls = new AnnouncerCalls();
    const annQ = new AnnouncerQueue({
      now: () => performance.now() / 1000,
      later: (fn, ms) => void setTimeout(fn, ms),
      busy: voiceBusy,
      play: (l) => playAnnouncer(l.parts, getSettings().scoreVoiceVolume ?? 0.6),
    });
    const announcerHere = () => getSettings().scoreVoiceOn !== false && !!client.room && !client.state.mode && !noTeamHere() && localRef.current?.endScreen !== false && !playExit && !(client.room.private && collabBack());
    /* (the result line's slot: the Voice's, or the announcer's in its place) */
    const resultVoice = () => !soundOff.announcer || announcerHere();
    const capMoment = new CapMoment({ now: () => performance.now(), later: (fn, ms) => void setTimeout(fn, ms), afterEndHit: (fn, ms) => whenEndHit(fn, endAfter(resultVoice()), ms) });
    /* (two teams: the cap limit, the mercy lead, overtime; game/capMoment.ts capMayEnd) */
    /* (Eggball overtime's answer: a score before the last tie never ends it, game/eggAnswer.tsx) */
    const otGoesOn = () => { const ot = eggOt(client); return !!ot && ot.ties < ot.cap; };
    const capMayEndHere = (team: number, counted: boolean) => !!client.room && !client.state.mode && !otGoesOn() && capMayEnd({ phase: client.state.phase, score: client.state.score, team, capLimit: client.room.settings.capLimit ?? 0, mercy: client.room.settings.mercy ?? 0, counted });
    client.onCapSure = (id) => capMoment.sure(id, capMayEndHere(client.teamOf(id), true));
    /* which pops sound, a tick's together, yours over the clank of the touch (game/popSounds.ts) */
    const popSounds = new PopSounds(sfx);
    /* the game is over: its result is in, until the next one starts (game/endQuiet.ts) */
    const gameOver = () => !!client.end || client.state.phase === 'ended';
    client.onEvent = (ev: GameEvent, shown?: boolean, heard?: boolean) => {
      /* (Auto quality leaves one-off moments out and waits for a calm one: game/autoNotch.ts autoEvent) */
      if (AUTO_CALM) autoEvent(ev.k, (ev as { id?: number }).id === client.you);
      /* (the second wave's sounds for events nothing below sounds: oil, tethers, misses, falls, checkpoints, the modes) */
      mapSounds.event(ev, { you: client.you, pos: (id) => lastBalls.get(id) ?? lastSeen.get(id), drawn: (id) => lastBalls.has(id) });
      const myTeam = client.me?.team ?? 0;
      const reduce = viewSettings(getSettings()).reduceEffects;
      switch (ev.k) {
        case 'cp':
          if (ev.id === client.you) {
            renderer.checkpoints = new Set(ev.list);
            myCps = [...ev.list];
          }
          break;
        case 'spawnAt':
          if (ev.id === client.you) {
            /* a longer wait than a pop: show a countdown and why */
            if (ev.at && ev.at - client.serverTickNow(performance.now()) > 1.5 * TICK_RATE) setBackAt({ at: ev.at, why: ev.why });
            mySpawn = { x: ev.x, y: ev.y };
            /* (the ball shows when your drawn tick reaches its return: the event's own time, here the others' drawn tick,
               plus the outline's warning, unless the room gave the tick; the glide starts at the drawn pop, below, or
               again from where the camera is for a new spot) */
            const back = ev.at ?? client.viewTicks.others + TIMING.spawnWarn;
            /* (no tick given: told from the pop's time whether the room sent it at the pop or just before the return) */
            const waitMs = ev.at ? ((back - client.viewTicks.self) / TICK_RATE) * 1000
              : spawnWaitMs(performance.now(), myPopMs, (timingFor(client.room?.settings.rules).respawnTicks / TICK_RATE) * 1000, (TIMING.spawnWarn / TICK_RATE) * 1000);
            spawnPanDur = spawnPanMs(waitMs, false);
            mySpawnSince = performance.now();
            /* the camera holds where the ball went out until the pan must start to land as the ball shows */
            spawnHoldUntil = mySpawnSince + spawnHoldMs(waitMs, spawnPanDur);
            spawnPan = null;
          }
          /* (with the wait when the server gave one, so a long overtime respawn keeps its outline the whole time; none for
             a ball whose player has already left) */
          if (client.players.has(ev.id)) renderer.ghost(ev.id, ev.x, ev.y, client.teamOf(ev.id), ev.l, ev.at ? ((ev.at - client.serverTickNow(performance.now())) / TICK_RATE) * 1000 : undefined);
          break;
        case 'switch': {
          const to: ToastPart = { text: teamName(ev.team), team: ev.team };
          if (ev.id === client.you) noteSwitched(ev.help, client.state.phaseEnds);
          if (ev.id === client.you) {
            /* from watching: you're joining, not switching */
            const joining = lastTeam === TEAM_SPEC || performance.now() - joinedAt < 1500;
            selfSwitchAt = performance.now();
            toast(ev.help ? [joining ? 'You’re playing for ' : 'Switched to help ', to, '. +XP bonus, no loss.'] : [joining ? 'You’re playing for ' : 'Switched to ', to, '.'], ev.team);
          }
          else toast([who(ev.id), ' switched to ', { text: teamName(ev.team).toLowerCase(), team: ev.team }], ev.team, undefined, 'joins');
          break;
        }
        case 'spawn':
          if (ev.id === client.you) setBackAt(null);
          renderer.clearGhost(ev.id);
          if (!ev.q) renderer.spawned(ev.id, look(ev.id)?.spawn, reduce);
          break;
        case 'pop': {
          if (ev.id === client.you) myPopMs = performance.now();
          const b = lastBalls.get(ev.id) ?? lastSeen.get(ev.id);
          const team = client.teamOf(ev.id);
          /* pop streaks: tags by the same player, each within CALLOUT.streakGap of the last; being popped ends yours */
          streaks.end(ev.id);
          if (ev.by && (ev.cause === 'tag' || ev.cause === 'hunter' || ev.cause === 'gate' || ev.cause === 'stomp') && client.teamOf(ev.by) !== team) streakCallout('pop', ev.by);
          /* Boostball's ram pop (rules.ts bbDemo): a burst in the hitter's colour and a line naming them */
          if (ev.by && ev.cause === 'tag' && isBoostball(client)) {
            if (b && !reduce) ramBurst(renderer, b.x, b.y, client.teamOf(ev.by));
            toast([who(ev.by), ' rammed ', who(ev.id)], client.teamOf(ev.by), undefined, 'pops', true);
          }
          if (b && !shown) renderer.splat(b.x, b.y, teamColor(team), reduce, look(ev.id)?.pop, look(ev.id)?.splat, b.vx, b.vy, b.fl);
          popSounds.event(ev, shown, client.you, b ? near(b.x, b.y) : null, look(ev.id)?.pop);
          /* powerups last through a pop (constants.ts POWER_GROUPS); only leaving or switching teams ends them, and
             their puEnd events come too */
          if (ev.id === client.you && ev.cause === 'leave') setPu({});
          break;
        }
        case 'grab': {
          const ft = flagTeam(ev.flag);
          const grabberTeam = client.teamOf(ev.id);
          const seen = !!heard || (ev.id === client.you && performance.now() - client.lastPredictedGrabFx < 1500);
          /* (a neutral flag handed on by a pop: the spot was empty already, so it doesn't pulse: client.ts spotPulse) */
          const fromSpot = client.spotPulse(ev);
          const cue = grabCue(ev.flag, ev.id, { ours: grabberTeam === myTeam, shown: seen, ourFlagLeft: ft === myTeam && myTeam !== TEAM_SPEC && fromSpot });
          if (cue === 'grab') sfx.grab();
          else if (cue === 'ourFlag') ourFlagTaken();
          else if (cue === 'enemyGrab') sfx.enemyGrab();
          toast([whoSeen(ev.id), ' took the ', flagPart(ft)], grabberTeam, 'grab', 'flags', true);
          showboatLost(ev.flag, ev.id);
          const f = client.map?.features[ev.flag];
          if (f && !reduce && !seen && fromSpot) renderer.ring(f.cx, f.cy, 1.6, ft ? (ft === TEAM_RED ? COLORS.red : COLORS.blue) : COLORS.yellow, 0.5, 0.1);
          break;
        }
        case 'cap': {
          lastCap = { at: performance.now(), id: ev.id, team: ev.team };
          /* Boostball: the goal explodes, the screen shakes, a banner names the scorer (game/minis/bbGoalFx.ts) */
          if (isBoostball(client)) boostballGoal({ client, renderer, host: canvas.parentElement, id: ev.id, team: ev.team, at: lastBalls.get(PUCK_ID), nameOf, reduce, boom: () => sfx.bomb(1) });
          const b = lastBalls.get(ev.id);
          /* (whose cap it is on this screen: ours cheers and celebrates, theirs groans and doesn't; game/capCheer.ts) */
          const feel = capFeel({ id: ev.id, team: ev.team, you: client.you, myTeam, noTeams: noTeamHere() });
          /* (once per cap, a guess's crowd on the server's word, and a winning cap after the end hit: game/capMoment.ts) */
          capMoment.cap({
            id: ev.id,
            guess: !!ev.guess,
            celebrate: b && !reduce && feel.celebrate ? () => renderer.celebrate(b.x, b.y, ev.team, look(ev.id)?.celeb ?? 'confetti', ev.id) : null,
            jingle: () => sfx.capture(feel.good, feel.celebrate ? look(ev.id)?.celeb : undefined),
            crowd: () => crowdSfx[feel.crowd === 'groan' ? 'aww' : feel.crowd](),
            /* (a guess: ahead of the score; the server's cap: its score may be a frame behind it, CAP_MOMENT.MAYBE_MS) */
            mayEnd: ev.guess ? capMayEndHere(ev.team, false) : capMayEndHere(ev.team, true) || (capMayEndHere(ev.team, false) && CAP_MOMENT.MAYBE_MS),
          });
          toast([who(ev.id), ' scored for ', { text: teamName(ev.team).toLowerCase(), team: ev.team }], ev.team, 'cap', 'flags', true);
          {
            const sb = showboats.capped(ev.id, performance.now());
            if (sb !== null && getSettings().showShowboat !== false) {
              const seed = `${ev.id}:${scoreSeed()}`;
              toast([who(ev.id), ` showboated ${fmtShowboat(sb)}, then capped`], ev.team, 'cap', undefined, true);
              const good = ours(ev.id);
              /* (varied lines: the clock rides by the name instead) */
              pushCallout({ id: `sbcap:${ev.id}:${Math.round(performance.now())}`, text: `SHOWBOAT CAP ${fmtShowboat(sb)}`, ...(({})), name: nameOf(ev.id), team: ev.team, size: 'big', pri: pri.showboatCap(sb) + bonus(ev.id), sting: () => sfx.showboatCap(good) });
            }
          }
          /* a player's 2nd to 6th cap in a game has a name (game/capNames.ts: BRACE, HATTY, HAUL, GLUT, DOUBLE HAT TRICK);
             each replaces that player's last one, and 7 and up have none */
          {
            const caps = (capsThisGame.get(ev.id) ?? 0) + 1;
            capsThisGame.set(ev.id, caps);
            const text = capCallout(caps);
            if (text && capsAreCaps(client.room?.mode) && getSettings().showCallouts !== false) {
              const good = ours(ev.id);
              pushCallout({ id: `caps:${ev.id}:${caps}:${Math.round(performance.now())}`, text, name: nameOf(ev.id), team: ev.team, size: 'big', pri: pri.caps(caps) + bonus(ev.id), group: `caps:${ev.id}`, sting: () => sfx.multiKill(caps + 1, good) });
            }
          }
          break;
        }
        case 'mode':
          /* Reach the goal (shared/goal.ts): a finish plays the finisher's celebration, and everyone sees the time */
          if (ev.what === 'finish' && client.state.mode?.k === 'goal' && ev.n !== undefined) {
            const b = lastBalls.get(ev.id);
            if (b && !reduce && capFeel({ id: ev.id, team: client.teamOf(ev.id), you: client.you, myTeam, noTeams: noTeamHere() }).celebrate) renderer.celebrate(b.x, b.y, client.teamOf(ev.id), look(ev.id)?.celeb ?? 'confetti', ev.id);
            toast([who(ev.id), ` finished in ${goalClock(ev.n)}`], client.teamOf(ev.id), 'cap', undefined, ev.id !== client.you);
          }
          break;
        case 'egg':
          eggEvent(client, ev, {
            toast: (parts, team, kind, event) => toast(parts.map((x) => (typeof x === 'string' ? x : who(x.id))), team as Team, undefined, kind, event),
            /* (a Raptor Boat's look by quality: Low or Fewer effects keep it simple, game/eggAnswer.tsx) */
            quality: renderer.low ? 'low' : viewSettings(getSettings()).reduceEffects && renderer.quality === 'high' ? 'medium' : renderer.quality,
            at: (id) => lastBalls.get(id),
            took: (id) => renderer.eggHand.took(id, performance.now()),
            callout: (text, id, by) => getSettings().showCallouts !== false && pushCallout({ id: `egg:${text}:${id}:${Math.round(performance.now())}`, text, name: by !== undefined && by !== id ? `${nameOf(by)} to ${nameOf(id)}` : nameOf(id), team: client.teamOf(id), size: 'big', pri: pri.egg + bonus(id) }),
          });
          break;
        case 'kiss':
          /* two carriers touched: say so once, instead of two "returned the flag" lines */
          kiss = { at: performance.now(), ids: new Set([ev.a, ev.b]) };
          toast([who(ev.a), ' and ', who(ev.b), ' kissed'], 0, 'kiss', 'flags', true);
          break;
        /* the bots were eased for the rest of this game (server/roomHeal.ts) */
        case 'eased':
          toast('Bots eased to keep the game smooth');
          break;
        case 'ret':
          if (ev.by && kiss && performance.now() - kiss.at < 500 && kiss.ids.has(ev.by)) {
            if (!kiss.sounded) sfx.ret(true);
            kiss.sounded = true;
          } else if (ev.by) {
            /* good for us when one of ours sent it home (we saved our flag), bad when they did (our carrier is down) */
            sfx.ret(myTeam === TEAM_SPEC || client.teamOf(ev.by) === myTeam);
            toast([who(ev.by), ' returned the ', flagPart(flagTeam(ev.flag))], client.teamOf(ev.by), 'return', 'flags', true);
            streakCallout('ret', ev.by);
          }
          if (ev.by) showboatLost(ev.flag, ev.by);
          break;
        case 'boost': {
          const b = lastBalls.get(ev.id);
          renderer.trail(ev.id, 500, performance.now());
          if (b) sfx.boost(near(b.x, b.y));
          break;
        }
        case 'kick':
          /* a kick of the big ball (shared/kick.ts): a thump, and a puff and a small ring where it was struck */
          /* (round the ball's own size: Rally (small ball)'s is smaller) */
          renderer.ring(ev.bx, ev.by, (lastBalls.get(PUCK_ID)?.r ?? PHYS.puckRadius) + 0.45 + 0.4 * ev.s, '#ffffff', 0.3, 0.09);
          if (!reduce) renderer.burst(ev.x, ev.y, '#f2efe6', 10 + Math.round(10 * ev.s), 3 + 4 * ev.s);
          sfx.kick(ev.id === client.you ? 1 : near(ev.x, ev.y), ev.s);
          break;
        case 'bomb':
          /* (a Mine going off, f -1: its reach, game/rangeRings.ts) */
          if (ev.f < 0) rangeFlash('mine', ev.x, ev.y);
          if (!reduce) {
            renderer.ring(ev.x, ev.y, PHYS.bombRadius, '#ff7a59', 0.5, 0.25);
            renderer.burst(ev.x, ev.y, '#ffb347', 40, 10);
          }
          /* in sand: a crater (sandArt.ts) */
          if (client.map) renderer.sandBlast(client.map, ev.x, ev.y, reduce);
          sfx.bomb(near(ev.x, ev.y));
          break;
        case 'bbBlast':
          /* Boostball: the goal's shockwave out to its real reach (server-rs boostball.rs BLAST_REACH, 30 tiles since
             score-blast), in the scoring team's colour, with a rush of air; the goal's boom and burst come with its cap
             (game/minis/bbGoalFx.ts) */
          if (!reduce) {
            /* (a shockwave, no explosion: the 3D views stand up the ring only, as here) */
            renderer.ring(ev.x, ev.y, ev.r, teamColor(ev.team as Team), 0.8, 0.4, false);
            renderer.burst(ev.x, ev.y, teamColor(ev.team as Team), 36, Math.min(ev.r, 6) * 1.6);
          }
          sfx.boost(near(ev.x, ev.y));
          break;
        case 'blast':
          /* (the shockwave grows to the real reach, and the range flash marks it: the Rolling Bomb's the room plays, or the
             Bomb item's, ITEM_BOMB_RADIUS, when the ball held no Rolling Bomb at its last snapshot: both send blast) */
          const bk = (lastBalls.get(ev.id)?.flags ?? BF_BLAST) & BF_BLAST ? 'blast' : 'bomb';
          rangeFlash(bk, ev.x, ev.y, lastBalls.get(ev.id)?.fl ?? 0);
          if (!reduce) {
            renderer.ring(ev.x, ev.y, rangeOf(bk), COLORS.blast, 0.5, 0.25);
            renderer.burst(ev.x, ev.y, COLORS.blast, 30, 8);
          }
          sfx.bomb(near(ev.x, ev.y));
          break;
        case 'freeze': {
          /* shown once per bomb: prediction may show it before the server's word comes */
          const last = freezeShown.get(ev.id) ?? -1e9;
          if (performance.now() - last < 1500) break;
          freezeShown.set(ev.id, performance.now());
          rangeFlash('freeze', ev.x, ev.y, lastBalls.get(ev.id)?.fl ?? 0);
          if (!reduce) {
            renderer.ring(ev.x, ev.y, POWER.freezeRadius, '#8fe3ff', 0.6, 0.3);
            renderer.burst(ev.x, ev.y, '#dff7ff', 34, 7);
          }
          sfx.freeze(near(ev.x, ev.y));
          break;
        }
        case 'shock':
          /* Shock: a yellow-white ring out to its reach and an arc to each ball it caught (once: the client's
             prediction and the server's word share a key there) */
          addZap(ev.id, ev.x, ev.y, ev.hit);
          rangeFlash('shock', ev.x, ev.y, lastBalls.get(ev.id)?.fl ?? 0);
          renderer.ring(ev.x, ev.y, POWER.shockRadius, '#fff35c', 0.45, 0.16);
          if (!reduce) {
            renderer.ring(ev.x, ev.y, POWER.shockRadius * 0.8, '#ffffff', 0.32, 0.06);
            renderer.burst(ev.x, ev.y, '#fff6a8', 28, 9);
          }
          sfx.shock(near(ev.x, ev.y));
          break;
        case 'slowmo':
          /* Slow-mo: a time bubble out to its reach (slowArt.ts; once: prediction and the server's word share a key), and
             a ring for the 3D views */
          addSlowWave(ev.x, ev.y);
          rangeFlash('slowmo', ev.x, ev.y, lastBalls.get(ev.id)?.fl ?? 0);
          renderer.ring(ev.x, ev.y, POWER.slowRadius, SLOW_COLOR, 0.3, 0.1);
          sfx.slowmo(ev.id === client.you ? 1 : near(ev.x, ev.y));
          break;
        case 'blink':
          /* Blink: implode, a warp streak and an arrival ring, in the ball's team color (zapArt.ts) */
          addBlink(ev.id, ev.x0, ev.y0, ev.x1, ev.y1, teamColor(client.teamOf(ev.id)));
          /* and a pop of particles where it left and where it lands (none with fewer effects) */
          if (!reduce) {
            renderer.burst(ev.x0, ev.y0, '#e2b8ff', 12, 3);
            renderer.burst(ev.x1, ev.y1, teamColor(client.teamOf(ev.id)), 16, 4.5);
          }
          sfx.blink(ev.id === client.you ? 1 : near(ev.x1, ev.y1));
          break;
        case 'gpu': {
          /* the gravity powerups' moments: the effect on the ball (render.ts gpFx) and its sound; a pound also kicks up
             dust where it lands */
          renderer.gpFx.set(ev.id, { k: ev.what, at: performance.now() });
          const nr = ev.id === client.you ? 1 : near(ev.x, ev.y);
          gravPuSfx[ev.what](nr);
          if (ev.what === 'pound' && !reduce) renderer.burst(ev.x, ev.y + 0.45, '#d9c7a8', 22, 7);
          if (ev.what === 'pound') rangeFlash('pound', ev.x, ev.y, lastBalls.get(ev.id)?.fl ?? 0);
          break;
        }
        case 'sitter':
          /* Sitter: a block thuds down */
          hazardSfx.slam(ev.id === client.you ? 0.7 : near(ev.x, ev.y) * 0.7);
          break;
        case 'oil':
          oilSlicks.set(ev.y * 10000 + ev.x, { x: ev.x, y: ev.y, until: ev.until, ...(ev.tr ? { tr: 1 as const } : {}), ...(ev.t ? { t: ev.t } : {}) });
          break;
        case 'pu':
          /* Mystery powerups (shared/puMystery.ts): the orb just taken shows what it gave, for everyone */
          {
            const fi = client.orbOf.get(ev), orb = fi !== undefined ? client.map?.features[fi] : undefined;
            if (orb) renderer.puReveal(orb.cx, orb.cy, puCode(ev.kind));
          }
          /* the powerup's name over whoever took it (Settings: Powerup names) */
          if (getSettings().puWords !== false) renderer.puWord(ev.id, puInfoNow(client, ev.kind).name, puColor(puCode(ev.kind)));
          if (ev.id === client.you) {
            /* (Dungeon's Space strike rides on Dash: no pickup sound or tip, and its own chip below) */
            const quiet = ev.kind === 'dash' && !!dungeonData(client);
            if (!quiet) sfx.powerup();
            setPu((p) => ({ ...p, [ev.kind]: client.serverTickNow(performance.now()) + powerupTicks(ev.kind, client.timing) }));
            /* a powerup of the same group replaced (constants.ts POWER_GROUPS) */
            if (ev.rep?.length) toast(`${puInfoNow(client, ev.kind).name} replaced ${ev.rep.map(puName).join(' and ')}`, myTeam, 'pu', 'pu');
            if (!quiet) toast(`${puInfoNow(client, ev.kind).name}: ${puInfoNow(client, ev.kind).desc}`, myTeam, 'pu', 'pu');
          }
          break;
        case 'puEnd':
          if (ev.id === client.you) {
            sfx.powerDown();
            setPu((p) => { const n = { ...p }; delete n[ev.kind]; return n; });
          }
          break;
        case 'horn': {
          /* ignored: no horn sound or icon (competitive: only yours); their horn muted (lib/hornMute.ts): the icon only;
             once the game is over: no horn heard from anyone, the icon only, and a bot's not even that (game/endQuiet.ts) */
          if (isHiddenPlayer(client.players.get(ev.id)) || (getSettings().competitive && ev.id !== client.you) || botQuietNow(gameOver(), client.players.get(ev.id))) break;
          const b = lastBalls.get(ev.id);
          if (!gameOver() && hornHeard(ev.id, client.you, client.players.get(ev.id))) playHorn(ev.id === client.you ? (ev.horn) : ev.horn, b ? near(b.x, b.y) : 0.5);
          renderer.honk(ev.id);
          break;
        }
        case 'golden':
          
          break;
        case 'fetched': {
          const pl = client.mapDef?.place;
          
          break;
        }
        case 'petted': {
          renderer.petted(ev.id);
          if (ev.id === client.you && ev.by !== client.you) renderer.puWord(ev.id, `♥ ${nameOf(ev.by)}`, '#ff8ab8');
          const pb = lastBalls.get(ev.id);
          sfx.emote(ev.id === client.you || ev.by === client.you ? 0.6 : pb ? near(pb.x, pb.y) * 0.5 : 0.2);
          break;
        }
        case 'eggToss': {
          /* the egg toss (shared/eggToss.ts): yours was drawn when you threw it; anyone else's by the emote rules, leaving
             when their ball is drawn at that tick */
          if (ev.id === client.you) {
            const now = performance.now();
            while (eggMine.length && now - eggMine[0] > 1500) eggMine.shift();
            if (eggMine.length) {
              eggMine.shift();
              break;
            }
          }
          if (!client.map || !emoteShown(getSettings(), ev.id === client.you, isHiddenPlayer(client.players.get(ev.id)))) break;
          const now = performance.now();
          const wait = Math.max(0, Math.min(300, ((ev.at - client.viewTicks.others) / TICK_RATE) * 1000));
          const eb = lastBalls.get(ev.id);
          const er = PHYS.ballRadius * (eb ? sizeOf(eb.flags) : 1);
          renderer.eggs.toss(layerView(client.map, eb?.fl ?? 0), ev.id, ev.x, ev.y, ev.a, now + wait, tossSeed(ev.id, ev.at), er);
          keepFx({ t: now + wait, id: ev.id, egg: { x: ev.x, y: ev.y, a: ev.a, seed: tossSeed(ev.id, ev.at), r: er, fl: eb?.fl ?? 0 } });
          break;
        }
        case 'emote':
          /* Show emotes off: hidden for you only; a bot's once the game is over: none (game/endQuiet.ts) */
          if (emoteShown(getSettings(), ev.id === client.you, isHiddenPlayer(client.players.get(ev.id))) && !botQuietNow(gameOver(), client.players.get(ev.id))) {
            renderer.emote(ev.id, ev.e);
            const eb = lastBalls.get(ev.id);
            sfx.emote(ev.id === client.you ? 1 : eb ? near(eb.x, eb.y) : 0.3);
          }
          break;
        case 'swapped': {
          /* Swap: a ring at both new spots and a line between, in each ball's color */
          const ca = teamColor(client.teamOf(ev.id)), cb = teamColor(client.teamOf(ev.to));
          addSwapLine(ev.ax, ev.ay, ev.bx, ev.by, ca, cb);
          if (!reduce) {
            renderer.ring(ev.ax, ev.ay, 1.1, ca, 0.35, 0.1);
            renderer.ring(ev.bx, ev.by, 1.1, cb, 0.35, 0.1);
            renderer.burst(ev.ax, ev.ay, ca, 12, 5);
            renderer.burst(ev.bx, ev.by, cb, 12, 5);
          }
          const v = ev.id === client.you || ev.to === client.you ? 1 : Math.max(near(ev.ax, ev.ay), near(ev.bx, ev.by));
          if (v > 0.2) sfx.portal(v);
          break;
        }
        case 'swapMiss':
          if (ev.id === client.you) toast('No one in range', myTeam);
          break;
        case 'tetherMiss':
          if (ev.id === client.you) toast('No teammate close enough', myTeam);
          break;
        /* team mechanics (shared/teamMech.ts) */
        case 'hook': {
          const v = ev.id === client.you ? 1 : near(ev.x, ev.y);
          if (v > 0.25) teamSfx.hook(v);
          if (!reduce) renderer.burst(ev.x, ev.y, '#e6c07b', 6, 3);
          break;
        }
        case 'sling': {
          const b = lastBalls.get(ev.to);
          const v = ev.id === client.you || ev.to === client.you ? 1 : b ? near(b.x, b.y) : 0;
          if (v > 0.2) teamSfx.sling(v);
          if (ev.to === client.you) toast(['Slung by ', who(ev.id)], myTeam);
          break;
        }
        case 'spare': {
          /* someone took over a spare ball: a ring where they are now (yours: your powerups are that ball's) */
          renderer.clearGhost(ev.id);
          renderer.clearGhost(ev.from);
          renderer.jumped(ev.id);
          renderer.jumped(ev.from);
          if (!reduce) renderer.ring(ev.x, ev.y, 1, teamColor(client.teamOf(ev.id)), 0.3, 0.1);
          if (ev.id === client.you) {
            setBackAt(null);
            const at = client.serverTickNow(performance.now());
            setPu(Object.fromEntries(Object.entries(ev.pu ?? {}).map(([k, t]) => [k, at + (t ?? 0)])));
            sfx.portal(0.5);
          }
          break;
        }
        case 'spareMiss':
          if (ev.id === client.you) toast('No spare ball free', myTeam);
          break;
        case 'takeCount':
          /* join-count (server-rs joincount.rs): the frame below shows 3, 2, 1 on the ball */
          takeCounts.on(ev);
          takeoverPan.heard(ev, performance.now(), ((ev.until - client.serverTickNow(performance.now())) * 1000) / TICK_RATE);
          break;
        case 'slingMiss':
          if (ev.id === client.you) toast('Touch a teammate to sling them', myTeam);
          break;
        case 'stomp':
          /* Stomp (server-rs stomp.rs): the ball landed on squashes (a pop shows as a pop) */
          if (!ev.pop) renderer.squash(ev.id);
          if (import.meta.env.DEV) ((window as unknown as { __stomps?: unknown[] }).__stomps ??= []).push(ev);
          break;
        case 'guard':
          if (ev.on && (ev.id === client.you || ev.by === client.you)) toast(ev.id === client.you ? [who(ev.by), ' is guarding you'] : ['Guarding ', who(ev.id)], myTeam);
          break;
        case 'guardSave': {
          const ca = teamColor(client.teamOf(ev.id));
          if (!reduce) {
            renderer.ring(ev.x, ev.y, 1.2, ca, 0.4, 0.12);
            renderer.burst(ev.x, ev.y, '#ffffff', 14, 6);
          }
          teamSfx.guard(ev.id === client.you || ev.by === client.you ? 1 : near(ev.x, ev.y));
          if (ev.id === client.you) toast([who(ev.by), ' took the tag for you'], myTeam, undefined, 'pops');
          break;
        }
        case 'shuffleWarn':
          teamSfx.shuffleWarn();
          toast('Shuffle storm', myTeam);
          break;
        case 'shuffle':
          teamSfx.shuffle();
          for (const [id, ax, ay, bx, by] of ev.moves) {
            const c = teamColor(client.teamOf(id));
            addSwapLine(ax, ay, bx, by, c, c);
            if (!reduce) renderer.ring(bx, by, 1, c, 0.3, 0.1);
          }
          break;
        case 'swapPad': {
          const ca = teamColor(client.teamOf(ev.a)), cb = teamColor(client.teamOf(ev.b));
          addSwapLine(ev.ax, ev.ay, ev.bx, ev.by, ca, cb);
          if (!reduce) {
            renderer.ring(ev.ax, ev.ay, 1.1, ca, 0.35, 0.1);
            renderer.ring(ev.bx, ev.by, 1.1, cb, 0.35, 0.1);
          }
          const v = ev.a === client.you || ev.b === client.you ? 1 : Math.max(near(ev.ax, ev.ay), near(ev.bx, ev.by));
          if (v > 0.2) sfx.portal(v);
          break;
        }
        case 'tether':
          if (ev.a === client.you || ev.b === client.you) {
            const mate = ev.a === client.you ? ev.b : ev.a;
            toast(ev.on ? ['Roped to ', who(mate)] : ['Let go of ', who(mate)], myTeam);
          }
          break;
        case 'portal': {
          /* the entrance shows the resting ring, not the exit (game/portalTimer.ts) */
          markPortalEntry(ev.from, ev.to);
          /* yours: always, full; anyone else's: in at the entrance and out at the exit, where each is (mapSounds.event
             above, game/portalTrip.ts) */
          if (ev.id === client.me?.id) sfx.portal(1);
          /* a puff of smoke out at the exit and a small one in at the entrance (game/portalPuff.ts), for a ball the last
             frame drew (a hidden ball's trip shows nothing), each end only where it is in the picture */
          if (!reduce && lastBalls.has(ev.id) && client.map) {
            const tr = portalTrip(ev, client.map.features, lastBalls.get(ev.id));
            const pf = client.map.features[ev.from];
            if (tr) {
              const ink = pf?.team ? teamColor(pf.team) : COLORS.portal, l = pf?.layer;
              renderer.portalPuff(tr.bx, tr.by, ink, true, client.map.features[ev.to]?.layer ?? l);
              renderer.portalPuff(tr.ax, tr.ay, ink, false, l);
            }
          }
          break;
        }
      }
    };
    /* (slow-pc) /perf-test's frame sees the players, to dress them */
    if (location.search.includes('perftest=1')) (window as unknown as { __tbPerf?: unknown }).__tbPerf = { players: () => client.players };
    /* dev only: lets scripts/emote-test.mjs see the game */
    if (import.meta.env.DEV) (window as unknown as { __game?: unknown }).__game = { client, renderer, mini: mini2d, cam: () => ({ ...cam }), balls: () => lastBalls, keys: () => keyMask() };
    /* (the live smoke after a deploy reads it: the game has its world, on Box2D v3; tools/chain/live-smoke.mjs) */
    (window as unknown as { __tbEngine?: () => string | null }).__tbEngine = () => (client.hasWorld ? client.engine : null);
    /* (3D views, for scripts/view3d-e2e.mjs: the view's numbers, the heading, and pinning it) */
    if (import.meta.env.DEV) (window as unknown as { __game3d?: unknown }).__game3d = { stats: () => v3.stats(), floorMirror: () => v3.floorMirror(), floorAB: () => v3.floorAB(), heading: () => heading.angle, lockHeading: (a: number | null) => (heading.locked = a), failed: () => v3.failed,
      /* mouse look without a real pointer lock (headless Chrome may not grant one): hold or free it, move the mouse */
      look: { state: () => ({ locked: mouseLook.locked, pitch: mouseLook.pitch, asked: lookAsked, wanted: lookWanted(), manual: heading.manual, mode: active3d, chat: chatOpenRef.current, menu: menuRef.current }), hold: (on: boolean) => (on ? setLook(true) : lookFree()), move: lookMove, aim: () => lookAim(), freedByEsc: () => { lookFreedAt = performance.now(); setLook(false); } },
      finale: () => ({ on: !!fin, phase: fin ? (performance.now() - fin.start < FIN_HOLD ? 'slow' : 'replay') : null }), view: () => v3.view, orbit, keys: () => (client as unknown as { sentKeys: number }).sentKeys, set: (p: Partial<Settings>) => setSettings(p), get: () => getSettings(), renderer };
    client.onPredictedBomb = (x: number, y: number) => {
      if (!viewSettings(getSettings()).reduceEffects) {
        renderer.ring(x, y, PHYS.bombRadius, '#ff7a59', 0.5, 0.25);
        renderer.burst(x, y, '#ffb347', 40, 10);
      }
      sfx.bomb(near(x, y));
    };
    /* (shared/rustSimLive.ts RP_FOLLOW: a map drawn from the server's updates; the badge says Light, ui/qualityBadge.tsx) */
    client.onFollow = (why) => {
      followNote.set(why);
    };
    followNote.set(client.following);
    client.onClank = (x, y, strength, kind, who) => {
      /* (rubber: any surface that throws a ball back, game/hitSurface.ts) */
      if (kind === 'rubber') boing(strength, near(x, y), who ?? -1);
      else if (kind === 'metal') metalClank(strength, near(x, y));
      else if (kind === 'heavy' || kind === 'heavy-wall') heavyThud(strength, near(x, y), kind === 'heavy-wall');
      else clank(strength, near(x, y), kind === 'wall');
      if (kind !== 'ball' && kind !== 'heavy' && !viewSettings(getSettings()).reduceEffects) {
        /* (a multi-layer map: the ring on the floor of the ball that hit, the one nearest the touch) */
        let fl: number | undefined, best = 0.8;
        for (const q of lastBalls.values()) {
          const dd = Math.hypot(q.x - x, q.y - y);
          if (dd < best) { best = dd; fl = q.fl ?? 0; }
        }
        renderer.wallHit(x, y, strength, kind === 'rubber', fl);
      }
    };

    client.onPredictedGrab = (flag, home) => {
      if (grabOnce(flag, client.you)) sfx.grab();
      const f = client.map?.features[flag];
      /* (only a grab from the flag's spot pulses it: one handed to you by your tag leaves an empty spot alone) */
      if (f && home && !viewSettings(getSettings()).reduceEffects) renderer.ring(f.cx, f.cy, 1.6, f.team ? (f.team === TEAM_RED ? COLORS.red : COLORS.blue) : COLORS.yellow, 0.5, 0.1);
    };
    client.onAir = (what, _was, fall) => {
      if (what === 'launch') sfx.launch();
      else sfx.land(1, fall);
    };
    client.onCannon = (what, k) => (what === 'fire' ? sfx.cannon(k) : sfx.cannonIn());
    /* an item pad taken (shared/items.ts) */
    client.itemP.onPad = () => sfx.powerup();
    /* a spring firing (pieceArt.ts): a boing */
    springHooks.onBoing = (x, y) => boing(0.9, near(x, y));
    /* the floor marks of guessed pops, newest last, so a guess the server turns down can take its mark back */
    let guessedSplats: { at: number; entry: unknown }[] = [];
    client.onPredictedPop = (x: number, y: number, team: Team, yours?: boolean) => {
      const reduce = viewSettings(getSettings()).reduceEffects;
      const mine = lastBalls.get(client.you);
      const entry = renderer.splat(x, y, teamColor(team), reduce, look(client.you)?.pop, look(client.you)?.splat, mine?.vx, mine?.vy, mine?.fl);
      const now = performance.now();
      guessedSplats = [...guessedSplats.filter((g) => now - g.at < 2000), ...(entry ? [{ at: now, entry }] : [])];
      popSounds.guess(near(x, y), look(client.you)?.pop, !!yours);
    };
    /* (shared/serverEventsLive.ts SPIKE_HOLD_ON) your ball touched something that pops it: at once a flash and squash
       on the ball, a spark at the touch and a clank; the pop is the server's, drawn where the ball is held */
    client.onSpikeHold = (x: number, y: number) => {
      const reduce = viewSettings(getSettings()).reduceEffects;
      renderer.squash(client.you);
      renderer.ring(x, y, 0.55, '#ffffff', 0.18, 0.1, false);
      if (!reduce) renderer.burst(x, y, '#fff4c2', 8, 3);
      metalClank(0.7, near(x, y));
    };
    client.onPredictedPopUndone = () => {
      const now = performance.now();
      const g = guessedSplats.filter((x) => now - x.at < 2000).pop();
      if (g) {
        renderer.removeSplat(g.entry);
        guessedSplats = guessedSplats.filter((x) => x !== g);
      }
    };
    /* Eggball: a teammate called for a pass (game/eggUi.ts): a short sound (a muted player's makes none) */
    client.onPassCall = (id) => { if (!isHiddenPlayer(client.players.get(id))) sfx.quickChat(); };
    client.onChat = (c: ChatLine) => {
      /* quick chat phrases tick instead of beeping; a bot's line once the game is over: no sound (game/endQuiet.ts) */
      if (!c.system && !chatMuted(client, c) && !(c.bot && gameOver())) (quickOf(c) ? sfx.quickChat() : sfx.chat());
      /* chat bubbles over the sender's ball (game/chatBubbles.ts); team lines edged in the team's color */
      if (bubbleShown(client, c)) renderer.chatBubble(c.id, c.text, c.toTeam ? c.team : undefined);
    };

    let lastPhase = '';
    const overtimeCue = new OvertimeCue();
    const startCue = new StartCue();
    const endCue = new EndCue();
    let lastCount = -1;
    let playFirst = -1;
    let lagRun = { text: '', n: 0 };
    /* the floor the floor tag shows (FloorTag); the canvas leaves its own tag out */
    let floorShown = -1;
    renderer.floorTagHtml = true;
    /* this frame's prediction: when it started and how long it took (ms; FRAME_TIMES) */
    let physAt = 0, physMs = 0;
    const lagG = lagGate();
    let autoLowered = false;
    /* the clock (REACT_QUIET): its own small part shows it each second (HudClock); the page only renders again as the
       last 10 and the last 6 seconds begin (the red clock, the big count) */
    let clockZone = -9;
    const tickClock = (tick: number) => {
      /* (the tab's live title, from the same tick: game/tabTitleLive.ts) */
      liveTitleTick(client, tick);
      if (!REACT_QUIET) return setClock(tick);
      hudT.set({ clock: tick });
      const cs = client.state, rem = cs.phaseEnds ? cs.phaseEnds - tick : 0;
      const z = cs.phase === 'playing' && cs.phaseEnds ? (rem <= 6 * TICK_RATE ? 2 : rem <= 10 * TICK_RATE ? 1 : 0) : -1;
      if (z !== clockZone) {
        clockZone = z;
        setClock(tick);
      }
    };
    /* draw is false while the tab is hidden: the game still steps (inputs, events, sounds) but nothing is painted */
    /* (draw 'skip': a frame the 30 fps lock leaves undrawn, game/frameRate.ts: everything but the canvas) */
    const step = (now: number, draw: boolean | 'skip') => {
      const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
      last = Math.max(last, now);
      frames.add(draw === true);
      if (now - fpsAt > 1000) {
        const fc = frames.take();
        if (REACT_QUIET) {
          hudT.set({ fps: fc.fps, skips: pace.last.miss, worst: pace.last.worst, quality: renderer.quality, trim: renderer.fxTrim || renderer.auto.banners, beat: true });
          if (hasPuRef.current) force();
        } else {
          setFps(fc.fps);
          setAutoQ(renderer.quality);
        }
        /* what's behind any choppiness: this computer, the connection, or the feed from the server */
        while (hitches.length && hitches[0] < now - 5000) hitches.shift();
        const h = client.pingHistory.slice(-8);
        /* (the median swing between pings, so one slow pong, often a busy moment here or on the server, isn't "unsteady") */
        const sw = h.slice(1).map((v, i) => Math.abs(v - h[i])).sort((a, b) => a - b);
        const jit = sw.length ? sw[sw.length >> 1] : 0;
        const late = client.lateSnapshots(now);
        /* (late updates first: a server stall makes pings swing too, and that isn't your connection) */
        const raw = hitches.length >= 4 || fc.steps < 48 ? 'Your computer is dropping frames' : late >= 4 ? (client.state.eased ? 'Server catching up' : 'Updates from the server are arriving late') : jit > 30 ? 'Your connection is unsteady' : '';
        lagRun = raw && raw === lagRun.text ? { text: raw, n: lagRun.n + 1 } : { text: raw, n: raw ? 1 : 0 };
        if (autoNotch.value) autoLowered = true;
        const showLag = lagShow(lagG, raw, lagRun.n, now, autoLowered, client.map ?? null);
        setLag(showLag ? raw : '');
        tickClock(client.serverTickNow(now));
        fpsAt = now;
      }
      if (!!client.frozenAt !== clockFrozen) {
        clockFrozen = !!client.frozenAt;
        tickClock(client.serverTickNow(now));
      }
      if (client.state.phase === 'playing' && client.state.phaseEnds && now - clockAt > 100 && client.state.phaseEnds - client.serverTickNow(now) <= 10 * TICK_RATE) {
        clockAt = now;
        tickClock(client.serverTickNow(now));
      }
      if (!client.map) {
        v3.ready(null);
        renderer.draw({ balls: [], renderTick: 0, you: 0, players: new Map(), feats: [], carriers: new Map(), camera: cam, showNames: false, showFlairs: false, showLevels: false, reduceEffects: true, now }, dt);
        return;
      }
      if (client.map.def.id !== mapId || client.map !== mapNow) {
        const sameMap = client.map.def.id === mapId;
        /* (the same map started over, client.ts resync: its pictures stay) */
        const keep = !!mapNow && client.map.def === mapNow.def;
        mapId = client.map.def.id;
        mapNow = client.map;
        renderer.setMap(client.map, keep);
        /* (the game's first frame with its map, below once the join steps are gone) */
        if (!sameMap) firstDue = true;
        {
          const id = mapId;
          const X = builtinIndexNow();
          if (X) {}
          /* (which ids are built-in maps, lib/builtinIndex.ts: once the map is up and the page idle) */
          else (typeof requestIdleCallback === 'function' ? (cb: () => void) => requestIdleCallback(cb, { timeout: 3000 }) : (cb: () => void) => setTimeout(cb, 1000))(() => void loadBuiltinIndex().then((x) => undefined, () => undefined));
        }
        if (!sameMap) {
          const f = client.map.flags[0];
          cam = { x: f?.cx ?? client.map.w / 2, y: f?.cy ?? client.map.h / 2 };
        }
      }
      /* The game's first frame with its map, once nothing holds it (the join steps stay up while the looks' art, the
         page's early parts or a mini-game's code that this game needs come: frameHeld): the page counts as drawn
         (lib/pageReady.ts GAME_READY_LIVE), and what waits for it starts. */
      if (firstDue && !frameHeld.current) {
        firstDue = false;
        requestAnimationFrame(markGameReady);
        /* (SOUND_WARM) the sounds' buffers, once the map is up and the page is idle */
        /* (CLIPS_AFTER_FRAME_LIVE) and the recorded clips (horns, the announcer: 27 files), after this first frame */
        /* (one idle moment each, not one task for all of them: perf #3, 70 ms at CPU 4x in one task) */
        afterIdle([
          makeWhatsThis,
          /* (LOOKS_LATE_LIVE) the looks' art, for whoever joins or emotes next; (PLAY_PARTS_LATE_LIVE) the page's parts */
          () => void undefined,
          () => void undefined,
          warmSounds,
          /* (HORN_WARM) your horn: its clips decoded, or a synthesized one rendered, before your first honk; a guest's is the default */
          () => warmHorns([(currentMe()?.cosmetics?.horn ?? 'toot')], true),
          () => CLIPS_AFTER_FRAME_LIVE && preloadClips(),
          /* (the page's parts last, one a moment, each after the one before is in: the 21 at once landed their code's
             evaluation in one task, about 90 ms a second in the first seconds of play at 6x CPU, fps-floor-17; perf-draw) */
          ...[...EARLY_PARTS, ...LATE_PARTS].map((p) => () => p.preload().catch(() => {})),
        ]);
      }
      abOn = !!client.abilities();
      /* abilities' aim: toward the mouse from your ball (none without a mouse: the keys, else the way you roll) */
      const meNow = lastBalls.get(client.you);
      if (abOn && (pointer || mouseLook.locked) && meNow) {
        /* (mouse look holding the mouse: the middle of the screen, the way you look) */
        const w = mouseLook.locked ? lookAim() : renderer.toWorld(pointer!.x, pointer!.y);
        client.aimNow = Math.hypot(w.x - meNow.x, w.y - meNow.y) > 0.3 ? aimCode(Math.atan2(w.y - meNow.y, w.x - meNow.x)) : client.aimNow;
      } else client.aimNow = 0;
      /* Arrow aim: Keys (shared/arrowAim.ts): the move keys turn the aim while the Arrows key is held */
      client.keyAimOn = arrowKeyAim(getSettings());
      client.grapplePointer = getSettings().grappleAim === 'pointer';
      { const kb = getSettings().keys, sh = (a: readonly string[] | undefined) => !!a?.some((c) => kb.jump?.includes(c)); client.jumpShare = (sh(kb.ability1) ? KEY_AB1 : 0) | (sh(kb.ability2) ? KEY_AB2 : 0) | (sh(kb.ability3) ? KEY_AB3 : 0); }
      const rawKeys = keyMask();
      /* (out of an elimination game's round: you watch the rest like a spectator, shared/modes.ts outOfRound) */
      const spectating = client.me?.team === TEAM_SPEC || outOfRound(client.state.mode, client.you, client.state.lives);
      renderer.overviewHidesOthers = !spectating;
      const mode3d = viewMode();
      /* Chase cam with camera-relative controls: the keys turned to the camera's heading, snapped to the nearest of the 8
         world directions; prediction and the server see plain keys (game/view3d/heading.ts) */
      /* (and Manual with the same setting, following its yaw; Tilted turned to your goal turns them with the field) */
      const kYaw = spectating ? null : keyYaw(getSettings(), mode3d, heading.angle, client.map, client.me?.team ?? 0);
      const keys = kYaw !== null ? camRel.map(rawKeys, kYaw) : (camRel.reset(), rawKeys);
      const phys0 = performance.now();
      client.snapHold = draw === 'skip';
      /* (a door's wait runs only under your own movement keys: game/worldDoors.ts) */
      noteMoveKeys(spectating ? 0 : keys, now);
      client.frame(now, spectating ? 0 : keys);
      client.snapHold = false;
      physAt = phys0;
      physMs = performance.now() - phys0;
      client.predMs += physMs;
      const live = client.view(now);
      const renderTick = live.renderTick;
      /* the clock the field's timers are drawn at: the replay's during the finale replay */
      let fieldTick = renderTick;
      let balls = live.balls;
      for (const b of balls) {
        const ice = (b.flags & (BF_ALIVE | BF_FROZEN)) === (BF_ALIVE | BF_FROZEN);
        if (ice) frozenSeen.add(b.id);
        else if (frozenSeen.delete(b.id) && b.flags & BF_ALIVE) {
          if (!viewSettings(getSettings()).reduceEffects) renderer.shatter(b.x, b.y);
          sfx.shatter(near(b.x, b.y));
        }
      }
      if (ring) {
        const fv = client.featsView, lastF = ring.lastFeats();
        let same = !!lastF && lastF.length === fv.length;
        for (let i = 0; same && i < fv.length; i++) same = lastF![i] === fv[i];
        ring.push(now, renderTick, balls, same ? lastF! : fv.slice(), client.state.flags, eggDraw(client, renderTick), 14000);
      } else {
        const held = new Map<number, number>();
        for (const f of client.state.flags) if (f.carrier) held.set(f.i, f.carrier);
        /* (eggball: who held the egg then, so the finale's replay draws it on them) */
        const fv = client.featsView, lastF = recent.length ? recent[recent.length - 1].feats : null;
        let same = !!lastF && lastF.length === fv.length;
        for (let i = 0; same && i < fv.length; i++) same = lastF![i] === fv[i];
        recent.push({ t: now, tick: renderTick, balls, feats: same ? lastF! : fv.slice(), carriers: held, egg: eggDraw(client, renderTick) });
      }
      while (recent.length && now - recent[0].t > 14000) recent.shift();
      /* the finale's replay draws the field as it was at that moment */
      let replayField: { feats: { s: number; u: number }[]; carriers: Map<number, number>; egg?: EggDraw } | null = null;
      /* Game over right after a cap: that was the winner. Blow it up and slow it down. The end message isn't held
         back the way game events are (they wait to line up with the smoothed picture), so the winning cap can show a
         moment AFTER the end arrives: either order starts the finale, for everyone watching, not just the scorer. */
      if (!endKept && client.map && !client.end && now - (keepFrom ||= now) > 1000) {
        endKept = true;
        keeperRead.add(client);
        const k = takeEnd<NonNullable<GameClient['end']>>(endStore(), { room: client.room?.id, phase: client.state.phase, tick: client.serverTickNow(performance.now()), score: client.state.score, at: Date.now() }, TICK_RATE);
        if (k) {
          /* back as it was: no finale, no second count up, its own picks */
          keptEnds.add(k.end);
          client.end = k.end;
          if (k.mine?.length && !client.myVotes.size) client.myVotes = new Set(k.mine);
          endSeen = true;
          endAt = now;
          finDone = true;
          setEndReady(true);
        }
      }
      if (client.end && !endSeen) {
        endSeen = true;
        endAt = now;
        /* nobody comes back once the game is over (shared/endHold.ts): no spawn spots, no "Back in" */
        for (const id of client.players.keys()) renderer.clearGhost(id);
        setBackAt(null);
        setTimeout(() => { if (client.end) setEndReady(true); }, 700);
        /* (the emote legend goes with the game) */
        emoteLegendClose();
      }
      /* (only when the room says the game ended on that cap: any other end holds every ball still at once, with no slow
         motion, shared/endHold.ts; it waits a frame for the room's state, which comes just behind the end) */
      const finOk = client.state.phase === 'ended' && (client.state.endHold ? !!client.state.endHold.finale : true);
      if (client.end && !fin && !finDone && finOk && lastCap && Math.abs(lastCap.at - endAt) < 2000 && now - endAt < FIN_START_MS) {
        finDone = true;
        /* (Settings > Display > Show replays off: no slow motion or replay, the results as soon as they're ready) */
        if (getSettings().showReplays !== false) {
          fin = { start: now, cap: lastCap.at, replayed: false, burst: false };
          setFinale(true);
          finTimers.push(setTimeout(() => setReplaying(true), FIN_HOLD));
          finTimers.push(setTimeout(() => {
            finTimers.length = 0;
            setFinale(false);
            setReplaying(false);
          }, FIN_MS));
        }
        capBurst(lastSeen.get(lastCap.id), lastCap.team, lastCap.id);
        sfx.bomb(1);
      }
      if (!client.end && endSeen) {
        endSeen = false;
        finDone = false;
        setEndReady(false);
      }
      /* the top bar stays away through the finale (lib/playWindow.ts holdBarForReplay): while it plays, and from the end
         while it may still start (the room's state not in yet, or it says the game ended on a cap still on its way);
         with none to play, the bar comes back as before */
      if (client.end) holdBarForReplay(client, !!fin || replayMay({ decided: finDone, sinceEnd: now - endAt, replays: getSettings().showReplays !== false, ended: client.state.phase === 'ended', endHold: client.state.endHold, capNearEnd: !!lastCap && Math.abs(lastCap.at - endAt) < 2000 }));
      else holdBarForReplay(client, false);
      let slow = 1;
      if (fin && now - fin.start < FIN_MS) {
        /* first the moment in slow motion from right where it is; then the replay of the run in */
        const into = now - fin.start;
        /* the replay's seconds to go, on its label (a state change once a second) */
        const left = replayLeft(into, FIN_HOLD, FIN_MS) ?? 0;
        if (left !== replayShown) {
          replayShown = left;
          setReplaySecs(left);
        }
        let rt: number;
        if (into < FIN_HOLD) {
          slow = FIN_HOLD_SPEED;
          rt = fin.start + into * FIN_HOLD_SPEED;
        } else {
          slow = FIN_SPEED;
          rt = fin.cap - FIN_PRE + (into - FIN_HOLD) * FIN_SPEED;
          if (!fin.replayed) {
            fin.replayed = true;
            renderer.clearEffects();
            finFxAt = rt - 1;
          }
          if (client.map) {
            const s = getSettings();
            for (const x of finFx) {
              if (x.t <= finFxAt || x.t > rt) continue;
              if (!emoteShown(s, x.id === client.you, isHiddenPlayer(client.players.get(x.id)))) continue;
              if (x.egg) {
                renderer.eggs.toss(layerView(client.map, x.egg.fl), x.id, x.egg.x, x.egg.y, x.egg.a, performance.now(), x.egg.seed, x.egg.r);
                if (x.id === client.you) {}
              }
            }
            finFxAt = Math.max(finFxAt, rt);
          }
          if (!fin.burst && rt >= fin.cap && lastCap) {
            fin.burst = true;
            capBurst(lastSeen.get(lastCap.id), lastCap.team, lastCap.id);
            /* the scorer's own celebration in the replay too, as it played live (your switches decide, as live; not for
               the other team's cap, game/capCheer.ts) */
            const cb = lastSeen.get(lastCap.id);
            if (cb && !viewSettings(getSettings()).reduceEffects && capFeel({ id: lastCap.id, team: lastCap.team, you: client.you, myTeam: client.me?.team ?? TEAM_SPEC, noTeams: noTeamHere() }).celebrate) renderer.celebrate(cb.x, cb.y, lastCap.team, look(lastCap.id)?.celeb ?? 'confetti', lastCap.id);
          }
        }
        let k = 0;
        /* (GC_FINALE: the ring's two frames as views, made for the finale only) */
        if (ring) {
          while (k < ring.n - 2 && ring.frameT(k + 1) <= rt) k++;
        } else while (k < recent.length - 2 && recent[k + 1].t <= rt) k++;
        const kb = ring ? Math.min(k + 1, ring.n - 1) : 0;
        const a = ring ? (ring.n ? { t: ring.frameT(k), tick: ring.frameTick(k), balls: ring.frameBalls(k), feats: ring.frameFeats(k), carriers: ring.frameCarriers(k), egg: ring.frameEgg(k) } : undefined) : recent[k];
        const b = ring ? (ring.n ? { t: ring.frameT(kb), tick: ring.frameTick(kb), balls: ring.frameBalls(kb) } : undefined) : recent[Math.min(k + 1, recent.length - 1)];
        if (a && into >= FIN_HOLD) replayField = { feats: a.feats, carriers: a.carriers, egg: a.egg };
        /* the replay's clock: boost, bomb and powerup timers count down as they did at that moment, not as they are now */
        if (a && b && into >= FIN_HOLD) fieldTick = a.tick + (b.tick - a.tick) * Math.max(0, Math.min(1, (rt - a.t) / Math.max(1, b.t - a.t)));
        if (a && b) {
          const u = Math.max(0, Math.min(1, (rt - a.t) / Math.max(1, b.t - a.t)));
          const prev = new Map(a.balls.map((x) => [x.id, x]));
          balls = b.balls.map((nb) => {
            const pb = prev.get(nb.id);
            return pb ? { ...nb, x: pb.x + (nb.x - pb.x) * u, y: pb.y + (nb.y - pb.y) * u, z: pb.z + (nb.z - pb.z) * u } : nb;
          });
        }
      } else fin = null;
      if (GC_PAGE) {
        const was = lastBalls;
        lastBalls = ballsOther;
        ballsOther = was;
        lastBalls.clear();
        for (const b of balls) lastBalls.set(b.id, b);
      } else lastBalls = new Map(balls.map((b) => [b.id, b]));
      /* (popped, the bar keeps the charges you had: powerups last through a pop) */
      const myBall = lastBalls.get(client.you);
      if (!myBall || myBall.flags & BF_ALIVE) myFlagsRef.current = myBall?.flags ?? 0;
      shownRef.current = lastBalls;
      for (const b of balls) if (b.flags & BF_ALIVE) lastSeen.set(b.id, b);
      {
        /* (multi-layer maps: the signs on your own layer) */
        const me0 = !fin ? lastBalls.get(client.you) : undefined;
        const signs = client.map ? layerView(client.map, me0?.fl ?? 0).def.signs : undefined;
        /* (and free signs, shared/objects.ts: within half a tile of one) */
        const freeSigns = client.map ? objIndexOf(client.map) : null;
        const mine = signs || freeSigns?.sign.length ? me0 : undefined;
        const under = (mine && mine.flags & BF_ALIVE ? signs?.[`${Math.floor(mine.x)},${Math.floor(mine.y)}`]?.trim() || objSignAt(freeSigns, mine.x, mine.y, mine.fl ?? 0) : '') || null;
        /* (after staying on it about a second: game/signDwell.ts) */
        const text = signDwellStep(signDwell, under, performance.now());
        if (text !== signRef.current) {
          signRef.current = text;
          setSignText(text);
        }
      }
      /* gate buttons click as a ball rolls onto them and click again as it leaves (not in the finale replay) */
      if (!fin && client.map) {
        if (buttonsMap !== client.map) {
          buttonsMap = client.map;
          buttons = client.map.features.filter((f) => f.type === 'button');
          onButton.clear();
        }
        if (buttons.length) {
          const reach = (PHYS.ballRadius + PHYS.buttonRadius) ** 2;
          for (const b of balls) {
            let on = -1;
            if (b.flags & BF_ALIVE && b.z < 0.05) for (const f of buttons) if ((b.x - f.cx) ** 2 + (b.y - f.cy) ** 2 < reach) on = f.i;
            const was = onButton.get(b.id) ?? -1;
            if (on !== was) {
              const f = buttons.find((x) => x.i === (on >= 0 ? on : was));
              const k = f ? near(f.cx, f.cy) : 0.5;
              if (on >= 0) sfx.buttonDown(k);
              else if (b.flags & BF_ALIVE) sfx.buttonUp(k * 0.8);
              onButton.set(b.id, on);
            }
          }
        }
      }
      const mine = lastBalls.get(client.you);
      if (spectating) {
        specCam ??= { ...cam };
        if (client.joiningAt) {
          takeoverPan.claim(client.joiningAt);
          client.joiningAt = 0;
        }
        takeoverPan.match(now, specCam, getSettings().panToSpawn === false || reducedMotion(), true);
        if (takeoverPan.id) {
          /* the ball you will take over: the camera eases to it and follows it through the count (wins over a ball you follow) */
          const tb = lastBalls.get(takeoverPan.id);
          if (tb) {
            tkBall.x = tb.x;
            tkBall.y = tb.y;
            tkBall.alive = !!(tb.flags & BF_ALIVE);
          }
          takeoverPan.step(now, tb ? tkBall : null, specCam);
        } else if (spec.mode === 'free') {
          const sp = 18 * dt;
          if (active3d === 'manual') {
            /* the manual camera pans the way it faces */
            const w = panWorld(((keys & KEY_RIGHT ? 1 : 0) - (keys & KEY_LEFT ? 1 : 0)) * sp, ((keys & KEY_UP ? 1 : 0) - (keys & KEY_DOWN ? 1 : 0)) * sp, orbit.yaw);
            specCam.x += w.x;
            specCam.y += w.y;
          } else {
            if (keys & KEY_LEFT) specCam.x -= sp;
            if (keys & KEY_RIGHT) specCam.x += sp;
            if (keys & KEY_UP) specCam.y -= sp;
            if (keys & KEY_DOWN) specCam.y += sp;
          }
        } else {
          /* follow someone; on auto, whoever has a flag (and stick with them), else keep who we had */
          const live = balls.filter((b) => !isBigBall(b.id) && b.id !== EGG_ID && b.flags & BF_ALIVE);
          if (spec.mode === 'auto') {
            const carriers = live.filter((b) => b.flags & (BF_RED_FLAG | BF_BLUE_FLAG | BF_NEUTRAL_FLAG) || b.id === client.state.egg?.holder);
            if (carriers.length && !carriers.some((b) => b.id === spec.id)) spec.id = carriers[0].id;
          }
          if (!spec.id || spec.id === client.you || !client.players.has(spec.id) || outOfRound(client.state.mode, spec.id, client.state.lives)) {
            const at = specCam;
            const myTeam = client.me?.team ?? TEAM_SPEC;
            const teamPlay = myTeam !== TEAM_SPEC && !(client.mapDef?.mode === 'mini' && !miniOf(client.mapDef)?.teams);
            const pool = teamPlay && live.some((b) => client.teamOf(b.id) === myTeam) ? live.filter((b) => client.teamOf(b.id) === myTeam) : live;
            const next = pool.reduce<BallView | null>((best, b) => (!best || Math.hypot(b.x - at.x, b.y - at.y) < Math.hypot(best.x - at.x, best.y - at.y) ? b : best), null);
            if (next) {
              spec.id = next.id;
              spec.mode = 'auto';
            } else if (!client.players.has(spec.id)) spec.id = 0;
          }
          const tb = live.find((b) => b.id === spec.id);
          if (tb) {
            const k = Math.min(1, dt * 6);
            specCam = { x: specCam.x + (tb.x - specCam.x) * k, y: specCam.y + (tb.y - specCam.y) * k };
          }
        }
        specCam.x = Math.max(0, Math.min(client.map.w, specCam.x));
        specCam.y = Math.max(0, Math.min(client.map.h, specCam.y));
        cam = { ...specCam };
        const label = spec.mode === 'free' ? 'free' : `${spec.mode}:${spec.id}`;
        if (label !== specLabelSent) {
          specLabelSent = label;
          setSpecView({ mode: spec.mode, id: spec.id });
        }
      } else {
        if (specCam) fromWatch = true;
        specCam = null;
        takeoverPan.match(now, cam, true, false);
        /* locked on your ball while you play; after a pop, glide over to where you'll come back */
        const alive = !!mine && !!(mine.flags & BF_ALIVE);
        /* (the pan is a cut with reduced motion or "Pan to spawn" off) */
        const still = getSettings().panToSpawn === false || reducedMotion();
        if (!alive) outSeen = true;
        /* (a spot for a ball that never went out, as far as the drawn balls go: dropped after a while) */
        else if (!outSeen && mySpawn && performance.now() - mySpawnSince > 1500) mySpawn = null;
        /* (a contact hold keeps your drawn ball at the touch; the camera goes on with the ball, client.ts holdCam) */
        const target = alive ? client.holdCam ?? { x: mine!.x, y: mine!.y } : mySpawn;
        /* a soft drift after the pop, game/deathDrift.ts; not with the pan off, reduced motion or reduce effects, nor in the whole-map view */
        const drifted = deathDrift.step(alive, now, mine, cam, { x: client.map.w, y: client.map.h });
        const drift = drifted && !still && !viewSettings(getSettings()).reduceEffects && !renderer.showOverview ? drifted : null;
        /* the glide starts at the drawn pop, from where the camera is (it used to start at the spawnAt and be dropped
           whenever the drawn ball was still in play then: no glide, a cut when the ball came back) */
        const holding = !alive && !!mySpawn && !spawnPan && !still && now < spawnHoldUntil;
        if (!alive && mySpawn && !spawnPan && !holding) spawnPan = { from: { ...cam }, start: now, dur: still ? 0 : spawnPanDur };
        /* back with no spot known (no spawnAt): glide from where the camera waited to the ball */
        if (alive && (outSeen || fromWatch) && !spawnPan && Math.hypot(target!.x - cam.x, target!.y - cam.y) > (fromWatch ? 0.15 : 2.5)) spawnPan = { from: { ...cam }, start: now, dur: still ? 0 : SPAWN_PAN_MS };
        if (alive) fromWatch = false;
        /* (back before the glide finished: it keeps its curve and ends on the ball, "Always centered" too) */
        if (spawnPan && target) {
          cam = spawnPanAt(spawnPan, target, now);
          panning = false;
          lastTarget = null;
          if (alive && spawnPanDone(spawnPan, now)) {
            spawnPan = null;
            mySpawn = null;
            outSeen = false;
          }
        } else if (holding) {
          /* popped: the view stays where the ball went out until the pan starts (game/spawnPan.ts) */
          panning = false;
          lastTarget = null;
          if (drift) cam = drift;
        } else if (target) {
          if (alive && outSeen) {
            mySpawn = null;
            outSeen = false;
          }
          const far = Math.hypot(target.x - cam.x, target.y - cam.y);
          /* a big jump (respawn, portal) pans rather than cuts, until the camera has caught up; with "Always
             centered" on, the camera never glides while you're alive (it stays exactly on your ball) */
          panning = !(alive && getSettings().cameraLock) && far > 0.15 && (panning || far > 2.5);
          if (!panning) cam = { ...target };
          else {
            /* carry along with the ball's own movement, and close the gap on top of that */
            const mx = lastTarget ? target.x - lastTarget.x : 0, my = lastTarget ? target.y - lastTarget.y : 0;
            const k = Math.min(1, dt * 4.5);
            cam = { x: cam.x + mx + (target.x - cam.x - mx) * k, y: cam.y + my + (target.y - cam.y - my) * k };
          }
          lastTarget = Math.hypot(target.x - (lastTarget?.x ?? 1e9), target.y - (lastTarget?.y ?? 1e9)) > 2 ? null : { ...target };
        }
      }
      /* the finale watches the scorer */
      if (slow < 1 && lastCap) {
        const sb = balls.find((x) => x.id === lastCap!.id);
        finCam ??= { ...cam };
        if (sb) finCam = { x: finCam.x + (sb.x - finCam.x) * Math.min(1, dt * 6), y: finCam.y + (sb.y - finCam.y) * Math.min(1, dt * 6) };
        cam = finCam;
      } else finCam = null;
      /* the announcer counts the start in, and the last seconds out */
      const st = client.state;
      /* a Tilt switch pressed: the creak, as the floor leans and as it goes level */
      {
        const tw = st.tiltSw, k = tw ? `${tw.from}:${tw.to}` : '';
        if (k !== tiltHeard) {
          if (tw && !replayField) sfx.tilt(tiltHeard.startsWith(`${tw.from}:`));
          tiltHeard = k;
        }
      }
      /* a new game: caps and streaks start over */
      if (st.phase === 'countdown' && seenPhase !== 'countdown') {
        capsThisGame.clear();
        streaks.clear();
        callouts.clear();
      }
      seenPhase = st.phase;
      /* the countdown shows the whole map, then pans in to you with 6 s left (players, not spectators; game/introPan.ts) */
      renderer.intro = st.phase === 'countdown' && !!client.me && client.me.team !== TEAM_SPEC && !client.end && introWanted(st.phaseEnds - client.serverTickNow(now), TICK_RATE);
      /* get ready as the countdown begins, go at the first tick of play (game/startCue.ts) */
      {
        const cue = startCue.update(st.phase, st.phaseEnds, client.serverTickNow(now));
        /* (with the Voice on, its "go" is the go; the hit plays with it off) */
        if (cue === 'go' && !soundOff.announcer) announce('go');
        else if (cue) sfx[cue]();
        /* (the game's kickoff, not a round's: a real crowd cheering under the go, game/startCue.ts kickoff) */
        if (cue === 'go' && startCue.kickoff) crowdSfx.kickoff();
      }
      /* the announcer follows the score (game/announcer.ts); its one file loads once a game it reads is on */
      const annOn = announcerHere() && !replayField;
      if (annOn) loadAnnouncer();
      {
        const line = annCalls.score({ phase: st.phase, score: st.score, capLimit: client.room?.settings.capLimit ?? 0, mayEnd: (team) => capMayEndHere(team + 1, true) || st.phase === 'overtime', on: annOn, side: (client.me?.team ?? TEAM_SPEC) - 1 }, now / 1000);
        if (line) annQ.offer(line);
      }
      if (st.phase !== 'playing') playFirst = -1;
      /* (and a timed overtime's last seconds) */
      if (st.phase === 'countdown' || ((st.phase === 'playing' || st.phase === 'overtime') && st.phaseEnds)) {
        const left = Math.ceil((st.phaseEnds - client.serverTickNow(now)) / TICK_RATE);
        /* (the seconds left when this phase of play was first seen: a game a minute long or less gets no minute call) */
        if (st.phase === 'playing' && playFirst < 0) playFirst = left;
        if (left !== lastCount) {
          if (countCalled(st.phase, left)) announce(left);
          if (minuteCalled({ phase: st.phase, left, was: lastCount, first: playFirst, paused: !!st.pause, over: !!client.end })) {
            const line = annOn ? annCalls.minute(now / 1000) : null;
            if (line) annQ.offer(line);
            else announceClear('oneminute');
          }
        }
        lastCount = left;
      }
      /* clutch time began (shared/clutch.ts): overtime's alarm */
      if (overtimeCue.clutch(st.phase === 'playing' && !!st.clutch)) sfx.overtime();
      if (st.phase !== lastPhase) {
        /* (a game is its countdown to its end screen: lib/musicWhere.ts) */
        setMusicMode(musicModeFor(st.phase));
        /* (a mode's own track, when one is in public/music: music.ts MODE_TRACKS) */
        setMusicGameMode(client.room?.mode);
        /* overtime straight from play: the announcer's "Overtime", the alarm with the Voice off (sound.ts overtimeStart);
           once a game, not on joining or rejoining one already in overtime (game/overtimeCue.ts) */
        if (overtimeCue.update(st.phase)) overtimeStart();
        /* the game is over: the end hit at once (time or the winning cap), the result voice on it (game/startCue.ts) */
        const endHit = endCue.update(st.phase);
        if (endHit) sfx.endHit();
        if (st.phase === 'ended' && lastPhase && lastPhase !== 'ended') {
          const my = client.me?.team ?? 0;
          const [r, b] = st.score;
          const won = r === b ? 0 : r > b ? TEAM_RED : TEAM_BLUE;
          const endLine = annOn ? annCalls.end(st.score, now / 1000 + (endHit ? END_VOICE_S : 0.7)) : null;
          if (endLine) annQ.offer(endLine);
          else setTimeout(() => announce(my === TEAM_SPEC ? 'gameover' : won === 0 ? 'tie' : won === my ? 'youwin' : 'youlose'), endHit ? END_VOICE_S * 1000 : 700);
          /* the end's result, once, after the hit and the voice: none when a cap ended the game (that cap's jingle and
             crowd, capMoment, are the moment), else a win's, a loss's or watching's (game/endSounds.ts); the end screen
             plays nothing */
          const endedAt = performance.now();
          afterEnd(() => {
            const r = client.end;
            if (!r) return;
            /* (the room's word that it ended on a cap, shared/endHold.ts, as the finale reads it; a room without it: a cap
               within 2 s of the end) */
            const hold = client.state.endHold;
            const ended = lastCap && (hold ? !!hold.finale : Math.abs(lastCap.at - endedAt) < 2000) ? lastCap : null;
            const cap = ended ? capFeel({ id: ended.id, team: ended.team, you: client.you, myTeam: client.me?.team ?? TEAM_SPEC, noTeams: noTeamHere() }) : null;
            for (const x of endSounds({ outcome: endOutcomeOf(client, r).outcome, hasWinner: !!r.winner, cap, endHit, voiceOn: !soundOff.announcer }))
              if (x.what === 'endResult' && x.play) crowdSfx[x.play === 'neutral' ? 'endNeutral' : x.play]();
          }, endAfter(resultVoice()));
        }
        lastPhase = st.phase;
      }
      /* what's drawn: your settings with Fast mode on top (lib/visualToggles.ts viewSettings) */
      const s = viewSettings(getSettings());
      renderer.setFast(!!s.fastMode || renderer.auto.shadows);
      renderer.setMapArt(s.showMapArt !== false);
      renderer.setMapHints(s.showMapHints !== false);
      setPack(drawnPack(s.pack, meRef.current, ownedNow(meRef.current?.id)));
      setBackdrop('');
      setMapDeco({ styles: s.mapWallStyles !== false, borders: !!s.mapBorders, decor: s.showDecor !== false });
      /* rolling sound follows your speed and the floor under you */
      const meBall = lastBalls.get(client.you);
      const myFloor = meBall && client.map ? floorAt(client.map, meBall.x, meBall.y) : null;
      const mySpeed = meBall ? Math.hypot(meBall.vx, meBall.vy) : 0;
      const grounded = !!meBall && !!(meBall.flags & BF_ALIVE) && meBall.z <= 0;
      /* (a gravity map: on a surface, by the predicted world's contacts, or a sure guess without them; top-down: always) */
      const gmap = client.map?.gravity ? client.map : null;
      const canRoll = (b: BallView) => onSurface(gmap, footing, b, gmap ? client.touchingNow(b.id) : null, now);
      const myContact = !meBall || canRoll(meBall);
      /* everyone else rolling near you, louder the closer and faster */
      let others = 0;
      for (const b of balls) {
        if (b.id === client.you || !(b.flags & BF_ALIVE) || b.z > 0) continue;
        if (gmap && !canRoll(b)) continue;
        const k = Math.min(1, Math.hypot(b.vx, b.vy) / 7);
        others += k * k * Math.max(0, 1 - Math.hypot(b.x - cam.x, b.y - cam.y) / 14);
      }
      updateRolling(mySpeed, myFloor, grounded, others, myContact);
      /* the hazards pack: laser hum, saws' whirr, traps, crushers and floors as they switch near you (trapSound.ts) */
      trapSounds.update(client.map, replayField ? fieldTick : client.viewTicks.self, replayField ? (i) => replayField!.feats[i] : client.trapSt, cam, viewLayerOf(meBall) ?? 0);
      /* the second wave of sounds: map pieces, contraptions, abilities, items (mapSound.ts; behind SFX_MORE_LIVE) */
      mapSounds.update({
        map: client.map, tick: client.viewTicks.self, you: spectating ? (spec.mode !== 'free' ? spec.id : -1) : client.you, mine: !spectating, balls, cam, dt,
        quiet: !!replayField || !!fin || !draw || !!client.frozenAt || st.phase === 'ended',
        ct: replayField ? undefined : client.ctView(), ab: replayField ? undefined : client.abView(), item: spectating ? null : client.myItem,
        pads: replayField ? undefined : client.boostPadView(client.viewTicks.self), feat: (i) => client.featsView[i], trapSt: client.trapSt, team: client.me?.team ?? 0,
      });
      /* a tick each time you roll over a tile seam */
      if (meBall && grounded && myContact) {
        const cell = Math.floor(meBall.x) * 4096 + Math.floor(meBall.y);
        if (cell !== lastCell && lastCell !== -1) seamTick(mySpeed, myFloor);
        lastCell = cell;
      } else lastCell = -1;
      if (renderer.zoom !== wantZoom()) onResize();
      /* the page's marker (the tutorial's "go here"), drawn by the renderer whatever the effects setting */
      const mark = localRef.current?.marker?.() ?? null;
      const carriers = new Map<number, number>();
      for (const f of st.flags) if (f.carrier) carriers.set(f.i, f.carrier);
      if (client.predictedCarry !== undefined) carriers.set(client.predictedCarry, client.you);
      if (replayField) {
        carriers.clear();
        for (const [k2, v] of replayField.carriers) carriers.set(k2, v);
      }
      const showboatOn = s.showShowboat !== false && !replayField;
      showboats.update({ now, map: client.map, live: showboatOn && (st.phase === 'playing' || st.phase === 'overtime'), balls, carriers, teamOf: (id) => client.teamOf(id) });
      const showboatView = showboatOn ? showboats.view(now) : undefined;
      {
        const splits = splitMoves.update({ now, live: !replayField && !client.end && (st.phase === 'playing' || st.phase === 'overtime'), balls, carriers, teamOf: (id) => client.teamOf(id), ffa: noTeamHere() });
        if (splits.length && !s.competitive && s.showCallouts !== false) {
          for (const sp of splits) {
            const good = ours(sp.id);
            /* (one group per run: DOUBLE takes SPLIT's place, TRIPLE takes DOUBLE's) */
            pushCallout({ id: `split:${sp.id}:${Math.round(sp.chain)}:${sp.n}`, text: splitText(sp.n), name: nameOf(sp.id), team: client.teamOf(sp.id), size: sp.id === client.you ? 'big' : 'small', who: sp.id, pri: pri.split(sp.n) + bonus(sp.id), group: `split:${sp.id}:${Math.round(sp.chain)}`, sting: () => sfx.split(good) });
          }
        }
      }
      /* the center callout: the longest showboat going on, or a one-off moment; none in the finale or after the end */
      {
        let live: CalloutItem | null = null;
        let best = 0, bestMs = -1;
        /* the call waits until it's really a showboat (SHOWBOAT.counts); the clock over the ball starts at once */
        if (!client.end) for (const [id, ms] of showboatView ?? []) if (ms >= SHOWBOAT.counts && ms > bestMs) [best, bestMs] = [id, ms];
        if (best !== boatRun.id) boatRun = { id: best, since: now - bestMs };
        if (best) {
          const tier = showboatTier(bestMs), good = ours(best);
          const liveId = `sb:${best}:${Math.round(boatRun.since)}:${tier}`;
          const liveText = SHOWBOAT_TIERS[tier].text;
          live = { id: liveId, text: liveText, name: nameOf(best), sub: fmtShowboat(bestMs), team: client.teamOf(best), size: 'boat', pri: pri.showboat(bestMs) + bonus(best), sting: () => sfx.showboat(tier, good) };
        }
        /* a callout from the winning cap (HATTY and the other cap names, SHOWBOAT CAP) plays out over the finale and its replay; gone at the results */
        const shown = client.end && !fin ? null : callouts.tick(now, fin ? null : live);
        if (!sameShown(shown, shownCallout)) {
          shownCallout = shown;
          if (HUD_SPLIT) calloutS.set(shown);
          else setCallout(shown);
        }
      }
      cpPickNow = replayField ? null : cpPicking();
      spawnPickNow = replayField || cpPickNow ? null : spawnPicking();
      if (!spawnPickNow) spawnPicked = null;
      const tipNow: '' | 'cp' | 'spawn' = cpPickNow ? 'cp' : spawnPickNow ? 'spawn' : '';
      if (tipNow !== cpTipOn) setCpTip((cpTipOn = tipNow));
      /* the ball a 3D camera follows (yours, or the one you watch), and the chase camera's heading from its motion */
      const followBall = spectating ? (spec.mode !== 'free' ? lastBalls.get(spec.id) : undefined) : lastBalls.get(client.you);
      if (mode3d) {
        const fid = followBall?.id ?? -1, alive = !!followBall && !!(followBall.flags & BF_ALIVE);
        /* a new ball to follow, or back from a pop: face the middle of the map */
        if (followBall && alive && (fid !== headFor || !headAlive) && Math.hypot(client.map.w / 2 - followBall.x, client.map.h / 2 - followBall.y) > 2) heading.set(Math.atan2(client.map.h / 2 - followBall.y, client.map.w / 2 - followBall.x));
        headFor = fid;
        headAlive = alive;
        if (followBall && alive) heading.update(followBall.vx, followBall.vy, dt * slow, !spectating && wishOf(rawKeys).fwd < 0);
      }
      /* the finale in chase watches the capper: its own heading, set from its motion as the slow motion and then the
         replay begin (CAM3D_MORE_LIVE) */
      if (CAM3D_MORE_LIVE && mode3d && fin && lastCap) {
        const cb = lastBalls.get(lastCap.id);
        const phase = now - fin.start < FIN_HOLD ? 0 : 1;
        if (cb && phase !== finHeadPhase) {
          finHeadPhase = phase;
          finHeading.set(Math.hypot(cb.vx, cb.vy) > 0.6 ? Math.atan2(cb.vy, cb.vx) : cb.id === followBall?.id ? heading.angle : finHeading.angle);
        }
        if (cb && cb.flags & BF_ALIVE) finHeading.update(cb.vx, cb.vy, dt * slow);
      } else finHeadPhase = -1;
      if (draw !== true) return;
      const draw0 = performance.now();
      if (fxFrom !== s) {
        fxFrom = s;
        renderer.fxOff = fxOff(s);
      }
      /* (the game's host lock for Settings' Respawn timers switch: game/respawnTimers.ts) */
      setTimersHostOff(timersOffByHost(client.room?.settings.rules));
      const din: Parameters<Renderer['draw']>[0] = (
        {
          balls, renderTick: fieldTick, you: client.you, players: ffaSeen(s), feats: replayField?.feats ?? client.featsView, carriers,
          /* flag indicators: the game's rule (shared/flagMarks.ts), always for spectators and the finale's replay */
          flagMarks: flagMarksOn(client.room?.settings.rules, spectating || !!replayField), camera: cam,
          showNames: s.showNames, showFlairs: s.showFlairs && !renderer.auto.labels, showLevels: s.labelDegrees !== false && !renderer.auto.labels, showTitles: s.labelTitles === true && !renderer.auto.labels,   showPlus: false, labelSide: s.nameSide !== false, labelScale: labelScaleOf(s) * textScaleOf(s), reduceEffects: s.reduceEffects, showEmotes: s.showEmotes !== false, plainBackdrop: !!s.plainBackground || renderer.auto.backdrop, flatSpin: s.ballSpin3d === false, marker: mark, now,
          nameAlpha: s.nameOpacity ?? 1, myNameAlpha: s.myNameOpacity ?? 1,
          flagLock: st.flagLock,
          flagLockSecs: client.room?.settings.flagReset ?? 5,
          timing: client.timing,
          holeReach: client.phys.holeRadius,
          egg: replayField ? replayField.egg : eggDraw(client, renderTick),
          mode: replayField ? undefined : client.modeC,
          showboat: showboatView,
          /* (read each frame: a ring lights with the first packet, yours with your key: game/voice.ts) */
          speaking: replayField ? undefined : activeVoice()?.speakingNow(),
          speakCh: replayField ? undefined : activeVoice()?.speakCh,
          puNext: s.puPreview !== false ? st.puNext : undefined,
          /* respawn timers (game/respawnTimers.ts): your switch, unless the host turned them off; spectators too */
          respawnTimers: timersShown(s, client.room?.settings.rules),
          mines: st.mines,
          sitters: replayField ? st.sitters : client.sitterView,
          puAllowed: puAllowedFor(client.room?.settings.rules, !!client.map?.gravity, client.map?.def.powerups),
          cpPick: cpPickNow ?? undefined,
          /* portal picks at a routed portal's exits (render.ts routeHint) */
          /* (a Turn portal: your ball's next exit lit; a spectator none: portalRoute.ts) */
          routeHint: replayField ? undefined : routeHintFor(client.map, client.room?.settings.rules, spectating ? undefined : client.turnNext),
          /* where a Blink would land you now, while you hold one (your own screen only) */
          blinkTo: replayField || spectating ? undefined : client.blinkPreview(keys) ?? undefined,
          /* the jump marker: your air jumps left as prediction has them (render.ts jumpMarkIn: Settings > Screen > Jump marker) */
          jumps: replayField || spectating ? -1 : client.myJumps,
          jumpsMost: replayField || spectating ? 0 : client.myJumpsMost,
          /* the dash hint: the way a dash pressed now goes (render.ts dashHintIn: Settings > Screen > Dash direction) */
          dashAim: replayField || spectating ? NaN : client.myDashAim,
          /* Eggball: your aim line (who it reaches, a moving teammate's lead), your team's calls for a pass and your
             teammates' aims (game/eggUiPage.ts; Settings > Screen > Aim line, Teammates' aim) */
          eggUi: replayField || spectating ? undefined : eggUiFrame(client, lastBalls.get(client.you), pointer || mouseLook.locked ? (mouseLook.locked ? lookAim() : renderer.toWorld(pointer!.x, pointer!.y)) : null, keys, s.aimLine !== false, (id) => isHiddenPlayer(client.players.get(id)), renderer.low, lastBalls.values(), s.mateAim !== false),
          spawnPick: spawnPickNow && client.map ? [...spawnPickNow].map(([fi, n]) => {
            const f = client.map!.features[fi];
            return { x: f.cx, y: f.cy, n, on: fi === spawnPicked, l: f.layer };
          }) : undefined,
          tethers: st.tethers,
          abil: replayField ? undefined : client.abView(),
          tilt: tiltDraw(st.tiltSw, client.mapDef),
          team: st.hooks || st.guards || st.slings || st.shuffleAt ? { hooks: st.hooks, guards: st.guards, slings: st.slings, shuffleAt: st.shuffleAt } : undefined,
          /* the hazards pack (trapArt.ts): drawn at the tick your ball is simulated at, with your own footsteps */
          hazardTick: replayField ? undefined : client.viewTicks.self,
          trapSt: replayField ? undefined : client.trapSt,
          /* multi-layer maps: draw the layer of the ball you play or follow */
          viewLayer: viewLayerOf(spectating ? (spec.mode !== 'free' ? lastBalls.get(spec.id) : undefined) : lastBalls.get(client.you)),
          oil: oilSlicks.size ? [...oilSlicks.values()].filter((o) => o.until > fieldTick || !oilSlicks.delete(o.y * 10000 + o.x)) : undefined,
          /* contraptions as prediction has them (shared/contraptions.ts); a replay draws them off the map's clock */
          ct: replayField ? undefined : client.ctView(),
          pit: replayField ? undefined : client.pitView(),
          /* run records: the record's and your best run's ghosts (game/runHud.tsx) */
          runGhosts: replayField ? undefined : runGhostView(client),
          lifeOrbs: replayField ? undefined : undefined,
          boostPads: replayField ? undefined : client.boostPadView(client.viewTicks.self),
          /* item pads and who holds what (shared/items.ts); the finale's replay from the game state */
          itemPads: replayField ? (st.itemPads ? padView(itemPadsOf(client.mapDef), st.itemPads, fieldTick) : undefined) : client.itemPadView(client.viewTicks.self),
          itemsHeld: replayField ? (st.items ? readHeld(st.items) : undefined) : client.itemHeldView(),
          kickChg: replayField ? undefined : client.chargeView(),
          puRings: s.puRings,
          petsStart: othersPetsMode(s) === 'start',
          hang: client.room?.mode === 'hang' || undefined,
          myPetShow: s.myPet === false ? undefined : myPetMode(s),
          myPetLevel: s.myPetPlay,
          /* (the finale's replay is play again: its egg splats stay, render.ts clears them at 'ended') */
          phase: replayField ? 'playing' : client.state.phase,
        }
      );
      /* the floor tag (FloorTag): the floor drawn, kept while your ball is popped */
      if (din.viewLayer !== undefined && din.viewLayer !== floorShown) setFloorNow((floorShown = din.viewLayer));
      /* a 3D view draws the same picture in 3D (the finale's slow motion and replay watch from the tilted camera) */
      /* the manual camera's keys (, and .) turn it; the chase look-around eases back */
      if (mode3d === 'manual' && !chatOpenRef.current) {
        let turn = 0;
        for (const code of down) turn += (bound('camRight', code) ? 1 : 0) - (bound('camLeft', code) ? 1 : 0);
        if (turn) orbit.rotate(Math.sign(turn) * 2.1 * dt, 0);
      }
      orbit.tick(dt);
      active3d = v3.ready(mode3d) ? mode3d : null;
      floorAhead(now);
      if (CAM3D_MORE_LIVE) {
        if (active3d !== shown3d) setCam3dMode((shown3d = active3d));
        /* mouse look lets go when it no longer applies (another view, the menu, chat, the end) */
        if (mouseLook.locked && !lookWanted()) lookFree();
      }
      if (active3d) {
        let vm: View3DMode = slow < 1 && active3d !== 'top' ? 'tilted' : active3d;
        let follow3 = followBall, head3 = heading.angle;
        let tiltMove: ReturnType<typeof finaleTilt> | null = null;
        /* The finale in your view (CAM3D_MORE_LIVE): chase stays chase on the capper, first person watches in chase, manual
           keeps its orbit, tilted pushes in slowly on the capper with a gentle orbit (game/view3d/cam3dMore.ts) */
        if (CAM3D_MORE_LIVE && slow < 1 && fin) {
          vm = finaleMode(active3d);
          const cb = lastCap ? lastBalls.get(lastCap.id) : undefined;
          if (cb) follow3 = cb;
          if (vm === 'chase') head3 = finHeading.angle;
          if (vm === 'tilted') tiltMove = finaleTilt(now - fin.start, FIN_HOLD, FIN_MS);
        }
        const cp = camParams(s, vm, client.map, spectating ? 0 : client.me?.team ?? 0);
        if (tiltMove) {
          cp.yaw += tiltMove.dYaw;
          cp.pitch += tiltMove.dPitch;
          cp.camZoom *= tiltMove.zoom;
        }
        /* (mouse look holding the mouse: its tilt, and no look-around on top) */
        if (mouseLook.locked && vm === active3d) {
          cp.lookYaw = 0;
          cp.lookPitch = mouseLook.pitch;
        }
        /* a held tilt (lookTilt, cam3dMore.ts): third person sits at the preset's elevation, the free camera's orbit at
           its pitch; mouse look's own tilt follows, so going back to Free carries on from there */
        const tiltAt = vm === active3d ? lookTiltAngle(s, active3d) : null;
        if (tiltAt != null && vm === 'chase') {
          cp.lookPitch = chaseLookPitch(tiltAt, cp.chaseDist, cp.chaseUp);
          if (mouseLook.locked) mouseLook.pitch = Math.max(LOOK_PITCH_MIN, Math.min(LOOK_PITCH_MAX, cp.lookPitch));
        } else if (tiltAt != null && vm === 'manual') {
          orbit.pitch = tiltAt;
          cp.pitch = tiltAt;
        }
        v3.frame(din, dt * slow, {
          mode: vm, map: client.map, follow: follow3, heading: head3, spectating, zoom: wantZoom(),
          overview: renderer.showOverview || renderer.intro, quality: quality3d(s.quality), trim: renderer.fxTrim, fast: !!s.fastMode,
          ...cp,
        });
      } else renderer.draw(din, dt * slow);
      /* join-count: each number of a takeover's 3 2 1 as it comes due, over the ball (2D and 3D: the powerup word) */
      if (takeCounts.size) takeCounts.frame(client.serverTickNow(performance.now()), (id, d) => renderer.puWord(id, String(d), '#ffffff'));
      mini2d?.frame({ client, din, renderer, follow: followBall, spectating, in2d: !active3d, pref: s.minimap, size: s.minimapSize });
      whatsThis?.frame(now, din, client.map);
      if (FRAME_TIMES) {}
    };
    /* frame-time watch: over ~1.5 s, slow frames switch the extras off; a long smooth stretch brings them back */
    let slowMs = 0, fastMs = 0, prevFrame = performance.now(), downgrades = 0;
    /* (shared/clientPerfLive.ts AUTO_OLD_OFF: the first Auto's steps below run only without AUTO2, whose tick sets the
       quality every frame and put them back a frame later: a one-frame flicker) */
    const oldAuto = !(AUTO_OLD_OFF && AUTO2);
    /* the Fast mode offer: frame time (smoothed) over 25 ms for about 10 s of a game, once per visit, never again once
       closed */
    let ftAvg = 16, slowFor = 0;
    /* the frame rate suggestion (polish batch): each second's frame rate over the last 6 s; seconds of a game that
       were slow (under 45 fps on average) or unsteady (big swings or a run of hitches) */
    const fpsHist: number[] = [];
    let secAt = performance.now(), secN = 0, badSecs = 0;
    /* the picture Auto last told you about ('' until the first frame sets it, so the start says nothing) */
    let autoSaid = { q: '' as string, trim: false };
    /* AUTO2 (shared/clientPerfLive.ts; game/autoNotch.ts): the notch, the frames of the last 3 s, the step being
       measured, the hold after a notch that gained nothing, and the smooth stretch toward a step back up */
    let notch = 0, stepAt = 0, smoothMs = 0, holdDown = false, autoAt = 0;
    let measuring: { dir: 1 | -1; before: number; from: number } | null = null;
    /* (AUTO_SKIP_NOOP) the notch a step down from which gained nothing, and how many steps the next try from it takes */
    let flatFrom = -1, flatSpan = 1;
    const ftWin: number[] = [], ftAt: number[] = [];
    const applyNotch = (n: number, silent = false) => {
      n = Math.max(0, Math.min(AUTO_MAX, n));
      const was = notch;
      notch = n;
      const f = autoFlags(n);
      const a = renderer.auto;
      a.splats = f.splats; a.particles = f.particles; a.flairs = f.flairs; a.banners = f.banners; a.glows = f.glows; a.shadows = f.shadows; a.labels = f.labels; a.backdrop = f.backdrop;
      a.nofx = f.nofx; a.pagefx = f.pagefx; a.detail = f.detail; a.flags = !!f.flags; a.pieces = !!f.pieces;
      renderer.setFast(!!getSettings().fastMode || f.shadows);
      renderer.setAutoPixels(f.pixels);
      renderer.setAutoScale(f.scale);
      setCanvasFx(f.nofx);
      setPageFx(f.pagefx, !!f.blur && !f.pagefx);
      autoNotch.set(autoLine(n));
      hudT.set({ trim: renderer.fxTrim || f.banners });
      if ((viewSettings(getSettings()).quality ?? 'auto') === 'auto') saveNotch(n);
      /* (a quiet note under the corner, not a toast: AutoNote) */
      if (!silent && was !== n) noteAutoStep(n > was, !n);
    };
    /* the frame-time p95 of the last 3 s, ms */
    const p95Now = (now: number) => {
      while (ftAt.length && ftAt[0] < now - 3000) { ftAt.shift(); ftWin.shift(); }
      if (ftWin.length < 10) return 0;
      const v = ftWin.slice().sort((x, y) => x - y);
      return v[Math.min(v.length - 1, Math.floor(v.length * 0.95))];
    };
    /* once a second: step, measure, hold, step back */
    const auto2Tick = (q: string, now: number, inGame: boolean) => {
      if (q !== 'auto') {
        if (notch) applyNotch(0, true);
        renderer.setQuality(q as 'high' | 'medium' | 'low');
        renderer.fxTrim = false;
        return;
      }
      if (renderer.quality !== 'high') renderer.setQuality('high');
      renderer.fxTrim = false;
      /* (called every frame with the rest of the frame watch: the controller itself runs once a second) */
      if (now - autoAt < 1000) return;
      const dtAuto = autoAt ? Math.min(2000, now - autoAt) : 1000;
      autoAt = now;
      if (!inGame || client.end || document.hidden) return;
      /* (a full 3 s window first: a game's first seconds stutter while it loads, and the old Auto waited them out too) */
      const p95 = ftAt.length && ftAt[0] <= now - 2500 ? p95Now(now) : 0;
      if (!p95) return;
      const fps95 = 1000 / p95;
      if (measuring) {
        if (now - stepAt < 3000) return;
        const gain = measuring.before - p95;
        if (measuring.dir < 0) {
          /* a notch that gained under a millisecond: no further benefit, back up a notch and hold */
          /* (AUTO_SKIP_NOOP: back to where the step began, past any step that did nothing here) */
          if (gain < 1) {
            applyNotch(AUTO_SKIP_NOOP ? measuring.from : notch - 1, true);
            holdDown = true;
            /* (the next try from here, when it's still under 50 fps, goes a step further each time, so a step that
               doesn't help here can't stop the ones after it from being tried) */
            if (AUTO_SKIP_NOOP) {
              flatSpan = flatFrom === measuring.from ? flatSpan + 1 : 2;
              flatFrom = measuring.from;
            }
          } else flatFrom = -1;
        } else if (fps95 < 58) {
          applyNotch(AUTO_SKIP_NOOP ? measuring.from : notch + 1, true);
          smoothMs = 0;
        }
        measuring = null;
        stepAt = now;
        return;
      }
      if (fps95 < 58) {
        smoothMs = 0;
        if (holdDown && fps95 < 50) holdDown = false;
        if (!holdDown && notch < AUTO_MAX && now - stepAt >= 3000) {
          measuring = { dir: -1, before: p95, from: notch };
          stepAt = now;
          let to = notch + 1;
          if (AUTO_SKIP_NOOP) { to = notch; for (let k = flatFrom === notch ? flatSpan : 1; k > 0; k--) to = autoStep(to, 1); }
          applyNotch(to);
        }
      } else {
        smoothMs += dtAuto;
        if (smoothMs >= 20000 && notch > 0) {
          measuring = { dir: 1, before: p95, from: notch };
          stepAt = now;
          smoothMs = 0;
          holdDown = false;
          applyNotch(AUTO_SKIP_NOOP ? autoStep(notch, -1) : notch - 1);
        }
      }
    };
    /* AUTO3 (shared/clientPerfLive.ts; game/autoNotch.ts): the steps on (in the order they went on), what each bought here
       before, the step being measured, the frames of the last 16 s for the stutter count */
    /* (a map's best view: the steps remembered before this game puts any on, game/view3d/viewLow.ts) */
    viewLowStart();
    const memo3 = loadAuto3();
    let on3: AutoStep[] = [], order3: readonly AutoStep[] | null = null;
    /* (netauto, shared/clientPerfLive.ts AUTO_LIGHT) prediction's ms (client.predMs) once a second, the last 16 s: its share
       of the wall time says whether prediction is what can't keep up (predHeavy); the Light step only then */
    const predAt: number[] = [], predV: number[] = [];
    const predNote = (now: number) => {
      predAt.push(now);
      predV.push(client.predMs);
      while (predAt.length && predAt[0] < now - 16000) { predAt.shift(); predV.shift(); }
    };
    const predShare = (now: number) => {
      const i = predAt.findIndex((t) => t >= now - 15500);
      if (i < 0 || now - predAt[i] < 10000) return 0;
      return (client.predMs - predV[i]) / (now - predAt[i]);
    };
    const predHeavy = (now: number) => predShare(now) >= AUTO_LIGHT_PRED;
    const autoNet = () => (getSettings().netcode ?? 'auto') === 'auto';
    const lightOk = (now: number) => AUTO_LIGHT && LIGHT_NET_ON && autoNet() && predHeavy(now);
    /* (netauto2) a device the slow-start class marks slow (shared/clientPerfLive.ts slowDevice: 4 or fewer cores or 4 GB
       or less) or drawn in software, prediction far over the line: Light before the drawing steps left */
    /* (AUTO_LIGHT_ANY) any computer whose prediction takes over a third of the time: replays spiralling, Light first */
    const lightEarly = (now: number) => lightOk(now) && (((slowDevice() || softwareCanvas()) && predShare(now) >= AUTO_LIGHT_EARLY) || (AUTO_LIGHT_ANY && predShare(now) >= AUTO_LIGHT_ANY_SHARE));
    let meas3: { dir: 1 | -1; step: AutoStep; at: number; p95: number; miss: number } | null = null;
    let pageFxSet = false;
    /* (PROBE_START) started a few steps in without a probe: step up after PROBE_UP_MS smooth instead of 60 s */
    let prov3 = false;
    const f16t: number[] = [], f16v: number[] = [];
    /* the crowd's steps drawn on top of the device's own, at Low quality, while a crowd is in
       view on a slow computer (render.ts crowd, autoNotch.ts crowdSteps): never saved as the device's steps, gone with
       the crowd */
    let crowd3: AutoStep[] = [];
    /* (FPS_FLOOR, game/autoNotch.ts floorOrder) the 50 fps floor's steps, drawn on top of Auto's and the crowd's (each once) */
    let keep3: AutoStep[] = [];
    /* (the floor's page steps, no page effects and no page blur, that this game's own frames asked for: only these reach
       the document. Its start (a software canvas's, the device's record) and a known cost's steps are taken before any
       frame is measured and are the canvas's alone, so the page keeps the effects its quality has until the game itself
       falls under the floor; view-fade-e2e, fx-soft-e2e) */
    let keepPage: AutoStep[] = [];
    const pageStep = (s: AutoStep) => s === 'pagefx' || s === 'blur';
    const drawnOf = (on: AutoStep[]) => withCrowd(withCrowd(on, crowd3), keep3);
    const pageOf = (on: AutoStep[]) => withCrowd(withCrowd(on, crowd3), keep3.filter((s) => !pageStep(s) || keepPage.includes(s)));
    const applySteps = (on: AutoStep[], silent = false) => {
      const was = drawnOf(on3).length;
      on3 = on;
      const drawn = drawnOf(on);
      const f = stepFlags(drawn);
      const a = renderer.auto;
      a.splats = f.splats; a.particles = f.particles; a.flairs = f.flairs; a.banners = f.banners; a.glows = f.glows; a.shadows = f.shadows; a.labels = f.labels; a.backdrop = f.backdrop;
      a.nofx = f.nofx; a.pagefx = f.pagefx; a.detail = f.detail; a.flags = !!f.flags; a.pieces = !!f.pieces; a.edges = !!f.edges;
      renderer.setFast(!!getSettings().fastMode || f.shadows);
      renderer.setAutoPixels(f.pixels);
      renderer.setAutoScale(f.scale);
      setCanvasFx(f.nofx);
      const fp = keep3.some((s) => pageStep(s) && !keepPage.includes(s)) ? stepFlags(pageOf(on)) : f;
      setPageFx(fp.pagefx, !!fp.blur && !fp.pagefx);
      /* (netauto: Automatic's Light, handed over in the client) */
      client.setAutoLight(AUTO_LIGHT && !!f.light && autoNet());
      /* (FPS_FLOOR: under a quality picked by hand the floor's steps are not Auto's: no Auto line, no note) */
      const isAuto = (viewSettings(getSettings()).quality ?? 'auto') === 'auto';
      autoNotch.set(isAuto ? stepsLine(drawn) : '');
      hudT.set({ trim: renderer.fxTrim || f.banners });
      memo3.on = on;
      if (isAuto) saveAuto3(memo3);
      if (!silent && isAuto && was !== drawn.length) noteAutoStep(drawn.length > was, !drawn.length);
    };
    /* (CROWD_AUTO) once a second on Auto: the crowd's steps on or off as the renderer's crowd says (its own lines and wait,
       sceneBudget.ts CrowdGate), on a slow computer only; the frames around the change are left out of Auto's counts */
    const crowdTick = (now: number) => {
      const want = CROWD_AUTO && renderer.crowd && (slowDevice() || softwareCanvas()) ? crowdSteps(order3 ?? AUTO3_ORDER[autoClass(softwareCanvas())]) : [];
      if (want.join() === crowd3.join()) return;
      crowd3 = want;
      autoQuiet(3000, now);
      applySteps(on3);
    };
    /* (FPS_FLOOR) the 50 fps floor, once a second while a game is live (game/autoNotch.ts "The 50 fps floor"): the frames of
       the last 2.5 s since the last change's first 0.8 s (its own hitch, a resize), one-offs left out (a 50 Hz screen
       keeping up is judged against its own rate: autoNotch.ts floorFor); the order for this machine class; the steps on;
       the smooth stretch, the wait before a step back up (doubled after a try that fell under), the try. */
    let fpsFloorAt = 0, floorStepAt = 0, floorSmooth = 0, floorWait = FLOOR_UP_MS, floorQ = '', floorUnder = 0;
    let floorOrd: AutoStep[] | null = null, floorTry: { step: AutoStep; at: number; warm?: boolean } | null = null;
    /* (benches, a dev build: window.__TB_FLOOR_PIN = n holds the floor at its first n steps, scripts/bench/client-ab.mjs) */
    const floorPin = import.meta.env.DEV ? (window as unknown as { __TB_FLOOR_PIN?: number }).__TB_FLOOR_PIN : undefined;
    /* (FLOOR_AHEAD) the known costs on now (game/autoNotch.ts floorEvKey: '' none) and the level before they came */
    let evKey = '', evBase = -1, bigSt = { on: false, lowSince: 0 }, d3On = false, d3Since = 0;
    /* (FLOOR_WARM) the game's first seconds: the warm steps on top of the level (never saved as it), and when play's first
       FLOOR_WARM_MS end (0: not in play yet) */
    let warmN = 0, warmEnd = 0;
    /* (FLOOR_AIM) when the aim starts (0: play not seen yet since the quality was picked) and since when under it */
    let aimFrom = 0, aimUnder = 0;
    const setKeep = (k: AutoStep[], q: string, measured = false) => {
      const asked = measured ? k.filter((s) => pageStep(s) && !keep3.includes(s)) : [];
      keep3 = k;
      keepPage = [...keepPage, ...asked].filter((s) => k.includes(s));
      applySteps(on3, true);
      /* (FLOOR_AHEAD: a level reached while a known cost is on is that cost's record, not the quality's) */
      if (q && FLOOR_AHEAD && evKey) saveFloorEv(evKey, Math.max(0, k.length - warmN));
      else if (q) saveFloor(q, Math.max(0, k.length - warmN));
      if (import.meta.env.DEV) (window as unknown as { __tbFloor?: unknown }).__tbFloor = { on: k.slice(), q, page: keepPage.slice() };
    };
    const floorTick = (q: string, now: number, inGame: boolean) => {
      if (!FPS_FLOOR || !AUTO3) return;
      if (now - fpsFloorAt < 1000) return;
      fpsFloorAt = now;
      floorOrd ??= floorOrder(autoClass(softwareCanvas()));
      /* (a quality picked anew: its own record, one step up from where it settled) */
      if (q !== floorQ) {
        floorQ = q;
        floorUnder = 0;
        const pin = typeof floorPin === 'number';
        floorStepAt = now;
        floorSmooth = now;
        floorTry = null;
        /* (FLOOR_AHEAD: where this device settled, or a software canvas's start, and at least what the known costs on
           now need; before, one step up from the record) */
        const n0 = FLOOR_AHEAD ? Math.max(floorStart(softwareCanvas(), loadFloorRec(q)), evKey ? floorEventSteps(evKey.split('+') as FloorEvent[], softwareCanvas(), loadFloorEv()) : 0) : Math.max(0, loadFloor(q) - 1);
        /* (FLOOR_WARM: a device that needs the floor starts a few steps further down for its first seconds of play) */
        warmN = FLOOR_WARM && !pin ? floorWarm(floorOrd, softwareCanvas(), n0) : 0;
        warmEnd = 0;
        aimFrom = 0;
        aimUnder = 0;
        setKeep(floorOrd.slice(0, pin ? floorPin : n0 + warmN), pin || (FLOOR_AHEAD && evKey) ? '' : q);
        return;
      }
      if (typeof floorPin === 'number' || !inGame || client.end || document.hidden || frameRate.half) return;
      if (warmN) warmEnd ||= now + FLOOR_WARM_MS;
      const t0 = Math.max(now - 2500, floorStepAt + 800);
      const v: number[] = [];
      for (let i = 0; i < f16t.length; i++) if (f16t[i] >= t0 && !(AUTO_CALM && inQuiet(f16t[i]))) v.push(f16v[i]);
      if (!floorEnough(v)) return;
      const w = floorJudge(v);
      const line = floorFor(w), upLine = floorUpFor(w);
      /* (FLOOR_AIM, game/autoNotch.ts floorAimed: from FLOOR_AIM_AFTER_MS of play, under 57 for 6 s takes one more step) */
      aimFrom ||= now + FLOOR_AIM_AFTER_MS;
      const aimOn = FLOOR_AIM && now >= aimFrom;
      if (aimOn && w.fps < floorAimFor(w)) aimUnder ||= now;
      else aimUnder = 0;
      const aimed = aimOn && floorAimed(w, aimUnder, !!floorTry, now);
      if (aimed) aimUnder = 0;
      /* (FLOOR_WARM) play's first seconds over: the warm steps off one at a time while the frames have headroom, each a
         try that comes back on if the frames fall under (all of them off together fell from 59 to 28 fps on a software
         canvas: the size steps); without headroom, or once a try fell under, the rest stay as the floor's own (saved from
         the next change on) and come off as before */
      if (warmN && now >= warmEnd && !floorTry) {
        if (w.fps >= upLine) {
          floorTry = { step: keep3[keep3.length - 1], at: now, warm: true };
          warmN -= 1;
          floorStepAt = now;
          floorSmooth = now;
          setKeep(keep3.slice(0, -1), q);
          return;
        }
        warmN = 0;
      }
      if (w.fps < line || aimed) {
        floorSmooth = now;
        floorUnder ||= now;
        /* (a step back up that fell under: on again, and a longer wait) */
        if (floorTry) {
          const back = floorTry.step;
          /* (a warm step that fell under: it and the warm steps left are the floor's own now) */
          if (floorTry.warm) warmN = 0;
          floorTry = null;
          floorWait = Math.min(FLOOR_UP_MAX_MS, floorWait * 2);
          floorStepAt = now;
          setKeep([...keep3, back], q, true);
          return;
        }
        if (now - floorStepAt < 2000) return;
        /* (on Auto, Auto's own steps first while it has any left or one waiting, but for FLOOR_AUTO_GRACE_MS at most:
           Auto steps once per two 15 s windows, so a box at 45 fps waited minutes for it, ff-after soft 4x Auto; FLOOR_AHEAD:
           no wait in a room known to be big, whose cost is known before it is measured) */
        if (q === 'auto' && !(FLOOR_AHEAD && bigSt.on) && now - floorUnder < FLOOR_AUTO_GRACE_MS && (meas3 || pend3 || nextStep(drawnOf(on3), memo3, order3 ?? AUTO3_ORDER[autoClass(softwareCanvas())], false, false, !!active3d))) return;
        const have = drawnOf(on3);
        const next = floorOrd.filter((k) => !have.includes(k)).slice(0, floorTake(w.fps));
        if (!next.length) return;
        floorStepAt = now;
        setKeep([...keep3, ...next], q, true);
        return;
      }
      floorUnder = 0;
      /* (a try that held 5 s: kept, and the wait back to its first length) */
      if (floorTry && now - floorTry.at >= 5000) {
        floorTry = null;
        floorWait = FLOOR_UP_MS;
      }
      if (w.fps < upLine) floorSmooth = now;
      else if (!floorTry && keep3.length && now - floorSmooth >= floorWait && now - floorStepAt >= floorWait) {
        floorTry = { step: keep3[keep3.length - 1], at: now };
        floorStepAt = now;
        setKeep(keep3.slice(0, -1), q);
      }
    };
    /* (FLOOR_AHEAD) every frame, before it is drawn: a big room (players and watchers, in and out with hysteresis:
       autoNotch.ts bigRoomNext) and the 3D view (out after FLOOR_EV_HOLD_MS in 2D); a cost coming on steps the floor down
       to that cost's level at once (never up), its end brings back the level before it */
    floorAhead = (now: number) => {
      if (!FLOOR_AHEAD || !FPS_FLOOR || !AUTO3 || typeof floorPin === 'number' || !floorOrd || !floorQ) return;
      bigSt = bigRoomNext(bigSt, client.players.size, now);
      if (active3d) (d3On = true), (d3Since = 0);
      else if (d3On) {
        d3Since ||= now;
        if (now - d3Since >= FLOOR_EV_HOLD_MS) (d3On = false), (d3Since = 0);
      }
      const ev: FloorEvent[] = [];
      if (bigSt.on) ev.push('big');
      if (d3On) ev.push('3d');
      const k = floorEvKey(ev);
      if (k === evKey) return;
      const adding = ev.length > (evKey ? evKey.split('+').length : 0);
      /* (FLOOR_WARM: the levels without the warm steps, which stay on top of a known cost's level till play's first seconds end) */
      const have = keep3.length - warmN;
      if (!evKey) evBase = have;
      evKey = k;
      const want = k ? Math.max(evBase, floorEventSteps(ev, softwareCanvas(), loadFloorEv())) : Math.max(0, evBase);
      if (!k) evBase = -1;
      const base = adding ? Math.max(have, want) : want;
      const n = Math.min(floorOrd.length, base + warmN);
      warmN = Math.max(0, n - base);
      if (n === keep3.length) return;
      floorStepAt = now;
      floorSmooth = now;
      floorTry = null;
      setKeep(floorOrd.slice(0, n), '');
    };
    
    /* (tests: a dev build can set Auto's steps, scripts/bugs-ui-2-e2e.mjs) */
    if (import.meta.env.DEV) (window as unknown as { __tbAutoSteps?: (on: AutoStep[]) => void }).__tbAutoSteps = (on) => applySteps(on);
    /* the frame-time p95 (ms) and the frames over 1.5x the display interval (the window's median interval), a minute,
       for the frames in [t0, t1) (AUTO_CALM: but those in a one-off moment, autoNotch.ts inQuiet; n: how many counted) */
    const window3 = (t0: number, t1: number, least = 10) => {
      const v: number[] = [];
      for (let i = 0; i < f16t.length; i++) if (f16t[i] >= t0 && f16t[i] < t1 && !(AUTO_CALM && inQuiet(f16t[i]))) v.push(f16v[i]);
      if (v.length < least) return null;
      /* (AUTO_CALM: a minute's worth of the time those frames took, so leaving frames out doesn't thin the count) */
      /* (game/autoNotch.ts judgeFrames; AUTO_HZ_FLOOR: a miss judged against 60 fps' interval at the least) */
      return judgeFrames(v, AUTO_CALM ? v.reduce((a, x) => a + x, 0) : t1 - t0);
    };
    /* (AUTO_CALM) a window's frames over the line: p95 under 58 fps, or the missed frames (as a minute's worth of the
       frames it counted) over MISS_LINE */
    const bad3 = badFrames;
    /* (AUTO_CALM) a step waiting for a calm moment, the smooth stretch since the last bad window, how long a smooth stretch
       has to be before a step back up (doubled after a try that stuttered, up to 5 min), the game's phase last tick */
    let pend3: { dir: 1 | -1; step: AutoStep; p95: number; miss: number } | null = null;
    let smooth3 = performance.now(), upWait3 = 60000, phase3 = '', map3: unknown = null;
    if (AUTO_CALM) autoQuiet(3000);
    /* calm: your ball popped (waiting to come back), just back, the countdown, or 2 s since anything happened in play
       with no one-off going on and no flag on you */
    const calm3 = (now: number) => {
      const me = lastBalls.get(client.you);
      const phase = client.state.phase;
      if (phase === 'countdown' || phase === 'warmup') return true;
      if (!me || !(me.flags & BF_ALIVE) || now - autoCalm.myPopAt < 1500) return true;
      if (now - autoCalm.mySpawnAt < 1000) return true;
      return now - autoCalm.lastPlay > 2000 && !inQuiet(now) && !(me.flags & (BF_RED_FLAG | BF_BLUE_FLAG | BF_NEUTRAL_FLAG));
    };
    /* (AUTO_CALM) once a second. Down: two 15 s windows in a row over the line (one-offs left out, the newer one not in
       one), both after the last step; the step then waits for a calm moment. Up: a smooth stretch of upWait3 (60 s at
       first), then the last step goes back off at a calm moment; kept if the next window is smooth, else on again and
       the wait doubles. A new game starts one step up from where the last one ended. Each step measured as before. */
    const auto3CalmTick = (q: string, now: number, inGame: boolean) => {
      if (q !== 'auto') {
        if (on3.length || crowd3.length) {
          crowd3 = [];
          applySteps([], true);
        }
        renderer.setQuality(q as 'high' | 'medium' | 'low');
        renderer.fxTrim = false;
        floorTick(q, now, inGame);
        return;
      }
      floorTick(q, now, inGame);
      /* (CROWD_AUTO: a slow computer in a crowd is drawn at Low with the crowd's steps; High again once it ends) */
      const aq = crowd3.length ? 'low' : 'high';
      if (renderer.quality !== aq) renderer.setQuality(aq);
      renderer.fxTrim = false;
      if (now - autoAt < 1000) return;
      autoAt = now;
      /* a new map, or a new game after the end: a few seconds left out, and one step up to begin with */
      const phase = client.state.phase;
      if (client.map !== map3) { map3 = client.map; autoQuiet(3000, now); }
      if (phase3 === 'ended' && phase !== 'ended') {
        autoQuiet(3000, now);
        if (on3.length && !meas3) {
          const step = on3[on3.length - 1];
          meas3 = { dir: -1, step, at: now, p95: 0, miss: 0 };
          stepAt = now;
          smooth3 = now;
          pend3 = null;
          applySteps(on3.slice(0, -1));
        }
      }
      phase3 = phase;
      if (!inGame || client.end || document.hidden) return;
      order3 ??= AUTO3_ORDER[autoClass(softwareCanvas())];
      crowdTick(now);
      if (meas3) {
        /* (1 to 6 s after, one-offs left out; up to 15 s to find enough frames) */
        if (now - meas3.at < 6000) return;
        const after = window3(meas3.at + 1000, now, now - meas3.at < 15000 ? 120 : 10);
        if (!after) return;
        const m = meas3;
        meas3 = null;
        stepAt = now;
        if (m.dir > 0) {
          const helped = stepHelped(m.p95 - after.p95, m.miss, after.miss);
          memo3.gains[m.step] = { ms: Math.round((m.p95 - after.p95) * 10) / 10, missB: Math.round(m.miss), missA: Math.round(after.miss), ok: helped, at: Date.now() };
          /* (AUTO_FLOOR: one of the userscript's steps stays while the game is still slow) */
          if (!helped && !(isFloorStep(m.step) && bad3(after))) applySteps(on3.filter((k) => k !== m.step), true);
          else saveAuto3(memo3);
          smooth3 = now;
        } else if (bad3(after)) {
          /* (a step back up that stuttered: on again, and a longer wait before the next try) */
          applySteps([...on3, m.step], true);
          upWait3 = Math.min(300000, upWait3 * 2);
          smooth3 = now;
          prov3 = false;
        } else upWait3 = prov3 ? PROBE_UP_MS : 60000;
        return;
      }
      const wA = window3(now - 15000, now, 120), wB = window3(now - 30000, now - 15000, 120);
      if (!wA) return;
      const badA = bad3(wA);
      if (badA) smooth3 = now;
      /* (PROBE_START) the first bad window ends the quick climb: from then on the usual waits */
      if (badA && prov3) {
        prov3 = false;
        upWait3 = 60000;
      }
      if (prov3 && upWait3 > PROBE_UP_MS) upWait3 = PROBE_UP_MS;
      if (pend3) {
        /* (the reason went away while it waited: dropped) */
        if (pend3.dir > 0 ? !badA : badA) pend3 = null;
        else if (calm3(now)) {
          const p = pend3;
          pend3 = null;
          meas3 = { dir: p.dir, step: p.step, at: now, p95: p.p95, miss: p.miss };
          stepAt = now;
          applySteps(p.dir > 0 ? [...on3, p.step] : on3.filter((k) => k !== p.step));
        }
        return;
      }
      /* (AUTO_FAST: a computer far behind, over a fifth of the last 5 s of frames past 20 ms, one-offs left out, steps
         again 6 s after the last step's measurement instead of after two slow 15 s windows and 30 s) */
      const wF = AUTO_FAST ? window3(now - 5000, now, 40) : null;
      const fast = !!wF && wF.slow > AUTO_FAST_SHARE && now - stepAt >= 6000;
      /* (CROWD_AUTO: in a crowd, one slow window and 6 s since the last step, render.ts crowd) */
      const crowdFast = CROWD_AUTO && renderer.crowd && badA && now - stepAt >= 6000;
      const slow2 = badA && bad3(wB) && now - stepAt >= 30000;
      if ((slow2 || fast || crowdFast) && !inQuiet(now) && !frameRate.qualityHold) {
        /* (a step the crowd's steps already draw is passed over) */
        const step = nextStep(withCrowd(on3, crowd3), memo3, order3, lightOk(now), lightEarly(now), !!active3d);
        /* (AUTO_FAST takes drawing steps only: the Light netcode keeps the two-window rule) */
        if (step && (slow2 || step !== 'light')) pend3 = { dir: 1, step, p95: wA.p95, miss: wA.miss };
        return;
      }
      if (on3.length && !badA && now - smooth3 >= upWait3 && now - stepAt >= upWait3) pend3 = { dir: -1, step: on3[on3.length - 1], p95: wA.p95, miss: wA.miss };
    };
    /* once a second: step down on a breach (p95 under 58 fps, or stutter over the line), measure a step 1 to 6 s after
       it (the first second holds the step's own hitch, a resize), keep it or put it back, step back up after 20 smooth
       seconds */
    const auto3Tick = (q: string, now: number, inGame: boolean) => {
      if (q !== 'auto') {
        if (on3.length) applySteps([], true);
        renderer.setQuality(q as 'high' | 'medium' | 'low');
        renderer.fxTrim = false;
        floorTick(q, now, inGame);
        return;
      }
      floorTick(q, now, inGame);
      if (renderer.quality !== 'high') renderer.setQuality('high');
      renderer.fxTrim = false;
      if (now - autoAt < 1000) return;
      const dtAuto = autoAt ? Math.min(2000, now - autoAt) : 1000;
      autoAt = now;
      if (!inGame || client.end || document.hidden) return;
      order3 ??= AUTO3_ORDER[autoClass(softwareCanvas())];
      if (meas3) {
        if (now - meas3.at < 6000) return;
        const after = window3(meas3.at + 1000, now);
        if (!after) return;
        const m = meas3;
        meas3 = null;
        stepAt = now;
        if (m.dir > 0) {
          const helped = stepHelped(m.p95 - after.p95, m.miss, after.miss);
          memo3.gains[m.step] = { ms: Math.round((m.p95 - after.p95) * 10) / 10, missB: Math.round(m.miss), missA: Math.round(after.miss), ok: helped, at: Date.now() };
          /* (a step that bought nothing goes back off; the next breach tries the next step, no hold; AUTO_FLOOR: one of the
             userscript's steps stays while the game is still slow) */
          if (!helped && !(isFloorStep(m.step) && (after.p95 > 1000 / 58 || after.miss > MISS_LINE))) applySteps(on3.filter((k) => k !== m.step), true);
          else saveAuto3(memo3);
        } else if (after.p95 > 1000 / 58 || after.miss > MISS_LINE) {
          /* (back up made it stutter again: the step goes back on) */
          applySteps([...on3, m.step], true);
          smoothMs = 0;
        }
        return;
      }
      const w = window3(now - 3000, now), w15 = f16t.length && f16t[0] <= now - 14000 ? window3(now - 15000, now) : null;
      if (!w || f16t[0] > now - 2500) return;
      const breach = w.p95 > 1000 / 58 || (!!w15 && w15.miss > MISS_LINE);
      if (breach) {
        smoothMs = 0;
        if (now - stepAt < 3000) return;
        const step = nextStep(on3, memo3, order3, lightOk(now), lightEarly(now), !!active3d);
        if (!step) return;
        meas3 = { dir: 1, step, at: now, p95: w.p95, miss: window3(now - 6000, now)?.miss ?? w.miss };
        stepAt = now;
        applySteps([...on3, step]);
      } else {
        smoothMs += dtAuto;
        if (smoothMs >= 20000 && on3.length) {
          const step = on3[on3.length - 1];
          meas3 = { dir: -1, step, at: now, p95: w.p95, miss: w.miss };
          stepAt = now;
          smoothMs = 0;
          applySteps(on3.slice(0, -1));
        }
      }
    };
    if (AUTO3 && AUTO2 && (viewSettings(getSettings()).quality ?? 'auto') === 'auto') {
      /* the steps this device settled on last time, or the first two of its order on a slow device (SLOW_START) */
      renderer.fxTrim = false;
      /* (AUTO_CALM: a new visit starts one step up from where the last one ended, as a new game does) */
      /* (AUTO_SOFT: a canvas drawn in software starts with the plain backdrop, autoNotch.ts softStart) */
      const soft0 = !memo3.on.length && softwareCanvas() && autoClass(true) === 'soft' ? softStart(memo3, SLOW_START && slowDevice()) : [];
      /* (PROBE_START, lib/perfProbe.ts) a first game here: where the drawing probe says (High, a few steps in, Low's steps);
         no probe yet: a few steps in, stepping up quickly while the frames stay fast (prov3) */
      const ord = [...AUTO3_ORDER[autoClass(softwareCanvas())]].filter((k) => k !== 'pixels' || (window.devicePixelRatio || 1) >= 2);
      const pr = PROBE_START && !memo3.on.length ? probeResult() : null;
      if (PROBE_START && !memo3.on.length && !pr) prov3 = true;
      /* (no probe: the canvas's own steps only; the page's effects, blur and canvas filters stay, as the HUD's cues need them) */
      const canvasOnly = ord.filter((k) => k !== 'pagefx' && k !== 'blur' && k !== 'nofx' && k !== 'backdrop' && !k.startsWith('size'));
      const probed = !PROBE_START || memo3.on.length ? null : !pr ? canvasOnly.slice(0, PROBE_MID_STEPS) : pr.pick === 'high' ? [] : pr.pick === 'mid' ? ord.slice(0, PROBE_MID_STEPS) : ord.filter((k) => !k.startsWith('size'));
      const first = memo3.on.length ? (AUTO_CALM ? visitSteps(memo3, autoNet()) : memo3.on) : probed ? (soft0.length && !probed.length ? soft0 : probed) : soft0.length ? soft0 : SLOW_START && slowDevice() ? ord.slice(0, 2) : [];
      /* (a visit one step up from a single step starts at full: applied too, so the device's record says so and not its last step) */
      if (first.length || memo3.on.length) applySteps(first, true);
    } else if (AUTO2 && (viewSettings(getSettings()).quality ?? 'auto') === 'auto') {
      /* the notch this device settled on last time, or one step in on a slow device (SLOW_START), from the first frame */
      renderer.fxTrim = false;
      const first = savedNotch() || (SLOW_START && slowDevice() ? 4 : 0);
      if (first) applyNotch(first, true);
    }
    /* (FLOOR_AHEAD) the floor's level picked now, before the first frame of the game, not at the first tick; after Auto's
       start above, since setKeep redraws through applySteps, which writes Auto's steps to the device's record: before
       them it wrote none, and every visit on Auto lost what Auto had learned here (Light that helped too; net-auto-e2e,
       fx-soft-e2e) */
    if (FLOOR_AHEAD) floorTick(viewSettings(getSettings()).quality ?? 'auto', performance.now(), false);
    /* "Auto: try full quality now" (ui/qualityBadge.tsx): back to no steps at once */
    const unFull = autoFullAsk.subscribe(() => {
      if (AUTO3 && AUTO2) applySteps([]);
      else applyNotch(0);
    });
    /* this game's frames for the hosting class (lib/hostScore.ts): kept when the game ends or the page closes */
    const tally = new FrameTally();
    let tallied = false;
    const keepTally = () => recordGame({ ...tally.take(), hosting: !!hosted?.hosting, group: hosted?.hosting?.group });
    /* the frames held under a covering lobby (lib/drawHold.ts): a few frames drawn first (the map and its pieces in),
       then none; a new map or a resize draws a few again */
    let heldN = 0, heldMap: unknown = null;
    const frame = (now: number) => {
      /* kept running while another page shows: no frames until it's back (the room's messages step it meanwhile) */
      if (client.offscreen || (client.drawHeld && heldN >= 20 && heldMap === client.map)) {
        raf = 0;
        return;
      }
      if (client.drawHeld && client.map) {
        if (heldMap !== client.map) heldN = 0;
        heldMap = client.map;
        heldN++;
      }
      raf = requestAnimationFrame(frame);
      const ft = now - prevFrame;
      if (ft > 34 && ft < 1000) hitches.push(now);
      pace.add(ft, now);
      prevFrame = now;
      if (ft < 1000) tally.add(ft, now, (client.state.phase === 'playing' || client.state.phase === 'overtime') && !client.end && !document.hidden, hosted?.hosting?.hz());
      if (!!client.end !== tallied) {
        tallied = !!client.end;
        if (tallied) keepTally();
      }
      /* (frames up to a second count too, AUTO_SLOW_FRAMES: a computer that slow steps down; before, over 200 ms was a
         hitch and ignored, so it never did) */
      /* (the last 3 s only, trimmed here too: with a fixed quality nothing reads them, and they grew all game, perf #11) */
      if (AUTO2 && ft < 1000) {
        ftWin.push(ft);
        ftAt.push(now);
        while (ftAt[0] < now - 3000) (ftAt.shift(), ftWin.shift());
      }
      if (AUTO3 && ft < 1000) {
        f16t.push(now);
        f16v.push(ft);
        while (f16t.length && f16t[0] < now - (AUTO_CALM ? 31000 : 16000)) { f16t.shift(); f16v.shift(); }
        /* (AUTO_CALM: back after a gap, a hidden tab or another page: its first seconds left out) */
        if (AUTO_CALM && ft > 500) autoQuiet(3000, now);
      }
      if (ft < (AUTO_SLOW_FRAMES ? 1000 : 200)) {
        if (ft > 21) {
          slowMs += ft;
          fastMs = 0;
        } else {
          /* (not while the 30 fps lock holds: its undrawn frames are quick; it tries 60 itself, game/frameRate.ts) */
          fastMs = frameRate.auto ? 0 : fastMs + ft;
          slowMs = Math.max(0, slowMs - ft * 0.5);
        }
        ftAvg += (ft - ftAvg) * 0.05;
        const set = getSettings();
        const inGame = client.state.phase === 'playing' || client.state.phase === 'overtime';
        slowFor = ftAvg > 25 && inGame ? slowFor + ft : Math.max(0, slowFor - ft);
        if (!POLISH_LIVE && slowFor > 10_000 && !fastOffered && !set.fastMode && set.fastOffer !== false && !client.end) {
          fastOffered = true;
          setFastAsk(true);
        }
        if (POLISH_LIVE) {
          secN++;
          if (now - secAt > 2000) {
            /* (back from a hidden tab or a long stall: start the second over) */
            secAt = now;
            secN = 0;
          } else if (now - secAt >= 1000) {
            fpsHist.push((secN * 1000) / (now - secAt));
            if (fpsHist.length > 6) fpsHist.shift();
            secAt = now;
            secN = 0;
            const avg = fpsHist.reduce((a, v) => a + v, 0) / fpsHist.length;
            const swing = Math.max(...fpsHist) - Math.min(...fpsHist);
            const hitchN = hitches.filter((h) => h > now - 5000).length;
            const unsteady = fpsHist.length >= 4 && (swing > 18 || hitchN >= 8);
            badSecs = inGame && !client.end && (avg < 45 || unsteady) ? badSecs + 1 : Math.max(0, badSecs - 2);
            /* (with Auto, the picture steps down on its own and says so: the offer is for a fixed quality only) */
            if (!FPS_FLOOR && badSecs >= 9 && !fastOffered && !set.fastMode && set.fastOffer !== false && !client.end && (viewSettings(set).quality ?? 'auto') !== 'auto') {
              fastOffered = true;
              setFpsAsk({ unsteady: avg >= 45 });
            }
          }
        }
        const q = viewSettings(set).quality ?? 'auto';
        if (!AUTO2 && q === 'auto' && (renderer.quality !== autoSaid.q || renderer.fxTrim !== autoSaid.trim)) {
          const down = QUALITY_RANK[renderer.quality] < QUALITY_RANK[autoSaid.q] || (renderer.fxTrim && !autoSaid.trim);
          if (autoSaid.q) toast(down ? `Picture ${QUALITY_WORD[renderer.quality]}${renderer.fxTrim ? ', fewer effects' : ''}, for a smoother game` : `Picture back to ${QUALITY_WORD[renderer.quality]}${renderer.fxTrim ? ', fewer effects' : ''}`);
          autoSaid = { q: renderer.quality, trim: renderer.fxTrim };
        } else if (q !== 'auto') autoSaid = { q: '', trim: false };
        if (AUTO3 && (!predAt.length || now - predAt[predAt.length - 1] >= 1000)) {
          predNote(now);
          /* (netauto: the netcode set by hand while Auto had Light on: the step goes, the hand's pick rules) */
          if (on3.includes('light') && !autoNet()) applySteps(on3.filter((k) => k !== 'light'), true);
        }
        if (AUTO2) (AUTO3 ? (AUTO_CALM ? auto3CalmTick : auto3Tick) : auto2Tick)(q, now, inGame);
        /* (fxTiers.ts LOW_PAGEFX) a setting picked by hand: Low and Fast mode without the page's effects over the canvas,
           Medium without its blur; back on Auto, Auto's own steps say */
        if (LOW_PAGEFX.on && q !== 'auto') {
          /* (FPS_FLOOR: the floor's 'no page effects' and 'no page blur' steps too, when this game's frames asked for them) */
          const kf = keepPage.length ? stepFlags(keepPage) : null;
          const off = q === 'low' || !!getSettings().fastMode || !!kf?.pagefx;
          /* (a setting picked by hand shows at once, not held: game/pageFx.ts) */
          setPageFx(off, !off && (q === 'medium' || !!kf?.blur), now, true);
          pageFxSet = true;
        } else if (pageFxSet) {
          pageFxSet = false;
          setPageFx(false, false, now, true);
          if (AUTO3 && AUTO2) applySteps(on3, true);
        }
        else if (q !== 'auto') {
          renderer.setQuality(q);
          renderer.fxTrim = false;
        } else if (oldAuto && renderer.quality !== 'low' && slowMs > 1500) {
          if (renderer.quality === 'high' && !renderer.fxTrim) renderer.fxTrim = true;
          else renderer.setQuality(renderer.quality === 'high' ? 'medium' : 'low');
          downgrades++;
          slowMs = 0;
        } else if (oldAuto && (renderer.quality !== 'high' || renderer.fxTrim) && fastMs > 20000 && downgrades < 4) {
          /* a long smooth stretch: try one step up (resolution first, then effects); if it gets slow again it steps
             back down */
          if (renderer.quality === 'high') renderer.fxTrim = false;
          else renderer.setQuality(renderer.quality === 'low' ? 'medium' : 'high');
          fastMs = 0;
        }
      }
      /* (game/frameRate.ts) Frame rate: Auto locks Low that can't hold 60 to a steady 30; 60; 30 */
      const fq = viewSettings(getSettings()).quality ?? 'auto';
      const low = renderer.quality === 'low' || (fq === 'auto' && autoLevel(autoNotch.value) === 'Low');
      step(now, frameRate.frame(now, ft, framePick(getSettings().frameRate, frameRate.refreshMs ? Math.round(1000 / frameRate.refreshMs) : 0), low, fq === 'auto' && (!!autoNotch.value || renderer.fxTrim)) ? true : 'skip');
    };
    let hiddenAt = 0;
    /* (frames again: the hold let go, or a few more under it) */
    const wake = () => {
      if (raf || client.offscreen) return;
      renderer.clearEffects();
      prevFrame = performance.now();
      raf = requestAnimationFrame(frame);
    };
    client.onHiddenMessage = () => {
      const now = performance.now();
      /* (held: a new map under the lobby is drawn) */
      if (client.drawHeld && !document.hidden && client.map && client.map !== heldMap) wake();
      if (raf && !document.hidden) return;
      if (now - hiddenAt < 15) return;
      hiddenAt = now;
      step(now, false);
    };
    const syncHold = (wakeUp = true) => {
      const h = drawHeld();
      client.drawHeld = h;
      canvas.parentElement?.classList.toggle('draw-held', h);
      heldN = 0;
      if (wakeUp) wake();
    };
    const unHold = onDrawHold(syncHold);
    /* (the first frame is asked for below) */
    syncHold(false);
    const onHeldResize = () => {
      if (!client.drawHeld) return;
      heldN = 0;
      wake();
    };
    window.addEventListener('resize', onHeldResize);
    const onVisible = () => {
      if (!document.hidden) renderer.clearEffects();
      /* (hidden with no blur first: a key let go meanwhile comes up in another page) */
      else letGo();
    };
    document.addEventListener('visibilitychange', onVisible);
    /* another page of the site over the game (lib/gameKeep.ts): offscreen, keys let go; back: a resync, frames again */
    const unAway = onGameAway((away) => {
      if (away) down.clear();
      client.offscreen = away;
      if (!away && !raf) {
        renderer.clearEffects();
        prevFrame = performance.now();
        raf = requestAnimationFrame(frame);
      }
    });
    client.offscreen = gameAway();
    raf = requestAnimationFrame(frame);
    return () => {
      keepTally();
      holdBarForReplay(client, false);
      document.removeEventListener('visibilitychange', onVisible);
      unFull();
      unAway();
      unHold();
      window.removeEventListener('resize', onHeldResize);
      client.drawHeld = false;
      client.onHiddenMessage = null;
      cancelAnimationFrame(raf);
      v3.dispose();
      mini2d?.dispose();
      camInput.dispose();
      lookFree();
      document.removeEventListener('pointerlockchange', onLockChange);
      document.removeEventListener('mousemove', onLookMove);
      whatsGone = true;
      whatsThis?.dispose();
      trapSounds.stop();
      annQ.clear();
      mapSounds.stop();
      localRef.current?.onRenderer?.(null);
      onRendererRef.current?.(null);
      window.removeEventListener('resize', onResize);
      canvasRo();
      canvas.removeEventListener('pointerdown', onCanvasDown);
      canvas.removeEventListener('mousedown', onCanvasMid);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('auxclick', onMouseUp);
      window.removeEventListener('blur', onMouseBlur);
      onMouseBlur();
      canvas.removeEventListener('contextmenu', onCanvasMenu);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('pointermove', onCanvasHover);
      window.removeEventListener('pointermove', onPointerAim);
      document.documentElement.removeEventListener('pointerleave', onCanvasLeave);
      unTeam();
      client.onPathNote = null;
      clearTimeout(pathTimer);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keydown', onKonami, true);
      window.removeEventListener('keydown', onCpKey, true);
      window.removeEventListener('keyup', onKeyUp, true);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focusin', onFocusIn);
      window.removeEventListener('contextmenu', onMenu);
      unLetGo();
      emoteRel.cancel();
      emoteLegendClose();
      sendKeyEmote.current = () => {};
      myBallAt.current = () => null;
      client.onEvent = null;
      client.onChat = null;
      client.onPassCall = null;
      client.onPredictedPop = null;
      client.onSpikeHold = null;
      client.onPredictedPopUndone = null;
      client.onAir = null;
      client.onCannon = null;
      client.onPredictedGrab = null;
      client.onClank = null;
      client.onCapSure = null;
      client.onPredictedBomb = null;
    };
  }, [client]);

  useEffect(() => {
    if (chatOpen) chatRef.current?.focus();
  }, [chatOpen]);
  useEffect(() => {
    if (!client || local) return;
    setLeaveGuard((to) => {
      /* a link to another page of the site keeps the game running (lib/gameKeep.ts); only Leave, or another game,
         leaves it */
      if (!isGamePath(to.split('?')[0]) && !isLeaving()) return false;
      if (sameGamePage(to, keptHref()) && !isLeaving()) return false;
      const hostAsk = hosted?.leaveAsk?.();
      if (hostAsk) return hostAsk;
      const ph = client.state.phase;
      const seated = !!client.me && client.me.team !== TEAM_SPEC && (ph === 'countdown' || ph === 'playing' || ph === 'overtime');
      /* a ranked game that counts: its own question, and leaving starts the seat hold (the rejoin prompt) */
      const hold = seated && !client.end ? rankedHold(client) : null;
      if (hold && client.room) {
        const ask = leaveWarning({ queue: hold.queue, holdSecs: hold.secs });
        const id = client.room.id;
        const line = isRankedGame(client.state);
        return { ...ask, onLeave: () => keepRankedSeat(id, hold.secs, hold.queue, line) };
      }
      /* a public game where leaving now counts (shared/leaveLoss.ts): a loss, or one of the free leaves of the last 24 hours */
      if (seated && !client.end && leaveCounts(client)) {
        refreshFreeLeaves();
        const left = freeLeavesLeft();
        const title = tGame('game.leaveLoss.title');
        if (left === null) return { title, text: tGame('game.leaveLoss.rule', { n: FREE_LEAVES }) };
        if (left <= 0) return { title, text: tGame('game.leaveLoss.none') };
        return { title, text: tGame('game.leaveLoss.free', { n: left - 1 }) };
      }
      const team = teamMatchAsk(client, seated);
      if (team) return team;
      return false;
    });
    return () => setLeaveGuard(null);
  }, [client, local]);
  /* while your ranked seat would be held, remember it (every 2 s), so a closed tab or another page can offer
     "Rejoin your ranked game" for as long as the hold lasts; the game over or watching forgets it */
  useEffect(() => {
    if (!client || local || hosted) return;
    const t = setInterval(() => {
      setPlayingRoom(client.room?.id ?? null);
      const hold = client.me && client.me.team !== TEAM_SPEC && !client.end ? rankedHold(client) : null;
      if (hold && client.room) keepRankedSeat(client.room.id, hold.secs, hold.queue, isRankedGame(client.state));
      else if (client.end || client.me?.team === TEAM_SPEC) forgetRankedSeat(client.room?.id);
    }, 2000);
    return () => {
      clearInterval(t);
      setPlayingRoom(null);
    };
  }, [client, local, hosted]);
  /* everyone sees a bubble by your ball while your chat box is open */
  useEffect(() => {
    if (!client || !chatOpen) return;
    client.send({ t: 'typing', on: true });
    return () => client.send({ t: 'typing', on: false });
  }, [client, !!chatOpen]);

  /* remember this public game while we're in it (refreshed every few seconds), so a reload comes back to it; leaving
     the page on purpose forgets it */
  const roomIdNow = client?.room && !client.room.private ? client.room.id : null;
  useEffect(() => {
    if (!roomIdNow || local) return;
    keepLastGame(roomIdNow);
    const t = setInterval(() => keepLastGame(roomIdNow), 5000);
    return () => {
      clearInterval(t);
      keepLastGame(null);
    };
  }, [roomIdNow]);

  /* in any game that loaded (public, private, watching, hosted, local): the presses of Retry that got here are spent
     (game/tryAgain.ts) */
  const joinedRoom = client?.map ? (client.room?.id ?? 'here') : null;
  useEffect(() => {
    if (joinedRoom) clearPresses();
  }, [joinedRoom]);

  /* (LOOKS_LATE_LIVE) the first frame waits for the looks' art when someone here wears a look that needs it */
  const looksWait = undefined;
  /* (PLAY_PARTS_LATE_LIVE) and for the parts it may start with on screen */
  const partsWait = useFrameWait(client, (c) => !PLAY_PARTS_LATE_LIVE || partsWanted(c), () => EARLY_PARTS.every((p) => p.ready()), () => Promise.all(EARLY_PARTS.map((p) => p.preload())));
  /* (MINIS_LATE_LIVE) and a mini-game's for its code (game/minisLoad.ts) */
  const minisWait = useFrameWait(client, (c) => !MINIS_LATE_LIVE || c.mapDef?.mode === 'mini', minisReady, loadMinisAll);
  frameHeld.current = partsWait || minisWait;
  /* the wait before the map (game/joinWait.tsx): which steps, and where Back goes */
  const joinKind: JoinKind = local || hosted?.leaveAsk ? 'local' : code || hosted || roomId ? (spectate ? 'watch' : 'join') : spectate ? 'watch' : 'quick';
  const joinGroup = new URLSearchParams(location.search).get('group');
  const joinBack: string | (() => void) = onExit ?? local?.exitTo ?? hosted?.exitTo ?? (joinGroup && /^[a-z0-9]{6}$/.test(joinGroup) ? `/group/${joinGroup}` : '/');
  /* the Rust test room (shared/rustTest.ts): this page's joins carry its marker (rustAsked: a refusal says the test room
     is unavailable); the readout, the status bar and the note say Rust only when the room joined is a test room
     (rustShown, by its name); its region from the room's own word, else its name */
  const rustAsked = !local && !hosted && !!rustMarkOf(location.search);
  const rustTest = !local && !hosted && rustShown(client?.room?.id);
  const rustRegion = rustTest ? rustRegionOf(client?.room) ?? undefined : undefined;
  /* (your account still loading: the wait's first step, ui/loadWait.tsx) */
  if (!client && near && !nearDone) return <NearWaitScreen wait={near} onGo={() => { setNear(null); setNearDone(true); }} />;
  if (!client) return <JoinWait client={null} kind={joinKind} back={joinBack} variant={local || onExit ? 'over' : 'full'} />;
  const st = client.state;
  const room = client.room;
  const you = client.me;
  const now = performance.now();
  const lastFlags = myFlagsRef.current;
  const tickNow = clock || client.serverTickNow(now);
  const remaining = st.phaseEnds ? st.phaseEnds - tickNow : 0;
  /* a group's co-leader gets the host's controls in its custom game (room.ts coHosts) */
  const isHost = !!you?.host || !!you?.cohost;
  const dockKind = 'host';
  const myTeam = you?.team ?? 0;
  /* the keys card (ui/keysIntro.tsx): none before the map, after the game or under a menu; the first game opens it by
     itself playing only, never while watching (it covered the players list for spectators) */
  /* (nor over a custom game's lobby, nor through a ranked countdown: it sat on the lobby's controls, keys-card-cover) */
  const keysHidden = !!client.end || !client.map || !!menu || (!!room?.private && (st.phase === 'warmup' || st.phase === 'ended')) || (st.phase === 'countdown' && isRankedGame(st));
  /* (the first game's own opening once play is on: not in a lobby or a countdown) */
  const keysIntro = !!you && you.team !== TEAM_SPEC && (st.phase === 'playing' || st.phase === 'overtime');
  /* this game's own keys on it: Jump on side-view maps, Throw where a throw does something, Eggball's pass call */
  const keysFor = { jump: !!client.mapDef?.gravity, throws: room?.mode === 'egg' || room?.mode === 'disc' || client.mapDef?.mini === 'dodge' || !!client.modeC?.action, egg: room?.mode === 'egg', pause: !!client.localPause };
  /* watching: the watch bar is up, and notices sit above it */
  const overWatch = (client.me?.team === TEAM_SPEC || outOfRound(client.state.mode, client.you, client.state.lives)) && !client.end && !!client.room;

  return (
    <div className={`play${client.map ? '' : ' no-map'}${settings.scoreAtTop ? '' : ' score-low'}${viewSettings(settings).reduceEffects ? ' calm-fx' : ''}${room?.mode === 'nf' ? ' nf' : ''}${modeLineClass(room?.mode, !!client.state.party)}`}>
      <div ref={bandsRef} className="fv-bands" aria-hidden="true" />
      <canvas ref={canvasRef} className="game-canvas" />
      {wheel && client && <EmoteWheel x={wheel.x} y={wheel.y} onClose={() => setWheel(null)} onPick={(slot, id) => { if (EGG_TOSS_ON && id === EGG_EMOTE) (wheelTouch.current ? throwRef.current(wheel, true) : tossRef.current(wheel)); else client.send({ t: 'emote', slot, id }); setWheel(null); }} onFun={() => setWheel(null)} />}
      {/* your emotes and their keys: both rings from the legend key (Tab) until pressed again or Esc, the outer ring while its key is held
          or just tapped (players only, never over the Esc menu; game/emoteLegendUi.tsx) */}
      { }
      {client && !wheel && (
        <EmoteLegend
          show={() => !!client.me && client.me.team !== TEAM_SPEC && !client.end && !menu}
          act={{
            emote: (slot) => sendKeyEmote.current(slot),
            fun: () => { emoteLegendClose(); },
            throwFun: () => { emoteLegendClose(); throwRef.current(null); },
            horn: () => client.send({ t: 'horn' }),
            spray: undefined,
          }}
        />
      )}
      {/* an emote key held: its ring above your ball, until you let go (players only; ui/emotePreview.tsx) */}
      {client && <EmoteHoldPreview release={emoteRel} at={ballAt} show={() => !!client.me && client.me.team !== TEAM_SPEC && !client.end && !outOfRound(client.state.mode, client.you, client.state.lives)} />}

      {signText && <div className="hud-sign" data-testid="sign-banner" role="status">{signText}</div>}
      {/* a map script's banners (game/scriptHud.tsx) */}
      <Sel client={client} pick={(c) => [js(c.state.script), c.me?.team]}>{() => <ScriptSays client={client} />}</Sel>
      {/* a game starting with unusual rules says so for a few seconds (ui/gameRules.tsx) */}
      {/* the mode's name when it's new, at the countdown (ui/modeBanner.tsx) */}
      <Sel client={client} pick={(c) => [c.state.phase, c.room?.id, c.mapDef?.id]}>{() => <ModeBanner client={client} />}</Sel>
      <Sel client={client} pick={(c) => [c.state.phase, c.room, c.mapDef]}>{() => <GameRulesToast client={client} />}</Sel>
      {/* (measured: the meters and banners over the bottom middle keep above it, game/hudStack.ts) */}
      <div className="hud-top" ref={hudStackRef}>
        <ScoreBar client={client} hudT={hudT} shownRef={shownRef} />
        {/* a ranked match's room (server-rs rankedmatch.rs): who is coming in on your side (ui/rankedBadge.tsx) */}
        <Sel client={client} pick={(c) => [isRankedGame(c.state)]}>{() => isRankedGame(client.state) && <RankedJoining />}</Sel>
        {(room?.mode === 'egg' || room?.mode === 'disc') && <EggStatus client={client} />}
        {room?.mode === 'egg' && <EggAnswerBanner client={client} />}
        <Sel client={client} pick={(c) => [c.room?.mode, js(c.state.mode), c.state.phase, rosterKey(c)]}>{() => <ModeHud client={client} />}</Sel>
        { }
        
        {/* a map script's HUD rows (game/scriptHud.tsx) */}
        <Sel client={client} pick={(c) => [js(c.state.script?.rows)]}>{() => <ScriptRows client={client} />}</Sel>
        {/* run records on gravity maps: the run clock, times to beat, ghosts (game/runHud.tsx); an Endless run times itself */}
        {!client.state.endless && <RunHud client={client} />}
        { }
        {!client.end && !menu && <EmptyGameTip client={client} />}
        {/* (ranked games down 3 near the end: Concede, in the same quiet place) */}
        {!client.end && !menu && <ConcedeTip client={client} />}
      </div>
      {/* a mini-game's rule card through the countdown (game/minis/hud.tsx) */}
      <Sel client={client} pick={(c) => [c.state.phase, c.mapDef, js(c.state.party)]}>{() => client.mapDef?.mode === 'mini' && <MiniCard client={client} />}</Sel>
      {/* abilities' keys (ui/abilityHud.tsx) */}
      <AbilityHud client={client} />
      <ArrowsTiltHud client={client} />
      <BoostHud client={client} />

      {/* (a click doesn't leave the focus on its own buttons: a focused one stays up and never fades, and a Space would
          press it again; the keyboard's Tab still reaches them) */}
      {/* phones: the lag warnings low and centred, where the toasts start (above the score), clear of the top rows */}
      {phone && <LagToasts lag={lag} path={pathNoteS} />}
      <div className="hud-tr">
      <div className={`hud-corner${settings.showHud === false ? ' hud-off' : ''}${settings.showNet === false ? ' net-off' : ''}${READOUT_FADE !== null ? ' rd-fade' : ''}`} style={READOUT_FADE !== null ? ({ "--rd-fade": READOUT_FADE } as React.CSSProperties) : undefined} onMouseDown={(e) => { if ((e.target as HTMLElement).closest('button')?.parentElement === e.currentTarget) e.preventDefault(); }}>
        { }
        { }
        {!isTouch() && <GameSound />}
        {/* netcode and quality, a click away (ui/qualityBadge.tsx) */}
        {!local && <QualityBadge />}
        {/* your keys (ui/keysIntro.tsx): this button, V and a first game open the one keys card under this row */}
        <KeysButton intro={keysIntro} hidden={keysHidden} />
        <button className="icon-btn" onClick={() => { setBoardPinned(!boardPinned); setBoard(false); }} title="Scoreboard">☰</button>
        {/* Quick settings (ui/gmQuick.tsx): fades with the other corner buttons, up while the Esc menu or Quick settings is */}
        <button className={`icon-btn hud-gear${menu ? ' menu-up' : ''}`} data-testid="hud-gear" onClick={() => setMenu((m) => (m === 'quick' ? null : 'quick'))} title="Quick settings" aria-label="Quick settings">⚙</button>
        <LeaveButton client={client} to={local?.exitTo ?? hosted?.exitTo ?? (room?.private && collabBack() ? `/editor?collab=${collabBack()}` : '/')} className="icon-btn">✕</LeaveButton>
        {REACT_QUIET ? <NetStatLive h={hudT} client={client} showFps={!!settings.showFps} lag={lag} auto={(settings.quality ?? 'auto') === 'auto'} region={local || hosted ? undefined : rustTest ? rustRegion : client.room?.region} runsOn={local || hosted ? undefined : client.room?.runsOn} rust={rustTest} hostedBy={client.hostedBy} minPing={client.room?.private ? client.room.settings.minPing : undefined} /> : (
          <NetStat transport={client.transportName} history={shownHistory(client)} ping={shownPing(client)} behind={client.serverBehind()} fps={settings.showFps ? fps : null} lag={lag} quality={(settings.quality ?? "auto") === "auto" ? autoQ : undefined} region={local || hosted ? undefined : rustTest ? rustRegion : client.room?.region} runsOn={local || hosted ? undefined : client.room?.runsOn} rust={rustTest} hostedBy={client.hostedBy} minPing={client.room?.private ? client.room.settings.minPing : undefined} />
        )}
        {/* the server for your next game: the readout and this open Joiner settings under the corner (ui/netServer.tsx) */}
        {room && !local && !hosted && <NetServer choice={CONN_CHOICE ? { can: () => client.connCan(), move: (to) => { if (to === 'auto') { client.unpin(); setSettings({ transport: 'auto' }); } else void client.moveTo(to); }, pin: (to) => { client.pinHere(); if (to === 'ws' || plusRef.current) setSettings({ transport: to }); } } : undefined} conn={() => connLines({ region: rustTest ? rustRegion : client.room?.region, runsOn: client.room?.runsOn, rust: rustTest, hostedBy: client.hostedBy, transport: client.transportName, ping: shownPing(client), autoLine: autoNotch.value, fps: hudT.fps || null })} here={client.room?.id} />}
        {/* lag warnings under the corner, outside the readout: shown at full while the rest of the corner stays faded */}
        {!phone && <LagToasts lag={lag} path={pathNoteS} />}
      </div>
      {/* the Rust test room's note, under the readout (shared/rustTest.ts) */}
      {rustTest && !!room && <div className="hud-rust-note" data-testid="rust-note"><b>{RUST_NOTE_TITLE}</b>{RUST_NOTE}</div>}
      {/* (the marker asked for the test room but this game isn't one: said, never hidden) */}
      {rustAsked && !rustTest && !!room && <div className="hud-rust-note" data-testid="rust-not-here">{RUST_NOT_HERE}</div>}
      {/* the host's course panel and Next line (game/courseNext.ts), on the page itself, over the top bar */}
      {!local && !!room && <Sel client={client} pick={(c) => [c.room, c.me?.host, c.me?.cohost, c.state.phase, c.mapDef, c.end]}>{() => <CourseLayer client={client} />}</Sel>}
      {!local && !!room && <SwitchHost client={client} />}
      
      {/* under the readout: the host's and staff's controls, in one row that folds to a Host chip (ui/hostDock.tsx) */}
      {room && (
        /* (open by default for a custom game's host or a group's leader, folded for staff in a game they don't host) */
        <HostDock key={dockKind} kind={dockKind} admin={adminRuns(client)}>
          {/* a sandbox never ends */}
          {((room?.private && isHost && !room.sandbox && st.phase === 'countdown') || (((room?.private && isHost && !room.sandbox) || (room && groupEnds(client))) && (st.phase === 'playing' || st.phase === 'overtime'))) && !local && !client.end && (
            <button className="btn small ghost end-btn" onClick={() => client.send({ t: 'endGame' })}>{st.phase === 'countdown' ? 'Cancel start' : 'End game'}</button>
          )}
          {/* a group's leader or an admin: bots off now */}
          {!room.private && !local && <BotsOff client={client} />}
          {/* custom games: the host's map, settings and restart controls while a game is on (ui/hostPanel.tsx) */}
          {!client.end && !local && <Sel client={client} pick={(c) => [c.state.phase, c.room, c.mapDef, c.me?.host, c.me?.cohost, c.end]}>{() => hostPanelMay(client) && <HostPanel client={client} />}</Sel>}
          { }
          {HUD_FINE ? null : <Live client={client}>{() => null}</Live>}
        </HostDock>
      )}
      {/* your keys, in the column under the corner and the host's row, right edges lined up, so it covers none of them
          (ui/keysIntro.tsx; there with the corner's buttons off too) */}
      <KeysCard {...keysFor} intro={keysIntro} hidden={keysHidden} onKeys={() => setMenu('keys')} />
      {/* Auto quality taking a step: a quiet line under all of it for about 3 s (game/autoNotch.ts noteAutoStep) */}
      <AutoNote />
      </div>

      { }
      { }
      <div className="hud-tl">
        <div className="hud-tl-top">
          {client.room && !client.end && client.map && <RoomCount client={client} />}
          { }
          
          <RecDot rec={isTestRoom(client.room) ? null : rec} spectating={client.me?.team === TEAM_SPEC && getSettings().recordMatches !== false} />
          {/* 2D | 3D, the same setting as Quick settings' View row (ui/viewSwitch.tsx) */}
          {client.room && !client.end && client.map && <ViewSwitch client={client} />}
          {client.room && !client.end && client.map && !local && <GameGroup client={client} />}
        </div>
        <div className="hud-tl-row">
          <Sel client={client} pick={(c) => [c.map]}>{() => <VoiceHud client={client} hidden={!!local || !client.map} />}</Sel>
          {/* a Hangout's map vote (ui/hangMaps.tsx) */}
          {!client.end && <HangVoteLine client={client} />}
          {/* the Casual and ranked lines from a Hangout (R8, ui/hangLine.tsx) */}
          {HANG_QUEUE_LIVE && !local && !hosted && !client.end && room?.mode === 'hang' && <HangLine at="place" />}
          <RankedBadge client={client} hidden={!!local || !!hosted || !!client.end || !client.room || !client.map} />
          {/* a ranked match's room (World's ranked line, server-rs rankedmatch.rs; ui/rankedBadge.tsx) */}
          <Sel client={client} pick={(c) => [isRankedGame(c.state), !!c.end]}>{() => isRankedGame(client.state) && !client.end && <RankedMatchBadge />}</Sel>
          { }
          { }
          { }
          {room?.exp && null}
          { }
          {room?.onespace && <span className="test-badge exp-badge" data-testid="onespace-line">Test room: jumping is off here</span>}
          {/* multi-layer maps: your floor and how many */}
          {client.mapDef && <FloorTag def={client.mapDef} floor={floorNow} />}
        </div>
        <Sel client={client} pick={(c) => [rosterKey(c), c.me?.name, c.map]}>{() => <VoiceList client={client} hidden={!!local || !client.map} />}</Sel>
      </div>
      {isTouch() && !chatOpen && <button className="touch-chat" onClick={() => setChatOpen('all')} aria-label="Chat">Chat</button>}
      {/* Eggball on a touch screen: call for a pass while a teammate holds the egg (game/eggUiPage.ts) */}
      {isTouch() && room?.mode === 'egg' && <Sel client={client} pick={(c) => [c.state.egg?.holder, c.state.egg?.phase, c.state.phase, c.me?.team]}>{() => (callShows(client) ? <button type="button" className="touch-call" data-testid="touch-call" onPointerDown={(e) => { e.preventDefault(); callForPass(client); }}>{tGame('game.passCall.button')}</button> : null)}</Sel>}
      {/* a touch screen's Switch ball (the Z key): only while a spare on your team is free (game/ballClick.ts) */}
      {isTouch() && <Sel client={client} pick={(c) => [rosterKey(c), meKey(c), !!c.end, c.mapDef]}>{() => (switchButtonShows({ touch: true, me: client.me, spec: TEAM_SPEC, canSwitch: !!client.room && canSwitchBalls(client.room.private, client.room.settings.rules, client.mapDef), ended: !!client.end, players: client.players.values() }) ? <button type="button" className="touch-switch" data-testid="touch-switch" onClick={() => client.send({ t: 'spare' })}>Switch ball</button> : null)}</Sel>}
      {st.phase === 'countdown' && !st.pause && <Countdown client={client} ends={st.phaseEnds} />}
      {/* "Switching to <map>" through a mid-game switch's countdown (ui/switchLine.tsx) */}
      <Sel client={client} pick={(c) => [c.room?.mapId, c.state.phase]}>{() => <SwitchingLine mapId={client.room?.mapId} mapName={client.room?.mapName} phase={client.state.phase} />}</Sel>
      {/* (a ranked game's countdown: the intro, the count and the score bar only, ui/rankedBadge.tsx) */}
      {st.phase === 'countdown' && isRankedGame(st) && <RankedCountQuiet />}
      {/* the matchup before kickoff (game/eggLineup.tsx), a centred panel for the countdown's first seconds
          (game/matchIntro.ts muVisible): a casual team game's matchup with its waiting line (EmptyGameTip inPanel), or a
          ranked match's intro; the gate is mounted through the countdown only, never in play */}
      {matchupUp(client) && (
        <Sel client={client} pick={(c) => [rosterKey(c), c.mapDef?.id, c.state.phase]}>
          {() => (
            <LineupGate d={lineupOf(client)} ranked={isRankedGame(client.state)} phase={client.state.phase}
              leftMs={() => ((client.state.phaseEnds - client.serverTickNow(performance.now())) / TICK_RATE) * 1000}
              intro={{ shown: rankedMeKept(), still: introStill(rendererRef.current), kind: rankedKindNow() }}
              wait={!isRankedGame(client.state) && !client.end && !menu ? <EmptyGameTip client={client} inPanel /> : null} />
          )}
        </Sel>
      )}
      { }
      {!local && <Sel client={client} pick={(c) => [c.lookNote, c.state.phase]}>{() => (client.lookNote ? null : null)}</Sel>}
      {st.phase === 'playing' && !st.pause && !!st.phaseEnds && remaining <= 6 * TICK_RATE && <Countdown client={client} ends={st.phaseEnds} last />}
      {/* paused by the host (shared/pause.ts) */}
      {st.pause && !client.localPause && <PauseBanner client={client} />}
      {/* the tip gives way to "Back in", which sits in the same spot */}
      {st.phase === 'countdown' && client.room?.mode !== 'mini' && !(backAt && client.me?.team !== TEAM_SPEC && backAt.at > client.serverTickNow(performance.now())) && <div className="tip-line countdown-tip"><Tip egg={client.room?.mode === 'egg'} mode={modeTips(client.room?.mode, client.state.mode?.k === 'goal')} /></div>}
      {/* until the map: the steps, Still working after 8 s, or what went wrong (game/joinWait.tsx) */}
      {(!client.map || partsWait || minisWait) && !client.needPassword && (
        <JoinWait client={client} kind={joinKind} back={joinBack} rust={rustAsked}>
          <div className="tip-line"><Tip /></div>
        </JoinWait>
      )}
      {backAt && client.me?.team !== TEAM_SPEC && !client.end && !outOfRound(client.state.mode, client.you, client.state.lives) && <BackIn client={client} at={backAt.at} why={backAt.why} />}
      {cpTip && <div className="tip-line cp-pick-tip">{cpTip === 'spawn' ? 'Pick a spawn: click it or press its number' : 'Pick a checkpoint: click it or press its number'}</div>}
      {(away || client.seatGone) && (
        <div className={`banner small${overWatch ? ' over-watch' : ''}`} data-testid="away-banner">
          You were away, so you left the game. <button className="link" data-testid="away-rejoin" onClick={() => rejoinSame(client)}>Rejoin</button>
        </div>
      )}
      {/* a dropped online game: "Rejoining" once the server is back (ui/deployNotice.tsx; deploys restart rooms) */}
      {client.closed && !client.error && !away && !client.seatGone && !!client.map && !local && !hosted && <GameDrop quickPlay={!code && !roomId} restarted={client.restarted} />}
      {client.closed && !client.error && !away && !!client.map && (local || hosted) && (
        <div className={`banner small${overWatch ? ' over-watch' : ''}`}>
          Disconnected. <button className="link" onClick={() => location.reload()}>Reconnect</button>
        </div>
      )}
      {/* (taken over by another tab: a way to that tab, ui/gameElsewhere.tsx) */}
      {client.error && !client.needPassword && !!client.map && (client.error === JOINED_AGAIN_MSG || client.displaced ? <GameElsewhere other={client.displaced === 'other'} onPlayHere={() => rejoinSame(client)} /> : <div className="banner small err">{client.error}</div>)}
      {client.needPassword && (
        <PasswordGate
          wrong={!!pw}
          onEnter={(v) => {
            try {
              sessionStorage.setItem(`pw:${code}`, v);
            } catch {
              /* private mode: it just won't be remembered */
            }
            setPw(v);
          }}
        />
      )}

      <CalloutHost store={calloutS} fallback={HUD_SPLIT ? null : callout} replaying={replaying} hudT={hudT} calm={!!viewSettings(settings).reduceEffects} low={st.phase === 'playing' && !!st.phaseEnds && remaining <= 6 * TICK_RATE} />
      {overview && (
        <button className="overview-hint" onClick={() => { const r = rendererRef.current; if (r) r.showOverview = false; setOverview(false); }}>
          Whole map · Press {keyLabel(getSettings().keys.map[0] ?? 'KeyM')} to go back
        </button>
      )}
      {/* the frame rate suggestion (polish batch): never on the countdown or the end screen; the X is for this visit */}
      {POLISH_LIVE && fpsAsk && (st.phase === 'playing' || st.phase === 'overtime') && !client.end && (
        <div className="fast-offer fps-offer" role="status" data-testid="fps-offer">
          <span>{fpsAsk.unsteady ? 'The game is stuttering' : 'The game is running slow'} <b className="fps-now">{REACT_QUIET ? hudT.fps : fps} fps</b>
            {/* a canvas drawn in software: the likeliest cause, and its fix */}
            {GPU_LINE && softwareCanvas() && <span data-testid="fps-offer-soft"> · Software drawing: turn on hardware acceleration in your browser</span>}</span>
          <button className="btn sm" data-testid="fps-offer-auto" onClick={() => { setSettings({ quality: 'auto' }); setFpsAsk(null); }}>Auto picture</button>
          { }
          <button className="btn sm" onClick={() => { setSettings({ fastMode: true }); setFpsAsk(null); }}>Fast mode</button>
          <button className="btn sm ghost" onClick={() => { setMenu('quick'); setFpsAsk(null); }}>Settings</button>
          <button className="fps-never" onClick={() => { setSettings({ fastOffer: false }); setFpsAsk(null); }}>Don’t suggest again</button>
          <button className="icon-btn" aria-label="Close" onClick={() => setFpsAsk(null)}>×</button>
        </div>
      )}
      {fastAsk && (
        <div className="fast-offer" role="status">
          <span>Running slow? Try Fast mode</span>
          <button className="btn sm primary" onClick={() => { setSettings({ fastMode: true }); setFastAsk(false); }}>Fast mode</button>
          <button className="icon-btn" aria-label="Close" onClick={() => { setSettings({ fastOffer: false }); setFastAsk(false); }}>×</button>
        </div>
      )}
      <ToastHost store={toastsS} fallback={HUD_SPLIT ? null : toasts} />

      <Sel client={client} pick={(c) => [rosterKey(c)]}>{() => <ModWatching client={client} />}</Sel>
      <PuBar client={client} hudT={hudT} store={puS} fallback={HUD_SPLIT ? null : myPu} myOilRef={myOilRef} myFlagsRef={myFlagsRef} />

      <Chat client={client} open={chatOpen} setOpen={setChatOpen} inputRef={chatRef} myTeam={myTeam} />
      <QuickChatMenu client={client} disabled={!!chatOpen || !!menu || !!client.end || !client.map} />
      {/* the 3D camera's widget and hints (game/view3d/CamWidget.tsx) */}
      {CAM3D_MORE_LIVE && (cam3dMode || CamWidget.ready()) && <CamWidget mode={client.end || !client.map ? null : cam3dMode} heading={camHeading} look={camLook} wake={st.phase} />}
      {/* "Esc shows your cursor" the first time mouse look hides it in a session (game/escHint.tsx) */}
      <EscHint />

      {(board || boardPinned) && !client.end && !menu && <Scoreboard client={client} pinned={boardPinned} />}
      {menu && <GameMenu client={client} view={menu} setView={setMenu} newTab={!!local || !!onExit} onClose={() => setMenu(null)} />}
      <PeopleLayer client={client} />
      {/* (a whole game played with it up counts as seen) */}
      {client.end && !getSettings().keysIntro && !!client.me && client.me.team !== TEAM_SPEC && <SeenKeys />}
      {overWatch && (
        <WatchBar client={client} view={specView} controls={specControls.current} away={board || boardPinned || menu === 'board'} />
      )}
      {/* (always mounted: it shows the offer the moment it comes, not at Play's next render, REACT_QUIET) */}
      {!local && !hosted && <MoveNotice client={client} />}
      {/* watching, not by your own choice: why, and what you can do (lib/watchNotice.ts) */}
      {!local && !hosted && <Sel client={client} pick={(c) => [c.watching, c.me?.team, c.end, c.state.phase, outOfRound(c.state.mode, c.you, c.state.lives), seatsKey(c)]}>{() => <WatchNotice client={client} />}</Sel>}
      {/* away in a public game: "Are you there?" counting down, then the Play page with the room's line (server-rs idle.rs) */}
      {!local && !hosted && <Sel client={client} pick={(c) => [c.afkWarn, c.awayLine, c.me?.team, c.end]}>{() => <AreYouThere client={client} />}</Sel>}
      {!local && !hosted && client.far && <FarLine client={client} />}
      {!local && !hosted && FIND_ON && waitLine && <WaitGather client={client} line={waitLine} />}
      {/* the group's settings, from the Esc menu or the group chip (ui/groupLive.tsx) */}
      {GROUP_NOM_ON && client.room && !local && (!!groupState().code || GroupLivePanel.ready()) && <Sel client={client} pick={(c) => [c.state.phase, js(c.state.pause), c.room, c.me?.host, c.me?.cohost, c.end]}>{() => <GroupLivePanel client={client} />}</Sel>}
      {room?.private && !local && (st.phase === 'warmup' || st.phase === 'ended') && !client.end && (courseBackOf(client) ? <CourseBack from={courseBackOf(client)!} /> : st.endless ? <Live client={client}>{() => null}</Live> : LOBBY_UNIFY_ON ? (isGroupRoom(client) ? null : <Live client={client}>{() => <RoomLobby client={client} isHost={isHost} hosted={hosted} />}</Live>) : <Lobby client={client} isHost={isHost} hosted={hosted} />)}
      {/* the one lobby (shared/lobbyUnifyLive.ts): a group's game waits for everyone here, and goes back to the group's lobby after */}
      {LOBBY_UNIFY_ON && room?.private && !local && !hosted && <Live client={client}>{() => <GroupRoomWait client={client} isHost={isHost} />}</Live>}
      {children}
      {/* an online sandbox (shared/sandbox.ts): its panel; the offline sandbox brings its own as children */}
      {room?.sandbox && !local && !client.end && <Live client={client}>{() => <OnlineSandbox client={client} toWorld={() => { const r = rendererRef.current; return r ? (x, y) => r.toWorld(x, y) : null; }} />}</Live>}
      { }
      {replaying && replaySecs > 0 && <div className="replay-tag" data-testid="replay-tag" aria-hidden><i />{replayLabel(replaySecs)}</div>}
      {finale && <button type="button" className="replay-skip" data-testid="replay-skip" onClick={() => finSkip.current?.()}>Skip</button>}
      { }
      {client.end && null}
      {/* (a public room joined between games, with no result: BetweenGames) */}
      {!local && !hosted && !!room && !room.private && !room.sandbox && !(JOINER2_ON && isJoinerRoom(room.id)) && <Sel client={client} pick={betweenPick}>{() => client.map && client.state.phase === 'ended' && !client.end && !playedOn.has(client) && <BetweenGames client={client} />}</Sel>}
      {client.end && endReady && !finale && local?.endScreen !== false && (client.end.endless ? null : <EndScreen client={client} rec={rec} local={!!local} />)}
    </div>
  );
}

/* HUD_SPLIT (shared/clientPerfLive.ts; game/useClient.ts): the page renders again only when something its own markup
   reads has changed; these parts read the live game state on their own subscriptions. */
/* (HUD_FINE) the players as the page shows them: a string that changes when someone joins, leaves, switches team, is
   renamed, queues or becomes spare; not when a stat ticks */
const rosterKey = (c: GameClient) => {
  let k = '';
  for (const p of c.players.values()) k += `${p.id}:${p.team}:${p.bot ? 1 : 0}:${p.spare ? 1 : 0}:${p.queued ?? ''}:${p.host ? 1 : 0}:${p.name}|`;
  return k;
};
const meKey = (c: GameClient) => (c.me ? `${c.me.id}:${c.me.team}:${c.me.spare ? 1 : 0}:${c.me.host ? 1 : 0}:${c.me.cohost ? 1 : 0}:${c.me.queued ?? ''}` : null);
/* one team's dots: who is on it (non-spare), bots marked */
const teamRoster = (c: GameClient, team: number) => {
  let k = '';
  for (const p of c.players.values()) if (p.team === team && !p.spare) k += `${p.id}${p.bot ? 'b' : ''},`;
  return k;
};
const coarseKey = (c: GameClient) => {
  const st = c.state;
  return [c.room, c.map, c.mapDef, c.end, HUD_FINE ? meKey(c) : c.me, HUD_FINE ? rosterKey(c) : c.players, c.you, c.error, c.needPassword, c.closed, st.phase, st.pause, st.mode, st.party, st.phaseEnds, JSON.stringify(st.endless ?? null), JSON.stringify(st.lives ?? null), st.score[0], st.score[1], c.mySpace.join(), c.myOil];
};
function coarseForce(c: GameClient, force: () => void) {
  let last: unknown[] | null = null;
  return () => {
    const k = coarseKey(c);
    if (last && last.length === k.length && last.every((x, i) => x === k[i])) return;
    last = k;
    force();
  };
}
/* a part that reads the client in its own way: it renders again on every message, as the whole page did */
function Live({ client, children }: { client: GameClient; children: () => ReactNode }) {
  useClientTick(client);
  return <>{children()}</>;
}
/* (HUD_SEL) a part that reads the client in a known way: it renders again when what `pick` returns changed */
/* the intro moves on High and Medium, a plain cut on Low (Settings or Auto's step down) */
const introStill = (r: Renderer | null) => getSettings().quality === 'low' || !!r?.low || r?.quality === 'low';
function Sel({ client, pick, children }: { client: GameClient; pick: (c: GameClient) => readonly unknown[]; children: () => ReactNode }) {
  useClientSel(client, sel(pick));
  return <>{children()}</>;
}
const tickPick: (c: GameClient) => readonly unknown[] = (c) => [c.emits];
/* (a part's own pick, or per message with the switch off) */
const sel = (pick: (c: GameClient) => readonly unknown[]) => (HUD_SEL ? pick : tickPick);
const js = (v: unknown) => JSON.stringify(v ?? null);
function ToastHost({ store, fallback }: { store: HudStore<Toast[]>; fallback: Toast[] | null }) {
  const stored = useHudStore(store);
  const toasts = fallback ?? stored;
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.key} className={`toast t${t.team}${t.icon ? ` i-${t.icon}` : ''}`}>
          <ToastGlyph icon={t.icon} />
          <span>{t.text.map((part, i) => (typeof part === 'string' ? part : <b key={i} className={`tc${part.team}`}>{part.text}</b>))}</span>
        </div>
      ))}
    </div>
  );
}
function CalloutHost({ store, fallback, replaying, calm: calmProp, low, hudT }: { store: HudStore<CalloutShown | null>; fallback: CalloutShown | null; replaying: boolean; calm: boolean; low: boolean; hudT: HudTicks }) {
  const stored = useHudStore(store);
  const callout = fallback ?? stored;
  /* (BANNER_TRIM) at Auto's trim step the banner comes calm, as with Fewer effects */
  const h = useHudTicks(hudT);
  const calm = calmProp || (BANNER_TRIM && h.trim);
  if (!callout || (replaying && callout.size !== 'big')) return null;
  return (
    <div key={callout.key} className={`callout t${callout.team} c-${callout.size}${callout.out ? ' out' : ''}${calm ? ' calm' : ''}${low ? ' low' : ''}`}>
      <b>{callout.text}</b>
      <span>
        {callout.name}
        {callout.sub && <i> · {callout.sub}</i>}
      </span>
    </div>
  );
}
/* the score bar: flag chips, scores, team dots, the clock, the map's name; the neutral flag's line */
/* your team's side of the score (a mark under it with team marks on, a11y.css score-col.mine; lib/colorVision.ts) */
const myScoreTeam = (client: GameClient) => (teamMarksOn(getSettings()) ? client.me?.team ?? 0 : 0);
function ScoreBar({ client, hudT, shownRef }: { client: GameClient; hudT: HudTicks; shownRef: React.MutableRefObject<ReadonlyMap<number, unknown>> }) {
  useClientSel(client, (c) => {
    if (!HUD_FINE) return [c.state, c.players, c.me, c.room, c.mapDef, c.map, c.end] as const;
    const s = c.state;
    /* what the bar shows: the phase and clock, the scores, the flags' carriers (and whether a carrier is hidden from
       you), who is on each team */
    let flags = '';
    for (const f of s.flags) flags += `${f.i}:${f.carrier ?? 0}${f.carrier && hiddenFromMe(c, f.carrier, shownRef.current) ? 'h' : ''},`;
    return [s.phase, s.phaseEnds, s.score[0], s.score[1], JSON.stringify(s.endless ?? null), stateTeams(s), stateTeams(s) > 2 ? `${teamScore(s, 3)}:${teamScore(s, 4)}` : '', flags, rosterKey(c), c.me?.team, c.room, c.mapDef, c.map, c.end] as const;
  });
  const st = client.state, room = client.room;
  const remaining = st.phaseEnds ? st.phaseEnds - client.serverTickNow(performance.now()) : 0;
  /* (every flag of that kind: a map may have several, game/flagCue.ts chipCarrier; the one taken from you shown first,
     "+1" for each other one out) */
  const viewer = client.me?.team || undefined;
  const chipOf = (team: number) => chipCarrier(client.map?.flags ?? [], st.flags, team, (id) => client.players.get(id)?.team, viewer);
  const carrierOf = (team: number) => chipOf(team).id;
  /* who has a flag, as the HUD names them: a cloaked enemy hidden from you is "Hidden" */
  const carrierName = (id: number) => {
    const c = client.players.get(id);
    return hiddenFromMe(client, id, shownRef.current) ? 'Hidden' : `${c?.bot ? '🤖 ' : ''}${c?.name ?? 'Someone'}`;
  };
  /* (the chip's name: "+1" when more flags of that kind are out) */
  const chipName = (team: number) => {
    const c = chipOf(team);
    return c.id ? `${carrierName(c.id)}${c.more ? ` +${c.more}` : ''}` : undefined;
  };
  return (
    <>
      <div className="hud-score">
        <FlagChip team={TEAM_RED} taken={!!carrierOf(TEAM_RED)} by={chipName(TEAM_RED)} byTeam={client.players.get(carrierOf(TEAM_RED))?.team} show={room?.mode === 'ctf'} mine={client.me?.team || undefined} cv={currentPack()} />
        {/* (no red and blue score in a hangout, a solo race or Light trails: their own line says how it's going) */}
        {!modeHidesScore(room?.mode, raceTeams(room?.private ? room.settings.rules : undefined), !miniOf(client.mapDef)?.teams) && !st.endless && (
          <span className={`score-col left${myScoreTeam(client) === TEAM_RED ? ' mine' : ''}`}>
            <span className="score red" aria-label={`Red ${st.score[0]}${myScoreTeam(client) === TEAM_RED ? ', your team' : ''}`}>{st.score[0]}</span>
            <TeamDots client={client} team={TEAM_RED} />
          </span>
        )}
        {/* 4-team games (shared/fourTeams.ts): green beside red, gold beside blue */}
        {stateTeams(st) > 2 && !modeHidesScore(room?.mode, raceTeams(room?.private ? room.settings.rules : undefined), !miniOf(client.mapDef)?.teams) && (
          <span className="score-col left">
            <span className="score t3" style={{ color: 'var(--team3)' }}>{teamScore(st, 3)}</span>
            <TeamDots client={client} team={3} />
          </span>
        )}
        <div className="hud-clock">
          {/* the last 10 seconds: the clock turns red and pulses each second */}
          {/* the sandbox: a game that's on with no clock (phaseEnds 0) */}
          {st.phase === 'playing' && !st.phaseEnds && <span className="time dim">{room?.mode === 'hang' ? 'Hangout' : st.endless ? 'Endless' : 'Sandbox'}</span>}
          {/* clutch time (shared/clutch.ts): the seconds left before it stops at the latest */}
          {st.phase === 'playing' && !!st.clutch && <ClutchClock h={hudT} client={client} ends={st.clutch} />}
          {/* Eggball's added time (server eggadd.rs): "+0:20" counting down in place of the clock while it runs */}
          {st.phase === 'playing' && !!st.egg?.add && !st.clutch && <EggAddedClock h={hudT} client={client} ends={st.egg.add.ends} />}
          {st.phase === 'playing' && !!st.phaseEnds && !st.clutch && !st.egg?.add && (REACT_QUIET ? <HudClock h={hudT} client={client} ends={st.phaseEnds} /> : <span key={remaining <= 10 * TICK_RATE ? Math.ceil(remaining / TICK_RATE) : 'clock'} className={`time${remaining <= 10 * TICK_RATE ? ' warn' : ''}`}>{remaining <= 10 * TICK_RATE ? lastSecs(remaining) : fmtDuration(remaining)}</span>)}
          {st.phase === 'overtime' && <span className="time ot">Overtime</span>}
          {st.phase === 'countdown' && <span className="time">Starting</span>}
          {st.phase === 'warmup' && <span className="time dim">{room?.mode === 'hang' ? 'Hangout' : 'Warmup'}</span>}
          {st.phase === 'ended' && <span className="time dim">Final</span>}
          { }
          {/* Eggball's halves (game/eggPlay.tsx): which half it is, under the clock */}
          {st.phase === 'playing' && !!st.egg?.half && <span className="sub egg-half">{st.egg.add ? tGame('game.eggAdded') : eggHalfLabel(st.egg.half)}</span>}
          <span className="sub hud-map-name" title={room?.mapName}>
            
            {room?.testing && <span className="test-badge">Testing</span>}
          </span>
          <UnevenTeams client={client} />
        </div>
        {stateTeams(st) > 3 && !modeHidesScore(room?.mode, raceTeams(room?.private ? room.settings.rules : undefined), !miniOf(client.mapDef)?.teams) && (
          <span className="score-col right">
            <span className="score t4" style={{ color: 'var(--team4)' }}>{teamScore(st, 4)}</span>
            <TeamDots client={client} team={4} />
          </span>
        )}
        {!modeHidesScore(room?.mode, raceTeams(room?.private ? room.settings.rules : undefined), !miniOf(client.mapDef)?.teams) && !st.endless && (
          <span className={`score-col right${myScoreTeam(client) === TEAM_BLUE ? ' mine' : ''}`}>
            <span className="score blue" aria-label={`Blue ${st.score[1]}${myScoreTeam(client) === TEAM_BLUE ? ', your team' : ''}`}>{st.score[1]}</span>
            <TeamDots client={client} team={TEAM_BLUE} />
          </span>
        )}
        <FlagChip team={TEAM_BLUE} taken={!!carrierOf(TEAM_BLUE)} by={chipName(TEAM_BLUE)} byTeam={client.players.get(carrierOf(TEAM_BLUE))?.team} show={room?.mode === 'ctf'} mine={client.me?.team || undefined} cv={currentPack()} />
      </div>
      {room?.mode === 'nf' && (
        <div className="nf-status">
          <FlagChip team={0} taken={!!carrierOf(0)} byTeam={client.players.get(carrierOf(0))?.team} show mine={client.me?.team || undefined} cv={currentPack()} />
          {carrierOf(0) ? (() => { const c = client.players.get(carrierOf(0)!); return <span><b className={`nf-who t${c?.team ?? 0}`} data-testid="nf-who">{carrierName(carrierOf(0))}</b> has it</span>; })() : <span>Flag is in the middle</span>}
        </div>
      )}
    </>
  );
}
/* your powerups: Space's one first, each with its seconds (its own second from hudTicks) */
function PuBar({ client, hudT, store, fallback, myOilRef, myFlagsRef }: { client: GameClient; hudT: HudTicks; store: HudStore<Partial<Record<PowerupKind, number>>>; fallback: Partial<Record<PowerupKind, number>> | null; myOilRef: React.MutableRefObject<number>; myFlagsRef: React.MutableRefObject<number> }) {
  useHudTicks(hudT);
  const stored = useHudStore(store);
  useClientSel(client, (c) => [c.me, c.mySpace.join(), c.myOil, c.mySitters, c.myJets] as const);
  const myPu = fallback ?? stored;
  const tickNow = client.serverTickNow(performance.now());
  const lastFlags = myFlagsRef.current;
  /* (popped, the Oil slicks you had stay shown) */
  const myOilNow = client.myOil;
  if (myOilNow > 0) myOilRef.current = myOilNow;
  /* Space's order (constants.ts spaceOrder: first picked up, first used), as prediction has it for your ball: the bar
     shows those powerups first, in that order, and marks the one Space fires. Popped, the order they were picked up. */
  const held = Object.keys(myPu) as PowerupKind[];
  const fromAct = (a: number): PowerupKind | undefined => (a === ACT_BOMB ? (myPu.freeze ? 'freeze' : 'blast') : ACT_KIND[a]);
  const live = client.mySpace.map(fromAct).filter((k): k is PowerupKind => !!k && !!myPu[k]);
  const queue = live.length ? live : spaceOrder((k) => !!myPu[k], (k) => held.indexOf(k));
  const spacePu = queue[0];
  /* Dungeon and Boss fight: Space is a Strike (the Dash powerup underneath), shown as its own chip */
  const dgRun = !!dungeonData(client);
  const puOrder = [...queue, ...held.filter((k) => !queue.includes(k))].filter((k) => !(dgRun && k === 'dash'));
  return (
    <div className="pu-bar">
      {dgRun && client.me && client.me.team !== TEAM_SPEC && <StrikeChip client={client} />}
      <ItemChip client={client} />
      {puOrder.map((k) => [k, myPu[k] ?? 0] as const).map(([k, end]) => (
        <div key={k} className={`pu-chip ${k}${k === spacePu ? ' space' : ''}`} style={EXTRA_PU_COLOR[k] ? ({ '--pu': EXTRA_PU_COLOR[k] } as React.CSSProperties) : undefined}>
          {k === spacePu ? <kbd className="pu-space">Space</kbd> : null}
          {puInfoNow(client, k).name}{k === 'dash' || k === 'blink' || k === 'oil' || k === 'sitter' || k === 'jet' ? <i className="pu-charges">{'●'.repeat(k === 'oil' ? myOilRef.current : k === 'sitter' ? client.mySitters : k === 'jet' ? client.myJets : (k === 'dash' ? dashCharges : blinkCharges)(lastFlags))}</i> : null}{k === 'heavy' ? <i className={`pu-heavy${client.myHeavy.on ? ' on' : ''}`}><span style={{ width: `${Math.round((100 * client.myHeavy.left) / POWER.heavyTicks)}%` }} /></i> : null} <b>{Math.max(0, Math.ceil((end - tickNow) / TICK_RATE))}</b>
        </div>
      ))}
    </div>
  );
}

/* the Rust test room's region (its name's, which World gave it, else the room's own word; shared/rustTest.ts), and
   "US West · Rust test" */
const rustRegionOf = (room: { region?: string; id?: string } | null | undefined) => rustRoomRegion(room?.id) ?? (room?.region && REGION_LABEL[room.region] ? room.region : null);
const rustWhere = (room: { region?: string; id?: string } | null | undefined) => {
  const r = rustRegionOf(room);
  return r && REGION_LABEL[r] ? `${REGION_LABEL[r]} · ${RUST_LABEL}` : RUST_LABEL;
};
/* (REACT_QUIET) NetStat and the clock reading game/hudTicks.ts: they render again each second on their own */
function NetStatLive({ h, client, showFps, auto, lag, region, runsOn, rust, hostedBy, minPing }: { h: HudTicks; client: GameClient; showFps: boolean; auto: boolean; lag: string; region?: string; runsOn?: RoomRuns; rust?: boolean; hostedBy?: GameClient['hostedBy']; minPing?: number }) {
  useHudTicks(h);
  /* (AUTO2) the notch line, when Auto has turned something down */
  const line = useHudStore(autoNotch);
  /* (HUD_MEMO: the ping graph is drawn once a beat, not on every page render) */
  const tr = client.transportName;
  const el = useMemo(() => <NetStat lag={lag} region={region} runsOn={runsOn} rust={rust} hostedBy={hostedBy} minPing={minPing} history={shownHistory(client)} ping={shownPing(client)} behind={client.serverBehind()} fps={showFps ? h.fps : null} skips={showFps ? h.skips : 0} worst={h.worst} quality={auto ? h.quality : undefined} autoLine={auto ? line : ''} transport={tr} />, [h, h.beat, h.fps, h.quality, client, showFps, auto, lag, region, runsOn, rust, hostedBy, minPing, line, tr]);
  return HUD_MEMO ? el : <NetStat lag={lag} region={region} runsOn={runsOn} rust={rust} hostedBy={hostedBy} minPing={minPing} history={shownHistory(client)} ping={shownPing(client)} behind={client.serverBehind()} fps={showFps ? h.fps : null} skips={showFps ? h.skips : 0} worst={h.worst} quality={auto ? h.quality : undefined} autoLine={auto ? line : ''} transport={tr} />;
}
function ClutchClock({ h, client, ends }: { h: HudTicks; client: GameClient; ends: number }) {
  useHudTicks(h);
  const left = Math.max(0, Math.ceil((ends - (h.clock || client.serverTickNow(performance.now()))) / TICK_RATE));
  return <span className="time ot clutch" data-testid="clutch-clock">Clutch time {left}</span>;
}
function EggAddedClock({ h, client, ends }: { h: HudTicks; client: GameClient; ends: number }) {
  useHudTicks(h);
  const left = ends - (h.clock || client.serverTickNow(performance.now()));
  return <span className="time egg-added" data-testid="egg-added-clock">+{fmtDuration(left)}</span>;
}
function HudClock({ h, client, ends }: { h: HudTicks; client: GameClient; ends: number }) {
  useHudTicks(h);
  const remaining = ends - (h.clock || client.serverTickNow(performance.now()));
  return <span key={remaining <= 10 * TICK_RATE ? Math.ceil(remaining / TICK_RATE) : 'clock'} className={`time${remaining <= 10 * TICK_RATE ? ' warn' : ''}`}>{remaining <= 10 * TICK_RATE ? lastSecs(remaining) : fmtDuration(remaining)}</span>;
}
/* Ping, jitter and frame rate, with a small graph of the last 40 seconds so spikes are easy to see. */
function FloorTag({ def, floor }: { def: MapDef; floor: number }) {
  const f = floorsOf(def);
  if (!f) return null;
  const plane = f.kinds[floor] === 'plane';
  const stack = plane ? 0 : f.kinds.filter((k) => k === 'floor').length;
  /* (yours in the stack: its place among the floors) */
  const on = plane ? -1 : f.kinds.slice(0, floor + 1).filter((k) => k === 'floor').length - 1;
  return (
    <div className="hud-floor" data-tip={floorsTip(f)} data-testid="floor-tag" aria-label={`${layerLabel(def, floor)}. ${floorsTip(f)}`}>
      <IconFloors n={plane ? 1 : stack} on={plane ? 0 : on} size={18} />
      <b>{layerLabel(def, floor)}</b>
      <span>{floorsLabel(f)}</span>
    </div>
  );
}

/* Auto quality's step, said quietly for about 3 s on its own line under the top right (never moving what's above it) */
function AutoNote() {
  const note = useHudStore(autoNote);
  return note ? <div className="hud-auto-note" role="status" data-testid="auto-note">{note}</div> : null;
}

/* (START_LIGHT) the graph's three colors from the CSS, read again only when the page's theme or look classes change: a
   computed style read on each new ping forced a style pass in the middle of React's commit (119 ms in a game's first
   10 s at CPU 4x without a GPU) */
let ngCols: { k: string; c: { g: string; o: string; b: string } } | null = null;
function netGraphColors(cv: HTMLCanvasElement) {
  const de = document.documentElement, k = `${de.className}|${de.getAttribute('style') ?? ''}|${JSON.stringify(de.dataset)}|${document.body.className}`;
  if (START_LIGHT && ngCols?.k === k) return ngCols.c;
  const cs = getComputedStyle(cv);
  const c = { g: cs.getPropertyValue('--ng-good').trim() || '#4fd68a', o: cs.getPropertyValue('--ng-ok').trim() || '#ffd23f', b: cs.getPropertyValue('--ng-bad').trim() || '#ff4d6d' };
  ngCols = { k, c };
  return c;
}
/* (NETSTAT_CANVAS) the ping graph on a canvas: the same 40 bars at the same places (x = i * 1.6, 1.2 wide, at least 1
   tall) in the CSS's colors, redrawn when the history changes; its backing store follows the screen's scale */
const NetGraph = memo(function NetGraph({ history, max }: { history: number[]; max: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current, g = cv?.getContext('2d');
    if (!cv || !g) return;
    const dpr = window.devicePixelRatio || 1, w = Math.round(64 * dpr), h = Math.round(18 * dpr);
    if (cv.width !== w || cv.height !== h) {
      cv.width = w;
      cv.height = h;
    }
    const col = netGraphColors(cv);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, 64, 18);
    for (let i = 0; i < history.length; i++) {
      const v = history[i], bh = Math.max(1, (Math.min(v, max) / max) * 18);
      g.fillStyle = v < 80 ? col.g : v < 160 ? col.o : col.b;
      g.fillRect(i * 1.6, 18 - bh, 1.2, bh);
    }
  }, [history, max]);
  return <canvas ref={ref} className="net-graph" width={64} height={18} aria-hidden />;
});
function connLines({ region, runsOn, rust, hostedBy, transport, ping, autoLine, fps, skips = 0, worst = 0, jitter = 0 }: { region?: string; runsOn?: RoomRuns; rust?: boolean; hostedBy?: GameClient['hostedBy']; transport?: 'ws' | 'wt'; ping: number; autoLine: string; fps?: number | null; skips?: number; worst?: number; jitter?: number }): ConnLine[] {
  const out: ConnLine[] = [];
  if (hostedBy) out.push(['Server', hostedBy.you ? 'Hosted by you' : `Hosted by ${hostedBy.name}`, 'net-conn-server']);
  else if (rust) out.push(['Server', region ? `${regionName(region)} · ${RUST_LABEL}` : RUST_LABEL, 'net-conn-server']);
  else if (region) out.push(['Server', regionRuns(regionName(region), runsOn, runsOn === 'dedicated' ? DEDICATED_CITY[region] : null), 'net-conn-server']);
  out.push(['Connection', transport === 'wt' ? 'WebTransport' : 'WebSocket', 'net-conn-transport']);
  out.push(['Ping', `${ping} ms${SIM.added() ? ` (+${SIM.added()})` : ''}${jitter > 15 ? ` ±${jitter}` : ''}`, 'net-conn-ping']);
  out.push(['Netcode', netName(getSettings(), autoLine, !!followNote.value), 'net-conn-netcode']);
  /* (frame pacing: refreshes skipped and the slowest frame, the last second; game/framePacing.ts) */
  if (fps) out.push(['Frames', `${fps} fps${skips ? `, ${skips} skipped` : ''}${worst ? `, slowest ${Math.round(worst)} ms` : ''}`, 'net-conn-fps']);
  if (rust) out.push(['', RUST_NOTE, 'net-conn-note']);
  else if (runsOn === 'cloud' && !hostedBy) out.push(['', BACKUP_NOTE, 'net-conn-note']);
  return out;
}
const connTip = (lines: ConnLine[]) => lines.map(([k, v]) => (k ? `${k}: ${v}` : v)).join(' · ');

/* the readout's ping: the round trip without the time it waited in a stopped room (shared/pingSplitLive.ts) */
const shownPing = (client: GameClient) => (PING_SPLIT_LIVE && client.netPing ? client.netPing : client.ping);
const shownHistory = (client: GameClient) => (PING_SPLIT_LIVE && client.netHistory.length ? client.netHistory : client.pingHistory);
function NetStat({ history, ping, behind = 0, fps, skips = 0, worst = 0, lag, quality, region, runsOn, rust, hostedBy, minPing, autoLine = '', transport = 'ws' }: { history: number[]; ping: number; behind?: number; fps: number | null; skips?: number; worst?: number; lag: string; quality?: string; region?: string; runsOn?: RoomRuns; rust?: boolean; hostedBy?: GameClient['hostedBy']; minPing?: number; autoLine?: string; transport?: 'ws' | 'wt' }) {
  const jitter = history.length > 1 ? Math.round(history.slice(1).reduce((a, v, i) => a + Math.abs(v - history[i]), 0) / (history.length - 1)) : 0;
  const level = ping < 80 ? 'good' : ping < 160 ? 'ok' : 'bad';
  const max = Math.max(100, ...history);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => (ref.current ? watchFit(ref.current) : undefined), []);
  /* (Add ping's share of it, game/simLink.ts: "312 ms (+250)") */
  const added = SIM.added();
  const fitKey = `${rust}|${region}|${runsOn}|${hostedBy?.name}|${hostedBy?.you}|${fps !== null}|${skips > 0}|${quality}|${autoLine}|${jitter > 15}|${behind > 0}|${minPing}|${added}`;
  useLayoutEffect(() => {
    if (ref.current) fitSoon(ref.current);
  }, [fitKey]);
  return (
    <div ref={ref} className={`netstat ${level}`} title={connTip(connLines({ region, runsOn, rust, hostedBy, transport, ping, autoLine, fps, skips, worst, jitter }))}>
      {NETSTAT_CANVAS ? <NetGraph history={history} max={max} /> : (
        <svg width="64" height="18" viewBox="0 0 64 18" aria-hidden>
          {history.map((v, i) => {
            const h = Math.max(1, (Math.min(v, max) / max) * 18);
            return <rect key={i} x={i * 1.6} y={18 - h} width="1.2" height={h} className={v < 80 ? 'g' : v < 160 ? 'o' : 'b'} />;
          })}
        </svg>
      )}
      {rust && <b className="nreg" data-testid="net-region"><Where region={region} kind={RUST_LABEL} /> ·</b>}
      {!rust && region && <b className="nreg" data-testid="net-region"><Where region={region} kind={runsOn ? RUNS_SHORT[runsOn] : null} /> ·</b>}
      {/* a hosted game: whose computer runs it (the ping is to that computer, through the relay) */}
      {hostedBy && <b className="nreg" data-testid="hosted-by">{hostedBy.you ? 'Hosted by you' : `Hosted by ${hostedBy.name}`} ·</b>}
      {/* (the transport isn't shown here any more; kept, hidden, for tools that read it: scratchpad wt-check) */}
      {transport === 'wt' && <b hidden data-testid="net-transport">WebTransport</b>}
      {/* (the numbers in fixed-width slots: a ping or frame rate gaining a digit never moves the row) */}
      <span><span className="nnum">{ping}</span> ms{added > 0 && <span className="nsim" data-testid="net-sim"> (+{added})</span>}</span>
      {jitter > 15 && <span className="jit">±<span className="nnum">{jitter}</span></span>}
      {/* the room stopping (a long tick, a pause), apart from the network (shared/pingSplitLive.ts) */}
      {behind > 0 && <span className="nbehind" data-testid="server-behind">Server behind <span className="nnum">{behind}</span> ms</span>}
      {/* Minimum ping (RoomSettings.minPing): everyone plays at this ping or more */}
      {!!minPing && <span className="nmin" data-testid="min-ping-note" title="Everyone plays at this ping or more">Min ping {minPing}</span>}
      {/* (Auto's steps aren't spelled out here: the netcode badge's small mark, its hover and Quick settings say them;
         on phones, where the badge isn't shown, the mark is here: .nauto) */}
      {fps !== null && <span className={skips ? 'fps skips' : 'fps'} data-testid="fps-readout"><span className="nnum">{fps}</span> fps<span className="fps-skip-slot" data-testid={skips ? 'fps-skips' : undefined} aria-hidden={skips ? undefined : true} style={skips ? undefined : { visibility: 'hidden' }}> · {Math.min(skips, 999)} skipped</span>{!autoLine && quality && quality !== 'high' ? ` · ${quality === 'medium' ? 'Med' : 'Low'}` : ''}</span>}
      {!!autoLine && <span className="nauto" title={autoPlain(autoLine)} aria-label={autoPlain(autoLine)} data-testid="net-auto">↓</span>}
    </div>
  );
}

/* the readout's region and server kind, "South America · Dedicated": the kind and the long name are parts the readout
   drops when it runs out of room (ui/readoutFit.ts, game.css [data-fit]); the short name shows in the long one's place.
   With no region, the kind is the whole label and stays. */
function Where({ region, kind }: { region?: string; kind: string | null }) {
  if (!region) return <>{kind}</>;
  const long = regionName(region), short = regionShort(region);
  return (
    <>
      <span className="nr-long">{long}</span>
      {short !== long && <span className="nr-short">{short}</span>}
      {kind && <span className="nr-kind"> · {kind}</span>}
    </>
  );
}

const LAG_TOAST_MS = 4000;
/* an adaptive transport notice (Play's onPathNote): a new one replaces the one up (never two), a lag warning beside it stays */
type PathShown = { key: number; text: string; act?: string; onAct?: () => void };
/* the phone layout's width (game.css max-width: 640px), kept as the window is resized */
const PHONE_Q = '(max-width: 640px)';
function usePhone(): boolean {
  const [on, setOn] = useState(() => typeof matchMedia !== 'undefined' && matchMedia(PHONE_Q).matches);
  useEffect(() => {
    if (typeof matchMedia === 'undefined') return;
    const m = matchMedia(PHONE_Q);
    const f = () => setOn(m.matches);
    f();
    m.addEventListener('change', f);
    return () => m.removeEventListener('change', f);
  }, []);
  return on;
}
function LagToasts({ lag, path }: { lag: string; path: HudStore<PathShown | null> }) {
  const [list, setList] = useState<{ key: number; text: string; until: number; path?: true; act?: string; onAct?: () => void }[]>([]);
  const seq = useRef(0);
  const note = useHudStore(path);
  useEffect(() => {
    if (!lag) return;
    const now = performance.now();
    setList((l) => (l.some((x) => x.text === lag) ? l.map((x) => (x.text === lag ? { ...x, key: ++seq.current, until: now + LAG_TOAST_MS } : x)) : [...l, { key: ++seq.current, text: lag, until: now + LAG_TOAST_MS }].slice(-3)));
  }, [lag]);
  useEffect(() => {
    if (!note) return;
    setList((l) => [...l.filter((x) => !x.path), { key: ++seq.current, text: note.text, until: performance.now() + LAG_TOAST_MS * (note.act ? 2 : 1), path: true as const, act: note.act, onAct: note.onAct }].slice(-3));
  }, [note]);
  useEffect(() => {
    if (!list.length) return;
    const next = Math.min(...list.map((x) => x.until)) - performance.now();
    const t = setTimeout(() => setList((l) => l.filter((x) => x.until > performance.now() + 16)), Math.max(16, next));
    return () => clearTimeout(t);
  }, [list]);
  if (!list.length) return null;
  return (
    <div className="lag-toasts" role="status">
      {list.map((x) => (
        <div key={x.key} className={`lag-toast${x.act ? ' act' : ''}`} style={{ animationDuration: `${LAG_TOAST_MS * (x.act ? 2 : 1)}ms` }}>
          {x.text}
          {x.act && <button type="button" data-testid="path-note-act" onClick={() => { x.onAct?.(); setList((l) => l.filter((y) => y.key !== x.key)); }}>{x.act}</button>}
        </div>
      ))}
    </div>
  );
}

/* a cloaked enemy whose ball isn't in your snapshots (server-side Cloak): a player on the other team with no ball drawn.
   Spectators and teammates always get every ball. */
function hiddenFromMe(client: GameClient, id: number, shown: ReadonlyMap<number, unknown>) {
  const p = client.players.get(id), mine = client.me?.team ?? TEAM_SPEC;
  return !!p && mine !== TEAM_SPEC && p.team !== TEAM_SPEC && p.team !== mine && !shown.has(id);
}

/* A flag's state in the score bar: home (solid on its team's tint, still), or taken (lifted, a ring in the carrier's
   team color that pulses unless effects are reduced, and the carrier's name under it when there's room). Flags here
   go home the moment a carrier pops, so there's no dropped state to show. */
/* cv: the color vision preset (Settings > Accessibility), so a change redraws it in the new team colors */
const FlagChip = memo(function FlagChip({ team, taken, show, by, byTeam, mine }: { team: number; taken: boolean; show: boolean; by?: string; byTeam?: number; mine?: number; cv?: string }) {
  if (!show) return null;
  const color = team === TEAM_RED ? COLORS.red : team === TEAM_BLUE ? COLORS.blue : COLORS.yellow;
  const ring = byTeam === TEAM_RED ? COLORS.red : byTeam === TEAM_BLUE ? COLORS.blue : '#e9eef7';
  const cue = taken ? flagCue(mine, team, byTeam) : null;
  const said = flagCueLabel(cue, team);
  return (
    <span className={`flag-chip ${taken ? 'taken' : 'home'}${cue ? ` ${cue}` : ''}`} data-testid={cue === 'bad' ? 'flag-alarm' : cue === 'good' ? 'flag-held' : undefined} style={{ ['--flag' as string]: color, ['--ring' as string]: ring }} title={said ? (by ? `${said} (${by})` : said) : taken ? (by ? `Taken by ${by}` : 'Taken') : 'Home'} role={said ? 'img' : undefined} aria-label={said || undefined} data-by={by}>
      <svg width="26" height="28" viewBox="0 0 18 20" aria-hidden>
        <path d="M4 2v17" stroke="#e9eef7" strokeWidth="2" strokeLinecap="round" />
        <path d="M5 2.5l11 3.5-11 4z" fill={color} />
      </svg>
      {cue === 'good' && (
        <svg className="flag-cue-mark good" width="17" height="17" viewBox="0 0 17 17" aria-hidden>
          <circle cx="8.5" cy="8.5" r="7.5" />
          <path d="M4.8 8.8l2.4 2.4 5-5.2" />
        </svg>
      )}
      {cue === 'bad' && (
        <svg className="flag-cue-mark bad" width="18" height="17" viewBox="0 0 18 17" aria-hidden>
          <path d="M9 1.2l7.8 14H1.2z" />
          <path d="M9 6v4.4M9 12.6v.4" />
        </svg>
      )}
      {taken && by && <span className="flag-by">{by}</span>}
    </span>
  );
}, (a, b) => HUD_MEMO && a.team === b.team && a.taken === b.taken && a.show === b.show && a.by === b.by && a.byTeam === b.byTeam && a.mine === b.mine && a.cv === b.cv);

/* which chat the box sends to; 'group' only while you're in a group (lib/group.ts); 'squad' (your team's own chat,
   named by its tag) only in a scrim (ui/teamChat.tsx) */
type ChatMode = null | 'all' | 'team' | 'group' | 'squad';
type GameChatLine = ChatLine & { group?: boolean; label?: string };
let chatDraft = '';
/* group chat as game chat lines (the game's box) */
/* `room`: the game's own lines. The group's notes that say what the game already said ("Some Ball 1 left." from both
   the room and the group when someone leaves both) show once, as the game's line. */
function groupGameLines(lines: GroupChatLine[], room: readonly ChatLine[] = []): GameChatLine[] {
  /* (one line per group message id, whatever path brought it) */
  const seen = new Set<number>();
  const said = room.filter((c) => c.system);
  const echo = (l: GroupChatLine) => !!l.sys && l.got > -Infinity && said.some((c) => c.text === l.text && Math.abs(c.at - l.got) < 15_000);
  return lines.filter((l) => !seen.has(l.id) && !!seen.add(l.id) && !echo(l)).slice(-50).map((l) => ({ id: -1, name: l.name, team: 0, text: l.text, toTeam: false, system: l.sys, at: l.got > -Infinity ? l.got : -1e15 + l.id, key: 1e9 + l.id, user: l.user, group: true }));
}

/* a group chat line's sender as a player in this game (their account; never a bot), for the talking mark */
function groupLinePlayer(client: GameClient, user: string | undefined): number | null {
  const u = user?.toLowerCase();
  if (!u) return null;
  for (const p of client.players.values()) if (!p.bot && p.user?.toLowerCase() === u) return p.id;
  return null;
}

function Chat({ client, open, setOpen, inputRef, myTeam }: { client: GameClient; open: ChatMode; setOpen: (v: ChatMode) => void; inputRef: React.RefObject<HTMLInputElement>; myTeam: Team }) {
  useClientSel(client, (c) => [c.chat, c.players, c.me] as const);
  const grp = useGroup();
  const [text, setText] = useState('');
  const [, tick] = useReducer((n: number) => n + 1, 0);
  /* a click in the chat (to select and copy text) keeps it open; Escape still closes it */
  const keepOpen = useRef(false);
  useEffect(() => {
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, []);
  useIgnores();
  /* Whisper on a name (player cards, guest names): the box opens with /w Name typed */
  useEffect(() => addWhisperHost(whisperHost(client, (name) => {
    setText(whisperPrefix(name));
    setOpen('all');
    setTimeout(() => inputRef.current?.focus());
  })), [client, setOpen]);
  const specOff = useSpecChatOff(client);
  /* the box open: the game's chat (whispers too) counts as read (lib/chatUnread.ts) */
  useChatLook('game', !!open);
  const now = performance.now();
  /* ignored players' lines are dropped (and spectators' when that's off); one quiet line says how many */
  /* group chat joins the game chat, tagged: one stream with the group page (lib/group.ts). The last 50 come along
     into the game; lines from before this page (got -Infinity) sort first and only show with the box open */
  const groupLines: GameChatLine[] = grp.code ? groupGameLines(grp.lines, client.chat) : [];
  /* the channel the box is on is the column's too (lib/playWindow.ts) */
  useEffect(() => {
    if (open) setChatChannel(open, !!grp.code);
  }, [open]);
  const squad = useScrimTeamChat(client.me?.tt?.tag);
  for (const l of squad.lines) groupLines.push({ id: -1, name: l.name, team: 0, text: l.text, toTeam: false, at: l.got, key: 2e9 + l.id, user: l.user, group: true, label: squad.tag });
  const all: GameChatLine[] = groupLines.length ? [...client.chat, ...groupLines].sort((a, b) => a.at - b.at) : client.chat;
  const recent = all.filter((c) => open || now - c.at < 12000);
  /* Game chat set to Team only or Off (Settings): those lines just aren't shown, with no count */
  /* Notifications off for a kind (joins, pops): its feed lines just aren't shown, with no count */
  const wanted = recent.filter((c) => undefined);
  const shown = wanted.filter((c) => !hiddenLine(c, specOff));
  const lines = foldVotes((foldQuick(shown))).slice(open ? -14 : -7);
  const hiddenCount = wanted.length - shown.length;
  return (
    <div className={`chat${open ? ' open' : ''}`} onPointerDown={(e) => { if (open && e.target !== inputRef.current) keepOpen.current = true; }}>
      <div className="chat-lines">
        {lines.map((c) => c.whisper ? <WhisperLine key={c.key} client={client} line={c} /> : c.fun && c.system ? null : quickOf(c) ? <QuickLine key={c.key} line={c} nameOf={(l) => <PlayerName player={{ ...(client.players.get(l.id) ?? {}), name: l.name, user: client.players.get(l.id)?.user ?? l.user }} className={`chat-name t${l.team}`} />} /> : (
          <div key={c.key} className={`chat-line${c.system ? ' sys' : ''}${c.toTeam ? ` team t${c.team}` : ''}${c.spec ? ' spec' : ''}${c.group ? ' grp-line-game' : ''}`}>
            {c.group && <span className="grp-tag">{c.label ?? 'GROUP'}</span>}
            {c.spec && <span className="spec-tag">SPEC</span>}
            {!c.system && !c.group && client.players.get(c.id)?.plus && <PlusIcon />}
            {!c.system && !c.group && <BoardTitleMark t={client.players.get(c.id)?.board} />}
            {!c.system && !c.group && (client.players.get(c.id)?.user ?? c.user) && null}
            {!c.system && (() => {
              /* registered players' names open their card */
              const pl = c.group ? undefined : client.players.get(c.id);
              /* the line keeps its sender's account, so someone who has since left is still a link */
              return <PlayerName player={{ ...(pl ?? {}), name: c.name, user: c.group ? c.user : pl?.user ?? c.user }} className={`chat-name t${c.team}`} />;
            })()}
            {/* talking in voice right now, in their channel's look (never on your own lines; a group line: the member's
                player in this game, by account) */}
            {!c.system && (() => {
              const id = c.group ? groupLinePlayer(client, c.user) : c.id;
              return id !== null && <SpeakingMark id={id} chat />;
            })()}
            {/* a bot's line: the bot tag, as beside bot names everywhere (server/botChat.ts) */}
            {c.bot && <BotTag p={{ bot: true, botLevel: client.players.get(c.id)?.botLevel }} />}
            {c.system ? <SysText client={client} text={voteText(c)} /> : <span className="chat-text"><ChatText text={c.text} /></span>}
            {/* a vote's line: its button to vote too (ui/voteChip.tsx) */}
            {lineVote(c) && <VoteChip client={client} line={c} />}
          </div>
        ))}
        {hiddenCount > 0 && <div className="chat-hidden">{hiddenCount} {hiddenCount === 1 ? 'message' : 'messages'} hidden</div>}
      </div>
      {open && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim() && open === 'squad') void squad.send(text.trim()).catch(() => {});
            else if (text.trim() && open === 'group') void sendGroupChat(text.trim()).catch(() => {});
            else if (switchCommand(text, client)) {}
            else if (text.trim()) client.send({ t: 'chat', text, toTeam: open === 'team' });
            setText('');
            chatDraft = '';
            setOpen(null);
          }}
        >
          {/* who hears it, always in view with a small Tab beside it (game.css); a tap (or Tab, Shift+Tab back) switches
              between everyone, team and group, and Enter opens on it next time (lib/chatCycle.ts) */}
          <span
            className={`chat-mode cyc t${open === 'team' ? myTeam : 0}${open === 'group' || open === 'squad' ? ' grp-mode' : ''}`}
            role="button"
            data-testid="chat-channel"
            title="Switch (Tab)"
            onPointerDown={(e) => {
              e.preventDefault();
              const next = cycle(channelOrder(!!grp.code, !!squad.tag), open ?? 'all', 1);
              pickChannel(next, !!grp.code);
              setOpen(next);
            }}
          >
            {open === 'squad' ? squad.tag : open === 'group' ? 'Group' : open === 'team' ? 'Team' : 'All'}
          </span>
          <input
            ref={inputRef}
            aria-label={open === 'team' ? 'Team chat message' : open === 'group' ? 'Group chat message' : 'Chat message'}
            value={text}
            maxLength={chatMax(text)}
            onChange={(e) => {
              setText(e.target.value);
              chatDraft = e.target.value;
            }}
            onBlur={() => {
              if (keepOpen.current) {
                keepOpen.current = false;
                return;
              }
              /* the window lost the focus (a screenshot's crosshair, Cmd+Tab, a notification): the box stays open and
                 gets the focus back with the window, so the next keys are still typed. It closed here, and the rest of
                 the message played as game keys: Space a dash or a throw, the egg's key an egg */
              if (!document.hasFocus()) return;
              setOpen(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setOpen(null);
                chatDraft = '';
              }
              /* Tab cycles who hears it (Shift+Tab back), kept for next time */
              if (e.key === 'Tab') {
                e.preventDefault();
                const next = cycle(channelOrder(!!grp.code, !!squad.tag), open ?? 'all', e.shiftKey ? -1 : 1);
                pickChannel(next, !!grp.code);
                setOpen(next);
              }
              e.stopPropagation();
            }}
          />
          {/* Hide slurs, swearing and links, as in Settings (ui/chatFilters.tsx); the box keeps the cursor after */}
          <ChatFilters onShut={() => inputRef.current?.focus()} />
        </form>
      )}
    </div>
  );
}

/* Your degree bar: fills from where you were to where you are, rolling over (with a flash) at each new degree. */
/* The end screen's XP, told in order: each line of the breakdown lands with a tick and the total counts up with it,
   then the bar fills (what you had in grey, what you just earned in gold). */
const XP_STEP_MS = 280, XP_FIRST_MS = 450;
/* an end screen put back after the page's own update (lib/endKeepRules.ts): shown as it ended, nothing played again */
const keptEnds = new WeakSet<object>();
const endStore = () => {
  try {
    return sessionStorage;
  } catch {
    return null;
  }
};

function EarnedXp({ xp, total, parts, credits, restCredits, still }: { xp: number; total?: number; parts: [string, number][]; credits?: number; restCredits?: number; still?: boolean }) {
  const [shown, setShown] = useState(still ? parts.length : 0);
  const [count, setCount] = useState(parts.length && !still ? 0 : xp);
  useEffect(() => {
    if (still) return;
    const timers = parts.map((_, i) => setTimeout(() => {
      setShown(i + 1);
      sfx.tick();
    }, XP_FIRST_MS + i * XP_STEP_MS));
    return () => timers.forEach(clearTimeout);
  }, [parts.length]);
  /* the total follows the lines that have landed, counting rather than jumping */
  const target = shown >= parts.length ? xp : parts.slice(0, shown).reduce((a, [, n]) => a + n, 0);
  useEffect(() => {
    let raf = 0;
    const from = count, t0 = performance.now();
    const step = (now: number) => {
      const u = Math.min(1, (now - t0) / 220);
      setCount(Math.round(from + (target - from) * u));
      if (u < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);
  const barDelay = still ? 0 : XP_FIRST_MS + parts.length * XP_STEP_MS + 150;
  return (
    <>
      <span className="v" data-end-still={still ? '' : undefined}>{count < 0 ? '−' : '+'}{Math.abs(count)} XP{credits ? <span className="end-credits"> <Coin size={16} /> +{credits} TagCoins</span> : null}</span>
      {total !== undefined && <XpBar total={total} gained={xp} delay={barDelay} still={still} />}
      {parts.length > 0 && (
        /* where the XP came from */
        <span className="xp-parts">
          {parts.map(([what, n], i) => (
            <span key={what} className={`xp-part${n < 0 ? ' minus' : ''}${i < shown ? ' in' : ''}`}><span>{what}</span><b>{n < 0 ? '−' : '+'}{Math.abs(n)}</b></span>
          ))}
          {/* the rested bonus's credits (already in the credits total), after the XP lines */}
          {restCredits ? <span className={`xp-part cr${shown >= parts.length ? ' in' : ''}`}><span>Rested bonus</span><b><Coin size={12} /> +{restCredits}</b></span> : null}
        </span>
      )}
    </>
  );
}

function XpBar({ total, gained, delay = 500, still }: { total: number; gained: number; delay?: number; still?: boolean }) {
  const from = Math.max(0, total - gained);
  /* (still: filled as it ended, no level-up chime again) */
  const [xp, setXp] = useState(still ? total : from);
  const [flash, setFlash] = useState(0);
  useEffect(() => {
    if (still) return;
    let raf = 0, last = levelForXp(from);
    const start = performance.now() + delay, dur = Math.min(2600, 1200 + gained * 6);
    const tick = (now: number) => {
      const u = Math.max(0, Math.min(1, (now - start) / dur));
      const v = from + (total - from) * (1 - (1 - u) ** 3);
      setXp(v);
      const lv = levelForXp(v);
      if (lv > last) {
        last = lv;
        setFlash((n) => n + 1);
        sfx.unlockChime();
      }
      if (u < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [from, total, gained, delay, still]);
  const lv = levelForXp(xp);
  const lo = xpForLevel(lv), hi = xpForLevel(lv + 1);
  const k = lv >= MAX_DEGREE ? 1 : (xp - lo) / Math.max(1, hi - lo);
  const prevK = levelForXp(from) === lv ? (from - xpForLevel(lv)) / Math.max(1, hi - lo) : 0;
  return (
    <div className="xpbar-end" key={flash}>
      <div className="xpbar-row">
        <span className={`xpbar-lv${flash ? ' up' : ''}`}>{lv}°</span>
        <div className="xpbar-track">
          <div className="xpbar-old" style={{ width: `${prevK * 100}%` }} />
          <div className="xpbar-fill" style={{ width: `${k * 100}%` }} />
        </div>
        <span className="xpbar-lv next">{Math.min(MAX_DEGREE, lv + 1)}°</span>
      </div>
      <span className="xpbar-num">{Math.floor(xp - lo)} / {hi - lo} XP</span>
    </div>
  );
}

/* Watching a game: who you're following, switch player, auto (follows flag carriers), free camera, or join in. */
const KONAMI = ['ArrowUp', 'ArrowUp', 'ArrowDown', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowLeft', 'ArrowRight', 'Enter'];
/* the Fast mode offer showed this visit (Play's frame-time watch) */
let fastOffered = false;
let konami: string[] = [];

/* "Back in 7": the wait before you're on the field again, and why when it isn't just a pop. */
function BackIn({ client, at, why }: { client: GameClient; at: number; why?: 'rejoin' }) {
  const [, tick] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const t = setInterval(tick, 250);
    return () => clearInterval(t);
  }, []);
  const left = Math.ceil((at - client.serverTickNow(performance.now())) / TICK_RATE);
  if (left <= 0) return null;
  return (
    <div className="back-in" role="status">
      <b>Back in {left}</b>
      {why === 'rejoin' && <span>You left less than a minute ago</span>}
    </div>
  );
}

/* Under each score: a dot per ball on that team (hollow = a bot), so 3 v 2 is plain at a glance. */
function TeamDots({ client, team }: { client: GameClient; team: Team }) {
  /* (HUD_MEMO: the players list is replaced on a 'players' message, so the sort is redone only then) */
  const [roster] = useClientSel(client, (c) => [HUD_FINE ? teamRoster(c, team) : c.players] as const);
  const list = useMemo(() => [...client.players.values()].filter((p) => p.team === team && !p.spare), [roster, team, client]);
  if (!list.length) return null;
  const people = list.filter((p) => !p.bot).length;
  return (
    <span className={`team-dots t${team}`} title={`${list.length} on ${teamName(team).toLowerCase()}${list.length > people ? `, ${list.length - people} ${list.length - people === 1 ? 'bot' : 'bots'}` : ''}`} aria-label={`${list.length} players`}>
      {/* up to 6 a dot each; a bigger team shows its count */}
      {list.length > 6 ? <b>{list.length}</b> : list.map((p) => <i key={p.id} className={p.bot ? 'bot' : undefined} />)}
    </span>
  );
}

/* Uneven teams: "3 v 2" in the middle of the score bar. */
/* a line (or a two-row card) of the mode's own above the score: whatever floats above the score moves up past it */
function modeLineClass(mode: string | undefined, party: boolean) {
  if (mode === 'race' || mode === 'trails' || mode === 'knock' || (mode === 'mini' && party)) return ' mode-tall';
  if (mode === 'mini' || mode === 'infect' || mode === 'hang' || mode === 'egg' || mode === 'disc') return ' mode-line';
  return '';
}

function UnevenTeams({ client }: { client: GameClient }) {
  useClientSel(client, sel((c) => [c.room?.mode, stateTeams(c.state), rosterKey(c)]));
  const n = (t: Team) => [...client.players.values()].filter((p) => p.team === t && !p.spare).length;
  const r = n(TEAM_RED), b = n(TEAM_BLUE);
  /* (uneven on purpose in Infection, and nothing to even out in a hangout) */
  if (client.room?.mode === 'infect' || client.room?.mode === 'hang') return null;
  /* 4-team games: "3 v 2 v 3 v 3" */
  const k = stateTeams(client.state);
  if (k > 2) {
    const c = teamIds(k).map(n);
    return c.every((x) => x === c[0]) || c.some((x) => !x) ? null : <span className="uneven">{c.join(' v ')}</span>;
  }
  if (r === b || !r || !b) return null;
  return <span className="uneven">{r} v {b}</span>;
}

/* Counts that just went up, as a number that changes on each rise (0 = no flash), so a flash can replay. */
function useCountFlash(counts: { playing: number; watching: number }) {
  const prev = useRef(counts);
  const [flash, setFlash] = useState({ playing: 0, watching: 0 });
  useEffect(() => {
    const p = prev.current;
    if (counts.playing > p.playing) setFlash((f) => ({ ...f, playing: f.playing + 1 }));
    if (counts.watching > p.watching) setFlash((f) => ({ ...f, watching: f.watching + 1 }));
    prev.current = counts;
  }, [counts.playing, counts.watching]);
  return flash;
}


const roomCountLine = (c: { playing: number; guests: number; bots: number; spectating: number }) =>
  [`${c.playing} playing${c.guests ? ` (${c.guests} ${c.guests === 1 ? 'guest' : 'guests'})` : ''}`, ...(c.bots ? [`${c.bots} ${c.bots === 1 ? 'bot' : 'bots'}`] : []), `${c.spectating} spectating`].join(', ');
function RoomCount({ client }: { client: GameClient }) {
  useClientSel(client, (c) => [c.players, c.room, c.me] as const);
  const all = [...client.players.values()];
  const playing = all.filter((p) => p.team !== TEAM_SPEC && !p.bot && !p.spare);
  const guests = playing.filter((p) => !p.registered).length;
  const bots = all.filter((p) => p.bot && p.team !== TEAM_SPEC).length;
  const watching = all.filter((p) => p.team === TEAM_SPEC && !p.bot && !p.spare).length;
  /* someone arrived: the count that went up flashes for a moment */
  const flash = useCountFlash({ playing: playing.length, watching });
  /* the groups that came in together, one of each */
  const groups = [...new Map(all.filter((p) => p.group && !p.bot).map((p) => [p.group!.n, p] as const)).values()].sort((a, b) => a.group!.n - b.group!.n);
  return (
    <div className="room-count" aria-label={`Who's in this game: ${roomCountLine({ playing: playing.length, guests, bots, spectating: watching })}`} tabIndex={0} data-testid="room-count">
      <span key={`p${flash.playing}`} className={flash.playing ? 'rc-flash' : undefined}><b>{playing.length}</b> playing{guests > 0 && <span className="rc-guests"> ({guests} {guests === 1 ? 'guest' : 'guests'})</span>}</span>
      {bots > 0 && <span><b>{bots}</b> {bots === 1 ? 'bot' : 'bots'}</span>}
      <span key={`w${flash.watching}`} className={flash.watching ? 'rc-flash' : undefined}><IconEye size={13} /> <b>{watching}</b> spectating</span>
      {/* hover: the names */}
      <div className="room-count-pop">
        {(
          [
            ['Playing', playing],
            ['Spectating', all.filter((p) => p.team === TEAM_SPEC && !p.bot && !p.spare)],
            ['Bots', all.filter((p) => p.bot && p.team !== TEAM_SPEC)],
          ] as const
        ).filter(([label, list]) => label !== 'Bots' || list.length > 0).map(([label, list]) => (
          <div key={label}>
            <span className="k">{label}</span>
            {list.length ? list.map((p) => (
              <span key={p.id} className={`room-count-name t${p.team}`} data-bot={p.bot ? '' : undefined}>
                {p.bot && <FlairSlot p={p} size={13} />}{p.name}{!p.registered && !p.bot && <em> guest</em>}<GroupMark p={p} />
                {/* (staff spectating normally: the shield, like on their profile) */}
                {label === 'Spectating' && p.user && null}
                {!p.bot && <YourNetMark id={p.id} />}
              </span>
            )) : <span className="muted">No one</span>}
          </div>
        ))}
        <SpecChatSwitch client={client} />
        {groups.length > 0 && (
          <div>
            <span className="k">Groups</span>
            {groups.map((p) => (
              <span key={p.group!.n} className="room-count-name rc-group">
                <GroupMark p={p} />
                {p.group!.code ? <a href={`/group/${p.group!.code}`} target="_blank" rel="noopener">{p.group!.name ?? 'Group'}</a> : <span className="muted">Private group</span>}
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/* A gentle break reminder on the end screen after a long day or many games in a row (lib/breaks.ts). Counted
   once per game you played in, when its end first shows; never shown mid-game. */
const breakSeen = new WeakSet<object>();
function BreakNudge({ client }: { client: GameClient }) {
  const settings = useSettings();
  const [msg, setMsg] = useState<string | null>(null);
  const r = client.end;
  useEffect(() => {
    if (!r || breakSeen.has(r)) return;
    breakSeen.add(r);
    const me = r.players.find((p) => p.id === client.you);
    if (!me || !me.stats || me.stats.playTicks < 30 * TICK_RATE) return;
    /* signed in: the reminder adds the rested bonus when a break now earns it (server/records.ts RESTED), and the nav's
       Rested chip catches up */
    const m = restedNudge(noteGamePlayed((me.stats.playTicks / TICK_RATE) * 1000), r.xp !== undefined ? r.restReady : undefined);
    if (r.xp !== undefined) void refreshMe();
    if (m && settings.breakReminders !== false) setMsg(m);
  }, [r]);
  if (!msg) return null;
  return (
    <div className="break-nudge" role="status">
      <span aria-hidden>☕</span>
      <span>{msg}</span>
      <button className="pcard-x" aria-label="Hide" onClick={() => setMsg(null)}><IconX size={14} /></button>
    </div>
  );
}

/* In the watching badge's hover card: spectators' chat on or off for this game (Settings turns it off everywhere) */
function SpecChatSwitch({ client }: { client: GameClient }) {
  const off = useSpecChatOff(client);
  if (getSettings().showSpecChat === false) return <div className="rc-spec-chat muted small">Spectator chat off in Settings</div>;
  return (
    <label className="rc-spec-chat">
      <input type="checkbox" checked={!off} onChange={(e) => setSpecChatOff(client, !e.target.checked)} />
      <span>Spectator chat this game</span>
    </label>
  );
}

function escWithPeople(client: GameClient): boolean {
  const me = client.me;
  if (!me || client.room?.mode === 'hang' || client.state.phase === 'ended' || me.team === TEAM_SPEC || me.team <= 0) return false;
  let n = 0;
  for (const x of client.players.values()) if (!x.bot && x.team !== TEAM_SPEC && x.team > 0) n++;
  return n >= 2;
}
/* a cup match or a scrim you're playing in: leaving leaves your team a player short, so it asks (the leave guard) */
function teamMatchAsk(client: GameClient, seated: boolean): LeaveAsk | null {
  if (!seated || client.end) return null;
  if (client.room?.cup) return { title: 'Leave this cup match?', text: 'Your team plays on a player short.' };
  if (client.room?.scrim) return { title: 'Leave this scrim?', text: 'Your team plays on a player short.' };
  return null;
}

function LeaveButton({ client, to, className, children }: { client: GameClient; to: string; className: string; children: React.ReactNode }) {
  useClientSel(client, sel((c) => [c.state.phase, c.me?.team, c.end]));
  const ph = client.state.phase;
  const seated = !!client.me && client.me.team !== TEAM_SPEC && !client.end && (ph === 'countdown' || ph === 'playing' || ph === 'overtime');
  const counts = seated && leaveCounts(client);
  useEffect(() => {
    if (counts) refreshFreeLeaves();
  }, [counts]);
  const asks = seated && (!!rankedHold(client) || counts || !!teamMatchAsk(client, seated));
  return (
    <button className={className} title="Leave" data-testid="leave-game" onClick={() => (playExit ? playExit() : (leavingGame(), leaveGame(to, !asks)))}>
      {children}
    </button>
  );
}

/* Watching: hop to another live game. Busiest first, and each press moves on to the next one, round and round. */
function NextGame({ client }: { client: GameClient }) {
  const [busy, setBusy] = useState(false);
  const [none, setNone] = useState(false);
  const go = async () => {
    setBusy(true);
    setNone(false);
    try {
      const r = await api<{ rooms: { id: string; custom: boolean; code: string | null; humans: number; phase: string; locked?: boolean }[] }>('/rooms');
      const here = client.room?.id;
      const live = r.rooms.filter((x) => x.humans > 0 && x.phase !== 'ended' && !x.locked).sort((a, b) => b.humans - a.humans || a.id.localeCompare(b.id));
      if (live.length < 2 && live[0]?.id === here) return setNone(true);
      if (!live.length) return setNone(true);
      /* the game after this one in the list (or the first) */
      const i = live.findIndex((x) => x.id === here);
      const next = live[(i + 1) % live.length];
      if (next.id === here) return setNone(true);
      navigate(next.custom && next.code ? `/g/${next.code}?watch=1` : `/watch?room=${next.id}`);
    } catch {
      setNone(true);
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    if (!none) return;
    const t = setTimeout(() => setNone(false), 2500);
    return () => clearTimeout(t);
  }, [none]);
  return (
    <button className="btn sm ghost" data-testid="next-game" disabled={busy} title="Spectate another live game" onClick={() => void go()}>
      {none ? 'No other games' : 'Next game'}
    </button>
  );
}

/* away: the scoreboard is up, so the bar slides down out of its way */
function WatchBar({ client, view, controls, away }: { client: GameClient; view: { mode: 'auto' | 'follow' | 'free'; id: number }; controls: { next: () => void; prev: () => void; auto: () => void; free: () => void } | null; away?: boolean }) {
  useClientTick(client);
  /* only someone on a team counts as who you're watching (never yourself, or another spectator) */
  const p0 = client.players.get(view.id);
  const p = p0 && p0.team !== TEAM_SPEC && p0.id !== client.you ? p0 : null;
  const anyone = [...client.players.values()].some((x) => x.team !== TEAM_SPEC);
  const k = getSettings().keys;
  const barRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const bar = barRef.current, play = bar?.closest('.play') as HTMLElement | null, hud = play?.querySelector('.hud-top') as HTMLElement | null;
    if (!bar || !play || !hud) return;
    /* (and a phone's Chat button, which sits just above the score, moves up over the bar) */
    const fit = () => {
      const top = hud.getBoundingClientRect().top, bottom = play.getBoundingClientRect().bottom;
      bar.style.bottom = play.classList.contains('score-low') && hud.offsetHeight ? `${Math.max(0, Math.round(bottom - top)) + 10}px` : '';
      const chat = play.querySelector('.touch-chat') as HTMLElement | null;
      if (chat) {
        chat.style.bottom = '';
        const over = Math.round(bottom - bar.getBoundingClientRect().top) + 8;
        if (over > parseFloat(getComputedStyle(chat).bottom)) chat.style.bottom = `${over}px`;
      }
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(hud);
    ro.observe(play);
    ro.observe(bar);
    const mo = new MutationObserver(fit);
    mo.observe(play, { attributes: true, attributeFilter: ['class'], childList: true });
    return () => {
      ro.disconnect();
      mo.disconnect();
      const chat = play.querySelector('.touch-chat') as HTMLElement | null;
      if (chat) chat.style.bottom = '';
    };
  }, []);
  return (
    <>
    <div className={`watch-bar${away ? ' away' : ''}`} ref={barRef} data-testid="watch-bar" aria-hidden={away || undefined}>
      <button className="icon-btn" onClick={() => controls?.prev()} aria-label="Previous player" disabled={view.mode === 'free' || !anyone}>‹</button>
      <div className="watch-who">
        <span className="k">{view.mode === 'free' ? 'Free camera' : view.mode === 'auto' ? 'Watching · auto' : 'Watching'}</span>
        <b className={p ? `t${p.team}` : ''}>{view.mode === 'free' ? `${keyLabel(k.up[0])}${keyLabel(k.left[0])}${keyLabel(k.down[0])}${keyLabel(k.right[0])} to move` : p ? p.name : anyone ? '…' : 'No one playing'}</b>
      </div>
      <button className="icon-btn" onClick={() => controls?.next()} aria-label="Next player" disabled={view.mode === 'free' || !anyone}>›</button>
      <button className={`chip${view.mode === 'auto' ? ' on' : ''}`} onClick={() => controls?.auto()} title={`Auto (${keyLabel(k.action[0])})`}>Auto</button>
      <button className={`chip${view.mode === 'free' ? ' on' : ''}`} onClick={() => controls?.free()} title="Free camera (F)">Free</button>
      {/* spectators cheer for a team or both (ui/cheer.tsx) */}
      <CheerButtons client={client} />
{/* (out of the round, you're still in the game: back next round, so no hopping or joining) */}
      {client.me?.team === TEAM_SPEC && <NextGame client={client} />}
      {!isTouch() && client.me?.team === TEAM_SPEC && <button className="btn primary sm" onClick={() => client.send({ t: 'team', team: [...client.players.values()].filter((x) => x.team === TEAM_RED && !x.spare).length <= [...client.players.values()].filter((x) => x.team === TEAM_BLUE && !x.spare).length ? TEAM_RED : TEAM_BLUE })}>Join game</button>}
      {/* join when a spot opens: a 5 second count, then you're in (game/spotJoinLive.ts) */}
      {!isTouch() && client.me?.team === TEAM_SPEC && <SpotJoinToggle client={client} />}
    </div>
    <SpotCountdown client={client} />
    </>
  );
}

/* Short tips while you join and while the countdown runs. */
const TIPS = [
  'Diagonals are faster: hold two arrows at once.',
  'Your flag has to be home before you can score.',
  'Touch whoever has your flag to send it straight back.',
  'Boosts launch you the way you’re already rolling.',
  'Two boosts in a row don’t stack. A boost on your own team tile does.',
  'A Rolling Bomb saves you from a tag, a spike or a black hole, and gets you through a closed gate.',
  'Press Space to set off your Rolling Bomb early.',
  'Juke Juice makes you quicker to turn, not faster at the top.',
  'TagBall pops any enemy you touch for 20 seconds.',
  'Right after you grab a flag you can’t be tagged for a moment.',
  'Bombs push every ball nearby, the one that set it off too.',
  'Hit a ramp fast enough and you fly over spikes.',
  'Rubber walls send you back with most of your speed.',
  'Ice is slippery: turn early, or spin out.',
  'Hold a button to turn its gates your team’s color.',
  'Press M to see the whole map.',
  'Esc for the scoreboard. The gear for quick settings.',
  'Press U to toot your horn.',
  'Your own team’s tiles speed you up, unless you’re carrying a flag.',
  'A pop sends you back in 3 seconds.',
];

/* eggball has no flags: its own tips */
const EGG_TIPS = [
  'Click to throw the egg where you point, or F to throw it the way you’re going.',
  'Carry the egg into your color’s end zone to score.',
  'Throwing slows you down for a second.',
  'Throw into the wall you’re on and it bounces straight back to you.',
  'Bank a pass off a wall to a teammate in the end zone: 2 points.',
  'An enemy who catches your throw within 3 seconds pops you.',
  'Touch whoever has the egg to pop them and take it.',
  'After a goal, the team that was scored on kicks off from the middle.',
];

function Tip({ egg, mode }: { egg?: boolean; mode?: readonly string[] | null }) {
  const list = mode?.length ? mode : egg ? EGG_TIPS : TIPS;
  const [i, setI] = useState(() => Math.floor(Math.random() * list.length));
  useEffect(() => {
    const t = setInterval(() => setI((n) => (n + 1) % list.length), 6000);
    return () => clearInterval(t);
  }, [list]);
  return <span key={i} className="tip">{list[i % list.length]}</span>;
}

/* The big 3, 2, 1: follows the server clock frame by frame, changes exactly on the second, and pulses once per number. */
/* last: the final 5 seconds of a game, smaller and see-through so play stays visible */
/* the clock's last 10 seconds, in tenths: 0:09.4 */
const lastSecs = (ticks: number) => { const v = Math.max(0, ticks / TICK_RATE).toFixed(1); return `0:${v.length < 4 ? '0' : ''}${v}`; };

function adminRuns(client: GameClient) {
  const r = client.room;
  return undefined;
}
const AdminTag = () => <span className="admin-tag">Admin</span>;
/* (a group's leader in a public game where everyone playing is in the group: lib/group.ts groupEnds) */
function pauseAdmin(client: GameClient) {
  const r = client.room;
  return undefined;
}
function canPause(client: GameClient, admin = true) {
  /* (Play alone on a course: the page's own pause, any time the course runs) */
  if (client.localPause) return !client.end;
  const r = client.room, ph = client.state.phase;
  if (!r || r.sandbox || client.end || !(ph === 'countdown' || ph === 'playing' || ph === 'overtime')) return false;
  return (r.private && !!(client.me?.host || client.me?.cohost)) || (admin && adminRuns(client));
}
/* paused and not counting back in: resume; otherwise pause (a press during the 3-2-1 stops it) */
function togglePause(client: GameClient, admin = true) {
  if (client.localPause) return client.localPause.toggle();
  if (!canPause(client, admin)) return;
  const p = client.state.pause;
  client.send({ t: 'pause', on: !(p && p.go === undefined) });
}
const mmss = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}`;
function PauseBanner({ client }: { client: GameClient }) {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    const t = setInterval(() => setNow(performance.now()), 100);
    return () => clearInterval(t);
  }, []);
  const p = client.state.pause;
  if (!p) return null;
  const left = client.pauseLeft(now);
  if (left !== null) {
    const n = Math.max(1, Math.ceil(left / 1000));
    return (
      <>
        <div className="pause-veil" />
        <div key={n} className="banner big pause-count" data-testid="pause-count">{n}</div>
        {canPause(client) && <button className="btn sm pause-now" data-testid="pause-now" onClick={() => client.send({ t: 'pause', on: false, now: true })}>Go now</button>}
      </>
    );
  }
  const auto = client.pauseAuto(now);
  const key = keyLabel(getSettings().keys.pause?.[0] ?? '');
  /* an admin: +2 min and Hold (shared/pause.ts), only where the room says it takes them (pause.staff) */
  const admin = pauseAdmin(client);
  const resumes = canPause(client) && (!p.hold || admin);
  return (
    <>
    <div className="pause-veil" />
    <div className="pause-banner" role="status" data-testid="pause-banner">
      <b>Paused</b>
      <span>by {p.by}</span>
      {p.hold && <span data-testid="pause-held">Paused by staff</span>}
      {resumes ? (
        <div className="pause-btns">
          <button className="btn primary sm" data-testid="pause-resume" onClick={() => togglePause(client)}>Resume in 3{key && canPause(client, false) && <kbd>{key}</kbd>}</button>
          <button className="btn sm" data-testid="pause-resume-now" onClick={() => client.send({ t: 'pause', on: false, now: true })}>Resume now</button>
        </div>
      ) : null}
      {admin && p.staff && !p.hold && (
        <div className="pause-btns">
          <button className="btn sm" data-testid="pause-extend" title={PAUSE_EXTEND_TIP} onClick={() => client.send({ t: 'pause', on: true, extend: true })}>+2 min</button>
          <button className="btn sm" data-testid="pause-hold" title={PAUSE_HOLD_TIP} onClick={() => client.send({ t: 'pause', on: true, hold: true })}>Hold</button>
        </div>
      )}
      {auto !== null && <small>Resumes in {mmss(auto)}</small>}
    </div>
    </>
  );
}

function Countdown({ client, ends, last }: { client: GameClient; ends: number; last?: boolean }) {
  /* seconds left, to the frame; the big number pulses once a second (its key) */
  const [secs, setSecs] = useState(0);
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const v = Math.max(0, (ends - client.serverTickNow(performance.now())) / TICK_RATE);
      /* (REACT_QUIET: a new state only when what it shows changes, not every frame) */
      setSecs((p) => (REACT_QUIET && Math.ceil(p) === Math.ceil(v) && (!last || p.toFixed(1) === v.toFixed(1)) ? p : v));
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [client, ends]);
  const n = Math.ceil(secs);
  if (n <= 0 || (last && n > 5)) return null;
  /* the game's last seconds count in tenths; the start stays 3, 2, 1 */
  return <div key={n} className={`banner big${last ? ' end-count' : ''}`}>{last ? secs.toFixed(1) : n}</div>;
}

type EscView = 'board' | 'quick' | 'keys' | 'keyedit' | 'emotes' | 'admin';
/* the host's Change course (Change map off a course), in the Esc menu and on the end screen: opens the course panel */
function CourseButton({ client, sm, onOpen }: { client: GameClient; sm?: boolean; onOpen?: () => void }) {
  return (
    <button type="button" className={`btn${sm ? ' sm' : ''}`} data-testid="course-change" onClick={() => { onOpen?.(); openCourses(); }}>
      {isCourseMap(client.map?.def) ? tGame('game.course.change') : tGame('game.course.changeMap')}
    </button>
  );
}
/* the course panel when open, and the host's own line for the course after this game (Clear takes it back) */
function CourseLayer({ client }: { client: GameClient }) {
  const st = useCourseNext();
  if (!canSwitch(client)) return null;
  const next = nextFor(client);
  return createPortal(
    <>
      {next && !st.open && !client.end && (
        <div className="cs-next-line" data-testid="cs-next-line">
          {tGame('game.course.next', { name: next.name })}
          <button type="button" className="icon-btn" aria-label={tGame('game.course.clear')} onClick={() => setNext(client, null)}>✕</button>
        </div>
      )}
      {st.open && <CourseSwitch client={client} />}
    </>,
    document.body,
  );
}
function GameMenu({ client, view, setView, newTab, onClose }: { client: GameClient; view: EscView; setView: (v: EscView) => void; newTab?: boolean; onClose: () => void }) {
  useClientTick(client);
  const s = useSettings();
  const grp = useGroup();
  const mod = undefined;
  /* Quick settings opened from the board goes back to it; from the corner gear it stands alone */
  const fromBoard = useRef(view === 'board');
  if (view === 'board') fromBoard.current = true;
  const sent = () => client.send({ t: 'cosmetics' });
  if (view === 'keyedit') return <GameKeys onBack={() => setView('keys')} onClose={onClose} onApplied={sent} />;
  if (view === 'emotes') {
    return (
      <div className="game-menu-wrap" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
        <div className="game-menu" role="dialog" aria-label="Emotes">
          <div className="game-menu-head">
            <button className="icon-btn" onClick={() => setView('keys')} aria-label="Back">‹</button>
            <h2 className="gm-head-title">Emotes</h2>
            <a href="/learn" target="_blank" rel="noopener" className="btn ghost sm">More emotes ↗</a>
            <button className="icon-btn" onClick={onClose} aria-label="Close">✕</button>
          </div>
          <GameEmotes onSaved={sent} />
        </div>
      </div>
    );
  }
  const admins = canAdminSet(client);
  if (view !== 'board') {
    const title = view === 'quick' ? 'Quick settings' : view === 'keys' ? 'Keys' : admins ? 'Admin' : 'Moderate';
    return (
      <div className="game-menu-wrap" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
        <div className={`game-menu gm-sheet gm-sheet-${view}`} role="dialog" aria-label={title}>
          <div className="game-menu-head">
            {(view !== 'quick' || fromBoard.current) && <button className="icon-btn" data-testid="gm-back" onClick={() => setView('board')} aria-label="Back">‹</button>}
            <h2 className="gm-head-title">{title}</h2>
            <button className="icon-btn" onClick={onClose} aria-label="Close">✕</button>
          </div>
          <div className="gm-panel" data-panel={view}>
            {view === 'quick' && <GmQuick s={s} view={<GmView client={client} s={s} />} newTab={newTab} onAll={() => { onClose(); navigate('/settings#display'); }} />}
            {view === 'keys' && (
              <>
                <GameKeysSection onApplied={sent} />
                <section className="gm-group">
                  <h3>Emotes</h3>
                  <GameEmotesEntry onOpen={() => setView('emotes')} />
                </section>
              </>
            )}
            {view === 'admin' && (
              <>
                {admins && null}
                <GameModTools client={client} />
              </>
            )}
          </div>
        </div>
      </div>
    );
  }
  const ph = client.state.phase;
  const live = ph === 'countdown' || ph === 'playing' || ph === 'overtime';
  /* the host; an admin anywhere (it won't count); a group's leader in a public game only the group plays */
  const adminHere = adminRuns(client);
  const canEnd = live && ((!!client.room?.private && !client.room.sandbox && !!(client.me?.host || client.me?.cohost)) || ((adminHere || groupEnds(client)) && (!!client.room?.private || ph !== 'countdown')));
  const paused = !!client.state.pause && client.state.pause.go === undefined;
  const pauseKey = getSettings().keys.pause?.[0];
  return (
    <div className="game-menu-wrap esc-wrap" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <Scoreboard client={client} pinned esc>
        <div className="gm-actions esc-acts">
          {/* (while the host has the game paused, Resume would read as unpausing it) */}
          <button className="btn primary sm" data-testid="gm-resume" onClick={onClose}>{paused ? 'Close' : 'Resume'}</button>
          {canPause(client) && (
            <button className="btn sm" data-testid="menu-pause" onClick={() => { togglePause(client); onClose(); }}>
              {paused ? 'Resume game' : 'Pause game'}
              {adminHere ? <AdminTag /> : pauseKey && <kbd>{keyLabel(pauseKey)}</kbd>}
            </button>
          )}
          {canEnd && (
            /* an admin in a public game: asks first, in the menu (it won't count) */
            <TwoStep ask="End the game?" ok="End" cancel="Keep playing" skip={!adminHere || !!client.room?.private} onOk={() => { client.send({ t: 'endGame' }); onClose(); }}>
              {(arm) => (
                <button className="btn sm danger" data-testid="menu-end" onClick={arm}>
                  {ph === 'countdown' ? 'Cancel start' : 'End game'}
                  {adminHere && <AdminTag />}
                </button>
              )}
            </TwoStep>
          )}
          {/* (off a course, Switch game below has the map picker and the modes: one control) */}
          {canSwitch(client) && (isCourseMap(client.map?.def) || !canSwitchGame(client)) && <CourseButton client={client} sm onOpen={onClose} />}
          {/* the host, or an admin anywhere but ranked: another map or mode now (ui/switchGame.tsx) */}
          {canSwitchGame(client) && (
            <button className="btn sm" data-testid="menu-switch" onClick={() => { onClose(); openSwitch(); }}>
              {tGame('game.switch.open')}
              {adminHere && <AdminTag />}
            </button>
          )}
          <span className="gm-actions-end">
            {GROUP_NOM_ON && grp.code && <button className="btn sm ghost" data-testid="gm-group-settings" onClick={() => { onClose(); void import('../ui/groupLive').then((m) => m.openGroupSettings(), () => {}); }}>Group settings</button>}
            {/* your group's members and friends on now, where they are, Join (ui/peoplePanel.tsx) */}
            <button className="btn sm ghost" data-testid="gm-people" onClick={() => { onClose(); openPeople(); }}>People</button>
            {grp.code && <button className="btn sm ghost" data-testid="gm-group-back" onClick={() => backToGroup()}>Back to group</button>}
            {client.room?.private && collabBack() && <a href={`/editor?collab=${collabBack()}`} className="btn sm ghost" onClick={(e) => { if (!plainClick(e)) return; e.preventDefault(); navigate(`/editor?collab=${collabBack()}`); }}>Back to editor</a>}
            <LeaveButton client={client} to="/" className="btn sm">Leave game</LeaveButton>
            <button type="button" className="icon-btn esc-gear" data-testid="esc-gear" title="Quick settings" aria-label="Quick settings" onClick={() => setView('quick')}>⚙</button>
          </span>
        </div>
        {/* the Casual and ranked lines without leaving (R8, ui/hangLine.tsx EscPlay): online games and places */}
        {HANG_QUEUE_LIVE && !newTab && !client.room?.sandbox && <EscPlay match={rankedRoom(client) || isRankedGame(client.state) ? 'ranked' : !!client.room?.cup || !!client.room?.scrim} people={escWithPeople(client)} />}
        <div className="esc-foot">
          <PhysicsTag room={client.room} />
          <button className="btn ghost sm" data-testid="gm-keys" onClick={() => setView('keys')}>Keys</button>
          {(admins) && <button className="btn ghost sm" data-testid="gm-tab-admin" onClick={() => setView('admin')}>{admins ? 'Admin' : 'Moderate'}</button>}
          {/* out of step with the server (balls jumping, a pop that never came): start over from the server's picture */}
          <button
            className="btn ghost sm"
            title="Fixes a game that looks out of step"
            onClick={() => {
              const c = client as GameClient & { resync?: () => void };
              if (c.resync) c.resync();
              else location.reload();
              onClose();
            }}
          >
            Resync
          </button>
          {/* Feedback (ui/feedback.tsx): a bug report with the last 15 s */}
          {FEEDBACK_LIVE && <button className="btn ghost sm" data-testid="gm-feedback" onClick={() => { onClose(); void openFeedback({ type: 'bug' }); }}>Feedback</button>}
          {/* a far server: a nearer one, a second press while playing (ui/serverNear.tsx) */}
          <FarServer client={client} />
          {/* this game's region without our own servers (ui/regionNote.tsx) */}
          {client.room?.runsOn !== 'dedicated' && <RegionNote region={client.room?.region} testid="gm-region-note" />}
          <BuildStamp />
        </div>
      </Scoreboard>
    </div>
  );
}

/* Quick settings' View row: the six views in one row (no key changes the view), then only the camera settings the view
   in use has. The rest are on the Settings page. */
function GmView({ client, s }: { client: GameClient; s: Settings }) {
  const v = viewFor(s, client.map?.def, viewLow(s, client.map?.def.id));
  const cam = groupById('camera');
  /* the camera follows the ball itself in chase and first person; up turns with the camera in chase, first person and manual */
  const camSwitches = cam.items.filter((i) => (i.key === 'camRelative' ? v === 'chase' || v === 'first' || v === 'manual' : v !== 'chase' && v !== 'first'));
  return (
    <section className="gm-group gm-view">
      <div className="gm-group-head">
        <h3>View</h3>
        <button className="gm-mini" disabled={!groupChanged(cam, s)} onClick={() => setSettings(groupReset(cam))}>Reset</button>
      </div>
      <div className="seg gm-views" role="radiogroup" aria-label="View">
        {VIEW_ORDER.map((m) => (
          <button key={m} role="radio" className={v === m ? 'on' : ''} aria-checked={v === m} onClick={() => setSettings(viewPatch(client.map?.def, m, s))} title={VIEW_LABEL[m]}>
            {/* (the short words on a phone, so all six fit) */}
            <span className="gm-v-long">{VIEW_SHORT[m]}</span>
            <span className="gm-v-short">{VIEW_TINY[m]}</span>
          </button>
        ))}
      </div>
      {v === 'tilted' && (
        <div className="gm-row" data-cam="angle">
          <span>Camera angle</span>
          <div className="seg" role="radiogroup" aria-label="Camera angle">
            {ANGLE_ORDER.map((a) => (
              <button key={a} role="radio" className={(s.camAngle ?? 'tilted') === a ? 'on' : ''} aria-checked={(s.camAngle ?? 'tilted') === a} onClick={() => setSettings({ camAngle: a })}>
                {ANGLE_SHORT[a]}
              </button>
            ))}
          </div>
        </div>
      )}
      {v === 'chase' && (
        <>
          <label className="range" data-cam="chase-dist">
            <span>Distance</span>
            <input type="range" min={0} max={2} step={1} value={s.chaseDist ?? 1} onChange={(e) => setSettings({ chaseDist: Number(e.target.value) })} />
            <b>{CHASE_DIST_LABEL[s.chaseDist ?? 1]}</b>
          </label>
          <label className="range" data-cam="chase-height">
            <span>Height</span>
            <input type="range" min={0} max={2} step={1} value={s.chaseHeight ?? 1} onChange={(e) => setSettings({ chaseHeight: Number(e.target.value) })} />
            <b>{CHASE_UP_LABEL[s.chaseHeight ?? 1]}</b>
          </label>
        </>
      )}
      {/* more 3D camera controls (CAM3D_MORE_LIVE): the widget, mouse look and its feel, while a 3D view is on */}
      {CAM3D_MORE_LIVE && v !== '2d' && (
        <>
          <div className="gm-row" data-cam="controls">
            <span>Camera controls</span>
            <div className="seg" role="radiogroup" aria-label="Camera controls">
              {CAM_CONTROLS_ORDER.map((c) => (
                <button key={c} role="radio" className={(s.camControls ?? 'show') === c ? 'on' : ''} aria-checked={(s.camControls ?? 'show') === c} onClick={() => setSettings({ camControls: c })}>
                  {CAM_CONTROLS_LABEL[c]}
                </button>
              ))}
            </div>
          </div>
          <div className="gm-row" data-cam="look">
            <span>Mouse look</span>
            <div className="seg" role="radiogroup" aria-label="Mouse look">
              {MOUSE_LOOK_ORDER.map((m) => (
                <button key={m} role="radio" className={(s.mouseLook ?? 'off') === m ? 'on' : ''} aria-checked={(s.mouseLook ?? 'off') === m} title={MOUSE_LOOK_LABEL[m]} onClick={() => setSettings({ mouseLook: m })}>
                  {MOUSE_LOOK_SHORT[m]}
                </button>
              ))}
            </div>
          </div>
          {(v === 'chase' || v === 'manual') && lookOn(s.mouseLook, v) && (
            <div className="gm-row" data-cam="tilt">
              <span>Tilt</span>
              <div className="seg" role="radiogroup" aria-label="Tilt">
                {LOOK_TILT_ORDER.map((t) => (
                  <button key={t} role="radio" className={(s.lookTilt ?? 'free') === t ? 'on' : ''} aria-checked={(s.lookTilt ?? 'free') === t} onClick={() => setSettings({ lookTilt: t })}>
                    {LOOK_TILT_LABEL[t]}
                  </button>
                ))}
              </div>
            </div>
          )}
          {(s.mouseLook ?? 'off') !== 'off' && (
            <label className="range" data-cam="sens">
              <span>Sensitivity</span>
              <input type="range" min={LOOK_SENS_MIN} max={LOOK_SENS_MAX} step={0.05} value={s.lookSens ?? 1} onChange={(e) => setSettings({ lookSens: Number(e.target.value) })} />
              <b>{(s.lookSens ?? 1).toFixed(2)}×</b>
            </label>
          )}
        </>
      )}
      {/* side-view maps (shared/boxy.ts sideZoom): see farther; your own pick in custom, solo and course games, the map's
          for everyone in public games. A pick sees no farther than the map's (fair view, game/fairView.ts), so only a
          map that shows farther has the slider */}
      {BOXY_LIVE && client.me?.team !== TEAM_SPEC && !!client.map?.gravity && sideZoom(client.map?.def, false) > 1 && (
        <label className={`range${client.room?.private ? '' : ' has-tip'}`} data-cam="side-zoom" data-tip={client.room?.private ? undefined : 'Public games show everyone the map’s view.'}>
          <span>Side view</span>
          <input type="range" min={0.75} max={sideZoom(client.map?.def, false)} step={0.25} value={Math.min(s.sideZoom || 0.75, sideZoom(client.map?.def, false))} disabled={!client.room?.private} onChange={(e) => setSettings({ sideZoom: Number(e.target.value) < 1 ? 0 : Number(e.target.value) })} />
          <b>{s.sideZoom && client.room?.private ? `${Math.round(sideZoom(client.map?.def, true, s.sideZoom) * 100)}%` : `Map ${Math.round(sideZoom(client.map?.def, false) * 100)}%`}</b>
        </label>
      )}
      {/* players all see the same field; zoom is for watching */}
      {client.me?.team === TEAM_SPEC && (
        <label className="range" data-cam="zoom">
          <span>Zoom</span>
          <input type="range" min={ZOOM_MIN} max={ZOOM_MAX} step={0.05} value={s.zoom} onChange={(e) => setSettings({ zoom: Number(e.target.value) })} />
          <b>{Math.round(s.zoom * 100)}%</b>
        </label>
      )}
      <div className="gm-switches">
        {camSwitches.map((i) => (
          <label key={i.key} className="gm-switch has-tip" data-tip={i.hint}>
            <span>{i.short ?? i.label}</span>
            <input type="checkbox" checked={switchValue(s, i.key)} onChange={(e) => setSettings({ [i.key]: e.target.checked })} />
            <i />
          </label>
        ))}
        {CAM3D_MORE_LIVE && v !== '2d' && (s.mouseLook ?? 'off') !== 'off' && (
          <label className="gm-switch" data-cam="invert">
            <span>Invert Y</span>
            <input type="checkbox" checked={!!s.lookInvert} onChange={(e) => setSettings({ lookInvert: e.target.checked })} />
            <i />
          </label>
        )}
      </div>
    </section>
  );
}

/* A public game with nobody to play against and bots off: offer to vote them in (alone, your vote is enough), with who
   voted. People-only public rooms (shared/findGameLive.ts PUBLIC_NO_BOTS) start with bots off: this is their opt-in. */
/* (its ✕ holds for the visit: the next game doesn't bring it back) */
const EMPTY_TIP_HIDDEN = 'tb:emptyTipHidden';
const emptyTipHidden = () => { try { return sessionStorage.getItem(EMPTY_TIP_HIDDEN) === '1'; } catch { return false; } };
/* a casual team game's matchup panel (game/eggLineup.tsx; eggUi.ts MATCHUP_MODES): not in an Endless run or a Party round */
const matchupCasual = (c: GameClient) => !isRankedGame(c.state) && !c.state.endless && !c.state.party && !!c.room?.mode && MATCHUP_MODES.includes(c.room.mode);
/* the panel's countdown (its gate is mounted): while the panel shows, the tip lives in it (inPanel), never also in the
   score's stack; once its few seconds are up (useMuGone) the tip is back in the stack */
const matchupUp = (c: GameClient) => c.state.phase === 'countdown' && (matchupCasual(c) || isRankedGame(c.state));
/* inPanel: the matchup panel's waiting line: this tip, or else the players so far while seats are open ("Players 3/8") */
function EmptyGameTip({ client, inPanel }: { client: GameClient; inPanel?: boolean }) {
  useClientSel(client, sel((c) => [c.you, c.state.phase, js(c.state.bots), c.me?.team, rosterKey(c), c.room?.settings?.teamSize]));
  const [hidden, setHiddenState] = useState(emptyTipHidden);
  const muGone = useMuGone();
  const setHidden = (v: boolean) => {
    setHiddenState(v);
    try { sessionStorage.setItem(EMPTY_TIP_HIDDEN, v ? '1' : '0'); } catch { /* private window */ }
  };
  const b = client.state.bots;
  const me = client.me;
  const room = client.room;
  const people = !b && !!room && !room.private && !room.sandbox && (room.settings?.teamSize ?? 0) > 1;
  if (!inPanel && matchupUp(client) && !muGone) return null;
  const seated = [...client.players.values()].filter((p) => (p.team === TEAM_RED || p.team === TEAM_BLUE) && !p.spare && !p.queued);
  const cap = 2 * Math.max(1, room?.settings?.teamSize ?? 0);
  /* (in the panel, when the tip has nothing to say: the real count while seats are open) */
  const count = inPanel && room && seated.length < cap ? <div className="mu-count" role="status" data-testid="mu-count">{tGame('game.lineup.players', { n: seated.length, of: cap })}</div> : null;
  if (hidden || !(people || b?.mode === 'backfill') || !me || me.team === TEAM_SPEC || client.state.phase === 'ended') return count;
  const other = me.team === TEAM_RED ? TEAM_BLUE : TEAM_RED;
  if ([...client.players.values()].some((p) => p.team === other && !p.spare)) return count;
  const mine = !!b?.votes.includes(client.you);
  return (
    <div className={inPanel ? 'mu-wait' : 'empty-tip'} role="status" data-testid="empty-tip">
      {b ? <IconBot size={16} /> : <IconUsers size={16} />}
      <span>Nobody else here yet.</span>
      {b && (
        <button className={`btn sm${mine ? ' on' : ' primary'}`} data-testid="bots-on-vote" onClick={() => client.send({ t: 'bots', on: !mine })}>
          {mine ? `Voted bots on ${b.votes.length}/${b.need}` : 'Vote bots on'}
        </button>
      )}
      {b && <Voters client={client} ids={b.votes} />}
      <button className="pcard-x" aria-label="Hide" onClick={() => setHidden(true)}><IconX size={14} /></button>
    </div>
  );
}

/* Public games: vote to switch bots on (in every empty seat) or off (a people-only room: none; else only standing in for
   players who leave a 3v3 or bigger game). More than half of the players decides; who voted shows beside it. */
function BotVote({ client }: { client: GameClient }) {
  const b = client.state.bots;
  if (!b || client.state.phase === 'ended' || !client.me || client.me.team === TEAM_SPEC) return null;
  const mine = b.votes.includes(client.you);
  const to = b.mode === 'fill' ? 'off' : 'on';
  return (
    <div className="skip-map">
      <button className={`btn sm${mine ? ' on' : ' ghost'}`} aria-pressed={mine} data-testid="bots-vote" onClick={() => client.send({ t: 'bots', on: !mine })}>
        <IconBot size={14} />
        {mine ? `Voted bots ${to}` : `Vote bots ${to}`}
      </button>
      <span className="muted small">{b.votes.length}/{b.need}</span>
      <Voters client={client} ids={b.votes} />
    </div>
  );
}

function BotsOff({ client }: { client: GameClient }) {
  useClientSel(client, sel((c) => [c.you, c.state.phase, js(c.state.bots), c.me?.team, rosterKey(c)]));
  const grp = useGroup();
  const b = client.state.bots;
  const bots = [...client.players.values()].filter((p) => p.bot && !p.spare).length;
  if (!b || b.mode !== 'fill' || !bots || client.state.phase === 'ended' || client.end) return null;
  const lead = !!grp.view && grp.view.leader === grp.view.you && !!client.me?.group;
  const admin = adminRuns(client);
  if (!lead && !admin) return null;
  return (
    <button className="btn small ghost" data-testid="bots-off-now" onClick={() => client.send({ t: 'bots', on: true, force: true })}>
      Bots off now{admin && !lead && <AdminTag />}
    </button>
  );
}

/* Ranked games (shared/concede.ts): down 3 caps with under 2 minutes left, your team can concede. Everyone must agree;
   it counts as a normal loss. */
function ConcedeTip({ client }: { client: GameClient }) {
  useClientSel(client, sel((c) => [c.you, c.state.phase, js(c.state.concede), c.me?.team]));
  const c = client.state.concede;
  const [hidden, setHidden] = useState(false);
  if (!c || client.state.phase !== 'playing' || !client.me || client.me.team !== c.team) return null;
  const mine = c.votes.includes(client.you);
  if (hidden && !c.votes.length) return null;
  return (
    <div className="empty-tip concede-tip" role="status" data-testid="concede">
      <span>{c.votes.length ? (c.ranked ? forfeitAsk(c.votes.length, c.need) : `Concede? ${c.votes.length}/${c.need}`) : c.ranked ? forfeitOffer() : 'Down 3 with under 2 minutes left.'}</span>
      <button className={`btn sm${mine ? ' on' : ' primary'}`} onClick={() => client.send({ t: 'concede', on: !mine })}>
        {mine ? 'Take back' : c.ranked ? forfeitButton() : 'Concede'}
      </button>
      {!c.votes.length && <button className="pcard-x" aria-label="Hide" onClick={() => setHidden(true)}><IconX size={14} /></button>}
    </div>
  );
}

/* Public games: vote to skip this map. Two thirds of the people on teams moves everyone to the next map. */
function SkipMap({ client }: { client: GameClient }) {
  const skip = client.state.skip;
  if (!skip || client.state.phase === 'ended' || !client.me || client.me.team === TEAM_SPEC) return null;
  const mine = skip.votes.includes(client.you);
  return (
    <div className="skip-map">
      <button className={`btn sm${mine ? ' on' : ' ghost'}`} aria-pressed={mine} onClick={() => client.send({ t: 'skip', on: !mine })}>
        {mine ? 'Voted to skip' : 'Vote to skip map'}
      </button>
      <span className="muted small">{skip.votes.length}/{skip.need}</span>
    </div>
  );
}

/* Saves a signed-in player's display name (the account) and shows it in this match at once; null goes back to the
   reserved name. Returns an error message, or '' when saved. */
async function saveMatchName(client: GameClient, next: string | null): Promise<string> {
  try {
    await api('/me', { method: 'PUT', body: { displayName: next } });
    client.send({ t: 'rename', name: next ?? '' });
    void refreshMe();
    return '';
  } catch (e) {
    return (e as Error).message;
  }
}

function TabName({ client, p }: { client: GameClient; p: PlayerInfo }) {
  const me = useMe();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(p.name);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  if (!me || p.bot) return <PlayerName player={p} className={`sb-name${usesReservedName(p) ? ' reserved' : ''}`} />;
  if (!editing) {
    return (
      <button type="button" className={`sb-name sb-name-edit${usesReservedName(p) ? ' reserved' : ''}`} data-tip="Change your name" onClick={() => { setName(p.name); setMsg(''); setEditing(true); }}>
        {p.name}
        <IconPencil size={11} />
      </button>
    );
  }
  const done = async () => {
    const n = name.trim();
    if (!n || n === p.name) return setEditing(false);
    setBusy(true);
    const err = await saveMatchName(client, n === me.name ? null : n);
    setBusy(false);
    if (err) setMsg(err);
    else setEditing(false);
  };
  return (
    <form className="sb-name-form" onSubmit={(e) => { e.preventDefault(); void done(); }}>
      <input
        autoFocus
        onFocus={(e) => e.currentTarget.select()}
        value={name}
        maxLength={16}
        disabled={busy}
        aria-label="Your name"
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') setEditing(false); }}
        onBlur={() => { if (!busy && !msg) setEditing(false); }}
      />
      {msg && <span className="err small">{msg}</span>}
    </form>
  );
}

/* The map you're about to play: a picture, its size, and what's on it. */
function MapCard({ def }: { def: MapDef }) {
  const info = useMemo(() => mapInfo(def), [def]);
  return (
    <div className="lobby-map">
      <MapPreview def={def} maxW={300} maxH={120} />
      <div className="lobby-map-text">
        <b>{def.name}</b>
        <span className="muted small">{[info.size, `${info.w}×${info.h}`, creditLine(def)].filter(Boolean).join(' · ')}</span>
        {def.description && <p>{def.description}</p>}
        {info.features.length > 0 && (
          <div className="lobby-map-tags">
            {info.features.map((f) => <span key={f}>{f}</span>)}
          </div>
        )}
        <MapPowerupsLine def={def} />
        <RateMap mapId={def.id} mapName={def.name} variant="card" />
      </div>
    </div>
  );
}

const VOTERS_SHOWN = 10;
const aloneHere = (client: GameClient) => !!client.me && client.me.team !== TEAM_SPEC && ![...client.players.values()].some((p) => p.id !== client.you && !p.bot && !p.spare && p.team !== TEAM_SPEC);
function VoteLabel({ label, mine, n, need, done }: { label: string; mine: boolean; n: number; need: number; done?: string }) {
  if (done) return <span className="vote-done">✓ {done}</span>;
  return mine ? <span className="vote-done">✓ {label} <span className="chill-n">{n}/{need}</span></span> : <>{label}</>;
}
function Voters({ client, ids }: { client: GameClient; ids?: readonly number[] }) {
  if (!ids?.length) return null;
  const who = ids.map((id) => {
    const p = client.players.get(id);
    const e = client.end?.players.find((x) => x.id === id);
    return { id, name: p?.name ?? e?.name ?? 'Someone', team: p?.team ?? e?.team ?? 0 };
  });
  const names = who.map((w) => (w.id === client.you ? `${w.name} (you)` : w.name)).join(', ');
  return (
    <span className="voters" title={names} aria-label={`Voted: ${names}`} data-testid="voters">
      {who.slice(0, VOTERS_SHOWN).map((w) => <span key={w.id} className={`voter t${w.team}${w.id === client.you ? ' you' : ''}`} title={w.id === client.you ? `${w.name} (you)` : w.name} />)}
      {who.length > VOTERS_SHOWN && <span className="voters-more">+{who.length - VOTERS_SHOWN}</span>}
    </span>
  );
}
const votesText = (n: number) => (n ? `${n} ${n === 1 ? 'vote' : 'votes'}` : 'no votes');

/* Public games: vote on the next map. Most votes wins; a tie is a coin flip; no votes keeps the rotation. */
type VoteOption = { id: string; name: string; mode?: string; author?: string; editors?: string[]; testing?: boolean; rematch?: boolean; fun?: boolean };
type Brief = { up: number; down: number; plays: number; created: number | null; testing: boolean };
/* maps added in the last two weeks get a New badge; the built-in maps the site launched with never do */
const NEW_FOR = 14 * 864e5;
const LAUNCH_SET_UNTIL = Date.UTC(2026, 10, 10);

const ZOOM_MAX_H = 300;
/* (its padding, the name line and the gap above it) */
const ZOOM_EXTRA_H = 54;
function VoteZoom({ def, at }: { def: MapDef; at: HTMLElement }) {
  const box = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ x: number; y: number; up: boolean; maxH: number } | null>(null);
  useLayoutEffect(() => {
    const fit = () => {
      /* (beside the whole vote card, its picture's middle) */
      const pic = at.getBoundingClientRect();
      const r = (at.closest('.map-vote-card') ?? at).getBoundingClientRect();
      const card = at.closest('.end-card')?.getBoundingClientRect();
      const top = (card ? Math.max(0, card.top) : 0) + 8;
      const bottom = innerHeight - 8;
      const above = r.top - 10 - top;
      const below = bottom - r.bottom - 10;
      const up = above >= ZOOM_MAX_H + ZOOM_EXTRA_H || above >= below;
      setPlace({ x: pic.left + pic.width / 2, y: up ? r.top - 10 : r.bottom + 10, up, maxH: Math.max(60, Math.min(ZOOM_MAX_H, (up ? above : below) - ZOOM_EXTRA_H)) });
    };
    fit();
    addEventListener('resize', fit);
    addEventListener('scroll', fit, true);
    return () => {
      removeEventListener('resize', fit);
      removeEventListener('scroll', fit, true);
    };
  }, [at]);
  /* (centred on the picture, kept inside the screen's sides) */
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !place) return;
    el.style.left = `${Math.max(8, Math.min(place.x - el.offsetWidth / 2, innerWidth - 8 - el.offsetWidth))}px`;
  });
  if (!place) return null;
  return createPortal(
    <div ref={box} className="map-vote-zoom" data-testid="vote-zoom" style={place.up ? { bottom: innerHeight - place.y } : { top: place.y }} aria-hidden>
      <MapPreview def={def} maxW={560} maxH={place.maxH} eager />
      <span>{def.name} <span className="muted">{def.tiles[0]?.length}×{def.tiles.length}</span></span>
    </div>,
    document.body,
  );
}

/* left: seconds until the vote closes */
function MapVote({ client, options, left }: { client: GameClient; options: VoteOption[]; left: number }) {
  const counts = client.votes ?? {};
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  /* the leading choice (ties: each of them), marked while the vote is open */
  const top = Math.max(0, ...options.map((o) => counts[o.id] ?? 0));
  const leaders = top ? options.filter((o) => (counts[o.id] ?? 0) === top).length : 0;
  /* alone: no tally, your pick simply wins ("Next: <map> in N s"; picking several, one of them at random) */
  const alone = aloneHere(client);
  /* watching: the players pick (the room doesn't count spectators' votes) */
  const watching = client.me?.team === TEAM_SPEC;
  const mine = options.filter((o) => client.myVotes.has(o.id));
  const [brief, setBrief] = useState<Record<string, Brief>>({});
  /* the map shown big: while you hover its picture, or after tapping the zoom button (phones) */
  /* (no thank-you here: picking the next map is a choice, not a favour; the map rating thanks you instead) */
  const vote = (id: string) => client.vote(id);
  const [zoom, setZoom] = useState<string | null>(null);
  /* (the zoomed card's picture: the big preview is placed by it) */
  const zoomAt = useRef<HTMLElement | null>(null);
  const key = options.filter((o) => !o.rematch).map((o) => o.id).join(',');
  /* (the cards' maps and the one coming next, each loaded alone: lib/builtinMap.ts) */
  const nextId = client.state.nextUp?.id;
  const BUILTIN_BY_ID = useBuiltinMapDefs(useMemo(() => [...new Set([...(key ? key.split(',') : []), ...(nextId ? [nextId] : [])])], [key, nextId]));
  const zoomDef = zoom ? BUILTIN_BY_ID[zoom] : undefined;
  useEffect(() => {
    let live = true;
    api<{ maps: Record<string, Brief> }>(`/maps/brief?ids=${encodeURIComponent(key)}`).then((r) => live && setBrief(r.maps)).catch(() => {});
    return () => {
      live = false;
    };
  }, [key]);
  return (
    <div className={`map-vote compact${client.state.nextUp ? ' decided' : ''}`}>
      {client.state.nextUp ? (
        /* the vote has closed: what won, for a moment before the next game */
        /* (called with its votes: "Next: Centenaria, 3 votes") */
        <span className="map-vote-head next-up" data-testid="vote-result">
          {client.state.nextUp.rematch ? (
            <>Next: <b>Rematch on {client.state.nextUp.name}</b>{alone ? '' : `, ${votesText(counts[options.find((o) => o.rematch)?.id ?? ''] ?? 0)}`} <span className="muted">· sides swapped · get ready</span></>
          ) : (
            <>Next: <b>{client.state.nextUp.name}</b>{alone ? '' : `, ${votesText(counts[client.state.nextUp.id] ?? 0)}`} <span className="muted">· {client.state.nextUp.fun && BUILTIN_BY_ID[client.state.nextUp.id] ? `${modeNameOf(BUILTIN_BY_ID[client.state.nextUp.id])}, for fun` : isFlagKind(client.state.nextUp.mode) ? FLAG_KIND_NAME[client.state.nextUp.mode] : QUEUE_LABEL[client.state.nextUp.mode as Queue] ?? ''} · get ready</span></>
          )}
        </span>
      ) : (
        alone ? (
          <span className="map-vote-head" data-testid="vote-head">{mine.length === 1 ? <>Next: <b>{mine[0].rematch ? `Rematch on ${mine[0].name}` : mine[0].name}</b></> : 'Next'} <span className="muted">in {Math.max(0, left)} s</span></span>
        ) : (
          <span className="map-vote-head" data-testid="vote-head">{watching ? 'The players pick the next map' : 'Vote the next map and mode'} <span className="muted">{watching ? '' : '· pick any you like '}· in {Math.max(0, left)}s</span></span>
        )
      )}
      {zoomDef && zoomAt.current && <VoteZoom def={zoomDef} at={zoomAt.current} />}
      <div className="map-vote-row">
        {options.map((o) => {
          const n = counts[o.id] ?? 0;
          const up = client.state.nextUp;
          const won = !!up && (o.rematch ? !!up.rematch : !up.rematch && up.id === o.id);
          const lead = !alone && !up && n > 0 && n === top;
          /* the count, leading or tied, and who voted for it */
          const tally = alone ? null : (
            <span className="map-vote-n">
              <span>{n} {n === 1 ? 'vote' : 'votes'}{lead && <b className="map-vote-lead" data-testid="vote-lead">{leaders > 1 ? 'Tied' : 'Leading'}</b>}</span>
              <Voters client={client} ids={client.voteWho[o.id]} />
            </span>
          );
          if (o.rematch) {
            /* this map again: same teams, sides swapped */
            const here = client.map?.def;
            return (
              /* ("Same teams, sides swapped" on hover and as its description to screen readers; the ⇄ on its picture says it) */
              <button key={o.id} className={`map-vote-card rematch${client.myVotes.has(o.id) ? ' on' : ''}${won ? ' won' : ''}${lead ? ' lead' : ''}`} aria-pressed={client.myVotes.has(o.id)} title={`Same teams, sides swapped${client.room && !client.room.private ? ' · unranked' : ''}`} disabled={!!up || watching} onClick={() => vote(o.id)}>
                <span className="map-vote-art">
                  {here ? <MapPreview def={here} maxW={130} maxH={34} /> : <span className="map-vote-noart">{o.name.slice(0, 1)}</span>}
                  <span className="map-vote-badges" aria-hidden><span className="rematch-badge">⇄</span></span>
                </span>
                <span className="map-vote-name">Rematch</span>
                <span className="map-vote-mode">{voteMode(o.mode ?? (here ? queueOf(here) : 'ctf'))}<span className="map-vote-by">· {o.name}</span></span>
                {tally}
                {!alone && <span className="map-vote-bar"><span style={{ width: `${total ? (n / total) * 100 : 0}%` }} /></span>}
              </button>
            );
          }
          const def = BUILTIN_BY_ID[o.id];
          const b = brief[o.id];
          const fresh = !!b?.created && Date.now() - b.created < NEW_FOR && (o.id.startsWith('u-') || b.created >= LAUNCH_SET_UNTIL);
          const by = def ? mapCredit(def).by : [o.author, withEditors(o.editors)].filter(Boolean).join(' ');
          return (
            <button key={o.id} className={`map-vote-card${o.fun ? ' fun' : ''}${client.myVotes.has(o.id) ? ' on' : ''}${won ? ' won' : ''}${lead ? ' lead' : ''}`} aria-pressed={client.myVotes.has(o.id)} title={b ? `${b.plays.toLocaleString()} ${b.plays === 1 ? 'play' : 'plays'} · ▲ ${b.up} · ▼ ${b.down}` : undefined} disabled={!!up || watching} onClick={() => vote(o.id)}>
              <span className="map-vote-art" onMouseEnter={(e) => { if (!def) return; zoomAt.current = e.currentTarget; setZoom(o.id); }} onMouseLeave={() => setZoom((z) => (z === o.id ? null : z))}>
                {def ? <MapPreview def={def} maxW={130} maxH={34} /> : <span className="map-vote-noart">{o.name.slice(0, 1)}</span>}
                {def && (
                  <span
                    role="button"
                    tabIndex={0}
                    className="map-vote-zoombtn"
                    aria-label={`See ${o.name} bigger`}
                    onClick={(e) => {
                      e.stopPropagation();
                      zoomAt.current = e.currentTarget.parentElement;
                      setZoom((z) => (z === o.id ? null : o.id));
                    }}
                  >
                    ⤢
                  </span>
                )}
                {/* save this map to your lists (ui/mapLists.tsx), without voting for it */}
                {MAP_PU_ON && <span className="map-vote-list" onMouseEnter={() => setZoom(null)}><AddToList mapId={o.id} icon /></span>}
                <span className="map-vote-badges">
                  {/* the one "For fun" choice (shared/funVote.ts): played once, then back to the usual maps */}
                  {o.fun && <span className="fun-badge" title="Played once, then back to the usual maps">For fun</span>}
                  {!o.fun && (o.testing || b?.testing) && <span className="test-badge">Testing</span>}
                  {!o.fun && !o.testing && !b?.testing && fresh && <span className="new-badge">New</span>}
                </span>
              </span>
              <span className="map-vote-name">{o.name}</span>
              <span className="map-vote-mode">{voteMode(o.mode ?? (def ? queueOf(def) : 'ctf'), def, o.fun)}{by && !o.fun ? <span className="map-vote-by" data-testid="vote-by">· {by}</span> : ''}</span>
              {tally}
              {!alone && <span className="map-vote-bar"><span style={{ width: `${total ? (n / total) * 100 : 0}%` }} /></span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/* Top plays, worst first, then the play of the game on a loop. */
function TopPlays({ clips, map }: { clips: Clip[]; map: ParsedMap }) {
  const [i, setI] = useState(0);
  const n = clips.length;
  const potg = i === n - 1;
  return (
    <div className="potg">
      
      <div className="potg-head">
        <span className="k">{potg ? 'Play of the game' : `Top play #${n - i}`}</span>
        <span className="v">{clips[i]?.title}</span>
      </div>
      {n > 1 && (
        <div className="potg-steps">
          {clips.map((_, k) => <span key={k} className={k === i ? 'on' : k < i ? 'done' : ''} />)}
        </div>
      )}
    </div>
  );
}

/* In-game whispers (shared/whisper.ts): who a name in this game is (by account, or a guest by number and name), and
   not a bot or you */
function whisperHost(client: GameClient, start: (name: string) => void) {
  return {
    nameOf: (t: WhisperTarget) => {
      const u = t.user?.toLowerCase();
      const pl = u ? [...client.players.values()].find((o) => o.user?.toLowerCase() === u) : t.id !== undefined ? client.players.get(t.id) : undefined;
      if (!pl || pl.bot || pl.id === client.you || (!u && pl.name !== t.name)) return null;
      return pl.name;
    },
    /* you're a guest in a public game: only someone who messaged you (server/chatGuard.ts); by real names, as the
       room sent them (messagedBy), under Generic names too */
    locked: (t: WhisperTarget) => {
      const me = client.players.get(client.you);
      if (!me || me.user || !client.room || client.room.private) return false;
      const u = t.user?.toLowerCase();
      const real = client.playersReal;
      const pl = u ? [...real.values()].find((o) => o.user?.toLowerCase() === u) : t.id !== undefined ? real.get(t.id) : undefined;
      return !pl || client.messagedBy.get(pl.id) !== pl.name;
    },
    start,
  };
}
/* room for "/w Name " in front of a whole message */
const chatMax = (text: string) => (/^\/(w|whisper|msg|r)\s/i.test(text) ? 200 : 140);

/* "From Name: text" or "To Name: text", in its own color; the name opens their card (or starts a whisper back) */
function WhisperLine({ client, line: c }: { client: GameClient; line: ChatLine }) {
  const otherId = c.whisper === 'to' ? c.peer ?? -1 : c.id;
  const otherName = c.whisper === 'to' ? c.peerName ?? '' : c.name;
  const pl = client.players.get(otherId);
  const same = pl && pl.name === otherName ? pl : undefined;
  return (
    <div className="chat-line whisper">
      <span className="wh-dir">{c.whisper === 'to' ? 'To' : 'From'}</span>
      <PlayerName player={{ ...(same ?? {}), name: otherName, user: same?.user ?? (c.whisper === 'from' ? c.user : undefined) }} className="chat-name wh-name" />
      <span className="wh-colon">:</span>
      <span className="chat-text"><ChatText text={c.text} /></span>
      {/* a private message to you from someone still here: Reply types "/w Name " (a guest in a public game may reply only) */}
      {c.whisper === 'from' && same && (
        <button type="button" className="wh-reply" data-testid="wh-reply" onMouseDown={(e) => e.preventDefault()} onClick={(e) => { e.stopPropagation(); whisperTo({ id: same.id, name: same.name }); }}>
          Reply
        </button>
      )}
    </div>
  );
}

/* Chat on the end screen: always open, for the gg and the banter. */
/* a chat line from someone you ignore (by account, or a guest by id in this game) */
/* A system line ("Fap joined red.", "Bo is now Zoomer."): the first player name in it opens their card, like a name
   on a chat line. Longest names first, so "Bob" doesn't match inside "Bobby". */
function SysText({ client, text }: { client: GameClient; text: string }) {
  const named = [...client.players.values()].filter((p) => p.user && !p.bot && p.name.length > 1).sort((a, b) => b.name.length - a.name.length);
  for (const p of named) {
    const at = text.indexOf(p.name);
    if (at < 0) continue;
    /* a whole name, not part of a word */
    const before = text[at - 1], after = text[at + p.name.length];
    if ((before && /\w/.test(before)) || (after && /\w/.test(after))) continue;
    return (
      <span className="chat-text">
        {text.slice(0, at)}
        <PlayerName player={p} className={`chat-name sys-name t${p.team}`} />
        {text.slice(at + p.name.length)}
      </span>
    );
  }
  return <span className="chat-text">{text}</span>;
}

/* spectator chat hidden for one game (the watching badge's switch): by game client, so a new game starts it shown */
const specChatOff = new WeakSet<GameClient>();
const specOffSubs = new Set<() => void>();
function setSpecChatOff(client: GameClient, off: boolean) {
  if (off) specChatOff.add(client);
  else specChatOff.delete(client);
  specOffSubs.forEach((f) => f());
}
function useSpecChatOff(client: GameClient) {
  const [, tick] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    specOffSubs.add(tick);
    return () => void specOffSubs.delete(tick);
  }, []);
  return getSettings().showSpecChat === false || specChatOff.has(client);
}
const hiddenLine = (c: ChatLine, specOff = false) => !c.system && (isHiddenPlayer({ id: c.id, user: c.user }) || (specOff && !!c.spec));
/* Settings > Chat > Game chat (lib/visualToggles.ts chatHidden) */
/* (bot lines too, with the Bot chat switch (Settings and the Esc menu, beside Spectator chat) off: server/botChat.ts) */
const chatMuted = (client: GameClient, c: ChatLine & { group?: boolean }) => (!!c.bot && getSettings().botChat === false) || chatHidden(getSettings().chatShow, c, client.you, client.me?.team ?? -1);
/* a line that also shows as a bubble over its sender (shared/chatBubbles.ts): players' own lines and quick chat, not
   system lines, whispers or spectators; never one the chat itself hides (Game chat, Bot chat, ignored or blocked), nor
   with Plain other players on */
const bubbleShown = (client: GameClient, c: ChatLine) =>
  !c.system && !c.whisper && !c.spec && c.id > 0 && chatBubblesOn(client.room?.settings.rules, client.map?.def) && !getSettings().competitive && !chatMuted(client, c) && !hiddenLine(c);

function EndChat({ client }: { client: GameClient }) {
  /* (half a line typed in the game's box when it ended: here, cursor at its end) */
  const [text, setText] = useState(() => chatDraft);
  const me = useMe();
  useEffect(() => {
    if (!chatDraft) return;
    chatDraft = '';
    const el = input.current;
    el?.focus();
    el?.setSelectionRange(el.value.length, el.value.length);
  }, []);
  useEffect(() => {
    const t = setTimeout(() => {
      const el = input.current;
      if (!el || document.activeElement === el || !endChatFocusOk(client, me)) return;
      el.focus({ preventScroll: true });
    }, END_FOCUS_MS);
    return () => {
      clearTimeout(t);
      const a = document.activeElement;
      if (a instanceof HTMLElement && a === input.current) a.blur();
    };
  }, []);
  const [, tick] = useReducer((n: number) => n + 1, 0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => client.subscribe(tick), [client]);
  /* Enter (or your chat key) types here, as it does in a game, without clicking the box first */
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (gameAway()) return;
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      /* (Enter on the Chat filters button or its switches presses them) */
      if (t?.closest?.('[data-chat-filters]')) return;
      const keys = getSettings().keys;
      if (e.key === 'Enter' || keys.chat?.includes(e.code) || keys.teamChat?.includes(e.code)) {
        e.preventDefault();
        e.stopPropagation();
        input.current?.focus();
      }
    };
    window.addEventListener('keydown', down, true);
    return () => window.removeEventListener('keydown', down, true);
  }, []);
  useIgnores();
  useEffect(() => addWhisperHost(whisperHost(client, (name) => {
    setText(whisperPrefix(name));
    input.current?.focus();
  })), [client]);
  const specOff = useSpecChatOff(client);
  const lines = foldVotes((foldQuick(client.chat.filter((c) => undefined)))).slice(-40);
  const lastKey = lines.length ? lines[lines.length - 1].key : '';
  /* stuck to the newest line, also when the end screen grows a second in (its clip and awards come): scrolled up to
     read, it stays put with a New messages chip (ui/stickBottom.ts) */
  const stick = useChatStick(lastKey);
  return (
    <div className="end-chat">
      <div className="end-chat-lines chat-stick" ref={stick.ref} onScroll={stick.onScroll}>
        {lines.length === 0 && <div className="muted small">Say gg.</div>}
        {lines.map((c) => c.whisper ? <WhisperLine key={c.key} client={client} line={c} /> : c.fun && c.system ? null : quickOf(c) ? <QuickLine key={c.key} line={c} nameOf={(l) => <PlayerName player={{ ...(client.players.get(l.id) ?? {}), name: l.name, user: client.players.get(l.id)?.user ?? l.user }} className={`chat-name t${l.team}`} />} /> : (
          <div key={c.key} className={`chat-line${c.system ? ' sys' : ''}${c.toTeam ? ` team t${c.team}` : ''}${c.spec ? ' spec' : ''}`}>
            {c.spec && <span className="spec-tag">SPEC</span>}
            {!c.system && client.players.get(c.id)?.plus && <PlusIcon />}
            {!c.system && <BoardTitleMark t={client.players.get(c.id)?.board} />}
            {!c.system && <PlayerName player={{ ...(client.players.get(c.id) ?? {}), name: c.name, user: client.players.get(c.id)?.user }} className={`chat-name t${c.team}`} />}
            {c.bot && <BotTag p={{ bot: true, botLevel: client.players.get(c.id)?.botLevel }} />}
            <span className="chat-text">{c.system ? voteText(c) : <ChatText text={c.text} />}</span>
            {lineVote(c) && <VoteChip client={client} line={c} />}
          </div>
        ))}
        {stick.chip}
      </div>
      <EndQuickRow client={client} />
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim() && !switchCommand(text, client)) client.send({ t: 'chat', text, toTeam: false });
          setText('');
          stick.down();
        }}
      >
        <input ref={input} value={text} maxLength={chatMax(text)} placeholder="Chat" aria-label="Chat" onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') e.currentTarget.blur(); }} />
        <ChatFilters />
      </form>
    </div>
  );
}

/* the end screen's chat takes the cursor this long after it comes up (its card rises in, and a key held from the game
   has let go) */
const END_FOCUS_MS = 250;
/* may the end screen's chat take the cursor now (EndChat)? */
function endChatFocusOk(client: GameClient, me: { kid?: boolean; mutedUntil?: number } | null | undefined, now = Date.now()) {
  if (isTouch()) return false;
  if (!client.me || client.me.team === TEAM_SPEC) return false;
  if (me?.kid || (me?.mutedUntil ?? 0) > now) return false;
  const a = document.activeElement as HTMLElement | null;
  if (a && a !== document.body && (a.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName))) return false;
  return !document.querySelector('[aria-modal="true"], .pcard');
}

/* The stats table (ui/statsTable.tsx, columns in game/statCols.ts) with the game's name cell: the ball, flair, name and
   title line, flag, Plus, roles, group, team tag, bot tag, seat tags, level, and the row's quick actions (friend,
   message, voice mute, and on the end screen claps or the thumb). */
function StatTable({ players, val, you, cols, myName, otherName, rates, thumb, gone, testId }: { players: PlayerInfo[]; val: (id: number, i: number) => number; you: number; cols: readonly StatCol[]; myName?: (p: PlayerInfo) => React.ReactNode; otherName?: (p: PlayerInfo) => React.ReactNode; rates?: EndResult['rates']; thumb?: (p: PlayerInfo) => React.ReactNode; gone?: Map<number, number>; testId?: string }) {
  /* (a row dims when you mute them: redraw on a mute) */
  useIgnores();
  /* team marks (Settings > Accessibility): your team's rows get a bar at their start, a cue that isn't a color */
  const allyT = teamMarksOn(getSettings()) ? players.find((p) => p.id === you)?.team ?? 0 : 0;
  return (
    <StatsTable
      players={players}
      val={val}
      cols={cols}
      you={you}
      testId={testId}
      rowClass={(p) => [allyT && p.team === allyT ? 'ally' : '', gone?.has(p.id) ? 'gone' : '', p.id !== you && isHiddenPlayer(p) ? 'muted' : ''].filter(Boolean).join(' ')}
      head={cols.some((c) => c.key === 'ta') ? null : <a className="stat-help corner" href="/learn" target="_blank" rel="noreferrer" title="How each stat is counted" aria-label="How each stat is counted" onClick={(e) => e.stopPropagation()}>?</a>}
      name={(p) => (
        <span className="sb-who-in">
          {p.team !== TEAM_SPEC && <LookBall skin={p.skin} team={p.team as Team} size={16} />}
          <FlairSlot p={p} size={15}><Flair id={p.flair} size={15} /></FlairSlot>
          <span className="sb-name-col">
            {p.id === you && myName ? myName(p) : p.id !== you && !p.bot && otherName ? otherName(p) : <PlayerName player={p} className={`sb-name${usesReservedName(p) ? ' reserved' : ''}`} />}
            {(p.title || p.board) && <span className="sb-sub"><BoardTitleMark t={p.board} />{p.title && null}</span>}
          </span>
          {/* the profile flag they picked (ui/countryFlag.tsx) */}
          <CountryFlag cc={p.flag} className="sb-flag" />
          {/* talking in voice right now (ui/voiceHud.tsx) */}
          <SpeakingMark id={p.id} />
          {p.plus && <PlusMark />}
          {p.user && null}
          { }
          {!p.bot && <YourNetMark id={p.id} />}
          <GroupMark p={p} />
          <GameTeamTag t={p.tt} />
          <BotTag p={p} />
          <SeatTags p={p} rate={rates?.find((x) => x.id === p.id)} />
          {/* the end screen (usePresence): no longer in the room, and how long ago if it was seen */}
          {gone?.has(p.id) && !p.left && <span className="seat-tag left" data-testid="end-left-tag">{leftAgo(gone.get(p.id)!)}</span>}
          {p.registered && !p.hideLevel && <span className="lvl">{p.level}°<PrestigeMark n={p.prestige} /></span>}
          {p.user && <FriendButton name={p.user} mini />}
          { }
          {p.id !== you && !p.bot && <ChatSlot p={p} />}
          {/* their voice (ui/voiceMute.tsx), one click */}
          {p.id !== you && !p.bot && <VoiceMuteButton p={p} mini />}
          {thumb?.(p)}
        </span>
      )}
    />
  );
}

/* Ranked seats and anti-abuse beside a name (shared/rated.ts): a bot standing in "for Name", a person in someone's
   seat, someone who left, two people on one network (never which network), and on the end screen the rating change
   with what scaled it ("+8, played 40%"). */
function SeatTags({ p, rate }: { p: PlayerInfo; rate?: { d: number; n?: string } }) {
  return (
    <>
      {p.standFor && <span className="seat-tag stand" title={`Holding ${p.standFor}’s seat`}>for {p.standFor}</span>}
      {p.forName && <span className="seat-tag sub" title={`Took ${p.forName}’s seat`}>for {p.forName}</span>}
      {p.left && <span className="seat-tag left" title="Left and didn’t come back in time">left</span>}
      {p.sameNet && <span className="seat-tag net" title="Unranked: two players are on the same network">same network</span>}
      {rate && <span className={`seat-rate ${rate.d > 0 ? 'up' : rate.d < 0 ? 'down' : ''}`}>{rate.d > 0 ? `+${rate.d}` : rate.d < 0 ? `−${-rate.d}` : '±0'}{rate.n && !(p.left && rate.n === 'left') ? `, ${rate.n}` : ''}</span>}
    </>
  );
}

/* Everyone in one table (ui/statsTable.tsx), best score first, sortable by any column; each team's totals at the foot. */
/* (esc: the Esc menu's scoreboard, GameMenu: its actions in place of the Tab note) */
function Scoreboard({ client, pinned, esc, children }: { client: GameClient; pinned?: boolean; esc?: boolean; children?: ReactNode }) {
  const X = useBuiltinIndex();
  /* (mounted only while open; redrawn at most four times a second: game/useClient.ts) */
  useClientTickEvery(client, 250);
  /* (the scoreboard on demand, game/sbDemand.ts: the room sends the rows every second while one is up, and at once on
     opening; drawn once they are fresh) */
  const ready = useSbBoard(client);
  const list = [...client.players.values()];
  const row = (id: number) => client.rowsNow().get(id);
  const def = client.map?.def;
  /* (rows not fresh yet: a dash in every cell, never the last game's or a stale number) */
  const val = (id: number, i: number) => (ready ? eggLiveCell(row(id), i, def?.mode === 'egg') : -1);
  const playing = list.filter((p) => p.team !== TEAM_SPEC && !p.spare);
  const info = def ? mapInfo(def) : null;
  const watching = list.filter((p) => p.team === TEAM_SPEC && !p.spare);
  const me = useMe();
  /* built-in and published maps have a page (and an editor); a map tested from the editor doesn't */
  const hasPage = !!def && (!!X?.isBuiltinId(def.id) || def.id.startsWith('u-'));
  return (
    <div className={`scoreboard one${pinned ? ' pinned' : ''}${esc ? ' esc' : ''}`} role={esc ? 'dialog' : undefined} aria-label={esc ? 'Menu' : undefined} data-testid={esc ? 'esc-board' : undefined}>
      <div className="sb-top-row">
        {def && info && (
          <div className="sb-map">
            {hasPage ? <a href={`/map/${encodeURIComponent(def.id)}`} target="_blank" rel="noopener" className="sb-map-art" aria-label={`${def.name}, map page`}><MapPreview def={def} maxW={84} maxH={42} /></a> : <MapPreview def={def} maxW={84} maxH={42} />}
            <div className="sb-map-text">
              <b>
                <a href={`/map/${encodeURIComponent(def.id)}`} target="_blank" rel="noopener" className="sb-map-link" title="Open the map's page in a new tab">{def.name}</a>
                {client.room?.testing && <span className="test-badge">Testing</span>}
                
              </b>
              <span className="muted small">
                {[creditLine(def), MODE_LABEL[def.mode] ?? 'Capture the flag', `${info.size} ${info.w}×${info.h}`].filter(Boolean).join(' · ')}
              </span>
              {/* this game's rules in one line (ui/gameRules.tsx; it replaces the custom rules, physics and mini-game tags) */}
              <GameRulesLine room={client.room} def={def} />
              { }
              {/* rate it (and report it) right here, mid-game */}
              {!def.id.startsWith('test-') && <span className="sb-rate"><RateMap mapId={def.id} mapName={def.name} variant="card" report={false} /></span>}
            </div>
          </div>
        )}
        <div className="sb-right">
          {stateTeams(client.state) > 2 ? (
            /* 4-team games: every team, best first */
            <div className="sb-score sb-score-n" aria-label="Score">
              {teamsRanked(client.state).map((x) => <span key={x.team} className={`t${x.team}`}>{teamName(x.team)} <b>{x.score}</b></span>)}
            </div>
          ) : (
            <div className="sb-score" aria-label="Score">
              {/* (the other team's name switches to it: ui/teamSwitch.tsx) */}
              <TeamHead client={client} team={TEAM_RED} className="t1">{teamName(TEAM_RED)} <b>{client.state.score[0]}</b></TeamHead>
              <TeamHead client={client} team={TEAM_BLUE} className="t2"><b>{client.state.score[1]}</b> {teamName(TEAM_BLUE)}</TeamHead>
            </div>
          )}
          {client.hostedBy ? <span className="sb-region">{client.hostedBy.you ? 'Hosted by you' : `Hosted by ${client.hostedBy.name}`}</span>
          : rustShown(client.room?.id) ? <span className="sb-region" data-testid="sb-region">{rustWhere(client.room)}</span>
          : client.room?.region && <span className="sb-region" data-testid="sb-region">{client.room.runsOn ? regionRuns(REGION_LABEL[client.room.region] ?? client.room.region, client.room.runsOn, DEDICATED_CITY[client.room.region]) : `${REGION_LABEL[client.room.region] ?? (client.room.region === 'local' ? 'Local' : client.room.region)} server`}</span>}
        </div>
      </div>
      <StatTable players={playing} val={val} you={client.you} cols={statCols(def?.mode, 'live')} myName={(p) => <TabName client={client} p={p} />} otherName={(p) => <PlayerMenuName client={client} p={p} />} testId="sb-stats" />
      {playing.some((p) => p.sameNet) && <div className="sb-net-note">Unranked: two players are on the same network</div>}
      {watching.length > 0 && (
        <div className="sb-spec">
          <IconEye size={14} />
          <b>{watching.length} watching</b>
          {watching.map((p) => (
            /* (their menu, like a player's row: Profile, Whisper, Mute, Vote to kick) */
            <span key={p.id} className="sb-spec-who">{p.id === client.you ? <PlayerName player={p} className={`sb-spec-name${usesReservedName(p) ? ' reserved' : ''}`} /> : <PlayerMenuName client={client} p={p} className={`sb-spec-name${usesReservedName(p) ? ' reserved' : ''}`} />}<SpeakingMark id={p.id} /></span>
          ))}
        </div>
      )}
      {ready && <PingNote client={client} />}
      <div className="sb-votes">
        <SkipMap client={client} />
        <BotVote client={client} />
        {/* a Hangout's Change map (ui/hangMaps.tsx) */}
        <HangMapPick client={client} />
        <SwitchTeam client={client} />
        {/* watch or play, and report the map, without leaving the scoreboard */}
        {client.me && client.me.team !== TEAM_SPEC ? (
          <button className="btn ghost sm" data-testid="sb-spectate" onClick={() => client.send({ t: 'team', team: TEAM_SPEC })}><IconEye size={15} />Spectate</button>
        ) : client.me && !isTouch() ? (
          <button className="btn sm" data-testid="sb-join" onClick={() => { const n = (t: number) => [...client.players.values()].filter((x) => x.team === t && !x.bot && !x.spare).length; client.send({ t: 'team', team: n(TEAM_RED) <= n(TEAM_BLUE) ? TEAM_RED : TEAM_BLUE }); }}><IconPlay size={14} />Join game</button>
        ) : null}
        {client.map && <ReportMapButton mapId={client.map.def.id} mapName={client.map.def.name} inGame className="btn ghost sm" />}
        {/* invite friends to this game (ui/social.tsx InviteFriends) */}
        {client.room && <InviteFriends />}
      </div>
      {children ?? (getSettings().keys.scoreboard[0] ? <div className="sb-pin-note">{keyLabel(getSettings().keys.scoreboard[0])} to close</div> : null)}
    </div>
  );
}

function PingNote({ client }: { client: GameClient }) {
  const pings: number[] = [];
  let mine = -1;
  for (const p of client.players.values()) {
    const v = client.rowsNow().get(p.id)?.[11];
    if (v === undefined || v < 0 || p.bot) continue;
    if (p.id === client.you) mine = v;
    else pings.push(v);
  }
  if (mine < 0 && !pings.length) return null;
  pings.sort((a, b) => a - b);
  const others = pings.length ? pings[Math.floor(pings.length / 2)] : -1;
  let note = '';
  if (others >= 0 && mine > 120 && mine > others * 2) note = 'Your connection is slower than everyone else’s right now.';
  else if (others > 120 && (mine < 0 || mine > 120)) note = 'Ping is high for everyone right now.';
  if (others < 0 && !note) return null;
  return (
    <div className="sb-ping" data-testid="sb-ping">
      { }
      {others >= 0 && <span>Others <b className={`ping-v ${pingTone(others)}`}>{others} ms</b></span>}
      {note && <b>{note}</b>}
    </div>
  );
}

const pingTone = (ms: number) => (ms < 80 ? 'good' : ms < 150 ? 'ok' : 'bad');

/* Joining a locked private game: ask for its password. */
function PasswordGate({ wrong, onEnter }: { wrong: boolean; onEnter: (pw: string) => void }) {
  const [v, setV] = useState('');
  return (
    <div className="pw-gate">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (v) onEnter(v);
        }}
      >
        <h2>This game has a password</h2>
        {wrong && <span className="muted small">That password didn’t work.</span>}
        <input type="password" autoFocus value={v} maxLength={32} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => e.stopPropagation()} placeholder="Password" aria-label="Password" />
        <div className="game-menu-foot">
          <button type="button" className="btn ghost sm" onClick={() => navigate('/')}>Back</button>
          <button className="btn primary sm" disabled={!v}>Join</button>
        </div>
      </form>
    </div>
  );
}

/* The host sets, changes or removes the game's password. Nobody sees it; the lobby only shows that one is set. */
export function PasswordField({ locked, onSave }: { locked: boolean; onSave: (pw: string) => void }) {
  const [v, setV] = useState('');
  return (
    <form
      className="lobby-pw"
      onSubmit={(e) => {
        e.preventDefault();
        onSave(v);
        setV('');
      }}
    >
      <input type="password" value={v} maxLength={32} placeholder={locked ? 'Password set · new one' : 'Password (optional)'} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => e.stopPropagation()} aria-label="Game password" autoComplete="off" />
      <button className="btn sm" disabled={!v}>{locked ? 'Change' : 'Set'}</button>
      {locked && <button type="button" className="btn sm ghost" onClick={() => onSave('')}>Remove</button>}
    </form>
  );
}

/* each job in an idle moment of its own, one after another (at most 2 s apart): the game's first frames stay short; a
   job that returns a promise is waited for before the next (a part's code is in before the next is asked for) */
function afterIdle(jobs: (() => unknown)[]) {
  const next = () => {
    const job = jobs.shift();
    if (!job) return;
    let wait: unknown;
    try {
      wait = job();
    } finally {
      if (jobs.length) {
        if (wait instanceof Promise) wait.then(later, later);
        else later();
      }
    }
  };
  const later = () => (typeof requestIdleCallback === 'function' ? requestIdleCallback(next, { timeout: 2000 }) : setTimeout(next, 100));
  later();
}

/* came in with a group: the same mark for everyone in it; a public group's opens its page in a new tab */
function GroupMark({ p }: { p: PlayerInfo }) {
  const g = p.group;
  if (!g || p.bot) return null;
  const cls = `grp-mark g${(g.n - 1) % 4}`;
  if (!g.code) return <span className={cls} title="Group" aria-label="Group"><IconUsers size={11} /></span>;
  const name = g.name ?? 'Group';
  return (
    <a href={`/group/${g.code}`} target="_blank" rel="noopener" className={cls} title={name} aria-label={name} onClick={(e) => e.stopPropagation()}>
      <IconUsers size={11} />
    </a>
  );
}

/* a scoreboard row's chat slot, always 20 px wide: the muted mark (one click unmutes), else Message, else empty */
function ChatSlot({ p }: { p: PlayerInfo }) {
  useIgnores();
  if (isHiddenPlayer(p)) return <MutedMark player={p} />;
  if (messageState(p) === 'signin') return <span className="sb-chat-slot" aria-hidden />;
  return <WhisperButton p={p} />;
}

/* a little speech bubble beside a name: types "/w Name " into the chat box (anyone can whisper anyone; mute to stop it).
   Not there for a guest in a public game unless they messaged you first (lib/whisper.ts messageState). */
function WhisperButton({ p }: { p: PlayerInfo }) {
  if (messageState(p) === 'signin') return null;
  return (
    <button type="button" className="sb-whisper" data-tip={`Message ${p.name}`} aria-label={`Message ${p.name}`} onMouseDown={(e) => e.preventDefault()} onClick={(e) => { e.stopPropagation(); whisperTo(p); }}>
      <IconChat size={13} />
    </button>
  );
}

export function PlayerRow({ p, you, stat, compact }: { p: PlayerInfo; you: number; stat?: number; compact?: boolean }) {
  if (compact) {
    const more = [p.flag ? countryName(p.flag) : '', p.plus ? 'Plus' : '', p.registered && !p.hideLevel ? `${p.level}°` : ''].filter(Boolean).join(' · ');
    return (
      <div className={`sb-row compact${p.id === you ? ' me' : ''}`} title={more ? `${p.name} · ${more}` : p.name}>
        {(p.team === TEAM_RED || p.team === TEAM_BLUE) && <LookBall skin={p.skin} team={p.team} size={18} />}
        <FlairSlot p={p} size={16}><Flair id={p.flair} size={16} /></FlairSlot>
        <span className="sb-name-col"><PlayerName player={p} className={`sb-name${usesReservedName(p) ? ' reserved' : ''}`} /></span>
        <BotTag p={p} short />
        {/* (staff's own marks stay: on your network, a staff member watching) */}
        {!p.bot && <YourNetMark id={p.id} icon />}
        {p.team === TEAM_SPEC && p.user && null}
        {isHiddenPlayer(p) && <span className="muted-tag" title="You muted them">muted</span>}
        {p.host && <span className="host-tag">host</span>}
        {p.cohost && <span className="host-tag">co-host</span>}
        {p.registered && !p.hideLevel && <span className="lvl">{p.level}°</span>}
      </div>
    );
  }
  return (
    <div className={`sb-row${p.id === you ? ' me' : ''}`}>
      {(p.team === TEAM_RED || p.team === TEAM_BLUE) && <LookBall skin={p.skin} team={p.team} size={18} />}
      <FlairSlot p={p} size={16}><Flair id={p.flair} size={16} /></FlairSlot>
      <span className="sb-name-col">
        <PlayerName player={p} className={`sb-name${usesReservedName(p) ? ' reserved' : ''}`} />
        {(p.title || p.board) && <span className="sb-sub"><BoardTitleMark t={p.board} />{p.title && null}</span>}
      </span>
      { }
      {!p.bot && <YourNetMark id={p.id} icon />}
      <CountryFlag cc={p.flag} className="sb-flag" />
      {p.plus && <PlusMark />}
      <GroupMark p={p} />
      { }
      {p.team === TEAM_SPEC && p.user && null}
      <BotTag p={p} />
{isHiddenPlayer(p) && <span className="muted-tag" title="You muted them">muted</span>}
      {p.host && <span className="host-tag">host</span>}
      {p.cohost && <span className="host-tag">co-host</span>}
      {p.registered && !p.hideLevel && <span className="lvl">{p.level}°<PrestigeMark n={p.prestige} /></span>}
      {p.user && <FriendButton name={p.user} mini />}
      {p.id !== you && !p.bot && <WhisperButton p={p} />}
      {stat !== undefined && <span className="sb-stat">{stat}</span>}
    </div>
  );
}

/* The host's named setups: save the current one under a name, or load one (Settings keeps them, lib/setup.ts). */
export function SetupBar({ current, onLoad, mapName }: { current: Setup; onLoad: (s: Setup) => void; mapName: (id?: string) => string }) {
  const settings = useSettings();
  const list = settings.setupPresets ?? [];
  const [open, setOpen] = useState<null | 'save' | 'load'>(null);
  const [name, setName] = useState('');
  const [msg, setMsg] = useState('');
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    const bad = savePreset(name, current);
    setMsg(bad ?? 'Saved.');
    if (!bad) {
      setName('');
      setOpen(null);
    }
  };
  const describe = (s: Setup) =>
    [s.pool?.maps.length ? `${s.pool.maps.length} picked ${s.pool.maps.length === 1 ? 'map' : 'maps'}` : s.list ? s.list.name : mapName(s.mapId), s.timeLimitMin && `${s.timeLimitMin} min`, s.capLimit ? `${s.capLimit} ${s.capLimit === 1 ? 'cap' : 'caps'}` : s.capLimit === 0 ? 'No cap limit' : '', s.teamSize && `${s.teamSize} v ${s.teamSize}`, s.rules && Object.keys(s.rules).length ? 'Custom rules' : ''].filter(Boolean).join(' · ');
  return (
    <div className="lobby-setups">
      <div className="lobby-setups-btns">
        <button type="button" className={`btn sm${open === 'save' ? ' on' : ''}`} onClick={() => { setOpen(open === 'save' ? null : 'save'); setMsg(''); }}>Save setup</button>
        <button type="button" className={`btn sm${open === 'load' ? ' on' : ''}`} disabled={!list.length} onClick={() => { setOpen(open === 'load' ? null : 'load'); setMsg(''); }}>Load setup</button>
        {msg && <span className="muted small">{msg}</span>}
      </div>
      {open === 'save' && (
        <form className="lobby-setup-save" onSubmit={save}>
          <input autoFocus value={name} maxLength={24} placeholder="Setup name" aria-label="Setup name" onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
          <button className="btn sm primary" disabled={!name.trim()}>Save</button>
        </form>
      )}
      {open === 'load' && (
        <div className="lobby-setup-list">
          {list.map((p) => (
            <div key={p.name} className="lobby-setup-row">
              <button type="button" className="lobby-setup-name" onClick={() => { onLoad(p.setup); setOpen(null); setMsg(`Loaded ${p.name}.`); }}>
                <b>{p.name}</b>
                <span>{describe(p.setup)}</span>
              </button>
              <button type="button" className="mini" title="Delete" aria-label={`Delete ${p.name}`} onClick={() => deletePreset(p.name)}>×</button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Lobby({ client, isHost, hosted }: { client: GameClient; isHost: boolean; hosted?: HostedPlay }) {
  useClientTick(client);
  /* a game on the host's computer: who could take it over (Make host) */
  const hostable = hosted?.hostable?.();
  /* your favorite maps come first in the map search (and say so) */
  const [favs, setFavs] = useState<Set<string>>(new Set());
  const meLobby = useMe();
  useEffect(() => {
    if (!meLobby) return;
    api<{ maps: { id: string }[] }>('/favorites').then((r) => setFavs(new Set(r.maps.map((m) => m.id)))).catch(() => {});
  }, [meLobby?.id]);
  const room = client.room!;
  const [maps, setMaps] = useState<MapEntry[]>([]);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    api<{ maps: MapEntry[] }>('/maps').then((r) => setMaps(r.maps)).catch(() => {});
  }, []);
  const s = room.settings;
  /* the host's changes, remembered as the setup for their next private game (lib/setup.ts) */
  const set = (patch: Partial<typeof s>) => {
    client.send({ t: 'settings', settings: patch });
    if (isHost) rememberSetup(s, patch);
  };
  /* a game this tab just made: your last setup, once */
  const applied = useRef(false);
  useEffect(() => {
    if (!isHost || applied.current) return;
    applied.current = true;
    /* (and start at once when this tab asked for it, lib/setup.ts applyPending) */
    applyPending(room.code, (m) => client.send(m));
  }, [isHost]);
  const me = useMe();
  const [myLists, setMyLists] = useState<ListSummary[] | null>(null);
  /* other people's lists you starred (server/lists.ts), offered after your own */
  const [starLists, setStarLists] = useState<ListSummary[]>([]);
  const [listErr, setListErr] = useState('');
  useEffect(() => {
    if (isHost && me) api<{ lists: ListSummary[] }>('/lists').then((r) => setMyLists(r.lists)).catch(() => setMyLists([]));
    if (isHost && me) api<{ lists: ListSummary[] }>('/lists/starred').then((r) => setStarLists(r.lists)).catch(() => setStarLists([]));
  }, [isHost, me?.id]);
  const pickList = async (id: string) => {
    setListErr('');
    if (!id) return set({ list: null });
    try {
      const r = await api<{ list: MapList }>(`/lists/${encodeURIComponent(id)}?lite=1`);
      if (!r.list.ids.length) return setListErr('That list is empty.');
      set({ list: { id, name: r.list.name, shuffle: !!s.list?.shuffle, maps: r.list.ids } });
    } catch (e) {
      setListErr((e as Error).message);
    }
  };
  const listOptions = [...(myLists ?? []).map((l) => ({ id: l.id, name: l.name })), ...(s.list && !s.list.pool && !myLists?.some((l) => l.id === s.list!.id) && !starLists.some((l) => l.id === s.list!.id) ? [{ id: s.list.id, name: s.list.name }] : [])];
  const mapName = (id?: string) => (id ? maps.find((m) => m.id === id)?.name ?? (id === room.mapId ? room.mapName : '') : '');
  /* a game hosted on someone's computer has its own page, /h/<code> (pages/Hosted.tsx) */
  const link = `${location.origin}/${isHostedCode(room.code) ? 'h' : 'g'}/${room.code}`;
  const myTeam = client.me?.team;
  /* a scrim: only your team's side (ui/teams.tsx) */
  const canSit = (team: Team) => scrimSide(room.scrim, client.me?.tt, team);
  /* every mode, each with the maps made for it */
  const current = maps.find((m) => m.id === room.mapId);
  const mode: Queue = current ? queueOf(current) : room.gravity ? 'gravity' : room.mode;
  const options = useMemo(() => {
    const list = maps.filter((m) => queueOf(m) === mode && /* (not removed by an admin) */ !isRemovedBuiltin(m.id)).map((m) => ({ id: m.id, name: m.name + (m.builtin ? '' : ` (by ${m.author})`) }));
    /* A to Z, ignoring case, numbers in counting order */
    list.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }));
    if (!list.some((m) => m.id === room.mapId)) list.unshift({ id: room.mapId, name: room.mapName });
    return list;
  }, [maps, mode, room.mapId, room.mapName]);
  const B = useBuiltinMaps();
  const BUILTIN_BY_ID = B?.BUILTIN_BY_ID ?? NO_MAPS;
  const pickMode = (q: Queue) => {
    const first = B?.rotationFor(q).find((id) => BUILTIN_BY_ID[id] && queueOf(BUILTIN_BY_ID[id]) === q) ?? maps.find((m) => queueOf(m) === q)?.id;
    if (first) set({ mapId: first });
  };
  const [hidden, setHidden] = useState(false);
  /* every mode and mini-game as cards (ui/modeGrid.tsx), and Party's games */
  const [sheet, setSheet] = useState<'modes' | 'party' | null>(null);
  const curMini = current?.mini ?? (client.map?.def.id === room.mapId ? client.map.def.mini : undefined);
  const onModePick = (p: ModePick) => {
    setSheet(null);
    if (p.kind === 'party') return set({ party: { rounds: s.party?.rounds ?? 8, ...(s.party?.games ? { games: s.party.games } : {}) } });
    if (s.party) set({ party: null });
    if (p.kind === 'mode') return pickMode(p.mode);
    /* (a style on its own map: Sumo's ring, one a side) */
    if (p.kind === 'map') return set({ mapId: p.id, ...(BUILTIN_BY_ID[p.id]?.sumo ? { teamSize: 1 } : {}) });
    const game = MINI_BY_ID[p.id];
    if (game) set({ mapId: game.map });
  };
  if (hidden) {
    return (
      <button className="lobby-pill" onClick={() => setHidden(false)} title="Game settings" aria-label="Game settings">
        <IconGear size={20} />
      </button>
    );
  }
  return (
    <div className="lobby">
      <div className="lobby-head">
        <h2>{room.scrim ? 'Scrim' : 'Custom game'}<PhysicsTag room={client.room} /><BallRulesTags room={client.room} def={client.mapDef} /></h2>
        <button className="icon-btn" title="Close (the gear brings it back)" aria-label="Close game settings" onClick={() => setHidden(true)}>✕</button>
      </div>
      <div className="lobby-col lobby-col-play">
      <div className="invite">
        <input readOnly value={link} onFocus={(e) => e.target.select()} />
        <button
          className="btn"
          onClick={() => {
            navigator.clipboard?.writeText(link).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            });
          }}
        >
          {copied ? 'Copied' : 'Copy link'}
        </button>
      </div>
      <InviteFriends />
      <div className="team-switch">
        {canSit(TEAM_RED) && <button className={`btn team red${myTeam === TEAM_RED ? ' on' : ''}`} onClick={() => client.send({ t: 'team', team: TEAM_RED })}>Join red</button>}
        {canSit(TEAM_BLUE) && <button className={`btn team blue${myTeam === TEAM_BLUE ? ' on' : ''}`} onClick={() => client.send({ t: 'team', team: TEAM_BLUE })}>Join blue</button>}
        <button className={`btn ghost${myTeam === TEAM_SPEC ? ' on' : ''}`} onClick={() => client.send({ t: 'team', team: TEAM_SPEC })}>Spectate</button>
      </div>
      <div className="lobby-players">
        {([TEAM_RED, TEAM_BLUE] as Team[]).map((team) => (
          <div key={team} className={`lobby-team t${team}`}>
            <div className="lobby-team-head">
              {teamName(team)}
              {room.scrim && <TeamTag t={room.scrim.tags[team - 1]} />}
              {isHost && (
                <span className="bot-ctl">
                  <button className="mini" onClick={() => client.send({ t: 'bot', team, add: false })} title="Remove a bot">−</button>
                  bot
                  <button className="mini" onClick={() => client.send({ t: 'bot', team, add: true })} title="Add a bot">+</button>
                </span>
              )}
            </div>
            {[...client.players.values()].filter((p) => p.team === team && !p.spare).map((p) => (
              <div key={p.id} className="lobby-row">
                <PlayerRow p={p} you={client.you} />
                {isHost && !p.bot && p.id !== client.you && !(!client.me?.host && (p.host || p.cohost)) && (
                  <span className="lobby-mod">
                    <button className="mini" title="Remove from the game" onClick={() => client.send({ t: 'kick', id: p.id })}>Kick</button>
                    <TwoStep ask="Ban?" ok="Ban" tight onOk={() => client.send({ t: 'kick', id: p.id, ban: true })}>
                      {(arm) => <button className="mini" title="Remove and keep them out" onClick={arm}>Ban</button>}
                    </TwoStep>
                    {hostable?.has(p.id) && (
                      <TwoStep ask="Make host?" ok="Make host" danger={false} tight onOk={() => hosted?.makeHost?.(p.id)}>
                        {(arm) => <button className="mini" title="The game moves to their computer" onClick={arm}>Make host</button>}
                      </TwoStep>
                    )}
                  </span>
                )}
              </div>
            ))}
          </div>
        ))}
      </div>
      {room.scrim ? (
        <ScrimLobbyNote client={client} />
      ) : isHost ? (
        <button className="btn primary wide" onClick={() => client.send({ t: 'start' })}>Start game</button>
      ) : (
        <>
          <p className="muted">{room.cup ? `${room.cup}: starts when both teams are in, or 5 minutes after the room opened.` : 'Waiting for the host to start.'}</p>
          {/* while you wait for the host: one of the site's features (ui/spotSlot.tsx) */}
          {!room.cup && <SpotSlot where="wait" />}
        </>
      )}
      </div>
      <div className="lobby-col lobby-col-map">
      {client.map && <MapCard def={client.map.def} />}
      {isHost && <SetupBar current={setupOf(s)} onLoad={(setup) => void setupMessage(setup, true).then(set)} mapName={mapName} />}
      </div>
      <div className="lobby-col lobby-col-set">
      {/* where it runs: our server or the host's computer (ui/hostedWhere.tsx) */}
      {client.me?.host && <LobbyWhere client={client} />}
      {client.me?.host && (
        <div className="lobby-public">
          <input maxLength={32} defaultValue={room.name} onBlur={(e) => e.target.value.trim() && e.target.value !== room.name && set({ title: e.target.value })} placeholder="Game name" aria-label="Game name" />
          <label className="check">
            <input type="checkbox" checked={s.listed} onChange={(e) => set({ listed: e.target.checked })} />
            Show in the games list
          </label>
          <PasswordField locked={!!s.locked} onSave={(pw) => set({ password: pw })} />
        </div>
      )}
      <div className="form-grid">
        <label>
          Mode
          <select disabled={!isHost} value={s.party ? 'party' : mode} data-testid="lobby-mode" onChange={(e) => {
            /* Party mode (server/party.ts): a random mini-game each round; any other pick turns it off */
            if (e.target.value === 'party') return set({ party: { rounds: s.party?.rounds ?? 8 } });
            if (s.party) set({ party: null });
            pickMode(e.target.value as Queue);
          }}>
            {/* (and the new modes, shared/modes.ts, and the mini-games, shared/minis) */}
            {(['ctf', 'nf', 'rally', 'egg', 'gravity', 'race', 'infect', 'trails', ...(KNOCK_LIVE || mode === 'knock' ? ['knock'] : []), 'disc', 'hang', 'mini'] as Queue[]).map((q) => <option key={q} value={q}>{QUEUE_LABEL[q]}</option>)}
            <option value="party">Party</option>
          </select>
        </label>
        {s.party && (
          <label>
            Rounds
            <select disabled={!isHost} value={s.party.rounds} data-testid="party-rounds" onChange={(e) => set({ party: { rounds: Number(e.target.value), ...(s.party?.games ? { games: s.party.games } : {}) } })}>
              {[3, 5, 8, 10, 12, 15].map((n) => <option key={n} value={n}>{n} rounds</option>)}
            </select>
          </label>
        )}
        {s.party && (
          <label>
            Games
            <button type="button" className="btn ghost" disabled={!isHost} data-testid="party-games" onClick={() => setSheet('party')}>{s.party.games?.length ? `${s.party.games.length} picked` : 'All'}</button>
          </label>
        )}
        <button type="button" className="btn ghost lobby-allmodes" data-testid="lobby-all-modes" onClick={() => setSheet('modes')}>All modes and mini-games</button>
        {sheet === 'modes' && (
          <ModeSheet title={isHost ? 'Pick a mode' : 'Modes and mini-games'} onClose={() => setSheet(null)}>
            <ModeGrid pick={isHost ? onModePick : undefined} selected={{ mode, mini: curMini, party: !!s.party, sumo: !!(current ?? client.map?.def)?.sumo }} testid="lobby-mode-grid" />
          </ModeSheet>
        )}
        {sheet === 'party' && s.party && (
          <PartyGames games={s.party.games} onClose={() => setSheet(null)} onSave={(games) => {
            /* (and the map shown is one of the picked games: the first round plays it) */
            const first = games && !games.includes(curMini ?? '') ? MINI_BY_ID[games[0]]?.map : undefined;
            set({ party: { rounds: s.party?.rounds ?? 8, ...(games ? { games } : {}) }, ...(first ? { mapId: first } : {}) });
          }} />
        )}
        <label>
          Map
          <MapSearch
            disabled={!isHost}
            value={room.mapId}
            options={[...options]
              .sort((a, b) => Number(favs.has(b.id)) - Number(favs.has(a.id)))
              .map((m) => ({ id: m.id, name: m.name, def: maps.find((x) => x.id === m.id), tag: favs.has(m.id) ? '♥ Favorite' : undefined }))}
            onPick={(id) => set({ mapId: id })}
          />
        </label>
        <BrowseMaps current={room.mapId} currentName={room.mapName} canPick={isHost} mode={mode} onPick={(id) => set({ mapId: id })} listId={s.list?.id} onList={isHost && me ? (id) => void pickList(id) : undefined} pool={s.list?.pool ? s.pool ?? [] : undefined} onPool={isHost ? (ids) => set({ pool: ids }) : undefined} />
        {(s.list || (isHost && me)) && (
          <label className="lobby-list-pick">
            Map list
            <select disabled={!isHost} value={s.list?.pool ? 'pool' : s.list?.id ?? ''} onChange={(e) => e.target.value !== 'pool' && void pickList(e.target.value)}>
              <option value="">Off</option>
              {s.list?.pool && <option value="pool">Picked maps</option>}
              {listOptions.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
              {starLists.length > 0 && (
                <optgroup label="Starred">
                  {starLists.map((l) => <option key={l.id} value={l.id}>{l.name}{l.owner ? ` by ${shownName(l.owner)}` : ''}</option>)}
                </optgroup>
              )}
            </select>
          </label>
        )}
        {s.list && (
          <label>
            Order
            <select disabled={!isHost} value={s.list.shuffle ? 'shuffle' : 'order'} onChange={(e) => set({ list: { id: s.list!.id, name: s.list!.name, shuffle: e.target.value === 'shuffle', pool: s.list!.pool } })}>
              <option value="order">In order</option>
              <option value="shuffle">Shuffled</option>
            </select>
          </label>
        )}
        {s.list && (
          <p className="lobby-list-note">
            {s.list.at ? `Map ${s.list.at} of ${s.list.n}` : `${s.list.n} ${s.list.n === 1 ? 'map' : 'maps'}`}
            {s.list.next ? <> · Next: <b>{s.list.next}</b></> : null}
          </p>
        )}
        {/* a group's map queue: the group page edits it; here everyone sees it */}
        {s.queue && s.queue.maps.length > 0 && (
          <div className="lobby-queue mapq">
            <div className="mapq-head">
              <h3>Map queue</h3>
              <span className="mapq-count">{s.queue.maps.length}</span>
              {s.queue.loop && <span className="mapq-tag loop">Loop</span>}
            </div>
            <QueueList queue={s.queue} />
          </div>
        )}
        {listErr && <p className="err small lobby-list-note">{listErr}</p>}
        {/* time, caps, the mode's settings, team size, bots: the same component as a map's own settings in the
            editor (ui/gameSettings.tsx) */}
        <GameSettingsFields s={s} queue={mode} def={client.mapDef} isHost={isHost} set={set} maxTeam={customTeamMax(teamCountFor(client.mapDef ?? undefined, s.rules))}>
          {!room.sandbox && (
            <label>
              Minimum ping
              <MinPingSelect value={s.minPing} disabled={!isHost} onPick={(ms) => set({ minPing: ms })} />
            </label>
          )}
          {/* (server-rs snaprate.rs: Plus spectators get 60 updates a second, others 30, unless the host says all) */}
          <label className="check" data-tip="Every spectator gets 60 updates a second, not only Plus members: for streams and tournaments">
            <input type="checkbox" disabled={!isHost} checked={!!s.specFull} data-game="specFull" onChange={(e) => set({ specFull: e.target.checked })} />
            Spectators at full rate
          </label>
          {/* (a Rapier 3D room: today's walls, no bounce on a slow hit; server-rs space/mod.rs CLASSIC_THRESHOLD) */}
          {room.onespace && (
            <label className="check" data-tip="Slow wall hits do not bounce, as in the classic game">
              <input type="checkbox" disabled={!isHost} checked={s.rules?.classicWalls === 1} data-game="classicWalls" onChange={(e) => set({ rules: { ...(s.rules ?? {}), classicWalls: e.target.checked ? 1 : 0 } })} />
              Classic walls
            </label>
          )}
        </GameSettingsFields>
      </div>
      <AdvancedRules rules={s.rules} isHost={isHost} onChange={(rules) => set({ rules })} def={client.mapDef} />
      </div>
    </div>
  );
}

type Presence = { gone: Map<number, number>; here: number; of: number; joined: PlayerInfo[]; watching: number };
function usePresence(client: GameClient, r: EndResult): Presence | null {
  const ref = useRef<{ end: string; start: Set<string>; seen: Map<string, number> } | null>(null);
  if (!SKIP_WAIT_LIVE) return null;
  const key = (p: PlayerInfo) => p.user || p.name;
  const live = [...client.players.values()].filter((p) => !p.bot && !p.spare);
  const liveKeys = new Set(live.map(key));
  /* (the XP follow-up replaces the result for the same game: keep what was seen) */
  const game = `${r.players.map((p) => p.id).join()}|${r.score.join()}|${r.vote?.map((v) => v.id).join() ?? ''}`;
  if (ref.current?.end !== game) ref.current = { end: game, start: new Set(liveKeys), seen: new Map() };
  const s = ref.current;
  const now = Date.now();
  const people = r.players.filter((p) => !p.bot);
  const gone = new Map<number, number>();
  for (const p of people) {
    if (client.players.has(p.id) || liveKeys.has(key(p))) {
      s.seen.delete(key(p));
      continue;
    }
    if (!s.seen.has(key(p))) s.seen.set(key(p), s.start.has(key(p)) && !p.left ? now : 0);
    gone.set(p.id, s.seen.get(key(p))!);
  }
  const mine = new Set(people.map(key));
  const joined = live.filter((p) => !mine.has(key(p)) && !s.start.has(key(p)));
  const watching = live.filter((p) => p.team === TEAM_SPEC && !mine.has(key(p)) && s.start.has(key(p))).length;
  return { gone, here: people.length - gone.size, of: people.length, joined, watching };
}
const leftAgo = (at: number) => {
  if (!at) return 'Left';
  const sec = Math.max(0, Math.floor((Date.now() - at) / 1000));
  return `Left ${sec < 60 ? `${sec}s` : `${Math.floor(sec / 60)}m`} ago`;
};
/* "6 of 8 still here · 1 joined · 2 watching" */
function HereCount({ pr }: { pr: Presence }) {
  if (!pr.of) return null;
  return (
    <span className="end-here" data-testid="end-here">
      <b>{pr.here} of {pr.of}</b> still here
      {pr.joined.length > 0 && <> · {pr.joined.length} joined</>}
      {pr.watching > 0 && <> · {pr.watching} watching</>}
    </span>
  );
}

/* "Stay and chat" (public games), next to the map vote: more than half of the players on teams vote and the next game
   waits as a chat lobby; then Ready starts it once more than half are ready (or the cap runs out). Not offered after
   two in a row. */
/* noSkip: Find a game's end screen has its own Ready (EndNextChoose), so Skip wait isn't here twice */
function ChillBar({ client, next, pr, noSkip }: { client: GameClient; next?: string; pr?: Presence | null; noSkip?: boolean }) {
  const c = client.state.chill;
  /* "Skip wait" (shared/skipWait.ts): beside it, a vote to start the next game now (staying to chat, Ready is that) */
  const w = SKIP_WAIT_LIVE ? client.state.wait : undefined;
  const seated = !!client.me && client.me.team !== TEAM_SPEC;
  const others = (ids?: number[]) => ids?.filter((id) => id !== client.you);
  if (!c?.on) {
    if (aloneHere(client)) {
      const stayAlone = c?.offered ? c : null;
      return (
        <div className="chill-bar">
          <span className="end-alone" data-testid="end-alone">Nobody else here yet.</span>
          {!noSkip && w && (
            <button className={`btn sm chill-btn skip${w.go || w.votes.includes(client.you) ? ' done' : ''}`} data-testid="skip-wait" disabled={!seated || w.go || w.votes.includes(client.you)} onClick={() => client.send({ t: 'skipWait', on: true })}>
              <IconPlay size={14} /><VoteLabel label="Start now" mine={false} n={0} need={0} done={w.go || w.votes.includes(client.you) ? 'Starting' : undefined} />
            </button>
          )}
          {stayAlone && (
            <button className="btn sm chill-btn" data-testid="stay-chat" disabled={!seated || !!w?.go} title="The next game waits so you can chat (/chill)" onClick={() => client.send({ t: 'chill', on: true })}>
              <IconChat size={15} /><VoteLabel label="Stay and chat" mine={false} n={0} need={0} />
            </button>
          )}
        </div>
      );
    }
    const stay = c?.offered ? c : null;
    const sw = noSkip ? undefined : w;
    if (!stay && !sw && !pr) return null;
    const mine = !!stay?.votes.includes(client.you);
    const skip = !!w?.votes.includes(client.you);
    return (
      <div className="chill-bar">
        {sw && (
          <button className={`btn sm chill-btn skip${skip || sw.go ? ' done' : ''}`} data-testid="skip-wait" disabled={!seated || sw.go} title="Starts the next game once more than half vote (/go)" onClick={() => client.send({ t: 'skipWait', on: !skip })}>
            <IconPlay size={14} /><VoteLabel label="Skip wait" mine={skip} n={sw.votes.length} need={sw.need} done={sw.go ? 'Starting' : undefined} />{!sw.go && <Voters client={client} ids={others(sw.votes)} />}
          </button>
        )}
        {stay && (
          <button className={`btn sm chill-btn${mine ? ' done' : ''}`} data-testid="stay-chat" disabled={!seated || !!w?.go} title="The next game waits up to 3 minutes (/chill)" onClick={() => client.send({ t: 'chill', on: !mine })}>
            <IconChat size={15} /><VoteLabel label="Stay and chat" mine={mine} n={stay.votes.length} need={stay.need} /><Voters client={client} ids={others(stay.votes)} />
          </button>
        )}
        {pr && <HereCount pr={pr} />}
      </div>
    );
  }
  const ready = c.ready.includes(client.you);
  /* the map vote's result (or the rotation's pick when there was no vote), once it's known */
  const up = client.state.nextUp;
  const name = up ? (up.rematch ? `Rematch on ${up.name}` : up.name) : next;
  /* (the vote's result with its votes: "Next: Centenaria, 3 votes") */
  const upVotes = up ? client.votes?.[up.rematch ? (client.end?.vote ?? []).find((v) => v.rematch)?.id ?? '' : up.id] ?? 0 : null;
  /* Revote and More time (shared/chatBreakLive.ts), when the room has them (capAt), with the time left */
  const more = CHAT_BREAK_LIVE && c.capAt !== undefined;
  const left = Math.max(0, Math.ceil((client.state.phaseEnds - client.serverTickNow(performance.now())) / TICK_RATE));
  const opts = c.vote ?? client.end?.vote;
  const revoteNo = more ? revoteWhy(c, { open: !up, noVote: !opts || opts.length < 2 }) : '';
  const moreNo = more ? moreWhy(c, client.state.phaseEnds) : '';
  const myRevote = !!c.revote?.includes(client.you);
  const myMore = !!c.more?.includes(client.you);
  return (
    <div className="chill-bar on">
      <span className="chill-head">
        <IconChat size={16} /><b>Staying to chat</b>
        {more && <span className="chill-left" data-testid="chill-left">{Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')} left</span>}
        {name && <span className="chill-next">Next: <b>{name}</b>{upVotes !== null && `, ${votesText(upVotes)}`}</span>}
        {pr && <HereCount pr={pr} />}
      </span>
      <span className="chill-acts">
        {more && (
          <>
            <button className={`btn sm chill-btn${myRevote ? ' done' : ''}`} data-testid="chill-revote" disabled={!seated || !!revoteNo} title={revoteNo || `Reopens the map vote. ${REVOTE_MAX - (c.revotes ?? 0)} left (/revote)`} onClick={() => client.send({ t: 'revote', on: !myRevote })}>
              {revoteNo ? <>Revote <span className="chill-n">{revoteNo.replace(/\.$/, '')}</span></> : <VoteLabel label="Revote" mine={myRevote} n={c.revote?.length ?? 0} need={c.need} />}{!revoteNo && <Voters client={client} ids={others(c.revote)} />}
            </button>
            {/* (a room with longer stays, chill.step: one press adds 5 minutes, no vote, up to 30; a chat line keeps 5) */}
            {c.step ? (
              <button className="btn sm chill-btn" data-testid="chill-more" disabled={!seated || !!moreNo} title={moreNo || `Up to ${STAY_TOTAL / TICK_RATE / 60} minutes. Chatting keeps ${c.step / TICK_RATE / 60} minutes too (/more)`} onClick={() => client.send({ t: 'more', on: true })}>
                {moreNo ? <>More time <span className="chill-n">{moreNo.replace(/\.$/, '')}</span></> : `${c.step / TICK_RATE / 60} more minutes`}
              </button>
            ) : (
            <button className={`btn sm chill-btn${myMore ? ' done' : ''}`} data-testid="chill-more" disabled={!seated || !!moreNo} title={moreNo || `Adds ${MORE_TICKS / TICK_RATE / 60} minutes, up to ${CHAT_BREAK_TOTAL / TICK_RATE / 60} (/more)`} onClick={() => client.send({ t: 'more', on: !myMore })}>
              {moreNo ? <>More time <span className="chill-n">{moreNo.replace(/\.$/, '')}</span></> : <VoteLabel label="More time" mine={myMore} n={c.more?.length ?? 0} need={c.need} />}{!moreNo && <Voters client={client} ids={others(c.more)} />}
            </button>
            )}
          </>
        )}
        {/* staying holds no one back: whoever didn't vote to stay can go on to another game (StayElsewhere) */}
        {c.step && seated && !c.votes.includes(client.you) && !c.go && <StayElsewhere client={client} />}
        <button className={`btn sm chill-btn ready${ready || c.go ? ' done' : ''}`} data-testid="chill-ready" disabled={!seated || !!c.go} title="Starts when more than half are ready (/ready)" onClick={() => client.send({ t: 'ready', on: !ready })}>
          <VoteLabel label="Ready" mine={ready} n={c.ready.length} need={c.need} done={c.go ? 'Starting' : undefined} />{!c.go && <Voters client={client} ids={others(c.ready)} />}
        </button>
      </span>
    </div>
  );
}

function StayElsewhere({ client }: { client: GameClient }) {
  usePulseNeed({ lists: ['rooms'], every: 5_000 });
  const rooms = usePulse<PublicRoom[]>('rooms');
  const line = currentLine() ?? 'ctf';
  const not = client.room?.id ?? '';
  const pick = rooms ? nearFirst(line === 'any' || line === 'egg' ? joinableFor(rooms, getSettings(), line, not) : joinable(rooms, line, getSettings(), not))[0] : undefined;
  return (
    <button className="btn sm ghost chill-btn" data-testid="chill-elsewhere" title={pick ? 'Join another game now' : 'Every running game'} onClick={() => (pick ? moveInto(client, pick.id) : navigate('/games', false, true))}>
      Play another game
    </button>
  );
}

/* end results already cheered or awwed (an end screen hidden and shown again stays quiet) */
/* the end from where you stand (a co-op mini-game, Dungeon: everyone won, place 1, or nobody did; a race or a mini-game
   for yourself: your place; else the winning team): the end screen's title and the end's sounds (game/endSounds.ts) */
function endOutcomeOf(client: GameClient, r: EndResult) {
  const myTeam = client.me?.team ?? 0;
  const solo = r.mode?.k === 'race' && !raceTeams(client.room?.private ? client.room.settings.rules : undefined) ? r.mode : r.mode?.k === 'mini' && !r.mode.teams ? r.mode : null;
  const soloMine = solo?.rows.find((x) => x.id === client.you);
  const coop = r.mode?.k === 'mini' && !!MINI_BY_ID[r.mode.id]?.coop;
  const outcome: EndOutcome = coop ? (!soloMine ? 'watch' : soloMine.place === 1 ? 'win' : 'loss') : solo ? (soloMine?.place === 1 ? 'win' : !soloMine ? 'watch' : 'draw') : r.winner === 0 ? 'draw' : myTeam === 0 ? 'watch' : r.winner === myTeam ? 'win' : 'loss';
  return { solo, soloMine, coop, outcome };
}
function EndNextChoose({ client }: { client: GameClient }) {
  const w = client.state.wait;
  const skip = w?.votes.includes(client.you) ?? false;
  /* alone: Start now (your press is the whole vote); with others: Ready, then "✓ Ready 2/4"; started: "✓ Starting" */
  const alone = aloneHere(client);
  const going = !!w?.go || !!client.state.chill?.go;
  return (
    <>
      <button className={`btn primary end-next${skip || going ? ' done' : ''}`} data-testid="end-next" aria-pressed={skip} disabled={going || (alone && skip)} title={alone ? 'Start the next game now' : 'Start the next game now (more than half need to agree)'} onClick={() => client.send({ t: 'skipWait', on: !skip })}>
        <VoteLabel label={alone ? 'Start now' : 'Ready'} mine={skip && !alone} n={w?.votes.length ?? 0} need={w?.need ?? 0} done={going || (alone && skip) ? 'Starting' : undefined} />
        {!alone && !going && <Voters client={client} ids={w?.votes.filter((id) => id !== client.you)} />}
      </button>
      <button className="btn" data-testid="end-choose" title="Vote the next map and mode" onClick={() => {
        const el = document.querySelector('.map-vote') as HTMLElement | null;
        el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
        el?.classList.add('flash');
        setTimeout(() => el?.classList.remove('flash'), 900);
      }}>Choose</button>
      {/* every running game, to pick another (pages/Games.tsx) */}
      <button className="btn ghost" data-testid="end-games" onClick={() => navigate('/games', false, true)}>All games</button>
      <button className="btn ghost" data-testid="end-leave" onClick={() => { leavingGame(); leaveGame('/', true); }}>Leave</button>
    </>
  );
}

/* (a move offered from the page rests this long after Stay here) */
const GATHER_REST_MS = 120_000;

/* While you wait (Joiner settings, lib/joiner.ts): in a mini-game or watching a game for a Quick Play line (?wait=), the
   live games list (every 5 s) is watched for a public game of that line with people and a free seat in a region you
   allow; it's offered with MoveNotice's countdown. Stay here: not that game again, and nothing for 2 minutes. */
function WaitGather({ client, line }: { client: GameClient; line: string }) {
  usePulseNeed({ lists: ['rooms'], every: 5_000 });
  const rooms = usePulse<PublicRoom[]>('rooms');
  const said = useRef<{ ids: Set<string>; at: number }>({ ids: new Set(), at: 0 });
  useEffect(() => {
    if (!rooms || client.moveOffer || !client.map || Date.now() - said.current.at < GATHER_REST_MS) return;
    /* (Capture, the joiner's line: its three queues, never someone's bot game, lib/joiner.ts joinableFor (Eggball's line the same); the game
       you're spectating counts too: a seat opening in it is offered the same way) */
    const not = client.me?.team === TEAM_SPEC ? '' : client.room?.id ?? '';
    const open = line === 'any' || line === 'egg' ? joinableFor(rooms, getSettings(), line, not) : joinable(rooms, line, getSettings(), not);
    const pick = nearFirst(open.filter((r) => !said.current.ids.has(r.id)))[0];
    if (!pick) return;
    said.current.ids.add(pick.id);
    client.offerMove({ room: pick.id, n: pick.humans, at: performance.now() + FIND_MOVE_SECS * 1000, on: true, say: true, runs: pick.runsOn, region: pick.region });
  }, [rooms, client, client.map, line]);
  return null;
}

/* into that room: from /play itself a fresh load (the router keeps /play mounted when only its search changes), after a
   bye: moving is leaving on purpose, so the seat goes at once instead of being held (shared/seatHoldLive.ts) */
function moveInto(client: GameClient, room: string) {
  const to = `/play?room=${encodeURIComponent(room)}`;
  if (location.pathname === '/play') {
    client.sayBye();
    location.assign(to);
  } else navigate(to, false, true);
}
function MoveNotice({ client }: { client: GameClient }) {
  const o = client.moveOffer;
  const [, tick] = useReducer((n: number) => n + 1, 0);
  /* a new offer (or none) draws at once; nothing else in the client's updates does */
  useEffect(() => {
    let seen = client.moveOffer;
    return client.subscribe(() => {
      if (client.moveOffer !== seen) {
        seen = client.moveOffer;
        tick();
      }
    });
  }, [client]);
  useEffect(() => {
    if (!o) return;
    if (o.say) client.send({ t: 'moving' });
    const t = setInterval(() => {
      if (performance.now() >= o.at && client.moveOffer === o) {
        client.moveOffer = null;
        moveInto(client, o.room);
      } else tick();
    }, 250);
    return () => clearInterval(t);
  }, [o]);
  if (!o) return null;
  const left = Math.max(0, Math.ceil((o.at - performance.now()) / 1000));
  const go = () => {
    client.moveOffer = null;
    moveInto(client, o.room);
  };
  return (
    <div className="move-notice" role="status" aria-label="Joining a game" data-testid="move-notice">
      <div className="move-notice-text">
        <b>Joining a game in <em data-testid="move-left">{Math.max(1, left)}</em></b>
        <span>{[`${o.n} playing`, whereLine(o.room, o.runs, o.region)].filter(Boolean).join(' · ')}</span>
      </div>
      <button className="btn ghost sm" data-testid="move-stay" onClick={() => { client.moveOffer = null; tick(); }}>Stay here</button>
      <button className="btn primary sm" data-testid="move-go" onClick={go}>Go now</button>
    </div>
  );
}

/* people a side and your place in the line, for WatchNotice's Sel */
const seatsKey = (c: GameClient) => [...c.players.values()].filter((p) => !p.bot && !p.spare).map((p) => p.team).join() + `|${c.players.get(c.you)?.queued ?? 0}|${c.room?.settings.teamSize ?? 0}`;

/* Away in a public game (the room's {t:'afk', out:1}, server-rs idle.rs): "Are you there?" with the seconds left. The
   room takes it back once it hears input ({t:'afk', s:0}). Taken out (or the game closed: client.awayLine), the page
   goes to the Play page, which shows the line once (lib/awayLine.ts). */
/* (the warning's sound once and, the tab hidden, its title: game/awayCue.ts) */
const awayCue = makeAwayCue({ play: () => sfx.awayAsk(), muted: () => isMuted() || !(getSettings().volume > 0), now: () => performance.now() });
function AreYouThere({ client }: { client: GameClient }) {
  const w = client.afkWarn;
  const line = client.awayLine;
  const on = !!w && client.me?.team !== TEAM_SPEC && !client.end;
  const [, tick] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (on && w) awayCue.show(tGame('game.away.ask'));
  }, [on && w?.at]);
  useEffect(() => {
    if (!on) return;
    const t = setInterval(tick, 250);
    return () => clearInterval(t);
  }, [on]);
  useEffect(() => {
    if (!line) return;
    setAwayLine(line);
    navigate('/games', true, true);
  }, [line]);
  if (!on || !w) return null;
  /* (never 0 while still in: the room's own clock puts you out, and its line takes the page to Play) */
  const left = Math.max(1, Math.ceil(w.s - (performance.now() - w.at) / 1000));
  return (
    <div className="move-notice afk-notice" role="alert" data-testid="afk-notice">
      <div className="move-notice-text">
        <b>{tGame('game.away.ask')}</b>
      </div>
      <em className="afk-left" data-testid="afk-left">{left}</em>
    </div>
  );
}

function WatchNotice({ client }: { client: GameClient }) {
  const me = client.me;
  const w = client.watching;
  const watching = !!me && me.team === TEAM_SPEC;
  const round = !!me && me.team !== TEAM_SPEC && outOfRound(client.state.mode, client.you, client.state.lives);
  /* (S8, shared/seatLine.ts: a Casual joiner game's watchers line up with World for a seat, those watching by choice too
     while no seat is free) */
  const seatOn = seatLineOn() && isJoinerRoom(client.room?.id);
  const line = useSeatLine(client, seatOn && watching && !client.end);
  const size0 = client.room?.settings.teamSize ?? 0;
  const noSeat = !size0 || ([TEAM_RED, TEAM_BLUE] as Team[]).every((t) => [...client.players.values()].filter((p) => p.team === t && !p.bot && !p.spare).length >= size0);
  /* (or your group sent you to watch it for want of a seat: lib/groupWait.ts) */
  const why: WatchReason | null = watching && w ? w.why : round ? 'round' : seatOn && watching && (noSeat || line.on) ? 'full' : watching && groupWaiting(client) ? 'group' : null;
  const heard = useRef(0);
  useEffect(() => {
    if (!w || !watching || w.at === heard.current) return;
    heard.current = w.at;
    sfx.stepDone();
  }, [w?.at, watching]);
  /* back on a team: the reason is spent */
  useEffect(() => {
    if (!watching && client.watching) client.watching = null;
  }, [watching]);
  /* (a custom game's lobby is up between games: it shows the teams, the watchers and Join itself) */
  const lobby = !!client.room?.private && (client.state.phase === 'warmup' || client.state.phase === 'ended');
  if (!why || client.end || lobby) return null;
  const size = client.room?.settings.teamSize ?? 0;
  const people = (t: Team) => [...client.players.values()].filter((p) => p.team === t && !p.bot && !p.spare).length;
  const free = size ? ([TEAM_RED, TEAM_BLUE] as Team[]).filter((t) => people(t) < size) : [];
  const n = watchNotice({ why, free, queued: seatOn ? line.place || (line.on ? 1 : 0) : client.players.get(client.you)?.queued ?? 0, was: w?.team, ...(seatOn ? { seat: { count: line.count } } : {}) });
  return (
    <div className="move-notice watch-notice" role="status" data-testid="watch-notice" data-why={why}>
      <div className="move-notice-text">
        <b>{n.title}</b>
        {n.reason && <span data-testid="watch-why">{n.reason}</span>}
      </div>
      {n.actions.map((a) =>
        a.kind === 'join' ? (
          <button key={`j${a.team}`} className="btn primary sm" data-testid={`watch-join-${a.team}`} onClick={() => client.send({ t: 'team', team: a.team })}>{a.label}</button>
        ) : a.kind === 'queue' ? (
          <button key="q" className={`btn sm${a.on ? '' : ' ghost'}`} aria-pressed={a.on} data-testid="watch-queue" onClick={() => (seatOn ? line.toggle(!a.on) : client.send({ t: 'queue', on: !a.on }))}>{a.label}</button>
        ) : (
          <LeaveButton key="l" client={client} to="/" className="btn sm ghost">{a.label}</LeaveButton>
        ),
      )}
    </div>
  );
}

const playedOn = new WeakSet<GameClient>();
/* (a client whose kept end screen was looked for: the card waits for that, so a kept one never shows the card first) */
const keeperRead = new WeakSet<GameClient>();
const betweenPick = (c: GameClient) => {
  if (c.map && c.state.phase !== 'ended') playedOn.add(c);
  return [c.state.phase, !!c.end, !!c.map, playedOn.has(c), keeperRead.has(c)];
};
function BetweenGames({ client }: { client: GameClient }) {
  const [, tick] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const t = setInterval(tick, 500);
    return () => clearInterval(t);
  }, []);
  const st = client.state;
  const room = client.room;
  const left = Math.max(0, Math.ceil((st.phaseEnds - client.serverTickNow(performance.now())) / TICK_RATE));
  const chill = st.chill?.on ? st.chill : null;
  const scored = !modeHidesScore(room?.mode, raceTeams(undefined), !miniOf(client.mapDef)?.teams) && room?.mode !== 'infect' && !noTeamGame({ mode: st.mode, def: client.mapDef, rules: room?.settings.rules, isPrivate: false, sandbox: false, miniTeams: miniOf(client.mapDef)?.teams });
  const ranked = teamsRanked(st);
  const winner = ranked.length > 1 && ranked[0].score > ranked[1].score ? ranked[0].team : 0;
  const winName = modeTeamName(room?.mode, winner);
  const here = [...client.players.values()].filter((p) => p.team !== TEAM_SPEC && p.team > 0).sort((a, b) => a.team - b.team);
  const next = st.nextUp?.name;
  /* (its own ticks show it once the kept end screen was looked for) */
  if (!keeperRead.has(client)) return null;
  return (
    <div className="end-screen between" data-testid="between-games">
      <div className="end-card compact">
        <header className="end-band">
          <div className="end-result">
            {scored && <span className="end-kicker" data-testid="between-winner">{winner === 0 ? 'Tied' : winName ? `${winName} win` : `${teamName(winner)} team wins`}</span>}
            <span className="end-title">Game over</span>
          </div>
          {scored && (
            <div className="end-score" data-testid="between-score">
              {teamIds(stateTeams(st)).flatMap((t, i) => [...(i ? [<span key={`d${t}`} className="dash">–</span>] : []), <span key={t} className={t === TEAM_RED ? 'red' : t === TEAM_BLUE ? 'blue' : ''} style={t > 2 ? { color: `var(--team${t})` } : undefined}>{teamScore(st, t)}</span>])}
            </div>
          )}
          <div className={`end-next${left <= 5 ? ' soon' : ''}`} aria-live="off" data-testid="between-next">
            <span>
              {chill ? 'Starting in' : 'Next game in'}
              {next && <i className="end-next-map">{next}</i>}
            </span>
            <b>{chill ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : left}</b>
          </div>
          <button className="btn sm ghost end-leave" data-testid="end-leave" onClick={() => (playExit ? playExit() : (leavingGame(), leaveGame('/', true)))}>Leave</button>
        </header>
        <div className="end-body">
          <div className="end-left">
            {here.length > 0 && (
              <div className="end-joined" data-testid="between-here">
                <span className="seat-tag joined">Here</span>
                {here.map((p, i) => <span key={p.id} className={`t${p.team}`}>{i ? ', ' : ''}{p.bot ? '🤖 ' : ''}{p.name}</span>)}
              </div>
            )}
          </div>
          <div className="end-right">
            <EndChat client={client} />
          </div>
        </div>
      </div>
    </div>
  );
}

function EndScreen({ client, rec, local }: { client: GameClient; rec: ReturnType<typeof useMatchRecorder>; local?: boolean }) {
  useClientTick(client);

  /* the result it opened with, kept: its own ticks can draw it once more after client.end clears (the room back in its
     lobby, the game kept behind another page) before Play takes it away */
  const last = useRef(client.end!);
  if (client.end) last.current = client.end;
  const r = last.current;
  /* Find a game's end screen (EndNextChoose: Ready or Start now, Choose, Leave) */
  const findEnd = !local && !!client.room && !client.room.private && !client.room.cup && !client.room.scrim && !client.room.sandbox && FIND_ON && !/^pub-[a-z]+-(duel|ofm)-/.test(client.room.id);
  /* a Casual joiner game (JOINER2_LIVE): the stats, then back to the pool (ui/joinerEnd.tsx); no vote, Stay and chat,
     Start now, Sit out, invite or New players */
  const jEnd = JOINER2_ON && !local && !!client.room && !client.room.private && isJoinerRoom(client.room.id);
  const grp = useGroup();
  const myTeam = client.me?.team ?? 0;
  const [, tick] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const t = setInterval(tick, 500);
    return () => clearInterval(t);
  }, []);
  const nowTick = client.serverTickNow(performance.now());
  const left = Math.max(0, Math.ceil((client.state.phaseEnds - nowTick) / TICK_RATE));
  /* who is still here (usePresence) */
  const pr = usePresence(client, r);
  /* staying to chat (public games): the next game waits, up to a cap shown as m:ss */
  const chill = !client.room?.private && client.state.chill?.on ? client.state.chill : null;
  const voteLeft = chill ? Math.max(0, Math.ceil((chill.voteCloses - nowTick) / TICK_RATE)) : left - 4;
  /* a race run for yourself (shared/modes.ts raceTeams off): the result is your place, not a team's */
  /* (and a mini-game played everyone for themselves, shared/minis) */
  const noTeams = noTeamGame({ mode: client.state.mode, def: client.mapDef, rules: client.room?.settings.rules, isPrivate: !!client.room?.private, sandbox: !!client.room?.sandbox, miniTeams: miniOf(client.mapDef)?.teams });
  const { solo, soloMine, coop, outcome } = endOutcomeOf(client, r);
  const soloFirst = solo?.rows.filter((x) => x.place === 1).length === 1 ? solo.rows.find((x) => x.place === 1) : undefined;
  const soloTied = (solo?.rows.filter((x) => x.place === 1).length ?? 0) > 1;
  const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
  /* (the end's cheer or "awww" isn't the end screen's: it is queued at the end itself, game/endSounds.ts) */
  /* (Infection's teams are Zombies and Survivors: shared/modes.ts) */
  const winName = modeTeamName(client.room?.mode, r.winner);
  const soloTitle = soloMine ? (soloMine.place ? `${ordinal(soloMine.place)} place` : 'Didn’t finish') : soloFirst ? (solo?.k === 'mini' ? 'Game over' : 'Race over') : solo?.k === 'mini' ? 'Draw' : 'No finishers';
  const title = coop ? (solo?.rows.some((x) => x.place === 1) ? 'Victory' : 'Defeat') : solo ? soloTitle : { draw: 'Draw', watch: winName ? `${winName} win` : `${teamName(r.winner)} wins`, win: 'Victory', loss: 'Defeat' }[outcome];
  const soloWhat = solo?.k === 'mini' ? MINI_BY_ID[solo.id]?.name ?? 'it' : 'the race';
  /* a tie for first, from where you stand: you're in it, or who is */
  const firsts = solo?.rows.filter((x) => x.place === 1).map((x) => x.id) ?? [];
  const firstName = (id: number) => r.players.find((x) => x.id === id)?.name ?? 'Someone';
  const tiedLine = firsts.includes(client.you) ? 'You tied for first' : `${firsts.length > 2 ? `${firsts.slice(0, 2).map(firstName).join(', ')} and ${firsts.length - 2} more` : firsts.map(firstName).join(' and ')} tied for first`;
  const soloKicker = coop ? `${MINI_BY_ID[(solo as { id: string }).id]?.name ?? 'Co-op'} · co-op` : r.party?.final && r.party.table[0] ? `${r.party.table[0].id === client.you ? 'You win' : `${r.party.table[0].name} wins`} the party` : soloFirst ? `${soloFirst.id === client.you ? 'You win' : `${r.players.find((x) => x.id === soloFirst.id)?.name ?? 'Someone'} wins`} ${soloWhat}` : soloTied ? tiedLine : solo?.k === 'mini' ? 'Nobody won' : 'Nobody finished';
  /* the same table as Tab (minus ping), from the final stats laid out like a live stats row */
  const rows = new Map(r.players.map((p) => [p.id, endRow(p.id, p.stats)]));
  const val = (id: number, i: number) => rows.get(id)?.[i] ?? 0;
  /* (the end screen's columns: the mode's, an optional one only when someone has it) */
  const endCols = statCols(client.map?.def.mode, 'end', (at) => r.players.some((p) => val(p.id, at) > 0));
  /* (the new modes count rounds, survivals and laps in the stat slots awards read as caps: none there) */
  const awards = capsAreCaps(client.room?.mode) ? gameAwards(r.players) : [];
  const clips = client.potg && client.map && client.potg.length > 0 && client.map.def.id === client.potg[0].mapId ? client.potg : null;
  return (
    <div className={`end-screen o-${outcome}`}>
      <div className={`end-card compact${chill ? ' chill' : ''}`}>
        <BreakNudge client={client} />
        <header className="end-band">
          <div className="end-result">
            <span className="end-kicker">{solo ? soloKicker : r.winner === 0 ? (client.room?.mode === 'hang' ? 'Hangout' : 'Tied') : winName ? `${winName} win` : `${teamName(r.winner)} team wins`}{isRankedGame(client.state) && <RankedMatchBadge end />}</span>
            <span className="end-title">{title}</span>
          </div>
          {/* (Infection's "score" is a head count, and a hangout has none: shared/modes.ts) */}
          {client.room?.mode !== 'infect' && client.room?.mode !== 'hang' && !solo && (
            r.teams && r.teams > 2 ? <EndScoreN r={r} /> : (
            <div className="end-score">
              <span className="red">{r.score[0]}</span>
              <span className="dash">–</span>
              <span className="blue">{r.score[1]}</span>
            </div>
            )
          )}
          {/* (a Casual joiner game: no count to this room's next game, yours is in the foot, JoinerEnd) */}
          {!jEnd && !(client.room?.private && (client.me?.host || client.me?.cohost)) && (
            /* two steps in public games: the map vote counting down, then the next game (its map) counting down */
            <div className={`end-next${left <= 5 ? ' soon' : ''}${chill ? ' chill' : ''}`} aria-live="off">
              {!client.room?.private && !chill && r.vote && r.vote.length > 1 && voteLeft > 0 ? (
                <>
                  <span>Choosing map</span>
                  <b>{voteLeft}</b>
                </>
              ) : (
                <>
                  <span>
                    {client.room?.private ? 'Lobby in' : chill ? 'Starting in' : 'Next game in'}
                    {/* (a revote open, shared/chatBreakLive.ts: no name until it closes) */}
                    {!client.room?.private && (client.state.nextUp?.name ?? (chill?.vote ? undefined : r.nextMapName)) && <i className="end-next-map">{client.state.nextUp?.name ?? r.nextMapName}</i>}
                  </span>
                  <b>{chill ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : left}</b>
                </>
              )}
            </div>
          )}
          {/* leave from the top, out of the way of the chat */}
          { }
          {/* the saved replay: here, clear of every chat, the map vote and the scoreboard (ui/replayBits.tsx) */}
          <ReplayLink rec={rec} test={isTestRoom(client.room)} />
          {/* (a Casual joiner game: its Leave is the foot's, out of the pool too) */}
          {!jEnd && <button className="btn sm ghost end-leave" data-testid="end-leave" onClick={() => (playExit ? playExit() : (leavingGame(), leaveGame('/', true)))}>Leave</button>}
        </header>
        <div className="end-body">
          <div className="end-left">
            {awards.length > 0 && (
              <div className="end-awards">
                {awards.map((a) => (
                  <div key={a.id} className="end-award" title={a.why}>
                    <span className="end-award-ico" aria-hidden>{a.icon}</span>
                    <span className="end-award-text">
                      <b>{a.title}</b>
                      <span>
                        {a.ids.map((id, i) => {
                          const p = r.players.find((x) => x.id === id);
                          return <span key={id} className={`t${p?.team ?? 0}`}>{i ? ' & ' : ''}{p?.bot ? '🤖 ' : ''}{p?.name ?? 'Someone'}</span>;
                        })}
                        <span className="muted"> · {a.why}</span>
                      </span>
                    </span>
                  </div>
                ))}
              </div>
            )}
            { }
            {!client.room?.private && !chill && !jEnd && <ChillBar client={client} next={r.nextMapName} pr={pr} noSkip={findEnd} />}
            {/* staying to chat, the vote's result shows by the chat as "Next" */}
            {/* (after a revote, shared/chatBreakLive.ts: the new choices, from the state) */}
            {!client.room?.private && !jEnd && (chill?.vote ?? r.vote) && (chill?.vote ?? r.vote)!.length > 1 && !(chill && client.state.nextUp) && <MapVote client={client} options={(chill?.vote ?? r.vote)!} left={voteLeft} />}
            {/* a course: who cleared it first, the record and where you are (game/courseCard.tsx) */}
            {client.mapDef && runsHere(client) && <CourseCard mapId={client.mapDef.id} size={lastRun(client)?.size ?? 1} res={lastRun(client)?.res} again={lastRun(client)?.at} signedIn={!!client.me?.registered} variant="end" />}
            {/* 4-team games: the teams ranked (game/fourTeamsUi.tsx) */}
            <TeamRanks r={r} you={client.you} />
            {/* button support only shows on games where someone did it */}
            <ModeEnd client={client} />
            { }
            
            { }
            {/* (Race and Light trails show their own table instead: game/modes/*Hud.tsx) */}
            {client.room?.mode !== 'race' && client.room?.mode !== 'trails' && client.room?.mode !== 'knock' && client.room?.mode !== 'mini' && <StatTable players={r.players} val={val} you={client.you} cols={endCols} rates={r.rates} otherName={(p) => <PlayerMenuName client={client} p={p} />} thumb={(p) => (<ThumbButton client={client} p={p} />)} gone={pr?.gone} testId="end-stats" />}
            {pr && pr.joined.length > 0 && (
              <div className="end-joined" data-testid="end-joined">
                <span className="seat-tag joined">Joined</span>
                {pr.joined.map((p, i) => <span key={p.id} className={`t${p.team}`}>{i ? ', ' : ''}{p.name}</span>)}
              </div>
            )}
            {r.game && <a className="end-match-link" href={`/m/${r.game}`} target="_blank" rel="noopener">Match stats</a>}
            { }
            {<ThumbNote client={client} />}
            {/* asks again once the game is saved: on a trial map, who played it in full may rate it then */}
            {client.map && <RateMap mapId={client.map.def.id} mapName={client.map.def.name} variant="end" def={client.map.def} refresh={r.game ?? r.xpTotal} />}
            {/* a game without teams: your color for the next one (ui/ffaPick.tsx, shared/ffaColors.ts) */}
            {noTeams && client.me && client.me.team !== TEAM_SPEC && <div className="end-mini ffa-end" data-testid="end-ffa"><span className="k">Your color</span><FfaColorPick compact send={(c) => client.send({ t: 'ffaPick', c })} /></div>}
            { }
          </div>
          <div className="end-right">
            {clips && client.map && (<TopPlays clips={clips} map={client.map} />)}
            {testGameEnd(r) ? (
              <div className="end-mini xp" data-testid="end-test-game"><span className="k">{TEST_GAME_LINE}</span></div>
            ) : r.xp !== undefined ? (
              <div className="end-mini xp">
                <span className="k">You earned</span>
                <EarnedXp xp={r.xp!} total={r.xpTotal} parts={r.xpParts ?? []} credits={r.credits} restCredits={r.rested?.credits} still={keptEnds.has(r)} />
                { }
                {r.season && null}
                { }
                {r.pet && null}
                { }
                {r.drop && null}
                { }
                {client.me?.registered && <StatsEndLine s={r.streak} />}
                <span className="s">
                  {/* the bar shows the degree; a line only when you went up */}
                  {r.levelAfter! > r.levelBefore! ? `Up to ${r.levelAfter}°` : null}
                  {null}
                  {r.newFlairs?.map((f) => null)}
                </span>
              </div>
            ) : !client.me?.registered ? (
              <div className="end-mini">
                <span className="k">Keep your stats</span>
                <span className="v small"><Link to="/account">Make an account</Link></span>
              </div>
            ) : null}
            <EndRating client={client} />
            {chill && !jEnd && <ChillBar client={client} next={r.vote && r.vote.length > 1 ? undefined : r.nextMapName} pr={pr} />}
            <EndChat client={client} />
          </div>
        </div>
      <div className="end-foot">
        {jEnd && <JoinerEnd client={client} />}
        {jEnd ? null : r.party && !r.party.final ? (
          /* Party mode: the next round starts by itself (server/party.ts) */
          <>
            <span className="muted" data-testid="party-next">Round {r.party.round + 1} of {r.party.rounds} in {left}s</span>
            {/* the host can end the break (shared/skipWait.ts) */}
            {SKIP_WAIT_LIVE && (client.me?.host || client.me?.cohost) && <button className="btn primary" data-testid="party-go" onClick={() => client.send({ t: 'start' })}>Next round</button>}
          </>
        ) : client.room?.private && courseTripOf(client) ? (
          /* a course run started from a course's Play: Play again, Next map, Back (game/courseEnd.tsx) */
          <>
            <CourseEndFoot client={client} from={courseTripOf(client)!} />
            {canSwitch(client) && <CourseButton client={client} />}
          </>
        ) : client.room?.private ? (
          <>
            {/* a group's map queue (ui/mapQueue.tsx) comes first; used up, the list's next map as before */}
            {(() => {
              const q = client.room.settings.queue;
              const qNext = q && q.next !== undefined && q.next >= 0 ? q.maps[q.next] : undefined;
              const list = client.room.settings.list;
              const name = qNext?.name ?? (list ? (q?.maps.length ? list.next : r.nextMapName) : undefined);
              return (
                <>
                  {name && <span className="muted end-next-q" data-testid="end-next">Next: <b>{name}</b></span>}
                  {(client.me?.host || client.me?.cohost) && (
                    <>
                      <button className="btn primary" onClick={() => client.send({ t: 'start' })}>{name ? 'Next map' : 'Play again'}</button>
                      {qNext && <button className="btn" onClick={() => client.send({ t: 'queueSkip' })}>Skip</button>}
                    </>
                  )}
                </>
              );
            })()}
            {client.me?.host || client.me?.cohost ? (
              <>
                {!client.room.scrim && <button className="btn" title="Same map, same teams, sides swapped" onClick={() => client.send({ t: 'rematch' })}>Rematch</button>}
                {canSwitch(client) && <CourseButton client={client} />}
              </>
            ) : (
              <span className="muted">Back to the lobby in {left}s</span>
            )}
          </>
        ) : r.vote && r.vote.length > 1 ? null : (
          <span className="muted">Next: {r.nextMapName ?? 'next map'}{chill ? '' : ` in ${left}s`}</span>
        )}
        {/* Find a game (shared/findGameLive.ts): Next game, Choose and Leave (the room rolls on, you stay); off: New
            players, Quick Play into a different room */}
        {!local && !jEnd && client.room && !client.room.private && !client.room.cup && !client.room.scrim && !client.room.sandbox && (findEnd ? (
          <EndNextChoose client={client} />
        ) : (() => {
          /* public room names carry their Quick Play line (pub-<region>-<mode>-...) */
          const id = client.room.id, mode = id.startsWith('pub-') ? id.split('-')[2] : undefined;
          return <button className="btn" data-testid="end-new-players" title="Play in a different game" onClick={() => location.assign(`/play?new=${encodeURIComponent(id)}${mode && mode !== 'any' ? `&mode=${mode}` : ''}`)}>New players</button>;
        })())}
        {/* friends into the next game here (ui/social.tsx InviteFriends) */}
        {!local && !jEnd && client.room && <InviteFriends />}
        {!local && !jEnd && !client.room?.scrim && !client.room?.cup && (
          <button type="button" className="btn ghost end-sitout" aria-pressed={client.sitOut} title="Spectate the next game instead of playing" onClick={() => client.setSitOut(!client.sitOut)}>
            {client.sitOut ? 'Sitting out' : 'Sit out next game'}
          </button>
        )}
        {grp.code && <button className="btn" onClick={() => backToGroup(true)}>Back to group</button>}
        {client.room?.private && collabBack() && <button className="btn" onClick={() => navigate(`/editor?collab=${collabBack()}`)}>Back to editor</button>}
      </div>
      </div>
    </div>
  );
}

/* two game addresses the app shows as the same game page (App.tsx gameRoute's key): the path, and for /play the room,
   the game asked for and the mini-game */
function sameGamePage(a: string, b: string) {
  const key = (href: string) => {
    const [p, qs] = href.split('?');
    if (p !== '/play') return p;
    const q = new URLSearchParams(qs ?? '');
    return `${p}|${q.get('room') ?? ''}|${lineOf(q.get('mode') ?? '') ?? ''}|${q.get('mode') === 'mini' ? q.get('map') ?? '' : ''}`;
  };
  return key(a) === key(b);
}

const isFlagKind = (mode: string | undefined): mode is 'ctf' | 'nf' => mode === 'ctf' || mode === 'nf';
function FlagKindTag({ kind }: { kind: 'ctf' | 'nf' }) {
  return (
    <span className={`map-vote-kind k-${kind}`} data-testid="vote-kind" data-kind={kind} title={FLAG_KIND_NAME[kind]}>
      {kind === 'ctf' ? (
        <svg width="15" height="12" viewBox="0 0 15 12" aria-hidden>
          <path d="M1.5 11.4V.8M8.5 11.4V.8" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
          <path className="fk-r" d="M2.1 1h4.6L5.5 3l1.2 2H2.1Z" />
          <path className="fk-b" d="M9.1 1h4.6L12.5 3l1.2 2H9.1Z" />
        </svg>
      ) : (
        <svg width="9" height="12" viewBox="0 0 9 12" aria-hidden>
          <path d="M1.5 11.4V.8" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
          <path className="fk-y" d="M2.1 1h5.6L6.3 3.3l1.4 2.3H2.1Z" />
        </svg>
      )}
      {FLAG_KIND_SHORT[kind]}
    </span>
  );
}
/* a vote card's mode (the choice's mode, as the room sends it: server/room.ts voteView, server-rs statemsg.rs
   choice_json): a flag map's kind as its tag; a mini-game (or the For fun pick) by its own name when its map is
   loaded; else the mode's name */
function voteMode(mode: string, def?: MapDef, fun?: boolean) {
  if (isFlagKind(mode)) return <FlagKindTag kind={mode} />;
  if (def && (fun || mode === 'mini')) return fun ? modeNameOf(def) : miniOf(def)?.name ?? modeNameOf(def);
  return QUEUE_LABEL[mode as Queue] ?? lineLabel('ctf');
}
