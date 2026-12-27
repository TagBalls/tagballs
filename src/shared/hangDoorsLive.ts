import { HANGOUTS_LIVE } from './hangoutsLive';

const HANG_DOORS_DEFAULT = true;
const g = globalThis as { __TB_HANG_DOORS?: boolean; process?: { env?: Record<string, string | undefined> } };
export const HANG_DOORS_LIVE: boolean = HANGOUTS_LIVE && (g.__TB_HANG_DOORS ?? (g.process?.env?.TB_HANG_DOORS === '1' ? true : g.process?.env?.TB_HANG_DOORS === '0' ? false : HANG_DOORS_DEFAULT));
