/* Your picture by your name (shared/avatars.ts): your ball (the default) or one of the set, saved with your account's
   settings (Settings avatar; the server checks it's one of the set). Settings > My look and your profile. */
import { AVATARS, avatarOf } from '../../shared/avatars';
import { useMe } from '../lib/me';
import { setSettings, useSettings } from '../lib/settings';
import { PlayerAvatar } from './avatar';
import './avatar.css';

export function AvatarPick() {
  const s = useSettings();
  const me = useMe();
  const name = me ? me.displayName || me.name : 'You';
  const ball = avatarOf({ skin: me?.cosmetics?.skin, color: s.ffaColor });
  const at = s.avatar && AVATARS.some((a) => a.id === s.avatar) ? s.avatar : '';
  return (
    <div className="av-pick" role="radiogroup" aria-label="Your picture">
      <button type="button" role="radio" aria-checked={!at} className={`av-opt${!at ? ' on' : ''}`} onClick={() => setSettings({ avatar: undefined })} title="Your ball" data-avatar="ball">
        <PlayerAvatar name={name} av={ball} flair={me?.flair} size={30} />
      </button>
      {AVATARS.map((a) => (
        <button key={a.id} type="button" role="radio" aria-checked={at === a.id} className={`av-opt${at === a.id ? ' on' : ''}`} onClick={() => setSettings({ avatar: a.id })} title={a.name} aria-label={a.name} data-avatar={a.id}>
          <PlayerAvatar name={name} av={`p:${a.id}`} size={30} />
        </button>
      ))}
    </div>
  );
}
