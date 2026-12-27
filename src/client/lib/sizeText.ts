/* A stored size in a line (room for maps, server/mapRoom.ts): MB with one decimal under 10 MB, KB under 1 MB. */
export const sizeText = (b: number) => (b >= 1_000_000 ? `${(b / 1_000_000).toFixed(b >= 10_000_000 ? 0 : 1)} MB` : `${Math.max(1, Math.round(b / 1000))} KB`);
