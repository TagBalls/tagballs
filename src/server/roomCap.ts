/* MAX_ROOMS was set when every room ran on Cloudflare and each one was billed there; it still guards that bill, for the
   rooms on the Backup path (`cloud`: rooms on a Backup place, Cloudflare Containers; every placement path asks it
   before a place and again where it writes the room, worker.ts backupRoom, and nothing a server says raises it). Rooms on
   Dedicated servers cost nothing per room and each process already refuses past its own limit (RUST_MAX_ROOMS, its
   /healthz `max`), so the ceiling adds what the Dedicated processes say they hold, each at most PROC_ROOMS_MAX (`dedicated`, world-scale-01: with
   1,000 counting every room, ten busy processes of 104 rooms reached it and World refused new public games while the
   servers had room). WORLD_MAX_ROOMS is World's own safety cap (default 20,000): its directory is memory (about 1 KB a
   room of a Durable Object's 128 MB) and each join and report reads it. With no Dedicated process answering the
   ceiling is MAX_ROOMS, as before. */
const DEFAULT_MAX_ROOMS = 150;
const PRIVATE_SHARE = 0.6;
const DEFAULT_WORLD_MAX_ROOMS = 20_000;
/* the most rooms one Dedicated process or box is believed to hold, whatever its /healthz `max` says (a process holds 104
   today, 8 a vCPU: 1,024 is a 128-vCPU machine): what one server adds to the ceiling, and what its reports may put in
   World's directory (worker.ts reportOne), so a wrong or lying answer raises neither past it */
export const PROC_ROOMS_MAX = 1024;
/* World's own cap on rooms (WORLD_MAX_ROOMS): the ceiling's top and what reports may hold in the directory */
export const worldMaxRooms = (v?: string) => count(v, DEFAULT_WORLD_MAX_ROOMS);
/* the rooms one server's reports may hold in World's directory: its /healthz max and a quarter more plus 16 (rooms
   between a close and its gone report), never past PROC_ROOMS_MAX, which is also the limit before any answer */
export const procRoomLimit = (max: number | null) => (max === null || !Number.isFinite(max) ? PROC_ROOMS_MAX : Math.min(PROC_ROOMS_MAX, Math.ceil(Math.max(0, max) * 1.25) + 16));

interface RoomCap {
  max: number;
  privateMax: number;
  /* rooms the Backup path may hold at once (MAX_ROOMS) */
  cloud: number;
}

const count = (v: string | undefined, dflt: number) => Math.max(1, Math.floor(Number(v ?? dflt) || dflt));

export function roomCap(maxVar?: string, shareVar?: string, more?: { dedicated?: number; safety?: string }): RoomCap {
  const cloud = count(maxVar, DEFAULT_MAX_ROOMS);
  const dedicated = Math.max(0, Math.floor(more?.dedicated ?? 0) || 0);
  const max = Math.min(worldMaxRooms(more?.safety), cloud + dedicated);
  const n = Number(shareVar);
  const share = shareVar !== undefined && shareVar !== '' && Number.isFinite(n) && n >= 0 && n <= 1 ? n : PRIVATE_SHARE;
  return { max, privateMax: Math.floor(max * share), cloud };
}

/* the same from counts (World's directory keeps them, roomDir.ts) */
export function roomFitsN(rooms: number, custom: number, cap: RoomCap, kind: 'public' | 'private'): boolean {
  if (rooms >= cap.max) return false;
  return kind !== 'private' || custom < cap.privateMax;
}
