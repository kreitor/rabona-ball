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

  it('W while defending sends the home keeper at the ball', () => {
    const s = createMatch('5v5');
    s.possession = 'away';
    const keeper = s.players.find((p) => p.team === 'home' && p.role === 'keeper')!;
    s.ball.pos.x = -8;
    const before = keeper.pos.x;
    const events = run(s, press({ keeperRush: true }), SIM_DT);
    expect(events).toContainEqual({ type: 'keeperRush', team: 'home' });
    run(s, NO_INPUT, 0.8);
    expect(keeper.pos.x).toBeGreaterThan(before + 2);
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

  it('is deterministic for identical input', () => {
    const script = (t: number): PlayerInput => ({
      moveX: Math.sin(t * 0.07),
      moveZ: Math.cos(t * 0.05) * 0.6,
      primary: t % 90 > 60,
      secondary: t % 150 > 140,
      shoot: t % 200 > 150,
      keeperRush: false,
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
