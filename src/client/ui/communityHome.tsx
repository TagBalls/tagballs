import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { CommunityChat } from './communityChat';
import { CommunityPosts } from './communityPosts';
import { Asks, Door, Invite, Members, OfficerLog, Settings, shown, type Run } from './communityParts';
import { Emblem } from './communityTag';
import { Link } from './bits';
import { plainClick } from '../lib/navClick';
import { onNavigate } from '../lib/router';
import { PlayerAvatar } from './avatar';
import { PresenceLine } from './socialBits';
import { RefreshButton } from './refresh';
import { langLabel, modeLabel, regionLabel, roleLabel } from './communityLabels';
import { mayDo, type CommunityView } from '../../shared/communities';
import { t } from '../../i18n/t/social';

type Sec = 'posts' | 'now' | 'chat' | 'members' | 'about' | 'manage';
const SECS: readonly Sec[] = ['posts', 'now', 'chat', 'members', 'about', 'manage'];
const secId = (s: Sec) => `cm-s-${s}`;

export function CommunityHome({ c, me, code, note, run, onOut, onSeen, onEdit }: {
  c: CommunityView;
  me: { name: string } | null;
  code: string | null;
  note: string;
  run: Run;
  onOut: () => void;
  onSeen: (last: number) => void;
  onEdit: () => void;
}) {
  const role = c.you?.role ?? null;
  const officer = mayDo(role, 'answer');
  const owner = role === 'owner';
  const label: Record<Sec, string> = {
    posts: t('social.community.posts'), now: t('social.community.now'), chat: t('social.community.chat'), members: t('social.community.members'),
    about: t('social.community.about'), manage: t('social.community.manage'),
  };
  const secs = SECS.filter((s) => (s === 'chat' ? !!c.you : s === 'members' ? c.roster !== null : s === 'manage' ? officer : true));
  const [active, setActive] = useState<Sec>('posts');
  const jumped = useRef(false);
  const go = (s: Sec, smooth = true) => {
    document.getElementById(secId(s))?.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'start' });
    history.replaceState(history.state, '', `${location.pathname}${location.search}${s === 'posts' ? '' : `#${s}`}`);
    setActive(s);
  };
  /* an address with a place (#chat, from a bell line or an old link): there once the page is drawn */
  useEffect(() => {
    if (jumped.current) return;
    jumped.current = true;
    const h = location.hash.slice(1) as Sec;
    if (secs.includes(h) && h !== 'posts') requestAnimationFrame(() => go(h, false));
  }, []);
  const secsNow = useRef(secs);
  secsNow.current = secs;
  useEffect(() => {
    const jump = () => {
      const h = location.hash.slice(1) as Sec;
      if (secsNow.current.includes(h)) requestAnimationFrame(() => go(h, false));
    };
    const off = onNavigate(jump);
    addEventListener('hashchange', jump);
    return () => {
      off();
      removeEventListener('hashchange', jump);
    };
  }, []);
  /* the jump link of the section at the top of the screen is lit */
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver((es) => {
      const top = es.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
      if (top) setActive(top.target.id.slice(5) as Sec);
    }, { rootMargin: '-110px 0px -55% 0px' });
    /* (beside the posts, Now and About stay in view: only the left column's sections light a link there) */
    const wide = matchMedia('(min-width: 900px)').matches;
    for (const s of secs) {
      if (wide && (s === 'now' || s === 'about')) continue;
      const el = document.getElementById(secId(s));
      if (el) io.observe(el);
    }
    return () => io.disconnect();
  }, [secs.join()]);
  const now = c.now ?? [];
  const on = c.online ?? 0;
  const playing = c.playing ?? 0;
  const unread = c.you?.unread ?? 0;
  const staffNames = Object.entries(c.staff ?? {});
  const meta = [t('social.communities.membersShort', { n: c.members }), modeLabel(c.mode), langLabel(c.lang), regionLabel(c.region)].join(' · ');
  return (
    <div className="page cm-page cm-home" data-testid="cm-page" data-home="1" style={{ '--cm-c': c.emblem.color } as CSSProperties}>
      <div className="cm-top cm-top-one page-head">
        <Emblem e={c.emblem} tag={c.tag} size={40} />
        <h1 data-testid="cm-title">{c.name} <span className="cm-h-tag" style={{ color: `color-mix(in srgb, ${c.emblem.color} 78%, var(--ink))` }}>[{c.tag}]</span><RefreshButton parts={['communities']} /></h1>
        <Door c={c} signedIn={!!me} code={code} run={run} />
      </div>
      <nav className="cm-jump" aria-label={c.name} data-testid="cm-jump">
        {secs.map((s) => (
          <a key={s} href={`#${s}`} className={active === s ? 'on' : undefined} aria-current={active === s ? 'true' : undefined} data-testid={`cm-jump-${s}`} onClick={(e) => { if (!plainClick(e)) return; e.preventDefault(); go(s); }}>
            {label[s]}{s === 'chat' && unread > 0 && <span className="cm-jump-n">{unread}</span>}{s === 'now' && on > 0 && <span className="cm-jump-n">{on}</span>}
          </a>
        ))}
      </nav>
      {note && <p className="form-err" role="alert" data-testid="cm-note">{note}</p>}
      {c.hidden && <p className="muted small">{t('social.community.hiddenNote')}</p>}
      <div className="cm-home-grid">
        <aside className="cm-home-side">
          <section id={secId('now')} className="panel cm-sec cm-now" data-testid="cm-now">
            <h2 className="cm-h2">{label.now}<span className="cm-h2-n muted">{playing ? t('social.community.playingNow', { n: playing }) : on ? t('social.community.onNow', { n: on }) : ''}</span></h2>
            {now.length ? (
              <div className="cm-now-list">
                {now.map((m) => (
                  <div key={m.name} className="cm-now-row" data-testid="cm-now-row">
                    <PlayerAvatar name={shown(m)} av={m.av} flair={m.flair} size={32} />
                    <span className="cm-side-t"><Link to={`/u/${encodeURIComponent(m.name)}`}><b>{shown(m)}</b></Link>{m.presence && <PresenceLine p={m.presence} />}</span>
                    {m.presence?.state === 'game' && m.presence.join && <Link to={m.presence.join} className="btn sm primary">{t('social.community.joinGame')}</Link>}
                    {m.presence?.state === 'game' && !m.presence.join && m.presence.watch && <Link to={m.presence.watch} className="btn sm ghost">{t('social.community.spectate')}</Link>}
                  </div>
                ))}
              </div>
            ) : (
              <p className="muted small cm-now-none">{c.active ? t('social.community.activeWeek', { n: c.active }) : t('social.community.nobodyOn')}</p>
            )}
          </section>
          <section id={secId('about')} className="panel cm-sec cm-about" data-testid="cm-about">
            <h2 className="cm-h2">{label.about}</h2>
            {c.about && <p className="cm-about-t">{c.about}</p>}
            <p className="muted small" data-testid="cm-meta">{meta}</p>
            {staffNames.length > 0 && (
              <p className="small cm-about-staff">
                {staffNames.map(([name, r], i) => <span key={name}>{i > 0 && ', '}<Link to={`/u/${encodeURIComponent(name)}`}>{name}</Link> <span className="muted">{roleLabel(r)}</span></span>)}
              </p>
            )}
            <p className="muted small">{t('social.community.teamsLine')}</p>
            <Link to="/learn" className="small" data-testid="cm-wiki">{t('social.community.howWorks')}</Link>
          </section>
        </aside>
        <div className="cm-home-main">
          <section id={secId('posts')} className="cm-sec" data-testid="cm-posts-sec">
            <CommunityPosts c={c} signedIn={!!me} />
          </section>
          {c.you && (
            <section id={secId('chat')} className="cm-sec" data-testid="cm-chat-sec">
              <h2 className="cm-h2">{label.chat}</h2>
              <CommunityChat c={c} onOut={onOut} onSeen={onSeen} />
            </section>
          )}
          <section id={secId('members')} className="cm-sec" data-testid="cm-members-sec">
            <h2 className="cm-h2">{label.members}<span className="cm-h2-n muted">{c.members.toLocaleString()}</span></h2>
            <Members c={c} run={run} myName={me?.name ?? null} noNow />
          </section>
          {officer && (
            <section id={secId('manage')} className="cm-sec cm-manage" data-testid="cm-manage">
              <h2 className="cm-h2">{label.manage}</h2>
              <h3 className="cm-h3">{t('social.community.asks')}{c.requests?.length ? <span className="cm-jump-n">{c.requests.length}</span> : null}</h3>
              <Asks c={c} run={run} />
              <h3 className="cm-h3">{t('social.community.invite')}</h3>
              <Invite c={c} run={run} />
              {owner && <><h3 className="cm-h3">{t('social.community.settings')}</h3><Settings c={c} run={run} onEdit={onEdit} /></>}
              {owner && <><h3 className="cm-h3">{t('social.community.log')}</h3><OfficerLog c={c} /></>}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
