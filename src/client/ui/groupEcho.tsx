/* The group's game lines in the group's chat views (lib/groupGameLines.ts, lib/groupGameMerge.ts): ui/chatPanel.tsx
   GroupTab and pages/Group.tsx GroupChat. Each is tagged GAME (TEAM for a team line), as the game's box tags the
   group's lines GROUP. Hidden as the game's own box hides them: someone you ignore or blocked (lib/ignore.ts), and
   Settings' Game chat (Team only, Off). An account under 13 sees none. */
import { useSettings } from '../lib/settings';
import { useMe } from '../lib/me';
import { isHiddenUser, useIgnores } from '../lib/ignore';
import { useGroupEchoes } from '../lib/groupGameLines';
import { echoShown, mergeGroupChat, type GameEcho, type GroupItem } from '../lib/groupGameMerge';
import type { GroupChatLine } from '../lib/group';
import { PlayerName } from './social';
import { ChatText } from './groupEmbed';
import './groupEcho.css';

/* the group's lines (already filtered by the view) with the game's, in time order; `stick`: a number that grows with
   every new line of either kind (ui/stickBottom.ts) */
export function useGroupChatItems<L extends GroupChatLine>(lines: readonly L[]): { items: GroupItem<L>[]; stick: number } {
  const s = useSettings();
  useIgnores();
  const ec = useGroupEchoes();
  const kid = !!useMe()?.kid;
  const echoes = ec.list.filter((e) => !isHiddenUser(e.user) && echoShown(e, s.chatShow, kid));
  return { items: mergeGroupChat(lines, echoes), stick: (lines[lines.length - 1]?.id ?? 0) + ec.added };
}

export function EchoLine({ e, className }: { e: GameEcho; className: string }) {
  return (
    <div className={`${className} echo-line`} data-testid="group-game-line">
      <span className="echo-tag">{e.toTeam ? 'TEAM' : 'GAME'}</span>
      {e.user ? <PlayerName player={{ name: e.name, user: e.user }} className="chat-name" /> : <span className="chat-name">{e.name}</span>}
      <span className="chat-text"><ChatText text={e.text} /></span>
    </div>
  );
}
