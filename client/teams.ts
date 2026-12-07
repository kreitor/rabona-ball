import * as THREE from 'three';
import { CONFIG, type Team } from '../shared';
import {
  awayKitFromTeamFile,
  backPrintFont,
  BuiltPlayer,
  kitFromTeamFile,
  loadTeam,
  loadTeamIds,
  lookForSquad,
  mix,
  plainUpper,
  type Kit,
  type SquadPlayer,
  type TeamFile,
} from './player';
import { displayName, type PlayerModelLibrary } from './players';

/**
 * Every team you can pick in QUICK GAME: the two original teams (Kit Room .glb packs, see
 * CONFIG.teams) and the teams in public/assets/teams (built at runtime from their team.json).
 */

/** One player of a team, by formation slot: a .glb pack, or a squad entry built at runtime. */
export interface TeamSlot {
  number: number;
  pack?: string;
  squad?: SquadPlayer;
}

export interface MatchTeam {
  id: string;
  /** Full name, without accents (the font has none). */
  name: string;
  /** Three letters for the HUD. */
  short: string;
  /** HUD colour (the stripe under the team name). */
  color: string;
  kit: Kit;
  /** Worn away from home when the shirts clash (see kitsFor). */
  awayKit?: Kit;
  nameOnBack: boolean;
  /** Formation order: keeper, defender, defender, midfielder, forward. */
  slots: TeamSlot[];
}

/** Which slot plays in solo mode (one player and a ball): the forward. */
export const SOLO_SLOT = CONFIG.formation.length - 1;

const PACK_BASE = `${import.meta.env.BASE_URL}assets/players/`;

/** kit.json written by Kit Room next to each pack. */
interface PackKitFile extends TeamFile {
  team: string;
  short: string;
  kit: TeamFile['kit'] & { nameOnBack?: boolean };
}

async function packTeam(team: Team): Promise<MatchTeam> {
  const cfg = CONFIG.teams[team];
  const file = (await (await fetch(`${PACK_BASE}${cfg.models[0]}/kit.json`)).json()) as PackKitFile;
  return {
    id: plainUpper(file.team).toLowerCase().replace(/\s+/g, '-'),
    name: plainUpper(file.team),
    short: cfg.abbr,
    color: cfg.color,
    kit: kitFromTeamFile(file),
    nameOnBack: file.kit.nameOnBack ?? false,
    slots: cfg.models.map((pack, i) => ({ pack, number: cfg.numbers[i] })),
  };
}

async function fileTeam(id: string): Promise<MatchTeam> {
  const data = await loadTeam(id);
  if (data.squad.length < CONFIG.formation.length) {
    throw new Error(
      `${data.name} has ${data.squad.length} players; a team needs ${CONFIG.formation.length}.`,
    );
  }
  return {
    id: data.id,
    name: plainUpper(data.name),
    short: data.short,
    color: data.color ?? data.kit.main,
    kit: kitFromTeamFile(data),
    awayKit: awayKitFromTeamFile(data) ?? undefined,
    nameOnBack: data.kit.nameOnBack,
    slots: data.squad.map((squad) => ({ squad, number: squad.num })),
  };
}

let all: Promise<MatchTeam[]> | null = null;
/** All teams, the two original ones first. A team that fails to load is left out. */
export function loadTeams(): Promise<MatchTeam[]> {
  all ??= (async () => {
    const ids = await loadTeamIds().catch(() => [] as string[]);
    const loaded = await Promise.allSettled([packTeam('home'), packTeam('away'), ...ids.map(fileTeam)]);
    const teams = loaded.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
    for (const r of loaded) if (r.status === 'rejected') console.warn('A team failed to load.', r.reason);
    return teams;
  })();
  return all;
}

function rgb(hex: string): number[] {
  const n = Number.parseInt(hex.replace('#', '').slice(0, 6), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** How alike two colours look (0: the same; about 440: black and white). */
function colorDistance(a: string, b: string): number {
  const [r1, g1, b1] = rgb(a);
  const [r2, g2, b2] = rgb(b);
  // Weighted RGB: green counts most, blue least, roughly as the eye does.
  return Math.hypot((r1 - r2) * 0.55, (g1 - g2) * 0.7, (b1 - b2) * 0.45);
}

/** Below this the two shirts are hard to tell apart. */
const CLASH = 60;

/**
 * The teams as they take the field: the away team switches to its away kit when its shirt is
 * too close to the home shirt (and the away kit is easier to tell apart).
 */
export function kitsFor(teams: { home: MatchTeam; away: MatchTeam }): { home: MatchTeam; away: MatchTeam } {
  const { home, away } = teams;
  const alt = away.awayKit;
  if (!alt) return teams;
  const now = colorDistance(home.kit.c1, away.kit.c1);
  if (now >= CLASH || colorDistance(home.kit.c1, alt.c1) <= now) return teams;
  return { home, away: { ...away, kit: alt } };
}

/** The background of a team's panel: its shirt colour, darkened. */
export function panelColor(team: MatchTeam): string {
  return mix(team.kit.c1, '#0a0c11', 0.35);
}

/** HUD name of a squad player, e.g. "A. MOYA". */
export function squadName(p: SquadPlayer): string {
  return plainUpper(`${p.first.trim()[0] ?? ''}. ${p.last.trim()}`);
}

/** The HUD name of a team's player in a slot (a pack's comes from its player.json). */
export function slotName(slot: TeamSlot, library: PlayerModelLibrary): Promise<string> | null {
  if (slot.squad) return Promise.resolve(squadName(slot.squad));
  return slot.pack ? library.load(slot.pack).then((m) => displayName(m.info)) : null;
}

/** Build a slot's player model (keepers in the keeper kit). */
export async function buildSlot(
  team: MatchTeam,
  slot: TeamSlot,
  keeper: boolean,
  library: PlayerModelLibrary,
): Promise<{ object: THREE.Object3D; dispose?: () => void }> {
  if (slot.squad) {
    await backPrintFont();
    const squad: SquadPlayer = {
      ...slot.squad,
      pos: keeper ? 'GK' : slot.squad.pos === 'GK' ? 'FWD' : slot.squad.pos,
    };
    const built = new BuiltPlayer(lookForSquad(squad, team.kit, team.nameOnBack));
    return { object: built.root, dispose: () => built.dispose() };
  }
  const model = await library.load(slot.pack!);
  return { object: library.instance(model, keeper) };
}

const STORAGE_KEY = 'rabona-ball:teams';

/** The last teams picked (ids), if any. */
export function loadPicked(): { home: string; away: string } | null {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as unknown;
    if (raw && typeof raw === 'object' && 'home' in raw && 'away' in raw) {
      const { home, away } = raw as { home: unknown; away: unknown };
      if (typeof home === 'string' && typeof away === 'string') return { home, away };
    }
  } catch {
    // unreadable: start from the defaults
  }
  return null;
}

export function savePicked(home: MatchTeam, away: MatchTeam): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ home: home.id, away: away.id }));
  } catch {
    // storage unavailable: the choice just isn't remembered
  }
}
