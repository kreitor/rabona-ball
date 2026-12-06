import { BUTTONS, CONFIG, type Button, type PlayerInput } from '../shared';

const I = CONFIG.input;
const MOVE_KEYS = new Set<string>(Object.values(I.moveKeys));
const KEY_TO_BUTTON = new Map<string, Button>();
for (const b of BUTTONS) for (const code of I.keys[b]) KEY_TO_BUTTON.set(code, b);

/**
 * Merges keyboard and the first connected gamepad (standard mapping) into a PlayerInput.
 * Movement is arrow keys / left stick only, screen-relative: the broadcast camera looks
 * along -Z, so "up" on screen is -Z. Action keys are bound in CONFIG.input.
 */
export class InputManager {
  private readonly keys = new Set<string>();
  /** Set on keydown so a press+release between two sim steps still registers for one step. */
  private readonly latched = new Set<Button>();
  /** Buttons ignored until released (held while leaving a menu). */
  private readonly suppressed = new Set<Button>();

  constructor(target: Window = window) {
    target.addEventListener('keydown', (e) => {
      const button = KEY_TO_BUTTON.get(e.code);
      if (!button && !MOVE_KEYS.has(e.code)) return;
      e.preventDefault();
      if (button && !e.repeat) this.latched.add(button);
      this.keys.add(e.code);
    });
    target.addEventListener('keyup', (e) => this.keys.delete(e.code));
    target.addEventListener('blur', () => this.keys.clear());
  }

  /**
   * Ignore every button that is down right now until it is released, and drop pending taps.
   * Called when returning from a menu so the confirm press doesn't become a pass or shot.
   */
  suppressHeld(): void {
    this.latched.clear();
    const now = this.sample();
    for (const b of BUTTONS) if (now[b]) this.suppressed.add(b);
  }

  /** Read the current input for one sim step. Consumes tap latches. */
  sample(): PlayerInput {
    const k = this.keys;
    const mk = I.moveKeys;
    let x = (k.has(mk.right) ? 1 : 0) - (k.has(mk.left) ? 1 : 0);
    let z = (k.has(mk.down) ? 1 : 0) - (k.has(mk.up) ? 1 : 0);

    const input = { ...NO_BUTTONS };
    for (const b of BUTTONS) {
      input[b] = this.latched.has(b) || I.keys[b].some((code) => k.has(code));
    }
    this.latched.clear();

    const pad = firstGamepad();
    if (pad) {
      const [sx, sz] = radialDeadzone(pad.axes[0] ?? 0, pad.axes[1] ?? 0, I.stickDeadzone);
      x += sx;
      z += sz;
      // D-pad (standard mapping 12..15).
      if (pad.buttons[15]?.pressed) x += 1;
      if (pad.buttons[14]?.pressed) x -= 1;
      if (pad.buttons[13]?.pressed) z += 1;
      if (pad.buttons[12]?.pressed) z -= 1;
      for (const b of BUTTONS) {
        for (const i of I.gamepad[b]) {
          const btn = pad.buttons[i];
          if (btn && (btn.pressed || btn.value > I.triggerThreshold)) input[b] = true;
        }
      }
    }

    for (const b of BUTTONS) {
      if (!this.suppressed.has(b)) continue;
      if (input[b]) input[b] = false;
      else this.suppressed.delete(b);
    }

    const len = Math.hypot(x, z);
    if (len > 1) {
      x /= len;
      z /= len;
    }
    return { moveX: x, moveZ: z, ...input };
  }
}

const NO_BUTTONS = Object.fromEntries(BUTTONS.map((b) => [b, false])) as Record<Button, boolean>;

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
