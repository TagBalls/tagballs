import { useEffect, useRef, useState } from 'react';
import './confirmUi.css';

type Kind = 'confirm' | 'alert' | 'prompt';
type Answer = boolean | string | null;
type Ask = { kind: Kind; message: string; ok: string; cancel: string; danger: boolean; initial: string; done: (v: Answer) => void };

const queue: Ask[] = [];
let wake: (() => void) | null = null;
function ask(a: Omit<Ask, 'done'>): Promise<Answer> {
  return new Promise((done) => {
    queue.push({ ...a, done });
    wake?.();
  });
}

/* yes or no: true for the OK button (ok: its words, e.g. "Delete"; danger: in red) */
export function confirmUi(message: string, opts?: { ok?: string; cancel?: string; danger?: boolean }): Promise<boolean> {
  return ask({ kind: 'confirm', message, ok: opts?.ok ?? 'OK', cancel: opts?.cancel ?? 'Cancel', danger: !!opts?.danger, initial: '' }).then((v) => v === true);
}
/* a note with one OK */
export function alertUi(message: string): Promise<void> {
  return ask({ kind: 'alert', message, ok: 'OK', cancel: '', danger: false, initial: '' }).then(() => undefined);
}
/* a line of text: what was typed, or null for Cancel */
export function promptUi(message: string, initial = ''): Promise<string | null> {
  return ask({ kind: 'prompt', message, ok: 'OK', cancel: 'Cancel', danger: false, initial }).then((v) => (typeof v === 'string' ? v : null));
}

export function ConfirmHost() {
  const [cur, setCur] = useState<Ask | null>(null);
  const curRef = useRef<Ask | null>(null);
  /* where the focus was before the first ask, for after the last */
  const back = useRef<HTMLElement | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState('');
  const show = () => {
    if (curRef.current || !queue.length) return;
    if (!back.current) back.current = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
    const a = queue.shift()!;
    curRef.current = a;
    setText(a.initial);
    setCur(a);
  };
  const answer = (v: Answer) => {
    const a = curRef.current;
    if (!a) return;
    curRef.current = null;
    setCur(null);
    if (!queue.length) {
      const el = back.current;
      back.current = null;
      if (el?.isConnected) el.focus({ preventScroll: true });
    }
    a.done(v);
    show();
  };
  /* (the no answer: Cancel, Esc, a press outside) */
  const no = (a: Ask): Answer => (a.kind === 'confirm' ? false : a.kind === 'prompt' ? null : true);
  const yes = (a: Ask): Answer => (a.kind === 'prompt' ? (input.current?.value ?? text) : true);
  useEffect(() => {
    wake = show;
    show();
    return () => {
      wake = null;
    };
  }, []);
  useEffect(() => {
    if (!cur) return;
    /* the text box, else the OK button */
    if (cur.kind === 'prompt') {
      input.current?.focus();
      input.current?.select();
    } else box.current?.querySelector<HTMLButtonElement>('[data-cui="ok"]')?.focus();
    /* (capture, first: Esc and Enter are this panel's, and no key reaches the game or the page's shortcuts) */
    const onKey = (e: KeyboardEvent) => {
      const el = box.current;
      if (!el) return;
      e.stopImmediatePropagation();
      if (e.key === 'Escape') {
        e.preventDefault();
        answer(no(cur));
      } else if (e.key === 'Enter' && !e.isComposing) {
        /* (a held Enter, from the key that opened it, doesn't answer) */
        if (e.repeat) return e.preventDefault();
        e.preventDefault();
        answer((document.activeElement as HTMLElement | null)?.dataset.cui === 'no' ? no(cur) : yes(cur));
      } else if (e.key === 'Tab') {
        /* (the site's trap, lib/dialogFocus.ts, runs first and has already wrapped the focus round: moving it again
           took Tab from OK back to OK) */
        if (e.defaultPrevented) return;
        const f = [...el.querySelectorAll<HTMLElement>('input, button')];
        const i = f.indexOf(document.activeElement as HTMLElement);
        e.preventDefault();
        f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length]?.focus();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [cur]);
  if (!cur) return null;
  return (
    <div className="leave-scrim cui-scrim" onPointerDown={(e) => e.target === e.currentTarget && answer(no(cur))}>
      <div className="panel leave-box cui-box" role={cur.kind === 'alert' ? 'alertdialog' : 'dialog'} aria-modal="true" aria-describedby="cui-msg" ref={box} data-testid="confirm-ui">
        <p id="cui-msg" className="cui-msg">{cur.message}</p>
        {cur.kind === 'prompt' && <input ref={input} className="cui-input" value={text} onChange={(e) => setText(e.target.value)} aria-label={cur.message} data-testid="confirm-ui-input" />}
        <div className="leave-actions">
          {cur.kind !== 'alert' && <button type="button" className="btn ghost" data-cui="no" data-testid="confirm-ui-no" onClick={() => answer(no(cur))}>{cur.cancel}</button>}
          <button type="button" className={`btn ${cur.danger ? 'danger' : 'primary'}`} data-cui="ok" data-testid="confirm-ui-ok" onClick={() => answer(yes(cur))}>{cur.ok}</button>
        </div>
      </div>
    </div>
  );
}
