import { Circle, Polygon, Vec2 } from './geom';
import { PHYS } from '../constants';
import type { Phys } from '../rules';
import { ABIL } from '../abilitySets';
import { SHAPES, SHAPE_BOX, SHAPE_SPIN_DAMP } from '../shapes';
import { bodyShape, heavyOn, powerOf, worldShape } from './ballState';
import type { BodyLike } from './bodyLike';

/* (physics.ts shapeFixtures) */
function shapeFixtures(body: BodyLike, shape: number, r: number, density: number, friction: number, restitution: number, cat: number, mask: number) {
  const boxy = shape === SHAPE_BOX;
  for (const part of SHAPES[shape].parts) {
    const poly = new Polygon(part.map(([x, y]) => Vec2(x * r, y * r)));
    (poly as unknown as { getRadius(): number }).getRadius = () => r;
    body.createFixture({ shape: poly, density, friction: boxy ? 0 : friction, restitution, filterCategoryBits: cat, filterMaskBits: mask });
  }
  bodyShape.set(body, shape);
  body.setAngularDamping(SHAPE_SPIN_DAMP);
  if (boxy) {
    if (body.getAngle() !== 0) body.setTransform(body.getPosition(), 0);
    body.setFixedRotation(true);
  } else if (body.isFixedRotation()) body.setFixedRotation(false);
}

/* (physics.ts fitBall) */
export function fitBall(body: BodyLike, phys: Phys = PHYS) {
  const p = powerOf(body);
  const f = body.getFixtureList();
  if (!f) return;
  const r = phys.ballRadius * p.scale, rest = p.bounce || phys.wallRestitution;
  const dens = heavyOn(p) ? p.density * ABIL.heavy.mass : p.density;
  const want = worldShape.get(body.getWorld()) ?? 0, has = bodyShape.get(body) ?? 0;
  if (want === has && f.getShape().getRadius() === r && f.getDensity() === dens && f.getRestitution() === rest) return;
  const cat = f.getFilterCategoryBits(), mask = f.getFilterMaskBits();
  if (!want && !has) {
    body.destroyFixture(f);
    body.createFixture({ shape: new Circle(r), density: dens, friction: phys.ballFriction, restitution: rest, filterCategoryBits: cat, filterMaskBits: mask });
    return;
  }
  for (let g = body.getFixtureList(); g; g = body.getFixtureList()) body.destroyFixture(g);
  if (want) shapeFixtures(body, want, r, dens, phys.ballFriction, rest, cat, mask);
  else {
    body.createFixture({ shape: new Circle(r), density: dens, friction: phys.ballFriction, restitution: rest, filterCategoryBits: cat, filterMaskBits: mask });
    bodyShape.delete(body);
    body.setAngularDamping(phys.angularDamping);
    if (body.isFixedRotation()) body.setFixedRotation(false);
  }
}
