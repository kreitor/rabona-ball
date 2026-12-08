/**
 * A Transport between tabs of the same browser (BroadcastChannel): no network at all. For
 * testing ONLINE on one machine (add ?net=local to the address in every tab), including where
 * WebRTC can't connect. Same messages as over PeerJS.
 */
import { normalizeCode } from './peer';
import type { HostRoom, Link, Transport } from './transport';

type Wire =
  | { k: 'connect'; room: string; from: string }
  | { k: 'accept'; room: string; to: string; link: string }
  | { k: 'msg'; link: string; from: string; m: unknown }
  | { k: 'close'; link: string };

const CHANNEL = 'rabona-ball-net';
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

function makeLink<In, Out>(channel: BroadcastChannel, link: string, me: string): Link<In, Out> {
  const messages: ((m: In) => void)[] = [];
  const closers: (() => void)[] = [];
  let closed = false;
  const fireClose = () => {
    if (closed) return;
    closed = true;
    for (const h of closers) h();
  };
  channel.addEventListener('message', (e: MessageEvent<Wire>) => {
    const w = e.data;
    if (w.k === 'msg' && w.link === link && w.from !== me) for (const h of messages) h(w.m as In);
    if (w.k === 'close' && w.link === link) fireClose();
  });
  // A closed or reloaded tab says goodbye.
  window.addEventListener('pagehide', () => channel.postMessage({ k: 'close', link } satisfies Wire));
  return {
    send: (m) => {
      if (!closed) channel.postMessage({ k: 'msg', link, from: me, m } satisfies Wire);
    },
    onMessage: (h) => messages.push(h),
    onClose: (h) => closers.push(h),
    close: () => {
      channel.postMessage({ k: 'close', link } satisfies Wire);
      fireClose();
    },
  };
}

export const localTransport: Transport = {
  async host<In, Out>(): Promise<HostRoom<In, Out>> {
    const channel = new BroadcastChannel(CHANNEL);
    const code = Array.from(
      crypto.getRandomValues(new Uint8Array(5)),
      (b) => ALPHABET[b % ALPHABET.length],
    ).join('');
    const handlers: ((l: Link<In, Out>) => void)[] = [];
    channel.addEventListener('message', (e: MessageEvent<Wire>) => {
      const w = e.data;
      if (w.k !== 'connect' || w.room !== code) return;
      const link = crypto.randomUUID();
      const l = makeLink<In, Out>(channel, link, 'host');
      channel.postMessage({ k: 'accept', room: code, to: w.from, link } satisfies Wire);
      for (const h of handlers) h(l);
    });
    return { code, onLink: (h) => handlers.push(h), onError: () => {}, close: () => channel.close() };
  },

  join<In, Out>(raw: string): Promise<Link<In, Out>> {
    const channel = new BroadcastChannel(CHANNEL);
    const me = crypto.randomUUID();
    const room = normalizeCode(raw);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        channel.close();
        reject(new Error('No room with that code in this browser (?net=local only reaches other tabs).'));
      }, 3000);
      const onAccept = (e: MessageEvent<Wire>) => {
        const w = e.data;
        if (w.k !== 'accept' || w.to !== me || w.room !== room) return;
        clearTimeout(timer);
        channel.removeEventListener('message', onAccept);
        resolve(makeLink<In, Out>(channel, w.link, me));
      };
      channel.addEventListener('message', onAccept);
      channel.postMessage({ k: 'connect', room, from: me } satisfies Wire);
    });
  },
};
