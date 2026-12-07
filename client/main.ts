import * as THREE from 'three';
import {
  CONFIG,
  createMatch,
  humanTakingSetPiece,
  resetKickoff,
  restartMatch,
  SIM_DT,
  stepMatch,
  type GameMode,
  type MatchEvent,
  type MatchRules,
  type MatchState,
  type PlayerInput,
  type SetPiece,
  type Team,
} from '../shared';
import { buildArena } from './arena';
import { AdminPanel } from './admin';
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
import { SettingsScreen, type GameSettings } from './settings';
import { kitsFor, loadTeams, slotName, SOLO_SLOT, type MatchTeam } from './teams';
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

// ---------------------------------------------------------------- settings
const rulesOf = (v: GameSettings): MatchRules => ({ fouls: v.fouls, cards: v.cards });
// Before the other screens: its key listener must run first while it's open (Esc goes back here).
const settings = new SettingsScreen((v) => {
  sfx.enabled = v.sound;
  state.rules = rulesOf(v); // fouls and cards at once; the game mode from the next kick-off
});
sfx.enabled = settings.values.sound;
const hud = new Hud();
hud.nameOf = (s, p) => view.playerName(s, p);

function onEvent(e: MatchEvent): void {
  hud.onEvent(e, state);
  view.onEvent(e);
  if (e.type === 'kickoff') cam.cut();
  // Play stopped for a foul (a full blast); the set piece may be taken (a short one).
  if (e.type === 'whistle') sfx.whistle(e.kind === 'restart' ? 0.14 : 0.32);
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
    for (const p of squad) {
      p.number = picked
        ? (picked.slots[p.slot]?.number ?? p.number)
        : s.mode === 'solo'
          ? CONFIG.teams[team].player.number
          : CONFIG.teams[team].numbers[p.slot];
    }
  }
  const home = s.players.filter((p) => p.team === 'home');
  myPlayerId = null;
  if (myPlayer) {
    // Their position's slot; in 3v3 a midfielder plays up front.
    const me = home.find((p) => p.slot === SLOT[myPlayer!.player.pos]) ?? home[home.length - 1];
    const clash = home.find((p) => p !== me && p.number === myPlayer!.player.num);
    if (clash) clash.number = me.number;
    me.number = myPlayer.player.num;
    myPlayerId = me.id;
  }
  view.setMyPlayer(myPlayer && myPlayerId !== null ? { id: myPlayerId, settings: myPlayer } : null);
  hud.refreshPlayer();
}

// C: a celebration, once per goal by your team, during the goal celebration. The player you
// control celebrates (usually the scorer), in My Player's chosen style (arms up without one).
window.addEventListener('keydown', (e) => {
  if (
    !(CONFIG.input.celebrate as readonly string[]).includes(e.code) ||
    e.repeat ||
    pause.isOpen ||
    menu.isOpen
  )
    return;
  if (state.phase !== 'goal' || !celebrationReady) return;
  celebrationReady = false;
  view.celebrate(state.controlled, myPlayer?.style.celebration ?? 'armsUp');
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
  settings: () => {
    menu.hide();
    settings.show('menu', () => menu.show());
  },
});

/** The teams playing (null until picked: the CONFIG.teams packs). */
let teams: Record<Team, MatchTeam> | null = null;

function useTeams(picked: Record<Team, MatchTeam>): void {
  teams = picked;
  view.setTeams(picked);
  hud.setTeams(picked);
  const featured = picked.away.slots[SOLO_SLOT];
  hud.setAwayPlayer(featured.number, slotName(featured, library));
}

// Until teams are picked in QUICK GAME: the first two team files (CD Arenal v Real Altozano, as
// edited in Pitchside), so admin free roam plays them too.
void loadTeams().then((all) => {
  if (!teams && all.length >= 2) useTeams(kitsFor({ home: all[0], away: all[1] }));
});

const quickGame = new QuickGame(
  {
    kickOff: (picked) => {
      useTeams(picked);
      startMatch(settings.values.mode);
    },
    back: () => menu.show(),
    settings: (onBack) => settings.show('menu', onBack),
  },
  library,
);
const input = new InputManager();
let state = createMatch(settings.values.mode, rulesOf(settings.values));
const prev = captureSnapshot(state, createSnapshot());
applyMyPlayer(state);

/** KICK OFF: a fresh match in the chosen mode ('5v5', '3v3', or 'solo': one player and a ball). */
function startMatch(mode: GameMode): void {
  state = createMatch(mode, rulesOf(settings.values));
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
  settings: () => {
    pause.hide();
    settings.show('game', () => pause.show());
  },
  canOpen: () => !menu.isOpen && !customize.isOpen && !quickGame.isOpen && !settings.isOpen,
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

// ---------------------------------------------------------------- admin (?admin, or npm run dev)
const admin = new AdminPanel({
  state: () => state,
  start: (mode) => {
    for (const screen of [menu, quickGame, settings, customize, pause]) screen.hide();
    startMatch(mode);
  },
  kickoff: () => {
    resetKickoff(state);
    captureSnapshot(state, prev);
    cam.cut();
  },
});

let accumulator = 0;
let actionWasDown = false;
let lastTime = performance.now();

function frame(now: number): void {
  const frameDt = Math.min((now - lastTime) / 1000, 0.25);
  lastTime = now;
  accumulator += frameDt;

  settings.pollGamepad();
  menu.pollGamepad();
  quickGame.pollGamepad();
  pause.pollGamepad();
  if (pause.isOpen || menu.isOpen || customize.isOpen || quickGame.isOpen || settings.isOpen) {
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
    admin.afterStep(state);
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
