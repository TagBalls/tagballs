const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};
export const LEAD_FRAC = env.TB_LEAD_FRAC === '1' ? true : false;
/* the spare the page aims at: the least of the last few seconds' arrivals this far ahead of their tick */
export const LEAD_MARGIN_MS = Number(env.TB_LEAD_MARGIN ?? 10);
/* over how long the least spare is taken (the longer, the rarer a jitter spike it has seen) */
export const LEAD_WINDOW_MS = Number(env.TB_LEAD_WINDOW ?? 8000);
/* and the margin grows by this share of the window's spread (its median less its least): a jittery link keeps more */
export const LEAD_SPREAD = Number(env.TB_LEAD_SPREAD ?? 0.5);
/* trimmed only on a steady link: the window's spread (median less least) under this many ms */
export const LEAD_STEADY_MS = Number(env.TB_LEAD_STEADY ?? 5);
