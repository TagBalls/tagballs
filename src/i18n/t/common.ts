/* t for the 'common' area (its English is always loaded: i18n/core.ts registers it) */
import { area } from '../core';
import en from '../en/common';

export const t = area('common', en);
