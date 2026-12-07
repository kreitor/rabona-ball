import * as THREE from 'three';
import { CONFIG, type Team } from '../shared';
import arrowLeft from './icons/arrow-left-line.svg';
import arrowRight from './icons/arrow-right-line.svg';
import backIcon from './icons/back-icon.svg';
import brushIcon from './icons/brush-2-fill-ink.svg';
import footballIcon from './icons/football-fill-ink.svg';
import settingsIcon from './icons/settings-2-fill-ink.svg';
import thumbIcon from './icons/thumb-up-fill.svg';
import background from './images/quick-game-bg.png';
import rabonaMark from './images/rabona-mark.svg';
import { PlayerRig, type PlayerModelLibrary } from './players';
import {
  buildSlot,
  inKit,
  kitsFor,
  loadPicked,
  loadTeams,
  savePicked,
  type KitChoice,
  type MatchTeam,
} from './teams';

export interface QuickGameActions {
  /** KICK OFF with these teams (home is yours), each already in the kit it wears. */
  kickOff(teams: Record<Team, MatchTeam>): void;
  /** BACK from team selection: the main menu. */
  back(): void;
  /** SETTINGS; `onBack` returns here. */
  settings(onBack: () => void): void;
}

type View = 'teams' | 'ready' | 'kits';
const TEAMS: readonly Team[] = ['home', 'away'];
const KIT_NAMES = { home: 'HOME', away: 'AWAY' } as const;

const CONFIRM_KEYS = ['Enter', 'Space', ...CONFIG.input.keys.primary];
const BACK_KEYS = ['Escape', 'Backspace'];
const PAD = { confirm: 0, back: 1, up: 12, down: 13, left: 14, right: 15 } as const;

/** One player shown on the screen: the model, its rig, and the team and kit it was built in. */
interface Shown {
  key: string;
  root: THREE.Group;
  rig: PlayerRig | null;
  dispose?: () => void;
}

/**
 * QUICK GAME (Figma "QUICK GAME", "QUICK GAME > Teams selected" and "... > Kits").
 *
 *  - Screen 1 picks the two teams with the arrows: each team's logo on its third colour.
 *    NEXT goes to screen 2.
 *  - Screen 2: the two teams, each a player (picked at random) in front of the team's logo, with
 *    KICK OFF, SETTINGS, KITS and BACK.
 *  - KITS: each side's player full length, HOME / AWAY under them; APPLY keeps the choice.
 *    Until you choose, the away team switches to its away kit when the shirts clash.
 *
 * Keyboard: on screen 1 the arrows change the highlighted team, Enter moves from your team to the
 * opponent and then on (NEXT), Esc goes back. On screen 2 the arrows move along the menu. In KITS
 * up / down pick the side, left / right the kit, Enter applies.
 */
export class QuickGame {
  private readonly root = document.getElementById('quick-game') as HTMLElement;
  private teams: MatchTeam[] = [];
  private readonly picked: Record<Team, number> = { home: 0, away: 1 };
  /** KITS: what each side wears (null: not chosen, the clash rule decides). */
  private kits: KitChoice | null = null;
  /** KITS screen: the choice being made, kept on APPLY. */
  private draftKits: KitChoice = { home: 'home', away: 'home' };
  /** Screen 1 and KITS: the side the keyboard changes. */
  private focus: Team = 'home';
  /** Screen 2: the selected menu item. */
  private selected = 0;
  private view: View = 'teams';
  private open = false;
  /** In SETTINGS, coming back here. */
  private away = false;
  private padPrev = new Set<string>();

  // One renderer draws both players into their boxes (scissored).
  private renderer: THREE.WebGLRenderer | null = null;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(28, 1, 0.05, 50);
  private readonly shown: Partial<Record<Team, Shown>> = {};
  private readonly holders: Record<Team, THREE.Group> = { home: new THREE.Group(), away: new THREE.Group() };
  /** Which squad slot each side shows (picked at random per team). */
  private readonly showSlot: Partial<Record<Team, { team: string; slot: number }>> = {};
  private lastFrame = 0;

  constructor(
    private readonly actions: QuickGameActions,
    private readonly library: PlayerModelLibrary,
  ) {
    this.root.innerHTML = markup();
    this.root.addEventListener('click', (e) => this.onClick(e));
    for (const item of this.menuItems()) {
      item.addEventListener('mouseenter', () => this.select(this.menuItems().indexOf(item)));
    }
    window.addEventListener('keydown', (e) => this.onKey(e), { capture: true });
  }

  get isOpen(): boolean {
    return this.open;
  }

  /** Teams are being picked (this screen, or SETTINGS opened from it). */
  get isPicking(): boolean {
    return this.open || this.away;
  }

  /** The team picked on one side. */
  pickedTeam(side: Team): MatchTeam | undefined {
    return this.team(side);
  }

  /** Open on team selection. */
  show(view: View = 'teams'): void {
    this.open = true;
    this.away = false;
    this.root.hidden = false;
    this.setView(view);
    loadTeams()
      .then((teams) => {
        if (this.teams.length === 0) this.useTeams(teams);
        this.refresh();
      })
      .catch((err) => console.warn('Teams failed to load.', err));
    this.start();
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
    if (fresh('left')) this.step(-1);
    if (fresh('right')) this.step(1);
    if (fresh('up')) this.setFocus('home');
    if (fresh('down')) this.setFocus('away');
    if (fresh('confirm')) this.confirm();
    if (fresh('back')) this.back();
  }

  // ---------------------------------------------------------------- teams

  private useTeams(teams: MatchTeam[]): void {
    this.teams = teams;
    const last = loadPicked();
    const index = (id: string | undefined, fallback: number) => {
      const i = teams.findIndex((t) => t.id === id);
      return i >= 0 ? i : Math.min(fallback, teams.length - 1);
    };
    this.picked.home = index(last?.home, 0);
    this.picked.away = index(last?.away, 1);
    if (this.picked.away === this.picked.home) this.picked.away = (this.picked.home + 1) % teams.length;
  }

  /** Next or previous team on one side, skipping the one the other side has. */
  private change(side: Team, dir: number): void {
    const n = this.teams.length;
    if (n < 2) return;
    const other = this.picked[side === 'home' ? 'away' : 'home'];
    let i = this.picked[side];
    do i = (i + dir + n) % n;
    while (i === other);
    this.picked[side] = i;
    this.kits = null; // new teams: back to the automatic choice
    this.refresh();
  }

  private team(side: Team): MatchTeam | undefined {
    return this.teams[this.picked[side]];
  }

  /** What each side wears now: the KITS choice, or the clash rule. */
  private wearing(): KitChoice {
    if (this.kits) return this.kits;
    const home = this.team('home');
    const away = this.team('away');
    if (!home || !away) return { home: 'home', away: 'home' };
    return { home: 'home', away: kitsFor({ home, away }).away.kit === away.kit ? 'home' : 'away' };
  }

  /** The teams as they'll play: each in its kit. */
  private dressed(choice = this.wearing()): Record<Team, MatchTeam> | null {
    const home = this.team('home');
    const away = this.team('away');
    if (!home || !away) return null;
    return { home: inKit(home, choice.home), away: inKit(away, choice.away) };
  }

  /** Names, logos, colours, highlight and the players shown. */
  private refresh(): void {
    const dressed = this.dressed(this.view === 'kits' ? this.draftKits : undefined);
    for (const side of TEAMS) {
      const team = this.team(side);
      for (const name of this.root.querySelectorAll<HTMLElement>(`[data-name="${side}"]`)) {
        name.textContent = team?.name ?? '';
      }
      for (const logo of this.root.querySelectorAll<HTMLImageElement>(`[data-logo="${side}"]`)) {
        if (team && logo.dataset.src !== team.logo) {
          logo.dataset.src = team.logo;
          logo.src = team.logo;
        }
        logo.hidden = !team;
      }
      const panel = this.root.querySelector<HTMLElement>(`.qg-panel[data-team="${side}"]`)!;
      if (team) panel.style.background = team.panel;
      this.root
        .querySelector(`.qg-team[data-team="${side}"]`)!
        .classList.toggle('is-focused', this.view === 'teams' && this.focus === side);
      // KITS: the kit names and arrows.
      const kit = this.draftKits[side];
      this.root.querySelector(`[data-kit-name="${side}"]`)!.textContent = KIT_NAMES[kit];
      const picker = this.root.querySelector<HTMLElement>(`.qg-kit-pick[data-team="${side}"]`)!;
      picker.classList.toggle('is-focused', this.view === 'kits' && this.focus === side);
      for (const arrow of picker.querySelectorAll<HTMLElement>('[data-kit-step]')) {
        arrow.setAttribute('aria-disabled', String(!team?.awayKit));
      }
      if (this.view !== 'teams' && dressed) this.showPlayer(side, dressed[side]);
    }
    fitText(this.root.querySelector<HTMLElement>('.qg-versus')!, 420);
  }

  /** Show a player of the team (the same one while the team stays), in the kit it wears. */
  private showPlayer(side: Team, team: MatchTeam): void {
    let pick = this.showSlot[side];
    if (pick?.team !== team.id) {
      // Any outfield player (the keeper's kit is a different colour).
      pick = { team: team.id, slot: 1 + Math.floor(Math.random() * (team.slots.length - 1)) };
      this.showSlot[side] = pick;
    }
    const key = `${team.id}/${pick.slot}/${JSON.stringify(team.kit)}`;
    if (this.shown[side]?.key === key) return;
    const old = this.shown[side];
    old?.root.removeFromParent();
    old?.dispose?.();
    const holder = new THREE.Group();
    const shown: Shown = { key, root: holder, rig: null };
    this.shown[side] = shown;
    buildSlot(team, team.slots[pick.slot], false, this.library)
      .then(({ object, dispose }) => {
        if (this.shown[side] !== shown) return dispose?.();
        shown.dispose = dispose;
        holder.add(object);
        shown.rig = new PlayerRig(object);
      })
      .catch((err) => console.warn(`${team.name}: player failed to load.`, err));
    this.holders[side].add(holder);
  }

  // ---------------------------------------------------------------- input

  private onClick(e: MouseEvent): void {
    const el = (e.target as HTMLElement).closest<HTMLElement>('button');
    if (!el || el.getAttribute('aria-disabled') === 'true') return;
    const d = el.dataset;
    if (d.step) {
      this.focus = d.team as Team;
      this.change(this.focus, Number(d.step));
    } else if (d.kitStep) {
      this.focus = d.team as Team;
      this.changeKit(this.focus);
    } else if (d.action) this.act(d.action);
  }

  private act(action: string): void {
    switch (action) {
      case 'next':
        if (this.team('home') && this.team('away')) this.setView('ready');
        break;
      case 'back':
        this.back();
        break;
      case 'kickoff': {
        const dressed = this.dressed();
        if (!dressed) return;
        savePicked(this.team('home')!, this.team('away')!);
        this.hide();
        this.away = false;
        this.actions.kickOff(dressed);
        break;
      }
      case 'settings':
        this.hide();
        this.away = true;
        this.actions.settings(() => this.show('ready'));
        break;
      case 'kits':
        this.draftKits = { ...this.wearing() };
        this.setView('kits');
        break;
      case 'apply':
        this.kits = { ...this.draftKits };
        this.setView('ready');
        break;
    }
  }

  /** KITS: the other kit for a side (only teams with an away kit have a choice). */
  private changeKit(side: Team): void {
    if (!this.team(side)?.awayKit) return;
    this.draftKits[side] = this.draftKits[side] === 'home' ? 'away' : 'home';
    this.refresh();
  }

  private onKey(e: KeyboardEvent): void {
    if (!this.open) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.code === 'ArrowLeft') this.step(-1);
    else if (e.code === 'ArrowRight') this.step(1);
    else if (e.code === 'ArrowUp' || e.code === 'ArrowDown') {
      this.setFocus(e.code === 'ArrowUp' ? 'home' : 'away');
    } else if (e.repeat) return;
    else if (CONFIRM_KEYS.includes(e.code)) this.confirm();
    else if (BACK_KEYS.includes(e.code)) this.back();
  }

  private setFocus(side: Team): void {
    if (this.view === 'ready') return;
    this.focus = side;
    this.refresh();
  }

  private step(dir: number): void {
    if (this.view === 'teams') this.change(this.focus, dir);
    else if (this.view === 'kits') this.changeKit(this.focus);
    else this.select(Math.max(0, Math.min(this.menuItems().length - 1, this.selected + dir)));
  }

  private confirm(): void {
    if (this.view === 'teams') {
      if (this.focus === 'home') {
        this.focus = 'away';
        this.refresh();
      } else this.act('next');
    } else if (this.view === 'kits') this.act('apply');
    else this.menuItems()[this.selected]?.click();
  }

  private back(): void {
    if (this.view === 'kits') return this.setView('ready'); // the choice isn't kept
    if (this.view === 'ready') return this.setView('teams');
    if (this.focus === 'away') {
      this.focus = 'home';
      return this.refresh();
    }
    this.hide();
    this.actions.back();
  }

  private setView(view: View): void {
    this.view = view;
    for (const section of this.root.querySelectorAll<HTMLElement>('.qg-view')) {
      section.hidden = section.dataset.view !== view;
    }
    this.root.querySelector('.qg-title h1')!.textContent = view === 'kits' ? 'kits' : 'quick game';
    // Screen 1 has no players: the canvas stays out of the way (a cleared canvas can show black).
    this.root.querySelector<HTMLElement>('.qg-stage')!.hidden = view === 'teams';
    if (view !== 'ready') this.focus = 'home';
    if (view === 'ready') this.select(0);
    this.refresh();
  }

  private menuItems(): HTMLButtonElement[] {
    return Array.from(this.root.querySelectorAll<HTMLButtonElement>('.qg-menu .qg-item'));
  }

  private select(index: number): void {
    this.selected = index;
    this.menuItems().forEach((item, i) => item.classList.toggle('is-selected', i === index));
  }

  // ---------------------------------------------------------------- 3D

  private start(): void {
    if (!this.renderer) this.setupScene();
    this.lastFrame = performance.now();
    const frame = (now: number) => {
      if (!this.open) return;
      const dt = Math.min(0.1, (now - this.lastFrame) / 1000);
      this.lastFrame = now;
      this.render(dt);
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }

  private setupScene(): void {
    const canvas = this.root.querySelector<HTMLCanvasElement>('.qg-stage')!;
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.setScissorTest(true);
    this.renderer = renderer;
    this.scene.add(new THREE.HemisphereLight(0xdfe9ff, 0x1d3a24, 1.2));
    const sun = new THREE.DirectionalLight(0xfff4dd, 2.4);
    sun.position.set(2, 5, 5);
    this.scene.add(sun);
    const rim = new THREE.DirectionalLight(0xbfd8ff, 1.0);
    rim.position.set(-4, 3, -4);
    this.scene.add(rim, this.holders.home, this.holders.away);
  }

  /** Draw each side's player into its box: chest up in front of the logo, or full length (KITS). */
  private render(dt: number): void {
    const renderer = this.renderer!;
    const canvas = renderer.domElement;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (canvas.width !== Math.round(w * renderer.getPixelRatio())) renderer.setSize(w, h, false);
    renderer.setScissor(0, 0, w, h);
    renderer.setViewport(0, 0, w, h);
    renderer.clear();
    if (this.view === 'teams') return;
    const box = this.root.getBoundingClientRect();
    for (const side of TEAMS) {
      const shown = this.shown[side];
      shown?.rig?.update({
        speed: 0,
        travelled: 0,
        dt,
        sliding: false,
        falling: false,
        diving: false,
        charging: false,
        holding: false,
      });
      const target = this.root.querySelector<HTMLElement>(
        this.view === 'ready' ? `.qg-side[data-team="${side}"]` : `.qg-kit-side[data-team="${side}"]`,
      );
      if (!target || !shown) continue;
      const r = target.getBoundingClientRect();
      const x = r.left - box.left;
      const y = r.top - box.top;
      if (r.width <= 0 || r.height <= 0) continue;
      // Only this side's player in this box.
      this.holders.home.visible = side === 'home';
      this.holders.away.visible = side === 'away';
      this.frameCamera(side, r.width / r.height);
      renderer.setViewport(x, h - y - r.height, r.width, r.height);
      renderer.setScissor(x, h - y - r.height, r.width, r.height);
      renderer.render(this.scene, this.camera);
    }
  }

  private frameCamera(side: Team, aspect: number): void {
    const cam = this.camera;
    cam.aspect = aspect;
    const tan = Math.tan((cam.fov * Math.PI) / 360);
    if (this.view === 'ready') {
      // Design: the head a third of the way down the box, cut at the thighs; the player off
      // centre toward the middle of the screen (70% across for home, 32% for away).
      const span = 1.6;
      const across = span * aspect;
      const offset = (side === 'home' ? -0.2 : 0.18) * across;
      cam.position.set(offset, 1.55, span / 2 / tan);
      cam.lookAt(offset, 1.55, 0);
    } else {
      // KITS: full length, head near the top, feet near the bottom.
      const span = 2.15;
      cam.position.set(0, 0.93, span / 2 / tan);
      cam.lookAt(0, 0.93, 0);
    }
    cam.updateProjectionMatrix();
  }
}

/** Shrink a line of text (keeping its box) until it is no wider than `max` px. */
function fitText(el: HTMLElement, max: number): void {
  el.style.removeProperty('--qg-scale');
  const width = el.scrollWidth;
  if (width > max) el.style.setProperty('--qg-scale', String(max / width));
}

function markup(): string {
  const pick = (side: Team) => `
    <div class="qg-team" data-team="${side}">
      <div class="qg-panel" data-team="${side}"><img class="qg-panel-logo" data-logo="${side}" alt="" hidden /></div>
      <div class="qg-pick">
        <button type="button" class="hud-box hud-box--dark qg-arrow" data-team="${side}" data-step="-1" aria-label="Previous team">
          <img src="${arrowLeft}" width="40" height="40" alt="" />
        </button>
        <div class="hud-box hud-box--dark qg-name" data-name="${side}"></div>
        <button type="button" class="hud-box hud-box--dark qg-arrow" data-team="${side}" data-step="1" aria-label="Next team">
          <img src="${arrowRight}" width="40" height="40" alt="" />
        </button>
      </div>
    </div>`;
  const kitPick = (side: Team) => `
    <div class="qg-kit-pick" data-team="${side}">
      <button type="button" class="hud-box hud-box--dark qg-kit-arrow" data-team="${side}" data-kit-step="-1" aria-label="Previous kit">
        <img src="${arrowLeft}" width="40" height="40" alt="" />
      </button>
      <div class="hud-box hud-box--dark qg-kit-name" data-kit-name="${side}">HOME</div>
      <button type="button" class="hud-box hud-box--dark qg-kit-arrow" data-team="${side}" data-kit-step="1" aria-label="Next kit">
        <img src="${arrowRight}" width="40" height="40" alt="" />
      </button>
    </div>`;
  const item = (action: string, icon: string, label: string, extra = '') =>
    `<button type="button" class="hud-box qg-item${extra}" data-action="${action}"><img src="${icon}" width="40" height="40" alt="" />${label}</button>`;
  return `
    <div class="qg-bg"><img src="${background}" alt="" /></div>
    <div class="qg-backdrop"></div>
    <header class="qg-title">
      <img src="${rabonaMark}" width="95.5799" height="21.5584" alt="Rabona" />
      <h1>quick game</h1>
    </header>

    <section class="qg-view qg-teams" data-view="teams">
      ${pick('home')}
      <div class="qg-middle">
        ${item('next', footballIcon, '<span>NEXT</span>', ' qg-next')}
        <button type="button" class="qg-back" data-action="back">
          <img src="${backIcon}" width="40" height="40" alt="" /><span>BACK</span>
        </button>
      </div>
      ${pick('away')}
    </section>

    <section class="qg-view qg-ready" data-view="ready" hidden>
      <div class="qg-side" data-team="home"><img class="qg-side-logo" data-logo="home" alt="" hidden /></div>
      <div class="qg-side" data-team="away"><img class="qg-side-logo" data-logo="away" alt="" hidden /></div>
      <div class="qg-versus">
        <span class="hud-box qg-versus-name" data-name="home"></span>
        <span class="hud-box hud-box--dark qg-v">V</span>
        <span class="hud-box qg-versus-name" data-name="away"></span>
      </div>
      <div class="qg-menu">
        ${item('kickoff', footballIcon, '<span>KICK OFF</span>', ' qg-item--wide')}
        ${item('settings', settingsIcon, '<span>Settings</span>')}
        ${item('kits', brushIcon, '<span>KITS</span>')}
        <button type="button" class="hud-box hud-box--dark qg-item" data-action="back">
          <img src="${backIcon}" width="40" height="40" alt="" /><span>BACK</span>
        </button>
      </div>
    </section>

    <section class="qg-view qg-kits" data-view="kits" hidden>
      <div class="qg-kit-side" data-team="home"></div>
      <div class="qg-kit-side" data-team="away"></div>
      ${kitPick('home')}
      ${kitPick('away')}
      <button type="button" class="hud-box qg-apply" data-action="apply">
        <img src="${thumbIcon}" width="24" height="24" alt="" /><span>APPLY</span>
      </button>
    </section>

    <canvas class="qg-stage"></canvas>`;
}
