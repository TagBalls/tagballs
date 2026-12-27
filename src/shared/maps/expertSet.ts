import type { Blurb, CourseInfo } from './courses';
import { NEEDLE_LOFT } from './needleLoft';
import { FUSE_LINE } from './fuseLine';
import { PULSE_VAULT } from './pulseVault';
import { BRITTLE_RUN } from './brittleRun';
import { lazyList } from './lazy';

export const EXPERT_SET: (CourseInfo & { blurb: Blurb })[] = lazyList(() => [
  { def: NEEDLE_LOFT(), length: 'Short', par: 37, idea: 'Second jump at the top', level: 4, blurb: { en: 'Jump, then jump again at the top.', es: 'Salta y vuelve a saltar arriba del todo.', fr: 'Saute, puis saute encore tout en haut.', pt: 'Pule e pule de novo bem no alto.', de: 'Springen, dann ganz oben noch mal.', ja: 'ジャンプして、頂点でもう一度。' } },
  { def: FUSE_LINE(), length: 'Short', par: 36, idea: 'Boost, then jump from the lip', level: 3, blurb: { en: 'Hit the pad, jump from the lip.', es: 'Pisa el impulso y salta desde el borde.', fr: 'Prends le boost, saute depuis le bord.', pt: 'Pegue o impulso e pule da beirada.', de: 'Über den Boost, dann von der Kante springen.', ja: 'ブーストを踏んで、ふちからジャンプ。' } },
  { def: PULSE_VAULT(), length: 'Medium', par: 60, idea: 'Cross on the beat', level: 4, blurb: { en: 'Blue and green swap. Cross on the beat.', es: 'El azul y el verde se turnan. Cruza al ritmo.', fr: 'Le bleu et le vert alternent. Traverse en rythme.', pt: 'Azul e verde se revezam. Atravesse no ritmo.', de: 'Blau und Grün wechseln. Geh im Takt rüber.', ja: '青と緑が入れ替わる。リズムで渡ろう。' } },
  { def: BRITTLE_RUN(), length: 'Short', par: 48, idea: 'Jump the spiked lips at full speed', level: 4, blurb: { en: 'Ice and cracking floors. Never slow down.', es: 'Hielo y suelos que se rompen. No frenes nunca.', fr: 'Glace et sols qui cèdent. Ne ralentis jamais.', pt: 'Gelo e chão que racha. Nunca desacelere.', de: 'Eis und brüchige Böden. Nie langsamer werden.', ja: '氷とくずれる床。スピードを落とすな。' } },
]);
