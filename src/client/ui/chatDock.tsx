import { dockClose, DOCK_SHOWN, fc, keepable, keepChat, keptTabs, KEPT_MAX, useDock, type DockTab } from '../lib/chatDock';
import { closeChat } from '../lib/chatClosed';
import { useChatUnread } from '../lib/chatUnread';
import { useEditorChat } from '../lib/editorChat';
import { useGroup } from '../lib/group';
import { useSettings } from '../lib/settings';
import { useFriends, useSocial } from '../lib/social';
import { groupTitle } from '../../shared/groups';
import { PlayerAvatar } from './avatar';
import { IconPin, IconUsers, IconX } from './icons';
import './chatDock.css';

/* The stack's bubbles now, for ChatBubble (ui/playFrame.tsx: where the panel opens) and ChatStack (drawing them).
   openKey: the chat the panel shows now (its bubble is lit, no count); playing: a game is being played on this page */
export function useChatStack(openKey: string | null, playing: boolean) {
  const tabs = useDock();
  const s = useSettings();
  const u = useChatUnread();
  const g = useGroup();
  const editor = useEditorChat();
  const friends = useFriends();
  const { poll, viewing } = useSocial();
  /* chats with a few friends: titles and faces as lib/friendChats.ts left them in `fc` (a new list redraws: dockPoke) */
  const fl = fc.list;
  /* (a group you left, an editing session that ended, a chat you left: not shown) */
  const live = (t: DockTab) => {
    const a = t.aim;
    return a.kind === 'group' ? !!g.code : a.kind === 'editor' ? !!editor : a.kind === 'fchat' ? !fl || fl.some((c) => c.id === a.id) : a.kind === 'dm';
  };
  const kept = keptTabs(s).filter(live);
  const keptSet = new Set(kept.map((t) => t.key));
  const rest = tabs.filter((t) => live(t) && !keptSet.has(t.key));
  const friendOf = (name: string) => friends?.friends.find((x) => x.name.toLowerCase() === name.toLowerCase());
  const count = (t: DockTab) => {
    if (t.key === openKey) return 0;
    const a = t.aim;
    if (a.kind === 'dm') return a.name.toLowerCase() === viewing?.toLowerCase() ? 0 : (poll?.messages ?? []).filter((m) => m.from.name.toLowerCase() === a.name.toLowerCase()).length;
    if (a.kind === 'fchat') return fc.counts[a.id] ?? 0;
    return a.kind === 'group' ? u.group : u.editor;
  };
  const off = playing && s.gameBubbles === false;
  /* in a game: the kept ones and those with new messages (and the one open in the panel); else all, the oldest past
     DOCK_SHOWN folding into "+N". Kept ones next to the chat button (the end of the list), the others above them. */
  const others = off ? [] : playing ? rest.filter((t) => t.key === openKey || count(t) > 0) : rest;
  const room = Math.max(0, DOCK_SHOWN - kept.length);
  const above = room ? others.slice(-room) : [];
  const shown = off ? [] : [...above, ...kept];
  const folded = playing ? 0 : others.length - above.length;
  const fchatOf = (id: number) => fl?.find((c) => c.id === id);
  return { shown, folded, keptSet, count, friendOf, fchatOf, keepFull: kept.length >= KEPT_MAX };
}
type ChatStackState = ReturnType<typeof useChatStack>;

/* st: useChatStack's answer; openKey: the chat the panel shows now (its bubble is lit); onPick: a bubble clicked;
   onMore: "+N" (the Chat list) */
export function ChatStack({ st, openKey, onPick, onMore }: { st: ChatStackState; openKey: string | null; onPick: (t: DockTab) => void; onMore: () => void }) {
  const g = useGroup();
  const { shown, folded, keptSet, count, friendOf, fchatOf, keepFull } = st;
  if (!shown.length && !folded) return null;
  const title = (t: DockTab) => {
    const a = t.aim;
    if (a.kind === 'dm') return friendOf(a.name)?.displayName || t.who?.displayName || a.name;
    if (a.kind === 'group') return groupTitle(g.view?.name, g.view?.members.find((m) => m.id === g.view?.leader)?.name, 'Group');
    if (a.kind === 'fchat') return fchatOf(a.id)?.t ?? 'Chat';
    return 'Editor';
  };
  const face = (t: DockTab) => {
    const a = t.aim;
    if (a.kind === 'dm') {
      const f = friendOf(a.name);
      const w = { ...t.who, ...(f ? { displayName: f.displayName, flair: f.flair, av: f.av } : {}) };
      return <PlayerAvatar name={w.displayName || a.name} av={w.av} flair={w.flair} size={36} className="fill" />;
    }
    if (a.kind === 'fchat') {
      /* two stacked faces: the first two members */
      const m = fchatOf(a.id)?.m ?? [];
      return m.length ? (
        <span className="cdock-two" aria-hidden>
          {m.map((x) => <PlayerAvatar key={x.name} name={x.displayName || x.name} av={x.av} flair={x.flair} size={24} />)}
        </span>
      ) : <IconUsers size={17} />;
    }
    return a.kind === 'group' ? <IconUsers size={17} /> : <b>E</b>;
  };
  const ring = (t: DockTab) => (t.aim.kind === 'group' ? 'ring-group' : t.aim.kind === 'editor' ? 'ring-editor' : t.aim.kind === 'fchat' ? 'ring-fchat' : '');
  const close = (t: DockTab) => {
    dockClose(t.key);
    closeChat(t.aim.kind === 'group' ? `group:${g.code ?? ''}` : t.key);
  };
  return (
    <div className="cdock" data-testid="chat-dock" role="list" aria-label="Active chats">
      {folded > 0 && (
        <button type="button" className="cdock-bub cdock-more" data-testid="dock-more" title={`${folded} more: all chats`} aria-label={`${folded} more chats`} onMouseDown={(e) => e.preventDefault()} onClick={onMore}>+{folded}</button>
      )}
      {shown.map((t) => {
        const n = count(t);
        const on = t.key === openKey;
        const kept = keptSet.has(t.key);
        return (
          <div key={t.key} className={`cdock-item${on ? ' open' : ''}${kept ? ' kept' : ''}`} role="listitem" data-dock={t.key} data-kept={kept ? '1' : undefined}>
            <button type="button" className={`cdock-bub ${ring(t)}`} data-testid="dock-tab" title={title(t)} aria-label={`${title(t)}${n ? `, ${n} unread` : ''}`} aria-pressed={on} onMouseDown={(e) => e.preventDefault()} onClick={() => onPick(t)}>
              {face(t)}
            </button>
            {n > 0 && <span className="count-badge" data-testid="dock-unread">{n > 99 ? '99+' : n}</span>}
            {/* a friend's presence (ui/chatPanel.tsx PresenceDot): online, in a game or offline */}
            {(() => {
              const p = t.aim.kind === 'dm' ? friendOf(t.aim.name)?.presence : undefined;
              const word = p ? (p.state === 'game' ? 'In a game' : p.state === 'site' ? 'Online' : 'Offline') : '';
              return p ? <span className={`pdot p-${p.state}`} role="img" aria-label={word} title={word} data-testid="presence-dot" data-state={p.state} /> : null;
            })()}
            <span className="cdock-name" aria-hidden>{title(t)}</span>
            {/* Keep open: shown while kept (its pin), else on hover; past KEPT_MAX it says so */}
            {keepable(t.aim) && (
              <button type="button" className="cdock-keep" data-testid="dock-keep" aria-pressed={kept} disabled={!kept && keepFull} aria-label={`Keep open: ${title(t)}`} title={!kept && keepFull ? `Keep open (${KEPT_MAX} at most)` : 'Keep open'} onMouseDown={(e) => e.preventDefault()} onClick={() => keepChat(t.key, !kept, t.who)}><IconPin size={10} /></button>
            )}
            <button type="button" className="cdock-x" data-testid="dock-close" aria-label={`Close chat with ${title(t)}`} title="Close" onMouseDown={(e) => e.preventDefault()} onClick={() => close(t)}><IconX size={10} /></button>
          </div>
        );
      })}
    </div>
  );
}
