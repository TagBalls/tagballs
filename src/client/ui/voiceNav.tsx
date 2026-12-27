import { Suspense, lazy, useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { usePeople, useSpeakers, useVoiceNow, type Person, type Speaker } from '../lib/voiceNow';
import { Clean } from '../lib/cleanText';
import { VOICE_CHANNEL_LABEL, VOICE_MSG, VOICE_TO, type VoiceChannel } from '../../shared/voice';
import { IconMic, IconMicOff } from './icons';
import { PlayerAvatar } from './avatar';
import './voiceNav.css';

const SHOWN = 3;

/* who's talking: avatars (the HUD adds names and the channel), at most three, then +N */
function Talkers({ list, names }: { list: Speaker[]; names?: boolean }) {
  const shown = list.slice(0, SHOWN), more = list.length - shown.length;
  return (
    <>
      {shown.map((s) => (
        <span key={s.key} className={`vl-who c-${s.ch}`} title={`${s.name} (${VOICE_CHANNEL_LABEL[s.ch]})`} data-testid={names ? 'voice-speaker' : 'nav-speaker'}>
          {/* their picture: a picked one, their ball and flair, or their first letter (ui/avatar.tsx) */}
          <PlayerAvatar name={s.name} av={s.av} flair={s.flair} size={names ? 20 : 18} className="vl-av" />
          {names ? (
            <>
              <span className="vl-name"><Clean name text={s.name} /></span>
              <span className={`voice-tag c-${s.ch}`}>{VOICE_CHANNEL_LABEL[s.ch]}</span>
            </>
          ) : (
            <span className="vl-sr"><Clean name text={s.name} /></span>
          )}
        </span>
      ))}
      {more > 0 && <span className="vl-more" title={list.slice(SHOWN).map((s) => s.name).join(', ')}>+{more}</span>}
    </>
  );
}

/* the voice panel, loaded on the first click (ui/voicePanel.tsx: it brings voice code the bar doesn't carry) */
const VoicePanel = lazy(() => import('./voicePanel').then((m) => ({ default: m.VoicePanel })));

export function NavVoice() {
  const v = useVoiceNow();
  const list = useSpeakers();
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  if (!v.on) return null;
  const lit = v.talking || v.speaking;
  const tip = v.locked ? VOICE_MSG.unlock : v.muted ? 'Mic muted' : lit ? `Talking to ${VOICE_TO[v.channel]}` : 'Voice on';
  const look = v.locked ? ' locked' : v.muted ? ' muted' : lit ? `${v.alone ? ' live alone' : ' live'}${v.speaking ? ' speaking' : ''}` : v.alone ? ' alone' : '';
  return (
    <span className="vl vl-nav" data-testid="voice-lights">
      <button
        type="button"
        className={`vl-open${list.length ? ` heard c-${v.channel}` : ''}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`Voice: ${tip}`}
        data-voice-opener
        data-testid="nav-voice-open"
        onClick={() => setOpen((o) => !o)}
      >
        <span
          className={`nav-voice${look} ch-${v.channel}`}
          style={{ '--lv': v.speaking && !v.alone ? Math.max(0.35, Math.min(1, v.level * 8)) : 0 } as CSSProperties}
          data-tip={open ? undefined : v.alone && !v.locked && !v.muted ? `${tip}. ${VOICE_MSG.nobody}` : tip}
          role="status"
          data-testid="nav-voice"
        >
          {v.muted ? <IconMicOff size={16} /> : <IconMic size={16} />}
        </span>
        {list.length > 0 && (
          <span className="vl-list" role="status" aria-label={`${list.map((s) => s.name).join(', ')} talking`}>
            <Talkers list={list} />
          </span>
        )}
      </button>
      {open && (
        <Suspense fallback={null}>
          <VoicePanel where="nav" onClose={close} />
        </Suspense>
      )}
    </span>
  );
}

const HOLD_MS = 1500;
const HUD_ROWS = 6;
interface HudYou { name: string; av?: string; flair?: string | null; ch: VoiceChannel; talking: boolean; muted: boolean; level: number }
export function HudVoiceList({ you, failed }: { you: HudYou | null; failed?: ReadonlySet<string> }) {
  const people = usePeople();
  const [, redraw] = useState(0);
  /* each talker's latest spurt: when it started and when they were last heard */
  const spurts = useRef(new Map<string, { since: number; last: number }>());
  const now = performance.now();
  /* you: with everyone when there's anyone else in the channel; alone, only while you talk (and held on top as anyone is),
     so your own name and ball show when you talk, and nothing new sits there while you don't */
  const youHeld = spurts.current.get('you');
  const withYou = !!you && (people.length > 0 || you.talking || (!!youHeld && now - youHeld.last <= HOLD_MS));
  const all: Person[] = withYou && you ? [{ key: 'you', name: you.name, av: you.av, flair: you.flair, ch: you.ch, talking: you.talking, muted: you.muted, level: you.level }, ...people] : [];
  for (const p of all) {
    if (!p.talking) continue;
    const r = spurts.current.get(p.key);
    if (!r || now - r.last > HOLD_MS) spurts.current.set(p.key, { since: now, last: now });
    else r.last = now;
  }
  for (const [k, r] of spurts.current) if (now - r.last > HOLD_MS) spurts.current.delete(k);
  const hot = (p: Person) => spurts.current.get(p.key);
  /* (redrawn when the first held row's time on top runs out) */
  const held = [...spurts.current.entries()].filter(([k]) => !all.some((p) => p.key === k && p.talking)).map(([, r]) => r.last + HOLD_MS - now);
  const next = held.length ? Math.max(16, Math.min(...held) + 16) : 0;
  useEffect(() => {
    if (!next) return;
    const t = setTimeout(() => redraw((n) => n + 1), next);
    return () => clearTimeout(t);
  });
  if (!all.length) return null;
  /* hot rows first, the latest spurt on top; then you, then the rest by name */
  const rows = [...all].sort((a, b) => {
    const ha = hot(a), hb = hot(b);
    if (ha || hb) return ha && hb ? hb.since - ha.since : ha ? -1 : 1;
    if (a.key === 'you' || b.key === 'you') return a.key === 'you' ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  const shown = rows.slice(0, HUD_ROWS), more = rows.length - shown.length;
  const talking = all.filter((p) => p.talking).map((p) => p.name);
  return (
    <div className="vl vl-hud" data-testid="voice-lights-hud" role="status" aria-label={talking.length ? `${talking.join(', ')} talking` : 'In voice'}>
      {shown.map((p) => {
        const on = p.talking, mine = p.key === 'you', bad = !!failed?.has(p.key);
        return (
          <div key={p.key} className={`vl-row c-${p.ch}${on ? ' on' : ''}${hot(p) ? ' hot' : ''}${p.muted ? ' muted' : ''}${mine ? ' you' : ''}${bad ? ' failed' : ''}`} data-testid="voice-speaker" data-key={p.key}>
            {/* their picture: a picked one, their ball and flair, or their first letter (ui/avatar.tsx) */}
            <PlayerAvatar name={p.name} av={p.av} flair={p.flair} size={20} className="vl-av" />
            <span className="vl-name"><Clean name text={p.name} /></span>
            {/* (another channel than yours: All while you're on Team) */}
            {(!you || p.ch !== you.ch) && <span className={`voice-tag c-${p.ch}`} data-testid="vl-ch">{VOICE_CHANNEL_LABEL[p.ch]}</span>}
            {bad && <span className="vl-mark bad" title={VOICE_MSG.noNet} aria-label={VOICE_MSG.noNet}>!</span>}
            {p.muted && <span className="vl-mark" title={mine ? 'Your mic is muted' : 'Muted by you'} aria-label={mine ? 'Your mic is muted' : 'Muted by you'} data-testid="vl-muted"><IconMicOff size={12} /></span>}
            { }
            <span className={`vl-bar${on ? '' : ' off'}`} aria-hidden><i style={{ width: on ? `${Math.round(Math.min(1, Math.max(0.12, (p.level ?? 0) * 2)) * 100)}%` : '0%' }} /></span>
          </div>
        );
      })}
      {more > 0 && <div className="vl-more" title={rows.slice(HUD_ROWS).map((p) => p.name).join(', ')}>+{more}</div>}
    </div>
  );
}
