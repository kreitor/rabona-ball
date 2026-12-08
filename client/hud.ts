import {
  chargeRatio,
  CONFIG,
  holdRemaining,
  humanPlayer,
  isHolding,
  humanTakingSetPiece,
  playContinuesPastTime,
  setPieceTimeLeft,
  type MatchEvent,
  type MatchState,
  type PlayerState,
  type Team,
} from '../shared';
import redCard from './images/card-red.png';
import yellowCard from './images/card-yellow.png';

const TEAMS: readonly Team[] = ['home', 'away'];
const CARD_IMAGES = { yellow: yellowCard, red: redCard };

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
 * DOM overlay matching the Figma "GAME" frame (and the scoreboard on the "PAUSE" frame). Reads sim
 * state each frame and only writes to the DOM when a displayed value changes.
 */
export class Hud {
  /** Which human this screen belongs to (state.controllers index). */
  viewer = 0;
  /** The clock and score appear twice: in the HUD and on the pause screen. */
  private readonly clocks = all('[data-bind="clock"]');
  private readonly scores: Record<Team, HTMLElement[]> = {
    home: all('[data-bind="score-home"]'),
    away: all('[data-bind="score-away"]'),
  };
  private readonly addedTime = el('#added-time');
  private readonly redCards: Record<Team, HTMLElement> = {
    home: el('[data-red-cards="home"]'),
    away: el('[data-red-cards="away"]'),
  };
  private readonly powerFills = Array.from(
    el('#power-home').querySelectorAll<HTMLElement>('.hud-power-fill'),
  );
  private readonly banner = el('#banner');
  private readonly ref = {
    root: el('#ref-zone'),
    card: el('#ref-zone .hud-ref-card'),
    image: el<HTMLImageElement>('#ref-zone .hud-ref-img'),
    number: el('#ref-zone .hud-ref-number'),
    name: el('#ref-zone .hud-ref-name'),
    /** Sim time after which the decision is taken down (null: not showing). */
    until: null as number | null,
    token: 0,
  };
  private readonly last = {
    clock: '',
    home: -1,
    away: -1,
    charge: -1,
    who: '',
    added: false,
    reds: { home: -1, away: -1 } as Record<Team, number>,
  };
  private readonly homeNumber = el('.hud-player[data-team="home"] .hud-player-number');
  private readonly homeName = el('.hud-player[data-team="home"] .hud-player-name');
  /** Resolves the display name of a player (from their model's player.json). */
  nameOf: ((state: MatchState, p: PlayerState) => Promise<string> | null) | null = null;

  /** Team abbreviations shown (the picked teams', see setTeams). */
  private readonly abbr: Record<Team, string> = {
    home: CONFIG.teams.home.abbr,
    away: CONFIG.teams.away.abbr,
  };

  constructor() {
    for (const src of Object.values(CARD_IMAGES)) new Image().src = src; // no flash on the first foul
    for (const team of TEAMS) {
      const cfg = CONFIG.teams[team];
      this.setTeam(team, cfg.abbr, cfg.color);

      const panel = el(`.hud-player[data-team="${team}"]`);
      el('.hud-player-number', panel).textContent = String(cfg.player.number);
      el('.hud-player-name', panel).textContent = cfg.player.name;
    }
  }

  /** Show these teams on the scoreboards. */
  setTeams(teams: Record<Team, { short: string; color: string }>): void {
    for (const team of TEAMS) this.setTeam(team, teams[team].short, teams[team].color);
  }

  /** The opposition's player panel (bottom right): their number, and name once known. */
  setAwayPlayer(number: number, name: Promise<string> | null): void {
    const panel = el('.hud-player[data-team="away"]');
    el('.hud-player-number', panel).textContent = String(number);
    const label = el('.hud-player-name', panel);
    label.textContent = '';
    const token = ++this.awayToken;
    name?.then((n) => {
      if (this.awayToken === token) label.textContent = n;
    });
  }
  private awayToken = 0;

  private setTeam(team: Team, abbr: string, color: string): void {
    this.abbr[team] = abbr;
    for (const name of all(`.hud-team-name[data-team="${team}"]`)) {
      (name.querySelector('.hud-team-abbr') ?? name).textContent = abbr;
      name.style.setProperty('--team-color', color);
    }
  }

  onEvent(e: MatchEvent, state: MatchState): void {
    switch (e.type) {
      case 'foul':
        if (e.stopped) this.showDecision(e, state);
        break;
      case 'goal':
        this.showBanner('GOAL!');
        break;
      case 'fulltime':
        this.showBanner('FULL TIME');
        break;
      case 'kickoff':
        this.banner.classList.remove('show');
        this.hideDecision();
        break;
    }
  }

  update(state: MatchState): void {
    const clock = formatClock(state.clock);
    if (clock !== this.last.clock) {
      this.last.clock = clock;
      for (const c of this.clocks) c.textContent = clock;
    }
    // "+1": play goes on past 00:00 for a late attack (shown from the last second).
    const added = playContinuesPastTime(state);
    if (added !== this.last.added) {
      this.last.added = added;
      this.addedTime.hidden = !added;
    }

    for (const team of TEAMS) {
      if (state.score[team] !== this.last[team]) {
        this.last[team] = state.score[team];
        for (const s of this.scores[team]) s.textContent = String(state.score[team]);
      }
      // One red marker per player sent off.
      const reds = state.players.filter((p) => p.team === team && p.sentOff).length;
      if (reds !== this.last.reds[team]) {
        this.last.reds[team] = reds;
        this.redCards[team].replaceChildren(
          ...Array.from({ length: reds }, () => document.createElement('i')),
        );
      }
    }

    // The decision stays up for the whole set piece, and a moment after it is taken.
    if (state.setPiece && this.ref.until !== null) this.ref.until = state.time + CONFIG.render.refZoneLinger;
    if (this.ref.until !== null && state.time > this.ref.until) this.hideDecision();

    // Charge fills the four segments one after another.
    const human = humanPlayer(state, Math.max(0, this.viewer));
    const who = `${state.mode}:${human.id}`;
    if (who !== this.last.who) {
      this.last.who = who;
      this.homeNumber.textContent = String(human.number);
      this.homeName.textContent = '';
      // The model's player.json has the real name; show it once loaded (if still the same player).
      this.nameOf?.(state, human)?.then((name) => {
        if (this.last.who === who) this.homeName.textContent = name;
      });
    }

    // While your keeper holds the ball, or you stand over a set piece, the bar shows the time left.
    const charge = human.shootHeld
      ? chargeRatio(human)
      : isHolding(state, human)
        ? holdRemaining(state)
        : humanTakingSetPiece(state, this.viewer)
          ? setPieceTimeLeft(state)
          : 0;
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

  /** Show the controlled player's number and name again (they may have changed). */
  refreshPlayer(): void {
    this.last.who = '';
  }

  /** A new match: forget everything shown for the old one. */
  reset(): void {
    this.banner.classList.remove('show');
    this.hideDecision();
    this.last.who = '';
  }

  /**
   * The referee's decision in the ref zone: the card shown (a second yellow shows the red), and the
   * offender's number and name. A foul without a card shows just the offender. Stays up through
   * the stoppage and a moment of the free kick.
   */
  private showDecision(e: Extract<MatchEvent, { type: 'foul' }>, state: MatchState): void {
    const offender = state.players[e.player];
    const token = ++this.ref.token;
    this.ref.card.hidden = e.card === null;
    if (e.card) this.ref.image.src = CARD_IMAGES[e.card];
    this.ref.number.textContent = String(offender.number);
    this.ref.name.textContent = this.abbr[offender.team]; // until the player's name loads
    this.nameOf?.(state, offender)?.then((name) => {
      if (this.ref.token === token) this.ref.name.textContent = name;
    });
    this.ref.root.hidden = false;
    this.ref.until = state.time + CONFIG.render.refZoneLinger; // extended while the set piece lasts
  }

  private hideDecision(): void {
    this.ref.root.hidden = true;
    this.ref.until = null;
  }

  private showBanner(text: string): void {
    this.banner.textContent = text;
    this.banner.classList.add('show');
  }
}
