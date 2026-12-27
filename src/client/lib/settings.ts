import { useSyncExternalStore } from 'react';
import { lineOf } from '../../shared/maps/queues';
import { ARROWS_TILT_LIVE } from '../../shared/arrowsTiltLive';
import { api } from './api';
import { CHOICE_STORED_KEYS } from '../../shared/privacyKeys';
import { STATUS_REGION_LABEL } from '../../shared/status';
import type { Setup, SetupPreset } from './setup';

import type { Lang } from '../../i18n/langs';

export type Action = 'places' | 'up' | 'down' | 'left' | 'right' | 'action' | 'horn' | 'jump' | 'boost' | 'item' | 'ability1' | 'ability2' | 'ability3' | 'chat' | 'teamChat' | 'groupChat' | 'scoreboard' | 'map' | 'mute' | 'switchTeam' | 'keysHud' | 'funWheel' | 'funThrow' | 'tauntNext' | 'emoteWheel' | 'quickChat' | 'tether' | 'sling' | 'spare' | 'selfPop' | 'spray' | 'voice' | 'voiceChannel' | 'micMute' | 'throw' | 'callPass' | 'clip' | 'camLeft' | 'camRight' | 'camTilt' | 'pause' | 'feedback' | 'emotePage' | 'emoteHold' | 'emoteKeys' | EmoteAction;
/* the emote on each of your 9 emote keys (Profile picks which emote) */
type EmoteAction = 'emote1' | 'emote2' | 'emote3' | 'emote4' | 'emote5' | 'emote6' | 'emote7' | 'emote8' | 'emote9';
export const EMOTE_ACTIONS: EmoteAction[] = ['emote1', 'emote2', 'emote3', 'emote4', 'emote5', 'emote6', 'emote7', 'emote8', 'emote9'];

/* a key that sends a line to chat at once (team chat or everyone) */
export interface Macro {
  key: string;
  text: string;
  team: boolean;
}
export const MACRO_MAX = 12;
export const MACRO_TEXT_MAX = 80;

export type Netcode = 'auto' | 'classicgame' | 'classic' | 'off';
export type NameSize = 'normal' | 'large' | 'huge';
export const NAME_SIZES: { key: NameSize; label: string; scale: number }[] = [
  { key: 'normal', label: 'Normal', scale: 1.35 },
  { key: 'large', label: 'Large', scale: 1.75 },
  { key: 'huge', label: 'Huge', scale: 2.5 },
];
export const labelScaleOf = (s: Pick<Settings, 'nameSize'>) => (NAME_SIZES.find((n) => n.key === s.nameSize) ?? NAME_SIZES[1]).scale;

export interface Settings {
  /* No longer used: guests can't pick a name (the server names them "Some Ball N"). Always ''; kept in the type
     only so older code that reads it still compiles. */
  name: string;
  keys: Record<Action, string[]>;
  /* the game's sounds, 0 to 1 (the game's corner speaker, Settings > Sound > Game volume) */
  volume: number;
  siteVolume: number;
  musicOn: boolean;
  menuMusicOn?: boolean;
  /* 1 once menu music went off by default (migrateMenuMusicOff) */
  menuMusicOff?: number;
  /* 1 once site music stopped needing game music on (migrateSiteSound) */
  musicSplit?: number;
  /* 1 once swearing went uncensored by default (migrateSwearShown) */
  swearShown?: number;
  /* 1 once links went shown by default (migrateLinksShown) */
  linksShown?: number;
  /* 1 once the announcer went off by default (migrateScoreVoiceOff) */
  scoreVoiceOff?: number;
  /* the games' music, 0 to 1 (the game's music button's panel, Settings > Sound > Game music volume, the game's quick
     settings) */
  musicVolume: number;
  siteMusicVolume: number;
  /* the music's genres (shared/musicTracks.ts MUSIC_GENRES; unset: DEFAULT_GENRES) and streamer safe tracks only
     (streamSafe 'yes'), for both musics (game/music.ts, ui/musicPicks.tsx) */
  musicGenres?: string[];
  musicStreamSafe?: boolean;
  /* where each genre's music stopped, and the last track (lib/musicMemory.ts); this browser's only, never saved to the account */
  musicMem?: { last?: { g: string; t: string; s: number }; by?: Record<string, { t: string; s: number }> };
  /* horns, 0 to 1, on top of the main volume */
  hornVolume?: number;
  /* the announcer reading the score (game/announcer.ts), 0 to 1, on top of the main volume */
  scoreVoiceVolume?: number;
  /* map sounds (pieces and the environment: rails, fans, conveyors, contraptions; game/sfxMore.ts), 0 to 1, on top of
     the main volume */
  mapSoundVolume?: number;
  zoom: number;
  /* side-view maps (shared/boxy.ts sideZoom): how many times as far each way you see, 1 up to the map's own zoom, in
     custom, solo and course games; 0 or missing: the map's own */
  sideZoom?: number;
  showNames: boolean;
  showFlairs: boolean;
  showLevels: boolean;
  /* (old: replaced by labelTitles) */
  showTitles?: boolean;
  labelDegrees?: boolean;
  labelTitles?: boolean;
  labelPlus?: boolean;
  /* names start at the ball's upper right instead of centered over it (render.ts labelSide); missing = on */
  nameSide?: boolean;
  /* other people in a game show as Player 1..N, in names over balls, chat and the end screen (lib/genericNames.ts); missing = off */
  genericNames?: boolean;
  /* how big names and flairs over balls are (labelScaleOf); missing = large */
  nameSize?: NameSize;
  /* 1 once degrees by names became the default (migrateDegrees) */
  labelDeg?: number;
  /* a powerup's name floats over whoever takes it (render.ts puWord); missing = on */
  puWords?: boolean;
  /* how see-through names over balls are, 0 to 1: other players' names, and your own (missing = 1) */
  nameOpacity?: number;
  myNameOpacity?: number;
  /* in-game chat you see: everyone's lines, only your team's (plus whispers), or none (system lines always show) */
  chatShow?: 'all' | 'team' | 'off';
  /* weak computers: Low quality and no splats, particles, trails, wall styles, borders, sand grains, shadows or
     celebrations, whatever the switches say (visualToggles.ts viewSettings) */
  fastMode?: boolean;
  /* what Fast mode's switches were before it was turned on, put back when it's turned off (FAST_VALUES) */
  fastPrev?: Partial<Settings>;
  /* the "Running slow?" offer in games: false once you closed it, so it never shows again */
  fastOffer?: boolean;
  /* No longer the switch: netcode is. Kept in step with it (off only for 'off') for older copies of the game that
     read the account's settings. */
  prediction: boolean;
  netcode: Netcode;
  /* 1 once the move to Instant as the default ran (migrateNetcode) */
  netInstant?: number;
  /* 1 once the move back to Classic as the default ran (migrateNetcode) */
  netClassic?: number;
  /* 1 once the talk key moved from V to K and Show keys from K to V (migrateVoiceKey) */
  keysVoiceK?: number;
  /* 1 once a saved Tab for the scoreboard was let go (migrateScoreKey) */
  keysTabFree?: number;
  /* 1 once the horn got its own key apart from the powerup key (migrateHornKey) */
  keysHornOwn?: number;
  keysThrowKey?: number;
  interpMs: number;
  showFps: boolean;
  /* voice chat (lib/voiceSettings.ts): the accounts whose voice you muted, lower case (with the account, so it follows
     you to every device) */
  voiceMuted?: string[];
  /* the line at the top saying what a powerup does when you pick it up (Notifications: Powerup pickups) */
  puTips?: boolean;
  /* Notifications (visualToggles.ts noteOn): flag events, pops and tags, joins and team changes; missing = on */
  noteFlags?: boolean;
  /* Game event messages (visualToggles.ts eventMsgsOn): true On, false Off (even where a custom game's host shows
     them), missing the default: off, unless the host shows them */
  eventMsgs?: boolean;
  /* live banners at the top left when something arrives (ui/liveBanner.tsx), and each kind of them */
  liveBanners?: boolean;
  /* the HUD's controls fade when you're not using them (game/hudQuiet.ts) */
  fadeHud?: boolean;
  liveMsg?: boolean;
  liveFriends?: boolean;
  liveInvites?: boolean;
  liveGifts?: boolean;
  liveGroup?: boolean;
  notePops?: boolean;
  noteJoins?: boolean;
  noteFun?: boolean;
  /* in games that show the next powerup on an empty orb (custom rule), show it to me */
  puPreview?: boolean;
  respawnTimers?: boolean;
  petNames?: boolean;
  /* gravity games: the jump marker, pips under your ball for the jumps you have left (game/powerArt.ts JumpMark);
     missing = on */
  jumpMark?: boolean;
  /* where Dash is held: a short wedge on your ball the way a dash pressed now goes (game/powerArt.ts drawDashHint);
     missing = on */
  dashHint?: boolean;
  /* Eggball: while you hold the egg, a line from your ball where a throw goes, with its first bounce (game/eggUiArt.ts) */
  aimLine?: boolean;
  /* Eggball: a short line from each teammate the way they point (game/eggUiArt.ts drawMateAim, shared/teamAim.ts) */
  mateAim?: boolean;
  /* the 2D minimap (game/minimap2d.ts, shared/minimap.ts): Auto follows the mode, the map and the game's host; Always
     and Never are yours (a host can still force it off). Missing = auto, small */
  minimap?: 'auto' | 'always' | 'never';
  minimapSize?: 'small' | 'medium';
  /* Powerup range rings (game/rangeRings.ts): a ring at an area powerup's reach round the balls holding one, and where
     one goes off. Mine only, Everyone (enemies only when you can see them) or Off. Missing = mine */
  puRings?: 'mine' | 'all' | 'off';
  /* What's this on hover (game/whatsThis.ts): a card naming the map piece under the mouse, in games and replays, and
     in a Sandbox (its own choice, on at first) */
  hoverInfo?: boolean;
  hoverInfoSandbox?: boolean;
  /* score and clock at the top or bottom of the screen */
  scoreAtTop: boolean;
  reduceEffects: boolean;
  /* the slow-motion finish and replay of the winning cap at the end of a game (Play.tsx finale); off: straight to the results */
  showReplays: boolean;
  /* the top-right controls in a game (mute, music, scoreboard, menu, leave, ping); off hides them, Esc still works */
  showHud: boolean;
  /* game pages: the chat bubbles stay beside the chat button while a game is played, your kept chats and any with
     new messages (ui/chatDock.tsx); off, they fold away in a game as before */
  gameBubbles?: boolean;
  keptChats?: { owner: string; keys: string[] };
  /* accounts: your milestones (levels, flairs, streaks) can show in the home page feed */
  showActivity: boolean;
  /* accounts: others see your stats by day on your profile (today, week, month, the 30-day bars: server/profileDays.ts) */
  showDays: boolean;
  /* camera: always exactly on your ball (no catch-up glide after a fast jump or a correction) */
  cameraLock: boolean;
  /* Settings > Display > View (game/view3d): the flat 2D view (default), Tilted 3D (a fixed camera angled over the
     field) or Third person ('chase', behind your ball), First person, Free camera ('manual', an orbit you turn);
     side-view maps always draw in 2D. Missing = '2d' */
  view3d?: '2d' | 'top' | 'tilted' | 'chase' | 'first' | 'manual';
  /* Boostball's own view (game/view3d/modeView.ts): picked in a Boostball game, kept for it only. Missing = Third person */
  viewBoost?: '2d' | 'top' | 'tilted' | 'chase' | 'first' | 'manual';
  /* each mode's own view, picked in a game of it (game/view3d/modeView.ts; by MapDef.mode). Missing = view3d */
  viewByMode?: Partial<Record<string, '2d' | 'top' | 'tilted' | 'chase' | 'first' | 'manual'>>;
  /* Settings > Display's View set by you (game/view3d/modeView.ts: then a map's best view doesn't replace it). Missing = never */
  viewSet?: boolean;
  /* the view switch's one-time hint seen (ui/viewSwitch.tsx ViewHint): gone for good on a click or a use of the switch */
  viewHintSeen?: boolean;
  /* the grab shield's bubble flashed over a protected ball (game/render.ts, view3d.ts); off unless turned on */
  shieldFlash?: boolean;
  /* Tilted 3D's fixed angle (game/view3d/orbit.ts): Overhead, Tilted, Low, or Tilted turned so your flag is at the bottom */
  camAngle?: 'overhead' | 'tilted' | 'low' | 'goal';
  /* Third person ('chase') distance and height: 0 Near/Low, 1 Mid, 2 Far/High */
  chaseDist?: number;
  chaseHeight?: number;
  /* Chase cam only: up means forward, the keys turned to the camera before they're sent (game/view3d/heading.ts).
     Missing = on */
  camRelative?: boolean;
  /* Arrows (shared/arrowAim.ts): 'keys' holds the Arrows key and the move keys turn the aim, 'mouse' aims at the pointer.
     Missing: keys while ARROWS_TILT_LIVE, else mouse (arrowKeyAim) */
  arrowAim?: 'keys' | 'mouse';
  /* Grapple (shared/abilities.ts): 'near', the default, ropes the nearest wall; 'pointer' fires at the pointer. Missing
     = near */
  grappleAim?: 'near' | 'pointer';
  /* 3D camera widget and hints (game/view3d/CamWidget.tsx): show, hint only, hide. Missing = show */
  camControls?: 'show' | 'hint' | 'hide';
  /* Mouse look (game/view3d/cam3dMore.ts): click the game to lock the mouse, then it turns and tilts the view; in
     First person, or First person and Chase. Missing = off */
  mouseLook?: 'off' | 'first' | 'both';
  /* mouse look sensitivity (0.25 to 3, missing = 1) and inverted tilt */
  lookSens?: number;
  lookInvert?: boolean;
  /* mouse look's tilt in Third person and Free camera: free, or held at a preset while the mouse only turns
     (game/view3d/cam3dMore.ts LOOK_TILT_ANGLE). Missing = free */
  lookTilt?: 'free' | 'low' | 'mid' | 'high' | 'overhead';
  /* competitive: other players' looks go plain (classic ball, no trail, pop, splat, spawn or celebration) and their
     emotes and horns are hidden; yours stay */
  competitive: boolean;
  /* after you pop, the camera glides to where you'll come back (off: it goes straight there) */
  panToSpawn: boolean;
  /* a plain dark background behind the arena: no stars or motion (the Classic preset turns it on too) */
  plainBackground: boolean;
  /* balls tumble in 3D as they roll (off: they turn flat on the screen; the Classic preset turns it off too) */
  ballSpin3d: boolean;
  /* others' looks one by one (Plain other players turns them all off at once): skins, trails, store name colors */
  othersSkins: boolean;
  othersTrails: boolean;
  nameColors: boolean;
  /* my look: my own trail, and my pop, splat, spawn and celebration styles (off: classic) */
  myTrail: boolean;
  myEffects: boolean;
  othersPets?: 'start' | 'always' | 'off';
  myPet?: boolean;
  myPetShow?: 'start' | 'always' | 'dim';
  myPetPlay?: number;
  /* (migrateMyPetFaint ran) */
  myPetV?: number;
  /* the Maps page's tab used last (pages/Maps.tsx), with the account */
  mapsTab?: string;
  ffaColors?: 'own' | 'same';
  skinLook?: 'team' | 'designed';
  /* your profile picture (shared/avatars.ts preset id; missing: your ball), shown small by your name everywhere */
  avatar?: string;
  /* your own ball's color in games without teams (shared/ffaColors.ts FFA_PALETTE key; missing: the room picks one) */
  ffaColor?: string;
  /* your profile's wishlist hidden from others (server/wishes.ts reads it from the account's settings) */
  wishHidden?: boolean;
  petPanelSeen?: boolean;
  /* effects for everyone (Fewer effects turns most of them off at once): cap celebrations, pop bursts, spawn effects,
     floor splats */
  celebrations: boolean;
  popFx: boolean;
  spawnFx: boolean;
  splats: boolean;
  groundTags: boolean;
  floorGlow: boolean;
  floorGlowOff?: number;
  floorGlowGravity: boolean;
  /* the wall textures and trims a map's maker picked, over the pack's walls */
  mapWallStyles: boolean;
  mapBorders: boolean;
  /* map art a maker drew (shared/mapArt.ts); Fewer effects and Fast mode keep it but still it and drop its glows */
  showMapArt: boolean;
  showDecor: boolean;
  /* a course maker's hint arrows, marks and guide lines (shared/mapHints.ts); a look only, never needed to finish */
  showMapHints: boolean;
  /* sounds turned off by kind */
  hornsOn: boolean;
  announcerOn: boolean;
  scoreVoiceOn: boolean;
  rollingOn: boolean;
  hitsOn: boolean;
  ticksOn: boolean;
  buttonsOn: boolean;
  crowdOn: boolean;
  portalsOn: boolean;
  /* a soft pop when someone near you emotes */
  emoteSoundOn?: boolean;
  funSoundOn?: boolean;
  /* splashes and sloshing in water (game/sound.ts waterSfx) */
  waterSoundOn?: boolean;
  /* the hazards pack's sounds: laser hum and zaps, spike traps, saws, crushers, crumbling floors (game/sound.ts hazardSfx) */
  hazardSoundOn?: boolean;
  receiveGifts?: boolean | 'friends';
  wallPosts?: 'everyone' | 'friends' | 'nobody';
  wallSee?: 'everyone' | 'friends' | 'nobody';
  giftsSee?: 'everyone' | 'friends' | 'nobody';
  messagesFrom?: 'everyone' | 'friends';
  invitesFrom?: 'everyone' | 'friends' | 'nobody';
  onlineWho?: 'everyone' | 'friends';
  /* accounts, Settings > Privacy: my clan, communities and teams on my profile for others (shared/profileGroups.ts; on
     unless false) */
  groupsOnProfile?: boolean;
  forumOnProfile?: boolean;
  /* accounts: bell notices for forum replies and mentions (server/forumHome.ts reads it; on unless false) */
  forumNotes?: boolean;
  /* little sounds in the map editor when you place, erase, fill, undo and save (editor/editorSfx.ts) */
  editorSounds?: boolean;
  boostsOn: boolean;
  bombsOn: boolean;
  popsOn: boolean;
  /* ramp take-offs and landings */
  jumpsOn: boolean;
  powerupsOn: boolean;
  /* the blip for a new chat line */
  chatSoundOn: boolean;
  /* flag taken, scored and returned */
  flagsOn: boolean;
  /* graphics: 'auto' steps down (high, medium, low) when frames run slow */
  quality: 'auto' | 'high' | 'medium' | 'low';
  /* frames drawn (game/frameRate.ts): 'auto' every refresh while that holds, else every Nth (game/frameLock.ts), 'screen'
     every refresh, '30' every second frame, another number a cap held on whole refreshes ('120' on 240 Hz: every 2nd) */
  frameRate?: 'auto' | 'screen' | `${number}`;
  pack: string;
  seasonalLook?: boolean;
  /* the feature spotlights in waits, the end screen and empty pages (ui/spotSlot.tsx; Settings, Display): on unless false */
  featureTips?: boolean;
  backdrop?: string;
  firstSeen?: string;
  /* game server region: 'auto' or one of REGION_LABEL's keys */
  region: string;
  /* Joiner settings (ui/joinerSheet.tsx): the regions ticked for Find a game ([]: Automatic; one: as region), and what to
     do while your pick has nobody: a mini-game, or watch a game (both off by default) */
  regions?: string[];
  /* My region only: your own region's rooms, never another's or a box's far away (Automatic otherwise) */
  regionHome?: boolean;
  /* (an old single While you wait pick: read once into waitOrder, lib/waitPlan.ts waitOrderOf) */
  waitMini?: boolean;
  waitWatch?: boolean;
  /* While you wait: the order tried top to bottom, and the items switched off (lib/waitPlan.ts) */
  waitOrder?: ('watch' | 'mini' | 'bots')[];
  waitOff?: ('watch' | 'mini' | 'bots')[];
  /* the game the joiner's circle looks for, the last one picked (lib/joiner.ts lookGameOf: Capture the flag at first) */
  lookGame?: 'ctf' | 'egg' | 'duel';
  /* the idle circle's click starts looking at once ("Start right away next time"); unset: it opens the panel first */
  lookOneClick?: boolean;
  /* Quick Play mode: any, ctf, nf, rally or gravity */
  playMode: string;
  /* Quick Play: a map you want ('' = any) */
  playMap: string;
  /* friends see you online and in games (the server reads it from the account's settings) */
  showOnline: boolean;
  /* Unavailable, from the chat's status (server/social.ts isBusy): friends see you Unavailable, can't join or watch you
     from chat and can't send you invites; messages still come, without a banner */
  chatBusy?: boolean;
  /* system notifications for messages, requests and invites while the tab is in the background (asks the browser first) */
  desktopNotes: boolean;
  /* Notify me: a browser notification when the joiner finds a game while the tab is away (lib/gameRemind.ts) */
  gameNotes?: boolean;
  /* your kept game's next game starting while another page shows (lib/gameReturn.ts, gameReturnRule.ts returnChoice):
     'go' Take me to my game (a warning bar, then the game; missing = this), 'ask' (the bar only), 'never'. 'always' is
     an older choice, read as 'go'. */
  gameReturn?: 'go' | 'ask' | 'never' | 'always';
  wishNotes?: boolean;
  /* reminders (server/reminders.ts, shared/reminders.ts REMIND_SETTING): Settings > Notifications; missing = on,
     except rotation (off) */
  remindLeague?: boolean;
  remindCups?: boolean;
  remindSeason?: boolean;
  remindRotation?: boolean;
  /* this browser's time zone and 24-hour clock, saved to the account so reminders say your time and keep quiet at
     night (set by adoptAccountSettings, never by hand) */
  tz?: string;
  clock24?: boolean;
  /* the language picked in Settings or the footer (client/lib/i18n.ts; missing: the browser's, when it's on offer) */
  lang?: Lang;
  /* accounts: others see your degree in games */
  showDegree: boolean;
  /* accounts: your Leaders board title by your name (shared/boardTitles.ts; missing = shown), the switch on your profile */
  showTitle?: boolean;
  /* staff: players see "Moderator watching" while you spectate */
  showWatching?: boolean;
  showStaffTools?: boolean;
  /* accounts: games count toward your stats, rating and win rate */
  saveStats: boolean;
  /* the win rate you aim for (shared/winTarget.ts WIN_TARGETS); 0: not picked (the profile shows DEFAULT_TARGET, the
     end screen nothing) */
  winTarget: number;
  /* emotes over other balls; off hides them for you only */
  showEmotes: boolean;
  showTaunts: boolean;
  /* spectators' chat lines in games (off: hidden, for everyone you watch with) */
  showSpecChat?: boolean;
  botChat?: boolean;
  /* 1 once bot chat went off by default (migrateBotChatOff) */
  botChatOff?: number;
  /* a gentle nudge on the end screen after a long day or many games in a row (lib/breaks.ts) */
  breakReminders?: boolean;
  /* after a public game ends, join the next one on your own (off: you watch it until you press Join) */
  autoJoinNext?: boolean;
  /* a clock over a flag carrier parked by their cap spot with nobody near (showboat.ts) */
  showShowboat: boolean;
  /* center-screen callouts: TRIPLE POP and up, HATTY, SPLIT, BANK SHOT (callouts.ts); Plain other players turns the streaks off */
  showCallouts: boolean;
  /* chat macros; none to start */
  macros: Macro[];
  /* your saved setting presets (look and sound only), newest last */
  presets: Preset[];
  /* the preset in use ('b:Classic' built in, 'u:<name>' yours, null = none), and your changes to each built-in one:
     a change made while a preset is on is kept in that preset */
  activePreset: string | null;
  presetEdits: Record<string, Partial<Settings>>;
  /* the global chat panel on the Home and Games pages */
  globalChat: boolean;
  hideSlurs: boolean;
  hideSwearing: boolean;
  hideLinks: boolean;
  /* replays: record each match in this browser, how many to keep (starred ones stay) */
  recordMatches: boolean;
  /* how many replays to keep (0 = all; starred ones always stay) */
  keepReplays: number;
  /* save only games you stay in until the end */
  recordFinishedOnly: boolean;
  /* online private games (custom games, groups): recorded too unless this is off (game/recorder.ts recordsRoom) */
  recordPrivate?: boolean;
  /* replay playback: each ball's pressed arrows drawn by it (ReplayView) */
  replayKeys?: boolean;
  autoClips?: boolean;
  clipSecs?: number;
  /* the replay viewer's own looks switches (REPLAY_PLUS_LIVE; missing: on): players' skins, trails, celebrations, pops */
  replaySkins?: boolean;
  replayTrails?: boolean;
  replayCelebs?: boolean;
  replayPops?: boolean;
  /* the replay viewer's Highlights list open (missing: open) */
  replayPlays?: boolean;
  /* private games you host: the last setup, and named ones (lib/setup.ts) */
  privateSetup?: Setup | null;
  setupPresets?: SetupPreset[];
  /* the keys card in games is up (ui/keysIntro.tsx: the keysHud key, V, and the corner's button turn it on and off; it
     was the small Keys overlay's setting, so the overlay's on carries over) */
  showKeys?: boolean;
  /* the ping meter (graph and ms) in the top right; lag warnings show either way. Missing = on */
  showNet?: boolean;
  adminUnlockAll?: boolean;
  keyLoadouts?: any[];
  activeKeyLoadout?: string | null;
  activeLook?: string | null;
  funFavs?: string[];
  throwTaunt?: string | null;
  funRecent?: string[];
  /* quick chat's first layer (shared/quickChat.ts quickSlots): phrase ids on 1 to 9, 0, - and =; missing = the defaults */
  quickSlots?: string[];
  /* quick chat's view last picked with Tab (1 your first layer, 2 and on the rest): it opens there next time */
  quickView?: number;
  lockerSort?: Partial<Record<string, 'default' | 'rarity' | 'new' | 'name'>>;
  lockerFavs?: Partial<Record<string, string[]>>;
  /* Settings, Network: Host games on this computer (lib/hostScore.ts, shared/autoHostLive.ts): Auto hosts a group's
     game with bots on a good computer, Always and Never are yours. This computer only, never saved to the account.
     Missing = auto */
  hostHere?: 'auto' | 'always' | 'never';
  transport?: 'auto' | 'ws' | 'wt';
  /* Settings > Accessibility (lib/colorVision.ts): the team colors for your color vision (missing = Default, the pack's
     own), and team marks, a ring on your teammates that never rests on color (missing: off on Default, on with any
     other preset or a device asking for more contrast; lib/colorVision.ts teamMarksOn) */
  colorVision?: import('./colorVision').ColorVision;
  teamMarks?: boolean;
  /* Reduce motion (lib/motion.ts): missing follows the device's setting (prefers-reduced-motion); true or false is yours */
  reduceMotion?: boolean;
  /* Text size (lib/textSize.ts): every page's text, the HUD, chat and names over balls; missing = Normal (the browser's
     own font size still counts) */
  textSize?: import('./textSize').TextSize;
  /* the first game's keys card was seen (ui/keysIntro.tsx) */
  keysIntro?: boolean;
  /* the personal Home (ui/pinnedHome.tsx): the places pinned at its top, in order (ids from pinnedHome.tsx PINS; unset: picked
     from what you use), and Simple home, today's Home instead */
  homePins?: string[];
  homeSimple?: boolean;
  v?: number;
}

/* region names in the order every list shows them: one source, shared/status.ts */
export const REGION_LABEL: Record<string, string> = STATUS_REGION_LABEL;

export const ACTION_LABEL: Record<Action, string> = {
  places: 'Hangout places (go to another place)', up: 'Up', down: 'Down', left: 'Left', right: 'Right', action: 'Powerup (bombs, Dash, Brakes, Mine, Blink)', horn: 'Horn', jump: 'Jump (games with Jump on)', boost: 'Boost (games with Boost on)', item: 'Use item (maps with item pads)', ability1: 'Ability 1 (games with abilities: Grapple, Arrows, Heavy)', ability2: 'Ability 2 (the second ability: Heavy)', ability3: 'Ability 3 (Knockout: Arrows)', chat: 'Chat', teamChat: 'Team chat', groupChat: 'Group chat', scoreboard: 'Scoreboard', map: 'Whole map', mute: 'Mute sound', switchTeam: 'Switch team', keysHud: 'Show keys', funWheel: 'Taunts', funThrow: 'Throw egg or taunt', tauntNext: 'Next taunt (Shift goes back)', emoteWheel: 'Emote wheel', quickChat: 'Quick chat', tether: 'Tether (rope to a teammate, or let go)', sling: 'Sling (launch the teammate you touch)', spare: 'Switch ball (take over a spare)', selfPop: 'Pop yourself (custom games and maps that allow it)', spray: 'Spray your ground tag', voice: 'Talk (hold, or tap to keep the mic on)', voiceChannel: 'Voice channel (Team or All in games)', micMute: 'Mute my mic', throw: 'Throw (Eggball, Frisbee, Basketball, Dodgeball)', callPass: 'Call for a pass (Eggball)', clip: 'Clip the last 15 seconds', camLeft: 'Turn the 3D free camera left', camRight: 'Turn the 3D free camera right', camTilt: 'Mouse look tilt in 3D (free, low, mid, high, overhead)', pause: 'Pause or resume (custom games, the host)', feedback: 'Feedback (report a bug or send an idea)', emotePage: 'Emotes, outer ring: tap first', emoteHold: 'Emotes, outer ring: hold', emoteKeys: 'Emotes and their keys: tap or hold',
  ...(Object.fromEntries(EMOTE_ACTIONS.map((a, i) => [a, `Emotes, key ${i + 1}`])) as Record<EmoteAction, string>),
};

export const DEFAULTS: Settings = {
  name: '',
  keys: {
    up: ['ArrowUp', 'KeyW'],
    down: ['ArrowDown', 'KeyS'],
    left: ['ArrowLeft', 'KeyA'],
    right: ['ArrowRight', 'KeyD'],
    action: ['Space'],
    horn: ['KeyU'],
    /* Jump (protocol 19, shared/air.ts HOP): Space, shared with the action key, so Space hops when you hold no action
       powerup, as before. Bound to another key, that key hops (even holding a powerup) and Space never does. */
    jump: ['Space'],
    /* Boost (shared/boost.ts): hold to spend the boost meter. Shift, shared with Ability 2 on purpose (a game rarely has
       both) */
    boost: ['ShiftLeft', 'ShiftRight'],
    /* items (shared/items.ts, maps with item pads): each press spends one use. H is free in every default (E and R are
       the editor's play and restart keys, which a game binding would take over) */
    item: ['KeyH'],
    /* abilities (shared/abilities.ts), only in games that have them: hold to grapple, draw an arrow or go heavy */
    ability1: ['Space'],
    ability2: ['ShiftLeft', 'ShiftRight'],
    /* the third (Knockout's Arrows): F, shared with Throw on purpose (a game with a throw never has three abilities) */
    ability3: ['KeyF'],
    chat: ['Enter'],
    teamChat: ['KeyT'],
    groupChat: ['KeyG'],
    scoreboard: [],
    map: ['KeyM'],
    mute: ['KeyN'],
    /* none by default: a stray press would pull you off your team mid-play */
    switchTeam: [],
    keysHud: ['KeyV'],
    funWheel: ['Digit0', 'Numpad0'],
    funThrow: ['Mouse2', 'Semicolon'],
    tauntNext: ['Quote'],
    emoteWheel: ['Mouse1'],
    /* opens the quick chat menu (ui/quickChat.tsx); Q is free in every default and macro */
    quickChat: ['KeyQ'],
    /* ropes you to the nearest teammate and lets go (games with Optional tethers, shared/tether.ts); X is free in every
       default (the editor's test play uses E and R) */
    tether: ['KeyX'],
    /* team sling (shared/teamMech.ts, games with Team sling): launches the teammate you're touching; C sits by the Tether
       key and is free in every default */
    sling: ['KeyC'],
    /* spare balls (shared/spares.ts, custom games): take over the next spare on your team; Z sits by X and C and is
       free in every default */
    spare: ['KeyZ'],
    /* pops your own ball (custom rule selfPop: custom games and maps that turn it on, never public games); O is free in
       every default */
    selfPop: ['KeyO'],
    spray: ['KeyB'],
    voice: ['KeyK'],
    /* cycles who hears you (team, group, all; game/voiceTalk.ts): Y sits by T and G, the chat keys, and is free in
       every default */
    voiceChannel: ['KeyY'],
    /* mutes your own microphone (and lets it go, so a Bluetooth headset gets its sound quality back at once;
       game/voiceTalk.ts). J is free in every default; M, the natural one, is the Whole map key */
    micMute: ['KeyJ'],
    throw: ['KeyF'],
    /* Eggball: tells your team to pass you the egg (game/eggUiPage.ts; a click does it too). I is free in every default */
    callPass: ['KeyI'],
    clip: [],
    /* turn the 3D free camera (Q and E were asked for, but Q is Quick chat); , and . are free in every default */
    camLeft: ['Comma'],
    camRight: ['Period'],
    /* cycles mouse look's tilt (free, then the presets); / sits by , and . and is free in every default */
    camTilt: ['Slash'],
    /* the host pauses and resumes a custom game (shared/pause.ts); P is free in every default */
    pause: ['KeyP'],
    /* opens the Feedback form anywhere (ui/feedback.tsx, FEEDBACK_LIVE); F8 is free in every default and browser */
    feedback: ['F8'],
    places: ['KeyL'],
    /* the emote wave's second page (shared/emotesWave.ts): held or tapped, the next emote key sends page 2; ` sits by 1 */
    emotePage: [],
    /* held with an emote key, the wheel's outer ring (lib/emotePage.ts): Alt, since Shift is Boost and Ability 2; free
       in every default and mode */
    emoteHold: [],
    emoteKeys: ['Tab'],
    ...(Object.fromEntries(EMOTE_ACTIONS.map((a, i) => [a, [`Digit${i + 1}`, `Numpad${i + 1}`]])) as Record<EmoteAction, string[]>),
  },
  volume: 0.6,
  siteVolume: 0.6,
  musicOn: true,
  menuMusicOn: false,
  musicVolume: 0.35,
  siteMusicVolume: 0.35,
  hornVolume: 1,
  scoreVoiceVolume: 0.6,
  mapSoundVolume: 1,
  zoom: 1,
  showNames: true,
  showFlairs: true,
  showLevels: true,
  showTitles: true,
  labelDegrees: true,
  labelTitles: false,
  labelPlus: false,
  nameSize: 'large',
  puWords: true,
  nameSide: true,
  genericNames: false,
  prediction: true,
  netcode: 'auto',
  interpMs: 50,
  showFps: true,
  puTips: true,
  noteFlags: true,
  liveBanners: true,
  fadeHud: true,
  liveMsg: true,
  liveFriends: true,
  liveInvites: true,
  liveGifts: true,
  liveGroup: true,
  notePops: true,
  noteJoins: true,
  noteFun: true,
  puPreview: true,
  respawnTimers: false,
  petNames: true,
  jumpMark: true,
  dashHint: true,
  aimLine: true,
  mateAim: true,
  minimap: 'auto',
  minimapSize: 'small',
  puRings: 'mine',
  hoverInfo: false,
  hoverInfoSandbox: true,
  scoreAtTop: false,
  reduceEffects: false,
  showReplays: true,
  quality: 'auto',
  showHud: true,
  gameBubbles: true,
  showActivity: true,
  showDays: true,
  cameraLock: true,
  view3d: '2d',
  camRelative: true,
  camAngle: 'tilted',
  chaseDist: 1,
  chaseHeight: 1,
  competitive: false,
  panToSpawn: true,
  plainBackground: false,
  ballSpin3d: true,
  othersSkins: true,
  othersTrails: true,
  nameColors: true,
  myTrail: true,
  othersPets: 'start',
  myPet: true,
  myPetShow: 'dim',
  myPetPlay: 0.36,
  ffaColors: 'own',
  myEffects: true,
  celebrations: true,
  popFx: true,
  spawnFx: true,
  splats: true,
  groundTags: true,
  floorGlow: false,
  floorGlowGravity: false,
  mapWallStyles: true,
  mapBorders: false,
  showMapArt: true,
  showDecor: true,
  showMapHints: true,
  hornsOn: true,
  announcerOn: true,
  scoreVoiceOn: false,
  rollingOn: true,
  hitsOn: true,
  ticksOn: true,
  buttonsOn: true,
  crowdOn: true,
  portalsOn: true,
  emoteSoundOn: true,
  funSoundOn: true,
  waterSoundOn: true,
  hazardSoundOn: true,
  editorSounds: true,
  boostsOn: true,
  bombsOn: true,
  popsOn: true,
  jumpsOn: true,
  powerupsOn: true,
  chatSoundOn: true,
  flagsOn: true,
  pack: 'arcade',
  region: 'auto',
  playMode: 'any',
  playMap: '',
  showOnline: true,
  receiveGifts: true,
  forumOnProfile: true,
  desktopNotes: false,
  showDegree: true,
  showWatching: true,
  showStaffTools: true,
  saveStats: true,
  winTarget: 0,
  showEmotes: true,
  showTaunts: true,
  showSpecChat: true,
  botChat: false,
  breakReminders: true,
  autoJoinNext: true,
  showShowboat: true,
  showCallouts: true,
  macros: [],
  presets: [],
  activePreset: null,
  presetEdits: {},
  globalChat: true,
  hideSlurs: true,
  hideSwearing: false,
  hideLinks: false,
  recordMatches: true,
  keepReplays: 25,
  recordFinishedOnly: false,
  recordPrivate: true,
  replayKeys: false,
  showKeys: false,
  showNet: true,
  keyLoadouts: [],
  nameOpacity: 1,
  myNameOpacity: 1,
  chatShow: 'all',
  fastMode: false,
  fastOffer: true,
};

const KEY = 'tagballs.settings';
let current: Settings = load();
const subs = new Set<() => void>();
let signedIn = false;
let saveTimer: ReturnType<typeof setTimeout> | undefined;
let savePending = false;
/* changes made before the page knows whether you're signed in (refreshMe's /api/me still on its way): kept here, and
   once the account arrives they're laid over its settings and saved, so a pick made in that first moment isn't lost
   to the account's older value (adoptAccountSettings) */
let accountKnown = false;
let early: Partial<Settings> | null = null;
/* the account's settings as last sent or loaded, so a save sends only the keys that changed (server settingsPatch.ts);
   null: unknown, the next save sends everything */
let acct: Record<string, string> | null = null;
const SAFE_KEY = /^[A-Za-z0-9_]{1,64}$/;
const snap = (o: Record<string, unknown>) => {
  const r: Record<string, string> = {};
  for (const [k, v] of Object.entries(o)) if (v !== undefined) r[k] = JSON.stringify(v);
  return r;
};
/* The privacy choices' stored keys (shared/privacyKeys.ts) change on the account only when this tab changed them:
   each key changed here keeps the value it had before (JSON, 'null' unset), sent as `expect`, and the server saves it
   only if that is still what it holds (server privacyChoices.ts privacySave). A whole save never carries one it didn't
   name, so a stale copy (after a failed save, an account remembered from the last visit, a preset's 40+ keys) can't put
   an old choice back. A refused one (409: changed elsewhere) reads the account again. */
const PRIV: ReadonlySet<string> = new Set(CHOICE_STORED_KEYS);
let privWas: Record<string, string> = {};
type SaveBody = ({ settings: Record<string, unknown> } | { settingsPatch: { set?: Record<string, unknown>; unset?: string[] } }) & { expect?: Record<string, unknown> };
/* the body that leaves the account holding `rest`, as a full { settings } save would; null when nothing changed.
   `sentWas`: the privacy keys it names, for afterSave */
let sentWas: Record<string, string> = {};
function saveBody(rest: Record<string, unknown>): SaveBody | null {
  const now = snap(rest), was = acct;
  acct = now;
  const expect: Record<string, unknown> = {}, pset: Record<string, unknown> = {}, punset: string[] = [];
  for (const [k, w] of Object.entries(privWas)) {
    if ((now[k] ?? 'null') === w) continue;
    expect[k] = JSON.parse(w);
    if (rest[k] === undefined) punset.push(k);
    else pset[k] = rest[k];
  }
  sentWas = privWas;
  privWas = {};
  const ex = Object.keys(expect).length ? { expect } : {};
  if (!was || Object.keys(now).some((k) => !SAFE_KEY.test(k))) return { settings: rest, ...ex };
  const set: Record<string, unknown> = { ...pset }, unset: string[] = [...punset];
  for (const k of Object.keys(now)) if (!PRIV.has(k) && was[k] !== now[k]) set[k] = rest[k];
  for (const k of Object.keys(was)) if (!PRIV.has(k) && !(k in now)) unset.push(k);
  if (!Object.keys(set).length && !unset.length) return null;
  /* (many keys at once, like the first save after sign-in or a preset: the whole object, one bound value on the server) */
  if (Object.keys(set).length + unset.length > 40) return { settings: rest, ...ex };
  return { settingsPatch: { ...(Object.keys(set).length ? { set } : {}), ...(unset.length ? { unset } : {}) }, ...ex };
}
/* a save came back: refused, its privacy keys are changed here still (with the value they had before), unless the
   account holds newer ones (409), when the account is read again and wins */
function afterSave(sent: number, named: Record<string, string>, status: number) {
  setSaveState(status >= 200 && status < 300 ? 'saved' : 'failed');
  if (status >= 200 && status < 300) return savedUpTo(sent);
  acct = null;
  if (status !== 409) {
    for (const [k, w] of Object.entries(named)) privWas[k] = w;
    return;
  }
  dropUnsaved(CHOICE_STORED_KEYS);
  api<{ user: { settings?: Record<string, unknown> } | null }>('/me').then((r) => r.user && adoptAccountSettings(r.user.settings ?? {}), () => undefined);
}
/* Keys changed here and not yet in the account, kept in this browser's storage until the save lands, so a page that
   loads in that moment (a reload, another tab) lets them win over the account's older copy (adoptAccountSettings);
   a stale mark is ignored after UNSAVED_MS */
const UNSAVED_KEY = 'tagballs.settings.unsaved';
const UNSAVED_MS = 30_000;
type Unsaved = { at: number; keys: string[] };
function readUnsaved(): Unsaved | null {
  try {
    const u = JSON.parse(localStorage.getItem(UNSAVED_KEY) ?? 'null') as Unsaved | null;
    return u && Array.isArray(u.keys) && Date.now() - u.at < UNSAVED_MS ? u : null;
  } catch {
    return null;
  }
}
function markUnsaved(keys: string[]) {
  try {
    const was = readUnsaved();
    localStorage.setItem(UNSAVED_KEY, JSON.stringify({ at: Date.now(), keys: [...new Set([...(was?.keys ?? []), ...keys])] }));
  } catch {
    /* storage can be unavailable */
  }
}
/* keys whose unsaved mark goes (the account's value wins: a privacy save refused as stale) */
function dropUnsaved(keys: readonly string[]) {
  try {
    const u = readUnsaved();
    if (u) localStorage.setItem(UNSAVED_KEY, JSON.stringify({ at: u.at, keys: u.keys.filter((k) => !keys.includes(k)) }));
  } catch {
    /* storage can be unavailable */
  }
}
/* a save sent at `sent` landed: the mark goes unless something changed after it */
function savedUpTo(sent: number) {
  try {
    const u = readUnsaved();
    if (!u || u.at <= sent) localStorage.removeItem(UNSAVED_KEY);
  } catch {
    /* storage can be unavailable */
  }
}
/* a change made just before the page goes (a reload, leaving the site) still reaches the account */
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => {
    if (!savePending || !signedIn) return;
    clearTimeout(saveTimer);
    savePending = false;
    const { name: _name, hostHere: _host, transport: _tr, musicMem: _mm, ...rest } = current;
    const body = saveBody(rest), sent = Date.now(), named = sentWas;
    if (body) fetch('/api/me', { method: 'PUT', keepalive: true, credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => afterSave(sent, named, r.status), () => afterSave(sent, named, 0));
  });
}

function load(): Settings {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    /* (first visit: today, in memory only, like the migrations below: it is kept with the player's first change of a
       setting (setSettings), never written on load, so a visitor who changes nothing has nothing stored
       (scripts/privacy-storage-e2e.mjs)) */
    if (typeof raw.firstSeen !== 'string') raw.firstSeen = new Date().toISOString().slice(0, 10);
    /* v2: frame rate shows by default */
    if ((raw.v ?? 1) < 2) {
      delete raw.showFps;
      raw.v = 2;
    }
    /* v3: M opens the whole map; mute moved to N */
    if (raw.v < 3) {
      if (raw.keys && JSON.stringify(raw.keys.mute) === '["KeyM"]') raw.keys.mute = ['KeyN'];
      raw.v = 3;
    }
    migrate4(raw);
    migrate5(raw);
    migrateNetcode(raw);
    migrate6(raw);
    migrateMenuMusic(raw);
    migrateMenuMusicOff(raw);
    migrateSiteSound(raw);
    migrateSwearShown(raw);
    migrateLinksShown(raw);
    migrateScoreVoiceOff(raw);
    migrateFloorGlowOff(raw);
    migrateDegrees(raw);
    migratePets(raw);
    migrateMyPetFaint(raw);
    migrateVoiceKey(raw);
    migrateViewKey(raw);
    migrateScoreKey(raw);
    migrateHornKey(raw);
    migrateThrowKey(raw);
    migrateBotChatOff(raw);
    migrateOneLayout(raw);
    /* (capture the flag as one line, shared/captureLive.ts: a saved Neutral flag pick is capture the flag's) */
    if (typeof raw.playMode === 'string') raw.playMode = lineOf(raw.playMode);
    const keys = { ...DEFAULTS.keys, ...(raw.keys ?? {}) };
    if (!raw.keys?.voice && keyTaken(raw, 'voice', 'KeyK')) keys.voice = [];
    if (!raw.keys?.throw && Object.entries(raw.keys ?? {}).some(([a, ks]) => a !== 'throw' && Array.isArray(ks) && ks.includes('KeyF'))) keys.throw = [];
    if (!raw.keys?.camLeft && keyTaken(raw, 'camLeft', 'Comma')) keys.camLeft = [];
    if (!raw.keys?.camRight && keyTaken(raw, 'camRight', 'Period')) keys.camRight = [];
    if (!raw.keys?.camTilt && keyTaken(raw, 'camTilt', 'Slash')) keys.camTilt = [];
    if (!raw.keys?.pause && keyTaken(raw, 'pause', 'KeyP')) keys.pause = [];
    if (!raw.keys?.item && keyTaken(raw, 'item', 'KeyH')) keys.item = [];
    if (!raw.keys?.selfPop && keyTaken(raw, 'selfPop', 'KeyO')) keys.selfPop = [];
    if (!raw.keys?.spray && keyTaken(raw, 'spray', 'KeyB')) keys.spray = [];
    if (!raw.keys?.callPass && keyTaken(raw, 'callPass', 'KeyI')) keys.callPass = [];
    if (!raw.keys?.feedback && keyTaken(raw, 'feedback', 'F8')) keys.feedback = [];
    if (!raw.keys?.places && keyTaken(raw, 'places', 'KeyL')) keys.places = [];
    if (!raw.keys?.emotePage && keyTaken(raw, 'emotePage', 'Backquote')) keys.emotePage = [];
    if (!raw.keys?.emoteHold && (keyTaken(raw, 'emoteHold', 'AltLeft') || keyTaken(raw, 'emoteHold', 'AltRight'))) keys.emoteHold = [];
    if (!raw.keys?.emoteWheel && sameKeys(raw.keys?.funThrow, ['Mouse1'])) keys.funThrow = ['Mouse2'];
    if (!raw.keys?.funThrow && keyTaken(raw, 'funThrow', 'Semicolon')) keys.funThrow = ['Mouse2'];
    if (!raw.keys?.tauntNext && keyTaken(raw, 'tauntNext', 'Quote')) keys.tauntNext = [];
    if (!raw.keys?.emoteKeys && keyTaken(raw, 'emoteKeys', 'Tab')) keys.emoteKeys = [];
    /* the Jump key (protocol 19) takes Space unless another action or a macro of yours has it (the action key and Ability 1
       share it on purpose) */
    if (!raw.keys?.jump && keyTaken(raw, 'jump', 'Space', ['action', 'ability1'])) keys.jump = [];
    /* the Boost key takes Shift the same way (Ability 2 shares it on purpose) */
    if (!raw.keys?.boost && (keyTaken(raw, 'boost', 'ShiftLeft', ['ability2']) || keyTaken(raw, 'boost', 'ShiftRight', ['ability2']))) keys.boost = [];
    if (!raw.keys?.ability3 && keyTaken(raw, 'ability3', 'KeyF', ['throw'])) keys.ability3 = [];
    if (!raw.keys?.voiceChannel && keyTaken(raw, 'voiceChannel', 'KeyY')) keys.voiceChannel = [];
    if (!raw.keys?.micMute && keyTaken(raw, 'micMute', 'KeyJ')) keys.micMute = [];
    return { ...DEFAULTS, ...raw, name: '', keys };
  } catch {
    return { ...DEFAULTS };
  }
}

/* is this key already bound to another action or a macro in saved settings? */
function sameKeys(a: unknown, b: string[]) {
  return Array.isArray(a) && a.length === b.length && a.every((k, i) => k === b[i]);
}
function keyTaken(raw: Record<string, unknown>, self: string, code: string, alongside: string[] = []) {
  const keys = (raw.keys ?? {}) as Record<string, unknown>;
  if (Object.entries(keys).some(([a, ks]) => a !== self && !alongside.includes(a) && Array.isArray(ks) && ks.includes(code))) return true;
  return Array.isArray(raw.macros) && raw.macros.some((m: { key?: string } | null) => m?.key === code);
}

/* A play link's test settings (lib/playLink.ts: net, conn, far, quality): over the saved ones for this tab's next game,
   never saved (every save and the account's copy read `current`). A key the player sets by hand drops out of it. */
let temp: Partial<Settings> | null = null;
let seen: { of: Settings; t: Partial<Settings>; v: Settings } | null = null;
function shown(): Settings {
  if (!temp) return current;
  if (seen?.of !== current || seen.t !== temp) seen = { of: current, t: temp, v: { ...current, ...temp } };
  return seen.v;
}
export function setTempSettings(t: Partial<Settings> | null) {
  temp = t && Object.keys(t).length ? { ...t } : null;
  subs.forEach((f) => f());
}

export function getSettings() {
  return shown();
}

let applyingPreset = false;
const FAST_VALUES: Partial<Settings> = { quality: 'low', reduceEffects: true, celebrations: false, popFx: false, spawnFx: false, splats: false, floorGlow: false, mapWallStyles: false, mapBorders: false, othersTrails: false, myTrail: false };
function withFastMode(patch: Partial<Settings>): Partial<Settings> {
  if (patch.fastMode === true && !current.fastMode) {
    const prev = Object.fromEntries(Object.keys(FAST_VALUES).map((k) => [k, (current as unknown as Record<string, unknown>)[k]])) as Partial<Settings>;
    return { ...FAST_VALUES, ...patch, fastPrev: prev };
  }
  /* (a Floor glow on saved before its last move to off is not put back: migrateFloorGlowOff clears it in fastPrev) */
  if (patch.fastMode === false && current.fastMode) return { ...(current.fastPrev ?? {}), ...patch, fastPrev: undefined };
  return patch;
}

export function setSettings(patch: Partial<Settings>, fromServer = false) {
  if (!fromServer) patch = withFastMode(patch);
  /* settings saved before M opened the map still have mute on M */
  if (patch.keys && !patch.keys.map && JSON.stringify(patch.keys.mute) === '["KeyM"]') patch = { ...patch, keys: { ...patch.keys, mute: ['KeyN'] } };
  /* a look or sound change while a preset is on: keep it in that preset */
  if (!fromServer && !applyingPreset && current.activePreset) {
    const touched = Object.fromEntries(PRESET_KEYS.filter((k) => k in patch).map((k) => [k, patch[k]])) as Partial<Settings>;
    if (Object.keys(touched).length) {
      const id = current.activePreset;
      if (id.startsWith('b:')) {
        const name = id.slice(2);
        patch = { ...patch, presetEdits: { ...current.presetEdits, [name]: { ...(current.presetEdits?.[name] ?? {}), ...touched } } };
      } else {
        const name = id.slice(2);
        patch = { ...patch, presets: (current.presets ?? []).map((p) => (p.name === name ? { ...p, values: { ...p.values, ...touched } } : p)) };
      }
    }
  }
  /* (an account saved before one layout: its retired settings dropped, settings.ts migrateOneLayout) */
  if (fromServer) patch = dropRetired(patch);
  if (fromServer && 'hostHere' in patch) patch = { ...patch, hostHere: current.hostHere };
  if (fromServer && 'transport' in patch) patch = { ...patch, transport: current.transport };
  /* (a folded Quick Play pick, from an account saved before the merge or an old page: its line's, shared/maps lineOf) */
  if (typeof patch.playMode === 'string' && lineOf(patch.playMode) !== patch.playMode) patch = { ...patch, playMode: lineOf(patch.playMode) };
  /* a privacy key changed here: the value it had, the first time since its last save (saveBody) */
  if (!fromServer) for (const k of Object.keys(patch)) if (PRIV.has(k) && !(k in privWas)) privWas[k] = JSON.stringify((current as unknown as Record<string, unknown>)[k] ?? null);
  current = { ...current, ...patch, name: '', keys: { ...current.keys, ...(patch.keys ?? {}) } };
  /* (set by hand: the player's pick wins over a play link's for that key) */
  if (temp && !fromServer) {
    const left: Record<string, unknown> = { ...temp };
    for (const k of Object.keys(patch)) delete left[k];
    temp = Object.keys(left).length ? (left as Partial<Settings>) : null;
  }
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    /* storage can be unavailable; settings still apply for this visit */
  }
  subs.forEach((s) => s());
  if (!fromServer && !accountKnown) early = { ...early, ...patch, keys: { ...(early?.keys ?? {}), ...(patch.keys ?? {}) } as Settings['keys'] };
  if (signedIn && !fromServer) {
    const keys = Object.keys(patch).filter((k) => k !== 'name' && k !== 'hostHere' && k !== 'transport' && k !== 'musicMem');
    if (keys.length) {
      markUnsaved(keys);
      saveSoon();
    }
  }
}

/* The account save's state, for the key editor's line (ui/keybinds.tsx): saving from a change to its answer, failed
   when the last one did not reach the account (the change stays in this browser and goes with the next save) */
type SaveState = 'saved' | 'saving' | 'failed';
let saveState: SaveState = 'saved';
const saveSubs = new Set<() => void>();
function setSaveState(v: SaveState) {
  if (saveState === v) return;
  saveState = v;
  saveSubs.forEach((f) => f());
}
export function useSaveState() {
  return useSyncExternalStore(
    (cb) => {
      saveSubs.add(cb);
      return () => void saveSubs.delete(cb);
    },
    () => saveState,
  );
}

/* the account gets the settings 600 ms after the last change */
function saveSoon() {
  clearTimeout(saveTimer);
  savePending = true;
  setSaveState('saving');
  saveTimer = setTimeout(() => {
    savePending = false;
    const { name: _name, hostHere: _host, transport: _tr, musicMem: _mm, ...rest } = current;
    const body = saveBody(rest), sent = Date.now(), named = sentWas;
    if (body) api('/me', { method: 'PUT', body }).then(() => afterSave(sent, named, 200), (e: { status?: number }) => afterSave(sent, named, e?.status ?? 0));
    else {
      savedUpTo(sent);
      setSaveState('saved');
    }
  }, 600);
}

/* Account settings win over this browser's once signed in. */
/* v4: the camera stays centered on you by default (the old off was the default, not a choice) */
function migrate4(raw: Record<string, unknown>) {
  if (Number(raw.v ?? 1) < 4) {
    delete raw.cameraLock;
    raw.v = 4;
  }
  if (raw.activePreset === 'b:Showtime') raw.activePreset = 'b:TagBall';
  const edits = raw.presetEdits as Record<string, unknown> | undefined;
  if (edits && typeof edits === 'object' && 'Showtime' in edits) {
    raw.presetEdits = { ...edits, TagBall: edits.Showtime };
    delete (raw.presetEdits as Record<string, unknown>).Showtime;
  }
}

function migrate5(raw: Record<string, unknown>) {
  if (Number(raw.v ?? 1) >= 5) return;
  const keys = raw.keys as Record<string, unknown> | undefined;
  if (keys && JSON.stringify(keys.funWheel) === '["KeyF"]') delete keys.funWheel;
  raw.v = 5;
}

function migrateNetcode(raw: Record<string, unknown>) {
  if (raw.netcode === undefined && raw.prediction === false) raw.netcode = 'off';
  if (raw.netInstant !== 1) {
    if (raw.netcode === 'classicgame') raw.netcode = 'classic';
    raw.netInstant = 1;
  }
  /* Classic became the default again the same day (Instant felt jittery): everyone on Instant moves back once */
  if (raw.netClassic !== 1) {
    if (raw.netcode === 'classic') raw.netcode = 'classicgame';
    raw.netClassic = 1;
  }
}
function migrate6(raw: Record<string, unknown>) {
  if (Number(raw.v ?? 1) >= 6) return;
  if (raw.netcode === undefined || raw.netcode === 'off' || raw.netcode === 'classicgame') {
    raw.netcode = 'auto';
    raw.prediction = true;
  }
  delete raw.lightOffer;
  raw.v = 6;
}
function migrateDegrees(raw: Record<string, unknown>) {
  if (raw.labelDeg === 1) return;
  if (raw.labelDegrees === false && raw.activePreset !== 'b:Classic') delete raw.labelDegrees;
  raw.labelDeg = 1;
}
function migrateMenuMusic(raw: Record<string, unknown>) {
  if (raw.menuMusicOn === undefined && raw.musicOn === false) raw.menuMusicOn = false;
}
function migrateSwearShown(raw: Record<string, unknown>) {
  if (raw.swearShown === 1) return;
  raw.swearShown = 1;
  const edits = raw.presetEdits as Record<string, Record<string, unknown> | undefined> | undefined;
  if (edits && typeof edits === 'object' && Object.values(edits).some((e) => e?.hideSwearing === true)) return;
  if (raw.hideSwearing !== false) raw.hideSwearing = false;
  if (Array.isArray(raw.presets)) for (const p of raw.presets as { values?: Record<string, unknown> }[]) if (p?.values?.hideSwearing === true) p.values.hideSwearing = false;
}
function migrateLinksShown(raw: Record<string, unknown>) {
  if (raw.linksShown === 1) return;
  raw.linksShown = 1;
  const edits = raw.presetEdits as Record<string, Record<string, unknown> | undefined> | undefined;
  if (edits && typeof edits === 'object' && Object.values(edits).some((e) => e?.hideLinks === true)) return;
  if (raw.hideLinks !== false) raw.hideLinks = false;
  if (Array.isArray(raw.presets)) for (const p of raw.presets as { values?: Record<string, unknown> }[]) if (p?.values?.hideLinks === true) p.values.hideLinks = false;
}
/* (function declarations: load() runs this before the module's later consts exist) */
function volMoved(v: unknown) {
  return typeof v === 'number' && v !== DEFAULTS.scoreVoiceVolume;
}
function migrateScoreVoiceOff(raw: Record<string, unknown>) {
  if (raw.scoreVoiceOff === 1) return;
  raw.scoreVoiceOff = 1;
  const edits = raw.presetEdits as Record<string, Record<string, unknown> | undefined> | undefined;
  const chosen = volMoved(raw.scoreVoiceVolume) || (!!edits && typeof edits === 'object' && Object.values(edits).some((e) => e?.scoreVoiceOn === true));
  if (!chosen && raw.scoreVoiceOn !== false) raw.scoreVoiceOn = false;
  if (Array.isArray(raw.presets)) for (const p of raw.presets as { values?: Record<string, unknown> }[]) if (p?.values?.scoreVoiceOn === true && !volMoved(p.values.scoreVoiceVolume)) p.values.scoreVoiceOn = false;
}
export const floorFx = <T extends { floor: boolean; floorGrav: boolean }>(fx: T, s: Pick<Settings, 'floorGlow' | 'floorGlowGravity' | 'fastMode' | 'fastPrev'> = current): T => ({ ...fx, floor: s.floorGlow === false || (!!s.fastMode && !s.fastPrev), floorGrav: s.floorGlowGravity !== true });
/* (no module-level constant: this runs while the module loads, before one would be set) */
function migrateFloorGlowOff(raw: Record<string, unknown>) {
  if (raw.floorGlowOff === 2) return;
  raw.floorGlowOff = 2;
  const off = (o: unknown) => {
    if (!o || typeof o !== 'object') return;
    for (const k of ['floorGlow', 'floorGlowGravity']) if ((o as Record<string, unknown>)[k] === true) (o as Record<string, unknown>)[k] = false;
  };
  off(raw);
  if (raw.floorGlow === undefined) raw.floorGlow = false;
  off(raw.fastPrev);
  const edits = raw.presetEdits;
  if (edits && typeof edits === 'object') for (const e of Object.values(edits as Record<string, unknown>)) off(e);
  if (Array.isArray(raw.presets)) for (const p of raw.presets as { values?: unknown }[]) off(p?.values);
}
function migrateMenuMusicOff(raw: Record<string, unknown>) {
  if (raw.menuMusicOff === 1) return;
  raw.menuMusicOff = 1;
  const edits = raw.presetEdits as Record<string, Record<string, unknown> | undefined> | undefined;
  if (edits && typeof edits === 'object' && Object.values(edits).some((e) => e?.menuMusicOn === true)) return;
  if (raw.menuMusicOn !== false) raw.menuMusicOn = false;
  if (Array.isArray(raw.presets)) for (const p of raw.presets as { values?: Record<string, unknown> }[]) if (p?.values?.menuMusicOn === true) p.values.menuMusicOn = false;
}
function migrateSiteSound(raw: Record<string, unknown>) {
  if (typeof raw.siteVolume !== 'number' && typeof raw.volume === 'number') raw.siteVolume = raw.volume;
  if (typeof raw.siteMusicVolume !== 'number' && typeof raw.musicVolume === 'number') raw.siteMusicVolume = raw.musicVolume;
  if (raw.musicSplit === 1) return;
  raw.musicSplit = 1;
  if (raw.musicOn === false && raw.menuMusicOn === true) raw.menuMusicOn = false;
  if (Array.isArray(raw.presets)) for (const p of raw.presets as { values?: Record<string, unknown> }[]) if (p?.values?.musicOn === false && p.values.menuMusicOn === true) p.values.menuMusicOn = false;
}
function migrateVoiceKey(raw: Record<string, unknown>) {
  if (raw.keysVoiceK === 1) return;
  raw.keysVoiceK = 1;
  const keys = raw.keys as Record<string, unknown> | undefined;
  if (!keys || JSON.stringify(keys.keysHud) !== '["KeyK"]') return;
  if (keys.voice === undefined) keys.keysHud = ['KeyV'];
  else if (JSON.stringify(keys.voice) === '["KeyV"]') {
    keys.voice = ['KeyK'];
    keys.keysHud = ['KeyV'];
  }
}
function migrateMyPetFaint(raw: Record<string, unknown>) {
  if (raw.myPetV === 2) return;
  if (raw.myPetShow === undefined || raw.myPetShow === 'start') raw.myPetShow = 'dim';
  raw.myPetV = 2;
}
function migrateViewKey(raw: Record<string, unknown>) {
  const keys = raw.keys as Record<string, unknown> | undefined;
  if (keys && typeof keys === 'object' && 'view' in keys) delete keys.view;
  delete raw.viewTipN;
  const edits = raw.presetEdits as Record<string, Record<string, unknown> | undefined> | undefined;
  if (edits && typeof edits === 'object') for (const e of Object.values(edits)) if (e && typeof e === 'object') delete e.viewTipN;
}
function migrateScoreKey(raw: Record<string, unknown>) {
  if (raw.keysTabFree === 1) return;
  raw.keysTabFree = 1;
  const keys = raw.keys as Record<string, unknown> | undefined;
  if (keys && typeof keys === 'object' && Array.isArray(keys.scoreboard)) keys.scoreboard = keys.scoreboard.filter((c) => c !== 'Tab');
}
function migrateHornKey(raw: Record<string, unknown>) {
  if (raw.keysHornOwn === 1) return;
  raw.keysHornOwn = 1;
  const keys = raw.keys as Record<string, unknown> | undefined;
  if (keys && typeof keys === 'object' && keys.horn === undefined) {
    const own = hornWas(keys.action, raw);
    if (own) keys.horn = own;
  }
  if (Array.isArray(raw.keyLoadouts)) {
    for (const l of raw.keyLoadouts as { keys?: Record<string, unknown> }[]) {
      if (!l?.keys || typeof l.keys !== 'object' || l.keys.horn !== undefined) continue;
      /* (a loadout holds only what differs from the defaults, none of which is U: no powerup key there is Space) */
      const own = hornWas(l.keys.action, { keys: l.keys, macros: raw.macros });
      if (own) l.keys.horn = own;
    }
  }
}
function migrateThrowKey(raw: Record<string, unknown>) {
  if (raw.keysThrowKey === 1) return;
  raw.keysThrowKey = 1;
  const keys = raw.keys as Record<string, unknown> | undefined;
  if (keys && typeof keys === 'object' && sameKeys(keys.funThrow, ['Mouse2']) && !keyTaken(raw, 'funThrow', 'Semicolon')) keys.funThrow = ['Mouse2', 'Semicolon'];
}
/* the horn key to keep from before (null: the new default) */
function hornWas(action: unknown, raw: Record<string, unknown>): string[] | null {
  const was = Array.isArray(action) ? (action as unknown[]).filter((c): c is string => typeof c === 'string') : ['Space'];
  if (JSON.stringify(was) !== '["Space"]') return was;
  return keyTaken(raw, 'horn', 'KeyU') ? was : null;
}
function migrateOneLayout(raw: Record<string, unknown>) {
  delete raw.playLayout;
  delete raw.navDim;
  const keys = raw.keys as Record<string, unknown> | undefined;
  if (keys && typeof keys === 'object') delete keys.layout;
  if (Array.isArray(raw.keyLoadouts)) for (const l of raw.keyLoadouts as { keys?: Record<string, unknown> }[]) if (l?.keys && typeof l.keys === 'object') delete l.keys.layout;
  try {
    localStorage.removeItem('tb:pwSide');
    localStorage.removeItem('tb:pwTab');
  } catch {
    /* no storage: nothing kept to clear */
  }
}
/* a patch from the account without the retired settings (copied: the account's object is left as it came) */
function dropRetired<T extends object>(patch: T): T {
  const r = patch as Record<string, unknown>;
  const out: Record<string, unknown> = { ...r };
  if (r.keys && typeof r.keys === 'object') out.keys = { ...(r.keys as object) };
  if (Array.isArray(r.keyLoadouts)) out.keyLoadouts = (r.keyLoadouts as { keys?: object }[]).map((l) => (l?.keys && typeof l.keys === 'object' ? { ...l, keys: { ...l.keys } } : l));
  migrateOneLayout(out);
  return out as T;
}
function migrateBotChatOff(raw: Record<string, unknown>) {
  if (raw.botChatOff === 1) return;
  raw.botChatOff = 1;
  if (raw.botChat !== false) raw.botChat = false;
}
function migratePets(raw: Record<string, unknown>) {
  if (raw.othersPets !== undefined && raw.othersPets !== 'start' && raw.othersPets !== 'always' && raw.othersPets !== 'off') raw.othersPets = raw.othersPets === true ? 'always' : 'start';
}

export function adoptAccountSettings(s: Record<string, unknown> | null, fresh = true) {
  signedIn = !!s;
  /* (what the account holds before this browser's migrations, which the next save then carries; a copy remembered
     from an earlier visit may be out of date, so the next save is a full one) */
  acct = s && fresh ? snap(s) : null;
  if (s) migrate4(s);
  if (s) migrate5(s);
  if (s) migrateNetcode(s);
  if (s) migrate6(s);
  if (s) migrateMenuMusic(s);
  if (s) migrateMenuMusicOff(s);
  if (s) migrateSiteSound(s);
  if (s) migrateSwearShown(s);
  if (s) migrateLinksShown(s);
  if (s) migrateScoreVoiceOff(s);
  if (s) migrateFloorGlowOff(s);
  if (s) migrateDegrees(s);
  if (s) migratePets(s);
  if (s) migrateMyPetFaint(s);
  if (s) migrateVoiceKey(s);
  if (s) migrateViewKey(s);
  if (s) migrateScoreKey(s);
  if (s) migrateHornKey(s);
  if (s) migrateThrowKey(s);
  if (s) migrateBotChatOff(s);
  if (s) migrateOneLayout(s);
  /* (an account saved before these keys: each takes its default only if nothing of theirs has it) */
  if (s?.keys && typeof s.keys === 'object') {
    const k = s.keys as Record<string, unknown>;
    for (const [a, code] of [['camLeft', 'Comma'], ['camRight', 'Period'], ['camTilt', 'Slash'], ['item', 'KeyH'], ['feedback', 'F8'], ['voice', 'KeyK'], ['voiceChannel', 'KeyY'], ['micMute', 'KeyJ'], ['places', 'KeyL']] as const) if (!k[a] && keyTaken(s, a, code)) k[a] = [];
    /* (and before the Jump key: Space only if nothing else of theirs but the action key and Ability 1 has it) */
    if (!k.jump && keyTaken(s, 'jump', 'Space', ['action', 'ability1'])) k.jump = [];
    if (!k.boost && (keyTaken(s, 'boost', 'ShiftLeft', ['ability2']) || keyTaken(s, 'boost', 'ShiftRight', ['ability2']))) k.boost = [];
    if (!k.ability3 && keyTaken(s, 'ability3', 'KeyF', ['throw'])) k.ability3 = [];
    if (!k.emoteHold && (keyTaken(s, 'emoteHold', 'AltLeft') || keyTaken(s, 'emoteHold', 'AltRight'))) k.emoteHold = [];
    /* (and before the Pop yourself key: O only if nothing of theirs has it) */
    if (!k.selfPop && keyTaken(s, 'selfPop', 'KeyO')) k.selfPop = [];
    /* (and before the Spray key: B only if nothing of theirs has it) */
    if (!k.spray && keyTaken(s, 'spray', 'KeyB')) k.spray = [];
    if (!k.callPass && keyTaken(s, 'callPass', 'KeyI')) k.callPass = [];
    if (!k.funThrow && keyTaken(s, 'funThrow', 'Semicolon')) k.funThrow = ['Mouse2'];
    if (!k.tauntNext && keyTaken(s, 'tauntNext', 'Quote')) k.tauntNext = [];
  }
  /* (changes this browser made that the account may not have yet: a save still on its way when this page loaded, from
     this tab or another; their values are this browser's newest, as loaded from storage) */
  const unsaved = s ? readUnsaved() : null;
  /* (signed out: nothing is waiting for an account, and none carries over to the next one) */
  if (!s) savedUpTo(Infinity);
  const pending = unsaved ? (Object.fromEntries(unsaved.keys.filter((k) => k in current).map((k) => [k, (current as unknown as Record<string, unknown>)[k]])) as Partial<Settings>) : null;
  if (s && Object.keys(s).length) setSettings(s as Partial<Settings>, true);
  /* the privacy keys are the account's, never a leftover of this browser's (a key the account lacks goes), and nothing
     changed here before is pending any more (pending and early below put back the ones made in this moment) */
  if (s) {
    const cur = current as unknown as Record<string, unknown>;
    for (const k of PRIV) if (!(k in s) && k in cur) delete cur[k];
    privWas = {};
  }
  /* changes made while the account was on its way are newer than what it holds: they win, and are saved */
  const made = pending && Object.keys(pending).length ? { ...pending, ...early, keys: { ...(pending.keys ?? {}), ...(early?.keys ?? {}) } as Settings['keys'] } : early;
  accountKnown = true;
  early = null;
  if (s && made) {
    /* (a privacy key among them is a change made here, over the account's value now) */
    for (const k of Object.keys(made)) if (PRIV.has(k)) privWas[k] = JSON.stringify(s[k] ?? null);
    current = { ...current, ...made, name: '', keys: { ...current.keys, ...(made.keys ?? {}) } };
    try {
      localStorage.setItem(KEY, JSON.stringify(current));
    } catch {
      /* storage can be unavailable */
    }
    subs.forEach((f) => f());
    saveSoon();
  }
  
}

/* every change, outside React (game/sound.ts applies the sound settings itself once it loads) */
export function onSettings(cb: () => void) {
  subs.add(cb);
  return () => void subs.delete(cb);
}

export function useSettings() {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => void subs.delete(cb);
    },
    shown,
  );
}

export const MOUSE_MIDDLE = 'Mouse1';
export const MOUSE_RIGHT = 'Mouse2';
const MOUSE_BACK = 'Mouse3';
const MOUSE_FORWARD = 'Mouse4';
/* the code of a MouseEvent.button, or '' for the left button and anything past the side buttons */
export const mouseCode = (button: number) => (button >= 1 && button <= 4 ? `Mouse${button}` : '');
export const isMouseCode = (code: string | undefined) => !!code && /^Mouse[1-4]$/.test(code);
/* (a Mac's Alt key reads Option) */
const MAC = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform ?? '');
export function keyLabel(code: string) {
  if (code.startsWith('Key')) return code.slice(3);
  if (code === 'AltLeft' || code === 'AltRight') return MAC ? 'Option' : 'Alt';
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return `Num ${code.slice(6)}`;
  /* (a mouse button) */
  if (code === MOUSE_MIDDLE) return 'Middle click';
  if (code === MOUSE_RIGHT) return 'Right click';
  if (code === MOUSE_BACK) return 'Side button 1';
  if (code === MOUSE_FORWARD) return 'Side button 2';
  return ({ ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Space: 'Space', Enter: 'Enter', Tab: 'Tab', Escape: 'Esc', Backquote: '`', Semicolon: ';', Quote: "'", AltLeft: 'Alt', AltRight: 'Alt', ShiftLeft: 'Shift', ShiftRight: 'Shift', ControlLeft: 'Ctrl', ControlRight: 'Ctrl' } as Record<string, string>)[code] ?? code;
}

/* ---------- presets: a set of look and sound settings switched in one click ---------- */
export interface Preset {
  name: string;
  values: Partial<Settings>;
}
/* what a preset holds: how the game looks and sounds (not keys, names, region or macros) */
const PRESET_KEYS = [
  'volume', 'musicOn', 'menuMusicOn', 'musicVolume', 'hornVolume', 'scoreVoiceVolume', 'mapSoundVolume', 'hornsOn', 'announcerOn', 'scoreVoiceOn', 'rollingOn', 'hitsOn', 'ticksOn', 'buttonsOn', 'crowdOn', 'portalsOn', 'emoteSoundOn', 'funSoundOn', 'waterSoundOn', 'hazardSoundOn',
  'showNames', 'nameOpacity', 'myNameOpacity', 'showFlairs', 'showLevels', 'showTitles', 'labelDegrees', 'labelTitles', 'labelPlus', 'showEmotes', 'showTaunts', 'showReplays', 'showShowboat', 'showCallouts', 'quality', 'competitive', 'plainBackground', 'reduceEffects', 'showFps', 'showHud',
  'cameraLock', 'panToSpawn', 'scoreAtTop', 'ballSpin3d',
  'othersSkins', 'othersTrails', 'nameColors', 'myTrail', 'myEffects', 'celebrations', 'popFx', 'spawnFx', 'splats', 'floorGlow', 'floorGlowGravity', 'mapWallStyles', 'mapBorders', 'showMapArt', 'showDecor', 'showMapHints',
  'boostsOn', 'bombsOn', 'popsOn', 'jumpsOn', 'powerupsOn', 'chatSoundOn', 'flagsOn',
] as const satisfies readonly (keyof Settings)[];
export const PRESETS_MAX = 8;
const pickPreset = (from: Settings): Partial<Settings> => Object.fromEntries(PRESET_KEYS.map((k) => [k, from[k]])) as Partial<Settings>;
export const BUILTIN_PRESETS: Preset[] = [
  { name: 'TagBall', values: pickPreset(DEFAULTS) },
  /* plain and quiet, like the old-school game: names on, no degrees, flairs or splats, effects reduced */
  {
    name: 'Classic',
    values: { ...pickPreset(DEFAULTS), competitive: true, plainBackground: true, ballSpin3d: false, reduceEffects: true, showEmotes: false, hornsOn: false, crowdOn: false, musicOn: false, cameraLock: true, showNames: true, showLevels: false, labelDegrees: false, labelTitles: false, labelPlus: false, showFlairs: false, splats: false },
  },
  {
    name: 'Calm',
    values: { ...pickPreset(DEFAULTS), plainBackground: true, ballSpin3d: false, reduceEffects: true, panToSpawn: false, cameraLock: true, ticksOn: false, hitsOn: false, crowdOn: false },
  },
];
export const currentPresetValues = () => pickPreset(current);
/* a preset is on when every setting it holds matches */
export function presetOn(p: Preset, s: Settings) {
  return Object.entries(p.values).every(([k, v]) => (s as unknown as Record<string, unknown>)[k] === v);
}

/* Turn a preset on: a built-in one with your changes on top, or one of yours. */
export function applyPreset(id: string) {
  const name = id.slice(2);
  const p = id.startsWith('b:') ? BUILTIN_PRESETS.find((x) => x.name === name) : (current.presets ?? []).find((x) => x.name === name);
  if (!p) return;
  const values = id.startsWith('b:') ? { ...p.values, ...(current.presetEdits?.[name] ?? {}) } : p.values;
  applyingPreset = true;
  try {
    setSettings({ ...values, activePreset: id });
  } finally {
    applyingPreset = false;
  }
}
/* A built-in preset back to how it comes (your changes to it dropped), and on. */
export function resetPreset(id: string) {
  if (!id.startsWith('b:')) return;
  const name = id.slice(2);
  const edits = { ...(current.presetEdits ?? {}) };
  delete edits[name];
  applyingPreset = true;
  try {
    setSettings({ presetEdits: edits });
  } finally {
    applyingPreset = false;
  }
  applyPreset(id);
}

/* Arrow aim (Settings > Controls): keys unless the player picked the mouse (the mouse before ARROWS_TILT_LIVE) */
export const arrowKeyAim = (s: Pick<Settings, 'arrowAim'>) => (s.arrowAim ?? (ARROWS_TILT_LIVE ? 'keys' : 'mouse')) === 'keys';
