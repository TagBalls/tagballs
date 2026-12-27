export const LAST300 = 300;
const LAST300_LINES = ['casual', 'ranked'] as const;
export type Last300Line = (typeof LAST300_LINES)[number];
export const isLast300Line = (v: unknown): v is Last300Line => (LAST300_LINES as readonly unknown[]).includes(v);
