import { CONFIG } from './config';
import { clamp, DEG2RAD } from './math';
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
  if (p.role !== 'keeper' || p.sentOff || p.fallTimer > 0 || p.controlLockout > 0 || state.keeperHold)
    return false;
  const { pos, vel } = state.ball;
  if (!inOwnPenaltyArea(p.team, pos) || pos.y > KP.catchHeight) return false;
  const gap = Math.hypot(pos.x - p.pos.x, pos.z - p.pos.z) - P.radius - B.radius;
  if (gap > KP.catchReach) return false;
  return Math.hypot(vel.x - p.vel.x, vel.y, vel.z - p.vel.z) <= KP.catchMaxSpeed;
}

export function startHold(state: MatchState, p: PlayerState): void {
  state.keeperHold = { player: p.id, time: 0 };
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
