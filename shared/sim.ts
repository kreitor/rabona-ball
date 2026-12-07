import { aiInput } from './ai';
import { goalSide, stepBall } from './ball';
import { collideSphereCapsule } from './collide';
import { CONFIG } from './config';
import { giveControl, onBodyContact, updateBallControl } from './control';
import { detectFouls, parkOffPitch, walkOff } from './foul';
import { awardSetPiece, endSetPiece, holdOffBall, setPieceInput, stepSetPiece, takerSpot } from './setpiece';
import {
  diveBody,
  isDiveDown,
  isDiving,
  isHolding,
  keepOpponentsAway,
  maybeDive,
  pinBall,
  stepDive,
  stepKeeperHold,
} from './keeper';
import { vec3 } from './math';
import {
  createPlayer,
  isDown,
  isSliding,
  playContext,
  resetPlayer,
  stepPlayer,
  type PlayerSpec,
} from './player';
import {
  BUTTONS,
  NO_INPUT,
  type GameMode,
  type MatchState,
  type PlayerInput,
  type PlayerState,
  type Team,
  type TeamStats,
  type MatchRules,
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
export function createMatch(mode: GameMode = 'solo', rules: Partial<MatchRules> = {}): MatchState {
  const state: MatchState = {
    mode,
    rules: { fouls: true, cards: true, ...rules },
    tick: 0,
    time: 0,
    phase: 'play',
    phaseTimer: 0,
    clock: CONFIG.match.duration,
    score: { home: 0, away: 0 },
    stats: { home: emptyStats(), away: emptyStats() },
    possession: null,
    kickoffTeam: 'home',
    controlTeam: null,
    controlGainedAt: 0,
    finalAttack: null,
    keeperHold: null,
    setPiece: null,
    ball: { pos: vec3(), vel: vec3() },
    players: buildSquads(mode).map(createPlayer),
    controlled: 0,
    switchLockout: 0,
    ballOwner: -1,
    events: [],
  };
  resetKickoff(state);
  state.events.length = 0;
  return state;
}

function emptyStats(): TeamStats {
  return { possession: 0, shots: 0, passes: 0, tackles: 0, fouls: 0, yellowCards: 0, redCards: 0 };
}

function buildSquads(mode: GameMode): PlayerSpec[] {
  if (mode === 'solo') {
    const { number } = CONFIG.teams.home.player;
    const slot = CONFIG.formation.length - 1;
    return [{ id: 0, team: 'home', role: 'outfield', number, slot, slotX: P.kickoffX, slotZ: 0 }];
  }
  const lineup =
    mode === '3v3' ? CONFIG.formation3v3 : CONFIG.formation.map((spot, slot) => ({ ...spot, slot }));
  const specs: PlayerSpec[] = [];
  for (const team of ['home', 'away'] as Team[]) {
    const sign = team === 'home' ? 1 : -1;
    for (const spot of lineup) {
      specs.push({
        id: specs.length,
        team,
        role: spot.slot === 0 ? 'keeper' : 'outfield',
        number: CONFIG.teams[team].numbers[spot.slot],
        slot: spot.slot,
        slotX: spot.x * sign,
        slotZ: spot.z * sign,
      });
    }
  }
  return specs;
}

/** The home player who takes kickoffs (and starts under human control). */
function kickoffTaker(state: MatchState): number {
  if (state.mode === 'solo') return 0;
  const home = state.players.filter((p) => p.team === 'home');
  const taker = home[home.length - 1]; // the forward
  return taker.sentOff ? nearestOutfielder(state, 'home').id : taker.id;
}

export function resetKickoff(state: MatchState): void {
  const { ball } = state;
  ball.pos.x = 0;
  ball.pos.y = B.radius;
  ball.pos.z = 0;
  ball.vel.x = ball.vel.y = ball.vel.z = 0;

  for (const p of state.players) {
    resetPlayer(p);
    if (p.sentOff) parkOffPitch(p);
  }
  state.controlled = kickoffTaker(state);
  state.switchLockout = 0;
  state.ballOwner = -1;
  state.possession = null;
  state.controlTeam = null;
  state.finalAttack = null;
  state.keeperHold = null;
  state.setPiece = null;
  state.phase = 'play';
  state.phaseTimer = 0;
  state.events.push({ type: 'kickoff' });
}

/** Start a fresh match in place (score and clock reset). */
export function restartMatch(state: MatchState): void {
  state.score.home = 0;
  state.score.away = 0;
  state.kickoffTeam = 'home';
  state.stats.home = emptyStats();
  state.stats.away = emptyStats();
  state.clock = CONFIG.match.duration;
  for (const p of state.players) {
    p.yellowCards = 0;
    p.sentOff = false;
  }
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
  // Full time: the ball settles, players stop. Set piece: players follow the set-piece script.
  const setPiece = state.phase === 'setPiece';
  const frozen = state.phase === 'fulltime' || setPiece;
  state.switchLockout = Math.max(0, state.switchLockout - dt);

  // ---- defending controls that act on the team: Q (change player) and W (keeper rush, while held)
  const human = players[state.controlled];
  const defending = !frozen && playContext(state.possession, human.team) === 'defence';
  if (defending && input.switchPlayer && !human.prevButtons.switchPlayer) manualSwitch(state, input);
  updateKeeperRush(state, human.team, defending && input.keeperRush);

  // ---- players (human input or AI)
  for (const p of players) {
    if (p.sentOff) {
      if (p.leaving) walkOff(p, dt);
      continue;
    }
    // (state.setPiece, not `setPiece`: it ends mid-loop when the taker kicks; the rest wait a step.)
    const cmd = state.setPiece
      ? setPieceInput(state, p, input)
      : frozen
        ? NO_INPUT
        : p.id === state.controlled
          ? input
          : aiInput(state, p);
    if (state.phase === 'play' && !frozen) maybeDive(state, p, dt, events);
    if (isDiveDown(p)) {
      // Diving (or down after it): no control until back on their feet.
      stepDive(p, dt);
      for (const b of BUTTONS) p.prevButtons[b] = cmd[b];
      continue;
    }
    if (isHolding(state, p) && !setPiece) {
      // Ball in the keeper's hands: X throws, D kicks long (or automatically after the limit).
      stepKeeperHold(state, cmd, dt, events);
      stepPlayer(p, ball, withoutActions(cmd), 'attack', dt, events);
      for (const b of BUTTONS) p.prevButtons[b] = cmd[b];
      continue;
    }
    const taking = state.setPiece?.stage === 'ready' && state.setPiece.taker === p.id;
    const context = setPiece ? 'attack' : playContext(state.possession, p.team);
    // Nobody may challenge a keeper with the ball in their hands: no slides while they hold it.
    const protectedHold = state.keeperHold && players[state.keeperHold.player].team !== p.team;
    const result = stepPlayer(
      p,
      ball,
      protectedHold ? { ...cmd, secondary: false } : cmd,
      context,
      dt,
      events,
      taking || state.ballOwner === p.id,
      players,
    );
    if (taking) {
      if (result.kicked) {
        endSetPiece(state); // taken: open play again
      } else {
        // The taker stands on the ball and only turns to aim.
        const spot = takerSpot(state.setPiece!);
        p.pos.x = spot.x;
        p.pos.z = spot.z;
        p.vel.x = p.vel.z = 0;
      }
    }
    if (p.id !== state.controlled && events.some((e) => e.type === 'slide' && e.player === p.id)) {
      p.slideCooldown = Math.max(p.slideCooldown, CONFIG.ai.slideCooldown); // AI tackle balance
    }
    if (result.kicked) {
      if (state.ballOwner === p.id) state.ballOwner = -1;
      state.possession = p.team;
    }
    if (result.tackled) giveControl(state, p, 'tackle', events);
  }
  if (state.phase === 'play' && state.rules.fouls) {
    detectFouls(state, events);
    const stop = events.find((e) => e.type === 'foul' && e.stopped);
    if (stop?.type === 'foul') awardSetPiece(state, players[stop.player], players[stop.victim]);
  }
  if (players[state.controlled].sentOff) handOver(state, nearestOutfielder(state, human.team), input);
  separatePlayers(players);
  holdOffBall(state);
  const holder = state.keeperHold ? players[state.keeperHold.player] : null;
  if (holder) {
    keepOpponentsAway(state, holder, dt);
    pinBall(state, holder);
  }
  for (const e of events) {
    if (e.type === 'kick') {
      const s = state.stats[players[e.player].team];
      if (e.kind === 'shot') s.shots++;
      else s.passes++;
    } else if (e.type === 'tackle') state.stats[e.team].tackles++; // fouls are counted where they happen
  }

  // ---- ball (skipped while it is in a keeper's hands, and dead during a set piece until it is taken)
  if (!holder && state.phase !== 'setPiece') stepFreeBall(state, dt);

  // ---- match flow
  if (state.phase === 'play') {
    state.clock = Math.max(0, state.clock - dt);
    if (state.possession) state.stats[state.possession].possession += dt;
    const side = holder ? 0 : goalSide(ball);
    if (side !== 0) {
      const team = side > 0 ? 'home' : 'away';
      state.score[team]++;
      state.kickoffTeam = team === 'home' ? 'away' : 'home';
      state.phase = 'goal';
      state.phaseTimer = CONFIG.match.goalCelebrationTime;
      state.ballOwner = -1;
      events.push({ type: 'goal', team });
    } else if (state.clock === 0) {
      updateFinalWhistle(state, dt);
    }
  } else if (state.phase === 'setPiece') {
    stepSetPiece(state, dt, events);
  } else if (state.phase === 'goal') {
    state.phaseTimer -= dt;
    if (state.phaseTimer <= 0) {
      if (state.clock === 0)
        blowFullTime(state); // a goal from the final attack: no kickoff
      else resetKickoff(state);
    }
  }

  if (!frozen) autoSwitch(state, input);
}

function withoutActions(cmd: PlayerInput): PlayerInput {
  return { ...NO_INPUT, moveX: cmd.moveX, moveZ: cmd.moveZ, sprint: cmd.sprint };
}

function stepFreeBall(state: MatchState, dt: number): void {
  const { ball, players, events } = state;
  const impact = stepBall(ball, dt);
  if (impact > B.bounceEventSpeed) events.push({ type: 'bounce', speed: impact });

  // Ball vs bodies (vertical capsules). A sliding player is on the ground: just a low sphere.
  for (const p of players) {
    if (p.sentOff) continue;
    let radius: number = P.radius;
    if (isDiving(p)) {
      diveBody(p, capA, capB); // stretched out sideways in the air
      radius = CONFIG.keeper.dive.bodyRadius;
    } else {
      capA.x = capB.x = p.pos.x;
      capA.z = capB.z = p.pos.z;
      capA.y = P.radius;
      capB.y = isSliding(p) || isDown(p) || isDiveDown(p) ? P.radius : P.height - P.radius;
    }
    const hit = collideSphereCapsule(
      ball.pos,
      ball.vel,
      B.radius,
      capA,
      capB,
      radius,
      P.ballRestitution,
      p.vel,
    );
    if (hit > 0) onBodyContact(state, p, hit, events);
  }
  updateBallControl(state, dt, events);
}

/**
 * The clock has reached 0. Blow for full time, unless a team had just won the ball: then let
 * their attack play out until it is defended or finished (see CONFIG.match.finalAttack).
 */
function updateFinalWhistle(state: MatchState, dt: number): void {
  const FA = CONFIG.match.finalAttack;
  const attack = state.finalAttack;

  if (!attack) {
    const team = state.controlTeam;
    if (team === null || !lateBallWin(state)) return blowFullTime(state);
    state.finalAttack = { team, elapsed: 0, shotAt: -1 };
    state.events.push({ type: 'finalAttack', team });
    return;
  }

  attack.elapsed += dt;
  for (const e of state.events) {
    if (e.type === 'kick' && e.kind === 'shot' && state.players[e.player].team === attack.team) {
      attack.shotAt = attack.elapsed;
    }
  }
  const defended = state.possession !== attack.team;
  const { vel } = state.ball;
  const shotOver =
    attack.shotAt >= 0 &&
    attack.elapsed > attack.shotAt &&
    (attack.elapsed - attack.shotAt >= FA.shotResolveTime ||
      Math.hypot(vel.x, vel.y, vel.z) < FA.deadBallSpeed);
  if (defended || shotOver || attack.elapsed >= FA.maxDuration) blowFullTime(state);
}

/** A team won the ball in the last seconds and still has it: the whistle will wait for their attack. */
function lateBallWin(state: MatchState): boolean {
  const team = state.controlTeam;
  return (
    team !== null && state.controlGainedAt <= CONFIG.match.finalAttack.window && state.possession === team
  );
}

/**
 * Show "+1" on the clock: play is going on past 00:00 (final attack), or will, because with a second
 * to go a team has just won the ball.
 */
export function playContinuesPastTime(state: MatchState): boolean {
  if (state.finalAttack) return true;
  if (state.phase === 'goal' || state.phase === 'fulltime') return false;
  return state.clock > 0 && state.clock <= 1 && lateBallWin(state);
}

function blowFullTime(state: MatchState): void {
  state.phase = 'fulltime';
  state.finalAttack = null;
  state.ballOwner = -1;
  state.events.push({ type: 'fulltime' });
}

/**
 * Keeper rush (W): the keeper chases the ball only while the key is held and the opponent has
 * the ball. As soon as either stops, the keeper's AI takes them back to goal.
 */
function updateKeeperRush(state: MatchState, team: Team, rush: boolean): void {
  const keeper = state.players.find((p) => p.team === team && p.role === 'keeper' && !p.sentOff);
  if (!keeper) return; // solo mode has no keeper
  if (rush && !keeper.keeperRushing) state.events.push({ type: 'keeperRush', team });
  keeper.keeperRushing = rush;
}

/** Keep bodies from overlapping (equal push, deterministic order). */
function separatePlayers(players: PlayerState[]): void {
  const min = 2 * P.radius;
  for (let i = 0; i < players.length; i++) {
    if (players[i].sentOff) continue;
    for (let j = i + 1; j < players.length; j++) {
      if (players[j].sentOff) continue;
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

const distToBall = (state: MatchState, q: PlayerState) =>
  Math.hypot(state.ball.pos.x - q.pos.x, state.ball.pos.z - q.pos.z);

/**
 * Human control follows the ball: to the home outfielder who gains control of it, otherwise
 * to the home outfielder nearest a loose or opposition ball (with hysteresis).
 */
function autoSwitch(state: MatchState, input: PlayerInput): void {
  if (state.mode === 'solo') return;
  const { players } = state;
  const current = players[state.controlled];
  const owner = state.ballOwner >= 0 ? players[state.ballOwner] : null;

  // Your keeper has the ball in their hands: you take over to distribute it (X / D).
  const holder = state.keeperHold ? players[state.keeperHold.player] : null;
  if (holder) {
    if (holder.team === current.team && holder !== current) handOver(state, holder, input);
    return;
  }
  // Ball released: back to the outfield straight away.
  if (current.role === 'keeper') {
    const next = nearestOutfielder(state, current.team);
    if (next !== current) handOver(state, next, input);
    return;
  }

  if (owner?.team === current.team) {
    if (owner.role === 'outfield' && owner !== current) handOver(state, owner, input);
    return;
  }
  if (state.switchLockout > 0 || isSliding(current)) return;
  let nearest = current;
  for (const q of players) {
    if (
      q.team === current.team &&
      q.role === 'outfield' &&
      !q.sentOff &&
      distToBall(state, q) < distToBall(state, nearest)
    ) {
      nearest = q;
    }
  }
  if (distToBall(state, nearest) + CONFIG.ai.switchHysteresis < distToBall(state, current)) {
    handOver(state, nearest, input);
  }
}

/** The team's outfielder nearest the ball (the keeper if every outfielder has been sent off). */
function nearestOutfielder(state: MatchState, team: Team): PlayerState {
  let best: PlayerState | null = null;
  for (const q of state.players) {
    if (q.team !== team || q.role !== 'outfield' || q.sentOff) continue;
    if (!best || distToBall(state, q) < distToBall(state, best)) best = q;
  }
  return best ?? state.players.find((q) => q.team === team && !q.sentOff) ?? state.players[state.controlled];
}

/** Q while defending: change to the teammate nearest the ball (other than the current one). */
function manualSwitch(state: MatchState, input: PlayerInput): void {
  if (state.mode === 'solo') return;
  const current = state.players[state.controlled];
  let best: PlayerState | null = null;
  for (const q of state.players) {
    if (q === current || q.team !== current.team || q.role !== 'outfield' || q.sentOff) continue;
    if (!best || distToBall(state, q) < distToBall(state, best)) best = q;
  }
  if (!best) return;
  handOver(state, best, input);
  state.switchLockout = CONFIG.ai.manualSwitchLockout;
}

function handOver(state: MatchState, next: PlayerState, input: PlayerInput): void {
  const current = state.players[state.controlled];
  // The player left behind must not fire a half-charged shot.
  current.shootHeld = false;
  current.shootHeldTime = 0;
  current.pendingKick = null;
  // Buttons already held carry over without registering as a fresh press.
  for (const b of BUTTONS) next.prevButtons[b] = input[b];
  state.controlled = next.id;
}
