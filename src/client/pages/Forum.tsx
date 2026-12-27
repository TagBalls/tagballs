import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  FORUM_POST_LINES, FORUM_POST_MAX, FORUM_POSTS_PER, FORUM_SORTS, FORUM_TITLE_MAX, FORUM_TITLE_MIN, type ForumSearchPage, type ForumSection, type ForumSort, type ForumAuthor, type ForumFeatured, type ForumPost, type ForumSectionPage, type ForumSectionRow, type ForumThreadPage,
  type ForumThreadRow,
} from '../../shared/forums';
import { api, DISCORD_URL } from '../lib/api';
import { useMe } from '../lib/me';
import { navigate, onNavigate } from '../lib/router';
import { plainClick } from '../lib/navClick';
import { Flair, Link } from '../ui/bits';
import { Pager, usePage } from '../ui/pager';
import { confirmUi, promptUi } from '../ui/confirmUi';
import { PostAs, STAFF_LABEL, fullTime, postAgo, sendKey, usePostAs } from '../ui/postText';
import { IconBot, IconChat, IconChevron, IconLock, IconMap, IconMessage, IconPlus, IconSearch, IconShield, IconSpark, IconSwap, IconThumbUp, IconTrophy } from '../ui/icons';
import { IconBell } from '../ui/Bell';
import { PlayerName } from '../ui/social';
import { PlayerAvatar } from '../ui/avatar';
import { lookOf } from '../ui/avatarLooks';
import { FindSlot, PageFind, SideBar, SideNav, type SideGroup, type SideLink } from '../ui/sideNav';
import { useInSocial, useSocialKids } from '../ui/socialFrame';
import { T } from '../ui/T';
import { PostBody } from '../ui/postBody';
import { Clean } from '../lib/cleanText';
import { MdEditor } from '../ui/mdEditor';
import { FORUM_IMAGES_LIVE } from '../../shared/forumImagesLive';
import { t as tt } from '../../i18n/t/social';
import './forum.css';

type Err = { status: number; message: string };
const errOf = (e: unknown): Err => ({ status: (e as { status?: number }).status ?? 0, message: (e as Error).message });
type Home = { sections: ForumSectionRow[]; staff?: boolean };

/* answers kept a minute in memory (the sections list, Featured's pages); a write here drops them */
const KEEP_MS = 60_000;
const kept = new Map<string, { at: number; data: unknown }>();
const dropKept = () => kept.clear();
function keptGet<T>(path: string): T | null {
  const k = kept.get(path);
  return k && Date.now() - k.at < KEEP_MS ? (k.data as T) : null;
}
async function keptApi<T>(path: string, fresh = false): Promise<T> {
  const got = fresh ? null : keptGet<T>(path);
  if (got) return got;
  const data = await api<T>(path, { fresh: true });
  kept.set(path, { at: Date.now(), data });
  return data;
}

/* the numbers in the panel and on the section cards only once the forums are big enough for them to say something */
const COUNTS_FROM = 100;
const DAY = 86_400_000;
/* a section's picture in the panel (a section staff add later: a speech bubble) */
const SECTION_ICON: Record<string, (p: { size?: number }) => ReactNode> = {
  announcements: IconBell, general: IconChat, feedback: IconThumbUp, maps: IconMap, competitive: IconTrophy, bots: IconBot, trading: IconSwap, help: IconMessage,
};
const iconOf = (id: string, size = 15) => {
  const I = SECTION_ICON[id] ?? IconChat;
  return <I size={size} />;
};

export default function Forum({ path }: { path: string }) {
  const me = useMe();
  const [again, setAgain] = useState(0);
  const [home, setHome] = useState<Home | null>(() => keptGet<Home>('/forum'));
  const [homeErr, setHomeErr] = useState<Err | null>(null);
  /* the thread page says which section it's in, for the panel */
  const [threadSec, setThreadSec] = useState<string | null>(null);
  const [navOpen, setNavOpen] = useState(false);
  const [folds, setFolds] = useState<Record<string, boolean>>({});
  useEffect(() => {
    if (!me) return;
    let live = true;
    setHomeErr(null);
    keptApi<Home>('/forum', again > 0).then((d) => live && setHome(d)).catch((e) => live && setHomeErr(errOf(e)));
    return () => void (live = false);
  }, [!!me, again]);
  if (me === undefined) return <Shell home={null} cur={null} ready={false} />;
  if (!me) return <SignIn />;
  const s = /^\/forum\/s\/([a-z0-9-]+)\/?$/.exec(path);
  const t = /^\/forum\/t\/(\d+)\/?$/.exec(path);
  const p = /^\/forum\/p\/(\d+)\/?$/.exec(path);
  const search = /^\/forum\/search\/?$/.test(path);
  if (homeErr && (homeErr.status === 401 || homeErr.status === 403)) return <div className="page narrow forum-page"><Refused err={homeErr} /></div>;
  const cur = s ? s[1] : t ? threadSec : search ? 'search' : p ? null : 'featured';
  const reload = () => { dropKept(); setAgain((n) => n + 1); };
  return (
    <Shell home={home} cur={cur} ready navOpen={navOpen} onNav={setNavOpen} folds={folds} onFolds={setFolds} staffBtn={!s && !t && !p && !search && !!home?.staff} onStaffChange={reload}>
      {s ? <SectionView key={s[1]} id={s[1]} home={home} /> : t ? <ThreadView key={t[1]} id={Number(t[1])} onSection={setThreadSec} /> : p ? <div className="store-main"><Lead /><FindPost id={Number(p[1])} /></div> : search ? <SearchView home={home} /> : <HomeView home={home} err={homeErr} onRetry={reload} />}
    </Shell>
  );
}

/* the page: the title row, then the panel beside the column (the column's own head row and content come as children) */
function Shell({ home, cur, ready, navOpen = false, onNav, folds = {}, onFolds, staffBtn, onStaffChange, children }: {
  home: Home | null; cur: string | null; ready: boolean; navOpen?: boolean; onNav?: (o: boolean) => void; folds?: Record<string, boolean>; onFolds?: (f: Record<string, boolean>) => void; staffBtn?: boolean; onStaffChange?: () => void; children?: ReactNode;
}) {
  const [panel, setPanel] = useState(false);
  const [findSlot, setFindSlot] = useState<HTMLDivElement | null>(null);
  const total = home?.sections.reduce((n, x) => n + x.threads, 0) ?? 0;
  const n = (x: ForumSectionRow) => (total >= COUNTS_FROM ? x.threads : undefined);
  const groups: SideGroup[] = [
    { id: 'featured', label: tt('social.forum.featured'), icon: <IconSpark size={15} />, links: [{ id: 'featured', label: tt('social.forum.featured'), href: '/forum', icon: <IconSpark size={15} />, testid: 'forum-nav-featured' }] },
    { id: 'search', label: tt('social.forum.search'), icon: <IconSearch size={15} />, sep: true, links: [{ id: 'search', label: tt('social.forum.search'), href: '/forum/search', icon: <IconSearch size={15} />, testid: 'forum-nav-search' }] },
    ...(home?.sections ?? []).map((x): SideGroup => ({
      id: x.id, label: x.name, icon: iconOf(x.id), fold: !!x.children?.length, cls: x.fresh ? 'fresh' : undefined,
      links: [
        { id: x.id, label: x.children?.length ? tt('social.forum.allIn', { name: x.name }) : x.name, href: `/forum/s/${x.id}`, icon: iconOf(x.id), n: n(x), cls: x.fresh && !x.children?.some((c) => c.fresh) ? 'fresh' : undefined, testid: `forum-nav-${x.id}` },
        ...(x.children ?? []).map((c) => ({ id: c.id, label: c.name, href: `/forum/s/${c.id}`, n: n(c), cls: c.fresh ? 'fresh' : undefined, testid: `forum-nav-${c.id}` })),
      ],
    })),
  ];
  const curGroup = groups.find((g) => g.links.some((l) => l.id === cur));
  const curLabel = curGroup?.fold && curGroup.links[0].id === cur ? curGroup.label : curGroup?.links.find((l) => l.id === cur)?.label;
  const isOpen = (g: SideGroup) => folds[g.id] ?? g.links.some((l) => l.id === cur);
  /* in Social: the same places as Social's list under Forums (a section's subforums only while it or one of them is
     open, a step further in), and no panel here */
  const social = useInSocial();
  const kids: SideLink[] = groups.flatMap((g) => (g.fold && g.links.some((l) => l.id === cur) ? [{ ...g.links[0], label: g.label }, ...g.links.slice(1).map((l) => ({ ...l, cls: l.cls ? `${l.cls} sub` : 'sub' }))] : [{ ...g.links[0], label: g.label, cls: g.cls ?? g.links[0].cls }]));
  useSocialKids(social ? { links: kids, cur } : null);
  const head = (
    <div className="forum-top page-head">
      <h1>{tt('social.forum.title')}</h1>
      <div className="page-find" ref={setFindSlot} />
      <span className="forum-top-gap" />
      <a className="forum-discord" href={DISCORD_URL} target="_blank" rel="noreferrer">{tt('social.forum.discord')}</a>
      {staffBtn && !panel && <button className="btn sm ghost forum-staff-btn" onClick={() => setPanel(true)} data-testid="forum-sections-btn"><IconShield size={14} />Sections</button>}
    </div>
  );
  if (social) return (
    <FindSlot.Provider value={findSlot}>
    <div className="page forum-page forum-wide forum-in-social">
      {head}
      {panel && <SectionsPanel onClose={() => setPanel(false)} onChange={() => onStaffChange?.()} />}
      {ready ? children : <div className="store-main"><Lead /><FeaturedSkel /></div>}
    </div>
    </FindSlot.Provider>
  );
  return (
    <FindSlot.Provider value={findSlot}>
    <div className="page forum-page forum-wide">
      {head}
      {panel && <SectionsPanel onClose={() => setPanel(false)} onChange={() => onStaffChange?.()} />}
      <div className={`store-layout${navOpen ? ' nav-open' : ''}`}>
        <SideBar name="forum" label={tt('social.forum.title')} open={navOpen} onToggle={() => onNav?.(!navOpen)} current={<>{curGroup?.icon ?? <IconSpark size={15} />}<span>{curLabel ?? tt('social.forum.featured')}</span></>}>
          {home ? (
            <SideNav name="forum" groups={groups} cur={cur} onPick={(id) => { onNav?.(false); const l = groups.flatMap((g) => g.links).find((x) => x.id === id); if (l) navigate(l.href); }} isOpen={isOpen} onFold={(g) => onFolds?.({ ...folds, [g.id]: !isOpen(g) })} />
          ) : (
            <>{Array.from({ length: 11 }, (_, i) => <span key={i} className="skel forum-nav-skel" />)}</>
          )}
        </SideBar>
        {ready ? children : <div className="store-main"><Lead /><FeaturedSkel /></div>}
      </div>
    </div>
    </FindSlot.Provider>
  );
}

function Lead({ back, children, q, section }: { back?: { to: string; label: string }; children?: ReactNode; q?: string; section?: { id: string; name: string } }) {
  return (
    <>
      <PageFind><SearchBox key={`${section?.id ?? ''}|${q ?? ''}`} q={q} section={section} /></PageFind>
      {(back || children) && (
        <div className="forum-lead" data-testid="forum-lead">
          {back && <Link to={back.to} className="forum-back" data-testid="forum-back"><IconChevron size={14} />{back.label}</Link>}
          {children}
        </div>
      )}
    </>
  );
}

function SignIn() {
  return (
    <div className="page narrow center-page forum-page">
      <div className="panel forum-gate" data-testid="forum-signin">
        <h1>{tt('social.forum.title')}</h1>
        <p className="muted">{tt('social.forum.signIn')}</p>
        <Link to="/account" className="btn primary">{tt('social.forum.signInBtn')}</Link>
      </div>
    </div>
  );
}

/* what the server said instead of content: signed out, off on this account (403), gone (404), or down (Try again) */
function Refused({ err, onRetry }: { err: Err; onRetry?: () => void }) {
  if (err.status === 401) return <SignIn />;
  return (
    <div className="panel forum-gate" data-testid="forum-refused">
      <h2>{tt('social.forum.title')}</h2>
      <p className="muted">{err.message}</p>
      {onRetry && err.status !== 403 && err.status !== 404 ? (
        <button type="button" className="btn" onClick={onRetry} data-testid="forum-retry">{tt('social.forum.retry')}</button>
      ) : err.status !== 403 && <Link to="/forum" className="btn">{tt('social.forum.title')}</Link>}
    </div>
  );
}

/* the data for a path, refetched when `again` changes */
function useForum<T>(path: string, again: number): [T | null, Err | null] {
  const [data, setData] = useState<T | null>(null);
  const [err, setErr] = useState<Err | null>(null);
  useEffect(() => {
    let live = true;
    setErr(null);
    api<T>(path, { fresh: true }).then((d) => live && (setData(d), setErr(null))).catch((e) => live && setErr(errOf(e)));
    return () => void (live = false);
  }, [path, again]);
  return [data, err];
}

function ForumBy({ author, hidden, postedBy }: { author: ForumAuthor | null; hidden?: boolean; postedBy?: string }) {
  if (hidden) return <span className="forum-by gone">Hidden</span>;
  if (!author) return <span className="forum-by gone">Deleted account</span>;
  return (
    <span className="forum-by" title={postedBy ? `Posted by ${postedBy} as TagBalls` : undefined} data-testid={postedBy ? 'forum-posted-by' : undefined}>
      {author.flair && <Flair id={author.flair} size={14} />}
      {author.system ? <b>{author.displayName}</b> : author.posts !== undefined ? (
        /* in a thread: the site's player card (ui/social.tsx), with their forum numbers */
        <PlayerName className="forum-name" player={{ user: author.name, name: author.displayName || author.name, flair: author.flair, forum: { posts: author.posts, thanks: author.thanks ?? 0 } }}>{author.displayName || author.name}</PlayerName>
      ) : <Link to={`/u/${encodeURIComponent(author.name)}`} className="forum-name">{author.displayName || author.name}</Link>}
      {author.staff && <span className="forum-shield" title={STAFF_LABEL[author.staff]} aria-label={STAFF_LABEL[author.staff]} data-testid="forum-shield"><IconShield size={13} /></span>}
    </span>
  );
}

/* a poster's picture: the site's one renderer (ui/avatar.tsx: their ball when the site has seen their look, else their
   letter, with their flair), drawn once per look and size and kept; TagBalls itself is the site's mark */
function Face({ a, size = 32, badge }: { a: ForumAuthor | null; size?: number; badge?: boolean }) {
  if (!a) return <span className="pav letter forum-face-none" style={{ width: size, height: size }} aria-hidden />;
  if (a.system) return <span className="forum-face-site" style={{ width: size, height: size }} aria-hidden><IconSpark size={Math.round(size * 0.55)} /></span>;
  return <PlayerAvatar name={a.displayName || a.name} av={a.av ?? lookOf(a.name).av} flair={badge ? a.flair : null} size={size} />;
}

/* under a post's author: their shown posts, and the Thanks those got when there are any (server/forum.ts counters) */
function AuthorNums({ author }: { author: ForumAuthor | null }) {
  if (!author || author.system || author.posts === undefined) return null;
  return (
    <span className="forum-nums" data-testid="forum-nums">
      {author.posts.toLocaleString()} {author.posts === 1 ? 'post' : 'posts'}{author.thanks ? ` · ${author.thanks.toLocaleString()} thanks` : ''}
    </span>
  );
}

const reduced = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const when = (at: number) => <time dateTime={new Date(at).toISOString()} title={fullTime(at)}>{agoWords(at)}</time>;

/* ---------- Featured ---------- */

type Picked = ForumFeatured['threads'][number];
/* Featured's threads in one read beside the sections list (server/forum.ts featured): each section's pinned and latest
   threads, the latest list exact (no thread left out is newer); never a visit, so the sections' New here stays */
function useFeatured(again: number) {
  const [got, setGot] = useState<{ threads: Picked[] } | null>(null);
  const [err, setErr] = useState<Err | null>(null);
  useEffect(() => {
    let live = true;
    setErr(null);
    keptApi<ForumFeatured>('/forum/featured', again > 0)
      .then((r) => live && setGot({ threads: r.threads }))
      .catch((e) => live && setErr(errOf(e)));
    return () => void (live = false);
  }, [again]);
  return { got, err };
}

function HomeView({ home, err, onRetry }: { home: Home | null; err: Err | null; onRetry: () => void }) {
  const [again, setAgain] = useState(0);
  const { got, err: fErr } = useFeatured(again);
  const e = err ?? fErr;
  return (
    <>
      <div className="store-main">
      <Lead />
        {e ? <Refused err={e} onRetry={() => { dropKept(); setAgain((n) => n + 1); onRetry(); }} />
          : !home || (!got && home.sections.some((x) => x.lastAt > 0 || x.children?.some((c) => c.lastAt > 0))) ? <FeaturedSkel />
          : <Featured threads={got?.threads ?? []} home={home} />}
        {home && !e && <SectionCards home={home} />}
      </div>
    </>
  );
}

function FeaturedSkel() {
  return (
    <>
      <div className="ff" aria-busy="true" data-testid="forum-featured-wait"><div className="skel ff-hero" /><div className="skel ff-side" /></div>
      <ul className="ff-secs" aria-busy="true">{Array.from({ length: 6 }, (_, i) => <li key={i} className="skel ff-sec-skel" />)}</ul>
    </>
  );
}

/* the hero (pinned announcements, then threads active today, else the newest) and the latest threads beside it */
function Featured({ threads, home }: { threads: Picked[]; home: Home }) {
  const now = Date.now();
  const byLast = [...threads].sort((a, b) => b.lastAt - a.lastAt);
  const ann = threads.filter((x) => x.staffOnly && x.pinned).sort((a, b) => b.at - a.at).slice(0, 1);
  const today = byLast.filter((x) => now - x.lastAt < DAY && !ann.includes(x)).slice(0, 3);
  const newest = today.length ? [] : [...threads].sort((a, b) => b.at - a.at).filter((x) => !ann.includes(x)).slice(0, 2);
  const slides: { th: Picked; eye: string }[] = [
    ...ann.map((th) => ({ th, eye: tt('social.forum.eyeAnnounce') })),
    ...today.map((th) => ({ th, eye: tt('social.forum.eyeToday') })),
    ...newest.map((th) => ({ th, eye: tt('social.forum.eyeNew') })),
  ];
  const side = byLast.slice(0, 4);
  const general = home.sections.find((x) => !x.staffOnly);
  const [on, setOn] = useState(0);
  const [hold, setHold] = useState(false);
  useEffect(() => {
    if (slides.length < 2 || hold || reduced()) return;
    const id = setInterval(() => setOn((n) => (n + 1) % slides.length), 9000);
    return () => clearInterval(id);
  }, [slides.length, hold]);
  const cur = Math.min(on, Math.max(0, slides.length - 1));
  return (
    <section className="ff" data-testid="forum-featured">
      <div className="ff-hero" data-testid="forum-hero" onPointerEnter={() => setHold(true)} onPointerLeave={() => setHold(false)} onFocus={() => setHold(true)} onBlur={() => setHold(false)}>
        {slides.length === 0 ? (
          <div className="ff-slide on ff-empty" data-testid="forum-hero-empty">
            <span className="ff-eye">{tt('social.forum.title')}</span>
            <span className="ff-title">{tt('social.forum.noThreads')}</span>
            {general && <Link to={`/forum/s/${general.id}`} className="btn primary">{general.name}</Link>}
          </div>
        ) : slides.map(({ th, eye }, i) => (
          <div key={th.id} className={`ff-slide${i === cur ? ' on' : ''}`} aria-hidden={i !== cur} data-testid={`forum-slide-${th.id}`}>
            <div className="ff-text">
              <span className="ff-eye">{eye}</span>
              <Link to={`/forum/t/${th.id}`} className="ff-title" tabIndex={i === cur ? 0 : -1}>{th.title}</Link>
              <span className="ff-line">
                <Link to={`/forum/s/${th.section}`} tabIndex={i === cur ? 0 : -1}>{th.sectionName}</Link>
                <span aria-hidden>·</span>
                <span>{tt('social.forum.replies', { n: th.replies })}</span>
              </span>
              <span className="ff-who">
                <Face a={th.replies > 0 ? th.lastBy : th.author} size={22} />
                {th.replies > 0
                  ? <T m={tt.rich('social.forum.lastReplyBy', { ago: when(th.lastAt), who: <ForumBy author={th.lastBy} hidden={!th.lastBy} /> }, {})} />
                  : <T m={tt.rich('social.forum.startedBy', { ago: when(th.at), who: <ForumBy author={th.author} hidden={th.authorHidden} /> }, {})} />}
              </span>
              <span className="ff-btns">
                <Link to={`/forum/t/${th.id}${th.replies >= FORUM_POSTS_PER ? `?page=${Math.ceil((th.replies + 1) / FORUM_POSTS_PER)}` : ''}`} className="btn primary" tabIndex={i === cur ? 0 : -1} data-testid="forum-hero-read">{tt('social.forum.read')}</Link>
              </span>
            </div>
            <div className="ff-stage" aria-hidden>
              <span className="ff-face big"><Face a={th.author} size={96} badge /></span>
              {th.replies > 0 && th.lastBy && th.lastBy.name !== th.author?.name && <span className="ff-face small"><Face a={th.lastBy} size={56} badge /></span>}
            </div>
          </div>
        ))}
        {slides.length > 1 && (
          <div className="ff-dots">
            <button type="button" className="ff-arrow" aria-label={tt('social.forum.prev')} onClick={() => setOn((cur + slides.length - 1) % slides.length)}><IconChevron size={14} /></button>
            {slides.map((x, i) => <span key={x.th.id} className={`ff-dot${i === cur ? ' on' : ''}`} />)}
            <button type="button" className="ff-arrow next" aria-label={tt('social.forum.next')} onClick={() => setOn((cur + 1) % slides.length)} data-testid="forum-hero-next"><IconChevron size={14} /></button>
          </div>
        )}
      </div>
      <div className="ff-side" data-testid="forum-latest">
        <span className="ff-side-head">{tt('social.forum.latest')}</span>
        {side.length ? side.map((th) => (
          <Link key={th.id} to={`/forum/t/${th.id}`} className={`ff-row${th.fresh ? ' fresh' : ''}`} data-testid="forum-latest-row">
            <Face a={th.replies > 0 ? th.lastBy : th.author} size={32} badge />
            <span className="ff-row-t">
              <b>{th.title}</b>
              <span>{th.sectionName} · {agoWords(th.lastAt)}</span>
            </span>
            {th.replies > 0 && <span className="ff-row-n" title={tt('social.forum.replies', { n: th.replies })}>{th.replies}</span>}
          </Link>
        )) : <span className="ff-side-none">{tt('social.forum.noThreads')}</span>}
      </div>
    </section>
  );
}

/* every section as a card: its name, line, subforums, when it last had a post; a dot where there's something new */
function SectionCards({ home }: { home: Home }) {
  const total = home.sections.reduce((n, x) => n + x.threads, 0);
  return (
    <>
      <h2 className="ff-h">{tt('social.forum.sections')}</h2>
      <ul className="ff-secs">
        {home.sections.map((x) => (
          <li key={x.id} className={`ff-sec${x.fresh ? ' fresh' : ''}`}>
            <Link to={`/forum/s/${x.id}`} className="ff-sec-link" data-testid="forum-section">
              <span className="ff-sec-ico">{iconOf(x.id, 18)}</span>
              <span className="ff-sec-t">
                <b>{x.name}{x.fresh && <span className="forum-tag new">{tt('social.forum.new')}</span>}</b>
                <span className="ff-sec-blurb">{x.blurb}</span>
                <span className="ff-sec-last">{x.lastAt > 0 ? <T m={tt.rich('social.forum.lastPost', { ago: when(x.lastAt) }, {})} /> : tt('social.forum.noThreads')}{total >= COUNTS_FROM && x.threads > 0 && <> · {tt('social.forum.threads', { n: x.threads })}</>}</span>
              </span>
            </Link>
            {!!x.children?.length && (
              <nav className="forum-subs" aria-label={x.name}>
                {x.children.map((c) => <Link key={c.id} to={`/forum/s/${c.id}`} className={c.fresh ? 'fresh' : undefined} title={c.blurb} data-testid="forum-sub">{c.name}</Link>)}
              </nav>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}

/* ---------- search (server/forumSearch.ts) ---------- */

function SearchBox({ q: q0 = '', section }: { q?: string; section?: { id: string; name: string } }) {
  const [q, setQ] = useState(q0);
  const label = section ? tt('social.forum.searchIn', { name: section.name }) : tt('social.forum.searchPh');
  return (
    <form className="forum-find" role="search" onSubmit={(e) => { e.preventDefault(); if (q.trim()) navigate(`/forum/search?q=${encodeURIComponent(q.trim())}${section ? `&section=${section.id}` : ''}`); }} data-testid="forum-search">
      <IconSearch size={16} />
      <input type="search" value={q} maxLength={100} placeholder={label} aria-label={label} onChange={(e) => setQ(e.target.value)} />
    </form>
  );
}

/* a found post's few words, its matches marked (\u0001 to \u0002 from the server; the text itself is masked as any post) */
function Snippet({ text }: { text: string }) {
  const parts = text.split(/[\u0001\u0002]/);
  return <span className="forum-snippet">{parts.map((t, i) => (i % 2 ? <mark key={i}><Clean text={t} /></mark> : <Clean key={i} text={t} />))}</span>;
}

function SearchView({ home }: { home: Home | null }) {
  /* (the router's location is the path alone: a new query on this page draws it again here) */
  const [, redraw] = useState(0);
  useEffect(() => onNavigate(() => redraw((n) => n + 1)), []);
  const params = new URLSearchParams(location.search);
  const q = params.get('q') ?? '', section = params.get('section') ?? '', author = params.get('author') ?? '';
  const [page, setPage] = usePage({ reset: `${q}|${section}|${author}` });
  const [again, setAgain] = useState(0);
  const [data, err] = useForum<ForumSearchPage>(`/forum/search?q=${encodeURIComponent(q)}${section ? `&section=${section}` : ''}${author ? `&author=${encodeURIComponent(author)}` : ''}&page=${page}`, again);
  const [who, setWho] = useState(author);
  const go = (patch: Record<string, string>) => {
    const p = new URLSearchParams(location.search);
    for (const [k, v] of Object.entries(patch)) (v ? p.set(k, v) : p.delete(k));
    p.delete('page');
    navigate(`/forum/search?${p.toString()}`);
  };
  return (
    <>
      <div className="store-main">
      <Lead q={q} back={{ to: '/forum', label: tt('social.forum.featured') }} />
        <div className="forum-filters">
          <select value={section} onChange={(e) => go({ section: e.target.value })} aria-label="Section" data-testid="forum-search-section">
            <option value="">{tt('social.forum.allSections')}</option>
            {(home?.sections ?? []).map((s) => (
              <Fragment key={s.id}>
                <option value={s.id}>{s.name}</option>
                {(s.children ?? []).map((c) => <option key={c.id} value={c.id}>{`${s.name} > ${c.name}`}</option>)}
              </Fragment>
            ))}
          </select>
          <form onSubmit={(e) => { e.preventDefault(); go({ author: who.trim() }); }}>
            <input value={who} maxLength={20} placeholder={tt('social.forum.byName')} aria-label={tt('social.forum.byName')} onChange={(e) => setWho(e.target.value)} data-testid="forum-search-author" />
          </form>
        </div>
        {err ? <Refused err={err} onRetry={() => setAgain((n) => n + 1)} /> : !data ? <RowsSkel /> : data.results.length === 0 ? (
          <p className="panel forum-empty" data-testid="forum-empty">{q ? tt('social.forum.nothingFound') : tt('social.forum.typeToFind')}</p>
        ) : (
          <>
            <ol className="panel forum-threads forum-results">
              {data.results.map((r) => (
                <li key={r.post} className="forum-thread" data-testid="forum-result">
                  <Face a={r.author} size={32} />
                  <span className="forum-thread-main">
                    <Link to={`/forum/p/${r.post}`} className="forum-thread-title">{r.title}</Link>
                    <span className="forum-thread-by">{r.first ? 'Started' : 'Posted'} <time title={fullTime(r.at)}>{agoWords(r.at)}</time> by <ForumBy author={r.author} /> in {r.sectionName}</span>
                    <Snippet text={r.snippet} />
                  </span>
                </li>
              ))}
            </ol>
            <Pager info={data} onPage={(n) => { setPage(n); scrollTo({ top: 0 }); }} label="Result pages" />
          </>
        )}
      </div>
    </>
  );
}

/* placeholders the size of thread rows */
function RowsSkel({ n = 6 }: { n?: number }) {
  return <ol className="panel forum-threads" aria-busy="true" data-testid="forum-rows-wait">{Array.from({ length: n }, (_, i) => <li key={i} className="forum-thread forum-thread-skel"><span className="skel" /></li>)}</ol>;
}

/* ---------- a section ---------- */

function SectionView({ id, home }: { id: string; home: Home | null }) {
  const params = new URLSearchParams(location.search);
  const q = params.get('q') ?? '';
  const sort = (FORUM_SORTS.find(([k]) => k === params.get('sort'))?.[0] ?? 'latest') as ForumSort;
  const [page, setPage] = usePage({ reset: `${id}|${q}|${sort}` });
  const [again, setAgain] = useState(0);
  const [data, err] = useForum<ForumSectionPage>(`/forum/s/${id}?page=${page}${q ? `&q=${encodeURIComponent(q)}` : ''}${sort !== 'latest' ? `&sort=${sort}` : ''}`, again);
  /* the list's order, kept in the address (Latest is the default) */
  const sortBy = (k: ForumSort) => {
    const p = new URLSearchParams(location.search);
    if (k === 'latest') p.delete('sort');
    else p.set('sort', k);
    p.delete('page');
    const s = p.toString();
    navigate(`/forum/s/${id}${s ? `?${s}` : ''}`);
    setAgain((n) => n + 1);
  };
  const [writing, setWriting] = useState(false);
  /* the section's name and parent from the sections list until its page comes */
  const fromHome = home?.sections.flatMap((x) => [x, ...(x.children ?? []).map((c) => ({ ...c, parent: x.id }))]).find((x) => x.id === id);
  const name = data?.section.name ?? fromHome?.name ?? '';
  const parent = data?.parentSection ?? (fromHome?.parent ? home?.sections.find((x) => x.id === fromHome.parent) : null);
  if (err && (err.status === 401 || err.status === 403 || err.status === 404)) return <div className="store-main"><Lead /><Refused err={err} /></div>;
  return (
    <>
      <div className="store-main">
      <Lead back={parent ? { to: `/forum/s/${parent.id}`, label: parent.name } : { to: '/forum', label: tt('social.forum.featured') }} section={name ? { id, name } : undefined}>
        <select className="forum-sort" value={sort} onChange={(e) => sortBy(e.target.value as ForumSort)} aria-label={tt('social.forum.order')} data-testid="forum-sort">
          {FORUM_SORTS.map(([k]) => <option key={k} value={k}>{sortLabel(k)}</option>)}
        </select>
        {data?.canStart && <button className="btn primary forum-new" onClick={() => setWriting(true)} disabled={writing} data-testid="forum-new"><IconPlus size={15} />{tt('social.forum.newThread')}</button>}
      </Lead>
        <header className="forum-sec-head">
          <h2>{name || <span className="skel forum-h-skel" />}</h2>
          <p className="muted">{data?.section.blurb ?? fromHome?.blurb ?? ''}</p>
          {!!data?.children?.length && (
            <nav className="forum-subs top" aria-label={name}>
              {data.children.map((c) => <Link key={c.id} to={`/forum/s/${c.id}`} data-testid="forum-sub">{c.name}</Link>)}
            </nav>
          )}
        </header>
        {writing && data && <NewThread section={data.section} staff={!!data.staff} onCancel={() => setWriting(false)} />}
        {data && !data.canStart && data.why && <p className="muted small forum-why">{data.why}</p>}
        {err ? <Refused err={err} onRetry={() => setAgain((n) => n + 1)} /> : !data ? <RowsSkel /> : data.threads.length === 0 ? (
          <div className="panel forum-empty" data-testid="forum-empty">
            <span>{data.q ? tt('social.forum.noMatch') : tt('social.forum.noThreads')}</span>
            {!data.q && data.canStart && !writing && <button className="btn sm primary" onClick={() => setWriting(true)}>{tt('social.forum.newThread')}</button>}
            {!data.q && <Link to="/forum" className="btn sm">{tt('social.forum.featured')}</Link>}
          </div>
        ) : (
          <>
            <ol className="panel forum-threads" data-testid="forum-threads">
              {data.threads.map((t) => <ThreadItem key={t.id} t={t} />)}
            </ol>
            <Pager info={data} onPage={(n) => { setPage(n); scrollTo({ top: 0 }); }} label="Thread pages" testId="forum-pager" />
          </>
        )}
      </div>
    </>
  );
}

const sortLabel = (k: ForumSort) => (k === 'newest' ? tt('social.forum.sort.newest') : k === 'thanked' ? tt('social.forum.sort.thanked') : tt('social.forum.sort.latest'));

function Tags({ t }: { t: Pick<ForumThreadRow, 'pinned' | 'locked' | 'hidden' | 'fresh'> }) {
  return (
    <>
      {t.pinned && <span className="forum-tag">{tt('social.forum.pinned')}</span>}
      {t.locked && <span className="forum-tag" title={tt('social.forum.repliesOff')}><IconLock size={12} />{tt('social.forum.repliesOff')}</span>}
      {t.hidden && <span className="forum-tag staff">Hidden</span>}
      {t.fresh && <span className="forum-tag new">{tt('social.forum.new')}</span>}
    </>
  );
}

/* "5 min ago", "2 h ago", "3 d ago", then the date (your own time zone; the exact time on hover) */
function agoWords(t: number, now = Date.now()) {
  const s = Math.max(0, (now - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 30 * 86400) return `${Math.floor(s / 86400)} d ago`;
  return `on ${new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })}`;
}

/* a thread in a list: who started it (their picture), the title with its marks, the replies, and the last post */
function ThreadItem({ t }: { t: ForumThreadRow }) {
  return (
    <li className={`forum-thread${t.fresh ? ' fresh' : ''}`} data-testid="forum-thread">
      <Face a={t.authorHidden ? null : t.author} size={36} />
      <span className="forum-thread-main">
        <span className="forum-thread-top">
          {t.fresh && <span className="forum-dot" aria-label={tt('social.forum.new')} />}
          <Link to={`/forum/t/${t.id}`} className="forum-thread-title">{t.title}</Link>
          <Tags t={{ ...t, fresh: false }} />
        </span>
        <span className="forum-thread-by"><T m={tt.rich('social.forum.startedBy', { ago: when(t.at), who: <ForumBy author={t.author} hidden={t.authorHidden} /> }, {})} /></span>
      </span>
      <span className="forum-thread-n" data-testid="forum-replies"><b>{t.replies.toLocaleString()}</b><span>{t.replies === 1 ? tt('social.forum.reply1') : tt('social.forum.replyN')}</span></span>
      <span className="forum-thread-last">
        {t.replies > 0 ? (
          <span className="forum-thread-by" data-testid="forum-last-reply">
            <Face a={t.lastBy} size={22} />
            <span><T m={tt.rich('social.forum.lastReplyBy', { ago: when(t.lastAt), who: <ForumBy author={t.lastBy} hidden={!t.lastBy} /> }, {})} /></span>
          </span>
        ) : <span className="muted">{tt('social.forum.noReplies')}</span>}
      </span>
    </li>
  );
}

/* the writing box's quiet count: how much is left near the end, and the line limit the server keeps */
function Room({ text }: { text: string }) {
  const left = FORUM_POST_MAX - text.length;
  const lines = text.split('\n').length;
  if (lines > FORUM_POST_LINES) return <span className="err small" data-testid="forum-too-long">{tt('social.forum.tooManyLines', { n: FORUM_POST_LINES })}</span>;
  if (left > 500) return null;
  return <span className={`forum-room${left < 100 ? ' low' : ''}`} data-testid="forum-room">{tt('social.forum.left', { n: left })}</span>;
}
const fits = (text: string) => text.split('\n').length <= FORUM_POST_LINES;

function NewThread({ section: sec, staff, onCancel }: { section: ForumSection; staff: boolean; onCancel: () => void }) {
  const section = sec.id;
  const [as, setAs] = usePostAs(`forum:${section}`, sec.staffOnly ? 'tagballs' : 'me');
  /* staff: replies off or on, from the section's default (Announcements: off) */
  const [off, setOff] = useState(!!sec.repliesOff);
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const key = useRef(sendKey());
  const send = async () => {
    setBusy(true);
    setErr('');
    try {
      const r = await api<{ id: number }>(`/forum/s/${section}`, { method: 'POST', body: { title, text, key: key.current, ...(as === 'tagballs' ? { as } : {}), ...(staff ? { repliesOff: off } : {}) } });
      dropKept();
      navigate(`/forum/t/${r.id}`);
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <form className="panel forum-compose" onSubmit={(e) => { e.preventDefault(); void send(); }} data-testid="forum-compose">
      <input value={title} maxLength={FORUM_TITLE_MAX} placeholder={tt('social.forum.titlePh')} aria-label={tt('social.forum.titlePh')} autoFocus onChange={(e) => setTitle(e.target.value)} data-testid="forum-compose-title" />
      <MdEditor value={text} onChange={setText} maxLength={FORUM_POST_MAX} rows={6} placeholder={tt('social.forum.bodyPh')} label={tt('social.forum.bodyPh')} images={FORUM_IMAGES_LIVE} />
      <div className="forum-compose-bar">
        <PostAs value={as} onChange={setAs} />
        {staff && <label className="forum-check" data-testid="forum-replies-off"><input type="checkbox" checked={off} onChange={(e) => setOff(e.target.checked)} /> Replies off</label>}
        {err && <span className="err small" data-testid="forum-compose-err">{err}</span>}
        <Room text={text} />
        <button type="button" className="btn ghost" onClick={onCancel}>{tt('social.forum.cancel')}</button>
        <button className="btn primary" disabled={busy || title.trim().length < FORUM_TITLE_MIN || !text.trim() || !fits(text)} data-testid="forum-compose-post">{tt('social.forum.post')}</button>
      </div>
    </form>
  );
}

/* ---------- a thread ---------- */

function ThreadView({ id, onSection }: { id: number; onSection: (s: string | null) => void }) {
  const [page, setPage] = usePage({ reset: String(id) });
  const [again, setAgain] = useState(0);
  const [data, err] = useForum<ForumThreadPage>(`/forum/t/${id}?page=${page}`, again);
  /* a staff change's own answer, shown at once; the refetch that follows replaces it */
  const [now, setNow] = useState<ForumThreadRow | null>(null);
  /* the reply being written, kept here so a post's Reply and Quote can fill it */
  const [draft, setDraft] = useState('');
  const [replyTo, setReplyTo] = useState<{ id: number; name: string } | null>(null);
  const toBox = () => requestAnimationFrame(() => {
    const el = document.querySelector<HTMLTextAreaElement>('[data-testid=forum-reply] textarea');
    el?.scrollIntoView({ block: 'center' });
    el?.focus();
  });
  const answer = (p: ForumPost, quote?: string) => {
    setReplyTo({ id: p.id, name: p.author ? p.author.displayName || p.author.name : 'a post' });
    if (quote) setDraft((d) => `${d.trim() ? `${d.trimEnd()}\n\n` : ''}${quote.split('\n').slice(0, 20).map((l) => `> ${l}`).join('\n')}\n\n`);
    toBox();
  };
  useEffect(() => setNow(null), [data]);
  useEffect(() => onSection(data?.thread.section ?? null), [data?.thread.section]);
  const reload = (fresh?: ForumThreadRow) => {
    if (fresh) setNow(fresh);
    dropKept();
    setAgain((n) => n + 1);
  };
  /* a link to one post (#p<id>): there once it's on the page */
  useEffect(() => {
    const m = /^#p(\d+)$/.exec(location.hash);
    if (data && m) document.getElementById(`p${m[1]}`)?.scrollIntoView({ block: 'center' });
  }, [data]);
  if (err && (err.status === 401 || err.status === 403 || err.status === 404)) return <div className="store-main"><Lead /><Refused err={err} /></div>;
  const t = data ? (now ? { ...data.thread, locked: now.locked, pinned: now.pinned, hidden: now.hidden } : data.thread) : null;
  return (
    <>
      <div className="store-main forum-read">
      <Lead back={t ? { to: `/forum/s/${t.section}`, label: t.sectionName } : { to: '/forum', label: tt('social.forum.featured') }} />
        {err ? <Refused err={err} onRetry={() => setAgain((n) => n + 1)} /> : !data || !t ? (
          <div aria-busy="true" data-testid="forum-thread-wait"><span className="skel forum-h-skel big" /><div className="skel forum-post-skel" /><div className="skel forum-post-skel" /></div>
        ) : (
          <>
            <header className="forum-thread-head">
              <h2>{t.title}</h2>
              <div className="forum-thread-tags"><Tags t={{ ...t, fresh: false }} /></div>
              <FollowSwitch id={t.id} on={!!data.following} />
              {data.staff && <RepliesSwitch t={t} onDone={reload} />}
              {data.staff && <StaffThread t={t} onDone={reload} />}
            </header>
            <ol className="forum-posts">
              {data.posts.map((p) => <PostItem key={p.id} p={p} t={t} staff={!!data.staff} onChange={reload} onAnswer={data.canReply ? answer : undefined} />)}
            </ol>
            <Pager info={data} onPage={(n) => { setPage(n); scrollTo({ top: 0 }); }} label="Post pages" testId="forum-post-pager" />
            {data.canReply ? (
              <Reply thread={id} section={t.section} staffOnly={!!t.sectionStaffOnly} text={draft} setText={setDraft} replyTo={replyTo} clearReplyTo={() => setReplyTo(null)} mentions={data.participants}
                onDone={(p) => { setReplyTo(null); dropKept(); if (p !== page) setPage(p); else reload(); }} />
            ) : (
              <p className="muted forum-closed" data-testid="forum-closed">{data.why}</p>
            )}
          </>
        )}
      </div>
    </>
  );
}

function Reply({ thread, section, staffOnly, text, setText, replyTo, clearReplyTo, onDone, mentions }: {
  thread: number; section: string; staffOnly: boolean; text: string; setText: (v: string) => void; mentions?: string[];
  replyTo: { id: number; name: string } | null; clearReplyTo: () => void; onDone: (page: number) => void;
}) {
  const [as, setAs] = usePostAs(`forum:${section}`, staffOnly ? 'tagballs' : 'me');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const key = useRef(sendKey());
  const send = async () => {
    if (!text.trim() || busy || !fits(text)) return;
    setBusy(true);
    setErr('');
    try {
      const r = await api<{ id: number; page: number }>(`/forum/t/${thread}`, { method: 'POST', body: { text, key: key.current, ...(as === 'tagballs' ? { as } : {}), ...(replyTo ? { replyTo: replyTo.id } : {}) } });
      setText('');
      key.current = sendKey();
      onDone(r.page);
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(false);
  };
  return (
    <form className="panel forum-compose" onSubmit={(e) => { e.preventDefault(); void send(); }} data-testid="forum-reply">
      {replyTo && (
        <p className="forum-replying muted small" data-testid="forum-replying">
          <T m={tt.rich('social.forum.replyingTo', { name: <b>{replyTo.name}</b> }, {})} />
          <button type="button" className="forum-act" onClick={clearReplyTo} aria-label={tt('social.forum.notAReply')}>×</button>
        </p>
      )}
      <MdEditor value={text} onChange={setText} maxLength={FORUM_POST_MAX} rows={4} placeholder={tt('social.forum.reply')} label={tt('social.forum.yourReply')} mentions={mentions} images={FORUM_IMAGES_LIVE}
        onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void send(); }} />
      <div className="forum-compose-bar">
        <PostAs value={as} onChange={setAs} />
        {err && <span className="err small" data-testid="forum-reply-err">{err}</span>}
        <Room text={text} />
        <button className="btn primary" disabled={busy || !text.trim() || !fits(text)}>{tt('social.forum.reply')}</button>
      </div>
    </form>
  );
}

function PostItem({ p, t, staff, onChange, onAnswer }: { p: ForumPost; t: ForumThreadRow; staff: boolean; onChange: () => void; onAnswer?: (p: ForumPost, quote?: string) => void }) {
  const [edit, setEdit] = useState(false);
  const [text, setText] = useState(p.text ?? '');
  const [title, setTitle] = useState(t.title);
  const [note, setNote] = useState('');
  const [thanks, setThanks] = useState({ n: p.thanks, on: !!p.thanked });
  useEffect(() => setThanks({ n: p.thanks, on: !!p.thanked }), [p.thanks, p.thanked]);
  const call = async <T,>(path: string, method: string, body?: unknown): Promise<T | null> => {
    setNote('');
    try {
      return await api<T>(`/forum/posts/${p.id}${path}`, { method, body });
    } catch (e) {
      setNote((e as Error).message);
      return null;
    }
  };
  if (p.gone) {
    return (
      <li className="forum-post gone" id={`p${p.id}`} data-testid="forum-post">
        <span>{p.gone === 'blocked' ? 'Hidden' : p.gone === 'removed' ? 'Post removed' : 'Post deleted'}</span>
      </li>
    );
  }
  const canEdit = !!p.editUntil && p.editUntil > Date.now();
  const save = async () => {
    if (await call('', 'PATCH', p.first ? { text, title } : { text })) {
      setEdit(false);
      onChange();
    }
  };
  const del = async () => {
    if (!(await confirmUi(!p.mine ? 'Delete this TagBalls post?' : p.first ? 'Delete your post? With no replies, the thread goes too.' : 'Delete your post?', { ok: 'Delete', danger: true }))) return;
    const r = await call<{ thread: string }>('', 'DELETE');
    if (r?.thread === 'gone') navigate(`/forum/s/${t.section}`, true);
    else if (r) onChange();
  };
  const thank = async () => {
    const r = await call<{ thanks: number; thanked: boolean }>('/thanks', 'POST', { on: !thanks.on });
    if (r) setThanks({ n: r.thanks, on: r.thanked });
  };
  const report = async () => {
    const why = await promptUi('What’s wrong with it?');
    if (why !== null && (await call('/report', 'POST', { reason: why }))) setNote('Reported. Thanks.');
  };
  /* an image: Report (to staff, as a report on this post), or staff Remove (a reason for the staff log) */
  const imgAct = async (id: string, act: 'report' | 'remove') => {
    const why = await promptUi(act === 'report' ? 'What’s wrong with this image?' : 'Remove this image. Reason:');
    if (why === null) return;
    try {
      await api(`/forum/img/${id}/${act}`, { method: 'POST', body: { reason: why } });
      if (act === 'report') setNote('Reported. Thanks.');
      else onChange();
    } catch (e) {
      setNote((e as Error).message);
    }
  };
  const mod = async (act: 'hide' | 'unhide' | 'delete') => {
    const reason = await promptUi(`${act === 'delete' ? 'Delete' : act === 'hide' ? 'Hide' : 'Show'} this post. Reason:`);
    if (reason !== null && (await call('/mod', 'POST', { act, reason }))) onChange();
  };
  return (
    <li className={`panel forum-post${p.hidden ? ' hidden' : ''}`} id={`p${p.id}`} data-testid="forum-post">
      <header className="forum-post-meta">
        <Face a={p.author} size={40} />
        <span className="forum-who">
          <ForumBy author={p.author} postedBy={p.postedBy} />
          <AuthorNums author={p.author} />
        </span>
        <time className="muted small" dateTime={new Date(p.at).toISOString()} title={fullTime(p.at)}>{postAgo(p.at)}</time>
        {p.edited && <span className="muted small" title={fullTime(p.edited)}>edited {agoWords(p.edited)}</span>}
        {p.hidden && <span className="forum-tag staff">Hidden</span>}
      </header>
      {edit ? (
        <form className="forum-compose bare" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          {p.first && <input value={title} maxLength={FORUM_TITLE_MAX} aria-label="Title" onChange={(e) => setTitle(e.target.value)} />}
          <MdEditor value={text} onChange={setText} maxLength={FORUM_POST_MAX} rows={5} autoFocus label="Edit your post" images={FORUM_IMAGES_LIVE} known={p.images} />
          <div className="forum-compose-bar">
            <button type="button" className="btn sm ghost" onClick={() => { setEdit(false); setText(p.text ?? ''); setTitle(t.title); }}>Cancel</button>
            <button className="btn sm primary" disabled={!text.trim()}>Save</button>
          </div>
        </form>
      ) : (
        <>
          {p.replyTo && <ReplyChip r={p.replyTo} />}
          <PostBody text={p.text ?? ''} images={p.images} imageActs={(img) => (
            <>
              {!p.mine && !p.author?.system && <button type="button" onClick={() => void imgAct(img.id, 'report')}>Report</button>}
              {staff && <button type="button" className="staff" onClick={() => void imgAct(img.id, 'remove')} data-testid="md-img-remove">Remove</button>}
            </>
          )} />
        </>
      )}
      {!edit && (
        <div className="forum-acts">
          {p.mine ? (
            thanks.n > 0 && <span className="forum-thanks-n muted small">Thanks {thanks.n}</span>
          ) : (
            <button type="button" className={`forum-thanks${thanks.on ? ' on' : ''}`} aria-pressed={thanks.on} onClick={() => void thank()} data-testid="forum-thanks">
              Thanks{thanks.n > 0 && <span>{thanks.n}</span>}
            </button>
          )}
          {onAnswer && <button type="button" className="forum-act" onClick={() => onAnswer(p)} data-testid="forum-reply-to">Reply</button>}
          {onAnswer && <button type="button" className="forum-act" onMouseDown={(e) => e.preventDefault()} onClick={(e) => onAnswer(p, quoteOf(e.currentTarget.closest('[data-testid=forum-post]'), p.text ?? ''))} data-testid="forum-quote">Quote</button>}
          {((p.mine && canEdit) || p.manage) && <button type="button" className="forum-act" onClick={() => setEdit(true)}>Edit</button>}
          {(p.mine || p.manage) && <button type="button" className="forum-act" onClick={() => void del()}>Delete</button>}
          {!p.mine && !p.author?.system && <button type="button" className="forum-act" onClick={() => void report()}>Report</button>}
          {staff && !p.mine && !p.first && <button type="button" className="forum-act staff" onClick={() => void mod(p.hidden ? 'unhide' : 'hide')}>{p.hidden ? 'Show' : 'Hide'}</button>}
          {staff && !p.mine && !p.first && <button type="button" className="forum-act staff" onClick={() => void mod('delete')}>Delete</button>}
        </div>
      )}
      {note && <p className="muted small forum-msg">{note}</p>}
    </li>
  );
}

/* staff: one button opens the thread's tools; each asks for a reason (the staff log) */
function StaffThread({ t, onDone }: { t: ForumThreadRow; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState('');
  const [to, setTo] = useState('');
  /* the sections to move to (the panel's list: every section, archived marked) */
  const [all, setAll] = useState<ForumSection[] | null>(null);
  useEffect(() => {
    if (open && !all) api<{ sections: ForumSection[] }>('/forum/admin/sections', { fresh: true }).then((r) => setAll(r.sections)).catch(() => {});
  }, [open]);
  const act = async (a: string, extra: Record<string, unknown> = {}) => {
    const reason = await promptUi('Reason (for the staff log):');
    if (reason === null) return;
    setErr('');
    try {
      await api(`/forum/t/${t.id}/mod`, { method: 'POST', body: { act: a, reason, ...extra } });
      if (a === 'delete') navigate(`/forum/s/${t.section}`, true);
      else onDone();
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  if (!open) return <button className="btn sm ghost forum-staff-btn" onClick={() => setOpen(true)} data-testid="forum-staff"><IconShield size={14} />Staff</button>;
  return (
    <div className="panel forum-staff" data-testid="forum-staff-tools">
      <button className="btn sm" onClick={() => void act(t.pinned ? 'unpin' : 'pin')}>{t.pinned ? 'Unpin' : 'Pin'}</button>
      <button className="btn sm" onClick={() => void act(t.hidden ? 'unhide' : 'hide')} data-testid="forum-staff-hide">{t.hidden ? 'Show' : 'Hide'}</button>
      <span className="forum-move">
        <select value={to} onChange={(e) => setTo(e.target.value)} aria-label="Move to">
          <option value="">Move to…</option>
          {(all ?? []).filter((s) => s.id !== t.section && !s.archived).map((s) => <option key={s.id} value={s.id}>{s.parent ? `${all?.find((p) => p.id === s.parent)?.name ?? ''} > ${s.name}` : s.name}</option>)}
        </select>
        <button className="btn sm" disabled={!to} onClick={() => void act('move', { to })}>Move</button>
      </span>
      <button className="btn sm danger" onClick={async () => { if (await confirmUi('Delete this thread?', { ok: 'Delete', danger: true })) void act('delete'); }}>Delete</button>
      <button className="btn sm ghost" onClick={() => setOpen(false)}>Close</button>
      {err && <p className="err small">{err}</p>}
    </div>
  );
}

/* the words to quote: what's selected inside this post, else the post's first lines */
function quoteOf(postEl: Element | null, text: string): string {
  const sel = window.getSelection();
  const inside = sel && !sel.isCollapsed && postEl && sel.anchorNode && postEl.contains(sel.anchorNode) && postEl.contains(sel.focusNode);
  const t = (inside ? sel!.toString() : text).trim();
  return t.length > 500 ? `${t.slice(0, 499)}…` : t;
}

/* "replying to <name>: a few words", above a post that answers another: a jump to it (on this page, or wherever it is) */
function ReplyChip({ r }: { r: NonNullable<ForumPost['replyTo']> }) {
  const go = (e: React.MouseEvent) => {
    /* (Cmd or middle click: the post in a new tab) */
    if (!plainClick(e)) return;
    e.preventDefault();
    const el = document.getElementById(`p${r.id}`);
    if (!el) return navigate(`/forum/p/${r.id}`);
    el.scrollIntoView({ block: 'center' });
    el.classList.add('flash');
    setTimeout(() => el.classList.remove('flash'), 1200);
  };
  return (
    <a href={`/forum/p/${r.id}`} className="forum-reply-chip" onClick={go} data-testid="forum-reply-chip">
      {r.gone ? 'Replying to a deleted post' : r.hidden ? 'Replying to a hidden post' : <>Replying to <b>{r.name}</b>{r.snippet && <span className="muted">: {r.snippet}</span>}</>}
    </a>
  );
}

/* Following: new posts in this thread ring your bell (on for threads you start or post in) */
function FollowSwitch({ id, on: start }: { id: number; on: boolean }) {
  const [on, setOn] = useState(start);
  useEffect(() => setOn(start), [start]);
  const flip = async () => {
    const was = on;
    setOn(!was);
    try {
      await api(`/forum/t/${id}/follow`, { method: 'POST', body: { on: !was } });
    } catch {
      setOn(was);
    }
  };
  return (
    <button className={`btn sm ghost forum-follow${on ? ' on' : ''}`} aria-pressed={on} onClick={() => void flip()} data-testid="forum-follow" title={on ? 'New posts here ring your bell' : 'Get a bell notice for new posts here'}>
      <IconBell size={14} />{on ? 'Following' : 'Follow'}
    </button>
  );
}

/* staff, in the thread's header: replies on or off in one click (the reason may be left out on your own thread) */
function RepliesSwitch({ t, onDone }: { t: ForumThreadRow; onDone: (now?: ForumThreadRow) => void }) {
  const [err, setErr] = useState('');
  const flip = async () => {
    const reason = await promptUi(t.locked ? 'Turn replies on. Reason:' : 'Turn replies off. Reason:');
    if (reason === null) return;
    setErr('');
    try {
      const r = await api<{ thread?: ForumThreadRow }>(`/forum/t/${t.id}/mod`, { method: 'POST', body: { act: t.locked ? 'unlock' : 'lock', reason } });
      onDone(r.thread);
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  return (
    <>
      <button className="btn sm ghost" onClick={() => void flip()} data-testid="forum-replies-switch"><IconLock size={14} />{t.locked ? 'Turn replies on' : 'Turn replies off'}</button>
      {err && <span className="err small">{err}</span>}
    </>
  );
}

/* staff: the forum's sections and subforums (server/forum.ts sectionAdmin): add, rename, order, move, pin, archive, and
   the replies default; each asks for a reason for the staff log */
function SectionsPanel({ onClose, onChange }: { onClose: () => void; onChange: () => void }) {
  const [list, setList] = useState<ForumSection[] | null>(null);
  const [err, setErr] = useState('');
  const [again, setAgain] = useState(0);
  useEffect(() => {
    api<{ sections: ForumSection[] }>('/forum/admin/sections', { fresh: true }).then((r) => setList(r.sections)).catch((e) => setErr((e as Error).message));
  }, [again]);
  const run = async (body: Record<string, unknown>, ask = 'Reason (for the staff log):') => {
    const reason = await promptUi(ask);
    if (reason === null) return;
    setErr('');
    try {
      await api('/forum/admin/sections', { method: 'POST', body: { ...body, reason } });
      setAgain((n) => n + 1);
      onChange();
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const add = async (parent: string | null) => {
    const name = await promptUi(parent ? 'New subforum name:' : 'New section name:');
    if (!name) return;
    const blurb = (await promptUi('One line under it:')) ?? '';
    await run({ act: 'create', name, blurb, parent });
  };
  const edit = async (s: ForumSection) => {
    const name = await promptUi('Name:', s.name);
    if (name === null) return;
    const blurb = await promptUi('One line under it:', s.blurb);
    if (blurb === null) return;
    await run({ act: 'edit', id: s.id, name, blurb });
  };
  const parents = (list ?? []).filter((s) => !s.parent);
  const row = (s: ForumSection, sub: boolean) => (
    <li key={s.id} className={`forum-sec-row${sub ? ' sub' : ''}${s.archived ? ' archived' : ''}`} data-testid="forum-sec-row">
      <span className="forum-sec-name"><b>{s.name}</b>{s.staffOnly && <span className="forum-tag">Staff only</span>}{s.repliesOff && <span className="forum-tag">Replies off</span>}{s.pinned && <span className="forum-tag">Pinned</span>}{s.archived && <span className="forum-tag staff">Archived</span>}</span>
      <span className="forum-sec-acts">
        <button className="forum-act" onClick={() => void edit(s)}>Rename</button>
        <button className="forum-act" onClick={() => void run({ act: 'order', id: s.id, dir: 'up' })} aria-label={`Move ${s.name} up`}>Up</button>
        <button className="forum-act" onClick={() => void run({ act: 'order', id: s.id, dir: 'down' })} aria-label={`Move ${s.name} down`}>Down</button>
        <button className="forum-act" onClick={() => void run({ act: 'edit', id: s.id, staffOnly: !s.staffOnly })}>{s.staffOnly ? 'Everyone starts threads' : 'Staff only'}</button>
        <button className="forum-act" onClick={() => void run({ act: 'edit', id: s.id, repliesOff: !s.repliesOff })}>{s.repliesOff ? 'Replies on by default' : 'Replies off by default'}</button>
        {sub && <button className="forum-act" onClick={() => void run({ act: s.pinned ? 'unpin' : 'pin', id: s.id })}>{s.pinned ? 'Unpin' : 'Pin to top'}</button>}
        <select className="forum-sec-move" value="" aria-label={`Move ${s.name} under`} onChange={(e) => e.target.value && void run({ act: 'move', id: s.id, parent: e.target.value === '-' ? null : e.target.value })}>
          <option value="">Move…</option>
          {s.parent && <option value="-">To the top level</option>}
          {parents.filter((p) => p.id !== s.id && p.id !== s.parent && !p.archived).map((p) => <option key={p.id} value={p.id}>Under {p.name}</option>)}
        </select>
        <button className="forum-act" onClick={() => void run({ act: 'replies-off-all', id: s.id }, `Turn replies off for every thread in ${s.name}. Reason:`)}>Replies off for all</button>
        <button className="forum-act staff" onClick={() => void run({ act: s.archived ? 'unarchive' : 'archive', id: s.id })}>{s.archived ? 'Bring back' : 'Archive'}</button>
      </span>
    </li>
  );
  return (
    <section className="panel forum-secs" data-testid="forum-sections-panel">
      <header className="forum-secs-head">
        <h2>Sections</h2>
        <button className="btn sm" onClick={() => void add(null)}>New section</button>
        <button className="btn sm ghost" onClick={onClose}>Close</button>
      </header>
      {err && <p className="err small">{err}</p>}
      {!list ? <div className="skel forum-skel" /> : (
        <ul className="forum-sec-list">
          {parents.map((p) => (
            <Fragment key={p.id}>
              {row(p, false)}
              {list.filter((c) => c.parent === p.id).map((c) => row(c, true))}
              <li className="forum-sec-row sub add"><button className="forum-act" onClick={() => void add(p.id)}>Add a subforum to {p.name}</button></li>
            </Fragment>
          ))}
        </ul>
      )}
    </section>
  );
}

/* /forum/p/<id>: on to the thread and page the post is on */
function FindPost({ id }: { id: number }) {
  const [err, setErr] = useState<Err | null>(null);
  useEffect(() => {
    api<{ thread: number; page: number }>(`/forum/posts/${id}/where`, { fresh: true })
      .then((w) => navigate(`/forum/t/${w.thread}${w.page > 1 ? `?page=${w.page}` : ''}#p${id}`, true))
      .catch((e) => setErr(errOf(e)));
  }, [id]);
  return err ? <Refused err={err} /> : <div className="skel forum-skel" />;
}
