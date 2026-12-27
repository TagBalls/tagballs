//! What the room keeps besides the balls' own state that its bots read (src/server/fieldsBrain.ts, brain-fields): the
//! state's very last block (kind 12, its layout in fieldsBrain.ts). Before, the copy had none of it: no cloaked ball was
//! ever seen by an enemy (Room.canSee: world.rs can_see), no ball was slowed (pw.slow), no Sitter block (powers.rs
//! want_sitter, bot_route.rs plan_route's shut cells) and no mine was down (powers.rs want_mine), nobody guarded anybody
//! (powers.rs hint's bodyguards), every Boost meter was full (bot_decide.rs boost_keys) and a map's neutral balls were
//! not there. fields_in puts it on the copy every state, as BrainWorld's fieldsFromState; no block: every list empty.
use super::rng::Rng;
use super::world::Room;

pub const FIELDS_KIND: u8 = 12;

/// a Sitter block (SitterState): n, id, team, x, y, die (its tick), layer
#[derive(Clone, Debug, Default)]
pub struct Sit {
    pub n: u16,
    pub id: u8,
    pub team: u8,
    pub x: f64,
    pub y: f64,
    pub die: i64,
    pub l: u8,
}
/// a neutral map ball as the block lists it
#[derive(Clone, Debug, Default)]
pub struct Neutral {
    pub id: u8,
    pub k: u8,
    pub alive: bool,
    pub x: f32,
    pub y: f32,
    pub vx: f32,
    pub vy: f32,
}

/// the block, read (fieldsBrain.ts FieldsWire); kept on the copy (Room.fields) as fieldsFromState leaves it
#[derive(Clone, Debug, Default)]
pub struct Fields {
    /// per ball: id, Slow-mo ticks left, the enemies that see it (Player.seenBy), its Boost meter empty
    pub balls: Vec<(u8, u16, Option<Vec<u8>>, bool)>,
    pub sitters: Vec<Sit>,
    /// placed mines: team, x, y, layer
    pub mines: Vec<(u8, f64, f64, u8)>,
    /// room.guardOf: carrier, guard (its order)
    pub guards: Vec<(u8, u8)>,
    pub neutral: Vec<Neutral>,
}

impl Fields {
    /// Player.seenBy of ball `id`
    pub fn seen_by(&self, id: u8) -> Option<&[u8]> {
        self.balls.iter().find(|b| b.0 == id).and_then(|b| b.2.as_deref())
    }
    /// boostOf(body).m <= 0
    pub fn boost_empty(&self, id: u8) -> bool {
        self.balls.iter().any(|b| b.0 == id && b.3)
    }
    pub fn guarded(&self, carrier: u8) -> bool {
        self.guards.iter().any(|g| g.0 == carrier)
    }
    pub fn linked(&self, id: u8) -> bool {
        self.guards.iter().any(|g| g.1 == id)
    }
}

/// fieldsBrain.ts decodeFields: the block at o (its kind byte) and where the next starts; `tick` the state's
pub fn decode_fields(b: &[u8], o: usize, tick: i64) -> Option<(Fields, usize)> {
    if o + 1 > b.len() || b[o] != FIELDS_KIND {
        return None;
    }
    let mut p = o + 1;
    let r8 = |p: &mut usize| -> Option<u8> {
        let x = *b.get(*p)?;
        *p += 1;
        Some(x)
    };
    let r16 = |p: &mut usize| -> Option<u16> {
        let x = u16::from_le_bytes(b.get(*p..*p + 2)?.try_into().ok()?);
        *p += 2;
        Some(x)
    };
    let r32 = |p: &mut usize| -> Option<f32> {
        let x = f32::from_le_bytes(b.get(*p..*p + 4)?.try_into().ok()?);
        *p += 4;
        Some(x)
    };
    let r64 = |p: &mut usize| -> Option<f64> {
        let x = f64::from_le_bytes(b.get(*p..*p + 8)?.try_into().ok()?);
        *p += 8;
        Some(x)
    };
    let mut f = Fields::default();
    for _ in 0..r8(&mut p)? {
        let (id, m) = (r8(&mut p)?, r8(&mut p)?);
        let slow = if m & 1 != 0 { r16(&mut p)? } else { 0 };
        let seen = if m & 2 != 0 {
            let k = r8(&mut p)?;
            let mut v = Vec::with_capacity(k as usize);
            for _ in 0..k {
                v.push(r8(&mut p)?);
            }
            Some(v)
        } else {
            None
        };
        f.balls.push((id, slow, seen, m & 4 != 0));
    }
    for _ in 0..r8(&mut p)? {
        let (n, id, team, x, y, left, l) = (r16(&mut p)?, r8(&mut p)?, r8(&mut p)?, r64(&mut p)?, r64(&mut p)?, r16(&mut p)?, r8(&mut p)?);
        f.sitters.push(Sit { n, id, team, x, y, die: tick + left as i64, l });
    }
    for _ in 0..r8(&mut p)? {
        f.mines.push((r8(&mut p)?, r64(&mut p)?, r64(&mut p)?, r8(&mut p)?));
    }
    for _ in 0..r8(&mut p)? {
        f.guards.push((r8(&mut p)?, r8(&mut p)?));
    }
    for _ in 0..r8(&mut p)? {
        let (id, k, fl) = (r8(&mut p)?, r8(&mut p)?, r8(&mut p)?);
        f.neutral.push(Neutral { id, k, alive: fl & 1 != 0, x: r32(&mut p)?, y: r32(&mut p)?, vx: r32(&mut p)?, vy: r32(&mut p)? });
    }
    Some((f, p))
}

/// fieldsFromState, every state (`tick`: the state's): the per-ball fields onto the copy (Slow-mo left on the body; the
/// sightings and the empty meters kept in Room.fields for can_see and boost_keys), the lists kept, and the neutral map
/// balls made with the room's ids at their homes (one the room no longer lists goes first), then placed
pub fn fields_in(room: &mut Room, tick: i64, rng: &mut Rng) {
    let f = super::s2_modes::blocks_tail(&room.blocks).fields.and_then(|b| decode_fields(b, 0, tick)).map(|r| r.0).unwrap_or_default();
    for p in room.players.iter_mut() {
        let slow = f.balls.iter().find(|b| b.0 == p.id).map_or(0, |b| b.1);
        if let Some(body) = p.body.as_mut() {
            body.pw.slow = slow as f64;
        }
    }
    // (the neutral map balls: a team 0 ball with a home the block doesn't list goes; each listed one made if missing)
    let mut i = 0;
    while i < room.players.len() {
        let p = &room.players[i];
        if p.team == 0 && room.b2.homes.iter().any(|h| h.0 == p.id) && !f.neutral.iter().any(|n| n.id == p.id) {
            room.remove_player(i, rng);
            continue;
        }
        i += 1;
    }
    let homes = crate::room::spares::map_balls_of(&room.map.def);
    for n in &f.neutral {
        if room.pidx(n.id).is_none() {
            let Some(h) = homes.get(n.k as usize).filter(|h| h.2 == 0) else { continue };
            let was = room.b2.free_id;
            room.b2.free_id = Some(n.id);
            let _ = super::s2_rules::add_spare(room, 0, Some((h.0, h.1, h.3)), rng);
            room.b2.free_id = was;
        }
        let Some(i) = room.pidx(n.id) else { continue };
        let p = &mut room.players[i];
        p.alive = n.alive;
        if let Some(b) = p.body.as_mut() {
            b.x = n.x as f64;
            b.y = n.y as f64;
            b.vx = n.vx as f64;
            b.vy = n.vy as f64;
        }
    }
    room.fields = f;
}
