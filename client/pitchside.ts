/**
 * Pitchside: the teams and players tool (dev only: tools/pitchside.html under `npm run dev`).
 * From the Figma design:
 *
 *  - TEAMS: every team in public/assets/teams (logo, name, abbreviation and its forward in the
 *    home kit), "Add new", and a ⋮ menu per team (edit, duplicate, delete);
 *  - PLAYERS: every player, team by team, "Add new", and a ⋮ menu per player (edit, delete);
 *  - the team editor: details (name, abbreviation, id), identity (team colours, logo shape and
 *    symbol, with the logo drawn live), the home, away and goalie kits, and the squad order;
 *  - the player editor: details (name, shirt name, number, position, nationality, team) and
 *    style (boots and face).
 *
 * Both editors show the 3D preview on the right; UNDO steps back through your changes and SAVE
 * writes the files through the dev server's API (tools/pitchside-api.ts).
 */
import * as THREE from 'three';
import { CONFIG } from '../shared';
import {
  awayKitFromTeamFile,
  backPrintFont,
  BOOTS,
  BuiltPlayer,
  drawPortrait,
  EYEC,
  FACE_RANGE,
  facialHairColor,
  HAIRC,
  kitFromTeamFile,
  loadCrest,
  lookForSquad,
  NATIONALITIES,
  plainUpper,
  OPT,
  POSITIONS,
  PRESETS,
  sameFace,
  SKIN,
  type Face,
  type Kit,
  type KitColors,
  type Position,
  type SquadPlayer,
  type TeamData,
} from './player';
import { drawLogo } from './player/logo';
import { PlayerRig } from './players';
import addIcon from './icons/add-fill.svg';
import moreIcon from './icons/more-2-fill.svg';
import detailsIcon from './icons/info-card-fill.svg';
import identityIcon from './icons/shield-star-fill.svg';
import kitIcon from './icons/t-shirt-2-fill.svg';
import playersIcon from './icons/user-smile-fill.svg';
/** Black: shown inverted. */
import styleIcon from './icons/brush-2-fill.svg';
import arrowIcon from './icons/arrow-down-s-fill.svg';
import undoIcon from './icons/back-icon-24.svg';
import saveIcon from './icons/sd-card-fill.svg';
import wordmark from './images/rabona-wordmark-dim.svg';

const API = '/__pitchside/teams';
const PATTERNS = ['plain', 'stripes', 'pinstripes', 'hoops', 'halves', 'sash', 'chevron'];
const SHAPES = ['circle', 'shield', 'hexagon', 'diamond', 'square'];
const SYMBOLS = ['initials', 'star', 'sun', 'tower', 'tree', 'wave'];
const SQUAD_SIZE = CONFIG.formation.length;
/** Which squad slot the team cards and the team editor's preview show: the forward. */
const FEATURED = SQUAD_SIZE - 1;
/** Formation order the game uses for the first five: keeper, defender, defender, midfielder, forward. */
const LINEUP: Position[] = ['GK', 'DEF', 'DEF', 'MID', 'FWD'];

type KitKey = 'kit' | 'away' | 'goalie';
const KITS: { key: KitKey; title: string; tab: string }[] = [
  { key: 'kit', title: 'Home kit', tab: 'Home' },
  { key: 'away', title: 'Away kit', tab: 'Away' },
  { key: 'goalie', title: 'Goalie kit', tab: 'Goalie' },
];
const KIT_COLORS: { field: keyof KitColors; label: string }[] = [
  { field: 'main', label: 'Shirt' },
  { field: 'second', label: 'Second' },
  { field: 'shorts', label: 'Shorts' },
  { field: 'socks', label: 'Socks' },
  { field: 'number', label: 'Number' },
];

/** Face rows: drawn portraits for shapes, swatches for colours. */
const FACE_ROWS: {
  field: keyof Face;
  label: string;
  colors?: readonly string[];
  names?: readonly string[];
}[] = [
  { field: 'head', label: 'Head shape', names: OPT.head },
  { field: 'skin', label: 'Skin', colors: SKIN },
  { field: 'brows', label: 'Brows', names: OPT.brows },
  { field: 'eyes', label: 'Eyes', names: OPT.eyes },
  { field: 'ec', label: 'Eye colour', colors: EYEC },
  { field: 'nose', label: 'Nose', names: OPT.nose },
  { field: 'mouth', label: 'Mouth', names: OPT.mouth },
  { field: 'hair', label: 'Hairstyle', names: OPT.hair },
  { field: 'hc', label: 'Hair colour', colors: HAIRC },
  { field: 'beard', label: 'Facial hair', names: OPT.beard },
  { field: 'fc', label: 'Facial hair colour', colors: HAIRC },
];

const esc = (t: string | number) =>
  String(t).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );
/** The UI font has no accents: "Atlético" shows as "ATLETICO". */
const show = (t: string) => esc(plainUpper(t));
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const svgUrl = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

// ---------------------------------------------------------------- state

type Screen = 'teams' | 'players' | 'team' | 'player';
let teams: TeamData[] = [];
let screen: Screen = 'teams';
/**
 * The team being edited (a copy; saved teams change only on Save). In the player editor, the
 * player's team, with the player's edits in it.
 */
let draft: TeamData | null = null;
/** The saved version of the draft (null: a new team, not saved yet). */
let saved: TeamData | null = null;
/** The player shown in the preview (the player editor: the one being edited). */
let playerIndex = FEATURED;
/** Player editor: the team the player is in once saved (another id moves them there). */
let playerTeam = '';
/** Player editor: a player that isn't saved yet. */
let newPlayerOpen = false;
/** Which kit the preview shows (the last one you touched). */
let previewKit: KitKey = 'kit';
/** Earlier drafts, for UNDO. */
let history: string[] = [];
/** The field being typed in: one UNDO step per field, not per key. */
let typingIn: string | null = null;
/** The list item whose ⋮ menu is open (a team id, or "teamId/index" for a player). */
let menuFor: string | null = null;
let status = '';
/** Bumped after a save so logos reload. */
let logoVersion = Date.now();

const app = document.getElementById('app')!;

const dirty = () =>
  !saved ||
  newPlayerOpen ||
  (screen === 'player' && playerTeam !== draft?.id) ||
  JSON.stringify(saved) !== JSON.stringify(draft);

// ---------------------------------------------------------------- API

async function api<T>(method: string, id = '', body?: unknown): Promise<T> {
  const res = await fetch(`${API}${id ? `/${encodeURIComponent(id)}` : ''}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error ?? `${method} failed (${res.status})`);
  return data;
}

async function reload(): Promise<boolean> {
  try {
    teams = (await api<{ teams: TeamData[] }>('GET')).teams.map(complete);
    return true;
  } catch (err) {
    app.innerHTML = `<p class="empty">The Pitchside API isn't available (${esc(String(err))}). Run npm run dev and open /tools/pitchside.html.</p>`;
    return false;
  }
}

const putTeam = (team: TeamData, logo?: string) => api('PUT', team.id, { team, logoSvg: logo });

// ---------------------------------------------------------------- team data

/** Fill in what older team files leave out: team colours, the away and goalie kits. */
function complete(team: TeamData): TeamData {
  const t = clone(team);
  const k = t.kit;
  t.color ??= k.main;
  t.color2 ??= k.second;
  t.color3 ??= k.shorts;
  t.away ??= {
    pattern: 'plain',
    main: k.second,
    second: k.main,
    sleeves: 'main',
    shorts: k.second,
    socks: k.second,
    number: k.main,
  };
  t.goalie ??= {
    pattern: 'plain',
    main: k.keeper,
    second: shade(k.keeper, -45),
    sleeves: 'main',
    shorts: k.shorts,
    socks: k.keeper,
    number: readable(k.keeper),
  };
  return t;
}

function shade(hex: string, amount: number): string {
  const n = Number.parseInt(hex.slice(1, 7), 16);
  const ch = (s: number) => Math.max(0, Math.min(255, ((n >> s) & 255) + amount));
  return `#${[16, 8, 0].map((s) => ch(s).toString(16).padStart(2, '0')).join('')}`;
}

/** Black or white, whichever reads better on the colour. */
function readable(hex: string): string {
  const n = Number.parseInt(hex.slice(1, 7), 16);
  const lum = 0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255);
  return lum > 150 ? '#111111' : '#ffffff';
}

function slug(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function newTeam(): TeamData {
  let n = teams.length + 1;
  while (teams.some((t) => t.id === `new-team-${n}`)) n++;
  return complete({
    format: 'rabona-team',
    version: 1,
    id: `new-team-${n}`,
    name: `New Team ${n}`,
    short: 'NEW',
    color: '#2f6fd6',
    color2: '#f1f1f1',
    logo: { file: 'logo.svg', shape: 'shield', symbol: 'initials' },
    kit: {
      pattern: 'plain',
      main: '#2f6fd6',
      second: '#f1f1f1',
      sleeves: 'main',
      shorts: '#f1f1f1',
      socks: '#2f6fd6',
      boots: '#1d1d1d',
      number: '#ffffff',
      keeper: '#f4c430',
      nameOnBack: true,
    },
    squad: LINEUP.map((pos, i) => newPlayer(pos, [1, 2, 3, 8, 9][i], i)),
  });
}

function duplicate(team: TeamData): TeamData {
  const copy = clone(team);
  let n = 2;
  while (teams.some((t) => t.id === `${team.id}-${n}`)) n++;
  copy.id = `${team.id}-${n}`;
  copy.name = `${team.name} ${n}`;
  // The logo file isn't copied: the duplicate gets a drawn one.
  if (customLogo(copy)) copy.logo.shape = 'circle';
  return copy;
}

function newPlayer(pos: Position, num: number, seed: number): SquadPlayer {
  return {
    first: 'New',
    last: `Player ${num}`,
    shirtName: '',
    num,
    pos,
    nationality: 'Spain',
    face: { ...PRESETS[seed % PRESETS.length] },
    boots: 0,
  };
}

function freeNumber(squad: SquadPlayer[]): number {
  for (let n = 1; n <= 99; n++) if (!squad.some((p) => p.num === n)) return n;
  return 99;
}

function randomFace(): Face {
  const face = {} as Face;
  for (const key of Object.keys(FACE_RANGE) as (keyof typeof FACE_RANGE)[]) {
    face[key] = Math.floor(Math.random() * FACE_RANGE[key]);
  }
  return face;
}

// ---------------------------------------------------------------- logo

/** The logo from the team colours, shape and symbol (the same drawing the original teams use). */
function logoSvg(team: TeamData): string {
  return drawLogo({
    name: team.name,
    short: team.short,
    color: team.color ?? team.kit.main,
    color2: team.color2 ?? team.kit.second,
    shape: team.logo.shape,
    symbol: team.logo.symbol,
  });
}

const savedLogoUrl = (id: string) => `${API}/${id}/logo.svg?v=${logoVersion}`;

/** A hand-made logo (logo.svg as designed), never redrawn. */
const customLogo = (team: TeamData) => team.logo.shape === 'custom';

/** What the team's logo looks like now: the file for a custom logo, else the drawing. */
const logoUrlFor = (team: TeamData) => (customLogo(team) ? savedLogoUrl(team.id) : svgUrl(logoSvg(team)));

// ---------------------------------------------------------------- validation

function teamWarnings(team: TeamData): string[] {
  const out: string[] = [];
  if (!team.name.trim()) out.push('The team needs a name.');
  if (!/^[A-Z]{3}$/.test(team.short)) out.push('The abbreviation must be 3 letters (A–Z).');
  if (team.squad.length < SQUAD_SIZE) {
    out.push(`A team needs at least ${SQUAD_SIZE} players to be playable (it has ${team.squad.length}).`);
  }
  if (team.squad[0] && team.squad[0].pos !== 'GK')
    out.push('The first player in the squad plays in goal: make them a GK.');
  const nums = team.squad.map((p) => p.num);
  const dupes = nums.filter((n, i) => nums.indexOf(n) !== i);
  if (dupes.length) out.push(`Shirt numbers must be unique (repeated: ${[...new Set(dupes)].join(', ')}).`);
  if (teams.some((t) => t.id !== saved?.id && t.short === team.short)) {
    out.push(`Another team already uses ${team.short}.`);
  }
  return out;
}

function playerWarnings(team: TeamData, i: number): string[] {
  const p = team.squad[i];
  const out: string[] = [];
  if (!p.first.trim() || !p.last.trim()) out.push('The player needs a first and last name.');
  if (!Number.isInteger(p.num) || p.num < 1 || p.num > 99) out.push('The number must be 1–99.');
  const target = playerTeam === team.id ? team : teams.find((t) => t.id === playerTeam);
  const mates = target ? target.squad.filter((_, j) => !(target === team && j === i)) : [];
  const same = mates.find((q) => q.num === p.num);
  if (same) out.push(`${plainUpper(`${same.first} ${same.last}`)} already wears #${p.num}.`);
  if (playerTeam !== team.id && !newPlayerOpen && team.squad.length - 1 < SQUAD_SIZE) {
    out.push(
      `Moving them leaves ${plainUpper(team.name)} with ${team.squad.length - 1} players: not playable.`,
    );
  }
  return out;
}

/** Problems that stop a save (the rest are only warnings). */
function blocking(team: TeamData): string | null {
  if (!team.name.trim()) return 'the team needs a name';
  if (!/^[A-Z]{3}$/.test(team.short)) return 'the abbreviation must be 3 letters';
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(team.id)) return 'the id may only use a–z, 0–9 and dashes';
  if (team.squad.some((p) => !p.first.trim() || !p.last.trim())) return 'every player needs a name';
  return null;
}

// ---------------------------------------------------------------- navigation

function go(hash: string): void {
  history_.replaceState(null, '', hash ? `#${hash}` : location.pathname);
}
const history_ = window.history;

function showList(tab: 'teams' | 'players'): void {
  screen = tab;
  draft = saved = null;
  newPlayerOpen = false;
  menuFor = null;
  go(tab === 'players' ? 'players' : '');
  render();
  window.scrollTo(0, 0);
}

function startEditing(team: TeamData, asNew: boolean): void {
  draft = complete(team);
  saved = asNew ? null : clone(draft);
  previewKit = 'kit';
  history = [];
  typingIn = null;
  status = '';
  menuFor = null;
}

function editTeam(team: TeamData, asNew = false): void {
  startEditing(team, asNew);
  screen = 'team';
  newPlayerOpen = false;
  playerIndex = Math.min(FEATURED, draft!.squad.length - 1);
  go(asNew ? '' : `team/${team.id}`);
  render();
  window.scrollTo(0, 0);
}

/** Open a player of a team (index: their place in the squad; -1: a new player). */
function editPlayer(team: TeamData, index: number): void {
  startEditing(team, false);
  screen = 'player';
  newPlayerOpen = index < 0;
  if (newPlayerOpen) {
    const squad = draft!.squad;
    const pos = squad.length < SQUAD_SIZE ? LINEUP[squad.length] : 'MID';
    squad.push(newPlayer(pos, freeNumber(squad), squad.length + Math.floor(Math.random() * 8)));
    index = squad.length - 1;
  }
  playerIndex = index;
  playerTeam = team.id;
  previewKit = draft!.squad[index].pos === 'GK' ? 'goalie' : 'kit';
  go(newPlayerOpen ? 'players' : `player/${team.id}/${index}`);
  render();
  window.scrollTo(0, 0);
}

function confirmLeave(): boolean {
  return (
    !draft ||
    (screen !== 'team' && screen !== 'player') ||
    !dirty() ||
    confirm('Discard the unsaved changes?')
  );
}

// ---------------------------------------------------------------- rendering

function render(): void {
  if (screen === 'teams' || screen === 'players') renderList();
  else if (screen === 'team') renderTeam();
  else renderPlayer();
}

function menu(items: [string, string, boolean?][]): string {
  return `<div class="tm-menu" role="menu">${items
    .map(
      ([action, label, danger]) =>
        `<button type="button" data-menu="${action}"${danger ? ' class="danger"' : ''}>${label}</button>`,
    )
    .join('')}</div>`;
}

function renderList(): void {
  preview.setPlayer(null, null);
  const tab = screen as 'teams' | 'players';
  const body = tab === 'teams' ? teamCards() : playerCards();
  app.innerHTML = `<div class="tm-list">
    <header class="ps-head">
      <div class="ps-brand">
        <span class="ps-wordmark"><img src="${wordmark}" alt="Rabona" /></span>
        <h1>Pitchside</h1>
      </div>
    </header>
    <div class="tm-list-head">
      <div class="ps-tabs" role="tablist">
        <button type="button" role="tab" data-tab="teams" aria-selected="${tab === 'teams'}"${tab === 'teams' ? ' class="is-on"' : ''}>Teams</button>
        <button type="button" role="tab" data-tab="players" aria-selected="${tab === 'players'}"${tab === 'players' ? ' class="is-on"' : ''}>Players</button>
      </div>
      <button type="button" class="btn btn-white" data-action="add-new"><img src="${addIcon}" alt="" />Add new</button>
    </div>
    ${body}
  </div>`;
  for (const c of app.querySelectorAll<HTMLCanvasElement>('canvas[data-bust]')) {
    const team = teams.find((t) => t.id === c.dataset.bust);
    if (team) busts.draw(c, team);
  }
  for (const c of app.querySelectorAll<HTMLCanvasElement>('canvas[data-portrait]')) {
    const [id, i] = c.dataset.portrait!.split('/');
    const p = teams.find((t) => t.id === id)?.squad[Number(i)];
    if (p) drawPortrait(c, p.face);
  }
}

function teamCards(): string {
  const cards = teams.map((t) => {
    const short = t.squad.length < SQUAD_SIZE ? `<small>${t.squad.length} players: not playable</small>` : '';
    return `<div class="tm-card" data-team="${esc(t.id)}" tabindex="0" role="button" aria-label="Edit ${esc(t.name)}">
      <div class="tm-card-clip"><canvas class="tm-card-player" width="520" height="248" data-bust="${esc(t.id)}"></canvas></div>
      <div class="tm-card-details">
        <img class="tm-card-logo" src="${savedLogoUrl(t.id)}" alt="" />
        <div class="tm-card-name"><b>${show(t.name)}</b><span>${esc(t.short)}</span>${short}</div>
      </div>
      <button type="button" class="tm-more" data-more="${esc(t.id)}" aria-label="More for ${esc(t.name)}"><img src="${moreIcon}" alt="" /></button>
      ${
        menuFor === t.id
          ? menu([
              ['edit', 'Edit team'],
              ['duplicate', 'Duplicate'],
              ['delete', 'Delete team', true],
            ])
          : ''
      }
    </div>`;
  });
  return `<div class="tm-cards">${cards.join('') || '<p class="empty">No teams yet.</p>'}</div>`;
}

function playerCards(): string {
  const groups = teams.map((t) => {
    const rows = t.squad.map((p, i) => {
      const ref = `${t.id}/${i}`;
      return `<div class="ps-player-card" data-player-ref="${esc(ref)}" tabindex="0" role="button" aria-label="Edit ${esc(`${p.first} ${p.last}`)}">
        <canvas width="128" height="128" data-portrait="${esc(ref)}"></canvas>
        <span class="num">${p.num}</span>
        <div class="ps-pc-name"><b>${show(`${p.first} ${p.last}`)}</b><span>${p.pos} · ${show(p.nationality)}${i >= SQUAD_SIZE ? ' · reserve' : ''}</span></div>
        <button type="button" class="tm-more" data-more="${esc(ref)}" aria-label="More for ${esc(`${p.first} ${p.last}`)}"><img src="${moreIcon}" alt="" /></button>
        ${
          menuFor === ref
            ? menu([
                ['edit', 'Edit player'],
                ['delete', 'Delete player', true],
              ])
            : ''
        }
      </div>`;
    });
    return `<section class="ps-group">
      <h2><img src="${savedLogoUrl(t.id)}" alt="" />${show(t.name)}<span>${t.squad.length} players</span></h2>
      ${rows.join('') || '<p class="empty">No players.</p>'}
    </section>`;
  });
  return `<div class="tm-cards ps-players">${groups.join('') || '<p class="empty">No teams yet: add a team first.</p>'}</div>`;
}

const field = (label: string, input: string, cls = 'tm-field') =>
  `<label class="${cls}"><span class="tm-label">${esc(label)}</span>${input}</label>`;
const text = (path: string, value: string, extra = '') =>
  `<input class="tm-input" type="text" data-bind="${path}" value="${esc(value)}" ${extra} />`;
const select = (path: string, value: string, options: readonly (string | [string, string])[]) =>
  `<select class="tm-input" data-bind="${path}">${options
    .map((o) => {
      const [v, label] = typeof o === 'string' ? [o, o] : o;
      return `<option value="${esc(v)}"${v === value ? ' selected' : ''}>${esc(label)}</option>`;
    })
    .join('')}</select>`;
const swatch = (path: string, value: string, title: string) =>
  `<button type="button" class="tm-swatch" data-swatch="${path}" style="--c:${esc(value)}" title="${esc(title)}" aria-label="${esc(title)}" aria-haspopup="true"><img src="${arrowIcon}" alt="" /></button>`;

/**
 * Kit and team colours come from this palette (the colours the teams use, grouped by hue), so
 * new and edited teams stay in the same family. A colour a team already has that isn't here is
 * offered too.
 */
const PALETTE = [
  '#260d0d',
  '#470a0a',
  '#f56666',
  '#c55f00',
  '#ff8500',
  '#f28c28',
  '#eee5cf',
  '#dacdac',
  '#d19f00',
  '#f4c430',
  '#ffd129',
  '#d7f33a',
  '#a7c686',
  '#066d2c',
  '#004e11',
  '#0f7b3e',
  '#008d8b',
  '#3d6868',
  '#132d2d',
  '#6fb5ea',
  '#004280',
  '#002b5e',
  '#060e26',
  '#282a67',
  '#62268b',
  '#d62e88',
  '#e85d9a',
  '#fcd7da',
  '#111111',
  '#2b2b2b',
  '#a8a8a8',
  '#d1d1d1',
  '#f1f1f1',
  '#ffffff',
  '#ff8500',
].filter((c, i, all) => all.indexOf(c) === i);

/** The palette popover, opened from a colour pill. */
const palette = document.createElement('div');
palette.className = 'tm-palette';
palette.hidden = true;
palette.setAttribute('role', 'dialog');
document.body.append(palette);
let paletteFor: string | null = null;

/** The value at a dotted path of the draft ("kit.main", "color2", ...). */
function getPath(path: string): string {
  let v: unknown = draft;
  for (const k of path.split('.')) v = (v as Record<string, unknown>)[k];
  return String(v);
}

function openPalette(button: HTMLElement): void {
  const path = button.dataset.swatch!;
  const current = getPath(path).toLowerCase();
  const colors = PALETTE.includes(current) ? PALETTE : [...PALETTE, current];
  paletteFor = path;
  palette.innerHTML = colors
    .map(
      (c) =>
        `<button type="button" data-color="${c}" style="--c:${c}" title="${c}"${c === current ? ' class="is-on"' : ''}></button>`,
    )
    .join('');
  palette.hidden = false;
  const r = button.getBoundingClientRect();
  const w = palette.offsetWidth;
  palette.style.left = `${Math.min(window.scrollX + r.left, window.scrollX + document.documentElement.clientWidth - w - 8)}px`;
  palette.style.top = `${window.scrollY + r.bottom + 8}px`;
}

function closePalette(): void {
  palette.hidden = true;
  paletteFor = null;
}

palette.addEventListener('click', (e) => {
  const el = (e.target as HTMLElement).closest<HTMLElement>('[data-color]');
  if (!el || !paletteFor || !draft) return;
  const path = paletteFor;
  closePalette();
  remember(null);
  typingIn = null;
  setPath(path, el.dataset.color!);
  const pill = app.querySelector<HTMLElement>(`[data-swatch="${path}"]`);
  pill?.style.setProperty('--c', el.dataset.color!);
  focusKit(kitOf(path));
  status = '';
  updateLogo();
  updatePreview();
  refreshStatus();
});
document.addEventListener('mousedown', (e) => {
  if (
    !palette.hidden &&
    !palette.contains(e.target as Node) &&
    !(e.target as HTMLElement).closest('[data-swatch]')
  ) {
    closePalette();
  }
});
const divider = (icon: string, title: string, style = '') =>
  `<div class="tm-divider"><img src="${icon}" alt=""${style ? ` style="${style}"` : ''} /><h2>${esc(title)}</h2><i></i></div>`;

function kitPanel(key: KitKey, title: string): string {
  const k = draft![key] as KitColors;
  const third =
    key === 'kit'
      ? field(
          'Names on back',
          select('kit.nameOnBack', String(draft!.kit.nameOnBack), [
            ['true', 'Yes'],
            ['false', 'No'],
          ]),
        )
      : '';
  return `<section class="tm-panel" data-kit="${key}">
    <div class="tm-panel-title"><h3>${esc(title)}</h3></div>
    <div class="tm-grid3">
      ${field('Pattern', select(`${key}.pattern`, k.pattern, PATTERNS))}
      ${field(
        'Sleeves color',
        select(`${key}.sleeves`, k.sleeves, [
          ['main', 'Main'],
          ['second', 'Second'],
        ]),
      )}
      ${third}
    </div>
    <div class="tm-grid5">
      ${KIT_COLORS.map((c) => field(c.label, `<div class="tm-swatches">${swatch(`${key}.${c.field}`, k[c.field], `${title}: ${c.label}`)}</div>`)).join('')}
    </div>
  </section>`;
}

/** The two-column editor page: the form on the left, the preview and actions on the right. */
function editorPage(crumbLogo: string, crumbName: string, saveLabel: string, form: string): string {
  return `<div class="tm-edit">
    <div class="tm-left">
      <div class="tm-crumbs">
        <button type="button" class="dim" data-action="back">Pitchside</button>
        <span class="dim">/</span>
        <span class="tm-crumb-team"><img id="crumb-logo" src="${crumbLogo}" alt="" /><span id="crumb-name">${show(crumbName)}</span></span>
      </div>
      <ul class="tm-warnings" id="warnings"></ul>
      ${form}
    </div>
    <aside class="tm-right">
      <canvas id="preview"></canvas>
      <div class="tm-actions">
        <button type="button" class="btn btn-outline" data-action="undo"${history.length ? '' : ' disabled'}><img src="${undoIcon}" alt="" />Undo</button>
        <span class="tm-status" id="status"></span>
        <button type="button" class="btn btn-white" data-action="save"><img src="${saveIcon}" alt="" />${saveLabel}</button>
      </div>
      <div class="tm-preview-bar">
        ${
          screen === 'player'
            ? `<div class="tm-tabs">${KITS.map((k) => `<button type="button" data-preview="${k.key}"${previewKit === k.key ? ' class="is-on"' : ''}>${k.tab}</button>`).join('')}</div>`
            : '<span></span>'
        }
        <small id="preview-caption"></small>
      </div>
    </aside>
  </div>`;
}

function mountEditor(): void {
  for (const c of app.querySelectorAll<HTMLCanvasElement>('canvas[data-face]')) {
    drawPortrait(c, draft!.squad[Number(c.dataset.face)].face);
  }
  drawFaceOptions();
  preview.mount(app.querySelector<HTMLCanvasElement>('#preview')!);
  updatePreview();
  refreshStatus();
}

function renderTeam(): void {
  const t = draft!;
  playerIndex = Math.min(FEATURED, t.squad.length - 1);
  const squad = t.squad
    .map(
      (q, i) => `<div class="tm-player" data-player="${i}" title="Edit in the player editor">
        <canvas width="80" height="80" data-face="${i}"></canvas>
        <span class="num">${q.num}</span>
        <span class="name">${show(`${q.first} ${q.last}`)}${i >= SQUAD_SIZE ? ' <span class="reserve">(reserve)</span>' : ''}</span>
        <span class="pos">${q.pos}</span>
        <span class="tools">
          <button type="button" data-move="${i}" data-dir="-1"${i === 0 ? ' disabled' : ''} title="Move up">↑</button>
          <button type="button" data-move="${i}" data-dir="1"${i === t.squad.length - 1 ? ' disabled' : ''} title="Move down">↓</button>
          <button type="button" class="danger" data-remove="${i}" title="Remove from the squad">✕</button>
        </span>
      </div>`,
    )
    .join('');
  app.innerHTML = editorPage(
    logoUrlFor(t),
    t.name || 'Untitled team',
    'Save team',
    `<section class="tm-group">
      ${divider(detailsIcon, 'Details')}
      <div class="tm-row">
        ${field('Name', text('name', t.name, 'maxlength="32"'))}
        ${field('Abbreviation', text('short', t.short, 'maxlength="3"'))}
        ${field('ID', text('id', t.id, saved ? 'readonly title="The folder name is fixed once saved"' : ''))}
      </div>
    </section>

    <section class="tm-group">
      ${divider(identityIcon, 'Identity')}
      <div class="tm-identity">
        <div class="tm-identity-left">
          ${field('Team colors', `<div class="tm-swatches">${swatch('color', t.color!, 'Team colour: HUD and logo')}${swatch('color2', t.color2!, 'Second team colour: logo outline and symbol')}${swatch('color3', t.color3!, 'Third team colour')}</div>`)}
          ${field(
            'Logo shape',
            select('logo.shape', t.logo.shape, [
              ...(customLogo(t) || (saved && customLogo(saved))
                ? [['custom', 'Custom'] as [string, string]]
                : []),
              ...SHAPES,
            ]),
          )}
          ${customLogo(t) ? '' : field('Logo symbol', select('logo.symbol', t.logo.symbol, SYMBOLS))}
        </div>
        <img class="tm-logo-preview" id="logo-preview" src="${logoUrlFor(t)}" alt="Logo" />
      </div>
    </section>

    <section class="tm-group">
      ${divider(kitIcon, 'Kit')}
      <div class="ps-tabs ps-kit-tabs" role="tablist">${KITS.map((k) => `<button type="button" role="tab" data-kit-tab="${k.key}" aria-selected="${previewKit === k.key}"${previewKit === k.key ? ' class="is-on"' : ''}>${k.tab}</button>`).join('')}</div>
      ${kitPanel(previewKit, KITS.find((k) => k.key === previewKit)!.title)}
    </section>

    <section class="tm-group">
      ${divider(playersIcon, 'Squad')}
      <p class="tm-note">The first ${SQUAD_SIZE} play, in this order: ${LINEUP.join(', ')}. The rest are reserves. Click a player to edit them in the player editor.</p>
      <div class="tm-players">${squad}</div>
      <div><button type="button" class="btn btn-outline btn-small" data-action="add-player"><img src="${addIcon}" alt="" style="filter: invert(1)" />Add player</button></div>
    </section>`,
  );
  mountEditor();
}

function renderPlayer(): void {
  const t = draft!;
  const p = t.squad[playerIndex];
  const target = teams.find((x) => x.id === playerTeam) ?? t;
  const dot = (attrs: string, color: string, on: boolean, title: string) =>
    `<button type="button" class="tm-dot${on ? ' is-on' : ''}" ${attrs} style="--c:${color}" title="${esc(title)}"></button>`;
  app.innerHTML = editorPage(
    savedLogoUrl(target.id),
    `${p.first} ${p.last}`.trim() || 'New player',
    'Save player',
    `<section class="tm-group">
      ${divider(detailsIcon, 'Details')}
      <div class="tm-row">
        ${field('First name', text('player.first', p.first, 'maxlength="24"'))}
        ${field('Last name', text('player.last', p.last, 'maxlength="24"'))}
        ${field('Shirt name', text('player.shirtName', p.shirtName, `maxlength="16" placeholder="${esc(plainUpper(p.last))}"`))}
      </div>
      <div class="tm-row">
        ${field('Number', `<input class="tm-input" type="number" data-bind="player.num" value="${p.num}" min="1" max="99" />`)}
        ${field('Position', select('player.pos', p.pos, POSITIONS))}
        ${field(
          'Nationality',
          select(
            'player.nationality',
            p.nationality,
            NATIONALITIES.map((n) => [n, plainUpper(n)] as [string, string]),
          ),
        )}
      </div>
      <div class="tm-row">
        ${field(
          'Team',
          select(
            'team',
            playerTeam,
            teams.map((x) => [x.id, plainUpper(x.name)] as [string, string]),
          ),
        )}
        <span></span><span></span>
      </div>
    </section>

    <section class="tm-group">
      ${divider(styleIcon, 'Style', 'filter: invert(1); opacity: 0.6')}
      <section class="tm-panel">
        <div class="tm-panel-title"><h3>Boots</h3></div>
        <div class="tm-options">${BOOTS.map((b, i) => dot(`data-boots="${i}"`, `linear-gradient(${b.upper} 60%, ${b.accent} 60%)`, p.boots === i, b.name)).join('')}</div>
      </section>
      <section class="tm-panel">
        <div class="tm-panel-title"><h3>Face presets</h3><button type="button" class="btn btn-outline btn-small" data-action="random-face">Random face</button></div>
        <div class="tm-options">${PRESETS.map((f, i) => `<button type="button" class="tm-opt${sameFace(f, p.face) ? ' is-on' : ''}" data-preset="${i}" title="Preset ${i + 1}"><canvas width="112" height="112"></canvas></button>`).join('')}</div>
      </section>
      <section class="tm-panel">
        <div class="tm-panel-title"><h3>Face</h3></div>
        ${FACE_ROWS.map(
          (r) =>
            `<div class="tm-sub">${r.label}</div><div class="tm-options">${
              r.colors
                ? r.colors
                    .map((c, i) =>
                      dot(
                        `data-field="${r.field}" data-value="${i}"`,
                        c,
                        (r.field === 'fc' ? facialHairColor(p.face) : p.face[r.field]) === i,
                        `${r.label} ${i + 1}`,
                      ),
                    )
                    .join('')
                : r
                    .names!.map(
                      (n, i) =>
                        `<button type="button" class="tm-opt${p.face[r.field] === i ? ' is-on' : ''}" data-field="${r.field}" data-value="${i}" title="${esc(n)}"><canvas width="112" height="112"></canvas></button>`,
                    )
                    .join('')
            }</div>`,
        ).join('')}
      </section>
    </section>`,
  );
  mountEditor();
}

function drawFaceOptions(): void {
  const p = screen === 'player' ? draft?.squad[playerIndex] : null;
  if (!p) return;
  for (const b of app.querySelectorAll<HTMLElement>('[data-preset]')) {
    drawPortrait(b.querySelector('canvas')!, PRESETS[Number(b.dataset.preset)]);
  }
  for (const b of app.querySelectorAll<HTMLElement>('.tm-opt[data-field]')) {
    const f = b.dataset.field as keyof Face;
    drawPortrait(b.querySelector('canvas')!, { ...p.face, [f]: Number(b.dataset.value) }, f);
  }
}

function refreshStatus(): void {
  if (!draft || (screen !== 'team' && screen !== 'player')) return;
  const el = app.querySelector<HTMLElement>('#status');
  if (el) {
    const fresh = screen === 'team' ? !saved : newPlayerOpen;
    el.textContent = status || (dirty() ? (fresh ? 'Not saved yet' : 'Unsaved changes') : 'Saved');
    el.classList.toggle('dirty', dirty());
  }
  const w = app.querySelector<HTMLElement>('#warnings');
  const list = screen === 'team' ? teamWarnings(draft) : playerWarnings(draft, playerIndex);
  if (w) w.innerHTML = list.map((x) => `<li>${esc(x)}</li>`).join('');
  const undo = app.querySelector<HTMLButtonElement>('[data-action="undo"]');
  if (undo) undo.disabled = !history.length;
}

/** The preview: the player in the kit picked under it (the goalie kit puts them in goal). */
function updatePreview(): void {
  if (!draft) return;
  const p = draft.squad[playerIndex] ?? null;
  const team = screen === 'player' ? previewTeam() : draft;
  preview.setPlayer(team, p, previewKit);
  const cap = app.querySelector('#preview-caption');
  if (cap) cap.textContent = p ? plainUpper(`#${p.num} ${p.first} ${p.last} · drag to turn`) : '';
}

/** Player editor: the kits of the team the player will be in. */
function previewTeam(): TeamData {
  return playerTeam === draft!.id ? draft! : (teams.find((t) => t.id === playerTeam) ?? draft!);
}

/** Redraw the logo images after a team colour, the name or the abbreviation changed. */
function updateLogo(): void {
  if (!draft || screen !== 'team') return;
  const url = logoUrlFor(draft);
  for (const id of ['#logo-preview', '#crumb-logo']) {
    const img = app.querySelector<HTMLImageElement>(id);
    if (img) img.src = url;
  }
}

// ---------------------------------------------------------------- editing

const snapshot = () => JSON.stringify({ draft, playerTeam });

/** Remember the draft before a change, for UNDO (typing in one field is one step). */
function remember(key: string | null): void {
  if (!draft || (key && key === typingIn)) return;
  history.push(snapshot());
  if (history.length > 200) history.shift();
  typingIn = key;
}

/** Set a value by a dotted path ("kit.main", "player.num", ...). */
function setPath(path: string, value: string | number | boolean): void {
  if (!draft) return;
  const [head, ...rest] = path.split('.');
  let target: Record<string, unknown> =
    head === 'player'
      ? (draft.squad[playerIndex] as unknown as Record<string, unknown>)
      : (draft as unknown as Record<string, unknown>);
  const keys = head === 'player' ? rest : [head, ...rest];
  for (const key of keys.slice(0, -1)) target = target[key] as Record<string, unknown>;
  target[keys[keys.length - 1]] = value;
  // Older game code reads the keeper colour from the home kit.
  if (path === 'goalie.main') draft.kit.keeper = String(value);
}

function kitOf(path: string): KitKey | null {
  const head = path.split('.')[0];
  return head === 'kit' || head === 'away' || head === 'goalie' ? head : null;
}

/** Point the preview at a kit (and mark its panel). */
function focusKit(key: KitKey | null): void {
  if (!key || key === previewKit) return;
  previewKit = key;
  for (const el of app.querySelectorAll<HTMLElement>('[data-kit]')) {
    el.classList.toggle('is-on', el.dataset.kit === key);
  }
  for (const el of app.querySelectorAll<HTMLElement>('[data-preview]')) {
    el.classList.toggle('is-on', el.dataset.preview === key);
  }
}

app.addEventListener('input', (e) => {
  const input = e.target as HTMLInputElement | HTMLSelectElement;
  const path = input.dataset.bind;
  if (!path || !draft || input instanceof HTMLSelectElement) return; // selects: see 'change'
  remember(path);
  let value: string | number = input.value;
  if (input.type === 'number') value = Number.parseInt(input.value, 10) || 0;
  if (path === 'short') {
    value = input.value.toUpperCase().replace(/[^A-Z]/g, '');
    input.value = value;
  }
  if (path === 'id') {
    value = slug(input.value);
    input.dataset.touched = '1';
  }
  if (path === 'name' && !saved) {
    // A new team's folder follows its name until you edit the id yourself.
    const id = app.querySelector<HTMLInputElement>('[data-bind="id"]')!;
    if (!id.dataset.touched) {
      draft.id = slug(input.value) || draft.id;
      id.value = draft.id;
    }
  }
  setPath(path, value);
  // Light updates while typing or picking a colour (no re-render, so the focus stays put).
  focusKit(kitOf(path));
  const p = draft.squad[playerIndex];
  const crumb =
    screen === 'team' ? draft.name || 'Untitled team' : `${p.first} ${p.last}`.trim() || 'New player';
  app.querySelector('#crumb-name')!.textContent = plainUpper(crumb);
  updateLogo();
  updatePreview();
  refreshStatus();
});

app.addEventListener('focusout', (e) => {
  if ((e.target as HTMLElement).dataset?.bind) typingIn = null;
});

// Selects change the layout (positions, patterns...): re-render.
app.addEventListener('change', (e) => {
  const input = e.target as HTMLInputElement | HTMLSelectElement;
  const path = input.dataset.bind;
  if (!path || !draft || !(input instanceof HTMLSelectElement)) return;
  remember(null);
  typingIn = null;
  if (path === 'team') playerTeam = input.value;
  else setPath(path, path === 'kit.nameOnBack' ? input.value === 'true' : input.value);
  if (path === 'player.pos')
    previewKit = input.value === 'GK' ? 'goalie' : previewKit === 'goalie' ? 'kit' : previewKit;
  previewKit = kitOf(path) ?? previewKit;
  status = '';
  render();
});

app.addEventListener('click', (e) => {
  const target = e.target as HTMLElement;
  if (screen === 'teams' || screen === 'players') return void listClick(target);
  const pill = target.closest<HTMLElement>('[data-swatch]');
  if (pill) {
    if (paletteFor === pill.dataset.swatch) closePalette();
    else openPalette(pill);
    return;
  }
  if (target.closest('[data-kit]') && !target.closest('[data-bind]')) {
    focusKit((target.closest('[data-kit]') as HTMLElement).dataset.kit as KitKey);
    updatePreview();
  }
  const el = target.closest<HTMLElement>('button, [data-player]');
  if (!el || !draft) return;
  const d = el.dataset;
  const squad = draft.squad;
  const p = squad[playerIndex];
  if (d.action === 'back') {
    if (confirmLeave()) showList(screen === 'player' ? 'players' : 'teams');
    return;
  }
  if (d.action === 'save') return void save();
  if (d.action === 'undo') {
    const last = history.pop();
    if (last) ({ draft, playerTeam } = JSON.parse(last) as { draft: TeamData; playerTeam: string });
    typingIn = null;
    status = '';
    return render();
  }
  if (d.kitTab) {
    previewKit = d.kitTab as KitKey;
    return render();
  }
  if (d.preview) {
    focusKit(d.preview as KitKey);
    return updatePreview();
  }
  // The team editor's squad: a click on a player opens the player editor.
  if (screen === 'team' && el.matches('[data-player]') && !target.closest('button')) {
    if (!saved) return alert('Save the new team first, then edit its players.');
    if (!confirmLeave()) return;
    return editPlayer(
      teams.find((t) => t.id === saved!.id)!,
      Number(d.player),
    );
  }
  remember(null);
  if (screen === 'team' && d.move) {
    const i = Number(d.move);
    const j = i + Number(d.dir);
    [squad[i], squad[j]] = [squad[j], squad[i]];
  } else if (screen === 'team' && d.remove) {
    const q = squad[Number(d.remove)];
    if (!confirm(`Remove ${q.first} ${q.last} (#${q.num}) from the squad?`)) return void history.pop();
    squad.splice(Number(d.remove), 1);
  } else if (screen === 'team' && d.action === 'add-player') {
    const pos = squad.length < SQUAD_SIZE ? LINEUP[squad.length] : 'MID';
    squad.push(newPlayer(pos, freeNumber(squad), squad.length + Math.floor(Math.random() * 8)));
  } else if (screen === 'player' && d.boots) p.boots = Number(d.boots);
  else if (screen === 'player' && d.preset) p.face = { ...PRESETS[Number(d.preset)] };
  else if (screen === 'player' && d.field) p.face[d.field as keyof Face] = Number(d.value);
  else if (screen === 'player' && d.action === 'random-face') p.face = randomFace();
  else return void history.pop(); // nothing changed
  typingIn = null;
  status = '';
  render();
});

function listClick(target: HTMLElement): void {
  const tab = target.closest<HTMLElement>('[data-tab]')?.dataset.tab;
  if (tab) return showList(tab as 'teams' | 'players');
  const more = target.closest<HTMLElement>('[data-more]');
  if (more) {
    menuFor = menuFor === more.dataset.more ? null : more.dataset.more!;
    return renderList();
  }
  if (target.closest('[data-action="add-new"]')) {
    if (screen === 'teams') return editTeam(newTeam(), true);
    if (!teams.length) return alert('Add a team first: every player plays for a team.');
    return editPlayer(teams[0], -1);
  }
  const item = target.closest<HTMLElement>('[data-menu]')?.dataset.menu;
  const card = target.closest<HTMLElement>('[data-team]');
  const team = card && teams.find((t) => t.id === card.dataset.team);
  const ref = target.closest<HTMLElement>('[data-player-ref]')?.dataset.playerRef;
  const [refTeam, refIndex] = ref ? ref.split('/') : [];
  const owner = ref ? teams.find((t) => t.id === refTeam) : undefined;
  if (item) {
    menuFor = null;
    if (team && item === 'edit') return editTeam(team);
    if (team && item === 'duplicate') return editTeam(duplicate(team), true);
    if (team && item === 'delete') return void deleteTeam(team);
    if (owner && item === 'edit') return editPlayer(owner, Number(refIndex));
    if (owner && item === 'delete') return void deletePlayer(owner, Number(refIndex));
  }
  if (menuFor) {
    menuFor = null;
    return renderList();
  }
  if (team) editTeam(team);
  else if (owner) editPlayer(owner, Number(refIndex));
}

app.addEventListener('keydown', (e) => {
  const el = e.target as HTMLElement;
  if ((e.key === 'Enter' || e.key === ' ') && el.matches('.tm-card, .ps-player-card')) {
    e.preventDefault();
    listClick(el);
  }
  if (e.key === 'Escape' && menuFor) {
    menuFor = null;
    renderList();
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !palette.hidden) return closePalette();
  if ((screen === 'team' || screen === 'player') && (e.metaKey || e.ctrlKey) && e.key === 's') {
    e.preventDefault();
    void save();
  }
});

window.addEventListener('beforeunload', (e) => {
  if ((screen === 'team' || screen === 'player') && draft && dirty()) e.preventDefault();
});

async function save(): Promise<void> {
  if (!draft) return;
  const problem = blocking(draft);
  if (problem) {
    status = `Not saved: ${problem}`;
    return refreshStatus();
  }
  if (screen === 'team' && !saved && teams.some((t) => t.id === draft!.id)) {
    status = `Not saved: the id "${draft.id}" is taken`;
    return refreshStatus();
  }
  draft.kit.keeper = draft.goalie!.main;
  try {
    let open: { team: string; index: number } | null = null;
    if (screen === 'player' && playerTeam !== draft.id) {
      // A move: into the other team's squad, out of this one.
      const to = clone(teams.find((t) => t.id === playerTeam)!);
      const [moved] = draft.squad.splice(playerIndex, 1);
      to.squad.push(moved);
      await putTeam(to);
      if (JSON.stringify(draft) !== JSON.stringify(saved)) await putTeam(draft);
      busts.forget(draft.id);
      busts.forget(to.id);
      open = { team: to.id, index: to.squad.length - 1 };
    } else {
      // Only write the logo when it would look different (keeps hand-made logos otherwise).
      const logoChanged =
        !customLogo(draft) && (!saved || customLogo(saved) || logoSvg(saved) !== logoSvg(draft));
      await putTeam(draft, logoChanged ? logoSvg(draft) : undefined);
      busts.forget(draft.id);
      if (screen === 'player') open = { team: draft.id, index: playerIndex };
    }
    logoVersion = Date.now();
    await reload();
    const fresh = teams.find((t) => t.id === (open?.team ?? draft!.id));
    if (fresh) {
      startEditing(fresh, false);
      if (open) {
        playerIndex = open.index;
        playerTeam = fresh.id;
        newPlayerOpen = false;
      }
    }
    go(open ? `player/${open.team}/${open.index}` : `team/${draft!.id}`);
    status = 'Saved';
    render();
  } catch (err) {
    status = `Save failed: ${String(err)}`;
    refreshStatus();
  }
}

async function deleteTeam(team: TeamData): Promise<void> {
  if (
    !confirm(`Delete ${team.name} and its folder public/assets/teams/${team.id}? This can't be undone here.`)
  ) {
    return renderList();
  }
  try {
    await api('DELETE', team.id);
    busts.forget(team.id);
    await reload();
  } catch (err) {
    alert(`Delete failed: ${String(err)}`);
  }
  renderList();
}

async function deletePlayer(team: TeamData, index: number): Promise<void> {
  const p = team.squad[index];
  if (!confirm(`Delete ${p.first} ${p.last} (#${p.num}) from ${team.name}?`)) return renderList();
  try {
    const next = clone(team);
    next.squad.splice(index, 1);
    await putTeam(next);
    busts.forget(team.id);
    await reload();
  } catch (err) {
    alert(`Delete failed: ${String(err)}`);
  }
  renderList();
}

// ---------------------------------------------------------------- 3D

function sceneWithLights(): THREE.Scene {
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xdfe9ff, 0x1d3a24, 1.2));
  const sun = new THREE.DirectionalLight(0xfff4dd, 2.4);
  sun.position.set(3, 6, 4);
  const rim = new THREE.DirectionalLight(0xbfd8ff, 1.1);
  rim.position.set(-4, 3, -4);
  scene.add(sun, rim);
  return scene;
}

const IDLE = {
  speed: 0,
  travelled: 0,
  sliding: false,
  falling: false,
  diving: false,
  charging: false,
  holding: false,
};

/** The kit a player wears in the preview: home or away (keepers: the goalie kit). */
function kitFor(team: TeamData, which: KitKey): { kit: Kit; keeper: boolean } {
  const home = kitFromTeamFile(team);
  if (which === 'goalie') return { kit: home, keeper: true };
  return { kit: which === 'away' ? awayKitFromTeamFile(team) : home, keeper: false };
}

/** Loaded crests by logo URL (the preview paints synchronously; a new logo repaints on load). */
const crestCache = new Map<string, HTMLImageElement | null>();

function crestOf(team: TeamData): HTMLImageElement | null {
  const url = logoUrlFor(team);
  if (!crestCache.has(url)) {
    crestCache.set(url, null);
    void loadCrest(url).then((img) => {
      crestCache.set(url, img);
      if (img && (screen === 'team' || screen === 'player')) updatePreview();
    });
  }
  return crestCache.get(url) ?? null;
}

function lookIn(team: TeamData, p: SquadPlayer, which: KitKey, crest = crestOf(team)) {
  const { kit, keeper } = kitFor(team, which);
  // The preview shows the kit you're editing, whatever the player's position.
  const pos: Position = keeper ? 'GK' : p.pos === 'GK' ? 'FWD' : p.pos;
  return lookForSquad({ ...p, pos }, kit, team.kit.nameOnBack, crest);
}

/** The big preview on the edit screen: drag to turn. */
class Preview {
  private readonly renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  private readonly scene = sceneWithLights();
  private readonly camera = new THREE.PerspectiveCamera(30, 1, 0.05, 50);
  private player: BuiltPlayer | null = null;
  private rig: PlayerRig | null = null;
  private rigVersion = -1;
  private spin = -0.4;
  private lastX: number | null = null;
  private last = performance.now();
  private canvas: HTMLCanvasElement | null = null;

  constructor() {
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.camera.position.set(0, 1.0, 5.6);
    this.camera.lookAt(0, 0.95, 0);
    const el = this.renderer.domElement;
    el.addEventListener('pointerdown', (e) => {
      this.lastX = e.clientX;
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener('pointermove', (e) => {
      if (this.lastX === null) return;
      this.spin += (e.clientX - this.lastX) * 0.012;
      this.lastX = e.clientX;
    });
    el.addEventListener('pointerup', () => (this.lastX = null));
    const frame = (now: number) => {
      const dt = Math.min(0.1, (now - this.last) / 1000);
      this.last = now;
      this.draw(dt);
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }

  /** Put the renderer's canvas in place of the placeholder (the editor is re-rendered often). */
  mount(placeholder: HTMLCanvasElement): void {
    const el = this.renderer.domElement;
    el.id = 'preview';
    placeholder.replaceWith(el);
    this.canvas = el;
  }

  setPlayer(team: TeamData | null, p: SquadPlayer | null, which: KitKey = 'kit'): void {
    if (!team || !p) {
      this.player?.root.removeFromParent();
      return;
    }
    const look = lookIn(team, p, which);
    if (this.player) {
      this.player.set(look);
      if (!this.player.root.parent) this.scene.add(this.player.root);
    } else {
      this.player = new BuiltPlayer(look);
      this.scene.add(this.player.root);
    }
    if (this.player.bodyVersion !== this.rigVersion) {
      this.rigVersion = this.player.bodyVersion;
      this.rig = new PlayerRig(this.player.root);
    }
  }

  private draw(dt: number): void {
    const el = this.canvas;
    if (!el || !el.isConnected) return;
    const w = el.clientWidth;
    const h = el.clientHeight;
    if (!w || !h) return;
    if (el.width !== Math.round(w * this.renderer.getPixelRatio())) {
      this.renderer.setSize(w, h, false);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
    }
    this.rig?.update({ ...IDLE, dt });
    if (this.player) this.player.root.rotation.y = this.spin;
    this.renderer.render(this.scene, this.camera);
  }
}

/**
 * The list cards' player (Figma "TEAM KIT A"): each team's forward in the home kit, chest up,
 * rendered once per team into the card's canvas.
 */
class Busts {
  private renderer: THREE.WebGLRenderer | null = null;
  private readonly scene = sceneWithLights();
  private readonly camera = new THREE.PerspectiveCamera(12, 520 / 248, 0.05, 50);
  private readonly cache = new Map<string, { key: string; image: Promise<ImageBitmap> }>();
  private queue: Promise<unknown> = Promise.resolve();

  constructor() {
    this.camera.position.set(0, 1.66, 2.6);
    this.camera.lookAt(0, 1.6, 0);
  }

  forget(id: string): void {
    this.cache.delete(id);
  }

  draw(canvas: HTMLCanvasElement, team: TeamData): void {
    const p = team.squad[Math.min(FEATURED, team.squad.length - 1)];
    if (!p) return;
    const key = JSON.stringify([team.kit, team.away, p]);
    let entry = this.cache.get(team.id);
    if (!entry || entry.key !== key) {
      entry = { key, image: this.enqueue(() => this.shoot(team, p)) };
      this.cache.set(team.id, entry);
    }
    void entry.image.then((img) => {
      const g = canvas.getContext('2d')!;
      g.clearRect(0, 0, canvas.width, canvas.height);
      g.drawImage(img, 0, 0, canvas.width, canvas.height);
    });
  }

  private enqueue<T>(job: () => Promise<T>): Promise<T> {
    const run = this.queue.then(job, job);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async shoot(team: TeamData, p: SquadPlayer): Promise<ImageBitmap> {
    if (!this.renderer) {
      this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
      this.renderer.setSize(520, 248, false);
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    }
    const player = new BuiltPlayer(lookIn(team, p, 'kit', await loadCrest(logoUrlFor(team))));
    this.scene.add(player.root);
    new PlayerRig(player.root).update({ ...IDLE, dt: 0 });
    player.root.rotation.y = 0;
    this.renderer.render(this.scene, this.camera);
    const image = await createImageBitmap(this.renderer.domElement);
    player.root.removeFromParent();
    player.dispose();
    return image;
  }
}

const preview = new Preview();
const busts = new Busts();

/** Open the screen the address asks for (#players, #team/<id>, #player/<team>/<index>). */
function route(): void {
  const [kind, id, index] = decodeURIComponent(location.hash.slice(1)).split('/');
  const team = teams.find((t) => t.id === id);
  if (kind === 'team' && team) editTeam(team);
  else if (kind === 'player' && team?.squad[Number(index)]) editPlayer(team, Number(index));
  else showList(kind === 'players' ? 'players' : 'teams');
}

// A pasted link or the browser's back button (Pitchside's own moves replace the address).
window.addEventListener('hashchange', () => {
  if (confirmLeave()) route();
});

async function start(): Promise<void> {
  await backPrintFont();
  if (await reload()) route();
}
void start();
