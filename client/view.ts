import * as THREE from 'three';
import { chargeRatio, CONFIG, copyVec3, lerp, lerpAngle, vec3, type MatchState, type Vec3 } from '../shared';

const B = CONFIG.ball;
const P = CONFIG.player;
const R = CONFIG.render;

/** The subset of sim state needed to interpolate a frame. */
export interface RenderSnapshot {
  ball: Vec3;
  player: Vec3;
  facing: number;
}

export function createSnapshot(): RenderSnapshot {
  return { ball: vec3(), player: vec3(), facing: 0 };
}

export function captureSnapshot(state: MatchState, out: RenderSnapshot): RenderSnapshot {
  copyVec3(out.ball, state.ball.pos);
  copyVec3(out.player, state.player.pos);
  out.facing = state.player.facing;
  return out;
}

/** Dynamic objects: ball and player. Reads sim state, never writes it. */
export class MatchView {
  readonly ballMesh: THREE.Mesh;
  readonly player: THREE.Group;
  /** Interpolated ball position for this frame (used by the camera). */
  readonly ballRenderPos = vec3();

  private readonly chargeRing: THREE.Mesh;
  private readonly chargeMat: THREE.MeshBasicMaterial;
  private readonly lastBallPos = new THREE.Vector3();
  private readonly tmpAxis = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly chargeLow = new THREE.Color(R.chargeColorLow);
  private readonly chargeHigh = new THREE.Color(R.chargeColorHigh);

  constructor(scene: THREE.Scene) {
    this.ballMesh = new THREE.Mesh(
      new THREE.SphereGeometry(B.radius, 24, 16),
      new THREE.MeshStandardMaterial({ map: makeBallTexture(), roughness: 0.45 }),
    );
    this.ballMesh.castShadow = true;
    scene.add(this.ballMesh);

    this.player = new THREE.Group();
    const bodyMat = new THREE.MeshStandardMaterial({ color: R.playerColor, roughness: 0.6 });
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(P.radius, P.height - 2 * P.radius, 6, 16), bodyMat);
    body.position.y = P.height / 2;
    body.castShadow = true;
    this.player.add(body);

    // Facing marker on the chest (local +X is forward).
    const nose = new THREE.Mesh(
      new THREE.BoxGeometry(0.18, 0.12, 0.3),
      new THREE.MeshStandardMaterial({ color: 0xffffff }),
    );
    nose.position.set(P.radius * 0.9, P.height * 0.72, 0);
    this.player.add(nose);

    // Ground ring that fills while charging a shot.
    this.chargeMat = new THREE.MeshBasicMaterial({ color: this.chargeLow, transparent: true, opacity: 0.85 });
    this.chargeRing = new THREE.Mesh(
      new THREE.RingGeometry(P.radius + 0.12, P.radius + 0.24, 48),
      this.chargeMat,
    );
    this.chargeRing.rotation.x = -Math.PI / 2;
    this.chargeRing.position.y = 0.02;
    this.player.add(this.chargeRing);

    scene.add(this.player);
  }

  /** Place meshes between the previous and current sim states. */
  update(prev: RenderSnapshot, curr: MatchState, alpha: number): void {
    const b = this.ballRenderPos;
    b.x = lerp(prev.ball.x, curr.ball.pos.x, alpha);
    b.y = lerp(prev.ball.y, curr.ball.pos.y, alpha);
    b.z = lerp(prev.ball.z, curr.ball.pos.z, alpha);
    this.ballMesh.position.set(b.x, b.y, b.z);
    this.spinBall();

    const p = curr.player;
    this.player.position.set(lerp(prev.player.x, p.pos.x, alpha), 0, lerp(prev.player.z, p.pos.z, alpha));
    // facing angle a points along (cos a, sin a) in XZ; three's rotation.y is the opposite sense.
    this.player.rotation.y = -lerpAngle(prev.facing, p.facing, alpha);

    const charge = chargeRatio(p);
    this.chargeRing.visible = p.kickHeld;
    this.chargeRing.scale.setScalar(0.6 + 0.4 * charge);
    this.chargeMat.color.copy(this.chargeLow).lerp(this.chargeHigh, charge);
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
