import type { Vec3 } from './math';

/** One tick of player intent. Produced by the client, consumed by the sim. */
export interface PlayerInput {
  /** -1..1, +X is toward the right of the broadcast view. */
  moveX: number;
  /** -1..1, -Z is "up" on screen (away from the camera). */
  moveZ: number;
  /** Kick button currently held. */
  kick: boolean;
}

export const NO_INPUT: Readonly<PlayerInput> = { moveX: 0, moveZ: 0, kick: false };

export type Team = 'home' | 'away';
export type KickKind = 'pass' | 'shot';

export interface BallState {
  pos: Vec3;
  vel: Vec3;
}

export interface PlayerState {
  /** Feet position (y is always 0). */
  pos: Vec3;
  vel: Vec3;
  /** Facing angle in the XZ plane: direction = (cos, 0, sin). */
  facing: number;
  kickHeld: boolean;
  /** Seconds the kick button has been held in the current press. */
  kickHeldTime: number;
  kickCooldown: number;
}

export type MatchPhase = 'play' | 'goal';

export type MatchEvent =
  | { type: 'kick'; kind: KickKind; power: number }
  | { type: 'bounce'; speed: number }
  | { type: 'goal'; team: Team }
  | { type: 'kickoff' };

export interface MatchState {
  tick: number;
  time: number;
  phase: MatchPhase;
  phaseTimer: number;
  score: Record<Team, number>;
  ball: BallState;
  player: PlayerState;
  /** Events produced by the most recent step (cleared at the start of each step). */
  events: MatchEvent[];
}
