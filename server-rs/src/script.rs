//! Map scripts' language (shared/mapScript.ts, MapDef.script): its reader (lexer, parser, names resolved to slots) and
//! its machine, as the TypeScript has them step for step, so a script does the same thing on both rooms: every
//! statement and expression costs a step from the tick's shared budget, the same errors with the same words, the same
//! seeded random, numbers as JavaScript's doubles and text as its UTF-16. What a script touches goes through `Host`
//! (scriptroom.rs, the room's side: server/mapScriptRoom.ts).
use std::collections::HashMap;
use std::rc::Rc;

pub const TICK_RATE: f64 = 60.0;
/// SCRIPT_LIMITS
pub const CHARS: usize = 20000;
pub const LINES: usize = 1500;
const NODES: u32 = 12000;
const DEPTH: u32 = 40;
const GLOBALS: usize = 64;
const LOCALS: usize = 64;
const HANDLERS: usize = 64;
const FUNCS: usize = 32;
const AREAS: usize = 32;
const TICK_STEPS: u64 = 5000;
const OVERRUNS: u32 = 3;
const CALL_DEPTH: u32 = 16;
const AFTER: usize = 100;
pub const LIST: usize = 64;
pub const TEXT: usize = 200;
pub const SAY: usize = 80;
pub const LABEL: usize = 16;
pub const VALUE: usize = 24;
pub const SHOW: usize = 5;
const ERRORS: usize = 20;

/* ---------- values ---------- */

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum ThingKind {
    Gate,
    Wall,
    Button,
    Bomb,
    Powerup,
    Boost,
    Flag,
}
impl ThingKind {
    /// THING_NAME
    pub fn name(self) -> &'static str {
        match self {
            ThingKind::Gate => "gate",
            ThingKind::Wall => "button wall",
            ThingKind::Button => "button",
            ThingKind::Bomb => "bomb",
            ThingKind::Powerup => "powerup",
            ThingKind::Boost => "boost",
            ThingKind::Flag => "flag",
        }
    }
    /// the kind's own word (a thing's .kind)
    pub fn id(self) -> &'static str {
        match self {
            ThingKind::Gate => "gate",
            ThingKind::Wall => "wall",
            ThingKind::Button => "button",
            ThingKind::Bomb => "bomb",
            ThingKind::Powerup => "powerup",
            ThingKind::Boost => "boost",
            ThingKind::Flag => "flag",
        }
    }
    fn of(f: &str) -> Option<ThingKind> {
        Some(match f {
            "gate" => ThingKind::Gate,
            "wall" => ThingKind::Wall,
            "button" => ThingKind::Button,
            "bomb" => ThingKind::Bomb,
            "powerup" => ThingKind::Powerup,
            "boost" => ThingKind::Boost,
            _ => return None,
        })
    }
}
/// ThingRef: a thing on the map, the features it's made of (a gate: every gate tile joined to the one named), its tile
#[derive(Debug)]
pub struct Thing {
    pub kind: ThingKind,
    pub fi: Vec<usize>,
    pub x: f64,
    pub y: f64,
    pub l: f64,
    pub team: u8,
}
#[derive(Clone, Copy, Debug)]
pub enum Shape {
    R([f64; 4]),
    C([f64; 3]),
}
#[derive(Debug)]
pub struct AreaRef {
    pub a: Shape,
    pub name: Option<String>,
}
#[derive(Clone, Debug)]
pub enum Val {
    Nil,
    Bool(bool),
    Num(f64),
    Str(Rc<str>),
    Ball(u32),
    Thing(Rc<Thing>),
    Area(Rc<AreaRef>),
    List(Rc<Vec<Val>>),
}
/// BallInfo: what the host knows of a ball
#[derive(Clone, Debug)]
pub struct BallInfo {
    pub id: u32,
    pub team: u8,
    pub x: f64,
    pub y: f64,
    pub vx: f64,
    pub vy: f64,
    pub alive: bool,
    pub carrying: bool,
    pub name: String,
    pub bot: bool,
}
/// GateMode: off, all, red, blue (None: back to its buttons)
pub type GateMode = Option<&'static str>;

/// ScriptHost: everything a script can do or ask (the room: scriptroom.rs)
pub trait Host {
    fn thing(&mut self, kind: ThingKind, x: f64, y: f64, l: f64) -> Option<Rc<Thing>>;
    fn ball(&mut self, id: u32) -> Option<BallInfo>;
    fn balls(&mut self) -> Vec<BallInfo>;
    fn gate_open(&mut self, t: &Thing) -> bool;
    fn gate_mode(&mut self, t: &Thing) -> &'static str;
    fn pressed(&mut self, t: &Thing) -> bool;
    fn is_up(&mut self, t: &Thing) -> bool;
    fn score(&mut self, team: u8) -> f64;
    fn carrier(&mut self, team: u8) -> u32;
    fn set_gate(&mut self, t: &Thing, mode: GateMode);
    fn press(&mut self, t: &Thing, on: bool);
    fn explode(&mut self, t: &Thing);
    fn respawn(&mut self, t: &Thing);
    fn give(&mut self, id: u32, kind: &str, secs: f64) -> bool;
    fn pop(&mut self, id: u32);
    fn add_score(&mut self, team: u8, n: f64);
    fn say(&mut self, text: &str, team: u8);
    fn tell(&mut self, id: u32, text: &str);
    fn show(&mut self, label: &str, value: Option<&str>);
    fn log(&mut self, text: &str);
    fn error(&mut self, line: u32, msg: &str);
}

/* ---------- events ---------- */

#[derive(Clone, Copy, PartialEq)]
enum EvArg {
    None,
    Area,
    Button,
    Team,
}
/// SCRIPT_EVENTS: each event's names and what it takes before its block
fn event_def(ev: &str) -> Option<(&'static [&'static str], EvArg)> {
    Some(match ev {
        "start" => (&[], EvArg::None),
        "tick" => (&[], EvArg::None),
        "enter" => (&["ball"], EvArg::Area),
        "leave" => (&["ball"], EvArg::Area),
        "press" => (&["button", "ball"], EvArg::Button),
        "release" => (&["button", "ball"], EvArg::Button),
        "grab" => (&["ball", "flag"], EvArg::Team),
        "cap" => (&["ball", "team"], EvArg::Team),
        "return" => (&["ball", "flag"], EvArg::Team),
        "tag" => (&["ball", "victim"], EvArg::Team),
        "pop" => (&["ball", "by", "cause"], EvArg::Team),
        "spawn" => (&["ball"], EvArg::Team),
        "powerup" => (&["ball", "kind"], EvArg::Team),
        "score" => (&["team", "points"], EvArg::Team),
        _ => return None,
    })
}
const EVENT_NAMES: &str = "start, tick, enter, leave, press, release, grab, cap, return, tag, pop, spawn, powerup, score";

/// SCRIPT_BUILTINS: min and max arguments and the signature
fn builtin(f: &str) -> Option<(usize, usize, &'static str)> {
    Some(match f {
        "gate" => (2, 3, "gate(x, y[, layer])"),
        "wall" => (2, 3, "wall(x, y[, layer])"),
        "button" => (2, 3, "button(x, y[, layer])"),
        "bomb" => (2, 3, "bomb(x, y[, layer])"),
        "powerup" => (2, 3, "powerup(x, y[, layer])"),
        "boost" => (2, 3, "boost(x, y[, layer])"),
        "rect" => (4, 4, "rect(x, y, w, h)"),
        "circle" => (3, 3, "circle(x, y, r)"),
        "open" => (1, 1, "open(g)"),
        "close" => (1, 1, "close(g)"),
        "setgate" => (2, 2, "setgate(g, mode)"),
        "reset" => (1, 1, "reset(g)"),
        "press" => (1, 1, "press(b)"),
        "release" => (1, 1, "release(b)"),
        "explode" => (1, 1, "explode(b)"),
        "respawn" => (1, 1, "respawn(t)"),
        "give" => (2, 3, "give(ball, kind[, secs])"),
        "pop" => (1, 1, "pop(ball)"),
        "addscore" => (2, 2, "addscore(team, n)"),
        "say" => (1, 2, "say(text[, team])"),
        "tell" => (2, 2, "tell(ball, text)"),
        "show" => (2, 2, "show(label, value)"),
        "hide" => (1, 1, "hide(label)"),
        "log" => (1, 1, "log(value)"),
        "pressed" => (1, 1, "pressed(b)"),
        "isopen" => (1, 1, "isopen(g)"),
        "gatemode" => (1, 1, "gatemode(g)"),
        "isup" => (1, 1, "isup(t)"),
        "score" => (1, 1, "score(team)"),
        "time" => (0, 0, "time()"),
        "ticks" => (0, 0, "ticks()"),
        "count" => (1, 2, "count(area[, team])"),
        "inside" => (1, 2, "inside(area[, team])"),
        "balls" => (0, 1, "balls([team])"),
        "carrier" => (1, 1, "carrier(team)"),
        "random" => (2, 2, "random(a, b)"),
        "abs" => (1, 1, "abs(x)"),
        "min" => (2, 2, "min(a, b)"),
        "max" => (2, 2, "max(a, b)"),
        "floor" => (1, 1, "floor(x)"),
        "ceil" => (1, 1, "ceil(x)"),
        "round" => (1, 1, "round(x)"),
        "sqrt" => (1, 1, "sqrt(x)"),
        "clamp" => (3, 3, "clamp(x, lo, hi)"),
        "dist" => (2, 2, "dist(a, b)"),
        "len" => (1, 1, "len(x)"),
        "str" => (1, 1, "str(x)"),
        _ => return None,
    })
}
const BALL_FIELDS: [&str; 11] = ["id", "team", "x", "y", "vx", "vy", "speed", "alive", "carrying", "name", "bot"];
const THING_FIELDS: [&str; 4] = ["x", "y", "kind", "team"];
const KEYWORDS: [&str; 21] = ["var", "let", "area", "on", "every", "after", "func", "if", "else", "while", "repeat", "for", "in", "stop", "return", "and", "or", "not", "true", "false", "nil"];
/// CONSTS: red, blue, neutral
fn konst(n: &str) -> Option<f64> {
    match n {
        "red" => Some(1.0),
        "blue" => Some(2.0),
        "neutral" => Some(0.0),
        _ => None,
    }
}
/// Object.prototype's names: the TypeScript reads CONSTS, SCRIPT_BUILTINS and SCRIPT_EVENTS by plain object lookups,
/// which find these too; a script naming one is never taken (proto_names: rotations' gate keeps such a map off)
const PROTO_NAMES: [&str; 12] = ["constructor", "__defineGetter__", "__defineSetter__", "hasOwnProperty", "__lookupGetter__", "__lookupSetter__", "isPrototypeOf", "propertyIsEnumerable", "toString", "valueOf", "__proto__", "toLocaleString"];

/* ---------- the tree ---------- */

#[derive(Clone, Copy, Debug)]
enum Slot {
    G(usize),
    L(usize),
}
#[derive(Debug)]
enum Expr {
    Num(f64, u32),
    Str(Rc<str>, u32),
    Lit(Val, u32),
    Name { n: String, ln: u32, slot: Option<Slot>, c: Option<Val> },
    Field { o: Box<Expr>, n: String, ln: u32 },
    Call { f: String, a: Vec<Expr>, ln: u32, user: Option<usize> },
    Un { not: bool, e: Box<Expr>, ln: u32 },
    Bin { op: &'static str, a: Box<Expr>, b: Box<Expr>, ln: u32 },
}
#[derive(Debug)]
enum Stmt {
    Let { n: String, e: Expr, ln: u32, slot: usize },
    Set { n: String, e: Expr, ln: u32, slot: Option<Slot> },
    If { c: Expr, t: Vec<Stmt>, f: Option<Vec<Stmt>> },
    While { c: Expr, b: Vec<Stmt> },
    Repeat { n: Expr, b: Vec<Stmt>, ln: u32 },
    For { n: String, e: Expr, b: Vec<Stmt>, ln: u32, slot: usize },
    After { e: Expr, b: Rc<Vec<Stmt>>, ln: u32 },
    Stop,
    Return { e: Option<Expr>, ln: u32 },
    Expr { e: Expr },
}
#[derive(Debug)]
pub struct Handler {
    pub ev: String,
    ln: u32,
    body: Vec<Stmt>,
    frame: usize,
    arg: Option<Expr>,
    every: Option<u64>,
    team: Option<f64>,
    pub area: Option<usize>,
    cell: Option<[f64; 3]>,
}
#[derive(Debug)]
struct Func {
    name: String,
    params: Vec<String>,
    body: Vec<Stmt>,
    frame: usize,
    ln: u32,
}
#[derive(Debug)]
pub struct Program {
    globals: Vec<(String, Option<Expr>, u32)>,
    pub areas: Vec<Rc<AreaRef>>,
    pub handlers: Vec<Handler>,
    funcs: Vec<Func>,
    pub seed: u32,
}

/* ---------- text as JavaScript has it (UTF-16) ---------- */

/// s.length
pub fn len16(s: &str) -> usize {
    s.chars().map(|c| c.len_utf16()).sum()
}
/// s.slice(0, n) (a pair cut in half loses its first half: JavaScript would keep a lone surrogate)
pub fn cut16(s: &str, n: usize) -> String {
    let mut out = String::new();
    let mut k = 0;
    for c in s.chars() {
        k += c.len_utf16();
        if k > n {
            break;
        }
        out.push(c);
    }
    out
}
/// a < b for two texts: by UTF-16 code units
fn cmp16(a: &str, b: &str) -> std::cmp::Ordering {
    a.encode_utf16().cmp(b.encode_utf16())
}
/// JavaScript's \s (and String.prototype.trim's set)
fn js_space(c: char) -> bool {
    matches!(c, '\t' | '\n' | '\u{b}' | '\u{c}' | '\r' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'..='\u{200a}' | '\u{2028}' | '\u{2029}' | '\u{202f}' | '\u{205f}' | '\u{3000}' | '\u{feff}')
}
/// the text players see: one line, no control or direction characters, trimmed, at most n units
fn clean_text(s: &str, n: usize) -> String {
    // (.replace(/\s+/g, ' '))
    let mut one = String::new();
    let mut sp = false;
    for c in s.chars() {
        if js_space(c) {
            if !sp {
                one.push(' ');
            }
            sp = true;
        } else {
            one.push(c);
            sp = false;
        }
    }
    let kept: String = one.chars().filter(|&c| !matches!(c, '\u{0}'..='\u{1f}' | '\u{7f}' | '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}' | '\u{feff}')).collect();
    cut16(kept.trim_matches(js_space), n)
}
/// String(n) for a number (room.rs js_num)
fn num_text(v: f64) -> String {
    crate::room::js_num(v)
}
/// Math.round
pub fn js_round(v: f64) -> f64 {
    let f = v.floor();
    if v - f >= 0.5 { f + 1.0 } else { f }
}
fn is_int(v: f64) -> bool {
    v.is_finite() && v.floor() == v
}
/// scriptText: text for say(), show() and joining with +
pub fn script_text(v: &Val) -> String {
    match v {
        Val::Nil => "nil".into(),
        Val::Num(n) => if is_int(*n) { num_text(*n) } else { num_text(js_round(n * 100.0) / 100.0) },
        Val::Str(s) => s.to_string(),
        Val::Bool(b) => if *b { "true" } else { "false" }.into(),
        Val::List(l) => format!("[{} items]", l.len()),
        Val::Area(a) => a.name.clone().unwrap_or_else(|| "area".into()),
        Val::Thing(t) => format!("{} {}, {}", t.kind.name(), num_text(t.x), num_text(t.y)),
        Val::Ball(id) => format!("ball {id}"),
    }
}
fn type_name(v: &Val) -> &'static str {
    match v {
        Val::Nil => "nil",
        Val::Bool(_) => "boolean",
        Val::Num(_) => "number",
        Val::Str(_) => "text",
        Val::Ball(_) => "ball",
        Val::Thing(_) => "thing",
        Val::Area(_) => "area",
        Val::List(_) => "list",
    }
}
pub fn truthy(v: &Val) -> bool {
    !matches!(v, Val::Nil | Val::Bool(false)) && !matches!(v, Val::Num(n) if *n == 0.0) && !matches!(v, Val::Str(s) if s.is_empty())
}
fn same(a: &Val, b: &Val) -> bool {
    match (a, b) {
        (Val::Nil, Val::Nil) => true,
        (Val::Bool(x), Val::Bool(y)) => x == y,
        (Val::Num(x), Val::Num(y)) => x == y,
        (Val::Str(x), Val::Str(y)) => x == y,
        (Val::Ball(x), Val::Ball(y)) => x == y,
        (Val::Thing(x), Val::Thing(y)) => Rc::ptr_eq(x, y) || (x.kind == y.kind && x.fi[0] == y.fi[0]),
        (Val::Area(x), Val::Area(y)) => Rc::ptr_eq(x, y),
        (Val::List(x), Val::List(y)) => Rc::ptr_eq(x, y),
        _ => false,
    }
}
/// inArea: a ball's middle in an area
pub fn in_area(a: &Shape, x: f64, y: f64) -> bool {
    match a {
        Shape::R(r) => x >= r[0] && x < r[0] + r[2] && y >= r[1] && y < r[1] + r[3],
        Shape::C(c) => {
            let (dx, dy) = (x - c[0], y - c[1]);
            dx * dx + dy * dy <= c[2] * c[2]
        }
    }
}

/* ---------- lexer (over UTF-16 units, as src[i]) ---------- */

#[derive(Clone, Debug, PartialEq)]
enum TokT {
    Num,
    Str,
    Id,
    Op,
    Eof,
}
#[derive(Clone, Debug)]
struct Tok {
    t: TokT,
    v: String,
    n: f64,
    ln: u32,
}
struct CErr(u32, String);
const OPS2: [&str; 6] = ["==", "!=", "<=", ">=", "&&", "||"];
const OPS1: &str = "+-*/%<>=(){},.;!";

fn lex(src: &[u16]) -> Result<Vec<Tok>, CErr> {
    let mut out = vec![];
    let (mut i, mut ln) = (0usize, 1u32);
    let n = src.len();
    let at = |k: usize| if k < n { src[k] } else { 0xffff };
    let is_d = |c: u16| (b'0' as u16..=b'9' as u16).contains(&c);
    let is_a = |c: u16| (b'A' as u16..=b'Z' as u16).contains(&c) || (b'a' as u16..=b'z' as u16).contains(&c) || c == b'_' as u16;
    let s16 = |a: &[u16]| String::from_utf16_lossy(a);
    while i < n {
        let c = src[i];
        if c == 10 {
            ln += 1;
            i += 1;
            continue;
        }
        if c == 32 || c == 9 || c == 13 {
            i += 1;
            continue;
        }
        if c == b'#' as u16 || (c == b'/' as u16 && at(i + 1) == b'/' as u16) {
            while i < n && src[i] != 10 {
                i += 1;
            }
            continue;
        }
        if is_d(c) {
            let mut j = i;
            while j < n && is_d(src[j]) {
                j += 1;
            }
            if at(j) == b'.' as u16 && is_d(at(j + 1)) {
                j += 1;
                while j < n && is_d(src[j]) {
                    j += 1;
                }
            }
            let v = s16(&src[i..j]);
            let num = v.parse::<f64>().unwrap_or(f64::NAN);
            out.push(Tok { t: TokT::Num, v, n: num, ln });
            i = j;
            continue;
        }
        if is_a(c) {
            let mut j = i;
            while j < n && (is_a(src[j]) || is_d(src[j])) {
                j += 1;
            }
            out.push(Tok { t: TokT::Id, v: s16(&src[i..j]), n: 0.0, ln });
            i = j;
            continue;
        }
        if c == b'"' as u16 || c == b'\'' as u16 {
            let mut j = i + 1;
            let mut s: Vec<u16> = vec![];
            while j < n && src[j] != c {
                if src[j] == 10 {
                    return Err(CErr(ln, "Text needs its closing quote on the same line.".into()));
                }
                if src[j] == b'\\' as u16 && j + 1 < n {
                    let e = src[j + 1];
                    s.push(if e == b'n' as u16 { 10 } else if e == b't' as u16 { 9 } else { e });
                    j += 2;
                    continue;
                }
                s.push(src[j]);
                j += 1;
            }
            if j >= n {
                return Err(CErr(ln, "Text needs its closing quote.".into()));
            }
            if s.len() > TEXT {
                return Err(CErr(ln, format!("Text can be {TEXT} characters at most.")));
            }
            out.push(Tok { t: TokT::Str, v: s16(&s), n: 0.0, ln });
            i = j + 1;
            continue;
        }
        if i + 1 < n {
            let two = s16(&src[i..i + 2]);
            if OPS2.contains(&two.as_str()) {
                out.push(Tok { t: TokT::Op, v: two, n: 0.0, ln });
                i += 2;
                continue;
            }
        }
        if c < 128 && OPS1.contains(c as u8 as char) {
            out.push(Tok { t: TokT::Op, v: (c as u8 as char).to_string(), n: 0.0, ln });
            i += 1;
            continue;
        }
        return Err(CErr(ln, format!("Unexpected character \"{}\".", s16(&src[i..i + 1]))));
    }
    out.push(Tok { t: TokT::Eof, v: String::new(), n: 0.0, ln });
    Ok(out)
}

/* ---------- parser ---------- */

struct Parser {
    toks: Vec<Tok>,
    p: usize,
    nodes: u32,
    depth: u32,
    prog: Program,
    area_names: HashMap<String, usize>,
}
fn kw(s: &str) -> bool {
    KEYWORDS.contains(&s)
}
impl Parser {
    fn cur(&self) -> &Tok {
        &self.toks[self.p]
    }
    fn is(&self, v: &str) -> bool {
        let t = self.cur();
        (t.t == TokT::Op || t.t == TokT::Id) && t.v == v
    }
    fn eat(&mut self, v: &str) -> bool {
        if self.is(v) {
            self.p += 1;
            true
        } else {
            false
        }
    }
    fn found(&self) -> String {
        if self.cur().t == TokT::Eof { " before the end".into() } else { format!(", found \"{}\"", self.cur().v) }
    }
    fn want(&mut self, v: &str, what: Option<&str>) -> Result<(), CErr> {
        if !self.eat(v) {
            return Err(CErr(self.cur().ln, format!("Expected {}{}.", what.map_or(format!("\"{v}\""), |w| w.to_string()), self.found())));
        }
        Ok(())
    }
    fn name(&mut self, what: &str) -> Result<Tok, CErr> {
        let t = self.cur().clone();
        if t.t != TokT::Id {
            return Err(CErr(t.ln, format!("Expected {what}{}.", self.found())));
        }
        if kw(&t.v) {
            return Err(CErr(t.ln, format!("\"{}\" is a keyword; pick another name.", t.v)));
        }
        self.p += 1;
        Ok(t)
    }
    fn node(&mut self) -> Result<(), CErr> {
        self.nodes += 1;
        if self.nodes > NODES {
            return Err(CErr(self.cur().ln, "The script is too long.".into()));
        }
        Ok(())
    }
    fn enter(&mut self) -> Result<(), CErr> {
        self.depth += 1;
        if self.depth > DEPTH {
            return Err(CErr(self.cur().ln, "Too deeply nested.".into()));
        }
        Ok(())
    }
    fn semis(&mut self) {
        while self.eat(";") {}
    }
    fn program(&mut self) -> Result<(), CErr> {
        self.semis();
        while self.cur().t != TokT::Eof {
            let tln = self.cur().ln;
            let tv = self.cur().v.clone();
            if self.eat("var") {
                let n = self.name("a variable name")?;
                let e = if self.eat("=") { Some(self.expr()?) } else { None };
                self.prog.globals.push((n.v, e, n.ln));
            } else if self.eat("area") {
                let n = self.name("an area name")?;
                self.want("=", None)?;
                let e = self.expr()?;
                if self.area_names.contains_key(&n.v) {
                    return Err(CErr(n.ln, format!("The area \"{}\" is already named.", n.v)));
                }
                let a = const_area(&e)?;
                self.area_names.insert(n.v.clone(), self.prog.areas.len());
                self.prog.areas.push(Rc::new(AreaRef { a, name: Some(n.v) }));
            } else if self.eat("on") {
                let ev = self.cur().clone();
                if ev.t != TokT::Id {
                    return Err(CErr(ev.ln, "Expected an event after \"on\".".into()));
                }
                self.p += 1;
                let Some((_, arg_kind)) = event_def(&ev.v) else {
                    return Err(CErr(ev.ln, format!("No event called \"{}\". Events: {EVENT_NAMES}.", ev.v)));
                };
                let arg = if self.is("{") { None } else { Some(self.expr()?) };
                if arg.is_some() && arg_kind == EvArg::None {
                    return Err(CErr(ev.ln, format!("\"on {}\" takes nothing before its block.", ev.v)));
                }
                if arg.is_none() && arg_kind == EvArg::Area {
                    return Err(CErr(ev.ln, format!("\"on {0}\" needs an area: on {0} pit {{ ... }}.", ev.v)));
                }
                let body = self.block()?;
                self.prog.handlers.push(Handler { ev: ev.v, ln: ev.ln, body, frame: 0, arg, every: None, team: None, area: None, cell: None });
            } else if self.eat("every") {
                let e = self.expr()?;
                let secs = const_num(&e);
                if !matches!(secs, Some(s) if s > 0.0 && s <= 3600.0) {
                    return Err(CErr(tln, "\"every\" needs a number of seconds, more than 0 and up to 3600.".into()));
                }
                let body = self.block()?;
                let every = js_round(secs.unwrap() * TICK_RATE).max(1.0) as u64;
                self.prog.handlers.push(Handler { ev: "every".into(), ln: tln, body, frame: 0, arg: None, every: Some(every), team: None, area: None, cell: None });
            } else if self.eat("func") {
                let n = self.name("a function name")?;
                if builtin(&n.v).is_some() {
                    return Err(CErr(n.ln, format!("\"{}\" is a builtin; pick another name.", n.v)));
                }
                self.want("(", None)?;
                let mut params = vec![];
                if !self.is(")") {
                    loop {
                        params.push(self.name("a parameter name")?.v);
                        if !self.eat(",") {
                            break;
                        }
                    }
                }
                self.want(")", None)?;
                let body = self.block()?;
                self.prog.funcs.push(Func { name: n.v, params, body, frame: 0, ln: n.ln });
            } else {
                return Err(CErr(tln, format!("Expected var, area, on, every or func at the top level, found \"{tv}\".")));
            }
            self.semis();
        }
        Ok(())
    }
    fn block(&mut self) -> Result<Vec<Stmt>, CErr> {
        self.want("{", Some("\"{\""))?;
        self.enter()?;
        let mut out = vec![];
        self.semis();
        while !self.is("}") {
            if self.cur().t == TokT::Eof {
                return Err(CErr(self.cur().ln, "A block is missing its \"}\".".into()));
            }
            out.push(self.stmt()?);
            self.semis();
        }
        self.p += 1;
        self.depth -= 1;
        Ok(out)
    }
    fn stmt(&mut self) -> Result<Stmt, CErr> {
        self.node()?;
        let t = self.cur().clone();
        let ln = t.ln;
        if self.eat("let") {
            let n = self.name("a variable name")?;
            self.want("=", None)?;
            return Ok(Stmt::Let { n: n.v, e: self.expr()?, ln, slot: 0 });
        }
        if self.eat("if") {
            return self.if_rest();
        }
        if self.eat("while") {
            let c = self.expr()?;
            return Ok(Stmt::While { c, b: self.block()? });
        }
        if self.eat("repeat") {
            let n = self.expr()?;
            return Ok(Stmt::Repeat { n, b: self.block()?, ln });
        }
        if self.eat("for") {
            let n = self.name("a loop variable")?;
            self.want("in", None)?;
            let e = self.expr()?;
            return Ok(Stmt::For { n: n.v, e, b: self.block()?, ln, slot: 0 });
        }
        if self.eat("after") {
            let e = self.expr()?;
            return Ok(Stmt::After { e, b: Rc::new(self.block()?), ln });
        }
        if self.eat("stop") {
            return Ok(Stmt::Stop);
        }
        if self.eat("return") {
            let nx = self.cur();
            let bare = nx.t == TokT::Eof || nx.ln != ln || (nx.t == TokT::Op && (nx.v == "}" || nx.v == ";"));
            return Ok(Stmt::Return { e: if bare { None } else { Some(self.expr()?) }, ln });
        }
        if t.t == TokT::Id && self.toks.get(self.p + 1).map_or(false, |x| x.t == TokT::Op && x.v == "=") {
            if kw(&t.v) {
                return Err(CErr(ln, format!("\"{}\" is a keyword.", t.v)));
            }
            self.p += 2;
            return Ok(Stmt::Set { n: t.v, e: self.expr()?, ln, slot: None });
        }
        let e = self.expr()?;
        if !matches!(e, Expr::Call { .. }) {
            return Err(CErr(ln, "A line must do something: a call, an assignment or a statement.".into()));
        }
        Ok(Stmt::Expr { e })
    }
    fn if_rest(&mut self) -> Result<Stmt, CErr> {
        let c = self.expr()?;
        let t = self.block()?;
        let mut f = None;
        if self.eat("else") {
            if self.eat("if") {
                f = Some(vec![self.if_rest()?]);
            } else {
                f = Some(self.block()?);
            }
        }
        Ok(Stmt::If { c, t, f })
    }
    fn expr(&mut self) -> Result<Expr, CErr> {
        self.enter()?;
        let e = self.or()?;
        self.depth -= 1;
        Ok(e)
    }
    fn bin_op(&mut self, level: u8) -> Result<Expr, CErr> {
        let ops: &[&str] = match level {
            0 => &["or", "||"],
            1 => &["and", "&&"],
            2 => &["==", "!=", "<", "<=", ">", ">="],
            3 => &["+", "-"],
            _ => &["*", "/", "%"],
        };
        let mut a = self.bin_next(level)?;
        loop {
            let t = self.cur().clone();
            if !((t.t == TokT::Op || t.t == TokT::Id) && ops.contains(&t.v.as_str())) {
                return Ok(a);
            }
            self.p += 1;
            self.node()?;
            let op: &'static str = match t.v.as_str() {
                "or" | "||" => "or",
                "and" | "&&" => "and",
                "==" => "==",
                "!=" => "!=",
                "<" => "<",
                "<=" => "<=",
                ">" => ">",
                ">=" => ">=",
                "+" => "+",
                "-" => "-",
                "*" => "*",
                "/" => "/",
                _ => "%",
            };
            let b = self.bin_next(level)?;
            a = Expr::Bin { op, a: Box::new(a), b: Box::new(b), ln: t.ln };
        }
    }
    fn bin_next(&mut self, level: u8) -> Result<Expr, CErr> {
        match level {
            0 => self.bin_op(1),
            1 => self.not(),
            2 => self.bin_op(3),
            3 => self.bin_op(4),
            _ => self.unary(),
        }
    }
    fn or(&mut self) -> Result<Expr, CErr> {
        self.bin_op(0)
    }
    fn not(&mut self) -> Result<Expr, CErr> {
        let ln = self.cur().ln;
        if self.eat("not") || self.eat("!") {
            self.node()?;
            self.enter()?;
            let e = self.not()?;
            self.depth -= 1;
            return Ok(Expr::Un { not: true, e: Box::new(e), ln });
        }
        self.bin_op(2)
    }
    fn unary(&mut self) -> Result<Expr, CErr> {
        let ln = self.cur().ln;
        if self.eat("-") {
            self.node()?;
            self.enter()?;
            let e = self.unary()?;
            self.depth -= 1;
            return Ok(match e {
                Expr::Num(v, _) => Expr::Num(-v, ln),
                e => Expr::Un { not: false, e: Box::new(e), ln },
            });
        }
        self.postfix()
    }
    fn postfix(&mut self) -> Result<Expr, CErr> {
        let mut e = self.primary()?;
        while self.is(".") {
            self.p += 1;
            self.node()?;
            let n = self.cur().clone();
            if n.t != TokT::Id {
                return Err(CErr(n.ln, "Expected a field name after \".\".".into()));
            }
            self.p += 1;
            e = Expr::Field { o: Box::new(e), n: n.v, ln: n.ln };
        }
        Ok(e)
    }
    fn primary(&mut self) -> Result<Expr, CErr> {
        self.node()?;
        let t = self.toks[self.p].clone();
        self.p += 1;
        match t.t {
            TokT::Num => return Ok(Expr::Num(t.n, t.ln)),
            TokT::Str => return Ok(Expr::Str(Rc::from(t.v.as_str()), t.ln)),
            TokT::Op if t.v == "(" => {
                let e = self.expr()?;
                self.want(")", None)?;
                return Ok(e);
            }
            TokT::Id => {
                if t.v == "true" || t.v == "false" {
                    return Ok(Expr::Lit(Val::Bool(t.v == "true"), t.ln));
                }
                if t.v == "nil" {
                    return Ok(Expr::Lit(Val::Nil, t.ln));
                }
                if kw(&t.v) {
                    return Err(CErr(t.ln, format!("Unexpected \"{}\".", t.v)));
                }
                if self.eat("(") {
                    let mut a = vec![];
                    if !self.is(")") {
                        loop {
                            a.push(self.expr()?);
                            if !self.eat(",") {
                                break;
                            }
                        }
                    }
                    self.want(")", None)?;
                    return Ok(Expr::Call { f: t.v, a, ln: t.ln, user: None });
                }
                return Ok(Expr::Name { n: t.v, ln: t.ln, slot: None, c: None });
            }
            _ => {}
        }
        Err(CErr(t.ln, if t.t == TokT::Eof { "The script ends in the middle of something.".into() } else { format!("Unexpected \"{}\".", t.v) }))
    }
}

/// constNum: a number known before the script runs (literals and + - * / of them)
fn const_num(e: &Expr) -> Option<f64> {
    match e {
        Expr::Num(v, _) => Some(*v),
        Expr::Un { not: false, e, .. } => const_num(e).map(|v| -v),
        Expr::Bin { op, a, b, .. } if matches!(*op, "+" | "-" | "*" | "/") => {
            let (a, b) = (const_num(a)?, const_num(b)?);
            let v = match *op {
                "+" => a + b,
                "-" => a - b,
                "*" => a * b,
                _ => if b == 0.0 { f64::NAN } else { a / b },
            };
            v.is_finite().then_some(v)
        }
        _ => None,
    }
}
fn const_args(a: &[Expr], ln: u32, what: &str) -> Result<Vec<f64>, CErr> {
    a.iter().map(|x| const_num(x).ok_or_else(|| CErr(ln, format!("{what} needs plain numbers here.")))).collect()
}
fn const_area(e: &Expr) -> Result<Shape, CErr> {
    if let Expr::Call { f, a, ln, .. } = e {
        if f == "rect" && a.len() == 4 {
            let v = const_args(a, *ln, "rect()")?;
            if !(v[2] > 0.0 && v[3] > 0.0) {
                return Err(CErr(*ln, "An area needs a width and height above 0.".into()));
            }
            return Ok(Shape::R([v[0], v[1], v[2], v[3]]));
        }
        if f == "circle" && a.len() == 3 {
            let v = const_args(a, *ln, "circle()")?;
            if !(v[2] > 0.0) {
                return Err(CErr(*ln, "A circle needs a radius above 0.".into()));
            }
            return Ok(Shape::C([v[0], v[1], v[2]]));
        }
    }
    let ln = match e {
        Expr::Name { ln, .. } | Expr::Field { ln, .. } | Expr::Call { ln, .. } | Expr::Un { ln, .. } | Expr::Bin { ln, .. } | Expr::Num(_, ln) | Expr::Str(_, ln) | Expr::Lit(_, ln) => *ln,
    };
    Err(CErr(ln, "An area is rect(x, y, w, h) or circle(x, y, r).".into()))
}

/* ---------- names: each resolved to a slot, every call checked ---------- */

struct Resolver<'a> {
    errors: Vec<(u32, String)>,
    globals: HashMap<String, usize>,
    funcs: HashMap<String, usize>,
    func_params: Vec<usize>,
    scopes: Vec<HashMap<String, usize>>,
    frame: usize,
    in_func: bool,
    areas: &'a HashMap<String, usize>,
    area_list: Vec<Rc<AreaRef>>,
}
impl<'a> Resolver<'a> {
    fn err(&mut self, line: u32, msg: String) {
        if self.errors.len() < ERRORS && !self.errors.iter().any(|e| e.0 == line && e.1 == msg) {
            self.errors.push((line, msg));
        }
    }
    fn local(&mut self, n: &str, ln: u32) -> usize {
        if kw(n) {
            self.err(ln, format!("\"{n}\" is a keyword."));
        }
        if konst(n).is_some() || self.areas.contains_key(n) || self.funcs.contains_key(n) {
            self.err(ln, format!("\"{n}\" is already a name."));
        }
        if self.frame >= LOCALS {
            self.err(ln, format!("{LOCALS} local names at most in one block."));
        }
        let i = self.frame;
        self.frame += 1;
        self.scopes.last_mut().unwrap().insert(n.to_string(), i);
        i
    }
    fn find(&self, n: &str) -> Option<Slot> {
        for s in self.scopes.iter().rev() {
            if let Some(&i) = s.get(n) {
                return Some(Slot::L(i));
            }
        }
        self.globals.get(n).map(|&g| Slot::G(g))
    }
    fn with_frame(&mut self, vars: &[String], in_func: bool, f: impl FnOnce(&mut Self)) -> usize {
        let save_s = std::mem::replace(&mut self.scopes, vec![HashMap::new()]);
        let (save_f, save_in) = (self.frame, self.in_func);
        self.frame = 0;
        self.in_func = in_func;
        for v in vars {
            let i = self.frame;
            self.frame += 1;
            self.scopes[0].insert(v.clone(), i);
        }
        f(self);
        let size = self.frame;
        self.scopes = save_s;
        self.frame = save_f;
        self.in_func = save_in;
        size
    }
    fn block(&mut self, list: &mut [Stmt]) {
        self.scopes.push(HashMap::new());
        for s in list.iter_mut() {
            self.stmt(s);
        }
        self.scopes.pop();
    }
    fn stmt(&mut self, s: &mut Stmt) {
        match s {
            Stmt::Let { n, e, ln, slot } => {
                self.expr(e);
                *slot = self.local(n, *ln);
            }
            Stmt::Set { n, e, ln, slot } => {
                self.expr(e);
                match self.find(n) {
                    Some(sl) => *slot = Some(sl),
                    None => {
                        let msg = if konst(n).is_some() || self.areas.contains_key(n.as_str()) { format!("\"{n}\" can't be changed.") } else { format!("Unknown name \"{n}\". Declare it with var (at the top) or let.") };
                        self.err(*ln, msg);
                    }
                }
            }
            Stmt::If { c, t, f } => {
                self.expr(c);
                self.block(t);
                if let Some(f) = f {
                    self.block(f);
                }
            }
            Stmt::While { c, b } => {
                self.expr(c);
                self.block(b);
            }
            Stmt::Repeat { n, b, .. } => {
                self.expr(n);
                self.block(b);
            }
            Stmt::For { n, e, b, ln, slot } => {
                self.expr(e);
                self.scopes.push(HashMap::new());
                *slot = self.local(n, *ln);
                self.block(b);
                self.scopes.pop();
            }
            Stmt::After { e, b, .. } => {
                self.expr(e);
                self.block(Rc::get_mut(b).expect("a fresh block"));
            }
            Stmt::Return { e, ln } => {
                if let Some(e) = e {
                    if !self.in_func {
                        let ln = *ln;
                        self.err(ln, "return with a value only works in a func. Use stop to end a block.".into());
                    }
                    self.expr(e);
                }
            }
            Stmt::Stop => {}
            Stmt::Expr { e } => self.expr(e),
        }
    }
    fn expr(&mut self, e: &mut Expr) {
        match e {
            Expr::Name { n, ln, slot, c } => {
                if let Some(k) = konst(n) {
                    *c = Some(Val::Num(k));
                } else if let Some(&ai) = self.areas.get(n.as_str()) {
                    *c = Some(Val::Area(self.area_list[ai].clone()));
                } else if let Some(s) = self.find(n) {
                    *slot = Some(s);
                } else {
                    let msg = if self.funcs.contains_key(n.as_str()) || builtin(n).is_some() { format!("\"{n}\" is a function: call it with ( ).") } else { format!("Unknown name \"{n}\".") };
                    self.err(*ln, msg);
                }
            }
            Expr::Field { o, n, ln } => {
                self.expr(o);
                if !BALL_FIELDS.contains(&n.as_str()) && !THING_FIELDS.contains(&n.as_str()) {
                    self.err(*ln, format!("No field \".{n}\". Balls have {}; things have x, y, kind, team.", BALL_FIELDS.join(", ")));
                }
            }
            Expr::Call { f, a, ln, user } => {
                for x in a.iter_mut() {
                    self.expr(x);
                }
                if let Some(&u) = self.funcs.get(f.as_str()) {
                    *user = Some(u);
                    let want = self.func_params[u];
                    if a.len() != want {
                        self.err(*ln, format!("{f}() takes {want} argument{}.", if want == 1 { "" } else { "s" }));
                    }
                    return;
                }
                let Some((min, max, sig)) = builtin(f) else {
                    self.err(*ln, format!("No function called \"{f}\"."));
                    return;
                };
                if a.len() < min || a.len() > max {
                    let n = if min == max { min.to_string() } else { format!("{min} to {max}") };
                    self.err(*ln, format!("{sig} takes {n} argument{}.", if max == 1 { "" } else { "s" }));
                }
            }
            Expr::Un { e, .. } => self.expr(e),
            Expr::Bin { a, b, .. } => {
                self.expr(a);
                self.expr(b);
            }
            _ => {}
        }
    }
}

/// a stable hash of the source (UTF-16 units): the script's random seed
fn hash_src(s: &[u16]) -> u32 {
    let mut h: u32 = 2166136261;
    for &c in s {
        h = (h ^ c as u32).wrapping_mul(16777619);
    }
    if h == 0 { 1 } else { h }
}

/// compileScript: the program, or the first error (line, message)
pub fn compile(src: &str) -> Result<Program, (u32, String)> {
    let u: Vec<u16> = src.encode_utf16().collect();
    if u.len() > CHARS {
        return Err((1, "A script can be 20,000 characters at most.".into()));
    }
    let lines = 1 + u.iter().filter(|&&c| c == 10).count();
    if lines > LINES {
        return Err((LINES as u32 + 1, "A script can be 1500 lines at most.".into()));
    }
    let toks = lex(&u).map_err(|e| (e.0, e.1))?;
    let mut ps = Parser { toks, p: 0, nodes: 0, depth: 0, prog: Program { globals: vec![], areas: vec![], handlers: vec![], funcs: vec![], seed: 0 }, area_names: HashMap::new() };
    ps.program().map_err(|e| (e.0, e.1))?;
    let mut prog = ps.prog;
    prog.seed = hash_src(&u);
    let areas = ps.area_names;
    // (Resolver.run)
    let mut r = Resolver { errors: vec![], globals: HashMap::new(), funcs: HashMap::new(), func_params: prog.funcs.iter().map(|f| f.params.len()).collect(), scopes: vec![], frame: 0, in_func: false, areas: &areas, area_list: prog.areas.clone() };
    if prog.globals.len() > GLOBALS {
        r.err(prog.globals[GLOBALS].2, format!("{GLOBALS} variables at most."));
    }
    if prog.handlers.len() > HANDLERS {
        r.err(prog.handlers[HANDLERS].ln, format!("{HANDLERS} event blocks at most."));
    }
    if prog.funcs.len() > FUNCS {
        r.err(prog.funcs[FUNCS].ln, format!("{FUNCS} functions at most."));
    }
    if prog.areas.len() > AREAS {
        r.err(1, format!("{AREAS} areas at most."));
    }
    for (i, f) in prog.funcs.iter().enumerate() {
        if r.funcs.contains_key(&f.name) {
            let (ln, n) = (f.ln, f.name.clone());
            r.err(ln, format!("The function \"{n}\" is already defined."));
        }
        r.funcs.insert(f.name.clone(), i);
    }
    for g in prog.globals.iter_mut() {
        let taken = r.globals.contains_key(&g.0) || areas.contains_key(&g.0) || konst(&g.0).is_some() || r.funcs.contains_key(&g.0);
        if taken {
            r.err(g.2, format!("\"{}\" is already a name.", g.0));
        }
        if let Some(e) = g.1.as_mut() {
            r.with_frame(&[], false, |r| r.expr(e));
        }
        let k = r.globals.len();
        r.globals.insert(g.0.clone(), k);
    }
    let mut names: Vec<&String> = areas.keys().collect();
    names.sort_by_key(|n| areas[*n]);
    for n in names {
        if konst(n).is_some() || r.funcs.contains_key(n) {
            r.err(1, format!("\"{n}\" is already a name."));
        }
    }
    for h in prog.handlers.iter_mut() {
        let (vars, kind) = event_def(&h.ev).map_or((&[][..], EvArg::None), |d| (d.0, d.1));
        if let Some(a) = h.arg.as_ref() {
            match kind {
                EvArg::Area => match a {
                    Expr::Name { n, .. } if areas.contains_key(n.as_str()) => h.area = Some(areas[n.as_str()]),
                    Expr::Call { f, .. } if f == "rect" || f == "circle" => match const_area(a) {
                        Ok(s) => {
                            h.area = Some(prog.areas.len() + r.area_list.len() - prog.areas.len());
                            r.area_list.push(Rc::new(AreaRef { a: s, name: None }));
                        }
                        Err(e) => r.err(e.0, e.1),
                    },
                    _ => r.err(h.ln, format!("\"on {}\" needs an area name or rect(...) / circle(...).", h.ev)),
                },
                EvArg::Button => {
                    let c: Option<Vec<Option<f64>>> = match a {
                        Expr::Call { f, a, .. } if f == "button" => Some(a.iter().map(const_num).collect()),
                        _ => None,
                    };
                    match c {
                        Some(c) if (2..=3).contains(&c.len()) && c.iter().all(|v| v.is_some()) => h.cell = Some([c[0].unwrap(), c[1].unwrap(), c.get(2).copied().flatten().unwrap_or(0.0)]),
                        _ => r.err(h.ln, format!("\"on {0}\" takes button(x, y): on {0} button(4, 7) {{ ... }}.", h.ev)),
                    }
                }
                EvArg::Team => {
                    let v = match a {
                        Expr::Name { n, .. } if konst(n).is_some() => konst(n),
                        _ => const_num(a),
                    };
                    match v {
                        Some(v) if v == 0.0 || v == 1.0 || v == 2.0 => h.team = Some(v),
                        _ => r.err(h.ln, format!("\"on {}\" takes a team: red, blue or neutral.", h.ev)),
                    }
                }
                EvArg::None => {}
            }
        }
        let vars: Vec<String> = vars.iter().map(|s| s.to_string()).collect();
        let body = &mut h.body;
        h.frame = r.with_frame(&vars, false, |r| r.block(body));
    }
    for f in prog.funcs.iter_mut() {
        let mut seen: Vec<&String> = vec![];
        for q in &f.params {
            if seen.contains(&q) {
                let (ln, q) = (f.ln, q.clone());
                r.err(ln, format!("The parameter \"{q}\" is named twice."));
            }
            seen.push(q);
        }
        let params = f.params.clone();
        let body = &mut f.body;
        f.frame = r.with_frame(&params, true, |r| r.block(body));
    }
    prog.areas = r.area_list.clone();
    if let Some(e) = r.errors.first() {
        return Err(e.clone());
    }
    Ok(prog)
}

/// the names a script uses that the TypeScript would find on Object.prototype (CONSTS, SCRIPT_BUILTINS or
/// SCRIPT_EVENTS read as plain objects), where the two rooms could part: such a script isn't played here
pub fn proto_names(src: &str) -> bool {
    let mut w = String::new();
    for c in src.chars().chain(std::iter::once(' ')) {
        if c.is_ascii_alphanumeric() || c == '_' {
            w.push(c);
        } else {
            if PROTO_NAMES.contains(&w.as_str()) {
                return true;
            }
            w.clear();
        }
    }
    false
}

/// every give(..., "kind") in a program: its kind when written as text, None for one worked out as it runs
pub fn gives(p: &Program) -> Vec<Option<String>> {
    fn ex(e: &Expr, out: &mut Vec<Option<String>>) {
        match e {
            Expr::Call { f, a, user, .. } => {
                if f == "give" && user.is_none() {
                    out.push(match a.get(1) {
                        Some(Expr::Str(s, _)) => Some(s.to_string()),
                        _ => None,
                    });
                }
                for x in a {
                    ex(x, out);
                }
            }
            Expr::Field { o, .. } => ex(o, out),
            Expr::Un { e, .. } => ex(e, out),
            Expr::Bin { a, b, .. } => {
                ex(a, out);
                ex(b, out);
            }
            _ => {}
        }
    }
    fn st(s: &[Stmt], out: &mut Vec<Option<String>>) {
        for s in s {
            match s {
                Stmt::Let { e, .. } | Stmt::Set { e, .. } | Stmt::Expr { e } => ex(e, out),
                Stmt::If { c, t, f } => {
                    ex(c, out);
                    st(t, out);
                    if let Some(f) = f {
                        st(f, out);
                    }
                }
                Stmt::While { c, b } => {
                    ex(c, out);
                    st(b, out);
                }
                Stmt::Repeat { n, b, .. } => {
                    ex(n, out);
                    st(b, out);
                }
                Stmt::For { e, b, .. } => {
                    ex(e, out);
                    st(b, out);
                }
                Stmt::After { e, b, .. } => {
                    ex(e, out);
                    st(b, out);
                }
                Stmt::Return { e: Some(e), .. } => ex(e, out),
                _ => {}
            }
        }
    }
    let mut out = vec![];
    for g in &p.globals {
        if let Some(e) = &g.1 {
            ex(e, &mut out);
        }
    }
    for h in &p.handlers {
        st(&h.body, &mut out);
    }
    for f in &p.funcs {
        st(&f.body, &mut out);
    }
    out
}

/* ---------- running ---------- */

enum Flow {
    Stop,
    Ret(Val),
    Err(u32, String),
    Budget,
}
type R<T> = Result<T, Flow>;
fn rerr<T>(ln: u32, msg: String) -> R<T> {
    Err(Flow::Err(ln, msg))
}

struct Job {
    at: u64,
    body: Rc<Vec<Stmt>>,
    frame: Vec<Val>,
    ln: u32,
    n: u64,
}

/// ScriptVM
pub struct Vm {
    pub prog: Rc<Program>,
    globals: Vec<Val>,
    /// ticks the script has run
    pub t: u64,
    steps: u64,
    overruns: u32,
    pub dead: bool,
    jobs: Vec<Job>,
    job_n: u64,
    rng: u32,
    depth: u32,
    cache: HashMap<String, Option<Rc<Thing>>>,
    /// the handlers by event, in the order written (indices)
    by: HashMap<String, Vec<usize>>,
    every_at: Vec<u64>,
}

impl Vm {
    pub fn new(prog: Rc<Program>) -> Vm {
        let mut by: HashMap<String, Vec<usize>> = HashMap::new();
        for (i, h) in prog.handlers.iter().enumerate() {
            by.entry(h.ev.clone()).or_default().push(i);
        }
        let every_at = prog.handlers.iter().map(|h| h.every.unwrap_or(0)).collect();
        let rng = if prog.seed == 0 { 1 } else { prog.seed };
        Vm { globals: vec![Val::Nil; prog.globals.len()], prog, t: 0, steps: 0, overruns: 0, dead: false, jobs: vec![], job_n: 0, rng, depth: 0, cache: HashMap::new(), by, every_at }
    }
    pub fn has(&self, ev: &str) -> bool {
        self.by.get(ev).map_or(false, |l| !l.is_empty())
    }
    /// the areas some enter or leave block listens to
    pub fn watched(&self) -> Vec<usize> {
        let mut out: Vec<usize> = ["enter", "leave"].iter().flat_map(|e| self.by.get(*e).cloned().unwrap_or_default()).filter_map(|h| self.prog.handlers[h].area).collect();
        out.sort();
        out.dedup();
        out
    }
    /// pending `after` blocks
    pub fn waiting(&self) -> usize {
        self.jobs.len()
    }
    pub fn begin_tick(&mut self) {
        self.steps = 0;
    }
    /// after the tick's events: timers, `after` blocks, then `on tick`; counts the tick
    pub fn end_tick(&mut self, h: &mut dyn Host) {
        if self.dead {
            return;
        }
        self.t += 1;
        let prog = self.prog.clone();
        for (i, hd) in prog.handlers.iter().enumerate() {
            if hd.ev != "every" || self.dead || self.t < self.every_at[i] {
                continue;
            }
            self.every_at[i] = self.t + hd.every.unwrap();
            let mut frame = vec![Val::Nil; hd.frame];
            self.run_body(&hd.body, &mut frame, hd.ln, h);
        }
        if !self.jobs.is_empty() && !self.dead {
            let t = self.t;
            let mut due: Vec<Job> = vec![];
            let mut keep = vec![];
            for j in self.jobs.drain(..) {
                if j.at <= t { due.push(j) } else { keep.push(j) }
            }
            if !due.is_empty() {
                due.sort_by(|a, b| a.at.cmp(&b.at).then(a.n.cmp(&b.n)));
                self.jobs = keep;
                for mut j in due {
                    if !self.dead {
                        let body = j.body.clone();
                        self.run_body(&body, &mut j.frame, j.ln, h);
                    }
                }
            } else {
                self.jobs = keep;
            }
        }
        self.fire("tick", &[], None, h);
    }
    /// the globals' start values, then `on start`
    pub fn start(&mut self, h: &mut dyn Host) {
        let prog = self.prog.clone();
        for (i, g) in prog.globals.iter().enumerate() {
            if self.dead {
                break;
            }
            let Some(e) = &g.1 else { continue };
            match self.eval(e, &mut vec![], h) {
                Ok(v) => self.globals[i] = v,
                Err(f) => self.fail(f, g.2, h),
            }
        }
        self.fire("start", &[], None, h);
    }
    /// runs an event's handlers: vars by the event's names; the filter (a team, an area, a cell) for handlers written
    /// with one
    pub fn fire(&mut self, ev: &str, vars: &[(&str, Val)], o: Option<Filter>, h: &mut dyn Host) {
        let Some(hs) = self.by.get(ev).cloned() else { return };
        if self.dead {
            return;
        }
        let names = event_def(ev).map_or(&[][..], |d| d.0);
        let prog = self.prog.clone();
        for k in hs {
            if self.dead {
                return;
            }
            let hd = &prog.handlers[k];
            if let Some(t) = hd.team {
                if o.as_ref().and_then(|o| o.team) != Some(t) {
                    continue;
                }
            }
            if let Some(a) = hd.area {
                if o.as_ref().and_then(|o| o.area) != Some(a) {
                    continue;
                }
            }
            if let Some(c) = hd.cell {
                if o.as_ref().and_then(|o| o.cell) != Some(c) {
                    continue;
                }
            }
            let mut frame = vec![Val::Nil; hd.frame];
            for (i, n) in names.iter().enumerate() {
                if let Some((_, v)) = vars.iter().find(|(k, _)| k == n) {
                    frame[i] = v.clone();
                }
            }
            self.run_body(&hd.body, &mut frame, hd.ln, h);
        }
    }
    fn run_body(&mut self, body: &[Stmt], frame: &mut Vec<Val>, ln: u32, h: &mut dyn Host) {
        match self.block(body, frame, h) {
            Ok(()) | Err(Flow::Stop) | Err(Flow::Ret(_)) => {}
            Err(f) => self.fail(f, ln, h),
        }
    }
    fn fail(&mut self, f: Flow, ln: u32, h: &mut dyn Host) {
        match f {
            Flow::Budget => {
                self.overruns += 1;
                self.steps = u64::MAX;
                if self.overruns >= OVERRUNS {
                    self.dead = true;
                    h.error(ln, &format!("The script ran too long {OVERRUNS} times and stopped for this game."));
                } else {
                    h.error(ln, "Too many steps in one tick (over 5,000); this block stopped.");
                }
            }
            Flow::Err(l, msg) => h.error(if l != 0 { l } else { ln }, &msg),
            Flow::Stop | Flow::Ret(_) => {}
        }
    }
    fn step(&mut self) -> R<()> {
        self.steps = self.steps.saturating_add(1);
        if self.steps > TICK_STEPS {
            return Err(Flow::Budget);
        }
        Ok(())
    }
    fn block(&mut self, list: &[Stmt], f: &mut Vec<Val>, h: &mut dyn Host) -> R<()> {
        for s in list {
            self.exec(s, f, h)?;
        }
        Ok(())
    }
    fn exec(&mut self, s: &Stmt, f: &mut Vec<Val>, h: &mut dyn Host) -> R<()> {
        self.step()?;
        match s {
            Stmt::Let { e, slot, .. } => {
                let v = self.eval(e, f, h)?;
                f[*slot] = v;
            }
            Stmt::Set { e, slot, .. } => {
                let v = self.eval(e, f, h)?;
                match slot.unwrap() {
                    Slot::G(i) => self.globals[i] = v,
                    Slot::L(i) => f[i] = v,
                }
            }
            Stmt::If { c, t, f: el } => {
                let c = self.eval(c, f, h)?;
                if truthy(&c) {
                    self.block(t, f, h)?;
                } else if let Some(el) = el {
                    self.block(el, f, h)?;
                }
            }
            Stmt::While { c, b } => loop {
                let v = self.eval(c, f, h)?;
                if !truthy(&v) {
                    break;
                }
                self.step()?;
                self.block(b, f, h)?;
            },
            Stmt::Repeat { n, b, ln } => {
                let v = self.eval(n, f, h)?;
                let n = num(&v, *ln, "repeat")?;
                let mut i = 0.0;
                while i < n {
                    self.step()?;
                    self.block(b, f, h)?;
                    i += 1.0;
                }
            }
            Stmt::For { e, b, ln, slot, .. } => {
                let l = self.eval(e, f, h)?;
                let Val::List(l) = l else {
                    return rerr(*ln, format!("for needs a list (balls(), inside(area)), not {}.", type_name(&l)));
                };
                for v in l.iter() {
                    self.step()?;
                    f[*slot] = v.clone();
                    self.block(b, f, h)?;
                }
            }
            Stmt::After { e, b, ln } => {
                let v = self.eval(e, f, h)?;
                let secs = num(&v, *ln, "after")?;
                if self.jobs.len() >= AFTER {
                    return rerr(*ln, format!("{AFTER} after blocks can wait at once, at most."));
                }
                let at = self.t + js_round(secs.max(0.0).min(3600.0) * TICK_RATE).max(1.0) as u64;
                let n = self.job_n;
                self.job_n += 1;
                self.jobs.push(Job { at, body: b.clone(), frame: f.clone(), ln: *ln, n });
            }
            Stmt::Stop => return Err(Flow::Stop),
            Stmt::Return { e, .. } => {
                let v = match e {
                    Some(e) => self.eval(e, f, h)?,
                    None => Val::Nil,
                };
                return Err(Flow::Ret(v));
            }
            Stmt::Expr { e } => {
                self.eval(e, f, h)?;
            }
        }
        Ok(())
    }
    fn eval(&mut self, e: &Expr, f: &mut Vec<Val>, h: &mut dyn Host) -> R<Val> {
        self.step()?;
        Ok(match e {
            Expr::Num(v, _) => Val::Num(*v),
            Expr::Str(s, _) => Val::Str(s.clone()),
            Expr::Lit(v, _) => v.clone(),
            Expr::Name { slot, c, .. } => {
                if let Some(c) = c {
                    return Ok(c.clone());
                }
                match slot.unwrap() {
                    Slot::G(i) => self.globals[i].clone(),
                    Slot::L(i) => f[i].clone(),
                }
            }
            Expr::Field { o, n, ln } => {
                let o = self.eval(o, f, h)?;
                return self.field(&o, n, *ln, h);
            }
            Expr::Un { not, e, ln } => {
                let v = self.eval(e, f, h)?;
                if *not {
                    Val::Bool(!truthy(&v))
                } else {
                    Val::Num(-num(&v, *ln, "-")?)
                }
            }
            Expr::Bin { op, a, b, ln } => return self.bin(op, a, b, *ln, f, h),
            Expr::Call { .. } => return self.call(e, f, h),
        })
    }
    fn bin(&mut self, op: &str, ea: &Expr, eb: &Expr, ln: u32, f: &mut Vec<Val>, h: &mut dyn Host) -> R<Val> {
        if op == "and" {
            let a = self.eval(ea, f, h)?;
            return if truthy(&a) { self.eval(eb, f, h) } else { Ok(a) };
        }
        if op == "or" {
            let a = self.eval(ea, f, h)?;
            return if truthy(&a) { Ok(a) } else { self.eval(eb, f, h) };
        }
        let a = self.eval(ea, f, h)?;
        let b = self.eval(eb, f, h)?;
        let fin = |v: f64| if v.is_finite() { Ok(Val::Num(v)) } else { rerr(ln, "The number got too big.".into()) };
        match op {
            "==" => Ok(Val::Bool(same(&a, &b))),
            "!=" => Ok(Val::Bool(!same(&a, &b))),
            "+" => {
                if matches!(a, Val::Str(_)) || matches!(b, Val::Str(_)) {
                    let s = format!("{}{}", self.txt(&a, h), self.txt(&b, h));
                    return Ok(Val::Str(Rc::from(cut16(&s, TEXT).as_str())));
                }
                let x = num(&a, ln, "+")?;
                fin(x + num(&b, ln, "+")?)
            }
            "-" => {
                let x = num(&a, ln, "-")?;
                fin(x - num(&b, ln, "-")?)
            }
            "*" => {
                let x = num(&a, ln, "*")?;
                fin(x * num(&b, ln, "*")?)
            }
            "/" => {
                let d = num(&b, ln, "/")?;
                if d == 0.0 {
                    return rerr(ln, "Division by zero.".into());
                }
                fin(num(&a, ln, "/")? / d)
            }
            "%" => {
                let d = num(&b, ln, "%")?;
                if d == 0.0 {
                    return rerr(ln, "Division by zero.".into());
                }
                let x = num(&a, ln, "%")?;
                fin(((x % d) + d) % d)
            }
            _ => {
                if let (Val::Str(x), Val::Str(y)) = (&a, &b) {
                    let o = cmp16(x, y);
                    use std::cmp::Ordering::*;
                    return Ok(Val::Bool(match op {
                        "<" => o == Less,
                        "<=" => o != Greater,
                        ">" => o == Greater,
                        _ => o != Less,
                    }));
                }
                let x = num(&a, ln, op)?;
                let y = num(&b, ln, op)?;
                Ok(Val::Bool(match op {
                    "<" => x < y,
                    "<=" => x <= y,
                    ">" => x > y,
                    _ => x >= y,
                }))
            }
        }
    }
    fn field(&mut self, o: &Val, n: &str, ln: u32, h: &mut dyn Host) -> R<Val> {
        if let Val::Ball(id) = o {
            let b = h.ball(*id);
            if n == "id" {
                return Ok(Val::Num(*id as f64));
            }
            let Some(b) = b else {
                return Ok(if n == "alive" || n == "carrying" || n == "bot" { Val::Bool(false) } else { Val::Nil });
            };
            match n {
                "team" => return Ok(Val::Num(b.team as f64)),
                "x" => return Ok(Val::Num(b.x)),
                "y" => return Ok(Val::Num(b.y)),
                "vx" => return Ok(Val::Num(b.vx)),
                "vy" => return Ok(Val::Num(b.vy)),
                "speed" => return Ok(Val::Num((b.vx * b.vx + b.vy * b.vy).sqrt())),
                "alive" => return Ok(Val::Bool(b.alive)),
                "carrying" => return Ok(Val::Bool(b.carrying)),
                "name" => return Ok(Val::Str(Rc::from(b.name.as_str()))),
                "bot" => return Ok(Val::Bool(b.bot)),
                _ => {}
            }
        }
        if let Val::Thing(t) = o {
            match n {
                "x" => return Ok(Val::Num(t.x)),
                "y" => return Ok(Val::Num(t.y)),
                "kind" => return Ok(Val::Str(Rc::from(t.kind.id()))),
                "team" => return Ok(Val::Num(t.team as f64)),
                _ => {}
            }
        }
        rerr(ln, if matches!(o, Val::Nil) { format!(".{n} of nil (nobody there?).") } else { format!("{} has no .{n}.", type_name(o)) })
    }
    /// text, with a ball as its player's name
    fn txt(&mut self, v: &Val, h: &mut dyn Host) -> String {
        if let Val::Ball(id) = v {
            return h.ball(*id).map_or_else(|| "nobody".to_string(), |b| b.name);
        }
        script_text(v)
    }
    fn text(&mut self, v: &Val, max: usize, h: &mut dyn Host) -> String {
        let s = self.txt(v, h);
        clean_text(&s, max)
    }
    fn balls_in(&mut self, a: &Shape, team: Option<u8>, h: &mut dyn Host) -> Vec<Val> {
        let mut v = vec![];
        for b in h.balls() {
            if !b.alive || team.map_or(false, |t| b.team != t) || !in_area(a, b.x, b.y) {
                continue;
            }
            if v.len() >= LIST {
                break;
            }
            v.push(Val::Ball(b.id));
        }
        v
    }
    fn call(&mut self, e: &Expr, f: &mut Vec<Val>, h: &mut dyn Host) -> R<Val> {
        let Expr::Call { f: fname, a: args, ln, user } = e else { unreachable!() };
        let ln = *ln;
        if let Some(u) = user {
            let prog = self.prog.clone();
            let func = &prog.funcs[*u];
            let mut frame = vec![Val::Nil; func.frame];
            for (i, a) in args.iter().enumerate() {
                let v = self.eval(a, f, h)?;
                frame[i] = v;
            }
            if self.depth >= CALL_DEPTH {
                return rerr(ln, format!("Functions can call {CALL_DEPTH} deep at most."));
            }
            self.depth += 1;
            let r = self.block(&func.body, &mut frame, h);
            self.depth -= 1;
            return match r {
                Ok(()) | Err(Flow::Stop) => Ok(Val::Nil),
                Err(Flow::Ret(v)) => Ok(v),
                Err(x) => Err(x),
            };
        }
        let mut a: Vec<Val> = Vec::with_capacity(args.len());
        for x in args {
            let v = self.eval(x, f, h)?;
            a.push(v);
        }
        let fname = fname.as_str();
        let what = format!("{fname}()");
        let n = |i: usize| num(&a[i], ln, &what);
        let team = |v: &Val| -> R<u8> {
            match v {
                Val::Num(x) if *x == 0.0 || *x == 1.0 || *x == 2.0 => Ok(*x as u8),
                _ => rerr(ln, format!("{fname}() needs a team: red, blue or neutral.")),
            }
        };
        let ball = |v: &Val| -> R<u32> {
            match v {
                Val::Ball(id) => Ok(*id),
                _ => rerr(ln, format!("{fname}() needs a ball, not {}.", type_name(v))),
            }
        };
        let thing = |v: &Val, kinds: &[ThingKind]| -> R<Rc<Thing>> {
            match v {
                Val::Thing(t) if kinds.contains(&t.kind) => Ok(t.clone()),
                _ => {
                    let want = kinds.iter().map(|k| k.name()).collect::<Vec<_>>().join(" or ");
                    let got = if let Val::Thing(t) = v { format!("a {}", t.kind.name()) } else { type_name(v).to_string() };
                    rerr(ln, format!("{fname}() needs a {want}, not {got}."))
                }
            }
        };
        let area = |v: &Val| -> R<Shape> {
            match v {
                Val::Area(x) => Ok(x.a),
                _ => rerr(ln, format!("{fname}() needs an area, not {}.", type_name(v))),
            }
        };
        use ThingKind::*;
        Ok(match fname {
            "gate" | "wall" | "button" | "bomb" | "powerup" | "boost" => {
                let k = ThingKind::of(fname).unwrap();
                let (x, y) = (n(0)?, n(1)?);
                let l = if a.len() > 2 { n(2)? } else { 0.0 };
                let key = format!("{fname}:{},{},{}", num_text(x), num_text(y), num_text(l));
                let t = match self.cache.get(&key) {
                    Some(t) => t.clone(),
                    None => {
                        let t = h.thing(k, x, y, l);
                        if self.cache.len() < 256 {
                            self.cache.insert(key, t.clone());
                        }
                        t
                    }
                };
                match t {
                    Some(t) => Val::Thing(t),
                    None => {
                        let on = if l != 0.0 { format!(" on layer {}", num_text(l)) } else { String::new() };
                        return rerr(ln, format!("No {} at {}, {}{on}.", k.name(), num_text(x), num_text(y)));
                    }
                }
            }
            "rect" => {
                if !(n(2)? > 0.0 && n(3)? > 0.0) {
                    return rerr(ln, "An area needs a width and height above 0.".into());
                }
                Val::Area(Rc::new(AreaRef { a: Shape::R([n(0)?, n(1)?, n(2)?, n(3)?]), name: None }))
            }
            "circle" => {
                if !(n(2)? > 0.0) {
                    return rerr(ln, "A circle needs a radius above 0.".into());
                }
                Val::Area(Rc::new(AreaRef { a: Shape::C([n(0)?, n(1)?, n(2)?]), name: None }))
            }
            "open" => {
                let t = thing(&a[0], &[Gate, Wall])?;
                h.set_gate(&t, Some("off"));
                Val::Nil
            }
            "close" => {
                let t = thing(&a[0], &[Gate, Wall])?;
                h.set_gate(&t, Some("all"));
                Val::Nil
            }
            "setgate" => {
                let g = thing(&a[0], &[Gate])?;
                let m = match &a[1] {
                    Val::Str(s) => match &**s {
                        "off" => "off",
                        "all" => "all",
                        "red" => "red",
                        "blue" => "blue",
                        _ => return rerr(ln, "setgate() takes \"off\", \"all\", \"red\" or \"blue\".".into()),
                    },
                    _ => return rerr(ln, "setgate() takes \"off\", \"all\", \"red\" or \"blue\".".into()),
                };
                h.set_gate(&g, Some(m));
                Val::Nil
            }
            "reset" => {
                let t = thing(&a[0], &[Gate, Wall])?;
                h.set_gate(&t, None);
                Val::Nil
            }
            "press" | "release" => {
                let t = thing(&a[0], &[Button])?;
                h.press(&t, fname == "press");
                Val::Nil
            }
            "explode" => {
                let t = thing(&a[0], &[Bomb])?;
                h.explode(&t);
                Val::Nil
            }
            "respawn" => {
                let t = thing(&a[0], &[Powerup, Bomb, Boost])?;
                h.respawn(&t);
                Val::Nil
            }
            "give" => {
                let id = ball(&a[0])?;
                let Val::Str(kind) = &a[1] else {
                    return rerr(ln, "give() needs a powerup id in quotes: give(ball, \"grip\").".into());
                };
                let secs = if a.len() > 2 { n(2)? } else { 0.0 };
                if !h.give(id, kind, secs.min(120.0).max(0.0)) {
                    return rerr(ln, format!("No powerup \"{kind}\"."));
                }
                Val::Nil
            }
            "pop" => {
                let id = ball(&a[0])?;
                h.pop(id);
                Val::Nil
            }
            "addscore" => {
                let t = team(&a[0])?;
                let k = n(1)?;
                if t == 0 {
                    return rerr(ln, "addscore() needs red or blue.".into());
                }
                if !is_int(k) || k < 1.0 || k > 10.0 {
                    return rerr(ln, "addscore() gives 1 to 10 points at a time.".into());
                }
                h.add_score(t, k);
                Val::Nil
            }
            "say" => {
                let s = self.text(&a[0], SAY, h);
                let t = if a.len() > 1 { team(&a[1])? } else { 0 };
                h.say(&s, t);
                Val::Nil
            }
            "tell" => {
                let id = ball(&a[0])?;
                let s = self.text(&a[1], SAY, h);
                h.tell(id, &s);
                Val::Nil
            }
            "show" => {
                let l = self.text(&a[0], LABEL, h);
                let v = self.text(&a[1], VALUE, h);
                h.show(&l, Some(&v));
                Val::Nil
            }
            "hide" => {
                let l = self.text(&a[0], LABEL, h);
                h.show(&l, None);
                Val::Nil
            }
            "log" => {
                let s = self.text(&a[0], TEXT, h);
                h.log(&s);
                Val::Nil
            }
            "pressed" => {
                let t = thing(&a[0], &[Button])?;
                Val::Bool(h.pressed(&t))
            }
            "isopen" => {
                let t = thing(&a[0], &[Gate, Wall])?;
                Val::Bool(h.gate_open(&t))
            }
            "gatemode" => {
                let t = thing(&a[0], &[Gate])?;
                Val::Str(Rc::from(h.gate_mode(&t)))
            }
            "isup" => {
                let t = thing(&a[0], &[Powerup, Bomb, Boost])?;
                Val::Bool(h.is_up(&t))
            }
            "score" => {
                let t = team(&a[0])?;
                Val::Num(if t != 0 { h.score(t) } else { 0.0 })
            }
            "time" => Val::Num(self.t as f64 / TICK_RATE),
            "ticks" => Val::Num(self.t as f64),
            "count" | "inside" => {
                let ar = area(&a[0])?;
                let t = if a.len() > 1 { Some(team(&a[1])?) } else { None };
                let l = self.balls_in(&ar, t, h);
                if fname == "count" { Val::Num(l.len() as f64) } else { Val::List(Rc::new(l)) }
            }
            "balls" => {
                let t = if !a.is_empty() { Some(team(&a[0])?) } else { None };
                let mut v = vec![];
                for b in h.balls() {
                    if t.map_or(true, |t| b.team == t) && v.len() < LIST {
                        v.push(Val::Ball(b.id));
                    }
                }
                Val::List(Rc::new(v))
            }
            "carrier" => {
                let t = team(&a[0])?;
                let id = h.carrier(t);
                if id != 0 { Val::Ball(id) } else { Val::Nil }
            }
            "random" => {
                let lo = n(0)?.ceil();
                let hi = n(1)?.floor();
                if hi < lo {
                    return rerr(ln, "random(a, b) needs a <= b.".into());
                }
                // (xorshift32: the same numbers in every engine)
                let mut r = self.rng;
                r ^= r << 13;
                r ^= r >> 17;
                r ^= r << 5;
                self.rng = if r == 0 { 1 } else { r };
                Val::Num(lo + (r as f64 % (hi - lo + 1.0)))
            }
            "abs" => Val::Num(n(0)?.abs()),
            "min" => Val::Num(js_min(n(0)?, n(1)?)),
            "max" => Val::Num(js_max(n(0)?, n(1)?)),
            "floor" => Val::Num(n(0)?.floor()),
            "ceil" => Val::Num(n(0)?.ceil()),
            "round" => Val::Num(js_round(n(0)?)),
            "sqrt" => {
                let x = n(0)?;
                if x < 0.0 {
                    return rerr(ln, "sqrt() of a negative number.".into());
                }
                Val::Num(x.sqrt())
            }
            "clamp" => {
                let (lo, hi) = (n(1)?, n(2)?);
                Val::Num(js_max(lo, js_min(hi, n(0)?)))
            }
            "dist" => {
                let p = |v: &Val, h: &mut dyn Host| -> R<(f64, f64)> {
                    if let Val::Thing(t) = v {
                        return Ok((t.x + 0.5, t.y + 0.5));
                    }
                    let b = if let Val::Ball(id) = v { h.ball(*id) } else { None };
                    match b {
                        Some(b) => Ok((b.x, b.y)),
                        None => rerr(ln, "dist() needs two balls or things.".into()),
                    }
                };
                let (x0, y0) = p(&a[0], h)?;
                let (x1, y1) = p(&a[1], h)?;
                Val::Num(((x1 - x0).powi(2) + (y1 - y0).powi(2)).sqrt())
            }
            "len" => match &a[0] {
                Val::Str(s) => Val::Num(len16(s) as f64),
                Val::List(l) => Val::Num(l.len() as f64),
                v => return rerr(ln, format!("len() needs a list or text, not {}.", type_name(v))),
            },
            "str" => {
                let s = self.txt(&a[0], h);
                Val::Str(Rc::from(cut16(&s, TEXT).as_str()))
            }
            _ => return rerr(ln, format!("No function called \"{fname}\".")),
        })
    }
}
/// Math.min / Math.max of two numbers (no NaN reaches them: every number is finite here)
fn js_min(a: f64, b: f64) -> f64 {
    if a < b || (a == 0.0 && b == 0.0 && a.is_sign_negative()) { a } else { b }
}
fn js_max(a: f64, b: f64) -> f64 {
    if a > b || (a == 0.0 && b == 0.0 && b.is_sign_negative()) { a } else { b }
}
fn num(v: &Val, ln: u32, what: &str) -> R<f64> {
    match v {
        Val::Num(n) => Ok(*n),
        _ => rerr(ln, format!("{what} needs a number, not {}.", type_name(v))),
    }
}
/// a handler's filter: the team the event is about, the area, the button's cell
#[derive(Clone, Copy, Default)]
pub struct Filter {
    pub team: Option<f64>,
    pub area: Option<usize>,
    pub cell: Option<[f64; 3]>,
}

/// tools/script-dump.ts's scripts run here on the same stand-in host: TB_SCRIPT_DUMP=<file> cargo test script_dump
#[cfg(test)]
mod dump {
    use super::*;
    use serde_json::Value;
    struct Fake {
        log: Vec<String>,
        t: u64,
        states: HashMap<usize, u32>,
    }
    fn n(v: f64) -> String {
        num_text(v)
    }
    impl Fake {
        fn l(&mut self, a: &[String]) {
            self.log.push(format!("{} {}", self.t, a.join("|")));
        }
        fn info(&self, id: u32) -> BallInfo {
            let t = self.t as f64;
            BallInfo { id, team: if id % 2 == 1 { 1 } else { 2 }, x: (id as f64 * 3.0 + t * 0.1) % 20.0, y: (id as f64 * 2.0 + t * 0.05) % 20.0, vx: 0.1 * id as f64, vy: -0.05 * id as f64, alive: !(id == 3 && self.t % 50 < 5), carrying: id == 1 && self.t % 100 < 50, name: if id == 4 { "Bob\u{7}  x".into() } else { format!("P{id}") }, bot: id == 4 }
        }
        fn st(&self, fi: usize) -> u32 {
            self.states.get(&fi).copied().unwrap_or((fi % 4) as u32)
        }
    }
    impl Host for Fake {
        fn thing(&mut self, kind: ThingKind, x: f64, y: f64, l: f64) -> Option<Rc<Thing>> {
            self.l(&["thing".into(), kind.id().into(), n(x), n(y), n(l)]);
            let int = |v: f64| v.floor() == v && v.is_finite();
            if kind == ThingKind::Flag || l != 0.0 || !int(x) || !int(y) || x < 0.0 || y < 0.0 || x >= 20.0 || y >= 20.0 || (x + y) % 3.0 == 0.0 {
                return None;
            }
            let fi = (y * 20.0 + x) as usize;
            let fis = if kind == ThingKind::Gate || kind == ThingKind::Wall { vec![fi, fi + 1] } else { vec![fi] };
            Some(Rc::new(Thing { kind, fi: fis, x, y, l: 0.0, team: if x % 3.0 == 0.0 { 1 } else { 0 } }))
        }
        fn ball(&mut self, id: u32) -> Option<BallInfo> {
            (1..=4).contains(&id).then(|| self.info(id))
        }
        fn balls(&mut self) -> Vec<BallInfo> {
            (1..=4).map(|i| self.info(i)).collect()
        }
        fn gate_open(&mut self, t: &Thing) -> bool {
            self.st(t.fi[0]) == 0
        }
        fn gate_mode(&mut self, t: &Thing) -> &'static str {
            ["off", "all", "red", "blue"][(self.st(t.fi[0]) % 4) as usize]
        }
        fn pressed(&mut self, t: &Thing) -> bool {
            self.st(t.fi[0]) == 1
        }
        fn is_up(&mut self, t: &Thing) -> bool {
            self.st(t.fi[0]) > 0
        }
        fn score(&mut self, team: u8) -> f64 {
            team as f64 * 3.0 + (self.t / 100) as f64
        }
        fn carrier(&mut self, team: u8) -> u32 {
            if team == 1 && self.t % 60 < 30 { 1 } else { 0 }
        }
        fn set_gate(&mut self, t: &Thing, mode: GateMode) {
            let fis: Vec<String> = t.fi.iter().map(|f| f.to_string()).collect();
            self.l(&["setGate".into(), t.kind.id().into(), fis.join(","), mode.unwrap_or("null").into()]);
            for &f in &t.fi {
                let v = match mode { None => (f % 4) as u32, Some("off") => 0, Some("all") => 1, Some("red") => 2, _ => 3 };
                self.states.insert(f, v);
            }
        }
        fn press(&mut self, t: &Thing, on: bool) {
            self.l(&["press".into(), t.fi[0].to_string(), on.to_string()]);
        }
        fn explode(&mut self, t: &Thing) {
            self.l(&["explode".into(), t.fi[0].to_string()]);
            self.states.insert(t.fi[0], 0);
        }
        fn respawn(&mut self, t: &Thing) {
            self.l(&["respawn".into(), t.fi[0].to_string()]);
            self.states.insert(t.fi[0], 1);
        }
        fn give(&mut self, id: u32, kind: &str, secs: f64) -> bool {
            self.l(&["give".into(), id.to_string(), kind.into(), n(secs)]);
            kind != "nope"
        }
        fn pop(&mut self, id: u32) {
            self.l(&["pop".into(), id.to_string()]);
        }
        fn add_score(&mut self, team: u8, k: f64) {
            self.l(&["addScore".into(), team.to_string(), n(k)]);
        }
        fn say(&mut self, text: &str, team: u8) {
            self.l(&["say".into(), text.into(), team.to_string()]);
        }
        fn tell(&mut self, id: u32, text: &str) {
            self.l(&["tell".into(), id.to_string(), text.into()]);
        }
        fn show(&mut self, label: &str, value: Option<&str>) {
            self.l(&["show".into(), label.into(), value.unwrap_or("null").into()]);
        }
        fn log(&mut self, text: &str) {
            self.l(&["log".into(), text.into()]);
        }
        fn error(&mut self, line: u32, msg: &str) {
            self.l(&["error".into(), line.to_string(), msg.into()]);
        }
    }
    #[test]
    fn script_dump() {
        let Ok(file) = std::env::var("TB_SCRIPT_DUMP") else { return };
        let text = std::fs::read_to_string(&file).unwrap();
        let (mut ok, mut all, mut lines) = (0, 0, 0usize);
        for row in text.lines().filter(|l| !l.is_empty()) {
            let v: Value = serde_json::from_str(row).unwrap();
            let src = v["src"].as_str().unwrap();
            all += 1;
            let want_err = v["err"].as_array().map(|e| (e[0].as_u64().unwrap() as u32, e[1].as_str().unwrap().to_string()));
            let prog = compile(src);
            let (got_err, log, dead, waiting) = match prog {
                Err(e) => (Some(e), vec![], false, 0),
                Ok(p) => {
                    let mut h = Fake { log: vec![], t: 0, states: HashMap::new() };
                    let mut vm = Vm::new(Rc::new(p));
                    let b = |id: u32| Val::Ball(id);
                    let button = || Val::Thing(Rc::new(Thing { kind: ThingKind::Button, fi: vec![104], x: 4.0, y: 5.0, l: 0.0, team: 0 }));
                    let f = |team: Option<f64>, area: Option<usize>, cell: Option<[f64; 3]>| Some(Filter { team, area, cell });
                    while h.t < 600 && !vm.dead {
                        vm.begin_tick();
                        if h.t == 0 {
                            vm.start(&mut h);
                        }
                        let t = h.t;
                        if t % 37 == 5 {
                            vm.fire("pop", &[("ball", b(2)), ("by", b(1)), ("cause", Val::Str(Rc::from("tag")))], f(Some(2.0), None, None), &mut h);
                            vm.fire("tag", &[("ball", b(1)), ("victim", b(2))], f(Some(1.0), None, None), &mut h);
                        }
                        if t % 53 == 7 {
                            vm.fire("press", &[("button", button()), ("ball", b(3))], f(None, None, Some([4.0, 5.0, 0.0])), &mut h);
                        }
                        if t % 53 == 30 {
                            vm.fire("release", &[("button", button()), ("ball", Val::Nil)], f(None, None, Some([4.0, 5.0, 0.0])), &mut h);
                        }
                        if t % 71 == 11 {
                            vm.fire("score", &[("team", Val::Num(1.0)), ("points", Val::Num(2.0))], f(Some(1.0), None, None), &mut h);
                        }
                        if t % 89 == 13 {
                            vm.fire("cap", &[("ball", b(3)), ("team", Val::Num(1.0))], f(Some(1.0), None, None), &mut h);
                        }
                        if t % 97 == 17 {
                            vm.fire("powerup", &[("ball", b(4)), ("kind", Val::Str(Rc::from("grip")))], f(Some(2.0), None, None), &mut h);
                        }
                        if t % 41 == 19 {
                            vm.fire("enter", &[("ball", b(2))], f(None, Some(0), None), &mut h);
                        }
                        if t % 43 == 23 {
                            vm.fire("leave", &[("ball", b(1))], f(None, Some(1), None), &mut h);
                        }
                        vm.end_tick(&mut h);
                        h.t += 1;
                    }
                    (None, h.log, vm.dead, vm.waiting())
                }
            };
            let want_log: Vec<String> = v["log"].as_array().map_or(vec![], |a| a.iter().map(|x| x.as_str().unwrap().to_string()).collect());
            lines += want_log.len();
            let same = got_err == want_err && log == want_log && (want_err.is_some() || (v["dead"].as_bool() == Some(dead) && v["waiting"].as_u64() == Some(waiting as u64)));
            if same {
                ok += 1;
            } else if all - ok <= 5 {
                let k = log.iter().zip(&want_log).position(|(a, b)| a != b).unwrap_or(log.len().min(want_log.len()));
                eprintln!("DIFFERS: {}\n  err rust {:?} node {:?}\n  log at {k}: rust {:?} node {:?} (lengths {} {}), dead {dead} {:?}, waiting {waiting} {:?}", src.chars().take(300).collect::<String>(), got_err, want_err, log.get(k), want_log.get(k), log.len(), want_log.len(), v["dead"], v["waiting"]);
            }
        }
        eprintln!("script dump: {ok} of {all} scripts identical ({lines} log lines)");
        assert_eq!(ok, all);
    }
}
#[cfg(tb_test_acts)] #[path = "../../room-wasm/src/test_room_modes/script.rs"] pub(crate) mod test_set;
