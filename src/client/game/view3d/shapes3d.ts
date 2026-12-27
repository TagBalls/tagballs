/* Ball shapes in the 3D views (shared/shapes.ts): a cube, a football (an egg turned on its side), and the flat shapes
 stood up as thick tiles, each in units of the ball's radius (the mesh is scaled by it, like the sphere) with its
 middle at the origin. They wear the ball's texture (paintBall3d: the ball seen from above): the cube's every face
 shows it, the football wraps it round, and the flat shapes take it on top and bottom from straight above, sized so
 the art covers the shape as in 2D. */
import * as THREE from 'three';
import { SHAPES, SHAPE_CUBE, SHAPE_FOOTBALL } from '../../../shared/shapes';

const cache = new Map<number, THREE.BufferGeometry>();

export function shapeGeometry(shape: number): THREE.BufferGeometry {
  let g = cache.get(shape);
  if (g) return g;
  const S = SHAPES[shape];
  if (shape === SHAPE_CUBE) {
    const s = S.tall;
    g = new THREE.BoxGeometry(s, s, s);
  } else if (shape === SHAPE_FOOTBALL) {
    /* the outline's top half turned round its long axis: the profile y = b (1 - (x/a)²) as a lathe round y, then laid
       along x */
    const a = S.reach, b = S.tall / 2;
    const pts: THREE.Vector2[] = [];
    for (let i = 0; i <= 24; i++) {
      const y = -a + (2 * a * i) / 24;
      pts.push(new THREE.Vector2(Math.max(1e-3, b * (1 - (y / a) ** 2)), y));
    }
    g = new THREE.LatheGeometry(pts, 32);
    g.rotateZ(Math.PI / 2);
  } else {
    const sh = new THREE.Shape(S.outline.map(([x, y]) => new THREE.Vector2(x, -y)));
    const h = S.tall;
    g = new THREE.ExtrudeGeometry(sh, { depth: h, bevelEnabled: true, bevelThickness: 0.08, bevelSize: 0.06, bevelSegments: 2, curveSegments: 1 });
    /* (stood up: its outline on the floor plane, as in 2D, x east and z south) */
    g.translate(0, 0, -h / 2);
    g.rotateX(-Math.PI / 2);
    const p = g.getAttribute('position') as THREE.BufferAttribute, uv = g.getAttribute('uv') as THREE.BufferAttribute;
    const k = 1 / (2 * S.reach * 1.12);
    for (let i = 0; i < p.count; i++) uv.setXY(i, 0.5 + p.getX(i) * k, 0.5 - p.getZ(i) * k);
    uv.needsUpdate = true;
  }
  g.computeBoundingSphere();
  cache.set(shape, g);
  return g;
}

/* how high its middle sits over the floor, in radii */
export const shapeHalfHeight = (shape: number) => SHAPES[shape].tall / 2 + (shape > SHAPE_FOOTBALL ? 0.08 : 0);
/* how far it reaches, in radii (its shadow's size) */
export const shapeReach = (shape: number) => SHAPES[shape].reach;
