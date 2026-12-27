/* The chase camera's heading and camera-relative controls. No three.js here, so
   Play.tsx and the unit test (scripts/view3d-keys-test.ts) load it without the 3D chunk.

   Heading: the way your ball rolls, smoothed, held while it's nearly still or backing up (so reversing never swings
   the camera round, which would flip what "back" means and rock you to and fro).

   Camera-relative keys: the game only knows 4 digital keys (8 directions). Your wish in the camera's frame (up is
   forward) is turned into a world direction each tick and snapped to the nearest of the 8, with hysteresis so a
   heading near a boundary doesn't flicker between two. Prediction and the server only ever see the plain keys. */
import { KEY_DOWN, KEY_LEFT, KEY_RIGHT, KEY_UP } from '../../../shared/constants';

const MOVE = KEY_UP | KEY_DOWN | KEY_LEFT | KEY_RIGHT;
/* the 8 world directions, sector i at i * 45° from +x (map y points down, so 90° is down the screen) */
const SECTOR_KEYS = [KEY_RIGHT, KEY_RIGHT | KEY_DOWN, KEY_DOWN, KEY_DOWN | KEY_LEFT, KEY_LEFT, KEY_LEFT | KEY_UP, KEY_UP, KEY_UP | KEY_RIGHT];
const STEP = Math.PI / 4;
/* how far past a sector's edge the wish must go before the next sector takes over */
const HYSTERESIS = (10 * Math.PI) / 180;

const wrapAngle = (a: number) => {
  a %= Math.PI * 2;
  if (a > Math.PI) a -= Math.PI * 2;
  if (a < -Math.PI) a += Math.PI * 2;
  return a;
};

/* the move keys' wish in the camera's frame: forward (up) and right, each -1, 0 or 1 */
export function wishOf(keys: number) {
  return { fwd: (keys & KEY_UP ? 1 : 0) - (keys & KEY_DOWN ? 1 : 0), right: (keys & KEY_RIGHT ? 1 : 0) - (keys & KEY_LEFT ? 1 : 0) };
}

export class CamRelKeys {
  /* the sector sent last (-1: none) */
  private sector = -1;
  /* Plain keys in, world keys out, for a camera looking along `heading` (radians, map frame: 0 is +x, π/2 is down). */
  map(keys: number, heading: number): number {
    const { fwd, right } = wishOf(keys);
    const rest = keys & ~MOVE;
    if (!fwd && !right) {
      this.sector = -1;
      return rest;
    }
    /* camera frame to world: forward is (cos h, sin h); right is that turned a quarter clockwise on screen */
    const fx = Math.cos(heading), fy = Math.sin(heading);
    const wx = fwd * fx - right * fy, wy = fwd * fy + right * fx;
    const a = Math.atan2(wy, wx);
    let s = ((Math.round(a / STEP) % 8) + 8) % 8;
    /* keep the last sector while the wish is still within its half-width plus the margin */
    if (this.sector >= 0 && s !== this.sector && Math.abs(wrapAngle(a - this.sector * STEP)) < STEP / 2 + HYSTERESIS) s = this.sector;
    this.sector = s;
    return rest | SECTOR_KEYS[s];
  }
  reset() {
    this.sector = -1;
  }
}

/* The chase camera's heading. */
export class Heading {
  angle: number;
  /* a test or the page can pin it (e2e: window.__game3d.lockHeading) */
  locked: number | null = null;
  /* mouse look (cam3dMore.ts): the mouse turns it (turn()), the ball's motion doesn't */
  manual = false;
  constructor(angle = -Math.PI / 2) {
    this.angle = angle;
  }
  /* vx, vy: the ball's speed (tiles/s); dt in seconds; backing: you're holding back (a camera-relative wish with no
     forward part), so a ball rolling against the heading holds it */
  update(vx: number, vy: number, dt: number, backing = false) {
    if (this.locked !== null) {
      this.angle = this.locked;
      return this.angle;
    }
    if (this.manual) return this.angle;
    const sp = Math.hypot(vx, vy);
    /* nearly still: hold */
    if (sp < 0.6) return this.angle;
    const want = Math.atan2(vy, vx);
    const diff = wrapAngle(want - this.angle);
    /* rolling backward relative to the camera: hold while you're backing up; otherwise (bumped) turn slowly */
    const against = Math.abs(diff) > (110 * Math.PI) / 180;
    if (against && backing) return this.angle;
    /* faster balls turn the camera sooner; slow drifts barely move it */
    const rate = (against ? 0.6 : 2.6) * Math.min(1, (sp - 0.6) / 2.5);
    this.angle = wrapAngle(this.angle + diff * (1 - Math.exp(-rate * dt)));
    return this.angle;
  }
  /* turned by the mouse (mouse look) */
  turn(d: number) {
    this.angle = wrapAngle(this.angle + d);
  }
  /* jump to a direction (a respawn) */
  set(a: number) {
    this.angle = wrapAngle(a);
  }
}
