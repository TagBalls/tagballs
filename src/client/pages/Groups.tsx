import { useMemo, useState } from 'react';
import { usePulse, usePulseNeed } from '../lib/pulse';
import { Link } from '../ui/bits';
import { useGroup } from '../lib/group';
import { GROUP_MAX, groupTitle, type GroupListing, type GroupTotals } from '../../shared/groups';
import { GroupRow, groupStatus, groupWhat } from '../ui/groupList';
import { PagedList } from '../ui/pager';
import { PER } from '../../shared/paging';
import { IconUsers } from '../ui/icons';
import { startGroup } from './Group';
import { MorePanel } from '../ui/morePanel';
import { Spin } from '../ui/loadWait';
import { JoinCode, LobbyCount, groupPathOf } from '../ui/lobbyBits';
import './games.css';

export default function Groups() {
  const group = useGroup();
  /* the list and the counts: on the combined poll, every 5 s while the page is in use (as the Play page's Groups tab) */
  usePulseNeed({ lists: ['groups'], every: 5000 });
  const groups = usePulse<GroupListing[]>('groups') ?? null;
  const total = usePulse<GroupTotals>('groupsTotal');
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const create = async () => {
    setBusy(true);
    setErr('');
    try {
      await startGroup();
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };
  const shown = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    /* (your own group is the card at the top, not a row again) */
    return (groups ?? []).filter((g) => g.code !== group.code && words.every((w) => `${g.name ?? ''} ${g.leader?.name ?? ''} ${g.leader?.user ?? ''} ${groupWhat(g)} ${groupStatus(g)}`.toLowerCase().includes(w)));
  }, [groups, q, group.code]);
  const v = group.view;
  const mine = group.code ? (
    <Link to={`/group/${group.code}`} className="panel games-row games-mine groups-mine-card" data-testid="groups-mine">
      <div className="games-main">
        <b>{v ? groupTitle(v.name, v.members.find((m) => m.id === v.leader)?.name, 'Your group') : 'Your group'}</b>
        <span className="muted small">{v ? `${v.members.length} of ${GROUP_MAX} · ${v.open ? 'Public' : 'Private'}` : 'Your group'}</span>
      </div>
      <span className="btn sm primary" data-testid="groups-go">Go to group</span>
    </Link>
  ) : null;
  return (
    <div className="page games-page friends-page groups-lobby">
      <section className="panel pwf-hero">
        {/* (the game's own picture: a red ball bringing a flag home past blue) */}
        <span className="pwf-art" aria-hidden><img src="/img/plain.svg" alt="" width={480} height={300} loading="lazy" decoding="async" /></span>
        <span className="pwf-mark" aria-hidden><IconUsers size={26} /></span>
        <div className="pwf-copy">
          <h1>Groups</h1>
          {/* (an answer without the total, from a server before it: the listed groups) */}
          <LobbyCount n={total?.groups ?? groups?.length ?? null} players={total?.players ?? (groups ?? []).reduce((s, g) => s + g.size, 0)} one="group" many="groups" none="No groups open right now" testid="groups-count" />
        </div>
        {/* (in a group: your group's card below is the one primary, Go to group) */}
        {!group.code && (
          <button type="button" className="btn primary pwf-go" data-testid="groups-create" disabled={busy} onClick={() => void create()}>
            <IconUsers size={17} />
            Create group
          </button>
        )}
      </section>
      {busy && !err && <p className="lw-line" role="status" data-testid="groups-busy"><Spin />Setting up your group</p>}
      {err && <div className="form-err">{err}</div>}
      {mine}
      <div className="lobby-list-head">
        <h2 className="pwf-h">Open groups</h2>
        <JoinCode label="Group code or link" toPath={groupPathOf} bad="A group code is 6 letters and digits." testid="groups-code" />
      </div>
      {groups === null ? (
        <p className="muted">Loading groups…</p>
      ) : shown.length === 0 ? (
        <div className="panel games-empty" data-testid="groups-empty">
          <b>{groups.length ? 'No groups match.' : 'No open groups to join.'}</b>
        </div>
      ) : (
        <div className="games-list">
          <PagedList items={shown} per={PER.rows} param="gpage" reset={q} keyOf={(g) => g.code} label="Group pages" className="tight" testId="groups-pager" render={(g) => <GroupRow g={g} mine={group.code === g.code} />} />
        </div>
      )}
      <MorePanel id="friends" label="More options" testid="friends-more-options">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search groups or players" aria-label="Search groups" />
      </MorePanel>
    </div>
  );
}
