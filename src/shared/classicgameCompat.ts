import { LEGEND, LOW_WALL, MAT_CHAR, type MapDef, type WallMat } from './map';

interface CompatIssue {
  kind: string;
  count: number;
  /* short, for the badge: "12 ice" */
  label: string;
  note: string;
}

export const TILE_SWAP: Record<string, { kind: string; to: string; one: string; many: string; short: [string, string]; as: string }> = {
  i: { kind: 'ice', to: '.', one: 'ice tile', many: 'ice tiles', short: ['ice', 'ice'], as: 'floor' },
  u: { kind: 'mud', to: '.', one: 'mud tile', many: 'mud tiles', short: ['mud', 'mud'], as: 'floor' },
  z: { kind: 'shock', to: '.', one: 'shock floor tile', many: 'shock floor tiles', short: ['shock floor', 'shock floors'], as: 'floor' },
  '?': { kind: 'water', to: '.', one: 'water tile', many: 'water tiles', short: ['water', 'water'], as: 'floor' },
  '§': { kind: 'sand', to: '.', one: 'sand tile', many: 'sand tiles', short: ['sand', 'sand'], as: 'floor' },
  '°': { kind: 'ball-pit', to: '.', one: 'ball pit tile', many: 'ball pit tiles', short: ['ball pit tile', 'ball pit tiles'], as: 'floor' },
  '>': { kind: 'ramp', to: '.', one: 'ramp', many: 'ramps', short: ['ramp', 'ramps'], as: 'floor' },
  '<': { kind: 'ramp', to: '.', one: 'ramp', many: 'ramps', short: ['ramp', 'ramps'], as: 'floor' },
  '^': { kind: 'ramp', to: '.', one: 'ramp', many: 'ramps', short: ['ramp', 'ramps'], as: 'floor' },
  v: { kind: 'ramp', to: '.', one: 'ramp', many: 'ramps', short: ['ramp', 'ramps'], as: 'floor' },
  A: { kind: 'ramp', to: '.', one: 'ramp', many: 'ramps', short: ['ramp', 'ramps'], as: 'floor' },
  F: { kind: 'ramp', to: '.', one: 'ramp', many: 'ramps', short: ['ramp', 'ramps'], as: 'floor' },
  Z: { kind: 'ramp', to: '.', one: 'ramp', many: 'ramps', short: ['ramp', 'ramps'], as: 'floor' },
  X: { kind: 'ramp', to: '.', one: 'ramp', many: 'ramps', short: ['ramp', 'ramps'], as: 'floor' },
  [LOW_WALL]: { kind: 'low-wall', to: '.', one: 'low wall', many: 'low walls', short: ['low wall', 'low walls'], as: 'floor' },
  '=': { kind: 'rubber', to: '#', one: 'rubber wall', many: 'rubber walls', short: ['rubber wall', 'rubber walls'], as: 'wall' },
  '&': { kind: 'sticky', to: '#', one: 'sticky wall', many: 'sticky walls', short: ['sticky wall', 'sticky walls'], as: 'wall' },
  $: { kind: 'sticky', to: '#', one: 'sticky wall', many: 'sticky walls', short: ['sticky wall', 'sticky walls'], as: 'wall' },
  '+': { kind: 'magnet', to: '#', one: 'magnet wall', many: 'magnet walls', short: ['magnet wall', 'magnet walls'], as: 'wall' },
  '~': { kind: 'cushion', to: '#', one: 'cushion wall', many: 'cushion walls', short: ['cushion wall', 'cushion walls'], as: 'wall' },
  /* one-way walls and timed doors become floor, so the way through stays open */
  N: { kind: 'oneway', to: '.', one: 'one-way wall', many: 'one-way walls', short: ['one-way wall', 'one-way walls'], as: 'floor' },
  S: { kind: 'oneway', to: '.', one: 'one-way wall', many: 'one-way walls', short: ['one-way wall', 'one-way walls'], as: 'floor' },
  E: { kind: 'oneway', to: '.', one: 'one-way wall', many: 'one-way walls', short: ['one-way wall', 'one-way walls'], as: 'floor' },
  H: { kind: 'oneway', to: '.', one: 'one-way wall', many: 'one-way walls', short: ['one-way wall', 'one-way walls'], as: 'floor' },
  L: { kind: 'oneway', to: '.', one: 'one-way wall', many: 'one-way walls', short: ['one-way wall', 'one-way walls'], as: 'floor' },
  M: { kind: 'oneway', to: '.', one: 'one-way wall', many: 'one-way walls', short: ['one-way wall', 'one-way walls'], as: 'floor' },
  C: { kind: 'oneway', to: '.', one: 'one-way wall', many: 'one-way walls', short: ['one-way wall', 'one-way walls'], as: 'floor' },
  W: { kind: 'oneway', to: '.', one: 'one-way wall', many: 'one-way walls', short: ['one-way wall', 'one-way walls'], as: 'floor' },
  t: { kind: 'door', to: '.', one: 'timed door', many: 'timed doors', short: ['timed door', 'timed doors'], as: 'floor' },
  T: { kind: 'door', to: '.', one: 'timed door', many: 'timed doors', short: ['timed door', 'timed doors'], as: 'floor' },
  '8': { kind: 'conveyor', to: '.', one: 'conveyor tile', many: 'conveyor tiles', short: ['conveyor', 'conveyors'], as: 'floor' },
  '4': { kind: 'conveyor', to: '.', one: 'conveyor tile', many: 'conveyor tiles', short: ['conveyor', 'conveyors'], as: 'floor' },
  '6': { kind: 'conveyor', to: '.', one: 'conveyor tile', many: 'conveyor tiles', short: ['conveyor', 'conveyors'], as: 'floor' },
  '2': { kind: 'conveyor', to: '.', one: 'conveyor tile', many: 'conveyor tiles', short: ['conveyor', 'conveyors'], as: 'floor' },
  f: { kind: 'conveyor', to: '.', one: 'conveyor tile', many: 'conveyor tiles', short: ['conveyor', 'conveyors'], as: 'floor' },
  y: { kind: 'conveyor', to: '.', one: 'conveyor tile', many: 'conveyor tiles', short: ['conveyor', 'conveyors'], as: 'floor' },
  l: { kind: 'conveyor', to: '.', one: 'conveyor tile', many: 'conveyor tiles', short: ['conveyor', 'conveyors'], as: 'floor' },
  a: { kind: 'conveyor', to: '.', one: 'conveyor tile', many: 'conveyor tiles', short: ['conveyor', 'conveyors'], as: 'floor' },
  w: { kind: 'white-hole', to: '.', one: 'white hole', many: 'white holes', short: ['white hole', 'white holes'], as: 'floor' },
  O: { kind: 'bumper', to: '.', one: 'bumper', many: 'bumpers', short: ['bumper', 'bumpers'], as: 'floor' },
  U: { kind: 'gate-corner', to: 'g', one: 'gate corner', many: 'gate corners', short: ['gate corner', 'gate corners'], as: 'square gates' },
  I: { kind: 'gate-corner', to: 'g', one: 'gate corner', many: 'gate corners', short: ['gate corner', 'gate corners'], as: 'square gates' },
  J: { kind: 'gate-corner', to: 'g', one: 'gate corner', many: 'gate corners', short: ['gate corner', 'gate corners'], as: 'square gates' },
  K: { kind: 'gate-corner', to: 'g', one: 'gate corner', many: 'gate corners', short: ['gate corner', 'gate corners'], as: 'square gates' },
  d: { kind: 'bwall', to: '#', one: 'button wall (shut)', many: 'button walls (shut)', short: ['button wall', 'button walls'], as: 'wall' },
  D: { kind: 'bwall-open', to: '.', one: 'button wall (open)', many: 'button walls (open)', short: ['open button wall', 'open button walls'], as: 'floor' },
  P: { kind: 'exit', to: '.', one: 'portal exit', many: 'portal exits', short: ['portal exit', 'portal exits'], as: 'floor' },
  c: { kind: 'checkpoint', to: '.', one: 'checkpoint', many: 'checkpoints', short: ['checkpoint', 'checkpoints'], as: 'floor' },
  e: { kind: 'egg', to: 'Y', one: 'egg', many: 'eggs', short: ['egg', 'eggs'], as: 'a neutral flag' },
  '¦': { kind: 'laser', to: '#', one: 'laser', many: 'lasers', short: ['laser', 'lasers'], as: 'wall' },
  '¨': { kind: 'spike-trap', to: '.', one: 'spike trap', many: 'spike traps', short: ['spike trap', 'spike traps'], as: 'floor' },
  '¤': { kind: 'saw', to: '.', one: 'saw blade', many: 'saw blades', short: ['saw blade', 'saw blades'], as: 'floor' },
  '¬': { kind: 'crusher', to: '.', one: 'crusher', many: 'crushers', short: ['crusher', 'crushers'], as: 'floor' },
  '÷': { kind: 'crumble', to: '.', one: 'crumbling floor tile', many: 'crumbling floor tiles', short: ['crumbling floor', 'crumbling floors'], as: 'floor' },
  '£': { kind: 'spike-block', to: '#', one: 'spike block', many: 'spike blocks', short: ['spike block', 'spike blocks'], as: 'wall' },
  '¢': { kind: 'spike-block', to: '#', one: 'spike block', many: 'spike blocks', short: ['spike block', 'spike blocks'], as: 'wall' },
  '¥': { kind: 'spike-block', to: '#', one: 'spike block', many: 'spike blocks', short: ['spike block', 'spike blocks'], as: 'wall' },
  '¡': { kind: 'spike-switch', to: '.', one: 'floor switch', many: 'floor switches', short: ['floor switch', 'floor switches'], as: 'floor' },
  '¿': { kind: 'spike-press', to: '#', one: 'press switch', many: 'press switches', short: ['press switch', 'press switches'], as: 'wall' },
  '©': { kind: 'spike-timer', to: '#', one: 'timer switch', many: 'timer switches', short: ['timer switch', 'timer switches'], as: 'wall' },
};

const METAL_SWAP: (typeof TILE_SWAP)[string] = { kind: 'metal', to: '#', one: 'metal wall', many: 'metal walls', short: ['metal wall', 'metal walls'], as: 'wall' };
const BOUNCY_SWAP: (typeof TILE_SWAP)[string] = { kind: 'bouncy', to: '#', one: 'bouncy wall', many: 'bouncy walls', short: ['bouncy wall', 'bouncy walls'], as: 'wall' };

export function classicgameCompat(def: MapDef): { ok: boolean; issues: CompatIssue[] } {
  const tiles = new Map<string, { s: (typeof TILE_SWAP)[string]; n: number }>();
  for (const row of def.tiles ?? []) for (const c of row) {
    const s = TILE_SWAP[c];
    if (!s) continue;
    const t = tiles.get(s.kind);
    if (t) t.n++;
    else tiles.set(s.kind, { s, n: 1 });
  }
  for (const [k, mt] of Object.entries(def.wallMat ?? {})) {
    const [x, y] = k.split(',').map(Number);
    const c = def.tiles?.[y]?.[x];
    if (c !== '#' && c !== '7' && c !== '9' && c !== '1' && c !== '3') continue;
    const s = mt === 'metal' ? METAL_SWAP : mt === 'bouncy' ? BOUNCY_SWAP : TILE_SWAP[MAT_CHAR[mt as WallMat] ?? ''];
    if (!s) continue;
    const t = tiles.get(s.kind);
    if (t) t.n++;
    else tiles.set(s.kind, { s, n: 1 });
  }
  const issues: CompatIssue[] = [...tiles.values()].map(({ s, n }) => ({
    kind: s.kind,
    count: n,
    label: `${n} ${s.short[n === 1 ? 0 : 1]}`,
    note: `${n} ${n === 1 ? s.one : s.many} exported as ${s.as}`,
  }));
  const one = (kind: string, label: string, note: string) => issues.push({ kind, count: 1, label, note });
  const trips = new Map<string, number>();
  for (const [a] of def.oneWay ?? []) trips.set(`${a[0]},${a[1]}`, (trips.get(`${a[0]},${a[1]}`) ?? 0) + 1);
  const multi = [...trips.values()].filter((n) => n > 1).length;
  if (multi) issues.push({ kind: 'multi-exit', count: multi, label: `${multi} ${multi === 1 ? 'portal' : 'portals'} with several exits`, note: `${multi} ${multi === 1 ? 'portal' : 'portals'} with several exits exported with the likeliest one` });
  const set = (rec: Record<string, unknown> | undefined, fits: (c: string | undefined) => boolean) =>
    Object.keys(rec ?? {}).filter((k) => { const [x, y] = k.split(',').map(Number); return fits(def.tiles?.[y]?.[x]); }).length;
  const t34 = Object.entries(def.tileTeam ?? {}).filter(([k, t]) => t > 2 && set({ [k]: 1 }, (c) => c === 'p')).length;
  if (t34) issues.push({ kind: 'team-portal', count: t34, label: `${t34} green or gold ${t34 === 1 ? 'portal' : 'portals'}`, note: `${t34} green or gold ${t34 === 1 ? 'portal' : 'portals'} exported as neutral: ClassicGame has red and blue only` });
  const belts = set(def.conveyorSpeed, (c) => !!c && '8462fyla'.includes(c));
  if (belts) issues.push({ kind: 'conveyor-speed', count: belts, label: `${belts} conveyor ${belts === 1 ? 'speed' : 'speeds'}`, note: `${belts} conveyor ${belts === 1 ? 'speed' : 'speeds'} not kept: ClassicGame has none` });
  const kicks = set(def.bumperKick, (c) => c === 'O');
  if (kicks) issues.push({ kind: 'bumper-kick', count: kicks, label: `${kicks} bumper ${kicks === 1 ? 'kick' : 'kicks'}`, note: `${kicks} bumper ${kicks === 1 ? 'kick' : 'kicks'} not kept: ClassicGame has none` });
  const holes = set(def.holes, (c) => c === 'G' || c === 'w');
  if (holes) issues.push({ kind: 'hole-setting', count: holes, label: `${holes} hole ${holes === 1 ? 'setting' : 'settings'}`, note: `${holes} black or white hole ${holes === 1 ? 'strength or reach' : 'strengths or reaches'} not kept: ClassicGame's gravity wells have one strength` });
  const signs = Object.keys(def.signs ?? {}).length;
  if (signs) issues.push({ kind: 'signs', count: signs, label: `${signs} ${signs === 1 ? 'sign' : 'signs'}`, note: `${signs} ${signs === 1 ? 'sign' : 'signs'}: ClassicGame maps have none` });
  const curved = Object.keys(def.shapes ?? {}).length, drawn = def.drawn?.length ?? 0, styled = Object.keys(def.wallStyle ?? {}).length;
  if (curved) issues.push({ kind: 'curved', count: curved, label: `${curved} curved ${curved === 1 ? 'wall' : 'walls'}`, note: 'Uses curved walls' });
  if (drawn) issues.push({ kind: 'drawn', count: drawn, label: `${drawn} drawn ${drawn === 1 ? 'wall' : 'walls'}`, note: 'Uses drawn walls' });
  if (styled) issues.push({ kind: 'wall-styles', count: styled, label: 'wall styles', note: 'Uses wall styles' });
  if (def.mode === 'egg') one('eggball', 'Eggball mode', 'Eggball isn’t a ClassicGame mode');
  if (def.mode === 'rally') one('rally-mode', 'Rally mode', 'Rally isn’t a ClassicGame mode');
  if (def.tether) one('tether', def.tether === 'locked' ? 'locked tethers' : 'tethers', 'Tethers: ClassicGame has no ropes between balls');
  if (def.sling) one('sling', 'team sling', 'Team sling: ClassicGame has no way to launch a teammate');
  if (def.collisions) one('collisions', 'ball collisions', 'Ball collisions: ClassicGame balls always bump');
  if (def.tagging === false) one('tagging', 'no tagging', 'No tagging: ClassicGame always tags');
  if (def.terrain) one('terrain', 'terrain', 'Hills and banks: ClassicGame is flat');
  for (const [chars, kind, oneName, many, note] of [
    ['qs', 'loop', 'loop-de-loop', 'loops-de-loop', 'Uses loops-de-loop: ClassicGame has none'],
    ['V', 'cannon', 'cannon', 'cannons', 'Uses cannons: ClassicGame has none'],
    ['5', 'spring', 'spring', 'springs', 'Uses springs: ClassicGame has none'],
    ['0', 'fan', 'fan', 'fans', 'Uses fans: ClassicGame has none'],
    [':', 'low-gravity', 'low-gravity tile', 'low-gravity tiles', 'Uses low-gravity zones: ClassicGame has none'],
    ['|', 'gravity-flip', 'gravity flip tile', 'gravity flip tiles', 'Uses gravity flip zones: ClassicGame has none'],
    ['/', 'rail', 'grind rail', 'grind rails', 'Uses grind rails: ClassicGame has none'],
    [',', 'kicker', 'kicker', 'kickers', 'Uses kickers: ClassicGame has none'],
    ['-', 'swap-pad', 'swap pad', 'swap pads', 'Uses swap pads: ClassicGame has none'],
  ] as const) {
    let n = 0;
    for (const row of def.tiles ?? []) for (const c of row) if (chars.includes(c)) n++;
    if (n) issues.push({ kind, count: n, label: `${n} ${n === 1 ? oneName : many}`, note });
  }
  const objs = Array.isArray(def.objects) ? def.objects.length : 0;
  if (objs) issues.push({ kind: 'free-objects', count: objs, label: `${objs} free ${objs === 1 ? 'object' : 'objects'}`, note: 'Free objects: ClassicGame export not compatible' });
  const kinds = (ks: readonly string[]) => (Array.isArray(def.objects) ? def.objects.filter((o) => ks.includes(o?.kind)).length : 0);
  const hz = kinds(['laser', 'trap', 'saw', 'crusher']), mv = kinds(['platform', 'mfloor']), tr = Array.isArray(def.tracks) ? def.tracks.length : 0;
  if (hz) issues.push({ kind: 'hazard-objects', count: hz, label: `${hz} free ${hz === 1 ? 'hazard' : 'hazards'}`, note: 'Uses free lasers, spike traps, saws or crushers: ClassicGame has none' });
  if (mv) issues.push({ kind: 'moving', count: mv, label: `${mv} moving ${mv === 1 ? 'platform' : 'platforms'}`, note: 'Uses moving platforms or floors: ClassicGame has none' });
  if (tr) issues.push({ kind: 'tracks', count: tr, label: `${tr} ${tr === 1 ? 'track' : 'tracks'}`, note: 'Uses tracks: nothing moves along a path in ClassicGame' });
  const bands = kinds(['band']);
  if (bands) issues.push({ kind: 'elastic', count: bands, label: `${bands} elastic ${bands === 1 ? 'band' : 'bands'}`, note: 'Uses elastic bands: ClassicGame has none' });
  const cts = Array.isArray(def.contraptions) ? def.contraptions.length : 0;
  if (cts) {
    const motors = def.contraptions!.filter((c) => c?.kind === 'spinner' || c?.kind === 'pendulum').length;
    issues.push({ kind: 'contraptions', count: cts, label: `${cts} ${cts === 1 ? 'contraption' : 'contraptions'}`, note: motors === cts ? 'Uses spinning walls or pendulums: ClassicGame export not compatible' : 'Uses contraptions (moving walls, hinges, crates): ClassicGame export not compatible' });
  }
  const layers = Array.isArray(def.layers) ? def.layers.length : 0;
  if (layers) issues.push({ kind: 'layers', count: layers + 1, label: `${layers + 1} layers`, note: 'Layers: ClassicGame export not compatible' });
  if (def.gravity) one('gravity', 'gravity', 'Gravity is kept as a game mode hint only');
  if (def.mode === 'nf' && def.scoreIn !== 'own') one('nf-score', 'other end zone scoring', 'End zone colors swapped, so scoring stays the same');
  return { ok: issues.length === 0, issues };
}

/* Classic compatible maps (MapDef.classic): the tiles the classic game has, which the editor's palette offers. Stairs
   lead to other layers, which it doesn't have. */
const classicTiles = new Map<string, boolean>();
export function isClassicTile(c: string): boolean {
  let v = classicTiles.get(c);
  if (v === undefined) {
    v = !!LEGEND[c] && LEGEND[c].group !== 'Layers' && classicgameCompat({ tiles: [c], mode: 'ctf' } as MapDef).ok;
    classicTiles.set(c, v);
  }
  return v;
}
/* What keeps a classic compatible map from being classic: the compat list less its export notes (gravity goes as the
   classic gravity mode, and a neutral flag map's end zones are swapped to score the same) */
export const classicIssues = (def: MapDef) => classicgameCompat(def).issues.filter((i) => i.kind !== 'gravity' && i.kind !== 'nf-score');
