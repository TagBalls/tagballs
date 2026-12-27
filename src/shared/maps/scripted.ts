import type { MapDef } from '../map';
import { q, type ArtItem, type MapArt } from '../mapArt';
import { Half, finish } from './builder';
import { lazyList, lazySet } from './lazy';

type P = [number, number];
const HW = 22, HH = 21;
/* a tile's twin on blue's half */
const twin = ([x, y]: P): P => [2 * HW - 1 - x, HH - 1 - y];
const key = ([x, y]: P) => `${x},${y}`;

/* the shared base: flag, spawns, two posts guarding the front and a boost in each back corner */
function base(): Half {
  const h = new Half(HW, HH);
  h.put('R', [3, 10]).put('r', [2, 7], [2, 13], [5, 8], [5, 12]);
  h.rect(7, 4, 1, 4).rect(7, 13, 1, 4);
  h.put('o', [3, 3], [3, 17]);
  return h;
}

/* a floor marking (map art, looks only) */
function marks(items: ArtItem[]): MapArt {
  return { layers: [{ id: 'smark', name: 'Markings', at: 'under', items }] };
}
const rectArt = (x: number, y: number, w: number, h: number, o: Partial<ArtItem>): ArtItem => ({ k: 'rect', x: q(x + w / 2), y: q(y + h / 2), p: [q(w), q(h)], ...o });
const ellArt = (cx: number, cy: number, w: number, h: number, o: Partial<ArtItem>): ArtItem => ({ k: 'ell', x: q(cx), y: q(cy), p: [q(w), q(h)], ...o });

function make(h: Half, meta: { id: string; name: string; description: string; tags: string[] }, script: string, extra: Partial<MapDef> = {}): MapDef {
  const def = finish(h.smooth({ convex: true, concave: true }), { ...meta, mode: 'ctf', rotate: true });
  return { ...def, tags: ['scripted', ...meta.tags], script, ...extra };
}

/* ---------- Hilltop ---------- */
function hilltop(): MapDef {
  const h = base();
  h.rect(11, 3, 3, 2).rect(11, 16, 3, 2);
  h.put('*', [12, 8], [12, 12]);
  h.put('o', [10, 7], [10, 13]);
  h.put('%', [17, 2], [17, 18]);
  h.put('@', [16, 10]);
  /* a wall down the middle: the only way across is over the hill */
  h.rect(21, 1, 1, 5).rect(21, 15, 1, 5);
  h.put('%', [21, 10]);
  const script = `# Hilltop: hold the hill alone. Every 10 s held is a point.
area hill = rect(19, 7, 6, 7)
var red_t = 0
var blue_t = 0

on start {
  say("Hold the hill alone to score")
}

every 1 {
  let r = count(hill, red)
  let b = count(hill, blue)
  if r > 0 and b == 0 {
    red_t = red_t + 1
    show("Hill", "Red holds")
  } else if b > 0 and r == 0 {
    blue_t = blue_t + 1
    show("Hill", "Blue holds")
  } else if r > 0 {
    show("Hill", "Contested")
  } else {
    show("Hill", "Empty")
  }
  if red_t >= 10 {
    red_t = 0
    addscore(red, 1)
    say("Red scores from the hill")
  }
  if blue_t >= 10 {
    blue_t = 0
    addscore(blue, 1)
    say("Blue scores from the hill")
  }
  show("Red", str(red_t) + " of 10")
  show("Blue", str(blue_t) + " of 10")
}
`;
  return make(h, { id: 'hilltop', name: 'Hilltop', description: 'Hold the hill in the middle alone: every 10 s there is a point. Caps count too.', tags: ['fun', 'team-play'] }, script, {
    art: marks([rectArt(19, 7, 6, 7, { f: '#ffd23f', o: 0.22, c: '#ffd23f', w: 3, cr: 10, fx: { glow: 8, an: 'pulse', sp: 1 } })]),
  });
}

/* ---------- Sluice ---------- */
function sluice(): MapDef {
  const h = base();
  /* the middle wall, open top and bottom; the sluice (a button wall, shut) in the middle */
  h.rect(21, 1, 1, 19).clear(21, 2, 1, 3).clear(21, 16, 1, 3);
  h.put('d', [21, 9], [21, 10], [21, 11]);
  const btn: P = [17, 10];
  h.put('x', btn);
  h.put('*', [14, 6], [14, 14]);
  h.put('o', [12, 10]);
  h.put('%', [18, 3], [18, 17]);
  h.rect(11, 3, 2, 2).rect(11, 16, 2, 2);
  const [bx, by] = twin(btn);
  const script = `# Sluice: the door in the middle opens every 25 s, or when
# a button by it is pressed. 8 s later it slams shut.
var shut_in = 0
var open_in = 25

func open_sluice(text) {
  if shut_in > 0 { return }
  open(wall(21, 9))
  shut_in = 8
  say(text)
}

on press button(${btn[0]}, ${btn[1]}) {
  open_sluice("Red opens the sluice")
}

on press button(${bx}, ${by}) {
  open_sluice("Blue opens the sluice")
}

every 1 {
  if shut_in > 0 {
    shut_in = shut_in - 1
    if shut_in == 0 {
      close(wall(21, 9))
      open_in = 25
      say("The sluice slams shut")
    }
  } else {
    open_in = open_in - 1
    if open_in <= 0 { open_sluice("The sluice opens") }
  }
  if shut_in > 0 {
    show("Sluice", "shuts in " + shut_in)
  } else {
    show("Sluice", "opens in " + open_in)
  }
}
`;
  return make(h, { id: 'sluice', name: 'Sluice', description: 'The short way through the middle opens every 25 s or at a button, then slams shut on whoever is in it.', tags: ['fast', 'chaotic'] }, script, {
    buttonHold: { [key(btn)]: 0, [key(twin(btn))]: 0 },
  });
}

/* ---------- Cloudburst ---------- */
function cloudburst(): MapDef {
  const h = base();
  /* a pillar in the middle */
  h.rect(20, 8, 2, 5);
  const orbs: P[] = [[10, 2], [10, 18], [16, 6], [16, 14]];
  h.put('%', ...orbs);
  h.put('*', [13, 9], [13, 11], [18, 2], [18, 18]);
  h.put('o', [9, 6], [9, 14]);
  h.rect(13, 3, 1, 3).rect(13, 15, 1, 3);
  /* the orbs in pairs: each one and its twin on blue's half, so a burst is fair */
  const all = orbs.flatMap((p) => [p, twin(p)]);
  const lines = all.map(([x, y], i) => `  if i == ${i} { return powerup(${x}, ${y}) }`).join('\n');
  const script = `# Cloudburst: powerups never come back by themselves.
# Every 20 s two pairs that were taken fall back in.
var next = 20

# the orbs, two by two: one on each half
func orb(i) {
${lines}
  return nil
}

# brings back pair p; answers how many came back
func burst(p) {
  let n = 0
  if not isup(orb(p * 2)) {
    respawn(orb(p * 2))
    n = n + 1
  }
  if not isup(orb(p * 2 + 1)) {
    respawn(orb(p * 2 + 1))
    n = n + 1
  }
  return n
}

on start {
  let i = 0
  while i < 8 {
    respawn(orb(i))
    i = i + 1
  }
  say("Powerups fall every 20 s")
}

every 1 {
  next = next - 1
  if next <= 0 {
    next = 20
    let start = random(0, 3)
    let pairs = 0
    let n = 0
    let i = 0
    while i < 4 and pairs < 2 {
      let got = burst((start + i) % 4)
      if got > 0 {
        pairs = pairs + 1
        n = n + got
      }
      i = i + 1
    }
    if n > 0 { say("Cloudburst: " + n + " powerups") }
  }
  show("Cloudburst in", next)
}
`;
  return make(h, { id: 'cloudburst', name: 'Cloudburst', description: 'Eight powerups that never respawn on their own. Every 20 s two pairs fall back in.', tags: ['powerups', 'fun'] }, script, {
    tileRest: Object.fromEntries(all.map((p) => [key(p), -1])),
  });
}

/* ---------- Second Wind ---------- */
function secondWind(): MapDef {
  const h = base();
  /* red's wind tunnel along the top: a shut door by the base, red boosts inside, open at the far end */
  h.rect(8, 4, 14, 1);
  h.put('d', [8, 1], [8, 2], [8, 3]);
  const boosts: P[] = [[11, 2], [16, 2]];
  h.put('m', ...boosts);
  h.put('*', [13, 8], [13, 12]);
  h.put('%', [18, 10]);
  h.put('o', [11, 15]);
  h.rect(15, 15, 2, 3);
  const door: P = [8, 1];
  const [dx, dy] = twin(door);
  const [b1, b2] = boosts.map(twin);
  const script = `# Second Wind: get capped on and your wind tunnel opens
# for 20 s, its boosts ready. Red's runs along the top,
# blue's along the bottom.
var red_wind = 0
var blue_wind = 0

on start {
  say("Capped on? Your tunnel opens")
}

on cap blue {
  red_wind = 20
  open(wall(${door[0]}, ${door[1]}))
  respawn(boost(${boosts[0][0]}, ${boosts[0][1]}))
  respawn(boost(${boosts[1][0]}, ${boosts[1][1]}))
  say("Red gets a second wind")
}

on cap red {
  blue_wind = 20
  open(wall(${dx}, ${dy}))
  respawn(boost(${b1[0]}, ${b1[1]}))
  respawn(boost(${b2[0]}, ${b2[1]}))
  say("Blue gets a second wind")
}

every 1 {
  if red_wind > 0 {
    red_wind = red_wind - 1
    show("Red tunnel", red_wind)
    if red_wind == 0 {
      reset(wall(${door[0]}, ${door[1]}))
      hide("Red tunnel")
      say("Red's tunnel shuts")
    }
  }
  if blue_wind > 0 {
    blue_wind = blue_wind - 1
    show("Blue tunnel", blue_wind)
    if blue_wind == 0 {
      reset(wall(${dx}, ${dy}))
      hide("Blue tunnel")
      say("Blue's tunnel shuts")
    }
  }
}
`;
  return make(h, { id: 'second-wind', name: 'Second Wind', description: 'Get capped on and your own boost tunnel opens for 20 s, straight to their base.', tags: ['offense', 'team-play'] }, script, {
    tileRest: Object.fromEntries([...boosts, ...boosts.map(twin)].map((p) => [key(p), -1])),
  });
}

/* ---------- Frenzy Bell ---------- */
function frenzyBell(): MapDef {
  const h = base();
  /* the bell: a button each side of the middle line, in a ring of posts */
  h.put('x', [21, 10]);
  h.put('#', [19, 8], [19, 12]);
  h.rect(12, 4, 3, 2).rect(12, 15, 3, 2);
  h.put('*', [16, 7], [16, 13]);
  h.put('o', [10, 10]);
  h.put('%', [17, 2], [17, 18]);
  const bell: P = [21, 10];
  const [tx, ty] = twin(bell);
  const script = `# Frenzy Bell: ring the bell in the middle and every tag
# scores a point for 30 s. Then it rests 15 s. Nobody rings
# it for 40 s and it rings itself.
var frenzy = 0
var rest = 0
var idle = 0
var red_tags = 0
var blue_tags = 0

func ring() {
  if frenzy > 0 or rest > 0 { return }
  frenzy = 30
  idle = 0
  red_tags = 0
  blue_tags = 0
  hide("Bell")
  say("Frenzy: tags score for 30 s")
}

on press button(${bell[0]}, ${bell[1]}) { ring() }
on press button(${tx}, ${ty}) { ring() }

on tag {
  if frenzy > 0 and ball != nil {
    addscore(ball.team, 1)
    if ball.team == red { red_tags = red_tags + 1 } else { blue_tags = blue_tags + 1 }
  }
}

every 1 {
  if frenzy > 0 {
    frenzy = frenzy - 1
    show("Frenzy", frenzy)
    show("Red tags", red_tags)
    show("Blue tags", blue_tags)
    if frenzy == 0 {
      rest = 15
      hide("Frenzy")
      hide("Red tags")
      hide("Blue tags")
      say("The frenzy ends")
    }
  } else if rest > 0 {
    rest = rest - 1
    show("Bell", "ready in " + rest)
  } else {
    idle = idle + 1
    show("Bell", "ready")
    if idle >= 40 { ring() }
  }
}
`;
  return make(h, { id: 'frenzy-bell', name: 'Frenzy Bell', description: 'Ring the bell in the middle and every tag scores a point for 30 s.', tags: ['chaotic', 'fun'] }, script, {
    buttonHold: { [key(bell)]: 0, [key(twin(bell))]: 0 },
    art: marks([ellArt(HW, 10.5, 6, 6, { c: '#ff8a3d', w: 4, f: '#ff8a3d', o: 0.18, fx: { glow: 10, an: 'pulse', sp: 2 } })]),
  });
}

export const SCRIPT_MAPS: MapDef[] = lazyList(() => [hilltop(), sluice(), cloudburst(), secondWind(), frenzyBell()]);
export const SCRIPT_MAP_IDS: Set<string> = lazySet(() => SCRIPT_MAPS.map((m) => m.id));

/* the examples as the editor and Try new stuff list them: what to try, a few words */
export const SCRIPT_MAP_TIPS: Record<string, string> = {
  hilltop: 'Sit on the gold hill with no one from the other team on it. 10 s is a point.',
  sluice: 'Roll over the button by the middle wall: the door opens for 8 s, then slams shut.',
  cloudburst: 'Take the powerups. Every 20 s, taken ones fall back in pairs.',
  'second-wind': 'Let them cap: your tunnel along the wall opens with its boosts for 20 s.',
  'frenzy-bell': 'Roll over the bell in the middle: for 30 s every tag is a point.',
};
