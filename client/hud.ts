import {
  chargeRatio,
  CONFIG,
  humanPlayer,
  type GameMode,
  type MatchEvent,
  type MatchState,
  type Team,
} from '../shared';

const TEAMS: readonly Team[] = ['home', 'away'];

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
 * DOM overlay matching the Figma "GAME" frame. Reads sim state each frame and
 * only writes to the DOM when a displayed value changes.
 */
export class Hud {
  private readonly clock = el('#clock');
  private readonly scores: Record<Team, HTMLElement> = {
    home: el('#score-home'),
    away: el('#score-away'),
  };
  private readonly powerFills = Array.from(
    el('#power-home').querySelectorAll<HTMLElement>('.hud-power-fill'),
  );
  private readonly banner = el('#banner');
  private readonly help = el('#help');
  private readonly last = { clock: '', home: -1, away: -1, charge: -1, number: -1 };
  private readonly homeNumber = el('.hud-player[data-team="home"] .hud-player-number');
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
      const name = el(`.hud-team-name[data-team="${team}"]`);
      name.textContent = cfg.abbr;
      name.style.setProperty('--team-color', cfg.color);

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
      case 'kick':
        this.help.classList.add('hidden'); // the player has figured out the controls
        break;
    }
  }

  update(state: MatchState): void {
    const clock = formatClock(state.clock);
    if (clock !== this.last.clock) this.clock.textContent = this.last.clock = clock;

    for (const team of TEAMS) {
      if (state.score[team] !== this.last[team]) {
        this.last[team] = state.score[team];
        this.scores[team].textContent = String(state.score[team]);
      }
    }

    // Charge fills the four segments one after another.
    const human = humanPlayer(state);
    if (human.number !== this.last.number) {
      this.last.number = human.number;
      this.homeNumber.textContent = String(human.number);
    }

    const charge = chargeRatio(human);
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
    this.last.number = -1;
  }

  private showBanner(text: string): void {
    this.banner.textContent = text;
    this.banner.classList.add('show');
  }
}
