import type { BodyLike as Body } from '../../shared/simData/bodyLike';
import { DT, KEY_ITEM, POWER } from '../../shared/constants';
import type { Phys } from '../../shared/rules';
import { powerOf, type BallPower, type BallUserData } from '../../shared/simData/ballState';
import { extras as worldLists } from '../../shared/simData/worldLists';
import { bindAir, flying, groundVz, setFlying, type Air } from '../../shared/air';
import { shellOfWorld } from '../../shared/shell';
import { ITEM, itemOfCode, ITEM_UNLIMITED, type ItemKind } from '../../shared/simData/items';
import { itemOf } from '../../shared/simData/itemState';
import { blinkTarget, dashAim } from './guess';

/* (physics.ts dash: up to dashSpeed more along the aim, never past top speed plus a dash along that line) */
function dash(body: Body, keys: number, phys: Phys, pw: BallPower) {
  const u = dashAim(body, keys);
  if (!u) return;
  const [ux, uy] = u;
  const v = body.getLinearVelocity();
  const along = v.x * ux + v.y * uy;
  const add = Math.max(0, Math.min(POWER.dashSpeed, phys.maxSpeed + POWER.dashSpeed - along));
  body.setLinearVelocity({ x: v.x + ux * add, y: v.y + uy * add });
  pw.dash--;
  pw.dashCd = POWER.dashCooldown;
}
/* (physics.ts blink: to the farthest clear spot along the aim, the warp noted on the world's record) */
function blink(body: Body, keys: number, pw: BallPower) {
  const to = blinkTarget(body, keys, pw);
  if (!to) return;
  const p = body.getPosition(), x0 = p.x, y0 = p.y;
  body.setTransform({ x: to[0], y: to[1] }, body.getAngle());
  (worldLists.get(body.getWorld())!.blinking ??= []).push({ id: (body.getUserData() as BallUserData | null)?.id ?? -1, x0, y0, x1: to[0], y1: to[1] });
  pw.blink--;
  pw.dashCd = POWER.blinkCooldown;
}
/* physics.ts itemDash and itemBlink: one use by the very same move, the powerup's own charges left alone; true when it
   went */
function itemDash(body: Body, keys: number, phys: Phys) {
  const pw = powerOf(body), had = pw.dash;
  pw.dash = 1;
  dash(body, keys, phys, pw);
  const went = pw.dash === 0;
  pw.dash = had;
  return went;
}
function itemBlink(body: Body, keys: number) {
  const pw = powerOf(body), had = pw.blink;
  pw.blink = 1;
  blink(body, keys, pw);
  const went = pw.blink === 0;
  pw.blink = had;
  return went;
}

/* (items.ts hover: off the floor, or already up at least the lift again; on a gravity map up at ITEM.hoverUp at least) */
function hover(body: Body, air: Air, gravity: boolean): boolean {
  if (gravity) {
    const v = body.getLinearVelocity();
    if (v.y > -ITEM.hoverUp) body.setLinearVelocity({ x: v.x, y: -ITEM.hoverUp });
    return true;
  }
  if (shellOfWorld(body.getWorld())) return false;
  bindAir(body, air);
  if (flying(air)) {
    if (air.z >= ITEM.hoverMax) return false;
    air.vz = Math.max(air.vz, ITEM.hoverLift);
    return true;
  }
  air.vz = ITEM.hoverLift + groundVz(body);
  air.z = ITEM.hoverLift * DT;
  setFlying(body, true);
  return true;
}

/* items.ts itemStep: one tick of the Item key for your ball, before its input; returns the kind used or null */
export function itemStep(body: Body, air: Air, keys: number, gravity: boolean, phys: Phys, live: boolean): ItemKind | null {
  const s = itemOf(body);
  const down = (keys & KEY_ITEM) !== 0;
  const fresh = down && !s.key;
  s.key = down;
  if (s.cd > 0) s.cd--;
  if (!fresh || !s.k || s.n <= 0 || s.cd > 0 || !live || !body.isActive()) return null;
  const pw = powerOf(body);
  if (pw.frozen > 0 || pw.stun > 0 || pw.can) return null;
  const kind = itemOfCode(s.k);
  if (!kind) return null;
  let went: boolean;
  switch (kind) {
    case 'dash': went = itemDash(body, keys, phys); break;
    case 'blink': went = itemBlink(body, keys); break;
    case 'hover': went = hover(body, air, gravity); break;
    case 'mine': went = !flying(air); break;
    default: went = true;
  }
  if (!went) return null;
  if (s.n !== ITEM_UNLIMITED) s.n--;
  if (s.n <= 0) s.k = s.m = 0;
  s.cd = ITEM.rest;
  return kind;
}
