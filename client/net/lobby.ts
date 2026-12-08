/**
 * ONLINE screens. First: your nickname, then host a room or join one by code (a room link fills
 * the code in). Then the lobby, laid out like QUICK GAME's team selection: the two teams (logo on
 * the team colour, ◂ name ▸) with who plays for each, and in the middle the room code, the mode,
 * READY / START MATCH and LEAVE. Starting the match hands over to client/main.ts.
 */
import type { MatchRules, Team } from '../../shared';
import backIcon from '../icons/back-icon.svg';
import footballIcon from '../icons/football-fill-ink.svg';
import rabonaMark from '../images/rabona-mark.svg';
import arrowLeft from '../icons/arrow-left-line.svg';
import arrowRight from '../icons/arrow-right-line.svg';
import background from '../images/quick-game-bg.png';
import { plainUpper, type MyPlayer } from '../player';
import { loadTeams, type MatchTeam } from '../teams';
import { GuestSession } from './guest';
import { HostSession, sideCapacity } from './host';
import { localTransport } from './local';
import { normalizeCode, peerTransport } from './peer';
import type { GuestMessage, HostMessage, LobbyPlayer, MatchSetup, OnlineMode } from './protocol';

export interface OnlineActions {
  /** BACK from the first screen. */
  back(): void;
  /** The host pressed START: run the match. */
  hostStart(session: HostSession, setup: MatchSetup): void;
  /** The host started: follow the match. */
  guestStart(session: GuestSession, setup: MatchSetup): void;
  /** The match a guest was following is over (the host left, or we were turned away). */
  guestEnded(reason: string): void;
  myPlayer(): MyPlayer | null;
  rules(): MatchRules;
}

const ID_KEY = 'rabona-ball:net-id';
const NICK_KEY = 'rabona-ball:nickname';
const NICK_MAX = 16;

function loadNickname(): string {
  try {
    return localStorage.getItem(NICK_KEY) ?? '';
  } catch {
    return '';
  }
}

function saveNickname(nick: string): void {
  try {
    localStorage.setItem(NICK_KEY, nick);
  } catch {
    // storage unavailable: asked again next time
  }
}

/** ?net=local: tabs of this browser only (BroadcastChannel), for testing; otherwise PeerJS. */
const LOCAL = new URLSearchParams(location.search).get('net') === 'local';
const transport = LOCAL ? localTransport : peerTransport;

/** Who we are online: stable for this tab (a reload rejoins as the same player). */
function myId(): string {
  try {
    const old = sessionStorage.getItem(ID_KEY);
    if (old) return old;
    const id = crypto.randomUUID();
    sessionStorage.setItem(ID_KEY, id);
    return id;
  } catch {
    return crypto.randomUUID();
  }
}

const esc = (t: string) =>
  t.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export class OnlineScreen {
  private readonly root = document.getElementById('online') as HTMLElement;
  private open = false;
  private host: HostSession | null = null;
  private guest: GuestSession | null = null;
  private teams: MatchTeam[] = [];
  private status = '';
  private busy = false;
  private readonly id = myId();
  /** What's typed on the first screen (kept across re-renders). */
  private nickname = loadNickname();
  private code = '';

  constructor(private readonly actions: OnlineActions) {
    this.root.addEventListener('click', (e) => this.onClick(e));
    this.root.addEventListener('input', (e) => {
      const input = e.target as HTMLInputElement;
      if (input.name === 'nick') this.nickname = input.value.slice(0, NICK_MAX);
      if (input.name === 'code') this.code = input.value;
    });
    this.root.addEventListener('submit', (e) => {
      e.preventDefault();
      void this.join(this.code);
    });
    // While open, the keyboard is the screen's (typing a code must not pass or shoot).
    window.addEventListener(
      'keydown',
      (e) => {
        if (!this.open) return;
        e.stopImmediatePropagation();
        if (e.key === 'Escape') this.leave();
      },
      { capture: true },
    );
    void loadTeams().then((t) => {
      this.teams = t;
      if (this.open) this.render();
    });
  }

  get isOpen(): boolean {
    return this.open;
  }

  /** The first screen; a ?room= link fills the code in (you confirm your nickname, then JOIN). */
  show(code?: string): void {
    this.open = true;
    this.root.hidden = false;
    this.status = code ? 'Choose a nickname, then join.' : '';
    if (code) this.code = normalizeCode(code);
    this.render();
  }

  hide(): void {
    this.open = false;
    this.root.hidden = true;
  }

  /** The match was left from the pause screen (the session is already closed): start over. */
  forget(): void {
    this.host = null;
    this.guest = null;
    this.status = '';
  }

  /** A guest's match ended (host gone, or turned away): drop the session, show why. */
  endGuest(reason: string): void {
    this.guest = null;
    this.status = reason;
    this.open = true;
    this.root.hidden = false;
    this.render();
  }

  // ---------------------------------------------------------------- host / join

  private me() {
    return { id: this.id, name: plainUpper(this.nickname.trim()), myPlayer: this.actions.myPlayer() };
  }

  /** A nickname is needed to host or join; it's remembered for next time. */
  private nicknameOk(): boolean {
    const nick = this.nickname.trim();
    if (!nick) {
      this.status = 'Choose a nickname first.';
      this.render();
      this.root.querySelector<HTMLInputElement>('[name="nick"]')?.focus();
      return false;
    }
    saveNickname(nick);
    return true;
  }

  private async startHost(): Promise<void> {
    if (this.busy || !this.nicknameOk()) return;
    this.busy = true;
    this.status = 'Opening a room…';
    this.render();
    try {
      const teams = this.teams.length ? this.teams : await loadTeams();
      const room = await transport.host<GuestMessage, HostMessage>();
      this.host = new HostSession(room, this.me(), { home: teams[0].id, away: teams[1].id });
      this.host.onChange = () => {
        if (this.open) this.render();
      };
      room.onError((m) => {
        this.status = `Connection trouble: ${m}`;
        if (this.open) this.render();
      });
      this.status = '';
    } catch (err) {
      this.status = `Could not open a room: ${String((err as Error).message ?? err)}`;
    }
    this.busy = false;
    this.render();
  }

  private async join(raw: string): Promise<void> {
    const code = normalizeCode(raw);
    if (this.busy || !this.nicknameOk()) return;
    if (code.length < 4) {
      this.status = 'Type the room code (5 letters and numbers).';
      return this.render();
    }
    this.busy = true;
    this.status = `Joining ${code}…`;
    this.render();
    try {
      const link = await transport.join<HostMessage, GuestMessage>(code);
      const guest = new GuestSession(link, this.me());
      this.guest = guest;
      guest.onLobby = () => {
        if (this.open) this.render();
      };
      guest.onStart = (setup) => {
        this.hide();
        this.actions.guestStart(guest, setup);
      };
      guest.onEnd = (reason) => {
        if (this.guest !== guest) return;
        this.actions.guestEnded(reason);
      };
      history.replaceState(null, '', `?room=${code}${LOCAL ? '&net=local' : ''}`);
      this.status = '';
    } catch (err) {
      this.status = String((err as Error).message ?? err);
    }
    this.busy = false;
    this.render();
  }

  /** Leave the room (or the first screen). */
  private leave(): void {
    if (this.host) {
      this.host.end('The host closed the room.');
      this.host = null;
    } else if (this.guest) {
      const g = this.guest;
      this.guest = null;
      g.leave();
    } else {
      this.hide();
      this.actions.back();
      return;
    }
    history.replaceState(null, '', location.pathname);
    this.status = '';
    this.render();
  }

  // ---------------------------------------------------------------- input

  private onClick(e: MouseEvent): void {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-action]');
    if (!el || el.getAttribute('aria-disabled') === 'true' || (el as HTMLButtonElement).disabled) return;
    const d = el.dataset;
    const lobby = this.host?.lobby ?? this.guest?.lobby;
    switch (d.action) {
      case 'back':
        return this.leave();
      case 'host':
        return void this.startHost();
      case 'copy': {
        const link = this.roomLink();
        void navigator.clipboard?.writeText(link).then(
          () => this.flash('Link copied'),
          () => this.flash(link),
        );
        return;
      }
      case 'mode':
        this.host?.setMode(d.mode as OnlineMode);
        return;
      case 'team': {
        if (!lobby) return;
        const side = d.side as Team;
        const ids = this.teams.map((t) => t.id);
        const other = lobby.teams[side === 'home' ? 'away' : 'home'];
        let i = ids.indexOf(lobby.teams[side]);
        do i = (i + Number(d.step) + ids.length) % ids.length;
        while (ids[i] === other && ids.length > 1);
        if (this.host) this.host.setTeam(side, ids[i]);
        else this.guest?.pickTeam(side, ids[i]);
        return;
      }
      case 'side': {
        const meIn = lobby?.players.find((p) => p.id === (this.guest?.id ?? this.id));
        if (meIn?.side === d.side) return;
        if (this.host) this.host.setSide(this.id, d.side as Team);
        else this.guest?.setSide(d.side as Team);
        return;
      }
      case 'ready': {
        const meIn = lobby?.players.find((p) => p.id === (this.guest?.id ?? this.id));
        this.guest?.setReady(!meIn?.ready);
        return;
      }
      case 'start': {
        if (!this.host?.canStart) return;
        const setup = this.host.start(this.actions.rules());
        this.hide();
        this.actions.hostStart(this.host, setup);
        return;
      }
    }
  }

  private flash(text: string): void {
    this.status = text;
    this.render();
  }

  private roomLink(): string {
    const code = this.host?.code ?? '';
    return `${location.origin}${location.pathname}?room=${code}${LOCAL ? '&net=local' : ''}`;
  }

  // ---------------------------------------------------------------- markup

  private render(): void {
    const lobby = this.host?.lobby ?? this.guest?.lobby ?? null;
    if (lobby) {
      // The lobby: QUICK GAME's team selection layout.
      this.root.className = 'quick-game online';
      this.root.innerHTML = this.lobbyMarkup();
      return;
    }
    this.root.className = 'settings online';
    this.root.dataset.from = 'menu';
    const connecting = this.host || this.guest;
    this.root.innerHTML = `
      <div class="st-bg"><img src="${background}" alt="" /></div>
      <div class="st-backdrop"></div>
      <div class="on-column">
        <header class="st-title">
          <button type="button" class="st-back" data-action="back" aria-label="Back"><img src="${backIcon}" width="40" height="40" alt="" /></button>
          <h1>online</h1>
        </header>
        ${connecting ? '<p class="on-note">Connecting…</p>' : this.entryMarkup()}
        <p class="on-status" role="status">${esc(this.status)}</p>
      </div>`;
  }

  private entryMarkup(): string {
    const off = this.busy ? ' disabled' : '';
    return `
      <section class="on-card">
        <h2>Your nickname</h2>
        <input name="nick" class="on-input" maxlength="${NICK_MAX}" placeholder="NICKNAME" value="${esc(this.nickname)}" autocomplete="nickname" spellcheck="false" aria-label="Nickname" />
      </section>
      <section class="on-card">
        <h2>Host a game</h2>
        <p class="on-note">Free, browser to browser: your browser runs the match. Share the code or link with up to five friends.</p>
        <button type="button" class="hud-box on-cta" data-action="host"${off}><span>Host</span></button>
      </section>
      <section class="on-card">
        <h2>Join a game</h2>
        <form class="on-join">
          <input name="code" class="on-input" maxlength="8" placeholder="ROOM CODE" value="${esc(this.code)}" autocomplete="off" spellcheck="false" aria-label="Room code" />
          <button type="submit" class="hud-box on-cta"${off}><span>Join</span></button>
        </form>
      </section>`;
  }

  private lobbyMarkup(): string {
    const lobby = (this.host?.lobby ?? this.guest!.lobby)!;
    const isHost = this.host !== null;
    const meId = this.guest?.id ?? this.id;
    const me = lobby.players.find((p) => p.id === meId);
    const cap = sideCapacity(lobby.mode);
    const teamOf = (side: Team) => this.teams.find((t) => t.id === lobby.teams[side]);
    const mayPick = (side: Team) =>
      isHost || lobby.players.find((p) => p.side === side && p.connected)?.id === meId;
    const row = (p: LobbyPlayer) => `
      <li class="on-roster-row${p.connected ? '' : ' is-gone'}${p.id === meId ? ' is-me' : ''}">
        <span class="on-roster-name">${esc(p.name)}${p.host ? ' <b>host</b>' : ''}</span>
        <span class="on-roster-ping">${p.host ? '' : p.ping < 0 ? '…' : `${p.ping} ms`}</span>
        <span class="on-roster-ready">${!p.connected ? 'Dropped' : p.ready ? '✓' : ''}</span>
      </li>`;
    const side = (s: Team) => {
      const team = teamOf(s);
      const on = lobby.players.filter((p) => p.side === s);
      const full = on.length >= cap;
      const canJoin = me?.side !== s && !full && !lobby.started;
      const arrows = mayPick(s) && !lobby.started;
      const arrow = (step: number, icon: string, label: string) =>
        `<button type="button" class="hud-box hud-box--dark qg-arrow" data-action="team" data-side="${s}" data-step="${step}" aria-label="${label}"${arrows ? '' : ' disabled'}><img src="${icon}" width="40" height="40" alt="" /></button>`;
      return `
        <div class="qg-team${me?.side === s ? ' is-focused' : ''}" data-team="${s}">
          <div class="qg-panel on-panel${canJoin ? ' can-join' : ''}" ${canJoin ? `data-action="side" data-side="${s}" role="button" tabindex="0"` : ''} style="background:${team?.panel ?? '#202a35'}">
            ${team ? `<img class="qg-panel-logo" src="${team.logo}" alt="" />` : ''}
            <div class="on-roster">
              <span class="on-roster-title">${s === 'home' ? 'Home' : 'Away'} · ${on.length}/${cap}</span>
              <ul>${on.map(row).join('')}</ul>
              ${canJoin ? '<span class="on-roster-join">Click to play for this side</span>' : full && me?.side !== s ? '<span class="on-roster-join">Full</span>' : ''}
            </div>
          </div>
          <div class="qg-pick">
            ${arrow(-1, arrowLeft, 'Previous team')}
            <div class="hud-box hud-box--dark qg-name">${esc(plainUpper(team?.name ?? lobby.teams[s]))}</div>
            ${arrow(1, arrowRight, 'Next team')}
          </div>
        </div>`;
    };
    const modes = (['3v3', '5v5'] as OnlineMode[])
      .map(
        (m) =>
          `<button type="button" data-action="mode" data-mode="${m}"${lobby.mode === m ? ' class="is-on"' : ''}${isHost ? '' : ' disabled'}><span>${m}</span></button>`,
      )
      .join('');
    const action = isHost
      ? `<button type="button" class="hud-box qg-item qg-next" data-action="start"${this.host!.canStart ? '' : ' disabled'}>
          <img src="${footballIcon}" width="40" height="40" alt="" /><span>${this.host!.canStart ? 'Start match' : 'Waiting…'}</span>
        </button>`
      : `<button type="button" class="hud-box qg-item qg-next${me?.ready ? ' is-ready' : ''}" data-action="ready">
          <img src="${footballIcon}" width="40" height="40" alt="" /><span>${me?.ready ? 'Ready ✓' : 'Ready'}</span>
        </button>`;
    const code = this.host?.code ?? (normalizeCode(this.code) || '');
    return `
      <div class="qg-bg"><img src="${background}" alt="" /></div>
      <div class="qg-backdrop"></div>
      <header class="qg-title">
        <img src="${rabonaMark}" width="95.5799" height="21.5584" alt="Rabona" />
        <h1>online</h1>
      </header>
      <section class="qg-view qg-teams">
        ${side('home')}
        <div class="qg-middle on-middle">
          <div class="on-room">
            <span class="on-label">Room</span>
            <div class="on-code">${esc(code)}</div>
            ${isHost ? '<button type="button" class="on-copy" data-action="copy">Copy link</button>' : ''}
          </div>
          <div class="st-tabs on-mode" role="group" aria-label="Game mode">${modes}</div>
          <p class="on-hint">${
            isHost
              ? this.host!.canStart
                ? 'Everyone is ready.'
                : 'Starts when everyone is ready.'
              : lobby.started
                ? 'The match is on: joining…'
                : me?.ready
                  ? 'Waiting for the host.'
                  : 'Pick your team, then ready.'
          }</p>
          ${action}
          <button type="button" class="qg-back" data-action="back">
            <img src="${backIcon}" width="40" height="40" alt="" /><span>Leave</span>
          </button>
        </div>
        ${side('away')}
      </section>
      <p class="on-status on-status--lobby" role="status">${esc(this.status)}</p>`;
  }
}
