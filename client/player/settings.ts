import { FACE_RANGE, HAIRC, PRESETS, type Face } from './face';

export type Position = 'GK' | 'DEF' | 'MID' | 'FWD';
export const POSITIONS: Position[] = ['GK', 'DEF', 'MID', 'FWD'];

/** Boot colourways painted on the boot area: upper, and the sole and stripe. */
export const BOOTS = [
  { name: 'Blackout', upper: '#1d1d1d', accent: '#3a3a3a' },
  { name: 'Classic', upper: '#111111', accent: '#f1f1f1' },
  { name: 'Ice', upper: '#f1f1f1', accent: '#2f6fd6' },
  { name: 'Volt', upper: '#d7f33a', accent: '#111111' },
  { name: 'Blaze', upper: '#f2552c', accent: '#ffd23f' },
  { name: 'Gold', upper: '#c9a227', accent: '#1d1d1d' },
] as const;

export const CELEBRATIONS = [
  { id: 'armsUp', name: 'Arms up' },
  { id: 'kneeSlide', name: 'Knee slide' },
  { id: 'airplane', name: 'Airplane' },
  { id: 'pointSky', name: 'Point to the sky' },
] as const;
export type Celebration = (typeof CELEBRATIONS)[number]['id'];

export const NATIONALITIES = [
  'Argentina',
  'Australia',
  'Austria',
  'Belgium',
  'Bolivia',
  'Brazil',
  'Cameroon',
  'Canada',
  'Chile',
  'China',
  'Colombia',
  'Costa Rica',
  'Croatia',
  'Czechia',
  'Denmark',
  'Ecuador',
  'Egypt',
  'England',
  'Finland',
  'France',
  'Germany',
  'Ghana',
  'Greece',
  'Hungary',
  'Iceland',
  'Iran',
  'Ireland',
  'Italy',
  'Ivory Coast',
  'Japan',
  'Mexico',
  'Morocco',
  'Netherlands',
  'New Zealand',
  'Nigeria',
  'Northern Ireland',
  'Norway',
  'Paraguay',
  'Peru',
  'Poland',
  'Portugal',
  'Romania',
  'Saudi Arabia',
  'Scotland',
  'Senegal',
  'Serbia',
  'Slovakia',
  'Slovenia',
  'South Africa',
  'South Korea',
  'Spain',
  'Sweden',
  'Switzerland',
  'Tunisia',
  'Turkey',
  'Ukraine',
  'United States',
  'Uruguay',
  'Venezuela',
  'Wales',
];

/**
 * The player you create in the Customization menu. Stored in localStorage as versioned JSON;
 * `face` has the same fields as Kit Room's player.json.
 */
export interface MyPlayer {
  format: 'rabona-my-player';
  version: 1;
  player: {
    first: string;
    last: string;
    /** Printed on the back of the shirt. Empty: the last name. */
    shirtName: string;
    num: number;
    pos: Position;
    nationality: string;
  };
  face: Face;
  style: {
    /** Index into BOOTS. */
    boots: number;
    celebration: Celebration;
  };
}

const STORAGE_KEY = 'rabona-ball:my-player';

export function defaultMyPlayer(): MyPlayer {
  return {
    format: 'rabona-my-player',
    version: 1,
    player: { first: 'Alex', last: 'Romero', shirtName: '', num: 10, pos: 'FWD', nationality: 'Spain' },
    face: { ...PRESETS[0] },
    style: { boots: 0, celebration: 'armsUp' },
  };
}

/** The name on the back of the shirt. */
export function shirtName(mp: MyPlayer): string {
  return (mp.player.shirtName.trim() || mp.player.last.trim()).toUpperCase();
}

/** Short display name for the HUD, e.g. "A. ROMERO" (the same style as the other players). */
export function hudName(mp: MyPlayer): string {
  const first = mp.player.first.trim();
  const last = mp.player.last.trim();
  return (first ? `${first[0]}. ${last}` : last).toUpperCase();
}

/** The saved player, or null if none has been saved (or it can't be read). */
export function loadMyPlayer(): MyPlayer | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? sanitize(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

export function saveMyPlayer(mp: MyPlayer): boolean {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(sanitize(mp)));
    return true;
  } catch {
    return false; // storage unavailable (private mode etc.)
  }
}

/** Accept anything shaped roughly right; fill in or clamp the rest. */
export function sanitize(data: unknown): MyPlayer | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Partial<MyPlayer>;
  if (d.format !== 'rabona-my-player' || d.version !== 1) return null;
  const base = defaultMyPlayer();
  const p = { ...base.player, ...(d.player ?? {}) };
  const text = (v: unknown, fallback: string, max: number) =>
    typeof v === 'string' ? v.slice(0, max) : fallback;
  const int = (v: unknown, n: number, fallback: number) =>
    Number.isInteger(v) && (v as number) >= 0 && (v as number) < n ? (v as number) : fallback;

  const face: Face = { ...base.face };
  for (const key of Object.keys(FACE_RANGE) as (keyof typeof FACE_RANGE)[]) {
    face[key] = int(d.face?.[key], FACE_RANGE[key], base.face[key]);
  }
  const fc = int(d.face?.fc, HAIRC.length, -1);
  if (fc >= 0) face.fc = fc;
  else delete face.fc;
  const num = Number(p.num);
  const celebration = d.style?.celebration;
  return {
    format: 'rabona-my-player',
    version: 1,
    player: {
      first: text(p.first, base.player.first, 24),
      last: text(p.last, base.player.last, 24),
      shirtName: text(p.shirtName, '', 16),
      num: Number.isInteger(num) && num >= 1 && num <= 99 ? num : base.player.num,
      pos: POSITIONS.includes(p.pos as Position) ? (p.pos as Position) : base.player.pos,
      nationality: NATIONALITIES.includes(p.nationality) ? p.nationality : base.player.nationality,
    },
    face,
    style: {
      boots: int(d.style?.boots, BOOTS.length, 0),
      celebration: CELEBRATIONS.some((c) => c.id === celebration) ? (celebration as Celebration) : 'armsUp',
    },
  };
}
