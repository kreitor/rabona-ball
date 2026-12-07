import { contrast, drawHeadStrip, poly, shade, SKIN, type Face } from './face';

/**
 * The texture painter, ported from Kit Room: one atlas for the whole sculpted body (skin, face,
 * hair, kit, boots, back number and name). Same layout as the Kit Room packs.
 */

/** Atlas areas in 256 px units: [x, y, w, h]. */
export const G = 256;
export const ATLAS = {
  head: [0, 0, 128, 96],
  torso: [128, 0, 128, 112],
  hips: [128, 112, 128, 48],
  uarm: [0, 96, 64, 48],
  farm: [64, 96, 64, 48],
  hand: [0, 144, 32, 32],
  neck: [32, 144, 32, 32],
  thigh: [64, 144, 64, 64],
  shin: [0, 176, 64, 80],
  boot: [128, 160, 64, 64],
} as const;
export type Part = keyof typeof ATLAS;

/** Kit colours, as in Kit Room's kit.json. */
export interface Kit {
  pattern: string;
  /** Main shirt colour. */
  c1: string;
  /** Second colour (stripes, trims). */
  c2: string;
  sleeves: 'main' | 'second';
  shorts: string;
  socks: string;
  /** Number and name colour. */
  numc: string;
  /** Keeper shirt colour. */
  gk: string;
  /** The goalie kit, if the team has its own (else keepers wear a plain shirt in gk). */
  goalie?: Omit<Kit, 'gk' | 'goalie'>;
}

/** One kit's colours, as stored in team files. */
export interface KitColors {
  pattern: string;
  main: string;
  second: string;
  sleeves: string;
  shorts: string;
  socks: string;
  number: string;
}

/** kit.json written by Kit Room. */
export interface TeamFile {
  kit: KitColors & { keeper: string };
  /** Team files only: the away kit (worn when the home and away shirts look alike). */
  away?: KitColors;
  /** Team files only: the goalie kit. */
  goalie?: KitColors;
}

function fromColors(k: KitColors): Omit<Kit, 'gk' | 'goalie'> {
  return {
    pattern: k.pattern,
    c1: k.main,
    c2: k.second,
    sleeves: k.sleeves === 'second' ? 'second' : 'main',
    shorts: k.shorts,
    socks: k.socks,
    numc: k.number,
  };
}

export function kitFromTeamFile(file: TeamFile): Kit {
  const kit: Kit = { ...fromColors(file.kit), gk: file.goalie?.main ?? file.kit.keeper };
  if (file.goalie) kit.goalie = fromColors(file.goalie);
  return kit;
}

/**
 * A team's away kit: the one in its file, or by default the home colours swapped (plain shirt in
 * the second colour; Pitchside starts from the same). Keepers keep the same goalie kit.
 */
export function awayKitFromTeamFile(file: TeamFile): Kit {
  const k = file.kit;
  const away = file.away ?? {
    pattern: 'plain',
    main: k.second,
    second: k.main,
    sleeves: 'main',
    shorts: k.second,
    socks: k.second,
    number: k.main,
  };
  return { ...kitFromTeamFile(file), ...fromColors(away) };
}

/** The keeper wears the goalie kit, or a plain shirt in the keeper colour. */
export function keeperKit(k: Kit): Kit {
  if (k.goalie) return { ...k.goalie, gk: k.gk };
  return {
    ...k,
    pattern: 'plain',
    c1: k.gk,
    c2: shade(k.gk, -45),
    sleeves: 'main',
    socks: k.gk,
    numc: contrast(k.gk),
  };
}

export interface Look {
  face: Face;
  kit: Kit;
  number: number;
  /** On the back of the shirt, above the number ('' for none). */
  backName: string;
  boots: { upper: string; accent: string };
  /** Font for the back print. */
  font: string;
  /** The team's logo, worn on the left chest (none: a plain shirt). */
  crest?: CanvasImageSource | null;
}

/** Strip zones round a lathe body: back, right, front, left, back (with their shading). */
const ZONES: [number, number, number][] = [
  [0, 0.125, -28],
  [0.125, 0.375, -14],
  [0.375, 0.625, 0],
  [0.625, 0.875, -14],
  [0.875, 1, -28],
];

/** Paint the full atlas onto a canvas of `size` px (square). */
export function paintAtlas(
  look: Look,
  size = 512,
  canvas = document.createElement('canvas'),
): HTMLCanvasElement {
  const k = size / G;
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d')!;
  const sk = SKIN[look.face.skin];
  const K = look.kit;
  g.fillStyle = '#1a211c';
  g.fillRect(0, 0, size, size);

  const base: Record<Part, string> = {
    head: sk,
    torso: K.c1,
    hips: K.shorts,
    uarm: K.sleeves === 'second' ? K.c2 : K.c1,
    farm: sk,
    hand: sk,
    neck: sk,
    thigh: sk,
    shin: K.socks,
    boot: look.boots.upper,
  };
  for (const part of Object.keys(ATLAS) as Part[]) {
    const [rx, ry, rw, rh] = ATLAS[part].map((v) => v * k);
    if (part === 'head') {
      drawHeadStrip(g, rx, ry, rw, rh, look.face);
      continue;
    }
    g.fillStyle = base[part];
    g.fillRect(rx, ry, rw, rh);
    if (part === 'torso') {
      drawPattern(g, rx, ry, rw, rh, K);
      drawBackPrint(g, rx, ry, rw, rh, look);
      if (look.crest) drawCrest(g, rx, ry, rw, rh, look.crest);
      // V-neck
      g.fillStyle = sk;
      poly(g, rx + 0.375 * rw, ry, 0.25 * rw, rh, [
        [0.3, 0],
        [0.7, 0],
        [0.5, 0.3],
      ]);
      g.strokeStyle = K.c2 === K.c1 ? shade(K.c1, -45) : K.c2;
      g.lineWidth = Math.max(1.5, rw * 0.012);
      g.beginPath();
      g.moveTo(rx + 0.45 * rw, ry);
      g.lineTo(rx + 0.5 * rw, ry + rh * 0.3);
      g.lineTo(rx + 0.55 * rw, ry);
      g.stroke();
    }
    if (part === 'uarm') {
      // sleeve cuff
      g.fillStyle = K.sleeves === 'second' ? K.c1 : K.c2;
      if (K.c1 !== K.c2 || K.sleeves === 'second') g.fillRect(rx, ry + rh * 0.93, rw, rh * 0.07);
    }
    if (part === 'thigh') {
      g.fillStyle = K.shorts;
      g.fillRect(rx, ry, rw, rh * 0.52);
    }
    if (part === 'shin') {
      g.fillStyle = K.c2 === K.socks ? shade(K.socks, -45) : K.c2;
      g.fillRect(rx, ry, rw, rh * 0.07);
    }
    if (part === 'boot') drawBoot(g, rx, ry, rw, rh, look.boots);
    for (const [a, b, s] of ZONES) {
      if (!s) continue;
      g.fillStyle = `rgba(0,0,0,${-s * 0.004})`;
      g.fillRect(rx + a * rw, ry, (b - a) * rw, rh);
    }
  }
  return canvas;
}

function drawPattern(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, K: Kit): void {
  g.fillStyle = K.c1;
  g.fillRect(x, y, w, h);
  g.fillStyle = K.c2;
  const p = K.pattern;
  if (p === 'stripes') for (let u = w / 32; u < w; u += w / 8) g.fillRect(x + u, y, w / 16, h);
  if (p === 'pinstripes') for (let u = 0; u < w; u += w / 24) g.fillRect(x + u, y, Math.max(1, w / 110), h);
  if (p === 'hoops') for (let v = h * 0.08; v < h; v += h / 4.5) g.fillRect(x, y + v, w, h / 9);
  if (p === 'halves') g.fillRect(x + w * 0.5, y, w * 0.5, h);
  if (p === 'sash')
    poly(g, x, y, w, h, [
      [0.36, 0],
      [0.46, 0],
      [0.66, 1],
      [0.56, 1],
    ]);
  if (p === 'chevron')
    poly(g, x, y, w, h, [
      [0.375, 0.42],
      [0.5, 0.55],
      [0.625, 0.42],
      [0.625, 0.5],
      [0.5, 0.63],
      [0.375, 0.5],
    ]);
}

/**
 * The team crest on the left chest: about 8 cm across, below the V-neck. The strip wraps a body
 * about 0.95 m round and 0.55 m tall, so the crest is scaled separately across and down.
 */
function drawCrest(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  crest: CanvasImageSource,
): void {
  const size = 0.085; // metres
  const cw = (size / 0.95) * w;
  const ch = (size / 0.55) * h;
  g.drawImage(crest, x + 0.575 * w - cw / 2, y + 0.33 * h - ch / 2, cw, ch);
}

/** Number and name on the back (the strip's seam is at the back, so draw at both ends). */
function drawBackPrint(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  look: Look,
): void {
  g.save();
  g.beginPath();
  g.rect(x, y, w, h);
  g.clip();
  g.fillStyle = look.kit.numc;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  for (const cx of [x, x + w]) {
    g.font = `700 ${h * 0.2}px ${look.font}`;
    g.fillText(String(look.number), cx, y + h * 0.6);
    if (look.backName) {
      g.font = `700 ${h * 0.065}px ${look.font}`;
      g.fillText(look.backName, cx, y + h * 0.47, w * 0.22);
    }
  }
  g.restore();
}

/**
 * The boot is a squashed sphere mapped onto the whole area (top of the area = top of the boot,
 * left/right edges = the heel seam): accent sole, and a stripe down each side.
 */
function drawBoot(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  boots: { upper: string; accent: string },
): void {
  g.fillStyle = boots.accent;
  g.fillRect(x, y + h * 0.72, w, h * 0.28); // sole
  for (const cx of [0.25, 0.75]) {
    // a stripe across each side, rising toward the heel
    poly(g, x, y, w, h, [
      [cx - 0.09, 0.62],
      [cx - 0.04, 0.3],
      [cx + 0.0, 0.3],
      [cx - 0.05, 0.62],
    ]);
  }
  g.fillStyle = shade(boots.upper, 30);
  g.fillRect(x + w * 0.45, y, w * 0.1, h * 0.35); // laces on top, toward the toe
}
