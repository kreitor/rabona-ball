import { CONFIG } from './config';
import { clamp, DEG2RAD, lerp, turnToward } from './math';
import type { BallState, KickKind, PlayerInput, PlayerState } from './types';

const F = CONFIG.field;
const P = CONFIG.player;
const K = CONFIG.kick;
const B = CONFIG.ball;

const KICK_CONE_COS = Math.cos((K.coneDeg / 2) * DEG2RAD);

/** Normalised stick vector (length ≤ 1) and its magnitude. */
function readMove(input: PlayerInput): { x: number; z: number; mag: number } {
  let x = input.moveX;
  let z = input.moveZ;
  const len = Math.hypot(x, z);
  if (len > 1) {
    x /= len;
    z /= len;
  }
  return { x, z, mag: Math.min(len, 1) };
}

export function stepPlayerMovement(p: PlayerState, input: PlayerInput, dt: number): void {
  const move = readMove(input);
  const maxSpeed = P.maxSpeed * (p.kickHeld ? P.chargeSpeedMultiplier : 1);
  const tx = move.x * maxSpeed;
  const tz = move.z * maxSpeed;

  const rate = (move.mag > 0.01 ? P.acceleration : P.deceleration) * dt;
  const dx = tx - p.vel.x;
  const dz = tz - p.vel.z;
  const d = Math.hypot(dx, dz);
  if (d > rate) {
    p.vel.x += (dx / d) * rate;
    p.vel.z += (dz / d) * rate;
  } else {
    p.vel.x = tx;
    p.vel.z = tz;
  }

  p.pos.x += p.vel.x * dt;
  p.pos.z += p.vel.z * dt;

  // Players stay on the pitch (they can't walk into the goals).
  const limX = F.length / 2 - P.radius;
  const limZ = F.width / 2 - P.radius;
  if (Math.abs(p.pos.x) > limX) {
    p.pos.x = clamp(p.pos.x, -limX, limX);
    p.vel.x = 0;
  }
  if (Math.abs(p.pos.z) > limZ) {
    p.pos.z = clamp(p.pos.z, -limZ, limZ);
    p.vel.z = 0;
  }

  if (move.mag > P.turnInputThreshold) {
    p.facing = turnToward(p.facing, Math.atan2(move.z, move.x), P.turnRate * dt);
  }
}

/** 0..1 shot charge for the current press (0 while still within the tap window). */
export function chargeRatio(p: PlayerState): number {
  if (!p.kickHeld) return 0;
  return clamp((p.kickHeldTime - K.tapMaxTime) / K.maxChargeTime, 0, 1);
}

export interface KickResult {
  kind: KickKind;
  power: number;
}

/**
 * Track the kick button. Tap → ground pass on release; hold → charge, shot on release.
 * Returns the kick performed this step, if any.
 */
export function updateKick(
  p: PlayerState,
  ball: BallState,
  input: PlayerInput,
  dt: number,
): KickResult | null {
  p.kickCooldown = Math.max(0, p.kickCooldown - dt);

  if (input.kick) {
    if (p.kickHeld) p.kickHeldTime += dt;
    else {
      p.kickHeld = true;
      p.kickHeldTime = 0;
    }
    return null;
  }
  if (!p.kickHeld) return null;

  // Button released this step.
  const heldTime = p.kickHeldTime;
  const charge = chargeRatio(p);
  p.kickHeld = false;
  p.kickHeldTime = 0;
  if (p.kickCooldown > 0 || !ballInKickRange(p, ball)) return null;

  // Aim with the stick if pushed, otherwise straight ahead.
  const move = readMove(input);
  let dirX = Math.cos(p.facing);
  let dirZ = Math.sin(p.facing);
  if (move.mag > P.turnInputThreshold) {
    dirX = move.x / move.mag;
    dirZ = move.z / move.mag;
  }

  const kind: KickKind = heldTime <= K.tapMaxTime ? 'pass' : 'shot';
  let horizontal: number;
  let vy: number;
  if (kind === 'pass') {
    horizontal = K.pass.speed;
    vy = K.pass.lift;
  } else {
    const speed = lerp(K.shot.minSpeed, K.shot.maxSpeed, charge);
    const lift = lerp(K.shot.minLiftDeg, K.shot.maxLiftDeg, charge) * DEG2RAD;
    horizontal = speed * Math.cos(lift);
    vy = speed * Math.sin(lift);
  }

  ball.vel.x = dirX * horizontal + p.vel.x * K.inheritPlayerVelocity;
  ball.vel.z = dirZ * horizontal + p.vel.z * K.inheritPlayerVelocity;
  ball.vel.y = vy;
  p.kickCooldown = K.cooldown;
  return { kind, power: kind === 'pass' ? 0 : charge };
}

function ballInKickRange(p: PlayerState, ball: BallState): boolean {
  if (ball.pos.y > K.maxBallHeight) return false;
  const dx = ball.pos.x - p.pos.x;
  const dz = ball.pos.z - p.pos.z;
  const dist = Math.hypot(dx, dz);
  if (dist > P.radius + B.radius + K.reach) return false;
  if (dist < 1e-4) return true;
  return (dx * Math.cos(p.facing) + dz * Math.sin(p.facing)) / dist >= KICK_CONE_COS;
}
