
export type BoardTitle = 'o' | 'd' | 'od';

/* the fewest ranked players on a board that week (a sum above 0 there) for its #1 to get a title */
export const BOARD_TITLE_MIN = 8;
/* the account's choice (Settings showTitle; missing = shown) */
export const titleShown = (settings: { showTitle?: unknown } | null | undefined) => settings?.showTitle !== false;

/* the Leaders boards each side reads (db.ts LEADER_STATS) */
export const OFFENSE_BOARDS = ['captures', 'hold'] as const;
export const DEFENSE_BOARDS = ['returns', 'prevent'] as const;

export const BOARD_TITLE_TEXT: Record<BoardTitle, string> = { o: 'Offense master', d: 'Defense god', od: 'O/D god' };
/* the short tag beside a name in a game (the Tab list, chat) */
export const BOARD_TITLE_TAG: Record<BoardTitle, string> = { o: 'OFF', d: 'DEF', od: 'O/D' };

export const isBoardTitle = (v: unknown): v is BoardTitle => v === 'o' || v === 'd' || v === 'od';

/* a player's title from where they topped the boards */
export function boardTitle(offense: boolean, defense: boolean): BoardTitle | null {
  return offense && defense ? 'od' : offense ? 'o' : defense ? 'd' : null;
}

/* the tooltip: what it is and why */
export function boardTitleWhy(t: BoardTitle): string {
  const what = t === 'od' ? 'Top of an offense and a defense board' : t === 'o' ? 'Top of the Caps or Hold board' : 'Top of the Returns or Prevent board';
  return `${BOARD_TITLE_TEXT[t]}: ${what} last week`;
}
