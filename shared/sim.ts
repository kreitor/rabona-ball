import { goalSide, stepBall } from './ball';
import { collideSphereCapsule } from './collide';
import { CONFIG } from './config';
import { vec3 } from './math';
import { stepPlayerMovement, updateKick } from './player';
import type { MatchState, PlayerInput } from './types';

const P = CONFIG.player;
const B = CONFIG.ball;

/**
 * Deterministic, renderer-free match simulation.
 * Call `stepMatch` exactly once per fixed tick (1 / CONFIG.sim.hz seconds).
 */
export function createMatch(): MatchState {
  const state: MatchState = {
    tick: 0,
    time: 0,
    phase: 'play',
    phaseTimer: 0,
    score: { home: 0, away: 0 },
    ball: { pos: vec3(), vel: vec3() },
    player: {
      pos: vec3(),
      vel: vec3(),
      facing: 0,
      kickHeld: false,
      kickHeldTime: 0,
      kickCooldown: 0,
    },
    events: [],
  };
  resetKickoff(state);
  state.events.length = 0;
  return state;
}

export function resetKickoff(state: MatchState): void {
  const { ball, player } = state;
  ball.pos.x = 0;
  ball.pos.y = B.radius;
  ball.pos.z = 0;
  ball.vel.x = ball.vel.y = ball.vel.z = 0;

  player.pos.x = P.kickoffX;
  player.pos.y = 0;
  player.pos.z = 0;
  player.vel.x = player.vel.y = player.vel.z = 0;
  player.facing = 0;
  player.kickHeld = false;
  player.kickHeldTime = 0;
  player.kickCooldown = 0;

  state.phase = 'play';
  state.phaseTimer = 0;
  state.events.push({ type: 'kickoff' });
}

// Scratch vectors for the player's body capsule.
const capA = vec3();
const capB = vec3();

export function stepMatch(state: MatchState, input: PlayerInput, dt: number): void {
  state.events.length = 0;
  state.tick++;
  state.time += dt;

  const { ball, player } = state;

  stepPlayerMovement(player, input, dt);

  const kick = updateKick(player, ball, input, dt);
  if (kick) state.events.push({ type: 'kick', kind: kick.kind, power: kick.power });

  const impact = stepBall(ball, dt);
  if (impact > B.bounceEventSpeed) state.events.push({ type: 'bounce', speed: impact });

  // Ball vs player body (vertical capsule) — this is what makes dribbling work.
  capA.x = capB.x = player.pos.x;
  capA.z = capB.z = player.pos.z;
  capA.y = P.radius;
  capB.y = P.height - P.radius;
  collideSphereCapsule(ball.pos, ball.vel, B.radius, capA, capB, P.radius, P.ballRestitution, player.vel);

  if (state.phase === 'play') {
    const side = goalSide(ball);
    if (side !== 0) {
      const team = side > 0 ? 'home' : 'away';
      state.score[team]++;
      state.phase = 'goal';
      state.phaseTimer = CONFIG.match.goalCelebrationTime;
      state.events.push({ type: 'goal', team });
    }
  } else {
    state.phaseTimer -= dt;
    if (state.phaseTimer <= 0) resetKickoff(state);
  }
}
