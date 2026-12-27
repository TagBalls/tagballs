/* Settings > Notifications (while shared/remindersLive.ts is on): desktop notifications, Web Push for this browser,
   and a switch per kind of reminder (server/reminders.ts reads them from the account's settings). */
import { useEffect, useState } from 'react';
import { setSettings, useSettings, type Settings } from '../lib/settings';
import { useMe } from '../lib/me';
import { DesktopNotesToggle } from './Bell';

import { GameNotesToggle } from './gameNotes';
import { Link } from './bits';
import { currentPush, disablePush, enablePush, pushKey, pushSupported } from '../lib/reminders';
import { LIMITS, REMIND_KINDS, REMIND_LABEL, REMIND_SETTING, REMIND_TIP, remindOn } from '../../shared/reminders';

type ToggleT = (p: { label: string; value: boolean; set: (v: boolean) => void; first?: boolean; hint?: string; tip?: string; note?: string; disabled?: boolean }) => JSX.Element;

export function NotifySettings({ Toggle }: { Toggle: ToggleT }) {
  const s = useSettings();
  const me = useMe();
  return (
    <>
      <section className="panel set-card" data-testid="notify-settings">
        <div className="set-head"><h2>Notifications</h2></div>
        <DesktopNotesToggle first />
        {/* (a game found while the tab is away: lib/gameRemind.ts) */}
        <GameNotesToggle testid="settings-game-notes" />
        {me && <PushToggle Toggle={Toggle} />}
        {/* forum posts in threads you follow, replies to your posts and @ mentions (server/forumHome.ts) */}
        {me && <Toggle label="Forum replies" tip="Replies in threads you follow, to your posts, and @ mentions." value={s.forumNotes !== false} set={(v) => setSettings({ forumNotes: v })} />}
      </section>
      { }
      
      <section className="panel set-card" data-testid="remind-settings">
        <div className="set-head"><h2>Reminders</h2></div>
        {me ? (
          <>
            {REMIND_KINDS.map((k, i) => (
              <Toggle key={k} first={i === 0} label={REMIND_LABEL[k]} tip={REMIND_TIP[k]} value={remindOn(s as unknown as Record<string, unknown>, k)} set={(v) => setSettings({ [REMIND_SETTING[k]]: v } as Partial<Settings>)} />
            ))}
            <p className="muted small" style={{ margin: 0 }}>None from {LIMITS.quietFrom - 12} pm to {LIMITS.quietTo} am your time, and at most {LIMITS.perDay} a day.</p>
          </>
        ) : (
          <p className="muted small" style={{ margin: 0 }}><Link to="/account">Sign in</Link> for reminders before your league days and cups.</p>
        )}
      </section>
    </>
  );
}

/* Web Push for this browser: shown once the server has a key and the site runs with its service worker */
function PushToggle({ Toggle }: { Toggle: ToggleT }) {
  const [key, setKey] = useState<string | null | undefined>(undefined);
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => {
    void pushKey().then(setKey);
    void currentPush().then((p) => setOn(!!p));
  }, []);
  if (!key || !pushSupported()) return null;
  return (
    <Toggle
      label="Push notifications"
      tip="Reminders on this device, even with the site closed"
      note={err || undefined}
      value={on}
      disabled={busy}
      set={async (v) => {
        setBusy(true);
        setErr('');
        if (v) {
          const e = await enablePush();
          setOn(!e);
          if (e) setErr(e);
        } else {
          await disablePush();
          setOn(false);
        }
        setBusy(false);
      }}
    />
  );
}
