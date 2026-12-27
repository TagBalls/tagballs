import type { HostHealth } from './hostPick';
import { rustChoose, type RustProc, type RustSent } from './rustRooms';
import type { PlaceGate } from '../shared/capacity';

/* the feature a process names in /healthz when it takes part (server-rs net.rs FEATS) */
const BACKUP_MOVE_FEAT = 'room-handoff';
/* a room tried (moved or not) isn't tried again for this long: at its next game's countdown, not every report */
export const MOVE_REST_MS = 60_000;
/* reports from a room's old Backup process after it moved are ignored this long (a report in flight would put the name
   back there) */
export const MOVED_KEEP_MS = 60_000;

interface MoveRoom {
  id: string;
  backup?: boolean;
  rust?: boolean;
  custom: boolean;
  code?: string | null;
  humans: number;
  phase: string;
}
/* a custom game's code (hostTicket.ts: a room named by it is a custom game, cup match or scrim) */
const isCode = (s: string) => /^[a-z0-9]{3,12}$/.test(s);
/* a custom game by its code (its id is the code; an unlisted one's entry has no code of its own, worker.ts report) */
const movePrivate = (e: MoveRoom) => e.custom && isCode(e.id) && (!e.code || e.code === e.id);
/* may this room move now (the boundary and the kind of room; where to is moveTarget's, a custom game's kind is
   privateStays'). `live`: the one off switch (shared/backupMoveLive.ts); off, nothing is ever asked of a room */
export function moveNow(e: MoveRoom | undefined, live = false): boolean {
  if (!live || !e || !e.backup || !e.rust || !(e.humans > 0) || (e.phase !== 'countdown' && e.phase !== 'warmup')) return false;
  return e.custom ? movePrivate(e) : !e.code && e.id.startsWith('pub-');
}
/* why a custom game stays where it is (World's side of the kinds the move carries), or null: its setup row
   (room_configs) and its kind (worker.ts customKindOf), against RUST_ROOMS' kinds */
export function privateStays(row: { playtest?: unknown; endless?: unknown; hangout?: unknown; challenge?: unknown; runs?: string | null } | undefined, kind: string, kinds: readonly string[]): string | null {
  if (!row) return 'its setup is gone';
  if (kind === 'cup' || kind === 'scrim') return `a ${kind === 'cup' ? 'cup match' : 'scrim'} keeps its match where it started`;
  if (row.hangout) return 'a Hangout room or place keeps its own state';
  if (row.playtest) return 'a playtest keeps its session';
  if (row.endless) return 'an Endless run keeps its run';
  if (row.challenge) return 'a champion challenge keeps its run';
  if (row.runs === 'cloud') return 'its host picked Backup';
  if (!kinds.includes('custom')) return 'RUST_ROOMS kinds does not name custom';
  return null;
}
/* the Dedicated process to move it to, or why none: the gate of a new room (line, protocol, not draining, room for one
   more room, `keep` rooms left: a custom game's CUSTOM_KEEP) with room-handoff and every feature its Backup process
   names (and `need`: a custom game whose lock holds, room-lock, roomLock.ts) */
/* (gate: CAPACITY_WEIGHTED on, the server's weighted gate as for any new room, rustRooms.ts rustChoose) */
export function moveTarget(src: HostHealth | undefined, cands: { p: RustProc; h: HostHealth }[], proto: number, sent: RustSent, keep?: number, need: readonly string[] = [], gate?: (p: RustProc, h: HostHealth) => PlaceGate | null): { p: RustProc; h: HostHealth } | { why: string } {
  if (!src?.feats?.includes(BACKUP_MOVE_FEAT)) return { why: `its Backup process does not name ${BACKUP_MOVE_FEAT}` };
  if (!cands.length) return { why: 'no Dedicated process plays its line there' };
  const feats = [...new Set([BACKUP_MOVE_FEAT, ...(src.feats ?? []), ...need])];
  return rustChoose(cands, proto, sent, { feats, ...(keep ? { keep } : {}), ...(gate ? { gate } : {}) });
}

/* a host call's answer: its JSON, or null (no answer, refused, an error) */
type MoveCall = (base: string, path: 'handoff' | 'carry' | 'handoff-go' | 'handoff-cancel', body?: string) => Promise<Record<string, unknown> | null>;
/* the move itself, from the Backup process `src` to the Dedicated process `dst`; repoint puts the room's name on dst,
   restore puts it back */
export async function moveRoom(o: { call: MoveCall; src: string; dst: string; repoint: () => void; restore: () => void }): Promise<{ moved: boolean; why: string }> {
  const give = await o.call(o.src, 'handoff').catch(() => null);
  const cp = typeof give?.cp === 'string' ? give.cp : null;
  if (!cp) return { moved: false, why: typeof give?.refused === 'string' ? `it said ${give.refused}` : 'no checkpoint' };
  const took = await o.call(o.dst, 'carry', cp).catch(() => null);
  if (took?.ok !== true) {
    await o.call(o.src, 'handoff-cancel').catch(() => null);
    return { moved: false, why: `the Dedicated process did not take it (${typeof took?.refused === 'string' ? took.refused : 'no answer'})` };
  }
  o.repoint();
  const go = await o.call(o.src, 'handoff-go').catch(() => null);
  if (go?.closing !== true) {
    o.restore();
    await o.call(o.src, 'handoff-cancel').catch(() => null);
    return { moved: false, why: go ? 'its hold ran out' : 'the go had no answer' };
  }
  return { moved: true, why: 'moved' };
}
