/* The community page's parts (pages/Community.tsx, the places page; ui/communityHome.tsx, the single page): how you
   stand (Door), the member list, asks, the invite link and friends, settings. Moved here unchanged so both pages share
   them; they load with the communities chunk. */
import { useEffect, useRef, useState } from 'react';
import { officerLogPage, reportCommunity, getMembers, type OfficerLogEntry } from '../lib/communities';
import { ago } from '../lib/chatTime';
import { useFriends } from '../lib/social';
import { Link } from './bits';
import { PlayerAvatar } from './avatar';
import { PresenceLine } from './socialBits';
import { IconCopy } from './icons';
import { modeLabel, langLabel, regionLabel, roleLabel } from './communityLabels';
import { Pager } from './pager';
import { pageOf } from '../../shared/paging';
import { COMMUNITY_MAX, MEMBERS_PER, mayDo, type CommunityMember, type CommunityView, type MemberPage } from '../../shared/communities';
import { t } from '../../i18n/t/social';

export type Run = (a: string, b?: Record<string, unknown>) => Promise<void>;
export const shown = (u: { name: string; displayName?: string | null }) => u.displayName || u.name;

/* how you stand: join, ask, waiting, invited, or why not; members: leave; everyone signed in: report */
export function Door({ c, signedIn, code, run }: { c: CommunityView; signedIn: boolean; code: string | null; run: (a: string, b?: Record<string, unknown>) => Promise<void> }) {
  const [leaving, setLeaving] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [reported, setReported] = useState(false);
  const [why, setWhy] = useState('name');
  const d = c.door;
  const inLink = !!code && (d === 'join' || d === 'ask' || d === 'closed' || d === 'invited');
  return (
    <div className="cm-door" data-testid="cm-door" data-door={d}>
      {!signedIn ? (
        <Link to="/account" className="btn primary">{t('social.community.signInJoin')}</Link>
      ) : inLink ? (
        <button type="button" className="btn primary" onClick={() => void run('join', { code })} data-testid="cm-join-link">{t('social.community.joinLink')}</button>
      ) : d === 'join' ? (
        <button type="button" className="btn primary" onClick={() => void run('join')} data-testid="cm-join">{t('social.community.join')}</button>
      ) : d === 'ask' ? (
        <button type="button" className="btn primary" onClick={() => void run('join')} data-testid="cm-ask">{t('social.community.ask')}</button>
      ) : d === 'asked' ? (
        <><span className="muted small">{t('social.community.asked')}</span><button type="button" className="btn sm ghost" onClick={() => void run('cancel')} data-testid="cm-cancel">{t('social.community.takeBack')}</button></>
      ) : d === 'invited' ? (
        <><button type="button" className="btn primary" onClick={() => void run('reply', { accept: true })} data-testid="cm-accept">{t('social.community.accept')}</button><button type="button" className="btn sm ghost" onClick={() => void run('reply', { accept: false })}>{t('social.community.decline')}</button></>
      ) : d === 'member' ? (
        leaving ? (
          <><span className="small">{c.you?.role === 'owner' && c.members > 1 ? t('social.community.handFirst') : t('social.community.leaveSure')}</span>{!(c.you?.role === 'owner' && c.members > 1) && <button type="button" className="btn sm danger" onClick={() => void run('leave')} data-testid="cm-leave-yes">{t('social.community.leave')}</button>}<button type="button" className="btn sm ghost" onClick={() => setLeaving(false)}>{t('social.community.cancel')}</button></>
        ) : (
          <button type="button" className="btn sm ghost" onClick={() => setLeaving(true)} data-testid="cm-leave">{t('social.community.leave')}</button>
        )
      ) : (
        <span className="muted small" data-testid="cm-why">
          {d === 'full' ? t('social.community.full', { max: COMMUNITY_MAX }) : d === 'closed' ? t('social.community.closed') : d === 'elsewhere' ? t('social.community.elsewhere') : d === 'cooldown' ? t('social.community.cooldown') : d === 'kid' ? t('social.community.kid') : ''}
        </span>
      )}
      {signedIn && c.you?.role !== 'owner' && (reported ? (
        <span className="muted small" data-testid="cm-reported">{t('social.community.reported')}</span>
      ) : reporting ? (
        <span className="cm-report">
          <select value={why} onChange={(e) => setWhy(e.target.value)} aria-label={t('social.community.reportWhy')} data-testid="cm-report-why">
            <option value="name">{t('social.community.reportName')}</option>
            <option value="about">{t('social.community.reportAbout')}</option>
            <option value="other">{t('social.community.reportOther')}</option>
          </select>
          <button type="button" className="btn sm" onClick={() => void reportCommunity(c.id, why).then(() => setReported(true), () => setReported(true))} data-testid="cm-report-send">{t('social.community.reportSend')}</button>
        </span>
      ) : (
        <button type="button" className="btn sm ghost cm-report-btn" onClick={() => setReporting(true)} data-testid="cm-report">{t('social.community.report')}</button>
      ))}
    </div>
  );
}

/* the member list: the page's first page as it came, later pages and the search from World a page at a time (the page
   after by the cursor the page before gave; a jump by number) */
/* noNow: the home draws who is on in its own Now section */
export function Members({ c, run, myName, noNow }: { c: CommunityView; run: Run; myName: string | null; noNow?: boolean }) {
  const [sure, setSure] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [list, setList] = useState<MemberPage | null>(null);
  const [busy, setBusy] = useState(false);
  const seq = useRef(0);
  const listRef = useRef<HTMLElement>(null);
  /* a page picked from the pager: the list's top comes into view when it arrives */
  const toTop = useRef(false);
  const role = c.you?.role ?? null;
  const playing = c.playing ?? 0;
  const on = c.online ?? 0;
  const now = c.now ?? [];
  /* the page's own answer is page 1 with no search; anything else is asked for */
  const first: MemberPage | null = c.roster ? { rows: c.roster, total: c.members, page: 1, ...(c.rosterNext ? { next: c.rosterNext } : {}) } : null;
  const shownPage = q.trim() || list ? list : first;
  /* (the page again after a change: the search asks again, else page 1 as it came) */
  useEffect(() => (q.trim() ? load(1) : setList(null)), [c]);
  const load = (page: number, after?: string, query = q.trim()) => {
    const n = ++seq.current;
    setBusy(true);
    getMembers(c.id, page, after, query || undefined).then(
      (r) => {
        if (n !== seq.current) return;
        setList(r);
        if (toTop.current && listRef.current && listRef.current.getBoundingClientRect().top < 64) listRef.current.scrollIntoView({ block: 'start' });
        toTop.current = false;
      },
      () => {},
    ).finally(() => n === seq.current && setBusy(false));
  };
  useEffect(() => {
    if (!c.roster) return;
    const v = q.trim();
    if (!v) return setList(null);
    const timer = setTimeout(() => ((toTop.current = true), load(1, undefined, v)), 250);
    return () => clearTimeout(timer);
  }, [q]);
  const info = shownPage ? pageOf(shownPage.total, shownPage.page, MEMBERS_PER) : null;
  const meta = [t('social.communities.membersShort', { n: c.members }), modeLabel(c.mode), langLabel(c.lang), regionLabel(c.region)].join(' · ');
  return (
    <>
      {!noNow && <section className={`cm-feat cm-feat-sm${now.length ? '' : ' one'}`} data-testid="cm-now">
        <div className="cm-hero cm-hero-static">
          <span className="cm-eyebrow">{playing ? t('social.community.playingNow', { n: playing }) : on ? t('social.community.onNow', { n: on }) : c.active ? t('social.community.activeWeek', { n: c.active }) : t('social.community.nobodyOn')}</span>
          {c.about && <span className="cm-hero-about">{c.about}</span>}
          <span className="cm-meta muted small" data-testid="cm-meta">{meta}</span>
        </div>
        {now.length > 0 && <div className="cm-side">
          {now.map((m) => (
            <div key={m.name} className="cm-side-row">
              <PlayerAvatar name={shown(m)} av={m.av} flair={m.flair} size={32} />
              <span className="cm-side-t"><Link to={`/u/${encodeURIComponent(m.name)}`}><b>{shown(m)}</b></Link>{m.presence && <PresenceLine p={m.presence} />}</span>
              {m.presence?.state === 'game' && m.presence.watch && <Link to={m.presence.watch} className="btn sm ghost">{t('social.community.spectate')}</Link>}
              {m.presence?.state === 'game' && m.presence.join && <Link to={m.presence.join} className="btn sm primary">{t('social.community.joinGame')}</Link>}
            </div>
          ))}
        </div>}
      </section>}
      {c.roster === null ? (
        <div className="panel cm-empty" data-testid="cm-private"><span>{t('social.community.private')}</span></div>
      ) : (
        <section ref={listRef} className="panel cm-list" data-testid="cm-members" aria-busy={busy || undefined}>
          {c.members > MEMBERS_PER && (
            <label className="cm-search cm-mem-search">
              <input type="search" value={q} onChange={(e) => setQ(e.target.value)} maxLength={24} placeholder={t('social.community.findMember')} aria-label={t('social.community.findMember')} data-testid="cm-mem-search" />
            </label>
          )}
          {!shownPage ? (
            <><div className="cm-row skel" aria-hidden /><div className="cm-row skel" aria-hidden /></>
          ) : !shownPage.rows.length ? (
            <div className="cm-empty"><span className="muted">{t('social.community.noMatch')}</span></div>
          ) : shownPage.rows.map((m: CommunityMember) => {
            const mine = m.name === myName;
            const canRemove = !mine && m.role !== 'owner' && mayDo(role, m.role === 'officer' ? 'removeOfficer' : 'remove');
            return (
              <div key={m.name} className="cm-row" data-testid="cm-member">
                <PlayerAvatar name={shown(m)} av={m.av} flair={m.flair} size={30} />
                <span className="cm-row-name">
                  <Link to={`/u/${encodeURIComponent(m.name)}`}><b>{shown(m)}</b></Link>
                  <span className={`cm-role cm-role-${m.role}`}>{roleLabel(m.role)}</span>
                  {m.presence && <PresenceLine p={m.presence} />}
                </span>
                {sure === m.name ? (
                  <span className="cm-row-acts">
                    <span className="small">{t('social.community.handSure', { name: shown(m) })}</span>
                    <button type="button" className="btn sm primary" onClick={() => (setSure(null), void run('owner', { name: m.name }))} data-testid="cm-hand-yes">{t('social.community.handOver')}</button>
                    <button type="button" className="btn sm ghost" onClick={() => setSure(null)}>{t('social.community.cancel')}</button>
                  </span>
                ) : (
                  <span className="cm-row-acts">
                    {role === 'owner' && !mine && m.role === 'member' && <button type="button" className="btn sm ghost" onClick={() => void run('role', { name: m.name, role: 'officer' })} data-testid="cm-make-officer">{t('social.community.makeOfficer')}</button>}
                    {role === 'owner' && !mine && m.role === 'officer' && <button type="button" className="btn sm ghost" onClick={() => void run('role', { name: m.name, role: 'member' })}>{t('social.community.makeMember')}</button>}
                    {role === 'owner' && !mine && <button type="button" className="btn sm ghost" onClick={() => setSure(m.name)} data-testid="cm-hand">{t('social.community.handOver')}</button>}
                    {canRemove && <button type="button" className="btn sm ghost" onClick={() => void run('remove', { name: m.name })} data-testid="cm-remove">{t('social.community.remove')}</button>}
                  </span>
                )}
              </div>
            );
          })}
          {info && <Pager info={info} onPage={(n) => ((toTop.current = true), load(n, n === info.page + 1 ? shownPage?.next : undefined))} label={t('social.community.members')} className="cm-pager" testId="cm-mem-pager" />}
        </section>
      )}
    </>
  );
}

export function Asks({ c, run }: { c: CommunityView; run: (a: string, b?: Record<string, unknown>) => Promise<void> }) {
  const rq = c.requests ?? [];
  if (!rq.length) return <div className="panel cm-empty" data-testid="cm-asks-none"><span>{t('social.community.noAsks')}</span></div>;
  return (
    <section className="panel cm-list" data-testid="cm-asks">
      {rq.map((r) => (
        <div key={r.name} className="cm-row">
          <PlayerAvatar name={shown(r)} av={r.av} flair={r.flair} size={30} />
          <span className="cm-row-name"><Link to={`/u/${encodeURIComponent(r.name)}`}><b>{shown(r)}</b></Link><span className="lvl-chip">{r.level}°</span></span>
          <span className="cm-row-acts">
            <button type="button" className="btn sm primary" onClick={() => void run('answer', { name: r.name, accept: true })} data-testid="cm-ask-yes">{t('social.community.accept')}</button>
            <button type="button" className="btn sm ghost" onClick={() => void run('answer', { name: r.name, accept: false })}>{t('social.community.decline')}</button>
          </span>
        </div>
      ))}
    </section>
  );
}

const LOG_LINE: Record<string, (who: string) => string> = {
  'post delete': (who) => t('social.community.logPostDelete', { who }), 'reply delete': (who) => t('social.community.logReplyDelete', { who }),
  'post pin': (who) => t('social.community.logPin', { who }), 'post unpin': (who) => t('social.community.logUnpin', { who }), 'post news': () => t('social.community.logNews'),
  'chat remove': (who) => t('social.community.logChatRemove', { who }), 'chat mute': (who) => t('social.community.logMute', { who }), 'chat unmute': (who) => t('social.community.logUnmute', { who }),
};
export function OfficerLog({ c }: { c: CommunityView }) {
  const [rows, setRows] = useState<OfficerLogEntry[] | null>(null);
  const [next, setNext] = useState<number | undefined>();
  const [err, setErr] = useState('');
  const load = (before?: number) =>
    void officerLogPage(c.id, before).then((r) => (setRows((x) => [...(before ? x ?? [] : []), ...r.entries]), setNext(r.next), setErr('')), (e: Error) => setErr(e.message));
  if (!rows) return <button type="button" className="btn sm ghost" onClick={() => load()} data-testid="cm-log-open">{t('social.community.logShow')}</button>;
  const gone = t('social.community.logGone');
  return (
    <section className="panel cm-list cm-log" data-testid="cm-log">
      {err && <p className="form-err" role="alert">{err}</p>}
      {!rows.length && <p className="muted small">{t('social.community.logNone')}</p>}
      {rows.map((r) => (
        <div key={r.id} className="cm-row cm-log-row" data-testid="cm-log-row">
          <span className="cm-row-name">
            <span><b>{r.by ?? gone.charAt(0).toUpperCase() + gone.slice(1)}</b> {LOG_LINE[r.action]?.(r.who ?? gone) ?? r.action} <time className="muted small" dateTime={new Date(r.at).toISOString()} title={new Date(r.at).toLocaleString()}>{ago(r.at)}</time></span>
            {r.text && <span className="muted small cm-log-t">{r.text}</span>}
          </span>
        </div>
      ))}
      {next && <button type="button" className="btn sm ghost" onClick={() => load(next)}>{t('social.community.logMore')}</button>}
    </section>
  );
}

export function Invite({ c, run }: { c: CommunityView; run: (a: string, b?: Record<string, unknown>) => Promise<void> }) {
  const friends = useFriends()?.friends ?? null;
  const [copied, setCopied] = useState(false);
  /* (friends already in: World names them, as the member list is paged) */
  const inside = new Set([...(c.friendsIn ?? []), ...(c.invites ?? []).map((m) => m.name)]);
  const free = (friends ?? []).filter((f) => !inside.has(f.name));
  const url = c.link ? `${location.origin}${c.link}` : '';
  return (
    <>
      <section className="panel cm-linkbox" data-testid="cm-linkbox">
        <span className="cm-link-t"><b>{t('social.community.linkTitle')}</b><span className="muted small">{t('social.community.linkNote')}</span></span>
        <input readOnly value={url} aria-label={t('social.community.linkTitle')} onFocus={(e) => e.target.select()} data-testid="cm-link" />
        <button type="button" className="btn sm" onClick={() => void navigator.clipboard?.writeText(url).then(() => setCopied(true), () => {})}><IconCopy size={14} />{copied ? t('social.community.copied') : t('social.community.copy')}</button>
        <button type="button" className="btn sm ghost" onClick={() => (setCopied(false), void run('link'))} data-testid="cm-new-link">{t('social.community.newLink')}</button>
      </section>
      {!!c.invites?.length && (
        <section className="panel cm-list" data-testid="cm-invited">
          {c.invites.map((u) => (
            <div key={u.name} className="cm-row">
              <PlayerAvatar name={shown(u)} av={u.av} flair={u.flair} size={30} />
              <span className="cm-row-name"><b>{shown(u)}</b><span className="muted small">{t('social.community.invitedNote')}</span></span>
              <span className="cm-row-acts"><button type="button" className="btn sm ghost" onClick={() => void run('uninvite', { name: u.name })}>{t('social.community.takeBack')}</button></span>
            </div>
          ))}
        </section>
      )}
      <section className="panel cm-list" data-testid="cm-friends">
        {friends === null ? (
          <div className="cm-row skel" aria-hidden />
        ) : !free.length ? (
          <div className="cm-empty"><span>{t('social.community.noFriends')}</span></div>
        ) : (
          free.map((f) => (
            <div key={f.name} className="cm-row">
              <PlayerAvatar name={shown(f)} av={f.av} flair={f.flair} size={30} />
              <span className="cm-row-name"><b>{shown(f)}</b><PresenceLine p={f.presence} /></span>
              <span className="cm-row-acts"><button type="button" className="btn sm" onClick={() => void run('invite', { name: f.name })} data-testid="cm-invite-friend">{t('social.community.inviteOne')}</button></span>
            </div>
          ))
        )}
      </section>
    </>
  );
}

export function Settings({ run, onEdit }: { c: CommunityView; run: (a: string, b?: Record<string, unknown>) => Promise<void>; onEdit: () => void }) {
  const [sure, setSure] = useState(false);
  return (
    <section className="panel cm-settings" data-testid="cm-settings">
      <div className="cm-row">
        <span className="cm-row-name"><b>{t('social.community.editTitle')}</b><span className="muted small">{t('social.community.editNote')}</span></span>
        <span className="cm-row-acts"><button type="button" className="btn sm" onClick={onEdit} data-testid="cm-edit">{t('social.community.edit')}</button></span>
      </div>
      <div className="cm-row">
        <span className="cm-row-name"><b>{t('social.community.disbandTitle')}</b><span className="muted small">{t('social.community.disbandNote')}</span></span>
        <span className="cm-row-acts">
          {sure ? (
            <><button type="button" className="btn sm danger" onClick={() => void run('disband')} data-testid="cm-disband-yes">{t('social.community.disband')}</button><button type="button" className="btn sm ghost" onClick={() => setSure(false)}>{t('social.community.cancel')}</button></>
          ) : (
            <button type="button" className="btn sm ghost" onClick={() => setSure(true)} data-testid="cm-disband">{t('social.community.disband')}</button>
          )}
        </span>
      </div>
    </section>
  );
}
