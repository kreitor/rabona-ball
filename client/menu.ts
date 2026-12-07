import { CONFIG, type GameMode } from '../shared';

export interface MainMenuActions {
  /** QUICK GAME: team selection. */
  play(): void;
  /** CUSTOMIZE: the My Player screen. */
  customize(): void;
}

type View = 'home' | 'settings';

const COLUMNS = 2;
/** Confirm with Enter, Space or the pass key (X). */
const CONFIRM_KEYS = ['Enter', 'Space', ...CONFIG.input.keys.primary];
const BACK_KEYS = ['Escape', 'Backspace'];
const MOVES: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -COLUMNS, ArrowDown: COLUMNS };
/** Standard-mapping gamepad buttons. */
const PAD = { confirm: 0, back: 1, up: 12, down: 13, left: 14, right: 15 } as const;
const MODE_KEY = 'rabona-ball:mode';

/**
 * The main menu (Figma "MAIN MENU"): a 2x2 grid of items. Arrow keys / D-pad / stick move the
 * selection, Enter / Space / X / gamepad A choose, Esc / B go back. ONLINE is not available yet;
 * CUSTOMIZE opens My Player. SETTINGS holds the game mode (5v5 match or solo practice).
 */
export class MainMenu {
  private readonly root = document.getElementById('main-menu') as HTMLElement;
  private readonly panels = Array.from(this.root.querySelectorAll<HTMLElement>('.main-menu-panel'));
  private readonly modeLabel = this.root.querySelector<HTMLElement>('[data-bind="mode-label"]')!;
  private view: View = 'home';
  private selected = 0;
  private padPrev = new Set<string>();
  private open = true;
  /** Opened from elsewhere (QUICK GAME's SETTINGS): BACK from settings returns there. */
  private returnTo: (() => void) | null = null;
  mode: GameMode = loadMode();

  constructor(private readonly actions: MainMenuActions) {
    window.addEventListener('keydown', (e) => this.onKey(e), { capture: true });
    for (const item of this.root.querySelectorAll<HTMLButtonElement>('.main-menu-item')) {
      item.addEventListener('mouseenter', () => this.select(this.items().indexOf(item)));
      item.addEventListener('click', () => this.activate(item));
    }
    this.showMode();
    this.setView('home');
  }

  get isOpen(): boolean {
    return this.open;
  }

  show(): void {
    this.open = true;
    this.root.hidden = false;
    this.returnTo = null;
    this.setView('home');
  }

  /** Open straight on SETTINGS; BACK there calls `onBack` instead of showing the menu. */
  showSettings(onBack: () => void): void {
    this.show();
    this.returnTo = onBack;
    this.setView('settings');
  }

  setMode(mode: GameMode): void {
    this.mode = mode;
    saveMode(mode);
    this.showMode();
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
    if (fresh('up')) this.move(-COLUMNS);
    if (fresh('down')) this.move(COLUMNS);
    if (fresh('left')) this.move(-1);
    if (fresh('right')) this.move(1);
    if (fresh('confirm')) this.activate(this.items()[this.selected]);
    if (fresh('back')) this.goBack();
  }

  /** BACK / Esc: from settings to the menu (or wherever settings was opened from). */
  private goBack(): void {
    if (this.view === 'settings' && this.returnTo) {
      const done = this.returnTo;
      this.returnTo = null;
      this.hide();
      return done();
    }
    this.setView('home');
  }

  private onKey(e: KeyboardEvent): void {
    if (!this.open) return;
    // The menu owns the keyboard while it is up; the game and the pause menu never see these keys.
    e.preventDefault();
    e.stopImmediatePropagation();
    const step = MOVES[e.code];
    if (step !== undefined) this.move(step);
    else if (e.repeat) return;
    else if (CONFIRM_KEYS.includes(e.code)) this.activate(this.items()[this.selected]);
    else if (BACK_KEYS.includes(e.code)) this.goBack();
  }

  private activate(item: HTMLElement | undefined): void {
    if (!item || item.getAttribute('aria-disabled') === 'true') return;
    switch (item.dataset.action) {
      case 'play':
        this.actions.play();
        break;
      case 'customize':
        this.actions.customize();
        break;
      case 'settings':
        this.setView('settings');
        break;
      case 'mode':
        this.setMode(this.mode === '5v5' ? 'solo' : '5v5');
        break;
      case 'back':
        this.goBack();
        break;
    }
  }

  private showMode(): void {
    this.modeLabel.textContent = this.mode === '5v5' ? '5V5' : 'SOLO';
  }

  private setView(view: View): void {
    this.view = view;
    for (const panel of this.panels) panel.hidden = panel.dataset.view !== view;
    this.select(0);
  }

  private items(): HTMLButtonElement[] {
    const panel = this.panels.find((p) => p.dataset.view === this.view)!;
    return Array.from(panel.querySelectorAll<HTMLButtonElement>('.main-menu-item'));
  }

  /**
   * Move in the grid. The cell in that direction if it is available, otherwise the next available
   * item that way in reading order (so unavailable items never trap the selection). Stops at the ends.
   */
  private move(step: number): void {
    const items = this.items();
    const ok = (i: number) => i >= 0 && i < items.length && items[i].getAttribute('aria-disabled') !== 'true';
    const target = this.selected + step;
    if (ok(target)) return this.select(target);
    const dir = Math.sign(step);
    for (let i = this.selected + dir; i >= 0 && i < items.length; i += dir) {
      if (ok(i)) return this.select(i);
    }
  }

  private select(index: number): void {
    const items = this.items();
    if (index < 0 || items[index]?.getAttribute('aria-disabled') === 'true') return;
    this.selected = index;
    items.forEach((item, i) => item.classList.toggle('is-selected', i === index));
  }
}

function loadMode(): GameMode {
  try {
    return localStorage.getItem(MODE_KEY) === 'solo' ? 'solo' : '5v5';
  } catch {
    return '5v5';
  }
}

function saveMode(mode: GameMode): void {
  try {
    localStorage.setItem(MODE_KEY, mode);
  } catch {
    // storage unavailable (private mode etc.): the choice just isn't remembered
  }
}
