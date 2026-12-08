/**
 * A guest's side of ONLINE: the link to the host, the lobby as the host sees it, sending input,
 * and the snapshots to draw (shown INTERP_DELAY behind the host, interpolated).
 */
import type { PlayerInput, Team } from '../../shared';
import type { MyPlayer } from '../player';
import {
  packInput,
  PROTOCOL_VERSION,
  sameInput,
  type GuestMessage,
  type HostMessage,
  type LobbyState,
  type MatchSetup,
  type PackedInput,
  type Snapshot,
} from './protocol';
import type { Link } from './transport';

/** Send input at least this often, even when it hasn't changed. */
const INPUT_KEEPALIVE_MS = 50;
/** Others are drawn this far behind the host (seconds): room to interpolate between snapshots. */
const INTERP_DELAY = 0.1;

export class GuestSession {
  lobby: LobbyState | null = null;
  setup: MatchSetup | null = null;
  /** Our id as the host knows it. */
  id: string;
  private seq = 0;
  private lastSent: PackedInput | null = null;
  private lastSentAt = 0;
  private readonly buffer = new SnapshotBuffer();
  onLobby: () => void = () => {};
  onStart: (setup: MatchSetup) => void = () => {};
  onEnd: (reason: string) => void = () => {};

  constructor(
    private readonly link: Link<HostMessage, GuestMessage>,
    me: { id: string; name: string; myPlayer: MyPlayer | null },
  ) {
    this.id = me.id;
    link.onMessage((m) => this.handle(m));
    link.onClose(() => this.onEnd('The host left. The match has ended.'));
    link.send({ t: 'hello', v: PROTOCOL_VERSION, ...me });
  }

  setSide(side: Team): void {
    this.link.send({ t: 'side', side });
  }

  pickTeam(side: Team, team: string): void {
    this.link.send({ t: 'team', side, team });
  }

  setReady(ready: boolean): void {
    this.link.send({ t: 'ready', ready });
  }

  /** Call every frame with the current input: sent when it changes, and at least every 50 ms. */
  sendInput(input: PlayerInput, now: number): void {
    const packed = packInput(input);
    if (this.lastSent && sameInput(packed, this.lastSent) && now - this.lastSentAt < INPUT_KEEPALIVE_MS)
      return;
    this.lastSent = packed;
    this.lastSentAt = now;
    this.link.send({ t: 'in', q: ++this.seq, i: packed });
  }

  /** The two snapshots around the time to draw, how far between them, and those that just came due. */
  sample(now: number) {
    return this.buffer.sample(now);
  }

  leave(): void {
    this.link.send({ t: 'bye' });
    this.link.close();
  }

  private handle(m: HostMessage): void {
    switch (m.t) {
      case 'welcome':
        this.id = m.id;
        break;
      case 'reject':
        this.onEnd(m.reason);
        break;
      case 'lobby':
        this.lobby = m.lobby;
        this.onLobby();
        break;
      case 'start':
        this.setup = m.setup;
        this.buffer.clear();
        this.onStart(m.setup);
        break;
      case 's':
        this.buffer.push(m, performance.now());
        break;
      case 'ping':
        this.link.send({ t: 'pong', ts: m.ts });
        break;
      case 'end':
        this.onEnd(m.reason);
        break;
    }
  }
}

/**
 * Snapshots in arrival order, played back INTERP_DELAY behind the host's clock. The host clock is
 * estimated from arrivals (the earliest-arriving snapshot sets the offset, drifting slowly so a
 * slower connection is followed).
 */
export class SnapshotBuffer {
  private snaps: Snapshot[] = [];
  /** local seconds − host seconds */
  private offset: number | null = null;
  /** The latest snapshot already handed out as due (its events fired). */
  private dueTick = -1;

  clear(): void {
    this.snaps = [];
    this.offset = null;
    this.dueTick = -1;
  }

  push(snap: Snapshot, arrivedMs: number): void {
    if (this.snaps.length && snap.k <= this.snaps[this.snaps.length - 1].k) return; // out of order
    const o = arrivedMs / 1000 - snap.tm;
    this.offset = this.offset === null || o < this.offset ? o : this.offset * 0.99 + o * 0.01;
    this.snaps.push(snap);
    if (this.snaps.length > 60) this.snaps.splice(0, this.snaps.length - 60);
  }

  /** a, b: the snapshots around the draw time; alpha: 0..1 between them; due: newly reached ones. */
  sample(nowMs: number): { a: Snapshot; b: Snapshot; alpha: number; due: Snapshot[] } | null {
    if (!this.snaps.length || this.offset === null) return null;
    const t = nowMs / 1000 - this.offset - INTERP_DELAY;
    // Snapshots whose time has come (their events play now), in order, each once.
    const due = this.snaps.filter((s) => s.k > this.dueTick && s.tm <= t);
    if (due.length) this.dueTick = due[due.length - 1].k;
    // Drop what's behind us (keep the one just before t).
    while (this.snaps.length > 2 && this.snaps[1].tm <= t) this.snaps.shift();
    const a = this.snaps[0];
    const b = this.snaps[1] ?? a;
    const span = b.tm - a.tm;
    const alpha = span > 1e-6 ? Math.min(1, Math.max(0, (t - a.tm) / span)) : 1;
    return { a, b, alpha, due };
  }
}
