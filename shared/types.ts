import type { Vec3 } from './math';

/**
 * Context-sensitive buttons. What each does depends on possession (see CONFIG.input.keys):
 * attacking → primary = pass, secondary = high pass, shoot = shot;
 * defending → primary = follow ball carrier, secondary = sliding tackle, keeperRush = keeper rush.
 */
export const BUTTONS = ['primary', 'secondary', 'shoot', 'keeperRush', 'sprint'] as const;
export type Button = (typeof BUTTONS)[number];

/** One tick of player intent. Produced by the client, consumed by the sim. */
export interface PlayerInput extends Record<Button, boolean> {
  /** -1..1, +X is toward the right of the broadcast view. */
  moveX: number;
  /** -1..1, -Z is "up" on screen (away from the camera). */
  moveZ: number;
}

export const NO_INPUT: Readonly<PlayerInput> = {
  moveX: 0,
  moveZ: 0,
  primary: false,
  secondary: false,
  shoot: false,
  keeperRush: false,
  sprint: false,
};

export type Team = 'home' | 'away';
export type KickKind = 'pass' | 'lob' | 'shot';
/** Attacking when your team has the ball (or it is loose); defending when the opponent has it. */
export type PlayContext = 'attack' | 'defence';

export interface BallState {
  pos: Vec3;
  vel: Vec3;
}

export type Role = 'keeper' | 'outfield';
export type GameMode = 'solo' | '5v5';

export interface PlayerState {
  /** Index in MatchState.players. */
  id: number;
  team: Team;
  role: Role;
  number: number;
  /** Formation slot in world coordinates (already mirrored for the away team). */
  slotX: number;
  slotZ: number;
  /** Feet position (y is always 0). */
  pos: Vec3;
  vel: Vec3;
  /** Facing angle in the XZ plane: direction = (cos, 0, sin). */
  facing: number;
  /** Button states from the previous step, for press detection. */
  prevButtons: Record<Button, boolean>;
  shootHeld: boolean;
  /** Seconds the shoot button has been held in the current press. */
  shootHeldTime: number;
  kickCooldown: number;
  /** A requested kick waiting (briefly) for the ball to come into reach. */
  pendingKick: KickKind | null;
  pendingPower: number;
  pendingTimer: number;
  /** > 0 while sliding. */
  slideTimer: number;
  slideRecover: number;
  slideCooldown: number;
  slideDirX: number;
  slideDirZ: number;
  slideHit: boolean;
  /** > 0 while a keeper is rushing at the ball (W). */
  keeperRushTimer: number;
  /** > 0: can't gain control of the ball (just kicked it). */
  controlLockout: number;
}

export type MatchPhase = 'play' | 'goal' | 'fulltime';

export type MatchEvent =
  | { type: 'kick'; player: number; kind: KickKind; power: number }
  | { type: 'slide'; team: Team }
  | { type: 'tackle'; team: Team }
  | { type: 'control'; player: number; how: 'pickup' | 'intercept' | 'tackle' }
  | { type: 'keeperRush'; team: Team }
  | { type: 'bounce'; speed: number }
  | { type: 'goal'; team: Team }
  | { type: 'kickoff' }
  | { type: 'fulltime' };

export interface MatchState {
  mode: GameMode;
  tick: number;
  time: number;
  phase: MatchPhase;
  phaseTimer: number;
  /** Seconds of match time remaining. */
  clock: number;
  score: Record<Team, number>;
  /** Team that last touched the ball; null after kickoff until someone touches it. */
  possession: Team | null;
  /** Team taking the next kickoff (home first, then whoever conceded). */
  kickoffTeam: Team;
  ball: BallState;
  players: PlayerState[];
  /** Index of the human-controlled player (always on the home team). */
  controlled: number;
  /** Index of the player with the ball under control, or -1 when it is loose. */
  ballOwner: number;
  /** Events produced by the most recent step (cleared at the start of each step). */
  events: MatchEvent[];
}
