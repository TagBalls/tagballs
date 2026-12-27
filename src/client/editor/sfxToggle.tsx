/* The editor's own switch for its sounds (editor/editorSfx.ts), in the tool rail; the same setting as Settings → Sound. */
import { setSettings, useSettings } from '../lib/settings';
import { IconSound, IconSoundOff } from '../ui/icons';

export function EditorSoundToggle() {
  const on = useSettings().editorSounds !== false;
  return (
    <button className={`tbe-tool${on ? ' on' : ''}`} data-tip={on ? 'Editor sounds are on: clicks and pops as you paint, pick and save. Same as Settings, Sound.' : 'Editor sounds are off. Same as Settings, Sound.'} aria-label="Editor sounds" aria-pressed={on} onClick={() => setSettings({ editorSounds: !on })}>
      {on ? <IconSound size={20} /> : <IconSoundOff size={20} />}
    </button>
  );
}
