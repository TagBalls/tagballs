/* A ball's body as the non-engine sim files read it (delete-patch-a2): only the members they call, so they need no
   Box2D type (b2/geom.ts, deleted with the engine). The engine's B3Body has each of them, so every caller passes it
   as before; types only, erased at build. Leaves with no module of their own are listed in
   scripts/sim-data-leaf-test.mjs (TYPE_LEAVES), which checks they stay leaves. */
import type { Shape, ShapeType, Vec2, Vec2Value } from './geom';
type V = { x: number; y: number };
/* shared/boost.ts: the meter is keyed by the body; Boost reads and sets its velocity; pads read where it is */
export interface BoostBody {
  getPosition(): V;
  getLinearVelocity(): V;
  setLinearVelocity(v: V): void;
  isActive(): boolean;
}
/* simData/ballState.ts and worldLists.ts (pred-out slices B and C): a ball's body as they read it (its first fixture's
   radius and collision group, its user data, the next body in its world) and a world as they read it (its body list).
   Keys of their weak maps: the engine's B3Body and B3World fit, and so do the page's records with the same members. */
export interface BallFixtureLike {
  getShape(): { getRadius(): number };
  getFilterCategoryBits(): number;
}
export interface BallBodyLike {
  getFixtureList(): BallFixtureLike | null;
  getUserData(): unknown;
  getNext(): BallBodyLike | null;
}
export interface WorldLike {
  getBodyList(): BallBodyLike | null;
}

type BodyKind = 'static' | 'kinematic' | 'dynamic';
type MassOut = { mass: number; center: Vec2Value; I: number };
/* (a fixture as made: b2/world.ts PlanckFixtureDef, rec.ts RecFixtureDef) */
interface FixtureDefLike {
  friction?: number;
  restitution?: number;
  density?: number;
  isSensor?: boolean;
  filterCategoryBits?: number;
  filterMaskBits?: number;
  filterGroupIndex?: number;
  userData?: unknown;
}
export interface FixtureLike extends BallFixtureLike {
  getBody(): BodyLike;
  getShape(): Shape;
  getType(): ShapeType;
  getNext(): FixtureLike | null;
  getUserData(): unknown;
  setUserData(u: unknown): void;
  isSensor(): boolean;
  getDensity(): number;
  setDensity(d: number): void;
  getFriction(): number;
  getRestitution(): number;
  setFriction(f: number): void;
  setRestitution(r: number): void;
  getFilterCategoryBits(): number;
  getFilterMaskBits(): number;
  getFilterGroupIndex(): number;
  setFilterData(f: { groupIndex: number; categoryBits: number; maskBits: number }): void;
}
export interface BodyLike extends BallBodyLike {
  getWorld(): PageWorldLike;
  getNext(): BodyLike | null;
  getUserData(): unknown;
  setUserData(u: unknown): void;
  getFixtureList(): FixtureLike | null;
  getType(): BodyKind;
  isStatic(): boolean;
  isDynamic(): boolean;
  isKinematic(): boolean;
  setType(t: BodyKind): void;
  setStatic(): void;
  setDynamic(): void;
  setKinematic(): void;
  getPosition(): Vec2;
  getLinearVelocity(): Vec2;
  getAngularVelocity(): number;
  getAngle(): number;
  getTransform(): { p: Vec2Value; q: { c: number; s: number } };
  getWorldCenter(): Vec2;
  getLocalCenter(): Vec2;
  getLinearVelocityFromWorldPoint(p: Vec2Value): Vec2;
  getLinearVelocityFromLocalPoint(p: Vec2Value): Vec2;
  getWorldPoint(p: Vec2Value): Vec2;
  getLocalPoint(p: Vec2Value): Vec2;
  getWorldVector(v: Vec2Value): Vec2;
  getLocalVector(v: Vec2Value): Vec2;
  setPosition(p: Vec2Value): void;
  setAngle(a: number): void;
  setTransform(p: Vec2Value, angle: number): void;
  setLinearVelocity(v: Vec2Value): void;
  setAngularVelocity(w: number): void;
  getLinearDamping(): number;
  getAngularDamping(): number;
  setLinearDamping(c: number): void;
  setAngularDamping(c: number): void;
  getGravityScale(): number;
  setGravityScale(g: number): void;
  isFixedRotation(): boolean;
  setFixedRotation(on: boolean): void;
  isBullet(): boolean;
  setBullet(on: boolean): void;
  setAwake(on: boolean): void;
  isSleepingAllowed(): boolean;
  setSleepThreshold(v: number): void;
  setRestRule(on: boolean): void;
  setSleepingAllowed(on: boolean): void;
  isActive(): boolean;
  isEnabled(): boolean;
  setEnabled(on: boolean): void;
  setActive(on: boolean): void;
  getMass(): number;
  getInertia(): number;
  getMassData(out?: MassOut): MassOut;
  setMassData(m: MassOut): void;
  resetMassData(): void;
  createFixture(a: Shape | (FixtureDefLike & { shape: Shape }), b?: number | FixtureDefLike): FixtureLike;
  destroyFixture(f: FixtureLike): void;
}
export interface JointLike {
  getType(): 'revolute-joint' | 'prismatic-joint';
  getBodyA(): BodyLike;
  getBodyB(): BodyLike;
  getNext(): JointLike | null;
  getUserData(): unknown;
  setUserData(u: unknown): void;
  enableMotor(on: boolean): void;
  setMotorSpeed(s: number): void;
  getMotorSpeed(): number;
  setMaxMotorTorque(t: number): void;
  setMaxMotorForce(t: number): void;
  isMotorEnabled(): boolean;
}
export interface PageWorldLike extends WorldLike {
  getBodyList(): BodyLike | null;
  getJointList(): JointLike | null;
  getBodyCount(): number;
  getGravity(): Vec2;
  setGravity(g: Vec2Value): void;
  setLazy(on: boolean): void;
  setRound(): void;
  setHook: (() => void) | null;
  quiet: Set<string>;
  readonly opt: { dt: number; restitutionThreshold: number };
}
/* (pred-e2) A world as the builders in the leaves make bodies in it (simData/pieces.ts, trapWorld.ts, sitter.ts,
   pitWorld.ts; client/game/pageWorld.ts): the page's records (rec.ts RecWorld) and the engine's B3World both fit. A
   body as made (b2/world.ts PlanckBodyDef, rec.ts RecBodyDef). */
interface BodyDefLike {
  type?: BodyKind;
  position?: Vec2Value;
  angle?: number;
  linearVelocity?: Vec2Value;
  angularVelocity?: number;
  linearDamping?: number;
  angularDamping?: number;
  fixedRotation?: boolean;
  bullet?: boolean;
  gravityScale?: number;
  allowSleep?: boolean;
  awake?: boolean;
  active?: boolean;
  userData?: unknown;
}
export interface BuildWorldLike extends PageWorldLike {
  createBody(def?: BodyDefLike): BodyLike;
  destroyBody(b: BodyLike): void;
  createJoint(j: unknown): JointLike | null;
}

/* (delete-patch d2a) What the engine-free shared modules call on a world besides the above, so none of them needs a
   Box2D type: a ray cast (eggball.ts eggThrowStart, minis/dodge.ts, minis/dungeon.ts shotReach), the contact
   listeners (boostball.ts installBoostball), and a world that hands back its own body type (eggball.ts createEgg,
   minis/volley.ts createVolley, moverBodies.ts makeKinematic: the engine's B3World returns a B3Body as before, the
   page's records a RecBody). The engine's B3World, B3Fixture and B3Contact fit. */
interface RayFixtureLike {
  getFilterCategoryBits(): number;
  isSensor(): boolean;
}
export interface RayWorldLike {
  rayCast(a: Vec2Value, b: Vec2Value, cb: (f: RayFixtureLike, p: Vec2, n: Vec2, frac: number) => number): void;
}
