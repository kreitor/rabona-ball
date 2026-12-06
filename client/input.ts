import { CONFIG, type PlayerInput } from '../shared';

const I = CONFIG.input;
const KICK_KEYS: readonly string[] = I.kickKeys;
const GAME_KEYS = new Set([
  ...KICK_KEYS,
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
]);

/**
 * Merges keyboard and the first connected gamepad (standard mapping) into a PlayerInput.
 * Screen-relative: the broadcast camera looks along -Z, so "up" on screen is -Z.
 */
export class InputManager {
  private keys = new Set<string>();
  /** Set on keydown so a press+release between two sim steps still registers as a tap. */
  private kickLatch = false;
  gamepadName: string | null = null;

  constructor(target: Window = window) {
    target.addEventListener('keydown', (e) => {
      if (!GAME_KEYS.has(e.code)) return;
      e.preventDefault();
      if (KICK_KEYS.includes(e.code) && !e.repeat) this.kickLatch = true;
      this.keys.add(e.code);
    });
    target.addEventListener('keyup', (e) => this.keys.delete(e.code));
    target.addEventListener('blur', () => this.keys.clear());
  }

  /** Read the current input for one sim step. Consumes the tap latch. */
  sample(): PlayerInput {
    let x = 0;
    let z = 0;
    const k = this.keys;
    if (k.has('KeyD') || k.has('ArrowRight')) x += 1;
    if (k.has('KeyA') || k.has('ArrowLeft')) x -= 1;
    if (k.has('KeyS') || k.has('ArrowDown')) z += 1;
    if (k.has('KeyW') || k.has('ArrowUp')) z -= 1;
    let kick = this.kickLatch || KICK_KEYS.some((code) => k.has(code));
    this.kickLatch = false;

    const pad = firstGamepad();
    this.gamepadName = pad?.id ?? null;
    if (pad) {
      const [sx, sz] = radialDeadzone(pad.axes[0] ?? 0, pad.axes[1] ?? 0, I.stickDeadzone);
      x += sx;
      z += sz;
      // D-pad (standard mapping 12..15).
      if (pad.buttons[15]?.pressed) x += 1;
      if (pad.buttons[14]?.pressed) x -= 1;
      if (pad.buttons[13]?.pressed) z += 1;
      if (pad.buttons[12]?.pressed) z -= 1;
      for (const i of I.gamepadKickButtons) {
        const b = pad.buttons[i];
        if (b && (b.pressed || b.value > I.triggerThreshold)) kick = true;
      }
    }

    const len = Math.hypot(x, z);
    if (len > 1) {
      x /= len;
      z /= len;
    }
    return { moveX: x, moveZ: z, kick };
  }
}

function firstGamepad(): Gamepad | null {
  if (!navigator.getGamepads) return null;
  for (const pad of navigator.getGamepads()) if (pad?.connected) return pad;
  return null;
}

/** Radial deadzone with rescale so output starts at 0 at the edge of the deadzone. */
function radialDeadzone(x: number, y: number, dz: number): [number, number] {
  const len = Math.hypot(x, y);
  if (len < dz) return [0, 0];
  const scaled = Math.min(1, (len - dz) / (1 - dz));
  return [(x / len) * scaled, (y / len) * scaled];
}
