/**
 * The Transport over PeerJS: browser to browser (WebRTC data channels). PeerJS's free public
 * broker only introduces the two browsers; Google's public STUN server helps them find each
 * other through home routers. There is no TURN relay, so a few strict networks (some corporate
 * or mobile ones) can't connect.
 */
import Peer, { type DataConnection } from 'peerjs';
import type { HostRoom, Link, Transport } from './transport';

const PREFIX = 'rabona-ball-';
/** Room codes: 5 characters, no look-alikes (0/O, 1/I/L). */
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 5;
const ICE = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] };

export const normalizeCode = (code: string) =>
  code
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');

function randomCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(CODE_LENGTH));
  return Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join('');
}

function wrap<In, Out>(conn: DataConnection): Link<In, Out> {
  const closers: (() => void)[] = [];
  let closed = false;
  const fireClose = () => {
    if (closed) return;
    closed = true;
    for (const f of closers) f();
  };
  conn.on('close', fireClose);
  conn.on('error', fireClose);
  // A connection whose browser vanished (tab closed) can stay "open"; watch the ICE state too.
  conn.peerConnection?.addEventListener('iceconnectionstatechange', () => {
    const s = conn.peerConnection?.iceConnectionState;
    if (s === 'failed' || s === 'closed') fireClose(); // ('disconnected' can recover by itself)
  });
  return {
    send: (m) => {
      if (conn.open) void conn.send(m);
    },
    onMessage: (h) => conn.on('data', (d) => h(d as In)),
    onClose: (h) => closers.push(h),
    close: () => {
      conn.close();
      fireClose();
    },
  };
}

function openPeer(id?: string): Promise<Peer> {
  return new Promise((resolve, reject) => {
    const peer = id ? new Peer(id, { config: ICE }) : new Peer({ config: ICE });
    peer.once('open', () => resolve(peer));
    peer.once('error', (err) => {
      peer.destroy();
      reject(err);
    });
  });
}

export const peerTransport: Transport = {
  async host<In, Out>(): Promise<HostRoom<In, Out>> {
    // A code someone else holds right now: try another.
    for (let attempt = 0; ; attempt++) {
      const code = randomCode();
      try {
        const peer = await openPeer(PREFIX + code);
        const linkHandlers: ((l: Link<In, Out>) => void)[] = [];
        const errorHandlers: ((m: string) => void)[] = [];
        peer.on('connection', (conn) => {
          conn.on('open', () => {
            const link = wrap<In, Out>(conn);
            for (const h of linkHandlers) h(link);
          });
        });
        peer.on('disconnected', () => peer.reconnect()); // the broker only; open links keep going
        peer.on('error', (err) => {
          for (const h of errorHandlers) h(String(err.message ?? err));
        });
        return {
          code,
          onLink: (h) => linkHandlers.push(h),
          onError: (h) => errorHandlers.push(h),
          close: () => peer.destroy(),
        };
      } catch (err) {
        if ((err as { type?: string }).type !== 'unavailable-id' || attempt > 4) throw err;
      }
    }
  },

  async join<In, Out>(code: string): Promise<Link<In, Out>> {
    const peer = await openPeer();
    return new Promise((resolve, reject) => {
      const conn = peer.connect(PREFIX + normalizeCode(code), { reliable: true, serialization: 'json' });

      const timer = setTimeout(() => {
        peer.destroy();
        reject(new Error('No answer from that room. Check the code, and that the host is still there.'));
      }, 12000);
      conn.on('open', () => {
        clearTimeout(timer);
        const link = wrap<In, Out>(conn);
        link.onClose(() => peer.destroy());
        resolve(link);
      });
      peer.on('error', (err) => {
        clearTimeout(timer);
        peer.destroy();
        reject(
          new Error(
            (err as { type?: string }).type === 'peer-unavailable'
              ? 'No room with that code. Check it, or ask the host for a new link.'
              : `Could not connect: ${err.message}`,
          ),
        );
      });
    });
  },
};
