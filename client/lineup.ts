import { CONFIG, type MatchState, type Team } from '../shared';
import type { MyPlayer } from './player';
import type { MatchTeam } from './teams';
import type { MyPlayerSlot } from './view';

/** Formation slot for each position (see CONFIG.formation: keeper, defenders, midfielder, forward). */
const SLOT = { GK: 0, DEF: 1, MID: 3, FWD: CONFIG.formation.length - 1 } as const;

/**
 * Shirt numbers from the teams playing, then each My Player into their team: the slot for their
 * position (or, if another My Player has it or the mode has no such slot, the nearest free
 * outfield one up the pitch), wearing their own number (a teammate with that number swaps).
 * Deterministic, so the host and every guest place everyone the same way.
 */
export function placeMyPlayers(
  s: MatchState,
  entries: readonly { team: Team; settings: MyPlayer }[],
  teams: Record<Team, MatchTeam> | null,
): MyPlayerSlot[] {
  for (const team of ['home', 'away'] as Team[]) {
    const picked = teams?.[team];
    for (const p of s.players.filter((q) => q.team === team)) {
      p.number = picked
        ? (picked.slots[p.slot]?.number ?? p.number)
        : s.mode === 'solo'
          ? CONFIG.teams[team].player.number
          : CONFIG.teams[team].numbers[p.slot];
    }
  }
  const used = new Set<number>();
  const slots: MyPlayerSlot[] = [];
  for (const { team, settings } of entries) {
    const squad = s.players.filter((p) => p.team === team && !used.has(p.id));
    if (squad.length === 0) continue;
    const want = SLOT[settings.player.pos];
    const me =
      squad.find((p) => p.slot === want) ??
      [...squad].reverse().find((p) => p.role === 'outfield') ??
      squad[squad.length - 1];
    const clash = s.players.find((p) => p.team === team && p !== me && p.number === settings.player.num);
    if (clash) clash.number = me.number;
    me.number = settings.player.num;
    used.add(me.id);
    slots.push({ id: me.id, settings });
  }
  return slots;
}
