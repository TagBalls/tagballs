// Ported from Box2D v3.2.0 (src/island.c, solver_set.c, body.c, solver.c), MIT licence (LICENSE-box2d.txt), and
// tb2.c's tbRefreshSleeping. Islands and sleep: every awake or sleeping dynamic or kinematic body has an island; a
// contact that starts touching links its bodies' islands (merging them, waking a sleeping one), one that stops
// touching or is destroyed unlinks (the island remembers it may need splitting); an island whose bodies were all still
// for B2_TIME_TO_SLEEP goes to its own sleeping solver set, its touching contacts leave the constraint graph; waking a
// set puts its bodies at the end of the awake array (zero velocity) and its contacts back in the graph, in the set's
// order. Bodies are tb2 handles here (Box2D's body ids); joints are not ported (their island lists stay empty).
use super::contact::{self, ContactSim, Contacts, IdPool};
use super::math::*;
use super::{Floor, Set};
use std::collections::BTreeMap;

/// body.h 35 b2_hadTimeOfImpact; body.h 65 b2_bodyTransientFlags = isSpeedCapped | hadTimeOfImpact
const HAD_TOI: u32 = 0x40;
const TRANSIENT: u32 = super::IS_SPEED_CAPPED | HAD_TOI;
/// solver_set.h b2_awakeSet
const AWAKE: i32 = 2;

/// island.h b2ContactLink
#[derive(Clone, Copy, Debug)]
pub struct Link {
    pub contact: i32,
    pub a: i32,
    pub b: i32,
}
/// island.h b2JointLink
#[derive(Clone, Copy, Debug)]
pub struct JLink {
    pub joint: i32,
    pub a: i32,
    pub b: i32,
}
/// island.h b2Island
#[derive(Clone, Debug, Default)]
pub struct Island {
    pub set: i32,
    pub local: i32,
    pub id: i32,
    pub remove_count: i32,
    pub bodies: Vec<i32>,
    pub contacts: Vec<Link>,
    pub joints: Vec<JLink>,
}
/// a sleeping b2SolverSet: its body sims (handles, in order), contact sims and island sims
#[derive(Clone, Debug, Default)]
pub struct SleepSet {
    pub bodies: Vec<i32>,
    pub contacts: Vec<ContactSim>,
    pub islands: Vec<i32>,
    /// the set's jointSims (sets 0 static and 1 disabled hold theirs here too; joint.rs)
    pub joints: Vec<super::joint::JointSim>,
}
/// b2Body's islandId, islandIndex and setIndex (2 awake, 3 and up a sleeping set)
#[derive(Clone, Copy, Debug)]
pub struct BodyIsl {
    pub island: i32,
    pub index: i32,
    pub set: i32,
}
/// b2Contact's islandId, islandIndex, and its sleeping set (-1: not in one; Contact.local is its index there)
#[derive(Clone, Copy, Debug)]
pub struct CIsl {
    pub island: i32,
    pub index: i32,
    pub set: i32,
}
const NO_C: CIsl = CIsl { island: -1, index: -1, set: -1 };

/// a world's islands (b2World islandIdPool, islands, the awake set's islandSims, solverSetIdPool and the sleeping
/// sets, splitIslandId)
#[derive(Clone, Debug)]
pub struct Isl {
    pub island_ids: IdPool,
    pub islands: Vec<Island>,
    pub awake: Vec<i32>,
    pub set_ids: IdPool,
    pub sets: Vec<SleepSet>,
    pub body: BTreeMap<i32, BodyIsl>,
    pub contact: Vec<CIsl>,
    /// b2Joint's islandId and islandIndex (set unused)
    pub joint: Vec<CIsl>,
    pub split: i32,
}
impl Default for Isl {
    /// physics_world.c b2CreateWorld: the static, disabled and awake sets take solver set ids 0, 1, 2
    fn default() -> Isl {
        Isl {
            island_ids: IdPool::default(),
            islands: Vec::new(),
            awake: Vec::new(),
            set_ids: IdPool { free: Vec::new(), next: 3 },
            sets: (0..3).map(|_| SleepSet::default()).collect(),
            body: BTreeMap::new(),
            contact: Vec::new(),
            joint: Vec::new(),
            split: -1,
        }
    }
}
impl Isl {
    fn c(&mut self, id: i32) -> &mut CIsl {
        let i = id as usize;
        if self.contact.len() <= i {
            self.contact.resize(i + 1, NO_C);
        }
        &mut self.contact[i]
    }
    fn jn(&mut self, id: i32) -> &mut CIsl {
        let i = id as usize;
        if self.joint.len() <= i {
            self.joint.resize(i + 1, NO_C);
        }
        &mut self.joint[i]
    }
    pub fn joint_of(&self, id: i32) -> CIsl {
        self.joint.get(id as usize).copied().unwrap_or(NO_C)
    }
    pub fn contact_of(&self, id: i32) -> CIsl {
        self.contact.get(id as usize).copied().unwrap_or(NO_C)
    }
    /// a body's (islandId, islandIndex); a static or disabled body has none
    pub fn of_body(&self, h: i32) -> (i32, i32) {
        self.body.get(&h).map_or((-1, -1), |b| (b.island, b.index))
    }
    fn sims_of_set(&mut self, set: i32) -> &mut Vec<i32> {
        if set == AWAKE {
            &mut self.awake
        } else {
            &mut self.sets[set as usize].islands
        }
    }
}

fn cw(fl: &mut Floor, w: i32) -> &mut Contacts {
    &mut fl.worlds[w as usize].as_mut().unwrap().c
}
fn isl(fl: &mut Floor, w: i32) -> &mut Isl {
    &mut cw(fl, w).isl
}

/// island.c 15-46 b2CreateIsland
pub fn create_island(isl: &mut Isl, set: i32) -> i32 {
    let id = isl.island_ids.alloc();
    if id as usize == isl.islands.len() {
        isl.islands.push(Island::default());
    }
    let sims = isl.sims_of_set(set);
    let local = sims.len() as i32;
    sims.push(id);
    isl.islands[id as usize] = Island { set, local, id, remove_count: 0, bodies: Vec::new(), contacts: Vec::new(), joints: Vec::new() };
    id
}
/// island.c 48-80 b2DestroyIsland
pub fn destroy_island(isl: &mut Isl, id: i32) {
    if isl.split == id {
        isl.split = -1;
    }
    let (set, local) = (isl.islands[id as usize].set, isl.islands[id as usize].local);
    let sims = isl.sims_of_set(set);
    let last = sims.len() - 1;
    let moved = sims[last];
    sims[local as usize] = moved;
    sims.pop();
    isl.islands[moved as usize].local = local;
    isl.islands[id as usize] = Island { set: -1, local: -1, id: -1, ..Island::default() };
    isl.island_ids.free_id(id);
}
/// island.c 82-172 b2MergeIslands: the smaller island's bodies, contacts and joints appended to the bigger's (A's on a
/// tie)
pub fn merge_islands(isl: &mut Isl, a: i32, b: i32) -> i32 {
    if a == b {
        return a;
    }
    if a == -1 {
        return b;
    }
    if b == -1 {
        return a;
    }
    let (big, small) = if isl.islands[a as usize].bodies.len() >= isl.islands[b as usize].bodies.len() { (a, b) } else { (b, a) };
    let bodies = std::mem::take(&mut isl.islands[small as usize].bodies);
    for h in bodies {
        let index = isl.islands[big as usize].bodies.len() as i32;
        let bi = isl.body.get_mut(&h).unwrap();
        bi.island = big;
        bi.index = index;
        isl.islands[big as usize].bodies.push(h);
    }
    let links = std::mem::take(&mut isl.islands[small as usize].contacts);
    for link in links {
        let index = isl.islands[big as usize].contacts.len() as i32;
        let ci = isl.c(link.contact);
        ci.island = big;
        ci.index = index;
        isl.islands[big as usize].contacts.push(link);
    }
    // 149-161
    let jlinks = std::mem::take(&mut isl.islands[small as usize].joints);
    for link in jlinks {
        let index = isl.islands[big as usize].joints.len() as i32;
        let ji = isl.jn(link.joint);
        ji.island = big;
        ji.index = index;
        isl.islands[big as usize].joints.push(link);
    }
    let rc = isl.islands[small as usize].remove_count;
    isl.islands[big as usize].remove_count += rc;
    destroy_island(isl, small);
    big
}
/// island.c 174-191 b2AddContactToIsland
fn add_contact_to_island(isl: &mut Isl, island: i32, id: i32, a: i32, b: i32) {
    let index = isl.islands[island as usize].contacts.len() as i32;
    let ci = isl.c(id);
    ci.island = island;
    ci.index = index;
    isl.islands[island as usize].contacts.push(Link { contact: id, a, b });
}
/// island.c 264-281 b2AddJointToIsland
pub fn add_joint_to_island(isl: &mut Isl, island: i32, id: i32, a: i32, b: i32) {
    let index = isl.islands[island as usize].joints.len() as i32;
    let ji = isl.jn(id);
    ji.island = island;
    ji.index = index;
    isl.islands[island as usize].joints.push(JLink { joint: id, a, b });
}
/// island.c 311-341 b2UnlinkJoint (the caller tests the joint has an island)
pub fn unlink_joint(isl: &mut Isl, id: i32) {
    let ji = isl.joint_of(id);
    let island = &mut isl.islands[ji.island as usize];
    let ri = ji.index as usize;
    let last = island.joints.len() - 1;
    island.joints.swap_remove(ri);
    if ri != last {
        let moved = island.joints[ri].joint;
        isl.jn(moved).index = ji.index;
    }
    let j = isl.jn(id);
    j.island = -1;
    j.index = -1;
    isl.islands[ji.island as usize].remove_count += 1;
}
fn sleep_set_of(fl: &Floor, w: i32, h: i32) -> i32 {
    fl.worlds[w as usize].as_ref().unwrap().c.isl.body.get(&h).map_or(-1, |b| b.set)
}
fn set_of(fl: &Floor, h: i32) -> Set {
    fl.bodies.get(h).unwrap().set
}
/// island.c 194-232 b2LinkContact (the contact touching, its flag set): wake a sleeping body touched by an awake one,
/// then merge the two islands and add the contact
pub fn link_contact(fl: &mut Floor, w: i32, id: i32) {
    let ct = cw(fl, w).contacts[id as usize].unwrap();
    let (ha, hb) = (ct.edges[0].body, ct.edges[1].body);
    if set_of(fl, ha) == Set::Awake && set_of(fl, hb) == Set::Sleeping {
        let s = sleep_set_of(fl, w, hb);
        wake_set(fl, w, s);
    }
    if set_of(fl, hb) == Set::Awake && set_of(fl, ha) == Set::Sleeping {
        let s = sleep_set_of(fl, w, ha);
        wake_set(fl, w, s);
    }
    let isl = isl(fl, w);
    let (ia, ib) = (isl.of_body(ha).0, isl.of_body(hb).0);
    let fin = merge_islands(isl, ia, ib);
    add_contact_to_island(isl, fin, id, ha, hb);
}
/// island.c 235-262 b2UnlinkContact (callers test the contact has an island)
pub fn unlink_contact(isl: &mut Isl, id: i32) {
    let ci = isl.contact_of(id);
    let island = &mut isl.islands[ci.island as usize];
    let ri = ci.index as usize;
    let last = island.contacts.len() - 1;
    island.contacts.swap_remove(ri);
    if ri != last {
        let moved = island.contacts[ri].contact;
        isl.c(moved).index = ci.index;
    }
    let c = isl.c(id);
    c.island = -1;
    c.index = -1;
    isl.islands[ci.island as usize].remove_count += 1;
}

/// island.c 344-355 b2IslandFindParent (path halving)
fn find_parent(parents: &mut [usize], mut node: usize) -> usize {
    while parents[node] != node {
        let grand = parents[parents[node]];
        parents[node] = grand;
        node = grand;
    }
    node
}
/// island.c 359-385 b2IslandUnion (union by rank; the contact counts only size the new islands' arrays)
fn union(parents: &mut [usize], ranks: &mut [i32], n1: usize, n2: usize) {
    let r1 = find_parent(parents, n1);
    let r2 = find_parent(parents, n2);
    if r1 != r2 {
        if ranks[r1] < ranks[r2] {
            parents[r1] = r2;
        } else if ranks[r1] > ranks[r2] {
            parents[r2] = r1;
        } else {
            parents[r2] = r1;
            ranks[r1] += 1;
        }
    }
}
/// island.c 389-650 b2SplitIsland: union-find over the island's contacts; one component keeps the island (its remove
/// count cleared), else one new awake island a component, numbered by each component's first body, bodies and
/// contacts in the old island's order, and the old island destroyed after
pub fn split_island(isl: &mut Isl, base: i32) {
    let n = isl.islands[base as usize].bodies.len();
    let mut parents: Vec<usize> = (0..n).collect();
    let mut ranks = vec![0i32; n];
    let links = isl.islands[base as usize].contacts.clone();
    let jl = isl.islands[base as usize].joints.clone();
    // 431-485: over contacts, then over joints
    let pairs = links.iter().map(|l| (l.a, l.b)).chain(jl.iter().map(|l| (l.a, l.b)));
    for (a, b) in pairs {
        let ia = isl.of_body(a).1;
        let ib = isl.of_body(b).1;
        if ia != -1 && ib != -1 {
            union(&mut parents, &mut ranks, ia as usize, ib as usize);
            let _ = find_parent(&mut parents, ia as usize);
        } else {
            let i = if ia != -1 { ia } else { ib };
            let _ = find_parent(&mut parents, i as usize);
        }
    }
    let mut components = 0;
    for i in 0..n {
        parents[i] = find_parent(&mut parents, i);
        if parents[i] == i {
            components += 1;
        }
    }
    if components == 1 {
        isl.islands[base as usize].remove_count = 0;
        return;
    }
    let bodies = std::mem::take(&mut isl.islands[base as usize].bodies);
    let links = std::mem::take(&mut isl.islands[base as usize].contacts);
    let jlinks = std::mem::take(&mut isl.islands[base as usize].joints);
    let mut root_map = vec![-1i32; n];
    let mut count = 0;
    for i in 0..n {
        let root = parents[i];
        if root_map[root] == -1 {
            root_map[root] = count;
            count += 1;
        }
    }
    let ids: Vec<i32> = (0..count).map(|_| create_island(isl, AWAKE)).collect();
    for (i, &h) in bodies.iter().enumerate() {
        let root = find_parent(&mut parents, i);
        let nid = ids[root_map[root] as usize];
        let index = isl.islands[nid as usize].bodies.len() as i32;
        let bi = isl.body.get_mut(&h).unwrap();
        bi.island = nid;
        bi.index = index;
        isl.islands[nid as usize].bodies.push(h);
    }
    for link in links {
        let ia = isl.of_body(link.a).0;
        let target = if ia != -1 { ia } else { isl.of_body(link.b).0 };
        let index = isl.islands[target as usize].contacts.len() as i32;
        let ci = isl.c(link.contact);
        ci.island = target;
        ci.index = index;
        isl.islands[target as usize].contacts.push(link);
    }
    // 612-632 the joints to their bodies' islands
    for link in jlinks {
        let ia = isl.of_body(link.a).0;
        let target = if ia != -1 { ia } else { isl.of_body(link.b).0 };
        let index = isl.islands[target as usize].joints.len() as i32;
        let ji = isl.jn(link.joint);
        ji.island = target;
        ji.index = index;
        isl.islands[target as usize].joints.push(link);
    }
    destroy_island(isl, base);
}

/// body.c 106-117 b2CreateIslandForBody
pub fn create_island_for_body(fl: &mut Floor, w: i32, set: i32, h: i32) {
    let isl = isl(fl, w);
    let id = create_island(isl, set);
    isl.islands[id as usize].bodies.push(h);
    isl.body.insert(h, BodyIsl { island: id, index: 0, set });
}
/// body.c 119-153 b2RemoveBodyFromIsland
pub fn remove_body_from_island(isl: &mut Isl, h: i32) {
    let (id, index) = isl.of_body(h);
    if id == -1 {
        return;
    }
    let island = &mut isl.islands[id as usize];
    let moved = *island.bodies.last().unwrap();
    island.bodies[index as usize] = moved;
    island.bodies.pop();
    let empty = island.bodies.is_empty();
    isl.body.get_mut(&moved).unwrap().index = index;
    if empty {
        destroy_island(isl, id);
    }
    let bi = isl.body.get_mut(&h).unwrap();
    bi.island = -1;
    bi.index = -1;
}
/// body.c 345-430 b2DestroyBody's island and solver set part (after its contacts, which woke what they touched): out
/// of its island, then out of its set (a sleeping set left empty is destroyed, solver_set.c 16-27)
pub fn destroy_body(fl: &mut Floor, h: i32) {
    let w = fl.bodies.get(h).unwrap().world;
    let sleeping = fl.bodies.get(h).unwrap().set == Set::Sleeping;
    let isl = isl(fl, w);
    remove_body_from_island(isl, h);
    if let Some(bi) = isl.body.remove(&h) {
        if sleeping {
            let set = &mut isl.sets[bi.set as usize];
            if let Some(k) = set.bodies.iter().position(|&x| x == h) {
                set.bodies.swap_remove(k);
            }
            if set.bodies.is_empty() {
                isl.sets[bi.set as usize] = SleepSet::default();
                isl.set_ids.free_id(bi.set);
            }
        }
    }
}
/// body.c 1763-1832 b2Body_Disable's island part: out of its island (its contacts already destroyed)
pub fn disable_body(fl: &mut Floor, h: i32) {
    let w = fl.bodies.get(h).unwrap().world;
    let isl = isl(fl, w);
    remove_body_from_island(isl, h);
    isl.body.remove(&h);
}

/// body.c 333-343 b2WakeBody
pub fn wake_body(fl: &mut Floor, h: i32) -> bool {
    let Some(b) = fl.bodies.get(h) else { return false };
    if b.set != Set::Sleeping {
        return false;
    }
    let w = b.world;
    let s = sleep_set_of(fl, w, h);
    wake_set(fl, w, s);
    true
}
/// solver_set.c 35-177 b2WakeSolverSet: the set's bodies appended to the awake set in its order (identity state, sleep
/// time 0; a body's contacts in the disabled set appended to the awake set's non-touching sims), then its contacts
/// added to the graph in its order, its islands appended to the awake set's, and the set destroyed (16-27)
pub fn wake_set(fl: &mut Floor, w: i32, s: i32) {
    let set = std::mem::take(&mut isl(fl, w).sets[s as usize]);
    for &h in &set.bodies {
        let b = fl.bodies.get_mut(h).unwrap();
        b.set = Set::Awake;
        b.sleep_time = 0.0;
        // b2_identityBodyState
        b.v = V2_ZERO;
        b.w = 0.0;
        b.dp = V2_ZERO;
        b.dq = ROT_IDENTITY;
        let mut key = b.head_contact;
        let wd = fl.worlds[w as usize].as_mut().unwrap();
        wd.awake.push(h);
        wd.c.isl.body.get_mut(&h).unwrap().set = AWAKE;
        while key >= 0 {
            let ct = wd.c.contacts[(key >> 1) as usize].unwrap();
            key = ct.edges[(key & 1) as usize].next;
            if ct.set != Set::Disabled {
                continue;
            }
            let sim = wd.c.disabled_sims[ct.local as usize];
            let local = wd.c.awake_sims.len() as i32;
            let ctm = wd.c.contacts[ct.id as usize].as_mut().unwrap();
            ctm.set = Set::Awake;
            ctm.local = local;
            wd.c.awake_sims.push(sim);
            contact::remove_sim(&mut wd.c, -3, ct.local);
        }
    }
    for sim in &set.contacts {
        contact::add_to_graph(fl, w, *sim);
        let c = cw(fl, w);
        c.contacts[sim.contact_id as usize].as_mut().unwrap().set = Set::Awake;
        c.isl.c(sim.contact_id).set = -1;
    }
    super::joint::wake_joints(fl, w, &set.joints);
    let isl = isl(fl, w);
    for &id in &set.islands {
        let local = isl.awake.len() as i32;
        let island = &mut isl.islands[id as usize];
        island.set = AWAKE;
        island.local = local;
        isl.awake.push(id);
    }
    isl.set_ids.free_id(s);
}
/// solver_set.c 181-453 b2TrySleepIsland: not while the island may need splitting (more than one body); a new sleeping
/// set takes the island's bodies in island order (each out of the awake array by swap-remove; its non-touching
/// contacts whose other body is not awake to the disabled set), then the island's touching contacts out of the graph
/// in island order, then the island
pub fn try_sleep_island(fl: &mut Floor, w: i32, id: i32) {
    let island = isl(fl, w).islands[id as usize].clone();
    if island.remove_count > 0 && island.bodies.len() > 1 {
        return;
    }
    let isl0 = isl(fl, w);
    let s = isl0.set_ids.alloc();
    if s as usize == isl0.sets.len() {
        isl0.sets.push(SleepSet::default());
    }
    isl0.sets[s as usize] = SleepSet::default();
    for &h in &island.bodies {
        let b = fl.bodies.get_mut(h).unwrap();
        b.flags &= !TRANSIENT;
        b.set = Set::Sleeping;
        let mut key = b.head_contact;
        let wd = fl.worlds[w as usize].as_mut().unwrap();
        wd.c.isl.sets[s as usize].bodies.push(h);
        // b2RemoveBodySim (body.c): swap-remove from the awake set (the floor's awake array keeps the sims' order)
        if let Some(k) = wd.awake.iter().position(|&x| x == h) {
            wd.awake.swap_remove(k);
        }
        wd.c.isl.body.get_mut(&h).unwrap().set = s;
        while key >= 0 {
            let ct = wd.c.contacts[(key >> 1) as usize].unwrap();
            let edge = (key & 1) as usize;
            key = ct.edges[edge].next;
            if ct.color != -1 {
                continue;
            }
            let other = ct.edges[edge ^ 1].body;
            if fl.bodies.get(other).unwrap().set == Set::Awake {
                continue;
            }
            let sim = wd.c.awake_sims[ct.local as usize];
            let local = wd.c.disabled_sims.len() as i32;
            let ctm = wd.c.contacts[ct.id as usize].as_mut().unwrap();
            ctm.set = Set::Disabled;
            ctm.local = local;
            wd.c.disabled_sims.push(sim);
            contact::remove_sim(&mut wd.c, -2, ct.local);
        }
    }
    let c = cw(fl, w);
    for link in &island.contacts {
        let ct = c.contacts[link.contact as usize].unwrap();
        let color = ct.color;
        let sim = c.colors[color as usize].sims[ct.local as usize];
        let sleep_index = c.isl.sets[s as usize].contacts.len() as i32;
        c.isl.sets[s as usize].contacts.push(sim);
        // solver_set.c 345-370: the body bits cleared (not the overflow's), then the swap-remove
        contact::remove_from_graph(c, ct.edges[0].body, ct.edges[1].body, color, ct.local);
        let ctm = c.contacts[link.contact as usize].as_mut().unwrap();
        ctm.set = Set::Sleeping;
        ctm.color = -1;
        ctm.local = sleep_index;
        c.isl.c(link.contact).set = s;
    }
    super::joint::sleep_joints(c, &island.joints, s);
    let isl = &mut c.isl;
    isl.sets[s as usize].islands.push(id);
    let index = isl.islands[id as usize].local as usize;
    let last = isl.awake.len() - 1;
    isl.awake.swap_remove(index);
    if index != last {
        let moved = isl.awake[index];
        isl.islands[moved as usize].local = index as i32;
    }
    isl.islands[id as usize].set = s;
    isl.islands[id as usize].local = 0;
    if isl.split == id {
        isl.split = -1;
    }
}
/// a sleeping contact's sim taken out of its set (contact.c 497-506 for a contact in a sleeping set)
pub fn remove_sleeping_sim(c: &mut Contacts, id: i32, local: i32) {
    let s = c.isl.contact_of(id).set;
    let arr = &mut c.isl.sets[s as usize].contacts;
    let l = local as usize;
    let last = arr.len() - 1;
    arr.swap_remove(l);
    if l != last {
        let moved = arr[l].contact_id;
        c.contacts[moved as usize].as_mut().unwrap().local = local;
    }
    c.isl.c(id).set = -1;
}
/// a contact destroyed: its island link (contact.c 484-488) and its island record
pub fn destroy_contact(c: &mut Contacts, id: i32) {
    if c.isl.contact_of(id).island != -1 {
        unlink_contact(&mut c.isl, id);
    }
}
/// a sleeping contact's sim (contact_sim_of's reads)
pub fn sleeping_sim(c: &Contacts, id: i32, local: i32) -> ContactSim {
    c.isl.sets[c.isl.contact_of(id).set as usize].contacts[local as usize]
}

/// body.c 1612-1632 b2Body_SetAwake
pub fn set_awake(fl: &mut Floor, h: i32, awake: bool) {
    let Some(b) = fl.bodies.get(h) else { return };
    let (set, w) = (b.set, b.world);
    if awake && set == Set::Sleeping {
        wake_body(fl, h);
    } else if !awake && set == Set::Awake {
        let id = isl(fl, w).of_body(h).0;
        if isl(fl, w).islands[id as usize].remove_count > 0 {
            split_island(isl(fl, w), id);
        }
        let id = isl(fl, w).of_body(h).0;
        try_sleep_island(fl, w, id);
    }
}

/// what one step's body finalization collects for the sleep pass (b2TaskContext's awakeIslandBitSet, splitIslandId,
/// splitSleepTime; one worker)
pub struct Pass {
    pub awake_bits: Vec<bool>,
    pub split_island: i32,
    pub split_time: f32,
}
/// solver.c 1490-1508 and 1621-1627 (the split of last step's candidate, before finalization), then 1635-1644 (the
/// bit set sized by the awake islands after it)
pub fn begin_finalize(fl: &mut Floor, w: i32) -> Pass {
    let isl = isl(fl, w);
    if isl.split != -1 {
        let id = isl.split;
        split_island(isl, id);
    }
    isl.split = -1;
    Pass { awake_bits: vec![false; isl.awake.len()], split_island: -1, split_time: 0.0 }
}
/// solver.c 682-701: a body not yet still for B2_TIME_TO_SLEEP keeps its island awake; else, its island waiting for a
/// split, the sleepiest such body's island (ties to the larger island id) is the split candidate
pub fn finalize_body(fl: &mut Floor, w: i32, h: i32, sleep_time: f32, time_to_sleep: f32, pass: &mut Pass) {
    // planted fault 9 (tests only): an island sleeps after half the time
    let time_to_sleep = if fl.fault == 9 { 0.5 * time_to_sleep } else { time_to_sleep };
    let isl = isl(fl, w);
    let id = isl.of_body(h).0;
    let island = &isl.islands[id as usize];
    if sleep_time < time_to_sleep {
        pass.awake_bits[island.local as usize] = true;
    } else if island.remove_count > 0 {
        if sleep_time > pass.split_time || (sleep_time == pass.split_time && id > pass.split_island) {
            pass.split_island = id;
            pass.split_time = sleep_time;
        }
    }
}
/// solver.c 1966-2020: (world sleep on) the candidate becomes next step's split; then every awake island no body kept
/// awake tries to sleep, last first
pub fn sleep_islands(fl: &mut Floor, w: i32, pass: &Pass) {
    {
        let isl = isl(fl, w);
        let mut timer = 0.0f32;
        if pass.split_island != -1 && pass.split_time >= timer {
            if !(pass.split_time == timer && pass.split_island < isl.split) {
                isl.split = pass.split_island;
                timer = pass.split_time;
            }
        }
        let _ = timer;
    }
    let count = isl(fl, w).awake.len();
    for index in (0..count).rev() {
        if pass.awake_bits[index] {
            continue;
        }
        let id = isl(fl, w).awake[index];
        try_sleep_island(fl, w, id);
    }
}

/// tb2.c tbRefreshSleeping (after b2Body_SetTransform on a sleeping body): its touching contacts in its sleeping set
/// recomputed at the new place (b2UpdateContact, base separations reset); the first that no longer touches is left as
/// it was and the body's set is woken instead
pub fn refresh_sleeping(fl: &mut Floor, h: i32) {
    let Some(b) = fl.bodies.get(h) else { return };
    if b.set != Set::Sleeping {
        return;
    }
    let w = b.world;
    let s = sleep_set_of(fl, w, h);
    let mut key = b.head_contact;
    while key >= 0 {
        let c = cw(fl, w);
        let ct = c.contacts[(key >> 1) as usize].unwrap();
        key = ct.edges[(key & 1) as usize].next;
        if ct.set != Set::Sleeping || c.isl.contact_of(ct.id).set != s {
            continue;
        }
        let was = c.isl.sets[s as usize].contacts[ct.local as usize];
        let (ba, bb) = (fl.bodies.get(ct.edges[0].body).unwrap(), fl.bodies.get(ct.edges[1].body).unwrap());
        let (ta, tb) = ((ba.p, ba.q), (bb.p, bb.q));
        let oa = rotate_vector(ba.q, ba.local_center);
        let ob = rotate_vector(bb.q, bb.local_center);
        let mut cs = was;
        let touching = contact::update_contact(fl, w, &mut cs, ta, oa, tb, ob);
        if touching {
            for i in 0..cs.manifold.point_count as usize {
                cs.manifold.points[i].base_separation = cs.manifold.points[i].separation;
            }
            cw(fl, w).isl.sets[s as usize].contacts[ct.local as usize] = cs;
            continue;
        }
        wake_body(fl, h);
        return;
    }
}
