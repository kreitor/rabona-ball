/**
 * Dev page (tools/teams.html, open /tools/teams.html on the dev server): every team in
 * public/assets/teams with its logo and squad, each player rendered front and back with the
 * same runtime builder the game uses.
 */
import * as THREE from 'three';
import {
  backPrintFont,
  BuiltPlayer,
  kitFromTeamFile,
  loadTeam,
  loadTeamIds,
  logoUrl,
  lookForSquad,
  plainUpper,
} from './player';

const W = 160;
const H = 240;
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, alpha: true });
renderer.setSize(W, H);
renderer.outputColorSpace = THREE.SRGBColorSpace;
const scene = new THREE.Scene();
scene.add(new THREE.HemisphereLight(0xdfe9ff, 0x1d3a24, 1.4));
const sun = new THREE.DirectionalLight(0xfff4dd, 2.4);
sun.position.set(2, 5, 4);
scene.add(sun);
const camera = new THREE.PerspectiveCamera(30, W / H, 0.1, 20);

function shot(player: BuiltPlayer, back: boolean): string {
  const z = back ? -3.6 : 3.6;
  camera.position.set(back ? -1 : 1, 1.2, z);
  camera.lookAt(0, 0.95, 0);
  scene.add(player.root);
  renderer.render(scene, camera);
  const url = renderer.domElement.toDataURL('image/png');
  player.root.removeFromParent();
  return url;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.textContent = text;
  return e;
}

async function main(): Promise<void> {
  await backPrintFont();
  const root = document.getElementById('teams')!;
  for (const id of await loadTeamIds()) {
    const team = await loadTeam(id);
    const kit = kitFromTeamFile(team);
    const section = el('section');
    section.className = 'team';
    const head = el('div');
    head.className = 'team-head';
    const logo = el('img');
    logo.src = logoUrl(team);
    logo.alt = `${team.name} logo`;
    head.append(logo, el('h2', plainUpper(team.name)), el('span', `${team.short} · ${team.kit.pattern}`));
    const squad = el('div');
    squad.className = 'squad';
    for (const p of team.squad) {
      const player = new BuiltPlayer(lookForSquad(p, kit, team.kit.nameOnBack));
      const card = el('div');
      card.className = 'card';
      const shots = el('div');
      shots.className = 'shots';
      for (const back of [false, true]) {
        const img = el('img');
        img.src = shot(player, back);
        img.alt = `${p.first} ${p.last}, ${back ? 'back' : 'front'}`;
        shots.append(img);
      }
      card.append(
        shots,
        el('b', plainUpper(`${p.num} ${p.first} ${p.last}`)),
        el('small', `${p.pos} · ${p.nationality}`),
      );
      squad.append(card);
      player.dispose();
    }
    section.append(head, squad);
    root.append(section);
  }
}

void main();
