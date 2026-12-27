import { useOnline } from '../lib/net';
import { useSyncStatus } from '../lib/offlineDrafts';
import { Link } from './bits';
import { IconBrush, IconCube, IconFlag, IconWifi } from './icons';
import { lazyPart } from './lazyPart';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function NavOffline() {
  const online = useOnline();
  const st = useSyncStatus();
  if (online && !st.syncing) return null;
  return (
    <span className={`nav-offline${online ? ' syncing' : ''}`} role="status" data-testid="nav-offline" data-tip={online ? 'Sending what you saved offline' : 'No connection. The editor, the sandbox and the tutorial still work.'}>
      <IconWifi size={15} />
      <span>{online ? `Syncing ${plural(st.total - st.done, 'draft')}` : 'Offline'}</span>
    </span>
  );
}

/* what a server-only page is, for the note */
type What = 'play' | 'store' | 'league' | 'chat' | 'ranked' | 'maps' | 'page';
export function offlineWhat(path: string): What {
  if (path === '/play' || path === '/watch' || path.startsWith('/g/') || path.startsWith('/h/') || path === '/games' || path === '/wait') return 'play';
  if (path === '/store' || path === '/season') return 'store';
  if (path === '/league' || path.startsWith('/league/')) return 'league';
  if (path.startsWith('/messages') || path === '/friends' || path.startsWith('/group/')) return 'chat';
  if (path === '/leaders' || path.startsWith('/records/') || path === '/daily' || path === '/cups') return 'ranked';
  if (path === '/maps' || path === '/maps/mine' || path.startsWith('/map/') || path.startsWith('/lists')) return 'maps';
  return 'page';
}
const NOTE: Record<What, string> = {
  play: 'Online games need a connection.',
  store: 'The store needs a connection.',
  league: 'Bot League entries need a connection.',
  chat: 'Chat and friends need a connection.',
  ranked: 'Ranked, records and cups need a connection. Games played offline don’t count for them.',
  maps: 'The map list needs a connection.',
  page: 'This page needs a connection.',
};
/* pages that work with no connection; everything else gets the note */
export function worksOffline(path: string, myName?: string | null): boolean {
  if (['/', '/editor', '/sandbox', '/tutorial', '/learn', '/learn/bot-league', '/minis', '/settings', '/replays', '/updates', '/about', '/download'].includes(path)) return true;
  
  if (path === '/wiki' || path.startsWith('/wiki/') || /^\/replays\/[\w-]+$/.test(path)) return true;
  /* the devblog: text and pictures, nothing live */
  if (path === '/devblog' || path.startsWith('/devblog/')) return true;
  return !!myName && path === `/u/${encodeURIComponent(myName)}`;
}

/* (a file that can't load with no connection: no list) */
const OfflineMapList = lazyPart(() => import('./offline').then((m) => m.OfflineMapList, () => () => null));

export function OfflineNote({ path }: { path: string }) {
  const what = offlineWhat(path);
  return (
    <div className="page narrow center-page">
      <div className="panel offline-note" data-testid="offline-note">
        <span className="offline-ico"><IconWifi size={26} /></span>
        <h1>You’re offline</h1>
        <p className="muted">{NOTE[what]} It’s back when you are.</p>
        <div className="actions">
          <Link to="/sandbox" className="btn primary"><IconCube size={15} />Sandbox</Link>
          <Link to="/editor" className="btn"><IconBrush size={15} />Editor</Link>
          <Link to="/learn" className="btn"><IconFlag size={15} />How to play</Link>
        </div>
        {what === 'maps' && <OfflineMapList />}
      </div>
    </div>
  );
}
