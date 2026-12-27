/* t for the 'explain' area: registers its English and fetches its translation. Imported only by the
   explainer dialog and the How it works page, so its text loads when one opens. */
import { area } from '../core';
import en from '../en/explain';

export const t = area('explain', en);
