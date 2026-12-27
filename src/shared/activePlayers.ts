
const ACTIVE_WINDOWS = ['day', 'week', 'month'] as const;
type ActiveWindow = (typeof ACTIVE_WINDOWS)[number];
/* Today is the last 24 h, not the UTC day */
export const ACTIVE_MS: Record<ActiveWindow, number> = { day: 86_400_000, week: 7 * 86_400_000, month: 30 * 86_400_000 };

