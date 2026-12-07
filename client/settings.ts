import { CONFIG } from '../shared';
import backIcon from './icons/back-icon.svg';
import background from './images/quick-game-bg.png';

/** What SETTINGS holds (kept in localStorage). */
export interface GameSettings {
  mode: '5v5' | '3v3';
  fouls: boolean;
  cards: boolean;
  sound: boolean;
}

type Key = keyof GameSettings;

const ROWS: { key: Key; label: string; options: [string, GameSettings[Key]][] }[] = [
  {
    key: 'mode',
    label: 'GAME MODE',
    options: [
      ['5v5', '5v5'],
      ['3v3', '3v3'],
    ],
  },
  {
    key: 'fouls',
    label: 'FOULS',
    options: [
      ['Off', false],
      ['On', true],
    ],
  },
  {
    key: 'cards',
    label: 'cards',
    options: [
      ['Off', false],
      ['On', true],
    ],
  },
  {
    key: 'sound',
    label: 'SOUND FX',
    options: [
      ['Off', false],
      ['On', true],
    ],
  },
];

const DEFAULTS: GameSettings = { mode: '5v5', fouls: true, cards: true, sound: true };
const STORAGE_KEY = 'rabona-ball:settings';

const CONFIRM_KEYS = ['Enter', 'Space', ...CONFIG.input.keys.primary];
const BACK_KEYS = ['Escape', 'Backspace'];
const PAD = { confirm: 0, back: 1, up: 12, down: 13, left: 14, right: 15 } as const;

/**
 * SETTINGS (Figma "SETTINGS > FROM MAIN MENU" and "SETTINGS > FROM GAME"): game mode (5v5 or
 * 3v3), fouls, cards and sound effects, each a two-way switch. From the main menu and QUICK
 * GAME it sits on the stadium background; from the pause menu, on plain dark.
 *
 * Keyboard / gamepad: up and down pick a row, left and right (or Enter) switch it, Esc / B back.
 * Changes apply at once (the game mode from the next kick-off).
 */
export class SettingsScreen {
  private readonly root = document.getElementById('settings') as HTMLElement;
  values: GameSettings = load();
  private row = 0;
  private open = false;
  private onBack: (() => void) | null = null;
  private padPrev = new Set<string>();

  constructor(private readonly onChange: (values: GameSettings) => void) {
    this.root.innerHTML = markup();
    this.root.addEventListener('click', (e) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>('button');
      if (!el) return;
      if (el.dataset.action === 'back') return this.back();
      const row = ROWS.findIndex((r) => r.key === el.dataset.key);
      if (row < 0) return;
      this.row = row;
      this.set(ROWS[row].key, ROWS[row].options[Number(el.dataset.option)][1]);
    });
    window.addEventListener('keydown', (e) => this.onKey(e), { capture: true });
    this.refresh();
  }

  get isOpen(): boolean {
    return this.open;
  }

  /** Open; `from` picks the background. BACK calls `onBack`. */
  show(from: 'menu' | 'game', onBack: () => void): void {
    this.open = true;
    this.onBack = onBack;
    this.row = 0;
    this.root.dataset.from = from;
    this.root.hidden = false;
    this.refresh();
  }

  hide(): void {
    this.open = false;
    this.root.hidden = true;
  }

  /** Call once per frame. */
  pollGamepad(): void {
    const pad = navigator.getGamepads?.().find((p) => p?.connected) ?? null;
    const down = new Set<string>();
    if (pad) {
      const pressed = (i: number) => pad.buttons[i]?.pressed ?? false;
      const [x = 0, y = 0] = pad.axes;
      if (pressed(PAD.confirm)) down.add('confirm');
      if (pressed(PAD.back)) down.add('back');
      if (pressed(PAD.up) || y < -0.6) down.add('up');
      if (pressed(PAD.down) || y > 0.6) down.add('down');
      if (pressed(PAD.left) || x < -0.6) down.add('left');
      if (pressed(PAD.right) || x > 0.6) down.add('right');
    }
    const fresh = (k: string) => down.has(k) && !this.padPrev.has(k);
    this.padPrev = down;
    if (!this.open) return;
    if (fresh('up')) this.move(-1);
    if (fresh('down')) this.move(1);
    if (fresh('left')) this.pick(0);
    if (fresh('right')) this.pick(1);
    if (fresh('confirm')) this.toggle();
    if (fresh('back')) this.back();
  }

  private onKey(e: KeyboardEvent): void {
    if (!this.open) return;
    // SETTINGS owns the keyboard while it is up.
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.code === 'ArrowUp') this.move(-1);
    else if (e.code === 'ArrowDown') this.move(1);
    else if (e.code === 'ArrowLeft') this.pick(0);
    else if (e.code === 'ArrowRight') this.pick(1);
    else if (e.repeat) return;
    else if (CONFIRM_KEYS.includes(e.code)) this.toggle();
    else if (BACK_KEYS.includes(e.code)) this.back();
  }

  private move(step: number): void {
    this.row = Math.max(0, Math.min(ROWS.length - 1, this.row + step));
    this.refresh();
  }

  private pick(option: number): void {
    const r = ROWS[this.row];
    this.set(r.key, r.options[option][1]);
  }

  private toggle(): void {
    const r = ROWS[this.row];
    const now = r.options.findIndex(([, v]) => v === this.values[r.key]);
    this.pick(now === 0 ? 1 : 0);
  }

  private set(key: Key, value: GameSettings[Key]): void {
    if (this.values[key] === value) return this.refresh();
    this.values = { ...this.values, [key]: value };
    save(this.values);
    this.refresh();
    this.onChange(this.values);
  }

  private back(): void {
    const done = this.onBack;
    this.onBack = null;
    this.hide();
    done?.();
  }

  private refresh(): void {
    ROWS.forEach((r, i) => {
      const row = this.root.querySelector<HTMLElement>(`.st-row[data-key="${r.key}"]`)!;
      row.classList.toggle('is-selected', i === this.row);
      for (const b of row.querySelectorAll<HTMLButtonElement>('[data-option]')) {
        const on = r.options[Number(b.dataset.option)][1] === this.values[r.key];
        b.classList.toggle('is-on', on);
        b.setAttribute('aria-pressed', String(on));
      }
    });
  }
}

function load(): GameSettings {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Partial<GameSettings>;
    return {
      mode: raw.mode === '3v3' ? '3v3' : '5v5',
      fouls: typeof raw.fouls === 'boolean' ? raw.fouls : DEFAULTS.fouls,
      cards: typeof raw.cards === 'boolean' ? raw.cards : DEFAULTS.cards,
      sound: typeof raw.sound === 'boolean' ? raw.sound : DEFAULTS.sound,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

function save(values: GameSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(values));
  } catch {
    // storage unavailable: the settings last until the page closes
  }
}

function markup(): string {
  const rows = ROWS.map(
    (r) => `<div class="st-row" data-key="${r.key}">
      <span class="st-label">${r.label}</span>
      <div class="st-tabs" role="group" aria-label="${r.label}">${r.options
        .map(
          ([label], i) =>
            `<button type="button" data-key="${r.key}" data-option="${i}"><span>${label}</span></button>`,
        )
        .join('')}</div>
    </div>`,
  ).join('');
  return `
    <div class="st-bg"><img src="${background}" alt="" /></div>
    <div class="st-backdrop"></div>
    <div class="st-column">
      <header class="st-title">
        <button type="button" class="st-back" data-action="back" aria-label="Back"><img src="${backIcon}" width="40" height="40" alt="" /></button>
        <h1>settings</h1>
      </header>
      <div class="st-rows">${rows}</div>
    </div>`;
}
