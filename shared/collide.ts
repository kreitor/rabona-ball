import type { Vec3 } from './math';

/**
 * Resolve a sphere against a capsule (segment a→b inflated by segRadius).
 * Mutates pos/vel. Returns the closing speed of the impact, or 0 if none.
 * `segVel` is the obstacle's velocity (for moving bodies like players).
 */
export function collideSphereCapsule(
  pos: Vec3,
  vel: Vec3,
  radius: number,
  a: Vec3,
  b: Vec3,
  segRadius: number,
  restitution: number,
  segVel?: Vec3,
): number {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const abz = b.z - a.z;
  const len2 = abx * abx + aby * aby + abz * abz;
  let t = len2 > 0 ? ((pos.x - a.x) * abx + (pos.y - a.y) * aby + (pos.z - a.z) * abz) / len2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;

  let nx = pos.x - (a.x + abx * t);
  let ny = pos.y - (a.y + aby * t);
  let nz = pos.z - (a.z + abz * t);
  const minDist = radius + segRadius;
  const dist2 = nx * nx + ny * ny + nz * nz;
  if (dist2 >= minDist * minDist) return 0;

  const dist = Math.sqrt(dist2);
  if (dist > 1e-6) {
    nx /= dist;
    ny /= dist;
    nz /= dist;
  } else {
    nx = 1;
    ny = 0;
    nz = 0;
  }

  const push = minDist - dist;
  pos.x += nx * push;
  pos.y += ny * push;
  pos.z += nz * push;

  const rvx = vel.x - (segVel?.x ?? 0);
  const rvy = vel.y - (segVel?.y ?? 0);
  const rvz = vel.z - (segVel?.z ?? 0);
  const vn = rvx * nx + rvy * ny + rvz * nz;
  if (vn >= 0) return 0;

  const j = -(1 + restitution) * vn;
  vel.x += nx * j;
  vel.y += ny * j;
  vel.z += nz * j;
  return -vn;
}
