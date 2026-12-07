import { CONFIG, startSetPiece, type GameMode, type MatchState, type Team } from '../shared';

/**
 * Admin mode: a debug panel for free roam and set pieces. On with `?admin` in the address (or
 * always under `npm run dev`); the backquote key (`) shows and hides it.
 *
 *  - Free roam: start a match straight away (solo, 3v3 or 5v5), skipping the menus, with the
 *    clock stopped.
 *  - Set pieces: a penalty or free kick for either team, from the usual spots or where the ball is.
 *  - Clock: stop or run it; restart from kick-off; put the ball at your player's feet.
 *
 * It changes the match state between sim steps (client side only).
 */
export interface AdminActions {
  /** The match now running. */
  state(): MatchState;
  /** Start a fresh match in this mode, menus closed. */
  start(mode: GameMode): void;
  /** Back to kick-off positions. */
  kickoff(): void;
}

const F = CONFIG.field;
const HALF_L = F.length / 2;
/** Free-kick spots, in metres from the goal being attacked (x) and across (z). */
const FREE_KICKS: { label: string; out: number; z: number }[] = [
  { label: 'Edge of box', out: F.penaltyArea.depth + 2, z: 0 },
  { label: '10 m, left', out: 10, z: -4 },
  { label: '10 m, right', out: 10, z: 4 },
  { label: 'Long range', out: 15, z: 0 },
];

export class AdminPanel {
  readonly enabled = new URLSearchParams(location.search).has('admin') || import.meta.env.DEV;
  /** The clock is held where it was (free roam starts with it stopped). */
  freezeClock = false;
  private frozenAt = 0;
  private readonly root = document.createElement('div');
  private team: Team = 'home';

  constructor(private readonly actions: AdminActions) {
    if (!this.enabled) return;
    this.root.className = 'admin';
    this.root.hidden = true;
    this.root.innerHTML = markup();
    document.body.append(this.root);
    // Mouse only: keep the focus off the buttons so Space / Enter stay with the game.
    this.root.addEventListener('mousedown', (e) => e.preventDefault());
    this.root.addEventListener('click', (e) => {
      const el = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
      if (el) this.act(el.dataset);
    });
    window.addEventListener('keydown', (e) => {
      if (e.code !== 'Backquote' || e.repeat) return;
      e.preventDefault();
      this.root.hidden = !this.root.hidden;
    });
    this.refresh();
  }

  /** Call after each sim step: holds the clock while it's stopped. */
  afterStep(state: MatchState): void {
    if (this.freezeClock) state.clock = this.frozenAt;
  }

  private act(d: DOMStringMap): void {
    const s = this.actions.state();
    switch (d.action) {
      case 'roam':
        this.actions.start(d.mode as GameMode);
        this.setFreeze(true);
        break;
      case 'team':
        this.team = d.team as Team;
        break;
      case 'penalty':
      case 'free-kick': {
        const state = this.needTeams(s);
        const sign = this.team === 'home' ? 1 : -1;
        if (d.action === 'penalty') startSetPiece(state, 'penalty', this.team);
        else if (d.spot === 'ball')
          startSetPiece(state, 'freeKick', this.team, state.ball.pos.x, state.ball.pos.z);
        else {
          const spot = FREE_KICKS[Number(d.spot)];
          startSetPiece(state, 'freeKick', this.team, sign * (HALF_L - spot.out), sign * spot.z);
        }
        break;
      }
      case 'clock':
        this.setFreeze(!this.freezeClock);
        break;
      case 'kickoff':
        this.actions.kickoff();
        break;
      case 'ball': {
        const me = s.players[s.controlled];
        if (!me || s.phase !== 'play') break;
        const r = CONFIG.player.radius + CONFIG.ball.radius + 0.05;
        s.ball.pos.x = me.pos.x + Math.cos(me.facing) * r;
        s.ball.pos.y = CONFIG.ball.radius;
        s.ball.pos.z = me.pos.z + Math.sin(me.facing) * r;
        s.ball.vel.x = s.ball.vel.y = s.ball.vel.z = 0;
        break;
      }
    }
    this.refresh();
  }

  /** Set pieces need two teams: from solo, switch to a 5v5 free roam first. */
  private needTeams(s: MatchState): MatchState {
    if (s.mode !== 'solo') return s;
    this.actions.start('5v5');
    this.setFreeze(true);
    return this.actions.state();
  }

  private setFreeze(on: boolean): void {
    this.freezeClock = on;
    this.frozenAt = this.actions.state().clock;
  }

  private refresh(): void {
    for (const b of this.root.querySelectorAll<HTMLElement>('[data-team]')) {
      b.classList.toggle('is-on', b.dataset.team === this.team);
    }
    this.root.querySelector('[data-action="clock"]')!.textContent = this.freezeClock
      ? 'Clock: stopped'
      : 'Clock: running';
  }
}

function markup(): string {
  const button = (attrs: string, label: string) => `<button type="button" ${attrs}>${label}</button>`;
  return `
    <header><b>Admin</b><small>\` to hide</small></header>
    <section>
      <h2>Free roam</h2>
      <div class="admin-row">
        ${button('data-action="roam" data-mode="solo"', 'Solo')}
        ${button('data-action="roam" data-mode="3v3"', '3v3')}
        ${button('data-action="roam" data-mode="5v5"', '5v5')}
      </div>
    </section>
    <section>
      <h2>Set pieces for</h2>
      <div class="admin-row">
        ${button('data-action="team" data-team="home"', 'Home')}
        ${button('data-action="team" data-team="away"', 'Away')}
      </div>
      <div class="admin-col">
        ${button('data-action="penalty"', 'Penalty')}
        ${FREE_KICKS.map((f, i) => button(`data-action="free-kick" data-spot="${i}"`, `Free kick: ${f.label}`)).join('')}
        ${button('data-action="free-kick" data-spot="ball"', 'Free kick: where the ball is')}
      </div>
    </section>
    <section>
      <h2>Match</h2>
      <div class="admin-col">
        ${button('data-action="clock"', 'Clock')}
        ${button('data-action="kickoff"', 'Reset to kick-off')}
        ${button('data-action="ball"', 'Ball to my feet')}
      </div>
    </section>`;
}
