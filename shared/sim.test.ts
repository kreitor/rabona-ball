import { describe, expect, it } from 'vitest';
import { stepBall } from './ball';
import { rollSpeedFor } from './player';
import { CONFIG, SIM_DT } from './config';
import { detectFouls } from './foul';
import { inOwnPenaltyArea } from './keeper';
import { FREE_KICK_DISTANCE, humanTakingSetPiece } from './setpiece';
import {
  createMatch,
  humanPlayer,
  playContinuesPastTime,
  resetKickoff,
  restartMatch,
  stepMatch,
} from './sim';
import { NO_INPUT, type BallState, type MatchEvent, type MatchState, type PlayerInput } from './types';

const r = CONFIG.ball.radius;
const ball = (x: number, y: number, z: number, vx = 0, vy = 0, vz = 0): BallState => ({
  pos: { x, y, z },
  vel: { x: vx, y: vy, z: vz },
});

function run(state: MatchState, input: PlayerInput, seconds: number): MatchEvent[] {
  const events: MatchEvent[] = [];
  for (let i = 0; i < Math.round(seconds / SIM_DT); i++) {
    stepMatch(state, input, SIM_DT);
    events.push(...state.events);
  }
  return events;
}

describe('ball physics', () => {
  it('bounces with decreasing height and settles into rolling', () => {
    const b = ball(0, 3, 0);
    let peaks = 0;
    let lastVy = 0;
    let lastPeak = Infinity;
    for (let i = 0; i < 60 * 6; i++) {
      stepBall(b, SIM_DT);
      if (lastVy > 0 && b.vel.y <= 0) {
        expect(b.pos.y).toBeLessThan(lastPeak);
        lastPeak = b.pos.y;
        peaks++;
      }
      lastVy = b.vel.y;
    }
    expect(peaks).toBeGreaterThan(2);
    expect(b.pos.y).toBeCloseTo(r, 6);
    expect(b.vel.y).toBe(0);
  });

  it('rolls to a stop under rolling friction and drag', () => {
    const b = ball(-10, r, 0, 4, 0, 0);
    for (let i = 0; i < 60 * 15; i++) stepBall(b, SIM_DT);
    expect(b.vel.x).toBe(0);
    const frictionOnly = 16 / (2 * CONFIG.ball.rollingFriction * CONFIG.ball.gravity);
    const travelled = b.pos.x + 10;
    expect(travelled).toBeGreaterThan(frictionOnly * 0.6);
    expect(travelled).toBeLessThan(frictionOnly);
  });

  it('bounces off the side wall', () => {
    const b = ball(0, 1, 8.5, 0, 0, 10);
    for (let i = 0; i < 10; i++) stepBall(b, SIM_DT);
    expect(b.vel.z).toBeLessThan(0);
    expect(b.pos.z).toBeLessThanOrEqual(CONFIG.field.width / 2 - r);
  });

  it('bounces off the end wall outside the goal mouth', () => {
    const b = ball(14, r, 6, 15, 0, 0);
    for (let i = 0; i < 10; i++) stepBall(b, SIM_DT);
    expect(b.vel.x).toBeLessThan(0);
  });

  it('rebounds off a post', () => {
    const b = ball(13, 1, CONFIG.field.goal.width / 2, 20, 0, 0);
    for (let i = 0; i < 10; i++) stepBall(b, SIM_DT);
    expect(b.vel.x).toBeLessThan(0);
  });
});

const press = (over: Partial<PlayerInput>): PlayerInput => ({ ...NO_INPUT, ...over });
const kickEvent = (kind: string) => expect.objectContaining({ type: 'kick', kind });

/** Solo mode: player at x facing +X, ball 0.6 m in front of them on the ground. */
function setup(x: number): MatchState {
  const s = createMatch('solo');
  humanPlayer(s).pos.x = x;
  s.ball.pos.x = x + 0.6;
  return s;
}

describe('controls: attacking', () => {
  it('X plays a ground pass', () => {
    const s = setup(-2);
    const events = run(s, press({ primary: true }), SIM_DT);
    expect(events).toContainEqual({ type: 'kick', player: 0, kind: 'pass', power: 0 });
    // Nobody to pass to: struck to roll about freeDistance.
    const P = CONFIG.kick.pass;
    expect(s.ball.vel.x).toBeCloseTo(rollSpeedFor(P.freeDistance, P.freeSpeed), 1);
    expect(s.ball.vel.y).toBe(0);
    expect(s.possession).toBe('home');
  });

  it('D plays a high pass', () => {
    const s = setup(-2);
    const events = run(s, press({ secondary: true }), SIM_DT);
    expect(events).toContainEqual(kickEvent('lob'));
    expect(s.ball.vel.y).toBeGreaterThan(5);
  });

  it('holding a button only kicks once', () => {
    const s = setup(-2);
    const events = run(s, press({ primary: true }), 1);
    expect(events.filter((e) => e.type === 'kick')).toHaveLength(1);
  });

  it('a pass pressed just before the ball arrives is buffered', () => {
    const s = setup(-2);
    s.ball.pos.x = -0.8; // just out of reach, rolling toward the player
    s.ball.vel.x = -3;
    const events = run(s, press({ primary: true }), SIM_DT);
    expect(events.some((e) => e.type === 'kick')).toBe(false);
    const later = run(s, NO_INPUT, CONFIG.kick.bufferTime);
    expect(later).toContainEqual(kickEvent('pass'));
  });

  it('A held charges a shot (full power after the charge time) that scores', () => {
    const full = setup(8);
    run(full, press({ shoot: true }), CONFIG.kick.maxChargeTime + 0.1);
    expect(run(full, NO_INPUT, SIM_DT)).toContainEqual({ type: 'kick', player: 0, kind: 'shot', power: 1 });
    expect(full.ball.vel.y).toBeGreaterThan(0);

    const s = setup(8);
    run(s, press({ shoot: true }), CONFIG.kick.maxChargeTime * 0.75);
    run(s, NO_INPUT, SIM_DT);
    expect(run(s, NO_INPUT, 1)).toContainEqual({ type: 'goal', team: 'home' });
  });

  it('shot power sets how high the shot is at the goal line', () => {
    const S = CONFIG.kick.shot;
    const heightAtGoal = (charge: number, from: number) => {
      const s = setup(from);
      run(s, press({ shoot: true }), CONFIG.kick.maxChargeTime * charge);
      const kick = run(s, NO_INPUT, SIM_DT).find((e) => e.type === 'kick');
      const power = kick?.type === 'kick' ? kick.power : 0;
      for (let i = 0; i < 400 && s.ball.pos.x < CONFIG.field.length / 2; i++) stepMatch(s, NO_INPUT, SIM_DT);
      return { y: s.ball.pos.y, want: S.minHeight + (S.maxHeight - S.minHeight) * power ** S.heightCurve };
    };
    // Full power from close range goes in under the bar...
    for (const from of [6, 11]) {
      const { y } = heightAtGoal(1.1, from);
      expect(y).toBeGreaterThan(1.3);
      expect(y).toBeLessThan(CONFIG.field.goal.height - r);
    }
    // (From distance the shooting error changes the height too: see 'shooting error'.)
    let last = -1;
    for (const charge of [0.15, 0.5, 0.8]) {
      for (const from of [4, 9]) {
        const { y, want } = heightAtGoal(charge, from);
        expect(Math.abs(y - Math.max(want, r))).toBeLessThan(0.3);
      }
      const { y } = heightAtGoal(charge, 6);
      expect(y).toBeGreaterThan(last);
      last = y;
    }
  });

  it('E sprints', () => {
    const walk = createMatch();
    const sprint = createMatch();
    run(walk, press({ moveZ: -1 }), 1);
    run(sprint, press({ moveZ: -1, sprint: true }), 1);
    expect(Math.abs(humanPlayer(sprint).vel.z)).toBeCloseTo(
      CONFIG.player.maxSpeed * CONFIG.player.sprintMultiplier,
      5,
    );
    expect(Math.abs(humanPlayer(walk).vel.z)).toBeCloseTo(CONFIG.player.maxSpeed, 5);
  });
});

describe('controls: defending', () => {
  it('D is a sliding tackle that wins the ball back', () => {
    const s = setup(-2);
    s.ball.pos.x = -0.6; // in front, beyond kicking reach
    s.possession = 'away';
    const events = run(s, press({ secondary: true }), SIM_DT);
    expect(events).toContainEqual({ type: 'slide', team: 'home', player: 0 });
    expect(events.some((e) => e.type === 'kick')).toBe(false);
    const later = run(s, NO_INPUT, CONFIG.slide.duration);
    expect(later).toContainEqual({ type: 'tackle', team: 'home' });
    expect(later).toContainEqual({ type: 'control', player: 0, how: 'tackle' });
    expect(s.possession).toBe('home');
  });

  it('a slide ignores steering and then needs a recovery before moving', () => {
    const s = setup(-2);
    s.possession = 'away';
    run(s, press({ secondary: true }), SIM_DT);
    run(s, press({ moveZ: 1 }), CONFIG.slide.duration + 2 * SIM_DT);
    expect(Math.abs(humanPlayer(s).pos.z)).toBeLessThan(1e-9);
    expect(humanPlayer(s).slideRecover).toBeGreaterThan(0);
  });

  it('X follows the ball carrier', () => {
    const s = createMatch();
    s.possession = 'away';
    s.ball.pos.x = 5;
    s.ball.pos.z = -4;
    const me = humanPlayer(s);
    const start = Math.hypot(s.ball.pos.x - me.pos.x, s.ball.pos.z - me.pos.z);
    run(s, press({ primary: true }), 2);
    const end = Math.hypot(s.ball.pos.x - me.pos.x, s.ball.pos.z - me.pos.z);
    expect(end).toBeLessThan(start - 5);
    expect(end).toBeGreaterThan(CONFIG.player.radius + r);
  });

  it('attacking buttons do not kick while defending', () => {
    const s = setup(-2);
    s.ball.pos.x = -0.9; // in kick reach but not picked up
    s.possession = 'away';
    const events = run(s, press({ primary: true }), SIM_DT);
    expect(events.some((e) => e.type === 'kick')).toBe(false);
  });
});

describe('ball control (magnet)', () => {
  it('picks up a slow loose ball nearby and keeps it while dribbling', () => {
    const s = setup(-6);
    const events = run(s, NO_INPUT, SIM_DT);
    expect(events).toContainEqual({ type: 'control', player: 0, how: 'pickup' });
    run(s, press({ moveX: 1 }), 2); // dribble forward...
    run(s, press({ moveZ: -1 }), 1); // ...and turn
    const me = humanPlayer(s);
    expect(s.ballOwner).toBe(0);
    const gap = Math.hypot(s.ball.pos.x - me.pos.x, s.ball.pos.z - me.pos.z) - CONFIG.player.radius - r;
    expect(gap).toBeLessThan(CONFIG.control.releaseGap);
  });

  it('the magnet is stronger walking than sprinting, both stronger than the base spring', () => {
    const pull = (sprint: boolean) => {
      const s = setup(-6);
      run(s, press({ moveX: 1, sprint }), 0.5);
      const me = humanPlayer(s);
      expect(me.sprinting).toBe(sprint);
      // Knock the ball off its spot sideways and see how fast the magnet brings it back.
      s.ball.pos.z = me.pos.z + 0.3;
      s.ball.vel.z = me.vel.z;
      const z0 = s.ball.pos.z - me.pos.z;
      run(s, press({ moveX: 1, sprint }), SIM_DT * 3);
      return z0 - (s.ball.pos.z - humanPlayer(s).pos.z);
    };
    expect(pull(false)).toBeGreaterThan(pull(true));
    expect(CONFIG.control.magnetWalk).toBe(1.75);
    expect(CONFIG.control.magnetSprint).toBe(1.5);
  });

  it('a ball out of reach is not magnetised', () => {
    const s = setup(-6);
    s.ball.pos.x = -4;
    run(s, NO_INPUT, 0.5);
    expect(s.ballOwner).toBe(-1);
    expect(s.ball.pos.x).toBe(-4);
  });

  it('intercepts a fast pass that hits the body and kills its pace', () => {
    const s = setup(0);
    s.ball.pos.x = 4;
    s.ball.vel.x = -15; // too fast to pick up: must be an interception
    const events = run(s, NO_INPUT, 0.4);
    expect(events).toContainEqual({ type: 'control', player: 0, how: 'intercept' });
    expect(Math.abs(s.ball.vel.x)).toBeLessThan(5);
  });

  it('kicking releases the ball and the kicker cannot grab it straight back', () => {
    const s = setup(-6);
    run(s, NO_INPUT, SIM_DT);
    expect(s.ballOwner).toBe(0);
    run(s, press({ primary: true }), SIM_DT);
    expect(s.ballOwner).toBe(-1);
    run(s, NO_INPUT, CONFIG.control.kickLockout);
    expect(s.ballOwner).toBe(-1);
  });
});

describe('5v5 sandbox', () => {
  it('has a keeper and four outfielders a side, human on the home kickoff taker', () => {
    const s = createMatch('5v5');
    expect(s.players).toHaveLength(10);
    for (const team of ['home', 'away'] as const) {
      const squad = s.players.filter((p) => p.team === team);
      expect(squad.filter((p) => p.role === 'keeper')).toHaveLength(1);
      expect(squad).toHaveLength(5);
    }
    const me = humanPlayer(s);
    expect(me.team).toBe('home');
    expect(me.role).toBe('outfield');
  });

  it('W sends the keeper at the ball only while held, then the keeper goes back to goal', () => {
    const s = createMatch('5v5', { fouls: false }); // no AI foul stopping play mid-test
    s.possession = 'away';
    const keeper = s.players.find((p) => p.team === 'home' && p.role === 'keeper')!;
    const spotX = keeper.pos.x;
    s.ball.pos.x = -6;
    const events = run(s, press({ keeperRush: true }), 0.8);
    expect(events).toContainEqual({ type: 'keeperRush', team: 'home' });
    expect(keeper.keeperRushing).toBe(true);
    expect(keeper.pos.x).toBeGreaterThan(spotX + 2);

    run(s, NO_INPUT, SIM_DT); // key released
    expect(keeper.keeperRushing).toBe(false);
    run(s, NO_INPUT, 2.0); // (later it may come out again to claim an attacker's ball near goal)
    expect(Math.abs(keeper.pos.x - spotX)).toBeLessThan(0.6);
  });

  it('the keeper stops rushing as soon as their team has the ball', () => {
    const s = createMatch('5v5');
    s.possession = 'away';
    const keeper = s.players.find((p) => p.team === 'home' && p.role === 'keeper')!;
    s.ball.pos.x = -6;
    run(s, press({ keeperRush: true }), 0.3);
    expect(keeper.keeperRushing).toBe(true);
    s.possession = 'home'; // e.g. a teammate won it
    run(s, press({ keeperRush: true }), SIM_DT);
    expect(keeper.keeperRushing).toBe(false);
  });

  it('Q while defending changes to the teammate nearest the ball', () => {
    const s = createMatch('5v5');
    s.possession = 'away';
    const before = s.controlled;
    run(s, press({ switchPlayer: true }), SIM_DT);
    const after = s.controlled;
    expect(after).not.toBe(before);
    expect(s.players[after].team).toBe('home');
    expect(s.players[after].role).toBe('outfield');
    run(s, press({ switchPlayer: true }), 0.5); // holding Q does not keep cycling
    expect(s.controlled).toBe(after);
    run(s, NO_INPUT, 0.5); // and auto-switch does not immediately undo it
    expect(s.controlled).toBe(after);
  });

  it('Q does nothing while attacking', () => {
    const s = createMatch('5v5');
    const before = s.controlled;
    run(s, press({ switchPlayer: true }), SIM_DT);
    expect(s.controlled).toBe(before);
  });

  it('control switches to the home player who receives a pass', () => {
    const s = createMatch('5v5');
    const passer = humanPlayer(s);
    const receiver = s.players.find((p) => p.team === 'home' && p.role === 'outfield' && p !== passer)!;
    receiver.pos.x = passer.pos.x;
    receiver.pos.z = -3.6;
    s.ball.pos.x = passer.pos.x;
    s.ball.pos.z = -2;
    s.ball.vel.z = -6;
    s.possession = 'home'; // as after a pass
    const events = run(s, NO_INPUT, 0.3); // (left standing longer, the away chaser would tackle)
    expect(events).toContainEqual(expect.objectContaining({ type: 'control', player: receiver.id }));
    expect(s.ballOwner).toBe(receiver.id);
    expect(s.controlled).toBe(receiver.id);
  });

  it('the away team waits for the home kickoff, then takes the next one after conceding', () => {
    const s = createMatch('5v5');
    run(s, NO_INPUT, 2);
    expect(s.ballOwner).toBe(-1); // nobody has touched it: away did not steal the kickoff
    expect(s.ball.pos.x).toBe(0);

    s.score.home = 0;
    s.ball.pos.x = 15.5; // a home goal...
    run(s, NO_INPUT, SIM_DT);
    expect(s.kickoffTeam).toBe('away');
    run(s, NO_INPUT, CONFIG.match.goalCelebrationTime + 1.5); // ...so away kicks off and goes
    expect(s.players[s.ballOwner]?.team).toBe('away');
  });

  it('a keeper comes out to claim a loose ball near goal', () => {
    const s = createMatch('5v5');
    const keeper = s.players.find((p) => p.team === 'home' && p.role === 'keeper')!;
    s.possession = 'away';
    s.ball.pos.x = keeper.pos.x + 2.5;
    s.ball.pos.z = 1;
    const events = run(s, NO_INPUT, 1.5);
    expect(events).toContainEqual(expect.objectContaining({ type: 'control', player: keeper.id }));
  });

  it('runs 60 s of AI play: finite, inside the cage, and deterministic', () => {
    const script = (t: number): PlayerInput => ({
      moveX: Math.sin(t * 0.031),
      moveZ: Math.cos(t * 0.047) * 0.7,
      primary: t % 120 > 100,
      secondary: t % 170 > 160,
      shoot: t % 240 > 200,
      keeperRush: t % 400 > 390,
      switchPlayer: t % 500 > 495,
      sprint: t % 300 > 150,
    });
    const a = createMatch('5v5');
    const b = createMatch('5v5');
    const halfL = CONFIG.field.length / 2 + CONFIG.field.goal.depth;
    const halfW = CONFIG.field.width / 2;
    for (let t = 0; t < 60 * 60; t++) {
      stepMatch(a, script(t), SIM_DT);
      stepMatch(b, script(t), SIM_DT);
      for (const p of a.players) expect(Number.isFinite(p.pos.x + p.pos.z)).toBe(true);
      expect(Math.abs(a.ball.pos.x)).toBeLessThanOrEqual(halfL);
      expect(Math.abs(a.ball.pos.z)).toBeLessThanOrEqual(halfW);
    }
    expect(a).toEqual(b);
  });
});

describe('keeper handling', () => {
  const KP = CONFIG.keeper;
  const homeKeeper = (s: MatchState) => s.players.find((p) => p.team === 'home' && p.role === 'keeper')!;

  /** 5v5 with an away shot rolling at the home keeper from inside the area. */
  function shotAtKeeper(speed = 12): MatchState {
    const s = createMatch('5v5');
    const k = homeKeeper(s);
    s.possession = 'away';
    s.ball.pos.x = k.pos.x + 3;
    s.ball.pos.z = k.pos.z;
    s.ball.vel.x = -speed;
    return s;
  }

  it('catches a shot in their own area and the human takes over the keeper', () => {
    const s = shotAtKeeper();
    const events = run(s, NO_INPUT, 0.5);
    const k = homeKeeper(s);
    expect(events).toContainEqual({ type: 'control', player: k.id, how: 'catch' });
    expect(s.keeperHold?.player).toBe(k.id);
    expect(s.controlled).toBe(k.id);
    expect(s.ball.pos.y).toBeCloseTo(KP.handsHeight, 5);
  });

  it('parries a shot too hard to hold', () => {
    const s = shotAtKeeper(KP.catchMaxSpeed + 6);
    run(s, NO_INPUT, 0.3);
    expect(s.keeperHold).toBeNull();
  });

  it('cannot handle outside the area', () => {
    const s = createMatch('5v5');
    const k = homeKeeper(s);
    k.pos.x = -15 + CONFIG.field.penaltyArea.depth + 2; // stepped out of the box
    s.ball.pos.x = k.pos.x + 1.5;
    s.ball.pos.z = k.pos.z;
    s.ball.vel.x = -8;
    s.possession = 'away';
    run(s, NO_INPUT, 0.4);
    expect(s.keeperHold).toBeNull();
  });

  it('X throws it to a teammate', () => {
    const s = shotAtKeeper();
    run(s, NO_INPUT, 0.5);
    const k = homeKeeper(s);
    const events = run(s, press({ primary: true }), SIM_DT);
    expect(events).toContainEqual({ type: 'keeperRelease', player: k.id, kind: 'throw', auto: false });
    expect(s.keeperHold).toBeNull();
    expect(s.ball.pos.y).toBeCloseTo(r, 5); // rolled out
    expect(s.players[s.controlled].role).toBe('outfield'); // control back to the outfield
    const later = run(s, NO_INPUT, 2.5);
    const receivedBy = later.find((e) => e.type === 'control');
    expect(receivedBy && s.players[(receivedBy as { player: number }).player].team).toBe('home');
  });

  it('D kicks it long into play', () => {
    const s = shotAtKeeper();
    run(s, NO_INPUT, 0.5);
    const events = run(s, press({ secondary: true }), SIM_DT);
    expect(events).toContainEqual(
      expect.objectContaining({ type: 'keeperRelease', kind: 'punt', auto: false }),
    );
    expect(s.ball.vel.x).toBeGreaterThan(10);
    expect(s.ball.vel.y).toBeGreaterThan(5);
  });

  it('must release within the hold limit: kicked long automatically', () => {
    const s = shotAtKeeper();
    run(s, NO_INPUT, 0.5);
    expect(s.keeperHold).not.toBeNull();
    const events = run(s, NO_INPUT, KP.holdLimit);
    expect(events).toContainEqual(
      expect.objectContaining({ type: 'keeperRelease', kind: 'punt', auto: true }),
    );
    expect(s.keeperHold).toBeNull();
  });

  it('a held ball cannot be tackled away and the keeper stays in the area', () => {
    const s = shotAtKeeper();
    run(s, NO_INPUT, 0.5);
    const k = homeKeeper(s);
    run(s, press({ moveX: 1, sprint: true }), 2); // try to run out of the box
    expect(k.pos.x).toBeLessThanOrEqual(-15 + CONFIG.field.penaltyArea.depth);
    expect(s.keeperHold?.player).toBe(k.id);
  });

  it('opponents cannot challenge a keeper holding the ball: kept away, no slides', () => {
    const s = shotAtKeeper();
    run(s, NO_INPUT, 0.5);
    const k = homeKeeper(s);
    expect(s.keeperHold?.player).toBe(k.id);
    const away = s.players.filter((p) => p.team === 'away' && p.role === 'outfield');
    away[0].pos.x = k.pos.x + 0.8;
    away[0].pos.z = k.pos.z;
    away[0].vel.x = -8;
    const events: MatchEvent[] = [];
    for (let i = 0; i < 30; i++) {
      stepMatch(s, NO_INPUT, SIM_DT);
      events.push(...s.events);
      for (const q of away) {
        expect(Math.hypot(q.pos.x - k.pos.x, q.pos.z - k.pos.z)).toBeGreaterThanOrEqual(
          KP.holdClearance - 1e-6,
        );
      }
    }
    expect(events.some((e) => e.type === 'slide' || e.type === 'foul')).toBe(false);
    expect(s.keeperHold?.player).toBe(k.id);
  });

  it('dives for a shot wide of them and catches it', () => {
    const s = createMatch('5v5');
    const k = homeKeeper(s);
    s.possession = 'away';
    s.ball.pos.x = k.pos.x + 6;
    s.ball.pos.z = 0;
    s.ball.pos.y = 0.6;
    // Aimed 1.5 m to the keeper's side when it crosses their line, inside the post.
    s.ball.vel.x = -14;
    s.ball.vel.z = (k.pos.z + 1.5) / (6 / 14);
    s.ball.vel.y = 1;
    const events = run(s, NO_INPUT, 0.6);
    expect(events).toContainEqual({ type: 'keeperDive', player: k.id });
    expect(events).toContainEqual({ type: 'control', player: k.id, how: 'catch' });
  });

  it('does not dive for a ball straight at them, nor for one going well wide', () => {
    const straight = shotAtKeeper();
    expect(run(straight, NO_INPUT, 0.5).some((e) => e.type === 'keeperDive')).toBe(false);

    const s = createMatch('5v5');
    const k = homeKeeper(s);
    s.ball.pos.x = k.pos.x + 6;
    s.ball.pos.z = 0;
    s.ball.vel.x = -14;
    s.ball.vel.z = 9; // heading far outside the post
    expect(run(s, NO_INPUT, 0.6).some((e) => e.type === 'keeperDive')).toBe(false);
  });

  it('AI keepers distribute after a short hold', () => {
    const s = createMatch('5v5');
    const k = s.players.find((p) => p.team === 'away' && p.role === 'keeper')!;
    s.possession = 'home';
    s.ball.pos.x = k.pos.x - 3;
    s.ball.pos.z = k.pos.z;
    s.ball.vel.x = 12;
    const events = run(s, NO_INPUT, 0.5 + KP.aiHoldTime);
    expect(events).toContainEqual(
      expect.objectContaining({ type: 'keeperRelease', player: k.id, kind: 'throw' }),
    );
  });
});

describe('final attack at the whistle', () => {
  const FA = CONFIG.match.finalAttack;

  /** Solo match with the clock about to expire and the ball at the player's feet. */
  function lateMatch(clock: number, x = -2): MatchState {
    const s = setup(x);
    s.clock = clock;
    return s;
  }

  it('blows full time on 0 when nobody has just won the ball', () => {
    const s = lateMatch(0.5);
    s.ball.pos.x = 5; // loose, nobody near it
    const events = run(s, NO_INPUT, 0.6);
    expect(events).toContainEqual({ type: 'fulltime' });
    expect(s.phase).toBe('fulltime');
  });

  it('does not extend for control won before the last seconds', () => {
    const s = lateMatch(FA.window + 2);
    run(s, NO_INPUT, SIM_DT); // picks up the ball with ~7 s left
    expect(s.ballOwner).toBe(0);
    const events = run(s, press({ moveZ: -0.3 }), FA.window + 2.1); // keep it, away from the goals
    expect(s.possession).toBe('home');
    expect(events.some((e) => e.type === 'finalAttack')).toBe(false);
    expect(s.phase).toBe('fulltime');
  });

  it('plays on past 0 after a late ball win, until the attack is defended', () => {
    const s = lateMatch(2);
    run(s, NO_INPUT, SIM_DT); // wins the ball with 2 s left
    const events = run(s, press({ moveX: 1 }), 2.5); // keeps dribbling through 0
    expect(events).toContainEqual({ type: 'finalAttack', team: 'home' });
    expect(s.phase).toBe('play');
    expect(s.clock).toBe(0);

    s.possession = 'away'; // e.g. an opponent touched it: defended
    const after = run(s, press({ moveX: 1 }), SIM_DT);
    expect(after).toContainEqual({ type: 'fulltime' });
  });

  it('a goal from the final attack counts, then full time (no kickoff)', () => {
    const s = lateMatch(1, 2);
    run(s, NO_INPUT, SIM_DT);
    run(s, press({ moveX: 1 }), 1.2); // into the final attack, ~10 m from goal
    expect(s.finalAttack?.team).toBe('home');
    run(s, press({ shoot: true }), 0.4);
    const events = run(s, NO_INPUT, 1 + CONFIG.match.goalCelebrationTime);
    expect(events).toContainEqual({ type: 'goal', team: 'home' });
    expect(events).toContainEqual({ type: 'fulltime' });
    expect(events.some((e) => e.type === 'kickoff')).toBe(false);
    expect(s.score.home).toBe(1);
  });

  it('a shot that misses ends the attack once it is resolved', () => {
    const s = lateMatch(1, -2);
    run(s, NO_INPUT, SIM_DT);
    run(s, press({ moveZ: -0.5 }), 1.2); // dribble toward the far side wall
    expect(s.finalAttack).not.toBeNull();
    run(s, press({ moveZ: -0.5, shoot: true }), 0.3);
    const shot = run(s, NO_INPUT, SIM_DT); // released: shots always go at goal...
    expect(shot).toContainEqual(kickEvent('shot'));
    s.ball.vel.x = 0; // ...so deflect it into the side wall
    s.ball.vel.z = -12;
    const events = run(s, NO_INPUT, FA.shotResolveTime + 0.1);
    expect(events).toContainEqual({ type: 'fulltime' });
    expect(s.score.home).toBe(0);
  });

  it('cannot run forever', () => {
    const s = lateMatch(1);
    run(s, NO_INPUT, SIM_DT);
    const move = (t: number) => press({ moveX: Math.cos(t), moveZ: Math.sin(t) });
    let t = 0;
    while (s.phase === 'play' && t < 60 * 30) stepMatch(s, move(t++ / 40), SIM_DT);
    expect(s.phase).toBe('fulltime');
    expect(t * SIM_DT).toBeLessThan(1 + FA.maxDuration + 0.2);
  });
});

describe('match', () => {
  it('a ground pass into the +X goal scores for home and resets', () => {
    const s = setup(10);
    run(s, press({ primary: true }), SIM_DT);
    const events = run(s, NO_INPUT, 1.5);
    expect(events).toContainEqual({ type: 'goal', team: 'home' });
    expect(s.score.home).toBe(1);
    expect(s.phase).toBe('goal');
    const after = run(s, NO_INPUT, CONFIG.match.goalCelebrationTime);
    expect(after).toContainEqual({ type: 'kickoff' });
    expect(s.ball.pos.x).toBe(0);
    expect(s.possession).toBeNull();
    expect(s.ballOwner).toBe(-1);
  });

  it('tracks match stats and clears them on restart', () => {
    const s = setup(-2);
    run(s, press({ primary: true }), SIM_DT);
    run(s, NO_INPUT, 1);
    expect(s.stats.home.passes).toBe(1);
    expect(s.stats.home.possession).toBeGreaterThan(0.9);
    restartMatch(s);
    expect(s.stats.home).toEqual({
      possession: 0,
      shots: 0,
      passes: 0,
      tackles: 0,
      fouls: 0,
      yellowCards: 0,
      redCards: 0,
    });
  });

  it('is deterministic for identical input', () => {
    const script = (t: number): PlayerInput => ({
      moveX: Math.sin(t * 0.07),
      moveZ: Math.cos(t * 0.05) * 0.6,
      primary: t % 90 > 60,
      secondary: t % 150 > 140,
      shoot: t % 200 > 150,
      keeperRush: false,
      switchPlayer: false,
      sprint: t % 300 > 100,
    });
    const a = createMatch();
    const b = createMatch();
    for (let t = 0; t < 60 * 30; t++) {
      stepMatch(a, script(t), SIM_DT);
      stepMatch(b, script(t), SIM_DT);
    }
    expect(a).toEqual(b);
  });

  it('runs the clock down to full time, pausing during goal celebrations', () => {
    const s = setup(12); // close enough for a soft pass to roll in within the last second
    s.clock = 1;
    run(s, press({ primary: true }), SIM_DT);
    run(s, NO_INPUT, 1.5); // goal goes in before the clock expires...
    expect(s.phase).toBe('goal');
    const clockAtGoal = s.clock;
    expect(clockAtGoal).toBeGreaterThan(0);
    run(s, NO_INPUT, 0.3); // ...and stays frozen while celebrating
    expect(s.clock).toBe(clockAtGoal);
    const events = run(s, NO_INPUT, CONFIG.match.goalCelebrationTime + 1);
    expect(events).toContainEqual({ type: 'fulltime' });
    expect(s.phase).toBe('fulltime');
    expect(s.clock).toBe(0);

    restartMatch(s);
    expect(s.score.home).toBe(0);
    expect(s.clock).toBe(CONFIG.match.duration);
    expect(s.phase).toBe('play');
  });
});

describe('fouls', () => {
  const FO = CONFIG.foul;
  const touch = 2 * CONFIG.player.radius + 0.1;

  /**
   * 5v5 with home #4 (the human) sliding at speed along +X into away #8, both at z = 6
   * (away from everyone else). The victim faces `victimFacing`; the ball is placed by the caller.
   */
  function scene(opts: { victimFacing: number; ball: [number, number]; closing: number; intent?: boolean }) {
    const s = createMatch('5v5');
    s.possession = 'away';
    const slider = s.players[4];
    const victim = s.players[8];
    victim.pos.x = 2;
    victim.pos.z = 6;
    victim.facing = opts.victimFacing;
    slider.pos.x = victim.pos.x - touch;
    slider.pos.z = 6;
    slider.slideTimer = 0.2;
    slider.slideDirX = 1;
    slider.slideDirZ = 0;
    slider.vel.x = opts.closing;
    slider.slideIntent = opts.intent ?? true;
    s.ball.pos.x = opts.ball[0];
    s.ball.pos.z = opts.ball[1];
    return { s, slider, victim };
  }
  const fouls = (events: MatchEvent[]) => events.filter((e) => e.type === 'foul');

  it('a hard front tackle on the ball carrier knocks them down: yellow card', () => {
    const { s, slider, victim } = scene({ victimFacing: Math.PI, ball: [2, 7], closing: 9 });
    s.ballOwner = victim.id;
    detectFouls(s, s.events);
    const [f] = fouls(s.events);
    expect(f).toMatchObject({
      player: slider.id,
      victim: victim.id,
      direction: 'front',
      fell: true,
      card: 'yellow',
    });
    expect(victim.fallTimer).toBeGreaterThan(FO.fallTime.min);
    expect(s.ballOwner).toBe(-1); // the ball runs loose
    expect(slider.yellowCards).toBe(1);
    expect(slider.sentOff).toBe(false);
    expect(s.stats.home).toMatchObject({ fouls: 1, yellowCards: 1, redCards: 0 });
  });

  it('a side tackle can be booked too', () => {
    const { s, victim } = scene({ victimFacing: Math.PI / 2, ball: [2, 7], closing: 7 });
    s.ballOwner = victim.id;
    detectFouls(s, s.events);
    expect(fouls(s.events)[0]).toMatchObject({ direction: 'side', fell: true, card: 'yellow' });
  });

  it('light contact is a stumble: no fall, no card', () => {
    const calm = scene({ victimFacing: Math.PI, ball: [2, 7], closing: FO.fallSeverity * 0.8 });
    detectFouls(calm.s, calm.s.events);
    expect(fouls(calm.s.events)[0]).toMatchObject({ fell: false, card: null });
    expect(calm.victim.fallTimer).toBe(0);
  });

  it('cards off (SETTINGS): the foul still counts, but nobody is booked or sent off', () => {
    const { s, slider } = scene({ victimFacing: 0, ball: [3, 6], closing: 9, intent: false });
    s.rules.cards = false;
    detectFouls(s, s.events);
    expect(fouls(s.events)[0]).toMatchObject({ fell: true, card: null });
    expect(slider.sentOff).toBe(false);
    expect(s.stats.home).toMatchObject({ fouls: 1, yellowCards: 0, redCards: 0 });
  });

  it('fouls off (SETTINGS): a slide into a player is not a foul and play goes on', () => {
    const s = createMatch('5v5', { fouls: false });
    const slider = s.players[4];
    const victim = s.players[8];
    victim.pos.x = 2;
    victim.pos.z = 6;
    slider.pos.x = victim.pos.x - touch;
    slider.pos.z = 6;
    slider.slideTimer = 0.2;
    slider.slideDirX = 1;
    slider.vel.x = 9;
    stepMatch(s, NO_INPUT, 1 / CONFIG.sim.hz);
    expect(fouls(s.events)).toHaveLength(0);
    expect(s.phase).toBe('play');
  });

  it('the same speed from behind is more severe than from the front', () => {
    const front = scene({ victimFacing: Math.PI, ball: [2, 7], closing: 5 });
    const behind = scene({ victimFacing: 0, ball: [3, 6], closing: 5 });
    detectFouls(front.s, front.s.events);
    detectFouls(behind.s, behind.s.events);
    const f = fouls(front.s.events)[0] as Extract<MatchEvent, { type: 'foul' }>;
    const b = fouls(behind.s.events)[0] as Extract<MatchEvent, { type: 'foul' }>;
    expect(b.direction).toBe('behind');
    expect(b.severity).toBeGreaterThan(f.severity);
    expect(behind.victim.fallTimer).toBeGreaterThan(front.victim.fallTimer);
  });

  it('excessive force with no attempt to play the ball is a red card', () => {
    const { s, slider } = scene({ victimFacing: 0, ball: [3, 6], closing: 9, intent: false });
    detectFouls(s, s.events);
    expect(fouls(s.events)[0]).toMatchObject({ direction: 'behind', card: 'red', secondYellow: false });
    expect(slider.sentOff).toBe(true);
  });

  it('the same tackle while going for the ball is only a yellow', () => {
    const { s } = scene({ victimFacing: 0, ball: [3, 6], closing: 9, intent: true });
    detectFouls(s, s.events);
    expect(fouls(s.events)[0]).toMatchObject({ card: 'yellow' });
  });

  it('fouling a player who does not have the ball is a red card', () => {
    const { s, slider } = scene({ victimFacing: Math.PI, ball: [-8, -3], closing: 5 });
    detectFouls(s, s.events);
    expect(fouls(s.events)[0]).toMatchObject({ card: 'red' });
    expect(slider.sentOff).toBe(true);
  });

  it('a second yellow is a red', () => {
    const { s, slider } = scene({ victimFacing: Math.PI, ball: [2, 7], closing: 9 });
    slider.yellowCards = 1;
    detectFouls(s, s.events);
    expect(fouls(s.events)[0]).toMatchObject({ card: 'red', secondYellow: true });
    expect(slider.sentOff).toBe(true);
    expect(s.stats.home).toMatchObject({ yellowCards: 1, redCards: 1 });
  });

  it('a slide that wins the ball first is not a foul', () => {
    const s = createMatch('5v5');
    s.possession = 'away';
    const slider = humanPlayer(s);
    const victim = s.players[8];
    slider.pos.x = 0;
    slider.pos.z = 6;
    victim.pos.x = 2.2;
    victim.pos.z = 6;
    victim.facing = Math.PI;
    s.ball.pos.x = 1.4; // between them
    s.ball.pos.z = 6;
    s.ballOwner = victim.id;
    const events = run(s, press({ secondary: true, moveX: 1 }), CONFIG.slide.duration);
    expect(events).toContainEqual({ type: 'tackle', team: 'home' });
    expect(fouls(events)).toHaveLength(0);
  });

  it('a sent-off player leaves the match, the human moves on, and it lasts until a restart', () => {
    const { s, slider } = scene({ victimFacing: Math.PI, ball: [-8, -3], closing: 5 });
    expect(s.controlled).toBe(slider.id);
    run(s, NO_INPUT, SIM_DT); // detected during the step
    expect(slider.sentOff).toBe(true);
    expect(s.controlled).not.toBe(slider.id);
    expect(s.players[s.controlled].team).toBe('home');
    // Walks off to the halfway line on the near side, then is gone.
    expect(slider.leaving).toBe(true);
    let t = 0;
    while (slider.leaving && t < 15) {
      run(s, NO_INPUT, 0.1);
      t += 0.1;
      if (slider.leaving) expect(s.ballOwner).not.toBe(slider.id); // out of play on the way
    }
    expect(slider.leaving).toBe(false);
    expect(Math.abs(slider.pos.z)).toBeGreaterThan(CONFIG.field.width / 2);
    resetKickoff(s);
    expect(slider.sentOff).toBe(true);
    expect(Math.abs(slider.pos.z)).toBeGreaterThan(CONFIG.field.width / 2);
    expect(s.controlled).not.toBe(slider.id);
    run(s, NO_INPUT, 2); // never comes back into play
    expect(Math.abs(slider.pos.z)).toBeGreaterThan(CONFIG.field.width / 2);
    restartMatch(s);
    expect(slider.sentOff).toBe(false);
    expect(slider.yellowCards).toBe(0);
  });

  it('a fallen player cannot move or take the ball, then gets back up', () => {
    const { s, victim } = scene({ victimFacing: Math.PI, ball: [2, 7], closing: 9 });
    s.ballOwner = victim.id;
    detectFouls(s, s.events);
    const down = victim.fallTimer;
    s.controlled = victim.id; // drive the victim directly
    run(s, press({ moveZ: -1 }), 0.4);
    expect(victim.fallTimer).toBeGreaterThan(0);
    expect(s.ballOwner).not.toBe(victim.id);
    run(s, NO_INPUT, down);
    expect(victim.fallTimer).toBe(0);
  });
});

describe('set pieces after a foul', () => {
  const SP = CONFIG.setPiece;
  const touch = 2 * CONFIG.player.radius + 0.1;
  /** A slide by `sliderId` that knocks `victimId` (standing at x, z, facing the slider) down. */
  function knockdown(sliderId: number, victimId: number, x: number, z: number) {
    const s = createMatch('5v5');
    const slider = s.players[sliderId];
    const victim = s.players[victimId];
    const dir = slider.team === 'home' ? 1 : -1;
    s.possession = victim.team;
    victim.pos.x = x;
    victim.pos.z = z;
    victim.facing = dir > 0 ? Math.PI : 0;
    slider.pos.x = x - dir * touch;
    slider.pos.z = z;
    slider.facing = dir > 0 ? 0 : Math.PI;
    slider.slideTimer = 0.2;
    slider.slideDirX = dir;
    slider.slideDirZ = 0;
    slider.vel.x = 9 * dir;
    slider.slideIntent = true;
    s.ball.pos.x = x;
    s.ball.pos.z = z + 1;
    s.ballOwner = victim.id;
    return { s, slider, victim };
  }
  const whistleAt = (events: { e: MatchEvent; t: number }[], kind: 'stop' | 'restart') =>
    events.find(({ e }) => e.type === 'whistle' && e.kind === kind)?.t;
  /** Run while recording when each event happened. */
  function timeline(s: MatchState, input: PlayerInput, seconds: number) {
    const out: { e: MatchEvent; t: number }[] = [];
    for (let i = 0; i < Math.round(seconds / SIM_DT); i++) {
      stepMatch(s, input, SIM_DT);
      for (const e of s.events) out.push({ e, t: s.time });
    }
    return out;
  }

  /** Step until the restart whistle (the set piece is ready to be taken). */
  function untilReady(s: MatchState, input: PlayerInput = NO_INPUT) {
    const out: { e: MatchEvent; t: number }[] = [];
    for (let i = 0; i < 1000 && s.setPiece?.stage !== 'ready'; i++) {
      stepMatch(s, input, SIM_DT);
      for (const e of s.events) out.push({ e, t: s.time });
    }
    return out;
  }

  it('foul, 1 s, whistle; set up (5 s at most); restart whistle; the fouled team plays it', () => {
    const { s } = knockdown(4, 8, 2, 6); // home #4 fouls away #8 at midfield
    const clock = s.clock;
    const t0 = s.time;
    const events = untilReady(s);
    const foulAt = events.find(({ e }) => e.type === 'foul')!.t;
    const stop = whistleAt(events, 'stop')!;
    const restart = whistleAt(events, 'restart')!;
    expect(foulAt - t0).toBeLessThan(SIM_DT * 1.5);
    expect(stop - foulAt).toBeCloseTo(SP.whistleDelay, 1);
    expect(restart - stop).toBeLessThanOrEqual(SP.setupTime + 1e-6);
    expect(events.map(({ e }) => e)).toContainEqual(
      expect.objectContaining({ type: 'setPiece', kind: 'freeKick', team: 'away' }),
    );
    expect(s.clock).toBe(clock); // stopped since the foul
    // The AI taker plays it within the time allowed.
    const later = timeline(s, NO_INPUT, SP.takeTime);
    const kick = later.find(({ e }) => e.type === 'kick')!;
    expect(kick.t - restart).toBeLessThanOrEqual(SP.takeTime);
    expect(s.players[(kick.e as Extract<MatchEvent, { type: 'kick' }>).player].team).toBe('away');
    expect(s.phase).toBe('play');
  });

  it('the ball is dead and teams set up in shape, opponents back from the ball', () => {
    const { s } = knockdown(4, 8, 2, 6);
    run(s, NO_INPUT, SP.whistleDelay + 0.1);
    const sp = s.setPiece!;
    expect(sp.stage).toBe('setup');
    expect([s.ball.pos.x, s.ball.pos.z]).toEqual([sp.x, sp.z]);
    untilReady(s);
    expect(s.setPiece!.stage).toBe('ready');
    expect([s.ball.pos.x, s.ball.pos.z]).toEqual([sp.x, sp.z]);
    const home = s.players.filter((p) => p.team === 'home' && !p.sentOff);
    for (const q of home) {
      expect(Math.hypot(q.pos.x - sp.x, q.pos.z - sp.z)).toBeGreaterThanOrEqual(FREE_KICK_DISTANCE - 0.1);
    }
    // Defending, but not everyone back on their goal line.
    const outfield = home.filter((p) => p.role === 'outfield');
    expect(outfield.some((p) => p.pos.x > -8)).toBe(true);
  });

  it('no waiting: the restart whistle goes as soon as everyone is in position', () => {
    const { s } = knockdown(4, 8, 2, 6);
    const events = untilReady(s);
    const stop = whistleAt(events, 'stop')!;
    const restart = whistleAt(events, 'restart')!;
    expect(restart - stop).toBeLessThan(SP.setupTime - 0.5);
  });

  it('before the kick the defending human may move, but not within 3 magnets of the ball', () => {
    const { s } = knockdown(4, 8, 2, 6); // home #4 fouls away #8: away takes it, you defend
    untilReady(s);
    const sp = s.setPiece!;
    const me = humanPlayer(s);
    expect(me.team).toBe('home');
    const toBall = () => Math.hypot(sp.x - me.pos.x, sp.z - me.pos.z);
    const before = toBall();
    // Walk straight at the ball for a second (the AI taker looks up for 1.5 s first).
    for (let i = 0; i < Math.round(1 / SIM_DT); i++) {
      const d = toBall();
      stepMatch(s, press({ moveX: (sp.x - me.pos.x) / d, moveZ: (sp.z - me.pos.z) / d }), SIM_DT);
    }
    expect(s.setPiece?.stage).toBe('ready');
    expect(toBall()).toBeLessThan(before);
    expect(toBall()).toBeGreaterThanOrEqual(FREE_KICK_DISTANCE - 1e-6);
    expect(FREE_KICK_DISTANCE).toBeCloseTo(
      3 * (CONFIG.player.radius + CONFIG.control.pickupReach + CONFIG.ball.radius),
      6,
    );
  });

  it('a foul inside the area is a penalty: spot, keeper on the line, everyone else out of the box', () => {
    const { s } = knockdown(4, 8, -12.5, 1); // home #4 fouls away #8 in the home area
    untilReady(s);
    const sp = s.setPiece!;
    expect(sp).toMatchObject({ kind: 'penalty', team: 'away', stage: 'ready' });
    expect(sp.x).toBeCloseTo(-(CONFIG.field.length / 2 - CONFIG.field.penaltySpot), 6);
    expect(sp.z).toBe(0);
    for (const q of s.players) {
      if (q.sentOff || q.id === sp.taker || (q.team === 'home' && q.role === 'keeper')) continue;
      if (q.role === 'keeper') continue; // the taking team's keeper is in their own goal
      expect(inOwnPenaltyArea('home', q.pos)).toBe(false);
    }
  });

  it('our set piece: you take it, the arrows aim, and you have 12 s before it is kicked anyway', () => {
    const { s } = knockdown(9, 3, 0, -5); // away #9 fouls home #3
    untilReady(s);
    const sp = s.setPiece!;
    expect(sp.team).toBe('home');
    expect(s.controlled).toBe(sp.taker);
    expect(humanTakingSetPiece(s)).toBe(true);
    const taker = humanPlayer(s);
    const at = { ...taker.pos };
    run(s, press({ moveZ: 1 }), 1); // arrows turn the taker but don't move them or the ball
    expect(taker.pos).toEqual(at);
    expect([s.ball.pos.x, s.ball.pos.z]).toEqual([sp.x, sp.z]);
    expect(s.phase).toBe('setPiece');
    // Out of time it is kicked anyway (checked at the kick: play may stop again later for a foul).
    let kicked = false;
    for (let i = 0; i < Math.round(SP.takeTime / SIM_DT) && !kicked; i++) {
      stepMatch(s, NO_INPUT, SIM_DT);
      kicked = s.events.some((e) => e.type === 'kick' && e.player === taker.id);
    }
    expect(kicked).toBe(true);
    expect(s.phase).toBe('play');
    expect(humanTakingSetPiece(s)).toBe(false);
  });

  it('a penalty can only be shot', () => {
    const { s } = knockdown(9, 3, 12.5, -1); // away #9 fouls home #3 in the away area
    run(s, NO_INPUT, SP.whistleDelay + SP.setupTime + 0.05);
    expect(s.setPiece).toMatchObject({ kind: 'penalty', team: 'home' });
    run(s, NO_INPUT, SIM_DT); // release the buttons held through the whistle
    expect(run(s, press({ primary: true }), 0.2).some((e) => e.type === 'kick')).toBe(false);
    run(s, press({ shoot: true }), 0.4);
    const events = run(s, NO_INPUT, 0.1);
    expect(events).toContainEqual(expect.objectContaining({ type: 'kick', kind: 'shot' }));
  });

  it('light contact plays on', () => {
    const { s, slider } = knockdown(4, 8, 2, 6);
    slider.vel.x = 1.5;
    const events = run(s, NO_INPUT, SIM_DT);
    expect(events).toContainEqual(expect.objectContaining({ type: 'foul', stopped: false }));
    expect(s.phase).toBe('play');
  });
});

describe('+1 on the clock', () => {
  it('shows with a second left when a team has just won the ball, and during the final attack', () => {
    const s = setup(-2);
    s.clock = 1.5;
    run(s, NO_INPUT, SIM_DT); // picks the ball up
    expect(playContinuesPastTime(s)).toBe(false); // more than a second left
    run(s, NO_INPUT, 0.6);
    expect(playContinuesPastTime(s)).toBe(true);
    run(s, NO_INPUT, 1);
    expect(s.finalAttack).not.toBeNull();
    expect(playContinuesPastTime(s)).toBe(true);
  });

  it('does not show when nobody has just won the ball', () => {
    const s = setup(-2);
    s.ball.pos.x = 5;
    s.clock = 0.8;
    run(s, NO_INPUT, SIM_DT);
    expect(playContinuesPastTime(s)).toBe(false);
  });
});

describe('kick direction', () => {
  const G = CONFIG.field.goal.width / 2;
  /** Fire a quick shot from (x, z) with the given arrows; return where the ball crosses the goal line. */
  function shotCrossing(x: number, z: number, moveX: number, moveZ: number): number {
    const s = setup(x);
    const p = humanPlayer(s);
    p.pos.z = z;
    s.ball.pos.z = z;
    run(s, press({ moveX, moveZ, shoot: true }), 0.15);
    // Released: the kick fires once the ball is in front of the foot (buffered briefly).
    let kicked = false;
    for (let i = 0; i < 30 && !kicked; i++) {
      kicked = run(s, press({ moveX, moveZ }), SIM_DT).some((e) => e.type === 'kick');
    }
    expect(kicked).toBe(true);
    const { pos, vel } = s.ball;
    expect(vel.x).toBeGreaterThan(0);
    return pos.z + (vel.z / vel.x) * (CONFIG.field.length / 2 - pos.x);
  }

  it('shots go at the goal whatever the arrows', () => {
    for (const [mx, mz] of [
      [0, 0],
      [1, 0],
      [0, 1],
      [0, -1],
      [-1, 0],
      [1, 1],
    ]) {
      expect(Math.abs(shotCrossing(7, 4, mx, mz))).toBeLessThan(G); // close in: no shooting error
    }
  });

  it('the arrows pick the side of the goal', () => {
    expect(shotCrossing(0, 0, 0, 1)).toBeGreaterThan(0.5);
    expect(shotCrossing(0, 0, 0, -1)).toBeLessThan(-0.5);
  });

  it('passes follow the arrows exactly, even when running across', () => {
    const s = setup(-2);
    const p = humanPlayer(s);
    p.vel.z = 5; // running across
    run(s, press({ moveX: 1, primary: true }), SIM_DT);
    expect(s.ball.vel.x).toBeGreaterThan(0);
    expect(Math.abs(s.ball.vel.z)).toBeLessThan(1e-9);
  });
});

describe('AI tackle balance', () => {
  it('AI players leave a cooldown between slides', () => {
    const s = createMatch('5v5');
    const last = new Map<number, number>();
    let slides = 0;
    for (let i = 0; i < 60 * 120; i++) {
      const h = humanPlayer(s);
      const dx = s.ball.pos.x - h.pos.x;
      const dz = s.ball.pos.z - h.pos.z;
      const d = Math.hypot(dx, dz) || 1;
      stepMatch(
        s,
        press({ moveX: dx / d, moveZ: dz / d, shoot: s.ballOwner === h.id && i % 60 < 30 }),
        SIM_DT,
      );
      if (s.phase === 'fulltime') restartMatch(s);
      for (const e of s.events) {
        if (e.type === 'kickoff') last.clear(); // fresh cooldowns after a reset
        if (e.type !== 'slide') continue;
        if (e.player === s.controlled) {
          last.delete(e.player); // a human slide has the short cooldown
          continue;
        }
        slides++;
        const prev = last.get(e.player);
        if (prev !== undefined) expect(s.time - prev).toBeGreaterThanOrEqual(CONFIG.ai.slideCooldown - 1e-6);
        last.set(e.player, s.time);
      }
    }
    expect(slides).toBeGreaterThan(0);
  });
});

describe('3v3', () => {
  it('a keeper, a defender and a forward a side, from squad slots 0, 1 and 4', () => {
    const s = createMatch('3v3');
    expect(s.players).toHaveLength(6);
    for (const team of ['home', 'away'] as const) {
      const squad = s.players.filter((p) => p.team === team);
      expect(squad.map((p) => p.slot)).toEqual([0, 1, 4]);
      expect(squad.map((p) => p.role)).toEqual(['keeper', 'outfield', 'outfield']);
      expect(squad.map((p) => p.number)).toEqual([0, 1, 4].map((i) => CONFIG.teams[team].numbers[i]));
    }
    // The home forward takes the kickoff.
    expect(s.players[s.controlled]).toMatchObject({ team: 'home', slot: 4 });
  });

  it('plays a deterministic match with the AI on both sides', () => {
    const run = () => {
      const s = createMatch('3v3');
      for (let i = 0; i < 60 * 20; i++) stepMatch(s, NO_INPUT, 1 / CONFIG.sim.hz);
      return JSON.stringify([s.ball.pos, s.score, s.players.map((p) => p.pos)]);
    };
    expect(run()).toBe(run());
  });
});

describe('standing tackle (X twice)', () => {
  /** Away #8 on the ball at (2, 6) facing home's goal; you (home #4) 1.1 m in front of the ball. */
  function scene() {
    const s = createMatch('5v5', { fouls: false });
    const carrier = s.players[8];
    const me = s.players[4];
    s.controlled = me.id;
    carrier.pos.x = 2;
    carrier.pos.z = 6;
    carrier.facing = Math.PI;
    s.ball.pos.x = 1.4;
    s.ball.pos.z = 6;
    s.ballOwner = carrier.id;
    s.possession = 'away';
    me.pos.x = 0.3;
    me.pos.z = 6;
    me.facing = 0;
    return { s, me };
  }
  const tap = (s: MatchState, gap: number) => {
    run(s, press({ primary: true }), SIM_DT);
    run(s, NO_INPUT, gap);
  };

  it('two quick presses lunge at the ball and win it', () => {
    const { s, me } = scene();
    tap(s, 0.1);
    const events = run(s, press({ primary: true, moveX: 1 }), SIM_DT);
    expect(me.tackleTimer).toBeGreaterThan(0);
    events.push(...run(s, NO_INPUT, 0.4));
    expect(events).toContainEqual({ type: 'tackle', team: 'home' });
    expect(s.ballOwner).toBe(me.id);
  });

  it('presses too far apart are just the follow button', () => {
    const { s, me } = scene();
    tap(s, CONFIG.tackle.tapWindow + 0.1);
    run(s, press({ primary: true }), SIM_DT);
    expect(me.tackleTimer).toBe(0);
  });
});

describe('pass assist', () => {
  it('a pass goes to the teammate nearest the arrows, not exactly along them', () => {
    const s = createMatch('5v5', { fouls: false });
    const me = humanPlayer(s);
    const mate = s.players.find((p) => p.team === 'home' && p.role === 'outfield' && p !== me)!;
    for (const p of s.players) if (p.team === 'away') p.pos.z = -8; // out of the way
    me.pos.x = 0;
    me.pos.z = 0;
    me.facing = 0;
    me.vel.x = me.vel.z = 0;
    s.ball.pos.x = CONFIG.player.radius + CONFIG.ball.radius + 0.1;
    s.ball.pos.z = 0;
    s.ballOwner = me.id;
    s.possession = 'home';
    // The teammate stands still 8 m away, 25° off the arrows (straight ahead, +X).
    const a = (25 * Math.PI) / 180;
    mate.pos.x = s.ball.pos.x + Math.cos(a) * 8;
    mate.pos.z = Math.sin(a) * 8;
    for (const p of s.players) if (p.team === 'home' && p !== me && p !== mate) p.pos.z = 8;
    s.players.forEach((p) => {
      p.vel.x = p.vel.z = 0;
    });
    const events = run(s, press({ primary: true, moveX: 1 }), SIM_DT * 3);
    expect(events).toContainEqual(expect.objectContaining({ type: 'kick', kind: 'pass' }));
    const angle = Math.atan2(s.ball.vel.z, s.ball.vel.x);
    expect(Math.abs(angle - a)).toBeLessThan(0.12);
  });
});

describe('keeper with the ball in hand', () => {
  it('opponents leave the penalty area and cannot come back in', () => {
    const s = createMatch('5v5', { fouls: false });
    const keeper = s.players.find((p) => p.team === 'away' && p.role === 'keeper')!;
    const me = humanPlayer(s); // home: attacking the away goal (+X)
    s.keeperHold = { player: keeper.id, time: 0 };
    s.ballOwner = -1;
    me.pos.x = CONFIG.field.length / 2 - 2; // inside the away area
    me.pos.z = 0.5;
    const inArea = () => inOwnPenaltyArea('away', me.pos);
    expect(inArea()).toBe(true);
    run(s, NO_INPUT, 0.6);
    expect(inArea()).toBe(false);
    run(s, press({ moveX: 1, sprint: true }), 0.5); // try to run back in (the AI keeper releases at 1.2 s)
    expect(inArea()).toBe(false);
  });
});

describe('pass strength', () => {
  it('a pass with nobody to pass to is soft: it rolls about 9 m and stops', () => {
    const s = setup(-5); // solo, standing, ball in front, facing +X
    const start = s.ball.pos.x;
    run(s, press({ primary: true }), SIM_DT * 3);
    run(s, NO_INPUT, 8);
    const rolled = s.ball.pos.x - start;
    expect(rolled).toBeGreaterThan(7);
    expect(rolled).toBeLessThan(11);
    expect(Math.hypot(s.ball.vel.x, s.ball.vel.z)).toBeLessThan(0.3);
  });

  it('a pass to a teammate arrives at a controllable pace, however far', () => {
    for (const d of [5, 10, 18]) {
      const s = setup(-12);
      const ball0 = s.ball.pos.x;
      // Roll a ball struck for d metres and read its speed d metres on.
      const v0 = rollSpeedFor(d, CONFIG.kick.pass.arriveSpeed);
      s.ball.vel.x = v0;
      s.ball.vel.y = 0;
      s.ballOwner = -1;
      humanPlayer(s).pos.z = 5; // out of the ball's way
      let t = 0;
      while (s.ball.pos.x - ball0 < d && t < 10) {
        stepMatch(s, NO_INPUT, SIM_DT);
        t += SIM_DT;
      }
      const v = Math.hypot(s.ball.vel.x, s.ball.vel.z);
      expect(v).toBeGreaterThan(CONFIG.kick.pass.arriveSpeed - 0.6);
      expect(v).toBeLessThan(CONFIG.control.pickupMaxSpeed);
    }
  });
});

describe('passing on the run', () => {
  it('a pass played while sprinting leaves the passer behind (they do not run onto it)', () => {
    const s = createMatch('5v5', { fouls: false });
    const me = humanPlayer(s);
    for (const p of s.players) if (p !== me) p.pos.z = p.team === 'away' ? -8.5 : 8; // clear the way
    me.pos.x = -10;
    me.pos.z = 0;
    me.facing = 0;
    s.ball.pos.x = me.pos.x + 0.6;
    s.ball.pos.z = 0;
    s.ballOwner = me.id;
    s.possession = 'home';
    run(s, press({ moveX: 1, sprint: true }), 0.75); // up to full speed with the ball
    expect(s.ballOwner).toBe(me.id);
    run(s, press({ moveX: 1, sprint: true, primary: true }), SIM_DT * 3);
    run(s, press({ moveX: 1, sprint: true }), 1);
    expect(s.ballOwner).not.toBe(me.id);
    expect(s.ball.pos.x - me.pos.x).toBeGreaterThan(1.5);
  });
});

describe('shooting error', () => {
  /** Where a full-power shot from (x, z) straight at goal crosses the goal line (z), or null. */
  function crossing(x: number, z: number): number | null {
    const s = setup(x);
    const me = humanPlayer(s);
    me.pos.z = z;
    s.ball.pos.z = z;
    run(s, press({ shoot: true }), CONFIG.kick.maxChargeTime);
    run(s, NO_INPUT, SIM_DT);
    for (let i = 0; i < 400 && s.ball.pos.x < CONFIG.field.length / 2; i++) stepMatch(s, NO_INPUT, SIM_DT);
    return s.ball.pos.x >= CONFIG.field.length / 2 ? s.ball.pos.z : null;
  }
  const onTarget = (zz: number | null) => zz !== null && Math.abs(zz) < CONFIG.field.goal.width / 2;

  it('long shots often miss; close shots rarely do', () => {
    const spots = Array.from({ length: 24 }, (_, i) => -2 + (i % 6) * 0.8 - (i > 11 ? 0.37 : 0));
    const long = spots.map((z, i) => onTarget(crossing(-10 + (i % 3) * 0.31, z * 0.5)));
    const close = spots.map((z, i) => onTarget(crossing(8 + (i % 3) * 0.31, z * 0.3)));
    const rate = (a: boolean[]) => a.filter(Boolean).length / a.length;
    expect(rate(long)).toBeLessThan(0.85);
    expect(rate(long)).toBeGreaterThan(0.15);
    expect(rate(close)).toBeGreaterThan(0.9);
  });

  it('is deterministic: the same shot from the same spot goes the same way', () => {
    expect(crossing(-6, 1.234)).toBe(crossing(-6, 1.234));
  });
});

describe('several humans (online)', () => {
  it('each human gets their own player, forwards first, and the home forward kicks off', () => {
    const s = createMatch('5v5', {}, ['home', 'home', 'away']);
    const [a, b, c] = s.controllers;
    expect(s.players[a.player]).toMatchObject({ team: 'home', slot: 4 });
    expect(s.players[b.player]).toMatchObject({ team: 'home', slot: 3 });
    expect(s.players[c.player]).toMatchObject({ team: 'away', slot: 4 });
    expect(s.controlled).toBe(a.player);
  });

  it('two humans never control the same player, whatever the ball does', () => {
    const s = createMatch('5v5', { fouls: false }, ['home', 'home', 'away', 'away']);
    const inputs = [press({ moveX: 1 }), press({ moveX: -1, moveZ: 1 }), press({ moveZ: -1 }), NO_INPUT];
    for (let i = 0; i < 60 * 20; i++) {
      stepMatch(s, inputs, SIM_DT);
      const ids = s.controllers.map((c) => c.player);
      expect(new Set(ids).size).toBe(ids.length);
      s.controllers.forEach((c) => expect(s.players[c.player].team).toBe(c.team));
    }
  });

  it("each human's input moves their own player", () => {
    const s = createMatch('5v5', { fouls: false }, ['home', 'away']);
    const home = s.players[s.controllers[0].player];
    const away = s.players[s.controllers[1].player];
    const hz = home.pos.z;
    const az = away.pos.z;
    run(s, [press({ moveZ: -1 }), press({ moveZ: 1 })] as unknown as PlayerInput, 0.1);
    for (let i = 0; i < 30; i++) stepMatch(s, [press({ moveZ: -1 }), press({ moveZ: 1 })], SIM_DT);
    expect(home.pos.z).toBeLessThan(hz - 0.5);
    expect(away.pos.z).toBeGreaterThan(az + 0.5);
  });

  it('a team without humans is all AI', () => {
    const s = createMatch('3v3', {}, ['home']);
    expect(s.controllers.every((c) => c.team === 'home')).toBe(true);
  });
});
