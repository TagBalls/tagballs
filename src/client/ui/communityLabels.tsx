/* Words for a community's settings, shared by its pages and the sheet */
import type { CommunityLang, CommunityRegion, CommunityRole, JoinMode } from '../../shared/communities';
import { t } from '../../i18n/t/social';

export const modeLabel = (m: JoinMode) => (m === 'open' ? t('social.communityLabels.open') : m === 'request' ? t('social.communityLabels.request') : t('social.communityLabels.invite'));
export const roleLabel = (r: CommunityRole) => (r === 'owner' ? t('social.communityLabels.owner') : r === 'officer' ? t('social.communityLabels.officer') : t('social.communityLabels.member'));
/* languages by their own names (the same in every language); Other translated */
const LANG_NAMES: Record<string, string> = { en: 'English', es: 'Español', fr: 'Français', pt: 'Português', de: 'Deutsch', ja: '日本語' };
export const langLabel = (l: CommunityLang | string) => LANG_NAMES[l] ?? t('social.communityLabels.otherLang');
export const regionLabel = (r: CommunityRegion | string) =>
  r === 'na' ? t('social.communityLabels.na') : r === 'eu' ? t('social.communityLabels.eu') : r === 'sa' ? t('social.communityLabels.sa') : r === 'asia' ? t('social.communityLabels.asia') : r === 'oc' ? t('social.communityLabels.oc') : t('social.communityLabels.anyRegion');
