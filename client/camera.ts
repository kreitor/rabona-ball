import * as THREE from 'three';
import { clamp, CONFIG, type Vec3 } from '../shared';

const C = CONFIG.camera;

/**
 * Side-on broadcast camera on a gantry beyond the +Z touchline.
 * It pans to follow the ball with frame-rate-independent exponential smoothing,
 * partly by sliding along the gantry (truck) and partly by rotating.
 */
export class BroadcastCamera {
  readonly camera: THREE.PerspectiveCamera;
  private readonly focus = new THREE.Vector3();
  private initialised = false;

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
  }

  update(ballPos: Vec3, ballVel: Vec3, dt: number): void {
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

    this.camera.position.set(this.focus.x * C.truckFactor, C.height, C.distance);
    this.camera.lookAt(this.focus);
  }
}
