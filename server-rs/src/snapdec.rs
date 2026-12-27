//! A snapshot frame read back (shared/protocol.ts decodeSnapshot, in Rust): the mirror of the room's snapshot_body and
//! the page's own expanders' output (wire 1, the plain frame: BIN_SNAPSHOT, tick, ack, the ball count, the buffer byte,
//! then each ball's record with its air, extra and piece blocks, the abilities' block, the tagged blocks and the props).
//! The page's predictor (room::predict, room-wasm `pred_snap`) reads its balls from it; nothing a server plays uses it.
//! `encode` writes a decoded frame back, so the decoder is proven by decode-encode giving the same bytes on every
//! recorded snapshot (room-wasm/tools/predproof.mjs).

pub const BIN_SNAPSHOT: u8 = 2;
pub const SNAP_HEADER: usize = 11;
pub const SNAP_BALL: usize = 23;
pub const SNAP_AIR: usize = 8;
pub const SNAP_EXT: usize = 7;
pub const SNAP_PIECE: usize = 7;
pub const BF_ALIVE: u32 = 1;
pub const BF_RED_FLAG: u32 = 2;
pub const BF_BLUE_FLAG: u32 = 4;
pub const BF_NEUTRAL_FLAG: u32 = 8;
pub const BF_GRIP: u32 = 16;
pub const BF_AIR: u32 = 128;
pub const BF_STUN: u32 = 1 << 8;
pub const BF_FROZEN: u32 = 1 << 30;
pub const BK_EXT: u8 = 0x40;
pub const BK_PIECE: u8 = 0x20;
pub const PIECE_GP: u8 = 0x80;
pub const SNAP_AB_MARK: u8 = 0xab;
pub const SNAP_XK_MARK: u8 = 0xb7;
pub const SNAP_SLOW_MARK: u8 = 0xb3;
/// the air jumps block (room.rs SNAP_AJ_MARK, j3aj)
pub const SNAP_AJ_MARK: u8 = 0xb1;

/// a ball's record as decodeSnapshot gives it: the wire's own numbers (float32), the keys without the block bits
#[derive(Clone, Debug, Default, PartialEq)]
pub struct BallSnap {
    pub id: u8,
    /// the flags byte, and with the extra block its 24 more bits from bit 8 (decodeSnapshot's `flags`)
    pub flags: u32,
    pub x: f32,
    pub y: f32,
    pub vx: f32,
    pub vy: f32,
    /// the keys held (bits 0-4), the shield bit and others, without BK_EXT and BK_PIECE
    pub keys: u8,
    pub w: f32,
    pub z: f32,
    pub vz: f32,
    /// the extra block's last four bytes as sent (frozen, stun, lock with oil charges, dash rest with oily)
    pub ext: Option<[u8; 4]>,
    /// the piece block (layer byte with PIECE_GP, can, aim, chg, cin, crest, cfrom) and the gravity powerups after it
    pub piece: Option<[u8; 7]>,
    pub gp: Option<u16>,
    /// the extra keys (the tagged block SNAP_XK_MARK), 0 without
    pub xk: u8,
    /// the air jumps its 3D engine flight has used (the tagged block SNAP_AJ_MARK: 1 listed, 0 another ball with
    /// BF_AIR); None without the block or BF_AIR (decodeSnapshot's `aj`)
    pub aj: Option<u8>,
}

#[derive(Clone, Debug, Default)]
pub struct Snap {
    pub tick: u32,
    pub ack: u32,
    /// the buffer byte as sent (queued inputs, SNAP_STARVED)
    pub buffer: u8,
    pub balls: Vec<BallSnap>,
    /// the abilities' block (its bytes after the mark and length)
    pub ab: Option<(usize, usize)>,
    /// the tagged blocks: mark, where its bytes start, their length (as sent, clipped as decodeSnapshot clips)
    pub tags: Vec<(u8, usize, usize)>,
    /// the props' block: where it starts (to the end)
    pub props: Option<usize>,
    /// the length declared for the abilities' block and each tagged block (the round trip writes it back as sent)
    lens: Vec<u16>,
}

fn f32_at(b: &[u8], o: usize) -> f32 {
    f32::from_le_bytes([b[o], b[o + 1], b[o + 2], b[o + 3]])
}
fn u32_at(b: &[u8], o: usize) -> u32 {
    u32::from_le_bytes([b[o], b[o + 1], b[o + 2], b[o + 3]])
}
fn u16_at(b: &[u8], o: usize) -> u16 {
    u16::from_le_bytes([b[o], b[o + 1]])
}
fn is_tag(b: u8) -> bool {
    (0xb0..=0xbf).contains(&b)
}

/// decodeSnapshot: None for a frame that isn't a snapshot or ends inside a ball's record
pub fn decode(b: &[u8]) -> Option<Snap> {
    if b.len() < SNAP_HEADER || b[0] != BIN_SNAPSHOT {
        return None;
    }
    let mut s = Snap { tick: u32_at(b, 1), ack: u32_at(b, 5), buffer: b[10], ..Default::default() };
    let n = b[9] as usize;
    let mut o = SNAP_HEADER;
    for _ in 0..n {
        if o + SNAP_BALL > b.len() {
            return None;
        }
        let mut r = BallSnap { id: b[o], flags: b[o + 1] as u32, x: f32_at(b, o + 2), y: f32_at(b, o + 6), vx: f32_at(b, o + 10), vy: f32_at(b, o + 14), keys: b[o + 18], w: f32_at(b, o + 19), ..Default::default() };
        o += SNAP_BALL;
        if r.flags & BF_AIR != 0 {
            if o + SNAP_AIR > b.len() {
                return None;
            }
            r.z = f32_at(b, o);
            r.vz = f32_at(b, o + 4);
            o += SNAP_AIR;
        }
        if r.keys & BK_EXT != 0 {
            if o + SNAP_EXT > b.len() {
                return None;
            }
            r.keys &= !BK_EXT;
            // (the flags' bits 8 to 31: three bytes, then the fourth's own meaning, frozen)
            r.flags |= (b[o] as u32 | (b[o + 1] as u32) << 8 | (b[o + 2] as u32) << 16) << 8;
            r.ext = Some([b[o + 3], b[o + 4], b[o + 5], b[o + 6]]);
            o += SNAP_EXT;
        }
        if r.keys & BK_PIECE != 0 {
            if o + SNAP_PIECE > b.len() {
                return None;
            }
            r.keys &= !BK_PIECE;
            let mut p = [0u8; 7];
            p.copy_from_slice(&b[o..o + SNAP_PIECE]);
            o += SNAP_PIECE;
            if p[0] & PIECE_GP != 0 {
                if o + 2 > b.len() {
                    return None;
                }
                r.gp = Some(u16_at(b, o));
                o += 2;
            }
            r.piece = Some(p);
        }
        s.balls.push(r);
    }
    if o + 3 <= b.len() && b[o] == SNAP_AB_MARK {
        let len = u16_at(b, o + 1);
        s.ab = Some((o + 3, (len as usize).min(b.len() - o - 3)));
        s.lens.push(len);
        o += 3 + len as usize;
    }
    while o + 3 <= b.len() && is_tag(b[o]) {
        let (mark, len) = (b[o], u16_at(b, o + 1));
        let have = (len as usize).min(b.len() - o - 3);
        s.tags.push((mark, o + 3, have));
        s.lens.push(len);
        if mark == SNAP_XK_MARK {
            let body = &b[o + 3..o + 3 + have];
            for k in (0..body.len().saturating_sub(1)).step_by(2) {
                if let Some(r) = s.balls.iter_mut().find(|r| r.id == body[k]) {
                    r.xk = body[k + 1];
                }
            }
        }
        if mark == SNAP_AJ_MARK {
            let body = &b[o + 3..o + 3 + have];
            for r in s.balls.iter_mut().filter(|r| r.flags & BF_AIR != 0) {
                r.aj = Some(body.contains(&r.id) as u8);
            }
        }
        o += 3 + len as usize;
    }
    if o < b.len() {
        s.props = Some(o);
    }
    Some(s)
}

/// a decoded frame written back as the room writes it (`raw`: the frame it was decoded from, for the blocks' bytes)
pub fn encode(s: &Snap, raw: &[u8]) -> Vec<u8> {
    let mut f = Vec::with_capacity(raw.len());
    f.push(BIN_SNAPSHOT);
    f.extend_from_slice(&s.tick.to_le_bytes());
    f.extend_from_slice(&s.ack.to_le_bytes());
    f.push(s.balls.len() as u8);
    f.push(s.buffer);
    for r in &s.balls {
        f.push(r.id);
        f.push(r.flags as u8);
        f.extend_from_slice(&r.x.to_le_bytes());
        f.extend_from_slice(&r.y.to_le_bytes());
        f.extend_from_slice(&r.vx.to_le_bytes());
        f.extend_from_slice(&r.vy.to_le_bytes());
        f.push(r.keys | if r.ext.is_some() { BK_EXT } else { 0 } | if r.piece.is_some() { BK_PIECE } else { 0 });
        f.extend_from_slice(&r.w.to_le_bytes());
        if r.flags & BF_AIR != 0 {
            f.extend_from_slice(&r.z.to_le_bytes());
            f.extend_from_slice(&r.vz.to_le_bytes());
        }
        if let Some(e) = r.ext {
            let hi = r.flags >> 8;
            f.extend_from_slice(&[hi as u8, (hi >> 8) as u8, (hi >> 16) as u8]);
            f.extend_from_slice(&e);
        }
        if let Some(p) = r.piece {
            f.extend_from_slice(&p);
            if let Some(gp) = r.gp {
                f.extend_from_slice(&gp.to_le_bytes());
            }
        }
    }
    let mut lens = s.lens.iter();
    if let Some((at, n)) = s.ab {
        f.push(SNAP_AB_MARK);
        f.extend_from_slice(&lens.next().copied().unwrap_or(n as u16).to_le_bytes());
        f.extend_from_slice(&raw[at..at + n]);
    }
    for &(mark, at, n) in &s.tags {
        f.push(mark);
        f.extend_from_slice(&lens.next().copied().unwrap_or(n as u16).to_le_bytes());
        f.extend_from_slice(&raw[at..at + n]);
    }
    if let Some(at) = s.props {
        f.extend_from_slice(&raw[at..]);
    }
    f
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn round_trip() {
        // two balls: one plain, one in the air with the extra and piece blocks and gravity powerups; an abilities' block,
        // the extra keys' tagged block and a props block
        let mut f = vec![BIN_SNAPSHOT];
        f.extend_from_slice(&77u32.to_le_bytes());
        f.extend_from_slice(&70u32.to_le_bytes());
        f.extend_from_slice(&[2, 3]);
        let ball = |f: &mut Vec<u8>, id: u8, flags: u8, keys: u8| {
            f.push(id);
            f.push(flags);
            for v in [1.5f32, 2.25, -0.125, 3.0] {
                f.extend_from_slice(&v.to_le_bytes());
            }
            f.push(keys);
            f.extend_from_slice(&0.5f32.to_le_bytes());
        };
        ball(&mut f, 1, 1 | 2, 5);
        ball(&mut f, 9, 1 | BF_AIR as u8, 3 | BK_EXT | BK_PIECE);
        f.extend_from_slice(&0.75f32.to_le_bytes());
        f.extend_from_slice(&(-1.0f32).to_le_bytes());
        f.extend_from_slice(&[4, 5, 6, 7, 8, 9, 10]);
        f.extend_from_slice(&[3 | PIECE_GP, 1, 2, 3, 4, 5, 6, 0x34, 0x12]);
        f.extend_from_slice(&[SNAP_AB_MARK, 2, 0, 0xee, 0xff]);
        f.extend_from_slice(&[SNAP_XK_MARK, 2, 0, 9, 1]);
        f.extend_from_slice(&[0xc7, 1, 2, 3]);
        let s = decode(&f).unwrap();
        assert_eq!(s.tick, 77);
        assert_eq!(s.ack, 70);
        assert_eq!(s.balls.len(), 2);
        assert_eq!(s.balls[1].flags, 1 | BF_AIR | (4 | 5 << 8 | 6 << 16) << 8);
        assert_eq!(s.balls[1].keys, 3);
        assert_eq!(s.balls[1].z, 0.75);
        assert_eq!(s.balls[1].gp, Some(0x1234));
        assert_eq!(s.balls[1].xk, 1);
        assert_eq!(s.props, Some(f.len() - 4));
        assert_eq!(encode(&s, &f), f);
    }
}
