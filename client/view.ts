import * as THREE from 'three';
import {
  chargeRatio,
  CONFIG,
  copyVec3,
  humanPlayer,
  isSliding,
  lerp,
  lerpAngle,
  vec3,
  type MatchState,
  type PlayerState,
  type Vec3,
} from '../shared';

const B = CONFIG.ball;
const P = CONFIG.player;
const R = CONFIG.render;

/** The subset of sim state needed to interpolate a frame. */
export interface RenderSnapshot {
  ball: Vec3;
  players: { pos: Vec3; facing: number }[];
}

export function createSnapshot(): RenderSnapshot {
  return { ball: vec3(), players: [] };
}

export function captureSnapshot(state: MatchState, out: RenderSnapshot): RenderSnapshot {
  copyVec3(out.ball, state.ball.pos);
  out.players.length = state.players.length;
  state.players.forEach((p, i) => {
    const snap = (out.players[i] ??= { pos: vec3(), facing: 0 });
    copyVec3(snap.pos, p.pos);
    snap.facing = p.facing;
  });
  return out;
}

/** One player's meshes. The body pivots at the feet so a sliding tackle can tip it onto the ground. */
class PlayerView {
  readonly root = new THREE.Group();
  readonly body = new THREE.Group();

  constructor(p: PlayerState, geometry: THREE.CapsuleGeometry, noseGeometry: THREE.BoxGeometry) {
    const team = CONFIG.teams[p.team];
    const color = p.role === 'keeper' ? team.keeperColor : team.color;
    const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color, roughness: 0.6 }));
    mesh.position.y = P.height / 2;
    mesh.castShadow = true;
    this.body.add(mesh);

    // Facing marker on the chest (local +X is forward).
    const nose = new THREE.Mesh(noseGeometry, new THREE.MeshStandardMaterial({ color: 0xffffff }));
    nose.position.set(P.radius * 0.9, P.height * 0.72, 0);
    this.body.add(nose);
    this.root.add(this.body);
  }

  dispose(): void {
    this.root.traverse((o) => {
      if (o instanceof THREE.Mesh) (o.material as THREE.Material).dispose();
    });
    this.root.removeFromParent();
  }
}

/** Dynamic objects: ball and players. Reads sim state, never writes it. */
export class MatchView {
  readonly ballMesh: THREE.Mesh;
  /** Interpolated ball position for this frame (used by the camera). */
  readonly ballRenderPos = vec3();

  private players: PlayerView[] = [];
  private playersFor: MatchState | null = null;
  private readonly capsule = new THREE.CapsuleGeometry(P.radius, P.height - 2 * P.radius, 6, 16);
  private readonly noseGeometry = new THREE.BoxGeometry(0.18, 0.12, 0.3);
  /** Marker over the human-controlled player, and their shot-charge ring. */
  private readonly marker: THREE.Group;
  private readonly chargeRing: THREE.Mesh;
  private readonly chargeMat: THREE.MeshBasicMaterial;
  private readonly lastBallPos = new THREE.Vector3();
  private readonly tmpAxis = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly chargeLow = new THREE.Color(R.chargeColorLow);
  private readonly chargeHigh = new THREE.Color(R.chargeColorHigh);

  constructor(private readonly scene: THREE.Scene) {
    this.ballMesh = new THREE.Mesh(
      new THREE.SphereGeometry(B.radius, 24, 16),
      new THREE.MeshStandardMaterial({ map: makeBallTexture(), roughness: 0.45 }),
    );
    this.ballMesh.castShadow = true;
    scene.add(this.ballMesh);

    this.marker = new THREE.Group();
    const arrow = new THREE.Mesh(
      new THREE.ConeGeometry(0.16, 0.3, 4),
      new THREE.MeshBasicMaterial({ color: R.controlMarkerColor }),
    );
    arrow.rotation.x = Math.PI; // point down
    arrow.position.y = P.height + 0.45;
    this.marker.add(arrow);

    this.chargeMat = new THREE.MeshBasicMaterial({ color: this.chargeLow, transparent: true, opacity: 0.85 });
    this.chargeRing = new THREE.Mesh(
      new THREE.RingGeometry(P.radius + 0.12, P.radius + 0.24, 48),
      this.chargeMat,
    );
    this.chargeRing.rotation.x = -Math.PI / 2;
    this.chargeRing.position.y = 0.02;
    this.marker.add(this.chargeRing);
    scene.add(this.marker);
  }

  /** Place meshes between the previous and current sim states. */
  update(prev: RenderSnapshot, curr: MatchState, alpha: number): void {
    this.syncPlayers(curr);

    const b = this.ballRenderPos;
    b.x = lerp(prev.ball.x, curr.ball.pos.x, alpha);
    b.y = lerp(prev.ball.y, curr.ball.pos.y, alpha);
    b.z = lerp(prev.ball.z, curr.ball.pos.z, alpha);
    this.ballMesh.position.set(b.x, b.y, b.z);
    this.spinBall();

    curr.players.forEach((p, i) => {
      const view = this.players[i];
      const from = prev.players[i] ?? { pos: p.pos, facing: p.facing };
      view.root.position.set(lerp(from.pos.x, p.pos.x, alpha), 0, lerp(from.pos.z, p.pos.z, alpha));
      // facing angle a points along (cos a, sin a) in XZ; three's rotation.y is the opposite sense.
      view.root.rotation.y = -lerpAngle(from.facing, p.facing, alpha);
      // Sliding: lie back feet-first (local +X is forward, so tip about +Z).
      const lean = isSliding(p) ? R.slideLean : 0;
      view.body.rotation.z += (lean - view.body.rotation.z) * 0.35;
    });

    const human = humanPlayer(curr);
    this.marker.position.copy(this.players[human.id].root.position);
    const charge = chargeRatio(human);
    this.chargeRing.visible = human.shootHeld;
    this.chargeRing.scale.setScalar(0.6 + 0.4 * charge);
    this.chargeMat.color.copy(this.chargeLow).lerp(this.chargeHigh, charge);
  }

  /** (Re)build player meshes when the match (and so the squad) changes. */
  private syncPlayers(state: MatchState): void {
    if (this.playersFor === state) return;
    for (const v of this.players) v.dispose();
    this.players = state.players.map((p) => {
      const view = new PlayerView(p, this.capsule, this.noseGeometry);
      this.scene.add(view.root);
      return view;
    });
    this.playersFor = state;
  }

  /** Visual roll: rotate by distance travelled about the axis perpendicular to motion. */
  private spinBall(): void {
    const pos = this.ballMesh.position;
    const dx = pos.x - this.lastBallPos.x;
    const dz = pos.z - this.lastBallPos.z;
    const dist = Math.hypot(dx, dz);
    if (dist > 1e-5 && dist < 2) {
      this.tmpAxis.set(dz, 0, -dx).divideScalar(dist);
      this.tmpQuat.setFromAxisAngle(this.tmpAxis, dist / B.radius);
      this.ballMesh.quaternion.premultiply(this.tmpQuat);
    }
    this.lastBallPos.copy(pos);
  }
}

function makeBallTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const g = c.getContext('2d')!;
  const n = 8;
  const w = c.width / n;
  const h = c.height / 4;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < 4; j++) {
      g.fillStyle = (i + j) % 2 ? R.ballColorA : R.ballColorB;
      g.fillRect(i * w, j * h, w, h);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
