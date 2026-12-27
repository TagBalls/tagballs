/* Public map lists for everyone (server/lists.ts browse): the Maps page's Lists tab with its sorts and search, list
   cards with a cover of the first 4 maps, and the star button lists use here and on the list page. */
import { useEffect, useRef, useState } from 'react';
import type { MapDef } from '../../shared/map';
import { agoText } from '../../shared/social';
import { TAGS, TAG_CUSTOM, TAG_PICKS, cleanTags, isCuratedTag, tagLabel } from '../../shared/mapTags';
import { api, shownName, starList, type BrowseList, type ListSort } from '../lib/api';
import { useMe } from '../lib/me';
import { navigate } from '../lib/router';
import { Link } from './bits';
import { IconList, IconSearch, IconStar } from './icons';
import { MapPreview } from './MapPreview';
import { Pager, usePage } from './pager';
import { PER, pageOf } from '../../shared/paging';
import './mapTags.css';
import './listBrowse.css';

const SORTS: [ListSort, string][] = [['trending', 'Trending'], ['stars', 'Most starred'], ['new', 'Newest'], ['plays', 'Most played'], ['updated', 'Recently updated']];

/* Star someone else's list: accounts only (signed out goes to sign in), never your own. */
export function StarButton({ id, stars, myStar, mine, onChange, onError }: {
  id: string;
  stars: number;
  myStar: boolean;
  mine?: boolean;
  onChange: (r: { stars: number; myStar: boolean }) => void;
  onError?: (msg: string) => void;
}) {
  const me = useMe();
  const [busy, setBusy] = useState(false);
  const click = async () => {
    if (!me) return navigate('/account');
    const before = { stars, myStar };
    const on = !myStar;
    onChange({ stars: Math.max(0, stars + (on ? 1 : -1)), myStar: on });
    setBusy(true);
    try {
      onChange(await starList(id, on));
    } catch (e) {
      onChange(before);
      onError?.((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <button
      type="button"
      className={`fav-btn star-btn${myStar ? ' on' : ''}`}
      aria-pressed={myStar}
      aria-label={`${myStar ? 'Unstar' : 'Star'}: ${stars}`}
      title={mine ? 'Stars from other players' : !me ? 'Sign in to star lists' : myStar ? 'Starred' : 'Star'}
      disabled={busy || mine}
      onClick={() => void click()}
    >
      <IconStar size={15} />
      <span>{stars}</span>
    </button>
  );
}

export function ListDetails({ id, description, tags: tags0, onSaved, onCancel }: {
  id: string;
  description: string;
  tags: string[];
  onSaved: (r: { description: string; tags: string[]; updated: number }) => void;
  onCancel: () => void;
}) {
  const [desc, setDesc] = useState(description);
  const [tags, setTags] = useState(tags0);
  const [text, setText] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const picks = tags.filter(isCuratedTag), custom = tags.filter((t) => !isCuratedTag(t));
  const setChecked = (next: string[]) => {
    const c = cleanTags(next);
    setErr(c.error ?? '');
    if (!c.error) setTags(c.tags);
    return !c.error;
  };
  const toggle = (t: string) => setChecked(tags.includes(t) ? tags.filter((x) => x !== t) : [...tags, t]);
  const addCustom = () => {
    const t = text.trim().toLowerCase().replace(/\s+/g, '-');
    if (t && setChecked([...tags, t])) setText('');
  };
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      const r = await api<{ list: { description: string; tags: string[]; updated: number } }>(`/lists/${id}`, { method: 'PUT', body: { description: desc, tags } });
      onSaved({ description: r.list.description, tags: r.list.tags, updated: r.list.updated });
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <form className="panel list-edit" onSubmit={save}>
      <label className="list-edit-k" htmlFor="list-desc">Description <span className="muted">{desc.length}/200</span></label>
      <textarea id="list-desc" value={desc} maxLength={200} placeholder="What these maps are for" onChange={(e) => setDesc(e.target.value)} />
      <span className="list-edit-k">Tags <span className="muted">{picks.length}/{TAG_PICKS}</span></span>
      <div className="mtag-row">
        {TAGS.map(([t, label]) => (
          <button key={t} type="button" className={`mtag${picks.includes(t) ? ' on' : ''}`} aria-pressed={picks.includes(t)} disabled={!picks.includes(t) && picks.length >= TAG_PICKS} onClick={() => toggle(t)}>{label}</button>
        ))}
      </div>
      <div className="list-edit-custom">
        {custom.map((t) => <button key={t} type="button" className="mtag own on" title="Remove" onClick={() => toggle(t)}>{t} ×</button>)}
        {custom.length < TAG_CUSTOM && (
          <input type="text" value={text} maxLength={20} placeholder="Your own tag" aria-label="Your own tag"
            onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addCustom(); } }} onBlur={addCustom} />
        )}
      </div>
      {err && <span className="form-err small">{err}</span>}
      <div className="list-edit-act">
        <button className="btn sm primary" disabled={busy}>Save</button>
        <button type="button" className="btn sm ghost" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

/* the first 4 maps in a 2 by 2 grid */
function ListMosaic({ covers, w = 150, h = 74 }: { covers: (MapDef | null)[]; w?: number; h?: number }) {
  const cells = [0, 1, 2, 3].map((i) => covers[i]);
  if (!covers.length) return <span className="lb-mosaic empty"><IconList size={26} /></span>;
  return (
    <span className="lb-mosaic">
      {cells.map((d, i) => <span key={i} className="lb-cell">{d ? <MapPreview def={d} maxW={w} maxH={h} /> : null}</span>)}
    </span>
  );
}

function BrowseCard({ l, onStar, onError, onTag }: { l: BrowseList; onStar: (r: { stars: number; myStar: boolean }) => void; onError: (m: string) => void; onTag: (t: string) => void }) {
  return (
    <div className="panel lb-card">
      <Link to={`/lists/${l.id}`} className="lb-art" aria-label={`${l.name}: list page`}><ListMosaic covers={l.covers} /></Link>
      <div className="lb-body">
        <div className="lb-title-row">
          <Link to={`/lists/${l.id}`} className="lb-title" title={l.name}>{l.name}</Link>
          <StarButton id={l.id} stars={l.stars} myStar={l.myStar} mine={l.mine} onChange={onStar} onError={onError} />
        </div>
        <span className="muted small lb-meta">
          by <Link to={`/u/${encodeURIComponent(l.owner.name)}`} className="map-author">{shownName(l.owner)}</Link>
          {' · '}{l.count} {l.count === 1 ? 'map' : 'maps'}
          {l.plays > 0 && <> · {l.plays} {l.plays === 1 ? 'play' : 'plays'}</>}
          {l.remixes > 0 && <> · {l.remixes} {l.remixes === 1 ? 'remix' : 'remixes'}</>}
          {' · '}<span title={new Date(l.updated).toLocaleString()}>Updated {agoText(l.updated)}</span>
        </span>
        {l.description && <p className="lb-desc">{l.description}</p>}
        {l.tags.length > 0 && (
          <div className="mtag-row lb-tags">
            {l.tags.map((t) => <button key={t} type="button" className="mtag own" title={`Lists tagged ${tagLabel(t)}`} onClick={() => onTag(t)}>{tagLabel(t)}</button>)}
          </div>
        )}
      </div>
    </div>
  );
}

/* the Lists tab: search and sort live in the address (/maps?filter=lists&lq=…&lsort=…) */
export function ListBrowse() {
  const params = new URLSearchParams(location.search);
  const [q, setQ] = useState(params.get('lq') ?? '');
  const [sort, setSort] = useState<ListSort>(() => (SORTS.some(([s]) => s === params.get('lsort')) ? (params.get('lsort') as ListSort) : 'trending'));
  const [lists, setLists] = useState<BrowseList[] | null>(null);
  const [total, setTotal] = useState(0);
  const [err, setErr] = useState('');
  const seq = useRef(0);
  /* numbered pages from the server (lists.ts BROWSE_PER), ?page= in the address; a new search or sort is page 1 */
  const top = useRef<HTMLDivElement>(null);
  const [page, setPage] = usePage({ reset: `${q.trim()}|${sort}`, anchor: top });
  const fetchPage = () => {
    const u = new URLSearchParams({ sort, page: String(page) });
    if (q.trim()) u.set('q', q.trim());
    return api<{ lists: BrowseList[]; total: number; page: number; per: number }>(`/lists/browse?${u}`);
  };
  useEffect(() => {
    const u = new URLSearchParams(location.search);
    if (q.trim()) u.set('lq', q.trim()); else u.delete('lq');
    if (sort !== 'trending') u.set('lsort', sort); else u.delete('lsort');
    const want = `${location.pathname}${u.toString() ? `?${u}` : ''}`;
    if (location.pathname + location.search !== want) history.replaceState(history.state, '', want);
    const n = ++seq.current;
    const t = setTimeout(() => {
      fetchPage()
        .then((r) => {
          if (n !== seq.current) return;
          setLists(r.lists);
          setTotal(r.total);
          setErr('');
        })
        .catch((e) => n === seq.current && (setErr((e as Error).message), setLists([])));
    }, q ? 200 : 0);
    return () => clearTimeout(t);
  }, [q, sort, page]);
  const tag = (t: string) => setQ((cur) => (cur.split(/\s+/).includes(`tag:${t}`) ? cur : `${cur.trim()} tag:${t}`.trim()));
  return (
    <div className="lb" ref={top}>
      <div className="lb-bar">
        <label className="lb-search">
          <IconSearch size={16} />
          <input value={q} maxLength={100} placeholder="Search lists, authors or tags" aria-label="Search lists" onChange={(e) => setQ(e.target.value)} />
        </label>
        <div className="seg lb-sorts" role="tablist" aria-label="Sort lists">
          {SORTS.map(([s, label]) => (
            <button key={s} type="button" role="tab" aria-selected={sort === s} className={sort === s ? 'on' : ''} onClick={() => setSort(s)}>{label}</button>
          ))}
        </div>
        {lists !== null && <span className="muted small lb-total">{total} {total === 1 ? 'list' : 'lists'}</span>}
      </div>
      {err && <div className="form-err" style={{ marginBottom: 16 }}>{err}</div>}
      {lists === null ? (
        <div className="lb-grid">{[0, 1, 2, 3].map((i) => <div key={i} className="skel" style={{ height: 250 }} />)}</div>
      ) : lists.length === 0 ? (
        <div className="panel empty">
          <span className="empty-ico"><IconList size={26} /></span>
          <h3>{q.trim() ? 'Nothing matches' : 'No public lists yet'}</h3>
          <p>{q.trim() ? 'Try another search.' : 'Make a list public and it shows up here.'}</p>
          <Link to="/lists" className="btn sm">Your lists</Link>
        </div>
      ) : (
        <div className="lb-grid">
          {lists.map((l) => (
            <BrowseCard key={l.id} l={l} onError={setErr} onTag={tag} onStar={(r) => setLists((ls) => ls && ls.map((x) => (x.id === l.id ? { ...x, ...r } : x)))} />
          ))}
        </div>
      )}
      {lists && lists.length > 0 && <Pager info={pageOf(total, page, PER.cards)} onPage={setPage} label="List pages" testId="lists-browse-pager" />}
    </div>
  );
}
