/* /h/<code>: a private custom game hosted on someone's computer (game/hosted.ts, shared/hosted.ts). Its host's
 tab (a browser or the desktop app) runs the room; everyone else joins through the relay, or straight to the host's
 app on the same network. The badge says whose computer it's on and that it isn't ranked; when the host goes, everyone
 hears "The host left." and goes back to their group. */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import Play, { type HostedPlay } from './Play';
import { useMe } from '../lib/me';
import { navigate } from '../lib/router';
import { leavingGame } from '../lib/gameKeep';
import { guestId } from '../ui/online';
import { Link } from '../ui/bits';
import { HostedHost, adoptHosting, canHost, connectHosted, takeHostStart } from '../game/hosted';
import type { UserLite } from '../../server/hostTypes';
import { HOST_ENDED_MSG, HOST_LEFT_MSG, HOSTED_BANDWIDTH_MSG, HOSTED_GONE_MSG, HOSTED_KID_MSG, HOSTED_TIME_MSG, type HostedInfo, type RelayToPlayer } from '../../shared/hosted';
import type { GameClient } from '../game/client';
import { LoadWait } from '../ui/loadWait';
import './hosted.css';

/* the messages that mean the game itself is over (not just this connection) */
const OVER = new Set([HOST_LEFT_MSG, HOST_ENDED_MSG, HOSTED_TIME_MSG, HOSTED_BANDWIDTH_MSG, HOSTED_GONE_MSG]);

export default function Hosted({ code }: { code: string }) {
  const me = useMe();
  const [info, setInfo] = useState<HostedInfo | null | undefined>(undefined);
  /* the server won't let this account in at all (under 13: server/hosted.ts), with its line */
  const [refused, setRefused] = useState('');
  /* asked again when the game passes to another host: you may host it now, or join the new host's room */
  const [gen, setGen] = useState(0);
  const reload = () => {
    setInfo(undefined);
    setGen((g) => g + 1);
  };
  const q = new URLSearchParams(location.search);
  const group = /^[a-z0-9]{6}$/.test(q.get('group') ?? '') ? q.get('group')! : undefined;
  const back = group ? `/group/${group}` : '/';
  useEffect(() => {
    if (me === undefined) return;
    let alive = true;
    /* gone (404) says so at once; anything else (offline, busy) tries again a few times */
    const load = (tries: number): void =>
      void fetch(`/api/hosted/${code}`, { credentials: 'same-origin' })
        .then(async (r) => {
          if (!alive) return;
          if (r.ok) return setInfo(((await r.json()) as { game: HostedInfo }).game);
          if (r.status === 403) {
            setRefused(((await r.json().catch(() => ({}))) as { error?: string }).error || HOSTED_KID_MSG);
            return setInfo(null);
          }
          if (r.status === 404 || tries <= 0) return setInfo(null);
          setTimeout(() => load(tries - 1), 1500);
        })
        .catch(() => alive && (tries > 0 ? setTimeout(() => load(tries - 1), 1500) : setInfo(null)));
    load(5);
    return () => {
      alive = false;
    };
  }, [code, me === undefined ? undefined : me?.id ?? 0, gen]);
  if (me === undefined || info === undefined) return <HostedWait back={back} />;
  if (refused) return <HostedNote title={refused} back={back} />;
  if (!info) return <HostedNote title="That game has ended" text="The link is old, or the host closed it." back={back} />;
  const start = info.mine ? takeHostStart(code) : null;
  if (info.mine && start && canHost() && info.you) return <HostView key={gen} code={code} info={info} me={info.you as UserLite} start={start} back={back} reload={reload} />;
  /* your own game, opened again (a reload): the room went with the old page, or on to someone else */
  if (info.mine) return <EndedMine code={code} back={back} reload={reload} />;
  return <JoinView key={gen} info={info} back={back} group={group} spectate={q.get('watch') === '1'} lan={q.get('lan') ?? undefined} reload={reload} />;
}

/* asking home base about the game (ui/loadWait.tsx) */
function HostedWait({ back }: { back: string }) {
  return <div className="page narrow center-page"><LoadWait step="Joining the game" steps={['Joining the game', 'Loading map']} back={back} backLabel={back === '/' ? 'Home' : 'Back to group'} /></div>;
}

function HostedNote({ title, text, back }: { title: string; text?: string; back?: string }) {
  return (
    <div className="page narrow center-page">
      <div className="panel hosted-note">
        <h1>{title}</h1>
        {text && <p className="muted">{text}</p>}
        {back && <div className="actions"><Link to={back} className="btn">{back === '/' ? 'Home' : 'Back to group'}</Link></div>}
      </div>
    </div>
  );
}

/* Leaving the page passes the game to the next host, which takes the relay a moment: look again, and join it as a
   player if it went on; still yours a few seconds later, it ended. */
function EndedMine({ code, back, reload }: { code: string; back: string; reload: () => void }) {
  const [ended, setEnded] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => {
      void fetch(`/api/hosted/${code}`, { credentials: 'same-origin' })
        .then((r) => (r.ok ? r.json() : null))
        .then((j: { game?: HostedInfo } | null) => {
          if (j?.game && !j.game.mine) return reload();
          setEnded(true);
          if (j?.game) void fetch(`/api/hosted/${code}`, { method: 'DELETE', credentials: 'same-origin' }).catch(() => {});
        }, () => setEnded(true));
    }, 3000);
    return () => clearTimeout(t);
  }, [code]);
  if (!ended) return <HostedWait back={back} />;
  return <HostedNote title="Your game ended" text="It closed when you left its page." back={back} />;
}

/* ---------- hosting ---------- */

function HostView({ code, info, me, start, back, reload }: { code: string; info: HostedInfo; me: UserLite; start: NonNullable<ReturnType<typeof takeHostStart>>; back: string; reload: () => void }) {
  /* (dev: a test that pokes the room asks for it in the page, as in-tab games do: window.__tbRoomInPage, game/inTab.ts) */
  const [host] = useState(() => new HostedHost({ code, map: start.map, name: start.name, me, checkpoint: start.checkpoint, secret: start.secret, inPage: import.meta.env.DEV && !!(window as unknown as { __tbRoomInPage?: boolean }).__tbRoomInPage }));
  useEffect(() => {
    host.start();
    /* tests read the tick rate (scripts/hosted-browser-e2e.mjs) */
    if (import.meta.env.DEV) (window as unknown as { __hosted?: HostedHost }).__hosted = host;
    /* leaving this page ends the game for everyone */
    return () => host.stop(HOST_LEFT_MSG);
  }, [host]);
  const status = useSyncExternalStore(
    (fn) => host.subscribe(fn),
    () => host.status,
  );
  /* you gave the game away (Make host): join the new host's room as a player */
  useEffect(() => {
    if (status.passed) reload();
  }, [status.passed]);
  /* leaving ends it for everyone, so a link away (Close game included) asks in the app first; never a browser prompt */
  const closing = useRef(false);
  const hosted = useMemo<HostedPlay>(
    () => ({
      connect: () => {
        const c = host.connectSelf();
        c.hostedBy = { name: info.host.name, you: true };
        return c;
      },
      exitTo: back,
      /* your frames and the room's tick rate while you host (lib/hostScore.ts): a collapse sends this group's next
         game to our server */
      hosting: { group: start.group, hz: () => host.status.hz },
      /* Make host: people who could take the game over */
      hostable: () => new Set(host.status.hostable ?? []),
      makeHost: (id) => host.passTo(id),
      leaveAsk: () =>
        host.stopped || host.status.viaRelay + host.status.viaLan === 0
          ? null
          : { title: 'Close your game?', text: 'You are hosting it. Everyone in it leaves.', onLeave: () => host.stop(closing.current ? HOST_ENDED_MSG : HOST_LEFT_MSG) },
    }),
    [host],
  );
  return (
    <Play key={code} code={code} hosted={hosted}>
      <HostedBadge name={info.host.name} mine>
        <span className={`hb-dot ${status.relay}`} />
        {status.relay === 'up' ? 'Relay on' : status.relay === 'connecting' ? 'Relay starting' : 'Relay off'}
        {status.lan?.addrs[0] && <span className="hb-lan">LAN {status.lan.addrs[0]}:{status.lan.port}</span>}
        {status.viaRelay + status.viaLan > 0 && <span className="hb-n">{status.viaRelay + status.viaLan} joined</span>}
        <CopyLink code={code} lan={status.lan?.addrs[0] ? `${status.lan.addrs[0]}:${status.lan.port}` : undefined} />
        <button
          className="btn small ghost hb-end"
          onClick={() => {
            closing.current = true;
            leavingGame();
            navigate(back);
          }}
        >
          Close game
        </button>
        {status.relayError && <span className="hb-err">{status.relayError}</span>}
      </HostedBadge>
      <HiddenWarn host={host} />
    </Play>
  );
}

/* The room runs in a worker kept at full speed by a silent sound (game/hosted.ts keepAwake; measured 60 ticks a
   second with the tab hidden, scripts/hosted-browser-e2e.mjs), but a browser saving power or memory, or one that
   can't play sound, may still slow or close a hidden tab. A tab hidden for more than a few seconds gets a note,
   there when the host comes back. */
const HIDDEN_WARN_MS = 3000;
function HiddenWarn({ host }: { host: HostedHost }) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    let away: ReturnType<typeof setTimeout> | undefined;
    const check = () => {
      clearTimeout(t);
      if (document.visibilityState === 'hidden') {
        clearTimeout(away);
        t = setTimeout(() => setShown(true), HIDDEN_WARN_MS);
      } else away = setTimeout(() => setShown(false), 12_000);
    };
    check();
    document.addEventListener('visibilitychange', check);
    return () => {
      clearTimeout(t);
      clearTimeout(away);
      document.removeEventListener('visibilitychange', check);
    };
  }, [host]);
  if (!shown) return null;
  return (
    <div className="hosted-hidden" role="status">
      <span>Hidden tabs can slow your game. Keep this one in front.</span>
      <button className="icon-btn" aria-label="Dismiss" onClick={() => setShown(false)}>✕</button>
    </div>
  );
}

function CopyLink({ code, lan }: { code: string; lan?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      className="btn small ghost"
      title={lan ? `Players on your network can also use ?lan=${lan}` : undefined}
      onClick={() => navigator.clipboard?.writeText(`${location.origin}/h/${code}`).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); })}
    >
      {copied ? 'Copied' : 'Copy link'}
    </button>
  );
}

/* ---------- joining ---------- */

function JoinView({ info, back, group, spectate, lan, reload }: { info: HostedInfo; back: string; group?: string; spectate: boolean; lan?: string; reload: () => void }) {
  const [via, setVia] = useState<'lan' | 'relay' | null>(null);
  const [client, setClient] = useState<GameClient | null>(null);
  /* the game is passing to another host: whose (or you), until this page joins it again */
  const [moving, setMoving] = useState<string | null>(null);
  const onRelay = (m: RelayToPlayer) => {
    if (m.host === 'you') {
      setMoving('');
      void adoptHosting(info.code, m.cp).then((ok) => (ok ? reload() : setMoving(null)));
    } else {
      setMoving(m.name);
      /* a moment for the new host's room to come up (the relay holds us until it does) */
      setTimeout(reload, 1200);
    }
  };
  const hosted = useMemo<HostedPlay>(
    () => ({
      connect: () => {
        let pw = '';
        try {
          pw = sessionStorage.getItem(`pw:${info.code}`) ?? '';
        } catch {
          /* storage off */
        }
        const c = connectHosted({ info, gid: guestId(), spectate, pw, group, lan, onVia: setVia, onRelay });
        c.hostedBy = { name: info.host.name, you: false };
        setClient(c);
        return c;
      },
      exitTo: back,
    }),
    [info.code],
  );
  return (
    <Play key={info.code} code={info.code} hosted={hosted} spectate={spectate}>
      <HostedBadge name={info.host.name}>{via && <span className="hb-via">{via === 'lan' ? 'Same network' : 'Relay'}</span>}</HostedBadge>
      {client && moving === null && <HostGone client={client} back={back} />}
      {moving !== null && (
        <div className="hosted-gone" role="status">
          <b>{moving ? `Moving to ${moving}’s computer…` : 'You’re the host now…'}</b>
        </div>
      )}
    </Play>
  );
}

/* "The host left.": a card, then back to the group after a moment */
function HostGone({ client, back }: { client: GameClient; back: string }) {
  const [, force] = useState(0);
  useEffect(() => client.subscribe(() => force((n) => n + 1)), [client]);
  const over = client.error && OVER.has(client.error) ? client.error : null;
  useEffect(() => {
    if (!over || back === '/') return;
    const t = setTimeout(() => navigate(back), 3000);
    return () => clearTimeout(t);
  }, [over]);
  if (!over) return null;
  return (
    <div className="hosted-gone" role="alert">
      <b>{over}</b>
      <Link to={back} className="btn primary">{back === '/' ? 'Home' : 'Back to group'}</Link>
    </div>
  );
}

/* "Hosted on <name>'s computer · Not ranked", next to the recording dot (where the ranked badge is in other games) */
function HostedBadge({ name, mine, children }: { name: string; mine?: boolean; children?: React.ReactNode }) {
  const [row, setRow] = useState<Element | null>(null);
  const probe = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const find = () => setRow(probe.current?.closest('.play')?.querySelector('.hud-tl-row') ?? null);
    find();
    const t = setInterval(find, 1000);
    return () => clearInterval(t);
  }, []);
  const badge = (
    <div className={`hosted-badge${mine ? ' mine' : ''}${row ? '' : ' alone'}`}>
      <span className="hb-main">
        <IconComputer />
        <span className="hb-name">{mine ? 'Hosted on your computer' : `Hosted on ${name}’s computer`}</span>
        <i>Not ranked</i>
      </span>
      {children}
    </div>
  );
  return (
    <>
      <span ref={probe} hidden />
      {row ? createPortal(badge, row) : badge}
    </>
  );
}

const IconComputer = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <rect x="3" y="4" width="18" height="12" rx="2" />
    <path d="M8 20h8M12 16v4" />
  </svg>
);
