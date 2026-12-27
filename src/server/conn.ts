/* A socket as a room or a co-editing session sees it (room.ts, cowork.ts): a leaf, so a co-editing session (editRoom.ts)
   needs nothing of the room (TS-OFF stage 8) */
export interface Conn {
  send(data: string | Uint8Array): void;
  isOpen(): boolean;
  close(): void;
  /* (optional: the sends inside f leave as one write; roomPerfLive.ts CORK) */
  cork?(f: () => void): void;
  /* a WebTransport session (server/roomTransport.ts), for the bandwidth counts (server/netTally.ts) */
  wt?: boolean;
}
