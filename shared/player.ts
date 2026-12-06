import { CONFIG } from './config';
import { clamp, DEG2RAD, lerp, turnToward, vec3 } from './math';
import {
  BUTTONS,
  type BallState,
  type Button,
  type KickKind,
  type MatchEvent,
  type PlayContext,
  type PlayerInput,
  type PlayerState,
  type Role,
  type Team,
} from './types';

const F = CONFIG.field;
const P = CONFIG.player;
const K = CONFIG.kick;
const S = CONFIG.slide;
const B = CONFIG.ball;

const KICK_CONE_COS = Math.cos((K.coneDeg / 2) * DEG2RAD);

export interface PlayerSpec {
  id: number;
  team: Team;
  role: Role;
  number: number;
  slotX: number;
  slotZ: number;
}

export function createPlayer(spec: PlayerSpec): PlayerState {
  return {
    ...spec,
    pos: vec3(spec.slotX, 0, spec.slotZ),
    vel: vec3(),
    facing: 0,
    prevButtons: { primary: false, secondary: false, shoot: false, keeperRush: false, sprint: false },
    shootHeld: false,
    shootHeldTime: 0,
    kickCooldown: 0,
    pendingKick: null,
    pendingPower: 0,
    pendingTimer: 0,
    slideTimer: 0,
    slideRecover: 0,
    slideCooldown: 0,
    slideDirX: 1,
    slideDirZ: 0,
    slideHit: false,
    keeperRushTimer: 0,
    controlLockout: 0,
  };
}

/** Put a player back on their formation slot with all transient action state cleared (kickoff). */
export function resetPlayer(p: PlayerState): void {
  const fresh = createPlayer(p);
  Object.assign(p, fresh);
  p.facing = p.team === 'home' ? 0 : Math.PI;
}

export function playContext(possession: Team | null, team: Team): PlayContext {
  return possession === null || possession === team ? 'attack' : 'defence';
}

/** 0..1 shot charge for the current press of the shoot button. */
export function chargeRatio(p: PlayerState): number {
  return p.shootHeld ? clamp(p.shootHeldTime / K.maxChargeTime, 0, 1) : 0;
}

export function isSliding(p: PlayerState): boolean {
  return p.slideTimer > 0 || p.slideRecover > 0;
}

/** What this player did this step that the match needs to know about. */
export interface PlayerStepResult {
  kicked: boolean;
  /** A sliding tackle connected with the ball. */
  tackled: boolean;
  /** W pressed while defending: send this team's keeper at the ball. */
  keeperRush: boolean;
}

/**
 * Advance one player: movement, sprint, and the context-sensitive actions.
 * Pushes kick/slide/tackle events into `events`.
 */
export function stepPlayer(
  p: PlayerState,
  ball: BallState,
  input: PlayerInput,
  context: PlayContext,
  dt: number,
  events: MatchEvent[],
): PlayerStepResult {
  const pressed = (b: Button) => input[b] && !p.prevButtons[b];
  const result: PlayerStepResult = { kicked: false, tackled: false, keeperRush: false };

  p.kickCooldown = Math.max(0, p.kickCooldown - dt);
  p.slideCooldown = Math.max(0, p.slideCooldown - dt);
  p.controlLockout = Math.max(0, p.controlLockout - dt);
  p.keeperRushTimer = Math.max(0, p.keeperRushTimer - dt);

  if (p.slideTimer > 0) {
    result.tackled = stepSlide(p, ball, dt, events);
  } else if (p.slideRecover > 0) {
    p.slideRecover = Math.max(0, p.slideRecover - dt);
    approachVelocity(p, 0, 0, P.deceleration * dt);
    integrate(p, dt);
  } else {
    // ---- movement
    let move = readMove(input);
    if (context === 'defence' && input.primary) move = followBall(p, ball);
    const speed =
      P.maxSpeed * (input.sprint ? P.sprintMultiplier : 1) * (p.shootHeld ? P.chargeSpeedMultiplier : 1);
    const rate = (move.mag > 0.01 ? P.acceleration : P.deceleration) * dt;
    approachVelocity(p, move.x * speed, move.z * speed, rate);
    integrate(p, dt);
    if (move.mag > P.turnInputThreshold) {
      p.facing = turnToward(p.facing, Math.atan2(move.z, move.x), P.turnRate * dt);
    }

    // ---- actions
    if (context === 'attack') {
      if (pressed('primary')) requestKick(p, 'pass', 0);
      if (pressed('secondary')) requestKick(p, 'lob', 0);
      if (input.shoot) {
        if (p.shootHeld) p.shootHeldTime += dt;
        else {
          p.shootHeld = true;
          p.shootHeldTime = 0;
        }
      } else if (p.shootHeld) {
        requestKick(p, 'shot', chargeRatio(p));
        p.shootHeld = false;
        p.shootHeldTime = 0;
      }
    } else {
      p.shootHeld = false;
      p.shootHeldTime = 0;
      if (pressed('secondary') && p.slideCooldown === 0) startSlide(p, input, events);
      if (pressed('keeperRush')) result.keeperRush = true;
    }
  }

  // ---- buffered kick fires as soon as the ball is in reach
  if (p.pendingKick) {
    p.pendingTimer -= dt;
    if (p.pendingTimer <= 0 || isSliding(p)) p.pendingKick = null;
    else if (p.kickCooldown === 0 && ballInKickRange(p, ball)) {
      kick(p, ball, input, p.pendingKick, p.pendingPower);
      events.push({ type: 'kick', player: p.id, kind: p.pendingKick, power: p.pendingPower });
      p.pendingKick = null;
      result.kicked = true;
    }
  }

  for (const b of BUTTONS) p.prevButtons[b] = input[b];
  return result;
}

// ------------------------------------------------------------------ movement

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

/** Auto-follow: steer at the ball (and whoever is on it), easing off at the stand-off distance. */
function followBall(p: PlayerState, ball: BallState): { x: number; z: number; mag: number } {
  const dx = ball.pos.x - p.pos.x;
  const dz = ball.pos.z - p.pos.z;
  const dist = Math.hypot(dx, dz);
  const gap = dist - (P.radius + B.radius + P.followStandOff);
  if (dist < 1e-4 || gap <= 0) return { x: 0, z: 0, mag: 0 };
  const mag = clamp(gap / 1.5, 0.2, 1); // slow down on approach
  return { x: (dx / dist) * mag, z: (dz / dist) * mag, mag };
}

function approachVelocity(p: PlayerState, tx: number, tz: number, rate: number): void {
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
}

function integrate(p: PlayerState, dt: number): void {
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
}

// ------------------------------------------------------------------ kicking

function requestKick(p: PlayerState, kind: KickKind, power: number): void {
  p.pendingKick = kind;
  p.pendingPower = power;
  p.pendingTimer = K.bufferTime;
}

function kick(p: PlayerState, ball: BallState, input: PlayerInput, kind: KickKind, power: number): void {
  // Aim with the stick if pushed, otherwise straight ahead.
  const move = readMove(input);
  let dirX = Math.cos(p.facing);
  let dirZ = Math.sin(p.facing);
  if (move.mag > P.turnInputThreshold) {
    dirX = move.x / move.mag;
    dirZ = move.z / move.mag;
  }

  let horizontal: number;
  let vy: number;
  if (kind === 'pass') {
    horizontal = K.pass.speed;
    vy = K.pass.lift;
  } else {
    const speed = kind === 'lob' ? K.lob.speed : lerp(K.shot.minSpeed, K.shot.maxSpeed, power);
    const lift =
      (kind === 'lob' ? K.lob.liftDeg : lerp(K.shot.minLiftDeg, K.shot.maxLiftDeg, power)) * DEG2RAD;
    horizontal = speed * Math.cos(lift);
    vy = speed * Math.sin(lift);
  }

  ball.vel.x = dirX * horizontal + p.vel.x * K.inheritPlayerVelocity;
  ball.vel.z = dirZ * horizontal + p.vel.z * K.inheritPlayerVelocity;
  ball.vel.y = vy;
  p.kickCooldown = K.cooldown;
  p.controlLockout = CONFIG.control.kickLockout;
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

// ------------------------------------------------------------------ sliding tackle

function startSlide(p: PlayerState, input: PlayerInput, events: MatchEvent[]): void {
  const move = readMove(input);
  if (move.mag > P.turnInputThreshold) p.facing = Math.atan2(move.z, move.x);
  p.slideDirX = Math.cos(p.facing);
  p.slideDirZ = Math.sin(p.facing);
  p.vel.x = p.slideDirX * S.speed;
  p.vel.z = p.slideDirZ * S.speed;
  p.slideTimer = S.duration;
  p.slideCooldown = S.cooldown;
  p.slideHit = false;
  p.pendingKick = null;
  events.push({ type: 'slide', team: p.team });
}

/** Returns true if the slide connected with the ball this step. */
function stepSlide(p: PlayerState, ball: BallState, dt: number, events: MatchEvent[]): boolean {
  const speed = Math.max(0, Math.hypot(p.vel.x, p.vel.z) - S.friction * dt);
  p.vel.x = p.slideDirX * speed;
  p.vel.z = p.slideDirZ * speed;
  integrate(p, dt);

  p.slideTimer -= dt;
  if (p.slideTimer <= 0) {
    p.slideTimer = 0;
    p.slideRecover = S.recoverTime;
  }

  if (p.slideHit || ball.pos.y > K.maxBallHeight) return false;
  const dist = Math.hypot(ball.pos.x - p.pos.x, ball.pos.z - p.pos.z);
  if (dist > P.radius + B.radius + S.reach) return false;

  p.slideHit = true;
  ball.vel.x = p.slideDirX * S.ballSpeed;
  ball.vel.z = p.slideDirZ * S.ballSpeed;
  ball.vel.y = 0;
  events.push({ type: 'tackle', team: p.team });
  return true;
}
