import * as THREE from 'three';
import {
  CONFIG,
  createMatch,
  humanTakingSetPiece,
  restartMatch,
  SIM_DT,
  stepMatch,
  type GameMode,
  type MatchEvent,
  type MatchState,
  type PlayerInput,
  type SetPiece,
  type Team,
} from '../shared';
import { buildArena } from './arena';
import { Sfx } from './audio';
import { BroadcastCamera } from './camera';
import { CustomizeMenu } from './customize';
import { Hud } from './hud';
import { InputManager } from './input';
import { MainMenu } from './menu';
import { PauseMenu } from './pause';
import { loadMyPlayer, type MyPlayer } from './player';
import { PlayerModelLibrary } from './players';
import { QuickGame } from './quick-game';
import { kitsFor, slotName, SOLO_SLOT, type MatchTeam } from './teams';
import { captureSnapshot, createSnapshot, MatchView } from './view';

const R = CONFIG.render;

// ---------------------------------------------------------------- renderer & scene
const canvas = document.getElementById('game') as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, R.maxPixelRatio));
renderer.shadowMap.enabled = R.shadows;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;

const scene = new THREE.Scene();
scene.background = new THREE.Color(R.background);
scene.fog = new THREE.Fog(R.background, R.fogNear, R.fogFar);

scene.add(new THREE.HemisphereLight(0xcfe3ff, 0x22301f, 1.1));
const sun = new THREE.DirectionalLight(0xffffff, 2.2);
sun.position.set(-8, 25, 12);
sun.castShadow = R.shadows;
sun.shadow.mapSize.setScalar(R.shadowMapSize);
const sc = sun.shadow.camera;
sc.left = -CONFIG.field.length / 2 - 3;
sc.right = CONFIG.field.length / 2 + 3;
sc.top = CONFIG.field.width / 2 + 3;
sc.bottom = -CONFIG.field.width / 2 - 3;
sc.near = 1;
sc.far = 60;
sun.shadow.bias = -0.0005;
scene.add(sun);

buildArena(scene);
const library = new PlayerModelLibrary();
const view = new MatchView(scene, library);
const cam = new BroadcastCamera(window.innerWidth / window.innerHeight);

function resize(): void {
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  cam.resize(window.innerWidth / window.innerHeight);
}
window.addEventListener('resize', resize);
resize();

// ---------------------------------------------------------------- HUD, sound
const sfx = new Sfx(); // before the menus: its first-key listener must see the key that unlocks audio
const hud = new Hud();
hud.nameOf = (s, p) => view.playerName(s, p);

function onEvent(e: MatchEvent): void {
  hud.onEvent(e, state);
  view.onEvent(e);
  if (e.type === 'kickoff') cam.cut();
  if (e.type === 'whistle') sfx.whistle(); // play stopped for a foul, or the set piece may be taken
  if (e.type === 'goal') celebrationReady = e.team === 'home';
  if (e.type === 'kickoff') celebrationReady = false;
}

// ---------------------------------------------------------------- My Player
let myPlayer: MyPlayer | null = loadMyPlayer();
/** The player My Player is in this match (null: none saved). */
let myPlayerId: number | null = null;
/** Your team just scored and My Player hasn't celebrated this goal yet. */
let celebrationReady = false;

/** Formation slot for each position (see CONFIG.formation: keeper, defenders, midfielder, forward). */
const SLOT = { GK: 0, DEF: 1, MID: 3, FWD: CONFIG.formation.length - 1 } as const;

/**
 * Put My Player into the home team: the formation slot for their position (the only player in
 * solo), with their shirt number. A teammate already wearing that number takes the slot's
 * usual one. Only shirt numbers change in the sim state, which the sim never reads.
 */
function applyMyPlayer(s: MatchState): void {
  for (const team of ['home', 'away'] as Team[]) {
    const squad = s.players.filter((p) => p.team === team);
    const picked = teams?.[team];
    squad.forEach((p, i) => {
      const slot = s.mode === 'solo' ? SOLO_SLOT : i;
      p.number = picked
        ? (picked.slots[slot]?.number ?? p.number)
        : s.mode === 'solo'
          ? CONFIG.teams[team].player.number
          : CONFIG.teams[team].numbers[i];
    });
  }
  const home = s.players.filter((p) => p.team === 'home');
  myPlayerId = null;
  if (myPlayer) {
    const me = s.mode === 'solo' ? home[0] : (home[SLOT[myPlayer.player.pos]] ?? home[home.length - 1]);
    const clash = home.find((p) => p !== me && p.number === myPlayer!.player.num);
    if (clash) clash.number = me.number;
    me.number = myPlayer.player.num;
    myPlayerId = me.id;
  }
  view.setMyPlayer(myPlayer && myPlayerId !== null ? { id: myPlayerId, settings: myPlayer } : null);
  hud.refreshPlayer();
}

// My Player's celebration: once per goal by your team, during the goal celebration.
window.addEventListener('keydown', (e) => {
  if (
    !(CONFIG.input.celebrate as readonly string[]).includes(e.code) ||
    e.repeat ||
    pause.isOpen ||
    menu.isOpen
  )
    return;
  if (state.phase !== 'goal' || !celebrationReady || !myPlayer || myPlayerId === null) return;
  celebrationReady = false;
  view.celebrate(myPlayerId, myPlayer.style.celebration);
});

const customize = new CustomizeMenu(
  (mp) => {
    myPlayer = mp;
    applyMyPlayer(state);
  },
  () => (quickGame.isPicking ? quickGame.pickedTeam('home')?.kit : teams?.home.kit) ?? null,
);

// ---------------------------------------------------------------- main menu
const menu = new MainMenu({
  play: () => {
    menu.hide();
    quickGame.show();
  },
  customize: () => {
    menu.hide();
    customize.show(() => menu.show());
  },
});

/** The teams picked in QUICK GAME (null until the first one: the CONFIG.teams packs). */
let teams: Record<Team, MatchTeam> | null = null;
const quickGame = new QuickGame(
  {
    kickOff: (chosen) => {
      const picked = kitsFor(chosen);
      teams = picked;
      view.setTeams(picked);
      hud.setTeams(picked);
      const featured = picked.away.slots[SOLO_SLOT];
      hud.setAwayPlayer(featured.number, slotName(featured, library));
      startMatch(menu.mode);
    },
    back: () => menu.show(),
    settings: (onBack) => menu.showSettings(onBack),
    kits: (onBack) => customize.show(onBack),
    mode: () => menu.mode,
    setMode: (mode) => menu.setMode(mode),
  },
  library,
);
const input = new InputManager();
let state = createMatch(menu.mode);
const prev = captureSnapshot(state, createSnapshot());
applyMyPlayer(state);

/** KICK OFF: a fresh match in the chosen mode ('5v5', or 'solo': one player and a ball). */
function startMatch(mode: GameMode): void {
  state = createMatch(mode);
  applyMyPlayer(state);
  captureSnapshot(state, prev);
  cam.cut();
  hud.reset();
  menu.hide();
  input.suppressHeld(); // the key that chose QUICK GAME must not become a pass
  Object.assign(window, { __match: state });
}

// ---------------------------------------------------------------- pause
const pause = new PauseMenu({
  resume,
  restart: () => {
    restartMatch(state);
    for (const e of state.events) onEvent(e);
    resume();
  },
  quit: () => {
    pause.hide();
    menu.show();
  },
  canOpen: () => !menu.isOpen && !customize.isOpen && !quickGame.isOpen,
});

function resume(): void {
  pause.hide();
  input.suppressHeld(); // the key that confirmed "Continue" must not become a pass
}

// Pause when the player leaves the tab or window.
window.addEventListener('blur', () => pause.show());
document.addEventListener('visibilitychange', () => {
  if (document.hidden) pause.show();
});

let accumulator = 0;
let actionWasDown = false;
let lastTime = performance.now();

function frame(now: number): void {
  const frameDt = Math.min((now - lastTime) / 1000, 0.25);
  lastTime = now;
  accumulator += frameDt;

  menu.pollGamepad();
  quickGame.pollGamepad();
  pause.pollGamepad();
  if (pause.isOpen || menu.isOpen || customize.isOpen || quickGame.isOpen) {
    // Frozen: show the latest state, no catch-up when play resumes.
    accumulator = 0;
    captureSnapshot(state, prev);
    if (pause.isOpen) pause.update(state);
  }

  let steps = 0;
  while (accumulator >= SIM_DT && steps < CONFIG.sim.maxStepsPerFrame) {
    captureSnapshot(state, prev);
    const raw = input.sample();
    // Taking a free kick or penalty: the view is the shooter's, so the arrows are relative to it.
    const cmd = humanTakingSetPiece(state) ? relativeToShooter(raw, state.setPiece!) : raw;
    // At full time, pressing pass, high pass or shoot starts a new match.
    const actionDown = cmd.primary || cmd.secondary || cmd.shoot;
    if (state.phase === 'fulltime' && actionDown && !actionWasDown) restartMatch(state);
    actionWasDown = actionDown;
    stepMatch(state, cmd, SIM_DT);
    for (const e of state.events) onEvent(e);
    accumulator -= SIM_DT;
    steps++;
  }
  if (steps === CONFIG.sim.maxStepsPerFrame) accumulator %= SIM_DT; // drop backlog after a stall

  const alpha = accumulator / SIM_DT;
  view.update(prev, state, alpha, frameDt);
  cam.update(view.ballRenderPos, state.ball.vel, frameDt, humanTakingSetPiece(state) ? state.setPiece : null);
  hud.update(state);

  // These cover the whole screen.
  if (!menu.isOpen && !customize.isOpen && !quickGame.isOpen) renderer.render(scene, cam.camera);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

/**
 * Arrows in the shooter's view: up is toward the goal (the aim), right is to its right.
 * Converted to the world directions the sim uses (screen-relative to the broadcast view).
 */
function relativeToShooter(cmd: PlayerInput, sp: SetPiece): PlayerInput {
  const right = cmd.moveX;
  const forward = -cmd.moveZ; // up arrow is -moveZ
  return {
    ...cmd,
    moveX: sp.aimX * forward - sp.aimZ * right,
    moveZ: sp.aimZ * forward + sp.aimX * right,
  };
}

// Handy for poking at the sim from devtools.
Object.assign(window, { __match: state });
