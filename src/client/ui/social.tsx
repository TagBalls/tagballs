/* Friends and messages UI used across the site: the friend button, the player card, the message thread, the
 floating dock for game pages, social toasts and the admin reports list. */
import { Avatar, shown } from './avatar';
import { useChatStick } from './stickBottom';
import { Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { useMe } from '../lib/me';
import { getSettings } from '../lib/settings';
import { navigate, useLocation } from '../lib/router';
import { closeCard, closeDock, dismissToast, friendAction, isGamePath, loadFriends, lockerPath, messageUser, pollNow, setViewing, startSocial, useFriends, useRelation, useSocial, type CardPlayer } from '../lib/social';
import { MAX_DM, type DmMessage, type Friend, type Presence, type Relation, type SocialUser } from '../../shared/social';
import { chatWhereText, presenceWay } from '../lib/peopleWhere';
import { joinGroup } from '../lib/group';
import { pushBanner } from './liveBanner';
import { Flair, Link } from './bits';
import { PagedList, Pager, usePage } from './pager';
import { PER, pageOf, type PageInfo } from '../../shared/paging';
import { PlusMark } from './storebits';

import { IgnoreButton } from './IgnoreButton';
import { HornMuteButton } from './hornMute';
import { VoiceMuteButton } from './voiceMute';
import { PresencePing } from './online';
import { CardRank, liveRatedQueue } from './ratedBadge';
import { CardBio } from './bio';
import { ClanTag } from './clanTag';

import { CardFlag } from './countryFlag';
import { messageState, whisperName, whisperTo } from '../lib/whisper';
import { SignInToMessage } from './signInMessage';
import './social.css';
import { Clean } from '../lib/cleanText';
import { ChatFilters } from './chatFilters';

import { IconBot } from './icons';
import { LookBall } from './lookBall';
import { botTagText, type BotLevel } from '../../shared/protocol';
import type { Team } from '../../shared/constants';

const CardAvatar = ({ user, children }: { user: string; children: React.ReactNode }) => (
  <Suspense fallback={<>{children}</>}></Suspense>
);
const CardHeirlooms = ({ user }: { user: string }) => <Suspense fallback={null}></Suspense>;

const CardGifts = (p: { user: string; name: string }) => <Suspense fallback={null}></Suspense>;

/* (the small parts a game's first frame draws live in socialBits.tsx; they are exported from here too) */
import { Ico, IconSend, IconUserCheck, IconUserClock, IconUserPlus, FriendButton, PlayerName, PresenceLine, note, type P } from './socialBits';
export { PresenceLine, IconSend, IconUserCheck, IconUserClock, IconUserPlus, FriendButton, PlayerName, note };
/* (IconMessage is in icons.tsx, so the top bar's menu doesn't load this file) */
import { IconMessage } from './icons';
import { confirmUi } from './confirmUi';
import { ChatText } from './groupEmbed';
import { ChatFeedback } from './feedback';
import { BoardTitleMark } from './boardTitle';

import { CallButton } from './callButton';
export { IconMessage };
const IconX = (p: P) => <Ico {...p}><path d="M6 6l12 12M18 6 6 18" /></Ico>;
const IconBack = (p: P) => <Ico {...p}><path d="M15 5l-7 7 7 7" /></Ico>;

/* (shown and Avatar live in ./avatar.tsx, so the top bar's banners draw them without this file) */
export { Avatar, shown };

/* ---------- relation and the friend button ---------- */

/* (useRelation and messageUser live in lib/social.ts, for parts that don't need this file) */
export { messageUser, useRelation };

export async function removeFriend(name: string, label = name) {
  if (!(await confirmUi(`Remove ${label} from friends?`, { ok: 'Remove', danger: true }))) return false;
  try {
    await friendAction('remove', name);
    return true;
  } catch (e) {
    note((e as Error).message);
    return false;
  }
}

/* Delete conversation: the whole thread, for you only, for good (server/social.ts dm_cleared). True when done. */
export async function deleteConversation(name: string) {
  if (!(await confirmUi('Delete this chat? It goes for you only.', { ok: 'Delete', danger: true }))) return false;
  try {
    await api(`/messages/${encodeURIComponent(name)}`, { method: 'DELETE' });
    void pollNow();
    return true;
  } catch (e) {
    note((e as Error).message);
    return false;
  }
}

/* ---------- names that open the player card ---------- */

function PlayerCardHost() {
  const { card } = useSocial();
  const me = useMe();
  const rel = useRelation(card?.player.user);
  const box = useRef<HTMLDivElement>(null);
  const path = useLocation();
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  useEffect(() => void closeCard(), [path]);
  useEffect(() => {
    if (!card) return;
    /* the kick dialog and a badge's note sit outside the card (portals): clicks there keep it open */
    const close = (e: PointerEvent) => !box.current?.contains(e.target as Node) && !(e.target as HTMLElement).closest?.('.pname, .mr-back, .badge-tip') && closeCard();
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && closeCard();
    window.addEventListener('pointerdown', close, true);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('pointerdown', close, true);
      window.removeEventListener('keydown', esc);
    };
  }, [card]);
  useLayoutEffect(() => {
    if (!card || !box.current) return setPos(null);
    const el = box.current;
    const place = () => {
      const w = el.offsetWidth, h = el.offsetHeight;
      const left = Math.max(8, Math.min(card.x, window.innerWidth - w - 8));
      const below = card.y + 6;
      const top = below + h > window.innerHeight - 8 ? Math.max(8, card.y - h - 34) : below;
      setPos((p) => (p && p.left === left && p.top === top ? p : { left, top }));
    };
    place();
    /* admin tools load after the card opens and make it taller */
    const ro = new ResizeObserver(place);
    ro.observe(el);
    return () => ro.disconnect();
  }, [card]);
  if (!card) return null;
  const p = card.player;
  if (p.lite) {
    return (
      <div ref={box} className="pcard pcard-lite" role="dialog" aria-label={p.name} style={pos ? { left: pos.left, top: pos.top } : { left: -9999, top: 0 }} onKeyDown={(e) => e.stopPropagation()}>
        <LiteCard p={p} />
      </div>
    );
  }
  const game = isGamePath(path);
  const profile = `/u/${encodeURIComponent(p.user)}`;
  return (
    <div ref={box} className="pcard" role="dialog" aria-label={p.name} style={pos ? { left: pos.left, top: pos.top } : { left: -9999, top: 0 }} onKeyDown={(e) => e.stopPropagation()}>
      <div className="pcard-head">
        { }
        <CardAvatar user={p.user}><span className="fr-avatar">{p.flair ? <Flair id={p.flair} size={22} /> : <span className="fr-initial">{p.name[0]?.toUpperCase()}</span>}</span></CardAvatar>
        <span className="pcard-names">
          <b>{p.plus && <><PlusMark /> </>}<ClanTag name={p.user} />{p.name}<CardFlag user={p.user} /></b>
          {p.title && null}
          <BoardTitleMark t={p.board} full />
          <span className="muted">@{p.user}{p.level !== undefined && !p.hideLevel ? ` · ${p.level}°` : ''}</span>
          
          {rel === 'friend' && null}
        </span>
        <button className="pcard-x" onClick={closeCard} aria-label="Close"><IconX size={14} /></button>
      </div>
      {/* opened from a forum post: their forum numbers (pages/Forum.tsx) */}
      {p.forum && <p className="pcard-forum muted small" data-testid="pcard-forum">Forum posts {p.forum.posts.toLocaleString()} · Thanks {p.forum.thanks.toLocaleString()}</p>}
      {/* a friend: where they are, Join and Ask */}
      {rel === 'friend' && <CardFriendWhere user={p.user} />}
      {/* in a game: that game's ranked queue (a duel shows the Duels tier) */}
      <CardRank user={p.user} queue={(game && liveRatedQueue()) || 'ctf'} />
      <CardBio user={p.user} />
      
      <CardGifts user={p.user} name={p.name} />
      <CardHeirlooms user={p.user} />
      <div className="pcard-actions">
        { }
        <Link to={profile} className="btn sm ghost" data-testid="pcard-profile" onClick={closeCard}>Profile</Link>
        {rel !== 'self' && <FriendButton name={p.user} guestHint />}
        {/* friends, or anyone else (a whisper while they're on: server/social.ts strangerRefusal), after a game too */}
        {me && rel && rel !== 'self' && rel !== 'blocked' && (
          <button className="btn sm ghost" data-testid="pcard-message" onClick={() => messageUser(p.user)}><IconMessage size={15} />Message</button>
        )}
        {rel === 'friend' && <CallButton name={p.user} label={p.name} />}
        {rel === 'friend' && <button className="btn sm ghost" data-testid="pcard-unfriend" onClick={() => void removeFriend(p.user, p.name).then((ok) => ok && closeCard())}>Remove friend</button>}
        { }
        {game && rel !== 'self' && whisperName(p) && !(me && rel && rel !== 'blocked') && (messageState(p) === 'signin' ? (
          <SignInToMessage className="btn sm ghost" onClick={closeCard} />
        ) : (
          <button className="btn sm ghost" onMouseDown={(e) => e.preventDefault()} onClick={() => { closeCard(); whisperTo(p); }}><IconMessage size={15} />Message</button>
        ))}
        <IgnoreButton player={{ user: p.user, name: p.name }} chat={game} />
        {game && rel !== 'self' && <HornMuteButton player={{ user: p.user, name: p.name }} />}
        {game && <VoiceMuteButton p={{ user: p.user, name: p.name }} />}
      </div>
      
    </div>
  );
}

/* a friend's card: where they are now, with Join and Ask (friendWhere) */
function CardFriendWhere({ user }: { user: string }) {
  const friends = useFriends(15_000);
  const f = friends?.friends.find((x) => x.name.toLowerCase() === user.toLowerCase());
  if (!f || f.presence.state === 'offline') return null;
  return (
    <div className="pcard-where" data-testid="pcard-where">
      <span className={`fr-status ${f.presence.state}`}><i />{friendWhere(f)}</span>
      <FriendGo f={f} onDone={closeCard} />
    </div>
  );
}

/* A bot's or a guest's card: no profile to show, so what they are, and for a guest in this game with you Whisper and
   Mute (lib/ignore.ts, by their id in this game) */
function LiteCard({ p }: { p: CardPlayer }) {
  const bot = p.lite === 'bot';
  const target = { id: p.id, name: p.name };
  /* (whisperName: in this game, not you; a bot never) */
  const here = !bot && p.id !== undefined && !!whisperName(target);
  return (
    <>
      <div className="pcard-head">
        <span className={`fr-avatar pcard-lite-ava${bot ? ' bot' : ''}`}>
          {bot ? <IconBot size={18} /> : p.team === 1 || p.team === 2 ? <LookBall skin={p.skin} team={p.team as Team} size={24} /> : <span className="fr-initial">{p.name[0]?.toUpperCase()}</span>}
        </span>
        <span className="pcard-names">
          <b><Clean name text={p.name} /></b>
          <span className="muted">{bot ? botTagText({ botLevel: p.botLevel as BotLevel | undefined }) : 'Guest'}</span>
        </span>
        <button className="pcard-x" onClick={closeCard} aria-label="Close"><IconX size={14} /></button>
      </div>
      <p className="pcard-lite-note">{bot ? 'Bots are computer players.' : 'Guests have no profile.'}</p>
      {here && (
        <div className="pcard-actions">
          {messageState(target) === 'signin' ? (
            <SignInToMessage className="btn sm ghost" onClick={closeCard} />
          ) : (
            <button className="btn sm ghost" onMouseDown={(e) => e.preventDefault()} onClick={() => { closeCard(); whisperTo(target); }}><IconMessage size={15} />Message</button>
          )}
          <IgnoreButton player={{ id: p.id, name: p.name }} />
          <HornMuteButton player={{ id: p.id, name: p.name }} />
        </div>
      )}
    </>
  );
}

/* ---------- presence ---------- */

export const friendWhere = (f: Friend): string => chatWhereText(f);
/* where Join takes you: a game (to play, or to watch when it's full), a place, a group; null when it can't */
export function friendJoin(f: Friend): { label: 'Join' | 'Spectate'; go: () => Promise<string | null> } | null {
  const p = f.presence;
  /* (Unavailable: the server sends no way in; nothing here either) */
  if (p.state !== 'offline' && p.busy) return null;
  if (p.state === 'game') {
    if (p.place) {
      const owner = p.place.owner;
    }
    /* (the server says which: join only with a free seat, watch only with room to watch, server/social.ts presenceOf;
       a seated player in a game is asked before leaving it, as any way out) */
    const way = presenceWay(p);
    if (!way) return null;
    return { label: way.label, go: async () => (navigate(way.to), null) };
  }
  const code = f.group?.open ? f.group.code : undefined;
  if (code) {
    return {
      label: 'Join',
      go: () => joinGroup(code).then(() => (navigate(`/group/${code}`), null), (e) => (e as Error).message),
    };
  }
  return null;
}
/* Join and Ask for a friend who's on */
function FriendGo({ f, onDone }: { f: Friend; onDone?: () => void }) {
  const [asked, setAsked] = useState(false);
  const [err, setErr] = useState('');
  const path = useLocation();
  if (f.presence.state === 'offline') return null;
  const j = friendJoin(f);
  /* (already in their game) */
  const here = f.presence.state === 'game' && !!f.presence.join && path + location.search === f.presence.join;
  const ask = async () => {
    setErr('');
    try {
      await api(`/messages/${encodeURIComponent(f.name)}`, { method: 'POST', body: { text: 'Can I join you?' } });
      setAsked(true);
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  return (
    <span className="friend-go" data-testid="friend-go">
      {j && !here && (
        <button className="btn sm primary" data-testid="friend-join" onMouseDown={(e) => e.preventDefault()} onClick={() => void j.go().then((e) => (e ? setErr(e) : onDone?.()))}>{j.label}</button>
      )}
      {!here && <button className="btn sm ghost" data-testid="friend-ask" disabled={asked} onMouseDown={(e) => e.preventDefault()} onClick={() => void ask()}>{asked ? 'Asked' : 'Ask'}</button>}
      {err && <span className="friend-go-err">{err}</span>}
    </span>
  );
}

/* ---------- a message thread ---------- */

const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const when = (t: number) => {
  const d = new Date(t), now = new Date();
  if (d.toDateString() === now.toDateString()) return clock(t);
  const y = new Date(now.getTime() - 864e5);
  if (d.toDateString() === y.toDateString()) return `Yesterday ${clock(t)}`;
  return `${d.toLocaleDateString([], { month: 'short', day: 'numeric', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' })} ${clock(t)}`;
};

/* `param`: the page's name in the URL (the Messages page); the dock keeps it out. Page 1 is the newest DM_PER
   messages (server/social.ts); the pager sits above the list, Next goes further back. */
/* every: how often an open thread asks for new messages (the game page's side column asks more often); bare: no head
   (the chat panel's own head names them, ui/chatPanel.tsx) */
export function Thread({ name, onBack, dock, param = false, every = 8000, bare }: { name: string; onBack?: () => void; dock?: boolean; param?: string | false; every?: number; bare?: boolean }) {
  const me = useMe();
  const friends = useFriends();
  const [page, setPage] = usePage({ param, reset: name });
  const [msgs, setMsgs] = useState<DmMessage[] | null>(null);
  const [info, setInfo] = useState<PageInfo | null>(null);
  const [who, setWho] = useState<SocialUser | null>(null);
  const [relation, setRelation] = useState<Relation | null>(null);
  /* (whispers: the server says whether you can write to them now, friends or not) */
  const [canSend, setCanSend] = useState(false);
  /* why not, the server's words (their Who can message me, or offline: server/social.ts strangerRefusal) */
  const [why, setWhy] = useState<string | null>(null);
  const [err, setErr] = useState('');
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const lastId = useRef(0);
  const input = useRef<HTMLTextAreaElement>(null);
  const shownFor = useRef('');

  useEffect(() => {
    setViewing(name, list.current);
    return () => setViewing(null);
  }, [name]);

  useEffect(() => {
    let live = true;
    let loaded = false;
    /* another thread starts empty; another page of this one keeps the old page up until the new one is in */
    if (shownFor.current !== name) setMsgs(null);
    shownFor.current = name;
    setErr('');
    lastId.current = 0;
    api<{ with: SocialUser; relation: Relation; canSend?: boolean; why?: string; messages: DmMessage[]; more: boolean; total?: number; page?: number; per?: number }>(`/messages/${encodeURIComponent(name)}?page=${page}`)
      .then((r) => {
        if (!live) return;
        setWho(r.with);
        setRelation(r.relation);
        setCanSend(r.relation === 'friend' || !!r.canSend);
        setWhy(r.why ?? null);
        loaded = true;
        setMsgs(r.messages);
        setInfo(pageOf(r.total ?? r.messages.length, r.page ?? 1, r.per ?? (r.messages.length || 1)));
        lastId.current = r.messages[r.messages.length - 1]?.id ?? 0;
        void pollNow();
      })
      .catch((e) => live && setErr(e.message));
    /* new messages while it's open, onto the newest page; and any deleted since the last look (by the server's clock) */
    let since = Date.now() - 60_000;
    const t = setInterval(() => {
      /* (an empty thread asks too, so the first message in it shows; one that isn't on screen, as in a game kept behind
         another page, doesn't: asking marks the thread read, and that person's messages would raise no banner) */
      if (document.hidden || !live || page !== 1 || !loaded || !list.current?.getClientRects().length) return;
      api<{ relation: Relation; canSend?: boolean; why?: string; messages: DmMessage[]; now?: number; deleted?: number[] }>(`/messages/${encodeURIComponent(name)}?after=${lastId.current}&since=${since}`)
        .then((r) => {
          if (!live) return;
          if (r.now) since = r.now - 2000;
          setRelation(r.relation);
          setCanSend(r.relation === 'friend' || !!r.canSend);
        setWhy(r.why ?? null);
          const gone = new Set(r.deleted ?? []);
          if (gone.size) setMsgs((cur) => (cur ?? []).map((m) => (gone.has(m.id) && !m.deleted ? { ...m, text: '', invite: undefined, deleted: true } : m)));
          if (!r.messages.length) return;
          lastId.current = r.messages[r.messages.length - 1].id;
          setMsgs((cur) => {
            const have = new Set((cur ?? []).map((m) => m.id));
            return [...(cur ?? []), ...r.messages.filter((m) => !have.has(m.id))];
          });
          if (r.messages.some((m) => !m.mine)) void pollNow();
        })
        .catch(() => {});
    }, every);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [name, page]);

  /* stuck to the newest message through resizes; scrolled up, a New messages chip (ui/stickBottom.ts); another thread or
     page starts at its bottom */
  const stick = useChatStick<HTMLDivElement>(`${msgs === null ? 'loading' : msgs[msgs.length - 1]?.id ?? 'none'}`, { reset: `${name}|${page}|${msgs === null}`, ext: list });

  const send = async (body: { text?: string; invite?: boolean }) => {
    setSending(true);
    setErr('');
    try {
      const r = await api<{ message: DmMessage }>(`/messages/${encodeURIComponent(name)}`, { method: 'POST', body });
      stick.down();
      /* an older page: back to the newest, where it is */
      if (page !== 1) setPage(1);
      else {
        lastId.current = Math.max(lastId.current, r.message.id);
        setMsgs((cur) => [...(cur ?? []), r.message]);
      }
      if (body.text !== undefined) setText('');
    } catch (e) {
      setErr((e as Error).message);
    }
    setSending(false);
    input.current?.focus();
  };

  const unsend = async (m: DmMessage) => {
    if (!(await confirmUi('Delete this message for both of you?', { ok: 'Delete', danger: true }))) return;
    try {
      await api('/messages/delete', { method: 'POST', body: { id: m.id } });
      setMsgs((cur) => (cur ?? []).map((x) => (x.id === m.id ? { ...x, text: '', invite: undefined, deleted: true } : x)));
      void pollNow();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const block = async () => {
    if (!(await confirmUi(`Block ${who ? shown(who) : name}? They can’t message you or send requests.`, { ok: 'Block', danger: true }))) return;
    try {
      setRelation(await friendAction('block', name));
      setMsgs([]);
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const fr = friends?.friends.find((f) => f.name.toLowerCase() === name.toLowerCase());
  const lastMine = msgs ? [...msgs].reverse().find((m) => m.mine) : undefined;
  const profile = `/u/${encodeURIComponent(who?.name ?? name)}`;

  return (
    <div className={`thread${dock ? ' in-dock' : ''}`} onKeyDown={(e) => e.stopPropagation()}>
      {!bare && <div className="thread-head">
        {onBack && <button className="s-icon thread-back" onClick={onBack} aria-label="Back"><IconBack size={18} /></button>}
        {who && <Avatar u={who} size={20} />}
        <div className="thread-who">
          {/* (in a game too: this tab, Back to game in the top bar) */}
          <Link to={profile} data-testid="thread-profile"><b>{who ? shown(who) : name}</b></Link>
          {fr ? <PresenceLine p={fr.presence} /> : who && <span className="muted small">@{who.name}</span>}
        </div>
        <div className="thread-tools">
          {relation === 'friend' && friends?.inGame && (
            <button className="btn sm ghost" disabled={sending} onClick={() => send({ invite: true })}>{dock ? 'Invite' : <><span className="inv-long">Invite to game</span><span className="inv-short">Invite</span></>}</button>
          )}
          {!dock && relation && relation !== 'blocked' && <button className="btn sm ghost thread-block" onClick={block}>Block</button>}
          {dock && <button className="s-icon" onClick={closeDock} aria-label="Close"><IconX size={16} /></button>}
        </div>
      </div>}
      <div className="thread-list chat-stick" ref={stick.ref} onScroll={stick.onScroll}>
        {info && <Pager info={info} onPage={setPage} label="Message pages" className="tight thread-pager" testId="dm-pager" />}
        {msgs === null && !err && <div className="thread-empty muted">Loading</div>}
        {msgs && msgs.length === 0 && <div className="thread-empty muted">{relation === 'blocked' ? 'You blocked this player.' : 'No messages yet.'}</div>}
        {msgs?.map((m, i) => {
          const prev = msgs[i - 1];
          const gap = !prev || m.at - prev.at > 10 * 60_000;
          return (
            <div key={m.id} className={`msg-wrap${m.mine ? ' mine' : ''}`}>
              {gap && <div className="msg-time">{when(m.at)}</div>}
              <div className={`msg${m.mine ? ' mine' : ''}${m.invite ? ' invite' : ''}${m.deleted ? ' deleted' : ''}`} title={when(m.at)} data-testid={m.deleted ? 'msg-deleted' : undefined}>
                {m.deleted ? (
                  <span className="msg-text">Message deleted</span>
                ) : m.invite ? (
                  <div className="msg-invite">
                    <span>{m.invite.join.startsWith('/group/') ? (m.mine ? `You invited them to ${m.invite.map || 'your group'}` : m.invite.map ? `Join ${m.invite.map}` : 'Join my group') : m.mine ? `You invited them to a game on ${m.invite.map}` : `Join my game on ${m.invite.map}`}</span>
                    {!m.mine && <button className="btn sm primary" onClick={() => { closeDock(); navigate(m.invite!.join); }}>Join</button>}
                  </div>
                ) : (
                  <>
                    { }
                    {m.about && <AboutCard a={m.about} />}
                    <span className="msg-text"><ChatText text={m.text} /></span>
                  </>
                )}
              </div>
              {/* your own: Delete, for both of you (server/social.ts /api/messages/delete) */}
              {m.mine && !m.deleted && (
                <button className="msg-report msg-del" data-testid="msg-delete" onClick={() => void unsend(m)}>Delete</button>
              )}
              {m === lastMine && m.read && i === msgs.length - 1 && <div className="msg-seen">Seen</div>}
            </div>
          );
        })}
        {stick.chip}
      </div>
      {err && <div className="form-err thread-err">{err}</div>}
      {/* (the chat panel's thread has Send feedback in its ⋯ menu: chatPanel.tsx ChatMenu) */}
      {!bare && <ChatFeedback />}
      {me && relation !== 'blocked' && (relation === 'friend' || canSend) ? (
        <form
          className="thread-compose"
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim() && !sending) void send({ text });
          }}
        >
          <textarea
            ref={input}
            rows={1}
            value={text}
            maxLength={MAX_DM}
            placeholder="Message"
            aria-label="Message"
            onChange={(e) => {
              setText(e.target.value);
              const el = e.target;
              el.style.height = 'auto';
              el.style.height = `${Math.min(el.scrollHeight, 110)}px`;
            }}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                if (text.trim() && !sending) void send({ text });
              }
            }}
          />
          {text.length > MAX_DM - 100 && <span className="thread-count">{text.length}/{MAX_DM}</span>}
          <ChatFilters />
          <button className="btn primary sm thread-send" disabled={!text.trim() || sending} aria-label="Send"><IconSend size={16} /></button>
        </form>
      ) : relation && relation !== 'blocked' ? (
        <div className="thread-locked">
          <span className="muted small" data-testid="thread-why">{why === 'You can’t message this player.' /* (shared/privacyChoices.ts MSG_SHUT, not imported: this file is on every page) */ ? why : 'Only friends can message when they’re offline.'}</span>
          <FriendButton name={name} />
        </div>
      ) : relation === 'blocked' ? (
        <div className="thread-locked">
          <button className="btn sm ghost" onClick={async () => { setRelation(await friendAction('unblock', name).catch(() => 'blocked' as Relation)); }}>Unblock</button>
        </div>
      ) : null}
    </div>
  );
}

function AboutCard({ a }: { a: NonNullable<DmMessage['about']> }) {
  const num = (x: number) => x.toLocaleString('en-US');
  return (
    <span className={`dm-about r-${a.rarity}`} style={{ ['--dm-rc' as string]: undefined }} data-testid="dm-about">
      <b>{a.name}</b>
      <span>{a.state === 'sold' ? 'Sold' : a.state === 'ended' ? 'Listing ended' : `Listed at ${num(a.ask)}`}{a.offer !== null ? ` · Offer ${num(a.offer)}` : ''}</span>
      {a.state === 'open' && <Link to={`/learn`}>See it</Link>}
    </span>
  );
}

/* ---------- the dock (game pages) ---------- */

function DmDock() {
  const { dock } = useSocial();
  const path = useLocation();
  useEffect(() => {
    if (!isGamePath(path)) closeDock();
  }, [path]);
  if (!dock) return null;
  return (
    <div className="dm-dock">
      <Thread key={dock} name={dock} dock />
    </div>
  );
}

/* ---------- toasts ---------- */

function SocialToasts() {
  const { toasts } = useSocial();
  const path = useLocation();
  const [notes, setNotes] = useState<{ key: number; text: string }[]>([]);
  useEffect(() => {
    let k = 0;
    const on = (e: Event) => {
      const n = { key: ++k, text: String((e as CustomEvent).detail) };
      setNotes((l) => [...l.slice(-1), n]);
      setTimeout(() => setNotes((l) => l.filter((x) => x.key !== n.key)), 4000);
    };
    window.addEventListener('tb-social-note', on);
    return () => window.removeEventListener('tb-social-note', on);
  }, []);
  useEffect(() => {
    for (const t of toasts) {
      /* (Unavailable, the chat's status: messages come quietly, counted on the chat button and its list, no banner) */
      if (t.kind === 'message' && getSettings().chatBusy === true && getSettings().showOnline !== false) {
        dismissToast(t.key);
        continue;
      }
      pushBanner({
        kind: t.kind === 'message' ? 'liveMsg' : t.kind === 'gift' ? 'liveGifts' : 'liveFriends',
        from: t.from,
        text: t.text,
        src: t.kind,
        open: () => {
          if (t.kind === 'message') messageUser(t.from.name);
          /* (a game page too: the game is kept behind the page, Back to your game on Play: lib/gameKeep.ts) */
          else navigate(t.kind === 'gift' ? lockerPath() : '/friends');
        },
      });
      dismissToast(t.key);
    }
  }, [toasts]);
  /* (the live region stays on the page, empty, so a screen reader is already listening when a note comes: a11y) */
  if (!notes.length) return <div className="stoasts" aria-live="polite" />;
  return (
    <div className={`stoasts${isGamePath(path) ? ' in-game' : ''}`} aria-live="polite">
      {notes.map((n) => <div key={n.key} className="stoast note">{n.text}</div>)}
    </div>
  );
}

/* ---------- invite friends (custom-game lobby) ---------- */

/* `group`: invite to that group (Group page) instead of the game you're in */
export function InviteFriends({ group }: { group?: string } = {}) {
  const me = useMe();
  const friends = useFriends(10_000);
  const [open, setOpen] = useState(false);
  const [sent, setSent] = useState<Set<string>>(new Set());
  const [q, setQ] = useState('');
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    setQ('');
    void loadFriends();
    const close = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [open]);
  const [found, setFound] = useState<SocialUser[]>([]);
  useEffect(() => {
    const t = q.trim();
    if (!group || !open || t.length < 2) return setFound([]);
    const id = setTimeout(() => void api<{ users: SocialUser[] }>(`/users/search?q=${encodeURIComponent(t)}`).then((r) => setFound(r.users)).catch(() => {}), 250);
    return () => clearTimeout(id);
  }, [q, group, open]);
  if (!me) return null;
  /* online first, then A to Z; the search matches the name or display name */
  const all = friends?.friends ?? [];
  const needle = q.trim().toLowerCase();
  const friendRows = all
    .filter((f) => !needle || f.name.toLowerCase().includes(needle) || shown(f).toLowerCase().includes(needle))
    .sort((a, b) => Number(b.presence.state !== 'offline') - Number(a.presence.state !== 'offline') || shown(a).localeCompare(shown(b)));
  const isFriend = new Set(all.map((f) => f.name.toLowerCase()));
  const others = found.filter((u) => !isFriend.has(u.name.toLowerCase()) && u.name.toLowerCase() !== me.name.toLowerCase());
  const list: (SocialUser & { presence?: Presence })[] = [...friendRows, ...others];
  const invite = async (name: string) => {
    try {
      if (group) await api(`/groups/${group}/invite`, { method: 'POST', body: { name } });
      else await api(`/messages/${encodeURIComponent(name)}`, { method: 'POST', body: { invite: true } });
      setSent((s) => new Set(s).add(name));
    } catch (e) {
      note((e as Error).message);
    }
  };
  return (
    <div className="invite-friends" ref={box}>
      <button className="btn" data-testid="invite-open" onClick={() => setOpen((o) => !o)} aria-expanded={open}>{group ? 'Invite' : 'Invite friends'}</button>
      {open && (
        <div className="invite-pop" onKeyDown={(e) => e.stopPropagation()}>
          {(all.length > 0 || group) && (
            <input className="invite-search" data-testid="invite-search" autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={group ? 'Search a name' : `Search ${all.length} friends`} aria-label={group ? 'Search players' : 'Search friends'} />
          )}
          {!friends ? (
            <div className="muted small invite-empty">Loading</div>
          ) : (all.length > 0 || (group && needle)) && list.length === 0 ? (
            <div className="muted small invite-empty">{group ? `No player matches “${q.trim()}”` : `No friend matches “${q.trim()}”`}</div>
          ) : list.length === 0 ? (
            <div className="muted small invite-empty">No friends yet. <a href="/friends" target="_blank" rel="noreferrer">Find players</a></div>
          ) : (
            <PagedList items={list} per={PER.popover} param={false} reset={needle} keyOf={(f) => f.name} label="Friend pages" className="tight" testId="invite-pager" render={(f) => (
              <div className="invite-row">
                <Avatar u={f} size={16} />
                <span className="invite-name">
                  <b>{shown(f)}</b>
                  {f.presence && <PresenceLine p={f.presence} />}
                </span>
                { }
                {!me.kid && (
                  <button className="btn sm ghost" data-testid="invite-message" onClick={() => { setOpen(false); messageUser(f.name); }} aria-label={`Message ${shown(f)}`}>Message</button>
                )}
                <button className="btn sm" data-testid="invite-send" disabled={sent.has(f.name)} onClick={() => invite(f.name)}>{sent.has(f.name) ? 'Invited' : 'Invite'}</button>
              </div>
            )} />
          )}
        </div>
      )}
    </div>
  );
}

/* ---------- admin: reported messages ---------- */

/* ---------- mounted once, beside the app ---------- */

export function SocialLayer() {
  const me = useMe();
  useEffect(() => startSocial(me), [me?.id ?? (me === null ? 0 : -1)]);
  return (
    <>
      <PlayerCardHost />
      <PresencePing />
      <DmDock />
      <SocialToasts />
    </>
  );
}
