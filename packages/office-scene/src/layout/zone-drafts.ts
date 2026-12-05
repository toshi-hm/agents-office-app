import type { SceneMember, SceneTeam } from '../types.ts';
import {
  FALLBACK_TEAM_COLOR,
  MIN_ZONE_WIDTH,
  PRESIDENT_ZONE,
  ROLE_ORDER,
  STATION_PITCH_X,
  STATION_PITCH_Z,
  ZONE_BACK_PADDING,
} from './constants.ts';
import { compareText } from './geometry.ts';
import { compareTeams } from './rank-department.ts';

/** The team a zone stands for; the president's seat stands for none. */
export type ZoneTeam = Readonly<Omit<SceneTeam, 'id'> & { id: string | null }>;

export type ZoneDraft = {
  /** Stable key of the zone: the team id, or PRESIDENT_ZONE.id for the president's seat. */
  id: string;
  team: ZoneTeam;
  /** 'front' turns the desks round so the members face the rest of the office. */
  facing: 'back' | 'front';
  members: SceneMember[];
  columns: number;
  rows: number;
  width: number;
  depth: number;
};

/** Columns used for desks inside a department zone. */
export const gridColumnCount = (count: number): number => {
  if (count <= 1) return 1;
  return count <= 6 ? 2 : 3;
};

/** The president, and anyone else outside every department, sits at the head of the room. */
const isUnaffiliated = (member: SceneMember) =>
  member.role === 'president' || member.teamId === null;

/** Department members per team; teams that only members mention are synthesised. */
const groupByTeam = (members: readonly SceneMember[], teams: readonly SceneTeam[]) => {
  const known = new Map<string, SceneTeam>(teams.map((team) => [team.id, team]));
  const grouped = new Map<string, SceneMember[]>(teams.map((team) => [team.id, []]));
  for (const member of members) {
    const { teamId } = member;
    if (teamId === null || isUnaffiliated(member)) continue;
    if (!known.has(teamId)) {
      known.set(teamId, {
        id: teamId,
        name: member.teamName ?? teamId,
        kind: 'department',
        color: FALLBACK_TEAM_COLOR,
        sortOrder: Number.MAX_SAFE_INTEGER,
      });
    }
    const group = grouped.get(teamId);
    if (group) group.push(member);
    else grouped.set(teamId, [member]);
  }
  return { known, grouped };
};

const byRoleThenId = (left: SceneMember, right: SceneMember) =>
  ROLE_ORDER[left.role] - ROLE_ORDER[right.role] || compareText(left.id, right.id);

/** The president sits in the middle of the row; anyone else up there fills in either side. */
const centerFirst = (roster: readonly SceneMember[]): SceneMember[] =>
  roster.reduce<SceneMember[]>(
    (row, member, index) => (index % 2 === 1 ? [member, ...row] : [...row, member]),
    [],
  );

const sizeZone = (
  id: string,
  team: ZoneTeam,
  members: SceneMember[],
  columns: number,
  facing: ZoneDraft['facing'],
): ZoneDraft => {
  const rows = Math.max(1, Math.ceil(members.length / columns));
  return {
    id,
    team,
    facing,
    members,
    columns,
    rows,
    width: Math.max(MIN_ZONE_WIDTH, columns * STATION_PITCH_X + 0.2),
    depth: rows * STATION_PITCH_Z + ZONE_BACK_PADDING,
  };
};

/**
 * Sized, ordered zones before they are placed in the room: the president's own seat (if there
 * is a president) and one zone per department. The president belongs to no department, so
 * adding people to any team never puts them beside the president.
 */
export const draftZones = (
  members: readonly SceneMember[],
  teams: readonly SceneTeam[],
): { head: ZoneDraft | null; departments: ZoneDraft[] } => {
  const unaffiliated = members.filter(isUnaffiliated).sort(byRoleThenId);
  const head = unaffiliated.length
    ? sizeZone(
        PRESIDENT_ZONE.id,
        PRESIDENT_ZONE.team,
        centerFirst(unaffiliated),
        unaffiliated.length,
        'front',
      )
    : null;
  const { known, grouped } = groupByTeam(members, teams);
  const departments = [...known.values()].sort(compareTeams).map((team) => {
    const roster = [...(grouped.get(team.id) ?? [])].sort(byRoleThenId);
    return sizeZone(team.id, team, roster, gridColumnCount(roster.length), 'back');
  });
  return { head, departments };
};
