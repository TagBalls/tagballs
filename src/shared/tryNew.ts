import { ARROW_SPIN_LIVE } from './arrowSpinLive';
import type { MapDef } from './map';
import type { Rules } from './rules';
import type { SandboxBots } from './sandbox';
import { MINIS } from './minis';
import { MAP_ART_ON } from './mapArt';
import { goalOn } from './goal';
import { KNOCK_LIVE } from './knockLive';
import { BOXY_LIVE } from './boxyLive';
import { ARROWS_TILT_LIVE } from './arrowsTiltLive';
import { SCRIPT_MAPS, SCRIPT_MAP_TIPS } from './maps/scripted';

export interface TryItem {
  id: string;
  /* the row, a few words */
  name: string;
  group: string;
  /* a Sandbox map choice: a showcase or lab id, or a built-in map */
  map: string;
  at?: [number, number] | [number, number, number];
  near?: string;
  dx?: number;
  /* 0 Classic, 1 TagBalls (missing: as it is) */
  physics?: number;
  /* custom rules on top of the Sandbox's (rules.ts keys) */
  rules?: Rules;
  /* the bots to have (missing: as they are) */
  bots?: Partial<SandboxBots>;
  /* what to do there, shown under the row's name */
  tip?: string;
  has?: (def: MapDef) => boolean;
  /* no `near` tile on the map: its first spawn instead (mini-game arenas) */
  spot?: boolean;
}

const tile = (c: string) => (def: MapDef) => def.tiles.some((r) => r.includes(c));

export const TRY_GROUPS = ['Modes', 'Abilities', 'Mini-games', 'Hazards', 'Contraptions', 'Walls and floors', 'Gravity', 'Moving around', 'Layers', 'Game rules', 'Sand and ball pit', 'Map scripts', 'Experimental'] as const;

export const TRY_ITEMS: TryItem[] = [
  /* Jumping (shared/air.ts HOP): Space hops on a map with Jumping on */
  { id: 'jump', name: 'Jump over a gap', group: 'Moving around', map: 'lab-jump', at: [4.5, 4.5], tip: 'Jump (Space) hops. Clear the low wall, the spikes and the crumbling gap.', has: (d) => !!d.jump },
  /* smooth terrain (shared/terrain.ts, maps/terrainMaps.ts) */
  { id: 'rink', name: 'Rink: ride the banks', group: 'Moving around', map: 'rink', at: [20.5, 16.5], tip: 'Roll off the hill into the bank and ride round. Fast enough, you fly off the lip.', has: (d) => !!d.terrain },
  { id: 'skate-park', name: 'Skate park', group: 'Moving around', map: 'skate-park', at: [10.5, 18.5], tip: 'Drop into the halfpipe, carve the bowl, hit the spine and the kicker.', has: (d) => !!d.terrain },
  /* real ramps (shared/ramps.ts) and the Height tool's stamps (terrain.ts stamp), in Shape park */
  { id: 'ramps-real', name: 'Real ramps', group: 'Moving around', map: 'shape-park', at: [12.5, 21], tip: 'Roll up a ramp fast: you slow going up and fly off the top. Too slow, you roll back. Take the boost into the double ramp to fly its spikes.', has: (d) => d.tiles.some((r) => r.includes('>')) },
  { id: 'height-shapes', name: 'Height stamps', group: 'Moving around', map: 'shape-park', at: [4.5, 12.5], tip: 'A hill, a ridge, a crater, a mesa, a wedge, a half-pipe and a quarter pipe. Make your own with the Height tool.', has: (d) => !!d.terrain },
  /* the first wave of new modes (shared/modes.ts): each on its own map, with bots to play against */
  { id: 'race', name: 'Race', group: 'Modes', map: 'ringside', near: 'r', dx: 0, bots: { on: true, red: 1, blue: 2, mode: 'play' }, tip: 'Cross the lines in order. Your best lap comes back as a ghost.', has: (d) => d.mode === 'race' },
  { id: 'infect', name: 'Infection', group: 'Modes', map: 'graveyard', near: 'b', dx: 0, bots: { on: true, red: 2, blue: 2, mode: 'still' }, tip: 'Green balls are zombies. One touch turns you. Bots stand still until you set them to Play.', has: (d) => d.mode === 'infect' },
  { id: 'trails', name: 'Light trails', group: 'Modes', map: 'neon-yard', near: 'r', dx: 0, bots: { on: true, red: 1, blue: 2, mode: 'play' }, tip: 'Don’t touch a trail. Last one in wins the round.', has: (d) => d.mode === 'trails' },
  /* Knockout (shared/knock.ts), while KNOCK_LIVE */
  ...(KNOCK_LIVE ? [{ id: 'knock', name: 'Knockout', group: 'Modes', map: 'halo', near: 'r', dx: 0, bots: { on: true, red: 2, blue: 2, mode: 'play' as const }, tip: 'Knock them off the edge. Space heavy, Shift rope, F arrows.', has: (d: MapDef) => d.mode === 'knock' }] : []),
  { id: 'disc', name: 'Frisbee', group: 'Modes', map: 'meadow', near: 'e', dx: -2, bots: { on: true, red: 2, blue: 3, mode: 'play' }, tip: 'Holding the disc you can’t move. F or click to throw within 3 s.', has: (d) => d.mode === 'disc' },
  { id: 'hang', name: 'Hangout', group: 'Modes', map: 'hangout', at: [25, 13.5], tip: 'No score, no tagging. Try the ball pit, crates and trampolines.', has: (d) => d.mode === 'hang' },
  /* Reach the goal (shared/goal.ts, maps/goalMaps.ts): touch the goal to beat the map */
  { id: 'goal-solo', name: 'Reach the goal', group: 'Modes', map: 'goal-dash', near: 'r', dx: 0, tip: 'Take all five coins, then touch the checkered goal. One minute to finish.', has: (d) => goalOn(d) },
  { id: 'goal-climb', name: 'Reach the goal (gravity)', group: 'Modes', map: 'goal-climb', near: 'r', dx: 0, tip: 'Hop up the ledges to the goal on the top shelf. Your time starts when you move.', has: (d) => goalOn(d) },
  { id: 'goal-first', name: 'First to the goal', group: 'Modes', map: 'goal-rush', near: 'r', dx: 0, bots: { on: true, red: 0, blue: 2, mode: 'play' }, tip: 'Race the bots. The first ball on the goal wins.', has: (d) => goalOn(d) },
  /* hazards (shared/traps.ts, movers.ts) */
  { id: 'lasers', name: 'Lasers', group: 'Hazards', map: 'lab-big', at: [17.5, 4.5], tip: 'Always on, timed, wired and team lasers.' },
  { id: 'laser-spin', name: 'Spinning laser', group: 'Hazards', map: 'lab-big', at: [24.5, 1.5] },
  { id: 'laser-track', name: 'Laser on a track', group: 'Hazards', map: 'lab-big', at: [24.5, 10.5] },
  { id: 'spike-traps', name: 'Spike traps', group: 'Hazards', map: 'lab-big', at: [17.5, 42.5], tip: 'Timed, set off underfoot, and wired.' },
  { id: 'saws', name: 'Saws', group: 'Hazards', map: 'lab-big', at: [22.5, 47.5], tip: 'One circles its tile, others ride a track.' },
  { id: 'saws-multi', name: 'Several saws on one track', group: 'Hazards', map: 'lab-big', at: [21.5, 47.5], tip: 'Each starts at its own spot and way; one is faster. Edit the map to drag them along the track.' },
  { id: 'crusher', name: 'Crusher', group: 'Hazards', map: 'lab-big', at: [26.5, 50.5] },
  { id: 'crumble', name: 'Crumbling floors', group: 'Hazards', map: 'lab-big', at: [17.5, 50.5] },
  { id: 'movers', name: 'Moving wall and floor', group: 'Hazards', map: 'lab-big', at: [21.5, 54.2] },
  /* contraptions (shared/contraptions.ts) */
  { id: 'spinners', name: 'Spinning walls', group: 'Contraptions', map: 'lab-big', at: [14.5, 22.5] },
  { id: 'gears', name: 'Gears and a pendulum', group: 'Contraptions', map: 'lab-big', at: [19.5, 36.5] },
  { id: 'wired-motor', name: 'Motor on a button', group: 'Contraptions', map: 'lab-big', at: [34.5, 35.5] },
  { id: 'turnstile', name: 'Turnstile', group: 'Contraptions', map: 'lab-big', at: [35.5, 9.5] },
  { id: 'door', name: 'Swinging door', group: 'Contraptions', map: 'lab-big', at: [28.5, 10.2] },
  { id: 'slider', name: 'Sliding block', group: 'Contraptions', map: 'lab-big', at: [34.5, 11.5] },
  { id: 'crates', name: 'Crates on buttons', group: 'Contraptions', map: 'lab-big', at: [35.5, 14.6], tip: 'Light and heavy, 1×1 and 2×2. Shove one off and its door shuts.' },
  { id: 'tramp', name: 'Trampoline', group: 'Contraptions', map: 'lab-big', at: [39.5, 4.6] },
  { id: 'glass', name: 'Glass', group: 'Contraptions', map: 'lab-big', at: [43.5, 7.5] },
  { id: 'movable', name: 'Movable blocks and shapes', group: 'Contraptions', map: 'lab-layers', at: [16.5, 26.3] },
  { id: 'seesaw', name: 'See-saw', group: 'Contraptions', map: 'lab-gravity', at: [50.5, 33.4] },
  { id: 'bridge', name: 'Rope bridge', group: 'Contraptions', map: 'lab-gravity', at: [40.5, 32.4] },
  { id: 'pendulum-g', name: 'Pendulum (gravity)', group: 'Contraptions', map: 'lab-gravity', at: [29.5, 36.4] },
  { id: 'crates-g', name: 'Crates on a button (gravity)', group: 'Contraptions', map: 'lab-gravity', at: [22.6, 19.4] },
  /* the anvil, the cannonballs and the catapult (shared/contraptions.ts 'dropper', 'launcher', 'catapult') */
  { id: 'catapult', name: 'Catapult and anvil', group: 'Contraptions', map: 'sandbox-contraptions-gravity', at: [96.5, 22.5], tip: 'Roll up the long arm to its end: the anvil drops and up you go.', has: (d) => !!d.contraptions?.some((c) => c.kind === 'catapult') },
  { id: 'launcher', name: 'Cannonball launcher', group: 'Contraptions', map: 'sandbox-contraptions', at: [27.5, 19.5], tip: 'It fires every 3 s. Get hit and you fly.', has: (d) => !!d.contraptions?.some((c) => c.kind === 'launcher') },
  { id: 'anvil-td', name: 'Anvil slam (top-down)', group: 'Contraptions', map: 'sandbox-contraptions', at: [29.5, 23.5], tip: 'Step on the dashed ring: its shadow grows, then the anvil lands.', has: (d) => !!d.contraptions?.some((c) => c.kind === 'dropper') },
  /* walls and floors */
  { id: 'metal', name: 'Metal walls and anvil', group: 'Walls and floors', map: 'lab-layers', at: [14.5, 19.5], tip: 'Hit the metal corners: a clank, hardly any bounce. The anvil is very heavy: shove it, or boost into it.' },
  { id: 'materials', name: 'Wall materials', group: 'Walls and floors', map: 'lab-layers', at: [13.5, 18.6], tip: 'Plain, rubber, cushion, sticky, slick, ice.' },
  { id: 'sticky', name: 'Sticky walls, three grips', group: 'Walls and floors', map: 'lab-big', at: [34.5, 41] },
  { id: 'band-two', name: 'Elastic band, two-sided', group: 'Walls and floors', map: 'lab-big', at: [35.5, 43.8] },
  { id: 'band-one', name: 'Elastic band, one-sided', group: 'Walls and floors', map: 'lab-big', at: [34.8, 54.4] },
  { id: 'water', name: 'Water', group: 'Walls and floors', map: 'lab-big', at: [6, 6.5], tip: 'Shallow, normal and deep.' },
  /* abilities (shared/abilities.ts, maps/abilities.ts): each showcase turns its own on */
  { id: 'ab-grapple', name: 'Grapple', group: 'Abilities', map: 'lab-grapple-cave', near: 'r', dx: 1, tip: 'Hold Space toward the pointer to swing. Up and down reel the rope.', has: (d) => !!d.abilities },
  { id: 'ab-heavy', name: 'Heavy', group: 'Abilities', map: 'lab-grapple-cave', near: 'r', dx: 1, bots: { on: true, red: 0, blue: 2, mode: 'play' }, tip: 'Hold Shift to go heavy: fall fast, hit hard.', has: (d) => !!d.abilities },
  { id: 'ab-thrusters', name: 'Thrusters', group: 'Abilities', map: 'lab-thrusters', near: 'r', dx: 1, tip: 'Left and right fire each side, up both. Fly over the tower.', has: (d) => !!d.abilities },
  { id: 'ab-arrows', name: 'Arrows', group: 'Abilities', map: 'lab-arrows', near: 'r', dx: 1, bots: { on: true, red: 0, blue: 2, mode: 'play' }, tip: 'Hold Space to draw, let go to shoot at the pointer.', has: (d) => !!d.abilities },
  /* arrows' key aim and hit points, and Tilt switches (shared/arrowAim.ts, tiltSwitch.ts), while ARROWS_TILT_LIVE */
  ...(ARROWS_TILT_LIVE ? [
    { id: 'arrow-aim', name: 'Arrows: aim with the keys', group: 'Abilities', map: 'mini-longbow', near: 'r', spot: true, bots: { on: true, red: 0, blue: 2, mode: 'play' as const }, tip: ARROW_SPIN_LIVE ? 'Hold Space: left and right turn the aim, you coast. Let go to shoot. Four hits pop.' : 'Hold Space: the move keys aim, you coast. Let go to shoot. Four hits pop.', has: (d: MapDef) => d.abilities?.fx === 'damage' },
    { id: 'tilt-switch', name: 'Tilt switch', group: 'Moving around', map: 'lab-tilt', at: [7.5, 8.5] as [number, number], tip: 'Roll onto the switch: the whole floor tilts its way for 6 s.', has: (d: MapDef) => !!d.objects?.some((o) => o.kind === 'tilt') },
    { id: 'tilt-toggle', name: 'Tilt switch, toggle', group: 'Moving around', map: 'lab-tilt', at: [12.5, 8.5] as [number, number], tip: 'Tilted until pressed again.', has: (d: MapDef) => !!d.objects?.some((o) => o.kind === 'tilt') },
    { id: 'tilt-item', name: 'Tilt item', group: 'Moving around', map: 'lab-tilt', at: [16.5, 11.5] as [number, number], tip: 'Take the pad, roll, press H: the floor tilts the way you roll.', has: (d: MapDef) => !!d.objects?.some((o) => o.kind === 'item' && o.params?.it === 'tilt') },
  ] : []),
  { id: 'curved', name: 'Curved walls (CAD)', group: 'Walls and floors', map: 'lab-big', at: [42.6, 44.6] },
  /* map art (shared/mapArt.ts): looks only */
  { id: 'map-art', name: 'Map art', group: 'Walls and floors', map: 'lab-art', at: [8.5, 12.5], tip: 'Drawn art in layers: floor paint, glows, animations, a faint sky. Draw your own in the editor with Shift+B.', has: (d) => MAP_ART_ON && !!d.art },
  { id: 'free-objects', name: 'Free objects at angles', group: 'Walls and floors', map: 'lab-big', at: [38.2, 49.6] },
  { id: 'conveyor-speeds', name: 'Conveyor speeds', group: 'Walls and floors', map: 'lab-big', at: [31.5, 28.5] },
  /* gravity (shared/pieces.ts) */
  { id: 'swim', name: 'Swimming', group: 'Gravity', map: 'lab-gravity', at: [8.5, 36.4] },
  { id: 'climb', name: 'Sticky climb, slick wall', group: 'Gravity', map: 'lab-gravity', at: [19.5, 36.4] },
  { id: 'band-launch', name: 'Band launcher, rubber floor', group: 'Gravity', map: 'lab-gravity', at: [22.6, 36.4] },
  { id: 'lift', name: 'Lift (moving platform)', group: 'Gravity', map: 'lab-gravity', at: [26.5, 36.4] },
  { id: 'fan-spring', name: 'Fan and spring', group: 'Gravity', map: 'lab-gravity', at: [16.5, 36.4], tip: 'The fan lifts you to the deck; the spring there throws you to the rail.' },
  { id: 'rail', name: 'Grind rail', group: 'Gravity', map: 'lab-gravity', at: [18.6, 19.4] },
  { id: 'crumble-g', name: 'Crumbling floor (gravity)', group: 'Gravity', map: 'lab-gravity', at: [31.5, 19.4] },
  { id: 'flip', name: 'Gravity flip', group: 'Gravity', map: 'lab-gravity', at: [36.5, 19.4] },
  { id: 'magnet', name: 'Magnet ceiling', group: 'Gravity', map: 'lab-gravity', at: [45.5, 19.4] },
  { id: 'kicker', name: 'Boost and kicker', group: 'Gravity', map: 'lab-gravity', at: [51.4, 19.4] },
  { id: 'lowg', name: 'Low gravity', group: 'Gravity', map: 'lab-gravity', at: [55.5, 19.4] },
  { id: 'loop', name: 'Loop-de-loop', group: 'Gravity', map: 'lab-gravity', at: [55.6, 36.4] },
  /* moving around */
  { id: 'cannon', name: 'Cannon', group: 'Moving around', map: 'lab-big', at: [44.3, 35.2] },
  { id: 'cannon-g', name: 'Cannon (gravity)', group: 'Moving around', map: 'lab-gravity', at: [47.5, 19.4] },
  { id: 'portals', name: 'Portals, one-way with exits', group: 'Moving around', map: 'lab-big', at: [34.5, 34.5] },
  { id: 'swap', name: 'Swap pads', group: 'Moving around', map: 'lab-big', at: [43.5, 35.5], bots: { on: true, blue: 1, mode: 'still' }, tip: 'A bot stands still; get one onto the far pad, or a friend.' },
  { id: 'gates', name: 'Buttons, gates and a bomb', group: 'Moving around', map: 'lab-big', at: [34.5, 22.5] },
  { id: 'aimed-boost', name: 'Aimed boost', group: 'Moving around', map: 'lab-big', at: [8, 30.5] },
  /* layers (shared/mapLayers.ts) */
  { id: 'stairs-up', name: 'Stairs up', group: 'Layers', map: 'lab-layers', at: [10.5, 21.5] },
  { id: 'bridge-tunnel', name: 'Bridge over a tunnel', group: 'Layers', map: 'lab-layers', at: [16.5, 21.5, 1] },
  { id: 'stairs-down', name: 'Stairs down, every way', group: 'Layers', map: 'lab-layers', at: [9.5, 6.5, 1] },
  { id: 'top-floor', name: 'Top floor', group: 'Layers', map: 'lab-layers', at: [32.5, 17.5, 2] },
  { id: 'layer-portal', name: 'Portal to the basement', group: 'Layers', map: 'lab-layers', at: [5.5, 27.5] },
  { id: 'basement', name: 'Basement (a plane)', group: 'Layers', map: 'lab-layers', at: [6.5, 28.5, 3] },
  /* game rules */
  { id: 'mystery', name: 'Mystery powerups', group: 'Game rules', map: 'lab-big', at: [45.5, 28.5] },
  { id: 'tethers', name: 'Tethers', group: 'Game rules', map: 'lab-big', at: [6.5, 28.5], bots: { on: true, red: 1, mode: 'follow' }, tip: 'A bot follows you. Press the Tether key next to it.' },
  { id: 'spares', name: 'Spare balls', group: 'Game rules', map: 'lab-big', at: [6.5, 28.5], rules: { spares: 2 }, tip: 'Two spares a team. Press Z to take one over.' },
  /* Ball shape (shared/shapes.ts): the whole game plays the shape; bots too */
  { id: 'shape-cube', name: 'Play as a cube', group: 'Game rules', map: 'pocket', near: 'R', dx: 2, rules: { shape: 1 }, bots: { on: true, red: 1, blue: 2, mode: 'play' }, tip: 'Everyone is a cube. Hit a wall at an angle and it spins.' },
  { id: 'shape-football', name: 'Play as a football', group: 'Game rules', map: 'pocket', near: 'R', dx: 2, rules: { shape: 2 }, bots: { on: true, red: 1, blue: 2, mode: 'play' }, tip: 'Pointy ends bounce off oddly.' },
  { id: 'shape-triangle', name: 'Play as a triangle', group: 'Game rules', map: 'pocket', near: 'R', dx: 2, rules: { shape: 3 }, bots: { on: true, red: 1, blue: 2, mode: 'play' } },
  { id: 'shape-star', name: 'Play as a star', group: 'Game rules', map: 'pocket', near: 'R', dx: 2, rules: { shape: 4 }, bots: { on: true, red: 1, blue: 2, mode: 'play' } },
  { id: 'eggball', name: 'Eggball', group: 'Game rules', map: 'nest', near: 'e', dx: -2, has: tile('e') },
  /* sand and ball pit (shared/sand.ts, pit.ts) */
  { id: 'sand', name: 'Sand', group: 'Sand and ball pit', map: 'sandbox-sandpit', near: '§', dx: -1.5, has: tile('§') },
  { id: 'pit', name: 'Ball pit', group: 'Sand and ball pit', map: 'sandbox-sandpit', near: '°', dx: -1.5, has: tile('°') },
  { id: 'sand-g', name: 'Sand (gravity)', group: 'Sand and ball pit', map: 'sandbox-sandpit-gravity', near: '§', dx: -1.5, has: tile('§') },
  { id: 'pit-g', name: 'Ball pit (gravity)', group: 'Sand and ball pit', map: 'sandbox-sandpit-gravity', near: '°', dx: -2.5, has: tile('°') },
  /* Phase 3 (maps/phase3.ts): Sitter, rotating orbs, Nimble movement, picking a checkpoint */
  { id: 'sitter', name: 'Sitter', group: 'Moving around', map: 'lab-powerups', at: [6.5, 4.5], tip: 'Grab the orb. Space drops a block behind you.' },
  { id: 'sitter-button', name: 'Sitter on a button', group: 'Moving around', map: 'lab-powerups', at: [15.5, 9.5], tip: 'Hold Space by the button and the gates stay your color.' },
  { id: 'pu-rotate', name: 'Rotating powerups', group: 'Game rules', map: 'lab-powerups', at: [11.5, 4.5], tip: 'Sitter, Grow, Shrink and Cloak, every 5 s. Grow, Shrink and Cloak last longer now.' },
  { id: 'nimble', name: 'Nimble gravity', group: 'Gravity', map: 'lab-nimble', at: [6.5, 19.5], tip: 'Hold up to jump high, tap for a hop.' },
  /* Box movement (shared/boxy.ts), while BOXY_LIVE */
  ...(BOXY_LIVE ? [
    { id: 'boxy', name: 'Box movement', group: 'Gravity', map: 'lab-nimble', at: [6.5, 19.5] as [number, number], rules: { boxy: 1 }, tip: 'Tap up to hop, hold to jump high. Up against a wall kicks off it.' },
    { id: 'boxy-freefall', name: 'Box movement on Freefall', group: 'Gravity', map: 'freefall', at: [6.5, 20.5] as [number, number], rules: { boxy: 1 }, bots: { on: true, red: 1, blue: 2, mode: 'play' as const }, tip: 'Everyone is a box. Side view in the menu zooms out.' },
  ] : []),
  { id: 'cp-pick', name: 'Pick a checkpoint', group: 'Gravity', map: 'lab-nimble', at: [10.5, 15.5], tip: 'Touch a few, pop on the spikes, then click one or press its number.' },
  /* the gravity powerups (maps/phase3.ts Lab: Gravity powerups) */
  { id: 'gp-triple', name: 'Triple Jump', group: 'Gravity', map: 'lab-gravpu', at: [4.5, 21.5], tip: 'Grab it, then jump three times to reach the ledge.' },
  { id: 'gp-wall', name: 'Wall Jump', group: 'Gravity', map: 'lab-gravpu', at: [13.5, 21.5], tip: 'Up the shaft: push into a wall to hang on it, press up to kick off it.' },
  { id: 'gp-glide', name: 'Glide', group: 'Gravity', map: 'lab-gravpu', at: [22.5, 10.5], tip: 'Hold up while falling and float across the gap.' },
  { id: 'gp-pound', name: 'Ground Pound', group: 'Gravity', map: 'lab-gravpu', at: [27.5, 21.5], tip: 'Jump onto the crumbling floor and press down.' },
  /* item pads (shared/items.ts, maps/items.ts Lab: Item pads) */
  { id: 'items', name: 'Item pads', group: 'Moving around', map: 'lab-items', at: [5.5, 3.5], tip: 'Roll over a pad, then press H to use the item. Each press spends one use.', has: (d) => !!d.objects?.some((o) => o.kind === 'item') },
  { id: 'item-reload', name: 'Reload station', group: 'Moving around', map: 'lab-items', at: [11.5, 15.5], tip: 'This pad never goes away. Hover over the spikes, come back, reload.', has: (d) => !!d.objects?.some((o) => o.kind === 'item') },
  { id: 'item-bots', name: 'Item pads with bots', group: 'Moving around', map: 'lab-items', at: [5.5, 10.5], bots: { on: true, red: 1, blue: 2, mode: 'play' }, tip: 'Bots fetch items and use them on you.', has: (d) => !!d.objects?.some((o) => o.kind === 'item') },
  { id: 'gp-jet', name: 'Jet Burst', group: 'Gravity', map: 'lab-gravpu', at: [40.5, 21.5], tip: 'Space shoots you up to the shelf.' },
];

/* rows that open a page instead of a Sandbox map (shown in their group after the map rows) */
interface TryLink { id: string; name: string; group: (typeof TRY_GROUPS)[number]; link: string; tip?: string }
export const TRY_LINKS: TryLink[] = [
  /* run records (shared/runs.ts, shared/course.ts): the day's generated course and endless random ones */
  { id: 'daily-course', name: 'Daily course', group: 'Gravity', link: '/daily', tip: 'A new course every day, with a daily board and ghosts.' },
  { id: 'random-course', name: 'Random course', group: 'Gravity', link: '/daily?random=1', tip: 'A fresh generated course. Not ranked.' },
  /* making maps for the modes and mini-games (editor/modeTemplates.ts): the editor on a starter */
  { id: 'make-mode-map', name: 'Make a mini-game map', group: 'Mini-games', link: '/editor?template=mini-koth', tip: 'The editor on a King of the hill starter. Pick any mode or game on the Map tab.' },
];

/* the scripted example maps (shared/maps/scripted.ts): a row each, you and three bots against four */
TRY_ITEMS.push(...SCRIPT_MAPS.map((m): TryItem => ({ id: `script-${m.id}`, name: m.name, group: 'Map scripts', map: m.id, near: 'r', dx: 0, bots: { on: true, red: 3, blue: 4, mode: 'play' }, tip: SCRIPT_MAP_TIPS[m.id], has: (d) => !!d.script })));

/* the mini-games (shared/minis): a row each, on its own map, with bots to play against (the Experimental shelf's last) */
TRY_ITEMS.push(...MINIS.filter((m) => !m.hidden).map((m): TryItem => ({ id: `mini-${m.id}`, name: m.name, group: m.experimental ? 'Experimental' : 'Mini-games', map: m.map, near: 'r', spot: true, bots: m.coop ? { on: true, red: 1, blue: 2, mode: 'play' } : { on: true, red: 2, blue: 2, mode: 'play' }, tip: m.rule, has: (d) => d.mode === 'mini' && d.mini === m.id })));

/* where a row puts your ball on its map: [x, y, layer], or null when the map hasn't got the tile it's near */
export function tryPoint(item: TryItem, def: MapDef): [number, number, number] | null {
  if (item.at) return [item.at[0], item.at[1], item.at[2] ?? 0];
  if (!item.near) return null;
  for (let y = 0; y < def.tiles.length; y++) {
    const x = def.tiles[y].indexOf(item.near);
    if (x >= 0) return [x + 0.5 + (item.dx ?? 0), y + 0.5, 0];
  }
  /* (spot: a map with no such tile still gets a place: its first spawn area, else a blue spawn) */
  if (item.spot) {
    const z = def.spawnZones?.[0];
    if (z) return [Math.floor(z.x) + 0.5, Math.floor(z.y) + 0.5, 0];
    for (let y = 0; y < def.tiles.length; y++) {
      const x = def.tiles[y].indexOf('b');
      if (x >= 0) return [x + 0.5, y + 0.5, 0];
    }
  }
  return null;
}
