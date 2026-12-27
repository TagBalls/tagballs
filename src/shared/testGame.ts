export const TEST_GAME_LINE = 'Test game: nothing saved';
export const testGameEnd = (r: object | null | undefined): boolean => (r as { test?: unknown } | null | undefined)?.test === true;
