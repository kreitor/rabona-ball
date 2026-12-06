import {
  chargeRatio,
  CONFIG,
  holdRemaining,
  humanPlayer,
  isHolding,
  type GameMode,
  type MatchEvent,
  type MatchState,
  type PlayerState,
  type Team,
} from '../shared';

const TEAMS: readonly Team[] = ['home', 'away'];

function all<T extends HTMLElement = HTMLElement>(selector: string): T[] {
  return Array.from(document.querySelectorAll<T>(selector));
}

function el<T extends HTMLElement = HTMLElement>(selector: string, root: ParentNode = document): T {
  const node = root.querySelector<T>(selector);
  if (!node) throw new Error(`HUD element missing: ${selector}`);
  return node;
}

export function formatClock(seconds: number): string {
  const s = Math.ceil(Math.max(0, seconds));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

/**
 * DOM overlay matching the Figma "GAME" frame (and the scoreboard on the "PAUSE" frame). Reads sim state each frame and
 * only writes to the DOM when a displayed value changes.
 */
export class Hud {
  /** The clock and score appear twice: in the HUD and on the pause screen. */
  private readonly clocks = all('[data-bind="clock"]');
  private readonly scores: Record<Team, HTMLElement[]> = {
    home: all('[data-bind="score-home"]'),
    away: all('[data-bind="score-away"]'),
  };
  private readonly powerFills = Array.from(
    el('#power-home').querySelectorAll<HTMLElement>('.hud-power-fill'),
  );
  private readonly banner = el('#banner');
  private readonly last = { clock: '', home: -1, away: -1, charge: -1, who: '', stoppage: false };
  private readonly homeNumber = el('.hud-player[data-team="home"] .hud-player-number');
  private readonly homeName = el('.hud-player[data-team="home"] .hud-player-name');
  /** Resolves the display name of a player (from their model's player.json). */
  nameOf: ((state: MatchState, p: PlayerState) => Promise<string> | null) | null = null;
  private readonly modeButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('.hud-mode-option'));

  constructor(onModeChange: (mode: GameMode) => void) {
    for (const button of this.modeButtons) {
      button.addEventListener('click', () => {
        onModeChange(button.dataset.mode as GameMode);
        button.blur(); // keep keyboard input going to the game
      });
    }

    for (const team of TEAMS) {
      const cfg = CONFIG.teams[team];
      for (const name of all(`.hud-team-name[data-team="${team}"]`)) {
        name.textContent = cfg.abbr;
        name.style.setProperty('--team-color', cfg.color);
      }

      const panel = el(`.hud-player[data-team="${team}"]`);
      el('.hud-player-number', panel).textContent = String(cfg.player.number);
      el('.hud-player-name', panel).textContent = cfg.player.name;
    }
  }

  onEvent(e: MatchEvent): void {
    switch (e.type) {
      case 'goal':
        this.showBanner('GOAL!');
        break;
      case 'fulltime':
        this.showBanner('FULL TIME');
        break;
      case 'kickoff':
        this.banner.classList.remove('show');
        break;
    }
  }

  update(state: MatchState): void {
    const clock = formatClock(state.clock);
    if (clock !== this.last.clock) {
      this.last.clock = clock;
      for (const c of this.clocks) c.textContent = clock;
    }
    // Final attack: 00:00 but play goes on until the attack is defended or finished.
    const stoppage = state.finalAttack !== null;
    if (stoppage !== this.last.stoppage) {
      this.last.stoppage = stoppage;
      for (const c of this.clocks) c.classList.toggle('is-stoppage', stoppage);
    }

    for (const team of TEAMS) {
      if (state.score[team] !== this.last[team]) {
        this.last[team] = state.score[team];
        for (const s of this.scores[team]) s.textContent = String(state.score[team]);
      }
    }

    // Charge fills the four segments one after another.
    const human = humanPlayer(state);
    const who = `${state.mode}:${human.id}`;
    if (who !== this.last.who) {
      this.last.who = who;
      this.homeNumber.textContent = String(human.number);
      this.homeName.textContent = state.mode === 'solo' ? CONFIG.teams.home.player.name.toUpperCase() : '';
      // The model's player.json has the real name; show it once loaded (if still the same player).
      this.nameOf?.(state, human)?.then((name) => {
        if (this.last.who === who) this.homeName.textContent = name;
      });
    }

    // While your keeper holds the ball, the bar shows the time left to release it.
    const charge = isHolding(state, human) ? holdRemaining(state) : chargeRatio(human);
    if (charge !== this.last.charge) {
      this.last.charge = charge;
      const n = this.powerFills.length;
      this.powerFills.forEach((fill, i) => {
        const amount = Math.min(1, Math.max(0, charge * n - i));
        fill.style.width = `${amount * 100}%`;
        fill.style.visibility = amount > 0 ? 'visible' : 'hidden'; // hide the 2px border at 0%
        if (i === 0) fill.classList.toggle('is-weak', amount < 1); // Figma state "weak"
      });
    }
  }

  setMode(mode: GameMode): void {
    for (const button of this.modeButtons) {
      button.setAttribute('aria-checked', String(button.dataset.mode === mode));
    }
    this.banner.classList.remove('show');
    this.last.who = '';
  }

  private showBanner(text: string): void {
    this.banner.textContent = text;
    this.banner.classList.add('show');
  }
}
