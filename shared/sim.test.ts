import { describe, expect, it } from 'vitest';
import { stepBall } from './ball';
import { CONFIG, SIM_DT } from './config';
import { createMatch, humanPlayer, restartMatch, stepMatch } from './sim';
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
    expect(s.ball.vel.x).toBeGreaterThan(CONFIG.kick.pass.speed * 0.9);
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

  it('A held charges a full-power shot that scores', () => {
    const s = setup(8);
    run(s, press({ shoot: true }), CONFIG.kick.maxChargeTime + 0.1);
    const kickEvents = run(s, NO_INPUT, SIM_DT);
    expect(kickEvents).toContainEqual({ type: 'kick', player: 0, kind: 'shot', power: 1 });
    expect(s.ball.vel.y).toBeGreaterThan(0);
    expect(run(s, NO_INPUT, 1)).toContainEqual({ type: 'goal', team: 'home' });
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
    expect(events).toContainEqual({ type: 'slide', team: 'home' });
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
    const s = createMatch('5v5');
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
    run(s, NO_INPUT, 1.5); // (later it may come out again to claim an attacker's ball near goal)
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
    run(s, press({ moveZ: -0.5, shoot: true }), 0.3); // and fire into it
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
    expect(s.stats.home).toEqual({ possession: 0, shots: 0, passes: 0, tackles: 0 });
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
    const s = setup(10);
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
