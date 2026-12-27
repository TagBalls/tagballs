const TWO_SEATS_DEFAULT = true;
const g = globalThis as { __TB_TWO_SEATS?: boolean };
export const TWO_SEATS_LIVE: boolean = g.__TB_TWO_SEATS ?? TWO_SEATS_DEFAULT;
