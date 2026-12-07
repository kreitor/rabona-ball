/**
 * Team files in public/assets/teams/<id>/team.json: the kit (same fields as Kit Room's kit.json,
 * so kitFromTeamFile reads it), a simple SVG logo and a squad of 5 in formation order
 * (keeper, defender, defender, midfielder, forward). public/assets/teams/index.json lists the ids.
 */
import type { Face } from './face';
import type { Position } from './settings';
import type { TeamFile } from './texture';

export interface SquadPlayer {
  first: string;
  last: string;
  /** Printed on the back of the shirt. Empty: the last name. */
  shirtName: string;
  num: number;
  pos: Position;
  nationality: string;
  face: Face;
  /** Index into BOOTS. */
  boots: number;
}

export interface TeamData extends TeamFile {
  format: 'rabona-team';
  version: 1;
  id: string;
  name: string;
  /** Three letters for the HUD. */
  short: string;
  /** Team colour for the HUD and menus, and the logo's fill (default: the kit's main colour). */
  color?: string;
  /** Second team colour: the logo's outline and symbol (default: the kit's second colour). */
  color2?: string;
  /** Third team colour (accents). */
  color3?: string;
  /**
   * Logo file next to team.json, plus the shape and symbol it was drawn from (shape "custom": a
   * hand-made logo, e.g. from the Figma team sheets, that Pitchside never redraws).
   */
  logo: { file: string; shape: string; symbol: string };
  kit: TeamFile['kit'] & { boots: string; nameOnBack: boolean };
  squad: SquadPlayer[];
}

const TEAMS_URL = `${import.meta.env.BASE_URL}assets/teams/`;

export async function loadTeamIds(): Promise<string[]> {
  const index = (await (await fetch(`${TEAMS_URL}index.json`)).json()) as { teams: string[] };
  return index.teams;
}

export async function loadTeam(id: string): Promise<TeamData> {
  return (await (await fetch(`${TEAMS_URL}${id}/team.json`)).json()) as TeamData;
}

export function logoUrl(team: TeamData): string {
  return `${TEAMS_URL}${team.id}/${team.logo.file}`;
}
