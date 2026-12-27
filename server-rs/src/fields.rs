//! What the room keeps besides the balls' own state that its bots read, for the bot brain (src/server/fieldsBrain.ts,
//! brain-fields): who of the enemies sees each cloaked ball (cloak.rs seen_by), Slow-mo left, an empty Boost meter, the
//! Sitter blocks, the placed mines, the bodyguard links and the neutral map balls. The very last block of the brain's
//! state (u8 12), byte for byte the TypeScript room's (fieldsBrain.ts encodeFields has the layout), only while one of
//! its lists has something. FEATS brain-fields.
use super::powers::PU_INVIS;
use super::Room;

pub const FIELDS_KIND: u8 = 12;

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// fieldsBrain.ts encodeFields: the block for this tick's state, None when every list is empty
    pub(crate) fn fields_block(&self) -> Option<Vec<u8>> {
        let t = self.tick;
        let mut b: Vec<u8> = vec![FIELDS_KIND];
        let u8_ = |x: u32| x.min(255) as u8;
        let u16_ = |x: u32| x.min(65535) as u16;
        let boost = self.boost_on();
        let mut rows: Vec<Vec<u8>> = vec![];
        for p in self.players.iter().filter(|p| p.alive && p.h >= 0) {
            if rows.len() >= 255 {
                break;
            }
            let slow = u16_(p.slow);
            let seen: Option<&[u8]> = (p.pu[PU_INVIS] > t && !p.pw.seen_by.is_empty()).then(|| &p.pw.seen_by[..p.pw.seen_by.len().min(255)]);
            let empty = boost && p.pw.boost == 0;
            let m: u8 = (if slow > 0 { 1 } else { 0 }) | (if seen.is_some() { 2 } else { 0 }) | (if empty { 4 } else { 0 });
            if m == 0 {
                continue;
            }
            let mut row = vec![p.id, m];
            if m & 1 != 0 {
                row.extend_from_slice(&slow.to_le_bytes());
            }
            if let Some(s) = seen {
                row.push(s.len() as u8);
                row.extend_from_slice(s);
            }
            rows.push(row);
        }
        let mut any = !rows.is_empty();
        b.push(rows.len() as u8);
        for r in &rows {
            b.extend_from_slice(r);
        }
        let sit = &self.sitters[..self.sitters.len().min(255)];
        b.push(sit.len() as u8);
        for s in sit {
            b.extend_from_slice(&((s.n & 65535) as u16).to_le_bytes());
            b.push(s.id);
            b.push(s.team);
            b.extend_from_slice(&s.x.to_le_bytes());
            b.extend_from_slice(&s.y.to_le_bytes());
            b.extend_from_slice(&u16_(s.die.saturating_sub(t)).to_le_bytes());
            b.push(s.l);
        }
        let mines = &self.pz.mines[..self.pz.mines.len().min(255)];
        b.push(mines.len() as u8);
        for q in mines {
            b.push(q.team);
            b.extend_from_slice(&q.x.to_le_bytes());
            b.extend_from_slice(&q.y.to_le_bytes());
            b.push(q.l);
        }
        let guards = &self.tm.guard_of[..self.tm.guard_of.len().min(255)];
        b.push(guards.len() as u8);
        for (c, g) in guards {
            b.push(*c);
            b.push(*g);
        }
        // (the neutral map balls, the room's order; each one's index in mapBallsOf: its home)
        let homes = super::spares::map_balls_of(&self.map_def);
        let neutral: Vec<&super::Player> = if homes.is_empty() { vec![] } else { self.players.iter().filter(|p| p.team == 0 && p.ext.home.is_some()).take(255).collect() };
        b.push(neutral.len() as u8);
        for p in &neutral {
            let h = p.ext.home.unwrap();
            let k = homes.iter().position(|m| m.0 == h.0 && m.1 == h.1 && m.2 == 0).unwrap_or(0);
            let (x, y, vx, vy) = if p.h >= 0 { let s = self.sim.body(p.h); (s.px, s.py, s.vx, s.vy) } else { (0.0, 0.0, 0.0, 0.0) };
            b.push(p.id);
            b.push(u8_(k as u32));
            b.push(if p.alive && p.h >= 0 { 1 } else { 0 });
            for v in [x, y, vx, vy] {
                b.extend_from_slice(&(v as f32).to_le_bytes());
            }
        }
        any = any || !sit.is_empty() || !mines.is_empty() || !guards.is_empty() || !neutral.is_empty();
        any.then_some(b)
    }
}
