/* The map script reference as data (the editor's Scripts tab shows it: editor/scriptsPanel.tsx). Events, builtins and
   limits come from shared/mapScript.ts, so they can't drift; every example compiles (scripts/map-scripts-test.ts). */
import { BALL_FIELDS, SCRIPT_BUILTINS, SCRIPT_EVENTS, SCRIPT_LIMITS } from './mapScript';

type Row = [string, string];
export interface Group { id: string; title: string; note?: string; rows: Row[] }
interface Example { id: string; title: string; note: string; src: string; how?: string }

export const SCRIPT_WIKI = '/wiki/scripts';
export const SCRIPT_WIKI_FOR: Record<string, string> = {
  top: '/wiki/scripts-language', stmt: '/wiki/scripts-language', values: '/wiki/scripts-language', events: '/wiki/scripts-language#events',
  things: '/wiki/scripts-pieces', act: '/wiki/scripts-pieces#actions', ball: '/wiki/scripts-pieces#fields',
  ask: '/wiki/scripts-questions', math: '/wiki/scripts-questions#math', limits: '/wiki/scripts-limits', examples: '/wiki/scripts-examples',
};

export const INTRO = 'A map script reacts to what happens in a game and works the map’s own pieces: gates, button walls, buttons and what they’re wired to, bombs, powerups, points and messages. It runs on the server, the same in every game. Tiles are numbered from 0 at the top left, as the status bar shows.';

export const EXAMPLES: Example[] = [
  {
    id: 'timed',
    title: 'Timed gate',
    note: 'A gate that opens for 5 s every 20 s.',
    how: '`every 20` runs its block every 20 seconds. `open` holds the gate open; `after 5` waits 5 s, then `reset` gives the gate back to its buttons.',
    src: `# The gate at 14, 9 opens for 5 s every 20 s
every 20 {
  open(gate(14, 9))
  say("Gate open")
  after 5 {
    reset(gate(14, 9))
  }
}`,
  },
  {
    id: 'doors',
    title: 'Doors open at 1:00',
    note: 'A countdown on the HUD, then two gates open for good.',
    how: "`left` counts down once a second. `show` keeps the number on everyone's HUD; at 0 both gates open and the row goes away. The `if left > 0` stops it after that.",
    src: `var left = 60

on start {
  show("Doors", left)
}

every 1 {
  if left > 0 {
    left = left - 1
    show("Doors", left)
    if left == 0 {
      open(gate(10, 5))
      open(gate(30, 5))
      hide("Doors")
      say("The doors are open")
    }
  }
}`,
  },
  {
    id: 'hill',
    title: 'Hold the hill',
    note: 'A point for 30 s alone on the hill.',
    how: "Each second `count` asks how many of each team are on the hill. Alone there, your team's time goes up; at 30 it scores a point and starts again. Both rows stay on the HUD.",
    src: `area hill = rect(18, 10, 4, 4)
var red_t = 0
var blue_t = 0

every 1 {
  let r = count(hill, red)
  let b = count(hill, blue)
  if r > 0 and b == 0 { red_t = red_t + 1 }
  if b > 0 and r == 0 { blue_t = blue_t + 1 }
  if red_t >= 30 {
    addscore(red, 1)
    red_t = 0
    say("Red holds the hill")
  }
  if blue_t >= 30 {
    addscore(blue, 1)
    blue_t = 0
    say("Blue holds the hill")
  }
  show("Red hill", red_t)
  show("Blue hill", blue_t)
}`,
  },
  {
    id: 'lock',
    title: 'Combination lock',
    note: 'Three buttons in order open a vault for 10 s.',
    how: '`step` remembers how far along you are. The right button moves it on; any wrong one sends it back to 0. The third button opens the wall for 10 s only when `step` is 2.',
    src: `# Press 4, 4 then 8, 4 then 12, 4
var step = 0

on press button(4, 4) {
  step = 1
}
on press button(8, 4) {
  if step == 1 { step = 2 } else { step = 0 }
}
on press button(12, 4) {
  if step == 2 {
    open(wall(20, 6))
    if ball != nil { say("Vault open", ball.team) }
    after 10 { reset(wall(20, 6)) }
  }
  step = 0
}`,
  },
  {
    id: 'comeback',
    title: 'Comeback',
    note: 'A team 2 behind gets Juke Juice every 30 s.',
    how: '`help` is a function: it gives every ball on a team Juke Juice and says so to that team. Every 30 s, a team 2 or more behind gets it.',
    src: `func help(team, name) {
  for b in balls(team) {
    give(b, "grip")
  }
  say(name + " catches up", team)
}

every 30 {
  if score(red) + 2 <= score(blue) { help(red, "Red") }
  if score(blue) + 2 <= score(red) { help(blue, "Blue") }
}`,
  },
  {
    id: 'trap',
    title: 'Trap room',
    note: 'Step in and the bomb goes off; a cap brings it back.',
    how: '`on enter room` runs when a ball rolls into the area. If the bomb is up it goes off and that player gets a chat line. `on cap` brings the bomb back.',
    src: `area room = rect(22, 3, 5, 4)

on enter room {
  if isup(bomb(24, 5)) {
    explode(bomb(24, 5))
    tell(ball, "Trap!")
  }
}

on cap {
  respawn(bomb(24, 5))
}`,
  },
];

export const LANGUAGE: Group[] = [
  { id: 'top', title: 'Top level', rows: [
    ['var name = value', 'A variable kept for the whole game.'],
    ['area name = rect(x, y, w, h)', 'A named area (or circle(x, y, r)), for on enter and count().'],
    ['on event { }', 'Runs when the event happens. Some take a filter: on cap red, on enter pit, on press button(4, 7).'],
    ['every secs { }', 'Runs every so many seconds, first after one period.'],
    ['func name(a, b) { }', 'Your own function. return value gives its answer.'],
  ] },
  { id: 'stmt', title: 'Statements', rows: [
    ['let x = value', 'A name for this block only.'],
    ['x = value', 'Changes a variable.'],
    ['if c { } else if c { } else { }', 'Choices.'],
    ['while c { }', 'Repeats while c holds.'],
    ['repeat n { }', 'Repeats n times.'],
    ['for b in list { }', 'Each item of balls(), inside(area).'],
    ['after secs { }', 'Runs later, once, with the names it saw.'],
    ['stop', 'Ends the block.'],
    ['return value', 'Ends a func with its answer.'],
  ] },
  { id: 'values', title: 'Values', rows: [
    ['12, 3.5, "text"', 'Numbers and text. + joins text: "Caps " + n.'],
    ['true, false, nil', 'nil is nothing (no ball there). false, nil, 0 and "" count as no.'],
    ['red, blue, neutral', 'Teams: 1, 2 and 0.'],
    ['== != < <= > >=', 'Compare. and, or, not combine.'],
    ['+ - * / %', 'Arithmetic. % always gives a result with the divisor’s sign.'],
    ['# comment', 'To the end of the line.'],
  ] },
];

const ev = (name: string) => {
  const d = SCRIPT_EVENTS[name];
  const filter = d.arg === 'area' ? ' area' : d.arg === 'button' ? ' [button(x, y)]' : d.arg === 'team' ? ' [team]' : '';
  return [`on ${name}${filter}`, `${d.doc}${d.vars.length ? ` Names: ${d.vars.join(', ')}.` : ''}`] as Row;
};
const fn = (name: string) => [SCRIPT_BUILTINS[name].sig, SCRIPT_BUILTINS[name].doc] as Row;

export const EVENTS: Group = { id: 'events', title: 'Events', rows: Object.keys(SCRIPT_EVENTS).map(ev) };
export const FUNCTIONS: Group[] = [
  { id: 'things', title: 'Map pieces', note: 'By tile. The layer is for multi-layer maps (0 is the ground).', rows: ['gate', 'wall', 'button', 'bomb', 'powerup', 'boost', 'rect', 'circle'].map(fn) },
  { id: 'act', title: 'Doing things', rows: Object.keys(SCRIPT_BUILTINS).filter((k) => SCRIPT_BUILTINS[k].act).map(fn) },
  { id: 'ask', title: 'Asking', rows: ['pressed', 'isopen', 'gatemode', 'isup', 'score', 'time', 'ticks', 'count', 'inside', 'balls', 'carrier', 'random', 'dist', 'len', 'str'].map(fn) },
  { id: 'math', title: 'Math', rows: ['abs', 'min', 'max', 'floor', 'ceil', 'round', 'sqrt', 'clamp'].map(fn) },
  { id: 'ball', title: 'A ball’s fields', note: 'ball.team, ball.x... A ball that left gives nil (alive false).', rows: [
    [BALL_FIELDS.join(', '), 'x, y in tiles (10.5 is the middle of tile 10); vx, vy and speed in tiles a second; carrying: holds a flag.'],
    ['flag.team, button.x, gate.y', 'A piece’s tile and team.'],
  ] },
];

export const LIMITS: Group = { id: 'limits', title: 'Limits', note: 'A script can never slow a game down: past these it stops with a message.', rows: [
  ['Steps a tick', `${SCRIPT_LIMITS.tickSteps.toLocaleString('en-US')} for every block that runs in one tick. Over it, the block stops; ${SCRIPT_LIMITS.overruns} times and the script stops for the game.`],
  ['Size', `${SCRIPT_LIMITS.chars.toLocaleString('en-US')} characters, ${SCRIPT_LIMITS.lines.toLocaleString('en-US')} lines, ${SCRIPT_LIMITS.globals} variables, ${SCRIPT_LIMITS.handlers} blocks, ${SCRIPT_LIMITS.funcs} functions, ${SCRIPT_LIMITS.areas} areas.`],
  ['Waiting', `${SCRIPT_LIMITS.after} after blocks at once. Functions call ${SCRIPT_LIMITS.callDepth} deep.`],
  ['Text and lists', `Text up to ${SCRIPT_LIMITS.text} characters (banners ${SCRIPT_LIMITS.say}); lists up to ${SCRIPT_LIMITS.list} balls; ${SCRIPT_LIMITS.show} HUD rows.`],
  ['When', 'In warmup, play and overtime; not the countdown or the end screen. A new game, a new map or a live edit starts it over.'],
  ['Errors', 'Shown in the chat of custom games and playtests, with the line.'],
] };
