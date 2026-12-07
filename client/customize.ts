import * as THREE from 'three';
import { CONFIG } from '../shared';
import {
  backPrintFont,
  BOOTS,
  BuiltPlayer,
  CELEBRATIONS,
  defaultMyPlayer,
  EYEC,
  drawPortrait,
  facialHairColor,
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
import arrowIcon from './icons/arrow-right-s-fill.svg';
import backIcon from './icons/back-icon.svg';
import brushIcon from './icons/brush-2-fill-dim.svg';
import appearanceIcon from './icons/emoji-sticker-fill.svg';
import presetsIcon from './icons/gallery-view-2.svg';
import presetsIconOn from './icons/gallery-view-2-ink.svg';
import headIcon from './icons/head-profile.svg';
import headIconOn from './icons/head-profile-ink.svg';
import detailsIcon from './icons/info-card-fill.svg';
import scissorsIcon from './icons/scissors-fill.svg';
import scissorsIconOn from './icons/scissors-fill-ink.svg';
import saveIcon from './icons/sd-card-fill.svg';
import faceIcon from './icons/user-smile-fill.svg';
import faceIconOn from './icons/user-smile-fill-ink.svg';
import stageBg from './images/menu-bg.png';
import { PlayerRig } from './players';

/** A row of options: face field, label, and its choices (`thumb`: drawn portraits; `color`: swatches). */
type Row = { field: keyof Face; label: string } & (
  { kind: 'thumb'; count: number } | { kind: 'color'; colors: readonly string[] }
);

/** APPEARANCE tabs (Figma "APPEARANCE Tabs"): PRESETS, then the face options in three groups. */
type Tab = 'presets' | 'head' | 'face' | 'hair';
const TABS: { id: Tab; label: string; icon: string; iconOn: string }[] = [
  { id: 'presets', label: 'Presets', icon: presetsIcon, iconOn: presetsIconOn },
  { id: 'head', label: 'Head', icon: headIcon, iconOn: headIconOn },
  { id: 'face', label: 'Face', icon: faceIcon, iconOn: faceIconOn },
  { id: 'hair', label: 'Hair', icon: scissorsIcon, iconOn: scissorsIconOn },
];
const TAB_ROWS: Record<Exclude<Tab, 'presets'>, Row[]> = {
  head: [
    { field: 'head', label: 'Head', kind: 'thumb', count: OPT.head.length },
    { field: 'skin', label: 'Skin', kind: 'color', colors: SKIN },
  ],
  face: [
    { field: 'brows', label: 'Brows', kind: 'thumb', count: OPT.brows.length },
    { field: 'eyes', label: 'Eyes', kind: 'thumb', count: OPT.eyes.length },
    { field: 'ec', label: 'Eye color', kind: 'color', colors: EYEC },
    { field: 'nose', label: 'Nose', kind: 'thumb', count: OPT.nose.length },
    { field: 'mouth', label: 'Mouth', kind: 'thumb', count: OPT.mouth.length },
  ],
  hair: [
    { field: 'hc', label: 'Hair Color', kind: 'color', colors: HAIRC },
    { field: 'hair', label: 'Hairstyle', kind: 'thumb', count: OPT.hair.length },
    { field: 'fc', label: 'Facial hair Color', kind: 'color', colors: HAIRC },
    { field: 'beard', label: 'Facial hair', kind: 'thumb', count: OPT.beard.length },
  ],
};

/** POSITION dot colours (Figma "Position coloring"): pale when off, strong when on. */
const POSITION_DOTS: Record<string, [string, string]> = {
  GK: ['#ffc183', '#fe8103'],
  DEF: ['#9dadf1', '#4f6def'],
  MID: ['#9ff6a1', '#4aa34c'],
  FWD: ['#f68b8b', '#f35c5c'],
};
const OPTION_NAMES: Partial<Record<keyof Face, string[]>> = OPT;

/** A face option's current value (the facial hair colour follows the hair unless set). */
const faceValue = (f: Face, field: keyof Face) => (field === 'fc' ? facialHairColor(f) : f[field]);

/** Option thumbnails are drawn at twice their 64px size. */
const THUMB_PX = 128;

const esc = (t: string) =>
  t.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/**
 * MY PLAYER (Figma "MY PLAYER", "Position coloring", "APPEARANCE Tabs"): three cards on the left
 * (DETAILS: names, number, nationality, position; APPEARANCE: presets, head, face and hair tabs;
 * STYLE: boots and celebration), a live 3D preview in your team's kit on the right (drag to
 * rotate). SAVE stores the player in localStorage.
 */
export class CustomizeMenu {
  private readonly root = document.getElementById('customize') as HTMLElement;
  private readonly stage: HTMLElement;
  private readonly status: HTMLElement;
  private draft: MyPlayer = loadMyPlayer() ?? defaultMyPlayer();
  private open = false;
  private onClose: (() => void) | null = null;
  /** The face the option thumbnails were last drawn for. */
  private thumbFace = '';
  private tab: Tab = 'presets';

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

  constructor(
    private readonly onSave: (mp: MyPlayer) => void,
    /** Your team's kit for the preview (null: the default home team's). */
    private readonly homeKit: () => Kit | null = () => null,
  ) {
    this.root.innerHTML = this.markup();
    this.stage = this.root.querySelector('.cz-stage')!;
    this.status = this.root.querySelector('.cz-status')!;
    for (const canvas of this.root.querySelectorAll<HTMLCanvasElement>('[data-preset] canvas')) {
      drawPortrait(canvas, PRESETS[Number(canvas.parentElement!.dataset.preset)]);
    }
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
    this.root.querySelector('.cz-scroll')!.scrollTop = 0;
    this.syncForm();
    this.setStatus(loadMyPlayer() ? '' : 'Not saved yet');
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
    const thumb = (attrs: string, label: string) =>
      `<button type="button" class="cz-option cz-option--image" ${attrs} aria-label="${esc(label)}"><canvas width="${THUMB_PX}" height="${THUMB_PX}"></canvas></button>`;
    const swatch = (attrs: string, label: string, color: string) =>
      `<button type="button" class="cz-option cz-option--color" ${attrs} style="--c:${color}" aria-label="${esc(label)}"></button>`;
    const item = (label: string, options: string) =>
      `<div class="cz-item"><h3 class="cz-label">${esc(label)}</h3><div class="cz-options">${options}</div></div>`;
    const row = (r: Row) =>
      item(
        r.label,
        r.kind === 'thumb'
          ? Array.from({ length: r.count }, (_, i) =>
              thumb(
                `data-field="${r.field}" data-value="${i}"`,
                `${r.label}: ${OPTION_NAMES[r.field]?.[i] ?? i + 1}`,
              ),
            ).join('')
          : r.colors
              .map((c, i) => swatch(`data-field="${r.field}" data-value="${i}"`, `${r.label} ${i + 1}`, c))
              .join(''),
      );
    const heading = (icon: string, label: string, tone = '') =>
      `<div class="cz-heading"><img src="${icon}" width="24" height="24" alt=""${tone} /><span>${esc(label)}</span></div>`;
    // A <label> forwards clicks to its first control, so the stepper (two buttons) uses a <div>.
    const field = (label: string, input: string, tag = 'label') =>
      `<${tag} class="cz-field"><span class="cz-field-label">${esc(label)}</span>${input}</${tag}>`;
    const chip = (attrs: string, label: string) =>
      `<button type="button" class="cz-chip" ${attrs}>${esc(label)}</button>`;
    const nations = NATIONALITIES.map((n) => `<option value="${esc(n)}">${esc(n)}</option>`).join('');
    const positions = POSITIONS.map((p) => {
      const [off, on] = POSITION_DOTS[p];
      return `<button type="button" data-pos="${p}"><i class="cz-dot" style="--dot:${off};--dot-on:${on}"></i><span>${p}</span></button>`;
    }).join('');
    const tabs = TABS.map(
      (t) =>
        `<button type="button" role="tab" data-tab="${t.id}"><img class="off" src="${t.icon}" width="24" height="24" alt="" /><img class="on" src="${t.iconOn}" width="24" height="24" alt="" /><span>${t.label}</span></button>`,
    ).join('');

    return `
      <div class="cz-panel">
        <div class="cz-scroll">
          <div class="cz-title">
            <div class="cz-title-left">
              <button type="button" class="cz-title-back" data-action="close" aria-label="Back">
                <img src="${backIcon}" width="40" height="40" alt="" />
              </button>
              <h1>My player</h1>
            </div>
            <div class="cz-title-right">
              <span class="cz-status" role="status"></span>
              <button type="button" class="cz-save" data-action="save">
                <img src="${saveIcon}" width="24" height="24" alt="" /><span>Save</span>
              </button>
            </div>
          </div>

          <section class="cz-card">
            ${heading(detailsIcon, 'Details')}
            <div class="cz-grid">
              ${field('Name', '<input class="cz-input" data-input="first" maxlength="24" autocomplete="off" />')}
              ${field('Lastname', '<input class="cz-input" data-input="last" maxlength="24" autocomplete="off" />')}
              ${field('Shirt name', '<input class="cz-input" data-input="shirtName" maxlength="16" autocomplete="off" />')}
              ${field(
                'Number',
                `<span class="cz-stepper">
                  <button type="button" data-step="-1" aria-label="Lower number"><img src="${arrowIcon}" width="24" height="24" alt="" /></button>
                  <input data-input="num" type="number" min="1" max="99" inputmode="numeric" aria-label="Number" />
                  <button type="button" data-step="1" aria-label="Higher number"><img src="${arrowIcon}" width="24" height="24" alt="" /></button>
                </span>`,
                'div',
              )}
              ${field('Nationality', `<select class="cz-input" data-input="nationality">${nations}</select>`)}
            </div>
            <div class="cz-field">
              <span class="cz-field-label">Position</span>
              <div class="cz-segments" role="group" aria-label="Position">${positions}</div>
            </div>
          </section>

          <section class="cz-card">
            ${heading(appearanceIcon, 'Appearance')}
            <div class="cz-segments" role="tablist" aria-label="Appearance">${tabs}</div>
            <div class="cz-rows" data-panel="presets">
              ${item('Face presets', PRESETS.map((_, i) => thumb(`data-preset="${i}"`, `Face preset ${i + 1}`)).join(''))}
            </div>
            ${(Object.keys(TAB_ROWS) as (keyof typeof TAB_ROWS)[])
              .map(
                (id) =>
                  `<div class="cz-rows" data-panel="${id}" hidden>${TAB_ROWS[id].map(row).join('')}</div>`,
              )
              .join('')}
          </section>

          <section class="cz-card">
            ${heading(brushIcon, 'Style')}
            <div class="cz-rows">
              ${item('Boots', BOOTS.map((b, i) => swatch(`data-boots="${i}" title="${esc(b.name)}"`, `Boots: ${b.name}`, `linear-gradient(${b.upper} 60%, ${b.accent} 60%)`)).join(''))}
              ${item('Celebration', CELEBRATIONS.map((c) => chip(`data-celebration="${c.id}"`, c.name)).join(''))}
            </div>
          </section>
        </div>
      </div>
      <div class="cz-stage">
        <img class="cz-stage-bg" src="${stageBg}" alt="" />
        <div class="cz-stage-backdrop"></div>
        <span class="cz-hint">Drag to rotate</span>
      </div>`;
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
      for (const el of this.root.querySelectorAll<HTMLElement>(selector)) {
        const selected = test(el);
        el.classList.toggle('is-on', selected);
        el.setAttribute('aria-pressed', String(selected));
      }
    };
    on('[data-pos]', (el) => el.dataset.pos === p.pos);
    on('[data-tab]', (el) => el.dataset.tab === this.tab);
    for (const panel of this.root.querySelectorAll<HTMLElement>('[data-panel]')) {
      panel.hidden = panel.dataset.panel !== this.tab;
    }
    this.root.querySelector<HTMLButtonElement>('[data-step="-1"]')!.disabled = p.num <= 1;
    this.root.querySelector<HTMLButtonElement>('[data-step="1"]')!.disabled = p.num >= 99;
    on('[data-boots]', (el) => Number(el.dataset.boots) === this.draft.style.boots);
    on('[data-celebration]', (el) => el.dataset.celebration === this.draft.style.celebration);
    on(
      '[data-field]',
      (el) => faceValue(this.draft.face, el.dataset.field as keyof Face) === Number(el.dataset.value),
    );
    on('[data-preset]', (el) => sameFace(PRESETS[Number(el.dataset.preset)], this.draft.face));
    this.drawThumbs();
  }

  /** Each option's thumbnail is the current face with that option picked. */
  private drawThumbs(): void {
    const key = JSON.stringify(this.draft.face);
    if (key === this.thumbFace) return;
    this.thumbFace = key;
    for (const canvas of this.root.querySelectorAll<HTMLCanvasElement>('[data-field] canvas')) {
      const { field, value } = canvas.parentElement!.dataset as { field: keyof Face; value: string };
      drawPortrait(canvas, { ...this.draft.face, [field]: Number(value) }, field);
    }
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
    if (d.tab) {
      this.tab = d.tab as Tab;
      return this.syncForm();
    }
    if (d.step) {
      const p = this.draft.player;
      p.num = Math.max(1, Math.min(99, p.num + Number(d.step)));
      const input = this.root.querySelector<HTMLInputElement>('[data-input="num"]')!;
      input.value = String(p.num);
    } else if (d.pos) this.draft.player.pos = d.pos as MyPlayer['player']['pos'];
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
    this.hide();
  }

  private changed(): void {
    this.syncForm();
    this.refreshPreview();
    this.setStatus('Unsaved changes');
  }

  private save(): void {
    const mp = sanitize(this.draft);
    if (!mp) return;
    this.draft = mp;
    this.syncForm();
    if (!saveMyPlayer(mp)) return this.setStatus('Could not save: browser storage is unavailable');
    this.onSave(mp);
    this.setStatus('Saved');
  }

  private setStatus(text: string): void {
    this.status.textContent = text;
  }

  // ---------------------------------------------------------------- preview

  private startPreview(): void {
    if (!this.renderer) this.setupScene();
    Promise.all([this.homeKit() ?? loadHomeKit(CONFIG.teams.home.models[0]), backPrintFont()])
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
        diving: false,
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
    this.stage.querySelector('.cz-stage-backdrop')!.after(renderer.domElement);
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
      new THREE.ShadowMaterial({ opacity: 0.45 }), // only the shadow, over the background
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
