/* Global chat: a collapsible panel on the Home and Games pages (never in a match). Server: src/server/chat.ts and
 chatCore.ts. The list rides the combined poll (lib/pulse.ts): every 4 s while open and the tab is in use, every 30 s
 closed, never in a hidden tab. Messages are plain text. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api';
import { refreshMe, useMe } from '../lib/me';
import { pulseNow, usePulse, usePulseNeed } from '../lib/pulse';
import { useSettings } from '../lib/settings';
import { useSocial } from '../lib/social';
import { isHiddenUser, useIgnores } from '../lib/ignore';
import { MAX_CHAT, type ChatMessage } from '../../shared/social';
import { Flair, Link } from './bits';
import { PlusIcon } from './storebits';
import { IconSend, PlayerName } from './socialBits';
import './chat.css';
import { ChatFilters } from './chatFilters';
import { confirmUi } from './confirmUi';
import { ChatFeedback } from './feedback';
import { ChatText } from './groupEmbed';
import { useChatStick } from './stickBottom';

const OPEN_KEY = 'tagballs.chatOpen';

import { ago, mutedFor } from '../lib/chatTime';

export function GlobalChat() {
  const s = useSettings();
  const me = useMe();
  /* (none for an account under 13: server/privacy.ts) */
  if (!s.globalChat || me?.kid) return null;
  return <ChatPanel />;
}

function ChatPanel() {
  const me = useMe();
  const { friends } = useSocial();
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem(OPEN_KEY) !== '0';
    } catch {
      return true;
    }
  });
  /* the list comes on the combined poll (lib/pulse.ts): every 4 s while open and the tab is in use, every 30 s closed,
     not at all in a hidden tab. It's the same list for everyone (the Worker caches it); blocked players are left out
     and your own lines marked here. */
  const pulse = usePulse<{ rev: string; messages?: ChatMessage[] }>('chat');
  usePulseNeed({ chat: true, every: open ? 4000 : 30_000 });
  const [removed, setRemoved] = useState<Set<number>>(new Set());
  /* players you ignore (and blocked ones, filtered here and on the server for older pages) */
  useIgnores();
  /* signed in: wait for your blocks before showing lines (a few seconds at most) */
  const [blocksWait, setBlocksWait] = useState(true);
  useEffect(() => {
    const t = setTimeout(() => setBlocksWait(false), 4000);
    return () => clearTimeout(t);
  }, []);
  const blocked = useMemo(() => new Set((friends?.blocked ?? []).map((b) => b.name.toLowerCase())), [friends?.blocked]);
  const myName = me?.name.toLowerCase();
  const msgs = useMemo<ChatMessage[] | null>(() => {
    if (!pulse?.messages || (me && !friends && blocksWait)) return null;
    return pulse.messages
      .filter((m) => !blocked.has(m.user.toLowerCase()) && !removed.has(m.id))
      .map((m) => (myName && m.user.toLowerCase() === myName ? { ...m, mine: true } : m));
  }, [pulse, blocked, removed, myName, !!friends, blocksWait]);
  const mutedUntil = me?.mutedUntil && me.mutedUntil > Date.now() ? me.mutedUntil : 0;
  const canPost = !!me && !mutedUntil;
  const [text, setText] = useState('');
  const [err, setErr] = useState('');
  const [sending, setSending] = useState(false);
  const [, setTick] = useState(0);
  const errTimer = useRef<ReturnType<typeof setTimeout>>();

  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 30_000);
    return () => {
      clearTimeout(errTimer.current);
      clearInterval(t);
    };
  }, []);

  /* stuck to the newest line; scrolled up, a New messages chip (ui/stickBottom.ts) */
  const stick = useChatStick(msgs?.[msgs.length - 1]?.id ?? (msgs === null ? 'loading' : 'none'), { reset: `${open}|${msgs === null}` });

  const toggle = () => {
    const next = !open;
    setOpen(next);
    try {
      localStorage.setItem(OPEN_KEY, next ? '1' : '0');
    } catch {
      /* not saved; fine for this visit */
    }
  };

  const showErr = (m: string) => {
    setErr(m);
    clearTimeout(errTimer.current);
    errTimer.current = setTimeout(() => setErr(''), 5000);
  };

  const send = async () => {
    const t = text.trim();
    if (!t || sending) return;
    setSending(true);
    try {
      await api<{ message: ChatMessage }>('/chat', { method: 'POST', body: { text: t } });
      setText('');
      setErr('');
      stick.down();
      pulseNow(false);
    } catch (e) {
      const m = (e as Error).message;
      showErr(m);
      /* muted meanwhile: who you are (with the mute) again */
      if (/muted/i.test(m)) void refreshMe();
    }
    setSending(false);
  };

  const remove = async (m: ChatMessage) => {
    if (!(await confirmUi(`Delete this message from ${m.name}?`, { ok: 'Delete', danger: true }))) return;
    try {
      await api(`/chat/${m.id}`, { method: 'DELETE' });
      setRemoved((r) => new Set(r).add(m.id));
      pulseNow(false);
    } catch (e) {
      showErr((e as Error).message);
    }
  };

  const now = Date.now();
  return (
    <section className={`panel gchat${open ? ' open' : ''}`} aria-label="Chat">
      <button type="button" className="gchat-head" onClick={toggle} aria-expanded={open}>
        <h2>Chat</h2>
        {!open && msgs && msgs.length > 0 && (
          <span className="gchat-peek">
            <b>{msgs[msgs.length - 1].name}</b> {msgs[msgs.length - 1].text}
          </span>
        )}
        <svg className="gchat-chev" width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m6 9 6 6 6-6" /></svg>
      </button>
      {open && (
        <>
          <div className="gchat-list chat-stick" ref={stick.ref} onScroll={stick.onScroll}>
            {msgs === null ? (
              <div className="skel" style={{ height: 96, margin: 4 }} />
            ) : msgs.length === 0 ? (
              <p className="gchat-empty muted">No messages yet.</p>
            ) : (
              msgs.filter((m) => !isHiddenUser(m.user)).map((m) => (
                <div key={m.id} className={`gc-line${m.mine ? ' mine' : ''}`}>
                  <span className="gc-who">
                    {m.flair && <Flair id={m.flair} size={14} />}
                    {m.plus && <PlusIcon />}
                    <PlayerName player={{ user: m.user, name: m.name, flair: m.flair, level: m.level, plus: m.plus }} className={`gc-name${m.reserved ? ' reserved' : ''}`} />
                    <time className="gc-time" dateTime={new Date(m.at).toISOString()} title={new Date(m.at).toLocaleString()}>{ago(m.at, now)}</time>
                  </span>{' '}
                  <span className="gc-text"><ChatText text={m.text} /></span>
                  {m.repeat && <span className="gc-rep" title={`Sent ${m.repeat} times`}>×{m.repeat}</span>}
                  { }
                  <span className="gc-tools">
                    
                  </span>
                </div>
              ))
            )}
            {stick.chip}
          </div>
          {err && <div className="form-err gchat-err">{err}</div>}
          <ChatFeedback />
          {me === undefined ? null : !me ? (
            <div className="gchat-foot">
              <Link to="/account" className="btn sm ghost">Sign in to chat</Link>
            </div>
          ) : !canPost && mutedUntil ? (
            <div className="gchat-foot muted small">You’re muted{mutedFor(mutedUntil)}.</div>
          ) : (
            <form
              className="gchat-compose"
              onSubmit={(e) => {
                e.preventDefault();
                void send();
              }}
            >
              <input value={text} onChange={(e) => setText(e.target.value)} maxLength={MAX_CHAT} placeholder="Say something" aria-label="Chat message" disabled={!canPost} />
              {text.length > MAX_CHAT - 40 && <span className="thread-count">{text.length}/{MAX_CHAT}</span>}
              <ChatFilters />
              <button className="btn primary sm gchat-send" disabled={!text.trim() || sending || !canPost} aria-label="Send"><IconSend size={16} /></button>
            </form>
          )}
        </>
      )}
    </section>
  );
}
