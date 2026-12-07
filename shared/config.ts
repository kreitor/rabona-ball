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
    wallRestitution: 0.75, // a lively, rubbery ball (was 0.55)
    /** Tangential velocity kept after hitting a wall (0..1). */
    wallFriction: 0.9,
    /** Where keepers may handle the ball (also painted on the pitch). */
    penaltyArea: {
      depth: 4,
      width: 10,
    },
    /** Penalty spot: this far out from the goal line, on the centre line of the pitch. */
    penaltySpot: 3,
    goal: {
      width: 5,
      height: 2,
      depth: 1.4,
      postRadius: 0.06,
      postRestitution: 0.82, // (was 0.7)
      /** Nets soak up most of the ball's energy. */
      netRestitution: 0.12,
      netFriction: 0.6,
    },
  },

  ball: {
    radius: 0.11,
    gravity: 9.81,
    /** Vertical velocity kept on a floor bounce (a rubbery ball: was 0.62). */
    restitution: 0.76,
    /** Horizontal velocity kept on a floor bounce (only for real bounces, not while rolling; was 0.88). */
    bounceFriction: 0.92,
    /** Rolling resistance coefficient: deceleration = rollingFriction * gravity while grounded. */
    rollingFriction: 0.06,
    /** Quadratic air drag: accel = -airDrag * |v| * v. ~0.5*rho*Cd*A/m for a size-5 ball. */
    airDrag: 0.013,
    /** Below this vertical speed (m/s) a ball touching the floor stops bouncing and rolls (was 0.6). */
    groundedVy: 0.4,
    /** Collision sub-steps per sim step so fast shots can't tunnel through posts. */
    substeps: 4,
    /** Impacts faster than this (m/s) are reported as `bounce` events. */
    bounceEventSpeed: 2,
  },

  player: {
    radius: 0.35,
    height: 1.8,
    /** Running pace (a calmer tempo: was 6.5). */
    maxSpeed: 5.6,
    /** Acceleration toward the desired velocity while there is stick input (softer starts: was 38). */
    acceleration: 30,
    /** Deceleration when the stick is released (was 28). */
    deceleration: 24,
    /** Facing turn speed (was 14). */
    turnRate: 11,
    /** Stick magnitude needed before the player turns to face the input. */
    turnInputThreshold: 0.15,
    /** Movement speed multiplier while sprinting (E). */
    sprintMultiplier: 1.35,
    /** Movement speed multiplier while the shoot button is held (charging). */
    chargeSpeedMultiplier: 0.55,
    /** Auto-follow (defending, X): stop this far from the ball, measured between surfaces. */
    followStandOff: 0.35,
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
    /** Hold time on the shoot button to reach full shot power. */
    maxChargeTime: 0.72,
    /** A pass/lob/shot requested slightly before the ball is in reach still fires within this window. */
    bufferTime: 0.15,
    /** Minimum time between kicks. */
    cooldown: 0.25,
    /** Fraction of the player's velocity added to the kicked ball. */
    inheritPlayerVelocity: 0.35,
    pass: {
      /**
       * Ground passes are struck just hard enough to roll to their target (rolling resistance and
       * air drag, as in stepBall): reaching a teammate at arriveSpeed, or, with nobody to pass to,
       * rolling out at freeSpeed after freeDistance. Never faster than maxSpeed.
       */
      arriveSpeed: 3.5,
      freeDistance: 9,
      freeSpeed: 1,
      maxSpeed: 12,
      /**
       * A pass always leaves at least this much faster than the passer is running its way, so
       * nobody runs onto their own pass (a soft pass played on the run would otherwise be caught).
       */
      outpace: 3,
      /** Typical pass pace (used to estimate how far to lead a running teammate). */
      speed: 9,
      /** Small upward velocity; keep below ball.groundedVy for a true ground pass. */
      lift: 0,
    },
    /** High pass (lob). */
    lob: {
      speed: 12.5,
      liftDeg: 38,
    },
    /**
     * Pass assist ("magnet" to teammates): a pass or lob goes to the teammate nearest the direction
     * of the arrows (or the way the player faces), within coneDeg either side, led onto their run.
     */
    assist: {
      coneDeg: 40,
      maxDistance: 24,
      /** Lead the receiver by their velocity times the ball's travel time, up to this long. */
      maxLead: 0.8,
    },
    shot: {
      /**
       * Shots always go at the goal being attacked. The target on the goal line is picked from the
       * arrows (pointing at the goal: where that line crosses it; up/down: that side of the goal),
       * otherwise slightly toward the far post. It is kept inside the posts by postMargin, except that
       * a full-power shot may stray up to wideAtFullPower beyond them.
       */
      postMargin: 0.3,
      wideAtFullPower: 0.35,
      farPostBias: 0.25,
      minSpeed: 14,
      maxSpeed: 29,
      /**
       * Power also sets how high the shot is when it reaches the goal line: from minHeight (a
       * low drive) to maxHeight at full power (under the 2 m bar), along power^heightCurve. The
       * lift needed for that height is worked out from the distance, capped at maxLiftDeg.
       */
      minHeight: 0.15,
      maxHeight: 1.65,
      heightCurve: 1.6,
      maxLiftDeg: 30,
      /**
       * Shooting error: the direction strays by up to degPerMeter × (distance − freeDistance)
       * degrees either side (at most maxDeg), plus up to powerDeg at full power; the height by up
       * to liftPerMeter × (distance − freeDistance) of the lift (at most maxLift). Deterministic
       * (seeded by where the shot is taken). Long shots miss often; close ones rarely.
       */
      error: {
        freeDistance: 9,
        degPerMeter: 0.5,
        maxDeg: 10,
        powerDeg: 2.5,
        liftPerMeter: 0.015,
        maxLift: 0.25,
      },
    },
  },

  /**
   * Standing tackle (defending: tap X twice quickly): a short lunge with a slight crouch toward the
   * arrows. Wins the ball if it comes within reach; never a foul.
   */
  tackle: {
    /** The second X press must come within this long of the first. */
    tapWindow: 0.3,
    speed: 4.2,
    duration: 0.3,
    /** Deceleration during the lunge (m/s²). */
    friction: 8,
    /** Extra reach beyond touching distance. */
    reach: 0.35,
    /** Moving slowly for this long after the lunge. */
    recoverTime: 0.2,
    cooldown: 0.7,
    /** The ball pops forward this fast when the tackle connects (the tackler then takes control). */
    ballSpeed: 2,
  },

  slide: {
    /** Sliding tackle (defending, D). */
    speed: 9.5,
    duration: 0.45,
    /** Deceleration while sliding (m/s²). */
    friction: 9,
    /** Time on the ground after a slide before the player can move again. */
    recoverTime: 0.35,
    cooldown: 0.6,
    /** Extra reach beyond touching distance while sliding. */
    reach: 0.45,
    /** Speed the ball pops forward at when a slide connects (the slider then takes control). */
    ballSpeed: 4.5,
  },

  /**
   * Fouls: a slide that hits an opponent's body before it has played the ball. The victim may fall
   * and the slider may be booked. Severity = closing speed along the contact (m/s) × direction factor.
   */
  foul: {
    /** Slider and opponent bodies touch within this extra gap (the slider's legs are out in front). */
    contactReach: 0.25,
    /** Direction factors: from behind the victim can't brace, from the front they can. */
    behindFactor: 1.6,
    sideFactor: 1.2,
    frontFactor: 1.0,
    /** Contact direction vs the victim's facing: cos > this is "behind", < -this is "front", else "side". */
    directionCos: 0.5,
    /** Severity below this is a clip: the victim stumbles (loses pace) but stays up and nobody is booked. */
    fallSeverity: 3,
    /** Time on the ground, scaled by severity from fallSeverity (min) to redSeverity (max). */
    fallTime: { min: 0.9, max: 2.4 },
    /** A stumble keeps this fraction of the victim's speed. */
    stumbleKeep: 0.4,
    /** Falling foul at or above this severity: yellow card. */
    yellowSeverity: 6,
    /** At or above this with no intent to play the ball: red card (excessive force). */
    redSeverity: 11,
    /**
     * Intent to play the ball is judged when the slide starts: the ball within this range and
     * within this angle of the slide direction.
     */
    intentRange: 4,
    intentAngleDeg: 40,
    /** A victim further than this from the ball and not on it is "off the ball": any foul on them is a red. */
    offBallDistance: 2,
  },

  /**
   * Restarts after a foul that knocks a player down or earns a card (light contact plays on).
   * Sequence: foul → whistleDelay → whistle (ball on the spot, teams take up positions) →
   * at least setupTime → restart whistle → the taker has takeTime to pass or shoot.
   * A foul inside the defending team's penalty area is a penalty; anywhere else a free kick.
   */
  setPiece: {
    whistleDelay: 1,
    /**
     * Teams walk to their positions; the restart whistle goes as soon as everyone is within
     * inPlace metres of theirs (or after setupTime at the latest).
     */
    setupTime: 5,
    inPlace: 0.5,
    /**
     * Opponents of the taking team keep this many times the magnet's reach (body radius + pickup
     * reach + ball radius) from the ball, from the whistle until the kick. Until then they may move.
     */
    opponentMagnets: 3,
    takeTime: 12,
    /** At a penalty everyone but the taker and the keeper is outside the area and this far from the spot. */
    penaltyClearance: 4,
    /** At a free kick, the fouled team's outfielders set up this much further upfield than their shifted slot. */
    attackPush: 1.5,
    /** AI takers look up for this long, then shoot (charging this long) or pass. */
    aiTakeDelay: 1.5,
    aiShotCharge: 0.55,
    /** An AI free kick this close to the goal is a shot; further out it is a pass. */
    aiShootRange: 11,
    /** A taker who runs out of time kicks automatically: a pass (or shot) at this power. */
    forcedShotPower: 0.5,
  },

  /** Ball control ("magnet"): the player in control keeps the ball just in front of their feet. */
  control: {
    /** Gain control of a loose ball within this gap (between body and ball surfaces)... */
    pickupReach: 0.35,
    /** ...if it is moving slower than this relative to the player. Faster balls need body contact (interception). */
    pickupMaxSpeed: 6,
    /** Ball must be lower than this to be controlled. */
    maxHeight: 0.9,
    /** On an interception, this fraction of the ball's relative speed is killed (first touch). */
    trapDamping: 0.75,
    /** Where the ball is held: this far ahead of the body surface. */
    dribbleGap: 0.15,
    /** Spring toward the dribble point. Kept soft so the ball still feels free. */
    stiffness: 55,
    damping: 11,
    /** Cap on the magnet's acceleration (m/s²). */
    maxAccel: 28,
    /**
     * Magnet strength multipliers (stiffness and maxAccel; damping by the square root, so the
     * spring stays as damped): sprinting, and not sprinting.
     */
    magnetSprint: 1.5,
    magnetWalk: 1.75,
    /** Control is lost if the ball gets this far from the body surface. */
    releaseGap: 1.0,
    /** After kicking, the kicker can't regain control for this long. */
    kickLockout: 0.35,
  },

  keeper: {
    /** Distance the keeper stands off the goal line toward the ball. */
    lineOffset: 1.2,
    /** Keepers come out on their own for a loose or opposition ball this close to their goal spot. */
    claimRange: 3.5,

    // ---- handling (inside the keeper's own penalty area)
    /** Standing, a keeper catches a ball within this gap of their body surface (wider: dive)... */
    catchReach: 0.3,
    /** ...up to this height... */
    catchHeight: 2.3,
    /** ...if it is slower than this (faster shots are parried off the body). */
    catchMaxSpeed: 24,
    /** After parrying a shot too hard to hold, the keeper can't grab the rebound for this long. */
    parryLockout: 0.6,
    /** Where a held ball sits: in front of the chest. */
    handsHeight: 1.1,
    handsForward: 0.45,
    /** The keeper must release the ball within this long, or it is kicked long automatically. */
    holdLimit: 6,
    /** AI keepers hold the ball this long before distributing. */
    aiHoldTime: 1.2,
    /** After releasing, the keeper can't handle again for this long. */
    rehandleLockout: 1,
    /** X: throw / roll to a teammate. Speed is chosen so the ball reaches them at about `arriveSpeed`. */
    throw: { arriveSpeed: 3, minSpeed: 7, maxSpeed: 17, aimConeDeg: 70 },
    /** D: kick it long into play. */
    punt: { speed: 21, liftDeg: 32 },
    /** Opponents are kept at least this far (centre to centre) from a keeper holding the ball. */
    holdClearance: 1.6,

    /**
     * Diving. A keeper dives sideways for a ball heading at their goal that will pass beyond
     * standing reach but within `reach` of their centre, if it gets there within `lookAhead`.
     * While diving the body is a low capsule from the hips out to the hands (`bodyLength`) at the
     * ball's predicted height (between minHeight and maxHeight); a ball within `catchReach` of it
     * is caught if slower than catchMaxSpeed (parried otherwise). Then the keeper is down for
     * `recoverTime`.
     */
    dive: {
      minBallSpeed: 7,
      /** The keeper must have seen the shot coming for this long before they can dive. */
      reactionTime: 0.25,
      /** Time to stretch out from the hips to full length. */
      extendTime: 0.18,
      lookAhead: 0.45,
      reach: 2.0,
      maxSpeed: 3.5,
      /** A diving keeper holds on only to shots slower than this; quicker ones are parried. */
      catchMaxSpeed: 17,
      duration: 0.55,
      recoverTime: 0.6,
      bodyLength: 0.9,
      bodyRadius: 0.25,
      catchReach: 0.4,
      minHeight: 0.3,
      maxHeight: 1.9,
      /** Only for shots that would end up within this distance of the goal mouth (no diving at passes). */
      onTargetMargin: 0.6,
    },
  },

  /** 5v5 sandbox AI. Players not under human control generate their own PlayerInput. */
  ai: {
    /** Formation slots shift toward the ball by these fractions. */
    shiftX: 0.45,
    shiftZ: 0.3,
    /** Within this distance of a formation slot a player stops. */
    arriveRadius: 0.4,
    /** An AI defender may slide when the opponent's ball is closer than this... */
    slideRange: 1.6,
    /** ...but only every so often: after an AI slide it waits this long (s) before another... */
    slideCooldown: 3,
    /** ...and when in range it decides this often (s), sliding with this chance each time. */
    slideDecisionInterval: 0.25,
    slideChance: 0.3,
    /** AI carriers shoot when this close to the goal they attack. */
    shootRange: 9,
    /** A loose ball from a teammate passing within this distance of an AI player is run onto. */
    receiveRadius: 3,
    /** Charge time an AI holds before releasing a shot (s). */
    shotCharge: 0.5,
    /** Human control switches to a teammate only if they are this much closer to the ball. */
    switchHysteresis: 2,
    /** After a manual player change (Q), automatic switching waits this long. */
    manualSwitchLockout: 1.2,
  },

  /**
   * 5v5 formation for the home team (attacking +X); the away team mirrors it.
   * The first slot is the keeper. The last slot takes the kickoff.
   */
  formation: [
    { x: -13.8, z: 0 },
    { x: -9, z: -4 },
    { x: -9, z: 4 },
    { x: -5, z: 0 },
    { x: -1, z: 0 },
  ],

  /**
   * 3v3: a keeper, a defender and a forward. `slot` is the squad slot each one comes from (see
   * `formation`), so teams, numbers and models stay the same as in 5v5.
   */
  formation3v3: [
    { slot: 0, x: -13.8, z: 0 },
    { slot: 1, x: -8, z: 0 },
    { slot: 4, x: -1, z: 0 },
  ],

  match: {
    /** Pause after a goal before the kickoff reset. */
    goalCelebrationTime: 3.0,
    /** Match length; the clock counts down and pauses during goal celebrations. */
    duration: 180,
    /**
     * Final attack: if a team gained control of the ball in the last `window` seconds and still has
     * it when the clock hits 0, play goes on until the attack is defended (the other team touches
     * the ball) or finished (a shot is resolved), up to `maxDuration` seconds.
     */
    finalAttack: {
      window: 5,
      maxDuration: 15,
      /** After the attacking team shoots, the attack ends this long later (or when the ball dies). */
      shotResolveTime: 2.5,
      /** A shot is considered dead below this ball speed (m/s). */
      deadBallSpeed: 0.5,
    },
  },

  /** Team identity shown in the HUD. `home` attacks +X and is the local player's team. */
  teams: {
    home: {
      /** CD Arenal (see kit.json in each public/assets/players folder). */
      abbr: 'ARE',
      color: '#d62e88',
      keeperColor: '#f4c430',
      /** Shirt numbers by formation slot; slot 0 is the keeper. */
      numbers: [1, 4, 19, 11, 9],
      /**
       * Player model folder in public/assets/players for each formation slot (keeper, defender,
       * defender, midfielder, forward). Every player is a Kit Room export on the same base model.
       */
      models: ['1-lucas-sanchez', '4-unai-pastor', '19-luis-blanco', '11-ramon-ramirez', '9-diego-navarro'],
      /** Solo mode. */
      player: { number: 9, name: 'Diego Navarro', model: '9-diego-navarro' },
    },
    away: {
      /** Real Altozano, the AI team: black and white halves, green keeper. */
      abbr: 'ALT',
      color: '#f1f1f1',
      keeperColor: '#0f7b3e',
      numbers: [1, 2, 3, 6, 7],
      models: ['1-ramon-crespo', '2-tomas-saez', '3-raul-ramos', '6-adrian-carmona', '7-sergio-flores'],
      player: { number: 7, name: 'S. Flores', model: '7-sergio-flores' as string | null },
    },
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
    /**
     * Shooter's point of view for a free kick or penalty you take: behind and a little to the
     * right of the ball, looking at the goal you attack.
     */
    pov: {
      back: 3.4,
      side: 1.1,
      height: 2.2,
      /** Look-at height on the goal line. */
      lookHeight: 0.9,
      fov: 55,
      /** How quickly the view swings between the broadcast camera and the POV (1/s). */
      blendRate: 3.5,
    },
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
    surroundColor: 0x1b2a1e,
    boardHeight: 1.0,
    boardColor: 0x1c2733,
    /** The wall nearest the camera is see-through so it doesn't hide play. */
    nearWallOpacity: 0.25,
    netOpacity: 0.35,
    netCellSize: 0.15,
    ballColorA: '#f5f5f5',
    ballColorB: '#1a1a1a',
    /** How far the player model tips back during a sliding tackle (radians). */
    slideLean: 1.25,
    /** How far a fouled player tips over toward the direction they were hit (radians). */
    fallLean: 1.45,
    /** A diving keeper lies out sideways (radians), shifted back along the dive so the hands lead. */
    diveLean: 1.45,
    diveShift: 0.45,
    /** The ref zone keeps the decision up this long (s) after play restarts. */
    refZoneLinger: 1,
    /** Procedural animation of the player models. */
    anim: {
      /** Running strides per metre travelled. */
      stridesPerMetre: 0.62,
      /** Leg swing at full speed (radians). */
      legSwing: 0.75,
      armSwing: 0.6,
      /** Forward lean of the spine at full speed (radians). */
      runLean: 0.18,
      /** Kick: total time and back-swing / follow-through angles of the kicking leg. */
      kickTime: 0.32,
      kickBack: 0.7,
      kickThrough: 1.3,
      /** How quickly poses blend (1/s). */
      blend: 14,
    },
    controlMarkerColor: '#ffffff',
    chargeColorLow: '#ffd23f',
    chargeColorHigh: '#ff4d2e',
  },

  input: {
    /** Radial deadzone for the left stick. */
    stickDeadzone: 0.18,
    /** Analog trigger threshold for buttons that report a value. */
    triggerThreshold: 0.3,
    /** Movement is arrow keys only. */
    moveKeys: { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight' },
    /**
     * Context buttons. Meaning depends on whether your team has the ball:
     *   primary    X  attack: pass        defence: follow the opponent on the ball
     *   secondary  D  attack: high pass   defence: sliding tackle
     *   shoot      A  attack: shoot (hold to charge)
     *   keeperRush W  defence: keeper rushes the ball while held
     *   switchPlayer Q  defence: change to another teammate
     *   sprint     E  always
     */
    /**
     * My Player's goal celebration (client only, never sent to the sim): after your team scores,
     * press during the goal celebration.
     */
    celebrate: ['KeyC'],
    keys: {
      primary: ['KeyX'],
      secondary: ['KeyD'],
      shoot: ['KeyA'],
      keeperRush: ['KeyW'],
      switchPlayer: ['KeyQ'],
      sprint: ['KeyE'],
    },
    /** Standard-mapping gamepad buttons: 0 A, 1 B, 2 X, 3 Y, 4 LB, 5 RB, 7 RT. */
    gamepad: {
      primary: [0],
      secondary: [3],
      shoot: [1],
      keeperRush: [2],
      switchPlayer: [4],
      sprint: [5, 7],
    },
  },
} as const;

export type Config = typeof CONFIG;
export const SIM_DT = 1 / CONFIG.sim.hz;
