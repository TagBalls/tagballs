/* Shared replays (public links like /r/<id>): what the server (src/server/replayShares.ts) and the client share. */
import type { MapMode } from './map';

/* The switch. Off: no Share buttons or Shared list, /r/<id> says it isn't available, and the server refuses every
   shared-replays call. For local testing while off, the server also turns on when World's site_settings has
   replay-sharing = on, and a dev build (Vite) when localStorage has tagballs-replay-sharing = 1. */
export const REPLAY_SHARING = true;
export const SHARING_OFF_MSG = 'Sharing replays isn’t available yet.';

/* the newest .tbreplay format the server accepts (client/game/replay.ts REPLAY_VERSION, shared/replayFrame.ts) */
export const SHARE_REPLAY_VERSION = 2;

export const SHARE_MAX_BYTES = 3_200_000;
export const SHARES_MAX = 50;
export const SHARES_MAX_PLUS = 200;

/* ids are 12 characters of the file's SHA-256, base64url: the same file always gets the same link */
export const SHARE_ID_RE = /^[A-Za-z0-9_-]{12}$/;
export const sharePath = (id: string) => `/r/${id}`;

export interface SharedReplayInfo {
  id: string;
  mapId: string;
  mapName: string;
  mode: MapMode;
  gravity: boolean;
  /* when the match started (ms) and how long it ran (ticks) */
  date: number;
  ticks: number;
  score: [number, number];
  players: { name: string; team: number; bot: boolean }[];
  /* bytes */
  size: number;
  /* when it was shared (ms) */
  created: number;
  views: number;
  /* who shared it (null once their account is gone) */
  by: { name: string; displayName: string | null } | null;
}
