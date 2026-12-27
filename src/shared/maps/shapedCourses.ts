import type { Blurb, CourseInfo } from './courses';
import { CANNON_RIDGE } from './cannonRidge';
import { lazyList } from './lazy';

const en = (s: string): Blurb => ({ en: s, es: s, fr: s, pt: s, de: s, ja: s });
export const SHAPED_SET: (CourseInfo & { blurb: Blurb })[] = lazyList(() => [
  { def: CANNON_RIDGE(), length: 'Short', par: 32, idea: 'Cannons', level: 3, blurb: en(CANNON_RIDGE().description!) },
]);
