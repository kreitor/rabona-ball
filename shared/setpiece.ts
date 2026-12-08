import { attackSign, hash01, moveTo } from './ai';
import { CONFIG } from './config';
import { giveControl } from './control';
import { inOwnPenaltyArea } from './keeper';
import { clamp } from './math';
import {
  BUTTONS,
  NO_INPUT,
  type MatchEvent,
  type MatchState,
  type PlayerInput,
  type PlayerState,
  type SetPiece,
  type SetPieceKind,
  type Team,
} from './types';

const SP = CONFIG.setPiece;
const F = CONFIG.field;
const P = CONFIG.player;
const B = CONFIG.ball;
const AI = CONFIG.ai;
const HALF_L = F.length / 2;
const HALF_W = F.width / 2;

const sign = (team: Team) => (team === 'home' ? 1 : -1);

/**
 * How far the taking team's opponents keep from the ball at a free kick: CONFIG.setPiece's
 * opponentMagnets times the magnet's reach (a player gains control of a ball this close).
 */
export const FREE_KICK_DISTANCE = SP.opponentMagnets * (P.radius + CONFIG.control.pickupReach + B.radius);

/**
 * A stopping foul: the fouled team will restart with a penalty (foul inside the offender's own
 * penalty area) or a free kick from where it happened. Play freezes now; the whistle follows after
 * CONFIG.setPiece.whistleDelay.
 */
export function awardSetPiece(state: MatchState, offender: PlayerState, victim: PlayerState): void {
  const team = victim.team;
  const penalty = inOwnPenaltyArea(offender.team, victim.pos);
  startSetPiece(state, penalty ? 'penalty' : 'freeKick', team, victim.pos.x, victim.pos.z);
}

/**
 * Start a free kick or penalty for `team` (a penalty goes on the spot; a free kick at x, z, kept
 * a metre inside the pitch). Play freezes now; the whistle follows after CONFIG.setPiece.whistleDelay.
 * Fouls call it through awardSetPiece; the admin panel calls it directly.
 */
export function startSetPiece(state: MatchState, kind: SetPieceKind, team: Team, px = 0, pz = 0): void {
  const penalty = kind === 'penalty';
  const margin = 1;
  const x = penalty ? sign(team) * (HALF_L - F.penaltySpot) : clamp(px, -HALF_L + margin, HALF_L - margin);
  const z = penalty ? 0 : clamp(pz, -HALF_W + margin, HALF_W - margin);
  const gx = sign(team) * HALF_L - x;
  const len = Math.hypot(gx, z) || 1;
  state.setPiece = {
    kind,
    team,
    x,
    z,
    aimX: gx / len,
    aimZ: -z / len,
    taker: -1,
    stage: 'delay',
    timer: SP.whistleDelay,
  };
  state.phase = 'setPiece';
  state.phaseTimer = 0;
  state.ballOwner = -1;
}

/** Advance the set piece's stages. Called once per step while phase is 'setPiece', after players move. */
export function stepSetPiece(state: MatchState, dt: number, events: MatchEvent[]): void {
  const sp = state.setPiece!;
  sp.timer -= dt;
  if (sp.stage === 'setup' && everyoneInPlace(state, sp)) sp.timer = 0;
  if (sp.timer > 0) return;
  if (sp.stage === 'delay') blowStop(state, sp, events);
  else if (sp.stage === 'setup') blowRestart(state, sp, events);
  else forceKick(state, sp);
}

/** Set-up: the restart whistle goes as soon as everyone is in place (no waiting out the clock). */
export function everyoneInPlace(state: MatchState, sp: SetPiece): boolean {
  return state.players.every((p) => {
    if (p.sentOff) return true;
    const t = setPieceTarget(sp, p);
    return Math.hypot(t.x - p.pos.x, t.z - p.pos.z) <= SP.inPlace;
  });
}

/**
 * After everyone moves, from the restart whistle: the taking team's opponents may move until the kick, but no closer to the
 * ball than FREE_KICK_DISTANCE (at a penalty: outside the area and penaltyClearance from the spot;
 * the keeper stays on the line).
 */
export function holdOffBall(state: MatchState): void {
  const sp = state.setPiece;
  // Only once it's ready: during set-up everyone walks to a spot that already keeps the distance
  // (pushing them out on the way would leave players stuck behind the ball).
  if (!sp || sp.stage !== 'ready') return;
  for (const p of state.players) {
    if (p.sentOff || p.team === sp.team || (sp.kind === 'penalty' && p.role === 'keeper')) continue;
    const min = sp.kind === 'penalty' ? SP.penaltyClearance : FREE_KICK_DISTANCE;
    const dx = p.pos.x - sp.x;
    const dz = p.pos.z - sp.z;
    const d = Math.hypot(dx, dz);
    if (d < min) {
      const nx = d > 1e-6 ? dx / d : -sign(sp.team);
      const nz = d > 1e-6 ? dz / d : 0;
      p.pos.x = sp.x + nx * min;
      p.pos.z = sp.z + nz * min;
      const into = p.vel.x * nx + p.vel.z * nz;
      if (into < 0) {
        p.vel.x -= into * nx;
        p.vel.z -= into * nz;
      }
    }
    if (sp.kind === 'penalty') {
      // Outside the area: no further in than its edge.
      const a = sign(sp.team);
      const edge = HALF_L - F.penaltyArea.depth - P.radius;
      if (p.pos.x * a > edge && Math.abs(p.pos.z) < F.penaltyArea.width / 2 + P.radius) {
        p.pos.x = edge * a;
        if (p.vel.x * a > 0) p.vel.x = 0;
      }
    }
  }
}

/** Whistle: the ball goes on the spot, the taker is chosen and everyone heads for their position. */
function blowStop(state: MatchState, sp: SetPiece, events: MatchEvent[]): void {
  const { ball, players } = state;
  sp.stage = 'setup';
  sp.timer = SP.setupTime;
  state.keeperHold = null;
  ball.pos.x = sp.x;
  ball.pos.y = B.radius;
  ball.pos.z = sp.z;
  ball.vel.x = ball.vel.y = ball.vel.z = 0;
  for (const p of players) {
    p.slideTimer = 0;
    p.pendingKick = null;
    p.shootHeld = false;
    p.shootHeldTime = 0;
    p.keeperRushing = false;
  }

  // The fouled team's outfielder nearest the spot takes it (their keeper only if nobody else is left).
  const d = (q: PlayerState) => Math.hypot(q.pos.x - sp.x, q.pos.z - sp.z);
  let taker: PlayerState | null = null;
  for (const q of players) {
    if (q.team !== sp.team || q.sentOff || q.role !== 'outfield') continue;
    if (!taker || d(q) < d(taker)) taker = q;
  }
  taker ??= players.find((q) => q.team === sp.team && !q.sentOff) ?? null;
  sp.taker = taker?.id ?? -1;

  // A human on that team takes it (the first one, unless one already controls the taker).
  const team = state.controllers.filter((c) => c.team === sp.team);
  if (taker && team.length > 0 && !team.some((c) => c.player === taker.id)) {
    const c = team[0];
    const human = players[c.player];
    human.shootHeld = false;
    human.pendingKick = null;
    c.player = taker.id;
    state.controlled = state.controllers[0].player;
  }
  events.push({ type: 'whistle', kind: 'stop' });
}

/**
 * Restart whistle: anyone not yet in place is put there, the taker is on the ball and has
 * takeTime to play it.
 */
function blowRestart(state: MatchState, sp: SetPiece, events: MatchEvent[]): void {
  sp.stage = 'ready';
  sp.timer = SP.takeTime;
  for (const p of state.players) {
    if (p.sentOff) continue;
    const t = setPieceTarget(sp, p);
    // Walking got them close; the referee makes sure nobody is too close to the ball.
    if (p.id === sp.taker || tooClose(sp, p) || Math.hypot(t.x - p.pos.x, t.z - p.pos.z) > 1.5) {
      p.pos.x = t.x;
      p.pos.z = t.z;
    }
    p.vel.x = p.vel.z = 0;
    p.fallTimer = 0;
    p.slideRecover = 0;
    p.facing = Math.atan2(sp.z - p.pos.z, sp.x - p.pos.x); // everyone watches the ball
  }
  const taker = state.players[sp.taker];
  if (!taker) return;
  taker.facing = Math.atan2(sp.aimZ, sp.aimX);
  // Buttons held through the whistle don't count: the taker presses afresh.
  for (const b of BUTTONS) taker.prevButtons[b] = true;
  state.ballOwner = -1;
  giveControl(state, taker, 'setPiece', events);
  events.push({ type: 'whistle', kind: 'restart' });
  events.push({ type: 'setPiece', kind: sp.kind, team: sp.team, player: taker.id });
}

/** Out of time: the taker kicks it anyway (a pass straight ahead, or a shot at a penalty). */
function forceKick(state: MatchState, sp: SetPiece): void {
  const taker = state.players[sp.taker];
  if (!taker || taker.pendingKick) return;
  taker.pendingKick = sp.kind === 'penalty' ? 'shot' : 'pass';
  taker.pendingPower = SP.forcedShotPower;
  taker.pendingTimer = CONFIG.kick.bufferTime;
}

/** The set piece was taken: back to open play. */
export function endSetPiece(state: MatchState): void {
  const sp = state.setPiece!;
  state.setPiece = null;
  state.phase = 'play';
  state.possession = sp.team;
  state.ballOwner = -1;
}

/** The taker's fixed spot behind the ball. */
export function takerSpot(sp: SetPiece): { x: number; z: number } {
  const back = P.radius + B.radius + CONFIG.control.dribbleGap;
  return { x: sp.x - sp.aimX * back, z: sp.z - sp.aimZ * back };
}

/**
 * What each player does during a set piece. Before the whistle nobody moves; during setup everyone
 * walks to their position; once it is ready only the taker acts (the human, or the AI), aiming with
 * the arrows. Penalties can only be shot.
 */
/** `human`: the input of the human controlling p (null: p is AI). */
export function setPieceInput(state: MatchState, p: PlayerState, human: PlayerInput | null): PlayerInput {
  const sp = state.setPiece!;
  if (sp.stage === 'delay') return NO_INPUT;
  if (sp.stage === 'setup') {
    const t = setPieceTarget(sp, p);
    const far = Math.hypot(t.x - p.pos.x, t.z - p.pos.z) > 3;
    return { ...moveTo(p, t.x, t.z, 0.15), sprint: far };
  }
  if (p.id !== sp.taker) {
    // Until the kick the defending side may move (the human's player): no actions, and
    // holdOffBall keeps them their distance.
    if (p.team !== sp.team && human) {
      return { ...NO_INPUT, moveX: human.moveX, moveZ: human.moveZ, sprint: human.sprint };
    }
    return NO_INPUT;
  }
  const cmd = human ?? aiTakerInput(state, sp, p);
  return sp.kind === 'penalty' ? { ...cmd, primary: false, secondary: false } : cmd;
}

/** AI taker: look up, then shoot (near goal, and always at a penalty) or pass to a teammate. */
function aiTakerInput(state: MatchState, sp: SetPiece, p: PlayerState): PlayerInput {
  const elapsed = SP.takeTime - sp.timer;
  if (elapsed < SP.aiTakeDelay) return NO_INPUT;
  const goalX = sign(p.team) * HALF_L;
  const shoot = sp.kind === 'penalty' || Math.hypot(goalX - sp.x, sp.z) <= SP.aiShootRange;
  if (shoot) {
    // Pick a side (deterministically) and charge, then release.
    const side = hash01(Math.round(sp.x * 100), Math.round(sp.z * 100) + p.id) < 0.5 ? -1 : 1;
    const charging = elapsed < SP.aiTakeDelay + SP.aiShotCharge;
    return { ...NO_INPUT, moveX: sp.aimX * 0.3, moveZ: side, shoot: charging };
  }
  // Pass: the teammate furthest upfield who is open (no opponent closer than 2 m), else the nearest.
  let best: PlayerState | null = null;
  let bestScore = -Infinity;
  for (const q of state.players) {
    if (q === p || q.team !== p.team || q.sentOff || q.role === 'keeper') continue;
    const open = state.players.every(
      (o) => o.team === p.team || o.sentOff || Math.hypot(o.pos.x - q.pos.x, o.pos.z - q.pos.z) > 2,
    );
    const score = q.pos.x * sign(p.team) + (open ? 10 : 0) - Math.hypot(q.pos.x - sp.x, q.pos.z - sp.z) * 0.3;
    if (score > bestScore) {
      bestScore = score;
      best = q;
    }
  }
  if (!best) return { ...NO_INPUT, primary: !p.prevButtons.primary };
  const dx = best.pos.x - sp.x;
  const dz = best.pos.z - sp.z;
  const len = Math.hypot(dx, dz) || 1;
  return { ...NO_INPUT, moveX: dx / len, moveZ: dz / len, primary: !p.prevButtons.primary };
}

/** Is an opponent of the taking team too close to the ball? */
function tooClose(sp: SetPiece, p: PlayerState): boolean {
  if (p.team === sp.team) return false;
  const min = sp.kind === 'penalty' ? SP.penaltyClearance : FREE_KICK_DISTANCE;
  return Math.hypot(p.pos.x - sp.x, p.pos.z - sp.z) < min - 0.05;
}

/**
 * Where a player stands for the set piece. Teams keep their shape, shifted toward the ball like
 * in open play: the fouled team a little further upfield, the other team goal-side, keepers in
 * goal. Opponents keep their distance; at a penalty everyone but the taker and the keeper is
 * outside the area, behind the ball.
 */
export function setPieceTarget(sp: SetPiece, p: PlayerState): { x: number; z: number } {
  if (p.id === sp.taker) return takerSpot(sp);
  const s = attackSign(p);
  const ownGoalX = -s * HALF_L;
  const defending = p.team !== sp.team;

  if (p.role === 'keeper') {
    // In goal: on the line for a penalty, at their usual spot otherwise.
    const off = sp.kind === 'penalty' && defending ? 0.4 : CONFIG.keeper.lineOffset;
    return { x: ownGoalX + s * off, z: sp.kind === 'penalty' ? 0 : clamp(sp.z * 0.5, -1.5, 1.5) };
  }

  let x = p.slotX + sp.x * AI.shiftX;
  let z = p.slotZ + sp.z * AI.shiftZ;
  if (!defending) x += s * SP.attackPush;
  else x = Math.min(x * s, sp.x * s) * s; // goal-side of the ball

  if (sp.kind === 'penalty') {
    // Outside the area and behind the spot (toward halfway).
    const a = sign(sp.team);
    const edge = HALF_L - F.penaltyArea.depth - 0.6;
    x = Math.min(x * a, edge) * a;
  }
  ({ x, z } = keepAway(
    sp,
    x,
    z,
    sp.kind === 'penalty' ? SP.penaltyClearance : defending ? FREE_KICK_DISTANCE : 1.5,
  ));
  return {
    x: clamp(x, -HALF_L + 0.6, HALF_L - 0.6),
    z: clamp(z, -HALF_W + 0.6, HALF_W - 0.6),
  };
}

/** Push a point out to at least `min` from the ball (sideways if it sits right on the ball line). */
function keepAway(sp: SetPiece, x: number, z: number, min: number): { x: number; z: number } {
  const dx = x - sp.x;
  const dz = z - sp.z;
  const d = Math.hypot(dx, dz);
  if (d >= min) return { x, z };
  if (d < 1e-3) return { x: sp.x, z: sp.z + (sp.z > 0 ? -min : min) };
  return { x: sp.x + (dx / d) * min, z: sp.z + (dz / d) * min };
}

/** The human is taking this set piece and it is ready: the client shows their point of view. */
export function humanTakingSetPiece(state: MatchState, controller = 0): boolean {
  const sp = state.setPiece;
  const c = state.controllers[controller];
  return sp !== null && sp.stage === 'ready' && c !== undefined && sp.taker === c.player;
}

/** 0..1 of the taker's time left (1 = just whistled), or 0 when no set piece is ready. */
export function setPieceTimeLeft(state: MatchState): number {
  const sp = state.setPiece;
  return sp?.stage === 'ready' ? clamp(sp.timer / SP.takeTime, 0, 1) : 0;
}
