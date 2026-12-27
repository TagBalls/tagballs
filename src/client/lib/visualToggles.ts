/* The look and sound switches, grouped. Settings.tsx and the in-game Esc menu (GameMenu in Play.tsx) both render from
   this table, so the two never drift. Sliders and pickers (volume, music, quality, zoom) are drawn by each page next to
   its group; `also` lists them so the group's Reset covers them too. */
import { BOT_CHAT_ON } from '../../shared/botChatLive';
import type { PlayerInfo } from '../../shared/protocol';
import { CHATBITS_ON } from '../../shared/chatBits';
import { DEFAULTS, type Settings } from './settings';
import { motionReduced } from './motion';
import { CAM3D_MORE_LIVE } from '../game/view3d/cam3dLive';
import { minimap2dLive } from '../../shared/minimapLive';
import { TIMERS_LOCK_TIP, timersHostOff } from '../game/respawnTimers';
import { t } from '../../i18n/t/account';

type BoolKey = { [K in keyof Settings]-?: NonNullable<Settings[K]> extends boolean ? K : never }[keyof Settings];

interface Switch {
  key: BoolKey;
  label: string;
  /* a shorter label for the game menu */
  short?: string;
  /* on means less shows (Plain other players, Plain background, Fewer effects) */
  invert?: boolean;
  /* a quick master switch: while it's on, the switches marked `sub` don't count (shown greyed out) */
  master?: boolean;
  sub?: boolean;
  /* what it does, shown on hover */
  hint?: string;
  staff?: boolean;
  /* left alone by All off / All on (Fast mode: it changes quality too) */
  solo?: boolean;
  offOnly?: boolean;
  /* not in the game's Esc menu (rarely changed mid-game, or shown elsewhere in it): the Settings page only */
  menu?: false;
  /* in a Sandbox the Esc menu's switch sets this key instead (the Sandbox's own choice) */
  sandbox?: BoolKey;
}

export interface SwitchGroup {
  id: 'sound' | 'others' | 'mine' | 'effects' | 'screen' | 'notes' | 'camera';
  title: string;
  items: Switch[];
  /* the group gets a one-click All off / All on */
  bulk?: boolean;
  /* other settings the group's Reset puts back (its sliders and pickers) */
  also?: (keyof Settings)[];
}

const SWITCH_GROUPS: SwitchGroup[] = [
  {
    id: 'sound',
    title: 'Sound',
    also: ['volume', 'siteVolume', 'musicOn', 'menuMusicOn', 'musicVolume', 'siteMusicVolume', 'mapSoundVolume', 'scoreVoiceVolume'],
    items: [
      { key: 'hornsOn', label: 'Horns', hint: "Horns players honk with the Horn key" },
      { key: 'announcerOn', label: 'Voice', hint: "The countdown, go, overtime and the result" },
      { get label() { return t('account.visualToggles.announcer'); }, key: 'scoreVoiceOn', get hint() { return t('account.visualToggles.announcerHint'); } },
      { key: 'crowdOn', label: 'Crowd', hint: "Cheers at the start, groans, and the uh-oh when your flag is taken" },
      { key: 'flagsOn', label: 'Flags', hint: "Grabs, caps and returns" },
      { key: 'popsOn', label: 'Pops', hint: "The pop when a ball is tagged or hits a spike" },
      { key: 'rollingOn', label: 'Rolling', hint: "Your ball rolling on the floor" },
      { key: 'hitsOn', label: 'Bumps and wall hits', short: 'Bumps and hits', hint: "Balls bumping into each other and walls" },
      { key: 'ticksOn', label: 'Tile clicks', hint: "Clicks as you roll over special tiles" },
      { key: 'boostsOn', label: 'Boosts', hint: "Boost pads firing" },
      { key: 'bombsOn', label: 'Bombs', hint: "Bombs going off" },
      { key: 'powerupsOn', label: 'Powerups', hint: "Picking up and losing powerups" },
      { key: 'jumpsOn', label: 'Ramp jumps', hint: "Taking off and landing on ramps" },
      { key: 'portalsOn', label: 'Portals', hint: "Going through portals" },
      { key: 'waterSoundOn', label: 'Water', hint: "Splashes going into water and sloshing through it" },
      { key: 'hazardSoundOn', label: 'Hazards', hint: "Laser hum and zaps, spike traps, saws, crushers and crumbling floors" },
      { key: 'buttonsOn', label: 'Gate buttons', hint: "Gate buttons pressing and letting go" },
      { key: 'chatSoundOn', label: 'Chat', hint: "A soft blip for each new chat line" },
      { key: 'emoteSoundOn', label: 'Emotes', hint: "A soft pop when someone near you emotes" },
      { key: 'funSoundOn', label: 'Taunts', hint: "Sounds from taunts" },
      { key: 'editorSounds', label: 'Editor sounds', hint: "Little sounds as you build in the map editor", menu: false },
    ],
  },
  {
    id: 'others',
    title: "Others' looks",
    bulk: true,
    also: ['nameOpacity', 'nameSize', 'othersPets', 'ffaColors'],
    items: [
      { key: 'competitive', label: 'Plain other players', short: 'All plain', invert: true, master: true, hint: "Everyone else drawn plain: no skins, trails, name colors, emotes or horns" },
      { key: 'othersSkins', label: 'Skins', sub: true, hint: "Other players' ball skins" },
      { key: 'othersTrails', label: 'Trails', sub: true, hint: "Trails behind other players" },
      { key: 'showFlairs', label: 'Flairs', hint: "The small badge by each name" },
      { key: 'petNames', label: 'Pet names', hint: 'Names under pets in games and Hangout, yours too' },
      { key: 'showNames', label: 'Names', hint: "Names over balls" },
      { key: 'nameSide', label: 'Names beside balls', sub: true, hint: 'Name and flair at the ball’s upper right, not centered' },
      { key: 'nameColors', label: 'Name colors', sub: true, hint: "Colored names from the store" },
      /* (lib/genericNames.ts; left alone by All on and All off) */
      { key: 'genericNames', label: 'Generic names', invert: true, solo: true, hint: 'Others show as Player 1, Player 2 and so on' },
      { key: 'labelDegrees', label: 'Degrees', hint: "Degrees (levels) by names" },
      { key: 'puWords', label: 'Powerup names', hint: 'A powerup’s name over whoever takes it' },
      ...([]),
      { key: 'showEmotes', label: 'Emotes', sub: true, hint: "Emotes popping over balls" },
      { key: 'showTaunts', label: 'Show taunts', short: 'Taunts', sub: true, hint: "Other players' taunts and their sounds" },
    ],
  },
  {
    id: 'mine',
    title: 'My look',
    bulk: true,
    also: ['myNameOpacity', 'myPetShow', 'myPetPlay'],
    items: [
      { key: 'myTrail', label: 'My trail', hint: "The trail behind your own ball" },
      { key: 'myEffects', label: 'My effects', hint: "Your own pop, splat, spawn and celebration (off: the plain ones)" },
      { key: 'myPet', label: 'My pet', hint: 'Your pet beside your ball' },
    ],
  },
  {
    id: 'effects',
    title: 'Effects',
    bulk: true,
    also: ['quality'],
    items: [
      { key: 'fastMode', label: 'Fast mode', invert: true, solo: true, hint: "For slower computers: Low quality, and no splats, particles, trails, wall styles, shadows or celebrations" },
      { key: 'reduceEffects', label: 'Fewer effects', invert: true, master: true, hint: "Turns off celebrations, pop and spawn effects, and screen shake" },
      { key: 'celebrations', label: 'Celebrations', sub: true, hint: "The burst when someone caps" },
      { key: 'popFx', label: 'Pops', sub: true, hint: "The burst when a ball pops" },
      { key: 'spawnFx', label: 'Spawns', sub: true, hint: "The effect when a ball comes back in" },
      /* (Play.tsx finale: skip one with Space, Enter or Esc, or its Skip button) */
      { key: 'showReplays', label: 'Show replays', short: 'Replays', hint: "The slow-motion finish and replay of the winning cap at the end of a game" },
      { key: 'shieldFlash', label: 'Flash protected balls', short: 'Shield flash', hint: "The bubble over a ball that can't be popped for a moment after it grabs a flag" },
      { key: 'splats', label: 'Splats', hint: "Marks left on the floor where balls pop" },
      { get label() { return t('account.visualToggles.groundTags'); }, key: 'groundTags', get hint() { return t('account.visualToggles.groundTagsHint'); } },
      { key: 'floorGlow', label: 'Floor glow', offOnly: true, hint: "Tiles light up where balls roll" },
      { key: 'floorGlowGravity', label: 'Floor glow on gravity maps', short: 'Gravity glow', offOnly: true, hint: "Tiles light up where balls roll on gravity maps" },
      { key: 'mapWallStyles', label: 'Map wall styles', short: 'Wall styles', hint: "Wall textures and trims a map's maker picked, shown over your pack's walls" },
      { key: 'mapBorders', label: 'Map borders', short: 'Borders', hint: "A trim along the outer walls of every map" },
      { key: 'showMapArt', label: 'Map art', hint: "Pictures a map's maker drew. Fewer effects keeps them still" },
      { get label() { return t('account.visualToggles.decor'); }, key: 'showDecor', get hint() { return t('account.visualToggles.decorHint'); } },
      { get label() { return t('account.visualToggles.hints'); }, key: 'showMapHints', get hint() { return t('account.visualToggles.hintsHint'); } },
      { key: 'ballSpin3d', label: '3D ball spin', short: '3D spin', hint: "Balls tumble as they roll (off: they turn flat)" },
      { key: 'plainBackground', label: 'Plain background', short: 'Plain backdrop', invert: true, hint: "A dark background with no stars or motion" },
    ],
  },
  {
    id: 'screen',
    title: 'Screen',
    /* (the 2D minimap's pickers, shared/minimapLive.ts) */
    /* (and Powerup range rings, PU_RINGS_ORDER below) */
    also: [...(minimap2dLive() ? (['minimap', 'minimapSize'] as const) : []), 'puRings'],
    items: [
      { key: 'scoreAtTop', label: 'Score at the top', short: 'Score on top', hint: "The score bar at the top instead of the bottom" },
      { key: 'showHud', label: 'Corner buttons', hint: "The sound, music, settings and leave buttons in the corner" },
      /* (the Esc menu has it on its Keys tab) */
      { key: 'showKeys', label: 'Your keys', short: 'Keys', hint: "A card with your keys under the top right buttons", menu: false },
      { key: 'showNet', label: 'Ping meter', short: 'Ping', hint: "Your ping and its graph in the top right (lag warnings still show)" },
      /* (game/hudQuiet.ts: the top chips and corner buttons fade after a few seconds; the ping readout never) */
      { key: 'fadeHud', label: 'Fade HUD controls', short: 'Fade HUD', hint: 'Clip, Rec, the tags and the corner buttons fade when you’re not using them' },
      { key: 'showFps', label: 'Frames and ping', short: 'Frames', hint: "Frames per second beside your ping, top right" },
      { key: 'puPreview', label: 'Next powerup', hint: "In games that allow it, an empty orb shows the powerup coming next" },
      /* (game/respawnTimers.ts: off unless turned on; a custom game's host can lock it off, switchLock) */
      { key: 'respawnTimers', label: 'Respawn timers', short: 'Timers', hint: 'Seconds until a used powerup, boost or bomb is back, on its tile' },
      /* (game/powerArt.ts JumpMark, client.ts myJumps, render.ts jumpMarkIn) */
      { key: 'jumpMark', label: 'Jump marker', hint: 'In gravity games, dots under your ball: one filled for each jump you have left' },
      /* (game/powerArt.ts drawDashHint, client.ts myDashAim, render.ts dashHintIn) */
      { key: 'dashHint', label: 'Dash direction', hint: 'With Dash ready, a small arrow on your ball shows the way a dash will go' },
      /* (game/eggUiArt.ts drawAimLine, game/eggUiPage.ts eggUiFrame) */
      { key: 'aimLine', label: 'Aim line', hint: 'In Eggball, a line from your ball shows where a throw goes and its first bounce' },
      /* (game/eggUiArt.ts drawMateAim, shared/teamAim.ts) */
      { key: 'mateAim', label: 'Teammates’ aim', hint: 'In Eggball, a short line from each teammate shows where they point' },
      /* (game/whatsThis.ts: off in games and replays, on in a Sandbox, each its own; the Esc menu shows the one for the game you're in) */
      { key: 'hoverInfo', label: 'What’s this on hover', short: 'What’s this', sandbox: 'hoverInfoSandbox', hint: 'Point at anything on the map to see what it is and does' },
      { key: 'hoverInfoSandbox', label: 'What’s this in Sandbox', hint: 'The same in Sandbox, where it starts on', menu: false },
      { key: 'showSpecChat', label: 'Spectator chat', short: 'Spec chat', hint: "Chat from people watching the game" },
      /* bots' "gg" lines in chat (shared/botChatLive.ts) */
      ...(BOT_CHAT_ON ? [{ key: 'botChat', label: 'Bot chat', hint: "Bots saying gg or nice cap in chat, marked as bots" } as { key: 'botChat'; label: string; hint: string }] : []),
      { key: 'breakReminders', label: 'Break reminders', short: 'Breaks', hint: "A gentle nudge after a long session", menu: false },
      { key: 'autoJoinNext', label: 'Join the next game', short: 'Auto-join', hint: "After a game ends, you're in the next one. Off: you watch it until you press Join" },
      { key: 'showStaffTools', label: 'Staff tools in game', short: 'Staff tools', staff: true, hint: "The shield button by the corner buttons: map, game and player controls" },
    ],
  },
  {
    id: 'notes',
    title: 'Notifications',
    bulk: true,
    items: [
      { key: 'noteFlags', label: 'Flag events', hint: "Grabs, returns, caps and kisses" },
      { key: 'notePops', label: 'Pops and tags', hint: "Pops, tags and outs, on screen and in the chat" },
      { key: 'puTips', label: 'Powerup pickups', hint: "What a powerup does when you pick it up, and what it replaced" },
      { key: 'noteJoins', label: 'Joins and team changes', short: 'Joins and teams', hint: "Players joining, leaving and switching teams" },
      /* (with the chat bits on, shared/chatBits.ts) */
      ...(CHATBITS_ON ? [{ key: 'noteFun', label: 'Taunts', hint: 'A chat line when someone uses a taunt' } as const] : []),
      { key: 'showCallouts', label: 'Callouts', hint: "Big center-screen callouts like double pop and showboating" },
      { key: 'showShowboat', label: 'Showboat', hint: "The clock over a flag carrier waiting by their cap, and its callouts" },
      /* (ui/chatDock.tsx: the chat bubbles stay in a game) */
      { key: 'gameBubbles', label: 'Chat bubbles in games', short: 'Chat bubbles', hint: 'Kept chats, and chats with new messages, beside the chat button while you play' },
      /* (ui/liveBanner.tsx: a banner at the top left as things arrive, each kind its own) */
      { key: 'liveBanners', label: 'Live banners', hint: 'A short banner at the top left when something arrives while you’re here', menu: false },
      { key: 'liveMsg', label: 'Messages', sub: true, hint: 'Messages, unless their chat is open', menu: false },
      { key: 'liveFriends', label: 'Friend requests', sub: true, hint: 'Requests and accepted requests', menu: false },
      { key: 'liveInvites', label: 'Invites', sub: true, hint: 'Invites to games, groups and maps', menu: false },
      { key: 'liveGifts', label: 'Gifts and thanks', sub: true, hint: 'Gifts, thanks and other notices', menu: false },
      { key: 'liveGroup', label: 'Group games', sub: true, hint: 'Your group starting a game you’re not in', menu: false },
    ],
  },
  {
    id: 'camera',
    title: 'Camera',
    also: ['zoom', 'view3d', 'camAngle', 'chaseDist', 'chaseHeight', ...(CAM3D_MORE_LIVE ? (['camControls', 'mouseLook', 'lookSens', 'lookInvert', 'lookTilt'] as const) : [])],
    items: [
      { key: 'panToSpawn', label: 'Pan to spawn', hint: "The camera slides to where you'll come back after a pop" },
      { key: 'cameraLock', label: 'Always centered', hint: "The camera stays centered on you instead of leading ahead" },
      /* the View picker (2D and the 3D views) sits above these; this one only matters in third person, first person and free camera */
      { key: 'camRelative', label: 'Camera-relative controls', short: 'Camera keys', hint: "In 3D third person, first person and free camera, up moves you the way the camera faces" },
    ],
  },
];

/* Settings > Screen and the Esc menu's Screen group: Powerup range rings (game/rangeRings.ts). Mine only by default:
   your own reach is what you aim with, and every ball's ring in a busy game would overlap into noise. */
export const PU_RINGS_ORDER = ['mine', 'all', 'off'] as const satisfies readonly NonNullable<Settings['puRings']>[];
export const PU_RINGS_LABEL: Record<(typeof PU_RINGS_ORDER)[number], string> = { mine: 'Mine only', all: 'Everyone', off: 'Off' };
export const OTHERS_PETS_ORDER = ['start', 'always', 'off'] as const satisfies readonly NonNullable<Settings['othersPets']>[];
export const OTHERS_PETS_LABEL: Record<(typeof OTHERS_PETS_ORDER)[number], string> = { start: 'At the start', always: 'Always', off: 'Off' };
export const OTHERS_PETS_HINT = "Other players' pets: before the game starts and for 10 s after someone joins, always, or never";
export const othersPetsMode = (s: Settings) => (s.othersPets === 'always' || s.othersPets === 'off' ? s.othersPets : 'start');
export const MY_PET_ORDER = ['always', 'dim', 'start'] as const satisfies readonly NonNullable<Settings['myPetShow']>[];
/* (short enough for one line each in the Esc menu and a phone's select; the hint says the rest) */
export const MY_PET_LABEL: Record<(typeof MY_PET_ORDER)[number], string> = { always: 'Show', dim: 'Faint', start: 'Hide' };
export const MY_PET_HINT = 'Your pet while you play: shown, faint, or hidden';
export const petPlayLabel = (v: number) => (v <= 0 ? 'Off' : v >= 1 ? 'Full' : `${Math.round(v * 100)}%`);
export const myPetMode = (s: Settings) => (s.myPetShow === 'always' || s.myPetShow === 'start' ? s.myPetShow : 'dim');
/* Settings > Others' looks and the Esc menu's: ball colors in games played everyone for themselves (shared/ffaColors.ts) */
export const FFA_COLORS_ORDER = ['own', 'same'] as const satisfies readonly NonNullable<Settings['ffaColors']>[];
export const FFA_COLORS_LABEL: Record<(typeof FFA_COLORS_ORDER)[number], string> = { own: 'Each their own', same: 'All the same' };
export const FFA_COLORS_HINT = 'Ball colors in games where everyone plays for themselves: a color each, or one for all';
export const ffaColorsMode = (s: Settings) => (s.ffaColors === 'same' ? 'same' : 'own');
export const SKIN_LOOK_ORDER = ['team', 'designed'] as const satisfies readonly NonNullable<Settings['skinLook']>[];
export const SKIN_LOOK_LABEL: Record<(typeof SKIN_LOOK_ORDER)[number], string> = { team: 'Team colors', designed: 'As designed' };
export const SKIN_LOOK_HINT = 'Skins in team games: in team colors, or in their own colors with a team ring';
export const skinLookMode = (s: Settings) => (s.skinLook === 'designed' ? 'designed' : 'team');
export const PU_RINGS_HINT = 'A ring at how far a bomb, Freeze, Shock, Slow-mo or Mine reaches, and where one goes off';

export const groupById = (id: SwitchGroup['id']) => SWITCH_GROUPS.find((g) => g.id === id)!;
/* the switches someone sees: staff-only ones for staff */
export const shownItems = (g: SwitchGroup, staff: boolean, inMenu = false) => g.items.filter((i) => (!i.staff || staff) && (!inMenu || i.menu !== false));

/* A switch's stored value as the toggle shows it. Missing (older saves) counts as the default. */
export const switchValue = (s: Settings, k: BoolKey) => (CALM_KEYS.has(k) && motionReduced(s) ? true : (s[k] ?? DEFAULTS[k])) as boolean;
/* the group's master is on, so its `sub` switches don't count */
const masterOn = (g: SwitchGroup, s: Settings) => g.items.some((i) => i.master && switchValue(s, i.key) === !!i.invert);
/* the switches Fast mode overrides (viewSettings) on an older save; greyed out only then */
const FAST_KEYS = new Set<BoolKey>(['reduceEffects', 'celebrations', 'popFx', 'spawnFx', 'splats', 'floorGlow', 'mapWallStyles', 'mapBorders', 'othersTrails', 'myTrail']);
/* a switch greyed out: its group's master is on, or Fast mode covers it */
export const switchDim = (g: SwitchGroup, i: Switch, s: Settings) => (!!i.sub && masterOn(g, s)) || (!!s.fastMode && !s.fastPrev && FAST_KEYS.has(i.key)) || (CALM_KEYS.has(i.key) && motionReduced(s));
const groupKeys = (g: SwitchGroup) => [...g.items.map((i) => i.key), ...(g.also ?? [])] as (keyof Settings)[];

/* anything in the group off its default (Reset is greyed out otherwise) */
export function groupChanged(g: SwitchGroup, s: Settings) {
  return groupKeys(g).some((k) => JSON.stringify(s[k] ?? DEFAULTS[k]) !== JSON.stringify(DEFAULTS[k]));
}
export function groupReset(g: SwitchGroup): Partial<Settings> {
  return Object.fromEntries(groupKeys(g).map((k) => [k, structuredClone(DEFAULTS[k])])) as Partial<Settings>;
}
/* everything in the group is showing (each switch on its "more" side) */
export function groupAllOn(g: SwitchGroup, s: Settings) {
  return g.items.every((i) => i.solo || i.offOnly || switchValue(s, i.key) !== !!i.invert);
}
/* All on: every switch to its "more" side (masters off). All off: every switch to its "less" side (masters on). */
export function groupAll(g: SwitchGroup, on: boolean): Partial<Settings> {
  return Object.fromEntries(g.items.filter((i) => !i.solo && !(on && i.offOnly)).map((i) => [i.key, on !== !!i.invert])) as Partial<Settings>;
}

/* ---------- what the game draws ---------- */

/* The settings a game or replay draws with: Fast mode turns the costly extras off on top of what you picked (your own
   switches stay as they are, for when you turn it off again). The same object back for the same settings, so a
   "settings changed" check by identity still works. */
const fastCache = new WeakMap<Settings, Settings>();
export function viewSettings(s: Settings): Settings {
  /* Reduce motion (lib/motion.ts): Fewer effects' calm paths and a still backdrop, drawn as if both were on (Settings shows
     them on and greyed out while it is: switchValue, switchDim) */
  const calm = motionReduced(s) && (!s.reduceEffects || !s.plainBackground);
  /* (Fast mode's values are real settings now, set when it's turned on: settings.ts FAST_VALUES; only an account saved
     before that, with Fast mode on and no fastPrev, still gets them forced here) */
  const fast = !!s.fastMode && !s.fastPrev;
  if (!fast && !calm) return s;
  const cache = calm ? calmCache : fastCache;
  let v = cache.get(s);
  if (!v) {
    v = { ...s };
    if (fast) Object.assign(v, { quality: 'low', reduceEffects: true, celebrations: false, popFx: false, spawnFx: false, splats: false, floorGlow: false, mapWallStyles: false, mapBorders: false, othersTrails: false, myTrail: false });
    if (calm) Object.assign(v, { reduceEffects: true, plainBackground: true });
    cache.set(s, v);
  }
  return v;
}
const calmCache = new WeakMap<Settings, Settings>();
/* the switches Reduce motion holds on (viewSettings) */
const CALM_KEYS = new Set<BoolKey>(['reduceEffects', 'plainBackground']);
/* why a switch is held, said under it (no hidden states): Reduce motion's */
/* why a switch can't be changed in the game you're in (shown off, on hover), or undefined */
export const switchLock = (k: BoolKey) => (k === 'respawnTimers' && timersHostOff() ? TIMERS_LOCK_TIP : undefined);
export const switchNote = (k: BoolKey, s: Settings) => (CALM_KEYS.has(k) && motionReduced(s) ? 'On with Reduce motion' : undefined);

const plainAll = (p: PlayerInfo): PlayerInfo => ({ ...p, skin: 'classic', trail: 'none', pop: 'classic', splat: 'classic', spawn: 'classic', celeb: 'confetti', color: undefined, golden: undefined, pet: undefined });

/* A player as you see them, after your switches: Plain other players makes everyone else classic; otherwise skins,
   trails and name colors go one by one. My look turns off your own trail and effects. */
export function seenLook(p: PlayerInfo, mine: boolean, s: Settings): PlayerInfo {
  if (mine) {
    if (s.myTrail !== false && s.myEffects !== false && s.myPet !== false) return p;
    return { ...p, ...(s.myTrail === false ? { trail: 'none' } : {}), ...(s.myEffects === false ? { pop: 'classic', splat: 'classic', spawn: 'classic', celeb: 'confetti' } : {}), ...(s.myPet === false ? { pet: undefined } : {}) };
  }
  if (s.competitive) return plainAll(p);
  const petsOff = othersPetsMode(s) === 'off';
  if (s.othersSkins !== false && s.othersTrails !== false && s.nameColors !== false && !petsOff) return p;
  return { ...p, ...(s.othersSkins === false ? { skin: 'classic', golden: undefined } : {}), ...(s.othersTrails === false ? { trail: 'none' } : {}), ...(s.nameColors === false ? { color: undefined } : {}), ...(petsOff ? { pet: undefined } : {}) };
}
/* which of seenLook's switches are on their "less" side, as one string ('000000' = everyone as they are), so a cached
   player list knows when to rebuild */
export const lookKey = (s: Settings) => [!!s.competitive, s.othersSkins === false, s.othersTrails === false, s.nameColors === false, s.myTrail === false, s.myEffects === false, othersPetsMode(s) === 'off', s.myPet === false].map(Number).join('');

/* effects turned off for everyone (the renderer's fxOff); Fewer effects already covers most of them */
export const fxOff = (s: Settings) => ({ celebrations: s.celebrations === false, pops: s.popFx === false, spawns: s.spawnFx === false, splats: s.splats === false, floor: s.floorGlow === false, tags: s.groundTags === false, floorGrav: s.floorGlowGravity !== true });

/* Settings > Chat > Game chat: a line you don't see. Team only keeps your team's lines, whispers and group chat; Off
   keeps only system lines. Your own lines always show. */
export function chatHidden(mode: Settings['chatShow'], c: { id: number; system?: boolean; toTeam?: boolean; team: number; whisper?: unknown; group?: boolean }, you: number, myTeam: number) {
  if (!mode || mode === 'all' || c.system || c.id === you) return false;
  if (mode === 'off') return true;
  return !(c.toTeam && c.team === myTeam) && !c.whisper && !c.group;
}

/* ---------- what the game tells you ---------- */

/* Notifications (the 'notes' group): a toast or feed line of this kind shows. Lines with no kind always do. */
export type NoteKind = 'flags' | 'pops' | 'pu' | 'joins' | 'fun';
const NOTE_KEY = { flags: 'noteFlags', pops: 'notePops', pu: 'puTips', joins: 'noteJoins', fun: 'noteFun' } as const satisfies Record<NoteKind, BoolKey>;
const noteOn = (s: Settings, k: NoteKind | undefined) => !k || s[NOTE_KEY[k]] !== false;
const eventMsgsOn = (s: Pick<Settings, 'eventMsgs'>, hostOn: boolean) => s.eventMsgs === true || (s.eventMsgs === undefined && hostOn);
/* does this toast show: its kind's switch, and for an event message, Game event messages */
export const toastShown = (s: Settings, kind: NoteKind | undefined, event: boolean, hostOn: boolean) => noteOn(s, kind) && (!event || eventMsgsOn(s, hostOn));
/* What's this on hover (game/whatsThis.ts): the Sandbox's switch in a Sandbox, the other one everywhere else */
export const hoverInfoOn = (s: Settings, sandbox: boolean) => switchValue(s, sandbox ? 'hoverInfoSandbox' : 'hoverInfo');

/* ---------- what the game plays ---------- */

/* each Sound switch and the kind it turns off in game/sound.ts */
const SOUND_KIND = {
  hornsOn: 'horns', announcerOn: 'announcer', rollingOn: 'rolling', hitsOn: 'hits', ticksOn: 'ticks', buttonsOn: 'buttons', crowdOn: 'crowd', portalsOn: 'portals',
  boostsOn: 'boosts', bombsOn: 'bombs', popsOn: 'pops', jumpsOn: 'jumps', powerupsOn: 'powerups', chatSoundOn: 'chat', flagsOn: 'flags',
  emoteSoundOn: 'emotes', funSoundOn: 'fun', waterSoundOn: 'water', hazardSoundOn: 'hazards',
} as const satisfies Partial<Record<BoolKey, string>>;
type SoundKind = (typeof SOUND_KIND)[keyof typeof SOUND_KIND];
export const soundOffFrom = (s: Settings) => Object.fromEntries(Object.entries(SOUND_KIND).map(([k, kind]) => [kind, s[k as BoolKey] === false])) as Record<SoundKind, boolean>;
/* the same as one string, for an effect's dependency list */
export const soundOffKey = (s: Settings) => Object.keys(SOUND_KIND).map((k) => (s[k as BoolKey] === false ? 0 : 1)).join('');
