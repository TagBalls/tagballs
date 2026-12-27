/* Why a player reports a map (server: src/server/mapReports.ts). */
export const MAP_REPORT_REASONS = [
  ['broken', 'Broken or unplayable'],
  ['spawns', 'Wrong spawns or goals'],
  ['portals', 'Portals or gates wrong'],
  ['unfair', 'Unfair or too big'],
  ['suggestion', 'Suggestion'],
  ['other', 'Other'],
] as const;
export type MapReportReason = (typeof MAP_REPORT_REASONS)[number][0];
const MAP_REPORT_LABEL = Object.fromEntries(MAP_REPORT_REASONS) as Record<MapReportReason, string>;
export const isMapReportReason = (r: unknown): r is MapReportReason => typeof r === 'string' && Object.hasOwn(MAP_REPORT_LABEL, r);
export const MAP_REPORT_NOTE_MAX = 300;
