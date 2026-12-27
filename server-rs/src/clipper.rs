//! clipper-lib 6.4.2 (the JavaScript Clipper that shared/cad.ts resolves drawn walls with), ported for the CAD walls:
//! the Clipper booleans into a PolyTree (closed and open subject paths, union, difference, intersection and xor,
//! nonzero, even-odd, positive and negative fill, StrictlySimple), Clipper.CleanPolygon, OpenPathsFromPolyTree and
//! ClipperOffset with round joins on closed polygons and round ends on open lines, with cad.ts's own trigonometry in
//! place of Math's (cad.ts detMath). Each function is the JavaScript's, step for step: the same lists in the same
//! order (local minima, scanbeam, active and sorted edges, intersections sorted as V8's stable sort does, output
//! records, joins), every number a double where the JavaScript's is (all coordinates are), so every point, ring
//! order, start point, direction and nesting is the same. `clipper_dump` (tools/clipper-dump.ts) checks it against
//! Node over seeded and degenerate inputs.
//!
//! Not ported (nothing cad.ts calls reaches it): coordinates past clipper-lib's loRange (47453132; the JavaScript
//! then switches to its Int128 path, here `Err(FullRange)`), PreserveCollinear, ReverseSolution as an option,
//! Execute into plain paths, square and miter joins, square, butt and closed-line ends, Minkowski, use_xyz.
//! Where clipper-lib throws (its ClipperLib.Error, which calls a missing `alert` under Node, and the undeclared
//! `ePrev2` in ProcessEdgesAtTopOfScanbeam) this returns `Err(Internal)`; cad.ts catches those and drops the shape.
//! Like clipper-lib it loops forever on an open path with a point repeated back to back (its duplicate check compares
//! objects, not values); cad.ts never makes one (its points are at least CAD_MIN_STEP apart).
#![allow(dead_code)]
use crate::objects::{datan2, dcos, dsin};

/// a point as cad.ts hands Clipper one (tiles × CAD_GRID, rounded): two doubles, as clipper-lib keeps them, so a -0
/// or a NaN goes in and comes out as it does in JavaScript
#[derive(Clone, Copy, PartialEq, Debug, Default)]
pub struct IntPoint {
    pub x: f64,
    pub y: f64,
}
impl IntPoint {
    pub fn new(x: f64, y: f64) -> Self {
        IntPoint { x, y }
    }
}
pub type Path = Vec<IntPoint>;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum ClipType {
    Intersection,
    Union,
    Difference,
    Xor,
}
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum PolyType {
    Subject,
    Clip,
}
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum PolyFillType {
    EvenOdd,
    NonZero,
    Positive,
    Negative,
}
/// ClipperOffset's join types (cad.ts uses jtRound only)
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum JoinType {
    Round,
}
/// ClipperOffset's end types (cad.ts uses etClosedPolygon and etOpenRound only)
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum EndType {
    ClosedPolygon,
    OpenRound,
}

#[derive(Clone, Debug, PartialEq)]
pub enum ClipperError {
    /// a coordinate past loRange: clipper-lib would switch to its Int128 arithmetic, which isn't ported
    FullRange,
    /// where clipper-lib throws (cad.ts then drops the shape)
    Internal(&'static str),
}
type R<T> = Result<T, ClipperError>;

/// a PolyTree node: Contour(), IsOpen, IsHole() and Childs()
#[derive(Clone, Debug, Default, PartialEq)]
pub struct PolyNode {
    pub contour: Path,
    pub is_open: bool,
    pub is_hole: bool,
    pub childs: Vec<PolyNode>,
}
/// a PolyTree: its Childs()
#[derive(Clone, Debug, Default, PartialEq)]
pub struct PolyTree {
    pub childs: Vec<PolyNode>,
}

/// ClipperLib.Clipper.OpenPathsFromPolyTree
pub fn open_paths_from_poly_tree(tree: &PolyTree) -> Vec<Path> {
    tree.childs.iter().filter(|c| c.is_open).map(|c| c.contour.clone()).collect()
}

// ---------- numbers as clipper-lib has them ----------

const HORIZONTAL: f64 = -9007199254740992.0;
const SKIP: i32 = -2;
const UNASSIGNED: i32 = -1;
const LO_RANGE: f64 = 47453132.0;
const TOLERANCE: f64 = 1e-20;
const NIL: usize = usize::MAX;

/// an IntPoint inside clipper-lib: two JavaScript numbers
#[derive(Clone, Copy, PartialEq, Debug, Default)]
struct Pt {
    x: f64,
    y: f64,
}
fn pt(x: f64, y: f64) -> Pt {
    Pt { x, y }
}
fn to_pt(p: IntPoint) -> Pt {
    pt(p.x, p.y)
}
fn to_ip(p: Pt) -> IntPoint {
    IntPoint::new(p.x, p.y)
}
/// ClipperLib.Clipper.Round as Node runs it (R2)
fn round(a: f64) -> f64 {
    if a < 0.0 {
        (a - 0.5).ceil()
    } else {
        (a + 0.5).floor()
    }
}
/// Math.max(0, v)
fn max0(v: f64) -> f64 {
    if v.is_nan() {
        v
    } else if v > 0.0 {
        v
    } else {
        0.0
    }
}
/// cad.ts dacos, dasin and dtan (what Math.acos, Math.asin and Math.tan are during an offset)
pub fn dacos(x: f64) -> f64 {
    datan2(max0(1.0 - x * x).sqrt(), x)
}
pub fn dasin(x: f64) -> f64 {
    datan2(x, max0(1.0 - x * x).sqrt())
}
pub fn dtan(x: f64) -> f64 {
    dsin(x) / dcos(x)
}
/// SlopesEqual (not full range): Cast_Int64 of a product of integers is the product
fn slopes_eq4(p1: Pt, p2: Pt, p3: Pt) -> bool {
    (p1.y - p2.y) * (p2.x - p3.x) - (p1.x - p2.x) * (p2.y - p3.y) == 0.0
}
fn slopes_eq5(p1: Pt, p2: Pt, p3: Pt, p4: Pt) -> bool {
    (p1.y - p2.y) * (p3.x - p4.x) - (p1.x - p2.x) * (p3.y - p4.y) == 0.0
}
fn horz_segments_overlap(mut a1: f64, mut a2: f64, mut b1: f64, mut b2: f64) -> bool {
    if a1 > a2 {
        std::mem::swap(&mut a1, &mut a2);
    }
    if b1 > b2 {
        std::mem::swap(&mut b1, &mut b2);
    }
    a1 < b2 && b1 < a2
}
fn get_dx(p1: Pt, p2: Pt) -> f64 {
    if p1.y == p2.y {
        HORIZONTAL
    } else {
        (p2.x - p1.x) / (p2.y - p1.y)
    }
}
/// ClipperLib.Clipper.Area (a path)
fn area_path(poly: &[Pt]) -> f64 {
    let cnt = poly.len();
    if cnt < 3 {
        return 0.0;
    }
    let mut a = 0.0;
    let mut j = cnt - 1;
    for i in 0..cnt {
        a += (poly[j].x + poly[i].x) * (poly[j].y - poly[i].y);
        j = i;
    }
    -a * 0.5
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Side {
    Left,
    Right,
}
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Dir {
    RightToLeft,
    LeftToRight,
}

#[derive(Clone, Debug)]
struct TEdge {
    bot: Pt,
    curr: Pt,
    top: Pt,
    delta: Pt,
    dx: f64,
    poly_typ: PolyType,
    side: Side,
    wind_delta: i32,
    wind_cnt: i32,
    wind_cnt2: i32,
    out_idx: i32,
    next: usize,
    prev: usize,
    next_in_lml: usize,
    next_in_ael: usize,
    prev_in_ael: usize,
    next_in_sel: usize,
    prev_in_sel: usize,
}
impl Default for TEdge {
    fn default() -> Self {
        TEdge {
            bot: Pt::default(),
            curr: Pt::default(),
            top: Pt::default(),
            delta: Pt::default(),
            dx: 0.0,
            poly_typ: PolyType::Subject,
            side: Side::Left,
            wind_delta: 0,
            wind_cnt: 0,
            wind_cnt2: 0,
            out_idx: 0,
            next: NIL,
            prev: NIL,
            next_in_lml: NIL,
            next_in_ael: NIL,
            prev_in_ael: NIL,
            next_in_sel: NIL,
            prev_in_sel: NIL,
        }
    }
}
#[derive(Clone, Copy, Debug)]
struct LocMin {
    y: f64,
    left_bound: usize,
    right_bound: usize,
    next: usize,
}
#[derive(Clone, Copy, Debug)]
struct OutRec {
    idx: usize,
    is_hole: bool,
    is_open: bool,
    first_left: usize,
    pts: usize,
    bottom_pt: usize,
    poly_node: usize,
}
#[derive(Clone, Copy, Debug)]
struct OutPt {
    idx: usize,
    pt: Pt,
    next: usize,
    prev: usize,
}
#[derive(Clone, Copy, Debug)]
struct Join {
    out_pt1: usize,
    out_pt2: usize,
    off_pt: Pt,
}
#[derive(Clone, Copy, Debug)]
struct INode {
    e1: usize,
    e2: usize,
    pt: Pt,
}

/// the PolyTree as BuildResult2 makes it (nodes in m_AllPolys order)
#[derive(Default)]
struct Tree {
    nodes: Vec<TNode>,
    root: Vec<usize>,
}
struct TNode {
    contour: Vec<Pt>,
    is_open: bool,
    childs: Vec<usize>,
}
impl Tree {
    fn out(&self) -> PolyTree {
        fn node(t: &Tree, i: usize, depth: usize) -> PolyNode {
            let n = &t.nodes[i];
            PolyNode {
                contour: n.contour.iter().map(|&p| to_ip(p)).collect(),
                is_open: n.is_open,
                is_hole: depth % 2 == 0,
                childs: n.childs.iter().map(|&c| node(t, c, depth + 1)).collect(),
            }
        }
        PolyTree { childs: self.root.iter().map(|&c| node(self, c, 1)).collect() }
    }
}

/// ClipperLib.Clipper (with ClipperBase): add paths, then execute once
pub struct Clipper {
    e: Vec<TEdge>,
    lm: Vec<LocMin>,
    minima_list: usize,
    current_lm: usize,
    has_open_paths: bool,
    preserve_collinear: bool,
    /// the scanbeam list (sorted, no duplicates): ascending here, so its head is the last
    scanbeam: Vec<f64>,
    outs: Vec<OutRec>,
    op: Vec<OutPt>,
    active: usize,
    sorted: usize,
    clip_type: ClipType,
    subj_fill: PolyFillType,
    clip_fill: PolyFillType,
    joins: Vec<Join>,
    ghost: Vec<Join>,
    ilist: Vec<INode>,
    /// m_Maxima (sorted ascending, no duplicates)
    maxima: Vec<f64>,
    using_tree: bool,
    reverse_solution: bool,
    strictly_simple: bool,
}

impl Clipper {
    /// new ClipperLib.Clipper(strictly_simple ? ioStrictlySimple : 0)
    pub fn new(strictly_simple: bool) -> Self {
        Clipper {
            e: vec![],
            lm: vec![],
            minima_list: NIL,
            current_lm: NIL,
            has_open_paths: false,
            preserve_collinear: false,
            scanbeam: vec![],
            outs: vec![],
            op: vec![],
            active: NIL,
            sorted: NIL,
            clip_type: ClipType::Intersection,
            subj_fill: PolyFillType::EvenOdd,
            clip_fill: PolyFillType::EvenOdd,
            joins: vec![],
            ghost: vec![],
            ilist: vec![],
            maxima: vec![],
            using_tree: false,
            reverse_solution: false,
            strictly_simple,
        }
    }

    // ---------- ClipperBase ----------

    fn is_horizontal(&self, e: usize) -> bool {
        self.e[e].delta.y == 0.0
    }
    fn range_test(p: Pt) -> R<()> {
        if p.x > LO_RANGE || p.y > LO_RANGE || -p.x > LO_RANGE || -p.y > LO_RANGE {
            return Err(ClipperError::FullRange);
        }
        Ok(())
    }
    fn init_edge(&mut self, e: usize, next: usize, prev: usize, p: Pt) {
        let t = &mut self.e[e];
        t.next = next;
        t.prev = prev;
        t.curr = p;
        t.out_idx = -1;
    }
    fn init_edge2(&mut self, e: usize, poly_type: PolyType) {
        let n = self.e[e].next;
        let nc = self.e[n].curr;
        let t = &mut self.e[e];
        if t.curr.y >= nc.y {
            t.bot = t.curr;
            t.top = nc;
        } else {
            t.top = t.curr;
            t.bot = nc;
        }
        self.set_dx(e);
        self.e[e].poly_typ = poly_type;
    }
    fn set_dx(&mut self, e: usize) {
        let t = &mut self.e[e];
        t.delta = pt(t.top.x - t.bot.x, t.top.y - t.bot.y);
        t.dx = if t.delta.y == 0.0 { HORIZONTAL } else { t.delta.x / t.delta.y };
    }
    fn find_next_loc_min(&self, mut e: usize) -> usize {
        let ed = &self.e;
        loop {
            while ed[e].bot != ed[ed[e].prev].bot || ed[e].curr == ed[e].top {
                e = ed[e].next;
            }
            if ed[e].dx != HORIZONTAL && ed[ed[e].prev].dx != HORIZONTAL {
                break;
            }
            while ed[ed[e].prev].dx == HORIZONTAL {
                e = ed[e].prev;
            }
            let e2 = e;
            while ed[e].dx == HORIZONTAL {
                e = ed[e].next;
            }
            if ed[e].top.y == ed[ed[e].prev].bot.y {
                continue;
            }
            if ed[ed[e2].prev].bot.x < ed[e].bot.x {
                e = e2;
            }
            break;
        }
        e
    }
    fn reverse_horizontal(&mut self, e: usize) {
        let t = &mut self.e[e];
        std::mem::swap(&mut t.top.x, &mut t.bot.x);
    }
    fn new_loc_min(&mut self, y: f64, left_bound: usize, right_bound: usize) -> usize {
        self.lm.push(LocMin { y, left_bound, right_bound, next: NIL });
        self.lm.len() - 1
    }
    fn process_bound(&mut self, mut e: usize, left_bound_is_forward: bool) -> usize {
        let mut result = e;
        if self.e[result].out_idx == SKIP {
            e = result;
            if left_bound_is_forward {
                while self.e[e].top.y == self.e[self.e[e].next].bot.y {
                    e = self.e[e].next;
                }
                while e != result && self.e[e].dx == HORIZONTAL {
                    e = self.e[e].prev;
                }
            } else {
                while self.e[e].top.y == self.e[self.e[e].prev].bot.y {
                    e = self.e[e].prev;
                }
                while e != result && self.e[e].dx == HORIZONTAL {
                    e = self.e[e].next;
                }
            }
            if e == result {
                result = if left_bound_is_forward { self.e[e].next } else { self.e[e].prev };
            } else {
                e = if left_bound_is_forward { self.e[result].next } else { self.e[result].prev };
                let lm = self.new_loc_min(self.e[e].bot.y, NIL, e);
                self.e[e].wind_delta = 0;
                result = self.process_bound(e, left_bound_is_forward);
                self.insert_local_minima(lm);
            }
            return result;
        }
        if self.e[e].dx == HORIZONTAL {
            let e_start = if left_bound_is_forward { self.e[e].prev } else { self.e[e].next };
            if self.e[e_start].dx == HORIZONTAL {
                if self.e[e_start].bot.x != self.e[e].bot.x && self.e[e_start].top.x != self.e[e].bot.x {
                    self.reverse_horizontal(e);
                }
            } else if self.e[e_start].bot.x != self.e[e].bot.x {
                self.reverse_horizontal(e);
            }
        }
        let e_start = e;
        if left_bound_is_forward {
            while self.e[result].top.y == self.e[self.e[result].next].bot.y && self.e[self.e[result].next].out_idx != SKIP {
                result = self.e[result].next;
            }
            if self.e[result].dx == HORIZONTAL && self.e[self.e[result].next].out_idx != SKIP {
                let mut horz = result;
                while self.e[self.e[horz].prev].dx == HORIZONTAL {
                    horz = self.e[horz].prev;
                }
                if self.e[self.e[horz].prev].top.x > self.e[self.e[result].next].top.x {
                    result = self.e[horz].prev;
                }
            }
            while e != result {
                self.e[e].next_in_lml = self.e[e].next;
                if self.e[e].dx == HORIZONTAL && e != e_start && self.e[e].bot.x != self.e[self.e[e].prev].top.x {
                    self.reverse_horizontal(e);
                }
                e = self.e[e].next;
            }
            if self.e[e].dx == HORIZONTAL && e != e_start && self.e[e].bot.x != self.e[self.e[e].prev].top.x {
                self.reverse_horizontal(e);
            }
            result = self.e[result].next;
        } else {
            while self.e[result].top.y == self.e[self.e[result].prev].bot.y && self.e[self.e[result].prev].out_idx != SKIP {
                result = self.e[result].prev;
            }
            if self.e[result].dx == HORIZONTAL && self.e[self.e[result].prev].out_idx != SKIP {
                let mut horz = result;
                while self.e[self.e[horz].next].dx == HORIZONTAL {
                    horz = self.e[horz].next;
                }
                let (hx, rx) = (self.e[self.e[horz].next].top.x, self.e[self.e[result].prev].top.x);
                if hx == rx || hx > rx {
                    result = self.e[horz].next;
                }
            }
            while e != result {
                self.e[e].next_in_lml = self.e[e].prev;
                if self.e[e].dx == HORIZONTAL && e != e_start && self.e[e].bot.x != self.e[self.e[e].next].top.x {
                    self.reverse_horizontal(e);
                }
                e = self.e[e].prev;
            }
            if self.e[e].dx == HORIZONTAL && e != e_start && self.e[e].bot.x != self.e[self.e[e].next].top.x {
                self.reverse_horizontal(e);
            }
            result = self.e[result].prev;
        }
        result
    }
    fn pt2_is_between_pt1_and_pt3(p1: Pt, p2: Pt, p3: Pt) -> bool {
        if p1 == p3 || p1 == p2 || p3 == p2 {
            false
        } else if p1.x != p3.x {
            (p2.x > p1.x) == (p2.x < p3.x)
        } else {
            (p2.y > p1.y) == (p2.y < p3.y)
        }
    }
    fn remove_edge(&mut self, e: usize) -> usize {
        let (p, n) = (self.e[e].prev, self.e[e].next);
        self.e[p].next = n;
        self.e[n].prev = p;
        self.e[e].prev = NIL;
        n
    }

    /// ClipperBase.AddPath: false when the path has too few points to be anything
    pub fn add_path(&mut self, path: &[IntPoint], poly_type: PolyType, closed: bool) -> R<bool> {
        if !closed && poly_type == PolyType::Clip {
            return Err(ClipperError::Internal("AddPath: Open paths must be subject."));
        }
        let pg: Vec<Pt> = path.iter().map(|&p| to_pt(p)).collect();
        let mut high_i = pg.len() as isize - 1;
        if closed {
            while high_i > 0 && pg[high_i as usize] == pg[0] {
                high_i -= 1;
            }
        }
        while high_i > 0 && pg[high_i as usize] == pg[high_i as usize - 1] {
            high_i -= 1;
        }
        if (closed && high_i < 2) || (!closed && high_i < 1) {
            return Ok(false);
        }
        let hi = high_i as usize;
        let base = self.e.len();
        for _ in 0..=hi {
            self.e.push(TEdge::default());
        }
        let mut is_flat = true;
        Self::range_test(pg[0])?;
        Self::range_test(pg[hi])?;
        self.init_edge(base, base + 1, base + hi, pg[0]);
        self.init_edge(base + hi, base, base + hi - 1, pg[hi]);
        for i in (1..hi).rev() {
            Self::range_test(pg[i])?;
            self.init_edge(base + i, base + i + 1, base + i - 1, pg[i]);
        }
        let mut e_start = base;
        let mut e = e_start;
        let mut e_loop_stop = e_start;
        loop {
            /* clipper-lib's duplicate test compares the Curr objects, so it only fires for a lone edge */
            if e == self.e[e].next && (closed || self.e[e].next != e_start) {
                break;
            }
            if self.e[e].prev == self.e[e].next {
                break;
            } else if closed
                && slopes_eq4(self.e[self.e[e].prev].curr, self.e[e].curr, self.e[self.e[e].next].curr)
                && (!self.preserve_collinear || !Self::pt2_is_between_pt1_and_pt3(self.e[self.e[e].prev].curr, self.e[e].curr, self.e[self.e[e].next].curr))
            {
                if e == e_start {
                    e_start = self.e[e].next;
                }
                e = self.remove_edge(e);
                e = self.e[e].prev;
                e_loop_stop = e;
                continue;
            }
            e = self.e[e].next;
            if e == e_loop_stop || (!closed && self.e[e].next == e_start) {
                break;
            }
        }
        if (!closed && e == self.e[e].next) || (closed && self.e[e].prev == self.e[e].next) {
            return Ok(false);
        }
        if !closed {
            self.has_open_paths = true;
            let p = self.e[e_start].prev;
            self.e[p].out_idx = SKIP;
        }
        e = e_start;
        loop {
            self.init_edge2(e, poly_type);
            e = self.e[e].next;
            if is_flat && self.e[e].curr.y != self.e[e_start].curr.y {
                is_flat = false;
            }
            if e == e_start {
                break;
            }
        }
        if is_flat {
            if closed {
                return Ok(false);
            }
            let p = self.e[e].prev;
            self.e[p].out_idx = SKIP;
            let lm = self.new_loc_min(self.e[e].bot.y, NIL, e);
            self.e[e].side = Side::Right;
            self.e[e].wind_delta = 0;
            loop {
                if self.e[e].bot.x != self.e[self.e[e].prev].top.x {
                    self.reverse_horizontal(e);
                }
                if self.e[self.e[e].next].out_idx == SKIP {
                    break;
                }
                self.e[e].next_in_lml = self.e[e].next;
                e = self.e[e].next;
            }
            self.insert_local_minima(lm);
            return Ok(true);
        }
        let mut e_min = NIL;
        if self.e[self.e[e].prev].bot == self.e[self.e[e].prev].top {
            e = self.e[e].next;
        }
        loop {
            e = self.find_next_loc_min(e);
            if e == e_min {
                break;
            } else if e_min == NIL {
                e_min = e;
            }
            let ep = self.e[e].prev;
            let (lb, rb, left_bound_is_forward) = if self.e[e].dx < self.e[ep].dx { (ep, e, false) } else { (e, ep, true) };
            let lm = self.new_loc_min(self.e[e].bot.y, lb, rb);
            self.e[lb].side = Side::Left;
            self.e[rb].side = Side::Right;
            self.e[lb].wind_delta = if !closed {
                0
            } else if self.e[lb].next == rb {
                -1
            } else {
                1
            };
            self.e[rb].wind_delta = -self.e[lb].wind_delta;
            e = self.process_bound(lb, left_bound_is_forward);
            if self.e[e].out_idx == SKIP {
                e = self.process_bound(e, left_bound_is_forward);
            }
            let mut e2 = self.process_bound(rb, !left_bound_is_forward);
            if self.e[e2].out_idx == SKIP {
                e2 = self.process_bound(e2, !left_bound_is_forward);
            }
            if self.e[lb].out_idx == SKIP {
                self.lm[lm].left_bound = NIL;
            } else if self.e[rb].out_idx == SKIP {
                self.lm[lm].right_bound = NIL;
            }
            self.insert_local_minima(lm);
            if !left_bound_is_forward {
                e = e2;
            }
        }
        Ok(true)
    }
    /// ClipperBase.AddPaths
    pub fn add_paths(&mut self, paths: &[Path], poly_type: PolyType, closed: bool) -> R<bool> {
        let mut result = false;
        for p in paths {
            if self.add_path(p, poly_type, closed)? {
                result = true;
            }
        }
        Ok(result)
    }
    fn insert_local_minima(&mut self, new: usize) {
        if self.minima_list == NIL {
            self.minima_list = new;
        } else if self.lm[new].y >= self.lm[self.minima_list].y {
            self.lm[new].next = self.minima_list;
            self.minima_list = new;
        } else {
            let mut t = self.minima_list;
            while self.lm[t].next != NIL && self.lm[new].y < self.lm[self.lm[t].next].y {
                t = self.lm[t].next;
            }
            self.lm[new].next = self.lm[t].next;
            self.lm[t].next = new;
        }
    }
    fn pop_local_minima(&mut self, y: f64) -> Option<usize> {
        let c = self.current_lm;
        if c != NIL && self.lm[c].y == y {
            self.current_lm = self.lm[c].next;
            return Some(c);
        }
        None
    }
    fn reset(&mut self) {
        self.current_lm = self.minima_list;
        if self.current_lm == NIL {
            return;
        }
        self.scanbeam.clear();
        let mut lm = self.minima_list;
        while lm != NIL {
            self.insert_scanbeam(self.lm[lm].y);
            for e in [self.lm[lm].left_bound, self.lm[lm].right_bound] {
                if e != NIL {
                    self.e[e].curr = self.e[e].bot;
                    self.e[e].out_idx = UNASSIGNED;
                }
            }
            lm = self.lm[lm].next;
        }
        self.active = NIL;
    }
    fn insert_scanbeam(&mut self, y: f64) {
        let i = self.scanbeam.partition_point(|&v| v < y);
        if i < self.scanbeam.len() && self.scanbeam[i] == y {
            return;
        }
        self.scanbeam.insert(i, y);
    }
    fn pop_scanbeam(&mut self) -> (bool, f64) {
        match self.scanbeam.pop() {
            Some(y) => (true, y),
            None => (false, 0.0),
        }
    }
    fn create_out_rec(&mut self) -> usize {
        let idx = self.outs.len();
        self.outs.push(OutRec { idx, is_hole: false, is_open: false, first_left: NIL, pts: NIL, bottom_pt: NIL, poly_node: NIL });
        idx
    }
    fn update_edge_into_ael(&mut self, e: usize) -> R<usize> {
        let nl = self.e[e].next_in_lml;
        if nl == NIL {
            return Err(ClipperError::Internal("UpdateEdgeIntoAEL: invalid call"));
        }
        let (ael_prev, ael_next) = (self.e[e].prev_in_ael, self.e[e].next_in_ael);
        self.e[nl].out_idx = self.e[e].out_idx;
        if ael_prev != NIL {
            self.e[ael_prev].next_in_ael = nl;
        } else {
            self.active = nl;
        }
        if ael_next != NIL {
            self.e[ael_next].prev_in_ael = nl;
        }
        let o = self.e[e].clone();
        let t = &mut self.e[nl];
        t.side = o.side;
        t.wind_delta = o.wind_delta;
        t.wind_cnt = o.wind_cnt;
        t.wind_cnt2 = o.wind_cnt2;
        t.curr = t.bot;
        t.prev_in_ael = ael_prev;
        t.next_in_ael = ael_next;
        if !self.is_horizontal(nl) {
            self.insert_scanbeam(self.e[nl].top.y);
        }
        Ok(nl)
    }
    fn swap_positions_in_ael(&mut self, e1: usize, e2: usize) {
        if self.e[e1].next_in_ael == self.e[e1].prev_in_ael || self.e[e2].next_in_ael == self.e[e2].prev_in_ael {
            return;
        }
        if self.e[e1].next_in_ael == e2 {
            let next = self.e[e2].next_in_ael;
            if next != NIL {
                self.e[next].prev_in_ael = e1;
            }
            let prev = self.e[e1].prev_in_ael;
            if prev != NIL {
                self.e[prev].next_in_ael = e2;
            }
            self.e[e2].prev_in_ael = prev;
            self.e[e2].next_in_ael = e1;
            self.e[e1].prev_in_ael = e2;
            self.e[e1].next_in_ael = next;
        } else if self.e[e2].next_in_ael == e1 {
            let next = self.e[e1].next_in_ael;
            if next != NIL {
                self.e[next].prev_in_ael = e2;
            }
            let prev = self.e[e2].prev_in_ael;
            if prev != NIL {
                self.e[prev].next_in_ael = e1;
            }
            self.e[e1].prev_in_ael = prev;
            self.e[e1].next_in_ael = e2;
            self.e[e2].prev_in_ael = e1;
            self.e[e2].next_in_ael = next;
        } else {
            let next = self.e[e1].next_in_ael;
            let prev = self.e[e1].prev_in_ael;
            self.e[e1].next_in_ael = self.e[e2].next_in_ael;
            if self.e[e1].next_in_ael != NIL {
                let n = self.e[e1].next_in_ael;
                self.e[n].prev_in_ael = e1;
            }
            self.e[e1].prev_in_ael = self.e[e2].prev_in_ael;
            if self.e[e1].prev_in_ael != NIL {
                let p = self.e[e1].prev_in_ael;
                self.e[p].next_in_ael = e1;
            }
            self.e[e2].next_in_ael = next;
            if next != NIL {
                self.e[next].prev_in_ael = e2;
            }
            self.e[e2].prev_in_ael = prev;
            if prev != NIL {
                self.e[prev].next_in_ael = e2;
            }
        }
        if self.e[e1].prev_in_ael == NIL {
            self.active = e1;
        } else if self.e[e2].prev_in_ael == NIL {
            self.active = e2;
        }
    }
    fn delete_from_ael(&mut self, e: usize) {
        let (p, n) = (self.e[e].prev_in_ael, self.e[e].next_in_ael);
        if p == NIL && n == NIL && e != self.active {
            return;
        }
        if p != NIL {
            self.e[p].next_in_ael = n;
        } else {
            self.active = n;
        }
        if n != NIL {
            self.e[n].prev_in_ael = p;
        }
        self.e[e].next_in_ael = NIL;
        self.e[e].prev_in_ael = NIL;
    }

    // ---------- Clipper ----------

    fn insert_maxima(&mut self, x: f64) {
        let i = self.maxima.partition_point(|&v| v < x);
        if i < self.maxima.len() && self.maxima[i] == x {
            return;
        }
        self.maxima.insert(i, x);
    }

    /// Clipper.Execute(clipType, PolyTree, subjFillType, clipFillType)
    pub fn execute(self, clip_type: ClipType, subj_fill: PolyFillType, clip_fill: PolyFillType) -> R<PolyTree> {
        Ok(self.execute_tree(clip_type, subj_fill, clip_fill)?.out())
    }
    fn execute_tree(mut self, clip_type: ClipType, subj_fill: PolyFillType, clip_fill: PolyFillType) -> R<Tree> {
        self.subj_fill = subj_fill;
        self.clip_fill = clip_fill;
        self.clip_type = clip_type;
        self.using_tree = true;
        if self.execute_internal()? {
            Ok(self.build_result2())
        } else {
            Ok(Tree::default())
        }
    }
    fn fix_hole_linkage(&mut self, or: usize) {
        let fl = self.outs[or].first_left;
        if fl == NIL || (self.outs[or].is_hole != self.outs[fl].is_hole && self.outs[fl].pts != NIL) {
            return;
        }
        let mut orfl = fl;
        while orfl != NIL && (self.outs[orfl].is_hole == self.outs[or].is_hole || self.outs[orfl].pts == NIL) {
            orfl = self.outs[orfl].first_left;
        }
        self.outs[or].first_left = orfl;
    }
    fn execute_internal(&mut self) -> R<bool> {
        self.reset();
        self.sorted = NIL;
        self.maxima.clear();
        let (ok, mut bot_y) = self.pop_scanbeam();
        if !ok {
            return Ok(false);
        }
        self.insert_local_minima_into_ael(bot_y)?;
        loop {
            let (popped, top_y) = self.pop_scanbeam();
            if !(popped || self.current_lm != NIL) {
                break;
            }
            self.process_horizontals()?;
            self.ghost.clear();
            if !self.process_intersections(top_y) {
                return Ok(false);
            }
            self.process_edges_at_top_of_scanbeam(top_y)?;
            bot_y = top_y;
            self.insert_local_minima_into_ael(bot_y)?;
        }
        for i in 0..self.outs.len() {
            let o = self.outs[i];
            if o.pts == NIL || o.is_open {
                continue;
            }
            if (o.is_hole ^ self.reverse_solution) == (self.area(o.pts) > 0.0) {
                self.reverse_poly_pt_links(o.pts);
            }
        }
        self.join_common_edges();
        for i in 0..self.outs.len() {
            if self.outs[i].pts == NIL {
                continue;
            } else if self.outs[i].is_open {
                self.fixup_out_polyline(i);
            } else {
                self.fixup_out_polygon(i);
            }
        }
        if self.strictly_simple {
            self.do_simple_polygons();
        }
        Ok(true)
    }
    fn add_join(&mut self, op1: usize, op2: usize, off: Pt) {
        self.joins.push(Join { out_pt1: op1, out_pt2: op2, off_pt: off });
    }
    fn add_ghost_join(&mut self, op: usize, off: Pt) {
        self.ghost.push(Join { out_pt1: op, out_pt2: NIL, off_pt: off });
    }
    fn insert_local_minima_into_ael(&mut self, bot_y: f64) -> R<()> {
        while let Some(lmi) = self.pop_local_minima(bot_y) {
            let (lb, rb) = (self.lm[lmi].left_bound, self.lm[lmi].right_bound);
            let mut op1 = NIL;
            if lb == NIL {
                self.insert_edge_into_ael(rb, NIL);
                self.set_winding_count(rb);
                if self.is_contributing(rb) {
                    op1 = self.add_out_pt(rb, self.e[rb].bot);
                }
            } else if rb == NIL {
                self.insert_edge_into_ael(lb, NIL);
                self.set_winding_count(lb);
                if self.is_contributing(lb) {
                    op1 = self.add_out_pt(lb, self.e[lb].bot);
                }
                self.insert_scanbeam(self.e[lb].top.y);
            } else {
                self.insert_edge_into_ael(lb, NIL);
                self.insert_edge_into_ael(rb, lb);
                self.set_winding_count(lb);
                self.e[rb].wind_cnt = self.e[lb].wind_cnt;
                self.e[rb].wind_cnt2 = self.e[lb].wind_cnt2;
                if self.is_contributing(lb) {
                    op1 = self.add_local_min_poly(lb, rb, self.e[lb].bot);
                }
                self.insert_scanbeam(self.e[lb].top.y);
            }
            if rb != NIL {
                if self.is_horizontal(rb) {
                    let nl = self.e[rb].next_in_lml;
                    if nl != NIL {
                        self.insert_scanbeam(self.e[nl].top.y);
                    }
                    self.add_edge_to_sel(rb);
                } else {
                    self.insert_scanbeam(self.e[rb].top.y);
                }
            }
            if lb == NIL || rb == NIL {
                continue;
            }
            if op1 != NIL && self.is_horizontal(rb) && !self.ghost.is_empty() && self.e[rb].wind_delta != 0 {
                for i in 0..self.ghost.len() {
                    let j = self.ghost[i];
                    if horz_segments_overlap(self.op[j.out_pt1].pt.x, j.off_pt.x, self.e[rb].bot.x, self.e[rb].top.x) {
                        self.add_join(j.out_pt1, op1, j.off_pt);
                    }
                }
            }
            let lp = self.e[lb].prev_in_ael;
            if self.e[lb].out_idx >= 0
                && lp != NIL
                && self.e[lp].curr.x == self.e[lb].bot.x
                && self.e[lp].out_idx >= 0
                && slopes_eq5(self.e[lp].curr, self.e[lp].top, self.e[lb].curr, self.e[lb].top)
                && self.e[lb].wind_delta != 0
                && self.e[lp].wind_delta != 0
            {
                let op2 = self.add_out_pt(lp, self.e[lb].bot);
                self.add_join(op1, op2, self.e[lb].top);
            }
            if self.e[lb].next_in_ael != rb {
                let rp = self.e[rb].prev_in_ael;
                if self.e[rb].out_idx >= 0
                    && self.e[rp].out_idx >= 0
                    && slopes_eq5(self.e[rp].curr, self.e[rp].top, self.e[rb].curr, self.e[rb].top)
                    && self.e[rb].wind_delta != 0
                    && self.e[rp].wind_delta != 0
                {
                    let op2 = self.add_out_pt(rp, self.e[rb].bot);
                    self.add_join(op1, op2, self.e[rb].top);
                }
                let mut e = self.e[lb].next_in_ael;
                if e != NIL {
                    while e != rb {
                        self.intersect_edges(rb, e, self.e[lb].curr);
                        e = self.e[e].next_in_ael;
                    }
                }
            }
        }
        Ok(())
    }
    fn insert_edge_into_ael(&mut self, edge: usize, start_edge: usize) {
        if self.active == NIL {
            self.e[edge].prev_in_ael = NIL;
            self.e[edge].next_in_ael = NIL;
            self.active = edge;
        } else if start_edge == NIL && self.e2_inserts_before_e1(self.active, edge) {
            self.e[edge].prev_in_ael = NIL;
            self.e[edge].next_in_ael = self.active;
            let a = self.active;
            self.e[a].prev_in_ael = edge;
            self.active = edge;
        } else {
            let mut s = if start_edge == NIL { self.active } else { start_edge };
            while self.e[s].next_in_ael != NIL && !self.e2_inserts_before_e1(self.e[s].next_in_ael, edge) {
                s = self.e[s].next_in_ael;
            }
            let n = self.e[s].next_in_ael;
            self.e[edge].next_in_ael = n;
            if n != NIL {
                self.e[n].prev_in_ael = edge;
            }
            self.e[edge].prev_in_ael = s;
            self.e[s].next_in_ael = edge;
        }
    }
    fn e2_inserts_before_e1(&self, e1: usize, e2: usize) -> bool {
        let (a, b) = (&self.e[e1], &self.e[e2]);
        if b.curr.x == a.curr.x {
            if b.top.y > a.top.y {
                b.top.x < self.top_x(e1, b.top.y)
            } else {
                a.top.x > self.top_x(e2, a.top.y)
            }
        } else {
            b.curr.x < a.curr.x
        }
    }
    fn fill_of(&self, e: usize) -> (PolyFillType, PolyFillType) {
        if self.e[e].poly_typ == PolyType::Subject {
            (self.subj_fill, self.clip_fill)
        } else {
            (self.clip_fill, self.subj_fill)
        }
    }
    fn is_even_odd_fill_type(&self, e: usize) -> bool {
        self.fill_of(e).0 == PolyFillType::EvenOdd
    }
    fn is_even_odd_alt_fill_type(&self, e: usize) -> bool {
        self.fill_of(e).1 == PolyFillType::EvenOdd
    }
    fn is_contributing(&self, edge: usize) -> bool {
        let (pft, pft2) = self.fill_of(edge);
        let t = &self.e[edge];
        match pft {
            PolyFillType::EvenOdd => {
                if t.wind_delta == 0 && t.wind_cnt != 1 {
                    return false;
                }
            }
            PolyFillType::NonZero => {
                if t.wind_cnt.abs() != 1 {
                    return false;
                }
            }
            PolyFillType::Positive => {
                if t.wind_cnt != 1 {
                    return false;
                }
            }
            PolyFillType::Negative => {
                if t.wind_cnt != -1 {
                    return false;
                }
            }
        }
        let w2 = t.wind_cnt2;
        let zero_side = || match pft2 {
            PolyFillType::EvenOdd | PolyFillType::NonZero => w2 == 0,
            PolyFillType::Positive => w2 <= 0,
            PolyFillType::Negative => w2 >= 0,
        };
        let inside = || match pft2 {
            PolyFillType::EvenOdd | PolyFillType::NonZero => w2 != 0,
            PolyFillType::Positive => w2 > 0,
            PolyFillType::Negative => w2 < 0,
        };
        match self.clip_type {
            ClipType::Intersection => inside(),
            ClipType::Union => zero_side(),
            ClipType::Difference => {
                if t.poly_typ == PolyType::Subject {
                    zero_side()
                } else {
                    inside()
                }
            }
            ClipType::Xor => {
                if t.wind_delta == 0 {
                    zero_side()
                } else {
                    true
                }
            }
        }
    }
    fn set_winding_count(&mut self, edge: usize) {
        let mut e = self.e[edge].prev_in_ael;
        let (et, ewd) = (self.e[edge].poly_typ, self.e[edge].wind_delta);
        while e != NIL && (self.e[e].poly_typ != et || self.e[e].wind_delta == 0) {
            e = self.e[e].prev_in_ael;
        }
        if e == NIL {
            let pft = if et == PolyType::Subject { self.subj_fill } else { self.clip_fill };
            self.e[edge].wind_cnt = if ewd == 0 {
                if pft == PolyFillType::Negative {
                    -1
                } else {
                    1
                }
            } else {
                ewd
            };
            self.e[edge].wind_cnt2 = 0;
            e = self.active;
        } else if ewd == 0 && self.clip_type != ClipType::Union {
            self.e[edge].wind_cnt = 1;
            self.e[edge].wind_cnt2 = self.e[e].wind_cnt2;
            e = self.e[e].next_in_ael;
        } else if self.is_even_odd_fill_type(edge) {
            if ewd == 0 {
                let mut inside = true;
                let mut e2 = self.e[e].prev_in_ael;
                while e2 != NIL {
                    if self.e[e2].poly_typ == self.e[e].poly_typ && self.e[e2].wind_delta != 0 {
                        inside = !inside;
                    }
                    e2 = self.e[e2].prev_in_ael;
                }
                self.e[edge].wind_cnt = if inside { 0 } else { 1 };
            } else {
                self.e[edge].wind_cnt = ewd;
            }
            self.e[edge].wind_cnt2 = self.e[e].wind_cnt2;
            e = self.e[e].next_in_ael;
        } else {
            let (ewc, ewd2) = (self.e[e].wind_cnt, self.e[e].wind_delta);
            self.e[edge].wind_cnt = if ewc * ewd2 < 0 {
                if ewc.abs() > 1 {
                    if ewd2 * ewd < 0 {
                        ewc
                    } else {
                        ewc + ewd
                    }
                } else if ewd == 0 {
                    1
                } else {
                    ewd
                }
            } else if ewd == 0 {
                if ewc < 0 {
                    ewc - 1
                } else {
                    ewc + 1
                }
            } else if ewd2 * ewd < 0 {
                ewc
            } else {
                ewc + ewd
            };
            self.e[edge].wind_cnt2 = self.e[e].wind_cnt2;
            e = self.e[e].next_in_ael;
        }
        if self.is_even_odd_alt_fill_type(edge) {
            while e != edge {
                if self.e[e].wind_delta != 0 {
                    self.e[edge].wind_cnt2 = if self.e[edge].wind_cnt2 == 0 { 1 } else { 0 };
                }
                e = self.e[e].next_in_ael;
            }
        } else {
            while e != edge {
                self.e[edge].wind_cnt2 += self.e[e].wind_delta;
                e = self.e[e].next_in_ael;
            }
        }
    }
    fn add_edge_to_sel(&mut self, edge: usize) {
        if self.sorted == NIL {
            self.sorted = edge;
            self.e[edge].prev_in_sel = NIL;
            self.e[edge].next_in_sel = NIL;
        } else {
            self.e[edge].next_in_sel = self.sorted;
            self.e[edge].prev_in_sel = NIL;
            let s = self.sorted;
            self.e[s].prev_in_sel = edge;
            self.sorted = edge;
        }
    }
    fn pop_edge_from_sel(&mut self) -> Option<usize> {
        let e = self.sorted;
        if e == NIL {
            return None;
        }
        self.sorted = self.e[e].next_in_sel;
        if self.sorted != NIL {
            let s = self.sorted;
            self.e[s].prev_in_sel = NIL;
        }
        self.e[e].next_in_sel = NIL;
        self.e[e].prev_in_sel = NIL;
        Some(e)
    }
    fn copy_ael_to_sel(&mut self) {
        let mut e = self.active;
        self.sorted = e;
        while e != NIL {
            self.e[e].prev_in_sel = self.e[e].prev_in_ael;
            self.e[e].next_in_sel = self.e[e].next_in_ael;
            e = self.e[e].next_in_ael;
        }
    }
    fn swap_positions_in_sel(&mut self, e1: usize, e2: usize) {
        if self.e[e1].next_in_sel == NIL && self.e[e1].prev_in_sel == NIL {
            return;
        }
        if self.e[e2].next_in_sel == NIL && self.e[e2].prev_in_sel == NIL {
            return;
        }
        if self.e[e1].next_in_sel == e2 {
            let next = self.e[e2].next_in_sel;
            if next != NIL {
                self.e[next].prev_in_sel = e1;
            }
            let prev = self.e[e1].prev_in_sel;
            if prev != NIL {
                self.e[prev].next_in_sel = e2;
            }
            self.e[e2].prev_in_sel = prev;
            self.e[e2].next_in_sel = e1;
            self.e[e1].prev_in_sel = e2;
            self.e[e1].next_in_sel = next;
        } else if self.e[e2].next_in_sel == e1 {
            let next = self.e[e1].next_in_sel;
            if next != NIL {
                self.e[next].prev_in_sel = e2;
            }
            let prev = self.e[e2].prev_in_sel;
            if prev != NIL {
                self.e[prev].next_in_sel = e1;
            }
            self.e[e1].prev_in_sel = prev;
            self.e[e1].next_in_sel = e2;
            self.e[e2].prev_in_sel = e1;
            self.e[e2].next_in_sel = next;
        } else {
            let next = self.e[e1].next_in_sel;
            let prev = self.e[e1].prev_in_sel;
            self.e[e1].next_in_sel = self.e[e2].next_in_sel;
            if self.e[e1].next_in_sel != NIL {
                let n = self.e[e1].next_in_sel;
                self.e[n].prev_in_sel = e1;
            }
            self.e[e1].prev_in_sel = self.e[e2].prev_in_sel;
            if self.e[e1].prev_in_sel != NIL {
                let p = self.e[e1].prev_in_sel;
                self.e[p].next_in_sel = e1;
            }
            self.e[e2].next_in_sel = next;
            if next != NIL {
                self.e[next].prev_in_sel = e2;
            }
            self.e[e2].prev_in_sel = prev;
            if prev != NIL {
                self.e[prev].next_in_sel = e2;
            }
        }
        if self.e[e1].prev_in_sel == NIL {
            self.sorted = e1;
        } else if self.e[e2].prev_in_sel == NIL {
            self.sorted = e2;
        }
    }
    fn add_local_max_poly(&mut self, e1: usize, e2: usize, p: Pt) {
        self.add_out_pt(e1, p);
        if self.e[e2].wind_delta == 0 {
            self.add_out_pt(e2, p);
        }
        if self.e[e1].out_idx == self.e[e2].out_idx {
            self.e[e1].out_idx = -1;
            self.e[e2].out_idx = -1;
        } else if self.e[e1].out_idx < self.e[e2].out_idx {
            self.append_polygon(e1, e2);
        } else {
            self.append_polygon(e2, e1);
        }
    }
    fn add_local_min_poly(&mut self, e1: usize, e2: usize, p: Pt) -> usize {
        let result;
        let e;
        let prev_e;
        if self.is_horizontal(e2) || self.e[e1].dx > self.e[e2].dx {
            result = self.add_out_pt(e1, p);
            self.e[e2].out_idx = self.e[e1].out_idx;
            self.e[e1].side = Side::Left;
            self.e[e2].side = Side::Right;
            e = e1;
            prev_e = if self.e[e].prev_in_ael == e2 { self.e[e2].prev_in_ael } else { self.e[e].prev_in_ael };
        } else {
            result = self.add_out_pt(e2, p);
            self.e[e1].out_idx = self.e[e2].out_idx;
            self.e[e1].side = Side::Right;
            self.e[e2].side = Side::Left;
            e = e2;
            prev_e = if self.e[e].prev_in_ael == e1 { self.e[e1].prev_in_ael } else { self.e[e].prev_in_ael };
        }
        if prev_e != NIL && self.e[prev_e].out_idx >= 0 && self.e[prev_e].top.y < p.y && self.e[e].top.y < p.y {
            let x_prev = self.top_x(prev_e, p.y);
            let x_e = self.top_x(e, p.y);
            if x_prev == x_e
                && self.e[e].wind_delta != 0
                && self.e[prev_e].wind_delta != 0
                && slopes_eq5(pt(x_prev, p.y), self.e[prev_e].top, pt(x_e, p.y), self.e[e].top)
            {
                let out_pt = self.add_out_pt(prev_e, p);
                self.add_join(result, out_pt, self.e[e].top);
            }
        }
        result
    }
    fn new_out_pt(&mut self, idx: usize, p: Pt) -> usize {
        let i = self.op.len();
        self.op.push(OutPt { idx, pt: p, next: i, prev: i });
        i
    }
    fn add_out_pt(&mut self, e: usize, p: Pt) -> usize {
        if self.e[e].out_idx < 0 {
            let or = self.create_out_rec();
            self.outs[or].is_open = self.e[e].wind_delta == 0;
            let new_op = self.new_out_pt(self.outs[or].idx, p);
            self.outs[or].pts = new_op;
            if !self.outs[or].is_open {
                self.set_hole_state(e, or);
            }
            self.e[e].out_idx = self.outs[or].idx as i32;
            new_op
        } else {
            let or = self.e[e].out_idx as usize;
            let op = self.outs[or].pts;
            let to_front = self.e[e].side == Side::Left;
            if to_front && p == self.op[op].pt {
                return op;
            } else if !to_front && p == self.op[self.op[op].prev].pt {
                return self.op[op].prev;
            }
            let new_op = self.new_out_pt(self.outs[or].idx, p);
            let prev = self.op[op].prev;
            self.op[new_op].next = op;
            self.op[new_op].prev = prev;
            self.op[prev].next = new_op;
            self.op[op].prev = new_op;
            if to_front {
                self.outs[or].pts = new_op;
            }
            new_op
        }
    }
    fn get_last_out_pt(&self, e: usize) -> usize {
        let or = &self.outs[self.e[e].out_idx as usize];
        if self.e[e].side == Side::Left {
            or.pts
        } else {
            self.op[or.pts].prev
        }
    }
    fn set_hole_state(&mut self, e: usize, or: usize) {
        let mut e2 = self.e[e].prev_in_ael;
        let mut e_tmp = NIL;
        while e2 != NIL {
            if self.e[e2].out_idx >= 0 && self.e[e2].wind_delta != 0 {
                if e_tmp == NIL {
                    e_tmp = e2;
                } else if self.e[e_tmp].out_idx == self.e[e2].out_idx {
                    e_tmp = NIL;
                }
            }
            e2 = self.e[e2].prev_in_ael;
        }
        if e_tmp == NIL {
            self.outs[or].first_left = NIL;
            self.outs[or].is_hole = false;
        } else {
            let fl = self.e[e_tmp].out_idx as usize;
            self.outs[or].first_left = fl;
            self.outs[or].is_hole = !self.outs[fl].is_hole;
        }
    }
    fn first_is_bottom_pt(&self, b1: usize, b2: usize) -> bool {
        let o = &self.op;
        let mut p = o[b1].prev;
        while o[p].pt == o[b1].pt && p != b1 {
            p = o[p].prev;
        }
        let dx1p = get_dx(o[b1].pt, o[p].pt).abs();
        p = o[b1].next;
        while o[p].pt == o[b1].pt && p != b1 {
            p = o[p].next;
        }
        let dx1n = get_dx(o[b1].pt, o[p].pt).abs();
        p = o[b2].prev;
        while o[p].pt == o[b2].pt && p != b2 {
            p = o[p].prev;
        }
        let dx2p = get_dx(o[b2].pt, o[p].pt).abs();
        p = o[b2].next;
        while o[p].pt == o[b2].pt && p != b2 {
            p = o[p].next;
        }
        let dx2n = get_dx(o[b2].pt, o[p].pt).abs();
        if dx1p.max(dx1n) == dx2p.max(dx2n) && dx1p.min(dx1n) == dx2p.min(dx2n) {
            self.area(b1) > 0.0
        } else {
            (dx1p >= dx2p && dx1p >= dx2n) || (dx1n >= dx2p && dx1n >= dx2n)
        }
    }
    fn get_bottom_pt(&self, mut pp: usize) -> usize {
        let o = &self.op;
        let mut dups = NIL;
        let mut p = o[pp].next;
        while p != pp {
            if o[p].pt.y > o[pp].pt.y {
                pp = p;
                dups = NIL;
            } else if o[p].pt.y == o[pp].pt.y && o[p].pt.x <= o[pp].pt.x {
                if o[p].pt.x < o[pp].pt.x {
                    dups = NIL;
                    pp = p;
                } else if o[p].next != pp && o[p].prev != pp {
                    dups = p;
                }
            }
            p = o[p].next;
        }
        if dups != NIL {
            while dups != p {
                if !self.first_is_bottom_pt(p, dups) {
                    pp = dups;
                }
                dups = o[dups].next;
                while o[dups].pt != o[pp].pt {
                    dups = o[dups].next;
                }
            }
        }
        pp
    }
    fn get_lowermost_rec(&mut self, or1: usize, or2: usize) -> usize {
        if self.outs[or1].bottom_pt == NIL {
            self.outs[or1].bottom_pt = self.get_bottom_pt(self.outs[or1].pts);
        }
        if self.outs[or2].bottom_pt == NIL {
            self.outs[or2].bottom_pt = self.get_bottom_pt(self.outs[or2].pts);
        }
        let (b1, b2) = (self.outs[or1].bottom_pt, self.outs[or2].bottom_pt);
        let (p1, p2) = (self.op[b1].pt, self.op[b2].pt);
        if p1.y > p2.y {
            or1
        } else if p1.y < p2.y {
            or2
        } else if p1.x < p2.x {
            or1
        } else if p1.x > p2.x {
            or2
        } else if self.op[b1].next == b1 {
            or2
        } else if self.op[b2].next == b2 {
            or1
        } else if self.first_is_bottom_pt(b1, b2) {
            or1
        } else {
            or2
        }
    }
    fn out_rec1_right_of_out_rec2(&self, mut or1: usize, or2: usize) -> bool {
        loop {
            or1 = self.outs[or1].first_left;
            if or1 == or2 {
                return true;
            }
            if or1 == NIL {
                return false;
            }
        }
    }
    fn get_out_rec(&self, idx: usize) -> usize {
        let mut o = idx;
        while o != self.outs[o].idx {
            o = self.outs[o].idx;
        }
        o
    }
    fn append_polygon(&mut self, e1: usize, e2: usize) {
        let or1 = self.e[e1].out_idx as usize;
        let or2 = self.e[e2].out_idx as usize;
        let hole_state_rec = if self.out_rec1_right_of_out_rec2(or1, or2) {
            or2
        } else if self.out_rec1_right_of_out_rec2(or2, or1) {
            or1
        } else {
            self.get_lowermost_rec(or1, or2)
        };
        let p1_lft = self.outs[or1].pts;
        let p1_rt = self.op[p1_lft].prev;
        let p2_lft = self.outs[or2].pts;
        let p2_rt = self.op[p2_lft].prev;
        if self.e[e1].side == Side::Left {
            if self.e[e2].side == Side::Left {
                self.reverse_poly_pt_links(p2_lft);
                self.op[p2_lft].next = p1_lft;
                self.op[p1_lft].prev = p2_lft;
                self.op[p1_rt].next = p2_rt;
                self.op[p2_rt].prev = p1_rt;
                self.outs[or1].pts = p2_rt;
            } else {
                self.op[p2_rt].next = p1_lft;
                self.op[p1_lft].prev = p2_rt;
                self.op[p2_lft].prev = p1_rt;
                self.op[p1_rt].next = p2_lft;
                self.outs[or1].pts = p2_lft;
            }
        } else if self.e[e2].side == Side::Right {
            self.reverse_poly_pt_links(p2_lft);
            self.op[p1_rt].next = p2_rt;
            self.op[p2_rt].prev = p1_rt;
            self.op[p2_lft].next = p1_lft;
            self.op[p1_lft].prev = p2_lft;
        } else {
            self.op[p1_rt].next = p2_lft;
            self.op[p2_lft].prev = p1_rt;
            self.op[p1_lft].prev = p2_rt;
            self.op[p2_rt].next = p1_lft;
        }
        self.outs[or1].bottom_pt = NIL;
        if hole_state_rec == or2 {
            if self.outs[or2].first_left != or1 {
                self.outs[or1].first_left = self.outs[or2].first_left;
            }
            self.outs[or1].is_hole = self.outs[or2].is_hole;
        }
        self.outs[or2].pts = NIL;
        self.outs[or2].bottom_pt = NIL;
        self.outs[or2].first_left = or1;
        let ok_idx = self.e[e1].out_idx;
        let obsolete_idx = self.e[e2].out_idx;
        self.e[e1].out_idx = -1;
        self.e[e2].out_idx = -1;
        let mut e = self.active;
        while e != NIL {
            if self.e[e].out_idx == obsolete_idx {
                self.e[e].out_idx = ok_idx;
                self.e[e].side = self.e[e1].side;
                break;
            }
            e = self.e[e].next_in_ael;
        }
        self.outs[or2].idx = self.outs[or1].idx;
    }
    fn reverse_poly_pt_links(&mut self, pp: usize) {
        if pp == NIL {
            return;
        }
        let mut pp1 = pp;
        loop {
            let pp2 = self.op[pp1].next;
            self.op[pp1].next = self.op[pp1].prev;
            self.op[pp1].prev = pp2;
            pp1 = pp2;
            if pp1 == pp {
                break;
            }
        }
    }
    fn swap_sides(&mut self, e1: usize, e2: usize) {
        let s = self.e[e1].side;
        self.e[e1].side = self.e[e2].side;
        self.e[e2].side = s;
    }
    fn swap_poly_indexes(&mut self, e1: usize, e2: usize) {
        let o = self.e[e1].out_idx;
        self.e[e1].out_idx = self.e[e2].out_idx;
        self.e[e2].out_idx = o;
    }
    fn intersect_edges(&mut self, e1: usize, e2: usize, p: Pt) {
        let e1c = self.e[e1].out_idx >= 0;
        let e2c = self.e[e2].out_idx >= 0;
        let (wd1, wd2) = (self.e[e1].wind_delta, self.e[e2].wind_delta);
        if wd1 == 0 || wd2 == 0 {
            if wd1 == 0 && wd2 == 0 {
                return;
            } else if self.e[e1].poly_typ == self.e[e2].poly_typ && wd1 != wd2 && self.clip_type == ClipType::Union {
                if wd1 == 0 {
                    if e2c {
                        self.add_out_pt(e1, p);
                        if e1c {
                            self.e[e1].out_idx = -1;
                        }
                    }
                } else if e1c {
                    self.add_out_pt(e2, p);
                    if e2c {
                        self.e[e2].out_idx = -1;
                    }
                }
            } else if self.e[e1].poly_typ != self.e[e2].poly_typ {
                if wd1 == 0 && self.e[e2].wind_cnt.abs() == 1 && (self.clip_type != ClipType::Union || self.e[e2].wind_cnt2 == 0) {
                    self.add_out_pt(e1, p);
                    if e1c {
                        self.e[e1].out_idx = -1;
                    }
                } else if wd2 == 0 && self.e[e1].wind_cnt.abs() == 1 && (self.clip_type != ClipType::Union || self.e[e1].wind_cnt2 == 0) {
                    self.add_out_pt(e2, p);
                    if e2c {
                        self.e[e2].out_idx = -1;
                    }
                }
            }
            return;
        }
        if self.e[e1].poly_typ == self.e[e2].poly_typ {
            if self.is_even_odd_fill_type(e1) {
                let w = self.e[e1].wind_cnt;
                self.e[e1].wind_cnt = self.e[e2].wind_cnt;
                self.e[e2].wind_cnt = w;
            } else {
                if self.e[e1].wind_cnt + wd2 == 0 {
                    self.e[e1].wind_cnt = -self.e[e1].wind_cnt;
                } else {
                    self.e[e1].wind_cnt += wd2;
                }
                if self.e[e2].wind_cnt - wd1 == 0 {
                    self.e[e2].wind_cnt = -self.e[e2].wind_cnt;
                } else {
                    self.e[e2].wind_cnt -= wd1;
                }
            }
        } else {
            if !self.is_even_odd_fill_type(e2) {
                self.e[e1].wind_cnt2 += wd2;
            } else {
                self.e[e1].wind_cnt2 = if self.e[e1].wind_cnt2 == 0 { 1 } else { 0 };
            }
            if !self.is_even_odd_fill_type(e1) {
                self.e[e2].wind_cnt2 -= wd1;
            } else {
                self.e[e2].wind_cnt2 = if self.e[e2].wind_cnt2 == 0 { 1 } else { 0 };
            }
        }
        let (e1ft, e1ft2) = self.fill_of(e1);
        let (e2ft, e2ft2) = self.fill_of(e2);
        let wc = |ft: PolyFillType, w: i32| match ft {
            PolyFillType::Positive => w,
            PolyFillType::Negative => -w,
            _ => w.abs(),
        };
        let e1wc = wc(e1ft, self.e[e1].wind_cnt);
        let e2wc = wc(e2ft, self.e[e2].wind_cnt);
        if e1c && e2c {
            if (e1wc != 0 && e1wc != 1) || (e2wc != 0 && e2wc != 1) || (self.e[e1].poly_typ != self.e[e2].poly_typ && self.clip_type != ClipType::Xor) {
                self.add_local_max_poly(e1, e2, p);
            } else {
                self.add_out_pt(e1, p);
                self.add_out_pt(e2, p);
                self.swap_sides(e1, e2);
                self.swap_poly_indexes(e1, e2);
            }
        } else if e1c {
            if e2wc == 0 || e2wc == 1 {
                self.add_out_pt(e1, p);
                self.swap_sides(e1, e2);
                self.swap_poly_indexes(e1, e2);
            }
        } else if e2c {
            if e1wc == 0 || e1wc == 1 {
                self.add_out_pt(e2, p);
                self.swap_sides(e1, e2);
                self.swap_poly_indexes(e1, e2);
            }
        } else if (e1wc == 0 || e1wc == 1) && (e2wc == 0 || e2wc == 1) {
            let e1wc2 = wc(e1ft2, self.e[e1].wind_cnt2);
            let e2wc2 = wc(e2ft2, self.e[e2].wind_cnt2);
            if self.e[e1].poly_typ != self.e[e2].poly_typ {
                self.add_local_min_poly(e1, e2, p);
            } else if e1wc == 1 && e2wc == 1 {
                match self.clip_type {
                    ClipType::Intersection => {
                        if e1wc2 > 0 && e2wc2 > 0 {
                            self.add_local_min_poly(e1, e2, p);
                        }
                    }
                    ClipType::Union => {
                        if e1wc2 <= 0 && e2wc2 <= 0 {
                            self.add_local_min_poly(e1, e2, p);
                        }
                    }
                    ClipType::Difference => {
                        let t = self.e[e1].poly_typ;
                        if (t == PolyType::Clip && e1wc2 > 0 && e2wc2 > 0) || (t == PolyType::Subject && e1wc2 <= 0 && e2wc2 <= 0) {
                            self.add_local_min_poly(e1, e2, p);
                        }
                    }
                    ClipType::Xor => {
                        self.add_local_min_poly(e1, e2, p);
                    }
                }
            } else {
                self.swap_sides(e1, e2);
            }
        }
    }
    fn process_horizontals(&mut self) -> R<()> {
        while let Some(e) = self.pop_edge_from_sel() {
            self.process_horizontal(e)?;
        }
        Ok(())
    }
    fn horz_direction(&self, e: usize) -> (Dir, f64, f64) {
        let t = &self.e[e];
        if t.bot.x < t.top.x {
            (Dir::LeftToRight, t.bot.x, t.top.x)
        } else {
            (Dir::RightToLeft, t.top.x, t.bot.x)
        }
    }
    fn next_in_ael_dir(&self, e: usize, dir: Dir) -> usize {
        if dir == Dir::LeftToRight {
            self.e[e].next_in_ael
        } else {
            self.e[e].prev_in_ael
        }
    }
    fn horz_joins(&mut self, horz: usize, op1: usize) {
        let mut n = self.sorted;
        while n != NIL {
            if self.e[n].out_idx >= 0 && horz_segments_overlap(self.e[horz].bot.x, self.e[horz].top.x, self.e[n].bot.x, self.e[n].top.x) {
                let op2 = self.get_last_out_pt(n);
                self.add_join(op2, op1, self.e[n].top);
            }
            n = self.e[n].next_in_sel;
        }
    }
    fn process_horizontal(&mut self, mut horz: usize) -> R<()> {
        let (mut dir, mut horz_left, mut horz_right) = self.horz_direction(horz);
        let is_open = self.e[horz].wind_delta == 0;
        let mut e_last_horz = horz;
        let mut e_max_pair = NIL;
        while self.e[e_last_horz].next_in_lml != NIL && self.is_horizontal(self.e[e_last_horz].next_in_lml) {
            e_last_horz = self.e[e_last_horz].next_in_lml;
        }
        if self.e[e_last_horz].next_in_lml == NIL {
            e_max_pair = self.get_maxima_pair(e_last_horz);
        }
        /* m_Maxima as a cursor into the sorted list */
        let mut curr_max: Option<usize> = if self.maxima.is_empty() { None } else { Some(0) };
        if let Some(mut c) = curr_max {
            let m = &self.maxima;
            if dir == Dir::LeftToRight {
                let mut cm = Some(c);
                while let Some(i) = cm {
                    if m[i] <= self.e[horz].bot.x {
                        cm = if i + 1 < m.len() { Some(i + 1) } else { None };
                    } else {
                        break;
                    }
                }
                if let Some(i) = cm {
                    if m[i] >= self.e[e_last_horz].top.x {
                        cm = None;
                    }
                }
                curr_max = cm;
            } else {
                while c + 1 < m.len() && m[c + 1] < self.e[horz].bot.x {
                    c += 1;
                }
                curr_max = if m[c] <= self.e[e_last_horz].top.x { None } else { Some(c) };
            }
        }
        let mut op1 = NIL;
        loop {
            let is_last_horz = horz == e_last_horz;
            let mut e = self.next_in_ael_dir(horz, dir);
            while e != NIL {
                if curr_max.is_some() {
                    if dir == Dir::LeftToRight {
                        while let Some(i) = curr_max {
                            if self.maxima[i] < self.e[e].curr.x {
                                if self.e[horz].out_idx >= 0 && !is_open {
                                    self.add_out_pt(horz, pt(self.maxima[i], self.e[horz].bot.y));
                                }
                                curr_max = if i + 1 < self.maxima.len() { Some(i + 1) } else { None };
                            } else {
                                break;
                            }
                        }
                    } else {
                        while let Some(i) = curr_max {
                            if self.maxima[i] > self.e[e].curr.x {
                                if self.e[horz].out_idx >= 0 && !is_open {
                                    self.add_out_pt(horz, pt(self.maxima[i], self.e[horz].bot.y));
                                }
                                curr_max = if i > 0 { Some(i - 1) } else { None };
                            } else {
                                break;
                            }
                        }
                    }
                }
                let ecx = self.e[e].curr.x;
                if (dir == Dir::LeftToRight && ecx > horz_right) || (dir == Dir::RightToLeft && ecx < horz_left) {
                    break;
                }
                let hnl = self.e[horz].next_in_lml;
                if ecx == self.e[horz].top.x && hnl != NIL && self.e[e].dx < self.e[hnl].dx {
                    break;
                }
                if self.e[horz].out_idx >= 0 && !is_open {
                    op1 = self.add_out_pt(horz, self.e[e].curr);
                    self.horz_joins(horz, op1);
                    self.add_ghost_join(op1, self.e[horz].bot);
                }
                if e == e_max_pair && is_last_horz {
                    if self.e[horz].out_idx >= 0 {
                        self.add_local_max_poly(horz, e_max_pair, self.e[horz].top);
                    }
                    self.delete_from_ael(horz);
                    self.delete_from_ael(e_max_pair);
                    return Ok(());
                }
                let p = pt(self.e[e].curr.x, self.e[horz].curr.y);
                if dir == Dir::LeftToRight {
                    self.intersect_edges(horz, e, p);
                } else {
                    self.intersect_edges(e, horz, p);
                }
                let e_next = self.next_in_ael_dir(e, dir);
                self.swap_positions_in_ael(horz, e);
                e = e_next;
            }
            let hnl = self.e[horz].next_in_lml;
            if hnl == NIL || !self.is_horizontal(hnl) {
                break;
            }
            horz = self.update_edge_into_ael(horz)?;
            if self.e[horz].out_idx >= 0 {
                self.add_out_pt(horz, self.e[horz].bot);
            }
            (dir, horz_left, horz_right) = self.horz_direction(horz);
        }
        if self.e[horz].out_idx >= 0 && op1 == NIL {
            op1 = self.get_last_out_pt(horz);
            self.horz_joins(horz, op1);
            self.add_ghost_join(op1, self.e[horz].top);
        }
        if self.e[horz].next_in_lml != NIL {
            if self.e[horz].out_idx >= 0 {
                op1 = self.add_out_pt(horz, self.e[horz].top);
                horz = self.update_edge_into_ael(horz)?;
                if self.e[horz].wind_delta == 0 {
                    return Ok(());
                }
                let (e_prev, e_next) = (self.e[horz].prev_in_ael, self.e[horz].next_in_ael);
                let hb = self.e[horz].bot;
                /* (clipper-lib 6.4.2's JavaScript tests ePrev.WindDelta === 0 here, where the C# tests != 0) */
                if e_prev != NIL
                    && self.e[e_prev].curr.x == hb.x
                    && self.e[e_prev].curr.y == hb.y
                    && self.e[e_prev].wind_delta == 0
                    && (self.e[e_prev].out_idx >= 0 && self.e[e_prev].curr.y > self.e[e_prev].top.y && self.slopes_eq3(horz, e_prev))
                {
                    let op2 = self.add_out_pt(e_prev, hb);
                    self.add_join(op1, op2, self.e[horz].top);
                } else if e_next != NIL
                    && self.e[e_next].curr.x == hb.x
                    && self.e[e_next].curr.y == hb.y
                    && self.e[e_next].wind_delta != 0
                    && self.e[e_next].out_idx >= 0
                    && self.e[e_next].curr.y > self.e[e_next].top.y
                    && self.slopes_eq3(horz, e_next)
                {
                    let op2 = self.add_out_pt(e_next, hb);
                    self.add_join(op1, op2, self.e[horz].top);
                }
            } else {
                self.update_edge_into_ael(horz)?;
            }
        } else {
            if self.e[horz].out_idx >= 0 {
                self.add_out_pt(horz, self.e[horz].top);
            }
            self.delete_from_ael(horz);
        }
        Ok(())
    }
    fn slopes_eq3(&self, e1: usize, e2: usize) -> bool {
        let (a, b) = (&self.e[e1], &self.e[e2]);
        a.delta.y * b.delta.x == a.delta.x * b.delta.y
    }
    fn get_maxima_pair(&self, e: usize) -> usize {
        let t = &self.e[e];
        if self.e[t.next].top == t.top && self.e[t.next].next_in_lml == NIL {
            t.next
        } else if self.e[t.prev].top == t.top && self.e[t.prev].next_in_lml == NIL {
            t.prev
        } else {
            NIL
        }
    }
    fn get_maxima_pair_ex(&self, e: usize) -> usize {
        let r = self.get_maxima_pair(e);
        if r == NIL || self.e[r].out_idx == SKIP || (self.e[r].next_in_ael == self.e[r].prev_in_ael && !self.is_horizontal(r)) {
            return NIL;
        }
        r
    }
    fn process_intersections(&mut self, top_y: f64) -> bool {
        if self.active == NIL {
            return true;
        }
        self.build_intersect_list(top_y);
        if self.ilist.is_empty() {
            return true;
        }
        if self.ilist.len() == 1 || self.fixup_intersection_order() {
            self.process_intersect_list();
        } else {
            return false;
        }
        self.sorted = NIL;
        true
    }
    fn build_intersect_list(&mut self, top_y: f64) {
        if self.active == NIL {
            return;
        }
        let mut e = self.active;
        self.sorted = e;
        while e != NIL {
            self.e[e].prev_in_sel = self.e[e].prev_in_ael;
            self.e[e].next_in_sel = self.e[e].next_in_ael;
            self.e[e].curr.x = self.top_x(e, top_y);
            e = self.e[e].next_in_ael;
        }
        let mut is_modified = true;
        while is_modified && self.sorted != NIL {
            is_modified = false;
            e = self.sorted;
            while self.e[e].next_in_sel != NIL {
                let e_next = self.e[e].next_in_sel;
                if self.e[e].curr.x > self.e[e_next].curr.x {
                    let mut p = self.intersect_point(e, e_next);
                    if p.y < top_y {
                        p = pt(self.top_x(e, top_y), top_y);
                    }
                    self.ilist.push(INode { e1: e, e2: e_next, pt: p });
                    self.swap_positions_in_sel(e, e_next);
                    is_modified = true;
                } else {
                    e = e_next;
                }
            }
            let p = self.e[e].prev_in_sel;
            if p != NIL {
                self.e[p].next_in_sel = NIL;
            } else {
                break;
            }
        }
        self.sorted = NIL;
    }
    fn edges_adjacent(&self, n: &INode) -> bool {
        self.e[n.e1].next_in_sel == n.e2 || self.e[n.e1].prev_in_sel == n.e2
    }
    fn fixup_intersection_order(&mut self) -> bool {
        /* Array.prototype.sort (stable in V8) with MyIntersectNodeSort.Compare: the bottom-most first */
        self.ilist.sort_by(|a, b| b.pt.y.partial_cmp(&a.pt.y).unwrap_or(std::cmp::Ordering::Equal));
        self.copy_ael_to_sel();
        let cnt = self.ilist.len();
        for i in 0..cnt {
            if !self.edges_adjacent(&self.ilist[i]) {
                let mut j = i + 1;
                while j < cnt && !self.edges_adjacent(&self.ilist[j]) {
                    j += 1;
                }
                if j == cnt {
                    return false;
                }
                self.ilist.swap(i, j);
            }
            let n = self.ilist[i];
            self.swap_positions_in_sel(n.e1, n.e2);
        }
        true
    }
    fn process_intersect_list(&mut self) {
        for i in 0..self.ilist.len() {
            let n = self.ilist[i];
            self.intersect_edges(n.e1, n.e2, n.pt);
            self.swap_positions_in_ael(n.e1, n.e2);
        }
        self.ilist.clear();
    }
    fn top_x(&self, e: usize, current_y: f64) -> f64 {
        let t = &self.e[e];
        if current_y == t.top.y {
            return t.top.x;
        }
        t.bot.x + round(t.dx * (current_y - t.bot.y))
    }
    fn intersect_point(&self, e1: usize, e2: usize) -> Pt {
        let (a, b) = (&self.e[e1], &self.e[e2]);
        let mut ip = pt(0.0, 0.0);
        if a.dx == b.dx {
            ip.y = a.curr.y;
            ip.x = self.top_x(e1, ip.y);
            return ip;
        }
        if a.delta.x == 0.0 {
            ip.x = a.bot.x;
            if b.delta.y == 0.0 {
                ip.y = b.bot.y;
            } else {
                let b2 = b.bot.y - (b.bot.x / b.dx);
                ip.y = round(ip.x / b.dx + b2);
            }
        } else if b.delta.x == 0.0 {
            ip.x = b.bot.x;
            if a.delta.y == 0.0 {
                ip.y = a.bot.y;
            } else {
                let b1 = a.bot.y - (a.bot.x / a.dx);
                ip.y = round(ip.x / a.dx + b1);
            }
        } else {
            let b1 = a.bot.x - a.bot.y * a.dx;
            let b2 = b.bot.x - b.bot.y * b.dx;
            let q = (b2 - b1) / (a.dx - b.dx);
            ip.y = round(q);
            if a.dx.abs() < b.dx.abs() {
                ip.x = round(a.dx * q + b1);
            } else {
                ip.x = round(b.dx * q + b2);
            }
        }
        if ip.y < a.top.y || ip.y < b.top.y {
            if a.top.y > b.top.y {
                ip.y = a.top.y;
                ip.x = self.top_x(e2, a.top.y);
                return ip;
            } else {
                ip.y = b.top.y;
            }
            if a.dx.abs() < b.dx.abs() {
                ip.x = self.top_x(e1, ip.y);
            } else {
                ip.x = self.top_x(e2, ip.y);
            }
        }
        if ip.y > a.curr.y {
            ip.y = a.curr.y;
            if a.dx.abs() > b.dx.abs() {
                ip.x = self.top_x(e2, ip.y);
            } else {
                ip.x = self.top_x(e1, ip.y);
            }
        }
        ip
    }
    fn is_maxima(&self, e: usize, y: f64) -> bool {
        e != NIL && self.e[e].top.y == y && self.e[e].next_in_lml == NIL
    }
    fn is_intermediate(&self, e: usize, y: f64) -> bool {
        self.e[e].top.y == y && self.e[e].next_in_lml != NIL
    }
    fn process_edges_at_top_of_scanbeam(&mut self, top_y: f64) -> R<()> {
        let mut e = self.active;
        while e != NIL {
            let mut is_maxima_edge = self.is_maxima(e, top_y);
            if is_maxima_edge {
                let mp = self.get_maxima_pair_ex(e);
                is_maxima_edge = mp == NIL || !self.is_horizontal(mp);
            }
            if is_maxima_edge {
                if self.strictly_simple {
                    self.insert_maxima(self.e[e].top.x);
                }
                let e_prev = self.e[e].prev_in_ael;
                self.do_maxima(e)?;
                e = if e_prev == NIL { self.active } else { self.e[e_prev].next_in_ael };
            } else {
                if self.is_intermediate(e, top_y) && self.is_horizontal(self.e[e].next_in_lml) {
                    e = self.update_edge_into_ael(e)?;
                    if self.e[e].out_idx >= 0 {
                        self.add_out_pt(e, self.e[e].bot);
                    }
                    self.add_edge_to_sel(e);
                } else {
                    self.e[e].curr.x = self.top_x(e, top_y);
                    self.e[e].curr.y = top_y;
                }
                if self.strictly_simple {
                    let e_prev = self.e[e].prev_in_ael;
                    if self.e[e].out_idx >= 0
                        && self.e[e].wind_delta != 0
                        && e_prev != NIL
                        && self.e[e_prev].out_idx >= 0
                        && self.e[e_prev].curr.x == self.e[e].curr.x
                        && self.e[e_prev].wind_delta != 0
                    {
                        let ip = self.e[e].curr;
                        let op = self.add_out_pt(e_prev, ip);
                        let op2 = self.add_out_pt(e, ip);
                        self.add_join(op, op2, ip);
                    }
                }
                e = self.e[e].next_in_ael;
            }
        }
        self.process_horizontals()?;
        self.maxima.clear();
        e = self.active;
        while e != NIL {
            if self.is_intermediate(e, top_y) {
                let mut op = NIL;
                if self.e[e].out_idx >= 0 {
                    op = self.add_out_pt(e, self.e[e].top);
                }
                e = self.update_edge_into_ael(e)?;
                let (e_prev, e_next) = (self.e[e].prev_in_ael, self.e[e].next_in_ael);
                let (eb, ec, et) = (self.e[e].bot, self.e[e].curr, self.e[e].top);
                if e_prev != NIL
                    && self.e[e_prev].curr.x == eb.x
                    && self.e[e_prev].curr.y == eb.y
                    && op != NIL
                    && self.e[e_prev].out_idx >= 0
                    && self.e[e_prev].curr.y == self.e[e_prev].top.y
                    && slopes_eq5(ec, et, self.e[e_prev].curr, self.e[e_prev].top)
                    && self.e[e].wind_delta != 0
                    && self.e[e_prev].wind_delta != 0
                {
                    /* clipper-lib 6.4.2's JavaScript reads an undeclared ePrev2 here and throws */
                    return Err(ClipperError::Internal("ePrev2 is not defined"));
                } else if e_next != NIL
                    && self.e[e_next].curr.x == eb.x
                    && self.e[e_next].curr.y == eb.y
                    && op != NIL
                    && self.e[e_next].out_idx >= 0
                    && self.e[e_next].curr.y == self.e[e_next].top.y
                    && slopes_eq5(ec, et, self.e[e_next].curr, self.e[e_next].top)
                    && self.e[e].wind_delta != 0
                    && self.e[e_next].wind_delta != 0
                {
                    let op2 = self.add_out_pt(e_next, eb);
                    self.add_join(op, op2, et);
                }
            }
            e = self.e[e].next_in_ael;
        }
        Ok(())
    }
    fn do_maxima(&mut self, e: usize) -> R<()> {
        let e_max_pair = self.get_maxima_pair_ex(e);
        if e_max_pair == NIL {
            if self.e[e].out_idx >= 0 {
                self.add_out_pt(e, self.e[e].top);
            }
            self.delete_from_ael(e);
            return Ok(());
        }
        let mut e_next = self.e[e].next_in_ael;
        while e_next != NIL && e_next != e_max_pair {
            self.intersect_edges(e, e_next, self.e[e].top);
            self.swap_positions_in_ael(e, e_next);
            e_next = self.e[e].next_in_ael;
        }
        if self.e[e].out_idx == -1 && self.e[e_max_pair].out_idx == -1 {
            self.delete_from_ael(e);
            self.delete_from_ael(e_max_pair);
        } else if self.e[e].out_idx >= 0 && self.e[e_max_pair].out_idx >= 0 {
            self.add_local_max_poly(e, e_max_pair, self.e[e].top);
            self.delete_from_ael(e);
            self.delete_from_ael(e_max_pair);
        } else if self.e[e].wind_delta == 0 {
            if self.e[e].out_idx >= 0 {
                self.add_out_pt(e, self.e[e].top);
                self.e[e].out_idx = UNASSIGNED;
            }
            self.delete_from_ael(e);
            if self.e[e_max_pair].out_idx >= 0 {
                self.add_out_pt(e_max_pair, self.e[e].top);
                self.e[e_max_pair].out_idx = UNASSIGNED;
            }
            self.delete_from_ael(e_max_pair);
        } else {
            return Err(ClipperError::Internal("DoMaxima error"));
        }
        Ok(())
    }
    fn point_count(&self, pts: usize) -> usize {
        if pts == NIL {
            return 0;
        }
        let mut n = 0;
        let mut p = pts;
        loop {
            n += 1;
            p = self.op[p].next;
            if p == pts {
                break;
            }
        }
        n
    }
    fn build_result2(&mut self) -> Tree {
        let mut t = Tree::default();
        for i in 0..self.outs.len() {
            let cnt = self.point_count(self.outs[i].pts);
            let open = self.outs[i].is_open;
            if (open && cnt < 2) || (!open && cnt < 3) {
                continue;
            }
            self.fix_hole_linkage(i);
            let mut contour = Vec::with_capacity(cnt);
            let mut op = self.op[self.outs[i].pts].prev;
            for _ in 0..cnt {
                contour.push(self.op[op].pt);
                op = self.op[op].prev;
            }
            t.nodes.push(TNode { contour, is_open: false, childs: vec![] });
            self.outs[i].poly_node = t.nodes.len() - 1;
        }
        for i in 0..self.outs.len() {
            let o = self.outs[i];
            if o.poly_node == NIL {
                continue;
            } else if o.is_open {
                t.nodes[o.poly_node].is_open = true;
                t.root.push(o.poly_node);
            } else if o.first_left != NIL && self.outs[o.first_left].poly_node != NIL {
                let parent = self.outs[o.first_left].poly_node;
                t.nodes[parent].childs.push(o.poly_node);
            } else {
                t.root.push(o.poly_node);
            }
        }
        t
    }
    fn fixup_out_polyline(&mut self, or: usize) {
        let mut pp = self.outs[or].pts;
        let mut last_pp = self.op[pp].prev;
        while pp != last_pp {
            pp = self.op[pp].next;
            if self.op[pp].pt == self.op[self.op[pp].prev].pt {
                if pp == last_pp {
                    last_pp = self.op[pp].prev;
                }
                let tmp = self.op[pp].prev;
                let n = self.op[pp].next;
                self.op[tmp].next = n;
                self.op[n].prev = tmp;
                pp = tmp;
            }
        }
        if pp == self.op[pp].prev {
            self.outs[or].pts = NIL;
        }
    }
    fn fixup_out_polygon(&mut self, or: usize) {
        let mut last_ok = NIL;
        self.outs[or].bottom_pt = NIL;
        let mut pp = self.outs[or].pts;
        let preserve_col = self.preserve_collinear || self.strictly_simple;
        loop {
            let (prev, next) = (self.op[pp].prev, self.op[pp].next);
            if prev == pp || prev == next {
                self.outs[or].pts = NIL;
                return;
            }
            let (pv, pc, pn) = (self.op[prev].pt, self.op[pp].pt, self.op[next].pt);
            if pc == pn || pc == pv || (slopes_eq4(pv, pc, pn) && (!preserve_col || !Self::pt2_is_between_pt1_and_pt3(pv, pc, pn))) {
                last_ok = NIL;
                self.op[prev].next = next;
                self.op[next].prev = prev;
                pp = prev;
            } else if pp == last_ok {
                break;
            } else {
                if last_ok == NIL {
                    last_ok = pp;
                }
                pp = next;
            }
        }
        self.outs[or].pts = pp;
    }
    fn dup_out_pt(&mut self, op: usize, insert_after: bool) -> usize {
        let r = self.new_out_pt(self.op[op].idx, self.op[op].pt);
        if insert_after {
            let n = self.op[op].next;
            self.op[r].next = n;
            self.op[r].prev = op;
            self.op[n].prev = r;
            self.op[op].next = r;
        } else {
            let p = self.op[op].prev;
            self.op[r].prev = p;
            self.op[r].next = op;
            self.op[p].next = r;
            self.op[op].prev = r;
        }
        r
    }
    fn get_overlap(a1: f64, a2: f64, b1: f64, b2: f64) -> (bool, f64, f64) {
        let (l, r) = if a1 < a2 {
            if b1 < b2 {
                (a1.max(b1), a2.min(b2))
            } else {
                (a1.max(b2), a2.min(b1))
            }
        } else if b1 < b2 {
            (a2.max(b1), a1.min(b2))
        } else {
            (a2.max(b2), a1.min(b1))
        };
        (l < r, l, r)
    }
    fn join_horz(&mut self, mut op1: usize, _op1b: usize, mut op2: usize, _op2b: usize, p: Pt, discard_left: bool) -> bool {
        let dir1 = if self.op[op1].pt.x > self.op[_op1b].pt.x { Dir::RightToLeft } else { Dir::LeftToRight };
        let dir2 = if self.op[op2].pt.x > self.op[_op2b].pt.x { Dir::RightToLeft } else { Dir::LeftToRight };
        if dir1 == dir2 {
            return false;
        }
        let op1b;
        let op2b;
        if dir1 == Dir::LeftToRight {
            while self.op[self.op[op1].next].pt.x <= p.x && self.op[self.op[op1].next].pt.x >= self.op[op1].pt.x && self.op[self.op[op1].next].pt.y == p.y {
                op1 = self.op[op1].next;
            }
            if discard_left && self.op[op1].pt.x != p.x {
                op1 = self.op[op1].next;
            }
            let mut b = self.dup_out_pt(op1, !discard_left);
            if self.op[b].pt != p {
                op1 = b;
                self.op[op1].pt = p;
                b = self.dup_out_pt(op1, !discard_left);
            }
            op1b = b;
        } else {
            while self.op[self.op[op1].next].pt.x >= p.x && self.op[self.op[op1].next].pt.x <= self.op[op1].pt.x && self.op[self.op[op1].next].pt.y == p.y {
                op1 = self.op[op1].next;
            }
            if !discard_left && self.op[op1].pt.x != p.x {
                op1 = self.op[op1].next;
            }
            let mut b = self.dup_out_pt(op1, discard_left);
            if self.op[b].pt != p {
                op1 = b;
                self.op[op1].pt = p;
                b = self.dup_out_pt(op1, discard_left);
            }
            op1b = b;
        }
        if dir2 == Dir::LeftToRight {
            while self.op[self.op[op2].next].pt.x <= p.x && self.op[self.op[op2].next].pt.x >= self.op[op2].pt.x && self.op[self.op[op2].next].pt.y == p.y {
                op2 = self.op[op2].next;
            }
            if discard_left && self.op[op2].pt.x != p.x {
                op2 = self.op[op2].next;
            }
            let mut b = self.dup_out_pt(op2, !discard_left);
            if self.op[b].pt != p {
                op2 = b;
                self.op[op2].pt = p;
                b = self.dup_out_pt(op2, !discard_left);
            }
            op2b = b;
        } else {
            while self.op[self.op[op2].next].pt.x >= p.x && self.op[self.op[op2].next].pt.x <= self.op[op2].pt.x && self.op[self.op[op2].next].pt.y == p.y {
                op2 = self.op[op2].next;
            }
            if !discard_left && self.op[op2].pt.x != p.x {
                op2 = self.op[op2].next;
            }
            let mut b = self.dup_out_pt(op2, discard_left);
            if self.op[b].pt != p {
                op2 = b;
                self.op[op2].pt = p;
                b = self.dup_out_pt(op2, discard_left);
            }
            op2b = b;
        }
        if (dir1 == Dir::LeftToRight) == discard_left {
            self.op[op1].prev = op2;
            self.op[op2].next = op1;
            self.op[op1b].next = op2b;
            self.op[op2b].prev = op1b;
        } else {
            self.op[op1].next = op2;
            self.op[op2].prev = op1;
            self.op[op1b].prev = op2b;
            self.op[op2b].next = op1b;
        }
        true
    }
    fn join_points(&mut self, ji: usize, or1: usize, or2: usize) -> bool {
        let j = self.joins[ji];
        let mut op1 = j.out_pt1;
        let mut op2 = j.out_pt2;
        let off = j.off_pt;
        let is_horizontal = self.op[op1].pt.y == off.y;
        if is_horizontal && off == self.op[op1].pt && off == self.op[op2].pt {
            if or1 != or2 {
                return false;
            }
            let mut op1b = self.op[op1].next;
            while op1b != op1 && self.op[op1b].pt == off {
                op1b = self.op[op1b].next;
            }
            let reverse1 = self.op[op1b].pt.y > off.y;
            let mut op2b = self.op[op2].next;
            while op2b != op2 && self.op[op2b].pt == off {
                op2b = self.op[op2b].next;
            }
            let reverse2 = self.op[op2b].pt.y > off.y;
            if reverse1 == reverse2 {
                return false;
            }
            if reverse1 {
                op1b = self.dup_out_pt(op1, false);
                op2b = self.dup_out_pt(op2, true);
                self.op[op1].prev = op2;
                self.op[op2].next = op1;
                self.op[op1b].next = op2b;
                self.op[op2b].prev = op1b;
            } else {
                op1b = self.dup_out_pt(op1, true);
                op2b = self.dup_out_pt(op2, false);
                self.op[op1].next = op2;
                self.op[op2].prev = op1;
                self.op[op1b].prev = op2b;
                self.op[op2b].next = op1b;
            }
            self.joins[ji].out_pt1 = op1;
            self.joins[ji].out_pt2 = op1b;
            true
        } else if is_horizontal {
            let mut op1b = op1;
            while self.op[self.op[op1].prev].pt.y == self.op[op1].pt.y && self.op[op1].prev != op1b && self.op[op1].prev != op2 {
                op1 = self.op[op1].prev;
            }
            while self.op[self.op[op1b].next].pt.y == self.op[op1b].pt.y && self.op[op1b].next != op1 && self.op[op1b].next != op2 {
                op1b = self.op[op1b].next;
            }
            if self.op[op1b].next == op1 || self.op[op1b].next == op2 {
                return false;
            }
            let mut op2b = op2;
            while self.op[self.op[op2].prev].pt.y == self.op[op2].pt.y && self.op[op2].prev != op2b && self.op[op2].prev != op1b {
                op2 = self.op[op2].prev;
            }
            while self.op[self.op[op2b].next].pt.y == self.op[op2b].pt.y && self.op[op2b].next != op2 && self.op[op2b].next != op1 {
                op2b = self.op[op2b].next;
            }
            if self.op[op2b].next == op2 || self.op[op2b].next == op1 {
                return false;
            }
            let (p1, p1b, p2, p2b) = (self.op[op1].pt, self.op[op1b].pt, self.op[op2].pt, self.op[op2b].pt);
            let (ok, left, right) = Self::get_overlap(p1.x, p1b.x, p2.x, p2b.x);
            if !ok {
                return false;
            }
            let (p, discard_left_side) = if p1.x >= left && p1.x <= right {
                (p1, p1.x > p1b.x)
            } else if p2.x >= left && p2.x <= right {
                (p2, p2.x > p2b.x)
            } else if p1b.x >= left && p1b.x <= right {
                (p1b, p1b.x > p1.x)
            } else {
                (p2b, p2b.x > p2.x)
            };
            self.joins[ji].out_pt1 = op1;
            self.joins[ji].out_pt2 = op2;
            self.join_horz(op1, op1b, op2, op2b, p, discard_left_side)
        } else {
            let mut op1b = self.op[op1].next;
            while self.op[op1b].pt == self.op[op1].pt && op1b != op1 {
                op1b = self.op[op1b].next;
            }
            let reverse1 = self.op[op1b].pt.y > self.op[op1].pt.y || !slopes_eq4(self.op[op1].pt, self.op[op1b].pt, off);
            if reverse1 {
                op1b = self.op[op1].prev;
                while self.op[op1b].pt == self.op[op1].pt && op1b != op1 {
                    op1b = self.op[op1b].prev;
                }
                if self.op[op1b].pt.y > self.op[op1].pt.y || !slopes_eq4(self.op[op1].pt, self.op[op1b].pt, off) {
                    return false;
                }
            }
            let mut op2b = self.op[op2].next;
            while self.op[op2b].pt == self.op[op2].pt && op2b != op2 {
                op2b = self.op[op2b].next;
            }
            let reverse2 = self.op[op2b].pt.y > self.op[op2].pt.y || !slopes_eq4(self.op[op2].pt, self.op[op2b].pt, off);
            if reverse2 {
                op2b = self.op[op2].prev;
                while self.op[op2b].pt == self.op[op2].pt && op2b != op2 {
                    op2b = self.op[op2b].prev;
                }
                if self.op[op2b].pt.y > self.op[op2].pt.y || !slopes_eq4(self.op[op2].pt, self.op[op2b].pt, off) {
                    return false;
                }
            }
            if op1b == op1 || op2b == op2 || op1b == op2b || (or1 == or2 && reverse1 == reverse2) {
                return false;
            }
            if reverse1 {
                op1b = self.dup_out_pt(op1, false);
                op2b = self.dup_out_pt(op2, true);
                self.op[op1].prev = op2;
                self.op[op2].next = op1;
                self.op[op1b].next = op2b;
                self.op[op2b].prev = op1b;
            } else {
                op1b = self.dup_out_pt(op1, true);
                op2b = self.dup_out_pt(op2, false);
                self.op[op1].next = op2;
                self.op[op2].prev = op1;
                self.op[op1b].prev = op2b;
                self.op[op2b].next = op1b;
            }
            self.joins[ji].out_pt1 = op1;
            self.joins[ji].out_pt2 = op1b;
            true
        }
    }
    fn point_in_polygon(&self, p: Pt, mut op: usize) -> i32 {
        let mut result = 0;
        let start = op;
        let (ptx, pty) = (p.x, p.y);
        let (mut p0x, mut p0y) = (self.op[op].pt.x, self.op[op].pt.y);
        loop {
            op = self.op[op].next;
            let (p1x, p1y) = (self.op[op].pt.x, self.op[op].pt.y);
            if p1y == pty && (p1x == ptx || (p0y == pty && ((p1x > ptx) == (p0x < ptx)))) {
                return -1;
            }
            if (p0y < pty) != (p1y < pty) {
                if p0x >= ptx {
                    if p1x > ptx {
                        result = 1 - result;
                    } else {
                        let d = (p0x - ptx) * (p1y - pty) - (p1x - ptx) * (p0y - pty);
                        if d == 0.0 {
                            return -1;
                        }
                        if (d > 0.0) == (p1y > p0y) {
                            result = 1 - result;
                        }
                    }
                } else if p1x > ptx {
                    let d = (p0x - ptx) * (p1y - pty) - (p1x - ptx) * (p0y - pty);
                    if d == 0.0 {
                        return -1;
                    }
                    if (d > 0.0) == (p1y > p0y) {
                        result = 1 - result;
                    }
                }
            }
            p0x = p1x;
            p0y = p1y;
            if start == op {
                break;
            }
        }
        result
    }
    fn poly2_contains_poly1(&self, op1: usize, op2: usize) -> bool {
        let mut op = op1;
        loop {
            let res = self.point_in_polygon(self.op[op].pt, op2);
            if res >= 0 {
                return res > 0;
            }
            op = self.op[op].next;
            if op == op1 {
                break;
            }
        }
        true
    }
    fn parse_first_left(&self, mut fl: usize) -> usize {
        while fl != NIL && self.outs[fl].pts == NIL {
            fl = self.outs[fl].first_left;
        }
        fl
    }
    fn fixup_first_lefts1(&mut self, old: usize, new: usize) {
        for i in 0..self.outs.len() {
            let fl = self.parse_first_left(self.outs[i].first_left);
            if self.outs[i].pts != NIL && fl == old && self.poly2_contains_poly1(self.outs[i].pts, self.outs[new].pts) {
                self.outs[i].first_left = new;
            }
        }
    }
    fn fixup_first_lefts2(&mut self, inner: usize, outer: usize) {
        let orfl = self.outs[outer].first_left;
        for i in 0..self.outs.len() {
            if self.outs[i].pts == NIL || i == outer || i == inner {
                continue;
            }
            let fl = self.parse_first_left(self.outs[i].first_left);
            if fl != orfl && fl != inner && fl != outer {
                continue;
            }
            if self.poly2_contains_poly1(self.outs[i].pts, self.outs[inner].pts) {
                self.outs[i].first_left = inner;
            } else if self.poly2_contains_poly1(self.outs[i].pts, self.outs[outer].pts) {
                self.outs[i].first_left = outer;
            } else if self.outs[i].first_left == inner || self.outs[i].first_left == outer {
                self.outs[i].first_left = orfl;
            }
        }
    }
    fn fixup_first_lefts3(&mut self, old: usize, new: usize) {
        for i in 0..self.outs.len() {
            let fl = self.parse_first_left(self.outs[i].first_left);
            if self.outs[i].pts != NIL && fl == old {
                self.outs[i].first_left = new;
            }
        }
    }
    fn join_common_edges(&mut self) {
        for i in 0..self.joins.len() {
            let j = self.joins[i];
            let or1 = self.get_out_rec(self.op[j.out_pt1].idx);
            let mut or2 = self.get_out_rec(self.op[j.out_pt2].idx);
            if self.outs[or1].pts == NIL || self.outs[or2].pts == NIL {
                continue;
            }
            if self.outs[or1].is_open || self.outs[or2].is_open {
                continue;
            }
            let hole_state_rec = if or1 == or2 {
                or1
            } else if self.out_rec1_right_of_out_rec2(or1, or2) {
                or2
            } else if self.out_rec1_right_of_out_rec2(or2, or1) {
                or1
            } else {
                self.get_lowermost_rec(or1, or2)
            };
            if !self.join_points(i, or1, or2) {
                continue;
            }
            if or1 == or2 {
                self.outs[or1].pts = self.joins[i].out_pt1;
                self.outs[or1].bottom_pt = NIL;
                or2 = self.create_out_rec();
                self.outs[or2].pts = self.joins[i].out_pt2;
                self.update_out_pt_idxs(or2);
                if self.poly2_contains_poly1(self.outs[or2].pts, self.outs[or1].pts) {
                    self.outs[or2].is_hole = !self.outs[or1].is_hole;
                    self.outs[or2].first_left = or1;
                    if self.using_tree {
                        self.fixup_first_lefts2(or2, or1);
                    }
                    if (self.outs[or2].is_hole ^ self.reverse_solution) == (self.area(self.outs[or2].pts) > 0.0) {
                        self.reverse_poly_pt_links(self.outs[or2].pts);
                    }
                } else if self.poly2_contains_poly1(self.outs[or1].pts, self.outs[or2].pts) {
                    self.outs[or2].is_hole = self.outs[or1].is_hole;
                    self.outs[or1].is_hole = !self.outs[or2].is_hole;
                    self.outs[or2].first_left = self.outs[or1].first_left;
                    self.outs[or1].first_left = or2;
                    if self.using_tree {
                        self.fixup_first_lefts2(or1, or2);
                    }
                    if (self.outs[or1].is_hole ^ self.reverse_solution) == (self.area(self.outs[or1].pts) > 0.0) {
                        self.reverse_poly_pt_links(self.outs[or1].pts);
                    }
                } else {
                    self.outs[or2].is_hole = self.outs[or1].is_hole;
                    self.outs[or2].first_left = self.outs[or1].first_left;
                    if self.using_tree {
                        self.fixup_first_lefts1(or1, or2);
                    }
                }
            } else {
                self.outs[or2].pts = NIL;
                self.outs[or2].bottom_pt = NIL;
                self.outs[or2].idx = self.outs[or1].idx;
                self.outs[or1].is_hole = self.outs[hole_state_rec].is_hole;
                if hole_state_rec == or2 {
                    self.outs[or1].first_left = self.outs[or2].first_left;
                }
                self.outs[or2].first_left = or1;
                if self.using_tree {
                    self.fixup_first_lefts3(or2, or1);
                }
            }
        }
    }
    fn update_out_pt_idxs(&mut self, or: usize) {
        let start = self.outs[or].pts;
        let idx = self.outs[or].idx;
        let mut op = start;
        loop {
            self.op[op].idx = idx;
            op = self.op[op].prev;
            if op == start {
                break;
            }
        }
    }
    fn do_simple_polygons(&mut self) {
        let mut i = 0;
        while i < self.outs.len() {
            let or = i;
            i += 1;
            let mut op = self.outs[or].pts;
            if op == NIL || self.outs[or].is_open {
                continue;
            }
            loop {
                let mut op2 = self.op[op].next;
                while op2 != self.outs[or].pts {
                    if self.op[op].pt == self.op[op2].pt && self.op[op2].next != op && self.op[op2].prev != op {
                        let op3 = self.op[op].prev;
                        let op4 = self.op[op2].prev;
                        self.op[op].prev = op4;
                        self.op[op4].next = op;
                        self.op[op2].prev = op3;
                        self.op[op3].next = op2;
                        self.outs[or].pts = op;
                        let or2 = self.create_out_rec();
                        self.outs[or2].pts = op2;
                        self.update_out_pt_idxs(or2);
                        if self.poly2_contains_poly1(self.outs[or2].pts, self.outs[or].pts) {
                            self.outs[or2].is_hole = !self.outs[or].is_hole;
                            self.outs[or2].first_left = or;
                            if self.using_tree {
                                self.fixup_first_lefts2(or2, or);
                            }
                        } else if self.poly2_contains_poly1(self.outs[or].pts, self.outs[or2].pts) {
                            self.outs[or2].is_hole = self.outs[or].is_hole;
                            self.outs[or].is_hole = !self.outs[or2].is_hole;
                            self.outs[or2].first_left = self.outs[or].first_left;
                            self.outs[or].first_left = or2;
                            if self.using_tree {
                                self.fixup_first_lefts2(or, or2);
                            }
                        } else {
                            self.outs[or2].is_hole = self.outs[or].is_hole;
                            self.outs[or2].first_left = self.outs[or].first_left;
                            if self.using_tree {
                                self.fixup_first_lefts1(or, or2);
                            }
                        }
                        op2 = op;
                    }
                    op2 = self.op[op2].next;
                }
                op = self.op[op].next;
                if op == self.outs[or].pts {
                    break;
                }
            }
        }
    }
    /// Clipper.prototype.Area (an output ring)
    fn area(&self, op: usize) -> f64 {
        if op == NIL {
            return 0.0;
        }
        let first = op;
        let mut op = op;
        let mut a = 0.0;
        loop {
            let pv = self.op[self.op[op].prev].pt;
            let pc = self.op[op].pt;
            a += (pv.x + pc.x) * (pv.y - pc.y);
            op = self.op[op].next;
            if op == first {
                break;
            }
        }
        a * 0.5
    }
}

// ---------- CleanPolygon ----------

fn distance_from_line_sqrd(p: Pt, l1: Pt, l2: Pt) -> f64 {
    let a = l1.y - l2.y;
    let b = l2.x - l1.x;
    let mut c = a * l1.x + b * l1.y;
    c = a * p.x + b * p.y - c;
    (c * c) / (a * a + b * b)
}
fn slopes_near_collinear(p1: Pt, p2: Pt, p3: Pt, dist_sqrd: f64) -> bool {
    if (p1.x - p2.x).abs() > (p1.y - p2.y).abs() {
        if (p1.x > p2.x) == (p1.x < p3.x) {
            distance_from_line_sqrd(p1, p2, p3) < dist_sqrd
        } else if (p2.x > p1.x) == (p2.x < p3.x) {
            distance_from_line_sqrd(p2, p1, p3) < dist_sqrd
        } else {
            distance_from_line_sqrd(p3, p1, p2) < dist_sqrd
        }
    } else if (p1.y > p2.y) == (p1.y < p3.y) {
        distance_from_line_sqrd(p1, p2, p3) < dist_sqrd
    } else if (p2.y > p1.y) == (p2.y < p3.y) {
        distance_from_line_sqrd(p2, p1, p3) < dist_sqrd
    } else {
        distance_from_line_sqrd(p3, p1, p2) < dist_sqrd
    }
}
fn points_are_close(p1: Pt, p2: Pt, dist_sqrd: f64) -> bool {
    let dx = p1.x - p2.x;
    let dy = p1.y - p2.y;
    dx * dx + dy * dy <= dist_sqrd
}

/// ClipperLib.Clipper.CleanPolygon(path, distance)
pub fn clean_polygon(path: &[IntPoint], distance: f64) -> Path {
    let mut cnt = path.len();
    if cnt == 0 {
        return vec![];
    }
    /* outPts: point, next, prev, idx */
    let mut o: Vec<(Pt, usize, usize, u8)> = (0..cnt).map(|i| (to_pt(path[i]), (i + 1) % cnt, (i + cnt - 1) % cnt, 0)).collect();
    let exclude = |o: &mut Vec<(Pt, usize, usize, u8)>, op: usize| -> usize {
        let r = o[op].2;
        let n = o[op].1;
        o[r].1 = n;
        o[n].2 = r;
        o[r].3 = 0;
        r
    };
    let dist_sqrd = distance * distance;
    let mut op = 0;
    while o[op].3 == 0 && o[op].1 != o[op].2 {
        let (p, n, pv) = (o[op].0, o[op].1, o[op].2);
        if points_are_close(p, o[pv].0, dist_sqrd) {
            op = exclude(&mut o, op);
            cnt -= 1;
        } else if points_are_close(o[pv].0, o[n].0, dist_sqrd) {
            exclude(&mut o, n);
            op = exclude(&mut o, op);
            cnt -= 2;
        } else if slopes_near_collinear(o[pv].0, p, o[n].0, dist_sqrd) {
            op = exclude(&mut o, op);
            cnt -= 1;
        } else {
            o[op].3 = 1;
            op = n;
        }
    }
    if cnt < 3 {
        cnt = 0;
    }
    let mut out = Vec::with_capacity(cnt);
    for _ in 0..cnt {
        out.push(to_ip(o[op].0));
        op = o[op].1;
    }
    out
}

// ---------- ClipperOffset ----------

const TWO_PI: f64 = 6.28318530717959;
const DEF_ARC_TOLERANCE: f64 = 0.25;

struct ONode {
    poly: Vec<Pt>,
    join: JoinType,
    end: EndType,
}

/// ClipperLib.ClipperOffset: add paths, then execute once (cad.ts's trigonometry in place of Math's)
pub struct ClipperOffset {
    nodes: Vec<ONode>,
    /// m_lowest: (node index or -1, point index)
    lowest: (i64, usize),
    miter_limit: f64,
    arc_tolerance: f64,
    dest_polys: Vec<Vec<Pt>>,
    dest: Vec<Pt>,
    normals: Vec<Pt>,
    delta: f64,
    sin_a: f64,
    sin: f64,
    cos: f64,
    miter_lim: f64,
    steps_per_rad: f64,
}

impl ClipperOffset {
    /// new ClipperLib.ClipperOffset(miterLimit, arcTolerance)
    pub fn new(miter_limit: f64, arc_tolerance: f64) -> Self {
        ClipperOffset {
            nodes: vec![],
            lowest: (-1, 0),
            miter_limit,
            arc_tolerance,
            dest_polys: vec![],
            dest: vec![],
            normals: vec![],
            delta: 0.0,
            sin_a: 0.0,
            sin: 0.0,
            cos: 0.0,
            miter_lim: 0.0,
            steps_per_rad: 0.0,
        }
    }
    /// ClipperOffset.AddPath(path, joinType, endType)
    pub fn add_path(&mut self, path: &[IntPoint], join: JoinType, end: EndType) {
        let path: Vec<Pt> = path.iter().map(|&p| to_pt(p)).collect();
        let mut high_i = path.len() as isize - 1;
        if high_i < 0 {
            return;
        }
        if end == EndType::ClosedPolygon {
            while high_i > 0 && path[0] == path[high_i as usize] {
                high_i -= 1;
            }
        }
        let mut poly = vec![path[0]];
        let (mut j, mut k) = (0usize, 0usize);
        for &p in &path[1..=high_i as usize] {
            if poly[j] != p {
                j += 1;
                poly.push(p);
                if p.y > poly[k].y || (p.y == poly[k].y && p.x < poly[k].x) {
                    k = j;
                }
            }
        }
        if end == EndType::ClosedPolygon && j < 2 {
            return;
        }
        let pk = poly[k];
        self.nodes.push(ONode { poly, join, end });
        if end != EndType::ClosedPolygon {
            return;
        }
        let last = self.nodes.len() as i64 - 1;
        if self.lowest.0 < 0 {
            self.lowest = (last, k);
        } else {
            let ip = self.nodes[self.lowest.0 as usize].poly[self.lowest.1];
            if pk.y > ip.y || (pk.y == ip.y && pk.x < ip.x) {
                self.lowest = (last, k);
            }
        }
    }
    /// ClipperOffset.AddPaths(paths, joinType, endType)
    pub fn add_paths(&mut self, paths: &[Path], join: JoinType, end: EndType) {
        for p in paths {
            self.add_path(p, join, end);
        }
    }
    fn fix_orientations(&mut self) {
        if self.lowest.0 >= 0 && area_path(&self.nodes[self.lowest.0 as usize].poly) < 0.0 {
            for n in &mut self.nodes {
                if n.end == EndType::ClosedPolygon {
                    n.poly.reverse();
                }
            }
        }
    }
    fn unit_normal(p1: Pt, p2: Pt) -> Pt {
        let mut dx = p2.x - p1.x;
        let mut dy = p2.y - p1.y;
        if dx == 0.0 && dy == 0.0 {
            return pt(0.0, 0.0);
        }
        let f = 1.0 / (dx * dx + dy * dy).sqrt();
        dx *= f;
        dy *= f;
        pt(dy, -dx)
    }
    fn do_offset(&mut self, delta: f64) {
        self.dest_polys = vec![];
        self.delta = delta;
        if delta > -TOLERANCE && delta < TOLERANCE {
            for n in &self.nodes {
                if n.end == EndType::ClosedPolygon {
                    self.dest_polys.push(n.poly.clone());
                }
            }
            return;
        }
        self.miter_lim = if self.miter_limit > 2.0 { 2.0 / (self.miter_limit * self.miter_limit) } else { 0.5 };
        let y = if self.arc_tolerance <= 0.0 {
            DEF_ARC_TOLERANCE
        } else if self.arc_tolerance > delta.abs() * DEF_ARC_TOLERANCE {
            delta.abs() * DEF_ARC_TOLERANCE
        } else {
            self.arc_tolerance
        };
        let steps = 3.14159265358979 / dacos(1.0 - y / delta.abs());
        self.sin = dsin(TWO_PI / steps);
        self.cos = dcos(TWO_PI / steps);
        self.steps_per_rad = steps / TWO_PI;
        if delta < 0.0 {
            self.sin = -self.sin;
        }
        let nodes = std::mem::take(&mut self.nodes);
        for node in &nodes {
            let src = &node.poly;
            let len = src.len();
            if len == 0 || (delta <= 0.0 && (len < 3 || node.end != EndType::ClosedPolygon)) {
                continue;
            }
            self.dest = vec![];
            if len == 1 {
                /* jtRound: a circle */
                let (mut x, mut y) = (1.0f64, 0.0f64);
                let mut j = 1.0;
                while j <= steps {
                    self.dest.push(pt(round(src[0].x + x * delta), round(src[0].y + y * delta)));
                    let x2 = x;
                    x = x * self.cos - self.sin * y;
                    y = x2 * self.sin + y * self.cos;
                    j += 1.0;
                }
                self.dest_polys.push(std::mem::take(&mut self.dest));
                continue;
            }
            self.normals.clear();
            for j in 0..len - 1 {
                self.normals.push(Self::unit_normal(src[j], src[j + 1]));
            }
            if node.end == EndType::ClosedPolygon {
                self.normals.push(Self::unit_normal(src[len - 1], src[0]));
            } else {
                let n = self.normals[len - 2];
                self.normals.push(n);
            }
            if node.end == EndType::ClosedPolygon {
                let mut k = len - 1;
                for j in 0..len {
                    k = self.offset_point(src, j, k, node.join);
                }
                self.dest_polys.push(std::mem::take(&mut self.dest));
            } else {
                /* etOpenRound */
                let mut k = 0;
                for j in 1..len - 1 {
                    k = self.offset_point(src, j, k, node.join);
                }
                let j = len - 1;
                k = len - 2;
                self.sin_a = 0.0;
                self.normals[j] = pt(-self.normals[j].x, -self.normals[j].y);
                self.do_round(src, j, k);
                for j in (1..len).rev() {
                    self.normals[j] = pt(-self.normals[j - 1].x, -self.normals[j - 1].y);
                }
                self.normals[0] = pt(-self.normals[1].x, -self.normals[1].y);
                k = len - 1;
                for j in (1..k).rev() {
                    k = self.offset_point(src, j, k, node.join);
                }
                self.sin_a = 0.0;
                self.do_round(src, 0, 1);
                self.dest_polys.push(std::mem::take(&mut self.dest));
            }
        }
        self.nodes = nodes;
    }
    fn offset_point(&mut self, src: &[Pt], j: usize, k: usize, join: JoinType) -> usize {
        let (nj, nk) = (self.normals[j], self.normals[k]);
        self.sin_a = nk.x * nj.y - nj.x * nk.y;
        if (self.sin_a * self.delta).abs() < 1.0 {
            let cos_a = nk.x * nj.x + nj.y * nk.y;
            if cos_a > 0.0 {
                self.dest.push(pt(round(src[j].x + nk.x * self.delta), round(src[j].y + nk.y * self.delta)));
                return k;
            }
        } else if self.sin_a > 1.0 {
            self.sin_a = 1.0;
        } else if self.sin_a < -1.0 {
            self.sin_a = -1.0;
        }
        if self.sin_a * self.delta < 0.0 {
            self.dest.push(pt(round(src[j].x + nk.x * self.delta), round(src[j].y + nk.y * self.delta)));
            self.dest.push(src[j]);
            self.dest.push(pt(round(src[j].x + nj.x * self.delta), round(src[j].y + nj.y * self.delta)));
        } else {
            match join {
                JoinType::Round => self.do_round(src, j, k),
            }
        }
        j
    }
    fn do_round(&mut self, src: &[Pt], j: usize, k: usize) {
        let (nj, nk) = (self.normals[j], self.normals[k]);
        let a = datan2(self.sin_a, nk.x * nj.x + nk.y * nj.y);
        /* Math.max(Cast_Int32(Round(m_StepsPerRad * |a|)), 1) */
        let steps = (round(self.steps_per_rad * a.abs()) as i64 as i32).max(1);
        let (mut x, mut y) = (nk.x, nk.y);
        for _ in 0..steps {
            self.dest.push(pt(round(src[j].x + x * self.delta), round(src[j].y + y * self.delta)));
            let x2 = x;
            x = x * self.cos - self.sin * y;
            y = x2 * self.sin + y * self.cos;
        }
        self.dest.push(pt(round(src[j].x + nj.x * self.delta), round(src[j].y + nj.y * self.delta)));
    }
    /// ClipperOffset.Execute(PolyTree, delta), its trigonometry cad.ts's (detMath)
    pub fn execute(mut self, delta: f64) -> R<PolyTree> {
        self.fix_orientations();
        self.do_offset(delta);
        let mut c = Clipper::new(false);
        for p in &self.dest_polys {
            c.add_path_pts(p, PolyType::Subject, true)?;
        }
        if delta > 0.0 {
            return c.execute(ClipType::Union, PolyFillType::Positive, PolyFillType::Positive);
        }
        /* GetBounds of the offset paths, then a rectangle around them: its hole is the answer */
        let mut i = 0;
        let cnt = self.dest_polys.len();
        while i < cnt && self.dest_polys[i].is_empty() {
            i += 1;
        }
        let (mut left, mut top, mut right, mut bottom) = (0.0, 0.0, 0.0, 0.0);
        if i < cnt {
            left = self.dest_polys[i][0].x;
            right = left;
            top = self.dest_polys[i][0].y;
            bottom = top;
            for p in self.dest_polys[i..].iter().flatten() {
                if p.x < left {
                    left = p.x;
                } else if p.x > right {
                    right = p.x;
                }
                if p.y < top {
                    top = p.y;
                } else if p.y > bottom {
                    bottom = p.y;
                }
            }
        }
        let outer = [pt(left - 10.0, bottom + 10.0), pt(right + 10.0, bottom + 10.0), pt(right + 10.0, top - 10.0), pt(left - 10.0, top - 10.0)];
        c.add_path_pts(&outer, PolyType::Subject, true)?;
        c.reverse_solution = true;
        let mut t = c.execute_tree(ClipType::Union, PolyFillType::Negative, PolyFillType::Negative)?;
        if t.root.len() == 1 && !t.nodes[t.root[0]].childs.is_empty() {
            let outer = std::mem::take(&mut t.nodes[t.root[0]].childs);
            t.root = outer;
        } else {
            t.root.clear();
        }
        Ok(t.out())
    }
}

impl Clipper {
    /// AddPath for points already in clipper-lib's number form (the offset's own paths)
    fn add_path_pts(&mut self, path: &[Pt], poly_type: PolyType, closed: bool) -> R<bool> {
        let ip: Vec<IntPoint> = path.iter().map(|&p| to_ip(p)).collect();
        self.add_path(&ip, poly_type, closed)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    fn path_of(v: &Value) -> Path {
        v.as_array().unwrap().iter().map(|p| IntPoint::new(p[0].as_f64().unwrap(), p[1].as_f64().unwrap())).collect()
    }
    fn paths_of(v: &Value) -> Vec<Path> {
        v.as_array().map(|a| a.iter().map(path_of).collect()).unwrap_or_default()
    }
    fn path_json(p: &Path) -> Value {
        Value::Array(p.iter().map(|q| json!([crate::objects::jnum(q.x), crate::objects::jnum(q.y)])).collect())
    }
    /// the dump's answer shape: {tree, clean, open} (or {err})
    fn answer(t: R<PolyTree>) -> Value {
        let t = match t {
            Ok(t) => t,
            Err(e) => return json!({ "err": format!("{e:?}") }),
        };
        let mut clean = vec![];
        fn walk(n: &PolyNode, clean: &mut Vec<Value>) -> Value {
            let mut o = serde_json::Map::new();
            o.insert("c".into(), path_json(&n.contour));
            if n.is_open {
                o.insert("o".into(), json!(1));
            } else {
                clean.push(path_json(&clean_polygon(&n.contour, 1.5)));
            }
            o.insert("k".into(), Value::Array(n.childs.iter().map(|c| walk(c, clean)).collect()));
            Value::Object(o)
        }
        let tree: Vec<Value> = t.childs.iter().map(|c| walk(c, &mut clean)).collect();
        let open: Vec<Value> = open_paths_from_poly_tree(&t).iter().map(path_json).collect();
        json!({ "tree": tree, "clean": clean, "open": open })
    }
    fn short(v: &Value) -> String {
        let s = v.to_string();
        if s.len() > 400 {
            format!("{}...", &s[..400])
        } else {
            s
        }
    }
    fn run(case: &Value) -> Value {
        let k = case["k"].as_str().unwrap();
        let op = |s: &str| match s {
            "union" => ClipType::Union,
            "sub" => ClipType::Difference,
            "and" => ClipType::Intersection,
            _ => ClipType::Xor,
        };
        match k {
            "clip" => {
                let go = || -> R<PolyTree> {
                    let mut c = Clipper::new(true);
                    for r in paths_of(&case["subj"]) {
                        c.add_path(&r, PolyType::Subject, true)?;
                    }
                    for r in paths_of(&case["clip"]) {
                        c.add_path(&r, PolyType::Clip, true)?;
                    }
                    let f = if case["fill"] == "eo" { PolyFillType::EvenOdd } else { PolyFillType::NonZero };
                    c.execute(op(case["op"].as_str().unwrap()), f, f)
                };
                answer(go())
            }
            "lines" => {
                let go = || -> R<PolyTree> {
                    let mut c = Clipper::new(false);
                    for l in paths_of(&case["lines"]) {
                        c.add_path(&l, PolyType::Subject, false)?;
                    }
                    for r in paths_of(&case["rings"]) {
                        c.add_path(&r, PolyType::Clip, true)?;
                    }
                    c.execute(op(case["op"].as_str().unwrap()), PolyFillType::NonZero, PolyFillType::NonZero)
                };
                answer(go())
            }
            "offset" => {
                let mut co = ClipperOffset::new(2.0, 0.004 * 1024.0);
                let rings = paths_of(&case["rings"]);
                if !rings.is_empty() {
                    co.add_paths(&rings, JoinType::Round, EndType::ClosedPolygon);
                }
                for l in paths_of(&case["lines"]) {
                    co.add_path(&l, JoinType::Round, EndType::OpenRound);
                }
                let delta = f64::from_bits(u64::from_str_radix(case["dbits"].as_str().unwrap(), 16).unwrap());
                answer(co.execute(delta))
            }
            "trig" => {
                let b = |k: &str| f64::from_bits(u64::from_str_radix(case[k].as_str().unwrap(), 16).unwrap());
                let h = |v: f64| format!("{:016x}", v.to_bits());
                let (x, t) = (b("x"), b("t"));
                let steps = 3.14159265358979 / dacos(x);
                json!({ "acos": h(dacos(x)), "asin": h(dasin(x)), "tan": h(dtan(t)), "sin": h(dsin(TWO_PI / steps)), "cos": h(dcos(TWO_PI / steps)) })
            }
            _ => json!({ "out": path_json(&clean_polygon(&path_of(&case["path"]), 1.5)) }),
        }
    }

    #[test]
    fn clipper_dump() {
        let Ok(path) = std::env::var("TB_CLIPPER_DUMP") else { return };
        let text = std::fs::read_to_string(path).expect("dump");
        let (mut n, mut bad) = (0, 0);
        let mut kinds: std::collections::BTreeMap<String, (usize, usize)> = Default::default();
        for line in text.lines() {
            let case: Value = serde_json::from_str(line).unwrap();
            n += 1;
            let k = case["k"].as_str().unwrap().to_string();
            let got = run(&case);
            let want = if k == "clean" {
                json!({ "out": case["out"] })
            } else if k == "trig" {
                json!({ "acos": case["acos"], "asin": case["asin"], "tan": case["tan"], "sin": case["sin"], "cos": case["cos"] })
            } else if case.get("err").is_some() {
                json!({ "err": case["err"] })
            } else {
                json!({ "tree": case["tree"], "clean": case["clean"], "open": case["open"] })
            };
            /* an error matches an error (the messages are the JavaScript's own) */
            let same = if want.get("err").is_some() { got.get("err").is_some() } else { got == want };
            let tally = kinds.entry(k.clone()).or_default();
            tally.0 += 1;
            if !same {
                tally.1 += 1;
                if bad < 6 {
                    warn_line!("case {n} ({k}): Rust {} Node {}", short(&got), short(&want));
                }
                bad += 1;
            }
        }
        for (k, (all, b)) in &kinds {
            warn_line!("clipper dump {k}: {} of {all} the same", all - b);
        }
        warn_line!("clipper dump: {} of {n} cases the same", n - bad);
        assert_eq!(bad, 0);
    }
}
