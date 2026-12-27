/* /setup/<id>: a saved custom game setup's link (server/groups.ts GroupConfig, saved from a group page). Shows what's
 in it, and either opens a new group with it or, for the leader or a co-leader of the group you're in, loads it there. */
import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { navigate } from '../lib/router';
import { groupAction, makeGroup, useGroup } from '../lib/group';
import { BUILTIN_BY_ID, QUEUE_LABEL, queueOf } from '../../shared/maps';
import { groupTitle, type GroupConfig } from '../../shared/groups';
import { queueSettingsText } from '../../shared/mapQueue';
import { hasCustomRules } from '../../shared/rules';
import { Link } from '../ui/bits';
import { IconGear, IconUsers } from '../ui/icons';
import './group.css';
import '../ui/groupExtras.css';

export default function Setup({ id }: { id: string }) {
  const g = useGroup();
  const [cfg, setCfg] = useState<GroupConfig | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api<{ config: GroupConfig }>(`/groups/configs/${id}`).then((r) => setCfg(r.config)).catch((e) => setErr((e as Error).message));
  }, [id]);
  const view = g.view;
  const you = view?.members.find((m) => m.id === view.you);
  const runs = !!view && (view.leader === view.you || !!view.admin || !!you?.co);
  const go = async (fn: () => Promise<string>) => {
    setBusy(true);
    setErr('');
    try {
      navigate(`/group/${await fn()}`);
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };
  if (!cfg) {
    return (
      <div className="page narrow center-page">
        <div className="panel empty grp-empty">
          <span className="empty-ico"><IconGear size={26} /></span>
          <h3>Setup</h3>
          {err ? <p>{err}</p> : <div className="skel" style={{ height: 60 }} />}
          {err && <Link to="/" className="btn sm">Home</Link>}
        </div>
      </div>
    );
  }
  const p = cfg.priv;
  const def = BUILTIN_BY_ID[p.mapId];
  const rows: [string, string][] = [
    ['Map', def?.name ?? 'Published map'],
    ['Mode', def ? QUEUE_LABEL[queueOf(def)] : ''],
    ['Time', `${p.timeLimitMin} min`],
    ['Win at', p.capLimit ? `${p.capLimit} caps` : 'No limit'],
    ['Teams', `${p.teamSize} v ${p.teamSize}`],
    ['Rules', hasCustomRules(p.rules) ? 'Changed' : 'Standard'],
    ...(p.minPing ? [['Minimum ping', `${p.minPing} ms`] as [string, string]] : []),
    ...(p.queue?.maps.length ? [['Map queue', `${p.queue.maps.length} maps${p.queue.loop ? ', loop' : ''}`] as [string, string]] : []),
  ].filter(([, v]) => v) as [string, string][];
  return (
    <div className="page narrow center-page">
      <div className="panel grp-setup-page">
        <span className="eyebrow">Custom game setup</span>
        <h1>{cfg.name}</h1>
        {cfg.by && <span className="muted small">Saved by <Link to={`/u/${encodeURIComponent(cfg.by)}`}>{cfg.by}</Link></span>}
        <dl className="grp-setup-facts">
          {rows.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
        {p.queue?.maps.length ? (
          <ol className="grp-setup-queue">
            {p.queue.maps.slice(0, 12).map((m, i) => (
              <li key={`${i}:${m.mapId}`}>
                <b>{m.name}</b>
                {m.settings && <span>{queueSettingsText(m.settings)}</span>}
              </li>
            ))}
          </ol>
        ) : null}
        {err && <p className="err small">{err}</p>}
        <div className="grp-row">
          {runs && view && (
            <button className="btn primary" disabled={busy} onClick={() => void go(async () => (await groupAction('config', { op: 'load', id }), view.code))}>
              Use in {groupTitle(view.name, view.members.find((m) => m.id === view.leader)?.name)}
            </button>
          )}
          <button className={`btn${runs ? '' : ' primary'}`} disabled={busy} onClick={() => void go(() => makeGroup({ config: id }))}>
            <IconUsers size={15} />Open a group with it
          </button>
        </div>
      </div>
    </div>
  );
}
