/* The Language menu: Settings > Display and the footer. Hidden while languages are off
   (src/i18n/live.ts) and only English is on offer. */
import { LANG_INFO, type Lang } from '../../i18n/langs';
import { t } from '../../i18n/t/common';
import { chooseLang, offeredLangs, useLang } from '../lib/i18n';

export function LangPick({ variant = 'row' }: { variant?: 'row' | 'foot' }) {
  const cur = useLang();
  const langs = offeredLangs();
  if (langs.length < 2) return null;
  const select = (
    <select value={cur} aria-label={t('common.lang.label')} data-testid={`lang-${variant}`} onChange={(e) => chooseLang(e.target.value as Lang)}>
      {langs.map((l) => (
        <option key={l} value={l} lang={LANG_INFO[l].tag}>
          {LANG_INFO[l].name}
        </option>
      ))}
    </select>
  );
  if (variant === 'foot') return <span className="foot-lang">{select}</span>;
  return (
    <>
      <label className="range region-row">
        <span>{t('common.lang.label')}</span>
        {select}
        <b />
      </label>
      {cur !== 'en' && <p className="muted small">{t('common.lang.englishOnly')}</p>}
    </>
  );
}

/* the legal pages' note: they stay English (a lawyer checks a translation first) */
export function EnglishOnly() {
  const lang = useLang();
  if (lang === 'en') return null;
  return <p className="muted" role="note" lang="en">{t('common.legal.englishOnly')}</p>;
}
