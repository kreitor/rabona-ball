/**
 * The host's side of ONLINE: the room, the lobby, and the match's network side. The host's
 * browser is the only one running the sim (client/main.ts steps it); this collects each guest's
 * input for it and sends everyone snapshots of the result.
 */
import { NO_INPUT, type MatchEvent, type MatchState, type PlayerInput, type Team } from '../../shared';
import type { MyPlayer } from '../player';
import {
  makeSnapshot,
  PROTOCOL_VERSION,
  unpackInput,
  type GuestMessage,
  type HostMessage,
  type LobbyPlayer,
  type LobbyState,
  type MatchSetup,
  type OnlineMode,
} from './protocol';
import type { HostRoom, Link } from './transport';

export const MAX_HUMANS = 6;
/** One snapshot every this many sim steps (60 Hz sim: 20 a second). */
const SNAPSHOT_EVERY = 3;
const PING_EVERY_MS = 1000;
/** Inputs waiting for the sim: more than this and the oldest are dropped (a stalled tab caught up). */
const MAX_QUEUE = 8;

/** How many humans a side can have: the whole squad (the last one in goal). */
export const sideCapacity = (mode: OnlineMode) => (mode === '3v3' ? 3 : 5);

interface Guest {
  link: Link<GuestMessage, HostMessage>;
  queue: PlayerInput[];
  last: PlayerInput;
  lastSeq: number;
}

export class HostSession {
  readonly lobby: LobbyState;
  readonly code: string;
  private readonly guests = new Map<string, Guest>();
  /** Events since the last snapshot. */
  private events: MatchEvent[] = [];
  private steps = 0;
  private readonly pingTimer: number;
  private setup: MatchSetup | null = null;
  /** Lobby changed (re-render). */
  onChange: () => void = () => {};
  /** A guest dropped mid-match (the AI takes over) or came back. */
  onDrop: (id: string) => void = () => {};
  onRejoin: (id: string) => void = () => {};

  constructor(
    private readonly room: HostRoom<GuestMessage, HostMessage>,
    me: { id: string; name: string; myPlayer: MyPlayer | null },
    teams: Record<Team, string>,
  ) {
    this.code = room.code;
    this.lobby = {
      mode: '5v5',
      teams,
      started: false,
      players: [{ ...me, side: 'home', ready: true, host: true, connected: true, ping: 0 }],
    };
    room.onLink((link) => this.accept(link));
    this.pingTimer = window.setInterval(() => {
      const ts = performance.now();
      for (const g of this.guests.values()) g.link.send({ t: 'ping', ts });
      if (!this.lobby.started) this.broadcastLobby(); // pings refresh in the lobby
    }, PING_EVERY_MS);
  }

  get hostId(): string {
    return this.lobby.players[0].id;
  }

  // ---------------------------------------------------------------- lobby

  setMode(mode: OnlineMode): void {
    if (this.lobby.started) return;
    this.lobby.mode = mode;
    // Too many on a side for the smaller mode: move the extras over (if there's room).
    for (const side of ['home', 'away'] as Team[]) {
      const on = this.lobby.players.filter((p) => p.side === side);
      for (const p of on.slice(sideCapacity(mode))) p.side = side === 'home' ? 'away' : 'home';
    }
    this.changed();
  }

  /** Who may pick a side's team: the host, and that side's first player. */
  canPickTeam(playerId: string, side: Team): boolean {
    if (playerId === this.hostId) return true;
    return this.lobby.players.find((p) => p.side === side && p.connected)?.id === playerId;
  }

  setTeam(side: Team, teamId: string, by = this.hostId): void {
    if (this.lobby.started || !this.canPickTeam(by, side)) return;
    if (this.lobby.teams[side === 'home' ? 'away' : 'home'] === teamId) return; // not both sides
    this.lobby.teams[side] = teamId;
    this.changed();
  }

  setSide(id: string, side: Team): boolean {
    const p = this.player(id);
    if (!p || this.lobby.started || p.side === side) return false;
    if (this.lobby.players.filter((q) => q.side === side).length >= sideCapacity(this.lobby.mode))
      return false;
    p.side = side;
    p.ready = p.host; // changing sides: confirm again
    this.changed();
    return true;
  }

  /** Everyone connected is ready (the host always is). */
  get canStart(): boolean {
    return !this.lobby.started && this.lobby.players.every((p) => p.ready && p.connected);
  }

  /** Start the match: everyone builds it from this setup. */
  start(rules: MatchSetup['rules']): MatchSetup {
    // The host first (input 0), then guests in join order.
    const humans = this.lobby.players
      .filter((p) => p.connected)
      .map((p) => ({ id: p.id, side: p.side, myPlayer: p.myPlayer }));
    this.setup = { mode: this.lobby.mode, rules, teams: { ...this.lobby.teams }, humans };
    this.lobby.started = true;
    this.events = [];
    this.steps = 0;
    for (const g of this.guests.values()) {
      g.queue = [];
      g.last = NO_INPUT;
    }
    this.send({ t: 'start', setup: this.setup });
    this.changed();
    return this.setup;
  }

  /** End the room for everyone (the host leaves). */
  end(reason: string): void {
    this.send({ t: 'end', reason });
    window.clearInterval(this.pingTimer);
    // Give the message a moment to go out before the connections close.
    window.setTimeout(() => {
      for (const g of this.guests.values()) g.link.close();
      this.room.close();
    }, 300);
  }

  // ---------------------------------------------------------------- match

  /** This step's input from a guest: their next queued one, or the last again. */
  inputFor(id: string): PlayerInput {
    const g = this.guests.get(id);
    if (!g) return NO_INPUT;
    const next = g.queue.shift();
    if (next) g.last = next;
    return g.last;
  }

  /** After each sim step: collect its events; every few steps, send everyone a snapshot. */
  afterStep(state: MatchState, owners: readonly string[]): void {
    for (const e of state.events) this.events.push(e);
    if (++this.steps % SNAPSHOT_EVERY !== 0) return;
    this.send(makeSnapshot(state, owners, this.events));
    this.events = [];
  }

  // ---------------------------------------------------------------- links

  private accept(link: Link<GuestMessage, HostMessage>): void {
    let id: string | null = null;
    link.onMessage((m) => {
      if (m.t === 'hello') {
        id = this.hello(link, m);
        return;
      }
      if (!id) return;
      this.handle(id, m);
    });
    link.onClose(() => {
      if (id && this.guests.get(id)?.link === link) this.dropped(id);
    });
  }

  private hello(
    link: Link<GuestMessage, HostMessage>,
    m: Extract<GuestMessage, { t: 'hello' }>,
  ): string | null {
    if (m.v !== PROTOCOL_VERSION) {
      link.send({ t: 'reject', reason: 'The host is on another version of the game. Reload the page.' });
      return null;
    }
    let p = this.player(m.id);
    if (!p && this.lobby.started) {
      // Rejoining from another tab: take over someone who dropped, if anyone did.
      p = this.lobby.players.find((q) => !q.host && !q.connected);
      if (!p) {
        link.send({ t: 'reject', reason: 'That match has already started.' });
        return null;
      }
    }
    if (!p) {
      if (this.lobby.players.length >= MAX_HUMANS) {
        link.send({ t: 'reject', reason: `That room is full (${MAX_HUMANS} players).` });
        return null;
      }
      const count = (s: Team) => this.lobby.players.filter((q) => q.side === s).length;
      const side: Team = count('home') <= count('away') ? 'home' : 'away';
      if (count(side) >= sideCapacity(this.lobby.mode)) {
        link.send({ t: 'reject', reason: 'That room is full.' });
        return null;
      }
      p = {
        id: m.id,
        name: m.name,
        side,
        ready: false,
        host: false,
        connected: true,
        ping: -1,
        myPlayer: m.myPlayer,
      };
      this.lobby.players.push(p);
    }
    const old = this.guests.get(p.id);
    if (old && old.link !== link) old.link.close();
    p.connected = true;
    p.name = m.name;
    p.myPlayer = this.lobby.started ? p.myPlayer : m.myPlayer; // the match's players stay as they are
    this.guests.set(p.id, { link, queue: [], last: NO_INPUT, lastSeq: -1 });
    link.send({ t: 'welcome', id: p.id });
    link.send({ t: 'lobby', lobby: this.lobby });
    if (this.lobby.started && this.setup) {
      link.send({ t: 'start', setup: this.setup });
      this.onRejoin(p.id);
    }
    this.changed();
    return p.id;
  }

  private handle(id: string, m: GuestMessage): void {
    const p = this.player(id);
    const g = this.guests.get(id);
    if (!p || !g) return;
    switch (m.t) {
      case 'side':
        this.setSide(id, m.side);
        break;
      case 'team':
        this.setTeam(m.side, m.team, id);
        break;
      case 'ready':
        if (!this.lobby.started) {
          p.ready = m.ready;
          this.changed();
        }
        break;
      case 'in':
        if (m.q <= g.lastSeq) break; // stale (out of order)
        g.lastSeq = m.q;
        g.queue.push(unpackInput(m.i));
        if (g.queue.length > MAX_QUEUE) g.queue.splice(0, g.queue.length - MAX_QUEUE);
        break;
      case 'pong':
        p.ping = Math.round(performance.now() - m.ts);
        break;
      case 'bye':
        g.link.close();
        break;
    }
  }

  private dropped(id: string): void {
    this.guests.delete(id);
    const p = this.player(id);
    if (!p) return;
    if (this.lobby.started) {
      p.connected = false; // keeps their place: they can rejoin
      p.ready = false;
      this.onDrop(id);
    } else {
      this.lobby.players = this.lobby.players.filter((q) => q !== p);
    }
    this.changed();
  }

  private player(id: string): LobbyPlayer | undefined {
    return this.lobby.players.find((p) => p.id === id);
  }

  private changed(): void {
    this.broadcastLobby();
    this.onChange();
  }

  private broadcastLobby(): void {
    this.send({ t: 'lobby', lobby: this.lobby });
  }

  private send(m: HostMessage): void {
    for (const g of this.guests.values()) g.link.send(m);
  }
}
