import type { Vec3 } from './math';

/**
 * Context-sensitive buttons. What each does depends on possession (see CONFIG.input.keys):
 * attacking → primary = pass, secondary = high pass, shoot = shot;
 * defending → primary = follow ball carrier, secondary = sliding tackle, keeperRush = keeper rush (held),
 * switchPlayer = change to another teammate.
 */
export const BUTTONS = ['primary', 'secondary', 'shoot', 'keeperRush', 'switchPlayer', 'sprint'] as const;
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
  switchPlayer: false,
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
export type GameMode = 'solo' | '5v5' | '3v3';

/** Match rules you can switch off (SETTINGS). */
export interface MatchRules {
  /** Slide tackles into a player are fouls (off: contact plays on, no free kicks or penalties). */
  fouls: boolean;
  /** Fouls earn yellow and red cards (off: no bookings, nobody is sent off). */
  cards: boolean;
}

export interface PlayerState {
  /** Index in MatchState.players. */
  id: number;
  team: Team;
  role: Role;
  number: number;
  /**
   * Squad slot: keeper 0, defenders 1 and 2, midfielder 3, forward 4 (the 5v5 formation order).
   * 3v3 fields slots 0, 1 and 4; solo slot 4.
   */
  slot: number;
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
  /** The current slide was aimed at the ball when it started (see CONFIG.foul.intent*). */
  slideIntent: boolean;
  /** > 0 during a standing tackle (X twice), then recovering; its direction. */
  tackleTimer: number;
  tackleRecover: number;
  tackleCooldown: number;
  tackleDirX: number;
  tackleDirZ: number;
  tackleHit: boolean;
  /** Seconds since X was last pressed (a second press within CONFIG.tackle.tapWindow tackles). */
  sinceTap: number;
  /** Sent off and still walking off the pitch (out of play; see walkOff). */
  leaving: boolean;
  /** > 0 while on the ground after being fouled; the direction they were knocked toward. */
  fallTimer: number;
  fallDirX: number;
  fallDirZ: number;
  /** Yellow cards this match (two make a red). Survive kickoffs. */
  yellowCards: number;
  /** Shown a red card: out of the match (not simulated, not rendered). Survives kickoffs. */
  sentOff: boolean;
  /** A keeper rushing at the ball: only while W is held and the opponent has the ball. */
  keeperRushing: boolean;
  /** > 0: can't gain control of the ball (just kicked it). */
  controlLockout: number;
  /** Sprint held while moving this step (the dribble magnet is weaker at a sprint). */
  sprinting: boolean;
  /** Keeper dive: > 0 while in the air, then `diveRecover` on the ground. Sideways direction and the height of the dive. */
  diveTimer: number;
  diveRecover: number;
  diveDirX: number;
  diveDirZ: number;
  diveHeight: number;
  /** How long a keeper has seen a shot coming at their goal (the dive's reaction time). */
  diveWatch: number;
}

/** 'setPiece': play stopped for a foul, then a free kick or penalty (see CONFIG.setPiece). */
export type MatchPhase = 'play' | 'goal' | 'setPiece' | 'fulltime';

export type SetPieceKind = 'freeKick' | 'penalty';

/**
 * A free kick or penalty in progress. Stages: 'delay' (just after the foul, before the whistle),
 * 'setup' (ball on the spot, teams taking up positions), 'ready' (restart whistle blown: the taker
 * may kick).
 */
export interface SetPiece {
  kind: SetPieceKind;
  /** The fouled team, who take it. */
  team: Team;
  /** Ball spot. */
  x: number;
  z: number;
  /** Unit direction from the spot toward the goal being attacked (the taker's view). */
  aimX: number;
  aimZ: number;
  /** Index of the taker, or -1 before the whistle. */
  taker: number;
  stage: 'delay' | 'setup' | 'ready';
  /** Seconds left in this stage. */
  timer: number;
}

export type Card = 'yellow' | 'red';
/** Where the tackle came from, relative to the way the fouled player was facing. */
export type FoulDirection = 'front' | 'side' | 'behind';

export type ControlHow = 'pickup' | 'intercept' | 'tackle' | 'catch' | 'setPiece';

export type MatchEvent =
  | { type: 'kick'; player: number; kind: KickKind; power: number }
  | { type: 'slide'; team: Team; player: number }
  | { type: 'tackle'; team: Team }
  | {
      type: 'foul';
      player: number;
      victim: number;
      severity: number;
      direction: FoulDirection;
      fell: boolean;
      card: Card | null;
      /** The card was a second yellow (shown as yellow, then red). */
      secondYellow: boolean;
      /** Play was stopped for it (whistle); a stumble plays on. */
      stopped: boolean;
    }
  /** 'stop': play stopped (a moment after the foul); 'restart': the set piece may be taken. */
  | { type: 'whistle'; kind: 'stop' | 'restart' }
  /** The restart whistle: who takes what. */
  | { type: 'setPiece'; kind: SetPieceKind; team: Team; player: number }
  | { type: 'control'; player: number; how: ControlHow }
  | { type: 'keeperRelease'; player: number; kind: 'throw' | 'punt'; auto: boolean }
  | { type: 'keeperRush'; team: Team }
  | { type: 'keeperDive'; player: number }
  | { type: 'bounce'; speed: number }
  | { type: 'goal'; team: Team }
  | { type: 'kickoff' }
  | { type: 'finalAttack'; team: Team }
  | { type: 'fulltime' };

export interface TeamStats {
  /** Seconds of play with this team in possession. */
  possession: number;
  shots: number;
  /** Passes and high passes. */
  passes: number;
  /** Sliding tackles that won the ball. */
  tackles: number;
  fouls: number;
  yellowCards: number;
  redCards: number;
}

/** Play continuing past 00:00 because a team had just won the ball (see CONFIG.match.finalAttack). */
export interface FinalAttack {
  team: Team;
  /** Seconds since the clock hit 0. */
  elapsed: number;
  /** `elapsed` when the attacking team shot, or -1. */
  shotAt: number;
}

/** A human in the match: their team and the player they control (see MatchState.controllers). */
export interface Controller {
  team: Team;
  player: number;
  /** After a manual change (Q), automatic switching waits this long. */
  switchLockout: number;
}

export interface MatchState {
  mode: GameMode;
  rules: MatchRules;
  tick: number;
  time: number;
  phase: MatchPhase;
  phaseTimer: number;
  /** Seconds of match time remaining. */
  clock: number;
  score: Record<Team, number>;
  stats: Record<Team, TeamStats>;
  /** Team that last touched the ball; null after kickoff until someone touches it. */
  possession: Team | null;
  /** Team taking the next kickoff (home first, then whoever conceded). */
  kickoffTeam: Team;
  /** Team that most recently gained control of the ball, and the clock reading when it did. */
  controlTeam: Team | null;
  controlGainedAt: number;
  finalAttack: FinalAttack | null;
  /** A keeper holding the ball in their hands, and for how long. */
  keeperHold: { player: number; time: number } | null;
  /** Free kick or penalty in progress (phase 'setPiece'). */
  setPiece: SetPiece | null;
  ball: BallState;
  players: PlayerState[];
  /**
   * The humans playing, in input order (stepMatch takes one input each): their team and the
   * player each controls now. Control follows the ball within the team (never onto a teammate
   * another human controls). Empty: everyone is AI.
   */
  controllers: Controller[];
  /** The first human's player (controllers[0]; -1 without one): the local player offline. */
  controlled: number;
  /** Index of the player with the ball under control, or -1 when it is loose. */
  ballOwner: number;
  /** Events produced by the most recent step (cleared at the start of each step). */
  events: MatchEvent[];
}
