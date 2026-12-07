import { CONFIG } from './config';
import { clamp, DEG2RAD, vec3 } from './math';
import type { Vec3 } from './math';
import type { MatchEvent, MatchState, PlayerInput, PlayerState, Team } from './types';

const F = CONFIG.field;
const KP = CONFIG.keeper;
const P = CONFIG.player;
const B = CONFIG.ball;
const HALF_L = F.length / 2;

/** Is this point inside the penalty area in front of `team`'s own goal? */
export function inOwnPenaltyArea(team: Team, pos: Vec3): boolean {
  const goalX = team === 'home' ? -HALF_L : HALF_L;
  return Math.abs(pos.x - goalX) <= F.penaltyArea.depth && Math.abs(pos.z) <= F.penaltyArea.width / 2;
}

export function isHolding(state: MatchState, p: PlayerState): boolean {
  return state.keeperHold?.player === p.id;
}

/**
 * Can this keeper catch the ball right now? Inside their own area, within reach and catch height,
 * and not too fast (harder shots are parried by the body collision instead).
 */
export function canCatch(state: MatchState, p: PlayerState): boolean {
  if (
    p.role !== 'keeper' ||
    p.sentOff ||
    p.fallTimer > 0 ||
    p.diveRecover > 0 ||
    p.controlLockout > 0 ||
    state.keeperHold
  )
    return false;
  const { pos, vel } = state.ball;
  if (!inOwnPenaltyArea(p.team, pos)) return false;
  if (isDiving(p)) {
    diveBody(p, segA, segB);
    if (distToSegment(pos, segA, segB) - KP.dive.bodyRadius - B.radius > KP.dive.catchReach) return false;
  } else {
    if (pos.y > KP.catchHeight) return false;
    const gap = Math.hypot(pos.x - p.pos.x, pos.z - p.pos.z) - P.radius - B.radius;
    if (gap > KP.catchReach) return false;
  }
  const limit = isDiving(p) ? KP.dive.catchMaxSpeed : KP.catchMaxSpeed;
  return Math.hypot(vel.x - p.vel.x, vel.y, vel.z - p.vel.z) <= limit;
}

// ------------------------------------------------------------------ diving

const D = KP.dive;
const segA = vec3();
const segB = vec3();

export function isDiving(p: PlayerState): boolean {
  return p.diveTimer > 0;
}

/** In a dive or down after one: the keeper isn't on their feet. */
export function isDiveDown(p: PlayerState): boolean {
  return p.diveTimer > 0 || p.diveRecover > 0;
}

/** The diving body as a capsule segment: from just behind the hips out to the hands (stretching out). */
export function diveBody(p: PlayerState, a: Vec3, b: Vec3): void {
  const h = p.diveHeight;
  const length = D.bodyLength * clamp((D.duration - p.diveTimer) / D.extendTime, 0.3, 1);
  a.x = p.pos.x - p.diveDirX * 0.2;
  a.z = p.pos.z - p.diveDirZ * 0.2;
  a.y = h;
  b.x = p.pos.x + p.diveDirX * length;
  b.z = p.pos.z + p.diveDirZ * length;
  b.y = h;
}

function distToSegment(q: Vec3, a: Vec3, b: Vec3): number {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const abz = b.z - a.z;
  const len2 = abx * abx + aby * aby + abz * abz;
  const t = len2 > 0 ? clamp(((q.x - a.x) * abx + (q.y - a.y) * aby + (q.z - a.z) * abz) / len2, 0, 1) : 0;
  return Math.hypot(q.x - (a.x + abx * t), q.y - (a.y + aby * t), q.z - (a.z + abz * t));
}

/**
 * Should this keeper dive now? Looks at where a loose ball heading for their goal will cross
 * the keeper's line (x = keeper's x). Dives if it passes beyond standing reach but within dive
 * reach, low enough, soon enough, and would end up on or near the goal. Returns true if a dive
 * started.
 */
export function maybeDive(state: MatchState, p: PlayerState, dt: number, events: MatchEvent[]): boolean {
  if (p.role !== 'keeper' || p.sentOff || isDiveDown(p) || p.fallTimer > 0 || state.keeperHold) {
    p.diveWatch = 0;
    return false;
  }
  if (!shotComing(state, p)) {
    p.diveWatch = 0;
    return false;
  }
  p.diveWatch += dt;
  if (p.diveWatch < D.reactionTime) return false; // still reacting

  const { pos, vel } = state.ball;
  const t = (p.pos.x - pos.x) / vel.x;
  if (t <= 0 || t > D.lookAhead) return false;

  const z = pos.z + vel.z * t;
  const y = Math.max(B.radius, pos.y + vel.y * t - (B.gravity * t * t) / 2);
  if (y > D.maxHeight + D.bodyRadius) return false;
  const lateral = z - p.pos.z;
  const standing = P.radius + B.radius + KP.catchReach;
  if (Math.abs(lateral) <= standing && y <= KP.catchHeight) return false; // straight at them
  if (Math.abs(lateral) > D.reach) return false;

  const dir = Math.sign(lateral) || 1;
  // Move the hips so the ball meets the body around two-thirds of the way to the hands.
  const travel = Math.max(0, Math.abs(lateral) - D.bodyLength * 0.65);
  const speed = clamp(travel / Math.max(t, 0.12), 1.5, D.maxSpeed);
  p.diveTimer = D.duration;
  p.diveRecover = 0;
  p.diveDirX = 0;
  p.diveDirZ = dir;
  p.diveHeight = clamp(y, D.minHeight, D.maxHeight);
  p.diveWatch = 0;
  p.vel.x = 0;
  p.vel.z = dir * speed;
  p.keeperRushing = false;
  p.pendingKick = null;
  events.push({ type: 'keeperDive', player: p.id });
  return true;
}

/** A loose ball moving at a fair pace toward this keeper's goal, on (or near) target. */
function shotComing(state: MatchState, p: PlayerState): boolean {
  if (state.ballOwner >= 0 || p.controlLockout > 0 || !inOwnPenaltyArea(p.team, p.pos)) return false;
  const { pos, vel } = state.ball;
  const goalX = p.team === 'home' ? -HALF_L : HALF_L;
  if (vel.x * Math.sign(goalX - pos.x) <= 0 || Math.hypot(vel.x, vel.z) < D.minBallSpeed) return false;
  if ((p.pos.x - pos.x) / vel.x <= 0) return false; // already past the keeper
  const tGoal = (goalX - pos.x) / vel.x;
  return Math.abs(pos.z + vel.z * tGoal) <= F.goal.width / 2 + D.onTargetMargin;
}

/** Advance a dive (in the air, then down on the ground). Replaces stepPlayer for the keeper. */
export function stepDive(p: PlayerState, dt: number): void {
  if (p.diveTimer > 0) {
    p.diveTimer = Math.max(0, p.diveTimer - dt);
    if (p.diveTimer === 0) p.diveRecover = D.recoverTime;
  } else {
    p.diveRecover = Math.max(0, p.diveRecover - dt);
    const k = Math.max(0, 1 - 10 * dt); // sliding to a stop on the ground
    p.vel.x *= k;
    p.vel.z *= k;
  }
  p.controlLockout = Math.max(0, p.controlLockout - dt);
  p.kickCooldown = Math.max(0, p.kickCooldown - dt);
  p.pos.x += p.vel.x * dt;
  p.pos.z += p.vel.z * dt;
  const limZ = F.width / 2 - P.radius;
  p.pos.z = clamp(p.pos.z, -limZ, limZ);
}

/** Caught (or the play stopped): back on their feet. */
export function endDive(p: PlayerState): void {
  p.diveTimer = 0;
  p.diveRecover = 0;
}

export function startHold(state: MatchState, p: PlayerState): void {
  state.keeperHold = { player: p.id, time: 0 };
  endDive(p);
  p.pendingKick = null;
  p.shootHeld = false;
  p.shootHeldTime = 0;
  pinBall(state, p);
}

/** Keep a held ball in the keeper's hands and the keeper inside their area. */
export function pinBall(state: MatchState, p: PlayerState): void {
  const goalX = p.team === 'home' ? -HALF_L : HALF_L;
  const sign = p.team === 'home' ? 1 : -1;
  const lo = Math.min(goalX, goalX + sign * F.penaltyArea.depth);
  const hi = Math.max(goalX, goalX + sign * F.penaltyArea.depth);
  p.pos.x = clamp(p.pos.x, lo + P.radius, hi - P.radius);
  p.pos.z = clamp(p.pos.z, -F.penaltyArea.width / 2, F.penaltyArea.width / 2);

  const { pos, vel } = state.ball;
  pos.x = p.pos.x + Math.cos(p.facing) * KP.handsForward;
  pos.z = p.pos.z + Math.sin(p.facing) * KP.handsForward;
  pos.y = KP.handsHeight;
  vel.x = p.vel.x;
  vel.y = 0;
  vel.z = p.vel.z;
}

/**
 * A keeper with the ball in their hands can't be challenged: opponents are kept outside
 * holdClearance (they can't start a slide either; see stepMatch).
 */
export function keepOpponentsAway(state: MatchState, keeper: PlayerState, dt: number): void {
  for (const q of state.players) {
    if (q.team === keeper.team || q.sentOff) continue;
    const dx = q.pos.x - keeper.pos.x;
    const dz = q.pos.z - keeper.pos.z;
    const d = Math.hypot(dx, dz);
    if (d >= KP.holdClearance) continue;
    const nx = d > 1e-6 ? dx / d : keeper.team === 'home' ? 1 : -1;
    const nz = d > 1e-6 ? dz / d : 0;
    q.pos.x = keeper.pos.x + nx * KP.holdClearance;
    q.pos.z = keeper.pos.z + nz * KP.holdClearance;
    const into = q.vel.x * nx + q.vel.z * nz;
    if (into < 0) {
      q.vel.x -= into * nx;
      q.vel.z -= into * nz;
    }
  }
  // Last, so nothing pushes them back in: out of the area.
  for (const q of state.players) {
    if (q.team !== keeper.team && !q.sentOff) leaveArea(q, keeper.team, dt);
  }
}

/** Faster than anyone can run: a player can't hold their ground in the area, or step back in. */
const LEAVE_SPEED = CONFIG.player.maxSpeed * CONFIG.player.sprintMultiplier * 1.1;

/**
 * While a keeper holds the ball, opponents leave the keeper's penalty area: anyone inside is
 * moved toward the nearest edge (faster than they can run back in), and nobody may enter.
 */
function leaveArea(q: PlayerState, keeperTeam: Team, dt: number): void {
  const goalX = keeperTeam === 'home' ? -HALF_L : HALF_L;
  const inward = keeperTeam === 'home' ? -1 : 1; // toward that goal
  const depth = F.penaltyArea.depth + CONFIG.player.radius; // the whole body out
  const halfW = F.penaltyArea.width / 2 + CONFIG.player.radius;
  const along = (q.pos.x - goalX) * -inward; // metres out from the goal line
  if (along >= depth || Math.abs(q.pos.z) >= halfW) return;
  // Nearest way out: the front edge, or the side the player is on.
  const toFront = depth - along;
  const toSide = halfW - Math.abs(q.pos.z);
  const step = LEAVE_SPEED * dt;
  if (toFront <= toSide) {
    q.pos.x -= inward * Math.min(step, toFront);
    if (q.vel.x * inward > 0) q.vel.x = 0;
  } else {
    const side = q.pos.z >= 0 ? 1 : -1;
    q.pos.z += side * Math.min(step, toSide);
    if (q.vel.z * side < 0) q.vel.z = 0;
  }
}

/** Remaining hold time as 0..1 (1 = just caught), or 0 when nobody is holding. */
export function holdRemaining(state: MatchState): number {
  return state.keeperHold ? clamp(1 - state.keeperHold.time / KP.holdLimit, 0, 1) : 0;
}

/**
 * While a keeper holds the ball: X throws it to a teammate, D kicks it long. After the hold
 * limit the keeper kicks it long automatically. Returns true once the ball has been released.
 */
export function stepKeeperHold(
  state: MatchState,
  input: PlayerInput,
  dt: number,
  events: MatchEvent[],
): boolean {
  const hold = state.keeperHold!;
  const keeper = state.players[hold.player];
  hold.time += dt;

  const pressed = (b: 'primary' | 'secondary') => input[b] && !keeper.prevButtons[b];
  let kind: 'throw' | 'punt' | null = null;
  let auto = false;
  if (pressed('primary')) kind = 'throw';
  else if (pressed('secondary')) kind = 'punt';
  else if (hold.time >= KP.holdLimit) {
    kind = 'punt';
    auto = true;
  }

  if (!kind) {
    pinBall(state, keeper);
    return false;
  }

  const aim = aimDirection(keeper, input);
  if (kind === 'throw') throwTo(state, keeper, aim);
  else punt(state, keeper, aim);

  state.keeperHold = null;
  state.ballOwner = -1;
  state.possession = keeper.team;
  keeper.controlLockout = KP.rehandleLockout;
  keeper.kickCooldown = CONFIG.kick.cooldown;
  events.push({ type: 'keeperRelease', player: keeper.id, kind, auto });
  return true;
}

/** Aim with the stick if pushed, otherwise up the pitch. */
function aimDirection(keeper: PlayerState, input: PlayerInput): { x: number; z: number } {
  const len = Math.hypot(input.moveX, input.moveZ);
  if (len > P.turnInputThreshold) return { x: input.moveX / len, z: input.moveZ / len };
  return { x: keeper.team === 'home' ? 1 : -1, z: 0 };
}

/** Roll it to the teammate best lined up with the aim (or simply the nearest one). */
function throwTo(state: MatchState, keeper: PlayerState, aim: { x: number; z: number }): void {
  const T = KP.throw;
  const cone = Math.cos((T.aimConeDeg / 2) * DEG2RAD);
  let target: PlayerState | null = null;
  let best = Infinity;
  for (const q of state.players) {
    if (q === keeper || q.team !== keeper.team || q.sentOff) continue;
    const dx = q.pos.x - keeper.pos.x;
    const dz = q.pos.z - keeper.pos.z;
    const d = Math.hypot(dx, dz);
    if (d < 1e-3) continue;
    const inCone = (dx * aim.x + dz * aim.z) / d >= cone;
    const score = d + (inCone ? 0 : 1000); // prefer teammates in the aim cone, then the nearest
    if (score < best) {
      best = score;
      target = q;
    }
  }

  let dirX = aim.x;
  let dirZ = aim.z;
  let speed: number = T.minSpeed;
  if (target) {
    const dx = target.pos.x - keeper.pos.x;
    const dz = target.pos.z - keeper.pos.z;
    const d = Math.hypot(dx, dz);
    dirX = dx / d;
    dirZ = dz / d;
    // Rolling deceleration ≈ rollingFriction·g, so v0² = v1² + 2·a·d (drag adds a little margin).
    const a = B.rollingFriction * B.gravity;
    speed = clamp(Math.sqrt(T.arriveSpeed ** 2 + 2 * a * d) * 1.1, T.minSpeed, T.maxSpeed);
  }
  const { pos, vel } = state.ball;
  pos.x = keeper.pos.x + dirX * (P.radius + B.radius + 0.05);
  pos.z = keeper.pos.z + dirZ * (P.radius + B.radius + 0.05);
  pos.y = B.radius;
  vel.x = dirX * speed;
  vel.y = 0;
  vel.z = dirZ * speed;
}

/** Drop-kick it long, up and away. */
function punt(state: MatchState, keeper: PlayerState, aim: { x: number; z: number }): void {
  const lift = KP.punt.liftDeg * DEG2RAD;
  const { pos, vel } = state.ball;
  pos.x = keeper.pos.x + aim.x * (P.radius + B.radius + 0.05);
  pos.z = keeper.pos.z + aim.z * (P.radius + B.radius + 0.05);
  pos.y = 0.6;
  vel.x = aim.x * KP.punt.speed * Math.cos(lift);
  vel.y = KP.punt.speed * Math.sin(lift);
  vel.z = aim.z * KP.punt.speed * Math.cos(lift);
}
