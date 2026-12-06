import * as THREE from 'three';
import { CONFIG } from '../shared';

const F = CONFIG.field;
const G = F.goal;
const R = CONFIG.render;
const HALF_L = F.length / 2;
const HALF_W = F.width / 2;
const GOAL_HALF_W = G.width / 2;

/** Builds all static geometry for the cage from CONFIG. */
export function buildArena(scene: THREE.Scene): void {
  const arena = new THREE.Group();
  arena.name = 'arena';
  scene.add(arena);

  // Ground around the cage.
  const surround = new THREE.Mesh(
    new THREE.PlaneGeometry(F.length + 40, F.width + 40),
    new THREE.MeshStandardMaterial({ color: R.surroundColor, roughness: 1 }),
  );
  surround.rotation.x = -Math.PI / 2;
  surround.position.y = -0.01;
  surround.receiveShadow = true;
  arena.add(surround);

  // Pitch with painted markings.
  const pitch = new THREE.Mesh(
    new THREE.PlaneGeometry(F.length, F.width),
    new THREE.MeshStandardMaterial({ map: makePitchTexture(), roughness: 0.95 }),
  );
  pitch.rotation.x = -Math.PI / 2;
  pitch.receiveShadow = true;
  arena.add(pitch);

  // Boards along the bottom of every wall; the near (+Z) side is see-through.
  const boardMat = new THREE.MeshStandardMaterial({ color: R.boardColor, roughness: 0.7 });
  const nearBoardMat = boardMat.clone();
  nearBoardMat.transparent = true;
  nearBoardMat.opacity = R.nearWallOpacity;
  nearBoardMat.depthWrite = false;
  const t = 0.1;
  const bh = R.boardHeight;
  addBox(arena, F.length + 2 * t, bh, t, 0, bh / 2, -HALF_W - t / 2, boardMat);
  addBox(arena, F.length + 2 * t, bh, t, 0, bh / 2, HALF_W + t / 2, nearBoardMat);
  const endSeg = HALF_W - GOAL_HALF_W;
  for (const s of [-1, 1]) {
    for (const zs of [-1, 1]) {
      addBox(arena, t, bh, endSeg, s * (HALF_L + t / 2), bh / 2, zs * (GOAL_HALF_W + endSeg / 2), boardMat);
    }
  }

  // Cage netting above the boards.
  const netH = F.wallHeight - bh;
  const netY = bh + netH / 2;
  addNet(arena, F.length, netH, new THREE.Vector3(0, netY, -HALF_W), 0);
  addNet(arena, F.length, netH, new THREE.Vector3(0, netY, HALF_W), 0, R.nearWallOpacity);
  for (const s of [-1, 1]) {
    for (const zs of [-1, 1]) {
      addNet(
        arena,
        endSeg,
        netH,
        new THREE.Vector3(s * HALF_L, netY, zs * (GOAL_HALF_W + endSeg / 2)),
        Math.PI / 2,
      );
    }
    const aboveH = F.wallHeight - G.height;
    addNet(arena, G.width, aboveH, new THREE.Vector3(s * HALF_L, G.height + aboveH / 2, 0), Math.PI / 2);
  }

  // Frame: corner poles and top rails.
  const frameMat = new THREE.MeshStandardMaterial({ color: 0x3a4652, metalness: 0.6, roughness: 0.4 });
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, F.wallHeight, 10), frameMat);
      pole.position.set(sx * HALF_L, F.wallHeight / 2, sz * HALF_W);
      pole.castShadow = true;
      arena.add(pole);
    }
  }
  addBox(arena, F.length, 0.06, 0.06, 0, F.wallHeight, -HALF_W, frameMat);
  // No top rail on the camera-side (+Z) wall: it would cut across the broadcast view.
  addBox(arena, 0.06, 0.06, F.width, -HALF_L, F.wallHeight, 0, frameMat);
  addBox(arena, 0.06, 0.06, F.width, HALF_L, F.wallHeight, 0, frameMat);

  for (const s of [-1, 1]) arena.add(buildGoal(s));
}

function buildGoal(side: number): THREE.Group {
  const goal = new THREE.Group();
  const x = side * HALF_L;
  const postMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.3 });

  for (const zs of [-1, 1]) {
    const post = new THREE.Mesh(
      new THREE.CylinderGeometry(G.postRadius, G.postRadius, G.height, 12),
      postMat,
    );
    post.position.set(x, G.height / 2, zs * GOAL_HALF_W);
    post.castShadow = true;
    goal.add(post);
  }
  const bar = new THREE.Mesh(
    new THREE.CylinderGeometry(G.postRadius, G.postRadius, G.width + 2 * G.postRadius, 12),
    postMat,
  );
  bar.rotation.x = Math.PI / 2;
  bar.position.set(x, G.height, 0);
  bar.castShadow = true;
  goal.add(bar);

  // Floor inside the goal.
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(G.depth, G.width),
    new THREE.MeshStandardMaterial({ color: R.pitchColorB, roughness: 1 }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(x + (side * G.depth) / 2, 0.001, 0);
  floor.receiveShadow = true;
  goal.add(floor);

  // Nets: back, sides, roof.
  const cx = x + (side * G.depth) / 2;
  addNet(goal, G.width, G.height, new THREE.Vector3(x + side * G.depth, G.height / 2, 0), Math.PI / 2);
  for (const zs of [-1, 1]) {
    addNet(goal, G.depth, G.height, new THREE.Vector3(cx, G.height / 2, zs * GOAL_HALF_W), 0);
  }
  const roof = addNet(goal, G.depth, G.width, new THREE.Vector3(cx, G.height, 0), 0);
  roof.rotation.x = -Math.PI / 2;
  return goal;
}

function addBox(
  parent: THREE.Object3D,
  sx: number,
  sy: number,
  sz: number,
  x: number,
  y: number,
  z: number,
  mat: THREE.Material,
): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), mat);
  m.position.set(x, y, z);
  m.castShadow = !mat.transparent;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

let netTexture: THREE.CanvasTexture | null = null;

function addNet(
  parent: THREE.Object3D,
  width: number,
  height: number,
  pos: THREE.Vector3,
  rotY: number,
  opacityScale = 1,
): THREE.Mesh {
  netTexture ??= makeNetTexture();
  const tex = netTexture.clone();
  tex.repeat.set(width / R.netCellSize, height / R.netCellSize);
  tex.needsUpdate = true;
  const mat = new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    opacity: R.netOpacity * opacityScale,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), mat);
  mesh.position.copy(pos);
  mesh.rotation.y = rotY;
  parent.add(mesh);
  return mesh;
}

function makeNetTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const g = c.getContext('2d')!;
  g.strokeStyle = '#ffffff';
  g.lineWidth = 2;
  g.strokeRect(0, 0, 32, 32);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makePitchTexture(): THREE.CanvasTexture {
  const ppm = 40; // pixels per metre
  const c = document.createElement('canvas');
  c.width = F.length * ppm;
  c.height = F.width * ppm;
  const g = c.getContext('2d')!;
  const X = (m: number) => (m + HALF_L) * ppm;
  const Z = (m: number) => (m + HALF_W) * ppm;

  // Mown stripes.
  const stripes = Math.ceil(F.length / R.stripeWidth);
  for (let i = 0; i < stripes; i++) {
    g.fillStyle = i % 2 ? R.pitchColorA : R.pitchColorB;
    g.fillRect(i * R.stripeWidth * ppm, 0, R.stripeWidth * ppm + 1, c.height);
  }

  g.strokeStyle = R.lineColor;
  g.fillStyle = R.lineColor;
  g.lineWidth = R.lineWidth * ppm;
  const inset = (R.lineWidth / 2) * ppm;
  g.strokeRect(inset, inset, c.width - 2 * inset, c.height - 2 * inset);

  // Halfway line, centre circle, centre spot.
  g.beginPath();
  g.moveTo(X(0), 0);
  g.lineTo(X(0), c.height);
  g.stroke();
  g.beginPath();
  g.arc(X(0), Z(0), R.centreCircleRadius * ppm, 0, Math.PI * 2);
  g.stroke();
  g.beginPath();
  g.arc(X(0), Z(0), 0.15 * ppm, 0, Math.PI * 2);
  g.fill();

  // Penalty areas.
  const pw = F.penaltyArea.width;
  const pd = F.penaltyArea.depth;
  g.strokeRect(X(-HALF_L), Z(-pw / 2), pd * ppm, pw * ppm);
  g.strokeRect(X(HALF_L - pd), Z(-pw / 2), pd * ppm, pw * ppm);

  // Penalty spots.
  for (const x of [-HALF_L + F.penaltySpot, HALF_L - F.penaltySpot]) {
    g.beginPath();
    g.arc(X(x), Z(0), 0.12 * ppm, 0, Math.PI * 2);
    g.fill();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}
