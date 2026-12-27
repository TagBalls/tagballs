import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { loadFriendsIfOlder, pollNow, useFriends } from '../lib/social';
import { addFchat, patchFchat, setFchatOpen } from '../lib/friendChats';
import { FCHAT_MAX_ADD, FCHAT_MAX_PEOPLE, FCHAT_MIN_ADD, fchatMerge, type FChatData, type FChatLine, type FChatSummary } from '../../shared/friendChats';
import { MAX_DM, type SocialUser } from '../../shared/social';
import { Avatar, IconSend, PlayerName, shown as shownName } from './social';
import { PresenceDot } from './chatPanel';
import { ChatText } from './groupEmbed';
import { ChatFilters } from './chatFilters';
import { useChatStick } from './stickBottom';
import { Link } from './bits';
import { IconSearch } from './icons';
import { CallFriendsButton } from './callSection';
import './friendChat.css';

/* ---------- the friend picker ---------- */

/* `chat`: adding to this chat (its members are left out); else a new one. onDone: the chat to open */
export function FChatPicker({ chat, onDone }: { chat?: FChatSummary | null; onDone: (id: number) => void }) {
  const friends = useFriends();
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => void loadFriendsIfOlder(5_000), []);
  const inChat = new Set((chat?.members ?? []).map((m) => m.name.toLowerCase()));
  const room = chat ? FCHAT_MAX_PEOPLE - 1 - (chat.members.length) : FCHAT_MAX_ADD;
  const all = (friends?.friends ?? []).filter((f) => !inChat.has(f.name.toLowerCase()));
  const needle = q.trim().toLowerCase();
  const list = needle ? all.filter((f) => f.name.toLowerCase().includes(needle) || (f.displayName ?? '').toLowerCase().includes(needle)) : all;
  const min = chat ? 1 : FCHAT_MIN_ADD;
  const toggle = (name: string) => setPicked((p) => (p.includes(name) ? p.filter((x) => x !== name) : p.length >= room ? p : [...p, name]));
  const go = async () => {
    setBusy(true);
    setErr('');
    try {
      if (chat) {
        const r = await api<{ members: SocialUser[] }>(`/fchats/${chat.id}/add`, { method: 'POST', body: { names: picked } });
        patchFchat(chat.id, (c) => ({ ...c, members: r.members }));
        onDone(chat.id);
      } else {
        const r = await api<{ chat: FChatSummary }>('/fchats', { method: 'POST', body: { names: picked } });
        addFchat(r.chat);
        onDone(r.chat.id);
      }
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };
  if (friends && !friends.friends.length) {
    return (
      <div className="cp-empty cp-none" data-testid="fchat-no-friends">
        <p className="muted">Add friends first</p>
        <Link className="link" to="/friends">Friends</Link>
      </div>
    );
  }
  return (
    <div className="fc-pick" data-testid="fchat-picker" onKeyDown={(e) => e.stopPropagation()}>
      <label className="fc-search">
        <IconSearch size={14} />
        <input data-pw-input data-testid="fchat-search" value={q} placeholder="Search friends" aria-label="Search friends" maxLength={40} onChange={(e) => setQ(e.target.value)} />
      </label>
      <div className="fc-pick-list" role="group" aria-label="Friends">
        {!friends && <div className="cp-empty muted">Loading</div>}
        {friends && !list.length && <div className="cp-empty muted">{all.length ? 'No friends by that name' : 'All your friends are in it'}</div>}
        {list.map((f) => {
          const on = picked.includes(f.name);
          return (
            <label key={f.name} className={`fc-pick-row${on ? ' on' : ''}`} data-testid="fchat-pick-row" data-name={f.name}>
              <input type="checkbox" checked={on} disabled={!on && picked.length >= room} onChange={() => toggle(f.name)} />
              <span className="cp-face"><Avatar u={f} size={26} /><PresenceDot p={f.presence} /></span>
              <span className="fc-pick-name">{shownName(f)}</span>
            </label>
          );
        })}
      </div>
      {err && <p className="form-err pw-err" data-testid="fchat-pick-err">{err}</p>}
      <div className="fc-pick-foot">
        <span className="muted small" data-testid="fchat-picked">{picked.length ? `${picked.length} picked` : ''}</span>
        <button type="button" className="btn primary sm" data-testid="fchat-start" disabled={busy || picked.length < min} onClick={() => void go()}>{chat ? 'Add' : 'Start'}</button>
      </div>
    </div>
  );
}

/* ---------- the conversation ---------- */

interface Shown extends FChatLine {
  /* not on the server yet: sending, or refused (its reason) */
  temp?: number;
  failed?: string;
}
/* a new line key (server/friendChats.ts FCHAT_KEY: 8 to 40 of A-Z a-z 0-9 _ -) */
const fchatKey = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (x) => x.toString(36).padStart(2, '0')).join('').slice(0, 20);
const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/* `on`: the panel shows it (closed, it asks nothing); keyed by its id (another chat starts afresh); onLeave: Leave chat
   once everyone else left; onGone: the server no longer lets this account read it (out of the chat, or marked under 13:
   404 or 403 on the 4 s ask), after its lines are dropped here */
export function FChatThread({ id, on, onLeave, onGone }: { id: number; on: boolean; onLeave: () => void; onGone: () => void }) {
  const friends = useFriends();
  const [lines, setLines] = useState<Shown[] | null>(null);
  const [members, setMembers] = useState<SocialUser[]>([]);
  const [more, setMore] = useState(false);
  const [alone, setAlone] = useState(false);
  const [err, setErr] = useState('');
  const [text, setText] = useState('');
  const [olderBusy, setOlderBusy] = useState(false);
  const last = useRef(0);
  const tempN = useRef(0);
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  /* the members as the server has them now; the list's row follows (a chat everyone else left keeps its last title) */
  const seen = (d: Pick<FChatData, 'members' | 'alone'>) => {
    setMembers(d.members);
    setAlone(!!d.alone);
    patchFchat(id, (c) => {
      const names = (m: SocialUser[]) => m.map((x) => x.name).join();
      if (!!c.alone === !!d.alone && (!d.members.length || names(c.members) === names(d.members))) return c;
      return { ...c, ...(d.members.length ? { members: d.members } : {}), alone: d.alone };
    });
  };
  /* on screen: its lines count as read (lib/chatUnread.ts leaves it out) */
  useEffect(() => {
    if (!on) return;
    setFchatOpen(id);
    return () => setFchatOpen(null);
  }, [id, on]);
  useEffect(() => {
    if (!on) return;
    let live = true;
    setErr('');
    if (last.current === 0) {
      api<FChatData>(`/fchats/${id}`)
        .then((d) => {
          if (!live) return;
          seen(d);
          setLines(d.lines);
          setMore(d.more);
          last.current = d.lines[d.lines.length - 1]?.id ?? -1;
          patchFchat(id, (c) => ({ ...c, unread: 0 }));
          void pollNow();
        })
        .catch((e) => live && setErr((e as Error).message));
    }
    const t = setInterval(() => {
      if (document.hidden || !live || last.current === 0 || !list.current?.getClientRects().length) return;
      api<FChatData>(`/fchats/${id}?after=${Math.max(0, last.current)}`)
        .then((d) => {
          if (!live) return;
          seen(d);
          if (!d.lines.length) return;
          last.current = d.lines[d.lines.length - 1].id;
          setLines((cur) => fchatMerge(cur ?? [], d.lines));
          if (d.lines.some((l) => !l.mine)) void pollNow();
        })
        .catch((e: { status?: number }) => {
          if (!live || (e.status !== 403 && e.status !== 404)) return;
          live = false;
          clearInterval(t);
          setLines([]);
          setMembers([]);
          setText('');
          patchFchat(id, () => null);
          onGone();
        });
    }, 4000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [id, on]);

  const stick = useChatStick<HTMLDivElement>(`${lines === null ? 'loading' : lines[lines.length - 1]?.id ?? 'none'}:${lines?.length ?? 0}`, { reset: `${id}|${lines === null}`, ext: list });

  /* Each line has its own key (Retry sends the same one): the server gives the stored line back for a key it has, and
     a check that brings your line by its key takes the place of the copy here, sent, sending or failed (fchatMerge), so
     a lost answer or a check landing before the answer never shows it twice */
  const send = async (body: string, temp?: number, key = fchatKey()) => {
    const n = temp ?? -++tempN.current;
    const mine: Shown = { id: n, temp: n, key, from: '', name: 'You', text: body, at: Date.now(), mine: true };
    setLines((cur) => (temp ? (cur ?? []).map((l) => (l.temp === temp ? mine : l)) : [...(cur ?? []), mine]));
    stick.down();
    try {
      const r = await api<{ line: FChatLine }>(`/fchats/${id}`, { method: 'POST', body: { text: body, key } });
      /* (a check may have brought it already: then the copy here simply goes) */
      setLines((cur) => fchatMerge((cur ?? []).filter((l) => l.temp !== n), [r.line]));
      /* (`last` stays the newest line a read gave: a line someone wrote just before yours has a lower id, and the next
         ask after `last` brings it in its place; asking after your own line would skip it) */
      patchFchat(id, (c) => ({ ...c, last: { from: r.line.from, name: r.line.name, text: r.line.text.slice(0, 120), at: r.line.at, mine: true }, at: r.line.at }));
    } catch (e) {
      const why = (e as Error).message;
      setLines((cur) => (cur ?? []).map((l) => (l.temp === n ? { ...l, failed: why } : l)));
      if (/left/i.test(why)) setAlone(true);
    }
  };
  const submit = () => {
    const t = text.trim();
    if (!t) return;
    setText('');
    if (input.current) input.current.style.height = 'auto';
    void send(t);
    input.current?.focus();
  };
  const older = async () => {
    const first = lines?.find((l) => !l.temp);
    if (!first) return;
    setOlderBusy(true);
    try {
      const d = await api<FChatData>(`/fchats/${id}?before=${first.id}`);
      setLines((cur) => fchatMerge(cur ?? [], d.lines));
      setMore(d.more);
    } catch (e) {
      setErr((e as Error).message);
    }
    setOlderBusy(false);
  };
  const friendOf = (name: string) => friends?.friends.find((f) => f.name.toLowerCase() === name.toLowerCase());

  return (
    <>
      <div className="fc-members" data-testid="fchat-members">
        {members.map((m) => (
          <span key={m.name} className="fc-member" data-name={m.name}>
            <PresenceDot p={friendOf(m.name)?.presence} />
            <PlayerName player={{ name: m.displayName || m.name, user: m.name }} className="fc-member-name">{m.displayName || m.name}</PlayerName>
          </span>
        ))}
        {!members.length && lines && <span className="muted">Just you</span>}
        {/* (a call with everyone here, when each is your friend: ui/callPanel.tsx) */}
        <CallFriendsButton names={members.map((m) => m.name)} />
      </div>
      <div className="pw-thread">
        <div className="thread fc-thread" onKeyDown={(e) => e.stopPropagation()}>
          <div className="thread-list chat-stick" ref={stick.ref} onScroll={stick.onScroll} data-testid="fchat-log">
            {more && <button type="button" className="cp-closed fc-older" data-testid="fchat-older" disabled={olderBusy} onClick={() => void older()}>Older</button>}
            {lines === null && !err && <div className="thread-empty muted">Loading</div>}
            {lines && lines.length === 0 && <div className="thread-empty muted">No messages yet</div>}
            {lines?.map((l, i) => {
              const prev = lines[i - 1];
              const gap = !prev || l.at - prev.at > 10 * 60_000;
              const head = !l.mine && (gap || prev?.from !== l.from || !!prev?.mine);
              return (
                <div key={l.temp ?? l.id} className={`msg-wrap${l.mine ? ' mine' : ''}`} data-testid="fchat-line" data-state={l.failed ? 'failed' : l.temp ? 'sending' : 'sent'}>
                  {gap && <div className="msg-time">{clock(l.at)}</div>}
                  {head && <PlayerName player={{ name: l.name, user: l.from }} className="fc-from">{l.name}</PlayerName>}
                  <div className={`msg${l.mine ? ' mine' : ''}${l.temp && !l.failed ? ' fc-sending' : ''}${l.failed ? ' fc-failed' : ''}`} title={clock(l.at)}>
                    <span className="msg-text"><ChatText text={l.text} /></span>
                  </div>
                  {l.temp && !l.failed && <div className="msg-seen" data-testid="fchat-sending">Sending</div>}
                  {l.failed && (
                    <div className="fc-fail" data-testid="fchat-failed">
                      <span>{l.failed}</span>
                      <button type="button" className="link" data-testid="fchat-retry" onClick={() => void send(l.text, l.temp, l.key)}>Retry</button>
                    </div>
                  )}
                </div>
              );
            })}
            {stick.chip}
          </div>
          {err && <div className="form-err thread-err">{err}</div>}
          {alone ? (
            <div className="thread-locked" data-testid="fchat-alone">
              <span className="muted small">Everyone else left</span>
              <button type="button" className="btn sm ghost" data-testid="fchat-alone-leave" onClick={onLeave}>Leave chat</button>
            </div>
          ) : (
            <form className="thread-compose" onSubmit={(e) => { e.preventDefault(); submit(); }}>
              <textarea
                ref={input}
                data-pw-input
                data-testid="fchat-input"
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
                    submit();
                  }
                }}
              />
              {text.length > MAX_DM - 100 && <span className="thread-count">{text.length}/{MAX_DM}</span>}
              <ChatFilters />
              <button className="btn primary sm thread-send" data-testid="fchat-send" disabled={!text.trim()} aria-label="Send"><IconSend size={16} /></button>
            </form>
          )}
        </div>
      </div>
    </>
  );
}
