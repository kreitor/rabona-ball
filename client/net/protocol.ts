/**
 * ONLINE message format: plain JSON objects with a `t` tag, the same whatever carries them
 * (PeerJS data channels today; a WebSocket to a real server later). Nothing here knows about the
 * transport.
 *
 * Guest → host: hello, side, team, ready, in (input), pong, bye.
 * Host → guest: welcome, reject, lobby, start, s (snapshot), ping, end.
 */
import {
  BUTTONS,
  NO_INPUT,
  type FinalAttack,
  type GameMode,
  type MatchEvent,
  type MatchPhase,
  type MatchRules,
  type MatchState,
  type PlayerInput,
  type PlayerState,
  type SetPiece,
  type Team,
  type TeamStats,
} from '../../shared';
import type { MyPlayer } from '../player';

/** Bumped when messages change shape; a guest on another version is turned away. */
export const PROTOCOL_VERSION = 1;

export type OnlineMode = '3v3' | '5v5';

// ---------------------------------------------------------------- lobby

export interface LobbyPlayer {
  /** Stable per browser tab (sessionStorage), so a dropped guest can rejoin as themselves. */
  id: string;
  name: string;
  side: Team;
  ready: boolean;
  host: boolean;
  connected: boolean;
  /** Round trip to the host in ms (the host: 0; -1: not measured yet). */
  ping: number;
  /** Their saved My Player (null: none), so everyone sees everyone's player. */
  myPlayer: MyPlayer | null;
}

export interface LobbyState {
  mode: OnlineMode;
  teams: Record<Team, string>;
  players: LobbyPlayer[];
  /** A match is on (late joiners can only rejoin as someone who dropped). */
  started: boolean;
}

/** Everything a guest needs to build the same match the host runs. */
export interface MatchSetup {
  mode: OnlineMode;
  rules: MatchRules;
  teams: Record<Team, string>;
  /** The humans in controller order (stepMatch input order): id, side and My Player. */
  humans: { id: string; side: Team; myPlayer: MyPlayer | null }[];
}

// ---------------------------------------------------------------- messages

export type GuestMessage =
  | { t: 'hello'; v: number; id: string; name: string; myPlayer: MyPlayer | null }
  | { t: 'side'; side: Team }
  /** Pick a side's team (that side's first player, or the host). */
  | { t: 'team'; side: Team; team: string }
  | { t: 'ready'; ready: boolean }
  | { t: 'in'; q: number; i: PackedInput }
  | { t: 'pong'; ts: number }
  | { t: 'bye' };

export type HostMessage =
  | { t: 'welcome'; id: string }
  | { t: 'reject'; reason: string }
  | { t: 'lobby'; lobby: LobbyState }
  | { t: 'start'; setup: MatchSetup }
  | Snapshot
  | { t: 'ping'; ts: number }
  | { t: 'end'; reason: string };

// ---------------------------------------------------------------- input

/** [buttons bitmask (BUTTONS order), moveX × 100, moveZ × 100] */
export type PackedInput = [number, number, number];

export function packInput(i: PlayerInput): PackedInput {
  let bits = 0;
  BUTTONS.forEach((b, k) => {
    if (i[b]) bits |= 1 << k;
  });
  return [bits, Math.round(i.moveX * 100), Math.round(i.moveZ * 100)];
}

export function unpackInput([bits, x, z]: PackedInput): PlayerInput {
  const out: PlayerInput = { ...NO_INPUT, moveX: x / 100, moveZ: z / 100 };
  BUTTONS.forEach((b, k) => {
    out[b] = (bits & (1 << k)) !== 0;
  });
  return out;
}

export const sameInput = (a: PackedInput, b: PackedInput) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];

// ---------------------------------------------------------------- snapshot

/**
 * The match as the host sees it, about 20 times a second: what the view, HUD and camera need,
 * plus the events since the previous snapshot (kicks, goals, fouls, whistles...). Numbers are
 * rounded; per-player values are packed in PLAYER_NUMBERS order.
 */
export interface Snapshot {
  t: 's';
  /** Sim tick and time (s). */
  k: number;
  tm: number;
  ph: MatchPhase;
  pt: number;
  cl: number;
  sc: [number, number];
  po: Team | null;
  kt: Team;
  bo: number;
  kh: [number, number] | null;
  sp: SetPiece | null;
  fa: FinalAttack | null;
  st: Record<Team, TeamStats>;
  /** Each human's player, and whose it is (ids), in controller order. */
  ct: number[];
  cu: string[];
  /** Ball position and velocity. */
  b: number[];
  /** Per player: PLAYER_NUMBERS, then a flags bitmask (PLAYER_FLAGS). */
  p: number[][];
  ev: MatchEvent[];
}

type NumberField = { [K in keyof PlayerState]: PlayerState[K] extends number ? K : never }[keyof PlayerState];
type FlagField = { [K in keyof PlayerState]: PlayerState[K] extends boolean ? K : never }[keyof PlayerState];

/** What the view and HUD read from each player (positions and velocities come first, separately). */
const PLAYER_NUMBERS: NumberField[] = [
  'facing',
  'number',
  'shootHeldTime',
  'slideTimer',
  'slideRecover',
  'slideDirX',
  'slideDirZ',
  'tackleTimer',
  'tackleRecover',
  'fallTimer',
  'fallDirX',
  'fallDirZ',
  'diveTimer',
  'diveRecover',
  'diveDirX',
  'diveDirZ',
  'diveHeight',
  'yellowCards',
];
const PLAYER_FLAGS: FlagField[] = ['shootHeld', 'sentOff', 'leaving', 'sprinting', 'keeperRushing'];

const r3 = (v: number) => Math.round(v * 1000) / 1000;

export function makeSnapshot(
  s: MatchState,
  owners: readonly string[],
  events: readonly MatchEvent[],
): Snapshot {
  return {
    t: 's',
    k: s.tick,
    tm: r3(s.time),
    ph: s.phase,
    pt: r3(s.phaseTimer),
    cl: r3(s.clock),
    sc: [s.score.home, s.score.away],
    po: s.possession,
    kt: s.kickoffTeam,
    bo: s.ballOwner,
    kh: s.keeperHold ? [s.keeperHold.player, r3(s.keeperHold.time)] : null,
    sp: s.setPiece ? { ...s.setPiece } : null,
    fa: s.finalAttack ? { ...s.finalAttack } : null,
    st: { home: { ...s.stats.home }, away: { ...s.stats.away } },
    ct: s.controllers.map((c) => c.player),
    cu: [...owners],
    b: [s.ball.pos.x, s.ball.pos.y, s.ball.pos.z, s.ball.vel.x, s.ball.vel.y, s.ball.vel.z].map(r3),
    p: s.players.map((p) => {
      let flags = 0;
      PLAYER_FLAGS.forEach((f, k) => {
        if (p[f]) flags |= 1 << k;
      });
      return [p.pos.x, p.pos.z, p.vel.x, p.vel.z, ...PLAYER_NUMBERS.map((f) => p[f]), flags].map(r3);
    }),
    ev: [...events],
  };
}

/**
 * Write a snapshot into a guest's local match state (built with createMatch from the same setup,
 * so the players line up). `sides`: each human id's team.
 */
export function applySnapshot(s: MatchState, snap: Snapshot, sides: ReadonlyMap<string, Team>): void {
  s.tick = snap.k;
  s.time = snap.tm;
  s.phase = snap.ph;
  s.phaseTimer = snap.pt;
  s.clock = snap.cl;
  s.score.home = snap.sc[0];
  s.score.away = snap.sc[1];
  s.possession = snap.po;
  s.kickoffTeam = snap.kt;
  s.ballOwner = snap.bo;
  s.keeperHold = snap.kh ? { player: snap.kh[0], time: snap.kh[1] } : null;
  s.setPiece = snap.sp ? { ...snap.sp } : null;
  s.finalAttack = snap.fa ? { ...snap.fa } : null;
  s.stats.home = { ...snap.st.home };
  s.stats.away = { ...snap.st.away };
  s.controllers = snap.ct.map((player, i) => ({
    team: sides.get(snap.cu[i]) ?? 'home',
    player,
    switchLockout: 0,
  }));
  s.controlled = s.controllers[0]?.player ?? -1;
  const [bx, by, bz, bvx, bvy, bvz] = snap.b;
  Object.assign(s.ball.pos, { x: bx, y: by, z: bz });
  Object.assign(s.ball.vel, { x: bvx, y: bvy, z: bvz });
  snap.p.forEach((row, i) => {
    const p = s.players[i];
    if (!p) return;
    p.pos.x = row[0];
    p.pos.z = row[1];
    p.vel.x = row[2];
    p.vel.z = row[3];
    PLAYER_NUMBERS.forEach((f, k) => {
      (p as unknown as Record<string, number>)[f] = row[4 + k];
    });
    const flags = row[4 + PLAYER_NUMBERS.length];
    PLAYER_FLAGS.forEach((f, k) => {
      (p as unknown as Record<string, boolean>)[f] = (flags & (1 << k)) !== 0;
    });
  });
  s.events = [];
}

export type { GameMode };
