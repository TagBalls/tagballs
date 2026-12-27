import { useEffect, useState } from 'react';
import { MY_FEEDBACK_STATUS_LABEL, FEEDBACK_TYPE_LABEL, type FeedbackStatus, type MyFeedbackItem } from '../../shared/feedback';
import type { PageInfo } from '../../shared/paging';
import { api } from '../lib/api';
import { openFeedback, useFeedbackForm } from '../lib/feedback';
import { useMe } from '../lib/me';
import { IconChat } from '../ui/icons';
import { Pager, usePage } from '../ui/pager';
import '../ui/feedback.css';

interface Mine { items: MyFeedbackItem[]; total: number; page: number; pages: number; per: number }

const TONE: Record<FeedbackStatus, string> = { new: 'gray', seen: 'blue', planned: 'gold', fixed: 'green', wontfix: 'red' };
const day = (t: number) => new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });

export default function MyFeedback() {
  const me = useMe();
  const [page, setPage] = usePage();
  const [data, setData] = useState<Mine | null>(null);
  const [err, setErr] = useState('');
  /* the Feedback form closing (maybe after a send from here): look again */
  const formOpen = !!useFeedbackForm();
  useEffect(() => {
    if (!me || formOpen) return;
    setErr('');
    api<Mine>(`/feedback/mine${page > 1 ? `?page=${page}` : ''}`, { fresh: true }).then(setData).catch((e) => setErr((e as Error).message));
  }, [me?.id, page, formOpen]);

  if (me === undefined) return <div className="page narrow"><div className="skel" style={{ height: 320 }} /></div>;
  if (!me) {
    return (
      <div className="page narrow center-page">
        <div className="panel empty" style={{ width: '100%', maxWidth: 460 }}>
          <span className="empty-ico"><IconChat size={26} /></span>
          {/* (guests can send: that is the page's one action for them; sign in to see replies, sweep SW-23) */}
          <h3>Feedback</h3>
          <p>Send a bug or an idea. Sign in to see replies.</p>
          <button type="button" className="btn primary sm" data-testid="myfb-guest-send" onClick={() => void openFeedback()}>Send feedback</button>
        </div>
      </div>
    );
  }
  const info: PageInfo | null = data ? { page: data.page, pages: data.pages, per: data.per, total: data.total, from: (data.page - 1) * data.per, to: (data.page - 1) * data.per + data.items.length } : null;
  return (
    <div className="page narrow myfb-page">
      <header className="page-head">
        <div>
          <h1>Your feedback</h1>
          <p className="muted">What you sent, and where it is.</p>
        </div>
        <button className="btn sm" onClick={() => void openFeedback()}>Send feedback</button>
      </header>
      {err && <p className="form-err">{err}</p>}
      {!data && !err && <div className="skel" style={{ height: 240 }} />}
      {data && !data.items.length && (
        <div className="panel empty">
          <span className="empty-ico"><IconChat size={26} /></span>
          <p>Nothing sent yet.</p>
        </div>
      )}
      {data && data.items.length > 0 && (
        <ul className="myfb-list" data-testid="myfb-list">
          {data.items.map((it) => (
            <li key={it.id} className="panel myfb-item" data-testid="myfb-item">
              <div className="myfb-top">
                <span className="myfb-type">{FEEDBACK_TYPE_LABEL[it.type]}</span>
                <time className="muted small" dateTime={new Date(it.at).toISOString()}>{day(it.at)}</time>
                {it.clip && <span className="muted small">With a clip</span>}
                <span className={`pill ${TONE[it.status]} myfb-status`} data-testid="myfb-status">{MY_FEEDBACK_STATUS_LABEL[it.status]}</span>
              </div>
              <p className="myfb-text">{it.text}</p>
              {it.reply && (
                <div className="myfb-reply">
                  <b>Reply</b>
                  <span>{it.reply}</span>
                  {it.repliedAt && <time className="muted small">{day(it.repliedAt)}</time>}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {info && <Pager info={info} onPage={(n) => { setPage(n); scrollTo({ top: 0 }); }} label="Feedback pages" testId="myfb-pager" />}
    </div>
  );
}
