import type { MapDef } from '../map';
import type { Blurb, CourseInfo } from './courses';
import { segCourse, type Seg, type SegLook } from './segCourse';
import { lazyList, lazyRecord } from './lazy';

type O = Record<string, unknown>;
const R = (n: number, o: O = {}): Seg => ({ k: 'rock', n, ...o }) as Seg;
const G = (n: number, jump: 'one' | 'two' | 'tap', o: O = {}): Seg => ({ k: 'gap', n, jump, ...o }) as Seg;
const B = (n: number, o: O = {}): Seg => ({ k: 'brittle', n, ...o }) as Seg;
/* a spring up a cliff `rise` rows over a spiked pit n wide (tip: a spike on the far floor's first tile) */
const Sp = (n: number, rise: number, o: O = {}): Seg => ({ k: 'spring', n, rise, ...o }) as Seg;
const S = (h: 10 | 12 | 14): Seg => ({ k: 'shaft', h, kicks: { 10: 5, 12: 6, 14: 8 }[h] });
/* a dive: the lower floor `d` rows down, three spike tiles where a full speed roll-off lands, hop them once down */
const P: Record<number, number> = { 6: 6, 8: 7, 10: 8 };
const Dv = (d: 6 | 8 | 10, o: O = {}): Seg => ({ k: 'drop', d, n: P[d] + 12, patch: [P[d], P[d] + 2], ...o }) as Seg;
/* a tipped jump: two (14 wide: the hard one, 13: steady), one (7: steady, 6 up one: hard, 7 up one: super) */
const T2 = (n: number, o: O = {}) => G(n, 'two', { tip: true, ...o });
const T1 = (n: number, o: O = {}) => G(n, 'one', { tip: true, ...o });
const SUP = { rise: 1, off: 1.75 };
/* a short hop onto a short slab: 5 and 6 wide gaps */
const H5 = G(5, 'one', { hold: 11 }), H6 = G(6, 'one', { hold: 14 });

/* a low gravity zone over a spiked pit n wide (lg: its share; roof: a spiked ceiling that many rows up) */
const Fl = (n: number, jump: 'one' | 'two' | 'tap', o: O = {}): Seg => ({ k: 'float', n, jump, ...o }) as Seg;

/* a bridge of timed doors over a spiked pit n wide (ph 0 solid from 3 s to 6 s of each 6, ph 1 the other half); a
   gate of timed doors across the floor (open while the bridge of the same ph is not); w: where the line waits */
const Br = (n: number, ph: 0 | 1, o: O = {}): Seg => ({ k: 'bridge', n, ph, ...o }) as Seg;
const Ga = (ph: 0 | 1, o: O = {}): Seg => ({ k: 'gate', ph, ...o }) as Seg;

const SEG_COURSES: Record<string, Seg[]> = {
  /* Shutter Row (expert): timed doors, three seconds open and three shut. Bridges of doors over spiked pits hold you
     only while shut; gates of doors across the floor let you by only while open. Set off early so you arrive as one
     turns; then two bridges in one go, a gate and a bridge in one go, and jumps between them. */
  'shutter-row': [
    R(30), Br(8, 0), R(14), Br(10, 1), R(14), Ga(0), R(14, { cp: true }),
    G(7, 'one'), R(16), Br(12, 1), R(12), T1(7), R(16), Ga(1), R(12, { cp: true }),
    Br(7, 0), R(3), Br(6, 0, { go: true }), R(14), Ga(0), R(3), Br(8, 1, { go: true }), R(12, { cp: true }),
    T2(13), R(16), Br(10, 1), R(10), T1(7), R(10), G(12, 'two'), R(16), Br(7, 0), R(3), Br(6, 0, { go: true }), R(12, { cp: true }),
    T2(14), R(16), Ga(1), R(3), Br(8, 0, { go: true }), R(10), T1(7), R(16), Ga(0), R(9), G(15, 'two', { off: 0.5 }), R(16),
  ],
  /* Feather Reach (expert): low gravity zones over spiked pits. A jump inside one floats a long way: wide pits first,
     then climbs and drops, then short floors between them, then mixed with tipped jumps on plain gravity. */
  'feather-reach': [
    R(30), Fl(16, 'one'), R(12), Fl(16, 'one'), R(12), Fl(18, 'one', { rise: -5 }), R(10, { cp: true }),
    Fl(12, 'two', { rise: 8 }), R(10), T1(7), R(9), Fl(12, 'two', { rise: 8 }), R(10), Fl(20, 'one'), R(10, { cp: true }),
    Fl(14, 'tap', { roof: 6, hold: 8 }), R(8), Fl(16, 'tap', { roof: 7, hold: 18 }), R(8), Fl(20, 'one'), R(3), T1(7), R(9), Fl(14, 'tap', { roof: 6, hold: 8 }), R(10, { cp: true }),
    T2(13), R(9), Fl(18, 'one', { rise: -5 }), R(10), T1(7), R(9), Fl(12, 'two', { rise: 8 }), R(10), T2(14), R(10, { cp: true }),
    Fl(20, 'one'), R(10), T2(14), R(8), Fl(16, 'tap', { roof: 7, hold: 18 }), R(8), Fl(20, 'one'), R(3), T1(7), R(9), Fl(12, 'two', { rise: 8 }), R(10), T1(7), R(9), G(15, 'two', { off: 0.5 }), R(16),
  ],
  /* Cinder Bridge (expert): brittle slabs over embers. Roll across, then land on them and keep going, then hop from
     slab to slab before each one gives, and at last jump from the slabs themselves. */
  'cinder-bridge': [
    R(30), B(8), R(10), H6, B(6), R(10), B(12), R(9, { cp: true }),
    T1(7), R(9), H5, B(4), H5, B(4), H5, R(10, { cp: true }),
    T2(13), B(6), R(9), T2(14), R(10, { cp: true }),
    B(10), H6, B(5), H6, B(5), R(10), S(12), R(12, { cp: true }),
    T2(13), R(9), T1(7), B(8), R(9, { cp: true }),
    B(6), H5, B(4), H5, B(4), H6, B(6), G(15, 'two', { off: 0.5 }), R(16),
  ],
  /* Rime Steps (expert): ice floors and cliffs. Ice keeps your speed and gives little back: a jump off it is the speed
     you came in with, and a short landing slides back into the pit. */
  'rime-steps': [
    R(30), R(12, { ice: true }), G(6, 'one'), R(10, { ice: true }),
    T2(9, { rise: 4 }), R(10, { ice: true, cp: true }),
    R(6), T2(13), R(9, { ice: true }), T2(10, { rise: 3 }), R(9, { ice: true }), T2(9, { rise: 4 }), R(10, { cp: true }),
    R(12, { ice: true }), T2(14), R(10, { ice: true }),
    T2(16, { rise: -4 }), R(10, { ice: true, cp: true }),
    T1(6, { rise: 1 }), R(10), S(14), R(12, { cp: true }),
    T2(15, { rise: -2 }), R(9, { ice: true }), T1(7), R(10, { cp: true }),
    T2(10, { rise: 3 }), R(9, { ice: true }), T2(10, { rise: 3 }), R(9, { ice: true }), T2(14), R(16),
  ],
  /* Plumb Line (expert): down a mine. Run off a ledge at full speed and you land in the spikes; let go, or hold Down
     to fall fast, land short and hop them. Low spiked roofs between take only a short hop. */
  'plumb-line': [
    R(30), Dv(6), R(10), Dv(8), R(10, { cp: true }),
    G(5, 'tap', { roof: 4 }), R(8), Dv(10), R(9), T1(7), R(9, { cp: true }),
    Dv(8), R(8), T2(14), R(10), Dv(10), R(9, { cp: true }),
    G(5, 'tap', { roof: 4, tip: true }), R(8), T2(16, { rise: -4 }), R(9), Dv(8), R(10, { cp: true }),
    T1(6, { rise: 1 }), R(9), Dv(10), R(8), T2(13), R(10), G(4, 'tap', { roof: 4 }), R(9, { cp: true }),
    Dv(6), R(8), T2(14), R(9), Dv(10), R(16),
  ],
  /* Chimney Row (expert): wall kicks up seven chimneys, each higher, with tipped jumps between them. */
  'chimney-row': [
    R(30), S(10), R(12), T2(13), R(9), S(12), R(12, { cp: true }),
    T1(7), R(9), H6, R(9), S(14), R(12), T2(14), R(10, { cp: true }),
    S(12), R(12), T2(16, { rise: -4 }), R(9), G(5, 'tap', { roof: 4 }), R(10, { cp: true }),
    S(14), R(12), T1(6, { rise: 1 }), R(9), T2(13), R(9, { cp: true }),
    S(12), R(12), T2(14), R(9), S(10), R(16),
  ],
  /* Glass Stair (super expert): brittle slabs and wall kicks, climbing; the jumps off them are tight. */
  'glass-stair': [
    R(30), T2(13), B(8), R(9), T1(7, SUP), R(9, { cp: true }),
    B(6), H5, B(4), H5, B(4), H6, R(10), S(12), R(12, { cp: true }),
    T2(14), B(5), R(9), T1(7, SUP), R(9), T2(16, { rise: -4 }), R(9, { cp: true }),
    B(10), H6, B(4), H6, R(9), S(14), R(12), T1(7, SUP), R(9, { cp: true }),
    T2(15, { rise: -2 }), B(6), R(9), T1(7, SUP), R(9), G(5, 'tap', { roof: 4, tip: true }), R(9, { cp: true }),
    B(8), H6, B(5), H6, R(10), S(12), R(12), T2(14), R(9), T1(7, SUP), R(16),
  ],
  /* Black Ice (super expert): ice floors and dives at full speed; tight jumps on ice. */
  'black-ice': [
    R(30), R(10, { ice: true }), T2(14), R(10, { ice: true }), T1(7, SUP), R(9, { ice: true, cp: true }),
    Dv(10, { ice: true }), R(9, { ice: true }), T2(16, { rise: -4 }), R(10, { ice: true }), T1(7, SUP), R(9, { ice: true, cp: true }),
    T2(10, { rise: 3 }), R(9, { ice: true }), T2(10, { rise: 3 }), R(9, { ice: true }), Dv(8, { ice: true }), R(9, { ice: true, cp: true }),
    T2(15, { rise: -2 }), R(12), T1(7, SUP), R(10, { ice: true }), S(12), R(12, { cp: true }),
    T2(14), R(9, { ice: true }), Dv(10, { ice: true }), R(9, { ice: true }), G(5, 'tap', { roof: 4, tip: true }), R(9, { ice: true, cp: true }),
    T2(9, { rise: 4 }), R(9), T1(7, SUP), R(9, { ice: true }), T2(13), R(16, { ice: true }),
  ],
  /* Long Dark (super expert, long): every part of the step in one run: brittle, ice, dives, chimneys. */
  'long-dark': [
    R(30), B(8), R(9), T2(13), R(9, { ice: true }), T1(7, SUP), R(9, { cp: true }),
    Dv(8), R(9), G(5, 'tap', { roof: 4 }), R(9), S(12), R(12, { cp: true }),
    B(6), H5, B(4), H6, R(10, { ice: true }), T2(14), R(9, { ice: true, cp: true }),
    T2(10, { rise: 3 }), R(9), T1(7, SUP), R(9), Dv(10), R(9, { cp: true }),
    S(14), R(12), T2(16, { rise: -4 }), B(6), R(9), T1(7, SUP), R(9, { cp: true }),
    Dv(10, { ice: true }), R(9, { ice: true }), T2(15, { rise: -2 }), R(9, { ice: true, cp: true }),
    B(8), H6, B(4), H6, R(10), S(12), R(12), G(5, 'tap', { roof: 4, tip: true }), R(9, { cp: true }),
    T2(9, { rise: 4 }), R(9), T1(7, SUP), R(9), Dv(8), R(9), T2(14), R(16),
  ],
  /* Coil Yard (hard): springs at the lip launch you up cliffs too high for both jumps; steer the landing. Taught over
     narrow pits, then wide ones with a spike on the far floor's edge, mixed with long jumps back down. */
  'coil-yard': [
    R(30), Sp(3, 8), R(12), Sp(4, 9), R(10, { cp: true }),
    G(7, 'one'), R(9), Sp(7, 10), R(10), G(12, 'two', { rise: -4 }), R(10, { cp: true }),
    Sp(8, 9, { tip: true }), R(10), T2(13), R(9), Sp(9, 11), R(10, { cp: true }),
    G(14, 'two', { rise: -5 }), R(9), Sp(10, 10, { tip: true }), R(9), T1(7), R(10, { cp: true }),
    Sp(8, 12), R(9), T2(14), R(9), Sp(10, 9, { tip: true }), R(9), G(15, 'two', { rise: -6 }), R(16),
  ],
};

const LOOK: Record<string, Omit<SegLook, 'id'>> = {
  'cinder-bridge': { name: 'Cinder Bridge', description: 'Brittle slabs over embers. Keep moving.', trim: 'stripe', decor: 'works', sky: [['#2a1a16', 0.42], ['#38201a', 0.38], ['#4a281c', 0.34], ['#5c301e', 0.3]] },
  'rime-steps': { name: 'Rime Steps', description: 'Ice floors and cliffs. Keep your speed.', trim: 'neon', decor: 'hall', sky: [['#16263a', 0.42], ['#1c3048', 0.38], ['#243c56', 0.34], ['#2e4a66', 0.3]] },
  'plumb-line': { name: 'Plumb Line', description: 'Down the mine. Land short of the spikes.', trim: 'stripe', decor: 'cave', sky: [['#1a1814', 0.44], ['#221f1a', 0.4], ['#2a2620', 0.36], ['#322d26', 0.32]] },
  'chimney-row': { name: 'Chimney Row', description: 'Kick up seven chimneys, jump between them.', trim: 'moss', decor: 'city', sky: [['#1e2438', 0.42], ['#262e46', 0.38], ['#303a54', 0.34], ['#3c4862', 0.3]] },
  'glass-stair': { name: 'Glass Stair', description: 'Brittle slabs and chimneys. Tight jumps.', trim: 'neon', decor: 'works', sky: [['#1c1a2c', 0.42], ['#242238', 0.38], ['#2e2a46', 0.34], ['#383454', 0.3]] },
  'black-ice': { name: 'Black Ice', description: 'Ice all the way, dives at full speed.', trim: 'neon', decor: 'hall', sky: [['#0f1a26', 0.44], ['#142232', 0.4], ['#1a2a3e', 0.36], ['#22344a', 0.32]] },
  'coil-yard': { name: 'Coil Yard', description: 'Springs up the cliffs. Steer the landing.', trim: 'moss', decor: 'works', sky: [['#1a2420', 0.42], ['#20302a', 0.38], ['#283c34', 0.34], ['#30483e', 0.3]] },
  'feather-reach': { name: 'Feather Reach', description: 'Low gravity over the pits. Float, then land.', trim: 'neon', decor: 'garden', sky: [['#1a1e34', 0.42], ['#222844', 0.38], ['#2c3454', 0.34], ['#384264', 0.3]] },
  'shutter-row': { name: 'Shutter Row', description: 'Timed doors. Cross the bridges shut, the gates open.', trim: 'stripe', decor: 'city', sky: [['#221c2a', 0.42], ['#2a2234', 0.38], ['#342a40', 0.34], ['#3e324c', 0.3]] },
  'long-dark': { name: 'Long Dark', description: 'Brittle, ice, dives and chimneys in one long run.', trim: 'stripe', decor: 'cave', sky: [['#121218', 0.46], ['#18181f', 0.42], ['#1e1e27', 0.38], ['#26262f', 0.34]] },
};

const DEFS: Record<string, MapDef> = lazyRecord(() => Object.fromEntries(Object.entries(SEG_COURSES).map(([id, segs]) => [id, segCourse(segs, { id, ...LOOK[id] })])));

/* the pack's entries (shared/maps/courses.ts HARD_COURSES): par is the line's time x 1.25, rounded */
const E = (id: string, level: 3 | 4 | 5, par: number, idea: string, blurb: Omit<Blurb, 'en'>): CourseInfo & { blurb: Blurb } => ({ def: DEFS[id], length: 'Long', par, idea, level, blurb: { en: LOOK[id].description, ...blurb } });
export const LONG_SET: (CourseInfo & { blurb: Blurb })[] = lazyList(() => [
  E('cinder-bridge', 4, 77, 'Keep moving on brittle slabs', { es: 'Losas frágiles sobre brasas. No te detengas.', fr: 'Dalles fragiles sur des braises. Ne t\'arrête pas.', pt: 'Placas frágeis sobre brasas. Não pare.', de: 'Brüchige Platten über Glut. Bleib in Bewegung.', ja: 'もろい板の下は燃えさし。止まるな。' }),
  E('rime-steps', 4, 76, 'Ice floors and cliffs', { es: 'Suelos de hielo y acantilados. Mantén la velocidad.', fr: 'Sols de glace et falaises. Garde ta vitesse.', pt: 'Chão de gelo e penhascos. Mantenha a velocidade.', de: 'Eisböden und Klippen. Bleib schnell.', ja: '氷の床と崖。スピードを保て。' }),
  E('plumb-line', 4, 86, 'Land short of the spikes', { es: 'Baja por la mina. Aterriza antes de los pinchos.', fr: 'Descends la mine. Atterris avant les pics.', pt: 'Desça a mina. Aterrisse antes dos espinhos.', de: 'Den Schacht hinab. Vor den Stacheln landen.', ja: '鉱山を下りよう。トゲの手前に着地。' }),
  E('chimney-row', 4, 127, 'Wall kicks up chimneys', { es: 'Sube siete chimeneas a rebotes y salta entre ellas.', fr: 'Grimpe sept cheminées, saute entre elles.', pt: 'Suba sete chaminés e pule entre elas.', de: 'Sieben Schornsteine hoch, dazwischen springen.', ja: '7本の煙突を壁キックで登り、間を跳ぼう。' }),
  E('glass-stair', 5, 112, 'Brittle slabs and wall kicks', { es: 'Losas frágiles y chimeneas. Saltos justos.', fr: 'Dalles fragiles et cheminées. Sauts serrés.', pt: 'Placas frágeis e chaminés. Pulos precisos.', de: 'Brüchige Platten und Schornsteine. Knappe Sprünge.', ja: 'もろい板と煙突。シビアなジャンプ。' }),
  E('black-ice', 5, 92, 'Ice and dives', { es: 'Hielo todo el camino, caídas a toda velocidad.', fr: 'De la glace partout, des plongeons à pleine vitesse.', pt: 'Gelo o caminho todo, mergulhos a toda velocidade.', de: 'Eis bis zum Ende, Abstürze mit vollem Tempo.', ja: 'ずっと氷の上、全速力で飛び降りる。' }),
  E('long-dark', 5, 132, 'Every part, one long run', { es: 'Losas frágiles, hielo, caídas y chimeneas de una vez.', fr: 'Dalles fragiles, glace, plongeons et cheminées d\'une traite.', pt: 'Placas frágeis, gelo, mergulhos e chaminés de uma vez.', de: 'Brüchiges, Eis, Tiefen und Schornsteine in einem Lauf.', ja: 'もろい板、氷、飛び降り、煙突を一気に。' }),
  E('feather-reach', 4, 115, 'Float across in low gravity', { es: 'Low gravity over the pits. Float, then land.', fr: 'Low gravity over the pits. Float, then land.', pt: 'Low gravity over the pits. Float, then land.', de: 'Low gravity over the pits. Float, then land.', ja: 'Low gravity over the pits. Float, then land.' }),
  E('shutter-row', 4, 127, 'Time the doors', { es: 'Timed doors. Cross the bridges shut, the gates open.', fr: 'Timed doors. Cross the bridges shut, the gates open.', pt: 'Timed doors. Cross the bridges shut, the gates open.', de: 'Timed doors. Cross the bridges shut, the gates open.', ja: 'Timed doors. Cross the bridges shut, the gates open.' }),
  E('coil-yard', 3, 74, 'Springs up the cliffs', { es: 'Springs up the cliffs. Steer the landing.', fr: 'Springs up the cliffs. Steer the landing.', pt: 'Springs up the cliffs. Steer the landing.', de: 'Springs up the cliffs. Steer the landing.', ja: 'Springs up the cliffs. Steer the landing.' }),
]);
