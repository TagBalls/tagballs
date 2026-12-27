import { useId, useState } from 'react';
import { setSettings, useSettings } from '../lib/settings';
import { askGameNotes, gameNotesOn } from '../lib/gameRemind';

const permission = () => (typeof Notification === 'undefined' ? 'none' : Notification.permission);

export function GameNotesToggle({ first, testid = 'game-notes' }: { first?: boolean; testid?: string }) {
  const s = useSettings();
  const on = gameNotesOn(s);
  /* (the browser's answer, read again after asking) */
  const [perm, setPerm] = useState(permission);
  const id = useId();
  /* asking: waiting for the browser's answer; unasked: it answered without a yes or a no */
  const [asking, setAsking] = useState<'' | 'asking' | 'unasked'>('');
  const ask = async () => {
    setAsking('asking');
    await askGameNotes();
    const now = permission();
    setPerm(now);
    setAsking(now === 'default' ? 'unasked' : '');
  };
  const line = perm === 'none' ? 'The title says so; this browser has no notifications.' : perm === 'denied' ? 'Blocked in your browser.' : asking === 'asking' ? 'Allow it in your browser’s address bar.' : asking === 'unasked' ? 'Your browser didn’t ask; allow it in site settings.' : 'When a game is found and this tab is hidden.';
  return (
    <label className={`toggle${first ? ' first' : ''}`} data-testid={testid} htmlFor={id}>
      <span>
        Notify me
        <small>
          {on ? line : 'When a game is found and this tab is hidden.'}
          {on && perm === 'default' && !asking && (
            <>
              {' '}
              <button type="button" className="link" data-testid={`${testid}-allow`} onClick={(e) => { e.preventDefault(); void ask(); }}>Allow notifications</button>
            </>
          )}
        </small>
      </span>
      <input
        id={id}
        type="checkbox"
        checked={on}
        onChange={(e) => {
          setSettings({ gameNotes: e.target.checked });
          /* (turning it on is a click: the browser may ask now, once) */
          if (e.target.checked && perm === 'default') void ask();
        }}
      />
      <i />
    </label>
  );
}
