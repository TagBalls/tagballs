import { useState } from 'react';
import { CALL_MAX, CALL_MSG } from '../../shared/calls';
import { addToCall, callTitle, callNames as names, leaveCall, startCall, useCall, type CallState } from '../game/callStore';
import { useCallsShown } from './callButton';
import { personWord } from '../game/callRules';
import { openCard, useFriends } from '../lib/social';
import { setVoiceMutedName, voiceMutedName, useVoiceSettings } from '../lib/voiceSettings';
import { Clean } from '../lib/cleanText';
import { IconPhone } from './icons';
import './callSection.css';

/* friends you could ring into this call: not in it, at most CALL_MAX in all */
function AddFriends({ c, onDone }: { c: CallState; onDone: () => void }) {
  const data = useFriends();
  const [pick, setPick] = useState<string[]>([]);
  const [err, setErr] = useState('');
  const inIt = new Set(c.members.map((m) => m.name.toLowerCase()));
  const list = (data?.friends ?? []).filter((f) => !inIt.has(f.name.toLowerCase()));
  const room = CALL_MAX - c.members.length;
  if (!list.length) return <p className="csec-empty muted small">No friends to add</p>;
  return (
    <div className="csec-add" data-testid="call-add">
      <ul>
        {list.slice(0, 50).map((f) => {
          const on = pick.includes(f.name);
          return (
            <li key={f.name}>
              <label className={`voice-menu-opt${on ? ' on' : ''}`}>
                <input type="checkbox" checked={on} disabled={!on && pick.length >= room} onChange={() => setPick((p) => (on ? p.filter((x) => x !== f.name) : [...p, f.name]))} />
                <span><Clean name text={f.displayName || f.name} /></span>
              </label>
            </li>
          );
        })}
      </ul>
      {err && <small className="form-err">{err}</small>}
      <button type="button" className="btn sm primary" data-testid="call-add-go" disabled={!pick.length} onClick={() => void addToCall(pick).then((e) => (e ? setErr(e) : onDone()))}>Call</button>
    </div>
  );
}

export function CallSection() {
  const c = useCall();
  useVoiceSettings();
  const [adding, setAdding] = useState(false);
  if (!c.id) return null;
  const full = c.members.length >= CALL_MAX;
  return (
    <section className="csec-sec" aria-label="Call" data-testid="call-section" data-phase={c.phase}>
      <div className="csec-sec-head">
        <IconPhone size={14} />
        <b><Clean text={callTitle(c)} /></b>
      </div>
      <ul className="csec-people">
        {c.members.map((p) => {
          const word = personWord(p);
          const muted = p.link !== 'self' && voiceMutedName(p.name);
          return (
            <li key={p.id} className={`csec-person${p.speaking ? ' talking' : ''}${p.state === 'ringing' ? ' ringing' : ''}`} data-testid="call-person" data-name={p.name} data-word={word}>
              <b className="vp-av c-call" aria-hidden>{(p.name[0] ?? '?').toUpperCase()}</b>
              {p.link === 'self' ? (
                <span className="vp-name">You</span>
              ) : (
                <button type="button" className="vp-name csec-name" onClick={(e) => openCard({ user: p.name, name: p.name }, e)}><Clean name text={p.name} /></button>
              )}
              {word && p.link !== 'self' && <small className="csec-word">{word}</small>}
              {p.link !== 'self' && p.state === 'in' && (
                <button type="button" className={`vp-mute${muted ? ' on' : ''}`} aria-pressed={muted} data-testid="call-mute" onClick={() => setVoiceMutedName(p.name, !muted)}>{muted ? 'Unmute' : 'Mute'}</button>
              )}
            </li>
          );
        })}
      </ul>
      {!c.tx && c.why && <small className="voice-err">{c.why}</small>}
      {c.ro && <small className="csec-ro" data-testid="call-relay-off">{CALL_MSG.relayOff}</small>}
      {adding ? (
        <AddFriends c={c} onDone={() => setAdding(false)} />
      ) : (
        <div className="csec-sec-acts">
          {!full && <button type="button" className="btn sm ghost" data-testid="call-add-open" onClick={() => setAdding(true)}>Add friends</button>}
          <button type="button" className="btn sm ghost danger" data-testid="call-leave" onClick={() => void leaveCall()}>Leave</button>
        </div>
      )}
    </section>
  );
}

/* Call for a chat with a few friends (ui/friendChat.tsx): everyone in it, only when each is your friend (the "who can
   be called" rule, design section 2) and they fit in one call; Add to call for those not in yours yet */
export function CallFriendsButton({ names: who }: { names: string[] }) {
  const c = useCall();
  const shown = useCallsShown();
  const data = useFriends();
  const [err, setErr] = useState('');
  const [sent, setSent] = useState(false);
  const friends = new Set((data?.friends ?? []).map((f) => f.name.toLowerCase()));
  const inIt = new Set(c.members.map((m) => m.name.toLowerCase()));
  const left = who.filter((n) => !inIt.has(n.toLowerCase()));
  if (!shown || !who.length || who.length >= CALL_MAX || !who.every((n) => friends.has(n.toLowerCase())) || !left.length) return null;
  const add = !!c.id;
  return (
    <>
      <button
        type="button"
        className="btn sm ghost fc-call"
        data-testid="fchat-call"
        aria-label={`${add ? 'Add to call' : 'Call'} ${names(left)}`}
        title={`${add ? 'Add to call' : 'Call'} ${names(left)}`}
        disabled={sent}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          setSent(true);
          void (add ? addToCall(left) : startCall(left)).then((e) => {
            setSent(false);
            if (e) setErr(e);
          });
        }}
      >
        <IconPhone size={14} />
        <span>{add ? 'Add to call' : 'Call'}</span>
      </button>
      {err && <span className="form-err">{err}</span>}
    </>
  );
}
