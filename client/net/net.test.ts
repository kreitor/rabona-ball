import { describe, expect, it } from 'vitest';
import { createMatch, NO_INPUT, SIM_DT, stepMatch, type Team } from '../../shared';
import { SnapshotBuffer } from './guest';
import { applySnapshot, makeSnapshot, packInput, unpackInput, type Snapshot } from './protocol';

describe('online protocol', () => {
  it('inputs survive packing (buttons exactly, sticks to 0.01)', () => {
    const input = { ...NO_INPUT, moveX: 0.707, moveZ: -1, primary: true, sprint: true };
    const back = unpackInput(JSON.parse(JSON.stringify(packInput(input))));
    expect(back).toMatchObject({ primary: true, sprint: true, shoot: false, secondary: false });
    expect(back.moveX).toBeCloseTo(0.71, 5);
    expect(back.moveZ).toBe(-1);
  });

  it("a guest's copy built from snapshots matches the host's match", () => {
    const sides: Team[] = ['home', 'away'];
    const host = createMatch('5v5', {}, sides);
    const guest = createMatch('5v5', {}, sides);
    const owners = ['host-id', 'guest-id'];
    for (let i = 0; i < 60 * 4; i++) stepMatch(host, [{ ...NO_INPUT, moveX: 1 }, NO_INPUT], SIM_DT);
    const snap = JSON.parse(JSON.stringify(makeSnapshot(host, owners, host.events))) as Snapshot;
    applySnapshot(guest, snap, new Map(owners.map((id, i) => [id, sides[i]])));
    expect(guest.clock).toBeCloseTo(host.clock, 2);
    expect(guest.score).toEqual(host.score);
    expect(guest.ball.pos.x).toBeCloseTo(host.ball.pos.x, 2);
    host.players.forEach((p, i) => {
      expect(guest.players[i].pos.x).toBeCloseTo(p.pos.x, 2);
      expect(guest.players[i].facing).toBeCloseTo(p.facing, 2);
      expect(guest.players[i].sentOff).toBe(p.sentOff);
    });
    expect(guest.controllers.map((c) => [c.team, c.player])).toEqual(
      host.controllers.map((c) => [c.team, c.player]),
    );
  });

  it('a snapshot is small (well under a data channel message)', () => {
    const s = createMatch('5v5', {}, ['home', 'home', 'home', 'away', 'away', 'away']);
    for (let i = 0; i < 120; i++) stepMatch(s, [], SIM_DT);
    expect(JSON.stringify(makeSnapshot(s, ['a', 'b', 'c', 'd', 'e', 'f'], [])).length).toBeLessThan(4000);
  });
});

describe('snapshot playback (guest)', () => {
  const snap = (k: number): Snapshot => ({ ...makeSnapshot(createMatch('3v3'), [], []), k, tm: k * SIM_DT });

  it('draws 100 ms behind, between the two snapshots around that time', () => {
    const b = new SnapshotBuffer();
    // Snapshots every 3 ticks (50 ms), arriving 30 ms after they're made.
    for (let k = 0; k <= 30; k += 3) b.push(snap(k), (k * SIM_DT + 0.03) * 1000);
    const now = (30 * SIM_DT + 0.03) * 1000; // when the last one arrived
    const r = b.sample(now)!;
    const t = 30 * SIM_DT - 0.1; // 100 ms behind the host
    expect(r.a.tm).toBeLessThanOrEqual(t + 1e-9);
    expect(r.b.tm).toBeGreaterThanOrEqual(t - 1e-9);
    expect(r.alpha).toBeGreaterThanOrEqual(0);
    expect(r.alpha).toBeLessThanOrEqual(1);
  });

  it('every snapshot comes due exactly once (so no event is lost or repeated)', () => {
    const b = new SnapshotBuffer();
    const seen: number[] = [];
    for (let k = 0; k <= 120; k += 3) {
      b.push(snap(k), k * SIM_DT * 1000);
      const r = b.sample(k * SIM_DT * 1000 + 16);
      for (const s of r?.due ?? []) seen.push(s.k);
    }
    for (let ms = 0; ms < 500; ms += 16)
      for (const s of b.sample(120 * SIM_DT * 1000 + ms)?.due ?? []) seen.push(s.k);
    expect(seen).toEqual(Array.from({ length: 41 }, (_, i) => i * 3));
  });
});
