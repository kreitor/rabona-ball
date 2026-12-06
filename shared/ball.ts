import { CONFIG } from './config';
import { collideSphereCapsule } from './collide';
import { vec3, type Vec3 } from './math';
import type { BallState } from './types';

const F = CONFIG.field;
const G = F.goal;
const B = CONFIG.ball;

const HALF_L = F.length / 2;
const HALF_W = F.width / 2;
const GOAL_HALF_W = G.width / 2;

/** Goal frame as capsule segments: two posts + crossbar per goal. */
const GOAL_FRAME: { a: Vec3; b: Vec3 }[] = [];
for (const s of [-1, 1]) {
  const x = s * HALF_L;
  GOAL_FRAME.push(
    { a: vec3(x, 0, -GOAL_HALF_W), b: vec3(x, G.height, -GOAL_HALF_W) },
    { a: vec3(x, 0, GOAL_HALF_W), b: vec3(x, G.height, GOAL_HALF_W) },
    { a: vec3(x, G.height, -GOAL_HALF_W), b: vec3(x, G.height, GOAL_HALF_W) },
  );
}

export function isGrounded(ball: BallState): boolean {
  return ball.pos.y <= B.radius + 1e-3 && Math.abs(ball.vel.y) < B.groundedVy;
}

/**
 * Advance the ball by dt with gravity, air drag, rolling friction and cage collisions.
 * Returns the largest impact speed this step (for sound/FX events).
 */
export function stepBall(ball: BallState, dt: number): number {
  const h = dt / B.substeps;
  let impact = 0;
  for (let i = 0; i < B.substeps; i++) {
    integrate(ball, h);
    impact = Math.max(impact, collideArena(ball));
  }
  return impact;
}

function integrate(ball: BallState, h: number): void {
  const { pos, vel } = ball;

  if (isGrounded(ball)) {
    // Rolling: no gravity (floor supports it), constant rolling-resistance deceleration.
    pos.y = B.radius;
    vel.y = 0;
    const speed = Math.hypot(vel.x, vel.z);
    if (speed > 0) {
      const k = Math.max(0, speed - B.rollingFriction * B.gravity * h) / speed;
      vel.x *= k;
      vel.z *= k;
    }
  } else {
    vel.y -= B.gravity * h;
  }

  // Quadratic air drag.
  const speed = Math.hypot(vel.x, vel.y, vel.z);
  if (speed > 0) {
    const k = Math.max(0, 1 - B.airDrag * speed * h);
    vel.x *= k;
    vel.y *= k;
    vel.z *= k;
  }

  pos.x += vel.x * h;
  pos.y += vel.y * h;
  pos.z += vel.z * h;
}

function collideArena(ball: BallState): number {
  const { pos, vel } = ball;
  const r = B.radius;
  let impact = 0;

  // Floor.
  if (pos.y < r) {
    pos.y = r;
    if (vel.y < 0) {
      impact = Math.max(impact, -vel.y);
      vel.y = -vel.y * B.restitution;
      if (vel.y < B.groundedVy) {
        vel.y = 0; // settle into rolling
      } else {
        vel.x *= B.bounceFriction;
        vel.z *= B.bounceFriction;
      }
    }
  }

  // Roof.
  if (pos.y > F.ceilingHeight - r) {
    pos.y = F.ceilingHeight - r;
    if (vel.y > 0) {
      impact = Math.max(impact, vel.y);
      vel.y = -vel.y * F.wallRestitution;
    }
  }

  // Side walls (z = ±HALF_W).
  for (const s of [-1, 1]) {
    if (s * pos.z > HALF_W - r) {
      pos.z = s * (HALF_W - r);
      if (s * vel.z > 0) {
        impact = Math.max(impact, Math.abs(vel.z));
        vel.z = -vel.z * F.wallRestitution;
        vel.x *= F.wallFriction;
        vel.y *= F.wallFriction;
      }
    }
  }

  // End walls (x = ±HALF_L) with goal mouths, and the goal boxes behind them.
  for (const s of [-1, 1]) {
    const depth = s * pos.x; // distance toward this end
    if (depth <= HALF_L - r) continue;

    const inMouth = Math.abs(pos.z) < GOAL_HALF_W && pos.y < G.height;
    const behindLine = depth > HALF_L;
    const insideBoxBounds = Math.abs(pos.z) < GOAL_HALF_W + r && pos.y < G.height + r;

    if ((!behindLine && !inMouth) || (behindLine && !insideBoxBounds)) {
      // Solid end wall (or the ball tunnelled past it outside the goal): push back into the field.
      pos.x = s * (HALF_L - r);
      if (s * vel.x > 0) {
        impact = Math.max(impact, Math.abs(vel.x));
        vel.x = -vel.x * F.wallRestitution;
        vel.y *= F.wallFriction;
        vel.z *= F.wallFriction;
      }
      continue;
    }

    if (!behindLine) continue; // entering the mouth; the frame collision handles posts

    // Inside the goal: back net, side nets, roof net.
    const backLimit = HALF_L + G.depth - r;
    if (depth > backLimit) {
      pos.x = s * backLimit;
      if (s * vel.x > 0) {
        impact = Math.max(impact, Math.abs(vel.x));
        vel.x = -vel.x * G.netRestitution;
        vel.y *= G.netFriction;
        vel.z *= G.netFriction;
      }
    }
    const sideLimit = GOAL_HALF_W - r;
    if (Math.abs(pos.z) > sideLimit) {
      const sz = Math.sign(pos.z);
      pos.z = sz * sideLimit;
      if (sz * vel.z > 0) {
        impact = Math.max(impact, Math.abs(vel.z));
        vel.z = -vel.z * G.netRestitution;
        vel.x *= G.netFriction;
        vel.y *= G.netFriction;
      }
    }
    const roofLimit = G.height - r;
    if (pos.y > roofLimit) {
      pos.y = roofLimit;
      if (vel.y > 0) {
        impact = Math.max(impact, vel.y);
        vel.y = -vel.y * G.netRestitution;
        vel.x *= G.netFriction;
        vel.z *= G.netFriction;
      }
    }
  }

  // Posts and crossbars.
  for (const seg of GOAL_FRAME) {
    impact = Math.max(
      impact,
      collideSphereCapsule(pos, vel, r, seg.a, seg.b, G.postRadius, G.postRestitution),
    );
  }

  return impact;
}

/** Which goal (if any) the ball has fully crossed into: +1 = +X goal, -1 = -X goal, 0 = none. */
export function goalSide(ball: BallState): -1 | 0 | 1 {
  const { pos } = ball;
  if (Math.abs(pos.z) >= GOAL_HALF_W || pos.y >= G.height) return 0;
  if (pos.x > HALF_L + B.radius) return 1;
  if (pos.x < -HALF_L - B.radius) return -1;
  return 0;
}
