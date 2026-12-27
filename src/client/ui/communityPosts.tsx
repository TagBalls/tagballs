/* A community's posts (server/communityPosts.ts; shared/communityPosts.ts): the box to write one (members), the pinned post,
   then the feed newest first, a page at a time. A post: who wrote it, when, its text, a card for a link to one of our
   maps, courses, replays or clips (the map's picture), five fixed reactions, replies one level deep opened under it,
   and Pin, Delete or Report where the reader may. Nothing here is asked for while COMMUNITY_HOME_ON is off. */
import { useEffect, useRef, useState } from 'react';
import { postAct, postFeed, postReact, postReplies, postReply, postSay } from '../lib/communities';
import { api } from '../lib/api';
import { Link } from './bits';
import { PlayerAvatar } from './avatar';
import { MapPreview } from './MapPreview';
import { IconLink } from './icons';
import { roleLabel } from './communityLabels';
import { ago } from '../lib/chatTime';
import { POST_MAX, REACTS, REACT_FACE, REPLY_MAX, cardHref, type CommunityPost, type PostCard, type PostFeed, type PostReply, type React } from '../../shared/communityPosts';
import type { CommunityView } from '../../shared/communities';
import type { MapDef } from '../../shared/map';
import { t } from '../../i18n/t/social';

const errOf = (e: unknown) => (e as Error)?.message || t('social.community.postsError');

export function CommunityPosts({ c, signedIn }: { c: CommunityView; signedIn: boolean }) {
  const [feed, setFeed] = useState<PostFeed | null>(null);
  const [err, setErr] = useState(false);
  const [busy, setBusy] = useState(false);
  const seq = useRef(0);
  const load = () => {
    const n = ++seq.current;
    setErr(false);
    postFeed(c.id).then((f) => n === seq.current && setFeed(f), () => n === seq.current && setErr(true));
  };
  useEffect(load, [c.id, c.you?.role ?? '']);
  const more = () => {
    if (!feed?.next || busy) return;
    setBusy(true);
    postFeed(c.id, feed.next).then((f) => setFeed((v) => (v ? { ...f, pinned: v.pinned, posts: [...v.posts, ...f.posts.filter((p) => !v.posts.some((x) => x.id === p.id))] } : f)), () => {}).finally(() => setBusy(false));
  };
  const change = (id: number, p: CommunityPost | null) =>
    setFeed((v) => v && {
      ...v,
      pinned: v.pinned?.id === id ? p ?? undefined : v.pinned,
      posts: p ? v.posts.map((x) => (x.id === id ? p : x)) : v.posts.filter((x) => x.id !== id),
    });
  if (feed?.hidden) return null;
  const member = !!c.you;
  const list = feed ? [...(feed.pinned ? [feed.pinned] : []), ...feed.posts] : [];
  return (
    <>
      <h2 className="cm-h2">{t('social.community.posts')}</h2>
      {feed?.canPost && <Composer c={c} canNews={!!feed.canNews} onDone={load} />}
      {(feed?.why === 'muted' || feed?.why === 'chatMuted') && <p className="muted small" data-testid="cm-post-muted">{t('social.community.postMuted')}</p>}
      {err ? (
        <div className="panel cm-empty" data-testid="cm-posts-error"><span className="muted">{t('social.community.postsError')}</span><button type="button" className="btn sm" onClick={load}>{t('social.community.retry')}</button></div>
      ) : !feed ? (
        <div className="cm-posts" aria-busy="true"><div className="panel cm-post skel cm-post-skel" /><div className="panel cm-post skel cm-post-skel" /></div>
      ) : !list.length ? (
        <div className="panel cm-empty cm-posts-none" data-testid="cm-posts-none"><span className="muted">{t('social.community.noPosts')}</span></div>
      ) : (
        <div className="cm-posts" data-testid="cm-posts">
          {list.map((p) => <Post key={p.id} c={c} p={p} member={member} officer={!!feed.canNews} signedIn={signedIn} onChange={(x) => change(p.id, x)} onPinned={load} />)}
        </div>
      )}
      {feed?.next && <button type="button" className="btn sm ghost cm-posts-more" onClick={more} disabled={busy} data-testid="cm-posts-more">{t('social.community.morePosts')}</button>}
    </>
  );
}

function Composer({ c, canNews, onDone }: { c: CommunityView; canNews: boolean; onDone: () => void }) {
  const [text, setText] = useState('');
  const [link, setLink] = useState('');
  const [linking, setLinking] = useState(false);
  const [news, setNews] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    setErr('');
    try {
      await postSay(c.id, { text, ...(link.trim() ? { link: link.trim() } : {}), ...(news ? { news: true } : {}) });
      setText('');
      setLink('');
      setLinking(false);
      setNews(false);
      onDone();
    } catch (e) {
      setErr(errOf(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="panel cm-compose" data-testid="cm-compose" onSubmit={(e) => (e.preventDefault(), void send())}>
      <textarea value={text} onChange={(e) => setText(e.target.value)} maxLength={POST_MAX} rows={2} placeholder={t('social.community.postPh')} aria-label={t('social.community.postPh')} data-testid="cm-compose-text"
        onKeyDown={(e) => e.key === 'Enter' && (e.metaKey || e.ctrlKey) && (e.preventDefault(), void send())} />
      {linking && <input type="url" value={link} onChange={(e) => setLink(e.target.value)} maxLength={200} placeholder={t('social.community.linkPh')} aria-label={t('social.community.linkPh')} data-testid="cm-compose-link" />}
      <div className="cm-compose-row">
        {!linking && <button type="button" className="btn sm ghost" onClick={() => setLinking(true)} data-testid="cm-compose-addlink"><IconLink size={14} />{t('social.community.addLink')}</button>}
        {canNews && <label className="cm-compose-news small"><input type="checkbox" checked={news} onChange={(e) => setNews(e.target.checked)} data-testid="cm-compose-news" />{t('social.community.newsLabel')}</label>}
        {err && <span className="form-err small" role="alert" data-testid="cm-compose-err">{err}</span>}
        <button type="submit" className="btn sm primary cm-compose-send" disabled={!text.trim() || busy} data-testid="cm-compose-send">{t('social.community.postSend')}</button>
      </div>
    </form>
  );
}

function Post({ c, p, member, officer, signedIn, onChange, onPinned }: { c: CommunityView; p: CommunityPost; member: boolean; officer: boolean; signedIn: boolean; onChange: (p: CommunityPost | null) => void; onPinned: () => void }) {
  const [open, setOpen] = useState(false);
  const [sure, setSure] = useState(false);
  const [reported, setReported] = useState(false);
  const [err, setErr] = useState('');
  const [replies, setReplies] = useState(p.replies);
  const act = async (f: () => Promise<unknown>, after?: () => void) => {
    setErr('');
    try {
      await f();
      after?.();
    } catch (e) {
      setErr(errOf(e));
    }
  };
  const react = (r: React) => void act(async () => {
    const res = await postReact(c.id, p.id, r);
    onChange({ ...p, reacts: res.reacts, mine: res.mine });
  });
  const shownReacts = REACTS.filter((r) => member || (p.reacts[r] ?? 0) > 0);
  return (
    <article className={`panel cm-post${p.news ? ' news' : ''}${p.pinned ? ' pinned' : ''}`} data-testid="cm-post" data-id={p.id}>
      <header className="cm-post-head">
        <PlayerAvatar name={p.by.name} av={p.by.av} flair={p.by.flair} size={34} />
        <span className="cm-post-who">
          <Link to={`/u/${encodeURIComponent(p.by.user)}`}><b>{p.by.name}</b></Link>
          {p.by.role && p.by.role !== 'member' && <span className={`cm-role cm-role-${p.by.role}`}>{roleLabel(p.by.role)}</span>}
          {p.by.banned && <span className="cm-role cm-role-banned" data-testid="cm-banned">{t('social.community.banned')}</span>}
          <time className="muted small" dateTime={new Date(p.at).toISOString()} title={new Date(p.at).toLocaleString()}>{ago(p.at)}</time>
        </span>
        {(p.pinned || p.news) && <span className="cm-post-flag small" data-testid={p.pinned ? 'cm-post-pinned' : 'cm-post-news'}>{p.pinned ? t('social.community.pinned') : t('social.community.newsLabel')}</span>}
      </header>
      <p className="cm-post-text">{p.text}</p>
      {p.card && <Card card={p.card} />}
      <footer className="cm-post-foot">
        {shownReacts.map((r) => member ? (
          <button key={r} type="button" className={`cm-react${p.mine === r ? ' on' : ''}`} aria-pressed={p.mine === r} aria-label={reactName(r)} title={reactName(r)} onClick={() => react(r)} data-testid={`cm-react-${r}`}>
            <span aria-hidden>{REACT_FACE[r]}</span>{(p.reacts[r] ?? 0) > 0 && <span className="cm-react-n">{p.reacts[r]}</span>}
          </button>
        ) : (
          <span key={r} className="cm-react ro" aria-label={reactName(r)} title={reactName(r)}><span aria-hidden>{REACT_FACE[r]}</span><span className="cm-react-n">{p.reacts[r]}</span></span>
        ))}
        {(member || replies > 0) && (
          <button type="button" className="btn sm ghost cm-post-replies" aria-expanded={open} onClick={() => setOpen((v) => !v)} data-testid="cm-post-reply-open">
            {replies > 0 ? t('social.community.replies', { n: replies }) : t('social.community.reply')}
          </button>
        )}
        <span className="cm-post-acts">
          {officer && <button type="button" className="btn sm ghost" onClick={() => void act(() => postAct(c.id, p.id, 'pin', { on: !p.pinned }), onPinned)} data-testid="cm-post-pin">{p.pinned ? t('social.community.unpin') : t('social.community.pin')}</button>}
          {p.canDelete && (sure ? (
            <>
              <span className="small">{t('social.community.delSure')}</span>
              <button type="button" className="btn sm danger" onClick={() => void act(() => postAct(c.id, p.id, 'delete'), () => onChange(null))} data-testid="cm-post-del-yes">{t('social.community.del')}</button>
              <button type="button" className="btn sm ghost" onClick={() => setSure(false)}>{t('social.community.cancel')}</button>
            </>
          ) : <button type="button" className="btn sm ghost" onClick={() => setSure(true)} data-testid="cm-post-del">{t('social.community.del')}</button>)}
          {signedIn && !p.own && (reported
            ? <span className="muted small" data-testid="cm-post-reported">{t('social.community.reported')}</span>
            : <button type="button" className="btn sm ghost" onClick={() => void act(() => postAct(c.id, p.id, 'report', { reason: '' }), () => setReported(true))} data-testid="cm-post-report">{t('social.community.report')}</button>)}
        </span>
      </footer>
      {err && <p className="form-err small" role="alert" data-testid="cm-post-err">{err}</p>}
      {open && <Replies c={c} post={p.id} member={member} signedIn={signedIn} onCount={(d) => setReplies((n) => Math.max(0, n + d))} />}
    </article>
  );
}

const reactName = (r: React) => ({ like: t('social.community.reactLike'), love: t('social.community.reactLove'), laugh: t('social.community.reactLaugh'), fire: t('social.community.reactFire'), gg: t('social.community.reactGg') })[r];
const kindName = (k: PostCard['kind']) => ({ map: t('social.community.kindMap'), course: t('social.community.kindCourse'), replay: t('social.community.kindReplay'), clip: t('social.community.kindClip') })[k];

/* a map's picture for a card, its map asked for once it nears the screen (kept per map for the page's life) */
const defs = new Map<string, Promise<MapDef | null>>();
function Card({ card }: { card: PostCard }) {
  const ref = useRef<HTMLAnchorElement>(null);
  const [def, setDef] = useState<MapDef | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let alive = true;
    const get = () => {
      let p = defs.get(card.map);
      if (!p) defs.set(card.map, (p = api<{ map: MapDef }>(`/maps/${encodeURIComponent(card.map)}`).then((r) => r.map ?? null, () => null)));
      void p.then((d) => alive && setDef(d));
    };
    if (typeof IntersectionObserver === 'undefined') get();
    else {
      const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && (io.disconnect(), get()), { rootMargin: '300px' });
      io.observe(el);
      return () => ((alive = false), io.disconnect());
    }
    return () => void (alive = false);
  }, [card.map]);
  return (
    <Link to={cardHref(card)} className="cm-card-link" data-testid="cm-post-card">
      <span ref={ref as never} className="cm-card-pic">{def ? <MapPreview def={def} maxW={168} maxH={94} /> : null}</span>
      <span className="cm-card-t"><b>{card.title}</b><span className="muted small">{kindName(card.kind)}</span></span>
    </Link>
  );
}

function Replies({ c, post, member, signedIn, onCount }: { c: CommunityView; post: number; member: boolean; signedIn: boolean; onCount: (d: number) => void }) {
  const [rows, setRows] = useState<PostReply[] | null>(null);
  const [next, setNext] = useState<number | undefined>();
  const [text, setText] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const page = (after?: number) => postReplies(c.id, post, after).then((r) => {
    setRows((v) => (after && v ? [...v, ...r.replies] : r.replies));
    setNext(r.next);
  }, (e) => setErr(errOf(e)));
  useEffect(() => void page(), [post]);
  const send = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    setErr('');
    try {
      await postReply(c.id, post, text);
      setText('');
      onCount(1);
      await page();
    } catch (e) {
      setErr(errOf(e));
    } finally {
      setBusy(false);
    }
  };
  const del = async (id: number) => {
    try {
      await postAct(c.id, id, 'delete');
      setRows((v) => v?.filter((r) => r.id !== id) ?? null);
      onCount(-1);
    } catch (e) {
      setErr(errOf(e));
    }
  };
  return (
    <div className="cm-replies" data-testid="cm-replies">
      {rows?.map((r) => (
        <div key={r.id} className="cm-reply" data-testid="cm-reply">
          <PlayerAvatar name={r.by.name} av={r.by.av} flair={r.by.flair} size={24} />
          <span className="cm-reply-body">
            <span className="cm-post-who"><Link to={`/u/${encodeURIComponent(r.by.user)}`}><b>{r.by.name}</b></Link>{r.by.banned && <span className="cm-role cm-role-banned" data-testid="cm-banned">{t('social.community.banned')}</span>}<time className="muted small">{ago(r.at)}</time></span>
            <span className="cm-post-text">{r.text}</span>
          </span>
          {r.canDelete && <button type="button" className="btn sm ghost" onClick={() => void del(r.id)} data-testid="cm-reply-del">{t('social.community.del')}</button>}
          {signedIn && !r.own && <ReportReply c={c} id={r.id} />}
        </div>
      ))}
      {next && <button type="button" className="btn sm ghost" onClick={() => void page(next)}>{t('social.community.moreReplies')}</button>}
      {member && (
        <form className="cm-reply-box" onSubmit={(e) => (e.preventDefault(), void send())}>
          <input value={text} onChange={(e) => setText(e.target.value)} maxLength={REPLY_MAX} placeholder={t('social.community.replyPh')} aria-label={t('social.community.replyPh')} data-testid="cm-reply-text" />
          <button type="submit" className="btn sm" disabled={!text.trim() || busy} data-testid="cm-reply-send">{t('social.community.reply')}</button>
        </form>
      )}
      {err && <p className="form-err small" role="alert">{err}</p>}
    </div>
  );
}

function ReportReply({ c, id }: { c: CommunityView; id: number }) {
  const [done, setDone] = useState(false);
  return done
    ? <span className="muted small">{t('social.community.reported')}</span>
    : <button type="button" className="btn sm ghost" onClick={() => void postAct(c.id, id, 'report', { reason: '' }).then(() => setDone(true), () => setDone(true))}>{t('social.community.report')}</button>;
}
