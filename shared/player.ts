import { hash01 } from './ai';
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
const T = CONFIG.tackle;
const B = CONFIG.ball;

const KICK_CONE_COS = Math.cos((K.coneDeg / 2) * DEG2RAD);

export interface PlayerSpec {
  id: number;
  team: Team;
  role: Role;
  number: number;
  slot: number;
  slotX: number;
  slotZ: number;
}

export function createPlayer(spec: PlayerSpec): PlayerState {
  return {
    ...spec,
    pos: vec3(spec.slotX, 0, spec.slotZ),
    vel: vec3(),
    facing: 0,
    prevButtons: Object.fromEntries(BUTTONS.map((b) => [b, false])) as Record<Button, boolean>,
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
    slideIntent: false,
    tackleTimer: 0,
    tackleRecover: 0,
    tackleCooldown: 0,
    tackleDirX: 1,
    tackleDirZ: 0,
    tackleHit: false,
    sinceTap: 99,
    leaving: false,
    fallTimer: 0,
    fallDirX: 1,
    fallDirZ: 0,
    yellowCards: 0,
    sentOff: false,
    keeperRushing: false,
    controlLockout: 0,
    sprinting: false,
    diveTimer: 0,
    diveRecover: 0,
    diveDirX: 0,
    diveDirZ: 1,
    diveHeight: 0,
    diveWatch: 0,
  };
}

/** Put a player back on their formation slot with all transient action state cleared (kickoff). */
export function resetPlayer(p: PlayerState): void {
  const { yellowCards, sentOff } = p; // bookings last the whole match
  Object.assign(p, createPlayer(p), { yellowCards, sentOff });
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

/** Lunging in a standing tackle (or just after). */
export function isTackling(p: PlayerState): boolean {
  return p.tackleTimer > 0;
}

/** On the ground after being fouled. */
export function isDown(p: PlayerState): boolean {
  return p.fallTimer > 0;
}

/** What this player did this step that the match needs to know about. */
export interface PlayerStepResult {
  kicked: boolean;
  /** A sliding tackle connected with the ball. */
  tackled: boolean;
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
  /** This player has the ball under control (dribbling). */
  hasBall = false,
  /** Everyone on the pitch (passes are aimed at teammates; see passTarget). */
  players: readonly PlayerState[] = [],
): PlayerStepResult {
  const pressed = (b: Button) => input[b] && !p.prevButtons[b];
  const result: PlayerStepResult = { kicked: false, tackled: false };

  p.kickCooldown = Math.max(0, p.kickCooldown - dt);
  p.slideCooldown = Math.max(0, p.slideCooldown - dt);
  p.tackleCooldown = Math.max(0, p.tackleCooldown - dt);
  p.sinceTap = Math.min(99, p.sinceTap + dt);
  p.controlLockout = Math.max(0, p.controlLockout - dt);

  if (p.fallTimer > 0) {
    // Knocked over: no control until back up.
    p.fallTimer = Math.max(0, p.fallTimer - dt);
    p.shootHeld = false;
    p.shootHeldTime = 0;
    p.pendingKick = null;
    approachVelocity(p, 0, 0, P.deceleration * dt);
    integrate(p, dt);
  } else if (p.slideTimer > 0) {
    result.tackled = stepSlide(p, ball, dt, events);
  } else if (p.slideRecover > 0) {
    p.slideRecover = Math.max(0, p.slideRecover - dt);
    approachVelocity(p, 0, 0, P.deceleration * dt);
    integrate(p, dt);
  } else if (p.tackleTimer > 0) {
    result.tackled = stepTackle(p, ball, dt, events);
  } else if (p.tackleRecover > 0) {
    p.tackleRecover = Math.max(0, p.tackleRecover - dt);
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
    p.sprinting = input.sprint && move.mag > 0.01;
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
      if (pressed('secondary') && p.slideCooldown === 0) startSlide(p, ball, input, events);
      else if (pressed('primary')) {
        // X twice quickly: a standing tackle toward the arrows.
        if (p.sinceTap <= T.tapWindow && p.tackleCooldown === 0) startTackle(p, ball, input);
        p.sinceTap = 0;
      }
    }
  }

  // ---- buffered kick fires as soon as the ball is in reach
  if (p.pendingKick) {
    p.pendingTimer -= dt;
    if (p.pendingTimer <= 0 || isSliding(p)) p.pendingKick = null;
    else if (p.kickCooldown === 0 && ballInKickRange(p, ball, hasBall)) {
      kick(p, ball, input, p.pendingKick, p.pendingPower, players);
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

function kick(
  p: PlayerState,
  ball: BallState,
  input: PlayerInput,
  kind: KickKind,
  power: number,
  players: readonly PlayerState[],
): void {
  // Passes go to the teammate the arrows point at (or along the arrows / straight ahead if
  // nobody is that way); shots go at the goal.
  const move = readMove(input);
  let dirX = Math.cos(p.facing);
  let dirZ = Math.sin(p.facing);
  // Ground pass: how far it has to roll, and how fast it should get there.
  let passDistance: number = K.pass.freeDistance;
  let passArrive: number = K.pass.freeSpeed;
  let liftError = 0;
  if (kind === 'shot') {
    const aim = shotDirection(p, ball, move, power);
    const miss = shotError(p, ball, power);
    const c = Math.cos(miss.yaw);
    const s = Math.sin(miss.yaw);
    dirX = aim.x * c - aim.z * s;
    dirZ = aim.x * s + aim.z * c;
    liftError = miss.lift;
  } else {
    if (move.mag > P.turnInputThreshold) {
      dirX = move.x / move.mag;
      dirZ = move.z / move.mag;
    }
    const to = passTarget(p, ball, dirX, dirZ, players);
    if (to) {
      const speed = kind === 'pass' ? K.pass.speed : K.lob.speed;
      const aim = leadPoint(ball, to, speed);
      const dx = aim.x - ball.pos.x;
      const dz = aim.z - ball.pos.z;
      const d = Math.hypot(dx, dz);
      if (d > 1e-3) {
        dirX = dx / d;
        dirZ = dz / d;
        passDistance = d;
        passArrive = K.pass.arriveSpeed;
      }
    }
  }

  // Only the run-up along the kick adds pace: sideways running must not bend it off its line.
  const runUp = Math.max(0, p.vel.x * dirX + p.vel.z * dirZ) * K.inheritPlayerVelocity;
  let horizontal: number;
  let vy: number;
  if (kind === 'pass') {
    // Fast enough to reach its target (or roll its free distance), and to leave the passer behind;
    // the run-up adds pace too, so strike it that much softer.
    const forward = Math.max(0, p.vel.x * dirX + p.vel.z * dirZ);
    const total = Math.max(rollSpeedFor(passDistance, passArrive), forward + K.pass.outpace);
    horizontal = Math.max(1, Math.min(total, K.pass.maxSpeed) - runUp);
    vy = K.pass.lift;
  } else if (kind === 'lob') {
    const lift = K.lob.liftDeg * DEG2RAD;
    horizontal = K.lob.speed * Math.cos(lift);
    vy = K.lob.speed * Math.sin(lift);
  } else {
    horizontal = lerp(K.shot.minSpeed, K.shot.maxSpeed, power);
    vy = shotLift(p, ball, horizontal + runUp, power) * (1 + liftError);
  }

  ball.vel.x = dirX * (horizontal + runUp);
  ball.vel.z = dirZ * (horizontal + runUp);
  ball.vel.y = vy;
  p.kickCooldown = K.cooldown;
  p.controlLockout = CONFIG.control.kickLockout;
}

/**
 * How far a shot strays (CONFIG.kick.shot.error): a direction error in radians and a fraction of
 * the lift, both growing with the distance to goal (and the direction with power). Seeded by the
 * spot the shot is taken from, so the sim stays deterministic.
 */
export function shotError(p: PlayerState, ball: BallState, power: number): { yaw: number; lift: number } {
  const E = K.shot.error;
  const goalX = (p.team === 'home' ? 1 : -1) * (F.length / 2);
  const d = Math.hypot(goalX - ball.pos.x, ball.pos.z);
  const far = Math.max(0, d - E.freeDistance);
  const deg = Math.min(E.maxDeg, far * E.degPerMeter) + E.powerDeg * power * power;
  const lift = Math.min(E.maxLift, far * E.liftPerMeter);
  const ax = Math.round(ball.pos.x * 1000) + p.id * 7919;
  const az = Math.round(ball.pos.z * 1000);
  const r1 = hash01(ax, az) * 2 - 1;
  const r2 = hash01(az + 31, ax - 17) * 2 - 1;
  return { yaw: r1 * deg * DEG2RAD, lift: r2 * lift };
}

/**
 * Pass assist: the teammate a pass along (dirX, dirZ) goes to: the one nearest that direction
 * from the ball, within CONFIG.kick.assist.coneDeg either side and maxDistance (nearer ones
 * win a close call). Null if nobody is that way (the pass then goes along the arrows).
 */
export function passTarget(
  p: PlayerState,
  ball: BallState,
  dirX: number,
  dirZ: number,
  players: readonly PlayerState[],
): PlayerState | null {
  const A = K.assist;
  const minCos = Math.cos(A.coneDeg * DEG2RAD);
  let best: PlayerState | null = null;
  let bestScore = -Infinity;
  for (const q of players) {
    if (q === p || q.team !== p.team || q.sentOff) continue;
    const dx = q.pos.x - ball.pos.x;
    const dz = q.pos.z - ball.pos.z;
    const d = Math.hypot(dx, dz);
    if (d < 1 || d > A.maxDistance) continue;
    const cos = (dx * dirX + dz * dirZ) / d;
    if (cos < minCos) continue;
    const score = cos - (d / A.maxDistance) * 0.15;
    if (score > bestScore) {
      bestScore = score;
      best = q;
    }
  }
  return best;
}

/**
 * Speed a rolling ball needs to cover `d` metres and still be doing `arrive` m/s, under rolling
 * resistance a = rollingFriction·g and air drag c·v² (stepBall's model). From v·dv/dx = −(a + c·v²):
 * d = ln((a + c·v0²) / (a + c·va²)) / 2c. Capped at CONFIG.kick.pass.maxSpeed.
 */
export function rollSpeedFor(d: number, arrive: number): number {
  const a = B.rollingFriction * B.gravity;
  const c = B.airDrag;
  const v0 = Math.sqrt(((a + c * arrive * arrive) * Math.exp(2 * c * d) - a) / c);
  return Math.min(v0, K.pass.maxSpeed);
}

/** Where to play the ball so a teammate running on meets it: ahead of them by their velocity. */
function leadPoint(ball: BallState, q: PlayerState, speed: number): { x: number; z: number } {
  const d = Math.hypot(q.pos.x - ball.pos.x, q.pos.z - ball.pos.z);
  const t = Math.min(K.assist.maxLead, (d / speed) * 1.25); // the ball slows as it rolls
  return { x: q.pos.x + q.vel.x * t, z: q.pos.z + q.vel.z * t };
}

/**
 * Upward speed that puts a shot at its power's height (CONFIG.kick.shot) when it reaches the goal
 * line. Starts from the drag-free estimate, then corrects it a few times by flying the ball with
 * the same gravity and air drag as the real ball (no bounces), so long shots arrive as high as
 * short ones.
 */
function shotLift(p: PlayerState, ball: BallState, horizontal: number, power: number): number {
  const S = K.shot;
  const goalX = (p.team === 'home' ? 1 : -1) * (F.length / 2);
  const d = Math.max(0.5, Math.abs(goalX - ball.pos.x));
  const height = lerp(S.minHeight, S.maxHeight, power ** S.heightCurve);
  const maxVy = horizontal * Math.tan(S.maxLiftDeg * DEG2RAD);
  const t = d / horizontal;
  let vy = clamp((height - ball.pos.y + (B.gravity * t * t) / 2) / t, 0, maxVy);
  for (let i = 0; i < 4; i++) {
    const miss = height - flightHeight(d, horizontal, ball.pos.y, vy);
    if (Math.abs(miss) < 0.01) break;
    vy = clamp(vy + miss / t, 0, maxVy); // more lift raises the arrival roughly by Δvy·t
  }
  return vy;
}

/** Height of a ball after flying `d` metres forward (gravity and drag as in stepBall, no floor). */
function flightHeight(d: number, vx0: number, y0: number, vy0: number): number {
  const h = 1 / CONFIG.sim.hz / B.substeps;
  let x = 0;
  let y = y0;
  let vx = vx0;
  let vy = vy0;
  for (let i = 0; i < 4000 && x < d; i++) {
    vy -= B.gravity * h;
    const k = Math.max(0, 1 - B.airDrag * Math.hypot(vx, vy) * h);
    vx *= k;
    vy *= k;
    x += vx * h;
    y += vy * h;
  }
  return y;
}

/**
 * Unit direction from the ball to a point on the goal line of the goal this player attacks.
 * The arrows choose the spot (see CONFIG.kick.shot); power lets it stray just wide of a post.
 */
function shotDirection(
  p: PlayerState,
  ball: BallState,
  move: { x: number; z: number; mag: number },
  power: number,
): { x: number; z: number } {
  const S = K.shot;
  const sign = p.team === 'home' ? 1 : -1;
  const goalX = sign * (F.length / 2);
  const half = F.goal.width / 2 - S.postMargin;
  const dx = goalX - ball.pos.x;
  let z: number;
  if (move.mag > P.turnInputThreshold) {
    const mx = move.x / move.mag;
    const mz = move.z / move.mag;
    // Pointing at the goal: follow that line to the goal line. Otherwise up/down picks a side.
    z = mx * sign > 0.2 && Math.abs(dx) > 0.5 ? ball.pos.z + (mz / mx) * dx : mz * half;
  } else {
    z = -ball.pos.z * S.farPostBias; // from one side, toward the far post
  }
  const limit = half + S.wideAtFullPower * power * power;
  z = clamp(z, -limit, limit);
  const len = Math.hypot(dx, z - ball.pos.z);
  if (len < 1e-4) return { x: sign, z: 0 };
  return { x: dx / len, z: (z - ball.pos.z) / len };
}

/**
 * Is the ball at this player's feet? A ball they are dribbling counts wherever it sits around them
 * (turning to shoot or pass must not lose the kick while the ball swings round to the front);
 * otherwise it has to be in front of them.
 */
function ballInKickRange(p: PlayerState, ball: BallState, hasBall: boolean): boolean {
  if (ball.pos.y > K.maxBallHeight) return false;
  const dx = ball.pos.x - p.pos.x;
  const dz = ball.pos.z - p.pos.z;
  const dist = Math.hypot(dx, dz);
  if (dist > P.radius + B.radius + K.reach) return false;
  if (dist < 1e-4 || hasBall) return true;
  return (dx * Math.cos(p.facing) + dz * Math.sin(p.facing)) / dist >= KICK_CONE_COS;
}

// ------------------------------------------------------------------ sliding tackle

const INTENT_COS = Math.cos(CONFIG.foul.intentAngleDeg * DEG2RAD);

function startSlide(p: PlayerState, ball: BallState, input: PlayerInput, events: MatchEvent[]): void {
  const move = readMove(input);
  if (move.mag > P.turnInputThreshold) p.facing = Math.atan2(move.z, move.x);
  p.slideDirX = Math.cos(p.facing);
  p.slideDirZ = Math.sin(p.facing);
  p.vel.x = p.slideDirX * S.speed;
  p.vel.z = p.slideDirZ * S.speed;
  p.slideTimer = S.duration;
  p.slideCooldown = S.cooldown;
  p.slideHit = false;
  // Was this slide an attempt to play the ball? (Judged now, not at contact.)
  const dx = ball.pos.x - p.pos.x;
  const dz = ball.pos.z - p.pos.z;
  const d = Math.hypot(dx, dz);
  p.slideIntent =
    d < 1e-3 || (d <= CONFIG.foul.intentRange && (dx * p.slideDirX + dz * p.slideDirZ) / d >= INTENT_COS);
  p.pendingKick = null;
  events.push({ type: 'slide', team: p.team, player: p.id });
}

/** Standing tackle: a short lunge with a slight crouch, toward the arrows (or at the ball). */
function startTackle(p: PlayerState, ball: BallState, input: PlayerInput): void {
  const move = readMove(input);
  if (move.mag > P.turnInputThreshold) p.facing = Math.atan2(move.z, move.x);
  else p.facing = Math.atan2(ball.pos.z - p.pos.z, ball.pos.x - p.pos.x);
  p.tackleDirX = Math.cos(p.facing);
  p.tackleDirZ = Math.sin(p.facing);
  p.vel.x = p.tackleDirX * T.speed;
  p.vel.z = p.tackleDirZ * T.speed;
  p.tackleTimer = T.duration;
  p.tackleCooldown = T.cooldown;
  p.tackleHit = false;
  p.sinceTap = 99; // a third tap starts a new pair
  p.pendingKick = null;
}

/** Returns true if the standing tackle reached the ball this step (the tackler then takes it). */
function stepTackle(p: PlayerState, ball: BallState, dt: number, events: MatchEvent[]): boolean {
  const speed = Math.max(0, Math.hypot(p.vel.x, p.vel.z) - T.friction * dt);
  p.vel.x = p.tackleDirX * speed;
  p.vel.z = p.tackleDirZ * speed;
  integrate(p, dt);
  p.tackleTimer -= dt;
  if (p.tackleTimer <= 0) {
    p.tackleTimer = 0;
    p.tackleRecover = T.recoverTime;
  }
  if (p.tackleHit || ball.pos.y > K.maxBallHeight) return false;
  const dx = ball.pos.x - p.pos.x;
  const dz = ball.pos.z - p.pos.z;
  const dist = Math.hypot(dx, dz);
  // In front of the tackler (the foot goes forward), within reach.
  if (dist > P.radius + B.radius + T.reach || dx * p.tackleDirX + dz * p.tackleDirZ < 0) return false;
  p.tackleHit = true;
  ball.vel.x = p.tackleDirX * T.ballSpeed;
  ball.vel.z = p.tackleDirZ * T.ballSpeed;
  ball.vel.y = 0;
  events.push({ type: 'tackle', team: p.team });
  return true;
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
