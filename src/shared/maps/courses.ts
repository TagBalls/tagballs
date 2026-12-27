import type { MapDef } from '../map';
import { LANTERN_HILL } from './lanternHill';
import { HONEYCOMB } from './honeycomb';
import { DEEPVEIN } from './deepvein';
import { POGO_PARK } from './pogoPark';
import { UPDRAFT } from './updraft';
import { TOPSY } from './topsy';
import { SPEEDLOOP } from './speedloop';
import { GRAND_TOUR } from './grandTour';
import { HOP_STREET } from './hopStreet';
import { SPRING_MEADOW } from './springMeadow';
import { DEEP_WELL } from './deepWell';
import { OVERHANG_ROW } from './overhangRow';
import { DOOR_CLOCK } from './doorClock';
import { COLD_SPRINT } from './coldSprint';
import { BRICK_FLUE } from './brickFlue';
import { LONG_WAY_ROUND } from './longWayRound';
import type { CourseLevel } from '../courses';
import { HARD_SET } from './hardSet';
import { EXPERT_SET } from './expertSet';
import { SUPER_SET } from './superSet';
import { LONG_SET } from './longCourses';
import { SHAPED_SET } from './shapedCourses';
import { lazyList } from './lazy';

type CourseLength = 'Short' | 'Medium' | 'Long';
export interface CourseInfo {
  def: MapDef;
  length: CourseLength;
  par: number;
  /* the one idea, as a few words for the card */
  idea: string;
  level: CourseLevel;
}

/* (the first eight; COURSE_PACK below adds the rest, all made on first use: lazy.ts) */
const firstPack = (): CourseInfo[] => [
  { def: LANTERN_HILL(), length: 'Short', par: 45, idea: 'Air jumps', level: 1 },
  { def: SPEEDLOOP(), length: 'Short', par: 35, idea: 'Speed and rings', level: 1 },
  { def: POGO_PARK(), length: 'Short', par: 50, idea: 'Springs', level: 1 },
  { def: HONEYCOMB(), length: 'Short', par: 45, idea: 'Sticky walls', level: 1 },
  { def: DEEPVEIN(), length: 'Medium', par: 50, idea: 'Grind rails', level: 2 },
  { def: TOPSY(), length: 'Medium', par: 55, idea: 'Falling up', level: 2 },
  { def: UPDRAFT(), length: 'Medium', par: 70, idea: 'Fans', level: 2 },
  { def: GRAND_TOUR(), length: 'Long', par: 100, idea: 'All of them', level: 2 },
];
export type Blurb = Record<'en' | 'es' | 'fr' | 'pt' | 'de' | 'ja', string>;
const NEW_GRAVITY_COURSES: (CourseInfo & { blurb: Blurb })[] = lazyList(() => [
  { def: HOP_STREET(), length: 'Short', par: 38, idea: 'Keep your speed', level: 1, blurb: { en: 'Roof to roof. Keep your speed.', es: 'De tejado en tejado. No pierdas velocidad.', fr: 'De toit en toit. Garde ta vitesse.', pt: 'De telhado em telhado. Mantenha a velocidade.', de: 'Von Dach zu Dach. Bleib schnell.', ja: '屋根から屋根へ。スピードを落とさずに。' } },
  { def: SPRING_MEADOW(), length: 'Short', par: 43, idea: 'Springs give the jump back', level: 1, blurb: { en: 'Springs give your air jump back.', es: 'Los muelles te devuelven el salto en el aire.', fr: 'Les ressorts te rendent ton saut en l\'air.', pt: 'As molas devolvem seu pulo no ar.', de: 'Federn geben dir den Luftsprung zurück.', ja: 'バネで空中ジャンプが戻る。' } },
  { def: DEEP_WELL(), length: 'Medium', par: 57, idea: 'Going down', level: 1, blurb: { en: 'Down the well, floor by floor.', es: 'Baja por el pozo, piso a piso.', fr: 'Descends le puits, étage par étage.', pt: 'Desça o poço, andar por andar.', de: 'Den Schacht hinab, Boden für Boden.', ja: '井戸を一段ずつ下りよう。' } },
  { def: OVERHANG_ROW(), length: 'Short', par: 39, idea: 'Roll off, jump twice', level: 2, blurb: { en: 'Roll off, drop under, jump twice.', es: 'Rueda al borde, cae por debajo y salta dos veces.', fr: 'Roule dans le vide, passe dessous, saute deux fois.', pt: 'Role da borda, caia por baixo e pule duas vezes.', de: 'Abrollen, drunter durch, zweimal springen.', ja: '転がり落ちて、下をくぐり、二段ジャンプ。' } },
  { def: DOOR_CLOCK(), length: 'Short', par: 39, idea: 'Timed doors', level: 1, blurb: { en: 'Doors open 3 s, shut 3 s. Go on the beat.', es: 'Las puertas se abren 3 s y se cierran 3 s. Ve al ritmo.', fr: 'Les portes s\'ouvrent 3 s et se ferment 3 s. Suis le rythme.', pt: 'As portas abrem 3 s e fecham 3 s. Vá no ritmo.', de: 'Türen 3 s offen, 3 s zu. Bleib im Takt.', ja: '扉は3秒開いて3秒閉まる。リズムに乗って。' } },
  { def: COLD_SPRINT(), length: 'Short', par: 41, idea: 'Ice and boosts', level: 1, blurb: { en: 'Ice keeps your speed. Boosts add more.', es: 'El hielo mantiene tu velocidad. Los impulsos suman más.', fr: 'La glace garde ta vitesse. Les boosts en ajoutent.', pt: 'O gelo mantém sua velocidade. Os impulsos dão mais.', de: 'Eis hält dein Tempo. Boosts legen nach.', ja: '氷の上は速さが続く。ブーストでさらに加速。' } },
  { def: BRICK_FLUE(), length: 'Medium', par: 50, idea: 'Wall kicks', level: 2, blurb: { en: 'Kick from wall to wall, up the chimney.', es: 'Rebota de pared en pared, chimenea arriba.', fr: 'Saute de mur en mur, en haut de la cheminée.', pt: 'Pule de parede em parede, chaminé acima.', de: 'Von Wand zu Wand den Schornstein hinauf.', ja: '壁から壁へキックして煙突を登ろう。' } },
  { def: LONG_WAY_ROUND(), length: 'Long', par: 62, idea: 'Roofs, springs, ice', level: 2, blurb: { en: 'Roofs, springs and ice, in one run.', es: 'Tejados, muelles y hielo, de una vez.', fr: 'Toits, ressorts et glace, d\'une traite.', pt: 'Telhados, molas e gelo, de uma vez.', de: 'Dächer, Federn und Eis in einem Lauf.', ja: '屋根、バネ、氷を一気に。' } },
]);
const HARD_COURSES: (CourseInfo & { blurb: Blurb })[] = lazyList(() => [...HARD_SET, ...EXPERT_SET, ...SUPER_SET, ...LONG_SET, ...SHAPED_SET]);
export const COURSE_PACK: CourseInfo[] = lazyList(() => [...firstPack(), ...NEW_GRAVITY_COURSES, ...HARD_COURSES]);
/* gravity courses outside the pack, rated the same way (Freefall and Goal climb: index.ts, the gravity line's own) */
const LEVEL_OF: Record<string, CourseLevel> = { freefall: 1, 'goal-climb': 1 };
/* a gravity map's level, when it has one (first-party only for now) */
export const courseLevel = (id: string): CourseLevel | undefined => COURSE_PACK.find((c) => c.def.id === id)?.level ?? LEVEL_OF[id];
export const COURSE_MAPS: MapDef[] = lazyList(() => COURSE_PACK.map((c) => c.def));
export const RETIRED_COURSES: ReadonlySet<string> = new Set([
  'lantern-hill', 'speedloop', 'deepvein', 'topsy', 'grand-tour', 'goal-climb',
  'hop-street', 'spring-meadow', 'door-clock', 'cold-sprint',
  'overhang-row', 'long-way-round',
  'duck-hollow', 'drop-alley', 'fuse-line', 'briar-springs', 'coil-yard',
  'needle-loft', 'thin-air', 'brittle-run', 'cinder-bridge', 'rime-steps', 'plumb-line', 'feather-reach', 'shutter-row',
  'pulse-vault', 'chimney-row',
  'spike-gallery', 'glass-stair', 'black-ice', 'long-dark', 'needle-chute', 'iron-mile',
]);
export const isRetiredCourse = (id: string) => RETIRED_COURSES.has(id);
