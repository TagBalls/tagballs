/* What goes as a datagram on a lossy link (WebTransport, server/roomTransport.ts and client/game/wtSocket.ts; the feel
   audit's 'dg' link, scripts/feel/sim.ts): snapshots that fit one whole (BIN_SNAPSHOT 2, BIN_SNAP_D 4; never split: a
   bigger one, a key frame of a big room, goes on the stream) and the page's inputs and acknowledgements (classic,
   short, bundles and acks: shared/inputBundle.ts), which are small. Everything else needs to arrive, in order. */
const asU8 = (d: unknown) => (d instanceof ArrayBuffer ? new Uint8Array(d) : d instanceof Uint8Array ? d : null);
export function isUpDatagram(d: unknown) {
  const u = asU8(d);
  return !!u && u.length <= 64 && (u[0] === 1 || (u[0] & 0xfc) === 0x10 || (u[0] & 0xfe) === 0x20 || u[0] === 0x22);
}
