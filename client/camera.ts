import * as THREE from 'three';
import { clamp, CONFIG, type SetPiece, type Vec3 } from '../shared';

const C = CONFIG.camera;
const POV = C.pov;
const HALF_L = CONFIG.field.length / 2;

/**
 * Side-on broadcast camera on a gantry beyond the +Z touchline.
 * It pans to follow the ball with frame-rate-independent exponential smoothing,
 * partly by sliding along the gantry (truck) and partly by rotating.
 *
 * For a free kick or penalty the human takes, it swings to the shooter's point of view
 * (behind the ball, looking at the goal) and back again once the ball is kicked.
 */
export class BroadcastCamera {
  readonly camera: THREE.PerspectiveCamera;
  private readonly focus = new THREE.Vector3();
  private initialised = false;
  /** 0 = broadcast view, 1 = shooter's view. */
  private povBlend = 0;
  private readonly povPos = new THREE.Vector3();
  private readonly povLook = new THREE.Vector3();
  private readonly castPos = new THREE.Vector3();
  private readonly look = new THREE.Vector3();

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(C.fov, aspect, 0.1, 300);
  }

  resize(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  /** Snap to the target on the next update (e.g. after a kickoff reset). */
  cut(): void {
    this.initialised = false;
    this.povBlend = 0;
  }

  /** Is the shooter's view (mostly) showing? Input is then relative to it. */
  get inPov(): boolean {
    return this.povBlend > 0.5;
  }

  /**
   * `pov`: the set piece the human is taking (show their view), or null for the broadcast view.
   */
  update(ballPos: Vec3, ballVel: Vec3, dt: number, pov: SetPiece | null = null): void {
    const tx = clamp(ballPos.x + ballVel.x * C.leadTime, -C.maxPanX, C.maxPanX);
    const ty = C.lookHeight + ballPos.y * C.ballHeightFollow;
    const tz = ballPos.z * C.zFollow;

    if (!this.initialised) {
      this.focus.set(tx, ty, tz);
      this.initialised = true;
    } else {
      const k = 1 - Math.exp(-C.followSharpness * dt);
      this.focus.x += (tx - this.focus.x) * k;
      this.focus.y += (ty - this.focus.y) * k;
      this.focus.z += (tz - this.focus.z) * k;
    }
    this.castPos.set(this.focus.x * C.truckFactor, C.height, C.distance);

    if (pov) {
      // Behind the ball along the aim, a little to the right, looking at the middle of the goal.
      const rightX = -pov.aimZ;
      const rightZ = pov.aimX;
      this.povPos.set(
        pov.x - pov.aimX * POV.back + rightX * POV.side,
        POV.height,
        pov.z - pov.aimZ * POV.back + rightZ * POV.side,
      );
      this.povLook.set(Math.sign(pov.aimX || 1) * HALF_L, POV.lookHeight, 0);
    }
    const target = pov ? 1 : 0;
    this.povBlend += (target - this.povBlend) * (1 - Math.exp(-POV.blendRate * dt));
    if (Math.abs(target - this.povBlend) < 1e-3) this.povBlend = target;
    // Ease the swing so it starts and lands gently.
    const b = this.povBlend * this.povBlend * (3 - 2 * this.povBlend);

    this.camera.position.lerpVectors(this.castPos, this.povPos, b);
    this.look.lerpVectors(this.focus, this.povLook, b);
    this.camera.lookAt(this.look);
    const fov = C.fov + (POV.fov - C.fov) * b;
    if (Math.abs(this.camera.fov - fov) > 1e-3) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
  }
}
