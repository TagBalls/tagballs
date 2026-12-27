import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FEEDBACK_TEXT_MAX, FEEDBACK_THANKS, FEEDBACK_TYPES, type FeedbackType } from '../../shared/feedback';
import { FEEDBACK_LIVE } from '../../shared/feedbackLive';
import { TICK_RATE } from '../../shared/constants';
import { closeFeedback, openFeedback, sendFeedback, useFeedbackForm, type FeedbackForm } from '../lib/feedback';
import { useMe } from '../lib/me';
import { navigate } from '../lib/router';
import { Link } from './bits';
import { getSettings } from '../lib/settings';
import './mapReports.css';
import './feedback.css';

/* a key press in a text box belongs to the box (an F key still opens the form) */
const typing = (e: KeyboardEvent) => {
  const el = e.target as HTMLElement | null;
  if (!el || !el.tagName) return false;
  if (el.isContentEditable || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return true;
  return el.tagName === 'INPUT' && !['checkbox', 'radio', 'range', 'button'].includes((el as HTMLInputElement).type);
};

export function FeedbackHost() {
  const form = useFeedbackForm();
  useEffect(() => {
    if (!FEEDBACK_LIVE) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || !getSettings().keys.feedback?.includes(e.code)) return;
      if (typing(e) && !/^F\d+$/.test(e.code)) return;
      e.preventDefault();
      void openFeedback();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  if (!FEEDBACK_LIVE || !form) return null;
  return <FeedbackDialog form={form} />;
}

/* the footer's and menus' way in */
export function FeedbackButton({ className = 'link-btn', children = 'Feedback' }: { className?: string; children?: React.ReactNode }) {
  if (!FEEDBACK_LIVE) return null;
  return <button type="button" className={className} data-testid="feedback-open" onClick={() => void openFeedback()}>{children}</button>;
}

export function ChatFeedback() {
  if (!FEEDBACK_LIVE) return null;
  return <button type="button" className="link-btn chat-fb" data-testid="chat-feedback" onClick={() => void openFeedback({ type: 'other' })}>Send feedback</button>;
}

const fmtKb = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
const PLACEHOLDER: Record<FeedbackType, string> = { bug: 'What happened, and what did you expect?', idea: 'Your idea', other: 'Your message' };

function FeedbackDialog({ form }: { form: FeedbackForm }) {
  const me = useMe();
  const [type, setType] = useState<FeedbackType>(form.type);
  const [text, setText] = useState('');
  const [attach, setAttach] = useState(!!form.clip);
  const [contact, setContact] = useState(true);
  const [website, setWebsite] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [done, setDone] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.querySelector<HTMLElement>(done ? 'button' : 'textarea')?.focus();
  }, [done]);
  const clip = type === 'bug' && attach ? form.clip : null;
  const ready = text.replace(/\s/g, '').length >= 3;
  const send = async () => {
    if (!ready || busy) return;
    setBusy(true);
    setErr('');
    try {
      const r = await sendFeedback({ type, text, contact: !!me && contact, clip, details: form.details, website });
      setDone(r.clip === 'dropped' ? `${FEEDBACK_THANKS} The clip couldn’t be kept.` : FEEDBACK_THANKS);
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(false);
  };
  const close = () => !busy && closeFeedback();
  return createPortal(
    /* keys stay in the dialog: Esc closes it (not the game menu), and typing doesn't steer the ball */
    <div
      className="mr-back fb-back"
      onPointerDown={(e) => e.target === e.currentTarget && close()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') close();
      }}
      onKeyUp={(e) => e.stopPropagation()}
    >
      <div className="panel mr-box fb-box" role="dialog" aria-modal="true" aria-label="Feedback" ref={box} data-testid="feedback-dialog">
        {done ? (
          <>
            <h3>Sent</h3>
            <p className="muted fb-thanks" data-testid="feedback-thanks">{done}</p>
            <div className="mr-btns">
              {me && <Link to="/feedback" className="btn" data-testid="feedback-mine" onClick={closeFeedback}>Your feedback</Link>}
              <button className="btn primary" onClick={closeFeedback}>Done</button>
            </div>
          </>
        ) : (
          <form onSubmit={(e) => { e.preventDefault(); void send(); }}>
            <h3>Feedback</h3>
            <div className="fb-types" role="radiogroup" aria-label="Kind">
              {FEEDBACK_TYPES.map(([id, label]) => (
                <button key={id} type="button" role="radio" aria-checked={type === id} className={`mr-reason fb-type${type === id ? ' on' : ''}`} data-type={id} onClick={() => setType(id)}>
                  {label}
                </button>
              ))}
            </div>
            <textarea value={text} maxLength={FEEDBACK_TEXT_MAX} rows={5} placeholder={PLACEHOLDER[type]} aria-label="Message" data-testid="feedback-text" onChange={(e) => setText(e.target.value)} />
            {text.length > FEEDBACK_TEXT_MAX - 200 && <span className="muted small mr-left">{FEEDBACK_TEXT_MAX - text.length} left</span>}
            {type === 'bug' && form.clip && (
              <label className="fb-check">
                <input type="checkbox" checked={attach} data-testid="feedback-clip" onChange={(e) => setAttach(e.target.checked)} />
                <span>Attach the last 15 seconds of gameplay<em className="muted">Game data, {fmtKb(form.clip.file.length)}</em></span>
              </label>
            )}
            {me && (
              <label className="fb-check">
                <input type="checkbox" checked={contact} onChange={(e) => setContact(e.target.checked)} />
                <span>You can contact me</span>
              </label>
            )}
            <details className="fb-details">
              <summary>Sent with it <span className="muted">{form.details.length + (clip ? 1 : 0)} details</span></summary>
              <dl>
                {form.details.map(([k, v]) => (
                  <div key={k} className={k === 'Errors' ? 'fb-errs' : undefined}><dt>{k}</dt><dd>{v}</dd></div>
                ))}
                {clip && <div><dt>Clip</dt><dd>{clip.header.mapName}, {Math.round(clip.header.ticks / TICK_RATE)} s, {fmtKb(clip.file.length)}</dd></div>}
              </dl>
            </details>
            {/* (a field people never see: a script fills it, and the server keeps nothing) */}
            <input className="fb-hp" name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" value={website} onChange={(e) => setWebsite(e.target.value)} />
            {err && <p className="form-err">{err}</p>}
            <div className="mr-btns">
              {me && <button type="button" className="fb-link fb-mine" disabled={busy} onClick={() => (closeFeedback(), navigate('/feedback'))}>Your feedback</button>}
              <button type="button" className="btn" disabled={busy} onClick={close}>Cancel</button>
              <button className="btn primary" disabled={busy || !ready} data-testid="feedback-send">{busy ? 'Sending' : 'Send'}</button>
            </div>
          </form>
        )}
      </div>
    </div>,
    document.body,
  );
}
