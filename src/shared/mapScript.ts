
import { TICK_RATE } from './constants';
import { MAP_SCRIPTS_ON } from './mapScriptsLive';

export const SCRIPT_LIMITS = {
  /* source */
  chars: 20000,
  lines: 1500,
  /* the tree: nodes, nesting (blocks and expressions), names */
  nodes: 12000,
  depth: 40,
  globals: 64,
  locals: 64,
  handlers: 64,
  funcs: 32,
  areas: 32,
  /* steps a tick, for every handler that runs in it together */
  tickSteps: 5000,
  /* ticks over that budget before the script stops for the game */
  overruns: 3,
  callDepth: 16,
  /* pending `after` blocks */
  after: 100,
  /* list items, text length */
  list: 64,
  text: 200,
  /* say() and tell() text, show() labels and values, HUD rows */
  say: 80,
  label: 16,
  value: 24,
  show: 5,
  /* errors kept per compile */
  errors: 20,
} as const;

/* ---------- values ---------- */

type ThingKind = 'gate' | 'wall' | 'button' | 'bomb' | 'powerup' | 'boost' | 'flag';
/* a thing on the map: its kind, the features it's made of (a gate is every gate tile joined to the one named), and the
   cell it was named by */
interface ThingRef { t: 'thing'; kind: ThingKind; fi: number[]; x: number; y: number; l: number; team?: number }
interface BallRef { t: 'ball'; id: number }
type AreaShape = { r: [number, number, number, number] } | { c: [number, number, number] };
interface AreaRef { t: 'area'; a: AreaShape; name?: string }
interface ListVal { t: 'list'; v: Value[] }
type Value = number | string | boolean | null | BallRef | ThingRef | AreaRef | ListVal;

/* ---------- events and builtins (the docs and the editor list them from here) ---------- */

interface EventDef { vars: string[]; arg: 'none' | 'area' | 'button' | 'team'; doc: string }
export const SCRIPT_EVENTS: Record<string, EventDef> = {
  start: { vars: [], arg: 'none', doc: 'Once, when the script starts: the game begins, or the map loads in a playtest.' },
  tick: { vars: [], arg: 'none', doc: 'Every tick, 60 a second. Keep it short.' },
  enter: { vars: ['ball'], arg: 'area', doc: 'A ball’s middle comes into the area (or it appears there).' },
  leave: { vars: ['ball'], arg: 'area', doc: 'A ball’s middle leaves the area, or it pops there.' },
  press: { vars: ['button', 'ball'], arg: 'button', doc: 'A button goes down. ball is who pressed it, nil for a crate or a script.' },
  release: { vars: ['button', 'ball'], arg: 'button', doc: 'A button comes back up.' },
  grab: { vars: ['ball', 'flag'], arg: 'team', doc: 'A ball takes a flag.' },
  cap: { vars: ['ball', 'team'], arg: 'team', doc: 'A ball captures. team is the team that scores.' },
  return: { vars: ['ball', 'flag'], arg: 'team', doc: 'A flag goes home. ball is who returned it, or nil.' },
  tag: { vars: ['ball', 'victim'], arg: 'team', doc: 'A ball pops another (a tag, a bomb, a gate press).' },
  pop: { vars: ['ball', 'by', 'cause'], arg: 'team', doc: 'A ball pops, for any cause. by is who did it, or nil.' },
  spawn: { vars: ['ball'], arg: 'team', doc: 'A ball comes into play.' },
  powerup: { vars: ['ball', 'kind'], arg: 'team', doc: 'A ball gets a powerup. kind is its id (grip, blast, hunter...).' },
  score: { vars: ['team', 'points'], arg: 'team', doc: 'A team’s score goes up, for any reason.' },
};

interface Builtin { min: number; max: number; doc: string; sig: string; act?: boolean }
export const SCRIPT_BUILTINS: Record<string, Builtin> = {
  /* things on the map, by tile */
  gate: { min: 2, max: 3, sig: 'gate(x, y[, layer])', doc: 'The gate at a tile, with every gate tile joined to it.' },
  wall: { min: 2, max: 3, sig: 'wall(x, y[, layer])', doc: 'The button wall at a tile, with every button wall tile joined to it.' },
  button: { min: 2, max: 3, sig: 'button(x, y[, layer])', doc: 'The button at a tile.' },
  bomb: { min: 2, max: 3, sig: 'bomb(x, y[, layer])', doc: 'The bomb at a tile.' },
  powerup: { min: 2, max: 3, sig: 'powerup(x, y[, layer])', doc: 'The powerup orb at a tile.' },
  boost: { min: 2, max: 3, sig: 'boost(x, y[, layer])', doc: 'The boost at a tile.' },
  /* areas */
  rect: { min: 4, max: 4, sig: 'rect(x, y, w, h)', doc: 'An area: w by h tiles from tile x, y.' },
  circle: { min: 3, max: 3, sig: 'circle(x, y, r)', doc: 'An area: within r tiles of the point x, y (10.5 is the middle of tile 10).' },
  /* doing things */
  open: { min: 1, max: 1, act: true, sig: 'open(g)', doc: 'A gate lets everyone through; a button wall opens. Holds until reset(g).' },
  close: { min: 1, max: 1, act: true, sig: 'close(g)', doc: 'A gate pops everyone; a button wall shuts (popping a ball inside).' },
  setgate: { min: 2, max: 2, act: true, sig: 'setgate(g, mode)', doc: 'A gate to "off", "all", "red" (red passes) or "blue".' },
  reset: { min: 1, max: 1, act: true, sig: 'reset(g)', doc: 'A gate or wall back to its buttons.' },
  press: { min: 1, max: 1, act: true, sig: 'press(b)', doc: 'Holds a button down, as a crate would: whatever it’s wired to works.' },
  release: { min: 1, max: 1, act: true, sig: 'release(b)', doc: 'Lets go of a button the script pressed.' },
  explode: { min: 1, max: 1, act: true, sig: 'explode(b)', doc: 'Sets off a bomb that’s up.' },
  respawn: { min: 1, max: 1, act: true, sig: 'respawn(t)', doc: 'Brings a used powerup orb, bomb or boost back now.' },
  give: { min: 2, max: 3, act: true, sig: 'give(ball, kind[, secs])', doc: 'Gives a ball a powerup by id ("grip", "hunter"...), for its usual time or secs.' },
  pop: { min: 1, max: 1, act: true, sig: 'pop(ball)', doc: 'Pops a ball.' },
  addscore: { min: 2, max: 2, act: true, sig: 'addscore(team, n)', doc: 'Gives a team 1 to 10 points.' },
  say: { min: 1, max: 2, act: true, sig: 'say(text[, team])', doc: 'A banner for everyone (or one team) for 3 s.' },
  tell: { min: 2, max: 2, act: true, sig: 'tell(ball, text)', doc: 'A line in one player’s chat.' },
  show: { min: 2, max: 2, act: true, sig: 'show(label, value)', doc: 'A row on everyone’s HUD, kept up to date. Up to 5 rows.' },
  hide: { min: 1, max: 1, act: true, sig: 'hide(label)', doc: 'Takes a HUD row away.' },
  log: { min: 1, max: 1, act: true, sig: 'log(value)', doc: 'A chat line in custom games and playtests, for checking your script.' },
  /* asking */
  pressed: { min: 1, max: 1, sig: 'pressed(b)', doc: 'Is the button down.' },
  isopen: { min: 1, max: 1, sig: 'isopen(g)', doc: 'Does the gate let everyone through (or the wall stand open).' },
  gatemode: { min: 1, max: 1, sig: 'gatemode(g)', doc: 'The gate’s state: "off", "all", "red" or "blue".' },
  isup: { min: 1, max: 1, sig: 'isup(t)', doc: 'Is the powerup orb, bomb or boost there to take.' },
  score: { min: 1, max: 1, sig: 'score(team)', doc: 'A team’s score.' },
  time: { min: 0, max: 0, sig: 'time()', doc: 'Seconds the script has run.' },
  ticks: { min: 0, max: 0, sig: 'ticks()', doc: 'Ticks the script has run (60 a second).' },
  count: { min: 1, max: 2, sig: 'count(area[, team])', doc: 'Live balls with their middle in the area.' },
  inside: { min: 1, max: 2, sig: 'inside(area[, team])', doc: 'Those balls, as a list for `for`.' },
  balls: { min: 0, max: 1, sig: 'balls([team])', doc: 'Every ball on a team (or both), popped ones too.' },
  carrier: { min: 1, max: 1, sig: 'carrier(team)', doc: 'The ball holding that team’s flag (neutral: the neutral flag), or nil.' },
  random: { min: 2, max: 2, sig: 'random(a, b)', doc: 'A whole number from a to b. The same each game.' },
  abs: { min: 1, max: 1, sig: 'abs(x)', doc: 'Absolute value.' },
  min: { min: 2, max: 2, sig: 'min(a, b)', doc: 'The smaller.' },
  max: { min: 2, max: 2, sig: 'max(a, b)', doc: 'The larger.' },
  floor: { min: 1, max: 1, sig: 'floor(x)', doc: 'Rounded down.' },
  ceil: { min: 1, max: 1, sig: 'ceil(x)', doc: 'Rounded up.' },
  round: { min: 1, max: 1, sig: 'round(x)', doc: 'Rounded.' },
  sqrt: { min: 1, max: 1, sig: 'sqrt(x)', doc: 'Square root.' },
  clamp: { min: 3, max: 3, sig: 'clamp(x, lo, hi)', doc: 'x kept between lo and hi.' },
  dist: { min: 2, max: 2, sig: 'dist(a, b)', doc: 'Tiles between two balls or things.' },
  len: { min: 1, max: 1, sig: 'len(x)', doc: 'Items in a list, or letters in text.' },
  str: { min: 1, max: 1, sig: 'str(x)', doc: 'Anything as text.' },
};
export const BALL_FIELDS = ['id', 'team', 'x', 'y', 'vx', 'vy', 'speed', 'alive', 'carrying', 'name', 'bot'] as const;
const THING_FIELDS = ['x', 'y', 'kind', 'team'] as const;
/* names that can't be declared */
const KEYWORDS = new Set(['var', 'let', 'area', 'on', 'every', 'after', 'func', 'if', 'else', 'while', 'repeat', 'for', 'in', 'stop', 'return', 'and', 'or', 'not', 'true', 'false', 'nil']);
const CONSTS: Record<string, Value> = { red: 1, blue: 2, neutral: 0 };

/* ---------- the tree ---------- */

type Slot = { g: 1; i: number } | { g: 0; i: number };
type Expr =
  | { k: 'num'; v: number; ln: number }
  | { k: 'str'; v: string; ln: number }
  | { k: 'lit'; v: boolean | null; ln: number }
  | { k: 'name'; n: string; ln: number; slot?: Slot; c?: Value }
  | { k: 'field'; o: Expr; n: string; ln: number }
  | { k: 'call'; f: string; a: Expr[]; ln: number; user?: number }
  | { k: 'un'; op: '-' | 'not'; e: Expr; ln: number }
  | { k: 'bin'; op: string; a: Expr; b: Expr; ln: number };
type Stmt =
  | { k: 'let'; n: string; e: Expr; ln: number; slot?: Slot }
  | { k: 'set'; n: string; e: Expr; ln: number; slot?: Slot }
  | { k: 'if'; c: Expr; t: Stmt[]; f?: Stmt[]; ln: number }
  | { k: 'while'; c: Expr; b: Stmt[]; ln: number }
  | { k: 'repeat'; n: Expr; b: Stmt[]; ln: number }
  | { k: 'for'; n: string; e: Expr; b: Stmt[]; ln: number; slot?: Slot }
  | { k: 'after'; e: Expr; b: Stmt[]; ln: number }
  | { k: 'stop'; ln: number }
  | { k: 'return'; e?: Expr; ln: number }
  | { k: 'expr'; e: Expr; ln: number };

interface Handler { ev: string; ln: number; body: Stmt[]; frame: number; arg?: Expr; every?: number; team?: number; area?: number; cell?: [number, number, number] }
interface Func { name: string; params: string[]; body: Stmt[]; frame: number; ln: number }
interface ScriptProgram {
  globals: { n: string; e: Expr | null; ln: number }[];
  areas: AreaRef[];
  handlers: Handler[];
  funcs: Func[];
  seed: number;
}
export interface ScriptError { line: number; msg: string }
/* the editor's lookup: is there a thing of this kind at that cell (for errors before playing) */
type ThingLookup = (kind: ThingKind, x: number, y: number, l: number) => boolean;

/* ---------- lexer ---------- */

interface Tok { t: 'num' | 'str' | 'id' | 'op' | 'eof'; v: string; n?: number; ln: number }
class CompileError extends Error {
  constructor(readonly line: number, msg: string) {
    super(msg);
  }
}
const OPS2 = new Set(['==', '!=', '<=', '>=', '&&', '||']);
const OPS1 = new Set(['+', '-', '*', '/', '%', '<', '>', '=', '(', ')', '{', '}', ',', '.', ';', '!']);

function lex(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0, ln = 1;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    if (c === '\n') { ln++; i++; continue; }
    if (c === ' ' || c === '\t' || c === '\r') { i++; continue; }
    if (c === '#' || (c === '/' && src[i + 1] === '/')) {
      while (i < n && src[i] !== '\n') i++;
      continue;
    }
    if (c >= '0' && c <= '9') {
      let j = i;
      while (j < n && src[j] >= '0' && src[j] <= '9') j++;
      if (src[j] === '.' && src[j + 1] >= '0' && src[j + 1] <= '9') {
        j++;
        while (j < n && src[j] >= '0' && src[j] <= '9') j++;
      }
      const v = src.slice(i, j);
      out.push({ t: 'num', v, n: Number(v), ln });
      i = j;
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      let j = i;
      while (j < n && /[A-Za-z0-9_]/.test(src[j])) j++;
      out.push({ t: 'id', v: src.slice(i, j), ln });
      i = j;
      continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1, s = '';
      while (j < n && src[j] !== c) {
        if (src[j] === '\n') throw new CompileError(ln, 'Text needs its closing quote on the same line.');
        if (src[j] === '\\' && j + 1 < n) {
          const e = src[j + 1];
          s += e === 'n' ? '\n' : e === 't' ? '\t' : e;
          j += 2;
          continue;
        }
        s += src[j++];
      }
      if (j >= n) throw new CompileError(ln, 'Text needs its closing quote.');
      if (s.length > SCRIPT_LIMITS.text) throw new CompileError(ln, `Text can be ${SCRIPT_LIMITS.text} characters at most.`);
      out.push({ t: 'str', v: s, ln });
      i = j + 1;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (OPS2.has(two)) {
      out.push({ t: 'op', v: two, ln });
      i += 2;
      continue;
    }
    if (OPS1.has(c)) {
      out.push({ t: 'op', v: c, ln });
      i++;
      continue;
    }
    throw new CompileError(ln, `Unexpected character "${c}".`);
  }
  out.push({ t: 'eof', v: '', ln });
  return out;
}

/* ---------- parser ---------- */

class Parser {
  private p = 0;
  private nodes = 0;
  private depth = 0;
  readonly prog: ScriptProgram = { globals: [], areas: [], handlers: [], funcs: [], seed: 0 };
  readonly areaNames = new Map<string, number>();
  constructor(private toks: Tok[]) {}

  private get cur() { return this.toks[this.p]; }
  private next() { return this.toks[this.p++]; }
  private is(v: string) { const t = this.cur; return (t.t === 'op' || t.t === 'id') && t.v === v; }
  private eat(v: string) {
    if (this.is(v)) { this.p++; return true; }
    return false;
  }
  private want(v: string, what?: string) {
    if (!this.eat(v)) throw new CompileError(this.cur.ln, `Expected ${what ?? `"${v}"`}${this.cur.t === 'eof' ? ' before the end' : `, found "${this.cur.v}"`}.`);
  }
  private name(what: string): Tok {
    const t = this.cur;
    if (t.t !== 'id') throw new CompileError(t.ln, `Expected ${what}${t.t === 'eof' ? ' before the end' : `, found "${t.v}"`}.`);
    if (KEYWORDS.has(t.v)) throw new CompileError(t.ln, `"${t.v}" is a keyword; pick another name.`);
    this.p++;
    return t;
  }
  private node() {
    if (++this.nodes > SCRIPT_LIMITS.nodes) throw new CompileError(this.cur.ln, 'The script is too long.');
  }
  private enter() {
    if (++this.depth > SCRIPT_LIMITS.depth) throw new CompileError(this.cur.ln, 'Too deeply nested.');
  }
  private leave() { this.depth--; }
  private semis() { while (this.eat(';')) { /* optional separators */ } }

  program() {
    this.semis();
    while (this.cur.t !== 'eof') {
      const t = this.cur;
      if (this.eat('var')) {
        const n = this.name('a variable name');
        const e = this.eat('=') ? this.expr() : null;
        this.prog.globals.push({ n: n.v, e, ln: n.ln });
      } else if (this.eat('area')) {
        const n = this.name('an area name');
        this.want('=');
        const e = this.expr();
        if (this.areaNames.has(n.v)) throw new CompileError(n.ln, `The area "${n.v}" is already named.`);
        const a = constArea(e);
        this.areaNames.set(n.v, this.prog.areas.length);
        this.prog.areas.push({ ...a, name: n.v });
      } else if (this.eat('on')) {
        const ev = this.cur;
        if (ev.t !== 'id') throw new CompileError(ev.ln, 'Expected an event after "on".');
        this.p++;
        const def = SCRIPT_EVENTS[ev.v];
        if (!def) throw new CompileError(ev.ln, `No event called "${ev.v}". Events: ${Object.keys(SCRIPT_EVENTS).join(', ')}.`);
        const arg = this.is('{') ? undefined : this.expr();
        if (arg && def.arg === 'none') throw new CompileError(ev.ln, `"on ${ev.v}" takes nothing before its block.`);
        if (!arg && def.arg === 'area') throw new CompileError(ev.ln, `"on ${ev.v}" needs an area: on ${ev.v} pit { ... }.`);
        const body = this.block();
        this.prog.handlers.push({ ev: ev.v, ln: ev.ln, body, frame: 0, arg });
      } else if (this.eat('every')) {
        const e = this.expr();
        const secs = constNum(e);
        if (secs === null || !(secs > 0) || secs > 3600) throw new CompileError(t.ln, '"every" needs a number of seconds, more than 0 and up to 3600.');
        const body = this.block();
        this.prog.handlers.push({ ev: 'every', ln: t.ln, body, frame: 0, every: Math.max(1, Math.round(secs * TICK_RATE)) });
      } else if (this.eat('func')) {
        const n = this.name('a function name');
        if (SCRIPT_BUILTINS[n.v]) throw new CompileError(n.ln, `"${n.v}" is a builtin; pick another name.`);
        this.want('(');
        const params: string[] = [];
        if (!this.is(')')) do params.push(this.name('a parameter name').v); while (this.eat(','));
        this.want(')');
        const body = this.block();
        this.prog.funcs.push({ name: n.v, params, body, frame: 0, ln: n.ln });
      } else throw new CompileError(t.ln, `Expected var, area, on, every or func at the top level, found "${t.v}".`);
      this.semis();
    }
    return this.prog;
  }

  private block(): Stmt[] {
    this.want('{', '"{"');
    this.enter();
    const out: Stmt[] = [];
    this.semis();
    while (!this.is('}')) {
      if (this.cur.t === 'eof') throw new CompileError(this.cur.ln, 'A block is missing its "}".');
      out.push(this.stmt());
      this.semis();
    }
    this.p++;
    this.leave();
    return out;
  }

  private stmt(): Stmt {
    this.node();
    const t = this.cur;
    const ln = t.ln;
    if (this.eat('let')) {
      const n = this.name('a variable name');
      this.want('=');
      return { k: 'let', n: n.v, e: this.expr(), ln };
    }
    if (this.eat('if')) return this.ifRest(ln);
    if (this.eat('while')) return { k: 'while', c: this.expr(), b: this.block(), ln };
    if (this.eat('repeat')) return { k: 'repeat', n: this.expr(), b: this.block(), ln };
    if (this.eat('for')) {
      const n = this.name('a loop variable');
      this.want('in');
      return { k: 'for', n: n.v, e: this.expr(), b: this.block(), ln };
    }
    if (this.eat('after')) return { k: 'after', e: this.expr(), b: this.block(), ln };
    if (this.eat('stop')) return { k: 'stop', ln };
    if (this.eat('return')) {
      const nx = this.cur;
      const bare = nx.t === 'eof' || nx.ln !== ln || (nx.t === 'op' && (nx.v === '}' || nx.v === ';'));
      return { k: 'return', e: bare ? undefined : this.expr(), ln };
    }
    if (t.t === 'id' && this.toks[this.p + 1]?.t === 'op' && this.toks[this.p + 1].v === '=') {
      if (KEYWORDS.has(t.v)) throw new CompileError(ln, `"${t.v}" is a keyword.`);
      this.p += 2;
      return { k: 'set', n: t.v, e: this.expr(), ln };
    }
    const e = this.expr();
    if (e.k !== 'call') throw new CompileError(ln, 'A line must do something: a call, an assignment or a statement.');
    return { k: 'expr', e, ln };
  }

  private ifRest(ln: number): Stmt {
    const c = this.expr();
    const t = this.block();
    let f: Stmt[] | undefined;
    if (this.eat('else')) {
      if (this.eat('if')) f = [this.ifRest(this.toks[this.p - 1].ln)];
      else f = this.block();
    }
    return { k: 'if', c, t, f, ln };
  }

  expr(): Expr {
    this.enter();
    const e = this.or();
    this.leave();
    return e;
  }
  private bin(next: () => Expr, ops: string[], alias: Record<string, string> = {}): Expr {
    let a = next();
    for (;;) {
      const t = this.cur;
      if (!((t.t === 'op' || t.t === 'id') && ops.includes(t.v))) return a;
      this.p++;
      this.node();
      a = { k: 'bin', op: alias[t.v] ?? t.v, a, b: next(), ln: t.ln };
    }
  }
  private or(): Expr { return this.bin(() => this.and(), ['or', '||'], { '||': 'or' }); }
  private and(): Expr { return this.bin(() => this.not(), ['and', '&&'], { '&&': 'and' }); }
  private not(): Expr {
    const t = this.cur;
    if (this.eat('not') || this.eat('!')) {
      this.node();
      this.enter();
      const e = this.not();
      this.leave();
      return { k: 'un', op: 'not', e, ln: t.ln };
    }
    return this.cmp();
  }
  private cmp(): Expr { return this.bin(() => this.add(), ['==', '!=', '<', '<=', '>', '>=']); }
  private add(): Expr { return this.bin(() => this.mul(), ['+', '-']); }
  private mul(): Expr { return this.bin(() => this.unary(), ['*', '/', '%']); }
  private unary(): Expr {
    const t = this.cur;
    if (this.eat('-')) {
      this.node();
      this.enter();
      const e = this.unary();
      this.leave();
      return e.k === 'num' ? { k: 'num', v: -e.v, ln: t.ln } : { k: 'un', op: '-', e, ln: t.ln };
    }
    return this.postfix();
  }
  private postfix(): Expr {
    let e = this.primary();
    while (this.is('.')) {
      this.p++;
      this.node();
      const n = this.cur;
      if (n.t !== 'id') throw new CompileError(n.ln, 'Expected a field name after ".".');
      this.p++;
      e = { k: 'field', o: e, n: n.v, ln: n.ln };
    }
    return e;
  }
  private primary(): Expr {
    this.node();
    const t = this.next();
    if (t.t === 'num') return { k: 'num', v: t.n!, ln: t.ln };
    if (t.t === 'str') return { k: 'str', v: t.v, ln: t.ln };
    if (t.t === 'op' && t.v === '(') {
      const e = this.expr();
      this.want(')');
      return e;
    }
    if (t.t === 'id') {
      if (t.v === 'true' || t.v === 'false') return { k: 'lit', v: t.v === 'true', ln: t.ln };
      if (t.v === 'nil') return { k: 'lit', v: null, ln: t.ln };
      if (KEYWORDS.has(t.v)) throw new CompileError(t.ln, `Unexpected "${t.v}".`);
      if (this.eat('(')) {
        const a: Expr[] = [];
        if (!this.is(')')) do a.push(this.expr()); while (this.eat(','));
        this.want(')');
        return { k: 'call', f: t.v, a, ln: t.ln };
      }
      return { k: 'name', n: t.v, ln: t.ln };
    }
    throw new CompileError(t.ln, t.t === 'eof' ? 'The script ends in the middle of something.' : `Unexpected "${t.v}".`);
  }
}

/* a number known before the script runs (literals and + - * / of them) */
function constNum(e: Expr): number | null {
  if (e.k === 'num') return e.v;
  if (e.k === 'un' && e.op === '-') {
    const v = constNum(e.e);
    return v === null ? null : -v;
  }
  if (e.k === 'bin' && '+-*/'.includes(e.op)) {
    const a = constNum(e.a), b = constNum(e.b);
    if (a === null || b === null) return null;
    const v = e.op === '+' ? a + b : e.op === '-' ? a - b : e.op === '*' ? a * b : b === 0 ? NaN : a / b;
    return Number.isFinite(v) ? v : null;
  }
  return null;
}
function constArgs(e: Expr & { k: 'call' }, what: string): number[] {
  return e.a.map((x) => {
    const v = constNum(x);
    if (v === null) throw new CompileError(e.ln, `${what} needs plain numbers here.`);
    return v;
  });
}
function constArea(e: Expr): AreaRef {
  if (e.k === 'call' && e.f === 'rect' && e.a.length === 4) {
    const [x, y, w, h] = constArgs(e, 'rect()');
    if (!(w > 0 && h > 0)) throw new CompileError(e.ln, 'An area needs a width and height above 0.');
    return { t: 'area', a: { r: [x, y, w, h] } };
  }
  if (e.k === 'call' && e.f === 'circle' && e.a.length === 3) {
    const [x, y, r] = constArgs(e, 'circle()');
    if (!(r > 0)) throw new CompileError(e.ln, 'A circle needs a radius above 0.');
    return { t: 'area', a: { c: [x, y, r] } };
  }
  throw new CompileError(e.ln, 'An area is rect(x, y, w, h) or circle(x, y, r).');
}

/* ---------- names: each one resolved to a slot, every call checked ---------- */

class Resolver {
  errors: ScriptError[] = [];
  private globals = new Map<string, number>();
  private funcs = new Map<string, number>();
  private scopes: Map<string, number>[] = [];
  private frame = 0;
  private inFunc = false;
  constructor(private prog: ScriptProgram, private areas: Map<string, number>, private lookup?: ThingLookup) {}

  private err(line: number, msg: string) {
    if (this.errors.length < SCRIPT_LIMITS.errors && !this.errors.some((e) => e.line === line && e.msg === msg)) this.errors.push({ line, msg });
  }

  run() {
    const p = this.prog;
    if (p.globals.length > SCRIPT_LIMITS.globals) this.err(p.globals[SCRIPT_LIMITS.globals].ln, `${SCRIPT_LIMITS.globals} variables at most.`);
    if (p.handlers.length > SCRIPT_LIMITS.handlers) this.err(p.handlers[SCRIPT_LIMITS.handlers].ln, `${SCRIPT_LIMITS.handlers} event blocks at most.`);
    if (p.funcs.length > SCRIPT_LIMITS.funcs) this.err(p.funcs[SCRIPT_LIMITS.funcs].ln, `${SCRIPT_LIMITS.funcs} functions at most.`);
    if (p.areas.length > SCRIPT_LIMITS.areas) this.err(1, `${SCRIPT_LIMITS.areas} areas at most.`);
    p.funcs.forEach((f, i) => {
      if (this.funcs.has(f.name)) this.err(f.ln, `The function "${f.name}" is already defined.`);
      this.funcs.set(f.name, i);
    });
    const taken = (n: string) => this.globals.has(n) || this.areas.has(n) || n in CONSTS || this.funcs.has(n);
    for (const g of p.globals) {
      if (taken(g.n)) this.err(g.ln, `"${g.n}" is already a name.`);
      /* (a global's start value sees only the globals above it) */
      if (g.e) this.withFrame([], () => this.expr(g.e!), false);
      this.globals.set(g.n, this.globals.size);
    }
    for (const n of this.areas.keys()) if (n in CONSTS || this.funcs.has(n)) this.err(1, `"${n}" is already a name.`);
    for (const h of p.handlers) {
      const def = SCRIPT_EVENTS[h.ev];
      if (h.arg) this.handlerArg(h, def);
      h.frame = this.withFrame(def?.vars ?? [], () => this.block(h.body), false);
    }
    for (const f of p.funcs) {
      const seen = new Set<string>();
      for (const q of f.params) {
        if (seen.has(q)) this.err(f.ln, `The parameter "${q}" is named twice.`);
        seen.add(q);
      }
      f.frame = this.withFrame(f.params, () => this.block(f.body), true);
    }
    return this.errors;
  }

  private handlerArg(h: Handler, def: EventDef) {
    const a = h.arg!;
    if (def.arg === 'area') {
      if (a.k === 'name' && this.areas.has(a.n)) h.area = this.areas.get(a.n)!;
      else if (a.k === 'call' && (a.f === 'rect' || a.f === 'circle')) {
        try {
          const ar = constArea(a);
          h.area = this.prog.areas.length;
          this.prog.areas.push(ar);
        } catch (e) {
          if (e instanceof CompileError) this.err(e.line, e.message);
        }
      } else this.err(h.ln, `"on ${h.ev}" needs an area name or rect(...) / circle(...).`);
    } else if (def.arg === 'button') {
      const c = a.k === 'call' && a.f === 'button' ? a.a.map(constNum) : null;
      if (!c || c.length < 2 || c.length > 3 || c.some((v) => v === null)) this.err(h.ln, `"on ${h.ev}" takes button(x, y): on ${h.ev} button(4, 7) { ... }.`);
      else {
        h.cell = [c[0]!, c[1]!, c[2] ?? 0];
        if (this.lookup && !this.lookup('button', c[0]!, c[1]!, c[2] ?? 0)) this.err(h.ln, `No button at ${c[0]}, ${c[1]}${c[2] ? ` on layer ${c[2]}` : ''}.`);
      }
    } else if (def.arg === 'team') {
      const v = a.k === 'name' && a.n in CONSTS ? (CONSTS[a.n] as number) : constNum(a);
      if (v !== 0 && v !== 1 && v !== 2) this.err(h.ln, `"on ${h.ev}" takes a team: red, blue or neutral.`);
      else h.team = v;
    }
  }

  private withFrame(vars: readonly string[], f: () => void, inFunc: boolean) {
    const saveS = this.scopes, saveF = this.frame, saveIn = this.inFunc;
    this.scopes = [new Map()];
    this.frame = 0;
    this.inFunc = inFunc;
    for (const v of vars) this.scopes[0].set(v, this.frame++);
    f();
    const size = this.frame;
    this.scopes = saveS;
    this.frame = saveF;
    this.inFunc = saveIn;
    return size;
  }
  private local(n: string, ln: number): Slot {
    if (KEYWORDS.has(n)) this.err(ln, `"${n}" is a keyword.`);
    if (n in CONSTS || this.areas.has(n) || this.funcs.has(n)) this.err(ln, `"${n}" is already a name.`);
    if (this.frame >= SCRIPT_LIMITS.locals) this.err(ln, `${SCRIPT_LIMITS.locals} local names at most in one block.`);
    const i = this.frame++;
    this.scopes[this.scopes.length - 1].set(n, i);
    return { g: 0, i };
  }
  private find(n: string): Slot | null {
    for (let s = this.scopes.length - 1; s >= 0; s--) {
      const i = this.scopes[s].get(n);
      if (i !== undefined) return { g: 0, i };
    }
    const g = this.globals.get(n);
    return g === undefined ? null : { g: 1, i: g };
  }
  private block(list: Stmt[]) {
    this.scopes.push(new Map());
    for (const s of list) this.stmt(s);
    this.scopes.pop();
  }
  private stmt(s: Stmt) {
    switch (s.k) {
      case 'let':
        this.expr(s.e);
        s.slot = this.local(s.n, s.ln);
        break;
      case 'set': {
        this.expr(s.e);
        const slot = this.find(s.n);
        if (!slot) this.err(s.ln, s.n in CONSTS || this.areas.has(s.n) ? `"${s.n}" can't be changed.` : `Unknown name "${s.n}". Declare it with var (at the top) or let.`);
        else s.slot = slot;
        break;
      }
      case 'if':
        this.expr(s.c);
        this.block(s.t);
        if (s.f) this.block(s.f);
        break;
      case 'while':
        this.expr(s.c);
        this.block(s.b);
        break;
      case 'repeat':
        this.expr(s.n);
        this.block(s.b);
        break;
      case 'for':
        this.expr(s.e);
        this.scopes.push(new Map());
        s.slot = this.local(s.n, s.ln);
        this.block(s.b);
        this.scopes.pop();
        break;
      case 'after':
        this.expr(s.e);
        this.block(s.b);
        break;
      case 'return':
        if (s.e) {
          if (!this.inFunc) this.err(s.ln, 'return with a value only works in a func. Use stop to end a block.');
          this.expr(s.e);
        }
        break;
      case 'stop':
        break;
      case 'expr':
        this.expr(s.e);
        break;
    }
  }
  private expr(e: Expr) {
    switch (e.k) {
      case 'name': {
        if (e.n in CONSTS) e.c = CONSTS[e.n];
        else if (this.areas.has(e.n)) e.c = this.prog.areas[this.areas.get(e.n)!];
        else {
          const s = this.find(e.n);
          if (s) e.slot = s;
          else this.err(e.ln, this.funcs.has(e.n) || SCRIPT_BUILTINS[e.n] ? `"${e.n}" is a function: call it with ( ).` : `Unknown name "${e.n}".`);
        }
        break;
      }
      case 'field':
        this.expr(e.o);
        if (!(BALL_FIELDS as readonly string[]).includes(e.n) && !(THING_FIELDS as readonly string[]).includes(e.n)) this.err(e.ln, `No field ".${e.n}". Balls have ${BALL_FIELDS.join(', ')}; things have x, y, kind, team.`);
        break;
      case 'call': {
        for (const a of e.a) this.expr(a);
        const u = this.funcs.get(e.f);
        if (u !== undefined) {
          e.user = u;
          const want = this.prog.funcs[u].params.length;
          if (e.a.length !== want) this.err(e.ln, `${e.f}() takes ${want} argument${want === 1 ? '' : 's'}.`);
          break;
        }
        const b = SCRIPT_BUILTINS[e.f];
        if (!b) {
          this.err(e.ln, `No function called "${e.f}".`);
          break;
        }
        if (e.a.length < b.min || e.a.length > b.max) this.err(e.ln, `${b.sig} takes ${b.min === b.max ? b.min : `${b.min} to ${b.max}`} argument${b.max === 1 ? '' : 's'}.`);
        /* a thing named with plain numbers: checked against the map now, when the editor gives one */
        if (this.lookup && THING_CALLS.has(e.f) && e.a.length >= 2) {
          const c = e.a.map(constNum);
          if (c.every((v) => v !== null) && !this.lookup(e.f as ThingKind, c[0]!, c[1]!, c[2] ?? 0)) this.err(e.ln, `No ${THING_NAME[e.f as ThingKind]} at ${c[0]}, ${c[1]}${c[2] ? ` on layer ${c[2]}` : ''}.`);
        }
        break;
      }
      case 'un':
        this.expr(e.e);
        break;
      case 'bin':
        this.expr(e.a);
        this.expr(e.b);
        break;
    }
  }
}
const THING_CALLS = new Set(['gate', 'wall', 'button', 'bomb', 'powerup', 'boost']);
const THING_NAME: Record<ThingKind, string> = { gate: 'gate', wall: 'button wall', button: 'button', bomb: 'bomb', powerup: 'powerup', boost: 'boost', flag: 'flag' };

/* the feature type each kind of piece is (the room's features: shared/map.ts Feature) */
const THING_FEATURE: Record<Exclude<ThingKind, 'flag'>, string> = { gate: 'gate', wall: 'bwall', button: 'button', bomb: 'bomb', powerup: 'powerup', boost: 'boost' };
/* compileScript's lookup from a parsed map's features (the editor) */
export function thingLookup(features: readonly { type: string; x: number; y: number; layer?: number }[]): ThingLookup {
  const at = new Set<string>();
  for (const f of features) at.add(`${f.type}:${f.x},${f.y},${f.layer ?? 0}`);
  return (kind, x, y, l) => kind !== 'flag' && at.has(`${THING_FEATURE[kind]}:${x},${y},${l}`);
}

/* a stable hash of the source: the script's random seed */
function hashSrc(s: string) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0;
  return h || 1;
}

/* Reads a script. `lookup` (the editor's map) also checks that things named by plain numbers exist. */
export function compileScript(src: string, lookup?: ThingLookup): { prog: ScriptProgram | null; errors: ScriptError[] } {
  if (typeof src !== 'string') return { prog: null, errors: [{ line: 1, msg: 'Not a script.' }] };
  if (src.length > SCRIPT_LIMITS.chars) return { prog: null, errors: [{ line: 1, msg: `A script can be ${SCRIPT_LIMITS.chars.toLocaleString('en-US')} characters at most.` }] };
  let lines = 1;
  for (let i = 0; i < src.length; i++) if (src.charCodeAt(i) === 10) lines++;
  if (lines > SCRIPT_LIMITS.lines) return { prog: null, errors: [{ line: SCRIPT_LIMITS.lines + 1, msg: `A script can be ${SCRIPT_LIMITS.lines} lines at most.` }] };
  let prog: ScriptProgram, areas: Map<string, number>;
  try {
    const ps = new Parser(lex(src));
    prog = ps.program();
    areas = ps.areaNames;
  } catch (e) {
    if (e instanceof CompileError) return { prog: null, errors: [{ line: e.line, msg: e.message }] };
    throw e;
  }
  prog.seed = hashSrc(src);
  const errors = new Resolver(prog, areas, lookup).run();
  return errors.length ? { prog: null, errors } : { prog, errors: [] };
}

/* a script as saved: text, at most SCRIPT_LIMITS.chars; blank is none */
function cleanScript(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  /* (no control characters but tabs and newlines; CRLF to LF) */
  const s = v.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').slice(0, SCRIPT_LIMITS.chars);
  return s.trim() ? s : undefined;
}
/* validateMap's check (switch on): the first error, as a line */
export function scriptErrors(def: { script?: unknown }): string[] {
  if (!MAP_SCRIPTS_ON || def.script === undefined) return [];
  if (typeof def.script !== 'string') return ['The map script must be text.'];
  if (!def.script.trim()) return [];
  const { errors } = compileScript(def.script);
  return errors.length ? [`Map script, line ${errors[0].line}: ${errors[0].msg}`] : [];
}
export const cleanMapScript = (d: { script?: unknown }): { script?: string } => {
  const s = cleanScript(d.script);
  return s ? { script: s } : {};
};

/* ---------- running ---------- */

