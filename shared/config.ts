/**
 * Every tuning value for the game lives here.
 *
 * Units: metres, seconds, kilograms, radians unless a name says otherwise (e.g. `Deg`).
 * World axes: +X runs along the pitch toward the "home" team's target goal,
 * +Z runs across the pitch toward the broadcast camera, +Y is up.
 *
 * This file is pure data so both the simulation (shared/) and the renderer (client/)
 * can import it. The simulation only reads `sim`, `field`, `ball`, `player`, `kick`, `match`.
 */
export const CONFIG = {
  sim: {
    /** Fixed simulation rate. */
    hz: 60,
    /** Cap on catch-up steps per rendered frame (prevents a spiral of death after a stall). */
    maxStepsPerFrame: 8,
  },

  field: {
    length: 30,
    width: 18,
    /** Height of the cage walls; the ball bounces off them up to this height and the roof above. */
    wallHeight: 4,
    /** Net roof over the whole cage. */
    ceilingHeight: 8,
    /** Normal velocity kept after hitting a wall or roof (0..1). */
    wallRestitution: 0.55,
    /** Tangential velocity kept after hitting a wall (0..1). */
    wallFriction: 0.9,
    goal: {
      width: 5,
      height: 2,
      depth: 1.4,
      postRadius: 0.06,
      postRestitution: 0.7,
      /** Nets soak up most of the ball's energy. */
      netRestitution: 0.12,
      netFriction: 0.6,
    },
  },

  ball: {
    radius: 0.11,
    gravity: 9.81,
    /** Vertical velocity kept on a floor bounce. */
    restitution: 0.62,
    /** Horizontal velocity kept on a floor bounce (only for real bounces, not while rolling). */
    bounceFriction: 0.88,
    /** Rolling resistance coefficient: deceleration = rollingFriction * gravity while grounded. */
    rollingFriction: 0.06,
    /** Quadratic air drag: accel = -airDrag * |v| * v. ~0.5*rho*Cd*A/m for a size-5 ball. */
    airDrag: 0.013,
    /** Below this vertical speed (m/s) a ball touching the floor stops bouncing and rolls. */
    groundedVy: 0.6,
    /** Collision sub-steps per sim step so fast shots can't tunnel through posts. */
    substeps: 4,
    /** Impacts faster than this (m/s) are reported as `bounce` events. */
    bounceEventSpeed: 2,
  },

  player: {
    radius: 0.35,
    height: 1.8,
    maxSpeed: 6.5,
    /** Acceleration toward the desired velocity while there is stick input. */
    acceleration: 38,
    /** Deceleration when the stick is released. */
    deceleration: 28,
    /** Facing turn speed. */
    turnRate: 14,
    /** Stick magnitude needed before the player turns to face the input. */
    turnInputThreshold: 0.15,
    /** Movement speed multiplier while the kick button is held (charging). */
    chargeSpeedMultiplier: 0.55,
    /** Restitution of ball-vs-body contacts. Low values make dribbling feel sticky. */
    ballRestitution: 0.25,
    kickoffX: -2,
  },

  kick: {
    /** Extra reach beyond touching distance (between player capsule and ball surface). */
    reach: 0.5,
    /** Ball must be within this angle of the player's facing (full cone, degrees). */
    coneDeg: 140,
    /** Ball must be lower than this to be kickable. */
    maxBallHeight: 1.0,
    /** A press released within this time is a tap → ground pass. */
    tapMaxTime: 0.18,
    /** Additional hold time to reach full shot power. */
    maxChargeTime: 0.9,
    /** Minimum time between kicks. */
    cooldown: 0.25,
    /** Fraction of the player's velocity added to the kicked ball. */
    inheritPlayerVelocity: 0.35,
    pass: {
      speed: 11,
      /** Small upward velocity; keep below ball.groundedVy for a true ground pass. */
      lift: 0,
    },
    shot: {
      minSpeed: 14,
      maxSpeed: 29,
      minLiftDeg: 4,
      maxLiftDeg: 14,
    },
  },

  match: {
    /** Pause after a goal before the kickoff reset. */
    goalCelebrationTime: 2.0,
  },

  // ---------------------------------------------------------------- client only

  camera: {
    fov: 34,
    /** Camera sits on a gantry at this Z (beyond the near touchline). */
    distance: 27,
    height: 11,
    /** Height of the look-at point above the ground. */
    lookHeight: 0.4,
    /** How much of the ball's height the look-at point follows (0..1). */
    ballHeightFollow: 0.35,
    /** How much of the ball's Z the look-at point follows (0..1). */
    zFollow: 0.3,
    /** Look ahead along the ball's X velocity (seconds). */
    leadTime: 0.25,
    /** The look-at X never goes beyond ±maxPanX. */
    maxPanX: 10,
    /** Fraction of the pan done by sliding (trucking) the camera; the rest is rotation. */
    truckFactor: 0.65,
    /** Exponential smoothing rate (1/s). Higher = snappier. */
    followSharpness: 3.2,
  },

  render: {
    maxPixelRatio: 2,
    shadows: true,
    shadowMapSize: 2048,
    background: 0x0d1420,
    fogNear: 45,
    fogFar: 110,
    pitchColorA: '#2f8f3a',
    pitchColorB: '#2a8034',
    stripeWidth: 2.5,
    lineColor: '#e9f2e9',
    lineWidth: 0.1,
    centreCircleRadius: 3,
    penaltyAreaDepth: 4,
    penaltyAreaWidth: 10,
    surroundColor: 0x1b2a1e,
    boardHeight: 1.0,
    boardColor: 0x1c2733,
    /** The wall nearest the camera is see-through so it doesn't hide play. */
    nearWallOpacity: 0.25,
    netOpacity: 0.35,
    netCellSize: 0.15,
    ballColorA: '#f5f5f5',
    ballColorB: '#1a1a1a',
    playerColor: 0xd8432f,
    chargeColorLow: '#ffd23f',
    chargeColorHigh: '#ff4d2e',
  },

  input: {
    /** Radial deadzone for the left stick. */
    stickDeadzone: 0.18,
    /** Standard-mapping button indices that kick: 0 = A/Cross, 2 = X/Square, 7 = RT/R2. */
    gamepadKickButtons: [0, 2, 7],
    /** Analog trigger threshold for buttons that report a value. */
    triggerThreshold: 0.3,
    kickKeys: ['Space', 'KeyJ', 'KeyK'],
  },
} as const;

export type Config = typeof CONFIG;
export const SIM_DT = 1 / CONFIG.sim.hz;
