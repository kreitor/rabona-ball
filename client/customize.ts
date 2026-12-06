import * as THREE from 'three';
import { CONFIG } from '../shared';
import {
  backPrintFont,
  BOOTS,
  BuiltPlayer,
  CELEBRATIONS,
  defaultMyPlayer,
  EYEC,
  faceThumb,
  HAIRC,
  loadHomeKit,
  loadMyPlayer,
  lookFor,
  NATIONALITIES,
  OPT,
  POSITIONS,
  PRESETS,
  sameFace,
  sanitize,
  saveMyPlayer,
  SKIN,
  type Face,
  type Kit,
  type MyPlayer,
} from './player';
import { PlayerRig } from './players';

type View = 'main' | 'appearance';

/** Appearance rows: face field, label, and its choices (text labels or colour swatches). */
const APPEARANCE: [keyof Face, string, string[]][] = [
  ['head', 'Head shape', OPT.head],
  ['skin', 'Skin', SKIN],
  ['hair', 'Hair', OPT.hair],
  ['hc', 'Hair colour', HAIRC],
  ['beard', 'Facial hair', OPT.beard],
  ['eyes', 'Eyes', OPT.eyes],
  ['ec', 'Eye colour', EYEC],
  ['brows', 'Brows', OPT.brows],
  ['nose', 'Nose', OPT.nose],
  ['mouth', 'Mouth', OPT.mouth],
];

const esc = (t: string) =>
  t.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/**
 * Customization > My Player: details, position, appearance and style on the left, a live 3D
 * preview in the home kit on the right (drag to rotate). "Save as My Player" stores it in
 * localStorage. Plain HTML for now (no design yet).
 */
export class CustomizeMenu {
  private readonly root = document.getElementById('customize') as HTMLElement;
  private readonly stage: HTMLElement;
  private readonly status: HTMLElement;
  private draft: MyPlayer = loadMyPlayer() ?? defaultMyPlayer();
  private view: View = 'main';
  private open = false;
  private onClose: (() => void) | null = null;

  // Preview (made on first open).
  private renderer: THREE.WebGLRenderer | null = null;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(30, 1, 0.05, 50);
  private readonly turntable = new THREE.Group();
  private player: BuiltPlayer | null = null;
  private rig: PlayerRig | null = null;
  private rigVersion = -1;
  private kit: Kit | null = null;
  private spin = -0.5;
  private lastFrame = 0;

  constructor(private readonly onSave: (mp: MyPlayer) => void) {
    this.root.innerHTML = this.markup();
    this.stage = this.root.querySelector('.cz-stage')!;
    this.status = this.root.querySelector('.cz-status')!;
    this.root.addEventListener('click', (e) => this.onClick(e));
    this.root.addEventListener('input', (e) => this.onInput(e));
    this.root.addEventListener('change', (e) => this.onInput(e));
    window.addEventListener('keydown', (e) => this.onKey(e), { capture: true });
    this.setupDrag();
  }

  get isOpen(): boolean {
    return this.open;
  }

  /** Open with the saved player (or a new one). `onClose` runs when the screen is left. */
  show(onClose: () => void): void {
    this.onClose = onClose;
    this.draft = loadMyPlayer() ?? defaultMyPlayer();
    this.open = true;
    this.root.hidden = false;
    this.setView('main');
    this.syncForm();
    this.setStatus(loadMyPlayer() ? '' : 'Not saved yet: save to play as this player.');
    this.startPreview();
  }

  hide(): void {
    if (!this.open) return;
    this.open = false;
    this.root.hidden = true;
    const done = this.onClose;
    this.onClose = null;
    done?.();
  }

  // ---------------------------------------------------------------- markup

  private markup(): string {
    const chips = (field: string, labels: readonly string[]) =>
      labels
        .map((label, i) =>
          label.startsWith('#')
            ? `<button type="button" class="cz-swatch" data-field="${field}" data-value="${i}" style="--c:${label}" aria-label="${field} ${i + 1}"></button>`
            : `<button type="button" class="cz-chip" data-field="${field}" data-value="${i}">${esc(label)}</button>`,
        )
        .join('');
    const presets = PRESETS.map(
      (p, i) =>
        `<button type="button" class="cz-preset" data-preset="${i}" aria-label="Face preset ${i + 1}"><img src="${faceThumb(p)}" alt="" /></button>`,
    ).join('');
    const nations = NATIONALITIES.map((n) => `<option>${esc(n)}</option>`).join('');
    return `
      <div class="cz-panel">
        <h1 class="cz-title">CUSTOMIZATION <span>/ MY PLAYER</span></h1>
        <div class="cz-scroll">
          <section class="cz-view" data-view="main">
            <h2>Details</h2>
            <label class="cz-field"><span>First name</span><input data-input="first" maxlength="24" autocomplete="off" /></label>
            <label class="cz-field"><span>Last name</span><input data-input="last" maxlength="24" autocomplete="off" /></label>
            <label class="cz-field"><span>Shirt name</span><input data-input="shirtName" maxlength="16" autocomplete="off" /></label>
            <label class="cz-field"><span>Number</span><input data-input="num" type="number" min="1" max="99" /></label>
            <label class="cz-field"><span>Nationality</span><select data-input="nationality">${nations}</select></label>

            <h2>Position</h2>
            <div class="cz-row">${POSITIONS.map((p) => `<button type="button" class="cz-chip" data-pos="${p}">${p}</button>`).join('')}</div>

            <h2>Appearance</h2>
            <button type="button" class="cz-link" data-go="appearance">
              <img class="cz-face" alt="" /><span>Edit face, hair and skin</span><b>›</b>
            </button>

            <h2>Style</h2>
            <div class="cz-group"><span>Boots</span><div class="cz-row">${BOOTS.map(
              (b, i) =>
                `<button type="button" class="cz-chip cz-boot" data-boots="${i}"><i style="--a:${b.upper};--b:${b.accent}"></i>${esc(b.name)}</button>`,
            ).join('')}</div></div>
            <div class="cz-group"><span>Celebration</span><div class="cz-row">${CELEBRATIONS.map(
              (c) =>
                `<button type="button" class="cz-chip" data-celebration="${c.id}">${esc(c.name)}</button>`,
            ).join('')}</div></div>
          </section>

          <section class="cz-view" data-view="appearance" hidden>
            <button type="button" class="cz-back" data-go="main">‹ Back</button>
            <div class="cz-group"><span>Face presets</span><div class="cz-row cz-presets">${presets}</div></div>
            ${APPEARANCE.map(([f, label, values]) => `<div class="cz-group"><span>${label}</span><div class="cz-row">${chips(f, values)}</div></div>`).join('')}
          </section>
        </div>
        <div class="cz-actions">
          <button type="button" class="cz-save" data-action="save">Save as My Player</button>
          <button type="button" class="cz-close" data-action="close">Back</button>
          <span class="cz-status" role="status"></span>
        </div>
      </div>
      <div class="cz-stage"><span class="cz-hint">Drag to rotate</span></div>`;
  }

  // ---------------------------------------------------------------- form

  private syncForm(): void {
    const p = this.draft.player;
    for (const input of this.root.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-input]')) {
      const key = input.dataset.input as keyof MyPlayer['player'];
      if (document.activeElement !== input) input.value = String(p[key]);
    }
    const shirt = this.root.querySelector<HTMLInputElement>('[data-input="shirtName"]')!;
    shirt.placeholder = p.last.toUpperCase();
    const on = (selector: string, test: (el: HTMLElement) => boolean) => {
      for (const el of this.root.querySelectorAll<HTMLElement>(selector))
        el.classList.toggle('is-on', test(el));
    };
    on('[data-pos]', (el) => el.dataset.pos === p.pos);
    on('[data-boots]', (el) => Number(el.dataset.boots) === this.draft.style.boots);
    on('[data-celebration]', (el) => el.dataset.celebration === this.draft.style.celebration);
    on('[data-field]', (el) => this.draft.face[el.dataset.field as keyof Face] === Number(el.dataset.value));
    on('[data-preset]', (el) => sameFace(PRESETS[Number(el.dataset.preset)], this.draft.face));
    this.root.querySelector<HTMLImageElement>('.cz-face')!.src = faceThumb(this.draft.face, 36, 42);
  }

  private onInput(e: Event): void {
    const input = (e.target as HTMLElement).closest<HTMLInputElement | HTMLSelectElement>('[data-input]');
    if (!input) return;
    const p = this.draft.player;
    switch (input.dataset.input) {
      case 'first':
      case 'last':
      case 'shirtName':
        p[input.dataset.input] = input.value;
        break;
      case 'num': {
        const n = Number.parseInt(input.value, 10);
        if (n >= 1 && n <= 99) p.num = n;
        else if (e.type === 'change') input.value = String(p.num); // put back a valid number
        break;
      }
      case 'nationality':
        p.nationality = input.value;
        break;
    }
    this.changed();
  }

  private onClick(e: MouseEvent): void {
    const el = (e.target as HTMLElement).closest<HTMLElement>('button');
    if (!el) return;
    const d = el.dataset;
    if (d.go) this.setView(d.go as View);
    else if (d.pos) this.draft.player.pos = d.pos as MyPlayer['player']['pos'];
    else if (d.boots) this.draft.style.boots = Number(d.boots);
    else if (d.celebration) this.draft.style.celebration = d.celebration as MyPlayer['style']['celebration'];
    else if (d.preset) this.draft.face = { ...PRESETS[Number(d.preset)] };
    else if (d.field) this.draft.face[d.field as keyof Face] = Number(d.value);
    else if (d.action === 'save') return this.save();
    else if (d.action === 'close') return this.hide();
    else return;
    this.changed();
    if (d.celebration) this.rig?.celebrate(this.draft.style.celebration); // show it
  }

  private onKey(e: KeyboardEvent): void {
    if (!this.open) return;
    // The screen owns the keyboard while it is up (typing names must not move the player).
    e.stopImmediatePropagation();
    if (e.code !== 'Escape') return;
    e.preventDefault();
    if (this.view !== 'main') this.setView('main');
    else this.hide();
  }

  private changed(): void {
    this.syncForm();
    this.refreshPreview();
    this.setStatus('Unsaved changes.');
  }

  private save(): void {
    const mp = sanitize(this.draft);
    if (!mp) return;
    this.draft = mp;
    this.syncForm();
    if (!saveMyPlayer(mp)) return this.setStatus('Could not save: browser storage is unavailable.');
    this.onSave(mp);
    this.setStatus('Saved. My Player joins your team.');
  }

  private setStatus(text: string): void {
    this.status.textContent = text;
  }

  private setView(view: View): void {
    this.view = view;
    for (const section of this.root.querySelectorAll<HTMLElement>('.cz-view')) {
      section.hidden = section.dataset.view !== view;
    }
    this.root.querySelector('.cz-scroll')!.scrollTop = 0;
  }

  // ---------------------------------------------------------------- preview

  private startPreview(): void {
    if (!this.renderer) this.setupScene();
    Promise.all([loadHomeKit(CONFIG.teams.home.models[0]), backPrintFont()])
      .then(([kit]) => {
        this.kit = kit;
        this.refreshPreview();
      })
      .catch((err) => console.warn('Home kit failed to load for the preview.', err));
    this.lastFrame = performance.now();
    const frame = (now: number) => {
      if (!this.open) return;
      const dt = Math.min(0.1, (now - this.lastFrame) / 1000);
      this.lastFrame = now;
      this.rig?.update({
        speed: 0,
        travelled: 0,
        dt,
        sliding: false,
        falling: false,
        charging: false,
        holding: false,
      });
      this.turntable.rotation.y = this.spin;
      this.renderer!.render(this.scene, this.camera);
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }

  private refreshPreview(): void {
    if (!this.kit) return;
    const look = lookFor(this.draft, this.kit);
    if (this.player) this.player.set(look);
    else {
      this.player = new BuiltPlayer(look);
      this.turntable.add(this.player.root);
    }
    // A rig takes the joints' current rotations as rest, so make one only for a fresh body.
    if (this.player.bodyVersion !== this.rigVersion) {
      this.rigVersion = this.player.bodyVersion;
      this.rig = new PlayerRig(this.player.root);
    }
  }

  private setupScene(): void {
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.shadowMap.enabled = true;
    this.stage.prepend(renderer.domElement);
    this.renderer = renderer;

    this.scene.add(new THREE.HemisphereLight(0xdfe9ff, 0x1d3a24, 1.1));
    const sun = new THREE.DirectionalLight(0xfff4dd, 2.6);
    sun.position.set(3, 6, 4);
    sun.castShadow = true;
    sun.shadow.mapSize.setScalar(1024);
    Object.assign(sun.shadow.camera, { left: -1.5, right: 1.5, top: 2.5, bottom: -0.5 });
    this.scene.add(sun);
    const rim = new THREE.DirectionalLight(0xbfd8ff, 1.2);
    rim.position.set(-4, 3, -4);
    this.scene.add(rim);

    const ground = new THREE.Mesh(
      new THREE.CircleGeometry(1.4, 48),
      new THREE.MeshStandardMaterial({ color: 0x2a6f36, roughness: 1 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    this.scene.add(ground, this.turntable);

    this.camera.position.set(0, 1.3, 5.4);
    this.camera.lookAt(0, 0.95, 0);
    const resize = () => {
      const w = this.stage.clientWidth;
      const h = this.stage.clientHeight;
      if (!w || !h) return;
      renderer.setSize(w, h, false);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
    };
    new ResizeObserver(resize).observe(this.stage);
    resize();
  }

  /** Drag (mouse, pen or touch) on the preview turns the player. */
  private setupDrag(): void {
    let lastX: number | null = null;
    this.stage.addEventListener('pointerdown', (e) => {
      lastX = e.clientX;
      this.stage.setPointerCapture(e.pointerId);
    });
    this.stage.addEventListener('pointermove', (e) => {
      if (lastX === null) return;
      this.spin += (e.clientX - lastX) * 0.012;
      lastX = e.clientX;
    });
    const end = () => (lastX = null);
    this.stage.addEventListener('pointerup', end);
    this.stage.addEventListener('pointercancel', end);
  }
}
