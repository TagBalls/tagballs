import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKey, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useClickAway } from '../lib/clickAway';
import { api } from '../lib/api';
import { useMe } from '../lib/me';
import { friendAction, loadFriendsIfOlder, FRIENDS_POLL_MS, MESSAGES_SAFETY_MS, useFriends, useSocial } from '../lib/social';
import { isHiddenUser, setIgnored, useIgnores } from '../lib/ignore';
import { EchoLine, useGroupChatItems } from './groupEcho';
import { closeChat, dmKey, isClosed, reopenChat, useClosedChats } from '../lib/chatClosed';
import { Link } from './bits';
import { makeGroup, pollGroup, sendGroupChat, useGroup } from '../lib/group';
import { getSettings } from '../lib/settings';
import { useChatLook, useChatUnread } from '../lib/chatUnread';
import { useEditorChat } from '../lib/editorChat';
import { dockAdd, dockClose, dockKey, keepable, keepChat, keptKeys, KEPT_MAX, type DockAim } from '../lib/chatDock';
import { Clean } from '../lib/cleanText';
import { ChatFilters } from './chatFilters';
import { groupTitle } from '../../shared/groups';
import type { Conversation, Friend, Presence } from '../../shared/social';
import { Avatar, IconSend, InviteFriends, PlayerName, Thread, deleteConversation, friendJoin, friendWhere, note, removeFriend, shown as shownName } from './social';
import { setSettings, useSettings } from '../lib/settings';
import { confirmUi } from './confirmUi';
import { ChatText } from './groupEmbed';
import { openFeedback } from '../lib/feedback';
import { FEEDBACK_LIVE } from '../../shared/feedbackLive';
import { useChatStick } from './stickBottom';
import { MemberSpeakingMark } from './voiceMark';
import { IconChat, IconLock, IconOut, IconPin, IconPlus, IconSound, IconSoundOff, IconTrash, IconUser, IconUsers, IconX } from './icons';
import { fcCounts, fchatMuted, leaveFchat, loadFchats, setFchatMuted, useFchatMuted, useFchats } from '../lib/friendChats';
import { fchatTitle, type FChatSummary } from '../../shared/friendChats';
/* the friend picker and a chat's lines (ui/friendChat.tsx): their own chunk, asked for when the panel is first shown,
   not with this one */
const loadFChatUi = () => import('./friendChat');
const FChatPicker = lazy(() => loadFChatUi().then((m) => ({ default: m.FChatPicker })));
const FChatThread = lazy(() => loadFChatUi().then((m) => ({ default: m.FChatThread })));
const FChatWait = () => <div className="cp-empty muted">Loading</div>;

/* a row that is a button: Enter or Space on the row itself (not a button inside it) presses it, as on a real button (a11y) */
const rowKey = (e: { key: string; target: EventTarget; currentTarget: EventTarget; preventDefault: () => void }) => {
  if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return false;
  e.preventDefault();
  return true;
};

/* what the panel shows: the list, or one conversation */
export type ChatView = { kind: 'list' } | Exclude<DockAim, { kind: 'game' }>;

const ago = (t: number) => {
  const s = (Date.now() - t) / 1000;
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
};
const IconBack = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M15 5l-7 7 7 7" /></svg>
);
const IconMin = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden><path d="M6 17h12" /></svg>
);

const PRESENCE_WORD: Record<Presence['state'], string> = { site: 'Available', game: 'In a game', offline: 'Offline' };
/* what a friend's state reads (Unavailable over Available and In a game) and its dot's class */
const presenceWord = (p: Presence) => (p.state !== 'offline' && p.busy ? 'Unavailable' : PRESENCE_WORD[p.state]);
const presenceKind = (p: Presence) => (p.state !== 'offline' && p.busy ? 'busy' : p.state);
export function PresenceDot({ p }: { p?: Presence | null }) {
  if (!p) return null;
  return <span className={`pdot p-${presenceKind(p)}`} role="img" aria-label={presenceWord(p)} title={presenceWord(p)} data-testid="presence-dot" data-state={presenceKind(p)} />;
}
/* the word beside a name: Available, Unavailable, In a game, Offline (the dot is on the face) */
function PresenceWord({ p }: { p?: Presence | null }) {
  if (!p) return null;
  return <span className={`cp-state s-${presenceKind(p)}`} data-testid="presence-word">{presenceWord(p)}</span>;
}

/* A friend in a game: one small button, Join with a free seat or Spectate with room to watch, as the server decides
   (server/social.ts presenceOf); none for a private game. (A friend in a group anyone may join: Join, as before.) A
   seated player in a game is asked before leaving it, as any way out. Its own click, never the row's. */
function PresenceGo({ f }: { f?: Friend | null }) {
  const [err, setErr] = useState('');
  if (!f || f.presence.state === 'offline') return null;
  const j = friendJoin(f);
  if (!j) return null;
  return (
    <span className="cp-go" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      <button type="button" className="btn sm ghost" data-testid="friend-join" onMouseDown={(e) => e.preventDefault()} onClick={() => void j.go().then((e) => e && setErr(e))}>{j.label}</button>
      {err && <span className="friend-go-err">{err}</span>}
    </span>
  );
}

function Availability() {
  const s = useSettings();
  const visible = s.showOnline !== false;
  const busy = visible && s.chatBusy === true;
  const cur = !visible ? 'invisible' : busy ? 'busy' : 'site';
  const word = !visible ? 'Invisible' : busy ? 'Unavailable' : 'Available';
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  /* a click outside it, anywhere in the chat included (lib/clickAway.ts); Esc closes this menu, not the chat under it */
  useClickAway(open, () => [box.current], () => setOpen(false), '[role="alertdialog"], .pcard, .toast, .toasts');
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      e.preventDefault();
      setOpen(false);
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [open]);
  const pick = (to: 'site' | 'busy' | 'invisible') => {
    setOpen(false);
    setSettings(to === 'invisible' ? { showOnline: false } : { showOnline: true, chatBusy: to === 'busy' });
  };
  return (
    <div className="cp-avail" ref={box}>
      <button type="button" className={`cp-avail-btn${visible ? '' : ' invisible'}`} data-testid="chat-availability" data-state={cur} aria-haspopup="menu" aria-expanded={open} aria-label={`Your status: ${word}`} title="What friends see" onClick={() => setOpen((o) => !o)}>
        <span className={`pdot p-${cur}`} aria-hidden />
        {word}
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M6 9l6 6 6-6" /></svg>
      </button>
      {open && (
        <div className="cp-menu-list cp-avail-menu" role="menu">
          <button type="button" role="menuitemradio" aria-checked={cur === 'site'} data-testid="availability-available" onClick={() => pick('site')}><span className="pdot p-site" aria-hidden />Available</button>
          <button type="button" role="menuitemradio" aria-checked={cur === 'busy'} data-testid="availability-busy" title="Friends can't join you from chat or invite you" onClick={() => pick('busy')}><span className="pdot p-busy" aria-hidden />Unavailable</button>
          <button type="button" role="menuitemradio" aria-checked={cur === 'invisible'} data-testid="availability-invisible" title="Friends see you offline" onClick={() => pick('invisible')}><span className="pdot p-invisible" aria-hidden />Invisible</button>
        </div>
      )}
    </div>
  );
}

function ChatHead({ title, who, presence, onBack, menu, status, onMin }: { title: string; who?: string; presence?: Presence | null; onBack?: () => void; menu?: ReactNode; status?: ReactNode; onMin: () => void }) {
  return (
    <header className="cp-head" data-testid="chat-head">
      {onBack && <button type="button" className="cp-ico" data-testid="chat-back" onClick={onBack} aria-label="Back" title="Back"><IconBack /></button>}
      {presence !== undefined && <PresenceDot p={presence} />}
      <b className={`cp-title${onBack ? '' : ' list'}`} data-testid="chat-title">{who ? <PlayerName player={{ name: title, user: who }} className="cp-who">{title}</PlayerName> : title}</b>
      {/* (a person's chat: their state in words beside the name) */}
      {presence ? <PresenceWord p={presence} /> : null}
      {status}
      {menu}
      {/* Hide slurs, swearing and links, as in Settings (ui/chatFilters.tsx): here on the list; a conversation has it
          in its message box, so the head keeps room for the name */}
      {!onBack && <ChatFilters className="cp-ico" />}
      <button type="button" className="cp-ico" data-testid="chat-min" onClick={onMin} aria-label="Minimize" title="Minimize"><IconMin /></button>
    </header>
  );
}

/* the key a conversation is closed by (lib/chatClosed.ts) */
const closeKey = (v: Exclude<ChatView, { kind: 'list' }>, group: string | null) => (v.kind === 'dm' ? dmKey(v.name) : v.kind === 'group' ? `group:${group ?? ''}` : v.kind === 'fchat' ? `fc:${v.id}` : 'editor');

/* New chat, in the Chat list's head: a chat with a few friends (ui/friendChat.tsx) */
const IconNewChat = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <circle cx="9" cy="8" r="3.2" /><path d="M3.5 19c.6-3.2 2.8-5 5.5-5s4.9 1.8 5.5 5" /><path d="M18.5 8v6M15.5 11h6" />
  </svg>
);
/* a chat with a few friends' face: its first two members, stacked */
function FChatFace({ c, size = 28 }: { c?: FChatSummary | null; size?: number }) {
  const m = c?.members ?? [];
  if (!m.length) return <span className="cp-face group" aria-hidden><IconUsers size={15} /></span>;
  const s = Math.round(size * 0.72);
  return (
    <span className="cp-face fc-face" aria-hidden style={{ width: size, height: size }}>
      {m.slice(0, 2).map((x) => <Avatar key={x.name} u={x} size={s} />)}
    </span>
  );
}

/* `shown`: the panel is open (closed, it reads nothing as seen and asks the server nothing); onMin folds it */
export default function ChatPanel({ shown, view, setView, onMin }: { shown: boolean; view: ChatView; setView: (v: ChatView) => void; onMin: () => void }) {
  const me = useMe();
  const grp = useGroup();
  const editor = useEditorChat();
  const friends = useFriends();
  /* (kept chats live in the account's settings: lib/chatDock.ts) */
  const settings = useSettings();
  /* chats with a few friends (lib/friendChats.ts): the list, asked once when one is open and nothing is known */
  const fl = useFchats();
  useEffect(() => {
    if (view.kind === 'fchat' && fl === null && shown) void loadFchats();
  }, [view.kind, fl === null, shown]);
  /* (the picker's and the chat's code, once the panel shows: ready before New chat or a chat is clicked) */
  useEffect(() => {
    if (shown && me && !me.kid) void loadFChatUi().catch(() => {});
  }, [shown, !!me && !me.kid]);
  /* the friend picker over the list (a new chat) or over a chat (Add friends); gone when the view changes */
  const [pick, setPick] = useState<null | 'new' | 'add'>(null);
  useEffect(() => setPick(null), [view.kind, view.kind === 'fchat' ? view.id : 0]);
  /* a conversation that went away (left the group, the editing session ended, a chat you left): the list */
  const gone = (view.kind === 'group' && !grp.code) || (view.kind === 'editor' && !editor) || (view.kind === 'fchat' && !!fl && !fl.some((c) => c.id === view.id));
  useEffect(() => {
    if (gone) setView({ kind: 'list' });
  }, [gone]);
  const v: ChatView = gone ? { kind: 'list' } : view;
  /* opening a conversation brings it back onto the list, and makes it an active chat with a bubble (lib/chatDock.ts) */
  const friendOf = (name: string) => friends?.friends.find((f) => f.name.toLowerCase() === name.toLowerCase());
  useEffect(() => {
    if (v.kind === 'list') return;
    reopenChat(closeKey(v, grp.code));
    const f = v.kind === 'dm' ? friendOf(v.name) : undefined;
    dockAdd(v, f ? { name: f.name, displayName: f.displayName, flair: f.flair, av: f.av } : undefined);
  }, [v.kind, v.kind === 'dm' ? v.name : '', grp.code]);
  const back = () => setView({ kind: 'list' });
  if (v.kind === 'list' && pick === 'new') {
    return (
      <>
        <ChatHead title="New chat" onBack={() => setPick(null)} onMin={onMin} />
        <div className="cp-body pw-body">
          <Suspense fallback={<FChatWait />}><FChatPicker onDone={(id) => { setPick(null); setView({ kind: 'fchat', id }); }} /></Suspense>
        </div>
      </>
    );
  }
  if (v.kind === 'list') {
    const newChat = me && !me.kid ? <button type="button" className="cp-ico fc-new" data-testid="fchat-new" aria-label="New chat" title="New chat" onClick={() => setPick('new')}><IconNewChat /></button> : null;
    return (
      <>
        {/* your own status in the head: always what others see (no hidden state) */}
        <ChatHead title="Chat" status={me && !me.kid ? <Availability /> : null} menu={newChat} onMin={onMin} />
        <div className="cp-body pw-body">
          <ConvList shown={shown} onOpen={setView} />
        </div>
      </>
    );
  }
  const friend = v.kind === 'dm' ? friends?.friends.find((f) => f.name.toLowerCase() === v.name.toLowerCase()) : undefined;
  const title =
    v.kind === 'group' ? groupTitle(grp.view?.name, grp.view?.members.find((m) => m.id === grp.view?.leader)?.name, 'Group')
    : v.kind === 'editor' ? 'Editor'
    : v.kind === 'fchat' ? fchatTitle(fl?.find((c) => c.id === v.id)?.members ?? [])
    : shownName(friend ?? { name: v.name });
  /* (its bubble stays) */
  const min = onMin;
  /* off the list and its bubble gone, until someone writes again */
  const closeIt = () => {
    closeChat(closeKey(v, grp.code));
    dockClose(dockKey(v));
    back();
  };
  /* deleted for you (or blocked): its bubble gone, not a closed chat, back to the list */
  const deletedIt = () => {
    reopenChat(closeKey(v, grp.code));
    dockClose(dockKey(v));
    back();
  };
  /* Keep open (lib/chatDock.ts keepChat): its bubble stays, in a game too */
  const keptNow = keptKeys(settings);
  const kept = keptNow.includes(dockKey(v));
  const full = !kept && keptNow.length >= KEPT_MAX;
  const keep = keepable(v) ? (
    <button type="button" className={`cp-ico cp-keep${kept ? ' on' : ''}`} data-testid="chat-keep" aria-pressed={kept} disabled={full} onClick={() => keepChat(v, !kept, friend ? { name: friend.name, displayName: friend.displayName, flair: friend.flair, av: friend.av } : undefined)} aria-label="Keep open" title={full ? `Keep open (${KEPT_MAX} at most)` : 'Keep open'}><IconPin size={15} /></button>
  ) : null;
  const fchat = v.kind === 'fchat' ? fl?.find((c) => c.id === v.id) ?? null : null;
  if (v.kind === 'fchat' && pick === 'add') {
    return (
      <>
        <ChatHead title="Add friends" onBack={() => setPick(null)} onMin={min} />
        <div className="cp-body pw-body">
          <Suspense fallback={<FChatWait />}><FChatPicker chat={fchat} onDone={() => setPick(null)} /></Suspense>
        </div>
      </>
    );
  }
  /* Leave chat: off the server; its bubble and its place in the list go */
  const leave = async (id: number) => {
    if (!(await confirmUi('Leave this chat?', { ok: 'Leave', danger: true }))) return;
    try {
      await leaveFchat(id);
      deletedIt();
    } catch (e) {
      note((e as Error).message);
    }
  };
  const fmenu = v.kind === 'fchat' ? { id: v.id, onAdd: fchat && !fchat.alone ? () => setPick('add') : undefined, onLeave: () => void leave(v.id) } : undefined;
  return (
    <>
      <ChatHead title={title} who={v.kind === 'dm' ? v.name : undefined} presence={v.kind === 'dm' ? friend?.presence ?? null : undefined} status={keep} onBack={back} menu={<ChatMenu dm={v.kind === 'dm' ? v.name : undefined} group={v.kind === 'group' ? grp.code : null} fchat={fmenu} onClose={closeIt} onDeleted={deletedIt} />} onMin={min} />
      {/* a friend who's on: where they are, with Join or Spectate when they're in a game */}
      {friend && friend.presence.state !== 'offline' && (
        <div className="cp-where" data-testid="chat-where">
          <span className={`fr-status ${friend.presence.state}`} data-testid="pw-friend-where"><i />{friendWhere(friend)}</span>
          <PresenceGo f={friend} />
        </div>
      )}
      <div className="cp-body pw-body">
        {v.kind === 'group' && <GroupTab on={shown} bare />}
        {v.kind === 'editor' && <EditorTab on={shown} />}
        {v.kind === 'dm' && <div className="pw-thread"><Thread key={v.name} name={v.name} every={4000} bare /></div>}
        {v.kind === 'fchat' && <div className="fc-wrap"><Suspense fallback={<FChatWait />}><FChatThread key={v.id} id={v.id} on={shown} onLeave={() => void leave(v.id)} onGone={deletedIt} /></Suspense></div>}
      </div>
    </>
  );
}

/* a conversation's ⋯: Close chat (off the list until something new is said: lib/chatClosed.ts); for a person also
   Profile, Mute (lib/ignore.ts: their chat and messages hidden, for you only) and Block (they can't message you or send
   requests: server/social.ts), the same as on their card; for the group its page; Send feedback (the Feedback form).
   Nothing new on the server. */
/* (fchat: a chat with a few friends: Add friends while others are in it, Mute (its new-line count, in this browser:
   lib/friendChats.ts), Leave chat) */
function ChatMenu({ dm: name, group, fchat, onClose, onDeleted, row }: { dm?: string; group: string | null; fchat?: { id: number; onAdd?: () => void; onLeave: () => void }; onClose: () => void; onDeleted?: () => void; row?: boolean }) {
  const [open, setOpen] = useState(false);
  useFchatMuted();
  const fMuted = !!fchat && fchatMuted(fchat.id);
  const friends = useFriends();
  const friend = name ? friends?.friends.find((f) => f.name.toLowerCase() === name.toLowerCase()) : undefined;
  useIgnores();
  const btn = useRef<HTMLButtonElement>(null);
  const muted = !!name && !!friends?.ignored.some((u) => u.name.toLowerCase() === name.toLowerCase());
  const shut = (refocus = false) => {
    setOpen(false);
    if (refocus) btn.current?.focus();
  };
  const block = async () => {
    shut();
    if (!name || !(await confirmUi(`Block ${name}? They can’t message you or send requests.`, { ok: 'Block', danger: true }))) return;
    await friendAction('block', name).then(onDeleted ?? onClose, (e: Error) => note(e.message));
  };
  return (
    <div className={`cp-menu${row ? ' cp-row-menu' : ''}`} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      <button ref={btn} type="button" className="cp-ico" data-testid={row ? 'chat-row-menu' : 'chat-menu'} onClick={() => setOpen((o) => !o)} aria-label="More" aria-haspopup="menu" aria-expanded={open} title="More">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden><circle cx="5" cy="12" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="19" cy="12" r="2" /></svg>
      </button>
      {open && (
        <PopMenu anchor={btn} onShut={shut}>
          { }
          {name && <Link to={`/u/${encodeURIComponent(name)}`} role="menuitem" onClick={() => shut()}><IconUser size={16} />Profile</Link>}
          {group && <Link to={`/group/${group}`} role="menuitem" onClick={() => shut()}><IconUsers size={16} />Group page</Link>}
          {fchat?.onAdd && <button type="button" role="menuitem" data-testid="fchat-add" onClick={() => { shut(); fchat.onAdd!(); }}><IconPlus size={16} />Add friends</button>}
          <button type="button" role="menuitem" data-testid="chat-close" onClick={() => { shut(); onClose(); }}><IconX size={16} />Close chat</button>
          {name && <button type="button" role="menuitem" data-testid="chat-mute" onClick={() => { shut(); void setIgnored({ user: name }, !muted).catch((e: Error) => note(e.message)); }}>{muted ? <IconSound size={16} /> : <IconSoundOff size={16} />}{muted ? 'Unmute' : 'Mute'}</button>}
          {fchat && <button type="button" role="menuitem" data-testid="fchat-mute" onClick={() => { shut(); setFchatMuted(fchat.id, !fMuted); }}>{fMuted ? <IconSound size={16} /> : <IconSoundOff size={16} />}{fMuted ? 'Unmute' : 'Mute'}</button>}
          {friend && <button type="button" role="menuitem" data-testid="chat-unfriend" onClick={() => { shut(); void removeFriend(friend.name, shownName(friend)); }}><IconOut size={16} />Remove friend</button>}
          { }
          {FEEDBACK_LIVE && <button type="button" role="menuitem" data-testid="chat-feedback" onClick={() => { shut(); void openFeedback({ type: 'other' }); }}><IconChat size={16} />Send feedback</button>}
          {(name || fchat) && <hr />}
          {fchat && <button type="button" role="menuitem" data-testid="fchat-leave" className="danger" onClick={() => { shut(); fchat.onLeave(); }}><IconOut size={16} />Leave chat</button>}
          {name && <button type="button" role="menuitem" data-testid="chat-delete" className="danger" onClick={() => { shut(); void deleteConversation(name).then((ok) => ok && onDeleted?.()); }}><IconTrash size={16} />Delete conversation</button>}
          {name && <button type="button" role="menuitem" data-testid="chat-block" className="danger" onClick={() => void block()}><IconLock size={16} />Block</button>}
        </PopMenu>
      )}
    </div>
  );
}

function PopMenu({ anchor, onShut, children }: { anchor: RefObject<HTMLElement | null>; onShut: (refocus?: boolean) => void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ left: number; top: number; maxWidth: number; up: boolean; maxHeight?: number } | null>(null);
  useLayoutEffect(() => {
    const a = anchor.current, m = box.current;
    if (!a || !m) return;
    const r = a.getBoundingClientRect();
    const win = a.closest('.pw-pop-panel')?.getBoundingClientRect();
    const lo = Math.max(8, win ? win.left + 4 : 8), hi = Math.min(innerWidth - 8, win ? win.right - 4 : innerWidth - 8);
    const maxWidth = Math.max(160, hi - lo);
    m.style.maxWidth = `${maxWidth}px`;
    const w = m.offsetWidth, h = m.offsetHeight;
    const left = Math.max(lo, Math.min(r.right - w, hi - w));
    /* (down when it fits, else up when it fits; when neither does, on the roomier side, as tall as that room and
       scrolling: never over its own button, as a 1366x560 window's last row had it) */
    const below = innerHeight - 8 - (r.bottom + 4), above = r.top - 4 - 8;
    const up = h > below && (h <= above || above > below);
    const room = Math.max(0, up ? above : below);
    setAt({ left, top: up ? r.top - 4 - Math.min(h, room) : r.bottom + 4, maxWidth, up, maxHeight: h > room ? room : undefined });
    (m.querySelector('[role=menuitem]') as HTMLElement | null)?.focus({ preventScroll: true });
  }, [anchor]);
  /* a click or tap outside it (lib/clickAway.ts, as the chat panel itself; the panel counts this menu as its own,
     role="menu"), anywhere in the chat included */
  useClickAway(true, () => [box.current, anchor.current], () => onShut(), '[role="alertdialog"], .pcard, .toast, .toasts');
  useEffect(() => {
    /* Esc closes the menu first, back on its button, and not the chat under it: taken before the panel's
       (useClickAway skips an Esc already handled) */
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      e.preventDefault();
      onShut(true);
    };
    /* (a scroll inside the menu itself doesn't count) */
    const scroll = (e: Event) => !box.current?.contains(e.target as Node) && onShut();
    const resize = () => onShut();
    window.addEventListener('keydown', key, true);
    window.addEventListener('scroll', scroll, true);
    window.addEventListener('resize', resize);
    return () => {
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('scroll', scroll, true);
      window.removeEventListener('resize', resize);
    };
  }, [anchor, onShut]);
  const move = (e: ReactKey) => {
    const items = [...(box.current?.querySelectorAll<HTMLElement>('[role=menuitem]') ?? [])];
    const i = items.indexOf(document.activeElement as HTMLElement);
    const go = e.key === 'ArrowDown' ? (i + 1) % items.length : e.key === 'ArrowUp' ? (i - 1 + items.length) % items.length : e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : -1;
    if (e.key === 'Tab') onShut();
    if (go < 0) return;
    e.preventDefault();
    items[go]?.focus();
  };
  return createPortal(
    <div ref={box} className={`nav-menu cp-pop${at?.up ? ' up' : ''}`} role="menu" data-testid="chat-pop-menu" style={at ? { left: at.left, top: at.top, maxWidth: at.maxWidth, maxHeight: at.maxHeight } : { left: -9999, top: 0 }} onClick={(e) => e.stopPropagation()} onKeyDown={move}>
      {children}
    </div>,
    document.body,
  );
}

/* ---------- the list ---------- */

function ConvList({ shown, onOpen }: { shown: boolean; onOpen: (v: ChatView) => void }) {
  const me = useMe();
  const grp = useGroup();
  const editor = useEditorChat();
  const u = useChatUnread();
  const { poll } = useSocial();
  const closed = useClosedChats();
  /* an account under 13 has no messages (server/privacy.ts kidRefusal): the group only */
  const talk = !!me && !me.kid;
  const friends = useFriends(15_000);
  const [convs, setConvs] = useState<Conversation[] | null>(null);
  /* (looked again at once after a delete) */
  const [again, setAgain] = useState(0);
  /* the chats you closed (not deleted), unfolded from the foot of the list to reopen */
  const [showClosed, setShowClosed] = useState(false);
  /* the list follows the social poll (a new answer comes only when something of yours changed: a message, a read,
     socialBump.ts), and looks itself once a minute while it shows as a safety net (was every 10 s: scale audit) */
  useEffect(() => {
    if (!talk || !shown) return;
    const load = () => void api<{ conversations: Conversation[] }>('/messages').then((r) => setConvs(r.conversations.slice(0, 20))).catch(() => {});
    load();
    const t = setInterval(() => !document.hidden && load(), MESSAGES_SAFETY_MS);
    return () => clearInterval(t);
  }, [talk, shown, poll, me?.id, again]);
  /* chats with a few friends (lib/friendChats.ts): asked with the messages, on the same marks */
  const fl = useFchats();
  const fMutedList = useFchatMuted();
  useEffect(() => {
    if (!talk || !shown) return;
    void loadFchats();
  }, [talk, shown, poll, me?.id, again]);
  /* who's on and where changes: friends again on opening and every 20 s while the list shows */
  useEffect(() => {
    if (!talk || !shown) return;
    void loadFriendsIfOlder(5_000);
    const t = setInterval(() => !document.hidden && void loadFriendsIfOlder(), FRIENDS_POLL_MS);
    return () => clearInterval(t);
  }, [talk, shown, me?.id]);
  const lastGroup = [...grp.lines].reverse().find((l) => !l.sys);
  const lastEd = editor?.lines[editor.lines.length - 1];
  const showGroup = !!grp.code && !isClosed(closed, `group:${grp.code}`, lastGroup?.at);
  const showEditor = !!editor && !isClosed(closed, 'editor', lastEd?.at);
  const list = (convs ?? []).filter((c) => !isClosed(closed, dmKey(c.name), c.last.at));
  const fchats = talk ? (fl ?? []).filter((c) => !isClosed(closed, `fc:${c.id}`, c.last?.at)) : [];
  const closedChats: { key: string; kind: 'dm' | 'group' | 'fchat'; name: string; label: string; who?: Conversation; fc?: FChatSummary }[] = [
    ...(grp.code && !showGroup ? [{ key: `group:${grp.code}`, kind: 'group' as const, name: 'group', label: groupTitle(grp.view?.name, grp.view?.members.find((m) => m.id === grp.view?.leader)?.name, 'Group') }] : []),
    ...(convs ?? []).filter((c) => isClosed(closed, dmKey(c.name), c.last.at)).map((c) => ({ key: dmKey(c.name), kind: 'dm' as const, name: c.name, label: shownName(c), who: c })),
    ...(talk ? fl ?? [] : []).filter((c) => isClosed(closed, `fc:${c.id}`, c.last?.at)).map((c) => ({ key: `fc:${c.id}`, kind: 'fchat' as const, name: `fc:${c.id}`, label: fchatTitle(c.members), fc: c })),
  ];
  const have = new Set((convs ?? []).map((c) => c.name.toLowerCase()));
  /* friends who are on and have no conversation yet: a click starts one */
  const online = talk ? (friends?.friends ?? []).filter((f) => f.presence.state !== 'offline' && !have.has(f.name.toLowerCase()) && !(dmKey(f.name) in closed)).sort((a, b) => shownName(a).localeCompare(shownName(b))).slice(0, 20) : [];
  const rows = (showGroup ? 1 : 0) + (showEditor ? 1 : 0) + list.length + fchats.length + online.length;
  const loading = talk && (!convs || !friends) && rows === 0;
  /* (closing a chat takes its bubble too: dm:<name>, group:<code> or editor; the bubble's own key is group for the group) */
  const shut = (key: string) => {
    closeChat(key);
    dockClose(key.startsWith('group:') ? 'group' : key);
  };
  const x = (key: string, label: string) => (
    <span role="button" tabIndex={0} className="cp-x" data-testid="chat-row-close" aria-label={`Close chat with ${label}`} title="Close chat"
      onClick={(e) => { e.stopPropagation(); shut(key); }}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); shut(key); } }}
    ><IconX size={12} /></span>
  );
  const groupName = groupTitle(grp.view?.name, grp.view?.members.find((m) => m.id === grp.view?.leader)?.name, 'Group');
  const friendOf = (name: string) => friends?.friends.find((f) => f.name.toLowerCase() === name.toLowerCase());
  return (
    <div className="cp-list pw-list" data-testid="chat-list">
      {showGroup && (
        <div className={`cp-row${u.group ? ' unread' : ''}`} role="button" tabIndex={0} data-testid="chat-row" data-kind="group" onClick={() => onOpen({ kind: 'group' })} onKeyDown={(e) => rowKey(e) && onOpen({ kind: 'group' })}>
          <span className="cp-face group" aria-hidden><IconUsers size={15} /></span>
          <span className="cp-text">
            <span className="cp-top"><b>{groupName}</b>{lastGroup && <span className="cp-when">{ago(lastGroup.at)}</span>}</span>
            <span className="cp-bot">
              <span className="cp-last">{lastGroup ? <>{lastGroup.from === grp.view?.you ? 'You' : lastGroup.name}: <Clean text={lastGroup.text} /></> : 'Group'}</span>
              {u.group > 0 && <span className="count-badge">{u.group > 99 ? '99+' : u.group}</span>}
            </span>
          </span>
          {/* (where a chat's ⋯ sits on a message's row: every time and count end at one edge) */}
          <span className="cp-menu-pad" aria-hidden />
          {x(`group:${grp.code}`, groupName)}
        </div>
      )}
      {showEditor && editor && (
        <div className={`cp-row${u.editor ? ' unread' : ''}`} role="button" tabIndex={0} data-testid="chat-row" data-kind="editor" onClick={() => onOpen({ kind: 'editor' })} onKeyDown={(e) => rowKey(e) && onOpen({ kind: 'editor' })}>
          <span className="cp-face editor" aria-hidden>E</span>
          <span className="cp-text">
            <span className="cp-top"><b>Editor</b></span>
            <span className="cp-bot">
              <span className="cp-last">{lastEd ? <>{lastEd.from === editor.you ? 'You' : <Clean name text={lastEd.name} />}: <Clean text={lastEd.text} /></> : 'Others editing this map'}</span>
              {u.editor > 0 && <span className="count-badge">{u.editor > 99 ? '99+' : u.editor}</span>}
            </span>
          </span>
          <span className="cp-menu-pad" aria-hidden />
          {x('editor', 'Editor')}
        </div>
      )}
      {[...list.map((c) => ({ at: c.last.at, c, f: null as FChatSummary | null })), ...fchats.map((f) => ({ at: f.at, c: null as Conversation | null, f }))].sort((a, b) => b.at - a.at).map(({ c, f }) => f ? (() => {
        const muted = fMutedList.includes(f.id);
        const n = muted ? 0 : (fcCounts()[f.id] ?? 0);
        const label = fchatTitle(f.members);
        const go = () => { dockAdd({ kind: 'fchat', id: f.id }); onOpen({ kind: 'fchat', id: f.id }); };
        return (
          <div key={`fc:${f.id}`} className={`cp-row${n ? ' unread' : ''}`} role="button" tabIndex={0} data-testid="chat-row" data-kind="fchat" data-id={f.id} onClick={go} onKeyDown={(e) => rowKey(e) && go()}>
            <FChatFace c={f} />
            <span className="cp-text">
              <span className="cp-top"><b data-testid="fchat-row-title">{label}</b>{f.last && <span className="cp-when">{ago(f.last.at)}</span>}</span>
              <span className="cp-bot">
                <span className="cp-last">{f.alone ? 'Everyone else left' : f.last ? <>{f.last.mine ? 'You' : f.last.name}: <Clean text={f.last.text} /></> : `${f.members.length + 1} people`}</span>
                {muted && <span className="fc-muted" role="img" aria-label="Muted" title="Muted" data-testid="fchat-row-muted"><IconSoundOff size={13} /></span>}
                {n > 0 && <span className="count-badge">{n > 99 ? '99+' : n}</span>}
              </span>
            </span>
            <ChatMenu row group={null} fchat={{ id: f.id, onLeave: () => void (async () => {
              if (!(await confirmUi('Leave this chat?', { ok: 'Leave', danger: true }))) return;
              await leaveFchat(f.id).then(() => { reopenChat(`fc:${f.id}`); dockClose(`fc:${f.id}`); }, (e: Error) => note(e.message));
            })() }} onClose={() => shut(`fc:${f.id}`)} />
            {x(`fc:${f.id}`, label)}
          </div>
        );
      })() : c && (
        <div key={c.name} className={`cp-row${c.unread ? ' unread' : ''}`} role="button" tabIndex={0} data-testid="chat-row" data-kind="dm" data-name={c.name} onClick={() => { dockAdd({ kind: 'dm', name: c.name }, c); onOpen({ kind: 'dm', name: c.name }); }} onKeyDown={(e) => { if (rowKey(e)) { dockAdd({ kind: 'dm', name: c.name }, c); onOpen({ kind: 'dm', name: c.name }); } }}>
          <span className="cp-face"><Avatar u={c} size={28} /><PresenceDot p={friendOf(c.name)?.presence} /></span>
          <span className="cp-text">
            <span className="cp-top"><b>{shownName(c)}</b><PresenceWord p={friendOf(c.name)?.presence} /><span className="cp-when">{ago(c.last.at)}</span></span>
            <span className="cp-bot">
              <span className="cp-last">{c.last.mine ? 'You: ' : ''}{c.last.deleted ? <i>Message deleted</i> : c.last.invite ? 'Game invite' : <Clean text={c.last.text} />}</span>
              {c.unread > 0 && <span className="count-badge">{c.unread > 99 ? '99+' : c.unread}</span>}
            </span>
            <PresenceGo f={friendOf(c.name)} />
          </span>
          <ChatMenu row dm={c.name} group={null} onClose={() => shut(dmKey(c.name))} onDeleted={() => { reopenChat(dmKey(c.name)); dockClose(dmKey(c.name)); setAgain((n) => n + 1); }} />
          {x(dmKey(c.name), shownName(c))}
        </div>
      ))}
      {online.length > 0 && (list.length || fchats.length || showGroup || showEditor) ? <div className="cp-sub">Online</div> : null}
      {online.map((f) => (
        <div key={f.name} className="cp-row" role="button" tabIndex={0} data-testid="chat-row" data-kind="friend" data-name={f.name} onClick={() => onOpen({ kind: 'dm', name: f.name })} onKeyDown={(e) => rowKey(e) && onOpen({ kind: 'dm', name: f.name })}>
          <span className="cp-face"><Avatar u={f} size={28} /><PresenceDot p={f.presence} /></span>
          <span className="cp-text">
            <span className="cp-top"><b>{shownName(f)}</b><PresenceWord p={f.presence} /></span>
            <span className="cp-last" data-testid="pw-friend-where">{friendWhere(f)}</span>
            <PresenceGo f={f} />
          </span>
          {x(dmKey(f.name), shownName(f))}
        </div>
      ))}
      { }
      {closedChats.length > 0 && (
        <>
          <button type="button" className="cp-closed" data-testid="chat-closed" aria-expanded={showClosed} onClick={() => setShowClosed((o) => !o)}>
            Closed chats ({closedChats.length})
          </button>
          {showClosed && closedChats.map((c) => (
            <div key={c.key} className="cp-row closed" data-testid="chat-closed-row" data-name={c.name}>
              {c.kind === 'group' ? <span className="cp-face group" aria-hidden><IconUsers size={15} /></span> : c.kind === 'fchat' ? <FChatFace c={c.fc} /> : <span className="cp-face"><Avatar u={c.who!} size={28} /></span>}
              <span className="cp-text"><span className="cp-top"><b>{c.label}</b></span></span>
              <button type="button" className="btn sm ghost" data-testid="chat-reopen" onClick={() => reopenChat(c.key)}>Reopen</button>
            </div>
          ))}
        </>
      )}
      {loading && <div className="cp-empty muted">Loading</div>}
      {!loading && rows === 0 && closedChats.length === 0 && <EmptyNote />}
    </div>
  );
}

/* nothing to show: one quiet way to friends (a group: pages/Group.tsx startGroup, as Home's Play with friends) */
function EmptyNote() {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  return (
    <div className="cp-empty cp-none" data-testid="chat-empty">
      <p className="muted">No chats yet</p>
      <button
        type="button"
        className="link"
        data-testid="chat-play-friends"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setErr('');
          try {
            const { startGroup } = await import('../pages/Group');
            await startGroup();
          } catch (e) {
            setErr((e as Error).message);
          }
          setBusy(false);
        }}
      >
        Create group
      </button>
      {err && <p className="form-err pw-err">{err}</p>}
    </div>
  );
}

/* ---------- group ---------- */

/* `on`: on screen (its lines count as read); `bare`: the chat panel, whose head already names the group */
function GroupTab({ on = true, bare }: { on?: boolean; bare?: boolean }) {
  const grp = useGroup();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [text, setText] = useState('');
  useIgnores();
  const { items, stick: newest } = useGroupChatItems(grp.lines.filter((l) => l.sys || !isHiddenUser(l.user)));
  const stick = useChatStick(newest, { reset: grp.code });
  useChatLook('group', on && !!grp.code);
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setErr('');
    try {
      await fn();
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(false);
  };
  if (!grp.code) {
    /* (joining one by code is the group's link, not a box here) */
    return (
      <div className="pw-group-none">
        <p className="muted">{grp.ended || 'Not in a group'}</p>
        <button
          className="btn primary sm"
          disabled={busy}
          onClick={() => act(async () => {
            await makeGroup({ pub: { queue: getSettings().playMode ?? 'any', map: '' } });
            void pollGroup();
          })}
        >
          Create group
        </button>
        {err && <p className="form-err pw-err">{err}</p>}
      </div>
    );
  }
  const v = grp.view;
  const lead = v?.members.find((m) => m.id === v.leader);
  return (
    <div className="pw-group">
      {!bare && (
        <div className="pw-group-head">
          <b>{groupTitle(v?.name, lead?.name, 'Your group')}</b>
          <Link className="btn sm ghost" to={`/group/${grp.code}`}>Open</Link>
          <InviteFriends group={grp.code} />
        </div>
      )}
      <div className="pw-members">
        {v?.members.map((m) => (
          <span key={m.id} className={`pw-member${m.id === v.leader ? ' lead' : ''}`} title={m.where === 'game' ? 'In a game' : m.where === 'page' ? 'In the group' : 'Away'}>
            <i className={`pw-where w-${m.where}`} />
            {m.user ? <PlayerName player={{ name: m.name, user: m.user, flair: m.flair, plus: m.plus }} className="pw-member-name" /> : <span className="pw-member-name">{m.name}</span>}
            {/* talking now: on the group's call, or in your game on a channel you hear (ui/voiceMark.tsx) */}
            <MemberSpeakingMark id={m.id} user={m.user} />
          </span>
        ))}
      </div>
      <div className="pw-log chat-stick" ref={stick.ref} onScroll={stick.onScroll}>
        {items.length === 0 && <div className="pw-empty muted">No messages yet</div>}
        {items.map((it) => {
          if (it.kind === 'game') return <EchoLine key={it.key} e={it.echo} className="chat-line" />;
          const l = it.line;
          return (
            <div key={it.key} className={`chat-line${l.sys ? ' sys' : ''}`}>
              {!l.sys && (l.user ? <PlayerName player={{ name: l.name, user: l.user }} className="chat-name" /> : <span className="chat-name">{l.name}</span>)}
              {!l.sys && <MemberSpeakingMark id={l.from} user={l.user} chat pad />}
              <span className="chat-text">{l.sys ? l.text : <ChatText text={l.text} />}</span>
            </div>
          );
        })}
        {stick.chip}
      </div>
      {err && <p className="form-err pw-err">{err}</p>}
      <form
        className="pw-compose"
        onSubmit={(e) => {
          e.preventDefault();
          const t = text.trim();
          if (!t) return;
          setText('');
          stick.down();
          void act(() => sendGroupChat(t));
        }}
      >
        <input data-pw-input data-testid="pw-group-input" value={text} maxLength={200} placeholder="Message group" aria-label="Group chat" onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
        <ChatFilters />
        <button className="btn primary sm pw-send" disabled={!text.trim()} aria-label="Send"><IconSend size={15} /></button>
      </form>
    </div>
  );
}

/* ---------- the editing session's chat (lib/editorChat.ts, pages/Editor.tsx) ----------
   Enter sends; Tab switches between the session and your group (when you're in one). */
function EditorTab({ on = true }: { on?: boolean }) {
  const ed = useEditorChat();
  const grp = useGroup();
  const [mode, setMode] = useState<'editor' | 'group'>('editor');
  const [text, setText] = useState('');
  const lines = ed?.lines ?? [];
  const stick = useChatStick(lines[lines.length - 1]?.id ?? 0);
  useChatLook('editor', on && !!ed);
  if (!ed) return <div className="pw-empty muted">No editing session</div>;
  const m = mode === 'group' && !grp.code ? 'editor' : mode;
  const send = () => {
    const t = text.trim();
    if (!t) return;
    if (m === 'group') void sendGroupChat(t).catch(() => {});
    else if (!ed.say(t)) return;
    setText('');
    stick.down();
  };
  return (
    <div className="pw-chat" data-testid="pw-editor-chat">
      <div className="pw-log chat-stick" ref={stick.ref} onScroll={stick.onScroll} data-testid="pw-editor-log">
        {lines.length === 0 && <div className="pw-empty muted">Say hi to the others editing.</div>}
        {lines.map((l) => (
          <div key={l.id} className={`chat-line${l.from === ed.you ? ' me' : ''}`}>
            <b className="chat-name" style={{ color: l.color }}>{l.from === ed.you ? 'You' : <Clean name text={l.name} />}</b>
            <span className="chat-text"><Clean text={l.text} /></span>
          </div>
        ))}
        {stick.chip}
      </div>
      <form className="pw-compose" onSubmit={(e) => { e.preventDefault(); send(); }}>
        <button type="button" className={`pw-mode m-${m === 'group' ? 'group' : 'all'}`} data-testid="pw-editor-mode" title="Who hears it" onMouseDown={(e) => e.preventDefault()} onClick={() => grp.code && setMode(m === 'editor' ? 'group' : 'editor')}>{m === 'group' ? 'Group' : 'Editor'}</button>
        <input
          data-pw-input
          data-testid="pw-editor-input"
          value={text}
          maxLength={200}
          placeholder={m === 'group' ? 'Message your group' : 'Message the others editing'}
          aria-label="Message"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Tab' && grp.code) {
              e.preventDefault();
              setMode(m === 'editor' ? 'group' : 'editor');
            }
          }}
        />
        <ChatFilters />
        <button className="btn primary sm pw-send" disabled={!text.trim()} aria-label="Send"><IconSend size={15} /></button>
      </form>
    </div>
  );
}
