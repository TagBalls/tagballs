// Ported from Box2D v3.2.0 (src/dynamic_tree.c, dynamic_tree.h, aabb.h, simd.h), MIT License, Copyright (c) 2023
// Erin Catto; the notice in full is floor/LICENSE-box2d.txt. Line numbers are this checkout's (the box's
// native/box2d/.cache/box2d), which differs from upstream v3.2.0's text: sibling pairs, a DFS-ordered sweep refit.
//! The broad phase's proxy tree, one per body type (broad_phase.c 25-40: static, kinematic, dynamic), as Box2D builds
//! and changes it, so that ray casts and overlap queries visit shapes in Box2D's order (a tie in sim.rs's hook cast is
//! broken by that order). Node layout as far as it decides behaviour: the box, flagIndex (leaf bit 31, moved bit 30,
//! the left child of a sibling pair or the proxy id), height (a leaf's shape index), parents by node, proxies with
//! their free list. Floats are compared as the C compares them (b2MinFloat/b2MaxFloat `a < b ? a : b`; the SSE2
//! _mm_min_ps/_mm_max_ps of b2UnionV give the same for finite input: the second operand on a tie).
//!
//! One source of truth for the boxes: the floor's shape fat box (`Shape::fat`) is the box every tree call is given,
//! at the same calls Box2D gives the tree `world->fatAABBs[shapeId]` (contact.rs's proxy hooks); `check_leaves` in the
//! tests compares each leaf with its shape's fat box.

use super::contact::Aabb;
use super::math::{max_f, min_f, mul_add};

/// b2MaxInt
#[inline(always)]
fn max_i(a: i32, b: i32) -> i32 {
    if a > b { a } else { b }
}

/// dynamic_tree.h 9-14
pub const STACK_SIZE: usize = 512;
pub const MOVED_NODE: u32 = 1 << 30;
pub const LEAF_NODE: u32 = 1 << 31;
pub const NODE_INDEX_MASK: u32 = 0xFFFF_FFFF & !(MOVED_NODE | LEAF_NODE);
pub const EMPTY_NODE: u32 = NODE_INDEX_MASK | LEAF_NODE;
pub const ROOT: i32 = 0;
const NULL: i32 = -1;

/// dynamic_tree.h 16-26 b2TreeNode (the padding word carries nothing)
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Node {
    pub aabb: Aabb,
    pub flag_index: u32,
    /// height for an internal node, the shape index for a leaf (the C union)
    pub height: i32,
}
/// dynamic_tree.h 28-34
#[derive(Clone, Copy, Debug, Default)]
pub struct Proxy {
    pub user_data: u64,
    pub category_bits: u64,
    pub node: i32,
    pub next: i32,
}

/// dynamic_tree.h 36-55 (the rebuild's scratch arrays are local here; only the spare node array's contents matter)
#[derive(Clone, Debug)]
pub struct Tree {
    pub nodes: Vec<Node>,
    pub parents: Vec<i32>,
    pub proxies: Vec<Proxy>,
    pub node_end: i32,
    pub pair_free_list: i32,
    pub proxy_count: i32,
    pub proxy_free_list: i32,
    pub dfs_ordered: bool,
    /// planted fault (tests): 1 the insertion's inherited cost wrong, 2 a rotation that never picks D or E
    pub fault: u32,
    /// how many times a planted fault changed a decision (tests: its first effective step)
    pub fault_hits: std::cell::Cell<u32>,
}

#[inline(always)]
pub fn is_leaf(n: &Node) -> bool {
    n.flag_index & LEAF_NODE == LEAF_NODE
}
#[inline(always)]
pub fn is_moved(n: &Node) -> bool {
    n.flag_index & MOVED_NODE == MOVED_NODE
}
#[inline(always)]
fn is_empty(n: &Node) -> bool {
    n.flag_index == EMPTY_NODE
}
#[inline(always)]
pub fn left_child(n: &Node) -> i32 {
    (n.flag_index & NODE_INDEX_MASK) as i32
}
#[inline(always)]
pub fn proxy_id(n: &Node) -> i32 {
    (n.flag_index & NODE_INDEX_MASK) as i32
}
/// dynamic_tree.h b2GetRootPair
#[inline(always)]
fn root_pair(nodes: &[Node]) -> i32 {
    let root = &nodes[ROOT as usize];
    if is_leaf(root) { ROOT } else { left_child(root) }
}
/// dynamic_tree.h b2MakeEmptyNode
pub fn empty_node() -> Node {
    Node {
        aabb: Aabb { lx: f32::INFINITY, ly: f32::INFINITY, ux: f32::NEG_INFINITY, uy: f32::NEG_INFINITY },
        flag_index: EMPTY_NODE,
        height: 0,
    }
}

/// aabb.h 13-18
#[inline(always)]
pub fn perimeter(a: &Aabb) -> f32 {
    let wx = a.ux - a.lx;
    let wy = a.uy - a.ly;
    2.0 * (wx + wy)
}
/// math_functions.h 688-696 b2AABB_Union (simd.h b2UnionV: the same result)
#[inline(always)]
pub fn union(a: &Aabb, b: &Aabb) -> Aabb {
    Aabb { lx: min_f(a.lx, b.lx), ly: min_f(a.ly, b.ly), ux: max_f(a.ux, b.ux), uy: max_f(a.uy, b.uy) }
}
/// aabb.h 22-50 b2EnlargeAABB
fn enlarge_aabb(a: &mut Aabb, b: &Aabb) -> bool {
    let mut changed = false;
    if b.lx < a.lx {
        a.lx = b.lx;
        changed = true;
    }
    if b.ly < a.ly {
        a.ly = b.ly;
        changed = true;
    }
    if a.ux < b.ux {
        a.ux = b.ux;
        changed = true;
    }
    if a.uy < b.uy {
        a.uy = b.uy;
        changed = true;
    }
    changed
}
/// math_functions.h 672-677
#[inline(always)]
pub fn center(a: &Aabb) -> (f32, f32) {
    (0.5 * (a.lx + a.ux), 0.5 * (a.ly + a.uy))
}
/// simd.h b2OverlapNode (SSE2 134-147, scalar 245-250: the same four compares)
#[inline(always)]
pub fn overlap_node(a: &Aabb, n: &Node) -> bool {
    let b = &n.aabb;
    a.lx <= b.ux && a.ly <= b.uy && b.lx <= a.ux && b.ly <= a.uy
}
/// 191-194
#[inline(always)]
fn node_height(n: &Node) -> i32 {
    if is_leaf(n) { 0 } else { n.height }
}
/// 197-207
fn make_internal(nodes: &[Node], pair: i32) -> Node {
    let c1 = &nodes[pair as usize];
    let c2 = &nodes[pair as usize + 1];
    Node {
        aabb: union(&c1.aabb, &c2.aabb),
        flag_index: pair as u32 | ((c1.flag_index | c2.flag_index) & MOVED_NODE),
        height: 1 + max_i(node_height(c1), node_height(c2)),
    }
}
/// 209-216
fn make_leaf(aabb: Aabb, proxy_id: i32, user_data: u64, moved: bool) -> Node {
    Node { aabb, flag_index: proxy_id as u32 | LEAF_NODE | if moved { MOVED_NODE } else { 0 }, height: user_data as u32 as i32 }
}
/// 235-239
fn is_node_ordered(nodes: &[Node], i: i32) -> bool {
    let n = &nodes[i as usize];
    is_leaf(n) || i < left_child(n)
}

impl Tree {
    /// 65-109 b2CreateDynamicTreeInternal
    pub fn new(proxy_capacity: i32) -> Tree {
        let capacity = max_i(proxy_capacity, 16);
        let node_capacity = 2 * capacity;
        let mut t = Tree {
            nodes: vec![Node { aabb: Aabb::default(), flag_index: 0, height: 0 }; node_capacity as usize],
            parents: vec![0; node_capacity as usize],
            proxies: vec![Proxy::default(); capacity as usize],
            node_end: 2,
            pair_free_list: NULL,
            proxy_count: 0,
            proxy_free_list: 0,
            dfs_ordered: true,
            fault: 0,
            fault_hits: std::cell::Cell::new(0),
        };
        t.nodes[0] = empty_node();
        t.nodes[1] = empty_node();
        t.parents[0] = NULL;
        t.parents[1] = NULL;
        for i in 0..capacity as usize - 1 {
            t.proxies[i].node = NULL;
            t.proxies[i].next = i as i32 + 1;
        }
        t.proxies[capacity as usize - 1].node = NULL;
        t.proxies[capacity as usize - 1].next = NULL;
        t
    }
    /// 25-53 b2AllocateSiblingPair (the spare is dropped on growth in C; here it is made at each rebuild)
    fn allocate_pair(&mut self) -> i32 {
        if self.pair_free_list != NULL {
            let pair = self.pair_free_list;
            self.pair_free_list = self.parents[pair as usize];
            return pair;
        }
        if self.node_end + 2 > self.nodes.len() as i32 {
            let old = self.nodes.len();
            let mut new = old + (old >> 1);
            new += new & 1;
            self.nodes.resize(new, Node { aabb: Aabb::default(), flag_index: 0, height: 0 });
            self.parents.resize(new, 0);
        }
        let pair = self.node_end;
        self.node_end += 2;
        pair
    }
    /// 55-63 b2FreePair
    fn free_pair(&mut self, pair: i32) {
        debug_assert!(pair & 1 == 0 && 2 <= pair && pair < self.node_end);
        self.nodes[pair as usize] = empty_node();
        self.nodes[pair as usize + 1] = empty_node();
        self.parents[pair as usize] = self.pair_free_list;
        self.parents[pair as usize + 1] = NULL;
        self.pair_free_list = pair;
    }
    /// 145-178 b2AllocateProxy
    fn allocate_proxy(&mut self) -> i32 {
        if self.proxy_free_list == NULL {
            let old = self.proxies.len();
            let new = old + max_i((old >> 1) as i32, 1) as usize;
            self.proxies.resize(new, Proxy::default());
            for i in old..new - 1 {
                self.proxies[i].node = NULL;
                self.proxies[i].next = i as i32 + 1;
            }
            self.proxies[new - 1].node = NULL;
            self.proxies[new - 1].next = NULL;
            self.proxy_free_list = old as i32;
        }
        let id = self.proxy_free_list;
        self.proxy_free_list = self.proxies[id as usize].next;
        self.proxies[id as usize] = Proxy { user_data: 0, category_bits: 0, node: NULL, next: NULL };
        self.proxy_count += 1;
        id
    }
    /// 181-189 b2FreeProxy
    fn free_proxy(&mut self, id: i32) {
        self.proxies[id as usize].node = NULL;
        self.proxies[id as usize].next = self.proxy_free_list;
        self.proxy_free_list = id;
        self.proxy_count -= 1;
    }
    /// 219-232 b2LinkChildren
    fn link_children(&mut self, i: i32) {
        let n = self.nodes[i as usize];
        if is_leaf(&n) {
            self.proxies[proxy_id(&n) as usize].node = i;
        } else {
            let pair = left_child(&n) as usize;
            self.parents[pair] = i;
            self.parents[pair + 1] = i;
        }
    }
    /// 258-395 b2FindBestSibling
    /// (`faulty`: planted fault 1, the inherited cost without the node's own area taken off)
    fn find_best_sibling(&self, box_d: &Aabb, faulty: bool) -> i32 {
        let center_d = center(box_d);
        let area_d = perimeter(box_d);
        let nodes = &self.nodes;
        let mut node_index = ROOT;
        if is_leaf(&nodes[node_index as usize]) {
            return node_index;
        }
        let root_box = nodes[node_index as usize].aabb;
        let mut area_base = perimeter(&root_box);
        let mut direct_cost = perimeter(&union(&root_box, box_d));
        let mut inherited_cost = 0.0f32;
        let mut best_sibling = node_index;
        let mut best_cost = direct_cost;
        loop {
            let child1 = left_child(&nodes[node_index as usize]);
            let child2 = child1 + 1;
            let cost = direct_cost + inherited_cost;
            if cost < best_cost {
                best_sibling = node_index;
                best_cost = cost;
            }
            inherited_cost += if faulty { direct_cost } else { direct_cost - area_base };
            let leaf1 = is_leaf(&nodes[child1 as usize]);
            let leaf2 = is_leaf(&nodes[child2 as usize]);

            let mut lower_cost1 = f32::MAX;
            let box1 = nodes[child1 as usize].aabb;
            let direct_cost1 = perimeter(&union(&box1, box_d));
            let mut area1 = 0.0f32;
            if leaf1 {
                let cost1 = direct_cost1 + inherited_cost;
                if cost1 < best_cost {
                    best_sibling = child1;
                    best_cost = cost1;
                }
            } else {
                area1 = perimeter(&box1);
                lower_cost1 = inherited_cost + direct_cost1 + min_f(area_d - area1, 0.0);
            }

            let mut lower_cost2 = f32::MAX;
            let box2 = nodes[child2 as usize].aabb;
            let direct_cost2 = perimeter(&union(&box2, box_d));
            let mut area2 = 0.0f32;
            if leaf2 {
                let cost2 = direct_cost2 + inherited_cost;
                if cost2 < best_cost {
                    best_sibling = child2;
                    best_cost = cost2;
                }
            } else {
                area2 = perimeter(&box2);
                lower_cost2 = inherited_cost + direct_cost2 + min_f(area_d - area2, 0.0);
            }

            if leaf1 && leaf2 {
                break;
            }
            if best_cost <= lower_cost1 && best_cost <= lower_cost2 {
                break;
            }
            if lower_cost1 == lower_cost2 && !leaf1 {
                // 373-376: b2Sub then b2LengthSquared
                let c1 = center(&box1);
                let c2 = center(&box2);
                let d1 = (c1.0 - center_d.0, c1.1 - center_d.1);
                let d2 = (c2.0 - center_d.0, c2.1 - center_d.1);
                lower_cost1 = d1.0 * d1.0 + d1.1 * d1.1;
                lower_cost2 = d2.0 * d2.0 + d2.1 * d2.1;
            }
            // planted fault 1: the descent's tie goes to child 1
            if lower_cost1 < lower_cost2 && !leaf1 {
                node_index = child1;
                area_base = area1;
                direct_cost = direct_cost1;
            } else {
                node_index = child2;
                area_base = area2;
                direct_cost = direct_cost2;
            }
        }
        best_sibling
    }
    /// 400-415 b2SwapNodes
    fn swap_nodes(&mut self, i_down: i32, i_up: i32) {
        self.nodes.swap(i_down as usize, i_up as usize);
        self.link_children(i_down);
        self.link_children(i_up);
        if !is_node_ordered(&self.nodes, i_down) || !is_node_ordered(&self.nodes, i_up) {
            self.dfs_ordered = false;
        }
        let i_c = i_down ^ 1;
        let lc = left_child(&self.nodes[i_c as usize]);
        self.nodes[i_c as usize] = make_internal(&self.nodes, lc);
    }
    /// 419-497 b2RotateNodes
    fn rotate_nodes(&mut self, i_a: i32) {
        let nodes = &self.nodes;
        let a = &nodes[i_a as usize];
        debug_assert!(!is_leaf(a));
        let i_b = left_child(a);
        let i_c = i_b + 1;
        let b = &nodes[i_b as usize];
        let c = &nodes[i_c as usize];
        let leaf_b = is_leaf(b);
        let leaf_c = is_leaf(c);
        if leaf_b && leaf_c {
            return;
        }
        let mut best_down = NULL;
        let mut best_up = NULL;
        let mut best_delta = 0.0f32;
        if !leaf_c {
            let i_f = left_child(c);
            let i_g = i_f + 1;
            let area_c = perimeter(&c.aabb);
            let delta_bf = perimeter(&union(&b.aabb, &nodes[i_g as usize].aabb)) - area_c;
            if delta_bf < best_delta {
                best_down = i_b;
                best_up = i_f;
                best_delta = delta_bf;
            }
            let delta_bg = perimeter(&union(&b.aabb, &nodes[i_f as usize].aabb)) - area_c;
            if delta_bg < best_delta {
                best_down = i_b;
                best_up = i_g;
                best_delta = delta_bg;
            }
        }
        let (keep_down, keep_up) = (best_down, best_up);
        if !leaf_b {
            let i_d = left_child(b);
            let i_e = i_d + 1;
            let area_b = perimeter(&b.aabb);
            let delta_cd = perimeter(&union(&c.aabb, &nodes[i_e as usize].aabb)) - area_b;
            if delta_cd < best_delta {
                best_down = i_c;
                best_up = i_d;
                best_delta = delta_cd;
            }
            let delta_ce = perimeter(&union(&c.aabb, &nodes[i_d as usize].aabb)) - area_b;
            if delta_ce < best_delta {
                best_down = i_c;
                best_up = i_e;
                best_delta = delta_ce;
            }
        }
        let _ = best_delta;
        // planted fault 2: C never swaps with D or E
        if self.fault == 2 && (best_down, best_up) != (keep_down, keep_up) {
            self.fault_hits.set(self.fault_hits.get() + 1);
            best_down = keep_down;
            best_up = keep_up;
        }
        if best_down != NULL {
            self.swap_nodes(best_down, best_up);
        }
    }
    /// 499-545 b2InsertLeaf
    fn insert_leaf(&mut self, aabb: Aabb, id: i32, moved: bool, should_rotate: bool) {
        let leaf = make_leaf(aabb, id, self.proxies[id as usize].user_data, moved);
        if is_empty(&self.nodes[ROOT as usize]) {
            self.nodes[ROOT as usize] = leaf;
            self.proxies[id as usize].node = ROOT;
            return;
        }
        let mut sibling = self.find_best_sibling(&aabb, false);
        if self.fault == 1 {
            let f = self.find_best_sibling(&aabb, true);
            if f != sibling {
                self.fault_hits.set(self.fault_hits.get() + 1);
                sibling = f;
            }
        }
        let pair = self.allocate_pair();
        self.nodes[pair as usize] = self.nodes[sibling as usize];
        self.nodes[pair as usize + 1] = leaf;
        self.parents[pair as usize] = sibling;
        self.parents[pair as usize + 1] = sibling;
        self.link_children(pair);
        self.proxies[id as usize].node = pair + 1;
        self.nodes[sibling as usize] = make_internal(&self.nodes, pair);
        if !is_node_ordered(&self.nodes, sibling) || !is_node_ordered(&self.nodes, pair) {
            self.dfs_ordered = false;
        }
        let mut index = sibling;
        while index != NULL {
            if should_rotate {
                self.rotate_nodes(index);
            }
            let lc = left_child(&self.nodes[index as usize]);
            self.nodes[index as usize] = make_internal(&self.nodes, lc);
            index = self.parents[index as usize];
        }
    }
    /// 547-576 b2RemoveLeaf
    fn remove_leaf(&mut self, id: i32) {
        let leaf = self.proxies[id as usize].node;
        debug_assert!(0 <= leaf && leaf < self.node_end && is_leaf(&self.nodes[leaf as usize]));
        if leaf == ROOT {
            self.nodes[ROOT as usize] = empty_node();
            return;
        }
        let parent = self.parents[leaf as usize];
        self.nodes[parent as usize] = self.nodes[(leaf ^ 1) as usize];
        self.link_children(parent);
        self.free_pair(leaf & !1);
        let mut index = self.parents[parent as usize];
        while index != NULL {
            let lc = left_child(&self.nodes[index as usize]);
            self.nodes[index as usize] = make_internal(&self.nodes, lc);
            index = self.parents[index as usize];
        }
    }
    /// 580-595 b2CreateTreeProxyInternal
    pub fn create_proxy(&mut self, aabb: Aabb, category_bits: u64, user_data: u64, mark_moved: bool) -> i32 {
        let id = self.allocate_proxy();
        self.proxies[id as usize].category_bits = category_bits;
        self.proxies[id as usize].user_data = user_data;
        self.insert_leaf(aabb, id, mark_moved, true);
        id
    }
    /// 602-608 b2DestroyTreeProxy
    pub fn destroy_proxy(&mut self, id: i32) {
        self.remove_leaf(id);
        self.free_proxy(id);
    }
    /// 615-626 b2DynamicTree_MoveProxyInternal
    pub fn move_proxy(&mut self, id: i32, aabb: Aabb, mark_moved: bool) {
        self.remove_leaf(id);
        self.insert_leaf(aabb, id, mark_moved, false);
    }
    /// 633-683 b2DynamicTree_EnlargeProxy
    pub fn enlarge_proxy(&mut self, id: i32, aabb: Aabb) {
        let mut index = self.proxies[id as usize].node;
        debug_assert!(is_leaf(&self.nodes[index as usize]));
        {
            let node = &mut self.nodes[index as usize];
            node.aabb = aabb;
            node.flag_index |= MOVED_NODE;
        }
        index = self.parents[index as usize];
        while index != NULL {
            let node = &mut self.nodes[index as usize];
            let changed = enlarge_aabb(&mut node.aabb, &aabb);
            node.flag_index |= MOVED_NODE;
            index = self.parents[index as usize];
            if !changed {
                break;
            }
        }
        while index != NULL {
            let node = &mut self.nodes[index as usize];
            if node.flag_index & MOVED_NODE != 0 {
                break;
            }
            node.flag_index |= MOVED_NODE;
            index = self.parents[index as usize];
        }
    }
    /// 697-700
    pub fn height(&self) -> i32 {
        node_height(&self.nodes[ROOT as usize])
    }
    /// 876-880 b2DynamicTree_GetProxyBounds
    pub fn proxy_bounds(&self, id: i32) -> Aabb {
        self.nodes[self.proxies[id as usize].node as usize].aabb
    }
    /// dynamic_tree.h b2HasTreeMoved
    pub fn has_moved(&self) -> bool {
        is_moved(&self.nodes[ROOT as usize])
    }
    /// dynamic_tree.h b2NeedsRebuild
    pub fn needs_rebuild(&self) -> bool {
        is_moved(&self.nodes[ROOT as usize]) || !self.dfs_ordered
    }

    /// 884-944 b2DynamicTree_OverlapAABB: `cb(proxy id, user data)` returns false to stop this tree
    pub fn overlap_aabb(&self, aabb: &Aabb, mask_bits: u64, cb: &mut dyn FnMut(i32, u64) -> bool) {
        if self.proxy_count == 0 {
            return;
        }
        let nodes = &self.nodes;
        let mut stack: Vec<i32> = Vec::with_capacity(64);
        stack.push(root_pair(nodes));
        while let Some(pair) = stack.pop() {
            for i in 0..2 {
                let node = &nodes[(pair + i) as usize];
                if overlap_node(aabb, node) {
                    if is_leaf(node) {
                        let id = proxy_id(node);
                        let p = &self.proxies[id as usize];
                        if p.category_bits & mask_bits != 0 && !cb(id, p.user_data) {
                            return;
                        }
                    } else if stack.len() < STACK_SIZE - 1 {
                        stack.push(left_child(node));
                    }
                }
            }
        }
    }

    /// 1008-1145 b2DynamicTree_CastRay: `cb(max fraction, proxy id, user data)` returns the new clip (0 ends, -1
    /// skips, a value in (0, max] clips the rest of the ray)
    pub fn cast_ray(&self, origin: (f32, f32), translation: (f32, f32), max_fraction_in: f32, mask_bits: u64, cb: &mut dyn FnMut(f32, i32, u64) -> f32) {
        if self.proxy_count == 0 {
            return;
        }
        let p1 = super::math::v2(origin.0, origin.1);
        let d = super::math::v2(translation.0, translation.1);
        let r = super::polygon::normalize(d);
        // b2CrossSV(1, r) = (-r.y, r.x)
        let v = super::math::v2(-1.0 * r.y, 1.0 * r.x);
        let abs_v = super::math::v2(super::math::abs_f(v.x), super::math::abs_f(v.y));
        let mut max_fraction = max_fraction_in;
        let mut p2 = mul_add(p1, max_fraction, d);
        let mut seg = Aabb { lx: min_f(p1.x, p2.x), ly: min_f(p1.y, p2.y), ux: max_f(p1.x, p2.x), uy: max_f(p1.y, p2.y) };
        let nodes = &self.nodes;
        let mut stack: Vec<i32> = Vec::with_capacity(64);
        stack.push(root_pair(nodes));
        while let Some(pair) = stack.pop() {
            let mut hit = [0i32; 2];
            let mut leaf = [false; 2];
            let mut hit_count = 0;
            for i in 0..2 {
                let ni = pair + i;
                let node = &nodes[ni as usize];
                if !overlap_node(&seg, node) {
                    continue;
                }
                let c = center(&node.aabb);
                let h = (0.5 * (node.aabb.ux - node.aabb.lx), 0.5 * (node.aabb.uy - node.aabb.ly));
                // b2AbsFloat(b2Dot(v, b2Sub(p1, c))), b2Dot(abs_v, h)
                let term1 = super::math::abs_f(v.x * (p1.x - c.0) + v.y * (p1.y - c.1));
                let term2 = abs_v.x * h.0 + abs_v.y * h.1;
                if term2 < term1 {
                    continue;
                }
                leaf[hit_count] = is_leaf(node);
                hit[hit_count] = ni;
                hit_count += 1;
            }
            if hit_count == 2 && !leaf[0] && !leaf[1] {
                let c1 = center(&nodes[hit[0] as usize].aabb);
                let c2 = center(&nodes[hit[1] as usize].aabb);
                // b2DistanceSquared(center, p1): c = {b.x - a.x, b.y - a.y} with a = center
                let (ax, ay) = (p1.x - c1.0, p1.y - c1.1);
                let (bx, by) = (p1.x - c2.0, p1.y - c2.1);
                let d1 = ax * ax + ay * ay;
                let d2 = bx * bx + by * by;
                if d1 < d2 {
                    hit.swap(0, 1);
                }
            }
            for i in 0..hit_count {
                let node = &nodes[hit[i] as usize];
                if leaf[i] {
                    let id = proxy_id(node);
                    let p = &self.proxies[id as usize];
                    if p.category_bits & mask_bits == 0 {
                        continue;
                    }
                    let value = cb(max_fraction, id, p.user_data);
                    if value == 0.0 {
                        return;
                    }
                    if 0.0 < value && value <= max_fraction {
                        max_fraction = value;
                        p2 = mul_add(p1, max_fraction, d);
                        seg = Aabb { lx: min_f(p1.x, p2.x), ly: min_f(p1.y, p2.y), ux: max_f(p1.x, p2.x), uy: max_f(p1.y, p2.y) };
                    }
                } else if stack.len() < STACK_SIZE - 1 {
                    stack.push(left_child(node));
                }
            }
        }
    }

    /// 1788-1903 b2DynamicTree_Rebuild (B2_TREE_HEURISTIC 0, 1292: the median split)
    pub fn rebuild(&mut self, full_build: bool) -> i32 {
        let proxy_count = self.proxy_count;
        if proxy_count == 0 {
            return 0;
        }
        let root = self.nodes[ROOT as usize];
        if !full_build && !is_moved(&root) && self.dfs_ordered {
            return 0;
        }
        let mut leaves: Vec<Node> = Vec::with_capacity(proxy_count as usize);
        let mut leaf_indices: Vec<i32> = Vec::with_capacity(proxy_count as usize);
        let mut centers: Vec<(f32, f32)> = Vec::with_capacity(proxy_count as usize);
        let mut stack: Vec<i32> = Vec::new();
        if !is_leaf(&root) && (full_build || is_moved(&root)) {
            stack.push(left_child(&root));
        } else {
            let mut node = root;
            node.flag_index &= !MOVED_NODE;
            leaf_indices.push(0);
            leaves.push(node);
            centers.push(center(&node.aabb));
        }
        while let Some(pair) = stack.pop() {
            for i in 0..2 {
                let mut node = self.nodes[(pair + i) as usize];
                if !is_leaf(&node) && (full_build || is_moved(&node)) {
                    stack.push(left_child(&node));
                    continue;
                }
                node.flag_index &= !MOVED_NODE;
                leaf_indices.push(leaves.len() as i32);
                centers.push(center(&node.aabb));
                leaves.push(node);
            }
        }
        debug_assert!(!leaves.is_empty() && leaves.len() as i32 <= proxy_count);
        let mut swap = vec![Node { aabb: Aabb::default(), flag_index: 0, height: 0 }; self.nodes.len()];
        self.build_tree(&mut swap, &leaves, &mut leaf_indices, &mut centers);
        // 1895-1897: the spare becomes the tree
        self.nodes = swap;
        self.pair_free_list = NULL;
        self.dfs_ordered = true;
        leaves.len() as i32
    }
    /// 1595-1603 b2BumpPair
    fn bump_pair(&mut self, parent: i32) -> i32 {
        let pair = self.node_end;
        debug_assert!(pair + 2 <= self.nodes.len() as i32);
        self.node_end += 2;
        self.parents[pair as usize] = parent;
        self.parents[pair as usize + 1] = parent;
        pair
    }
    /// 1612-1681 b2CopySubtree
    fn copy_subtree(&mut self, new_nodes: &mut [Node], node: Node, new_index: i32) {
        let mut node = node;
        if is_leaf(&node) {
            new_nodes[new_index as usize] = node;
            self.proxies[proxy_id(&node) as usize].node = new_index;
            return;
        }
        let mut stack: Vec<(i32, i32)> = Vec::new();
        let mut old_pair = left_child(&node);
        let mut new_pair = self.bump_pair(new_index);
        set_left_child(&mut node, new_pair);
        new_nodes[new_index as usize] = node;
        loop {
            let np = new_pair as usize;
            new_nodes[np] = self.nodes[old_pair as usize];
            new_nodes[np + 1] = self.nodes[old_pair as usize + 1];
            if is_leaf(&new_nodes[np + 1]) {
                let id = proxy_id(&new_nodes[np + 1]);
                self.proxies[id as usize].node = new_pair + 1;
            } else {
                let lc = left_child(&new_nodes[np + 1]);
                stack.push((lc, new_pair + 1));
            }
            if !is_leaf(&new_nodes[np]) {
                let left_index = new_pair;
                old_pair = left_child(&new_nodes[np]);
                new_pair = self.bump_pair(left_index);
                set_left_child(&mut new_nodes[left_index as usize], new_pair);
                continue;
            }
            let id = proxy_id(&new_nodes[np]);
            self.proxies[id as usize].node = new_pair;
            let Some((op, ni)) = stack.pop() else { break };
            old_pair = op;
            new_pair = self.bump_pair(ni);
            set_left_child(&mut new_nodes[ni as usize], new_pair);
        }
    }
    /// 1683-1694 b2PlaceLeaf
    fn place_leaf(&mut self, new_nodes: &mut [Node], leaf: Node, new_index: i32) {
        if is_leaf(&leaf) {
            new_nodes[new_index as usize] = leaf;
            self.proxies[proxy_id(&leaf) as usize].node = new_index;
        } else {
            self.copy_subtree(new_nodes, leaf, new_index);
        }
    }
    /// 1696-1783 b2BuildTree
    fn build_tree(&mut self, nodes: &mut [Node], leaves: &[Node], leaf_indices: &mut [i32], centers: &mut [(f32, f32)]) {
        let leaf_count = leaves.len() as i32;
        self.node_end = 2;
        nodes[ROOT as usize + 1] = empty_node();
        self.parents[ROOT as usize] = NULL;
        self.parents[ROOT as usize + 1] = NULL;
        if leaf_count == 1 {
            self.place_leaf(nodes, leaves[leaf_indices[0] as usize], ROOT);
            return;
        }
        // b2RebuildItem: nodeIndex, pair, childCount, startIndex, splitIndex, endIndex
        struct Item {
            node_index: i32,
            pair: i32,
            child_count: i32,
            start: i32,
            split: i32,
            end: i32,
        }
        let mut stack: Vec<Item> = Vec::new();
        let pair0 = self.bump_pair(ROOT);
        let split0 = partition_mid(leaf_indices, centers, leaf_count);
        stack.push(Item { node_index: ROOT, pair: pair0, child_count: -1, start: 0, split: split0, end: leaf_count });
        loop {
            let top = stack.len() - 1;
            stack[top].child_count += 1;
            if stack[top].child_count == 2 {
                let (ni, p) = (stack[top].node_index, stack[top].pair);
                nodes[ni as usize] = make_internal(nodes, p);
                if top == 0 {
                    break;
                }
                stack.pop();
                continue;
            }
            let item = &stack[top];
            let slot = item.child_count;
            let start = if slot == 0 { item.start } else { item.split };
            let end = if slot == 0 { item.split } else { item.end };
            let count = end - start;
            debug_assert!(count > 0);
            let node_index = item.pair + slot;
            if count == 1 {
                self.place_leaf(nodes, leaves[leaf_indices[start as usize] as usize], node_index);
                continue;
            }
            let pair = self.bump_pair(node_index);
            let s = start as usize;
            let split = start + partition_mid(&mut leaf_indices[s..], &mut centers[s..], count);
            stack.push(Item { node_index, pair, child_count: -1, start, split, end });
        }
    }

    /// 1906-1922 b2DynamicTree_MarkProxyMovedSerial
    pub fn mark_proxy_moved_serial(&mut self, id: i32) {
        let mut index = self.proxies[id as usize].node;
        while index != NULL {
            self.nodes[index as usize].flag_index |= MOVED_NODE;
            index = self.parents[index as usize];
        }
    }
    /// 1925-1963 b2DynamicTree_MarkProxyMoved (serial here: the same flags)
    pub fn mark_proxy_moved(&mut self, id: i32, aabb: Aabb) {
        let mut index = self.proxies[id as usize].node;
        {
            let node = &mut self.nodes[index as usize];
            debug_assert!(is_leaf(node));
            node.aabb = aabb;
            node.flag_index |= MOVED_NODE;
        }
        index = self.parents[index as usize];
        while index != NULL {
            let node = &mut self.nodes[index as usize];
            if node.flag_index & MOVED_NODE != 0 {
                break;
            }
            node.flag_index |= MOVED_NODE;
            index = self.parents[index as usize];
        }
    }
    /// 1966-2010 b2DynamicTree_ClearMoved
    pub fn clear_moved(&mut self) {
        if !is_moved(&self.nodes[ROOT as usize]) {
            return;
        }
        self.nodes[ROOT as usize].flag_index &= !MOVED_NODE;
        if is_leaf(&self.nodes[ROOT as usize]) {
            return;
        }
        let mut stack = vec![left_child(&self.nodes[ROOT as usize])];
        while let Some(pair) = stack.pop() {
            for i in 0..2 {
                let node = &mut self.nodes[(pair + i) as usize];
                if node.flag_index & MOVED_NODE != 0 {
                    node.flag_index &= !MOVED_NODE;
                    if !is_leaf(node) && stack.len() < STACK_SIZE {
                        stack.push(left_child(node));
                    }
                }
            }
        }
    }
    /// 2065-2111 b2RefitSubtree
    fn refit_subtree(&mut self, root_index: i32) {
        let nodes = &mut self.nodes;
        let root = nodes[root_index as usize];
        if is_leaf(&root) || !is_moved(&root) {
            return;
        }
        let mut stack: Vec<i32> = vec![!root_index, left_child(&root), left_child(&root) + 1];
        while let Some(item) = stack.pop() {
            if item < 0 {
                let i = (!item) as usize;
                let pair = left_child(&nodes[i]) as usize;
                nodes[i].aabb = union(&nodes[pair].aabb, &nodes[pair + 1].aabb);
                continue;
            }
            let node = nodes[item as usize];
            if is_leaf(&node) || !is_moved(&node) {
                continue;
            }
            if stack.len() + 3 <= STACK_SIZE {
                let pair = left_child(&node);
                stack.push(!item);
                stack.push(pair);
                stack.push(pair + 1);
            }
        }
    }
    /// 2113-2155 b2DynamicTree_Refit (b2UnionPairV is the union of the pair's two boxes; the moved flags stay)
    pub fn refit(&mut self) {
        if !self.has_moved() {
            return;
        }
        if !self.dfs_ordered {
            self.refit_subtree(ROOT);
            return;
        }
        let mut pair = self.node_end - 2;
        while pair >= 0 {
            let p = pair as usize;
            let f1 = self.nodes[p].flag_index;
            let f2 = self.nodes[p + 1].flag_index;
            if (f1 | f2) & MOVED_NODE != 0 {
                let refit1 = f1 & (LEAF_NODE | MOVED_NODE) == MOVED_NODE;
                let refit2 = f2 & (LEAF_NODE | MOVED_NODE) == MOVED_NODE;
                if refit1 {
                    let c = (f1 & NODE_INDEX_MASK) as usize;
                    self.nodes[p].aabb = union(&self.nodes[c].aabb, &self.nodes[c + 1].aabb);
                }
                if refit2 {
                    let c = (f2 & NODE_INDEX_MASK) as usize;
                    self.nodes[p + 1].aabb = union(&self.nodes[c].aabb, &self.nodes[c + 1].aabb);
                }
            }
            pair -= 2;
        }
    }

    /// the tree as tb2.c tb_tee_tree_peek writes Box2D's (TB_TEE_PEEK builds): node end, proxy count, pair free list,
    /// proxy free list, dfs ordered, then per node below the end: flagIndex, height, the box's four words, parent
    pub fn peek(&self) -> Vec<u32> {
        let mut o = vec![self.node_end as u32, self.proxy_count as u32, self.pair_free_list as u32, self.proxy_free_list as u32, self.dfs_ordered as u32];
        for i in 0..self.node_end as usize {
            let n = &self.nodes[i];
            o.extend_from_slice(&[n.flag_index, n.height as u32, n.aabb.lx.to_bits(), n.aabb.ly.to_bits(), n.aabb.ux.to_bits(), n.aabb.uy.to_bits(), self.parents[i] as u32]);
        }
        o
    }
}

/// 1605-1608 b2SetLeftChild
#[inline(always)]
fn set_left_child(n: &mut Node, pair: i32) {
    n.flag_index = (n.flag_index & !NODE_INDEX_MASK) | pair as u32;
}

/// 1297-1422 b2PartitionMid (Hoare partition of the longest axis of the centers' box; centers move with the indices)
fn partition_mid(indices: &mut [i32], centers: &mut [(f32, f32)], count: i32) -> i32 {
    if count <= 2 {
        return count / 2;
    }
    let n = count as usize;
    let (mut lx, mut ly) = centers[0];
    let (mut ux, mut uy) = centers[0];
    for c in centers.iter().take(n).skip(1) {
        // b2Min / b2Max: b2MinFloat, b2MaxFloat per axis
        lx = min_f(lx, c.0);
        ly = min_f(ly, c.1);
        ux = max_f(ux, c.0);
        uy = max_f(uy, c.1);
    }
    let d = (ux - lx, uy - ly);
    let c = (0.5 * (lx + ux), 0.5 * (ly + uy));
    let mut i1 = 0usize;
    let mut i2 = n;
    let x_axis = d.0 > d.1;
    let pivot = if x_axis { c.0 } else { c.1 };
    let key = |c: &(f32, f32)| if x_axis { c.0 } else { c.1 };
    while i1 < i2 {
        while i1 < i2 && key(&centers[i1]) < pivot {
            i1 += 1;
        }
        while i1 < i2 && key(&centers[i2 - 1]) >= pivot {
            i2 -= 1;
        }
        if i1 < i2 {
            indices.swap(i1, i2 - 1);
            centers.swap(i1, i2 - 1);
            i1 += 1;
            i2 -= 1;
        }
    }
    debug_assert!(i1 == i2);
    if i1 > 0 && i1 < n {
        return i1 as i32;
    }
    count / 2
}

// ------------------------------------------------------------------ the floor's calls (broad_phase.c, body.c, shape.c, solver.c)

use super::Floor;

fn world_of(fl: &Floor, h: i32) -> usize {
    fl.bodies.get(fl.shapes.get(h).unwrap().body).unwrap().world as usize
}
fn tree_mut(fl: &mut Floor, w: usize, t: i8) -> &mut Tree {
    &mut fl.worlds[w].as_mut().unwrap().trees[t as usize]
}
/// broad_phase.c 55-65 b2BroadPhase_CreateProxy (shape.c 1131-1142): the leaf box is the shape's fat box, the user data
/// its shape id, marked unless static and not forced
pub fn on_create(fl: &mut Floor, h: i32, force: bool) {
    let w = world_of(fl, h);
    let s = fl.shapes.get(h).unwrap();
    let (t, fat, cat, id) = (s.proxy, s.fat, s.cat as u64, s.id as u64);
    let fault = fl.fault;
    let tr = tree_mut(fl, w, t);
    tr.fault = match fault { 10 => 1, 11 => 2, _ => 0 };
    let pid = tr.create_proxy(fat, cat, id, t != 0 || force);
    fl.shapes.get_mut(h).unwrap().proxy_id = pid;
}
/// broad_phase.c 67-74 b2BroadPhase_DestroyProxy (call before the shape's proxy type is cleared)
pub fn on_destroy(fl: &mut Floor, h: i32) {
    let s = fl.shapes.get(h).unwrap();
    if s.proxy < 0 {
        return;
    }
    let (t, pid) = (s.proxy, s.proxy_id);
    let w = world_of(fl, h);
    tree_mut(fl, w, t).destroy_proxy(pid);
    fl.shapes.get_mut(h).unwrap().proxy_id = -1;
}
/// broad_phase.c 76-83 b2BroadPhase_MoveProxy (marked): body.c 776 for a static leaf, shape.c 1435 b2ResetProxy
pub fn on_move(fl: &mut Floor, h: i32) {
    let s = fl.shapes.get(h).unwrap();
    let (t, pid, fat) = (s.proxy, s.proxy_id, s.fat);
    let w = world_of(fl, h);
    let fault = fl.fault;
    let tr = tree_mut(fl, w, t);
    tr.fault = match fault { 10 => 1, 11 => 2, _ => 0 };
    tr.move_proxy(pid, fat, true);
}
/// body.c 777 b2DynamicTree_EnlargeProxy (a set-transform of a non-static body), solver.c 1910-1918 (a bullet's leaf
/// after the bullets: only when the leaf no longer holds the fat box)
pub fn on_enlarge(fl: &mut Floor, h: i32, check: bool) {
    let s = fl.shapes.get(h).unwrap();
    let (t, pid, fat) = (s.proxy, s.proxy_id, s.fat);
    let w = world_of(fl, h);
    let tr = tree_mut(fl, w, t);
    if check && super::contact::aabb_contains(&tr.proxy_bounds(pid), &fat) {
        return;
    }
    tr.enlarge_proxy(pid, fat);
}
/// broad_phase.h 59-64 b2BroadPhase_MarkProxyMoved (solver.c 487, 530, 739)
pub fn on_mark_moved(fl: &mut Floor, h: i32) {
    let s = fl.shapes.get(h).unwrap();
    let (t, pid, fat) = (s.proxy, s.proxy_id, s.fat);
    let w = world_of(fl, h);
    tree_mut(fl, w, t).mark_proxy_moved(pid, fat);
}
/// broad_phase.c 594-605 (needUpdate), 645 (the static tree's marks cleared), 652 and 566-574 b2UpdateTreesTask (the
/// dynamic then the kinematic tree's partial rebuild); the floor's pair finding (contact.rs update_pairs) is separate
pub fn on_update_pairs(fl: &mut Floor, w: i32) {
    let tr = &mut fl.worlds[w as usize].as_mut().unwrap().trees;
    let need = tr[0].has_moved() || tr[1].needs_rebuild() || tr[2].needs_rebuild();
    if !need {
        return;
    }
    tr[0].clear_moved();
    tr[2].rebuild(false);
    tr[1].rebuild(false);
}
/// solver.c 1849-1853: the kinematic then the dynamic tree refit
pub fn on_refit(fl: &mut Floor, w: i32) {
    let tr = &mut fl.worlds[w as usize].as_mut().unwrap().trees;
    tr[1].refit();
    tr[2].refit();
}
/// solver.c 1883-1918: each fast bullet's shapes, their leaves enlarged where the fat box grew
pub fn on_bullets(fl: &mut Floor, bullets: &[i32]) {
    for &b in bullets {
        let Some(body) = fl.bodies.get(b) else { continue };
        for h in body.shapes.clone() {
            if fl.shapes.get(h).unwrap().proxy >= 0 {
                on_enlarge(fl, h, true);
            }
        }
    }
}

/// world wb's shapes as tb2.c tb_tee_shapes_peek writes A's (TB_TEE_PEEK builds): per live shape in id order its id,
/// proxy key (broad_phase.h B2_PROXY_KEY: the proxy id shifted 2, or'd with the tree), then with a proxy its aabb, its
/// fat box, its proxy's category bits (low word) and leaf node, without one 10 zero words
pub fn shapes_peek(fl: &Floor, wb: i32) -> Vec<u32> {
    let v: std::collections::BTreeMap<i32, &super::Shape> =
        fl.shapes.a.iter().flatten().filter(|s| fl.bodies.get(s.body).map_or(false, |b| b.world == wb)).map(|s| (s.id, s)).collect();
    let mut o = Vec::with_capacity(v.len() * 12);
    for s in v.into_values() {
        if s.proxy < 0 {
            o.extend_from_slice(&[s.id as u32, u32::MAX, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
            continue;
        }
        let tr = &fl.worlds[wb as usize].as_ref().unwrap().trees[s.proxy as usize];
        let (a, f) = (s.aabb, s.fat);
        o.extend_from_slice(&[s.id as u32, ((s.proxy_id << 2) | s.proxy as i32) as u32, a.lx.to_bits(), a.ly.to_bits(), a.ux.to_bits(), a.uy.to_bits()]);
        o.extend_from_slice(&[f.lx.to_bits(), f.ly.to_bits(), f.ux.to_bits(), f.uy.to_bits(), tr.proxies[s.proxy_id as usize].category_bits as u32, tr.proxies[s.proxy_id as usize].node as u32]);
    }
    o
}

/// the floor's own copies beside its trees (contact.rs update_pairs reads them, Box2D reads the leaves): each shape
/// with a proxy has its leaf's box equal to its fat box and its leaf's moved mark equal to its `moved`; the first
/// shape that breaks this, or None
pub fn shadow_fault(fl: &Floor, wb: i32) -> Option<String> {
    for s in fl.shapes.a.iter().flatten() {
        if s.proxy < 0 || fl.bodies.get(s.body).map_or(true, |b| b.world != wb) {
            continue;
        }
        let tr = &fl.worlds[wb as usize].as_ref().unwrap().trees[s.proxy as usize];
        let leaf = &tr.nodes[tr.proxies[s.proxy_id as usize].node as usize];
        let bits = |b: &Aabb| [b.lx.to_bits(), b.ly.to_bits(), b.ux.to_bits(), b.uy.to_bits()];
        if bits(&leaf.aabb) != bits(&s.fat) || is_moved(leaf) != s.moved {
            return Some(format!("shape {} leaf box {:?} moved {} fat {:?} moved {}", s.id, leaf.aabb, is_moved(leaf), s.fat, s.moved));
        }
    }
    None
}
