export const recordsRoom = (room: { private: boolean; mode?: string; tickRate?: number; keysAhead?: boolean; exp?: string } | null | undefined, inTab: boolean, s: { recordPrivate?: boolean }) => room?.mode !== 'hang' && !isTestRoom(room) && (!room?.private || inTab || s.recordPrivate !== false);

export const NO_TEST_REPLAYS = 'No replays of test rooms.';
export function isTestRoom(room: { tickRate?: number; keysAhead?: boolean; exp?: string } | null | undefined): boolean {
  return (room?.tickRate ?? 60) !== 60 || !!room?.keysAhead || !!room?.exp;
}

