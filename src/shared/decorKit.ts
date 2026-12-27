import { DECOR_Q, DECOR_SCALE, type DecorItem } from './mapArt';

export const KIT_THEMES = ['city', 'garden', 'cave', 'works', 'hall', 'beach', 'snow', 'space', 'farm', 'sport', 'castle', 'shapes', 'camp', 'market', 'harbor', 'holiday'] as const;
type KitTheme = (typeof KIT_THEMES)[number];
type KitView = 'side' | 'top' | 'both';
export interface KitKind { id: string; th: KitTheme; v: KitView; w: number; h: number; a: 'b' | 'c' | 't'; size: number; text?: boolean; live?: 1 | 2; auto?: boolean }
/* tiny, small, medium, large, huge: from the box's long side */
export const KIT_SIZES = ['Tiny', 'Small', 'Medium', 'Large', 'Huge'] as const;
const sizeOf = (w: number, h: number) => { const z = Math.max(w, h); return z < 0.6 ? 0 : z < 1.3 ? 1 : z < 2.3 ? 2 : z < 3.6 ? 3 : 4; };

/* id theme view w h anchor [flags: x text, 1 or 2 live (moves on Medium and High, or High only), a Auto's own] */
const ROWS = `
lamp city side 1.9 3 b 1a|bench city side 2 1 b a|chair hall side 0.8 1 b a|sign city side 1 1.6 b a|fence garden side 2 0.8 b a
railing city side 2 0.8 b a|crate works side 0.7 0.7 b a|barrel works side 0.6 0.7 b a|pot hall side 0.7 0.8 b a|grass garden side 0.8 0.4 b a
flower garden side 0.4 0.6 b a|puddle city side 1.4 0.15 b a|door city side 1 1.9 b a|mushroom cave side 0.6 0.55 b a|stalagmite cave side 0.7 0.8 b a
crystal cave side 0.8 0.8 b a|scaffold works side 1.4 4.5 b a|shelf hall side 2 2.6 b a|vine garden side 1.2 2.5 t 2a|ivy garden side 1.2 3 t a
stalactite cave side 1 1 t a|lantern city side 1 1.6 t 2a|banner hall side 1 1.6 t a|bunting garden side 6 1 t a|cable city side 6 0.6 t a
bird city side 0.5 0.4 b 2a|pipe works side 6 0.5 c a|vent works side 1 0.7 c a|window city side 1.4 1.8 c a|frame hall side 1.2 0.9 c a
awning city side 1.6 0.5 t a|chimney city side 0.8 1.7 b 1a|tower works side 2 3.6 b a|skyline city side 14 8 b a|hills garden side 14 7 b a
cloud city side 5.2 1.2 c a|star space side 0.3 0.3 c a|moon space side 1.8 1.5 c a
building city side 4 6 b|shop city side 3 2.6 b|hydrant city side 0.5 0.8 b|bin city side 0.6 0.85 b|busstop city side 2.2 2.2 b
car city side 3 1.2 b|mailbox city side 0.6 1.2 b
oak garden side 3 3.6 b|pine garden side 1.6 3 b|bush garden side 1.6 0.9 b|hedge garden side 2 1 b|tuft garden side 0.4 0.25 b
pebble garden side 0.35 0.15 b|log garden side 1.4 0.45 b|stump garden side 0.8 0.5 b|well garden side 1.6 1.8 b
sunflower garden side 0.6 1.8 b|trellis garden side 1.6 2.2 b
cavearch cave side 6 4 b|rock cave side 1.2 0.7 b|boulder cave side 2 1.4 b|minecart cave side 1.4 1.1 b|rails cave side 3 0.3 b
torch cave side 0.4 1.1 b|roots cave side 1.4 1.6 t|geode cave side 0.8 0.7 c
gear works both 1.4 1.4 c|girder works side 4 0.6 c|crane works side 5 6 b|tank works side 2 2.2 b|bolt works both 0.22 0.22 c
hook works side 0.6 2 t|stack works side 1.2 5 b|ladder works side 0.8 3 b|pallet works side 1.3 0.35 b
column hall side 0.9 4 b|statue hall side 1.2 2.8 b|clock hall side 1 1 c|chandelier hall side 2 1.5 t|curtain hall side 2.2 3 t
piano hall side 2.4 1.6 b|trophy hall side 0.6 0.9 b|vase hall side 0.5 0.8 b
palm beach side 2.6 3.8 b|umbrella beach side 2 2.2 b|shell beach both 0.4 0.3 b|sandcastle beach side 1.6 1.3 b|wave beach side 4 0.8 c
surfboard beach side 0.5 2.1 b|lifebuoy beach both 0.8 0.8 c|deckchair beach side 1.2 1 b|ship beach side 8 3.2 b|pier beach side 4 1.6 b
snowman snow side 1.5 2 b|snowpine snow side 1.6 3 b|igloo snow side 2.6 1.5 b|drift snow side 2 0.5 b|sled snow side 1.2 0.5 b
cabin snow side 3.6 3 b
planet space both 2.6 1.8 c|rocket space side 1.6 4.2 b|satellite space both 1.8 1 c|asteroid space both 1.2 1 c
dish space side 2 2.4 b|nebula space both 6 4 c|dome space side 3 1.6 b|starfield space both 3 2 c
barn farm side 4 3.6 b|hay farm side 1 0.9 b|silo farm side 1.6 5 b|windmill farm side 3 5 b|scarecrow farm side 1.2 1.9 b
corn farm side 2 1.3 b|tractor farm side 2.4 1.6 b|trough farm side 1.2 0.5 b|pumpkin farm both 0.7 0.55 b
farmgate farm side 2 1 b
stand sport side 8 3 b|scoreboard sport side 3 1.8 c x|floodlight sport side 1.6 5 b|cone sport side 0.5 0.6 b|podium sport side 2.4 1.2 b
keep castle side 2 5 b|rampart castle side 4 2 b|gatehouse castle side 3.2 3.6 b|sconce castle side 0.4 0.8 c|shield castle both 0.8 1 c
throne castle side 1.2 1.9 b|chest castle both 1 0.7 b|archwin castle side 1 1.6 c
block shapes both 1 1 c|beam shapes both 4 0.4 c|arch shapes side 3 2 b|tube shapes both 3 0.4 c|stripes shapes both 3 1 c
board shapes both 2 1 c x|disc shapes both 1 1 c|stairs shapes side 2 2 b
hex shapes both 1 0.9 c|paint shapes both 4 0.15 c|chevrons shapes top 2 0.9 c|arrow shapes top 1.4 0.9 c
rug hall top 3 2 c|ruground hall top 2 2 c|tiles city top 2 2 c|cratetop works top 1 1 c|treetop garden top 2.6 2.6 c
bushtop garden top 1.2 1.2 c|rocktop cave top 1 0.8 c|pond garden top 3 2 c|puddletop city top 1.6 1 c|number sport top 1 1.2 c x
conetop sport top 0.6 0.6 c|benchtop city top 2 0.8 c|lightpool city top 3 3 c|pennants hall top 3 0.5 c|roof city top 3 2.4 c
bed garden top 2 1 c|umbrellatop beach top 1.8 1.8 c|fountain city top 2.4 2.4 c
court sport top 6 4 c|crosswalk city top 2 3 c|stones garden top 2.4 0.7 c|leaves garden top 1 1 c`;

const ROWS2 = `
campfire camp side 1.4 1.3 b 2|dometent camp side 2.4 1.5 b|woodpile camp side 1.6 0.9 b|chopblock camp side 0.9 0.95 b|lanternpost camp side 1.8 2.4 b
hanglantern camp side 0.8 1.1 t|canoe camp side 3 0.7 b|picnic camp side 2.2 1 b|blanket camp top 2 1.4 c|bedroll camp side 1.4 0.45 b
kettle camp side 0.7 0.6 b|signpost camp side 1.4 2 b|campfiretop camp top 1.4 1.4 c 2|tenttop camp top 2 1.8 c|logseat camp top 1.6 0.6 c
stumptop camp top 0.9 0.9 c|firewoodtop camp top 1.2 0.8 c|owl camp side 0.5 0.7 b|jar camp side 0.6 0.6 b|hammock camp side 3 1.4 b
clothesline camp side 4 1.6 b|rockingchair camp side 1.1 1.2 b|guitar camp side 0.6 1.3 b
stall market side 3 2.6 b|fruitcrate market side 0.9 0.6 b|sacks market side 1 0.7 b|barrow market side 1.6 0.95 b|cart market side 2.4 1.5 b
flowerbucket market side 0.6 0.95 b|jars market side 1 0.6 b|baskets market side 1.2 0.6 b|stalltop market top 3 2 c|crates3 market side 1.6 1.4 b
bread market side 0.9 0.4 b|teaset market side 0.9 0.45 b|parasol market side 2.4 2.6 b|menuboard market side 0.9 1.4 b x|lightstring market side 6 0.9 t
lightstringtop market top 6 0.6 c|producetop market top 1.2 1 c|sacktop market top 0.8 0.8 c|cafetop market top 1.8 1.4 c|awning2 market side 2 0.7 t
planter market side 1.6 0.7 b
dock harbor side 5 1.5 b|rowboat harbor side 2.4 0.8 b|sailboat harbor side 3 3.5 b|lighthouse harbor side 1.8 5.8 b|bollard harbor side 0.5 0.6 b
rope harbor side 0.9 0.4 b|nets harbor side 2 1.6 b|gull harbor side 0.7 0.5 b|fishcrate harbor side 1 0.55 b|anchor harbor side 1 1.2 b
docktop harbor top 4 1.6 c|boattop harbor top 2.6 1.2 c|lilypads harbor top 1.6 1.2 c|reeds harbor side 1 1.1 b|reedstop harbor top 1 1 c
ripples harbor top 2 1 c|pierlamp harbor side 0.8 2.7 b|boathouse harbor side 2.8 2.4 b
flowerbed garden side 2 0.6 b|rosebush garden side 1.2 1 b|birdbath garden side 0.9 1 b|gnome garden side 0.5 0.85 b|picketfence garden side 2 0.9 b
leafpile garden side 1.2 0.45 b|moss garden side 1 0.22 b|fern garden side 1 0.8 b|blossom garden side 3 3.6 b|willow garden side 3.4 4 b
birch garden side 1.6 3.6 b|roundbush garden side 1.1 1 b|grassclump garden side 1 0.55 b|daisies garden side 0.9 0.45 b|watercan garden side 0.8 0.55 b
snail garden side 0.6 0.35 b|swing garden side 1.8 2.4 b|gazebo garden side 3.4 3.4 b|flowerstop garden top 1 1 c|tufttop garden top 0.6 0.6 c
mosstop garden top 1.2 0.9 c|pebbletop garden top 0.8 0.5 c|petals garden top 0.8 0.8 c|hedgetop garden top 2.4 1 c|vegbed garden top 2 1.2 c
pinetop garden top 1.8 1.8 c|blossomtop garden top 2.4 2.4 c|mushtop garden top 0.8 0.8 c|crack city top 1 1 c
oldlamp city side 1.2 3.3 b|parkbench city side 2 1.1 b|kiosk city side 2 2.4 b|bike city side 1.8 1.1 b|potplant city side 0.8 1.5 b
cafetable city side 2 1.2 b|townhouse city side 3 4.8 b|cottage city side 3.6 3 b|clocktower city side 2 6.5 b|fountain2 city side 2.2 1.6 b
bakery city side 3.4 3 b|chimneypot city side 0.6 0.9 b|cat city side 0.6 0.6 b|dog city side 0.9 0.65 b|plantertop city top 1.6 0.6 c
chimneytop city top 0.7 0.7 c|skylight city top 1 0.8 c|roofgreen city top 2.4 2 c
glowshroom cave side 0.8 0.8 b|crystalcluster cave side 1.2 1 b|minelamp cave side 0.6 0.9 t|supports cave side 3 3 b|pickaxe cave side 1 1.1 b
oreveins cave side 1.6 1 c|pool cave side 2.4 0.3 b|cavemoss cave side 1.6 0.25 b|bats cave side 1 0.5 t|shroomtop cave top 1 1 c
crystaltop cave top 1 1 c|rubble cave side 1.4 0.5 b|rubbletop cave top 1.4 1 c
toolbox works side 0.9 0.6 b|workbench works side 2.2 1.3 b|forklift works side 2.2 2 b|container works side 4 2.1 b|valve works side 0.8 0.8 c
lockers works side 1.8 2 b|boxes works side 1.4 1.2 b|palletop works top 1.3 1.1 c|boxestop works top 1.4 1.2 c
bookcase hall side 2 2.6 b|fireplace hall side 2.4 2.4 b 2|armchair hall side 1.4 1.2 b|painting hall side 1.6 1.2 c|candles hall side 0.7 1.1 b 2
tallplant hall side 0.9 1.6 b|grandclock hall side 1 2.9 b|sofa hall side 2.6 1.2 b|floorlamp hall side 0.9 1.8 b|sleepcat hall side 0.8 0.4 b
teatable hall side 1.4 0.9 b|armchairtop hall top 1.2 1.2 c|sofatop hall top 2.4 1 c|bookstop hall top 2 0.6 c|plantop hall top 1 1 c
snowcap snow side 3 0.5 b|snowbank snow side 3 0.8 b|snowfort snow side 2.4 1.1 b|snowlamp snow side 1 3 b|chalet snow side 4 3.6 b
snowoak snow side 2.6 3.2 b|smallpine snow side 0.9 1.4 b|snowtop snow top 1.4 1 c|drifttop snow top 2 1 c|snowpinetop snow top 1.8 1.8 c
footprints snow top 1.6 0.6 c
haystack farm side 2 1.3 b|sheep farm side 1 0.8 b|railfence farm side 3 1 b|appletree farm side 2.6 3.2 b|pumpkins farm side 1.6 0.6 b
haycart farm side 2.4 1.6 b|beehive farm side 0.7 0.85 b|milkcans farm side 1 0.8 b|cabbages farm side 1.6 0.4 b|balestop farm top 1.2 0.8 c
fieldrows farm top 3 2 c|pumpkintop farm top 0.7 0.7 c|sheeptop farm top 0.8 0.6 c
jackolantern holiday side 0.8 0.8 b 2|wreath holiday side 1 1 c|gifts holiday side 1.2 0.8 b|xmastree holiday side 2 3.4 b|paperlantern holiday side 0.8 1.4 t
roses holiday side 0.6 0.85 b|candle holiday side 0.35 0.7 b 2|streamers holiday side 4 1 t|stockings holiday side 1.6 0.8 t|garland holiday side 4 0.8 t
harvestbasket holiday side 1 0.7 b|leafpiletop holiday top 1.2 1.2 c|lanterntop holiday top 0.8 0.8 c
beachhut beach side 2 2.5 b|bucket beach side 0.7 0.6 b|driftwood beach side 1.6 0.4 b|dunegrass beach side 1.2 0.85 b|shellstop beach top 1 0.6 c
boardwalk beach top 3 1 c|tallbanner castle side 0.8 2 t|barrelstack castle side 1.8 1.4 b|longtable castle side 3 1.1 b|kitbag sport side 1 0.6 b
greenhouse space side 3 1.6 b|rover space side 1.8 1.1 b|moonbase space side 4 1.55 b`;

export const KIT: KitKind[] = (ROWS + '\n' + ROWS2).split(/[|\n]/).map((r) => r.trim()).filter(Boolean).map((r) => {
  const [id, th, v, w, h, a, f = ''] = r.split(/\s+/);
  const k: KitKind = { id, th: th as KitTheme, v: v as KitView, w: +w, h: +h, a: a as KitKind['a'], size: sizeOf(+w, +h) };
  if (f.includes('x')) k.text = true;
  if (f.includes('1')) k.live = 1;
  if (f.includes('2')) k.live = 2;
  if (f.includes('a')) k.auto = true;
  return k;
});
export const KIT_BY_ID: Record<string, KitKind> = Object.fromEntries(KIT.map((k) => [k.id, k]));
/* a tint from a small fixed set, mixed into the prop's own colors and kept under the walls (decor/pal.ts tintPal); never
   a team color. 0 is the pack's own. */
export const KIT_TINTS = [
  { id: 'amber', hex: '#e0b050' }, { id: 'moss', hex: '#7fa35a' }, { id: 'teal', hex: '#5fa89a' },
  { id: 'sand', hex: '#d8c08a' }, { id: 'slate', hex: '#9aa4b6' }, { id: 'plum', hex: '#a88ab0' },
] as const;
/* the size buttons: Small, Medium, Large and Huge as a scale (the slider goes anywhere in DECOR_SCALE) */
export const KIT_SCALES = [['Small', 50], ['Medium', 100], ['Large', 150], ['Huge', 250]] as const;

/* ---------- placing ---------- */
/* a point in tiles to the stored eighths: half tiles, or free (Alt) to an eighth */
export const snapQ = (v: number, free = false) => (free ? Math.round(v * DECOR_Q) : Math.round(v * 2) * (DECOR_Q / 2));
export const clampScale = (s: number) => Math.round(Math.max(DECOR_SCALE[0], Math.min(DECOR_SCALE[1], s)));
/* a turn by a step (degrees), kept 0 to 359 */
export const turnBy = (r: number, d: number) => (((Math.round(r + d) % 360) + 360) % 360);
export const FLIP = 1, FRONT = 2;
export const flipped = (it: DecorItem) => !!(it[5] & FLIP);
export const front = (it: DecorItem) => !!(it[5] & FRONT);
/* the prop's own box (tiles, around its anchor, at 100%) */
export function localBox(k: Pick<KitKind, 'w' | 'h' | 'a'>): [number, number, number, number] {
  return k.a === 'b' ? [-k.w / 2, -k.h, k.w / 2, 0] : k.a === 't' ? [-k.w / 2, 0, k.w / 2, k.h] : [-k.w / 2, -k.h / 2, k.w / 2, k.h / 2];
}
/* the item's drawing transform in tiles: [a, b, c, d, e, f] as canvas transform() takes it (turn about the anchor, then
   flip and scale) */
export function itemMatrix(it: DecorItem): [number, number, number, number, number, number] {
  const k = it[3] / 100, r = (it[4] * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r), fx = flipped(it) ? -k : k;
  const q = (v: number) => Math.round(v * 1e6) / 1e6;
  return [q(c * fx), q(s * fx), q(-s * k), q(c * k), it[1] / DECOR_Q, it[2] / DECOR_Q];
}
/* the item's box on the map (tiles), turned and scaled; null for a kind this page doesn't know */
export function itemBox(it: DecorItem): [number, number, number, number] | null {
  const kind = KIT_BY_ID[it[0]];
  if (!kind) return null;
  const [x0, y0, x1, y1] = localBox(kind), [a, b, c, d, e, f] = itemMatrix(it);
  const xs: number[] = [], ys: number[] = [];
  for (const [x, y] of [[x0, y0], [x1, y0], [x0, y1], [x1, y1]]) { xs.push(a * x + c * y + e); ys.push(b * x + d * y + f); }
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}
/* is a map point (tiles) on the item (inside its turned box, with a margin in tiles) */
export function itemHit(it: DecorItem, x: number, y: number, pad = 0): boolean {
  const kind = KIT_BY_ID[it[0]];
  if (!kind) return false;
  const [a, b, c, d, e, f] = itemMatrix(it), det = a * d - b * c;
  if (!det) return false;
  const dx = x - e, dy = y - f, lx = (d * dx - c * dy) / det, ly = (-b * dx + a * dy) / det, k = it[3] / 100;
  const [x0, y0, x1, y1] = localBox(kind), p = pad / Math.max(0.05, k);
  /* (small props get a box of at least half a tile to catch) */
  const mx = Math.max(0, 0.25 / k - (x1 - x0) / 2), my = Math.max(0, 0.25 / k - (y1 - y0) / 2);
  return lx >= x0 - p - mx && lx <= x1 + p + mx && ly >= y0 - p - my && ly <= y1 + p + my;
}
/* a new item of a kind at a point (tiles) */
export const newItem = (id: string, x: number, y: number, o: { s?: number; r?: number; flip?: boolean; front?: boolean; c?: number; t?: string; free?: boolean } = {}): DecorItem => {
  const it: DecorItem = [id, Math.max(0, snapQ(x, o.free)), Math.max(0, snapQ(y, o.free)), clampScale(o.s ?? 100), turnBy(o.r ?? 0, 0), (o.flip ? FLIP : 0) | (o.front ? FRONT : 0), o.c ?? 0];
  if (o.t) it.push(o.t);
  return it;
};
/* which kinds a map's view lists first: side for gravity, top for top-down */
export const kitFor = (gravity: boolean, view: 'map' | 'all' = 'map') => KIT.filter((k) => view === 'all' || k.v === 'both' || k.v === (gravity ? 'side' : 'top'));
