/* The Rust test room: one tb-rooms process on a Dedicated server,
   reached only through a marked link, /play?rust=1 for staff or /play?rust=<invite code>. Every join of that page
   carries the marker and goes there or says why; nothing else ever sends a player there. Its games are unrated and
   count for nothing. Shared by the page (game/joinUrl.ts, Play.tsx) and the site Worker (server/rustTest.ts). */

/* the page's marker, in its address and on each join's socket */
export const RUST_PARAM = 'rust';
/* the marker's value: '1', or the invite code (letters and digits) */
export function rustMarkOf(search: string): string | null {
  const v = new URLSearchParams(search).get(RUST_PARAM);
  return v && /^[a-z0-9]{1,32}$/i.test(v) ? v : null;
}

/* its rooms' names: pub-<region>-rust-<id>, a line no other room has (World names them, worker.ts rust-join) */
const RUST_ROOM = /^pub-[a-z]+-rust-[a-z0-9]{1,40}$/;
export const isRustRoom = (name: string | null | undefined): boolean => !!name && RUST_ROOM.test(name);
export const rustRoomRegion = (name: string | null | undefined): string | null => (isRustRoom(name) ? name!.split('-')[1] : null);

/* the corner readout's third word, only ever shown there ("US West · Rust test"), and the note under it */
export const RUST_LABEL = 'Rust test';
/* the page's words when a marked link can't go there (game/joinWait.tsx): never a normal game without saying so */
export const RUST_UNAVAILABLE = 'Rust test room unavailable';
export const RUST_PLAY_NORMAL = 'Play a normal game';
export const RUST_NOT_HERE = 'This is a normal game, not the Rust test room.';
export const rustShown = (roomId: string | null | undefined): boolean => isRustRoom(roomId);
export const RUST_NOTE_TITLE = 'Rust test room';
export const RUST_NOTE = 'A test server. Games here do not count.';

/* what the page is told when it can't go there (never a normal game under the marker) */
export const RUST_MSG = {
  off: 'The Rust test room is off.',
  invite: 'The Rust test room needs an invite link.',
  down: 'The Rust test room is down.',
  full: 'The Rust test room is full.',
  proto: 'The Rust test room runs another version.',
  unreached: 'Couldn’t reach the Rust test room.',
  /* a test room asked for by name without the marker (a friend's game, an old link) */
  marker: 'That game is a test room. Open its link to join.',
} as const;
