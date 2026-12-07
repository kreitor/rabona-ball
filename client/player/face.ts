/**
 * Face builder, ported from Kit Room (tools/kit-room.html): palettes, options, presets and the
 * painter that draws a face from layered parts. Field names match Kit Room's player.json.
 */

export interface Face {
  skin: number;
  hair: number;
  /** Hair colour. */
  hc: number;
  eyes: number;
  /** Eye colour. */
  ec: number;
  brows: number;
  nose: number;
  mouth: number;
  /** Facial hair. */
  beard: number;
  head: number;
  /** Facial hair colour (index into HAIRC); unset, it matches the hair. */
  fc?: number;
}

export const SKIN = ['#f1c9a5', '#e2b08a', '#c98d6a', '#a86b4a', '#7d4b33', '#4f2f22'];
export const HAIRC = ['#1b1512', '#3b2618', '#6b4527', '#c9a05a', '#9a4a24', '#9a9a9a'];
export const EYEC = ['#2b1d14', '#5a3a22', '#7a6a35', '#4f7a4a', '#4a7fb5', '#7d8a92'];

export const OPT = {
  head: ['Oval', 'Square', 'Narrow', 'Round'],
  hair: ['Bald', 'Buzz', 'Short', 'Side part', 'Curly', 'Long', 'Mohawk', 'Afro'],
  eyes: ['Round', 'Almond', 'Narrow', 'Heavy'],
  brows: ['Thin', 'Straight', 'Angled', 'Bushy'],
  nose: ['Small', 'Wide', 'Long', 'Button'],
  mouth: ['Neutral', 'Wide', 'Thin', 'Full'],
  beard: ['None', 'Stubble', 'Moustache', 'Goatee', 'Beard'],
};

/** Head shapes (same order as OPT.head): width, jaw taper, chin forward. */
export const HEAD_SHAPES = [
  { w: 1, j: 0.24, c: 1 },
  { w: 1.04, j: 0.06, c: 1.2 },
  { w: 0.92, j: 0.3, c: 0.95 },
  { w: 1.07, j: 0.12, c: 0.85 },
];

/** How many choices each face field has (fc is optional: see facialHairColor). */
export const FACE_RANGE: Record<Exclude<keyof Face, 'fc'>, number> = {
  skin: SKIN.length,
  hair: OPT.hair.length,
  hc: HAIRC.length,
  eyes: OPT.eyes.length,
  ec: EYEC.length,
  brows: OPT.brows.length,
  nose: OPT.nose.length,
  mouth: OPT.mouth.length,
  beard: OPT.beard.length,
  head: OPT.head.length,
};

const PRESET_HEADS = [0, 1, 3, 2, 1, 0, 3, 2];
export const PRESETS: Face[] = [
  { skin: 2, hair: 2, hc: 0, eyes: 1, ec: 1, brows: 1, nose: 0, mouth: 0, beard: 1 },
  { skin: 0, hair: 3, hc: 3, eyes: 0, ec: 4, brows: 0, nose: 3, mouth: 2, beard: 0 },
  { skin: 5, hair: 7, hc: 0, eyes: 1, ec: 0, brows: 3, nose: 1, mouth: 3, beard: 0 },
  { skin: 1, hair: 5, hc: 1, eyes: 3, ec: 2, brows: 2, nose: 2, mouth: 0, beard: 4 },
  { skin: 3, hair: 1, hc: 0, eyes: 2, ec: 1, brows: 1, nose: 1, mouth: 1, beard: 3 },
  { skin: 0, hair: 4, hc: 4, eyes: 0, ec: 3, brows: 0, nose: 0, mouth: 2, beard: 0 },
  { skin: 4, hair: 0, hc: 0, eyes: 1, ec: 0, brows: 3, nose: 1, mouth: 3, beard: 4 },
  { skin: 1, hair: 6, hc: 1, eyes: 2, ec: 5, brows: 2, nose: 2, mouth: 0, beard: 2 },
].map((p, i) => ({ ...p, head: PRESET_HEADS[i] }));

export function sameFace(a: Face, b: Face): boolean {
  return (
    (Object.keys(FACE_RANGE) as (keyof typeof FACE_RANGE)[]).every((k) => a[k] === b[k]) &&
    facialHairColor(a) === facialHairColor(b)
  );
}

/** The facial hair colour index: its own, or the hair's. */
export function facialHairColor(f: Face): number {
  return f.fc ?? f.hc;
}

// ---------------------------------------------------------------- drawing helpers

type G = CanvasRenderingContext2D;

/** Seeded so the hair strands land in the same places every time. */
let seed = 1;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

export function shade(hex: string, a: number): string {
  const n = parseInt(hex.slice(1), 16);
  const f = (c: number) =>
    Math.max(0, Math.min(255, Math.round(c + a)))
      .toString(16)
      .padStart(2, '0');
  return '#' + f(n >> 16) + f((n >> 8) & 255) + f(n & 255);
}

export function mix(a: string, b: string, t: number): string {
  const p = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const x = p(a);
  const y = p(b);
  return (
    '#' +
    x
      .map((v, i) =>
        Math.round(v + (y[i] - v) * t)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  );
}

/** Black or white, whichever reads on this colour. */
export function contrast(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  const l = 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255);
  return l > 150 ? '#111111' : '#ffffff';
}

/** Fill a polygon given in 0..1 coordinates of the box x, y, w, h. */
export function poly(g: G, x: number, y: number, w: number, h: number, pts: [number, number][]): void {
  g.beginPath();
  pts.forEach(([u, v], i) => (i ? g.lineTo(x + u * w, y + v * h) : g.moveTo(x + u * w, y + v * h)));
  g.closePath();
  g.fill();
}

export function ell(g: G, cx: number, cy: number, rx: number, ry: number): void {
  g.beginPath();
  g.ellipse(cx, cy, Math.max(0.5, rx), Math.max(0.5, ry), 0, 0, Math.PI * 2);
  g.fill();
}

function strands(
  g: G,
  x: number,
  y: number,
  w: number,
  h: number,
  col: string,
  n: number,
  dot = false,
): void {
  g.fillStyle = col;
  for (let i = 0; i < n; i++) {
    const sw = dot ? Math.max(1, w * 0.012) : Math.max(1, w * 0.02);
    const sh = dot ? sw : Math.max(1, h * 0.08);
    g.fillRect(x + rnd() * (w - sw), y + rnd() * (h - sh), sw, sh);
  }
}

function alpha(g: G, a: number, fn: () => void): void {
  g.globalAlpha = a;
  fn();
  g.globalAlpha = 1;
}

// ---------------------------------------------------------------- the face

function hairFront(g: G, x: number, y: number, w: number, h: number, f: Face): void {
  const t = f.hair;
  if (!t) return;
  const hc = HAIRC[f.hc];
  g.fillStyle = hc;
  const hl = [0, 0.11, 0.15, 0.17, 0.2, 0.16, 0.1, 0.26][t];
  if (t === 1) return alpha(g, 0.55, () => g.fillRect(x, y, w, h * hl));
  if (t === 6) {
    alpha(g, 0.25, () => g.fillRect(x, y, w, h * hl));
    g.fillRect(x + w * 0.35, y, w * 0.3, h * 0.2);
    return;
  }
  if (t === 3)
    poly(g, x, y, w, h, [
      [0, 0],
      [1, 0],
      [1, 0.13],
      [0.36, 0.15],
      [0.3, 0.24],
      [0, 0.27],
    ]);
  else g.fillRect(x, y, w, h * hl);
  if (t === 4 || t === 7) {
    const r = w * (t === 7 ? 0.07 : 0.05);
    for (let u = r; u < w; u += r * 1.6) ell(g, x + u, y + h * hl, r, r);
  }
  if (t === 2) for (let u = 0; u < w; u += w * 0.1) g.fillRect(x + u, y + h * hl, w * 0.05, h * 0.025);
  const sb = t === 5 || t === 7 ? 0.55 : 0.42;
  g.fillRect(x, y, w * 0.06, h * sb);
  g.fillRect(x + w * 0.94, y, w * 0.06, h * sb);
  if (t === 5) {
    g.fillRect(x, y, w * 0.1, h * 0.6);
    g.fillRect(x + w * 0.9, y, w * 0.1, h * 0.6);
  }
  seed = 3;
  strands(g, x, y, w, h * hl, shade(hc, -22), Math.round(w * 0.5));
  if (t === 3) {
    g.fillStyle = shade(hc, 28);
    g.fillRect(x + w * 0.3, y, Math.max(1, w * 0.02), h * 0.14);
  }
}

/** The face itself (eyes, brows, nose, mouth, facial hair, fringe) in the box x, y, w, h. */
export function drawFront(g: G, x: number, y: number, w: number, h: number, f: Face): void {
  seed = 7;
  const sk = SKIN[f.skin];
  const hc = HAIRC[f.hc];
  const cx = x + w / 2;
  const gr = g.createLinearGradient(0, y + h * 0.68, 0, y + h);
  gr.addColorStop(0, 'rgba(0,0,0,0)');
  gr.addColorStop(1, 'rgba(0,0,0,.2)');
  g.fillStyle = gr;
  g.fillRect(x, y + h * 0.68, w, h * 0.32);
  g.fillStyle = mix(sk, '#d0605a', 0.15);
  alpha(g, 0.35, () => {
    ell(g, x + w * 0.27, y + h * 0.62, w * 0.09, h * 0.05);
    ell(g, x + w * 0.73, y + h * 0.62, w * 0.09, h * 0.05);
  });
  const fc = HAIRC[facialHairColor(f)];
  if (f.beard === 1 || f.beard === 4) {
    g.fillStyle = fc;
    alpha(g, f.beard === 1 ? 0.3 : 0.95, () =>
      poly(g, x, y, w, h, [
        [0, 0.52],
        [0.2, 0.66],
        [0.38, 0.67],
        [0.5, 0.7],
        [0.62, 0.67],
        [0.8, 0.66],
        [1, 0.52],
        [1, 1],
        [0, 1],
      ]),
    );
    if (f.beard === 1)
      alpha(g, 0.45, () => strands(g, x, y + h * 0.64, w, h * 0.34, fc, Math.round(w * 1.5), true));
  }
  if (f.beard === 3) {
    g.fillStyle = fc;
    g.fillRect(cx - w * 0.12, y + h * 0.8, w * 0.24, h * 0.2);
  }

  // nose
  const [nt, nb, nw] = [
    [0.5, 0.63, 0.05],
    [0.5, 0.64, 0.085],
    [0.45, 0.68, 0.05],
    [0.54, 0.63, 0.045],
  ][f.nose];
  g.fillStyle = 'rgba(0,0,0,.17)';
  poly(g, x, y, w, h, [
    [0.5 - nw * 0.3, nt],
    [0.5 + nw * 0.3, nt],
    [0.5 + nw, nb],
    [0.5 - nw, nb],
  ]);
  if (f.nose === 3) {
    g.fillStyle = shade(sk, 14);
    ell(g, cx, y + h * (nb - 0.035), w * 0.04, h * 0.025);
  }
  g.fillStyle = 'rgba(0,0,0,.5)';
  for (const s of [-1, 1])
    g.fillRect(cx + s * w * nw * 0.6 - w * 0.015, y + h * (nb - 0.015), w * 0.03, Math.max(1, h * 0.018));

  // eyes
  const ey = y + h * 0.47;
  const ew = w * 0.17;
  const eh = h * [0.07, 0.05, 0.035, 0.05][f.eyes];
  const ln = Math.max(1, h * 0.014);
  for (const s of [-1, 1]) {
    const ex = cx + s * w * 0.18;
    g.fillStyle = '#f3eee4';
    ell(g, ex, ey, ew / 2, eh / 2);
    const ir = Math.min(ew * 0.28, eh * 0.6);
    g.fillStyle = EYEC[f.ec];
    ell(g, ex, ey, ir, ir);
    g.fillStyle = '#0d0a08';
    ell(g, ex, ey, ir * 0.45, ir * 0.45);
    g.fillStyle = 'rgba(20,12,8,.75)';
    g.fillRect(ex - ew / 2, ey - eh / 2 - ln * 0.7, ew, ln);
    if (f.eyes === 1)
      g.fillRect(
        s > 0 ? ex + ew / 2 - 1 : ex - ew / 2 - w * 0.025 + 1,
        ey - eh / 2 - ln * 0.7,
        w * 0.025,
        ln,
      );
    if (f.eyes === 3) {
      g.fillStyle = shade(sk, -30);
      g.fillRect(ex - ew / 2 - 1, ey - eh / 2 - h * 0.015, ew + 2, eh * 0.5 + h * 0.015);
    }
  }

  // brows
  const bc = f.hair === 0 ? HAIRC[1] : shade(hc, -12);
  const by = y + h * 0.385;
  const bw = w * 0.2;
  for (const s of [-1, 1]) {
    const bx = cx + s * w * 0.18;
    const i = bx - (s * bw) / 2;
    const o = bx + (s * bw) / 2;
    g.fillStyle = bc;
    if (f.brows === 0) g.fillRect(bx - bw / 2, by, bw, Math.max(1, h * 0.022));
    if (f.brows === 1) g.fillRect(bx - bw / 2, by - h * 0.01, bw, h * 0.045);
    if (f.brows === 2) {
      g.beginPath();
      g.moveTo(i, by + h * 0.03);
      g.lineTo(i, by);
      g.lineTo(o, by - h * 0.03);
      g.lineTo(o, by - h * 0.005);
      g.closePath();
      g.fill();
    }
    if (f.brows === 3) {
      g.fillRect(bx - bw * 0.55, by - h * 0.018, bw * 1.1, h * 0.058);
      strands(g, bx - bw * 0.55, by - h * 0.035, bw * 1.1, h * 0.03, bc, 4);
    }
  }

  // mouth
  const my = y + h * 0.75;
  const mw = w * [0.3, 0.4, 0.24, 0.32][f.mouth];
  g.fillStyle = mix(sk, '#9c4a45', 0.45);
  if (f.mouth === 3) g.fillRect(cx - mw / 2, my - h * 0.03, mw, h * 0.03);
  g.fillRect(cx - mw * 0.45, my, mw * 0.9, h * [0.025, 0.025, 0.012, 0.045][f.mouth]);
  g.fillStyle = shade(sk, -75);
  g.fillRect(cx - mw / 2, my - Math.max(1, h * 0.009), mw, Math.max(1, h * 0.018));
  if (f.beard === 2 || f.beard === 3) {
    g.fillStyle = fc;
    g.fillRect(cx - w * 0.17, my - h * 0.06, w * 0.34, h * 0.045);
  }
  hairFront(g, x, y, w, h, f);
}

/**
 * Where the face sits in the sculpted head's strip (fractions of the head area). The strip wraps
 * around the head: back 0-.2, right side .2-.365, face .365-.635, left side .635-.8, back .8-1.
 */
const FACE_BOX = [0.365, 0.185, 0.27, 0.607];

/** The whole head strip (skin, hair all round, the face) into the box rx, ry, rw, rh. */
export function drawHeadStrip(g: G, rx: number, ry: number, rw: number, rh: number, f: Face): void {
  const sk = SKIN[f.skin];
  const hc = HAIRC[f.hc];
  const t = f.hair;
  const X = (u: number) => rx + u * rw;
  const Y = (v: number) => ry + v * rh;
  g.fillStyle = sk;
  g.fillRect(rx, ry, rw, rh);
  g.fillStyle = shade(sk, -25);
  g.fillRect(rx, Y(0.8), rw, rh * 0.2);
  if (f.beard === 1 || f.beard === 4) {
    g.fillStyle = hc;
    alpha(g, f.beard === 1 ? 0.3 : 0.95, () => {
      g.fillRect(X(0.3), Y(0.6), rw * 0.065, rh * 0.2);
      g.fillRect(X(0.635), Y(0.6), rw * 0.065, rh * 0.2);
    });
  }
  if (t) {
    const hs = 0.15 + [0, 0.36, 0.38, 0.42, 0.44, 0.82, 0.32, 0.5][t] * 0.5;
    const hb = 0.15 + [0, 0.55, 0.55, 0.55, 0.6, 0.95, 0.6, 0.68][t] * 0.6;
    g.fillStyle = hc;
    alpha(g, t === 1 ? 0.55 : t === 6 ? 0.25 : 1, () => {
      g.fillRect(rx, ry, rw, rh * 0.06);
      g.fillRect(X(0), ry, rw * 0.2, rh * hb);
      g.fillRect(X(0.8), ry, rw * 0.2, rh * hb);
      g.fillRect(X(0.2), ry, rw * 0.165, rh * hs);
      g.fillRect(X(0.635), ry, rw * 0.165, rh * hs);
      g.fillRect(X(0.365), ry, rw * 0.27, rh * 0.19);
    });
    if (t === 6) {
      g.fillRect(X(0.45), ry, rw * 0.1, rh * 0.19);
      g.fillRect(X(0), ry, rw * 0.05, rh * 0.5);
      g.fillRect(X(0.95), ry, rw * 0.05, rh * 0.5);
      g.fillRect(rx, ry, rw, rh * 0.04);
    }
    if (t === 4 || t === 7) {
      const r = rw * 0.018;
      for (let u = 0; u < 0.365; u += 0.03) ell(g, X(u), Y(u < 0.2 ? hb : hs), r, r);
      for (let u = 0.635; u < 1; u += 0.03) ell(g, X(u), Y(u > 0.8 ? hb : hs), r, r);
    }
    if (t !== 1 && t !== 6) {
      seed = 5;
      strands(g, X(0), ry, rw * 0.36, rh * hs, shade(hc, -22), Math.round(rw * 0.3));
      strands(g, X(0.64), ry, rw * 0.36, rh * hs, shade(hc, -22), Math.round(rw * 0.3));
    }
  }
  drawFront(g, X(FACE_BOX[0]), Y(FACE_BOX[1]), rw * FACE_BOX[2], rh * FACE_BOX[3], f);
}

/** A small portrait of the face (for preset buttons), as a data URL. */
export function faceThumb(f: Face, w = 72, h = 84): string {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  g.fillStyle = SKIN[f.skin];
  g.fillRect(0, 0, w, h);
  drawFront(g, 0, 0, w, h, f);
  return c.toDataURL();
}

/** Where each feature sits down the head (fraction of the head's height), for zoomed thumbnails. */
const FEATURE_Y: Partial<Record<keyof Face, number>> = { brows: 0.42, eyes: 0.47, nose: 0.55, mouth: 0.64 };

let strip: HTMLCanvasElement | null = null;

/**
 * A front portrait of the head for option buttons: the head's outline (from its shape) with the
 * strip painted on it, so hair and beard show as in 3D. `focus` zooms in on that feature
 * (brows, eyes, nose, mouth); other fields show the whole head. Draws into `out` (square).
 */
export function drawPortrait(out: HTMLCanvasElement, f: Face, focus?: keyof Face): void {
  const S = out.width;
  const g = out.getContext('2d')!;
  strip ??= document.createElement('canvas');
  strip.width = 512;
  strip.height = 256;
  drawHeadStrip(strip.getContext('2d')!, 0, 0, 512, 256, f);

  const zoomY = focus && FEATURE_Y[focus];
  const zoom = zoomY ? 2.6 : 1;
  const H = S * 0.86 * zoom; // head height
  const sh = HEAD_SHAPES[f.head];
  const R = (H / 2) * 0.68; // half width of a plain head
  const cx = S / 2;
  const top = zoomY ? S / 2 - zoomY * H : S * 0.07;
  const cy = top + H / 2;
  const sk = SKIN[f.skin];

  g.clearRect(0, 0, S, S);
  g.save();
  // neck
  g.fillStyle = shade(sk, -30);
  g.fillRect(cx - R * 0.5, cy + H * 0.3, R, H);
  // head outline: a sphere, tapered at the jaw like headGeometry
  g.beginPath();
  for (let i = 0; i <= 40; i++) {
    const yn = 1 - (2 * i) / 40;
    const t = Math.min(1, Math.max(0, -yn));
    const hw = Math.sqrt(Math.max(0, 1 - yn * yn)) * sh.w * (1 - sh.j * t * t * (3 - 2 * t));
    g.lineTo(cx + hw * R, cy - (yn * H) / 2);
  }
  for (let i = 40; i >= 0; i--) {
    const yn = 1 - (2 * i) / 40;
    const t = Math.min(1, Math.max(0, -yn));
    const hw = Math.sqrt(Math.max(0, 1 - yn * yn)) * sh.w * (1 - sh.j * t * t * (3 - 2 * t));
    g.lineTo(cx - hw * R, cy - (yn * H) / 2);
  }
  g.closePath();
  g.clip();
  const w = R * 2 * sh.w;
  g.drawImage(strip, 512 * 0.3, 0, 512 * 0.4, 256, cx - w / 2, top, w, H);
  // roundness
  const light = g.createRadialGradient(cx - R * 0.3, cy - H * 0.2, R * 0.2, cx, cy, H * 0.6);
  light.addColorStop(0, 'rgba(255,255,255,.12)');
  light.addColorStop(1, 'rgba(0,0,0,.28)');
  g.fillStyle = light;
  g.fillRect(0, 0, S, S);
  g.restore();
}
