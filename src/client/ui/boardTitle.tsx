/* Board titles (shared/boardTitles.ts): Offense master, Defense god or O/D god for the week after topping the Leaders
   boards. In a game, a short tag by the name (the Tab list, chat); on the player card, the full title. */
import { BOARD_TITLE_TAG, BOARD_TITLE_TEXT, boardTitleWhy, isBoardTitle } from '../../shared/boardTitles';
import './boardTitle.css';

export function BoardTitleMark({ t, full }: { t?: string | null; full?: boolean }) {
  if (!isBoardTitle(t)) return null;
  return (
    <span className={`board-title bt-${t}${full ? ' full' : ''}`} title={boardTitleWhy(t)} aria-label={BOARD_TITLE_TEXT[t]} data-testid="board-title">
      {full ? BOARD_TITLE_TEXT[t] : BOARD_TITLE_TAG[t]}
    </span>
  );
}
