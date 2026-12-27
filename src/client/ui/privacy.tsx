/* Settings > Privacy: who may do each thing to your account, one choice a row (shared/privacyChoices.ts; the server
   enforces each, server/privacyChoices.ts). An account the server marks gets the forced ones locked.
   Last, one switch: Show my clan, communities and teams on my profile (shared/profileGroups.ts). */
import { t, usePrivacyCopy } from '../../i18n/t/privacy';
import { CHOICE_KEYS, CHOICE_OPTS, KID_FORCED, choiceOf, choicePatch, type ChoiceKey, type Who } from '../../shared/privacyChoices';
import { setSettings, useSettings, type Settings } from '../lib/settings';
import { useMe } from '../lib/me';
import { groupsShown } from '../../shared/profileGroups';

const label = (k: ChoiceKey) =>
  ({
    wallPosts: t('privacy.wallPosts'),
    wallSee: t('privacy.wallSee'),
    giftsFrom: t('privacy.giftsFrom'),
    giftsSee: t('privacy.giftsSee'),
    messagesFrom: t('privacy.messagesFrom'),
    invitesFrom: t('privacy.invitesFrom'),
    onlineWho: t('privacy.onlineWho'),
  })[k];
const STRICT: readonly Who[] = ['nobody', 'friends', 'everyone'];
/* (for what others see, Nobody reads Only me) */
const SEE: readonly ChoiceKey[] = ['wallSee', 'giftsSee', 'onlineWho'];
const whoLabel = (k: ChoiceKey, w: Who) =>
  w === 'everyone' ? t('privacy.everyone') : w === 'friends' ? t('privacy.friends') : SEE.includes(k) ? t('privacy.onlyMe') : t('privacy.nobody');

export function PrivacySettings() {
  usePrivacyCopy();
  const s = useSettings();
  const me = useMe();
  const kid = !!me?.kid;
  return (
    <section className="panel set-card" data-testid="privacy-settings">
      <div className="set-head"><h2>{t('privacy.title')}</h2></div>
      {CHOICE_KEYS.map((k, i) => {
        const v = choiceOf(s as unknown as Record<string, unknown>, k, kid);
        /* a marked account: only options at least as strict as the forced one; one left is locked */
        const f = kid ? KID_FORCED[k] : undefined;
        const opts = f ? CHOICE_OPTS[k].filter((o) => STRICT.indexOf(o) <= STRICT.indexOf(f)) : CHOICE_OPTS[k];
        const locked = opts.length < 2;
        return (
          <label key={k} className={`range region-row${i === 0 ? ' first' : ''}`} data-testid={`privacy-${k}`}>
            <span>{label(k)}</span>
            <select value={v} disabled={locked} onChange={(e) => setSettings(choicePatch(k, e.target.value as Who) as Partial<Settings>)}>
              {(locked ? [v] : opts).map((o) => <option key={o} value={o}>{whoLabel(k, o)}</option>)}
            </select>
            <b />
          </label>
        );
      })}
      <label className={`toggle${kid ? ' dim' : ''}`} data-testid="privacy-groupsOnProfile">
        <span>{t('privacy.groupsOnProfile')}</span>
        <input type="checkbox" checked={!kid && groupsShown(s as unknown as Record<string, unknown>)} disabled={kid} onChange={(e) => setSettings({ groupsOnProfile: e.target.checked })} />
        <i />
      </label>
    </section>
  );
}
