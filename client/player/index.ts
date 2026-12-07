import * as THREE from 'three';
import { buildBody } from './body';
import { BOOTS, shirtName, type MyPlayer } from './settings';
import type { SquadPlayer } from './teams';
import { keeperKit, kitFromTeamFile, paintAtlas, type Kit, type Look, type TeamFile } from './texture';

export * from './face';
export * from './settings';
export * from './teams';
export {
  awayKitFromTeamFile,
  keeperKit,
  kitFromTeamFile,
  type Kit,
  type KitColors,
  type TeamFile,
} from './texture';

/** The back print uses the HUD font. */
const FONT_FAMILY = "'BBH Bogle', system-ui, sans-serif";
let fontReady: Promise<unknown> | null = null;
/** Resolves once the back-print font can be drawn on a canvas. */
export function backPrintFont(): Promise<unknown> {
  fontReady ??= document.fonts.load(`700 40px ${FONT_FAMILY}`).catch(() => undefined);
  return fontReady;
}

let homeKit: Promise<Kit> | null = null;
/** The home team's kit, read from one of its Kit Room packs. */
export function loadHomeKit(packId: string): Promise<Kit> {
  homeKit ??= fetch(`${import.meta.env.BASE_URL}assets/players/${packId}/kit.json`)
    .then((r) => r.json() as Promise<TeamFile>)
    .then(kitFromTeamFile);
  return homeKit;
}

export function lookFor(
  mp: MyPlayer,
  kit: Kit,
  keeper = mp.player.pos === 'GK',
  number = mp.player.num,
  crest: CanvasImageSource | null = null,
): Look {
  const boots = BOOTS[mp.style.boots] ?? BOOTS[0];
  return {
    face: mp.face,
    kit: keeper ? keeperKit(kit) : kit,
    number,
    backName: shirtName(mp),
    boots: { upper: boots.upper, accent: boots.accent },
    font: FONT_FAMILY,
    crest,
  };
}

/** The back-print font has no accented letters: "Ibáñez" prints as "IBANEZ". */
export function plainUpper(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
}

/** The look of a squad player from a team file (keepers get the keeper kit). */
export function lookForSquad(
  p: SquadPlayer,
  kit: Kit,
  nameOnBack = true,
  crest: CanvasImageSource | null = null,
): Look {
  const boots = BOOTS[p.boots] ?? BOOTS[0];
  return {
    face: p.face,
    kit: p.pos === 'GK' ? keeperKit(kit) : kit,
    number: p.num,
    backName: nameOnBack ? plainUpper(p.shirtName.trim() || p.last.trim()) : '',
    boots: { upper: boots.upper, accent: boots.accent },
    font: FONT_FAMILY,
    crest,
  };
}

const crests = new Map<string, Promise<HTMLImageElement | null>>();

/** A team logo, loaded for painting onto shirts (null if it can't be loaded). Cached by URL. */
export function loadCrest(url: string): Promise<HTMLImageElement | null> {
  let crest = crests.get(url);
  if (!crest) {
    const img = new Image();
    img.src = url;
    crest = img.decode().then(
      () => img,
      () => null,
    );
    crests.set(url, crest);
  }
  return crest;
}

/** A player built at runtime from settings (no .glb): body, joints and painted texture. */
export class BuiltPlayer {
  readonly root = new THREE.Group();
  private readonly canvas = document.createElement('canvas');
  private readonly texture = new THREE.CanvasTexture(this.canvas);
  private readonly material = new THREE.MeshStandardMaterial({ map: this.texture, roughness: 0.85 });
  private body: THREE.Group | null = null;
  private head: THREE.BufferGeometry | null = null;
  private faceKey = '';
  /** Goes up each time the body is rebuilt (an animation rig must then be made again). */
  bodyVersion = 0;

  constructor(look: Look) {
    this.root.name = 'Player';
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 4;
    this.set(look);
  }

  /** Repaint, and rebuild the body if the head shape changed. */
  set(look: Look): void {
    const key = JSON.stringify([look.face.head, look.face.nose, look.face.brows, look.face.mouth]);
    if (key !== this.faceKey) {
      this.faceKey = key;
      const rotation = this.body?.rotation.y ?? 0;
      this.body?.removeFromParent();
      this.head?.dispose();
      const built = buildBody(look.face, this.material);
      this.body = built.root;
      this.body.rotation.y = rotation;
      this.head = built.head;
      this.root.add(this.body);
      this.bodyVersion++;
    }
    paintAtlas(look, 512, this.canvas);
    this.texture.needsUpdate = true;
  }

  dispose(): void {
    this.root.removeFromParent();
    this.head?.dispose();
    this.texture.dispose();
    this.material.dispose();
  }
}
