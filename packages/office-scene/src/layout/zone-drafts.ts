import type { SceneMember, SceneTeam } from '../types.ts';
import {
  FALLBACK_TEAM_COLOR,
  MIN_ZONE_WIDTH,
  ROLE_ORDER,
  STATION_PITCH_X,
  STATION_PITCH_Z,
  ZONE_BACK_PADDING,
} from './constants.ts';
import { compareText } from './geometry.ts';
import { compareTeams } from './rank-department.ts';

export type ZoneDraft = {
  team: SceneTeam;
  /** 'front' turns the desks round so the members face the rest of the office. */
  facing: 'back' | 'front';
  members: SceneMember[];
  columns: number;
  rows: number;
  width: number;
  depth: number;
};

/** Columns used both for desks inside a zone and for zones inside the room. */
export function gridColumnCount(count: number): number {
  if (count <= 1) return 1;
  return count <= 6 ? 2 : 3;
}

/** Members per team; teams that only members mention are synthesised. */
function groupByTeam(members: readonly SceneMember[], teams: readonly SceneTeam[]) {
  const known = new Map<string, SceneTeam>(teams.map((team) => [team.id, team]));
  const grouped = new Map<string, SceneMember[]>(teams.map((team) => [team.id, []]));
  for (const member of members) {
    if (!known.has(member.teamId)) {
      known.set(member.teamId, {
        id: member.teamId,
        name: member.teamName,
        kind: member.role === 'president' ? 'executive' : 'department',
        color: FALLBACK_TEAM_COLOR,
        sortOrder: Number.MAX_SAFE_INTEGER,
      });
    }
    const group = grouped.get(member.teamId);
    if (group) group.push(member);
    else grouped.set(member.teamId, [member]);
  }
  return { known, grouped };
}

const byRoleThenId = (left: SceneMember, right: SceneMember) =>
  ROLE_ORDER[left.role] - ROLE_ORDER[right.role] || compareText(left.id, right.id);

/** The president sits in the middle of the row; colleagues fill in left and right of them. */
const centerFirst = (roster: readonly SceneMember[]): SceneMember[] =>
  roster.reduce<SceneMember[]>(
    (row, member, index) => (index % 2 === 1 ? [member, ...row] : [...row, member]),
    [],
  );

const sizeZone = (
  team: SceneTeam,
  members: SceneMember[],
  columns: number,
  facing: ZoneDraft['facing'],
): ZoneDraft => {
  const rows = Math.max(1, Math.ceil(members.length / columns));
  return {
    team,
    facing,
    members,
    columns,
    rows,
    width: Math.max(MIN_ZONE_WIDTH, columns * STATION_PITCH_X + 0.2),
    depth: rows * STATION_PITCH_Z + ZONE_BACK_PADDING,
  };
};

/** The team that holds the president: it gets its own seat at the back, facing everyone. */
const findHeadTeamId = (members: readonly SceneMember[]): string | null =>
  [...members]
    .filter((member) => member.role === 'president')
    .sort((left, right) => compareText(left.id, right.id))[0]?.teamId ?? null;

/**
 * Sized, ordered zones before they are placed in the room: the president's own seat (if any)
 * and one zone per remaining team.
 */
export const draftZones = (
  members: readonly SceneMember[],
  teams: readonly SceneTeam[],
): { head: ZoneDraft | null; departments: ZoneDraft[] } => {
  const { known, grouped } = groupByTeam(members, teams);
  const headTeamId = findHeadTeamId(members);
  const drafts = [...known.values()].sort(compareTeams).map((team) => {
    const roster = [...(grouped.get(team.id) ?? [])].sort(byRoleThenId);
    if (team.id === headTeamId) {
      return sizeZone(team, centerFirst(roster), Math.max(1, roster.length), 'front');
    }
    return sizeZone(team, roster, gridColumnCount(roster.length), 'back');
  });
  return {
    head: drafts.find((draft) => draft.facing === 'front') ?? null,
    departments: drafts.filter((draft) => draft.facing === 'back'),
  };
};
