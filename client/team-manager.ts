/**
 * Team manager (dev tool: tools/team-manager.html under `npm run dev`). Lists the teams in
 * public/assets/teams and lets you add, edit and delete teams and their players: team name,
 * abbreviation, colours and kit; each player's details (name, shirt name, number, position,
 * nationality) and style (face and boots), with a live 3D preview built like in the game.
 * Saving goes through the dev server's API (tools/team-admin-api.ts), which writes the files.
 */
import * as THREE from 'three';
import { CONFIG } from '../shared';
import {
  backPrintFont,
  BOOTS,
  BuiltPlayer,
  drawPortrait,
  EYEC,
  FACE_RANGE,
  HAIRC,
  kitFromTeamFile,
  lookForSquad,
  NATIONALITIES,
  OPT,
  POSITIONS,
  PRESETS,
  sameFace,
  SKIN,
  type Face,
  type Position,
  type SquadPlayer,
  type TeamData,
} from './player';
import { PlayerRig } from './players';

const API = '/__team-admin/teams';
const PATTERNS = ['plain', 'stripes', 'pinstripes', 'hoops', 'halves', 'sash', 'chevron'];
const SQUAD_SIZE = CONFIG.formation.length;
/** Formation order the game uses for the first five: keeper, defender, defender, midfielder, forward. */
const LINEUP: Position[] = ['GK', 'DEF', 'DEF', 'MID', 'FWD'];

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
];

const esc = (t: string | number) =>
  String(t).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

// ---------------------------------------------------------------- state

let teams: TeamData[] = [];
/** The team being edited (a copy; saved teams change only on Save). */
let draft: TeamData | null = null;
/** The saved version of the draft (null: a new team, not saved yet). */
let saved: TeamData | null = null;
let playerIndex = 0;
let status = '';
/** Bumped after a save so logos reload. */
let logoVersion = Date.now();

const list = document.getElementById('team-list')!;
const editor = document.getElementById('editor')!;

const dirty = () => !saved || JSON.stringify(saved) !== JSON.stringify(draft);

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

async function reload(selectId?: string): Promise<void> {
  try {
    teams = (await api<{ teams: TeamData[] }>('GET')).teams;
  } catch (err) {
    editor.innerHTML = `<p class="empty">The team API isn't available (${esc(String(err))}). Run <code>npm run dev</code> and open /tools/team-manager.html.</p>`;
    return;
  }
  const team = teams.find((t) => t.id === selectId) ?? teams[0] ?? null;
  open(team);
}

// ---------------------------------------------------------------- selection

function open(team: TeamData | null, asNew = false): void {
  draft = team ? clone(team) : null;
  saved = team && !asNew ? clone(team) : null;
  playerIndex = 0;
  status = '';
  render();
}

function confirmLeave(): boolean {
  return !draft || !dirty() || confirm('Discard the unsaved changes to this team?');
}

// ---------------------------------------------------------------- new teams and players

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
  return {
    format: 'rabona-team',
    version: 1,
    id: `new-team-${n}`,
    name: `New Team ${n}`,
    short: 'NEW',
    color: '#2f6fd6',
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
  };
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
  for (const key of Object.keys(FACE_RANGE) as (keyof Face)[]) {
    face[key] = Math.floor(Math.random() * FACE_RANGE[key]);
  }
  return face;
}

/** A simple logo from the kit colours and the abbreviation. */
function logoSvg(team: TeamData): string {
  const { main, second } = team.kit;
  const text = esc(team.short.slice(0, 3));
  const shapes: Record<string, string> = {
    circle: '<circle cx="64" cy="64" r="56"/>',
    shield: '<path d="M64 8 L116 24 V64 C116 94 92 112 64 122 C36 112 12 94 12 64 V24 Z"/>',
    square: '<rect x="10" y="10" width="108" height="108" rx="16"/>',
  };
  const shape = shapes[team.logo.shape] ?? shapes.shield;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" width="128" height="128"><title>${esc(team.name)}</title><g fill="${main}" stroke="${second}" stroke-width="6" stroke-linejoin="round">${shape}</g><text x="64" y="78" text-anchor="middle" font-family="Arial Black, Arial, sans-serif" font-weight="900" font-size="34" fill="${second}">${text}</text></svg>`;
}

// ---------------------------------------------------------------- validation

function warnings(team: TeamData): string[] {
  const out: string[] = [];
  if (!team.name.trim()) out.push('The team needs a name.');
  if (!/^[A-Z]{3}$/.test(team.short)) out.push('The abbreviation must be 3 letters (A–Z).');
  if (team.squad.length < SQUAD_SIZE) {
    out.push(`A team needs at least ${SQUAD_SIZE} players to be playable (it has ${team.squad.length}).`);
  }
  if (team.squad[0] && team.squad[0].pos !== 'GK')
    out.push('The first player in the list plays in goal: make them a GK.');
  const nums = team.squad.map((p) => p.num);
  const dupes = nums.filter((n, i) => nums.indexOf(n) !== i);
  if (dupes.length) out.push(`Shirt numbers must be unique (repeated: ${[...new Set(dupes)].join(', ')}).`);
  if (nums.some((n) => !Number.isInteger(n) || n < 1 || n > 99)) out.push('Shirt numbers must be 1–99.');
  team.squad.forEach((p, i) => {
    if (!p.first.trim() || !p.last.trim()) out.push(`Player ${i + 1} needs a first and last name.`);
  });
  if (teams.some((t) => t !== saved && t.id !== draft?.id && t.short === team.short)) {
    out.push(`Another team already uses ${team.short}.`);
  }
  return out;
}

/** Problems that stop a save (the rest are only warnings). */
function blocking(team: TeamData): string | null {
  if (!team.name.trim()) return 'The team needs a name.';
  if (!/^[A-Z]{3}$/.test(team.short)) return 'The abbreviation must be 3 letters.';
  if (team.squad.some((p) => !p.first.trim() || !p.last.trim()))
    return 'Every player needs a first and last name.';
  return null;
}

// ---------------------------------------------------------------- rendering

function renderList(): void {
  const items = teams.map((t) => {
    const on = draft && saved && t.id === draft.id;
    return `<button type="button" class="team-item${on ? ' is-on' : ''}" data-team="${esc(t.id)}">
      <img src="${API}/${t.id}/logo.svg?v=${logoVersion}" alt="" />
      <span><b>${esc(t.name)}</b><small>${esc(t.short)} · ${t.squad.length} players</small></span>
    </button>`;
  });
  if (draft && !saved) {
    items.push(`<button type="button" class="team-item is-on"><i class="dot" style="background:${esc(draft.kit.main)}"></i>
      <span><b>${esc(draft.name)}</b><small>Not saved yet</small></span></button>`);
  }
  list.innerHTML = items.join('') || '<small>No teams yet.</small>';
}

function colorInput(path: string, label: string, value: string): string {
  return `<label class="color"><input type="color" data-bind="${path}" value="${esc(value)}" />${esc(label)}</label>`;
}

function render(): void {
  renderList();
  if (!draft) {
    editor.innerHTML = '<p class="empty">No team selected. Add one with “New team”.</p>';
    preview.setPlayer(null, null);
    return;
  }
  const t = draft;
  playerIndex = Math.min(playerIndex, Math.max(0, t.squad.length - 1));
  const p = t.squad[playerIndex];
  const k = t.kit;
  editor.innerHTML = `
    <div class="toolbar">
      <h1 id="title">${esc(t.name || 'Untitled team')}</h1>
      <span class="status" id="status"></span>
      <button type="button" data-action="revert"${saved ? '' : ' disabled'}>Revert</button>
      <button type="button" class="danger" data-action="delete-team">Delete team</button>
      <button type="button" class="primary" data-action="save">Save team</button>
    </div>
    <div class="layout">
      <div class="stack">
        <ul class="warnings" id="warnings"></ul>

        <section class="card">
          <h2>Team</h2>
          <div class="grid">
            <label class="field"><span>Name</span><input type="text" data-bind="name" value="${esc(t.name)}" maxlength="32" /></label>
            <label class="field"><span>Abbreviation (HUD)</span><input type="text" data-bind="short" value="${esc(t.short)}" maxlength="3" /></label>
            <label class="field"><span>Id (folder)</span><input type="text" data-bind="id" value="${esc(t.id)}" ${saved ? 'readonly title="The folder name is fixed once saved"' : ''} /></label>
          </div>
          <h3>Colours</h3>
          <div class="colors">
            ${colorInput('color', 'Team colour (HUD)', t.color ?? k.main)}
          </div>
        </section>

        <section class="card">
          <h2>Kit</h2>
          <div class="grid">
            <label class="field"><span>Pattern</span><select data-bind="kit.pattern">${PATTERNS.map((x) => `<option${x === k.pattern ? ' selected' : ''}>${x}</option>`).join('')}</select></label>
            <label class="field"><span>Sleeves</span><select data-bind="kit.sleeves">
              <option value="main"${k.sleeves === 'main' ? ' selected' : ''}>Main colour</option>
              <option value="second"${k.sleeves === 'second' ? ' selected' : ''}>Second colour</option>
            </select></label>
            <label class="check"><input type="checkbox" data-bind="kit.nameOnBack"${k.nameOnBack ? ' checked' : ''} />Names on the back</label>
          </div>
          <div class="colors">
            ${colorInput('kit.main', 'Shirt', k.main)}
            ${colorInput('kit.second', 'Second', k.second)}
            ${colorInput('kit.shorts', 'Shorts', k.shorts)}
            ${colorInput('kit.socks', 'Socks', k.socks)}
            ${colorInput('kit.number', 'Number', k.number)}
            ${colorInput('kit.keeper', 'Keeper shirt', k.keeper)}
            ${colorInput('kit.boots', 'Boots', k.boots)}
          </div>
          <div class="grid">
            <label class="field"><span>Logo shape (for a redrawn logo)</span><select data-bind="logo.shape">${['shield', 'circle', 'square'].map((x) => `<option${x === t.logo.shape ? ' selected' : ''}>${x}</option>`).join('')}</select></label>
            <label class="check"><input type="checkbox" id="redraw-logo"${saved ? '' : ' checked disabled'} />Redraw the logo from the kit colours on save</label>
          </div>
        </section>

        <section class="card">
          <h2>Squad</h2>
          <small class="status">The first ${SQUAD_SIZE} play, in this order: ${LINEUP.join(', ')}. The rest are reserves.</small>
          <table>
            <thead><tr><th></th><th>#</th><th>Name</th><th>Pos</th><th>Nationality</th><th></th></tr></thead>
            <tbody>${t.squad
              .map(
                (q, i) => `<tr data-player="${i}"${i === playerIndex ? ' class="is-on"' : ''}>
                <td class="face"><canvas width="56" height="56" data-face="${i}" style="width:28px;height:28px"></canvas></td>
                <td data-num="${i}">${q.num}</td>
                <td data-name="${i}">${esc(`${q.first} ${q.last}`)}${i >= SQUAD_SIZE ? ' <small class="status">(reserve)</small>' : ''}</td>
                <td>${q.pos}</td>
                <td>${esc(q.nationality)}</td>
                <td class="actions">
                  <button type="button" class="small" data-move="${i}" data-dir="-1"${i === 0 ? ' disabled' : ''} title="Move up">↑</button>
                  <button type="button" class="small" data-move="${i}" data-dir="1"${i === t.squad.length - 1 ? ' disabled' : ''} title="Move down">↓</button>
                  <button type="button" class="small danger" data-remove="${i}">Delete</button>
                </td>
              </tr>`,
              )
              .join('')}</tbody>
          </table>
          <div><button type="button" data-action="add-player">+ Add player</button></div>
        </section>

        ${p ? playerEditor(p) : '<section class="card"><p class="empty">No players. Add one above.</p></section>'}
      </div>

      <aside class="card preview">
        <div class="logo">${saved ? `<img src="${API}/${t.id}/logo.svg?v=${logoVersion}" alt="" />` : ''}<div><h2>${esc(t.short)}</h2><small>${esc(t.name)}</small></div></div>
        <canvas id="preview"></canvas>
        <small>${p ? `${esc(p.first)} ${esc(p.last)} · #${p.num} · ${p.pos}` : ''} — drag to turn</small>
      </aside>
    </div>`;

  for (const c of editor.querySelectorAll<HTMLCanvasElement>('canvas[data-face]')) {
    drawPortrait(c, t.squad[Number(c.dataset.face)].face);
  }
  drawFaceOptions();
  preview.mount(editor.querySelector<HTMLCanvasElement>('#preview')!);
  preview.setPlayer(t, p ?? null);
  refreshStatus();
}

function playerEditor(p: SquadPlayer): string {
  const field = (path: string, label: string, input: string) =>
    `<label class="field"><span>${label}</span>${input.replace('data-bind', `data-bind="player.${path}"`)}</label>`;
  const swatch = (attrs: string, color: string, on: boolean, title: string) =>
    `<button type="button" class="swatch${on ? ' is-on' : ''}" ${attrs} style="--c:${color}" title="${esc(title)}"></button>`;
  return `<section class="card">
    <h2 id="player-title">Player: ${esc(p.first)} ${esc(p.last)}</h2>
    <h3>Details</h3>
    <div class="grid">
      ${field('first', 'First name', `<input type="text" data-bind value="${esc(p.first)}" maxlength="24" />`)}
      ${field('last', 'Last name', `<input type="text" data-bind value="${esc(p.last)}" maxlength="24" />`)}
      ${field('shirtName', 'Shirt name (empty: last name)', `<input type="text" data-bind value="${esc(p.shirtName)}" maxlength="16" placeholder="${esc(p.last.toUpperCase())}" />`)}
      ${field('num', 'Number', `<input type="number" data-bind value="${p.num}" min="1" max="99" />`)}
      ${field('pos', 'Position', `<select data-bind>${POSITIONS.map((x) => `<option${x === p.pos ? ' selected' : ''}>${x}</option>`).join('')}</select>`)}
      ${field('nationality', 'Nationality', `<select data-bind>${NATIONALITIES.map((x) => `<option${x === p.nationality ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select>`)}
    </div>
    <h3>Style</h3>
    <div>
      <div class="row-label">Boots</div>
      <div class="options">${BOOTS.map((b, i) => swatch(`data-boots="${i}"`, `linear-gradient(${b.upper} 60%, ${b.accent} 60%)`, p.boots === i, b.name)).join('')}</div>
    </div>
    <div>
      <div class="row-label">Face presets <button type="button" class="small" data-action="random-face">Random face</button></div>
      <div class="options">${PRESETS.map((f, i) => `<button type="button" class="opt${sameFace(f, p.face) ? ' is-on' : ''}" data-preset="${i}" title="Preset ${i + 1}"><canvas width="112" height="112"></canvas></button>`).join('')}</div>
    </div>
    ${FACE_ROWS.map(
      (r) =>
        `<div><div class="row-label">${r.label}</div><div class="options">${
          r.colors
            ? r.colors
                .map((c, i) =>
                  swatch(
                    `data-field="${r.field}" data-value="${i}"`,
                    c,
                    p.face[r.field] === i,
                    `${r.label} ${i + 1}`,
                  ),
                )
                .join('')
            : r
                .names!.map(
                  (n, i) =>
                    `<button type="button" class="opt${p.face[r.field] === i ? ' is-on' : ''}" data-field="${r.field}" data-value="${i}" title="${esc(n)}"><canvas width="112" height="112"></canvas></button>`,
                )
                .join('')
        }</div></div>`,
    ).join('')}
  </section>`;
}

function drawFaceOptions(): void {
  const p = draft?.squad[playerIndex];
  if (!p) return;
  for (const b of editor.querySelectorAll<HTMLElement>('[data-preset]')) {
    drawPortrait(b.querySelector('canvas')!, PRESETS[Number(b.dataset.preset)]);
  }
  for (const b of editor.querySelectorAll<HTMLElement>('.opt[data-field]')) {
    const field = b.dataset.field as keyof Face;
    drawPortrait(b.querySelector('canvas')!, { ...p.face, [field]: Number(b.dataset.value) }, field);
  }
}

function refreshStatus(): void {
  if (!draft) return;
  const el = editor.querySelector<HTMLElement>('#status');
  if (el) {
    el.textContent = status || (dirty() ? (saved ? 'Unsaved changes' : 'New team, not saved') : 'Saved');
    el.classList.toggle('dirty', dirty());
  }
  const w = editor.querySelector<HTMLElement>('#warnings');
  if (w)
    w.innerHTML = warnings(draft)
      .map((x) => `<li>${esc(x)}</li>`)
      .join('');
}

// ---------------------------------------------------------------- editing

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
}

editor.addEventListener('input', (e) => {
  const input = e.target as HTMLInputElement | HTMLSelectElement;
  const path = input.dataset.bind;
  if (!path || !draft || input instanceof HTMLSelectElement) return; // selects: see 'change'
  let value: string | number | boolean = input.value;
  if (input.type === 'checkbox') return; // see 'change'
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
    const id = editor.querySelector<HTMLInputElement>('[data-bind="id"]')!;
    if (!id.dataset.touched) {
      draft.id = slug(input.value) || draft.id;
      id.value = draft.id;
    }
  }
  setPath(path, value);
  // Light updates while typing (no re-render, so the focus stays put).
  const p = draft.squad[playerIndex];
  if (p) {
    const name = editor.querySelector(`[data-name="${playerIndex}"]`);
    if (name) name.textContent = `${p.first} ${p.last}`;
    const num = editor.querySelector(`[data-num="${playerIndex}"]`);
    if (num) num.textContent = String(p.num);
    const title = editor.querySelector('#player-title');
    if (title) title.textContent = `Player: ${p.first} ${p.last}`;
  }
  editor.querySelector('#title')!.textContent = draft.name || 'Untitled team';
  preview.setPlayer(draft, p ?? null);
  renderList();
  refreshStatus();
});

// Selects and checkboxes change the layout (positions, patterns...): re-render.
editor.addEventListener('change', (e) => {
  const input = e.target as HTMLInputElement | HTMLSelectElement;
  const path = input.dataset.bind;
  if (!path || !draft) return;
  if (input instanceof HTMLSelectElement) setPath(path, input.value);
  else if (input.type === 'checkbox') setPath(path, input.checked);
  else return;
  render();
});

editor.addEventListener('click', (e) => {
  const el = (e.target as HTMLElement).closest<HTMLElement>('button, tr[data-player]');
  if (!el || !draft) return;
  const d = el.dataset;
  const squad = draft.squad;
  const p = squad[playerIndex];
  if (el.tagName === 'TR') {
    playerIndex = Number(d.player);
  } else if (d.move) {
    const i = Number(d.move);
    const j = i + Number(d.dir);
    [squad[i], squad[j]] = [squad[j], squad[i]];
    if (playerIndex === i) playerIndex = j;
    else if (playerIndex === j) playerIndex = i;
  } else if (d.remove) {
    const i = Number(d.remove);
    const q = squad[i];
    if (!confirm(`Delete ${q.first} ${q.last} (#${q.num}) from the squad?`)) return;
    squad.splice(i, 1);
    if (playerIndex >= squad.length) playerIndex = squad.length - 1;
  } else if (d.boots && p) p.boots = Number(d.boots);
  else if (d.preset && p) p.face = { ...PRESETS[Number(d.preset)] };
  else if (d.field && p) p.face[d.field as keyof Face] = Number(d.value);
  else if (d.action === 'random-face' && p) p.face = randomFace();
  else if (d.action === 'add-player') {
    const pos = squad.length < SQUAD_SIZE ? LINEUP[squad.length] : 'MID';
    squad.push(newPlayer(pos, freeNumber(squad), squad.length + Math.floor(Math.random() * 8)));
    playerIndex = squad.length - 1;
  } else if (d.action === 'save') return void save();
  else if (d.action === 'revert') {
    if (saved && confirm('Throw away the changes since the last save?')) open(saved);
    return;
  } else if (d.action === 'delete-team') return void deleteTeam();
  else return;
  status = '';
  render();
});

list.addEventListener('click', (e) => {
  const el = (e.target as HTMLElement).closest<HTMLElement>('[data-team]');
  if (!el || el.dataset.team === draft?.id) return;
  if (!confirmLeave()) return;
  open(teams.find((t) => t.id === el.dataset.team) ?? null);
});

document.querySelector('[data-action="new-team"]')!.addEventListener('click', () => {
  if (!confirmLeave()) return;
  open(newTeam(), true);
});

window.addEventListener('beforeunload', (e) => {
  if (draft && dirty()) e.preventDefault();
});

async function save(): Promise<void> {
  if (!draft) return;
  const problem = blocking(draft);
  if (problem) {
    status = `Not saved: ${problem}`;
    return refreshStatus();
  }
  if (!saved && teams.some((t) => t.id === draft!.id)) {
    status = `Not saved: a team with the id "${draft.id}" already exists.`;
    return refreshStatus();
  }
  const redraw = editor.querySelector<HTMLInputElement>('#redraw-logo')?.checked ?? !saved;
  if (!draft.color) draft.color = draft.kit.main;
  try {
    await api('PUT', draft.id, { team: draft, logoSvg: redraw ? logoSvg(draft) : undefined });
    logoVersion = Date.now();
    await reload(draft.id);
    status = 'Saved';
    refreshStatus();
  } catch (err) {
    status = `Save failed: ${String(err)}`;
    refreshStatus();
  }
}

async function deleteTeam(): Promise<void> {
  if (!draft) return;
  if (!saved) {
    if (confirm('Discard this new team?')) open(teams[0] ?? null);
    return;
  }
  if (
    !confirm(
      `Delete ${draft.name} and its folder public/assets/teams/${draft.id}? This can't be undone here.`,
    )
  )
    return;
  try {
    await api('DELETE', draft.id);
    await reload();
  } catch (err) {
    status = `Delete failed: ${String(err)}`;
    refreshStatus();
  }
}

// ---------------------------------------------------------------- 3D preview

class Preview {
  private readonly renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  private readonly scene = new THREE.Scene();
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
    this.scene.add(new THREE.HemisphereLight(0xdfe9ff, 0x1d3a24, 1.2));
    const sun = new THREE.DirectionalLight(0xfff4dd, 2.4);
    sun.position.set(3, 6, 4);
    const rim = new THREE.DirectionalLight(0xbfd8ff, 1.1);
    rim.position.set(-4, 3, -4);
    this.scene.add(sun, rim);
    this.camera.position.set(0, 1.1, 5.2);
    this.camera.lookAt(0, 0.92, 0);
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

  setPlayer(team: TeamData | null, p: SquadPlayer | null): void {
    if (!team || !p) {
      this.player?.root.removeFromParent();
      return;
    }
    const look = lookForSquad(p, kitFromTeamFile(team), team.kit.nameOnBack);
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
    if (this.player) this.player.root.rotation.y = this.spin;
    this.renderer.render(this.scene, this.camera);
  }
}

const preview = new Preview();
backPrintFont().then(() => reload());
