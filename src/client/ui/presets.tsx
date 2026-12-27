/* Setting presets: how the game looks and sounds, switched in one click. Three built in (TagBall, Classic,
   Calm) and up to eight of your own, saved with your settings (and your account when signed in). */
import { useState } from 'react';
import { BUILTIN_PRESETS, PRESETS_MAX, applyPreset, currentPresetValues, presetOn, resetPreset, setSettings, useSettings, type Preset } from '../lib/settings';

export function Presets({ manage = false }: { manage?: boolean }) {
  const s = useSettings();
  const mine = s.presets ?? [];
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  /* which one is on: the one you picked (it keeps your changes); for older saves, the one that matches */
  const idOf = (p: Preset, own: boolean) => `${own ? 'u' : 'b'}:${p.name}`;
  const activeId = s.activePreset ?? [...BUILTIN_PRESETS.map((p) => idOf(p, false)), ...mine.map((p) => idOf(p, true))].find((id) => {
    const p = id.startsWith('b:') ? BUILTIN_PRESETS.find((x) => `b:${x.name}` === id) : mine.find((x) => `u:${x.name}` === id);
    return p && presetOn(p, s);
  }) ?? null;
  const edited = (name: string) => Object.keys(s.presetEdits?.[name] ?? {}).length > 0;
  const save = () => {
    const n = name.trim().slice(0, 24);
    if (!n) return;
    const next = [...mine.filter((p) => p.name.toLowerCase() !== n.toLowerCase()), { name: n, values: currentPresetValues() }].slice(-PRESETS_MAX);
    setSettings({ presets: next, activePreset: `u:${n}` });
    setName('');
    setNaming(false);
  };
  const remove = (p: Preset) => setSettings({ presets: mine.filter((x) => x !== p), ...(s.activePreset === `u:${p.name}` ? { activePreset: null } : {}) });
  return (
    <div className="presets">
      <div className="presets-row" role="group" aria-label="Presets">
        {[...BUILTIN_PRESETS, ...mine].map((p) => {
          const own = mine.includes(p);
          const id = idOf(p, own);
          const on = activeId === id;
          return (
            <span key={id} className={`preset${on ? ' on' : ''}${own ? ' own' : ''}`}>
              <button type="button" aria-pressed={on} onClick={() => applyPreset(id)} title={!own && edited(p.name) ? 'With your changes' : undefined}>
                {p.name}{!own && edited(p.name) ? <span className="preset-edited" aria-label="changed"> •</span> : null}
              </button>
              {own && manage && (
                <button type="button" className="preset-x" aria-label={`Delete ${p.name}`} onClick={() => remove(p)}>×</button>
              )}
            </span>
          );
        })}
        {/* none is on: settings you set yourself */}
        {!activeId && <span className="preset on custom" aria-current="true"><span>Custom</span></span>}
        {activeId?.startsWith('b:') && edited(activeId.slice(2)) && (
          <button type="button" className="preset add" onClick={() => resetPreset(activeId)}>Reset {activeId.slice(2)} to default</button>
        )}
        {!naming && mine.length < PRESETS_MAX && (
          <button type="button" className="preset add" onClick={() => setNaming(true)}>+ Save current</button>
        )}
      </div>
      {naming && (
        <form className="presets-save" onSubmit={(e) => { e.preventDefault(); save(); }}>
          <input autoFocus value={name} maxLength={24} placeholder="Name" aria-label="Preset name" onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') setNaming(false); }} />
          <button className="btn sm primary" disabled={!name.trim()}>Save</button>
          <button type="button" className="btn sm ghost" onClick={() => setNaming(false)}>Cancel</button>
        </form>
      )}
    </div>
  );
}
