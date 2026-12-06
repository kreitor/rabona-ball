import { CONFIG } from './config';
import { isSliding } from './player';
import type { MatchEvent, MatchState, PlayerState } from './types';

const C = CONFIG.control;
const P = CONFIG.player;
const B = CONFIG.ball;

type ControlHow = 'pickup' | 'intercept' | 'tackle';

/** Horizontal gap between a player's body surface and the ball surface. */
function gapToBall(p: PlayerState, state: MatchState): number {
  const { pos } = state.ball;
  return Math.hypot(pos.x - p.pos.x, pos.z - p.pos.z) - P.radius - B.radius;
}

function canControl(p: PlayerState, state: MatchState): boolean {
  return p.controlLockout === 0 && state.ball.pos.y < C.maxHeight && !(isSliding(p) && p.slideTimer === 0);
}

export function giveControl(state: MatchState, p: PlayerState, how: ControlHow, events: MatchEvent[]): void {
  if (state.ballOwner === p.id) return;
  state.ballOwner = p.id;
  state.possession = p.team;
  events.push({ type: 'control', player: p.id, how });
}

/**
 * Interception: a loose ball struck a player's body. Kill most of the relative speed
 * (first touch) and hand them control. Called after the body collision resolved.
 */
export function onBodyContact(state: MatchState, p: PlayerState, events: MatchEvent[]): void {
  // A ball under someone's control can only be won with a tackle, not by walking into it.
  if (state.ballOwner >= 0 && state.ballOwner !== p.id) return;
  state.possession = p.team;
  if (!canControl(p, state) || state.ballOwner === p.id) return;
  const v = state.ball.vel;
  v.x = p.vel.x + (v.x - p.vel.x) * (1 - C.trapDamping);
  v.z = p.vel.z + (v.z - p.vel.z) * (1 - C.trapDamping);
  giveControl(state, p, 'intercept', events);
}

/**
 * Per-step ownership update and magnet. Ownership is gained by picking up a slow loose ball,
 * by interception (onBodyContact) or by a successful tackle (giveControl from the sim).
 */
export function updateBallControl(state: MatchState, dt: number, events: MatchEvent[]): void {
  const { ball, players } = state;

  if (state.ballOwner >= 0) {
    const owner = players[state.ballOwner];
    if (gapToBall(owner, state) > C.releaseGap || ball.pos.y > C.maxHeight || owner.controlLockout > 0) {
      state.ballOwner = -1;
    } else {
      applyMagnet(owner, state, dt);
      return;
    }
  }

  // Loose ball: the nearest player who can take it, and for whom it is slow enough, picks it up.
  let best: PlayerState | null = null;
  let bestGap: number = C.pickupReach;
  for (const p of players) {
    if (!canControl(p, state)) continue;
    const gap = gapToBall(p, state);
    if (gap > bestGap) continue;
    const rel = Math.hypot(ball.vel.x - p.vel.x, ball.vel.z - p.vel.z);
    if (rel > C.pickupMaxSpeed) continue;
    best = p;
    bestGap = gap;
  }
  if (best) giveControl(state, best, 'pickup', events);
}

/** Damped spring pulling the ball to a point just in front of the owner, with a capped force. */
function applyMagnet(p: PlayerState, state: MatchState, dt: number): void {
  const { pos, vel } = state.ball;
  const reach = P.radius + B.radius + C.dribbleGap;
  const tx = p.pos.x + Math.cos(p.facing) * reach;
  const tz = p.pos.z + Math.sin(p.facing) * reach;

  let ax = C.stiffness * (tx - pos.x) - C.damping * (vel.x - p.vel.x);
  let az = C.stiffness * (tz - pos.z) - C.damping * (vel.z - p.vel.z);
  const a = Math.hypot(ax, az);
  if (a > C.maxAccel) {
    ax *= C.maxAccel / a;
    az *= C.maxAccel / a;
  }
  vel.x += ax * dt;
  vel.z += az * dt;
}
