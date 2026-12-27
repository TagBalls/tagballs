import type { Blurb, CourseInfo } from './courses';
import { BARB_SHAFT } from './barbShaft';
import { BRIAR_SPRINGS } from './briarSprings';
import { DUCK_HOLLOW } from './duckHollow';
import { DROP_ALLEY } from './dropAlley';
import { lazyList } from './lazy';

export const HARD_SET: (CourseInfo & { blurb: Blurb })[] = lazyList(() => [
  { def: BARB_SHAFT(), length: 'Short', par: 45, idea: 'Kicks between spikes', level: 3, blurb: { en: 'Kick off the bare wall, not the spikes.', es: 'Rebota en la pared libre, no en los pinchos.', fr: 'Rebondis sur le mur nu, pas sur les pics.', pt: 'Pule da parede livre, não dos espinhos.', de: 'Stoß dich von der freien Wand ab, nicht von Stacheln.', ja: 'トゲのない壁でキックしよう。' } },
  { def: DUCK_HOLLOW(), length: 'Short', par: 28, idea: 'Cut your jump short', level: 3, blurb: { en: 'Spiked roofs. Let go of jump early.', es: 'Techos con pinchos. Suelta el salto pronto.', fr: 'Plafonds à piques. Lâche le saut tôt.', pt: 'Tetos com espinhos. Solte o pulo cedo.', de: 'Stachel-Decken. Lass den Sprung früh los.', ja: 'トゲの天井。ジャンプは早めに離そう。' } },
  { def: BRIAR_SPRINGS(), length: 'Short', par: 42, idea: 'Steer between springs', level: 3, blurb: { en: 'Steer from spring to spring over the thorns.', es: 'Dirígete de muelle en muelle sobre las espinas.', fr: 'Va de ressort en ressort au-dessus des épines.', pt: 'Vá de mola em mola sobre os espinhos.', de: 'Steuer von Feder zu Feder über die Dornen.', ja: 'トゲの上をバネからバネへ渡ろう。' } },
  { def: DROP_ALLEY(), length: 'Short', par: 36, idea: 'Roll off, save both jumps', level: 3, blurb: { en: 'Roll off the ledge. Save both jumps.', es: 'Rueda al borde. Guarda los dos saltos.', fr: 'Roule dans le vide. Garde tes deux sauts.', pt: 'Role da borda. Guarde os dois pulos.', de: 'Von der Kante rollen. Spar dir beide Sprünge.', ja: '端から転がり落ちて、ジャンプを2回とも残そう。' } },
]);
