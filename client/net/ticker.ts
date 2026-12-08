/**
 * Keeps the host's match running while its tab is hidden. Browsers stop animation frames in a
 * background tab, which would freeze the match for every guest; a Web Worker's timer keeps going,
 * so it ticks the sim from there (no drawing) until the tab is visible again.
 */
const WORKER = `let t = null;
onmessage = (e) => {
  clearInterval(t);
  t = e.data ? setInterval(() => postMessage(0), 1000 / 60) : null;
};`;

export class BackgroundTicker {
  private worker: Worker | null = null;
  private running = false;

  constructor(private readonly tick: (now: number) => void) {
    document.addEventListener('visibilitychange', () => this.update());
  }

  /** Whether there is a hosted match to keep alive. */
  set active(on: boolean) {
    this.running = on;
    this.update();
  }

  private update(): void {
    const want = this.running && document.hidden;
    if (want && !this.worker) {
      const url = URL.createObjectURL(new Blob([WORKER], { type: 'text/javascript' }));
      this.worker = new Worker(url);
      URL.revokeObjectURL(url);
      this.worker.onmessage = () => this.tick(performance.now());
    }
    this.worker?.postMessage(want);
  }
}
