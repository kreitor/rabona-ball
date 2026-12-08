import { CONFIG, SIM_DT } from './config';
import { clamp } from './math';
import { NO_INPUT, type MatchState, type PlayerInput, type PlayerState } from './types';

const F = CONFIG.field;
const AI = CONFIG.ai;
const KP = CONFIG.keeper;
const HALF_L = F.length / 2;
const HALF_W = F.width / 2;
const GOAL_HALF_W = F.goal.width / 2;

/** +1 for the team attacking +X (home), -1 otherwise. */
export const attackSign = (p: PlayerState): number => (p.team === 'home' ? 1 : -1);

/**
 * Sandbox AI. It drives the same PlayerInput a human would, so it uses exactly the same
 * movement, kicking and tackling rules. Pure and deterministic.
 */
export function aiInput(state: MatchState, p: PlayerState): PlayerInput {
  return p.role === 'keeper' ? keeperInput(state, p) : outfieldInput(state, p);
}

function keeperInput(state: MatchState, p: PlayerState): PlayerInput {
  const { ball } = state;
  const sign = attackSign(p);

  if (state.keeperHold?.player === p.id) {
    // Ball in hand: look up, then roll it out to a teammate (X).
    const ready = state.keeperHold.time >= KP.aiHoldTime;
    return { ...NO_INPUT, moveX: sign, primary: ready && !p.prevButtons.primary };
  }
  if (state.ballOwner === p.id) {
    // At their feet outside the hands rule: clear it with a high pass up the pitch.
    return { ...NO_INPUT, moveX: sign, secondary: !p.prevButtons.secondary };
  }
  // Claim distance is measured from the keeper's goal spot, so a keeper who has come out
  // (or been sent out with W) goes back to goal once the ball is no longer near it.
  const spotX = -sign * (HALF_L - KP.lineOffset);
  const ballNearGoal = Math.hypot(ball.pos.x - spotX, ball.pos.z) < KP.claimRange;
  const opponentOrLoose = state.ballOwner < 0 || state.players[state.ballOwner].team !== p.team;
  if (p.keeperRushing || (opponentOrLoose && ballNearGoal)) {
    return { ...moveTo(p, ball.pos.x, ball.pos.z, 0), sprint: true };
  }
  // Hold a spot just off the goal line, sliding across with the ball.
  const x = spotX;
  const z = clamp(ball.pos.z * 0.5, -(GOAL_HALF_W - 0.3), GOAL_HALF_W - 0.3);
  return moveTo(p, x, z, AI.arriveRadius);
}

function outfieldInput(state: MatchState, p: PlayerState): PlayerInput {
  const { ball, players } = state;
  const owner = state.ballOwner >= 0 ? players[state.ballOwner] : null;

  if (owner === p) return carrierInput(p);

  // The human-controlled player does the chasing for their own team.
  const teamHasHuman = state.controllers.some((c) => c.team === p.team);
  // At kickoff the other team keeps off the ball until the kicking-off team has touched it.
  const waitingForKickoff = state.possession === null && state.kickoffTeam !== p.team;
  // Nobody chases a ball in the keeper's hands (they wait outside the area, below).
  const held = state.keeperHold !== null;
  if (!teamHasHuman && !waitingForKickoff && !held && owner?.team !== p.team && isChaser(state, p)) {
    const dist = Math.hypot(ball.pos.x - p.pos.x, ball.pos.z - p.pos.z);
    if (owner) {
      // Opponent on the ball: follow (X) and slide in (D) when close, but only with a clear
      // line to the ball (not through the carrier's back: that would be a foul).
      const toOwner = Math.hypot(owner.pos.x - p.pos.x, owner.pos.z - p.pos.z);
      const slide =
        !state.keeperHold &&
        dist < AI.slideRange &&
        dist < toOwner &&
        p.slideCooldown === 0 &&
        !p.prevButtons.secondary &&
        decidesToSlide(state, p);
      return { ...NO_INPUT, primary: true, secondary: slide };
    }
    return moveTo(p, ball.pos.x, ball.pos.z, 0); // loose ball: go and get it
  }

  // A teammate's pass heading this way: step into its path.
  if (!owner && state.possession === p.team) {
    const meet = interceptPoint(state, p);
    if (meet) return moveTo(p, meet.x, meet.z, 0);
  }

  // Formation slot, shifted toward the ball.
  let x = clamp(p.slotX + ball.pos.x * AI.shiftX, -HALF_L + 1, HALF_L - 1);
  const z = clamp(p.slotZ + ball.pos.z * AI.shiftZ, -HALF_W + 1, HALF_W - 1);
  // The other team's keeper has the ball in hand: wait outside their penalty area.
  const holder = state.keeperHold ? players[state.keeperHold.player] : null;
  if (holder && holder.team !== p.team && Math.abs(z) < CONFIG.field.penaltyArea.width / 2 + 1) {
    const s = attackSign(p); // toward that keeper's goal
    const edge = HALF_L - CONFIG.field.penaltyArea.depth - 1;
    x = Math.min(x * s, edge) * s;
  }
  return moveTo(p, x, z, AI.arriveRadius);
}

/** AI with the ball: dribble at goal, then charge and release a shot. */
function carrierInput(p: PlayerState): PlayerInput {
  const goalX = attackSign(p) * HALF_L;
  const dx = goalX - p.pos.x;
  const dz = -p.pos.z;
  const dist = Math.hypot(dx, dz);
  const aim = { moveX: dx / dist, moveZ: dz / dist };
  if (dist > AI.shootRange) return { ...NO_INPUT, ...aim };
  const charging = !p.shootHeld || p.shootHeldTime < AI.shotCharge;
  return { ...NO_INPUT, ...aim, shoot: charging };
}

/** Closest point on the ball's (straight-line) path within 2 s, if it passes near the player. */
function interceptPoint(state: MatchState, p: PlayerState): { x: number; z: number } | null {
  const { pos, vel } = state.ball;
  const speed2 = vel.x * vel.x + vel.z * vel.z;
  if (speed2 < 1) return null;
  const t = clamp(((p.pos.x - pos.x) * vel.x + (p.pos.z - pos.z) * vel.z) / speed2, 0, 2);
  if (t === 0) return null; // moving away
  const x = pos.x + vel.x * t;
  const z = pos.z + vel.z * t;
  return Math.hypot(x - p.pos.x, z - p.pos.z) < AI.receiveRadius ? { x, z } : null;
}

/** The team's outfield player nearest the ball chases it. */
function isChaser(state: MatchState, p: PlayerState): boolean {
  const { ball } = state;
  const d = (q: PlayerState) => Math.hypot(ball.pos.x - q.pos.x, ball.pos.z - q.pos.z);
  let best = p;
  for (const q of state.players) {
    if (q.team === p.team && q.role === 'outfield' && !q.sentOff && d(q) < d(best)) best = q;
  }
  return best === p;
}

export function moveTo(p: PlayerState, x: number, z: number, arrive: number): PlayerInput {
  const dx = x - p.pos.x;
  const dz = z - p.pos.z;
  const dist = Math.hypot(dx, dz);
  if (dist <= arrive || dist < 1e-4) return NO_INPUT;
  const mag = clamp(dist / 2, 0.25, 1); // ease in on arrival
  return { ...NO_INPUT, moveX: (dx / dist) * mag, moveZ: (dz / dist) * mag };
}

const SLIDE_EVERY = Math.max(1, Math.round(AI.slideDecisionInterval / SIM_DT));

/**
 * Tackle balance: in range, an AI defender only commits to a slide now and then (a deterministic
 * roll every slideDecisionInterval), so it mostly jockeys instead of diving in. After a slide the
 * sim gives AI players a longer cooldown (CONFIG.ai.slideCooldown).
 */
function decidesToSlide(state: MatchState, p: PlayerState): boolean {
  if ((state.tick + p.id) % SLIDE_EVERY !== 0) return false;
  return hash01(state.tick, p.id) < AI.slideChance;
}

/** Deterministic 0..1 from two integers (no Math.random in the sim). */
export function hash01(a: number, b: number): number {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x632be5ab, 0xc2b2ae35);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  return (h >>> 0) / 4294967296;
}
