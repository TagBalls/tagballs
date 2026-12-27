/* "Where": a private custom game runs on our server or on its host's own computer (game/hosted.ts), from a browser
 tab or the desktop app; players on the host's network connect straight to it in the desktop app only.
 In the lobby (Play.tsx Lobby) and the group's custom game settings (Group.tsx, GroupLobby.tsx). The second choice
 waits for the server to say its relay is set up (GET /api/hosted/status). Never for cups or scrims, never public or
 ranked games. Which one a group's game starts on, and whether this computer is offered it at all: useGroupWhere
 (shared/autoHostLive.ts, lib/hostScore.ts). */
import { useEffect, useState } from 'react';
import { AUTO_HOST_LIVE } from '../../shared/autoHostLive';
import type { GroupView } from '../../shared/groups';
import { groupBots, hostChoice, type HostClass, type HostPref } from '../lib/hostClass';
import { fellBack, groupStarted, hostClass, hostDesktop, hostPref } from '../lib/hostScore';
import { setSettings, useSettings } from '../lib/settings';
import type { GameClient } from '../game/client';
import { canHost, canHostLan } from '../game/hostedCaps';
/* (the host's own code, with the server's room, loads when you host: not with every game page) */
const startHosting = (o: Parameters<typeof import('../game/hosted').startHosting>[0]) => import('../game/hosted').then((m) => m.startHosting(o));
import { isHostedCode } from '../../shared/hosted';
import { useMe } from '../lib/me';
import { navigate } from '../lib/router';
import { runsPick, savePending, setRunsPick, setupOf } from '../lib/setup';
import { api } from '../lib/api';
/* (which ids are built-in maps, without loading them: the lobby's parts come before a hosted game's first frame) */
import { isBuiltinId } from '../lib/builtinIndex';
import { BACKUP_NOTE, RUNS_SHORT } from '../../shared/roomRuns';
import { groupState } from '../lib/group';
import { Link } from './bits';
import './hostedWhere.css';

export type Where = 'server' | 'computer';
/* the off switch: false hides the Where row everywhere. On, the row still waits for the server's word that the relay
   is set up (a deploy without the RELAY binding shows "Not available yet"). */
export const HOSTING_LIVE = true;

/* is the relay set up on this site (asked once per page load); undefined while asking */
let relayAsk: Promise<boolean> | null = null;
let relayKnown: boolean | undefined;
function useHostingReady(): boolean | undefined {
  const [ready, setReady] = useState(relayKnown);
  useEffect(() => {
    if (relayKnown !== undefined || !HOSTING_LIVE) return;
    let alive = true;
    relayAsk ??= fetch('/api/hosted/status', { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : { relay: false }))
      .then((b: { relay?: boolean }) => (relayKnown = !!b.relay), () => {
        /* offline or busy: ask again next time */
        relayAsk = null;
        return false;
      });
    void relayAsk.then((v) => alive && setReady(v));
    return () => {
      alive = false;
    };
  }, []);
  return ready;
}

/* the group's Where (Group.tsx, GroupLobby.tsx). With AUTO_HOST_LIVE: a custom game with bots starts on a good
   computer (lib/hostClass.ts hostChoice), an ok one is offered it switched off, a slow one or a phone never sees it;
   Settings' Host games on this computer (Always, Never) wins. A click switches it for this group's next game only. A
   hosted game of this group that collapsed here sends its next game to our server. Off: as before (the last pick,
   remembered). */
const WHERE_KEY = 'tb.groupWhere';
const picked = new Map<string, Where>();
export function useGroupWhere(view: GroupView): { where: Where; show: boolean; cls: HostClass; pick: (w: Where) => void; started: () => void } {
  const ready = useHostingReady();
  const me = useMe();
  const s = useSettings();
  const [cls] = useState(hostClass);
  const [desktop] = useState(hostDesktop);
  const [, bump] = useState(0);
  const [old, setOld] = useState<Where>(() => {
    try {
      return localStorage.getItem(WHERE_KEY) === 'computer' ? 'computer' : 'server';
    } catch {
      return 'server';
    }
  });
  if (!AUTO_HOST_LIVE) {
    return {
      where: ready ? old : 'server',
      show: HOSTING_LIVE,
      cls,
      pick: (w) => {
        setOld(w);
        try {
          localStorage.setItem(WHERE_KEY, w);
        } catch {
          /* storage off: it's just not remembered */
        }
      },
      started: () => {},
    };
  }
  const p = view.mode === 'private' ? view.priv : null;
  const c = hostChoice({
    cls,
    desktop,
    pref: hostPref(s),
    canHost: HOSTING_LIVE && canHost(),
    ready,
    signedIn: !!me,
    custom: !!p && !p.sandbox,
    party: !!p?.party,
    bots: p ? groupBots(p, view.members) : 0,
    fellBack: fellBack(view.code),
  });
  const mine = picked.get(view.code);
  const where: Where = !c.show || !ready ? 'server' : mine ?? (c.on ? 'computer' : 'server');
  return {
    where,
    show: c.show,
    cls,
    pick: (w) => {
      picked.set(view.code, w);
      bump((n) => n + 1);
    },
    started: () => {
      picked.delete(view.code);
      groupStarted(view.code);
    },
  };
}

/* Settings, Network (and the group's Where): Host games on this computer */
export function HostPrefPick({ className = 'range region-row', label = true }: { className?: string; label?: boolean }) {
  const s = useSettings();
  const [desktop] = useState(hostDesktop);
  if (!AUTO_HOST_LIVE || !HOSTING_LIVE || !desktop || !canHost()) return null;
  return (
    <label className={className}>
      {label && <span>Host games on this computer</span>}
      <select value={hostPref(s)} aria-label="Host games on this computer" title={label ? undefined : 'Host games on this computer'} onChange={(e) => setSettings({ hostHere: e.target.value as HostPref })} data-testid="host-pref">
        <option value="auto">{label ? 'Auto' : 'Host: Auto'}</option>
        <option value="always">{label ? 'Always' : 'Host: Always'}</option>
        <option value="never">{label ? 'Never' : 'Host: Never'}</option>
      </select>
      {className.includes('range') && <b />}
    </label>
  );
}

/* the two choices; `computer` needs an account and the relay. `pref`: the permanent setting beside them (a group's
   Where) */
export function WherePick({ value, onPick, disabled, busy, pref, cls }: { value: Where; onPick: (w: Where) => void; disabled?: boolean; busy?: boolean; pref?: boolean; cls?: HostClass }) {
  const me = useMe();
  const ready = useHostingReady();
  const app = canHostLan();
  if (!HOSTING_LIVE) return null;
  const why = !canHost() || ready === false ? 'Not available yet' : !me ? 'Sign in to host' : '';
  return (
    <div className="where-pick" data-host-class={cls}>
      <span className="where-label">Where</span>
      <div className="seg" role="radiogroup" aria-label="Where the game runs">
        <button role="radio" aria-checked={value === 'server'} className={value === 'server' ? 'on' : ''} disabled={disabled || busy} onClick={() => value !== 'server' && onPick('server')}>
          TagBalls server
        </button>
        <button
          role="radio"
          aria-checked={value === 'computer'}
          className={value === 'computer' ? 'on' : ''}
          disabled={disabled || busy || !!why || ready === undefined}
          title={why || undefined}
          onClick={() => value !== 'computer' && onPick('computer')}
        >
          My computer
        </button>
      </div>
      {pref && <HostPrefPick className="where-pref" label={false} />}
      {why ? (
        <span className="where-note">{why}</span>
      ) : value === 'computer' ? (
        app ? (
          <span className="where-note" title="Zero ping for you. No XP or stats.">Zero ping for you. No XP or stats.</span>
        ) : (
          <span className="where-notes">
            <span className="where-note" title="No XP or stats. Keep this tab open and in front.">No XP or stats. Keep this tab open and in front.</span>
            <Link to="/download" className="where-note where-lan">LAN: desktop app</Link>
          </span>
        )
      ) : null}
    </div>
  );
}

/* The lobby's row: a game on our server moves to your computer (your setup and map come along, and the people here
   get the new link in chat). A hosted game shows where it is. */
export function LobbyWhere({ client }: { client: GameClient }) {
  const room = client.room;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const s = useSettings();
  /* (a slow computer, a phone, or Host games on this computer: Never, isn't offered a move to it) */
  const [cls] = useState(hostClass);
  const [desktop] = useState(hostDesktop);
  const offered = !AUTO_HOST_LIVE || (desktop && (hostPref(s) === 'always' || (hostPref(s) === 'auto' && cls !== 'slow')));
  if (!room?.private || room.cup || room.scrim) return null;
  const here: Where = isHostedCode(room.code) ? 'computer' : 'server';
  /* Dedicated or Cloud (server/roomPlace.ts): a new game where picked, everyone sent the link, as a move to My computer.
     A group's game stays where it started (its members follow the group, not a link) */
  const server = here === 'server' ? <ServerPick client={client} busy={busy} setBusy={setBusy} setErr={setErr} /> : null;
  if (!HOSTING_LIVE || (!isHostedCode(room.code) && !offered)) return server ? <div className="lobby-where">{server}{err && <p className="err small">{err}</p>}</div> : null;
  const move = async () => {
    const def = client.map?.def;
    if (!def) return;
    setBusy(true);
    setErr('');
    try {
      const code = await startHosting({ map: def, name: room.name, group: groupState().code ?? undefined });
      /* the same setup, applied when you reach the new lobby (lib/setup.ts) */
      savePending(code, setupOf(room.settings));
      client.send({ t: 'chat', text: `Moved to my computer: ${location.origin}/h/${code}`, toTeam: false });
      navigate(`/h/${code}`);
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <div className="lobby-where">
      <WherePick value={here} busy={busy} disabled={here === 'computer'} onPick={(w) => w === 'computer' && void move()} />
      {server}
      {err && <p className="err small">{err}</p>}
    </div>
  );
}

/* "Server: Dedicated | Backup" (Cloud; the short words of a toggle, shared/roomRuns.ts RUNS_SHORT) for a custom game on our servers. It shows where this game runs (a Dedicated pick with no
   server free plays on Cloud, and says so in the corner); picking the other makes the game again there, with this setup,
   and keeps the pick for new games (lib/setup.ts runsPick) */
function ServerPick({ client, busy, setBusy, setErr }: { client: GameClient; busy: boolean; setBusy: (b: boolean) => void; setErr: (e: string) => void }) {
  const room = client.room;
  const [want, setWant] = useState(runsPick);
  if (!room) return null;
  const now = room.runsOn === 'dedicated' ? 'dedicated' : 'cloud';
  const inGroup = !!groupState().code;
  const pick = async (runs: 'dedicated' | 'cloud') => {
    setRunsPick(runs);
    setWant(runs);
    const def = client.map?.def;
    if (runs === now || !def || inGroup) return;
    setBusy(true);
    setErr('');
    try {
      const ref = isBuiltinId(def.id) || /^u-[a-z0-9]{1,16}$/.test(def.id) ? { mapId: def.id } : { map: def };
      const r = await api<{ code: string }>(`/rooms${room.region && room.region !== 'local' ? `?region=${room.region}` : ''}`, { method: 'POST', body: { ...ref, ...(runs === 'cloud' ? { runs } : {}) } });
      savePending(r.code, setupOf(room.settings));
      client.send({ t: 'chat', text: `Moved to ${runs === 'cloud' ? 'a Backup Server' : 'a Dedicated Server'}: ${location.origin}/g/${r.code}`, toTeam: false });
      navigate(`/g/${r.code}`);
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <div className="where-pick" data-testid="server-pick">
      <span className="where-label">Server</span>
      <div className="seg" role="radiogroup" aria-label="Server">
        {(['dedicated', 'cloud'] as const).map((r) => (
          <button key={r} role="radio" aria-checked={now === r} className={now === r ? 'on' : ''} disabled={busy || (inGroup && now !== r)} data-runs={r} title={r === 'cloud' ? BACKUP_NOTE : undefined} onClick={() => void pick(r)}>
            {RUNS_SHORT[r]}
          </button>
        ))}
      </div>
      {want === 'dedicated' && now === 'cloud' && <span className="where-note">No Dedicated Server free</span>}
    </div>
  );
}
