export const botQuietNow = (ended: boolean, p: { bot?: unknown } | null | undefined): boolean => ended && !!p?.bot;
