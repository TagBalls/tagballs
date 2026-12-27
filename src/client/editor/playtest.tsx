/* Group playtests from the editor (server side: src/server/cowork.ts, Room.playtestPush). The maker opens a private
 room from the draft with the map's own settings (MapDef.game) and invites people by link: a viewer link (watch the
 editor live, play in the playtest) or an editor link (also edit). The maker and editors bring everyone into the game
 and back to the editor, and push the latest draft into the running game (keeping the score or not). The game shows over
 the editor, which stays mounted underneath (like Play here), so coming back finds the same view. Nothing is
 published: the room plays a copy of the draft. Live edit (L, editor/liveEdit.tsx): an editor in the game changes the
 map from the overlay and each change is pushed live (cowork ptPush live: the balls stay where they are). */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { validateMap, type MapDef } from '../../shared/map';
import { createPortal } from 'react-dom';
import Play from '../pages/Play';
import { IconCheck, IconCopy, IconPencil, IconPlay, IconX } from '../ui/icons';
import { inviteUrl, type Collab, type CollabKeys, type CollabRole, type Peer, type Playtest } from './collab';
import * as I from './icons';
import { LIVE_KEY, gameHasKey } from './liveKey';
import type { LiveHost } from './liveEdit';
import { lazyPart } from '../ui/lazyPart';
/* Live edit loads when it first opens (it brings the Free objects tool: editor/toolLoad.ts); its styles stay here */
const LiveEdit = lazyPart(() => import('./liveEdit').then((m) => m.LiveEdit));
import './liveEdit.css';
import './itemPadEdit.css';
import { getSettings } from '../lib/settings';
import './playHere.css';
import './playtest.css';
import { Spin } from '../ui/loadWait';
import { confirmUi } from '../ui/confirmUi';

const ROLE_NAME: Record<CollabRole, string> = { owner: 'Maker', editor: 'Editor', viewer: 'Viewer' };
/* hover tips (editorTips.tsx) */
const PUSH_TIP = 'Puts the latest draft into the running game now.';
const KEEP_TIP = 'On: pushing changes carries on the score, stats and clock. Off: the game starts fresh on the new draft.';

function CopyRow({ label, note, url, testid }: { label: string; note: string; url: string; testid: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className="pt-link">
      <span className="pt-link-k"><b>{label}</b><small className="muted">{note}</small></span>
      <input readOnly value={url} onFocus={(e) => e.target.select()} aria-label={`${label} link`} data-testid={`${testid}-url`} data-tip={`Send this link to invite someone: ${note.toLowerCase()}.`} />
      <button className="btn sm" data-testid={testid} data-tip={`Copies the ${label.toLowerCase()} to send to someone.`} onClick={() => void navigator.clipboard?.writeText(url).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); }, () => {})}>
        {done ? <IconCheck size={14} /> : <IconCopy size={14} />}{done ? 'Copied' : 'Copy'}
      </button>
    </div>
  );
}

export function PlaytestPanel(props: {
  collab: Collab;
  role: CollabRole | null;
  pt: Playtest | null;
  peers: Peer[];
  keys: CollabKeys | null;
  /* your name, or null for a guest */
  myName: string | null;
  /* the draft has changes the game doesn't have yet */
  behind: boolean;
  busy: boolean;
  keep: boolean;
  setKeep: (v: boolean) => void;
  onStart: () => void;
  onBringIn: () => void;
  onJoin: () => void;
  onPeople?: () => void;
}) {
  const { collab, role, pt, peers, keys } = props;
  const runs = role === 'owner' || role === 'editor';
  const owner = role === 'owner';
  const manage = owner && !!collab.code;
  return (
    <div className="pt-panel" data-testid="playtest-panel">
      <h2>Playtest with people</h2>
      <p className="muted small">Everyone plays the draft as it is now. Nothing is published.</p>

      {collab.code && (
        <section className="pt-sec">
          <h3>Invite</h3>
          {owner && keys ? (
            <>
              <CopyRow label="Viewer link" note="Watch the editor, play the game" url={inviteUrl(collab.code, keys.view)} testid="pt-view-link" />
              <CopyRow label="Editor link" note="Also edit the map" url={inviteUrl(collab.code, keys.edit)} testid="pt-edit-link" />
              <button className="link small" data-tip="Makes new viewer and editor links. The old ones stop letting new people in; people already here stay." onClick={async () => { if (await confirmUi('Make new links? The old ones stop letting new people in.')) collab.relink(); }}>New links</button>
            </>
          ) : (
            <p className="muted small">Ask the map’s maker for a link.</p>
          )}
        </section>
      )}
      {!collab.code && props.onPeople && (
        <section className="pt-sec">
          <h3>Invite</h3>
          <p className="muted small">People on this map join from their bell or My maps.</p>
          <button className="btn sm" data-tip="Opens who this map is shared with, to add people." onClick={props.onPeople}><I.IShare size={14} />People</button>
        </section>
      )}

      <section className="pt-sec">
        <h3>People</h3>
        <ul className="tbe-share-list pt-people" data-testid="pt-people">
          <li>
            <i className="pt-dot" style={{ background: '#ffffff' }} />
            <span className="tbe-share-who"><b>{props.myName ? `${props.myName} (you)` : 'You'}</b></span>
            <span className="pill gray">{ROLE_NAME[role ?? 'editor']}</span>
          </li>
          {peers.map((p) => (
            <li key={p.id} data-peer={p.name}>
              <i className="pt-dot" style={{ background: p.color }} />
              <span className="tbe-share-who"><b>{p.name}</b></span>
              {manage && p.role !== 'owner' ? (
                <>
                  <select value={p.role ?? 'editor'} aria-label={`Role for ${p.name}`} data-testid="pt-role" data-tip="Editor: can change the map and run the game. Viewer: watches the editor and plays." onChange={(e) => collab.setMemberRole(p.id, e.target.value as 'editor' | 'viewer')}>
                    <option value="editor">Editor</option>
                    <option value="viewer">Viewer</option>
                  </select>
                  <button className="tbe-ibtn" data-tip="Puts them out of this session." aria-label={`Remove ${p.name}`} data-testid="pt-remove" onClick={async () => { if (await confirmUi(`Remove ${p.name} from this session?`, { ok: 'Remove', danger: true })) collab.removeMember(p.id); }}><IconX size={15} /></button>
                </>
              ) : (
                <span className="pill gray">{ROLE_NAME[p.role ?? 'editor']}</span>
              )}
            </li>
          ))}
        </ul>
        {!peers.length && <p className="muted small">Nobody else yet.</p>}
      </section>

      <section className="pt-sec">
        <h3>Game</h3>
        {!pt ? (
          runs ? (
            <button className="btn primary" data-testid="pt-start" disabled={props.busy} data-tip="Opens a private room playing the draft as it is now, with the map's own settings. Nothing is published." onClick={props.onStart}>{props.busy ? <><Spin />Setting up the room</> : <><IconPlay size={14} />Open the game</>}</button>
          ) : (
            <p className="muted small">The maker hasn’t opened a game yet.</p>
          )
        ) : (
          <>
            <p className="small pt-state" data-testid="pt-state">
              {pt.in ? 'Everyone’s in the game.' : 'Game ready.'}
              {props.behind && <span className="pt-behind"> Changes not in the game yet.</span>}
            </p>
            <div className="pt-actions">
              {runs && <button className="btn primary" data-testid="pt-bring-in" disabled={props.busy} data-tip="Takes everyone in the session into the game, with the latest draft." onClick={props.onBringIn}><IconPlay size={14} />Bring everyone in</button>}
              <button className="btn" data-testid="pt-join" data-tip="Joins the game yourself; nobody else is moved." onClick={props.onJoin}>Join game</button>
              {runs && (
                <>
                  <button className="btn" data-testid="pt-push" disabled={props.busy} data-tip={PUSH_TIP} onClick={() => collab.playtestPush(props.keep)}>Push changes</button>
                  <label className="check small" data-tip={KEEP_TIP}><input type="checkbox" checked={props.keep} onChange={(e) => props.setKeep(e.target.checked)} /> Keep score</label>
                  <button className="btn ghost sm" data-testid="pt-end" data-tip="Ends the playtest for everyone. The draft stays as it is." onClick={() => collab.playtestEnd()}>End playtest</button>
                </>
              )}
            </div>
          </>
        )}
      </section>
    </div>
  );
}

/* The game over the editor while you're in the playtest, with its strip in the top bar. Editors bring everyone back
   and push changes from it; anyone can step out on their own. */
export function PlaytestStage(props: {
  code: string;
  top: HTMLElement | null;
  runs: boolean;
  behind: boolean;
  keep: boolean;
  setKeep: (v: boolean) => void;
  busy: boolean;
  onBackAll: () => void;
  onLeave: () => void;
  onPush: () => void;
  /* live edit, for the maker and editors: the editor's map now, and its live push */
  live?: LiveHost | null;
  def?: MapDef;
  onLivePush?: () => void;
}) {
  const { top } = props;
  const live = props.runs ? props.live ?? null : null;
  const [editing, setEditing] = useState(false);
  const liveOn = useRef(!!live);
  liveOn.current = !!live;
  const renderer = useRef<{ toWorld(x: number, y: number): { x: number; y: number } } | null>(null);
  /* L opens and closes the overlay (unless the game has it bound; never while typing) */
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.code !== LIVE_KEY || e.repeat || e.metaKey || e.ctrlKey || e.altKey || !liveOn.current) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) return;
      if (gameHasKey(getSettings().keys, e.code)) return;
      e.preventDefault();
      setEditing((v) => !v);
    };
    window.addEventListener('keydown', down);
    return () => window.removeEventListener('keydown', down);
  }, []);
  /* changes made while the overlay is open go into the game live, at most every 300 ms (after the op itself); a map
     the session would refuse (the same checks as Push changes) waits, and the overlay says why */
  const [problem, setProblem] = useState('');
  const pushRef = useRef(props.onLivePush);
  pushRef.current = props.onLivePush;
  const seen = useRef(props.def);
  const lastPush = useRef(0);
  useEffect(() => {
    if (props.def === seen.current) return;
    seen.current = props.def;
    if (!editing) return;
    const t = window.setTimeout(() => {
      lastPush.current = performance.now();
      const errs = seen.current ? validateMap(seen.current) : [];
      setProblem(errs[0] ?? '');
      if (!errs.length) pushRef.current?.();
    }, Math.max(60, 300 - (performance.now() - lastPush.current)));
    return () => clearTimeout(t);
  }, [props.def, editing]);
  const [y, setY] = useState(() => (top ? top.offsetTop + top.offsetHeight : 0));
  useLayoutEffect(() => {
    if (!top) return;
    const fit = () => setY(top.offsetTop + top.offsetHeight);
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(top);
    return () => ro.disconnect();
  }, [top]);
  const strip = (
    <div className="ph-strip pt-strip" data-testid="pt-strip">
      <span className="ph-live"><i aria-hidden />Playtest</span>
      {props.runs ? (
        <>
          <button className="btn sm primary" data-testid="pt-back-all" data-tip="Brings everyone back to the editor. The game stays open to come back to." onClick={props.onBackAll}><IconPencil size={14} /><span className="ph-lbl">Back to editor</span></button>
          <button className={`btn sm${props.behind ? ' on' : ''}`} data-testid="pt-push-strip" disabled={props.busy} data-tip={props.behind ? `The draft has changes the game doesn’t. ${PUSH_TIP}` : `The game has the latest draft. ${PUSH_TIP}`} onClick={props.onPush}>
            <span className="ph-lbl">Push changes</span>{props.behind && <i className="pt-new" aria-label="changes waiting" />}
          </button>
          <label className="check small pt-keep" data-tip={KEEP_TIP}><input type="checkbox" checked={props.keep} onChange={(e) => props.setKeep(e.target.checked)} /> <span className="ph-lbl">Keep score</span></label>
          {live && (
            <button className={`btn sm${editing ? ' le-on' : ' ghost'}`} data-testid="pt-live" aria-pressed={editing} aria-label="Live edit" data-tip="Edit while you play · L" onClick={() => setEditing(!editing)}>
              <I.IPaint size={15} /><span className="ph-lbl">Edit</span>
            </button>
          )}
          <button className="btn sm ghost" data-testid="pt-leave" data-tip="Takes only you back to the editor; everyone else keeps playing." onClick={props.onLeave}>Just me out</button>
        </>
      ) : (
        <button className="btn sm primary" data-testid="pt-leave" data-tip="Takes you back to the editor; the others keep playing." onClick={props.onLeave}><IconPencil size={14} /><span className="ph-lbl">Back to the editor</span></button>
      )}
    </div>
  );
  return (
    <>
      {top && createPortal(strip, top)}
      <div className="ph-stage" style={{ top: y }} data-testid="pt-stage">
        <Play key={props.code} code={props.code} onExit={props.onLeave} onRenderer={(r) => (renderer.current = r)}>
          {editing && live && <LiveEdit host={live} world={() => (renderer.current ? (x, y) => renderer.current!.toWorld(x, y) : null)} onClose={() => setEditing(false)} problem={problem} />}
        </Play>
      </div>
    </>
  );
}
