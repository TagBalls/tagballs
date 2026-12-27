/* /desktop-signin?code=…: finishes a desktop app sign-in in the browser (server: src/server/desktopAuth.ts).
   Signed out: sign in first (Account comes back here through ?next=). Then a confirm step: type the code your own
   app shows (the server never sends it here), so a link someone else sends you can't sign them into your account.
   The page says where the app asked from: country, this network or another, how long ago.
   A delete code (Account > Delete account in the app): no sign-in here, the code and a Google button for the account
   it was made for; the app deletes once Google confirms it's them. */
import './download.css';
import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { renderGoogleButton } from '../lib/google';
import { useMe } from '../lib/me';
import { navigate } from '../lib/router';
import { Link, Logo } from '../ui/bits';
import { TP_LEGACY_LIVE } from '../../shared/tpLegacyLive';
import { countryName } from '../ui/countryFlag';
import { t } from '../../i18n/t/account';

const codeOf = () => {
  const c = new URLSearchParams(location.search).get('code') ?? '';
  return /^[\w-]{40,64}$/.test(c) ? c : '';
};

export function afterSignIn(fresh = false) {
  if (new URLSearchParams(location.search).get('link') === 'classicgame') return '/account?link=classicgame';
  const next = new URLSearchParams(location.search).get('next') ?? '';
  /* back where you were: the desktop sign-in, or a page of this site (a path, never another site or the account page
     again; the guest chat button's Sign in, ui/playFrame.tsx GuestChatBubble) */
  const here = /^\/(?![/\\])[^\s]{0,300}$/.test(next) && !/^\/account(\/|\?|$)/.test(next);
  const to = /^\/desktop-signin\?code=[\w-]{40,64}$/.test(next) || here ? next : '/';
  return fresh && TP_LEGACY_LIVE ? `/account?step=link&next=${encodeURIComponent(to)}` : to;
}

/* what asked for this sign-in (GET /api/desktop/info) */
type Asked = { ago: number; sameNetwork: boolean; cc?: string };
type State = { kind: 'loading' } | { kind: 'ask'; asked: Asked } | { kind: 'busy'; asked: Asked } | { kind: 'done' } | { kind: 'cancelled' } | { kind: 'gone' } | { kind: 'error'; msg: string; asked: Asked };

const agoText = (s: number) => (s < 60 ? 'just now' : `${Math.round(s / 60)} min ago`);

export default function DesktopSignin() {
  const me = useMe();
  const [code] = useState(codeOf);
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [typed, setTyped] = useState('');
  const [sure, setSure] = useState(false);
  /* a delete confirm, by its code's info (undefined while asking) */
  const [del, setDel] = useState<{ confirm: string; name: string } | null | undefined>(code ? undefined : null);
  useEffect(() => {
    if (!code) return;
    api<{ confirm: string; delete?: boolean; name?: string }>(`/desktop/info?code=${code}`, { fresh: true })
      .then((r) => setDel(r.delete ? { confirm: r.confirm, name: r.name ?? '' } : null))
      .catch(() => setDel(null));
  }, [code]);
  useEffect(() => {
    if (!code || me === undefined || del !== null) return;
    if (!me) return navigate(`/account?next=${encodeURIComponent(`/desktop-signin?code=${code}`)}`, true);
    api<Asked>(`/desktop/info?code=${code}`)
      .then((r) => setState({ kind: 'ask', asked: { ago: r.ago, sameNetwork: r.sameNetwork, cc: r.cc } }))
      .catch(() => setState({ kind: 'gone' }));
  }, [code, me === undefined, me?.id, del === null]);

  const go = async (asked: Asked) => {
    setState({ kind: 'busy', asked });
    try {
      await api('/desktop/claim', { method: 'POST', body: { code, confirm: typed } });
      setState({ kind: 'done' });
    } catch (e) {
      /* 5 wrong codes end it (404) */
      if ((e as { status?: number }).status === 404) return setState({ kind: 'gone' });
      setState({ kind: 'error', msg: (e as Error).message, asked });
    }
  };
  const cancel = () => {
    void api('/desktop/cancel', { method: 'POST', body: { code } }).catch(() => {});
    setState({ kind: 'cancelled' });
  };

  let body: React.ReactNode;
  if (code && del) return <DeleteConfirm code={code} confirm={del.confirm} name={del.name} />;
  if (code && del === undefined) body = <div className="skel" style={{ height: 160 }} />;
  else if (!code || state.kind === 'gone') {
    body = (
      <>
        <h1>This link has expired</h1>
        <p className="muted">Press Sign in in the TagBalls app to get a new one.</p>
      </>
    );
  } else if (state.kind === 'loading' || !me) {
    body = <div className="skel" style={{ height: 160 }} />;
  } else if (state.kind === 'done') {
    body = (
      <>
        <h1>You're signed in</h1>
        <p className="muted">Go back to the TagBalls app. You can close this tab.</p>
      </>
    );
  } else if (state.kind === 'cancelled') {
    body = (
      <>
        <h1>Cancelled</h1>
        <p className="muted">Nothing changed. You can close this tab.</p>
        <div className="actions"><Link to="/" className="btn">Home</Link></div>
      </>
    );
  } else {
    body = (
      <>
        <h1>Sign in to the TagBalls desktop app?</h1>
        <p className="muted">Type the code the app shows. Didn't just press Sign in in the app? Cancel.</p>
        <p className="muted small">
          Asked {agoText(state.asked.ago)} from {state.asked.sameNetwork ? 'this network' : 'another network'}
          {state.asked.cc ? ` in ${countryName(state.asked.cc)}` : ''}. Signing in as <b>{me.displayName || me.name}</b>.
        </p>
        <p data-testid="ds-gives">{t('account.desktop.gives')}</p>
        {!state.asked.sameNetwork && (
          <div className="ds-warn" role="alert" data-testid="ds-warn">
            <p>{t('account.desktop.otherNetwork')}</p>
            <label className="ds-warn-tick">
              <input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} data-testid="ds-warn-tick" />
              {t('account.desktop.mine')}
            </label>
          </div>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (state.kind !== 'busy' && typed.trim() && (state.asked.sameNetwork || sure)) void go(state.asked);
          }}
        >
          <input className="ds-code ds-code-in" aria-label="Code from the app" placeholder="K7Q-4ZP" autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={9} value={typed} onChange={(e) => setTyped(e.target.value)} disabled={!state.asked.sameNetwork && !sure} autoFocus={state.asked.sameNetwork} />
          {state.kind === 'error' && <div className="form-err">{state.msg}</div>}
          <div className="ds-actions">
            <button type="button" className="btn ghost" onClick={cancel} disabled={state.kind === 'busy'}>Cancel</button>
            <button type="submit" className="btn primary" disabled={state.kind === 'busy' || !typed.trim() || (!state.asked.sameNetwork && !sure)}>{state.kind === 'busy' ? 'One moment…' : 'Continue'}</button>
          </div>
        </form>
      </>
    );
  }
  return (
    <div className="page narrow center-page">
      <div className="panel ds-box">
        <Logo size={22} />
        {body}
      </div>
    </div>
  );
}

/* Deleting an account from the desktop app: Google's confirm here, where Google allows it */
function DeleteConfirm({ code, confirm, name }: { code: string; confirm: string; name: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [step, setStep] = useState<'ask' | 'busy' | 'done' | 'cancelled'>('ask');
  const [err, setErr] = useState('');
  useEffect(() => {
    if (step !== 'ask' || !ref.current) return;
    void renderGoogleButton(ref.current, async (credential) => {
      setStep('busy');
      setErr('');
      try {
        await api('/desktop/delete/confirm', { method: 'POST', body: { code, confirm, credential } });
        setStep('done');
      } catch (e) {
        setErr((e as Error).message);
        setStep('ask');
      }
    }, 'continue_with').then((ok) => ok || setErr('Google sign-in isn’t available right now. Try again later.'));
  }, [step === 'ask']);
  const cancel = () => {
    void api('/desktop/cancel', { method: 'POST', body: { code } }).catch(() => {});
    setStep('cancelled');
  };
  let body: React.ReactNode;
  if (step === 'done') {
    body = (
      <>
        <h1>Confirmed</h1>
        <p className="muted">Go back to the TagBalls app to finish. You can close this tab.</p>
      </>
    );
  } else if (step === 'cancelled') {
    body = (
      <>
        <h1>Cancelled</h1>
        <p className="muted">Nothing changed. You can close this tab.</p>
        <div className="actions"><Link to="/" className="btn">Home</Link></div>
      </>
    );
  } else {
    body = (
      <>
        <h1>Delete your account?</h1>
        <p className="muted">Only continue if you just pressed Delete account in the TagBalls app and it shows this code.</p>
        <div className="ds-code" aria-label={`Code ${confirm}`}>{confirm}</div>
        <p className="muted small">Deleting <b>{name}</b>.</p>
        <p className="small">Confirm with Google</p>
        <div ref={ref} data-testid="ds-delete-google" />
        {err && <div className="form-err">{err}</div>}
        <div className="ds-actions">
          <button className="btn ghost" onClick={cancel} disabled={step === 'busy'}>Cancel</button>
        </div>
      </>
    );
  }
  return (
    <div className="page narrow center-page">
      <div className="panel ds-box">
        <Logo size={22} />
        {body}
      </div>
    </div>
  );
}
