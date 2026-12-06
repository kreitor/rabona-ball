import * as THREE from 'three';
import {
  chargeRatio,
  CONFIG,
  createMatch,
  SIM_DT,
  stepMatch,
  type MatchEvent,
  type MatchState,
} from '../shared';
import { buildArena } from './arena';
import { BroadcastCamera } from './camera';
import { InputManager } from './input';
import { captureSnapshot, createSnapshot, MatchView } from './view';

const R = CONFIG.render;

// ---------------------------------------------------------------- renderer & scene
const canvas = document.getElementById('game') as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, R.maxPixelRatio));
renderer.shadowMap.enabled = R.shadows;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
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
const view = new MatchView(scene);
const cam = new BroadcastCamera(window.innerWidth / window.innerHeight);

function resize(): void {
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  cam.resize(window.innerWidth / window.innerHeight);
}
window.addEventListener('resize', resize);
resize();

// ---------------------------------------------------------------- HUD
const hud = {
  home: document.getElementById('score-home')!,
  away: document.getElementById('score-away')!,
  banner: document.getElementById('banner')!,
  charge: document.getElementById('charge')!,
  chargeFill: document.getElementById('charge-fill')!,
  pad: document.getElementById('pad-status')!,
};

function onEvent(e: MatchEvent): void {
  switch (e.type) {
    case 'goal':
      hud.banner.textContent = 'GOAL!';
      hud.banner.classList.add('show');
      break;
    case 'kickoff':
      hud.banner.classList.remove('show');
      cam.cut();
      break;
    case 'kick':
    case 'bounce':
      // Hook for audio / particles.
      break;
  }
}

function updateHud(state: MatchState, padName: string | null): void {
  hud.home.textContent = String(state.score.home);
  hud.away.textContent = String(state.score.away);
  const charge = chargeRatio(state.player);
  hud.charge.classList.toggle('show', state.player.kickHeld);
  hud.chargeFill.style.width = `${charge * 100}%`;
  hud.pad.textContent = padName ? ` · 🎮 ${padName.split('(')[0].trim()}` : '';
}

// ---------------------------------------------------------------- fixed-step loop
const input = new InputManager();
const state = createMatch();
const prev = captureSnapshot(state, createSnapshot());

let accumulator = 0;
let lastTime = performance.now();

function frame(now: number): void {
  const frameDt = Math.min((now - lastTime) / 1000, 0.25);
  lastTime = now;
  accumulator += frameDt;

  let steps = 0;
  while (accumulator >= SIM_DT && steps < CONFIG.sim.maxStepsPerFrame) {
    captureSnapshot(state, prev);
    stepMatch(state, input.sample(), SIM_DT);
    for (const e of state.events) onEvent(e);
    accumulator -= SIM_DT;
    steps++;
  }
  if (steps === CONFIG.sim.maxStepsPerFrame) accumulator %= SIM_DT; // drop backlog after a stall

  const alpha = accumulator / SIM_DT;
  view.update(prev, state, alpha);
  cam.update(view.ballRenderPos, state.ball.vel, frameDt);
  updateHud(state, input.gamepadName);

  renderer.render(scene, cam.camera);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// Handy for poking at the sim from devtools.
Object.assign(window, { __match: state });
