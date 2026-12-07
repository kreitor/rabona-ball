import { CONFIG, type MatchState, type Team, type TeamStats } from '../shared';

export interface PauseActions {
  resume(): void;
  restart(): void;
  /** QUIT TO MAIN MENU. */
  quit(): void;
  /** SETTINGS (BACK there reopens the pause screen). */
  settings(): void;
  /** Whether the pause screen may open now (not over the main menu). */
  canOpen(): boolean;
}

type View = 'menu' | 'stats';

const PAUSE_KEYS = ['Escape', 'KeyP'];
const UP_KEYS = ['ArrowUp'];
const DOWN_KEYS = ['ArrowDown'];
/** Confirm with Enter, Space or the pass key (X). */
const CONFIRM_KEYS = ['Enter', 'Space', ...CONFIG.input.keys.primary];

/** Standard-mapping gamepad buttons used by the menu. */
const PAD = { confirm: 0, back: 1, start: 9, up: 12, down: 13 } as const;

/**
 * The pause screen (Figma "PAUSE" frame): Esc / P / gamepad Start opens it.
 * Arrow keys, D-pad, left stick or the mouse move the white selection box.
 */
export class PauseMenu {
  private readonly root = document.getElementById('pause') as HTMLElement;
  private readonly panels = Array.from(this.root.querySelectorAll<HTMLElement>('.pause-panel'));
  private readonly statCells = Array.from(this.root.querySelectorAll<HTMLElement>('[data-stat]'));
  private view: View = 'menu';
  private selected = 0;
  private padPrev = new Set<string>();
  private open = false;

  constructor(private readonly actions: PauseActions) {
    window.addEventListener('keydown', (e) => this.onKey(e), { capture: true });
    for (const item of this.root.querySelectorAll<HTMLButtonElement>('.pause-item')) {
      item.addEventListener('mouseenter', () => this.select(this.items().indexOf(item)));
      item.addEventListener('click', () => this.activate(item));
    }
  }

  get isOpen(): boolean {
    return this.open;
  }

  show(): void {
    if (this.open || !this.actions.canOpen()) return;
    this.open = true;
    this.root.hidden = false;
    this.setView('menu');
  }

  hide(): void {
    if (!this.open) return;
    this.open = false;
    this.root.hidden = true;
  }

  /** Call once per frame (paused or not): gamepad Start toggles, and the pad drives the menu. */
  pollGamepad(): void {
    const pad = navigator.getGamepads?.().find((p) => p?.connected) ?? null;
    const down = new Set<string>();
    if (pad) {
      const pressed = (i: number) => pad.buttons[i]?.pressed ?? false;
      if (pressed(PAD.start)) down.add('start');
      if (pressed(PAD.confirm)) down.add('confirm');
      if (pressed(PAD.back)) down.add('back');
      const y = pad.axes[1] ?? 0;
      if (pressed(PAD.up) || y < -0.6) down.add('up');
      if (pressed(PAD.down) || y > 0.6) down.add('down');
    }
    const fresh = (k: string) => down.has(k) && !this.padPrev.has(k);
    this.padPrev = down;

    if (fresh('start')) return this.open ? this.actions.resume() : this.show();
    if (!this.open) return;
    if (fresh('up')) this.move(-1);
    if (fresh('down')) this.move(1);
    if (fresh('confirm')) this.activate(this.items()[this.selected]);
    if (fresh('back')) this.back();
  }

  /** Refresh the stats view while it is showing. */
  update(state: MatchState): void {
    if (!this.open || this.view !== 'stats') return;
    const total = state.stats.home.possession + state.stats.away.possession;
    for (const cell of this.statCells) {
      const [team, key] = cell.dataset.stat!.split('.') as [Team, keyof TeamStats | 'cards'];
      if (key === 'cards') {
        renderCards(cell, state.stats[team]);
        continue;
      }
      const value = state.stats[team][key];
      cell.textContent =
        key === 'possession' ? (total > 0 ? `${Math.round((value / total) * 100)}%` : '–') : String(value);
    }
  }

  private onKey(e: KeyboardEvent): void {
    if (!this.open && !this.actions.canOpen()) return;
    if (PAUSE_KEYS.includes(e.code)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.repeat) return;
      if (!this.open) this.show();
      else if (e.code === 'Escape') this.back();
      else this.actions.resume();
      return;
    }
    if (!this.open) return;
    // While paused the menu owns the keyboard; the game never sees these keys.
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.repeat && !UP_KEYS.includes(e.code) && !DOWN_KEYS.includes(e.code)) return;
    if (UP_KEYS.includes(e.code)) this.move(-1);
    else if (DOWN_KEYS.includes(e.code)) this.move(1);
    else if (CONFIRM_KEYS.includes(e.code)) this.activate(this.items()[this.selected]);
  }

  /** Esc / B: leave the stats view, or resume from the menu. */
  private back(): void {
    if (this.view === 'stats') this.setView('menu');
    else this.actions.resume();
  }

  private activate(item: HTMLElement | undefined): void {
    if (!item || item.getAttribute('aria-disabled') === 'true') return;
    switch (item.dataset.action) {
      case 'continue':
        this.actions.resume();
        break;
      case 'restart':
        this.actions.restart();
        break;
      case 'quit':
        this.actions.quit();
        break;
      case 'stats':
        this.setView('stats');
        break;
      case 'settings':
        this.actions.settings();
        break;
      case 'back':
        this.setView('menu');
        break;
    }
  }

  private setView(view: View): void {
    this.view = view;
    for (const panel of this.panels) panel.hidden = panel.dataset.view !== view;
    this.select(0);
  }

  /** Selectable items in the current view (disabled ones are skipped by keyboard/pad). */
  private items(): HTMLButtonElement[] {
    const panel = this.panels.find((p) => p.dataset.view === this.view)!;
    return Array.from(panel.querySelectorAll<HTMLButtonElement>('.pause-item'));
  }

  private move(step: number): void {
    const items = this.items();
    let i = this.selected;
    for (let n = 0; n < items.length; n++) {
      i = (i + step + items.length) % items.length;
      if (items[i].getAttribute('aria-disabled') !== 'true') break;
    }
    this.select(i);
  }

  private select(index: number): void {
    const items = this.items();
    if (index < 0 || items[index]?.getAttribute('aria-disabled') === 'true') return;
    this.selected = index;
    items.forEach((item, i) => item.classList.toggle('is-selected', i === index));
  }
}

/** "▮ 1 ▮ 0": yellow and red card counts, each after a card chip. Rebuilt only when they change. */
function renderCards(cell: HTMLElement, stats: TeamStats): void {
  const key = `${stats.yellowCards}/${stats.redCards}`;
  if (cell.dataset.shown === key) return;
  cell.dataset.shown = key;
  const parts: (Node | string)[] = [];
  for (const [colour, n] of [
    ['yellow', stats.yellowCards],
    ['red', stats.redCards],
  ] as const) {
    const chip = document.createElement('span');
    chip.className = `hud-card hud-card--${colour}`;
    parts.push(chip, String(n));
  }
  cell.replaceChildren(...parts);
}
