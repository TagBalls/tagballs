/* types for scripts/gen-feats.mjs (the site's feat names, generated from server-rs/src/feats.rs) */
export const FEATS_RS: string;
export const FEATS_TS: string;
export function readFeatsRs(src?: string): { feats: string[]; named: Record<string, string> };
export function featsTs(r?: { feats: string[]; named: Record<string, string> }): string;
