
/* (scripts/skip-wait-test.ts sets globalThis.TAGBALLS_SKIP_WAIT to test it either way) */
export const SKIP_WAIT_LIVE: boolean = (globalThis as { TAGBALLS_SKIP_WAIT?: boolean }).TAGBALLS_SKIP_WAIT ?? true;
