import { CONFIG } from './config';
import { isHolding } from './keeper';
import { clamp, lerp } from './math';
import { isDown } from './player';
import type { Card, FoulDirection, MatchEvent, MatchState, PlayerState } from './types';

const FO = CONFIG.foul;
const P = CONFIG.player;
const F = CONFIG.field;

/**
 * A slide that reaches an opponent's body before it has played the ball is a foul.
 *
 * Severity is the slider's closing speed along the contact, scaled by where the tackle came from
 * (behind > side > front). Light contact is a stumble; harder contact knocks the victim down for
 * longer the harder it was. Bookings:
 * - red: the victim was off the ball, or excessive force (≥ redSeverity) from a slide that was
 *   never aimed at the ball;
 * - yellow: a foul that knocks the victim down (or hits a keeper holding the ball) with severity
 *   ≥ yellowSeverity. A second yellow is a red.
 *
 * Once a slide has fouled it can no longer win the ball. Call after players move, before the ball.
 */
export function detectFouls(state: MatchState, events: MatchEvent[]): void {
  const touch = 2 * P.radius + FO.contactReach;
  for (const p of state.players) {
    if (p.sentOff || p.slideTimer <= 0 || p.slideHit) continue;
    for (const q of state.players) {
      if (q.team === p.team || q.sentOff || isDown(q)) continue;
      const dx = q.pos.x - p.pos.x;
      const dz = q.pos.z - p.pos.z;
      const d = Math.hypot(dx, dz);
      if (d > touch) continue;
      const nx = d > 1e-6 ? dx / d : p.slideDirX;
      const nz = d > 1e-6 ? dz / d : p.slideDirZ;
      foul(state, p, q, nx, nz, events);
      break; // one foul per slide
    }
  }
}

function foul(
  state: MatchState,
  p: PlayerState,
  q: PlayerState,
  nx: number,
  nz: number,
  events: MatchEvent[],
): void {
  p.slideHit = true; // this slide is spent: it can't go on to win the ball

  const closing = Math.max(0, (p.vel.x - q.vel.x) * nx + (p.vel.z - q.vel.z) * nz);
  // Direction of the hit relative to the way the victim faces: along it = from behind.
  const along = nx * Math.cos(q.facing) + nz * Math.sin(q.facing);
  const direction: FoulDirection =
    along > FO.directionCos ? 'behind' : along < -FO.directionCos ? 'front' : 'side';
  const factor =
    direction === 'behind' ? FO.behindFactor : direction === 'side' ? FO.sideFactor : FO.frontFactor;
  const severity = closing * factor;

  const holding = isHolding(state, q);
  const fell = severity >= FO.fallSeverity && !holding; // a keeper with the ball in hand is protected
  if (fell) knockDown(state, q, nx, nz, severity, closing);
  else {
    q.vel.x *= FO.stumbleKeep;
    q.vel.z *= FO.stumbleKeep;
  }

  const { ball } = state;
  const onBall =
    state.ballOwner === q.id ||
    holding ||
    Math.hypot(ball.pos.x - q.pos.x, ball.pos.z - q.pos.z) <= FO.offBallDistance;
  let card: Card | null = null;
  if (severity >= FO.fallSeverity && state.rules.cards) {
    if (!onBall || (!p.slideIntent && severity >= FO.redSeverity)) card = 'red';
    // A keeper with the ball in hand stays up, but is still protected by the cards.
    else if ((fell || holding) && severity >= FO.yellowSeverity) card = 'yellow';
  }

  let secondYellow = false;
  const stats = state.stats[p.team];
  stats.fouls++;
  if (card === 'yellow') {
    stats.yellowCards++;
    p.yellowCards++;
    if (p.yellowCards >= 2) {
      card = 'red';
      secondYellow = true;
    }
  }
  if (card === 'red') {
    stats.redCards++;
    sendOff(state, p);
  }
  events.push({
    type: 'foul',
    player: p.id,
    victim: q.id,
    severity,
    direction,
    fell,
    card,
    secondYellow,
    stopped: fell || card !== null,
  });
}

function knockDown(
  state: MatchState,
  q: PlayerState,
  nx: number,
  nz: number,
  severity: number,
  closing: number,
): void {
  const t = clamp((severity - FO.fallSeverity) / (FO.redSeverity - FO.fallSeverity), 0, 1);
  q.fallTimer = lerp(FO.fallTime.min, FO.fallTime.max, t);
  q.fallDirX = nx;
  q.fallDirZ = nz;
  // Carried a little way by the hit.
  const push = Math.min(closing * 0.5, 4);
  q.vel.x = q.vel.x * 0.3 + nx * push;
  q.vel.z = q.vel.z * 0.3 + nz * push;
  q.slideTimer = 0;
  q.slideRecover = 0;
  q.controlLockout = Math.max(q.controlLockout, q.fallTimer);
  if (state.ballOwner === q.id) state.ballOwner = -1; // the ball runs loose
}

/** Red card: the player leaves the match for good. */
export function sendOff(state: MatchState, p: PlayerState): void {
  p.sentOff = true;
  p.leaving = true; // walks off (walkOff), out of play from now on
  if (state.ballOwner === p.id) state.ballOwner = -1;
  if (state.keeperHold?.player === p.id) state.keeperHold = null;
  p.slideTimer = p.slideRecover = p.tackleTimer = p.tackleRecover = 0;
  p.shootHeld = false;
  p.pendingKick = null;
  p.keeperRushing = false;
}

/** Where a sent-off player leaves the pitch: the halfway line, past the near (camera) touchline. */
export const EXIT = { x: 0, z: F.width / 2 + 1.2 } as const;
const WALK_OFF_SPEED = 2.2;

/**
 * A sent-off player walks to EXIT (through everyone: they're out of play), then waits out of
 * sight (parkOffPitch). The view fades them out over the last few steps.
 */
export function walkOff(p: PlayerState, dt: number): void {
  const dx = EXIT.x - p.pos.x;
  const dz = EXIT.z - p.pos.z;
  const d = Math.hypot(dx, dz);
  const step = WALK_OFF_SPEED * dt;
  if (d <= step) {
    p.leaving = false;
    parkOffPitch(p);
    return;
  }
  // Knocked down? Get up first.
  if (p.fallTimer > 0) {
    p.fallTimer = Math.max(0, p.fallTimer - dt);
    p.vel.x = p.vel.z = 0;
    return;
  }
  p.vel.x = (dx / d) * WALK_OFF_SPEED;
  p.vel.z = (dz / d) * WALK_OFF_SPEED;
  p.pos.x += p.vel.x * dt;
  p.pos.z += p.vel.z * dt;
  p.facing = Math.atan2(dz, dx);
}

/** Sent-off players wait out of sight beyond the far wall, out of every interaction. */
export function parkOffPitch(p: PlayerState): void {
  p.leaving = false;
  p.pos.x = (p.id - 5) * 1.2;
  p.pos.z = -(F.width / 2 + 6);
  p.vel.x = p.vel.z = 0;
  p.slideTimer = p.slideRecover = p.fallTimer = 0;
  p.shootHeld = false;
  p.pendingKick = null;
  p.keeperRushing = false;
}
