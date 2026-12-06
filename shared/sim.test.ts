import { describe, expect, it } from 'vitest';
import { stepBall } from './ball';
import { CONFIG, SIM_DT } from './config';
import { createMatch, stepMatch } from './sim';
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

describe('match', () => {
  it('tap kick plays a ground pass', () => {
    const s = createMatch(); // player at kickoffX facing +X, ball at centre
    run(s, { moveX: 1, moveZ: 0, kick: false }, 0.25); // walk up to the ball
    run(s, { moveX: 0, moveZ: 0, kick: true }, SIM_DT);
    const events = run(s, NO_INPUT, SIM_DT);
    expect(events).toContainEqual({ type: 'kick', kind: 'pass', power: 0 });
    expect(s.ball.vel.x).toBeGreaterThan(CONFIG.kick.pass.speed * 0.9);
    expect(s.ball.vel.y).toBe(0);
  });

  it('held kick charges a lifted shot that scores', () => {
    const s = createMatch();
    s.player.pos.x = 8;
    s.ball.pos.x = 8.6;
    const hold = CONFIG.kick.tapMaxTime + CONFIG.kick.maxChargeTime + 0.1;
    run(s, { moveX: 0, moveZ: 0, kick: true }, hold);
    const kickEvents = run(s, NO_INPUT, SIM_DT);
    expect(kickEvents).toContainEqual({ type: 'kick', kind: 'shot', power: 1 });
    expect(s.ball.vel.y).toBeGreaterThan(0);

    const later = run(s, NO_INPUT, 1);
    expect(later).toContainEqual({ type: 'goal', team: 'home' });
  });

  it('a ground pass into the +X goal scores for home and resets', () => {
    const s = createMatch();
    s.player.pos.x = 10;
    s.ball.pos.x = 10.6;
    run(s, { moveX: 0, moveZ: 0, kick: true }, SIM_DT);
    const events = run(s, NO_INPUT, 1.5);
    expect(events).toContainEqual({ type: 'goal', team: 'home' });
    expect(s.score.home).toBe(1);
    expect(s.phase).toBe('goal');
    const after = run(s, NO_INPUT, CONFIG.match.goalCelebrationTime);
    expect(after).toContainEqual({ type: 'kickoff' });
    expect(s.ball.pos.x).toBe(0);
  });

  it('is deterministic for identical input', () => {
    const script = (t: number): PlayerInput => ({
      moveX: Math.sin(t * 0.07),
      moveZ: Math.cos(t * 0.05) * 0.6,
      kick: t % 90 > 60,
    });
    const a = createMatch();
    const b = createMatch();
    for (let t = 0; t < 60 * 30; t++) {
      stepMatch(a, script(t), SIM_DT);
      stepMatch(b, script(t), SIM_DT);
    }
    expect(a).toEqual(b);
  });
});
