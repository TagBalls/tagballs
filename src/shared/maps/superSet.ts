import type { Blurb, CourseInfo } from './courses';
import { NEEDLE_CHUTE } from './needleChute';
import { SPIKE_GALLERY } from './spikeGallery';
import { THIN_AIR } from './thinAir';
import { IRON_MILE } from './ironMile';
import { lazyList } from './lazy';

export const SUPER_SET: (CourseInfo & { blurb: Blurb })[] = lazyList(() => [
  { def: NEEDLE_CHUTE(), length: 'Short', par: 32, idea: 'Edge jumps going down', level: 5, blurb: { en: 'Jump from the edge onto narrow pads on the way down.', es: 'Salta desde el borde a plataformas estrechas, hacia abajo.', fr: 'Saute du bord sur des plateformes étroites en descendant.', pt: 'Pule da borda para plataformas estreitas, descendo.', de: 'Spring von der Kante auf schmale Plattformen nach unten.', ja: '端から跳んで、細い足場を下っていこう。' } },
  { def: SPIKE_GALLERY(), length: 'Short', par: 35, idea: 'Cut hops, roll-off, kicks', level: 5, blurb: { en: 'Short hops under spikes, a roll-off hop, a spiked shaft.', es: 'Saltitos bajo pinchos, un salto en caída y un pozo con pinchos.', fr: 'Petits sauts sous les pics, un saut en chute, un puits à pics.', pt: 'Pulinhos sob espinhos, um pulo na queda e um poço com espinhos.', de: 'Kleine Hüpfer unter Stacheln, Fallsprung, Stachelschacht.', ja: 'トゲの下で小さく跳び、落ちながら跳び、トゲの縦穴を登ろう。' } },
  { def: THIN_AIR(), length: 'Short', par: 30, idea: 'No floor: springs, pillar kicks', level: 4, blurb: { en: 'No floor: small blocks, a spring, kicks up two pillars.', es: 'Sin suelo: bloques, un resorte, saltos entre dos pilares.', fr: 'Pas de sol : petits blocs, un ressort, sauts entre deux piliers.', pt: 'Sem chão: blocos, uma mola, saltos entre dois pilares.', de: 'Kein Boden: kleine Blöcke, Feder, Wandsprünge an zwei Säulen.', ja: '床なし。小さな足場、ばね、二本の柱で壁ジャンプ。' } },
  { def: IRON_MILE(), length: 'Long', par: 73, idea: 'Every hard move, one run', level: 5, blurb: { en: 'Hops, a roll-off, a spiked shaft, pads, a spring, kicks.', es: 'Saltitos, un salto en caída, un pozo con pinchos, un resorte.', fr: 'Petits sauts, un saut en chute, un puits à pics, un ressort.', pt: 'Pulinhos, um pulo na queda, um poço com espinhos, uma mola.', de: 'Hüpfer, Fallsprung, Stachelschacht, Plattformen, Feder.', ja: '小さく跳び、落ちながら跳び、縦穴、足場、ばね、壁ジャンプ。' } },
]);
