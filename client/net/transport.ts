/**
 * What the ONLINE code needs from the network, whatever carries it: a host that accepts links,
 * and links that carry JSON messages. client/net/peer.ts implements it with PeerJS; a WebSocket
 * relay to a real server could implement the same.
 */

/** One connection between a guest and the host. */
export interface Link<In, Out> {
  send(message: Out): void;
  onMessage(handler: (message: In) => void): void;
  /** The other side left or the connection failed. */
  onClose(handler: () => void): void;
  close(): void;
}

export interface HostRoom<In, Out> {
  /** The short code guests join with. */
  readonly code: string;
  /** A guest connected. */
  onLink(handler: (link: Link<In, Out>) => void): void;
  /** The room itself failed (e.g. the broker dropped us). */
  onError(handler: (message: string) => void): void;
  close(): void;
}

export interface Transport {
  /** Open a room (a new code each time). */
  host<In, Out>(): Promise<HostRoom<In, Out>>;
  /** Join a room by code. */
  join<In, Out>(code: string): Promise<Link<In, Out>>;
}
