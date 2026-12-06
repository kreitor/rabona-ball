import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { CONFIG, type PlayerState } from '../shared';

const A = CONFIG.render.anim;
const P = CONFIG.player;

/** player.json written by the kit tool next to each model. */
interface PlayerInfo {
  forward: string;
  player: { first: string; last: string; num: number; pos: string };
}

/** kit.json: the colours painted into the model's texture. */
interface KitInfo {
  team: string;
  short: string;
  kit: { main: string; second: string; keeper: string };
}

export interface PlayerModel {
  scene: THREE.Group;
  info: PlayerInfo;
  kit: KitInfo;
  /** The same model in the keeper kit, made on first use. */
  keeperScene?: THREE.Group;
}

const BASE = `${import.meta.env.BASE_URL}assets/players/`;

/** Loads each player folder once and hands out clones. */
export class PlayerModelLibrary {
  private readonly loader = new GLTFLoader();
  private readonly cache = new Map<string, Promise<PlayerModel>>();

  load(id: string): Promise<PlayerModel> {
    let pending = this.cache.get(id);
    if (!pending) {
      pending = Promise.all([
        this.loader.loadAsync(`${BASE}${id}/player.glb`),
        fetch(`${BASE}${id}/player.json`).then((r) => r.json() as Promise<PlayerInfo>),
        fetch(`${BASE}${id}/kit.json`).then((r) => r.json() as Promise<KitInfo>),
      ]).then(([gltf, info, kit]) => {
        gltf.scene.traverse((o) => {
          if (o instanceof THREE.Mesh) {
            o.castShadow = true;
            o.receiveShadow = true;
          }
        });
        return { scene: gltf.scene, info, kit };
      });
      this.cache.set(id, pending);
    }
    return pending;
  }

  /** A new instance of the model (geometry and material shared), optionally in the keeper kit. */
  instance(model: PlayerModel, keeper: boolean): THREE.Group {
    if (!keeper) return model.scene.clone(true);
    model.keeperScene ??= recolourKit(model);
    return model.keeperScene.clone(true);
  }
}

/** Short display name for the HUD, e.g. "D. NAVARRO". */
export function displayName(info: PlayerInfo): string {
  return `${info.player.first[0]}. ${info.player.last}`.toUpperCase();
}

/**
 * Keeper kit: repaint the shirt's two kit colours (stripes) in the keeper colour, keeping the
 * texture's shading. The shirt number, skin, shorts and boots are left alone.
 */
function recolourKit(model: PlayerModel): THREE.Group {
  const scene = model.scene.clone(true);
  const main = new THREE.Color(model.kit.kit.main);
  const second = new THREE.Color(model.kit.kit.second);
  const keeper = new THREE.Color(model.kit.kit.keeper);
  const keeperDark = keeper.clone().multiplyScalar(0.82); // the second colour stays a slightly darker stripe
  const swapped = new Map<THREE.Material, THREE.Material>();

  scene.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const mat = o.material as THREE.MeshStandardMaterial;
    let copy = swapped.get(mat) as THREE.MeshStandardMaterial | undefined;
    if (!copy) {
      copy = mat.clone();
      if (mat.map?.image) copy.map = recolourTexture(mat.map, [main, keeper], [second, keeperDark]);
      swapped.set(mat, copy);
    }
    o.material = copy;
  });
  return scene;
}

function recolourTexture(
  source: THREE.Texture,
  ...swaps: [from: THREE.Color, to: THREE.Color][]
): THREE.Texture {
  const image = source.image as CanvasImageSource & { width: number; height: number };
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  const g = canvas.getContext('2d')!;
  g.drawImage(image, 0, 0);
  const data = g.getImageData(0, 0, canvas.width, canvas.height);
  const px = data.data;
  // Work in sRGB 0..255 (texture space); THREE.Color stores linear, so convert.
  const toSrgb = (c: THREE.Color) =>
    c
      .clone()
      .convertLinearToSRGB()
      .toArray()
      .map((v) => v * 255);
  const table = swaps.map(([from, to]) => ({ from: toSrgb(from), to: toSrgb(to) }));
  const TOL = 48;
  for (let i = 0; i < px.length; i += 4) {
    for (const { from, to } of table) {
      const dr = px[i] - from[0];
      const dg = px[i + 1] - from[1];
      const db = px[i + 2] - from[2];
      if (dr * dr + dg * dg + db * db > TOL * TOL) continue;
      // Keep the shading: scale the new colour by how far this pixel is from the flat kit colour.
      const shade = (px[i] + px[i + 1] + px[i + 2] + 1) / (from[0] + from[1] + from[2] + 1);
      px[i] = Math.min(255, to[0] * shade);
      px[i + 1] = Math.min(255, to[1] * shade);
      px[i + 2] = Math.min(255, to[2] * shade);
      break;
    }
  }
  g.putImageData(data, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.flipY = source.flipY;
  tex.colorSpace = source.colorSpace;
  tex.wrapS = source.wrapS;
  tex.wrapT = source.wrapT;
  tex.magFilter = source.magFilter;
  tex.minFilter = source.minFilter;
  return tex;
}

// ------------------------------------------------------------------ procedural animation

const JOINTS = [
  'Hips',
  'Spine',
  'Neck',
  'RightArm',
  'RightForeArm',
  'LeftArm',
  'LeftForeArm',
  'RightUpLeg',
  'RightLeg',
  'LeftUpLeg',
  'LeftLeg',
] as const;
type Joint = (typeof JOINTS)[number];

/** Animation inputs for one frame, read from sim state by the view. */
export interface PoseInput {
  /** Horizontal speed (m/s) from the interpolated positions. */
  speed: number;
  /** Distance travelled this frame (m). */
  travelled: number;
  dt: number;
  sliding: boolean;
  /** Knocked over by a foul. */
  falling: boolean;
  charging: boolean;
  holding: boolean;
}

/**
 * Drives a model's named joints from sim state: run cycle scaled by speed, kick swing,
 * shot wind-up, slide, falling after a foul and the keeper's hands. Rotations are about each joint's local X
 * (the rig is axis-aligned; forward is +Z, so a negative angle swings a limb forward).
 */
export class PlayerRig {
  private readonly joints = new Map<Joint, { node: THREE.Object3D; rest: THREE.Quaternion; angle: number }>();
  private phase = 0;
  private kickTimer = 0;
  private readonly q = new THREE.Quaternion();
  private static readonly X = new THREE.Vector3(1, 0, 0);

  constructor(root: THREE.Object3D) {
    for (const name of JOINTS) {
      const node = root.getObjectByName(name);
      if (node) this.joints.set(name, { node, rest: node.quaternion.clone(), angle: 0 });
    }
  }

  kick(): void {
    this.kickTimer = A.kickTime;
  }

  update(input: PoseInput): void {
    const run = Math.min(1, input.speed / P.maxSpeed);
    this.phase += input.travelled * A.stridesPerMetre * Math.PI * 2;
    const s = Math.sin(this.phase);
    const legL = -A.legSwing * run * s;
    const legR = A.legSwing * run * s;
    // Knees bend most as each leg passes under the body and swings through.
    const kneeL = run * 0.9 * Math.max(0, Math.cos(this.phase));
    const kneeR = run * 0.9 * Math.max(0, -Math.cos(this.phase));

    const target: Record<Joint, number> = {
      Hips: 0,
      Spine: A.runLean * run,
      Neck: -A.runLean * run * 0.5,
      RightArm: (legL / A.legSwing) * A.armSwing * run,
      RightForeArm: -0.35 - 0.5 * run,
      LeftArm: (legR / A.legSwing) * A.armSwing * run,
      LeftForeArm: -0.35 - 0.5 * run,
      RightUpLeg: legR,
      RightLeg: kneeR,
      LeftUpLeg: legL,
      LeftLeg: kneeL,
    };

    if (input.charging) {
      // Shot wind-up: kicking (right) leg drawn back, arms out for balance.
      target.RightUpLeg = A.kickBack;
      target.RightLeg = 1.0;
      target.LeftArm = -0.5;
    }
    if (this.kickTimer > 0) {
      this.kickTimer = Math.max(0, this.kickTimer - input.dt);
      const t = 1 - this.kickTimer / A.kickTime; // 0 → 1
      // Back-swing for the first third, then whip through.
      target.RightUpLeg =
        t < 0.33 ? A.kickBack : A.kickBack - (A.kickBack + A.kickThrough) * ((t - 0.33) / 0.67);
      target.RightLeg = t < 0.33 ? 1.1 : 1.1 * (1 - (t - 0.33) / 0.67);
      target.LeftArm = -0.6;
      target.RightArm = 0.4;
    }
    if (input.sliding) {
      // The whole body is tipped back by the view; legs reach forward, one tucked.
      target.RightUpLeg = -0.35;
      target.RightLeg = 0.1;
      target.LeftUpLeg = 0.15;
      target.LeftLeg = 1.2;
      target.Spine = 0.3;
      target.LeftArm = 0.6;
      target.RightArm = 0.6;
    }
    if (input.falling) {
      // Going down: arms thrown out to break the fall, knees buckled.
      target.RightArm = -1.6;
      target.LeftArm = -1.3;
      target.RightForeArm = -0.2;
      target.LeftForeArm = -0.4;
      target.RightUpLeg = -0.3;
      target.LeftUpLeg = 0.2;
      target.RightLeg = 0.6;
      target.LeftLeg = 0.9;
      target.Spine = 0.2;
    }
    if (input.holding) {
      // Keeper with the ball in hand: arms forward, cradling it at chest height.
      target.RightArm = -1.35;
      target.LeftArm = -1.35;
      target.RightForeArm = -0.45;
      target.LeftForeArm = -0.45;
    }

    const k = 1 - Math.exp(-A.blend * input.dt);
    const kickBlend = this.kickTimer > 0 ? 1 : k; // a kick is too fast to smooth
    for (const [name, j] of this.joints) {
      const blend = name === 'RightUpLeg' || name === 'RightLeg' ? kickBlend : k;
      j.angle += (target[name] - j.angle) * blend;
      j.node.quaternion.copy(j.rest).multiply(this.q.setFromAxisAngle(PlayerRig.X, j.angle));
    }
  }
}

/** Which model folder (if any) this player uses. */
export function modelFor(mode: 'solo' | '5v5', p: PlayerState): string | null {
  const team = CONFIG.teams[p.team];
  if (mode === 'solo') return team.player.model;
  const slot = p.team === 'home' ? p.id : p.id - CONFIG.formation.length;
  return team.models[slot] ?? null;
}
