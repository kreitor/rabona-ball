import * as THREE from 'three';
import {
  chargeRatio,
  CONFIG,
  copyVec3,
  humanPlayer,
  humanTakingSetPiece,
  isDiveDown,
  isDiving,
  isDown,
  isHolding,
  isSliding,
  isTackling,
  passTarget,
  SENT_OFF_EXIT,
  lerp,
  lerpAngle,
  vec3,
  type MatchEvent,
  type MatchState,
  type PlayerState,
  type Team,
  type Vec3,
} from '../shared';
import {
  backPrintFont,
  BuiltPlayer,
  hudName,
  loadCrest,
  loadHomeKit,
  lookFor,
  type MyPlayer,
} from './player';
import { displayName, modelFor, PlayerModelLibrary, PlayerRig, type CelebrationPose } from './players';
import { buildSlot, slotName, type MatchTeam, type TeamSlot } from './teams';

const B = CONFIG.ball;
const P = CONFIG.player;
/** A sent-off player fades out over this many metres before the exit. */
const FADE_DISTANCE = 2.5;
const R = CONFIG.render;

/** The subset of sim state needed to interpolate a frame. */
export interface RenderSnapshot {
  ball: Vec3;
  players: { pos: Vec3; facing: number }[];
}

export function createSnapshot(): RenderSnapshot {
  return { ball: vec3(), players: [] };
}

export function captureSnapshot(state: MatchState, out: RenderSnapshot): RenderSnapshot {
  copyVec3(out.ball, state.ball.pos);
  out.players.length = state.players.length;
  state.players.forEach((p, i) => {
    const snap = (out.players[i] ??= { pos: vec3(), facing: 0 });
    copyVec3(snap.pos, p.pos);
    snap.facing = p.facing;
  });
  return out;
}

/** Loads a player's model: a Kit Room pack, or My Player built from settings. */
type ModelSource = () => Promise<{ object: THREE.Object3D; dispose?: () => void }>;

/** My Player in the current match: which player it is, and their settings. */
export interface MyPlayerSlot {
  id: number;
  settings: MyPlayer;
}

/**
 * One player. Shows a capsule until the player's model (if any) has loaded, then the animated
 * model. The body pivots at the feet so a sliding tackle can tip it onto the ground.
 */
class PlayerView {
  readonly root = new THREE.Group();
  readonly body = new THREE.Group();
  rig: PlayerRig | null = null;
  private readonly placeholder = new THREE.Group();
  private readonly ownMaterials: THREE.Material[] = [];
  private disposed = false;
  /** Opacity (1: solid). Fading clones the materials first, as pack materials are shared. */
  private fade = 1;
  private fadeMaterials: THREE.Material[] | null = null;
  private disposeModel: (() => void) | undefined;
  private readonly lastPos = new THREE.Vector3();
  private hasLastPos = false;
  /** Smoothed body tip (local XZ, length = angle): back for a slide, toward the hit for a fall. */
  private tipX = 0;
  private tipZ = 0;
  private readonly tipAxis = new THREE.Vector3();
  /** Smoothed body offset (local) for a keeper's dive: up off the ground, back along the dive. */
  private lift = 0;
  private shiftX = 0;
  private shiftZ = 0;

  constructor(
    p: PlayerState,
    source: ModelSource | null,
    geometry: THREE.CapsuleGeometry,
    noseGeometry: THREE.BoxGeometry,
  ) {
    const team = CONFIG.teams[p.team];
    const color = p.role === 'keeper' ? team.keeperColor : team.color;
    const bodyMat = new THREE.MeshStandardMaterial({ color, roughness: 0.6 });
    const noseMat = new THREE.MeshStandardMaterial({ color: 0xffffff });
    this.ownMaterials.push(bodyMat, noseMat);
    const mesh = new THREE.Mesh(geometry, bodyMat);
    mesh.position.y = P.height / 2;
    mesh.castShadow = true;
    this.placeholder.add(mesh);
    // Facing marker on the chest (local +X is forward).
    const nose = new THREE.Mesh(noseGeometry, noseMat);
    nose.position.set(P.radius * 0.9, P.height * 0.72, 0);
    this.placeholder.add(nose);
    this.body.add(this.placeholder);
    this.root.add(this.body);

    source?.()
      .then(({ object, dispose }) => {
        if (this.disposed) return dispose?.();
        this.disposeModel = dispose;
        object.rotation.y = Math.PI / 2; // model faces +Z; the sim's forward is local +X
        this.body.add(object);
        this.placeholder.visible = false;
        this.rig = new PlayerRig(object);
      })
      .catch((err) => console.warn(`Player ${p.id}'s model failed to load; keeping the capsule.`, err));
  }

  /**
   * Tip the whole body over at the feet: lying back feet-first in a slide (local +X is forward),
   * or knocked over toward the direction of the hit after a foul.
   */
  tip(p: PlayerState, dt: number): void {
    let tx = 0;
    let tz = 0;
    let lift = 0;
    let sx = 0;
    let sz = 0;
    if (isDiveDown(p)) {
      // Keeper's dive: laid out sideways, in the air at the dive's height, then down on the ground.
      const rel = Math.atan2(p.diveDirZ, p.diveDirX) - p.facing;
      tx = Math.cos(rel) * R.diveLean;
      tz = Math.sin(rel) * R.diveLean;
      sx = -Math.cos(rel) * R.diveShift;
      sz = -Math.sin(rel) * R.diveShift;
      lift = isDiving(p) ? Math.max(0, p.diveHeight - 0.2) : 0;
    } else if (isDown(p)) {
      // World direction of the hit, relative to facing → local (x forward, z = facing + 90°).
      const rel = Math.atan2(p.fallDirZ, p.fallDirX) - p.facing;
      tx = Math.cos(rel) * R.fallLean;
      tz = Math.sin(rel) * R.fallLean;
    } else if (isSliding(p)) {
      tx = -R.slideLean;
    }
    const k = 1 - Math.exp(-R.anim.blend * dt);
    this.tipX += (tx - this.tipX) * k;
    this.tipZ += (tz - this.tipZ) * k;
    this.lift += (lift - this.lift) * k;
    this.shiftX += (sx - this.shiftX) * k;
    this.shiftZ += (sz - this.shiftZ) * k;
    // Local +X is forward, local +Z is facing + 90° (as for the tip direction above).
    this.body.position.set(this.shiftX, this.lift, this.shiftZ);
    const angle = Math.hypot(this.tipX, this.tipZ);
    if (angle < 1e-4) {
      this.body.quaternion.identity();
      return;
    }
    // Rotate "up" toward the tip direction: axis = up × dir.
    this.tipAxis.set(this.tipZ / angle, 0, -this.tipX / angle);
    this.body.quaternion.setFromAxisAngle(this.tipAxis, angle);
  }

  /** Pose the player for this frame (rig only; placement is done by MatchView). */
  animate(p: PlayerState, holding: boolean, dt: number): void {
    const pos = this.root.position;
    const travelled = this.hasLastPos ? Math.hypot(pos.x - this.lastPos.x, pos.z - this.lastPos.z) : 0;
    this.lastPos.copy(pos);
    this.hasLastPos = true;
    this.rig?.update({
      speed: dt > 0 ? travelled / dt : 0,
      travelled: travelled < 2 ? travelled : 0, // ignore teleports (kickoff resets)
      dt,
      sliding: isSliding(p),
      falling: isDown(p),
      diving: isDiveDown(p),
      charging: p.shootHeld,
      holding,
      tackling: isTackling(p) || p.tackleRecover > 0,
    });
  }

  /** Fade the whole player (a sent-off player leaving the pitch). */
  setFade(alpha: number): void {
    if (alpha === this.fade) return;
    this.fade = alpha;
    if (!this.fadeMaterials) {
      if (alpha >= 1) return;
      this.fadeMaterials = [];
      this.root.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        const clone = (m: THREE.Material) => {
          const c = m.clone();
          c.transparent = true;
          this.fadeMaterials!.push(c);
          this.ownMaterials.push(c);
          return c;
        };
        mesh.material = Array.isArray(mesh.material) ? mesh.material.map(clone) : clone(mesh.material);
      });
    }
    for (const m of this.fadeMaterials) m.opacity = alpha;
    this.root.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).castShadow = alpha > 0.5;
    });
  }

  dispose(): void {
    this.disposed = true;
    for (const m of this.ownMaterials) m.dispose(); // pack materials are shared between players
    this.disposeModel?.();
    this.root.removeFromParent();
  }
}

/** Dynamic objects: ball and players. Reads sim state, never writes it. */
export class MatchView {
  readonly ballMesh: THREE.Mesh;
  /** Interpolated ball position for this frame (used by the camera). */
  readonly ballRenderPos = vec3();

  private players: PlayerView[] = [];
  private playersFor: MatchState | null = null;
  /** My Players in this match (yours offline; everyone's online), by player id. */
  private myPlayers = new Map<number, MyPlayer>();
  /** Which human this screen belongs to (state.controllers index; -1: nobody, e.g. a dropped guest). */
  viewer = 0;
  /** The teams picked in QUICK GAME (null: the CONFIG.teams packs). */
  private teams: Record<Team, MatchTeam> | null = null;
  private readonly capsule = new THREE.CapsuleGeometry(P.radius, P.height - 2 * P.radius, 6, 16);
  private readonly noseGeometry = new THREE.BoxGeometry(0.18, 0.12, 0.3);
  /** Marker over the human-controlled player, and their shot-charge ring. */
  private readonly marker: THREE.Group;
  private readonly chargeRing: THREE.Mesh;
  private readonly chargeMat: THREE.MeshBasicMaterial;
  /** Under the teammate a pass would go to now (pass assist), while you have the ball. */
  private readonly passRing: THREE.Mesh;
  private readonly lastBallPos = new THREE.Vector3();
  private readonly tmpAxis = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly chargeLow = new THREE.Color(R.chargeColorLow);
  private readonly chargeHigh = new THREE.Color(R.chargeColorHigh);

  constructor(
    private readonly scene: THREE.Scene,
    private readonly library: PlayerModelLibrary,
  ) {
    this.ballMesh = new THREE.Mesh(
      new THREE.SphereGeometry(B.radius, 24, 16),
      new THREE.MeshStandardMaterial({ map: makeBallTexture(), roughness: 0.45 }),
    );
    this.ballMesh.castShadow = true;
    scene.add(this.ballMesh);

    this.marker = new THREE.Group();
    const arrow = new THREE.Mesh(
      new THREE.ConeGeometry(0.16, 0.3, 4),
      new THREE.MeshBasicMaterial({ color: R.controlMarkerColor }),
    );
    arrow.rotation.x = Math.PI; // point down
    arrow.position.y = P.height + 0.45;
    this.marker.add(arrow);

    this.chargeMat = new THREE.MeshBasicMaterial({ color: this.chargeLow, transparent: true, opacity: 0.85 });
    this.chargeRing = new THREE.Mesh(
      new THREE.RingGeometry(P.radius + 0.12, P.radius + 0.24, 48),
      this.chargeMat,
    );
    this.chargeRing.rotation.x = -Math.PI / 2;
    this.chargeRing.position.y = 0.02;
    this.marker.add(this.chargeRing);
    scene.add(this.marker);

    this.passRing = new THREE.Mesh(
      new THREE.RingGeometry(P.radius + 0.1, P.radius + 0.18, 40),
      new THREE.MeshBasicMaterial({ color: R.controlMarkerColor, transparent: true, opacity: 0.6 }),
    );
    this.passRing.rotation.x = -Math.PI / 2;
    this.passRing.position.y = 0.02;
    this.passRing.visible = false;
    scene.add(this.passRing);
  }

  /** Place meshes between the previous and current sim states. */
  update(prev: RenderSnapshot, curr: MatchState, alpha: number, dt: number): void {
    this.syncPlayers(curr);

    const b = this.ballRenderPos;
    b.x = lerp(prev.ball.x, curr.ball.pos.x, alpha);
    b.y = lerp(prev.ball.y, curr.ball.pos.y, alpha);
    b.z = lerp(prev.ball.z, curr.ball.pos.z, alpha);
    this.ballMesh.position.set(b.x, b.y, b.z);
    this.spinBall();

    curr.players.forEach((p, i) => {
      const view = this.players[i];
      // Sent off: shown while walking off, fading over the last few steps to the exit.
      view.root.visible = !p.sentOff || p.leaving;
      if (p.sentOff && !p.leaving) return;
      view.setFade(
        p.leaving
          ? Math.min(1, Math.hypot(SENT_OFF_EXIT.x - p.pos.x, SENT_OFF_EXIT.z - p.pos.z) / FADE_DISTANCE)
          : 1,
      );
      const from = prev.players[i] ?? { pos: p.pos, facing: p.facing };
      view.root.position.set(lerp(from.pos.x, p.pos.x, alpha), 0, lerp(from.pos.z, p.pos.z, alpha));
      // facing angle a points along (cos a, sin a) in XZ; three's rotation.y is the opposite sense.
      view.root.rotation.y = -lerpAngle(from.facing, p.facing, alpha);
      view.tip(p, dt);
      view.animate(p, isHolding(curr, p), dt);
    });

    const human = humanPlayer(curr, Math.max(0, this.viewer));
    const playing = this.viewer >= 0 && this.viewer < curr.controllers.length;
    // (In the shooter's view it would block the goal.)
    this.marker.visible = playing && !humanTakingSetPiece(curr, this.viewer);
    this.marker.position.copy(this.players[human.id].root.position);
    const charge = chargeRatio(human);
    this.chargeRing.visible = human.shootHeld;
    this.chargeRing.scale.setScalar(0.6 + 0.4 * charge);
    this.chargeMat.color.copy(this.chargeLow).lerp(this.chargeHigh, charge);

    // Who a pass would go to: the way you face (the arrows turn you) picks the teammate.
    const onBall = playing && (curr.ballOwner === human.id || humanTakingSetPiece(curr, this.viewer));
    const target = onBall
      ? passTarget(human, curr.ball, Math.cos(human.facing), Math.sin(human.facing), curr.players)
      : null;
    this.passRing.visible = target !== null && curr.setPiece?.kind !== 'penalty'; // penalties are shots only
    if (target)
      this.passRing.position.set(
        this.players[target.id].root.position.x,
        0.02,
        this.players[target.id].root.position.z,
      );
  }

  /** Animation cues from sim events (kicks). */
  onEvent(e: MatchEvent): void {
    if (e.type === 'kick' || e.type === 'keeperRelease') this.players[e.player]?.rig?.kick();
    if (e.type === 'kickoff') for (const v of this.players) v.rig?.stopCelebration();
  }

  /** Display name of a player's model (for the HUD), once loaded. */
  playerName(state: MatchState, p: PlayerState): Promise<string> | null {
    const mine = this.myPlayers.get(p.id);
    if (mine) return Promise.resolve(hudName(mine));
    const slot = this.slotOf(p);
    if (slot) return slotName(slot, this.library);
    const id = modelFor(state.mode, p);
    return id ? this.library.load(id).then((m) => displayName(m.info)) : null;
  }

  /** Play with these teams (rebuilds the players' meshes). */
  setTeams(teams: Record<Team, MatchTeam>): void {
    this.teams = teams;
    this.playersFor = null;
  }

  /** A player's place in their picked team (null when the CONFIG packs are in use). */
  private slotOf(p: PlayerState): TeamSlot | null {
    const team = this.teams?.[p.team];
    if (!team) return null;
    return team.slots[p.slot] ?? null;
  }

  /** Put My Players in these players' places (none: nobody). Rebuilds the squads' meshes. */
  setMyPlayers(slots: readonly MyPlayerSlot[]): void {
    this.myPlayers = new Map(slots.map((s) => [s.id, s.settings]));
    this.playersFor = null;
  }

  /** Play a celebration on one player (client-side only; the sim never knows). */
  celebrate(id: number, pose: CelebrationPose): void {
    this.players[id]?.rig?.celebrate(pose);
  }

  private sourceFor(state: MatchState, p: PlayerState): ModelSource | null {
    const mine = this.myPlayers.get(p.id) ?? null;
    if (mine) {
      const home = this.teams?.[p.team];
      return () =>
        Promise.all([
          home?.kit ?? loadHomeKit(CONFIG.teams.home.models[0]),
          home ? loadCrest(home.logo) : null,
          backPrintFont(),
        ]).then(([kit, crest]) => {
          const built = new BuiltPlayer(lookFor(mine, kit, p.role === 'keeper', p.number, crest));
          return { object: built.root, dispose: () => built.dispose() };
        });
    }
    const slot = this.slotOf(p);
    if (slot) return () => buildSlot(this.teams![p.team], slot, p.role === 'keeper', this.library);
    const id = modelFor(state.mode, p);
    if (!id) return null;
    return () =>
      this.library.load(id).then((model) => ({ object: this.library.instance(model, p.role === 'keeper') }));
  }

  /** (Re)build player meshes when the match (and so the squad) changes. */
  private syncPlayers(state: MatchState): void {
    if (this.playersFor === state) return;
    for (const v of this.players) v.dispose();
    this.players = state.players.map((p) => {
      const view = new PlayerView(p, this.sourceFor(state, p), this.capsule, this.noseGeometry);
      this.scene.add(view.root);
      return view;
    });
    this.playersFor = state;
  }

  /** Visual roll: rotate by distance travelled about the axis perpendicular to motion. */
  private spinBall(): void {
    const pos = this.ballMesh.position;
    const dx = pos.x - this.lastBallPos.x;
    const dz = pos.z - this.lastBallPos.z;
    const dist = Math.hypot(dx, dz);
    if (dist > 1e-5 && dist < 2) {
      this.tmpAxis.set(dz, 0, -dx).divideScalar(dist);
      this.tmpQuat.setFromAxisAngle(this.tmpAxis, dist / B.radius);
      this.ballMesh.quaternion.premultiply(this.tmpQuat);
    }
    this.lastBallPos.copy(pos);
  }
}

function makeBallTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const g = c.getContext('2d')!;
  const n = 8;
  const w = c.width / n;
  const h = c.height / 4;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < 4; j++) {
      g.fillStyle = (i + j) % 2 ? R.ballColorA : R.ballColorB;
      g.fillRect(i * w, j * h, w, h);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
