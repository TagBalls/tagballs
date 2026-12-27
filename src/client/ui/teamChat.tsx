/* Team chat, members only (server: src/server/teams.ts, /api/teams/<tag>/chat): the panel on the team page, and the
   feed behind the in-game channel named for your team while you're in a scrim (Play.tsx Chat). Both poll every 4 s
   while the tab is visible; reading marks it read, so the unread counts (your teams, the nav menu) clear. Lines look
   like global chat's (chat.css). */
import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { isHiddenUser, useIgnores } from '../lib/ignore';
import { ago, mutedFor } from '../lib/chatTime';
import { IconSend, PlayerName } from './socialBits';
import { useChatStick } from './stickBottom';
import { PlusIcon } from './storebits';
import { loadMyTeams } from './teams';
import { TEAM_CHAT_KEEP, TEAM_CHAT_MAX, type TeamChatData, type TeamChatLine } from '../../shared/teams';
import './chat.css';
import { Clean } from '../lib/cleanText';
import { ChatFilters } from './chatFilters';

const POLL_MS = 4000;

/* the newest lines after the last one we have, polled while visible */
function useTeamLines(tag: string | undefined, onFirst?: () => void) {
  const [lines, setLines] = useState<(TeamChatLine & { got: number })[] | null>(null);
  const [data, setData] = useState<Omit<TeamChatData, 'lines'>>({ canPost: true });
  const last = useRef(0);
  const first = useRef(true);
  const adopt = (r: TeamChatData) => {
    const got = first.current ? -Infinity : performance.now();
    if (first.current) onFirst?.();
    first.current = false;
    setData({ canPost: r.canPost, mutedUntil: r.mutedUntil });
    const fresh = r.lines.filter((l) => l.id > last.current);
    if (fresh.length) last.current = fresh[fresh.length - 1].id;
    setLines((old) => (fresh.length ? [...(old ?? []), ...fresh.map((l) => ({ ...l, got }))].slice(-TEAM_CHAT_KEEP) : old ?? []));
  };
  useEffect(() => {
    if (!tag) return;
    last.current = 0;
    first.current = true;
    setLines(null);
    let live = true;
    const load = () => {
      if (document.hidden) return;
      api<TeamChatData>(`/teams/${encodeURIComponent(tag)}/chat?after=${last.current}`).then((r) => live && adopt(r)).catch(() => live && setLines((l) => l ?? []));
    };
    load();
    const t = setInterval(load, POLL_MS);
    const vis = () => !document.hidden && load();
    document.addEventListener('visibilitychange', vis);
    return () => {
      live = false;
      clearInterval(t);
      document.removeEventListener('visibilitychange', vis);
    };
  }, [tag]);
  const send = async (text: string) => {
    const r = await api<TeamChatData>(`/teams/${encodeURIComponent(tag!)}/chat`, { method: 'POST', body: { text, after: last.current } });
    adopt(r);
  };
  return { lines, send, ...data };
}

/* the team page's Chat tab */
export function TeamChat({ tag }: { tag: string }) {
  useIgnores();
  /* the first read clears this team's unread count in your teams and the menu */
  const { lines, send, canPost, mutedUntil } = useTeamLines(tag, () => setTimeout(() => void loadMyTeams().catch(() => {}), 300));
  const [text, setText] = useState('');
  const [err, setErr] = useState('');
  const [sending, setSending] = useState(false);
  const shown = (lines ?? []).filter((l) => !isHiddenUser(l.user));
  /* stuck to the newest line; scrolled up, a New messages chip (ui/stickBottom.ts) */
  const stick = useChatStick(shown[shown.length - 1]?.id ?? (lines === null ? 'loading' : 'none'), { reset: lines === null });
  const submit = async () => {
    const t = text.trim();
    if (!t || sending) return;
    setSending(true);
    setErr('');
    try {
      await send(t);
      setText('');
      stick.down();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setSending(false);
    }
  };
  const now = Date.now();
  return (
    <section className="panel tm-panel tc-panel" aria-label="Team chat">
      <div className="gchat-list tc-list chat-stick" ref={stick.ref} onScroll={stick.onScroll}>
        {lines === null ? (
          <div className="skel" style={{ height: 96, margin: 4 }} />
        ) : shown.length === 0 ? (
          <p className="gchat-empty muted">No messages yet.</p>
        ) : (
          shown.map((m) => (
            <div key={m.id} className={`gc-line${m.mine ? ' mine' : ''}`}>
              <span className="gc-who">
                {m.plus && <PlusIcon />}
                <PlayerName player={{ user: m.user, name: m.name, level: m.level, plus: m.plus }} className="gc-name" />
                <time className="gc-time" dateTime={new Date(m.at).toISOString()} title={new Date(m.at).toLocaleString()}>{ago(m.at, now)}</time>
              </span>{' '}
              <span className="gc-text"><Clean text={m.text} /></span>
            </div>
          ))
        )}
        {stick.chip}
      </div>
      {err && <div className="form-err gchat-err">{err}</div>}
      {!canPost && mutedUntil ? (
        <div className="gchat-foot muted small">You’re muted{mutedFor(mutedUntil)}.</div>
      ) : (
        <form
          className="gchat-compose"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <input value={text} onChange={(e) => setText(e.target.value)} maxLength={TEAM_CHAT_MAX} placeholder="Message the team" aria-label="Message the team" />
          {text.length > TEAM_CHAT_MAX - 40 && <span className="thread-count">{text.length}/{TEAM_CHAT_MAX}</span>}
          <ChatFilters />
          <button className="btn primary sm gchat-send" disabled={!text.trim() || sending} aria-label="Send"><IconSend size={16} /></button>
        </form>
      )}
    </section>
  );
}

/* In a scrim (Play.tsx): your team's chat as a channel. Lines that came in while you're here, timed on the
   performance clock like the game's own chat; send() posts to it. Nothing (tag undefined) outside a scrim. */
export function useScrimTeamChat(tag: string | undefined) {
  const { lines, send } = useTeamLines(tag);
  return { tag, lines: tag ? (lines ?? []).filter((l) => l.got > -Infinity) : [], send };
}
