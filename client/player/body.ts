import * as THREE from 'three';
import type { Face } from './face';
import { ATLAS, G, type Part } from './texture';

/**
 * Kit Room's sculpted body, ported: lathe-turned limbs and torso, a deformed-sphere head shaped by
 * the face settings, and joints with Mixamo-style names (Hips, Spine, Neck, Head, LeftArm, ...),
 * so PlayerRig animates it like any Kit Room pack. 1.8 m tall, facing +Z, feet at y = 0.
 */

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const gauss = (a: number, b: number) => Math.exp(-(a * a + b * b));

/** Map a geometry's 0..1 UVs into a part's area of the atlas. */
function mapUV(geo: THREE.BufferGeometry, part: Part): void {
  const [rx, ry, rw, rh] = ATLAS[part];
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    const u = uv.getX(i);
    const v = uv.getY(i);
    uv.setXY(i, (rx + u * rw) / G, 1 - (ry + (1 - v) * rh) / G);
  }
}

/** Average the normals of vertices that share a position, so the UV seam doesn't show. */
function fixSeam(g: THREE.BufferGeometry): void {
  const P = g.attributes.position;
  const N = g.attributes.normal;
  const groups = new Map<string, number[]>();
  for (let i = 0; i < P.count; i++) {
    const key = `${P.getX(i).toFixed(5)},${P.getY(i).toFixed(5)},${P.getZ(i).toFixed(5)}`;
    const ids = groups.get(key);
    if (ids) ids.push(i);
    else groups.set(key, [i]);
  }
  for (const ids of groups.values()) {
    if (ids.length < 2) continue;
    let x = 0;
    let y = 0;
    let z = 0;
    for (const i of ids) {
      x += N.getX(i);
      y += N.getY(i);
      z += N.getZ(i);
    }
    const l = Math.hypot(x, y, z) || 1;
    for (const i of ids) N.setXYZ(i, x / l, y / l, z / l);
  }
  N.needsUpdate = true;
}

/** The head: a sphere deformed into jaw, cheeks, brow, nose and lips by the face settings. */
export function headGeometry(f: Face): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(1, 30, 22, -Math.PI / 2);
  const P = g.attributes.position;
  const sh = [
    { w: 1, j: 0.24, c: 1 },
    { w: 1.04, j: 0.06, c: 1.2 },
    { w: 0.92, j: 0.3, c: 0.95 },
    { w: 1.07, j: 0.12, c: 0.85 },
  ][f.head];
  const [nl, nw] = [
    [1, 1],
    [0.95, 1.5],
    [1.3, 0.95],
    [0.75, 1.15],
  ][f.nose];
  const br = [0.05, 0.07, 0.085, 0.09][f.brows];
  const lip = [0.025, 0.02, 0.012, 0.04][f.mouth];
  for (let i = 0; i < P.count; i++) {
    let x = P.getX(i);
    const y = P.getY(i);
    let z = P.getZ(i);
    const fm = smooth(0.15, 0.85, z); // how much of the face this vertex is
    const ax = Math.abs(x);
    const sx = Math.sign(x) || 1;
    const t = smooth(0, -1, y);
    x *= sh.w * (1 - sh.j * t); // jaw taper
    z *= 1 - 0.08 * t;
    z += 0.12 * t * fm * sh.c + 0.09 * gauss(x / 0.28, (y + 0.8) / 0.16) * fm * sh.c; // chin
    if (z < 0) z -= 0.07 * smooth(0.1, 0.7, y) * smooth(0, -0.6, z); // back of the skull
    z += br * Math.exp(-(((y - 0.21) / 0.07) ** 2)) * Math.exp(-((x / 0.55) ** 2)) * fm; // brow
    z -= 0.07 * gauss((ax - 0.3) / 0.13, (y - 0.1) / 0.08) * fm; // eye sockets
    let na = y > 0.16 ? 0 : 0.02 + 0.17 * smooth(0.14, -0.25, y);
    if (y < -0.27) na *= Math.exp(-(((y + 0.27) / 0.035) ** 2));
    z +=
      nl * na * Math.exp(-((x / (0.085 * nw)) ** 2)) * fm +
      0.035 * nw * gauss((ax - 0.1 * nw) / 0.05, (y + 0.24) / 0.05) * fm; // nose
    x += sx * 0.045 * gauss((ax - 0.62) / 0.18, (y + 0.05) / 0.16) * smooth(0, 0.5, z); // cheekbones
    z += lip * gauss(x / 0.2, (y + 0.47) / 0.035) * fm - 0.015 * gauss(x / 0.24, (y + 0.43) / 0.015) * fm; // lips
    P.setXYZ(i, x * 0.085, y * 0.125, z * 0.105);
  }
  mapUV(g, 'head');
  g.computeVertexNormals();
  fixSeam(g);
  return g;
}

function lathe(
  part: Part,
  profile: [number, number][],
  sx: number,
  sz: number,
  hang = false,
): THREE.BufferGeometry {
  const pts = new THREE.SplineCurve(profile.map(([r, y]) => new THREE.Vector2(r, y)))
    .getPoints(profile.length * 2)
    .map((p) => new THREE.Vector2(Math.max(0, p.x), p.y));
  const g = new THREE.LatheGeometry(pts, 20, Math.PI, Math.PI * 2);
  g.scale(sx, 1, sz);
  if (hang) g.translate(0, -profile[profile.length - 1][1], 0);
  mapUV(g, part);
  g.computeVertexNormals();
  fixSeam(g);
  return g;
}

function ellipsoid(part: Part, sx: number, sy: number, sz: number): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(1, 14, 10, -Math.PI / 2);
  g.scale(sx, sy, sz);
  mapUV(g, part);
  g.computeVertexNormals();
  fixSeam(g);
  return g;
}

/** Lathe profiles: [radius, height] from the bottom up. */
const PROFILE: Record<string, [number, number][]> = {
  torso: [
    [0, 0],
    [0.15, 0.005],
    [0.152, 0.08],
    [0.165, 0.2],
    [0.185, 0.32],
    [0.195, 0.39],
    [0.19, 0.43],
    [0.165, 0.47],
    [0.11, 0.505],
    [0, 0.52],
  ],
  hips: [
    [0, -0.02],
    [0.13, 0],
    [0.165, 0.06],
    [0.17, 0.14],
    [0.155, 0.2],
    [0.13, 0.23],
    [0, 0.235],
  ],
  uarm: [
    [0, 0],
    [0.04, 0.005],
    [0.042, 0.08],
    [0.05, 0.2],
    [0.056, 0.28],
    [0.04, 0.31],
    [0, 0.315],
  ],
  farm: [
    [0, 0],
    [0.03, 0.005],
    [0.033, 0.06],
    [0.042, 0.2],
    [0.04, 0.26],
    [0, 0.27],
  ],
  hand: [
    [0, 0],
    [0.02, 0.01],
    [0.032, 0.05],
    [0.03, 0.09],
    [0, 0.1],
  ],
  thigh: [
    [0, 0],
    [0.05, 0.005],
    [0.055, 0.06],
    [0.075, 0.25],
    [0.085, 0.38],
    [0.07, 0.43],
    [0, 0.44],
  ],
  shin: [
    [0, 0],
    [0.03, 0.005],
    [0.033, 0.05],
    [0.045, 0.2],
    [0.055, 0.3],
    [0.048, 0.38],
    [0, 0.4],
  ],
};

/** Body geometry shared by every built player (only the head depends on the face). */
let shared: Record<string, THREE.BufferGeometry> | null = null;
function bodyGeometry(): Record<string, THREE.BufferGeometry> {
  shared ??= {
    hips: lathe('hips', PROFILE.hips, 1, 0.7),
    torso: lathe('torso', PROFILE.torso, 1, 0.62),
    thigh: lathe('thigh', PROFILE.thigh, 1, 1.05, true),
    shin: lathe('shin', PROFILE.shin, 1, 1, true),
    uarm: lathe('uarm', PROFILE.uarm, 1, 1, true),
    farm: lathe('farm', PROFILE.farm, 1, 1, true),
    hand: lathe('hand', PROFILE.hand, 0.65, 1.1, true),
    boot: ellipsoid('boot', 0.052, 0.045, 0.13),
    delt: ellipsoid('uarm', 0.054, 0.05, 0.058),
    ear: earGeometry(),
  };
  return shared;
}

/** Ears are plain skin: every UV points at the neck area. */
function earGeometry(): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(1, 10, 8);
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, 48 / G, 1 - 160 / G);
  return g;
}

/**
 * Build the body. The head geometry is made for this face (dispose it with the player); the rest
 * of the geometry is shared.
 */
export function buildBody(
  face: Face,
  material: THREE.Material,
): { root: THREE.Group; head: THREE.BufferGeometry } {
  const geo = bodyGeometry();
  const root = new THREE.Group();
  root.name = 'Body';
  const mesh = (parent: THREE.Object3D, g: THREE.BufferGeometry, x = 0, y = 0, z = 0) => {
    const m = new THREE.Mesh(g, material);
    m.position.set(x, y, z);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  };
  const joint = (name: string, parent: THREE.Object3D, x: number, y: number, z: number) => {
    const j = new THREE.Group();
    j.name = name;
    j.position.set(x, y, z);
    parent.add(j);
    return j;
  };

  const hips = joint('Hips', root, 0, 0.92, 0);
  mesh(hips, geo.hips, 0, -0.08, 0);
  const spine = joint('Spine', hips, 0, 0.1, 0);
  mesh(spine, geo.torso);
  const neck = joint('Neck', spine, 0, 0.49, 0);
  const headJoint = joint('Head', neck, 0, 0.045, 0);
  const head = headGeometry(face);
  mesh(headJoint, head, 0, 0.1, 0.01);
  for (const s of [-1, 1]) {
    const ear = mesh(headJoint, geo.ear, s * 0.08, 0.093, -0.006);
    ear.scale.set(0.011, 0.026, 0.018);
    ear.rotation.y = s * 0.25;
  }
  for (const s of [-1, 1]) {
    const side = s > 0 ? 'Left' : 'Right';
    const up = joint(`${side}UpLeg`, hips, s * 0.09, 0, 0);
    mesh(up, geo.thigh);
    const leg = joint(`${side}Leg`, up, 0, -0.42, 0);
    mesh(leg, geo.shin);
    const foot = joint(`${side}Foot`, leg, 0, -0.4, 0);
    mesh(foot, geo.boot, 0, -0.055, 0.035);
    const arm = joint(`${side}Arm`, spine, s * 0.205, 0.45, 0);
    arm.rotation.z = s * 0.18;
    mesh(arm, geo.delt, 0, -0.035, 0);
    mesh(arm, geo.uarm);
    const fore = joint(`${side}ForeArm`, arm, 0, -0.29, 0);
    mesh(fore, geo.farm);
    const hand = joint(`${side}Hand`, fore, 0, -0.265, 0);
    mesh(hand, geo.hand);
  }
  return { root, head };
}
