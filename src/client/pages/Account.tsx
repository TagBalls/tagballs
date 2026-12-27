/* (its rules from styles.css: first-load CSS split) */
import './Account.styles.css';
import { useEffect, useRef, useState } from 'react';
import { getConfig, renderGoogleButton } from '../lib/google';
import { afterSignIn } from './DesktopSignin';
import { api, shownName, classicgameProfileUrl, type Me } from '../lib/api';
import { refreshMe, useMe } from '../lib/me';
import { navigate } from '../lib/router';
import { getSettings } from '../lib/settings';
import { Flair, Link, Logo } from '../ui/bits';
import { ExternalLink } from '../ui/externalLink';
import { Coin, Gem, fmtCredits, fmtGems } from '../ui/storebits';
import { IconBrush, IconCheck, IconLock, IconOut, IconPlay, IconStar, IconTrophy, IconUser } from '../ui/icons';

import { PER, pageOf } from '../../shared/paging';
import { Pager, usePage } from '../ui/pager';
import { deleteDay } from '../ui/accountAsk';
import { AGE_13_PLUS_LIVE, DELETE_UNDO_DAYS, DELETE_UNDO_LIVE, EXPORT_LIVE } from '../../shared/privacyLive';
import { OVER13_LABEL } from '../../shared/over13';
import { TP_LEGACY_LIVE } from '../../shared/tpLegacyLive';
import { COUNTRY_CODES } from '../../shared/countries';
import { CountryFlag, countryName } from '../ui/countryFlag';

import { desktopApp } from '../lib/desktopApp';
import { keptInvite } from '../lib/invite';

import { t } from '../../i18n/t/account';

export default function Account() {
  const me = useMe();
  const [mode, setMode] = useState<'login' | 'register'>('register');
  const [name, setName] = useState('');
  /* undefined while loading; a client ID means accounts are Google only */
  const [googleId, setGoogleId] = useState<string | null | undefined>(undefined);
  useEffect(() => void getConfig().then((c) => setGoogleId(c.googleClientId)), []);
  const [password, setPassword] = useState('');
  /* 13 and over only: the tick a new account needs (never ticked for you) */
  const [over13, setOver13] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  if (me) {
    /* right after sign-up: the classic account link, once, skippable */
    if (TP_LEGACY_LIVE && new URLSearchParams(location.search).get('step') === 'link') return <LinkStep me={me} />;
    const span = Math.max(1, me.nextLevelXp - me.levelXp);
    const pct = Math.max(0, Math.min(100, ((me.xp - me.levelXp) / span) * 100));
    return (
      <div className="page narrow center-page">
        <div className="panel signed-in">
          <span className="ball-avatar">{me.flair && <Flair id={me.flair} size={26} />}</span>
          <h1>{shownName(me)}</h1>
          <span className="handle">@{me.name}</span>
          <span className="pill">{me.level}°</span>
          <div className="xpbar"><i style={{ width: `${pct}%` }} /></div>
          <div className="xp-row" style={{ width: '100%' }}>
            <span>{me.xp.toLocaleString()} XP</span>
            <span>{(me.nextLevelXp - me.xp).toLocaleString()} XP to {me.level + 1}°</span>
          </div>
          <div className="actions">
            <Link to="/play" className="btn primary"><IconPlay size={15} />Play</Link>
            <Link to={`/u/${encodeURIComponent(me.name)}`} className="btn"><IconUser size={16} />Profile</Link>
            <button
              className="btn ghost"
              onClick={async () => {
                await api('/logout', { method: 'POST' });
                await refreshMe();
              }}
            >
              <IconOut size={16} />
              Sign out
            </button>
          </div>
          <ReservedName me={me} />
          <DisplayName me={me} />
          {!me.kid && <FlagPicker me={me} />}
          <ClassicgameLink me={me} />
          <Wallet />
          { }
          
          <Royalties />
          {!me.google && <ConnectGoogle hasPassword={me.hasPassword} />}
          {me.google && me.canUnlinkGoogle && <DisconnectGoogle />}
          <OtherDevices />
          <YourData />
          <DeleteAccount google={me.google} password={me.hasPassword || !me.google} />
        </div>
      </div>
    );
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      const { name: _n, ...settings } = getSettings();
      await api(mode === 'login' ? '/login' : '/register', { method: 'POST', body: { name, password, settings: mode === 'register' ? settings : undefined, ...(AGE_13_PLUS_LIVE && mode === 'register' ? { over13 } : {}) } });
      await refreshMe();
      navigate(afterSignIn(mode === 'register'));
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(false);
  };

  const deleting = Number(new URLSearchParams(location.search).get('deleting')) || 0;
  return (
    <div className={`page auth${deleting > Date.now() ? ' deleting' : ''}`}>
      {deleting > Date.now() && <div className="account-ask" role="status" data-testid="deleting-note">Your account will be deleted on {deleteDay(deleting)}. Sign in before then to keep it.</div>}
      <div className="panel auth-wrap">
        <div className="auth-side">
          <div>
            <Logo size={22} />
            <h2>Your name, your stats, your flair.</h2>
            <p>{new URLSearchParams(location.search).get('link') === 'classicgame' ? 'Free. Then link your ClassicGame account.' : 'Free. Takes ten seconds.'}</p>
            {keptInvite() && <p className="auth-invited" data-testid="auth-invited">{t('account.account.invited', { games: undefined, credits: undefined })}</p>}
          </div>
          <ul className="perks">
            { }
            <li data-testid="join-gift"><span className="feat-ico gold"><Coin size={18} /></span>{t('account.account.joinNow', { credits: undefined, gems: undefined })}</li>
            <li><span className="feat-ico red"><IconUser size={18} /></span>Your name is reserved</li>
            <li><span className="feat-ico gold"><IconStar size={18} /></span>Degrees, skins, horns and flairs to unlock</li>
            <li><span className="feat-ico blue"><IconTrophy size={18} /></span>Stats and leaderboards</li>
            <li><span className="feat-ico green"><IconBrush size={18} /></span>Publish your maps</li>
          </ul>
        </div>
        {googleId === undefined ? (
          <div className="auth-form"><div className="skel" style={{ height: 220 }} /></div>
        ) : googleId ? (
          <div className="auth-form google-only">
            <GoogleSignIn alone />
            <div className="auth-alt">Or <Link to="/play">play as a guest</Link></div>
          </div>
        ) : (
        /* TEMPORARY: name and password sign-in, only while no Google client ID is configured. Remove once it is. */
        <form className="auth-form" onSubmit={submit}>
          <GoogleSignIn />
          <div className="seg">
            <button type="button" className={mode === 'register' ? 'on' : ''} onClick={() => { setMode('register'); setErr(''); }}>Create account</button>
            <button type="button" className={mode === 'login' ? 'on' : ''} onClick={() => { setMode('login'); setErr(''); }}>Sign in</button>
          </div>
          <h1>{mode === 'login' ? 'Welcome back' : 'New player'}</h1>
          <label className="field">
            <span>Name</span>
            <span className="field-input">
              <IconUser size={18} />
              <input autoComplete="username" value={name} maxLength={16} onChange={(e) => setName(e.target.value)} required placeholder="3 to 16 characters" />
            </span>
          </label>
          <label className="field">
            <span>Password</span>
            <span className="field-input">
              <IconLock size={18} />
              <input
                type="password"
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                value={password}
                minLength={mode === 'register' ? 8 : 1}
                onChange={(e) => setPassword(e.target.value)}
                required
                placeholder={mode === 'register' ? 'At least 8 characters' : ''}
              />
            </span>
          </label>
          {AGE_13_PLUS_LIVE && mode === 'register' && <Over13 on={over13} set={setOver13} />}
          {err && <div className="form-err">{err}</div>}
          <button className="btn primary big wide" disabled={busy}>{busy ? 'One moment…' : mode === 'login' ? 'Sign in' : 'Create account'}</button>
          <div className="auth-alt">
            {mode === 'login' ? (
              <>New here? <button type="button" className="link" onClick={() => setMode('register')}>Create an account</button></>
            ) : (
              <>Or <Link to="/play">play as a guest</Link></>
            )}
          </div>
        </form>
        )}
      </div>
    </div>
  );
}

/* The name games show. Empty means games show the reserved name. */
/* The reserved name: the profile link /u/<name>, unique. Once a week. */
function ReservedName({ me }: { me: Me }) {
  const [value, setValue] = useState(me.name);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState(false);
  const [busy, setBusy] = useState(false);
  const waitMs = (me.nameChangeAt ?? 0) - Date.now();
  const locked = waitMs > 0;
  const changed = value.trim() !== me.name;
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMsg('');
    try {
      await api('/me', { method: 'PUT', body: { name: value.trim() } });
      const fresh = await refreshMe();
      setValue(fresh?.name ?? value.trim());
      setErr(false);
      setMsg('Saved. Your profile link changed too.');
    } catch (e) {
      setErr(true);
      setMsg((e as Error).message);
    }
    setBusy(false);
  };
  return (
    <form className="display-name" onSubmit={save}>
      <label className="field">
        <span>Name</span>
        <span className="field-input">
          <IconUser size={18} />
          <input value={value} maxLength={16} disabled={locked} onChange={(e) => { setValue(e.target.value); setMsg(''); }} />
        </span>
      </label>
      <button className="btn sm" disabled={busy || locked || !changed}>{busy ? 'Saving…' : 'Change'}</button>
      {msg ? <span className={err ? 'form-err' : 'muted small'}>{msg}</span> : <span className="muted small">{locked ? `Next change in ${Math.ceil(waitMs / 86_400_000)} day${waitMs > 86_400_000 ? 's' : ''}` : 'Once a week'}</span>}
    </form>
  );
}

function DisplayName({ me }: { me: Me }) {
  const [value, setValue] = useState(me.displayName ?? '');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState(false);
  const [busy, setBusy] = useState(false);
  const changed = value.trim() !== (me.displayName ?? '');
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMsg('');
    try {
      await api('/me', { method: 'PUT', body: { displayName: value.trim() || null } });
      const fresh = await refreshMe();
      setValue(fresh?.displayName ?? '');
      setErr(false);
      setMsg('Saved');
    } catch (e) {
      setErr(true);
      setMsg((e as Error).message);
    }
    setBusy(false);
  };
  return (
    <form className="display-name" onSubmit={save}>
      <label className="field">
        <span>Display name</span>
        <span className="field-input">
          <IconUser size={18} />
          <input value={value} maxLength={16} placeholder={me.name} onChange={(e) => { setValue(e.target.value); setMsg(''); }} />
        </span>
      </label>
      <button className="btn sm" disabled={busy || !changed}>{busy ? 'Saving…' : 'Save'}</button>
      {msg && <span className={err ? 'form-err' : 'muted small'}>{msg}</span>}
    </form>
  );
}

/* A country flag by your name (server/profileFlag.ts): your pick or none. The country you play from is only offered as
   a button; nothing is set until you choose. */
function FlagPicker({ me }: { me: Me }) {
  const [value, setValue] = useState(me.flag ?? '');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState(false);
  const [busy, setBusy] = useState(false);
  const list = useState(() => COUNTRY_CODES.map((c) => [c, countryName(c)] as const).sort((a, b) => a[1].localeCompare(b[1])))[0];
  const save = async (cc: string) => {
    setValue(cc);
    setBusy(true);
    setMsg('');
    try {
      await api('/me/flag', { method: 'POST', body: { cc: cc || null } });
      await refreshMe();
      setErr(false);
      setMsg('Saved');
    } catch (e) {
      setErr(true);
      setMsg((e as Error).message);
    }
    setBusy(false);
  };
  const hint = !value && me.flagHint ? me.flagHint : null;
  return (
    <div className="flag-pick" data-testid="flag-pick">
      <label className="field">
        <span>Flag</span>
        <select value={value} disabled={busy} onChange={(e) => void save(e.target.value)} aria-label="Flag" data-testid="flag-select">
          <option value="">None</option>
          {list.map(([c, name]) => <option key={c} value={c}>{name}</option>)}
        </select>
      </label>
      {value && <CountryFlag cc={value} className="flag-pick-now" />}
      {hint && (
        <button type="button" className="btn sm" disabled={busy} onClick={() => void save(hint)} data-testid="flag-hint">
          Use <CountryFlag cc={hint} /> {countryName(hint)}
        </button>
      )}
      {msg && <span className={err ? 'form-err' : 'muted small'}>{msg}</span>}
    </div>
  );
}

interface WalletView { credits: number; gems: number; gemHistory: { delta: number; what: string; at: number }[]; gemTotal?: number; page?: number; per?: number }
function Wallet() {
  const me = useMe();
  const [w, setW] = useState<WalletView | null>(null);
  const [page, setPage] = usePage({ param: 'gempage' });
  /* again when a balance changes (a purchase, royalties collected) */
  useEffect(() => void api<WalletView>(`/store/wallet${page > 1 ? `?page=${page}` : ''}`).then(setW).catch(() => {}), [me?.credits, me?.gems, page]);
  if (!w) return null;
  return (
    <div className="wallet-box">
      <div className="wallet-bal">
        <div><span className="k">TagCoins</span><span className="v"><Coin size={18} /> {fmtCredits(w.credits)}</span><Link to="/learn" className="muted small">Earn TagCoins</Link></div>
        <div><span className="k">Gems</span><span className="v"><Gem size={18} /> {fmtGems(w.gems)}</span><Link to="/learn" className="muted small">Get gems</Link></div>
      </div>
      <div className="wallet-head"><h3>Gem history</h3></div>
      {w.gemHistory.length ? (
        <ul className="wallet-hist">
          {w.gemHistory.map((r, i) => (
            <li key={i}>
              <span className="what">{r.what}</span>
              <span className={`d${r.delta > 0 ? ' up' : ''}`}>{r.delta ? `${r.delta > 0 ? '+' : ''}${fmtGems(r.delta)}` : ''}</span>
              <span className="when">{new Date(r.at).toLocaleDateString([], { month: 'short', day: 'numeric' })}</span>
            </li>
          ))}
        </ul>
      ) : (
        <span className="muted small">No gems yet.</span>
      )}
      {w.gemTotal !== undefined && <Pager info={pageOf(w.gemTotal, w.page ?? 1, w.per ?? PER.rows)} onPage={setPage} label="Gem history pages" className="tight" testId="gem-history-pager" />}
    </div>
  );
}

interface RoyaltyView { pool: number; poolCap: number; full: boolean; plays: number; every: number; per: number; weekEarned: number; weekCap: number; collected: number; next?: { id: string; name: string; how: string; have: number; goal: number }[] }
function Royalties() {
  const [r, setR] = useState<RoyaltyView & { got?: number } | null>(null);
  /* royalties pay into credits on their own; opening this pays out any balance left from when they had to be collected */
  useEffect(() => void api<RoyaltyView & { got?: number }>('/royalties').then((n) => { setR(n); if (n.got) void refreshMe(); }).catch(() => {}), []);
  if (!r) return null;
  return (
    <div className="royalty">
      <div className="royalty-head">
        <b>Map royalties</b>
        <span className="muted small">{r.per} TagCoins per {r.every} plays by other signed-in players in public games, paid automatically</span>
      </div>
      <div className="royalty-row">
        <div className="ach-bar sm"><i style={{ width: `${Math.min(100, (r.weekEarned / Math.max(1, r.weekCap)) * 100)}%` }} /></div>
        <span className="royalty-amt"><Coin size={14} /> {r.weekEarned.toLocaleString()} / {r.weekCap.toLocaleString()} this week</span>
      </div>
      <span className="muted small">
        {r.weekEarned >= r.weekCap ? 'Weekly limit reached.' : `${r.plays} of ${r.every} plays to the next ${r.per}`} · {r.collected.toLocaleString()} earned in all
        {r.got ? <b className="royalty-got"> +{r.got} TagCoins</b> : null}
      </span>
      {!!r.next?.length && (
        <ul className="royalty-next" data-testid="royalty-next">
          {r.next.map((n) => (
            <li key={n.id} data-testid={`royalty-next-${n.id}`}>
              <Flair id={n.id} size={18} />
              <span className="royalty-next-t"><b>{n.name}</b> <span className="muted">{n.how}</span></span>
              <div className="ach-bar sm"><i style={{ width: `${Math.min(100, (n.have / Math.max(1, n.goal)) * 100)}%` }} /></div>
              <span className="royalty-amt small">{n.have.toLocaleString()} / {n.goal.toLocaleString()}</span>
            </li>
          ))}
        </ul>
      )}
      <span className="muted small"><Link to="/learn">Mapmaking achievements</Link> · <Link to="/learn">How it works</Link></span>
    </div>
  );
}

interface ClassicgamePending { profileId: string; name: string; step: 1 | 2; current: string; used: string[]; expires: number }
function LinkStep({ me }: { me: Me }) {
  const raw = new URLSearchParams(location.search).get('next') ?? '/';
  const next = raw.startsWith('/') && !raw.startsWith('//') ? raw : '/';
  return (
    <div className="page narrow center-page">
      <div className="panel signed-in link-step" data-testid="link-step">
        <h1>Played classic?</h1>
        <p className="muted">Link that account: your old stats on your profile, and XP and TagCoins for the games you played.</p>
        <ClassicgameLink me={me} />
        <button type="button" className={`btn${me.classicgame ? ' primary' : ' ghost'}`} data-testid="link-step-go" onClick={() => navigate(next, true)}>{me.classicgame ? 'Continue' : 'Skip'}</button>
      </div>
    </div>
  );
}

function ClassicgameLink({ me }: { me: Me }) {
  const [pending, setPending] = useState<ClassicgamePending | null>(null);
  const [profile, setProfile] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState(false);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  useEffect(() => void api<{ pending: ClassicgamePending | null }>('/classicgame').then((r) => setPending(r.pending)).catch(() => {}), []);
  const box = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (me.classicgame || new URLSearchParams(location.search).get('link') !== 'classicgame') return;
    const t = setTimeout(() => {
      box.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      box.current?.querySelector('input')?.focus({ preventScroll: true });
    }, 80);
    return () => clearTimeout(t);
  }, []);
  useEffect(() => {
    if (!pending) return;
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [pending]);
  const left = pending ? Math.max(0, pending.expires - now) : 0;
  const call = async (path: string, method: string, body?: unknown) => {
    setBusy(true);
    setMsg('');
    setErr(false);
    try {
      const r = await api<{ pending?: ClassicgamePending | null; link?: { name: string } | null; same?: boolean }>(path, { method, body });
      setPending(r.pending ?? null);
      if (r.link) {
        await refreshMe();
        setMsg(`Linked ${r.link.name}.`);
      } else if (r.same && r.pending) setMsg(`Still ${r.pending.current}. Pick a flair you haven’t used here.`);
    } catch (e) {
      setErr(true);
      setMsg((e as Error).message);
      if (/Time/.test((e as Error).message)) setPending(null);
    }
    setBusy(false);
  };

  if (me.classicgame) {
    const t = me.classicgame;
    const refresh = async () => {
      setBusy(true);
      setMsg('');
      try {
        const r = await api<{ note?: string }>('/classicgame/refresh', { method: 'POST' });
        await refreshMe();
        setErr(false);
        setMsg(r.note ?? 'Up to date.');
      } catch (e) {
        setErr(true);
        setMsg((e as Error).message);
      }
      setBusy(false);
    };
    return (
      null
    );
  }
  if (pending) {
    const mm = Math.floor(left / 60000), ss = Math.floor((left % 60000) / 1000);
    return (
      <div className="classicgame-link steps">
        <b>Linking {pending.name} · step {pending.step} of 2</b>
        <span>
          On ClassicGame, switch your flair to one not used yet here ({pending.used.join(', ')}), then Check.{' '}
          <ExternalLink href={classicgameProfileUrl(pending.profileId)} label="Opens your classic profile in a new tab">Your profile</ExternalLink>
        </span>
        <span className="classicgame-timer">{left > 0 ? `${mm}:${String(ss).padStart(2, '0')} left` : 'Time’s up'}</span>
        <div className="classicgame-actions">
          <button className="btn primary sm" disabled={busy || left <= 0} onClick={() => void call('/classicgame/check', 'POST')}>{busy ? 'Checking…' : 'Check'}</button>
          <button className="btn ghost sm" disabled={busy} onClick={() => { setPending(null); setMsg(''); }}>{left > 0 ? 'Cancel' : 'Start again'}</button>
        </div>
        {msg && <span className={err ? 'form-err' : 'muted small'}>{msg}</span>}
      </div>
    );
  }
  return (
    <form ref={box} className="display-name" onSubmit={(e) => { e.preventDefault(); void call('/classicgame/start', 'POST', { profile }); }}>
      <label className="field">
        <span>ClassicGame account</span>
        <span className="field-input">
          <IconCheck size={18} />
          <input value={profile} placeholder="classicgame.example/profile/…" onChange={(e) => { setProfile(e.target.value); setMsg(''); }} />
        </span>
      </label>
      <button className="btn sm" disabled={busy || !profile.trim()}>{busy ? 'Reading…' : 'Link'}</button>
      {msg && <span className={err ? 'form-err' : 'muted small'}>{msg}</span>}
    </form>
  );
}

/* Google's button, then a quick name step the first time. Hidden until Google sign-in is set up. */
function GoogleSignIn({ alone = false }: { alone?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [on, setOn] = useState(false);
  const [pending, setPending] = useState<{ credential: string; suggestion: string } | null>(null);
  const [name, setName] = useState('');
  const [over13, setOver13] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async (credential: string, chosen?: string) => {
    setBusy(true);
    setErr('');
    try {
      const { name: _n, ...settings } = getSettings();
      const r = await api<{ ok?: boolean; needsName?: boolean; suggestion?: string }>('/google', { method: 'POST', body: { credential, name: chosen, settings, ...(AGE_13_PLUS_LIVE && chosen !== undefined ? { over13 } : {}) } });
      if (r.needsName) {
        setPending({ credential, suggestion: r.suggestion ?? '' });
        setName(r.suggestion ?? '');
      } else {
        await refreshMe();
        /* (a name chosen here: the account is new) */
        navigate(afterSignIn(!!chosen));
      }
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(false);
  };
  useEffect(() => {
    if (ref.current && !pending) {
      void renderGoogleButton(ref.current, (c) => void send(c))
        .then((ok) => {
          setOn(ok);
          if (!ok && alone) setErr('Google sign-in is not available right now.');
        })
        .catch((e) => setErr((e as Error).message));
    }
  }, [pending]);
  if (pending) {
    return (
      <div className="google-name">
        <h1>Pick your name</h1>
        <p className="muted small">Reserved for you: {location.host}/u/{name.trim() || 'name'}</p>
        <label className="field">
          <span>Name</span>
          <span className="field-input">
            <IconUser size={18} />
            <input value={name} maxLength={16} autoFocus onChange={(e) => setName(e.target.value)} placeholder="3 to 16 characters" />
          </span>
        </label>
        {AGE_13_PLUS_LIVE && <Over13 on={over13} set={setOver13} />}
        {err && <div className="form-err">{err}</div>}
        <button type="button" className="btn primary big wide" disabled={busy || (AGE_13_PLUS_LIVE && !over13)} onClick={() => void send(pending.credential, name)}>{busy ? 'One moment…' : 'Continue'}</button>
      </div>
    );
  }
  return (
    <div className={`google-wrap${on || alone ? '' : ' off'}`}>
      {alone && <h1>Sign in</h1>}
      <div ref={ref} className="google-btn" />
      {err && <div className="form-err">{err}</div>}
      {on && !alone && <div className="or-line"><span>or</span></div>}
    </div>
  );
}

/* 13 and over only (shared/privacyLive.ts AGE_13_PLUS_LIVE): the one tick a new account needs, never ticked for you;
   the form won't send without it and the server makes no account without it (server/privacy.ts over13Refusal) */
function Over13({ on, set }: { on: boolean; set: (v: boolean) => void }) {
  return (
    <label className="over13" data-testid="over13">
      <input type="checkbox" checked={on} required onChange={(e) => set(e.target.checked)} />
      {OVER13_LABEL}
    </label>
  );
}

/* Signed in without Google: connect it so either way works. */
function ConnectGoogle({ hasPassword }: { hasPassword: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const pw = useRef('');
  const [password, setPassword] = useState('');
  const [on, setOn] = useState(false);
  const [msg, setMsg] = useState('');
  useEffect(() => {
    if (ref.current) {
      void renderGoogleButton(ref.current, async (credential) => {
        try {
          await api('/google', { method: 'POST', body: { credential, link: true, ...(pw.current ? { password: pw.current } : {}) } });
          await refreshMe();
          setMsg('Google connected.');
        } catch (e) {
          setMsg((e as Error).message);
        }
      }, 'signin_with').then(setOn);
    }
  }, []);
  return (
    <div className={`connect-google${on ? '' : ' off'}`} data-testid="connect-google">
      {on && <span className="muted small">Connect Google to sign in with it too</span>}
      {on && hasPassword && (
        <input
          type="password"
          autoComplete="current-password"
          aria-label="Your password"
          placeholder="Your password"
          value={password}
          onChange={(e) => {
            pw.current = e.target.value;
            setPassword(e.target.value);
          }}
        />
      )}
      <div ref={ref} />
      {msg && <span className="small" role="status">{msg}</span>}
    </div>
  );
}

/* POST /api/google/unlink: only on an account with a password, with that password, while it can sign in without Google */
function DisconnectGoogle() {
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  if (!open) {
    return (
      <div className="your-data" data-testid="disconnect-google">
        <button type="button" className="btn sm ghost" onClick={() => setOpen(true)}>Disconnect Google</button>
      </div>
    );
  }
  const go = async () => {
    setBusy(true);
    setMsg('');
    try {
      await api('/google/unlink', { method: 'POST', body: { password } });
      await refreshMe();
    } catch (e) {
      setMsg((e as Error).message);
    }
    setBusy(false);
  };
  return (
    <form
      className="disconnect-google"
      data-testid="disconnect-google"
      onSubmit={(e) => {
        e.preventDefault();
        void go();
      }}
    >
      <input type="password" autoComplete="current-password" aria-label="Your password" placeholder="Your password" value={password} onChange={(e) => setPassword(e.target.value)} required />
      <button type="button" className="btn sm ghost" onClick={() => setOpen(false)}>Cancel</button>
      <button className="btn sm" disabled={busy}>Disconnect</button>
      {msg && <span className="small err" role="status">{msg}</span>}
    </form>
  );
}

/* Confirmed with Google when it's connected, with the password when the account has one (either works when it has
   both; a Google-only account has no password to ask for) */
function DeleteAccount({ google, password: hasPassword }: { google: boolean; password: boolean }) {
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  if (!open) {
    return (
      <button className="link danger-link" onClick={() => setOpen(true)}>
        Delete account
      </button>
    );
  }
  const remove = async (body: { password: string } | { credential: string } | { desktop: string; secret: string }) => {
    setBusy(true);
    setErr('');
    try {
      const r = await api<{ deleteAt?: number }>('/me', { method: 'DELETE', body });
      await signedOutAfterDelete(r.deleteAt ?? 0);
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <form
      className="delete-account"
      onSubmit={(e) => {
        e.preventDefault();
        void remove({ password });
      }}
    >
      <p>{DELETE_UNDO_LIVE ? `This removes your name, stats, degrees and flairs for good. Maps you published stay up. You have ${DELETE_UNDO_DAYS} days to sign in and keep it.` : 'This removes your name, stats, degrees and flairs for good. Maps you published stay up.'}</p>
      {google && (
        <div className="delete-google" data-testid="delete-google">
          <span>Confirm with Google</span>
          {/* (Google refuses sign-in inside the desktop app: its confirm happens in the browser) */}
          {desktopApp ? <BrowserConfirm onConfirmed={(desktop, secret) => void remove({ desktop, secret })} /> : <GoogleConfirm onCredential={(credential) => void remove({ credential })} onMissing={() => !hasPassword && setErr('Google sign-in isn’t available right now. Try again later.')} />}
        </div>
      )}
      {google && hasPassword && <div className="or-line"><span>or</span></div>}
      {hasPassword && <input type="password" autoComplete="current-password" aria-label="Your password" placeholder="Your password" value={password} onChange={(e) => setPassword(e.target.value)} required />}
      {err && <p className="err">{err}</p>}
      <div className="actions">
        <button type="button" className="btn ghost" onClick={() => setOpen(false)}>Keep it</button>
        {hasPassword && <button className="btn danger" disabled={busy}>Delete for good</button>}
      </div>
    </form>
  );
}

/* signed out everywhere (privacy.ts requestDeletion): the home page says when it goes, for this visit */
async function signedOutAfterDelete(at: number) {
  /* (the address first: the signed-out page reads it as it shows) */
  navigate(at ? `/account?deleting=${at}` : '/');
  await refreshMe();
}

/* Every other signed-in browser and app ends; this one stays (POST /api/logout/others) */
function OtherDevices() {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const go = async () => {
    setBusy(true);
    try {
      const r = await api<{ ended: number }>('/logout/others', { method: 'POST' });
      setMsg(r.ended ? `Signed out ${r.ended === 1 ? '1 other device' : `${r.ended} other devices`}.` : 'No other devices were signed in.');
    } catch (e) {
      setMsg((e as Error).message);
    }
    setBusy(false);
  };
  return (
    <div className="your-data" data-testid="other-devices">
      <button type="button" className="btn sm ghost" disabled={busy} onClick={() => void go()}>Sign out other devices</button>
      {msg && <span className="muted" role="status">{msg}</span>}
    </div>
  );
}

/* Account > your data (privacy.ts): the JSON download */
function YourData() {
  if (!EXPORT_LIVE) return null;
  return (
    <div className="your-data">
      <a className="btn sm ghost" href="/api/me/export" download data-testid="export">Download my data</a>
      <Link to="/privacy" className="muted">Privacy</Link>
    </div>
  );
}

/* The desktop app: a code tied to this account, the Google confirm on /desktop-signin in the system browser, and the
   delete goes ahead here once the browser says so (server/desktopAuth.ts) */
function BrowserConfirm({ onConfirmed }: { onConfirmed: (code: string, secret: string) => void }) {
  const [run, setRun] = useState<{ code: string; secret: string; confirm: string; link: string } | null>(null);
  const [err, setErr] = useState('');
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!run) return;
    let stop = false, timer = 0;
    const tick = async () => {
      if (stop) return;
      const r = await fetch(`/api/desktop/poll?code=${encodeURIComponent(run.code)}`, { headers: { 'x-desktop-secret': run.secret }, cache: 'no-store', credentials: 'same-origin' }).catch(() => null);
      const b = r ? ((await r.json().catch(() => ({}))) as { status?: string }) : {};
      if (stop) return;
      if (b.status === 'confirmed') return onConfirmed(run.code, run.secret);
      if (r?.status === 404) {
        setRun(null);
        return setErr('That link expired. Try again.');
      }
      timer = window.setTimeout(() => void tick(), 2000);
    };
    timer = window.setTimeout(() => void tick(), 2000);
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [run]);
  const start = async () => {
    setErr('');
    try {
      const s = await api<{ code: string; secret: string; confirm: string }>('/desktop/delete/start', { method: 'POST' });
      const link = `${location.origin}/desktop-signin?code=${encodeURIComponent(s.code)}`;
      setRun({ ...s, link });
      desktopApp?.openBrowser?.(link);
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  if (!run) {
    return (
      <>
        <button type="button" className="btn" data-testid="delete-in-browser" onClick={() => void start()}>Confirm in your browser</button>
        {err && <span className="err">{err}</span>}
      </>
    );
  }
  return (
    <div className="delete-browser" data-testid="delete-browser">
      <span className="muted">{desktopApp?.openBrowser ? 'Continue in your browser if it shows this code.' : 'Open this link in your browser. Continue there if it shows this code.'}</span>
      <span className="delete-code">{run.confirm}</span>
      {!desktopApp?.openBrowser && (
        <span className="delete-link">
          <input readOnly value={run.link} aria-label="Link" onFocus={(e) => e.currentTarget.select()} />
          <button type="button" className="btn sm" onClick={() => void navigator.clipboard?.writeText(run.link).then(() => setCopied(true), () => {})}>{copied ? 'Copied' : 'Copy'}</button>
        </span>
      )}
      {desktopApp?.openBrowser && <button type="button" className="btn sm ghost" onClick={() => desktopApp?.openBrowser?.(run.link)}>Open browser again</button>}
    </div>
  );
}

function GoogleConfirm({ onCredential, onMissing }: { onCredential: (credential: string) => void; onMissing?: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (ref.current) void renderGoogleButton(ref.current, onCredential, 'continue_with').then((ok) => ok || onMissing?.(), () => onMissing?.());
  }, []);
  return <div ref={ref} />;
}
