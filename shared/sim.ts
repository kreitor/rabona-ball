import { aiInput } from './ai';
import { goalSide, stepBall } from './ball';
import { collideSphereCapsule } from './collide';
import { CONFIG } from './config';
import { giveControl, onBodyContact, updateBallControl } from './control';
import { vec3 } from './math';
import { createPlayer, isSliding, playContext, resetPlayer, stepPlayer, type PlayerSpec } from './player';
import {
  NO_INPUT,
  type GameMode,
  type MatchState,
  type PlayerInput,
  type PlayerState,
  type Team,
} from './types';

const P = CONFIG.player;
const B = CONFIG.ball;

/**
 * Deterministic, renderer-free match simulation.
 * Call `stepMatch` exactly once per fixed tick (1 / CONFIG.sim.hz seconds).
 *
 * Modes: 'solo' is one player and a ball; '5v5' is a keeper and four outfield players a side,
 * with every player the human isn't controlling driven by the sandbox AI.
 */
export function createMatch(mode: GameMode = 'solo'): MatchState {
  const state: MatchState = {
    mode,
    tick: 0,
    time: 0,
    phase: 'play',
    phaseTimer: 0,
    clock: CONFIG.match.duration,
    score: { home: 0, away: 0 },
    possession: null,
    kickoffTeam: 'home',
    ball: { pos: vec3(), vel: vec3() },
    players: buildSquads(mode).map(createPlayer),
    controlled: 0,
    ballOwner: -1,
    events: [],
  };
  resetKickoff(state);
  state.events.length = 0;
  return state;
}

function buildSquads(mode: GameMode): PlayerSpec[] {
  if (mode === 'solo') {
    const { number } = CONFIG.teams.home.player;
    return [{ id: 0, team: 'home', role: 'outfield', number, slotX: P.kickoffX, slotZ: 0 }];
  }
  const specs: PlayerSpec[] = [];
  for (const team of ['home', 'away'] as Team[]) {
    const sign = team === 'home' ? 1 : -1;
    CONFIG.formation.forEach((slot, i) => {
      specs.push({
        id: specs.length,
        team,
        role: i === 0 ? 'keeper' : 'outfield',
        number: CONFIG.teams[team].numbers[i],
        slotX: slot.x * sign,
        slotZ: slot.z * sign,
      });
    });
  }
  return specs;
}

/** The home player who takes kickoffs (and starts under human control). */
function kickoffTaker(state: MatchState): number {
  return state.mode === 'solo' ? 0 : CONFIG.formation.length - 1;
}

export function resetKickoff(state: MatchState): void {
  const { ball } = state;
  ball.pos.x = 0;
  ball.pos.y = B.radius;
  ball.pos.z = 0;
  ball.vel.x = ball.vel.y = ball.vel.z = 0;

  for (const p of state.players) resetPlayer(p);
  state.controlled = kickoffTaker(state);
  state.ballOwner = -1;
  state.possession = null;
  state.phase = 'play';
  state.phaseTimer = 0;
  state.events.push({ type: 'kickoff' });
}

/** Start a fresh match in place (score and clock reset). */
export function restartMatch(state: MatchState): void {
  state.score.home = 0;
  state.score.away = 0;
  state.kickoffTeam = 'home';
  state.clock = CONFIG.match.duration;
  resetKickoff(state);
}

/** The player under human control. */
export function humanPlayer(state: MatchState): PlayerState {
  return state.players[state.controlled];
}

// Scratch vectors for player body capsules.
const capA = vec3();
const capB = vec3();

export function stepMatch(state: MatchState, input: PlayerInput, dt: number): void {
  const { events, ball, players } = state;
  events.length = 0;
  state.tick++;
  state.time += dt;
  const frozen = state.phase === 'fulltime'; // the ball settles, players stop

  // ---- players (human input or AI)
  for (const p of players) {
    const cmd = frozen ? NO_INPUT : p.id === state.controlled ? input : aiInput(state, p);
    const result = stepPlayer(p, ball, cmd, playContext(state.possession, p.team), dt, events);
    if (result.kicked) {
      if (state.ballOwner === p.id) state.ballOwner = -1;
      state.possession = p.team;
    }
    if (result.tackled) giveControl(state, p, 'tackle', events);
    if (result.keeperRush) rushKeeper(state, p.team);
  }
  separatePlayers(players);

  // ---- ball
  const impact = stepBall(ball, dt);
  if (impact > B.bounceEventSpeed) events.push({ type: 'bounce', speed: impact });

  // Ball vs bodies (vertical capsules). A sliding player is on the ground: just a low sphere.
  for (const p of players) {
    capA.x = capB.x = p.pos.x;
    capA.z = capB.z = p.pos.z;
    capA.y = P.radius;
    capB.y = isSliding(p) ? P.radius : P.height - P.radius;
    const hit = collideSphereCapsule(
      ball.pos,
      ball.vel,
      B.radius,
      capA,
      capB,
      P.radius,
      P.ballRestitution,
      p.vel,
    );
    if (hit > 0) onBodyContact(state, p, events);
  }
  updateBallControl(state, dt, events);

  // ---- match flow
  if (state.phase === 'play') {
    state.clock = Math.max(0, state.clock - dt);
    const side = goalSide(ball);
    if (side !== 0) {
      const team = side > 0 ? 'home' : 'away';
      state.score[team]++;
      state.kickoffTeam = team === 'home' ? 'away' : 'home';
      state.phase = 'goal';
      state.phaseTimer = CONFIG.match.goalCelebrationTime;
      state.ballOwner = -1;
      events.push({ type: 'goal', team });
    } else if (state.clock === 0) {
      state.phase = 'fulltime';
      events.push({ type: 'fulltime' });
    }
  } else if (state.phase === 'goal') {
    state.phaseTimer -= dt;
    if (state.phaseTimer <= 0) resetKickoff(state);
  }

  if (!frozen) switchHumanPlayer(state);
}

function rushKeeper(state: MatchState, team: Team): void {
  const keeper = state.players.find((p) => p.team === team && p.role === 'keeper');
  if (!keeper) return; // solo mode has no keeper
  keeper.keeperRushTimer = CONFIG.keeper.rushTime;
  state.events.push({ type: 'keeperRush', team });
}

/** Keep bodies from overlapping (equal push, deterministic order). */
function separatePlayers(players: PlayerState[]): void {
  const min = 2 * P.radius;
  for (let i = 0; i < players.length; i++) {
    for (let j = i + 1; j < players.length; j++) {
      const a = players[i].pos;
      const b = players[j].pos;
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const d = Math.hypot(dx, dz);
      if (d >= min || d < 1e-6) continue;
      const push = (min - d) / 2 / d;
      a.x -= dx * push;
      a.z -= dz * push;
      b.x += dx * push;
      b.z += dz * push;
    }
  }
}

/**
 * Human control follows the ball: to the home outfielder who gains control of it, otherwise
 * to the home outfielder nearest a loose or opposition ball (with hysteresis).
 */
function switchHumanPlayer(state: MatchState): void {
  if (state.mode === 'solo') return;
  const { players, ball } = state;
  const current = players[state.controlled];
  const owner = state.ballOwner >= 0 ? players[state.ballOwner] : null;

  let next = current;
  if (owner?.team === current.team) {
    if (owner.role === 'outfield') next = owner;
  } else if (!isSliding(current)) {
    const d = (q: PlayerState) => Math.hypot(ball.pos.x - q.pos.x, ball.pos.z - q.pos.z);
    let nearest = current;
    for (const q of players) {
      if (q.team === current.team && q.role === 'outfield' && d(q) < d(nearest)) nearest = q;
    }
    if (d(nearest) + CONFIG.ai.switchHysteresis < d(current)) next = nearest;
  }

  if (next !== current) {
    // Hand over cleanly: the player left behind must not fire a half-charged shot.
    current.shootHeld = false;
    current.shootHeldTime = 0;
    current.pendingKick = null;
    // Buttons already held carry over without registering as a fresh press.
    next.prevButtons = { ...current.prevButtons };
    state.controlled = next.id;
  }
}
