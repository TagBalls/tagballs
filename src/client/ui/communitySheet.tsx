import { useEffect, useRef, useState } from 'react';
import { useMe } from '../lib/me';
import { act, makeCommunity } from '../lib/communities';
import { Emblem } from './communityTag';
import { Flair } from './bits';
import { TEAM_COLORS } from '../../shared/teams';
import { ABOUT_MAX, COMMUNITY_LANGS, COMMUNITY_REGIONS, JOIN_MODES, cleanTag, type CommunityView, type JoinMode } from '../../shared/communities';
import { t } from '../../i18n/t/social';
import { langLabel, modeLabel, regionLabel } from './communityLabels';

export function CommunitySheet({ edit, onDone, onClose }: { edit?: CommunityView; onDone: (id: number, v?: CommunityView | null) => void; onClose: () => void }) {
  const me = useMe();
  const ref = useRef<HTMLDialogElement>(null);
  const hexToId = (hex: string) => TEAM_COLORS.find((c) => c.hex === hex)?.id ?? 'sky';
  const [name, setName] = useState(edit?.name ?? '');
  const [tag, setTag] = useState(edit?.tag ?? '');
  const [about, setAbout] = useState(edit?.about ?? '');
  const [mode, setMode] = useState<JoinMode>(edit?.mode ?? 'open');
  const [lang, setLang] = useState<string>(edit?.lang ?? 'en');
  const [region, setRegion] = useState<string>(edit?.region ?? 'any');
  const [color, setColor] = useState(edit ? hexToId(edit.emblem.color) : 'sky');
  const [flair, setFlair] = useState<string | null>(edit?.emblem.flair ?? null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) {
      try {
        d.showModal();
      } catch {
        d.setAttribute('open', '');
      }
    }
    return () => {
      if (d?.open) d.close();
    };
  }, []);
  /* your flairs (earned, bought, Plus), the one on it now first */
  const mine = [...new Set([...(edit?.emblem.flair ? [edit.emblem.flair] : []), ...(me?.flairs ?? []).map((f) => f.flair)])].slice(0, 24);
  const hex = TEAM_COLORS.find((c) => c.id === color)?.hex ?? '#2f8fe0';
  const save = async () => {
    setBusy(true);
    setErr('');
    const all = { name: name.trim(), tag: cleanTag(tag), about: about.trim(), mode, lang, region, emblem: { color, flair } };
    try {
      if (!edit) {
        const id = await makeCommunity(all);
        onDone(id);
      } else {
        const changed: Record<string, unknown> = {};
        if (all.name !== edit.name) changed.name = all.name;
        if (all.tag !== edit.tag) changed.tag = all.tag;
        if (all.about !== edit.about) changed.about = all.about;
        if (mode !== edit.mode) changed.mode = mode;
        if (lang !== edit.lang) changed.lang = lang;
        if (region !== edit.region) changed.region = region;
        if (hex !== edit.emblem.color || flair !== edit.emblem.flair) changed.emblem = all.emblem;
        const v = Object.keys(changed).length ? await act(edit.id, 'edit', changed) : edit;
        onDone(edit.id, v);
      }
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <dialog ref={ref} className="cm-sheet" aria-labelledby="cm-sheet-title" data-testid="cm-sheet" onCancel={(e) => (e.preventDefault(), onClose())}>
      <form method="dialog" onSubmit={(e) => (e.preventDefault(), void save())}>
        <h2 id="cm-sheet-title">{edit ? t('social.communitySheet.editTitle') : t('social.communitySheet.makeTitle')}</h2>
        <div className="cm-sheet-preview" aria-hidden>
          <Emblem e={{ color: hex, flair }} tag={tag || name || '?'} size={44} />
          <span><b>{name.trim() || t('social.communitySheet.namePh')}</b> <span className="cm-tag-preview" style={{ color: `color-mix(in srgb, ${hex} 78%, var(--ink))` }}>[{cleanTag(tag) || 'TAG'}]</span></span>
        </div>
        <label className="cm-field">
          <span>{t('social.communitySheet.name')}</span>
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={24} minLength={3} required autoComplete="off" placeholder={t('social.communitySheet.namePh')} data-testid="cm-name" />
        </label>
        <label className="cm-field cm-field-tag">
          <span>{t('social.communitySheet.tag')}</span>
          <input value={tag} onChange={(e) => setTag(e.target.value.toUpperCase())} maxLength={4} minLength={2} required autoComplete="off" placeholder="OWL" data-testid="cm-tag-input" />
        </label>
        {edit?.renameAt && edit.renameAt > Date.now() && <p className="muted small">{t('social.communitySheet.renameAt', { d: new Date(edit.renameAt) })}</p>}
        <label className="cm-field">
          <span>{t('social.communitySheet.about')}</span>
          <input value={about} onChange={(e) => setAbout(e.target.value)} maxLength={ABOUT_MAX} autoComplete="off" placeholder={t('social.communitySheet.aboutPh')} data-testid="cm-about" />
        </label>
        <fieldset className="cm-field">
          <legend>{t('social.communitySheet.joining')}</legend>
          <div className="cm-seg" role="radiogroup">
            {JOIN_MODES.map((m) => (
              <label key={m} className={mode === m ? 'on' : ''}>
                <input type="radio" name="cm-mode" value={m} checked={mode === m} onChange={() => setMode(m)} data-testid={`cm-mode-${m}`} />
                {modeLabel(m)}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="cm-two">
          <label className="cm-field">
            <span>{t('social.communitySheet.lang')}</span>
            <select value={lang} onChange={(e) => setLang(e.target.value)}>{COMMUNITY_LANGS.map((l) => <option key={l} value={l}>{langLabel(l)}</option>)}</select>
          </label>
          <label className="cm-field">
            <span>{t('social.communitySheet.region')}</span>
            <select value={region} onChange={(e) => setRegion(e.target.value)}>{COMMUNITY_REGIONS.map((r) => <option key={r} value={r}>{regionLabel(r)}</option>)}</select>
          </label>
        </div>
        <fieldset className="cm-field">
          <legend>{t('social.communitySheet.color')}</legend>
          <div className="cm-colors">
            {TEAM_COLORS.map((c) => (
              <button key={c.id} type="button" className={`cm-color${color === c.id ? ' on' : ''}`} style={{ background: c.hex }} aria-pressed={color === c.id} aria-label={c.name} onClick={() => setColor(c.id)} />
            ))}
          </div>
        </fieldset>
        <fieldset className="cm-field">
          <legend>{t('social.communitySheet.flair')}</legend>
          <div className="cm-flairs">
            <button type="button" className={`cm-flair${flair === null ? ' on' : ''}`} aria-pressed={flair === null} onClick={() => setFlair(null)}>{t('social.communitySheet.noFlair')}</button>
            {mine.map((f) => (
              <button key={f} type="button" className={`cm-flair${flair === f ? ' on' : ''}`} aria-pressed={flair === f} onClick={() => setFlair(f)}><Flair id={f} size={22} still /></button>
            ))}
          </div>
          {!mine.length && <p className="muted small">{t('social.communitySheet.noFlairs')}</p>}
        </fieldset>
        {err && <p className="form-err" role="alert" data-testid="cm-sheet-err">{err}</p>}
        <div className="cm-sheet-btns">
          <button type="button" className="btn ghost" onClick={onClose}>{t('social.communitySheet.cancel')}</button>
          <button type="submit" className="btn primary" disabled={busy} data-testid="cm-save">{edit ? t('social.communitySheet.save') : t('social.communitySheet.make')}</button>
        </div>
      </form>
    </dialog>
  );
}
