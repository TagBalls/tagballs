
/* leagues: runs player leagues (server/playerLeague/: seasons, teams, schedule, result fixes) */
export type Role = 'mod' | 'maps' | 'wiki' | 'leagues';
export const ROLE_LABEL: Record<Role, string> = { mod: 'Moderator', maps: 'Map editor', wiki: 'Wiki editor', leagues: 'League manager' };
export const isRole = (r: unknown): r is Role => r === 'mod' || r === 'maps' || r === 'wiki' || r === 'leagues';

export type Power = 'maps' | 'moderate' | 'leagues' | 'admin';

/* the role a logged action was done with */
export type LogRole = 'admin' | Role;

/* the signed-in account's own staff state (GET /api/me) */
export interface StaffMe {
  roles: Role[];
  can: Power[];
  wiki?: boolean;
}

export type LogTargetKind = 'user' | 'map' | 'room' | 'call' | 'site' | 'group' | 'community' | 'clan';

/* player leagues' staff actions (server/playerLeague/): done with the leagues power */
const LEAGUE_ACTIONS = ['league captain',
  'league draft release'] as const;
export const LOG_TYPE_ACTIONS: Record<string, readonly string[]> = {
  moderation: ['mute', 'unmute', 'ban', 'unban', 'kick', 'delete chat', 'delete comment', 'remove replay', 'clear bio', 
    'forum move', 'auto mute', 
    'community chat delete', 'community post delete'],
  maps: ['rotation', 'hide', 'unhide', 'pick', 'unpick', 'delete map', 'edit map', 'revert map', 'restore map', 'promote map', 'take down map', 'map author', 'test on', 'test off', 'test added', 'test ended', 'hot veto', 'hot unveto', 'map credit', 'switch map'],
  games: ['switch map', 'room settings', 'skip game', 'restart game', 'end game', 'to spectators', 'switch team', 'take host', 'pause game', 'resume game', 'room bots', 'start game', 'close room', ],
  groups: ['group join', 'group rename', 'group kick', 'group settings', 'group lead', 'group move', 'group disband', 'group back'],
  leagues: LEAGUE_ACTIONS,
};

export type RoomPower = 'map' | 'settings' | 'skip' | 'restart' | 'end' | 'kick' | 'mute' | 'ban' | 'spec' | 'swap' | 'host' | 'pause' | 'resume' | 'bots' | 'start' | 'close';
export const ROOM_POWER: Record<RoomPower, Power> = {
  map: 'admin', settings: 'admin', skip: 'admin', restart: 'admin', swap: 'admin', host: 'admin',
  pause: 'admin', resume: 'admin', bots: 'admin', start: 'admin', close: 'admin',
  end: 'moderate', kick: 'moderate', mute: 'moderate', ban: 'moderate', spec: 'moderate',
};
/* the staff log's name for each room control (kick, mute and ban log as themselves) */
export const ROOM_LOG_ACTION: Partial<Record<RoomPower, string>> = {
  map: 'switch map', settings: 'room settings', skip: 'skip game', restart: 'restart game', end: 'end game', spec: 'to spectators', swap: 'switch team', host: 'take host',
  pause: 'pause game', resume: 'resume game', bots: 'room bots', start: 'start game', close: 'close room',
};
/* the in-game staff message (protocol.ts { t: 'staff' }); bots: on or off at once; close: everyone out, the room gone */
export type RoomStaffMove = 'skip' | 'restart' | 'end' | 'spec' | 'swap' | 'host' | 'bots' | 'close';

/* mutes and temporary bans moderators can give */
export const MUTE_MINUTES = [10, 60, 1440] as const;
export const BAN_DAYS = [1, 7, 30] as const;
export const minutesLabel = (m: number) => (m < 60 ? `${m} min` : `${m / 60} h`);
export const daysLabel = (d: number) => `${d} ${d === 1 ? 'day' : 'days'}`;
export const REASON_MAX = 140;

/* cheating calls: one per player per game, a few a day */
export const CALLS_PER_DAY = 10; /* example value */
export const CALL_NOTE_MAX = 200;

