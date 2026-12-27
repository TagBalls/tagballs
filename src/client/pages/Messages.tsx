/* /messages and /messages/<name>: conversations beside the open thread (one at a time on phones). Both page on the
   server: conversations ?cvpage=, the open thread ?tpage= (page 1 its newest messages). */
import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { useMe } from '../lib/me';
import { navigate } from '../lib/router';
import { useSocial } from '../lib/social';
import { Link } from '../ui/bits';
import { Avatar, IconMessage, Thread, shown } from '../ui/social';
import type { Conversation } from '../../shared/social';
import { Clean } from '../lib/cleanText';
import { Pager, usePage } from '../ui/pager';
import { PER, pageOf, type PageInfo } from '../../shared/paging';
import './messages.css';

const ago = (t: number) => {
  const s = (Date.now() - t) / 1000;
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)}d`;
  return new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' });
};

export default function Messages({ name }: { name?: string }) {
  const me = useMe();
  const { poll } = useSocial();
  const [list, setList] = useState<Conversation[] | null>(null);
  const [info, setInfo] = useState<PageInfo | null>(null);
  const [err, setErr] = useState('');
  const [page, setPage] = usePage({ param: 'cvpage' });
  const load = () =>
    api<{ conversations: Conversation[]; total?: number; page?: number; per?: number }>(`/messages?page=${page}`)
      .then((r) => (setList(r.conversations), setInfo(pageOf(r.total ?? r.conversations.length, r.page ?? 1, r.per ?? PER.rows))))
      .catch((e) => setErr(e.message));
  /* the list follows the poll: new messages and reads change it */
  useEffect(() => {
    if (me) void load();
  }, [me?.id, poll?.unread, name, page]);
  /* opening a conversation keeps the list's page */
  const keep = page > 1 ? `?cvpage=${page}` : '';

  if (me === undefined) return <div className="page narrow"><div className="skel" style={{ height: 420 }} /></div>;
  if (!me) {
    return (
      <div className="page narrow center-page">
        <div className="panel empty" style={{ width: '100%', maxWidth: 460 }}>
          <span className="empty-ico"><IconMessage size={26} /></span>
          <h3>Messages</h3>
          <p>Sign in to message friends.</p>
          <Link to="/account" className="btn primary sm">Sign in</Link>
        </div>
      </div>
    );
  }
  const open = name?.toLowerCase();
  if (!name && list && list.length === 0 && !err) {
    return (
      <div className="page narrow dm-page">
        <div className="page-head dm-head">
          <h1>Messages</h1>
        </div>
        <p className="dm-empty" data-testid="dm-empty">
          No messages yet.
          <Link to="/friends" className="btn sm primary"><IconMessage size={14} />Message a friend</Link>
        </p>
      </div>
    );
  }
  return (
    <div className={`page dm-page${name ? ' has-thread' : ''}`}>
      <div className="page-head dm-head">
        <div>
          <h1>Messages</h1>
        </div>
        <Link to="/friends" className="btn sm ghost">Friends</Link>
      </div>
      <div className="dm-grid">
        <aside className="panel dm-list">
          {err && <p className="form-err">{err}</p>}
          {!list ? (
            <div className="skel" style={{ height: 160, margin: 8 }} />
          ) : list.length === 0 ? (
            <div className="dm-none muted">No messages yet.</div>
          ) : (
            <>
            {list.map((c) => (
              <Link key={c.name} to={`/messages/${encodeURIComponent(c.name)}${keep}`} className={`dm-conv${c.name.toLowerCase() === open ? ' on' : ''}${c.unread ? ' unread' : ''}`}>
                <Avatar u={c} />
                <span className="dm-conv-text">
                  <span className="dm-conv-top">
                    <b>{shown(c)}</b>
                    <span className="muted">{ago(c.last.at)}</span>
                  </span>
                  { }
                  <span className="dm-conv-bot">
                    <span className="dm-conv-last">{c.last.mine ? 'You: ' : ''}{c.last.deleted ? <i>Message deleted</i> : c.last.invite ? 'Game invite' : <Clean text={c.last.text} />}</span>
                    {c.unread > 0 && <span className="count-badge">{c.unread}</span>}
                  </span>
                </span>
              </Link>
            ))}
            {info && <Pager info={info} onPage={setPage} label="Conversation pages" className="tight" testId="dm-conv-pager" />}
            </>
          )}
        </aside>
        <section className="panel dm-thread">
          {name ? (
            <Thread key={name} name={name} param="tpage" onBack={() => navigate(`/messages${keep}`)} />
          ) : (
            <div className="dm-pick muted">
              <IconMessage size={28} />
              <span>Pick a conversation</span>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
