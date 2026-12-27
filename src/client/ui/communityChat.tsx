import { useEffect, useRef, useState } from 'react';
import { act, chatBy, chatCheck, chatMute, chatRemove, chatSay, type ChatAnswer } from '../lib/communities';
import { ChatFeedback } from './feedback';
import { isHiddenUser, useIgnores } from '../lib/ignore';
import { useSocial } from '../lib/social';
import { Clean } from '../lib/cleanText';
import { ChatFilters } from './chatFilters';
import { IconSend, PlayerName } from './socialBits';
import { PlusIcon } from './storebits';
import { useChatStick } from './stickBottom';
import { CHAT_KEEP, CHAT_MAX, CHAT_MUTES, SLOW_STEPS, mayDo, slowFloor, type CommunityChatData, type CommunityChatLine, type CommunityRole, type CommunityView } from '../../shared/communities';
import { fmtDate } from '../../i18n/format';
import { getLang } from '../../i18n/core';
import { t } from '../../i18n/t/social';
import './chat.css';

const CHECK_MS = 5000;
const MUTE_LABEL: Record<(typeof CHAT_MUTES)[number], () => string> = {
  10: () => t('social.community.chatMute10'),
  60: () => t('social.community.chatMute60'),
  1440: () => t('social.community.chatMuteDay'),
};

type Can = Pick<CommunityChatData, 'canPost' | 'why' | 'until' | 'slow'>;

export function CommunityChat({ c, onOut, onSeen }: { c: CommunityView; onOut: () => void; onSeen: (last: number) => void }) {
  useIgnores();
  const cm = useSocial().poll?.cm;
  const [lines, setLines] = useState<CommunityChatLine[] | null>(null);
  const [can, setCan] = useState<Can>({ canPost: true });
  const [failed, setFailed] = useState(false);
  const [text, setText] = useState('');
  const [err, setErr] = useState('');
  const [sending, setSending] = useState(false);
  const [muting, setMuting] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const last = useRef(0);
  const rev = useRef(0);
  const busy = useRef(false);
  const live = useRef(true);
  const outRef = useRef(onOut);
  const seenRef = useRef(onSeen);
  outRef.current = onOut;
  seenRef.current = onSeen;

  const adopt = (r: ChatAnswer) => {
    if (!live.current || 'same' in r) return;
    rev.current = r.rev;
    setCan({ canPost: r.canPost, why: r.why, until: r.until, slow: r.slow });
    const gone = new Set(r.gone ?? []);
    /* (decided now: the updater runs later, after `last` moved) */
    const after = last.current;
    const fresh = r.lines.filter((l) => r.reset || l.id > after);
    setLines((old) => {
      const base = r.reset || !old ? [] : old.filter((l) => !gone.has(l.id) && !fresh.some((f) => f.id === l.id));
      return [...base, ...fresh].slice(-CHAT_KEEP);
    });
    /* (the server's newest id, not ours: lines from accounts you blocked never come, and the next check stays cheap) */
    last.current = Math.max(r.reset ? 0 : last.current, r.last);
    seenRef.current(r.last);
  };
  const check = async () => {
    if (busy.current || document.hidden) return;
    busy.current = true;
    try {
      adopt(await chatCheck(c.id, last.current, rev.current));
      if (live.current) setFailed(false);
    } catch (e) {
      const s = (e as { status?: number }).status;
      if (s === 401 || s === 403 || s === 404) outRef.current();
      else if (live.current) setFailed(true);
    } finally {
      busy.current = false;
    }
  };
  useEffect(() => {
    live.current = true;
    last.current = 0;
    rev.current = 0;
    setLines(null);
    void check();
    const tick = setInterval(() => void check(), CHECK_MS);
    const vis = () => !document.hidden && void check();
    document.addEventListener('visibilitychange', vis);
    return () => {
      live.current = false;
      clearInterval(tick);
      document.removeEventListener('visibilitychange', vis);
      /* leaving the chat: World saves where they read up to now (it saves it at most every 30 s while open) */
      if (rev.current) void chatCheck(c.id, last.current, rev.current, true).catch(() => {});
    };
  }, [c.id]);
  /* the social poll saw a newer line */
  useEffect(() => {
    if (cm !== undefined && cm > last.current) void check();
  }, [cm]);

  const shown = (lines ?? []).filter((l) => !isHiddenUser(l.user));
  const stick = useChatStick(shown[shown.length - 1]?.id ?? (lines === null ? 'loading' : 'none'), { reset: lines === null });
  const me: CommunityRole | null = c.you?.role ?? null;
  const roleOf = (name: string): CommunityRole => c.staff?.[name] ?? 'member';
  /* the server decides; these only choose which tools show */
  const mayRemove = (l: CommunityChatLine) => {
    if (l.mine) return mayDo(me, 'remove');
    const r = roleOf(l.user);
    return r === 'owner' ? false : mayDo(me, r === 'officer' ? 'removeOfficer' : 'remove');
  };
  const mayMute = (l: CommunityChatLine) => {
    const r = roleOf(l.user);
    return !l.mine && r !== 'owner' && mayDo(me, r === 'officer' ? 'removeOfficer' : 'remove');
  };
  /* officers: one member's recent lines (paged back), and slow mode */
  const [by, setBy] = useState<{ name: string; shown: string; lines: CommunityChatLine[]; before?: number } | null>(null);
  const openBy = (l: CommunityChatLine, before?: number) =>
    chatBy(c.id, l.user, before).then((r) => setBy((old) => ({ name: l.user, shown: l.name, lines: before && old ? [...old.lines, ...r.lines] : r.lines, before: r.before })), fail);
  const [slowSet, setSlowSet] = useState<number | null>(null);
  const slow = slowSet ?? c.slow ?? can.slow ?? 0;
  const pickSlow = (n: number) => {
    setErr('');
    act(c.id, 'slow', { seconds: n }).then(() => setSlowSet(n), fail);
  };
  const fail = (e: unknown) => setErr((e as Error).message);
  const submit = async () => {
    const v = text.trim();
    if (!v || sending) return;
    setSending(true);
    setErr('');
    try {
      adopt(await chatSay(c.id, v, last.current, rev.current));
      setText('');
      stick.down();
    } catch (e) {
      const s = (e as { status?: number }).status;
      if (s === 403 && (e as { data?: { code?: string } }).data?.code === 'community.chatMembers') outRef.current();
      else fail(e);
      void check();
    } finally {
      setSending(false);
    }
  };
  const remove = (l: CommunityChatLine) => {
    setErr('');
    chatRemove(c.id, l.id).then(() => setLines((old) => old && old.filter((x) => x.id !== l.id)), fail);
  };
  const mute = (l: CommunityChatLine, minutes: number) => {
    setMuting(null);
    setErr('');
    chatMute(c.id, l.user, minutes).then(() => setNote(t('social.community.chatMutedThem', { name: l.name })), fail);
  };

  const left = can.until ? Math.max(1, Math.ceil((can.until - Date.now()) / 60_000)) : 0;
  return (
    <section className="panel cm-chat" data-testid="cm-chat" aria-label={t('social.community.chat')}>
      <div className="gchat-list cm-chat-list chat-stick" ref={stick.ref} onScroll={stick.onScroll} data-testid="cm-chat-list">
        {lines === null ? (
          failed ? (
            <div className="gchat-empty cm-chat-state" data-testid="cm-chat-error">
              <span className="muted">{t('social.community.chatError')}</span>
              <button type="button" className="btn sm" onClick={() => void check()}>{t('social.community.retry')}</button>
            </div>
          ) : (
            <div className="cm-chat-skel" aria-hidden><div className="skel" /><div className="skel" /><div className="skel" /></div>
          )
        ) : shown.length === 0 ? (
          <p className="gchat-empty muted" data-testid="cm-chat-empty">{t('social.community.chatEmpty')}</p>
        ) : (
          shown.map((l) => (
            <div key={l.id} className={`gc-line${l.mine ? ' mine' : ''}`} data-testid="cm-chat-line">
              <span className="gc-who">
                {l.plus && <PlusIcon />}
                <PlayerName player={{ user: l.user, name: l.name, level: l.level, plus: l.plus }} className="gc-name" />
                <time className="gc-time" dateTime={new Date(l.at).toISOString()} title={new Date(l.at).toLocaleString(getLang())}>{fmtDate(l.at, getLang(), 'time', 'short')}</time>
              </span>{' '}
              <span className="gc-text"><Clean text={l.text} /></span>
              <span className="gc-tools">
                {muting === l.id ? (
                  CHAT_MUTES.map((m) => <button key={m} type="button" className="gc-tool" onClick={() => mute(l, m)} data-testid={`cm-chat-mute-${m}`}>{MUTE_LABEL[m]()}</button>)
                ) : (
                  <>
                    {mayMute(l) && <button type="button" className="gc-tool" onClick={() => setMuting(l.id)} data-testid="cm-chat-mute">{t('social.community.chatMute')}</button>}
                    {!l.mine && mayDo(me, 'remove') && <button type="button" className="gc-tool" onClick={() => void openBy(l)} data-testid="cm-chat-by">{t('social.community.chatLines')}</button>}
                    {mayRemove(l) && <button type="button" className="gc-tool danger" onClick={() => remove(l)} data-testid="cm-chat-remove">{t('social.community.remove')}</button>}
                  </>
                )}
              </span>
            </div>
          ))
        )}
        {stick.chip}
      </div>
      {by && (
        <div className="cm-chat-by" data-testid="cm-chat-bybox">
          <div className="cm-chat-by-head"><b>{t('social.community.chatLinesOf', { name: by.shown })}</b><button type="button" className="btn sm ghost" onClick={() => setBy(null)}>{t('social.community.close')}</button></div>
          {!by.lines.length ? <p className="muted small">{t('social.community.chatNoLines')}</p> : by.lines.map((l) => (
            <div key={l.id} className="gc-line" data-testid="cm-chat-byline">
              <time className="gc-time" dateTime={new Date(l.at).toISOString()}>{fmtDate(l.at, getLang(), 'date', 'short')} {fmtDate(l.at, getLang(), 'time', 'short')}</time>{' '}
              <span className="gc-text"><Clean text={l.text} /></span>
            </div>
          ))}
          {by.before && <button type="button" className="btn sm ghost" onClick={() => void openBy({ user: by.name, name: by.shown } as CommunityChatLine, by.before)}>{t('social.community.older')}</button>}
        </div>
      )}
      {err && <div className="form-err gchat-err" role="alert">{err}</div>}
      {note && !err && <div className="muted small gchat-err" role="status" data-testid="cm-chat-note">{note}</div>}
      <ChatFeedback />
      {!can.canPost ? (
        <div className="gchat-foot muted small" data-testid="cm-chat-cant">
          {can.why === 'kid' ? t('social.community.chatKid') : can.why === 'chatMuted' ? t('social.community.chatMutedHere', { n: left }) : t('social.community.chatMuted')}
        </div>
      ) : (
        <form
          className="gchat-compose"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <input value={text} onChange={(e) => setText(e.target.value)} maxLength={CHAT_MAX} placeholder={slow && !mayDo(me, 'answer') ? t('social.community.chatSaySlow', { n: slow }) : t('social.community.chatSay')} aria-label={t('social.community.chatSay')} data-testid="cm-chat-input" />
          {mayDo(me, 'answer') && (
            <select className="cm-slow" value={slow} onChange={(e) => pickSlow(Number(e.target.value))} aria-label={t('social.community.slowMode')} title={t('social.community.slowMode')} data-testid="cm-chat-slow">
              {SLOW_STEPS.filter((n) => n >= slowFloor(c.members)).map((n) => <option key={n} value={n}>{n ? t('social.community.slowN', { n }) : t('social.community.slowOff')}</option>)}
            </select>
          )}
          {text.length > CHAT_MAX - 40 && <span className="thread-count">{text.length}/{CHAT_MAX}</span>}
          <ChatFilters />
          <button className="btn primary sm gchat-send" disabled={!text.trim() || sending} aria-label={t('social.community.chatSend')} data-testid="cm-chat-send"><IconSend size={16} /></button>
        </form>
      )}
    </section>
  );
}
