/* One line under the nav for the signed-in account (server/privacy.ts): a requested deletion, when it happens, and
   "Keep my account" (DELETE_UNDO_LIVE). */
import { useState } from 'react';
import { api } from '../lib/api';
import { refreshMe, useMe } from '../lib/me';
import { useLocation } from '../lib/router';
import { isGamePath } from '../lib/social';
import './privacy.css';
import { t } from '../../i18n/t/account';

export const deleteDay = (at: number) => new Date(at).toLocaleDateString(undefined, { month: 'long', day: 'numeric' });

export function AccountAsk() {
  const me = useMe();
  const path = useLocation();
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  /* after Keep: what happened to Plus the deletion had set to end (server/store.ts resumeSubsAfterUndo) */
  const [kept, setKept] = useState('');
  if (kept && me && !((me.deleteAt ?? 0) > 0)) return (
    <div className="account-ask" role="status" data-testid="delete-kept">
      <span>{kept}</span>
      <button className="btn sm" onClick={() => setKept('')}>OK</button>
    </div>
  );
  if (!me || isGamePath(path) || !((me.deleteAt ?? 0) > 0)) return null;
  const keep = async () => {
    setBusy(true);
    setErr('');
    try {
      const r = await api<{ plus?: string }>('/me/keep', { method: 'POST' });
      if (r?.plus === 'resumed') setKept(t('account.keep.plusResumed'));
      else if (r?.plus === 'failed') setKept(t('account.keep.plusFailed'));
      await refreshMe();
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(false);
  };
  return (
    <div className="account-ask" role="status" data-testid="delete-pending">
      <span>Your account will be deleted on {deleteDay(me.deleteAt!)}.</span>
      <button className="btn sm" disabled={busy} onClick={() => void keep()}>Keep my account</button>
      {err && <span className="form-err">{err}</span>}
    </div>
  );
}
